import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import type { TokenStore } from './auth.ts';

/**
 * Settings resolve through a lookup by name (RP_INSTANCE, FORGE_AUTH, RP_USER, …). forge-mcp reads the environment
 * (Claude Code passes it from .mcp.json's `env`) with its gitignored .env file as the fallback for anything empty or
 * unset (loadConfig). rpforge builds the same lookup from flags, env and a saved profile (buildConfig). Nothing here
 * is ever logged.
 */

/** A `.env` file as name → value (comments and blank lines skipped, surrounding quotes removed). */
export function readEnvFile(file: string): Record<string, string> {
    if (!file || !existsSync(file)) return {};
    const out: Record<string, string> = {};
    for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        const eq = line.indexOf('=');
        if (eq < 1) continue;
        let value = line.slice(eq + 1).trim();
        if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
            value = value.slice(1, -1);
        out[line.slice(0, eq).trim()] = value;
    }
    return out;
}

/** One setting by name ('' = unset). */
export type SettingSource = (name: string) => string;

/** process.env first (non-empty values), then the file's values. */
export function envSource(envFile?: string): SettingSource {
    const fileEnv = envFile ? readEnvFile(envFile) : {};
    return (name: string) => {
        const v = process.env[name];
        return v !== undefined && v !== '' ? v : fileEnv[name] || '';
    };
}

/**
 * How forge-mcp signs in (FORGE_AUTH). Every kind resolves to a real ServiceNow user, whose Studio roles Forge
 * enforces (.plans/forge-local-workspace.md §13):
 * - basic: RP_USER / RP_PASSWORD on every request;
 * - oauth-password: the OAuth password grant (resource owner) for RP_USER, through an Application Registry client;
 * - oauth-client: the client credentials grant; the token runs as the client's "OAuth Application User";
 * - oauth-code: authorization code + PKCE in a browser (`forge-mcp auth login`), then refresh tokens;
 * - bearer: an access token you supply (RP_TOKEN), sent as is;
 * - apikey: an inbound REST API key (RP_API_KEY, header x-sn-apikey), mapped to its user on the instance;
 * - mtls: a client certificate only (RP_CLIENT_CERT / RP_CLIENT_KEY), mapped to a user on the instance;
 * - session: a browser session (RP_COOKIE + RP_USER_TOKEN, the page's g_ck).
 * A client certificate (RP_CLIENT_CERT) is presented with any kind, so mTLS can also sit under another method.
 */
export const AUTH_KINDS = [
    'basic',
    'oauth-password',
    'oauth-client',
    'oauth-code',
    'bearer',
    'apikey',
    'mtls',
    'session',
] as const;
export type AuthMode = (typeof AUTH_KINDS)[number];

export interface Config {
    instance: string;
    auth: AuthMode;
    /** FORGE_AUTH was set explicitly (otherwise the kind is inferred from which settings are present). */
    authExplicit: boolean;
    user: string;
    password: string;
    token: string;
    cookie: string;
    userToken: string;
    oauth: {
        clientId: string;
        clientSecret: string;
        scope: string;
        /** Loopback redirect for oauth-code; must match the client's Redirect URL on the instance. */
        redirectUri: string;
        tokenUrl: string;
        authorizeUrl: string;
    };
    apiKey: string;
    apiKeyHeader: string;
    tls: {
        certFile: string;
        keyFile: string;
        passphrase: string;
        caFile: string;
    };
    /** Where OAuth tokens are cached (outside the repo; FORGE_TOKEN_STORE). */
    tokenStore: string;
    forceDryRun: boolean;
    timeoutMs: number;
    /** FORGE_AUTH as given ('' = unset), so configProblem can name a misspelled kind. */
    authSetting?: string;
    /**
     * Where OAuth tokens live instead of the `tokenStore` JSON file (rpforge: the encrypted credential store).
     * Unset = the file, as forge-mcp always did.
     */
    tokens?: TokenStore;
    /** The sign-in command named in "not signed in" errors (default: forge-mcp's). */
    loginCommand?: string;
    /** Sent as X-RP-Client-Version on Forge calls when set (e.g. "rpforge/0.1.0"); forge-mcp sends none. */
    clientVersion?: string;
    /**
     * Sent as X-RP-Client: forge-mcp (the default) or rpforge (derived from an rpforge/… clientVersion). The instance
     * applies the Forge kill switch to both.
     */
    clientName?: 'forge-mcp' | 'rpforge';
}

/** forge-mcp's sign-in command, the default in messages. */
export const FORGE_MCP_LOGIN = '`forge-mcp auth login` (bun run auth login in packages/forge-mcp)';

/**
 * The public PKCE client React Portal installs (src/fluent/forge/oauth-client.now.ts, "Forge MCP"). oauth-code uses it
 * when RP_OAUTH_CLIENT_ID is unset; the password and client grants need a confidential client of your own.
 */
export const FORGE_OAUTH_CLIENT_ID = 'react-portal-forge-mcp';

/**
 * The loopback redirect the React Portal client is registered with (its Redirect URL on the instance). The platform
 * matches it exactly, so the built-in sign-in always listens here; another redirect needs a client of your own.
 */
export const FORGE_OAUTH_REDIRECT_URI = 'http://localhost:8765/callback';

/** What the sign-in pickers call the built-in client, so the CLI and Forge name it the same way. */
export const FORGE_OAUTH_CLIENT_LABEL = 'React Portal sign-in (installed with React Portal)';

/**
 * Whether a configuration signs in through the client React Portal installs (oauth-code with no client of its own).
 * @param c the resolved configuration
 * @returns true for the built-in "React Portal sign-in"
 */
