import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { FORGE_MCP_LOGIN, FORGE_OAUTH_CLIENT_ID, type AuthMode, type Config } from './config.ts';
import { ForgeError } from './errors.ts';
import { replaceFile } from './fs-replace.ts';
import { forgeFetch, tlsOptions } from './transport.ts';

export { tlsOptions };

/**
 * Pluggable sign-in for forge-mcp (FORGE_AUTH, see config.ts). A provider adds its headers to every request
 * (Forge API, Table API reads, the picker call) and, after a 401, gets a fresh credential once (OAuth refresh /
 * re-grant). OAuth tokens are cached in the user's home (FORGE_TOKEN_STORE, default ~/.forge-mcp/tokens.json,
 * owner-only), never in the repo, and nothing here logs a secret: errors name settings and kinds, not values.
 */

export interface AuthProvider {
    readonly kind: AuthMode;
    /** The auth headers for one request (may fetch or refresh a token first). */
    headers(): Promise<Record<string, string>>;
    /** After a 401: drop the credential that failed and get a fresh one. true = worth retrying once. */
    recover(): Promise<boolean>;
    /** Why a 401 / 403 probably happened with this kind, and what to do (no secrets). */
    hint(status: number): string;
}

/* ---------------- Token store ---------------- */

export interface StoredToken {
    accessToken: string;
    refreshToken?: string;
    /** Epoch ms. */
    expiresAt: number;
    savedAt: number;
    kind: AuthMode;
    scope?: string;
}

/**
 * Where OAuth tokens are kept, by tokenKey. Unset on the Config = the owner-only JSON file at `tokenStore`
 * (forge-mcp); rpforge passes its encrypted credential store. Synchronous, so a refresh re-reads it first.
 */
export interface TokenStore {
    load(key: string): StoredToken | null;
    save(key: string, token: StoredToken | null): void;
    /** Where the tokens live, for messages (never a secret). */
    readonly where: string;
}

export function tokenKey(c: Config): string {
    const who = c.auth === 'oauth-password' ? c.user : c.auth === 'oauth-client' ? '(client)' : '(browser)';
    return `${c.instance}|${c.auth}|${c.oauth.clientId}|${who}`;
}

/**
 * The token file's content; a damaged file counts as empty.
 * @param file the token file
 * @param strict throw when the file can't be read right now (before a write, which would drop the other sign-ins)
 */
function readStore(file: string, strict = false): Record<string, StoredToken> {
    if (!existsSync(file)) return {};
    try {
        const v = JSON.parse(readFileSync(file, 'utf8'));
        return v && typeof v === 'object' ? v : {};
    } catch (e) {
        if (strict && !(e instanceof SyntaxError)) throw e;
        return {};
    }
}

export function loadToken(c: Config): StoredToken | null {
    if (c.tokens) return c.tokens.load(tokenKey(c));
    return readStore(c.tokenStore)[tokenKey(c)] || null;
}

/** Where the configuration's tokens are cached, for messages. */
export function tokenStoreLabel(c: Config): string {
    return c.tokens ? c.tokens.where : c.tokenStore;
}

export function saveToken(c: Config, t: StoredToken | null): void {
    if (c.tokens) return c.tokens.save(tokenKey(c), t);
    const all = readStore(c.tokenStore, true);
    if (t) all[tokenKey(c)] = t;
    else delete all[tokenKey(c)];
    const dir = dirname(c.tokenStore);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${c.tokenStore}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(all, null, 2), { mode: 0o600 });
    replaceFile(tmp, c.tokenStore);
    try {
        chmodSync(c.tokenStore, 0o600);
    } catch {
        // Windows: the file lives in the user's profile, which only they can read.
    }
}

/* ---------------- OAuth token endpoint ---------------- */

