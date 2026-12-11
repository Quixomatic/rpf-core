import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { AUTH_KINDS, buildConfig, type AuthMode, type Config } from '#src/config.ts';
import { ForgeError } from '#src/errors.ts';
import { assertWritable } from '#src/format.ts';
import { replaceFile } from '#src/fs-replace.ts';
import { MANIFEST } from '#src/workspace/layout.ts';
import { instanceKey } from '#src/workspace/manifest.ts';
import { tokenKey, type TokenStore } from '#src/auth.ts';
import { CredentialStore, memoryTokenStore, rpforgeHome, type Secrets } from './store.ts';

/**
 * Profiles (.plans/rp-cli.md §3): named instance + sign-in settings, like snc / now-sdk profiles. The non-secret
 * part lives in ~/.rpforge/config.json; secrets and OAuth tokens in the encrypted credentials.enc (store.ts).
 *
 * Resolution, highest first (§3.4):
 * 1. command flags (--instance, --kind for one-off runs; --profile picks the profile);
 * 2. the environment's RP_* / FORGE_* names (the same ones forge-mcp reads); RPFORGE_PROFILE picks a profile.
 *    The environment alone is a complete configuration (CI, containers): no profile and no store needed;
 * 3. the workspace's instance: inside a workspace (forge.workspace.json) and without an explicit profile, the
 *    profile whose instance the manifest tracks;
 * 4. the default profile.
 */

export const PROFILES_FORMAT = 1;
export const PROFILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export interface Profile {
    instance: string;
    kind: AuthMode;
    user?: string;
    clientId?: string;
    scope?: string;
    redirectUri?: string;
    apiKeyHeader?: string;
    /** Client certificate PEM files (mtls, or a certificate under any kind). */
    cert?: string;
    key?: string;
    ca?: string;
    /** Where `init` puts new workspaces for this profile ('.', './apps', …; Decision 9). */
    dir?: string;
    /** Last successful check against the instance (ISO time). */
    verifiedAt?: string;
    /** Who Forge ran as at that check. */
    verifiedAs?: string;
}

export interface ProfilesFile {
    format: number;
    default: string;
    /** Settings that aren't per profile (e.g. the default workspace folder, Decision 9). */
    defaults: { dir?: string; /** false turns the once-a-day update check off. */ updateCheck?: boolean };
    profiles: Record<string, Profile>;
}

export function profilesFile(): string {
    return join(rpforgeHome(), 'config.json');
}

export function readProfiles(file = profilesFile()): ProfilesFile {
    if (!existsSync(file)) return { format: PROFILES_FORMAT, default: '', defaults: {}, profiles: {} };
    let v: any;
    try {
        v = JSON.parse(readFileSync(file, 'utf8'));
    } catch (e) {
        throw new ForgeError(
            0,
            'profiles_unreadable',
            `${file} is not valid JSON (${(e as Error).message}). Nothing was changed.`
        );
    }
    if (v && typeof v.format === 'number' && v.format > PROFILES_FORMAT)
        throw new ForgeError(
            0,
            'profiles_unreadable',
            `${file} was written by a newer rpforge (format ${v.format}): update rpforge (npm i -g @quixomatic/rpf).`
        );
    return {
        format: PROFILES_FORMAT,
        default: (v && v.default) || '',
        defaults: (v && v.defaults) || {},
        profiles: (v && v.profiles) || {},
    };
}

/**
 * Writes config.json (atomic, owner-only), stamped with this build's format.
 * @param p the profiles content
 * @param file the config file (default: the rpf home's config.json)
 * @throws FormatTooNewError when the file on disk was written by a newer rpf or Forge app (nothing is changed)
 */
export function writeProfiles(p: ProfilesFile, file = profilesFile()): void {
    // The npm rpf and the desktop app's bundled rpf share this file: never flatten a newer one's format.
    assertWritable(file, PROFILES_FORMAT);
    const dir = dirname(file);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ ...p, format: PROFILES_FORMAT }, null, 4) + '\n', { mode: 0o600 });
    replaceFile(tmp, file);
    try {
        chmodSync(file, 0o600);
    } catch {
        // Windows: the user's profile folder is private already.
    }
}

