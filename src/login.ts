/**
 * Signing in, for the front ends' `auth login | status | logout` commands (forge-mcp's auth-cli.ts, rpforge's
 * `auth` group):
 *
 *   checkOAuthClient  asks the instance, without signing in, whether it knows the oauth-code client and its
 *                  redirect (so a missing React Portal client is named before the browser opens).
 *   loginWithCode  oauth-code: authorization code + PKCE in the browser, through a one-shot loopback server on the
 *                  configured redirect URI (default http://localhost:8765/callback, which must be the Application
 *                  Registry client's Redirect URL). `browser: false` prints the URL instead of opening it; `paste`
 *                  skips the loopback server: paste the URL the browser ended on (or just its code).
 *   whoami         who Forge runs as (GET /status).
 *   revoke         revokes a token at the instance (best effort).
 *
 * The loopback server is node:http, so this runs on Node and Bun alike. Tokens go to the configuration's token
 * store, never the repo.
 */
import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { createInterface } from 'node:readline';
import { randomBytes } from 'node:crypto';
import { FORGE_OAUTH_CLIENT_ID, FORGE_OAUTH_REDIRECT_URI, type Config } from './config.ts';
import { ForgeClient, ForgeError } from './client.ts';
import { base64url, pkcePair, saveToken, storedFrom, tokenRequest } from './auth.ts';
import { forgeFetch } from './transport.ts';

/**
 * Opens a URL in the default browser, best effort (the callers print the URL too).
 * @param url the page to open
 */
export function openBrowser(url: string): void {
    const [cmd, args] =
        process.platform === 'win32'
            ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
            : process.platform === 'darwin'
              ? ['open', [url]]
              : ['xdg-open', [url]];
    try {
        // visible-window: opens the user's browser.
        const child = spawn(cmd, args as string[], { detached: true, stdio: 'ignore' });
        child.on('error', () => {
            // No browser opener on this machine: the URL is printed too.
        });
        child.unref();
    } catch {
        // The URL is printed too.
    }
}

/**
 * One line from stdin, for the paste-back sign-in.
 * @param question the prompt, written to stderr
 * @returns the trimmed answer
 */
function ask(question: string): Promise<string> {
    const rl = createInterface({ input: process.stdin as any, output: process.stderr as any });
    return new Promise((done) =>
        rl.question(question, (a) => {
            rl.close();
            done(a.trim());
        })
    );
}

/**
 * The authorize URL for a PKCE login.
 * @param c the configuration (instance, client, redirect, scope)
 * @param state the anti-forgery state echoed back on the redirect
 * @param challenge the PKCE S256 code challenge
 * @returns the oauth_auth.do URL to open
 */
export function authorizeUrl(c: Config, state: string, challenge: string): string {
    const u = new URL(c.oauth.authorizeUrl);
    u.searchParams.set('response_type', 'code');
    u.searchParams.set('client_id', c.oauth.clientId);
    u.searchParams.set('redirect_uri', c.oauth.redirectUri);
    u.searchParams.set('state', state);
    u.searchParams.set('code_challenge', challenge);
    u.searchParams.set('code_challenge_method', 'S256');
    if (c.oauth.scope) u.searchParams.set('scope', c.oauth.scope);
    return u.toString();
}

/** What the instance said about an oauth-code client before any sign-in (see checkOAuthClient). */
export interface OAuthClientCheck {
    /**
     * ok: the instance would show its login page; missing_client: no active client with that id (or one that
     * refuses this request); bad_redirect: the client exists but doesn't allow this redirect; unknown: some other
     * answer (a proxy, an outage), so the sign-in goes ahead and the browser shows what happened.
     */
    state: 'ok' | 'missing_client' | 'bad_redirect' | 'unknown';
    /** The configuration uses React Portal's built-in client. */
    builtIn: boolean;
    /** What to tell the user ('' for ok and unknown). */
    message: string;
}

/**
 * The message for a client the instance refused, worded for the built-in client or a custom one.
 * @param c the configuration that was checked
 * @param state the refusal
 * @returns one or two sentences naming what to do next
 */
