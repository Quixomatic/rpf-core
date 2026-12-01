/**
 * React Portal sign-in (the built-in oauth-code client), offline against a fake instance: the defaults an oauth-code
 * profile gets with no client of its own, the anonymous client check (a known client → the login redirect, an
 * unknown one → 401 unauthorized_client, a foreign redirect → "Invalid redirect_uri", anything else → unknown and
 * never blocking), the guard loginWithCode runs before it opens a port or a browser, and the profile-name helpers
 * `rpf auth add <url>` uses.
 *
 *   bun run test/oauth-client.ts
 */
import { createServer } from 'node:net';
import {
    FORGE_OAUTH_CLIENT_ID,
    FORGE_OAUTH_REDIRECT_URI,
    buildConfig,
    configProblem,
    usesBuiltInClient,
    type Config,
} from '#src/config.ts';
import { assertOAuthClient, checkOAuthClient, loginWithCode } from '#src/login.ts';
import { memoryTokenStore } from '#src/profiles/store.ts';
import { looksLikeInstance, profileNameFor } from '#src/profiles/profiles.ts';

let failures = 0;

/**
 * Records one check.
 * @param label what is checked
 * @param cond passes when truthy
 * @param detail printed on failure
 */
function ok(label: string, cond: unknown, detail?: unknown): void {
    if (!cond) failures++;
    console.log(
        `${cond ? 'PASS' : 'FAIL'}  ${label}${cond ? '' : '  ' + String(JSON.stringify(detail)).slice(0, 400)}`
    );
}

/** The fake instance's answer to oauth_auth.do, switched per test. */
let mode: 'known' | 'missing' | 'redirect' | 'broken' = 'known';
const seen: URL[] = [];
const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req) {
        const u = new URL(req.url);
        if (u.pathname !== '/oauth_auth.do') return new Response('not found', { status: 404 });
        seen.push(u);
        // What ServiceNow does (probed on a live instance): a known PKCE client redirects to its login page before
        // anyone signs in; an unknown one, or one called without PKCE, answers 401 with the OAuth error as text.
        if (mode === 'known') return new Response(null, { status: 302, headers: { Location: '/oauth_login.do' } });
        if (mode === 'missing')
            return new Response(
                'unauthorized_client: The client credentials provided (those of the service you are using) are either not valid or not trusted',
                { status: 401 }
            );
        if (mode === 'redirect') return new Response('Invalid redirect_uri', { status: 401 });
        return new Response('<html>maintenance</html>', { status: 503 });
    },
});
const INSTANCE = `http://127.0.0.1:${server.port}`;

/**
 * An oauth-code configuration for the fake instance.
 * @param extra settings on top (RP_OAUTH_CLIENT_ID, RP_OAUTH_REDIRECT_URI…)
 * @returns the configuration, with tokens kept in memory
 */
function cfg(extra: Record<string, string> = {}): Config {
    const s: Record<string, string> = { RP_INSTANCE: INSTANCE, FORGE_AUTH: 'oauth-code', ...extra };
    return buildConfig((n) => s[n] || '', { tokens: memoryTokenStore() });
}

/**
 * A free loopback port, for a redirect nobody listens on.
 * @returns the port number
 */
function freePort(): Promise<number> {
    return new Promise((done) => {
        const s = createServer();
        s.listen(0, '127.0.0.1', () => {
            const port = (s.address() as { port: number }).port;
            s.close(() => done(port));
        });
    });
}

/**
 * Whether something listens on a loopback port.
 * @param port the port
 * @returns true when a connection opens
 */
async function listening(port: number): Promise<boolean> {
    try {
        await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1000) });
        return true;
    } catch {
        return false;
    }
}