const GRANT_HINTS: Record<string, string> = {
    password:
        'Check RP_USER / RP_PASSWORD and RP_OAUTH_CLIENT_ID / RP_OAUTH_CLIENT_SECRET (an active Application Registry client of type "OAuth API endpoint for external clients"; confidential clients need the secret), and that glide.oauth.inbound.ropc.grant_type.disabled is not true. SSO-only users cannot use the password grant: use oauth-code.',
    client_credentials:
        'The client credentials grant needs the system property glide.oauth.inbound.client.credential.grant_type.enabled = true and an "OAuth Application User" on the Application Registry client (the user Forge then runs as; give it a Studio role). Check RP_OAUTH_CLIENT_ID / RP_OAUTH_CLIENT_SECRET.',
    authorization_code:
        "The code was refused: it expired (use it within a minute), the redirect URI differs from the client's Redirect URL, or the PKCE verifier did not match. Run `forge-mcp auth login` again.",
    refresh_token:
        "The refresh token expired or was revoked (the client's Refresh Token Lifespan). Sign in again: `forge-mcp auth login`.",
};

/** The grant's hint, naming this front end's sign-in command. */
function grantHint(c: Config, grant: string): string {
    const h = GRANT_HINTS[grant] || '';
    return c.loginCommand ? h.split('`forge-mcp auth login`').join(c.loginCommand.split(' (')[0]) : h;
}

export interface TokenResponse {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    token_type?: string;
}

/** POST <instance>/oauth_token.do (form body; ServiceNow reads OAuth parameters from the body only). */
export async function tokenRequest(c: Config, params: Record<string, string>): Promise<TokenResponse> {
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) body.set(k, v);
    body.set('client_id', c.oauth.clientId);
    if (c.oauth.clientSecret) body.set('client_secret', c.oauth.clientSecret);
    if (c.oauth.scope && !body.has('scope') && params.grant_type !== 'refresh_token') body.set('scope', c.oauth.scope);
    let res: Response;
    try {
        res = await forgeFetch(
            c.oauth.tokenUrl,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
                body,
                redirect: 'manual',
                signal: AbortSignal.timeout(Math.min(c.timeoutMs, 60000)),
            },
            c
        );
    } catch (e) {
        throw new ForgeError(0, 'oauth_unreachable', `Could not reach ${c.oauth.tokenUrl}: ${(e as Error).message}`);
    }
    const j: any = await res.json().catch(() => null);
    if (!res.ok || !j || !j.access_token) {
        const grant = params.grant_type;
        const why =
            j && (j.error || j.error_description)
                ? `${j.error || ''}${j.error_description ? ': ' + j.error_description : ''}`
                : 'no token in the response';
        throw new ForgeError(
            res.status === 200 ? 502 : res.status,
            'oauth_token_failed',
            `OAuth ${grant} grant failed at ${new URL(c.oauth.tokenUrl).pathname} (HTTP ${res.status}, ${why}). ${grantHint(c, grant)}`.trim()
        );
    }
    return j as TokenResponse;
}

export function storedFrom(c: Config, t: TokenResponse, previousRefresh?: string): StoredToken {
    const now = Date.now();
    return {
        accessToken: t.access_token,
        // ServiceNow may not rotate the refresh token on refresh: keep the old one then.
        refreshToken: t.refresh_token || previousRefresh,
        expiresAt: now + (Number(t.expires_in) > 0 ? Number(t.expires_in) : 1800) * 1000,
        savedAt: now,
        kind: c.auth,
        scope: t.scope,
    };
}

/* ---------------- PKCE ---------------- */