/** https://<name>.service-now.com from a bare instance name; a URL is kept (trailing slashes dropped). */
export function normalizeInstance(v: string): string {
    const s = String(v || '')
        .trim()
        .replace(/\/+$/, '');
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    if (/^[a-z0-9-]+$/i.test(s)) return `https://${s}.service-now.com`;
    return `https://${s}`;
}

/**
 * A profile name suggested by an instance, so adding one can take just the URL: the host's first label
 * (https://acme-dev.service-now.com → acme-dev), cut to PROFILE_NAME's rules.
 * @param instance an instance name or URL
 * @returns the suggestion, or '' when nothing usable is left
 */
export function profileNameFor(instance: string): string {
    const url = normalizeInstance(instance);
    if (!url) return '';
    let host = '';
    try {
        host = new URL(url).hostname;
    } catch {
        return '';
    }
    // An IP address or localhost keeps its whole host, a real instance its first label.
    const label = /^[\d.]+$/.test(host) || host === 'localhost' ? host : host.split('.')[0]!;
    const name = label
        .replace(/[^A-Za-z0-9._-]/g, '-')
        .replace(/^[^A-Za-z0-9]+/, '')
        .slice(0, 64);
    return PROFILE_NAME.test(name) ? name : '';
}

/**
 * Whether a CLI argument is an instance URL rather than a profile name (`rpf auth add https://acme.service-now.com`).
 * Bare words stay names, since "dev12345" is a valid name and a valid instance alike.
 * @param v the argument
 * @returns true for a URL or a dotted host name
 */
export function looksLikeInstance(v: string): boolean {
    return /^https?:\/\//i.test(v) || /\.service-now\.com\/?$/i.test(v);
}

/* ---------------- Settings names ---------------- */

/** Profile fields → the RP_* / FORGE_* setting each one stands for. */
const FIELD_SETTINGS: Record<string, string> = {
    instance: 'RP_INSTANCE',
    kind: 'FORGE_AUTH',
    user: 'RP_USER',
    clientId: 'RP_OAUTH_CLIENT_ID',
    scope: 'RP_OAUTH_SCOPE',
    redirectUri: 'RP_OAUTH_REDIRECT_URI',
    apiKeyHeader: 'RP_API_KEY_HEADER',
    cert: 'RP_CLIENT_CERT',
    key: 'RP_CLIENT_KEY',
    ca: 'RP_CA_CERT',
};
/** Secret fields → setting names. */
export const SECRET_SETTINGS: Record<keyof Secrets, string> = {
    password: 'RP_PASSWORD',
    clientSecret: 'RP_OAUTH_CLIENT_SECRET',
    token: 'RP_TOKEN',
    apiKey: 'RP_API_KEY',
    keyPassphrase: 'RP_CLIENT_KEY_PASSPHRASE',
    cookie: 'RP_COOKIE',
    userToken: 'RP_USER_TOKEN',
};

/** The secrets each kind needs (required) or may use (optional). A client certificate passphrase fits any kind. */
export const KIND_SECRETS: Record<AuthMode, { required: (keyof Secrets)[]; optional: (keyof Secrets)[] }> = {
    basic: { required: ['password'], optional: [] },
    'oauth-password': { required: ['password'], optional: ['clientSecret'] },
    'oauth-client': { required: ['clientSecret'], optional: [] },
    'oauth-code': { required: [], optional: ['clientSecret'] },
    bearer: { required: ['token'], optional: [] },
    apikey: { required: ['apiKey'], optional: [] },
    mtls: { required: [], optional: [] },
    session: { required: ['cookie', 'userToken'], optional: [] },
};

