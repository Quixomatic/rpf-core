import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { ForgeError } from '#src/errors.ts';
import { assertWritable } from '#src/format.ts';
import { replaceFile } from '#src/fs-replace.ts';
import type { StoredToken, TokenStore } from '#src/auth.ts';

/**
 * rpforge's credential store (.plans/rp-cli.md §3.2): secrets (passwords, client secrets, API keys, bearer tokens,
 * key passphrases, session cookies) and OAuth tokens in one AES-256-GCM file, ~/.rpforge/credentials.enc, whose
 * 32-byte key sits in the OS keyring (service "rpforge", account "credentials-key", stored as base64 text because
 * some Linux backends corrupt raw bytes). Where there's no usable keyring (CI, containers), RPFORGE_KEY_SOURCE=env
 * takes the key from RPFORGE_ENCRYPTION_KEY (base64, 32 bytes).
 *
 * Rules carried over from now-sdk's store, and from the time a newer now-sdk couldn't read an older one's file:
 * - the file has a format number, and a newer rpforge reads every older format;
 * - a missing key with an existing file is "restore the key", never "start over";
 * - a decrypt failure never deletes anything: it explains and stops;
 * - every write is atomic (temp file + rename), owner-only, and keeps the previous file as credentials.enc.prev.
 *
 * Nothing here logs or returns a secret in an error.
 */

export const STORE_FORMAT = 1;
export const KEYRING_SERVICE = 'rpforge';
export const KEYRING_ACCOUNT = 'credentials-key';

/** The official rpf home's folder name (in the user's home folder). */
export const RPFORGE_HOME_DIR = '.rpforge';
/** The dev identity's rpf home folder name: workspace builds and dev runs keep their data apart from the official one. */
export const RPFORGE_DEV_HOME_DIR = '.rpforge-dev';

/**
 * Which identity this rpf runs as. `RPFORGE_IDENTITY=dev` (set by the TurboForge workspace's `pnpm rpf-dev` and the
 * desktop app's dev builds) marks a build from the workspace source: it gets its own home and never updates itself
 * from npm. Anything else is the official identity.
 * @param env the environment (default: this process's)
 * @returns 'dev' or 'release'
 */
export function rpforgeIdentity(env: NodeJS.ProcessEnv = process.env): 'dev' | 'release' {
    return (env.RPFORGE_IDENTITY || '').trim().toLowerCase() === 'dev' ? 'dev' : 'release';
}

/**
 * The rpf home: RPFORGE_HOME when set, else ~/.rpforge, or ~/.rpforge-dev for the dev identity (rpforgeIdentity).
 * @param env the environment (default: this process's)
 * @param home the user's home folder (default: os.homedir())
 * @returns the folder holding profiles, credentials, the Forge lock, chats and caches
 */
export function rpforgeHome(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
    if (env.RPFORGE_HOME) return env.RPFORGE_HOME;
    return join(home, rpforgeIdentity(env) === 'dev' ? RPFORGE_DEV_HOME_DIR : RPFORGE_HOME_DIR);
}

export function storeError(message: string): ForgeError {
    return new ForgeError(0, 'credential_store', message);
}

/* ---------------- Keys ---------------- */

export interface KeyProvider {
    /** 'keyring' or 'env'. */
    readonly source: string;
    /** The key, or null when none is stored yet. */
    get(): Buffer | null;
    /** A new random key, stored (only called when no key and no file exist). */
    create(): Buffer;
}

function decodeKey(text: string, where: string): Buffer {
    const key = Buffer.from(String(text).trim(), 'base64');
    if (key.length !== 32) throw storeError(`The encryption key in ${where} is not 32 bytes of base64`);
    return key;
}

/** RPFORGE_KEY_SOURCE=env: the key comes from RPFORGE_ENCRYPTION_KEY and is never stored by rpforge. */
export class EnvKeyProvider implements KeyProvider {
    readonly source = 'env';
    get(): Buffer | null {
        const v = process.env.RPFORGE_ENCRYPTION_KEY || '';
        return v ? decodeKey(v, 'RPFORGE_ENCRYPTION_KEY') : null;
    }
    create(): Buffer {
        throw storeError(
            "RPFORGE_KEY_SOURCE=env needs RPFORGE_ENCRYPTION_KEY (32 random bytes, base64; e.g. node -e \"console.log(require('crypto').randomBytes(32).toString('base64'))\")"
        );
    }
}

let keyringModule: any;

