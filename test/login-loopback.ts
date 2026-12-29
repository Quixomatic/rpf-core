/**
 * The sign-in's loopback wait (waitForCode), offline with real sockets: the redirect with the right state signs in;
 * a wrong or missing state, another path, `?error=` without the state, `GET //` and other odd request targets are
 * answered and ignored while the wait goes on; `?error=` with the right state reports the instance's error; the
 * timeout still ends the wait.
 *
 *   bun run test/login-loopback.ts
 */
import { connect, createServer } from 'node:net';
import { waitForCode } from '#src/login.ts';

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

/**
 * A free TCP port on 127.0.0.1.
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
 * Sends one raw HTTP/1.1 request, so targets fetch() would normalize (`//`, absolute forms) reach the server as sent.
 * @param port the loopback port
 * @param target the request target, as written on the request line
 * @returns the status code, or 0 when the connection closed without one
 */
function raw(port: number, target: string): Promise<number> {
    return new Promise((done) => {
        const sock = connect(port, '127.0.0.1');
        let data = '';
        sock.on('connect', () =>
            sock.write(`GET ${target} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`)
        );
        sock.on('data', (d) => (data += d.toString()));
        sock.on('error', () => {});
        sock.on('close', () => done(Number(/^HTTP\/1\.1 (\d{3})/.exec(data)?.[1] || 0)));
    });
}

/**
 * Whether a promise is still pending after a short pause.
 * @param p the promise
 * @returns true when it hasn't settled
 */
async function pending(p: Promise<unknown>): Promise<boolean> {
    let settled = false;
    p.then(
        () => (settled = true),
        () => (settled = true)
    );
    await new Promise((r) => setTimeout(r, 50));
    return !settled;
}

/**
 * A fresh wait on a free port.
 * @param timeoutMs the wait's timeout
 * @returns the wait and its port
 */
async function start(timeoutMs = 10000) {
    const port = await freePort();
    const w = waitForCode(`http://127.0.0.1:${port}/callback`, 'right-state', timeoutMs, 'test');
    w.done.catch(() => {});
    await w.ready;
    return { port, w };
}

try {
    {
        const { port, w } = await start();
        const status = await raw(port, '/callback?code=abc&state=right-state');
        ok('the right state signs in with its code', status === 200 && (await w.done) === 'abc', status);
    }
    {
        const { port, w } = await start();
        const wrong = await raw(port, '/callback?code=evil&state=wrong');
        const missing = await raw(port, '/callback?code=evil');
        ok('a wrong or missing state is answered 400', wrong === 400 && missing === 400, [wrong, missing]);
        ok('a wrong or missing state is ignored: the wait goes on', await pending(w.done));
        const foreignError = await raw(port, '/callback?error=access_denied');
        const foreignErrorWrong = await raw(port, '/callback?error=access_denied&state=wrong');
        ok(
            '?error= without the right state is ignored too',
            foreignError === 400 && foreignErrorWrong === 400 && (await pending(w.done)),
            [foreignError, foreignErrorWrong]
        );
        const odd: number[] = [];
        for (const t of [
            '//',
            '//evil.com/callback',
            '/\\evil.com',
            'http://evil/callback?state=right-state',
            '*',
            '/%zz',
            '/other?state=right-state',
        ])
            odd.push(await raw(port, t));
        // Bun's HTTP server drops `GET *` itself before any handler runs (0); Node answers it 404 through ours.
        ok(
            'GET //, absolute forms, junk and other paths get an answer, never a crash',
            odd.every((s, i) => s === 404 || s === 400 || (s === 0 && i === 4)),
            odd
        );
        ok('after the odd requests the wait still goes on', await pending(w.done));
        const status = await raw(port, '/callback?code=real&state=right-state');
        ok('the real redirect after all that still signs in', status === 200 && (await w.done) === 'real', status);
    }
    {
        const { port, w } = await start();
        const status = await raw(port, '/callback?error=access_denied&error_description=No&state=right-state');
        const e = await w.done.then(
            () => null,
            (x) => x
        );
        ok(
            '?error= with the right state reports the instance error',
            status === 400 && e?.code === 'oauth_denied' && /access_denied: No/.test(e.message),
            [status, e?.code, e?.message]
        );
    }
    {
        const { port, w } = await start();
        const status = await raw(port, '/callback?state=right-state');
        const e = await w.done.then(
            () => null,
            (x) => x
        );
        ok(
            'the right state without a code ends the wait with oauth_no_code',
            status === 400 && e?.code === 'oauth_no_code',
            [status, e?.code]
        );
    }
    {
        const { port, w } = await start(200);
        await raw(port, '/callback?code=x&state=wrong');
        const e = await w.done.then(
            () => null,
            (x) => x
        );
        ok('the timeout still ends the wait', e?.code === 'oauth_timeout', e?.code);
    }
} catch (e) {
    ok('no exception', false, String(e));
}

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