export function oauthClientMessage(c: Config, state: 'missing_client' | 'bad_redirect'): string {
    const builtIn = c.oauth.clientId === FORGE_OAUTH_CLIENT_ID;
    if (state === 'missing_client')
        return builtIn
            ? `This instance doesn't have React Portal's sign-in client (${FORGE_OAUTH_CLIENT_ID}): React Portal isn't installed there, or is older than the release that adds it. Use a custom OAuth client or basic auth instead.`
            : `The instance doesn't accept OAuth client "${c.oauth.clientId}": check that it exists and is active in the Application Registry (System OAuth > Application Registry) and that it allows PKCE.`;
    return builtIn && c.oauth.redirectUri !== FORGE_OAUTH_REDIRECT_URI
        ? `React Portal's sign-in client only accepts the redirect ${FORGE_OAUTH_REDIRECT_URI}; remove the custom redirect (${c.oauth.redirectUri}) or use a client of your own.`
        : `The instance's OAuth client "${c.oauth.clientId}" doesn't allow the redirect ${c.oauth.redirectUri}: add it to the client's Redirect URL in the Application Registry.`;
}

/**
 * Asks the instance whether it knows the oauth-code client, without signing in: an anonymous GET of the authorize
 * URL. ServiceNow answers a known client (with a matching redirect) by sending the browser to its login page (302),
 * and an unknown one with 401 "unauthorized_client" (or "Invalid redirect_uri") before any login, so a missing
 * React Portal client is named before the browser opens on a dead end. Any other answer is "unknown" and never
 * blocks a sign-in.
 * @param c the configuration (oauth-code)
 * @param timeoutMs how long to wait for the instance
 * @returns the outcome and, for a refusal, what to tell the user
 */
export async function checkOAuthClient(c: Config, timeoutMs = 15000): Promise<OAuthClientCheck> {
    const builtIn = c.oauth.clientId === FORGE_OAUTH_CLIENT_ID;
    const unknown: OAuthClientCheck = { state: 'unknown', builtIn, message: '' };
    if (!c.instance || !c.oauth.clientId) return unknown;
    // A throwaway state and challenge: the request only has to look like a real PKCE sign-in.
    const url = authorizeUrl(c, base64url(randomBytes(16)), pkcePair().challenge);
    let res: Response;
    try {
        res = await forgeFetch(url, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) }, c);
    } catch {
        return unknown;
    }
    if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel().catch(() => {});
        return { state: 'ok', builtIn, message: '' };
    }
    const body = await res.text().catch(() => '');
    if (res.status === 400 || res.status === 401) {
        if (/redirect_uri/i.test(body))
            return { state: 'bad_redirect', builtIn, message: oauthClientMessage(c, 'bad_redirect') };
        if (/unauthorized_client|invalid_client/i.test(body))
            return { state: 'missing_client', builtIn, message: oauthClientMessage(c, 'missing_client') };
    }
    return unknown;
}

/**
 * checkOAuthClient as a guard, so a sign-in stops with a clear message when the instance refused the client.
 * @param c the configuration (oauth-code)
 * @throws ForgeError oauth_client_missing or oauth_bad_redirect
 */
export async function assertOAuthClient(c: Config): Promise<void> {
    const r = await checkOAuthClient(c);
    if (r.state === 'missing_client') throw new ForgeError(401, 'oauth_client_missing', r.message);
    if (r.state === 'bad_redirect') throw new ForgeError(400, 'oauth_bad_redirect', r.message);
}

const PAGE = (title: string, body: string) =>
    `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:16px system-ui;margin:3rem"><h1>${title}</h1><p>${body}</p></body>`;

/**
 * Wait for the browser to come back to the loopback redirect with ?code&state. Requests without this sign-in's
 * state are answered and ignored; the first one with it ends the wait (signed in, or the instance's error), then
 * the server stops. Listens on 127.0.0.1 (and ::1 when the redirect says localhost). `ready` settles once the
 * port is bound (and rejects with port_busy when it can't be).
 */
