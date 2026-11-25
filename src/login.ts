/**
 * Signing in, for the front ends' `auth login | status | logout` commands (forge-mcp's auth-cli.ts, rpforge's
 * `auth` group):
 *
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
import type { Config } from './config.ts';
import { ForgeClient, ForgeError } from './client.ts';
import { base64url, pkcePair, saveToken, storedFrom, tokenRequest } from './auth.ts';
import { forgeFetch } from './transport.ts';

export function openBrowser(url: string): void {
    const [cmd, args] =
        process.platform === 'win32'
            ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
            : process.platform === 'darwin'
              ? ['open', [url]]
              : ['xdg-open', [url]];
    try {
        const child = spawn(cmd, args as string[], { detached: true, stdio: 'ignore' });
        child.on('error', () => {
            // No browser opener on this machine: the URL is printed too.
        });
        child.unref();
    } catch {
        // The URL is printed too.
    }
}

function ask(question: string): Promise<string> {
    const rl = createInterface({ input: process.stdin as any, output: process.stderr as any });
    return new Promise((done) =>
        rl.question(question, (a) => {
            rl.close();
            done(a.trim());
        })
    );
}

/** The authorize URL for a PKCE login. */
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

const PAGE = (title: string, body: string) =>
    `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:16px system-ui;margin:3rem"><h1>${title}</h1><p>${body}</p></body>`;

/**
 * Wait for the browser to come back to the loopback redirect with ?code&state. One request is answered, then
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
    const answer = (url: URL): { status: number; body: string } => {
        if (url.pathname !== r.pathname) return { status: 404, body: 'Not found' };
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
        if (url.searchParams.get('state') !== state) {
            fail(new ForgeError(400, 'oauth_state', 'The state parameter did not match (a stale or foreign redirect)'));
            return html(400, 'Sign-in failed', 'State mismatch. Run the login again.');
        }
        settle(url.searchParams.get('code') || '');
        return html(200, `${appName} is signed in`, 'You can close this tab.');
    };
    const hosts = r.hostname === 'localhost' ? ['127.0.0.1', '::1'] : [r.hostname.replace(/^\[|\]$/g, '')];
    let why = '';
    const binds = hosts.map(
        (hostname) =>
            new Promise<void>((bound) => {
                const server = createServer((req, res) => {
                    const a = answer(new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`));
                    res.writeHead(a.status, { 'Content-Type': a.status === 404 ? 'text/plain' : 'text/html' });
                    res.end(a.body);
                });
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
            const e = new ForgeError(0, 'port_busy', `Can't listen on port ${port} for the sign-in redirect: ${why}`);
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

/** Authorization code + PKCE; stores the tokens. */
export async function loginWithCode(
    c: Config,
    opts: { browser?: boolean; paste?: boolean; log?: (s: string) => void; appName?: string } = {}
): Promise<void> {
    const log = opts.log || ((s: string) => process.stderr.write(s + '\n'));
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