/** Settings that pick the instance and sign-in from the environment (pure env mode when RP_INSTANCE is set). */
const ENV_NAMES = Object.values(FIELD_SETTINGS).concat(Object.values(SECRET_SETTINGS), [
    'FORGE_TOKEN_STORE',
    'FORGE_DRY_RUN',
    'FORGE_TIMEOUT_MS',
    'RP_OAUTH_TOKEN_URL',
    'RP_OAUTH_AUTHORIZE_URL',
]);

/* ---------------- Workspace discovery ---------------- */

/** The nearest folder at or above `from` that has a forge.workspace.json (as git finds .git), or ''. */
export function findWorkspace(from: string): string {
    let d = resolve(from);
    for (;;) {
        if (existsSync(join(d, MANIFEST))) return d;
        const up = dirname(d);
        if (up === d) return '';
        d = up;
    }
}

/** The instance keys (dev12345) a workspace's manifest tracks. */
export function workspaceInstances(dir: string): string[] {
    try {
        const m = JSON.parse(readFileSync(join(dir, MANIFEST), 'utf8'));
        return Object.keys((m && m.instances) || {});
    } catch {
        return [];
    }
}

/* ---------------- Resolution ---------------- */

export interface ResolveInput {
    /** --profile. */
    profile?: string;
    /** --instance / --kind for a one-off run. */
    instance?: string;
    kind?: string;
    /** The folder to look for a workspace in (--dir, else cwd). */
    dir?: string;
    env?: Record<string, string | undefined>;
    profiles?: ProfilesFile;
    store?: CredentialStore;
    /** Keep OAuth tokens in memory only (no store reads or writes for tokens). */
    noStore?: boolean;
}

export interface Resolved {
    /** The profile used ('' = none: pure env or flags). */
    profile: string;
    /** Why this profile (or none) was picked, for doctor and auth status. */
    why: string;
    /** 'profile' | 'env' | 'flags'. */
    mode: 'profile' | 'env' | 'flags';
    /** The workspace folder found (''= none). */
    workspace: string;
    config: Config;
}

export class AmbiguousProfile extends ForgeError {
    constructor(
        message: string,
        readonly candidates: string[]
    ) {
        super(0, 'profile_ambiguous', message, { candidates });
    }
}

/** Pick the profile (or none) per the resolution order. Throws for an unknown name or an ambiguous workspace. */
export function pickProfile(input: ResolveInput): { name: string; why: string; workspace: string } {
    const env = input.env || process.env;
    const p = input.profiles || readProfiles();
    const named = input.profile || env.RPFORGE_PROFILE || '';
    const workspace = findWorkspace(input.dir || process.cwd());
    if (named) {
        if (!p.profiles[named])
            throw new ForgeError(
                0,
                'profile_unknown',
                `No profile "${named}" (profiles: ${Object.keys(p.profiles).join(', ') || 'none; add one with rpforge auth add'})`
            );
        return { name: named, why: input.profile ? '--profile' : 'RPFORGE_PROFILE', workspace };
    }
    // Pure env (or flags): an instance given outside any profile means the profile store isn't consulted.
    if (input.instance || env.RP_INSTANCE)
        return { name: '', why: input.instance ? '--instance' : 'RP_INSTANCE in the environment', workspace };
    if (workspace) {
        const keys = workspaceInstances(workspace);
        const hits = Object.keys(p.profiles).filter((n) => keys.includes(instanceKey(p.profiles[n].instance)));
        if (hits.length === 1)
            return {
                name: hits[0],
                why: `the workspace ${workspace} tracks ${instanceKey(p.profiles[hits[0]].instance)}`,
                workspace,
            };
        if (hits.length > 1) {
            if (p.default && hits.includes(p.default))
                return { name: p.default, why: `the default profile (one of the workspace's instances)`, workspace };
            throw new AmbiguousProfile(
                `The workspace ${workspace} matches several profiles (${hits.join(', ')}): pass --profile`,
                hits
            );
        }
    }
    if (p.default && p.profiles[p.default]) return { name: p.default, why: 'the default profile', workspace };
    const names = Object.keys(p.profiles);
    if (names.length === 1) return { name: names[0], why: 'the only profile', workspace };
    return { name: '', why: names.length ? 'no default profile' : 'no profiles', workspace };
}