export function waitForCode(
    redirectUri: string,
    state: string,
    timeoutMs = 300000,
    appName = 'Forge MCP'
): { done: Promise<string>; ready: Promise<void>; stop: () => void } {
    const r = new URL(redirectUri);
    if (r.protocol !== 'http:' || !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(r.hostname))
        throw new ForgeError(
            0,
            'bad_redirect',
            `RP_OAUTH_REDIRECT_URI must be a loopback http URL (http://localhost:<port>/<path>) for the browser login, or use --paste`
        );
    const port = Number(r.port) || 80;
    const servers: Server[] = [];
    let settle: (v: string) => void = () => {};
    let fail: (e: Error) => void = () => {};
    const done = new Promise<string>((res, rej) => {
        settle = res;
        fail = rej;
    });
    const html = (status: number, title: string, body: string) => ({ status, body: PAGE(title, body) });
    /**
     * The answer to one request on the loopback port. Only a request on the redirect path that carries this sign-in's
     * state counts: the state is a secret only the instance's redirect knows, so anything else (another page, a
     * stale tab, a probe) is answered and ignored, and the wait goes on until the real redirect or the timeout.
     * @param url the request's URL
     * @returns the status and page to send
     */
    const answer = (url: URL): { status: number; body: string } => {
        if (url.pathname !== r.pathname) return { status: 404, body: 'Not found' };
        if (url.searchParams.get('state') !== state)
            return html(
                400,
                'Not this sign-in',
                `This page isn't the sign-in ${appName} is waiting for. You can close it.`
            );
        const err = url.searchParams.get('error');
        if (err) {
            fail(
                new ForgeError(
                    401,
                    'oauth_denied',
                    `The instance returned ${err}${url.searchParams.get('error_description') ? ': ' + url.searchParams.get('error_description') : ''}`
                )
            );
            return html(400, 'Sign-in failed', `${appName} was not signed in. See the terminal.`);
        }
        const code = url.searchParams.get('code');
        if (!code) {
            fail(new ForgeError(400, 'oauth_no_code', 'The instance came back without an authorization code'));
            return html(400, 'Sign-in failed', `${appName} was not signed in. See the terminal.`);
        }
        settle(code);
        return html(200, `${appName} is signed in`, 'You can close this tab.');
    };
    /**
     * The request's URL, or null for a target that isn't a plain path (`//`, an absolute form, junk). Parsed against
     * a fixed origin so the Host header and a scheme-relative target can't change what is read, or throw.
     * @param target the request target as the client sent it
     * @returns the parsed URL, or null
     */
    const parse = (target: string | undefined): URL | null => {
        if (!target || target[0] !== '/') return null;
        try {
            return new URL(`http://loopback${target}`);
        } catch {
            return null;
        }
    };
    const hosts = r.hostname === 'localhost' ? ['127.0.0.1', '::1'] : [r.hostname.replace(/^\[|\]$/g, '')];
    let why = '';
    const binds = hosts.map(
        (hostname) =>
            new Promise<void>((bound) => {
                const server = createServer((req, res) => {
                    // Never throws: one odd request must not end the process that waits (Forge's server, for one).
                    try {
                        const url = parse(req.url);
                        const a = url ? answer(url) : { status: 404, body: 'Not found' };
                        res.writeHead(a.status, { 'Content-Type': a.status === 404 ? 'text/plain' : 'text/html' });
                        res.end(a.body);
                    } catch {
                        res.destroy();
                    }
                });
                // A malformed request is the client's problem, never the waiting process's.
                server.on('clientError', (_e, socket) => socket.destroy());
                server.once('error', (e) => {
                    why = (e as Error).message;
                    bound();
                });
                server.listen(port, hostname, () => {
                    servers.push(server);
                    bound();
                });
            })
    );
    const ready = Promise.all(binds).then(() => {
        if (!servers.length) {
            // The redirect is registered on the client (React Portal's allows only :8765), so the port can't move.
            const e = new ForgeError(
                0,
                'port_busy',
                `Can't listen on port ${port} for the sign-in redirect (${why}). Another sign-in may still be waiting there (in Forge or a terminal): finish or cancel it and try again, or use --paste.`
            );
            fail(e);
            throw e;
        }
    });
    ready.catch(() => {});
    const timer = setTimeout(
        () => fail(new ForgeError(408, 'oauth_timeout', 'No sign-in within 5 minutes')),
        timeoutMs
    );
    const stop = () => {
        clearTimeout(timer);
        // Graceful, after the answer page went out (a forced stop resets the browser's connection).
        setTimeout(() => {
            for (const s of servers) {
                s.close();
                s.closeAllConnections();
            }
        }, 250);
    };
    done.then(stop, stop);
    return { done, ready, stop };
}