/** @napi-rs/keyring, loaded on first use (a native addon: it may be missing on an unsupported platform). */
function keyring(): any {
    if (keyringModule === undefined) {
        try {
            keyringModule = createRequire(import.meta.url)('@napi-rs/keyring');
        } catch (e) {
            keyringModule = null;
            keyringLoadError = (e as Error).message;
        }
    }
    if (!keyringModule)
        throw storeError(
            `The OS keyring isn't available here (${keyringLoadError.split('\n')[0]}). Use RPFORGE_KEY_SOURCE=env with RPFORGE_ENCRYPTION_KEY, or settings from the environment alone (RP_INSTANCE, FORGE_AUTH, …).`
        );
    return keyringModule;
}
let keyringLoadError = '';

/** The OS keyring: Windows Credential Manager, macOS Keychain, Linux Secret Service. */
export class KeyringKeyProvider implements KeyProvider {
    readonly source = 'keyring';
    constructor(
        private service = KEYRING_SERVICE,
        private account = KEYRING_ACCOUNT
    ) {}
    private entry(): any {
        return new (keyring().Entry)(this.service, this.account);
    }
    get(): Buffer | null {
        let v: string | null;
        try {
            v = this.entry().getPassword();
        } catch (e) {
            const m = String((e as Error).message || e);
            if (/no (matching )?(entry|credential)|not found/i.test(m)) return null;
            throw storeError(`Could not read the key from the OS keyring: ${m.split('\n')[0]}`);
        }
        return v ? decodeKey(v, `the OS keyring (${this.service} / ${this.account})`) : null;
    }
    create(): Buffer {
        const key = randomBytes(32);
        try {
            this.entry().setPassword(key.toString('base64'));
        } catch (e) {
            throw storeError(
                `Could not store a key in the OS keyring: ${String((e as Error).message).split('\n')[0]}. Use RPFORGE_KEY_SOURCE=env with RPFORGE_ENCRYPTION_KEY instead.`
            );
        }
        return key;
    }
}

export function defaultKeyProvider(): KeyProvider {
    return /^env$/i.test(process.env.RPFORGE_KEY_SOURCE || '') ? new EnvKeyProvider() : new KeyringKeyProvider();
}

/* ---------------- Encryption ---------------- */

interface Envelope {
    format: number;
    iv: string;
    /** base64(ciphertext + 16-byte GCM tag). */
    data: string;
}

export function encrypt(key: Buffer, plain: string): Envelope {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([c.update(plain, 'utf8'), c.final(), c.getAuthTag()]);
    return { format: STORE_FORMAT, iv: iv.toString('base64'), data: data.toString('base64') };
}

export function decrypt(key: Buffer, env: Envelope): string {
    const iv = Buffer.from(env.iv, 'base64');
    const all = Buffer.from(env.data, 'base64');
    if (iv.length !== 12 || all.length < 16) throw new Error('malformed');
    const d = createDecipheriv('aes-256-gcm', key, iv);
    d.setAuthTag(all.subarray(all.length - 16));
    return Buffer.concat([d.update(all.subarray(0, all.length - 16)), d.final()]).toString('utf8');
}

/* ---------------- The store ---------------- */

/** Secret fields a profile can hold. */
export const SECRET_FIELDS = [
    'password',
    'clientSecret',
    'token',
    'apiKey',
    'keyPassphrase',
    'cookie',
    'userToken',
] as const;
export type SecretField = (typeof SECRET_FIELDS)[number];
export type Secrets = Partial<Record<SecretField, string>>;

export interface StoreContent {
    format: number;
    /** Per profile name. */
    secrets: Record<string, Secrets>;
    /** OAuth tokens by tokenKey (instance|kind|client|user), shared by profiles with the same identity. */
    tokens: Record<string, StoredToken>;
}

const empty = (): StoreContent => ({ format: STORE_FORMAT, secrets: {}, tokens: {} });

export class CredentialStore {
    readonly file: string;
    constructor(
        file?: string,
        readonly keys: KeyProvider = defaultKeyProvider()
    ) {
        this.file = file || join(rpforgeHome(), 'credentials.enc');
    }

    exists(): boolean {
        return existsSync(this.file);
    }