export function usesBuiltInClient(c: Config): boolean {
    return c.auth === 'oauth-code' && c.oauth.clientId === FORGE_OAUTH_CLIENT_ID;
}

function inferAuth(setting: SettingSource): AuthMode {
    if (setting('RP_TOKEN')) return 'bearer';
    if (setting('RP_COOKIE')) return 'session';
    if (setting('RP_API_KEY')) return 'apikey';
    return 'basic';
}

/** The Config a settings lookup describes (forge-mcp: env + .env file; rpforge: flags, env and the profile). */
export function buildConfig(setting: SettingSource, extra: Partial<Config> = {}): Config {
    const raw = setting('RP_INSTANCE').replace(/\/+$/, '');
    const instance = raw && !/^https?:\/\//.test(raw) ? `https://${raw}` : raw;
    const wanted = setting('FORGE_AUTH').toLowerCase();
    const auth = (AUTH_KINDS as readonly string[]).includes(wanted) ? (wanted as AuthMode) : inferAuth(setting);
    return {
        instance,
        auth,
        authExplicit: !!wanted,
        user: setting('RP_USER'),
        password: setting('RP_PASSWORD'),
        token: setting('RP_TOKEN'),
        cookie: setting('RP_COOKIE'),
        userToken: setting('RP_USER_TOKEN'),
        oauth: {
            clientId: setting('RP_OAUTH_CLIENT_ID') || (auth === 'oauth-code' ? FORGE_OAUTH_CLIENT_ID : ''),
            clientSecret: setting('RP_OAUTH_CLIENT_SECRET'),
            scope: setting('RP_OAUTH_SCOPE'),
            redirectUri: setting('RP_OAUTH_REDIRECT_URI') || FORGE_OAUTH_REDIRECT_URI,
            tokenUrl: setting('RP_OAUTH_TOKEN_URL') || (instance ? instance + '/oauth_token.do' : ''),
            authorizeUrl: setting('RP_OAUTH_AUTHORIZE_URL') || (instance ? instance + '/oauth_auth.do' : ''),
        },
        apiKey: setting('RP_API_KEY'),
        apiKeyHeader: setting('RP_API_KEY_HEADER') || 'x-sn-apikey',
        tls: {
            certFile: setting('RP_CLIENT_CERT'),
            keyFile: setting('RP_CLIENT_KEY'),
            passphrase: setting('RP_CLIENT_KEY_PASSPHRASE'),
            caFile: setting('RP_CA_CERT'),
        },
        tokenStore: setting('FORGE_TOKEN_STORE') || join(homedir(), '.forge-mcp', 'tokens.json'),
        forceDryRun: /^(1|true|yes)$/i.test(setting('FORGE_DRY_RUN')),
        timeoutMs: parseInt(setting('FORGE_TIMEOUT_MS'), 10) || 280000,
        authSetting: setting('FORGE_AUTH'),
        ...extra,
    };
}

/** Settings from the environment, with `envFile` (forge-mcp's gitignored .env) as the fallback. */
export function loadConfig(envFile?: string): Config {
    return buildConfig(envSource(envFile));
}

/** What's missing for the chosen auth kind ('' = ready). Names settings, never values. */
export function configProblem(c: Config): string {
    if (!c.instance) return 'RP_INSTANCE is not set (e.g. https://dev12345.service-now.com)';
    const wanted = c.authSetting || '';
    if (wanted && !(AUTH_KINDS as readonly string[]).includes(wanted.toLowerCase()))
        return `FORGE_AUTH="${wanted}" is not one of ${AUTH_KINDS.join(', ')}`;
    if ((c.tls.certFile && !c.tls.keyFile) || (!c.tls.certFile && c.tls.keyFile))
        return 'A client certificate needs both RP_CLIENT_CERT and RP_CLIENT_KEY (PEM files)';
    for (const f of [c.tls.certFile, c.tls.keyFile, c.tls.caFile])
        if (f && !existsSync(f)) return `TLS file not found: ${f}`;
    switch (c.auth) {
        case 'basic':
            return !c.user || !c.password
                ? 'Set RP_USER and RP_PASSWORD (basic auth), or choose another FORGE_AUTH kind (see the README)'
                : '';
        case 'oauth-password':
            if (!c.oauth.clientId)
                return 'FORGE_AUTH=oauth-password needs RP_OAUTH_CLIENT_ID (an Application Registry client)';
            return !c.user || !c.password ? 'FORGE_AUTH=oauth-password needs RP_USER and RP_PASSWORD' : '';
        case 'oauth-client':
            return !c.oauth.clientId || !c.oauth.clientSecret
                ? 'FORGE_AUTH=oauth-client needs RP_OAUTH_CLIENT_ID and RP_OAUTH_CLIENT_SECRET'
                : '';
        case 'oauth-code':
            return !c.oauth.clientId
                ? `FORGE_AUTH=oauth-code needs RP_OAUTH_CLIENT_ID (then run ${(c.loginCommand || FORGE_MCP_LOGIN).split(' (')[0]})`
                : '';
        case 'bearer':
            return !c.token ? 'FORGE_AUTH=bearer needs RP_TOKEN (an OAuth access token)' : '';
        case 'apikey':
            return !c.apiKey ? 'FORGE_AUTH=apikey needs RP_API_KEY (an inbound REST API key)' : '';
        case 'mtls':
            return !c.tls.certFile ? 'FORGE_AUTH=mtls needs RP_CLIENT_CERT and RP_CLIENT_KEY (PEM files)' : '';
        case 'session':
            return !c.cookie || !c.userToken
                ? 'FORGE_AUTH=session needs RP_COOKIE and RP_USER_TOKEN (the session g_ck)'
                : '';
    }
    return '';
}