/**
 * Authorization code + PKCE; stores the tokens. The client is checked first (checkOAuthClient), so an instance
 * without it fails here with a clear message instead of on the instance's error page.
 * @param c the configuration (oauth-code)
 * @param opts browser: open it (default) or only print the URL; paste: no loopback server; check: false skips the
 *   client check; log: where progress lines go; appName: the name on the "signed in" page
 * @throws ForgeError oauth_client_missing / oauth_bad_redirect / port_busy / oauth_denied / oauth_timeout
 */
export async function loginWithCode(
    c: Config,
    opts: { browser?: boolean; paste?: boolean; check?: boolean; log?: (s: string) => void; appName?: string } = {}
): Promise<void> {
    const log = opts.log || ((s: string) => process.stderr.write(s + '\n'));
    if (opts.check !== false) await assertOAuthClient(c);
    const { verifier, challenge } = pkcePair();
    const state = base64url(randomBytes(24));
    const url = authorizeUrl(c, state, challenge);
    let code: string;
    if (opts.paste) {
        log(`Open this URL, sign in, and paste the address the browser ends on (or its code):\n\n  ${url}\n`);
        if (opts.browser !== false) openBrowser(url);
        const answer = await ask('Redirected URL or code: ');
        if (/^https?:\/\//.test(answer)) {
            const u = new URL(answer);
            if (u.searchParams.get('state') && u.searchParams.get('state') !== state)
                throw new ForgeError(400, 'oauth_state', 'The state parameter did not match');
            code = u.searchParams.get('code') || '';
        } else code = answer;
    } else {
        const wait = waitForCode(c.oauth.redirectUri, state, 300000, opts.appName);
        await wait.ready;
        log(`Signing in to ${c.instance} in your browser (waiting on ${c.oauth.redirectUri})…`);
        if (opts.browser === false) log(`Open:\n\n  ${url}\n`);
        else {
            openBrowser(url);
            log(`If no browser opened, open:\n\n  ${url}\n`);
        }
        code = await wait.done;
    }
    if (!code) throw new ForgeError(400, 'oauth_no_code', 'No authorization code came back');
    const t = await tokenRequest(c, {
        grant_type: 'authorization_code',
        code,
        redirect_uri: c.oauth.redirectUri,
        code_verifier: verifier,
    });
    saveToken(c, storedFrom(c, t));
    if (!t.refresh_token)
        log(
            "Note: no refresh token came back (the client's Refresh Token Lifespan may be 0); you will need to log in again when this token expires."
        );
}

/** One line: who Forge runs as, or that Forge is off on the instance. */
export async function whoami(c: Config): Promise<string> {
    const s: any = await new ForgeClient(c).get('/status');
    return s.enabled
        ? `Forge runs as ${s.user} (author=${s.capabilities && s.capabilities.author}, design=${s.capabilities && s.capabilities.design})`
        : `Signed in, but Forge is disabled on this instance (${s.property})`;
}

/** Revoke a token at the instance (best effort: errors are ignored). */
export async function revoke(c: Config, token: string): Promise<void> {
    const body = new URLSearchParams({ token, client_id: c.oauth.clientId });
    if (c.oauth.clientSecret) body.set('client_secret', c.oauth.clientSecret);
    await forgeFetch(
        c.instance + '/oauth_revoke_token.do',
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body,
            signal: AbortSignal.timeout(30000),
        },
        c
    ).catch(() => {});
}
