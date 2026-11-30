/**
 * Profiles and the credential store, offline (no instance, no OS keyring: an in-memory key provider and the
 * env key mode): encryption round trip, wrong key and missing key never delete, newer formats refused, atomic
 * writes with .prev, tokens shared through the store, and the profile resolution order (flags > env > workspace
 * > default), including pure env mode and ambiguous workspaces.
 *
 *   bun run test/profiles.ts
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import {
    AmbiguousProfile,
    CredentialStore,
    EnvKeyProvider,
    decrypt,
    encrypt,
    findWorkspace,
    normalizeInstance,
    pickProfile,
    profileTokenKey,
    readProfiles,
    resolveConfig,
    rpforgeHome,
    rpforgeIdentity,
    writeProfiles,
    type KeyProvider,
    type ProfilesFile,
} from '#src/index.ts';
import { configProblem } from '#src/config.ts';
import { loadToken, saveToken, tokenKey } from '#src/auth.ts';

let failures = 0;
function ok(label: string, cond: unknown, detail?: unknown): void {
    if (!cond) failures++;
    console.log(
        `${cond ? 'PASS' : 'FAIL'}  ${label}${cond ? '' : '  ' + String(JSON.stringify(detail)).slice(0, 400)}`
    );
}
function throws(fn: () => unknown): Error | null {
    try {
        fn();
        return null;
    } catch (e) {
        return e as Error;
    }
}

class MemoryKeys implements KeyProvider {
    readonly source = 'keyring';
    key: Buffer | null = null;
    creates = 0;
    get() {
        return this.key;
    }
    create() {
        this.creates++;
        this.key = randomBytes(32);
        return this.key;
    }
}

const TMP = mkdtempSync(join(tmpdir(), 'rpforge-profiles-'));
const SECRET = 'pa55-w0rd-xyz';

try {
    /* ---------------- encryption ---------------- */
    const k = randomBytes(32);
    const env1 = encrypt(k, 'hello');
    const env2 = encrypt(k, 'hello');
    ok('encrypt: a fresh IV per write', env1.iv !== env2.iv && env1.data !== env2.data);
    ok('decrypt: round trip', decrypt(k, env1) === 'hello');
    ok('decrypt: wrong key fails', !!throws(() => decrypt(randomBytes(32), env1)));
    const tampered = {
        ...env1,
        data: Buffer.from(Buffer.from(env1.data, 'base64').map((b, i) => (i === 0 ? b ^ 1 : b))).toString('base64'),
    };
    ok('decrypt: tampered data fails (GCM tag)', !!throws(() => decrypt(k, tampered)));

    /* ---------------- the store ---------------- */
    const file = join(TMP, 'home', 'credentials.enc');
    const keys = new MemoryKeys();
    const store = new CredentialStore(file, keys);
    ok(
        'store: empty without a file (no key needed)',
        Object.keys(store.read().secrets).length === 0 && keys.creates === 0
    );
    store.setSecrets('dev', { password: SECRET, token: '' });
    ok('store: first write creates the key', keys.creates === 1 && existsSync(file));
    const raw = readFileSync(file, 'utf8');
    ok('store: file is encrypted (no secret, no profile name in clear)', !raw.includes(SECRET) && !raw.includes('dev'));
    ok('store: format 1 envelope', JSON.parse(raw).format === 1);
    ok(
        'store: secrets read back, empty fields dropped',
        store.secrets('dev').password === SECRET && !('token' in store.secrets('dev'))
    );
    store.setSecrets('ci', { apiKey: 'k-1' });
    ok('store: previous file kept as .prev', existsSync(file + '.prev'));
    ok('store: two profiles', store.secrets('ci').apiKey === 'k-1' && store.secrets('dev').password === SECRET);

    const wrong = new CredentialStore(file, Object.assign(new MemoryKeys(), { key: randomBytes(32) }));
    let e = throws(() => wrong.read());
    ok(
        'store: wrong key → explains, file kept',
        !!e && /Could not decrypt/.test(e.message) && existsSync(file),
        e && e.message
    );
    ok('store: wrong key error has no secret', !!e && !e.message.includes(SECRET));
    e = throws(() => wrong.setSecrets('x', { password: 'y' }));
    ok('store: wrong key → no write either', !!e && store.secrets('dev').password === SECRET);

    const lost = new CredentialStore(file, new MemoryKeys());
    e = throws(() => lost.read());
    ok(
        'store: missing key with a file → "restore the key", nothing deleted',
        !!e && /key is missing/.test(e.message) && existsSync(file),
        e && e.message
    );
    e = throws(() => lost.setSecrets('x', { password: 'y' }));
    ok('store: missing key → refuses to overwrite (no new key made)', !!e && (lost.keys as MemoryKeys).creates === 0);

    const newer = join(TMP, 'newer.enc');
    writeFileSync(newer, JSON.stringify({ format: 2, iv: 'x', data: 'y' }));
    e = throws(() => new CredentialStore(newer, keys).read());
    ok('store: a newer format is refused with "update rpforge"', !!e && /newer rpforge/.test(e.message));

    // env key mode
    const prevSource = process.env.RPFORGE_ENCRYPTION_KEY;
    process.env.RPFORGE_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    const envStore = new CredentialStore(join(TMP, 'env.enc'), new EnvKeyProvider());
    envStore.setSecrets('ci', { token: 't-1' });
    ok(
        'env key: round trip',
        new CredentialStore(join(TMP, 'env.enc'), new EnvKeyProvider()).secrets('ci').token === 't-1'
    );
    process.env.RPFORGE_ENCRYPTION_KEY = 'c2hvcnQ=';
    e = throws(() => envStore.read());
    ok('env key: a short key is refused', !!e && /32 bytes/.test(e.message));
    delete process.env.RPFORGE_ENCRYPTION_KEY;
    e = throws(() => envStore.read());
    ok(
        'env key: unset with a file → explains, nothing deleted',
        !!e && /RPFORGE_ENCRYPTION_KEY is not set/.test(e.message) && existsSync(join(TMP, 'env.enc'))
    );
    if (prevSource !== undefined) process.env.RPFORGE_ENCRYPTION_KEY = prevSource;

    /* ---------------- tokens through the store ---------------- */
    const profiles: ProfilesFile = {
        format: 1,
        default: 'dev',
        defaults: {},
        profiles: {
            dev: { instance: 'https://dev189813.service-now.com', kind: 'basic', user: 'james' },
            code: { instance: 'https://dev189813.service-now.com', kind: 'oauth-code' },
            other: { instance: 'https://dev999.service-now.com', kind: 'apikey' },
            other2: { instance: 'https://dev999.service-now.com', kind: 'bearer' },
        },
    };
    const cwd = join(TMP, 'nowhere');
    mkdirSync(cwd, { recursive: true });
    const r = resolveConfig({ profile: 'code', profiles, store, env: {}, dir: cwd });
    const t = {
        accessToken: 'at',
        refreshToken: 'rt',
        expiresAt: Date.now() + 60000,
        savedAt: Date.now(),
        kind: 'oauth-code' as const,
    };
    saveToken(r.config, t);
    ok(
        'tokens: saved into the encrypted store',
        store.read().tokens[tokenKey(r.config)].refreshToken === 'rt' && !readFileSync(file, 'utf8').includes('"rt"')
    );
    const r2 = resolveConfig({ profile: 'code', profiles, store, env: {}, dir: cwd });
    ok(
        'tokens: a second process reads them back',
        !!loadToken(r2.config) && loadToken(r2.config)!.accessToken === 'at'
    );
    ok('tokens: profileTokenKey matches', profileTokenKey(profiles.profiles.code) === tokenKey(r.config));
    ok('oauth-code: default client id', r.config.oauth.clientId === 'react-portal-forge-mcp');
    const mem = resolveConfig({ profile: 'code', profiles, store, env: {}, dir: cwd, noStore: true });
    ok('tokens: --no-store keeps them in memory', !loadToken(mem.config));

    /* ---------------- resolution order ---------------- */
    let pr = resolveConfig({ profiles, store, env: {}, dir: cwd });
    ok(
        'default profile',
        pr.profile === 'dev' &&
            pr.config.user === 'james' &&
            pr.config.password === SECRET &&
            pr.config.auth === 'basic',
        pr
    );
    ok('config from a profile has no problem', configProblem(pr.config) === '');
    pr = resolveConfig({ profile: 'dev', profiles, store, env: { RP_USER: 'override' }, dir: cwd });
    ok('env overrides a field of an explicit profile', pr.config.user === 'override' && pr.why === '--profile');
    pr = resolveConfig({ profiles, store, env: { RP_USER: 'stray', FORGE_DRY_RUN: '1' }, dir: cwd });
    ok(
        'env identity never mixes into an implicit profile; run settings do',
        pr.config.user === 'james' && pr.config.forceDryRun
    );
    pr = resolveConfig({ profiles, store, env: { RPFORGE_PROFILE: 'dev' }, dir: cwd });
    ok('RPFORGE_PROFILE picks', pr.profile === 'dev' && pr.why === 'RPFORGE_PROFILE');
    pr = resolveConfig({ profiles, store, env: { RP_INSTANCE: 'dev1', RP_USER: 'u', RP_PASSWORD: 'p' }, dir: cwd });
    ok(
        'pure env mode: RP_INSTANCE without a profile choice',
        pr.profile === '' && pr.mode === 'env' && pr.config.instance === 'https://dev1' && pr.config.user === 'u'
    );
    pr = resolveConfig({ profiles, store, env: {}, dir: cwd, instance: 'dev2', kind: 'bearer' });
    ok(
        '--instance: one-off run, bare name → service-now.com URL',
        pr.mode === 'flags' && pr.config.instance === 'https://dev2.service-now.com' && pr.config.auth === 'bearer'
    );
    e = throws(() => resolveConfig({ profile: 'nope', profiles, store, env: {}, dir: cwd }));
    ok('unknown profile → profile_unknown', !!e && (e as any).code === 'profile_unknown');
    e = throws(() => resolveConfig({ profiles: { ...profiles, profiles: {}, default: '' }, store, env: {}, dir: cwd }));
    ok('no profile and no env → no_profile', !!e && (e as any).code === 'no_profile');

    // workspace matching
    const ws = join(TMP, 'ws', 'deep', 'er');
    mkdirSync(ws, { recursive: true });
    writeFileSync(join(TMP, 'ws', 'forge.workspace.json'), JSON.stringify({ format: 1, instances: { dev999: {} } }));
    ok('findWorkspace walks up', findWorkspace(ws) === join(TMP, 'ws'));
    e = throws(() => pickProfile({ profiles, env: {}, dir: ws }));
    ok(
        'workspace with two matching profiles → ambiguous with the list',
        e instanceof AmbiguousProfile && (e as AmbiguousProfile).candidates.length === 2
    );
    const one = { ...profiles, profiles: { ...profiles.profiles } };
    delete one.profiles.other2;
    let pk = pickProfile({ profiles: one, env: {}, dir: ws });
    ok(
        'workspace picks the profile of its instance over the default',
        pk.name === 'other' && /tracks dev999/.test(pk.why),
        pk
    );
    pk = pickProfile({ profile: 'dev', profiles: one, env: {}, dir: ws });
    ok('--profile beats the workspace', pk.name === 'dev');

    /* ---------------- config.json ---------------- */
    const pfile = join(TMP, 'home', 'config.json');
    writeProfiles(profiles, pfile);
    const back = readProfiles(pfile);
    ok('config.json round trip', back.default === 'dev' && back.profiles.code.kind === 'oauth-code');
    ok('config.json has no secrets', !readFileSync(pfile, 'utf8').includes(SECRET));
    writeFileSync(pfile, JSON.stringify({ format: 9 }));
    ok('config.json from a newer rpforge refused', !!throws(() => readProfiles(pfile)));
    ok(
        'normalizeInstance',
        normalizeInstance('dev1') === 'https://dev1.service-now.com' &&
            normalizeInstance('https://x.y/') === 'https://x.y'
    );

    /* ---------------- the rpf home and the dev identity ---------------- */
    const user = join(TMP, 'user');
    ok('home: ~/.rpforge by default', rpforgeHome({}, user) === join(user, '.rpforge'));
    ok(
        'home: RPFORGE_IDENTITY=dev uses ~/.rpforge-dev',
        rpforgeHome({ RPFORGE_IDENTITY: 'dev' }, user) === join(user, '.rpforge-dev') &&
            rpforgeIdentity({ RPFORGE_IDENTITY: ' Dev ' }) === 'dev'
    );
    ok(
        'home: RPFORGE_HOME beats the identity',
        rpforgeHome({ RPFORGE_IDENTITY: 'dev', RPFORGE_HOME: join(TMP, 'x') }, user) === join(TMP, 'x')
    );
    ok(
        'home: any other identity value is the official one',
        rpforgeIdentity({ RPFORGE_IDENTITY: 'release' }) === 'release' && rpforgeIdentity({}) === 'release'
    );
} finally {
    rmSync(TMP, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