    /** The decrypted content (empty when there's no file yet). Never modifies the file. */
    read(): StoreContent {
        if (!existsSync(this.file)) return empty();
        let env: Envelope;
        try {
            env = JSON.parse(readFileSync(this.file, 'utf8'));
        } catch {
            throw storeError(
                `${this.file} is not a credentials file rpforge can read (not JSON). Nothing was changed.`
            );
        }
        if (!env || typeof env.format !== 'number' || !env.iv || !env.data)
            throw storeError(`${this.file} is not a credentials file rpforge can read. Nothing was changed.`);
        if (env.format > STORE_FORMAT)
            throw storeError(
                `${this.file} was written by a newer rpforge (format ${env.format}; this one reads up to ${STORE_FORMAT}): update rpforge (npm i -g @quixomatic/rpf).`
            );
        const key = this.keys.get();
        if (!key)
            throw storeError(
                this.keys.source === 'env'
                    ? `${this.file} exists but RPFORGE_ENCRYPTION_KEY is not set (RPFORGE_KEY_SOURCE=env). Set the key it was written with. Nothing was deleted.`
                    : `${this.file} exists but its key is missing from the OS keyring (service "${KEYRING_SERVICE}", account "${KEYRING_ACCOUNT}"). Restore that key, or use RPFORGE_KEY_SOURCE=env with the key the file was written with; to start over, move the file aside yourself. Nothing was deleted.`
            );
        let text: string;
        try {
            text = decrypt(key, env);
        } catch {
            throw storeError(
                `Could not decrypt ${this.file} with the ${this.keys.source === 'env' ? 'RPFORGE_ENCRYPTION_KEY' : 'OS keyring'} key (a different key, or a damaged file). Nothing was deleted; the previous copy is ${this.file}.prev when one exists.`
            );
        }
        const v = JSON.parse(text);
        // Format 1 is the only format so far; older formats would be migrated here (and written back on save).
        return { format: STORE_FORMAT, secrets: v.secrets || {}, tokens: v.tokens || {} };
    }

    /**
     * Write the whole content (atomic, owner-only; the previous file is kept as .prev).
     * @param content the secrets and tokens
     * @throws FormatTooNewError when the file on disk has a newer envelope format (nothing is changed)
     */
    write(content: StoreContent): void {
        // read() already refuses a newer envelope; a direct write must not replace one either.
        assertWritable(this.file, STORE_FORMAT);
        let key = this.keys.get();
        if (!key) {
            if (existsSync(this.file))
                throw storeError(
                    `${this.file} exists but its key is missing: not overwriting it. Restore the key (see rpforge doctor).`
                );
            key = this.keys.create();
        }
        const dir = dirname(this.file);
        if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
        const body = JSON.stringify(encrypt(key, JSON.stringify({ ...content, format: STORE_FORMAT }))) + '\n';
        const tmp = `${this.file}.${process.pid}.tmp`;
        writeFileSync(tmp, body, { mode: 0o600 });
        if (existsSync(this.file)) copyFileSync(this.file, this.file + '.prev');
        replaceFile(tmp, this.file);
        try {
            chmodSync(this.file, 0o600);
            if (existsSync(this.file + '.prev')) chmodSync(this.file + '.prev', 0o600);
        } catch {
            // Windows: the file lives in the user's profile, which only they can read.
        }
    }

    update(fn: (c: StoreContent) => void): void {
        const c = this.read();
        fn(c);
        this.write(c);
    }

    secrets(profile: string): Secrets {
        return this.read().secrets[profile] || {};
    }

    setSecrets(profile: string, secrets: Secrets): void {
        this.update((c) => {
            const clean: Secrets = {};
            for (const f of SECRET_FIELDS) if (secrets[f]) clean[f] = secrets[f];
            c.secrets[profile] = clean;
        });
    }

    removeProfile(profile: string, tokenKeys: string[] = []): void {
        if (!this.exists()) return;
        this.update((c) => {
            delete c.secrets[profile];
            for (const k of tokenKeys) delete c.tokens[k];
        });
    }

    /** The TokenStore the sign-in providers use (re-reads the file on every load, so processes share tokens). */
    tokenStore(): TokenStore {
        return {
            where: this.file,
            load: (key: string) => this.read().tokens[key] || null,
            save: (key: string, t: StoredToken | null) =>
                this.update((c) => {
                    if (t) c.tokens[key] = t;
                    else delete c.tokens[key];
                }),
        };
    }
}

/** Tokens for one run only (pure env mode, or a profile run with --no-store). */
export function memoryTokenStore(): TokenStore {
    const m = new Map<string, StoredToken>();
    return {
        where: 'memory (this run only)',
        load: (k) => m.get(k) || null,
        save: (k, t) => {
            if (t) m.set(k, t);
            else m.delete(k);
        },
    };
}
