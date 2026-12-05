/**
 * The dev server always closes (the in-app update hung at "updating" because it never did): a portal workspace
 * served against a fake instance, then, while connections stay open the way a preview holds them, close() must
 * resolve within its deadline:
 *
 * - an idle keep-alive connection (a browser's connection pool between requests);
 * - the live-reload event stream (/__rpf/events, one per open preview);
 * - a request proxied to the instance that never answers (AMB's long poll, /amb): the upstream request is ended too.
 *
 * Runs under Bun (the suite) and under Node (Forge's runtime; `node --experimental-transform-types`), since the two
 * runtimes' http servers close differently.
 *
 *   bun run test/dev-close.ts
 */
import { createServer, request, Agent, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { buildConfig } from '#src/config.ts';
import { ForgeClient } from '#src/client.ts';
import { startDevServer } from '#src/dev/server.ts';
import { stopEsbuild } from '#src/dev/compile.ts';

let failures = 0;

/**
 * Records one check.
 * @param label what is checked
 * @param cond the result
 * @param detail printed on failure
 */
function ok(label: string, cond: unknown, detail?: unknown): void {
    if (!cond) failures++;
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${cond ? '' : '  ' + JSON.stringify(detail)}`);
}

/** How long close() may take with every connection still open (the updater gives each step 6 s). */
const CLOSE_DEADLINE_MS = 3000;

const here = dirname(fileURLToPath(import.meta.url));
// The dev host's build isn't needed to measure close(): an assets folder with the two kit sheets the portal sheet
// imports, empty.
const assetsDir = mkdtempSync(join(tmpdir(), 'rpf-dev-close-'));
mkdirSync(join(assetsDir, 'css'));
writeFileSync(join(assetsDir, 'css', 'tw-animate.css'), '');
writeFileSync(join(assetsDir, 'css', 'shadcn-tailwind.css'), '');

// A fake instance: a REST answer with a session cookie, a portal page with a g_ck, and an /amb that never answers.
let ambSeen = 0;
let ambClosed = 0;
const instance: Server = createServer((req, res) => {
    const path = String(req.url || '').split('?')[0] ?? '';
    if (path === '/amb') {
        ambSeen++;
        // Never answered: closed only when the dev server ends the upstream request.
        req.socket.on('close', () => ambClosed++);
        return;
    }
    if (path.startsWith('/api/now/table/sys_user')) {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': 'JSESSIONID=fake; Path=/' });
        return res.end(JSON.stringify({ result: [{ sys_id: 'u1', user_name: 'admin', name: 'Admin' }] }));
    }
    if (path.startsWith('/x/312987/portal/site/')) {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        return res.end(`<script>var g_ck = '${'a'.repeat(64)}';</script>`);
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end('{"error":{"message":"not here"}}');
});
await new Promise<void>((r) => instance.listen(0, '127.0.0.1', () => r()));
const instanceUrl = `http://127.0.0.1:${(instance.address() as AddressInfo).port}`;

const dir = mkdtempSync(join(tmpdir(), 'rpf-dev-close-'));
writeFileSync(
    join(dir, 'portal.mjs'),
    "export default { slug: 'close-test', name: 'Close test', pages: [{ route: 'home', name: 'Home', widgets: [] }] };\n"
);
mkdirSync(join(dir, 'components'), { recursive: true });

const env: Record<string, string> = {
    RP_INSTANCE: instanceUrl,
    FORGE_AUTH: 'basic',
    RP_USER: 'admin',
    RP_PASSWORD: 'x',
};
const config = buildConfig((name) => env[name] || '');
const logs: string[] = [];
const dev = await startDevServer({
    dir,
    config,
    client: new ForgeClient(config),
    assetsDir,
    log: (l) => logs.push(l),
});
const base = new URL(dev.url);
const enter = new URL(dev.enterUrl);

/**
 * One request to the dev server over a keep-alive agent, with the run cookie.
 * @param agent the connection pool (kept, so its sockets stay open)
 * @param path the path
 * @param cookie the run cookie
 * @param onResponse called with the response (the body is left to the caller)
 */
function get(
    agent: Agent,
    path: string,
    cookie: string,
    onResponse: (res: import('node:http').IncomingMessage) => void
) {
    const req = request(
        { host: base.hostname, port: base.port, path, agent, headers: { Cookie: cookie, Host: base.host } },
        onResponse
    );
    req.on('error', () => {});
    req.end();
    return req;
}

const agent = new Agent({ keepAlive: true, maxSockets: 8 });
// Enter: the run cookie.
const cookie = await new Promise<string>((r) =>
    get(agent, `/__rpf/enter?k=${enter.searchParams.get('k')}`, '', (res) => {
        res.resume();
        r(String((res.headers['set-cookie'] || [])[0] || '').split(';')[0]);
    })
);
ok('entered (run cookie)', cookie.startsWith('rpf_run='), cookie);
// An answered request: its socket stays in the agent's pool (idle keep-alive).
await new Promise<void>((r) =>
    get(agent, '/__rpf/api/boot', cookie, (res) => {
        res.resume();
        res.on('end', () => r());
    })
);
// The event stream: open until the server ends it.
let sseEnded = false;
await new Promise<void>((r) =>
    get(agent, '/__rpf/events', cookie, (res) => {
        res.on('data', () => r());
        res.on('close', () => (sseEnded = true));
    })
);
// AMB's long poll, proxied to the instance, which never answers.
get(agent, '/amb', cookie, (res) => res.resume());
for (let i = 0; i < 50 && !ambSeen; i++) await new Promise((r) => setTimeout(r, 50));
ok('the long poll reached the instance', ambSeen === 1, { ambSeen, logs });

const t0 = Date.now();
const closed = await Promise.race([
    dev.close().then(() => true),
    new Promise<false>((r) => setTimeout(() => r(false), CLOSE_DEADLINE_MS)),
]);
const ms = Date.now() - t0;
ok(`close() resolves with connections open (${ms} ms)`, closed, { ms });
// The ends travel over sockets: wait for them (5 s) rather than a fixed time.
for (const end = Date.now() + 5000; !(sseEnded && ambClosed >= 1) && Date.now() < end; )
    await new Promise((r) => setTimeout(r, 25));
ok('the event stream was ended', sseEnded);
ok('the proxied long poll was ended upstream too', ambClosed >= 1, { ambClosed });

agent.destroy();
await stopEsbuild();
instance.closeAllConnections?.();
await new Promise<void>((r) => instance.close(() => r()));
rmSync(dir, { recursive: true, force: true });
console.log(failures ? `${failures} failed` : 'all ok');
process.exit(failures ? 1 : 0);