export function base64url(buf: Buffer): string {
    return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function pkcePair(): { verifier: string; challenge: string } {
    const verifier = base64url(randomBytes(48)); // 64 chars, inside RFC 7636's 43–128
    return { verifier, challenge: base64url(createHash('sha256').update(verifier).digest()) };
}

/* ---------------- Providers ---------------- */

class StaticProvider implements AuthProvider {
    constructor(
        readonly kind: AuthMode,
        private h: Record<string, string>,
        private why401: string
    ) {}
    async headers() {
        return { ...this.h };
    }
    async recover() {
        return false;
    }
    hint(status: number) {
        return status === 401 ? this.why401 : FORBIDDEN_HINT;
    }
}

const FORBIDDEN_HINT =
    'Signed in, but refused: the user needs a React Portal Studio role (developer, designer or publisher; admin inherits), and an OAuth token must not be limited by a REST API auth scope that leaves out rp_forge.';

/** How long after a failed save the next try waits: each try may block for most of a second. */
const RESAVE_MS = 5000;

/** The OAuth kinds: a cached access token, refreshed before expiry and once more after a 401. */
export class OAuthProvider implements AuthProvider {
    private token: StoredToken | null = null;
    private inflight: Promise<StoredToken> | null = null;
    /** The token in memory is newer than the saved one: its save failed and is tried again on the next use. */
    private unsaved = false;
    /** When the next try to save it is due (epoch ms). */
    private resaveAt = 0;

    constructor(
        readonly kind: AuthMode,
        private c: Config
    ) {
        this.token = loadToken(c);
    }

    async headers() {
        const t = await this.valid();
        return { Authorization: `Bearer ${t.accessToken}` };
    }

    async recover() {
        const failed = this.token && this.token.accessToken;
        if (this.token) this.token = { ...this.token, expiresAt: 0 };
        // A failed refresh / grant throws its own error (login_required, oauth_token_failed): it says more than
        // the 401 that led here.
        const t = await this.valid();
        return t.accessToken !== failed;
    }

    hint(status: number) {
        if (status !== 401) return FORBIDDEN_HINT;
        return this.kind === 'oauth-client'
            ? "A fresh client-credentials token was refused too: check the client's OAuth Application User (active, not locked out) and any API access policy on rp_forge (it must allow OAuth)."
            : 'A fresh OAuth token was refused too: the user may be locked out or inactive, or an API access policy on rp_forge does not allow OAuth.';
    }

    /** A token that is good for at least another minute; one refresh / grant at a time. */
    valid(): Promise<StoredToken> {
        const t = this.token;
        if (t && t.expiresAt - 60000 > Date.now()) return Promise.resolve(this.unsaved ? this.resave(t) : t);
        if (!this.inflight)
            this.inflight = this.renew().finally(() => {
                this.inflight = null;
            });
        return this.inflight;
    }

    private async renew(): Promise<StoredToken> {
        // Another process (the CLI, a second MCP) may have refreshed meanwhile.
        const disk = loadToken(this.c);
        if (
            disk &&
            disk.expiresAt - 60000 > Date.now() &&
            (!this.token || disk.accessToken !== this.token.accessToken) &&
            // With an unsaved token in memory, the saved one is usually the older of the two.
            !(this.unsaved && this.token && this.token.savedAt >= disk.savedAt)
        ) {
            this.unsaved = false;
            return (this.token = disk);
        }
        const refresh = (this.token && this.token.refreshToken) || (disk && disk.refreshToken);
        if (refresh) {
            let r: TokenResponse | null = null;
            // Only the request is in this try: a failed save must never be taken for a refused refresh token.
            try {
                r = await tokenRequest(this.c, { grant_type: 'refresh_token', refresh_token: refresh });
            } catch (e) {
                // Expired / revoked refresh token: fall through to a new grant (or a login prompt).
                if (this.kind === 'oauth-code') {
                    // No answer, or one that isn't the token endpoint's refusal (offline, a gateway error, an
                    // instance waking up), says nothing about the sign-in: keep it.
                    const status = Number((e as ForgeError).status);
                    if (status !== 400 && status !== 401) throw e;
                    this.token = null;
                    this.unsaved = false;
                    try {
                        saveToken(this.c, null);
                    } catch {
                        // The refused token stays in the store; the next sign-in replaces it.
                    }
                    throw new ForgeError(
                        401,
                        'login_required',
                        `The saved sign-in expired (${(e as ForgeError).message}). Run ${this.c.loginCommand || FORGE_MCP_LOGIN}.`
                    );
                }
            }
            if (r) return this.keep(storedFrom(this.c, r, refresh));
        }
        if (this.kind === 'oauth-password') {
            const r = await tokenRequest(this.c, {
                grant_type: 'password',
                username: this.c.user,
                password: this.c.password,
            });
            return this.keep(storedFrom(this.c, r));
        }
        if (this.kind === 'oauth-client') {
            const r = await tokenRequest(this.c, { grant_type: 'client_credentials' });
            return this.keep(storedFrom(this.c, r));
        }
        throw new ForgeError(
            401,
            'login_required',
            `Not signed in for ${this.c.instance} (FORGE_AUTH=oauth-code). Run ${this.c.loginCommand || FORGE_MCP_LOGIN} once; the refresh token keeps it signed in.`
        );
    }

    /**
     * Saves the token whose save failed, unless another process changed the sign-in meanwhile.
     * @param t the token in memory (still valid)
     * @returns the token to use
     */
    private resave(t: StoredToken): StoredToken {
        if (Date.now() < this.resaveAt) return t;
        let disk: StoredToken | null;
        try {
            disk = loadToken(this.c);
        } catch {
            this.resaveAt = Date.now() + RESAVE_MS;
            return t;
        }
        // Signed out elsewhere: saving would undo that.
        if (!disk && this.kind === 'oauth-code') {
            this.unsaved = false;
            return t;
        }
        if (disk && disk.savedAt > t.savedAt && disk.expiresAt - 60000 > Date.now()) {
            this.unsaved = false;
            return (this.token = disk);
        }
        return this.keep(t);
    }

    /**
     * Uses a token from now on and saves it. A save that fails (the store is locked for a moment) doesn't lose the
     * sign-in: the token stays in memory and is saved on a later use.
     * @param t the fresh token
     */
    keep(t: StoredToken): StoredToken {
        this.token = t;
        try {
            saveToken(this.c, t);
            this.unsaved = false;
        } catch {
            this.unsaved = true;
            this.resaveAt = Date.now() + RESAVE_MS;
        }
        return t;
    }
}

export function createAuth(c: Config): AuthProvider {
    switch (c.auth) {
        case 'oauth-password':
        case 'oauth-client':
        case 'oauth-code':
            return new OAuthProvider(c.auth, c);
        case 'bearer':
            return new StaticProvider(
                'bearer',
                { Authorization: `Bearer ${c.token}` },
                'RP_TOKEN was refused: it expired (ServiceNow access tokens last 30 minutes by default), was revoked, or belongs to another instance. Get a new one, or use FORGE_AUTH=oauth-code / oauth-password, which refresh themselves.'
            );
        case 'apikey':
            return new StaticProvider(
                'apikey',
                { [c.apiKeyHeader]: c.apiKey },
                `The API key (header ${c.apiKeyHeader}) was refused: the key is unknown, inactive or expired, or rp_forge has no REST API access policy with an API key authentication profile (docs/guide/studio/forge-mcp.md#authentication).`
            );
        case 'mtls':
            return new StaticProvider(
                'mtls',
                {},
                'The client certificate was not accepted: it is not mapped to an active user (Certificate Based Authentication > User to Certificate Mapping), its CA is not in the CA Certificate Chain, inbound certificate auth is not enabled for the instance, or an API access policy on rp_forge leaves certificates out.'
            );
        case 'session':
            return new StaticProvider(
                'session',
                { Cookie: c.cookie, 'X-UserToken': c.userToken },
                "The session was refused: it expired or signed out, or RP_USER_TOKEN (the page's g_ck) is not the token of RP_COOKIE's session. Copy both again from a signed-in browser tab."
            );
        default:
            return new StaticProvider(
                'basic',
                { Authorization: `Basic ${Buffer.from(`${c.user}:${c.password}`).toString('base64')}` },
                'RP_USER / RP_PASSWORD were refused: wrong password, a locked or inactive user, an SSO-only user without a local password (use oauth-code), or an API access policy on rp_forge without a basic auth profile.'
            );
    }
}

/** One line about the configured sign-in, for logs and `check` (never a secret). */
export function describeAuth(c: Config): string {
    const cert = c.tls.certFile ? ' + client certificate' : '';
    switch (c.auth) {
        case 'basic':
            return `basic (${c.user})${cert}`;
        case 'oauth-password':
            return `oauth-password (${c.user}, client ${c.oauth.clientId.slice(0, 6)}…)${cert}`;
        case 'oauth-client':
            return `oauth-client (client ${c.oauth.clientId.slice(0, 6)}…)${cert}`;
        case 'oauth-code':
            // The built-in client is named for what it is, so lists don't show a truncated id nobody chose.
            return c.oauth.clientId === FORGE_OAUTH_CLIENT_ID
                ? `oauth-code (React Portal sign-in)${cert}`
                : `oauth-code (client ${c.oauth.clientId.slice(0, 6)}…)${cert}`;
        default:
            return c.auth + cert;
    }
}