/**
 * The settings lookup for a profile: flags > env > profile (+ its secrets). The environment overrides single
 * fields of an explicitly chosen profile; it never mixes into a profile picked implicitly (that would be pure env).
 */
export function profileSettings(
    profile: Profile | null,
    secrets: Secrets,
    flags: { instance?: string; kind?: string },
    env: Record<string, string | undefined>
): (name: string) => string {
    const own: Record<string, string> = {};
    if (profile) {
        for (const [field, name] of Object.entries(FIELD_SETTINGS)) {
            const v = (profile as any)[field];
            if (v) own[name] = String(v);
        }
        for (const [field, name] of Object.entries(SECRET_SETTINGS)) {
            const v = (secrets as any)[field];
            if (v) own[name] = String(v);
        }
    }
    return (name: string) => {
        if (name === 'RP_INSTANCE' && flags.instance) return normalizeInstance(flags.instance);
        if (name === 'FORGE_AUTH' && flags.kind) return flags.kind;
        const e = env[name];
        if (e !== undefined && e !== '' && ENV_NAMES.includes(name)) return e;
        return own[name] || '';
    };
}

/** The finished Config for a command: profile, flags and environment resolved, OAuth tokens in the right store. */
export function resolveConfig(input: ResolveInput, extra: Partial<Config> = {}): Resolved {
    const env = input.env || process.env;
    const profiles = input.profiles || readProfiles();
    const pick = pickProfile({ ...input, env, profiles });
    const profile = pick.name ? profiles.profiles[pick.name] : null;
    if (!profile && !input.instance && !env.RP_INSTANCE)
        throw new ForgeError(
            0,
            'no_profile',
            Object.keys(profiles.profiles).length
                ? `Several profiles and no default: pass --profile (${Object.keys(profiles.profiles).join(', ')}) or set one with rpforge auth use <name>`
                : 'No profile yet: add one with rpforge auth add (or set RP_INSTANCE and the sign-in settings in the environment)'
        );
    const store = input.store || (profile ? new CredentialStore() : null);
    const kind = (input.kind || (profile && profile.kind) || '') as AuthMode;
    // Secrets are read only when the kind needs them (an oauth-code or mtls profile works without the keyring).
    const needs = kind && KIND_SECRETS[kind] ? KIND_SECRETS[kind].required.concat(KIND_SECRETS[kind].optional) : [];
    const secrets: Secrets =
        profile && store && (needs.length || (profile.cert && profile.key)) && store.exists()
            ? store.secrets(pick.name)
            : {};
    const explicit = pick.why === '--profile' || pick.why === 'RPFORGE_PROFILE';
    // Run settings (dry run, timeout) always come from the environment; identity and secrets only for an explicit
    // profile (or none), so a stray RP_USER never mixes into a profile picked by default.
    const runEnv: Record<string, string | undefined> = {
        FORGE_DRY_RUN: env.FORGE_DRY_RUN,
        FORGE_TIMEOUT_MS: env.FORGE_TIMEOUT_MS,
    };
    const source = profileSettings(
        profile,
        secrets,
        { instance: input.instance, kind: input.kind },
        !profile || explicit ? env : runEnv
    );
    let tokens: TokenStore;
    if (input.noStore || !profile || !store) tokens = memoryTokenStore();
    else tokens = store.tokenStore();
    const config = buildConfig(source, { tokens, ...extra });
    return {
        profile: pick.name,
        why: pick.why,
        mode: profile ? 'profile' : input.instance ? 'flags' : 'env',
        workspace: pick.workspace,
        config,
    };
}

/** The token key a profile's OAuth tokens are stored under (for logout / remove). */
export function profileTokenKey(profile: Profile, secrets: Secrets = {}): string {
    const c = buildConfig(profileSettings(profile, secrets, {}, {}));
    return tokenKey(c);
}

export function isAuthKind(v: string): v is AuthMode {
    return (AUTH_KINDS as readonly string[]).includes(v);
}