try {
    // Defaults: an oauth-code profile with no client is React Portal sign-in.
    const c = cfg();
    ok(
        'defaults: oauth-code with no client uses the built-in client and its registered redirect',
        c.oauth.clientId === FORGE_OAUTH_CLIENT_ID &&
            c.oauth.redirectUri === FORGE_OAUTH_REDIRECT_URI &&
            !c.oauth.clientSecret &&
            usesBuiltInClient(c) &&
            configProblem(c) === '',
        c.oauth
    );
    ok('defaults: a client of your own is not the built-in one', !usesBuiltInClient(cfg({ RP_OAUTH_CLIENT_ID: 'x' })));
    ok(
        'defaults: other kinds get no client by default',
        buildConfig((n) => ({ RP_INSTANCE: INSTANCE, FORGE_AUTH: 'oauth-password' })[n] || '').oauth.clientId === ''
    );

    // The check.
    mode = 'known';
    let r = await checkOAuthClient(c);
    ok('check: a known client is ok', r.state === 'ok' && r.builtIn && r.message === '', r);
    const asked = seen.at(-1)!;
    ok(
        'check: asks like a real PKCE sign-in (client, redirect, S256 challenge), anonymously',
        asked.searchParams.get('client_id') === FORGE_OAUTH_CLIENT_ID &&
            asked.searchParams.get('redirect_uri') === FORGE_OAUTH_REDIRECT_URI &&
            asked.searchParams.get('code_challenge_method') === 'S256' &&
            !!asked.searchParams.get('code_challenge'),
        asked.toString()
    );

    mode = 'missing';
    r = await checkOAuthClient(c);
    ok(
        'check: no React Portal client → missing_client, told to use custom OAuth or basic auth',
        r.state === 'missing_client' &&
            /doesn't have React Portal's sign-in client/.test(r.message) &&
            /custom OAuth client or basic auth/.test(r.message),
        r
    );
    r = await checkOAuthClient(cfg({ RP_OAUTH_CLIENT_ID: 'acme-client' }));
    ok(
        'check: a custom client the instance refuses is named, with where to look',
        r.state === 'missing_client' &&
            !r.builtIn &&
            /"acme-client"/.test(r.message) &&
            /Application Registry/.test(r.message),
        r
    );

    mode = 'redirect';
    r = await checkOAuthClient(cfg({ RP_OAUTH_REDIRECT_URI: 'http://localhost:9999/cb' }));
    ok(
        'check: a redirect override on the built-in client → bad_redirect naming the one it accepts',
        r.state === 'bad_redirect' && r.message.includes(FORGE_OAUTH_REDIRECT_URI),
        r
    );

    mode = 'broken';
    r = await checkOAuthClient(c);
    ok('check: any other answer is unknown and says nothing', r.state === 'unknown' && r.message === '', r);
    const gone = await freePort();
    r = await checkOAuthClient(cfg({ RP_INSTANCE: `http://127.0.0.1:${gone}` }), 3000);
    ok('check: an unreachable instance is unknown (the sign-in reports it)', r.state === 'unknown', r);

    // The guard.
    mode = 'missing';
    let err: any = await assertOAuthClient(c).then(
        () => null,
        (e) => e
    );
    ok('guard: throws oauth_client_missing with the message', err?.code === 'oauth_client_missing', err);
    mode = 'broken';
    err = await assertOAuthClient(c).then(
        () => null,
        (e) => e
    );
    ok('guard: unknown never blocks', err === null, err);

    // loginWithCode stops before it binds the redirect port or opens a browser.
    mode = 'missing';
    const port = await freePort();
    const logs: string[] = [];
    err = await loginWithCode(cfg({ RP_OAUTH_REDIRECT_URI: `http://localhost:${port}/callback` }), {
        browser: false,
        log: (s) => logs.push(s),
    }).then(
        () => null,
        (e) => e
    );
    ok(
        'login: a missing client fails up front, no port bound, nothing printed',
        err?.code === 'oauth_client_missing' && !(await listening(port)) && logs.length === 0,
        { err: err?.code, logs }
    );

    // Profile names from an instance.
    ok(
        'names: https://acme-dev.service-now.com → acme-dev; a bare name keeps itself',
        profileNameFor('https://acme-dev.service-now.com/') === 'acme-dev' &&
            profileNameFor('dev189813') === 'dev189813'
    );
    ok('names: an IP instance keeps its address', profileNameFor('http://127.0.0.1:4000') === '127.0.0.1');
    ok('names: nothing usable → empty', profileNameFor('') === '');
    ok(
        'names: URLs and service-now hosts are instances, bare words are names',
        looksLikeInstance('https://x.service-now.com') &&
            looksLikeInstance('acme.service-now.com') &&
            looksLikeInstance('http://127.0.0.1:1') &&
            !looksLikeInstance('dev') &&
            !looksLikeInstance('dev12345')
    );
} finally {
    server.stop(true);
}

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
