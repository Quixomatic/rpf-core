/**
 * `rpf dev`'s proxy guards (security audit findings T2 to T4), as functions and through a dev server
 * against a fake instance:
 *
 * - T2: proxied instance documents (HTML, SVG, XML, untyped) get the sandbox CSP; JSON, images, PDFs and the dev
 *   host's own pages and assets don't;
 * - T3: GraphQL in read-only mode is parsed: batched, aliased, commented and oddly spaced mutations, GET ?query=,
 *   fragments and subscriptions; anything unparsable is refused;
 * - L4: the page's annotations: refused in a read-only browser without asking for a write approval, saved (and
 *   limited per minute) in a normal one;
 * - T4: read-only GETs pass only for known reads (xmlhttp.do, sys_action, scripted REST and path tricks refused).
 *
 *   bun run test/dev-guard.ts
 */
import { createServer, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { buildConfig } from '#src/config.ts';
import { ForgeClient } from '#src/client.ts';
import { startDevServer } from '#src/dev/server.ts';
import { stopEsbuild } from '#src/dev/compile.ts';
import {
    graphqlDocumentRefusal,
    graphqlRequestRefusal,
    isDocumentType,
    PROXIED_DOCUMENT_CSP,
    readOnlyGetRefusal,
} from '#src/dev/guard.ts';
import { graphqlRefusal } from '#src/discover/data.ts';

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

/* ---------------- T2: document types ---------------- */

for (const t of [
    'text/html',
    'text/html; charset=UTF-8',
    'TEXT/HTML',
    'image/svg+xml',
    'application/xhtml+xml',
    'text/xml',
    'application/xml',
    'application/rss+xml',
    '',
    null,
])
    ok(`T2: ${JSON.stringify(t)} is a document`, isDocumentType(t));
for (const t of [
    'application/json',
    'application/json; charset=utf-8',
    'image/png',
    'application/pdf',
    'text/plain',
    'text/javascript',
    'text/css',
    'application/octet-stream',
])
    ok(`T2: ${t} is not a document`, !isDocumentType(t));

/* ---------------- T3: GraphQL ---------------- */

const q = (s: string) => graphqlDocumentRefusal(s);
ok('T3: a query runs', q('query { GlideRecord_Query { incident { _results { number { value } } } } }') === '');
ok('T3: an anonymous query runs', q('{ a { b } }') === '');
ok('T3: an aliased query runs', q('query { x: incident { y: number } }') === '');
ok(
    'T3: a query with fragments runs',
    q('query Q { ...F } fragment F on Query { a { ...G } } fragment G on A { b }') === ''
);
ok('T3: a mutation is refused', /mutations are refused/.test(q('mutation { x }')));
ok('T3: a subscription is refused', /subscriptions are refused/.test(q('subscription S { recordChanged { id } }')));
ok('T3: a mutation after a query is refused', /mutation/.test(q('query A { a } mutation B { b }')));
ok('T3: a mutation behind a comment line is refused', /mutation/.test(q('# just a query\nmutation { x }')));
ok('T3: a mutation in odd whitespace is refused', /mutation/.test(q('﻿\t ,,mutation\r\n{x}')));
ok('T3: a mutation with an alias is refused', /mutation/.test(q('mutation { ok: deleteIncident(id: "1") { id } }')));
ok('T3: comma-glued keyword is still a mutation', /mutation/.test(q(',mutation,M,{x}')));
ok('T3: the word in a string or comment does not refuse', q('query { a(q: "mutation") } # mutation') === '');
ok('T3: a block string does not refuse', q('query { a(q: """subscription""") }') === '');
ok('T3: unparsable is refused', /not valid GraphQL/.test(q('mutation{')));
ok('T3: a regex-style bypass (mutation word split) is refused', !!q('mutat\\u0069on { x }'));
ok('T3: fragments only (no operation) are refused', /no operation/.test(q('fragment F on Q { a }')));
ok('T3: empty is refused', !!q('   '));
ok('T3: a non-string is refused', !!graphqlDocumentRefusal(42));
const r = (body: unknown, search = '') =>
    graphqlRequestRefusal('POST', new URLSearchParams(search), typeof body === 'string' ? body : JSON.stringify(body));
ok('T3: a JSON query body runs', r({ query: '{ a }', variables: {} }) === '');
ok('T3: a batch of queries runs', r([{ query: '{ a }' }, { query: 'query B { b }' }]) === '');
ok('T3: a batch with one mutation is refused', /mutation/.test(r([{ query: '{ a }' }, { query: 'mutation { b }' }])));
ok('T3: an empty batch is refused', !!r([]));
ok('T3: a batch item that is not an object is refused', !!r(['{ a }']));
ok('T3: a body without a query is refused', !!r({ operationName: 'X' }));
ok('T3: a non-JSON body is refused', /not JSON/.test(r('mutation { x }')));
ok(
    'T3: a POST with ?query=mutation is refused',
    /mutation/.test(r({ query: '{ a }' }, 'query=mutation%20%7B%20x%20%7D'))
);
ok(
    'T3: GET ?query= with a query runs',
    graphqlRequestRefusal('GET', new URLSearchParams('query=' + encodeURIComponent('{ a }'))) === ''
);
ok(
    'T3: GET ?query= with a mutation is refused',
    /mutation/.test(graphqlRequestRefusal('GET', new URLSearchParams('query=' + encodeURIComponent('mutation{x}'))))
);
ok(
    'T3: GET with two ?query= checks both',
    /mutation/.test(graphqlRequestRefusal('GET', new URLSearchParams('query=%7Ba%7D&query=mutation%7Bx%7D')))
);
ok('T3: GET without ?query= is refused', !!graphqlRequestRefusal('GET', new URLSearchParams('')));
ok('T3: data_graphql keeps its message', /data_graphql only runs queries/.test(graphqlRefusal('mutation { x }')));

/* ---------------- T4: read-only GETs ---------------- */

const g = (url: string, proxied = true) => {
    const u = new URL(url, 'http://127.0.0.1');
    return readOnlyGetRefusal(u.pathname, u.searchParams, proxied);
};
for (const url of [
    '/amb',
    '/api/now/table/incident?sysparm_query=active%3Dtrue&sysparm_limit=10',
    '/api/now/v2/table/incident/0123456789abcdef0123456789abcdef',
    '/api/now/stats/kb_knowledge?sysparm_count=true',
    '/api/now/attachment?sysparm_query=table_sys_id%3Dx',
    '/api/now/attachment/0123456789abcdef0123456789abcdef/file',
    '/api/now/graphql?query=' + encodeURIComponent('{ a }'),
    '/api/now/ui/meta/incident',
    '/api/now/ui/glideRecord/incident/0123456789abcdef0123456789abcdef?sysparm_display_value=all',
    '/api/sn_sc/servicecatalog/items?sysparm_text=laptop',
    '/api/sn_sc/servicecatalog/items/0123456789abcdef0123456789abcdef',
    '/api/x_312987_portal/rp/portals/demo/bootstrap',
    '/api/x_312987_portal/rp/properties?portal=demo&names=x',
    '/api/x_312987_portal/rp/icons/lucide',
    '/api/x_312987_portal/rp/actions/classic-form?table=incident&sysId=x',
    '/sys_attachment.do?sys_id=0123456789abcdef0123456789abcdef',
    '/sys_attachment.do?sys_id=0123456789abcdef0123456789abcdef&view=true',
    '/0123456789abcdef0123456789abcdef.iix?t=small',
    '/images/logo.png',
    '/logo.svg',
])
    ok(`T4: GET ${url} passes`, g(url) === '', g(url));
for (const url of [
    '/xmlhttp.do?sysparm_processor=X&sysparm_name=y',
    '/xmlhttp.do',
    '/api/x_acme/custom/do_something',
    '/api/x_312987_portal/rp/anything-else',
    '/api/now/v1/cs/consumerAccount/x/sync',
    '/api/sn_sc/servicecatalog/cart',
    '/api/now/table/incident?sys_action=sysverb_delete',
    '/sys_attachment.do?sys_id=x&sysparm_ck=y',
    '/sys_attachment.do?sys_id=x&delete=true',
    '/sys_attachment.do',
    '/api/now/table/..;/..;/..;/xmlhttp.do',
    '/api/now/table/%2e%2e/xmlhttp.do',
    '/api/now/graphql?query=' + encodeURIComponent('mutation { x }'),
    '/api/now/graphql',
    '/logo.svg?sys_action=x',
])
    ok(`T4: GET ${url} is refused`, g(url) !== '');
ok('T4: GET of rpf server calls is refused', g('/__rpf/server/execute/x', false) !== '');
ok('T4: a local (unproxied) GET is not judged', g('/.well-known/x', false) === '');

/* ---------------- Through a dev server ---------------- */

const assetsDir = mkdtempSync(join(tmpdir(), 'rpf-dev-guard-'));
mkdirSync(join(assetsDir, 'css'));
writeFileSync(join(assetsDir, 'css', 'tw-animate.css'), '');
writeFileSync(join(assetsDir, 'css', 'shadcn-tailwind.css'), '');
writeFileSync(join(assetsDir, 'boot.js'), 'export {};');
writeFileSync(join(assetsDir, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');

// What reached the fake instance (path + query), so refusals can be shown to stop before it.
const seen: string[] = [];
const instance: Server = createServer((req, res) => {
    const url = String(req.url || '');
    const path = url.split('?')[0] ?? '';
    seen.push(req.method + ' ' + url);
    if (path.startsWith('/api/now/table/sys_user')) {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': 'JSESSIONID=fake; Path=/' });
        return res.end(JSON.stringify({ result: [{ sys_id: 'u1', user_name: 'admin', name: 'Admin' }] }));
    }
    if (path.startsWith('/x/312987/portal/site/')) {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        return res.end(`<script>var g_ck = '${'a'.repeat(64)}';</script>`);
    }
    if (path === '/api/x_acme/html/page') {
        res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Security-Policy': "default-src 'self'" });
        return res.end('<script>alert(document.domain)</script>');
    }
    if (path === '/evil.svg') {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
        return res.end('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
    }
    if (path === '/sys_attachment.do') {
        res.writeHead(200, { 'Content-Type': 'application/pdf' });
        return res.end('%PDF-1.4');
    }
    if (path === '/logo.png') {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        return res.end('png');
    }
    if (path === '/api/now/graphql') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end('{"data":{}}');
    }
    if (path === '/xmlhttp.do') {
        res.writeHead(200, {});
        return res.end('<xml answer="1"/>');
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"result":[]}');
});
await new Promise<void>((r) => instance.listen(0, '127.0.0.1', () => r()));
const instanceUrl = `http://127.0.0.1:${(instance.address() as AddressInfo).port}`;

const dir = mkdtempSync(join(tmpdir(), 'rpf-dev-guard-'));
writeFileSync(
    join(dir, 'portal.mjs'),
    "export default { slug: 'guard-test', name: 'Guard test', pages: [{ route: 'home', name: 'Home', widgets: [] }] };\n"
);
mkdirSync(join(dir, 'components'), { recursive: true });
const env: Record<string, string> = {
    RP_INSTANCE: instanceUrl,
    FORGE_AUTH: 'basic',
    RP_USER: 'admin',
    RP_PASSWORD: 'x',
};
const config = buildConfig((name) => env[name] || '');
/** The writes the server asked an approval for (none is given: null leaves the refusal in place). */
const asked: string[] = [];
const dev = await startDevServer({
    dir,
    config,
    client: new ForgeClient(config),
    assetsDir,
    log: () => {},
    onBrowserWrite: async (w) => {
        asked.push(w.path);
        return null;
    },
});
const key = new URL(dev.enterUrl).searchParams.get('k');

/**
 * Enters the run and returns the cookies (run key, plus the read-only flag in readonly mode).
 * @param mode 'readonly' for an agent's browser
 * @returns the Cookie header value
 */
async function enter(mode = ''): Promise<string> {
    const res = await fetch(`${dev.url}/__rpf/enter?k=${key}${mode ? '&mode=' + mode : ''}`, { redirect: 'manual' });
    return res.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .filter((c) => !c.endsWith('='))
        .join('; ');
}
const rw = await enter();
const ro = await enter('readonly');

/**
 * One request to the dev server.
 * @param cookie the run cookies
 * @param path path and query
 * @param init method and body
 * @returns status, headers and body text
 */
async function call(cookie: string, path: string, init: { method?: string; body?: string } = {}) {
    const res = await fetch(dev.url + path, {
        method: init.method || 'GET',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: init.body,
        redirect: 'manual',
    });
    return { status: res.status, csp: res.headers.get('content-security-policy') || '', text: await res.text() };
}

// T2 through the proxy.
const html = await call(rw, '/api/x_acme/html/page');
ok('T2: proxied scripted REST HTML is sandboxed', html.csp === PROXIED_DOCUMENT_CSP, html);
const svg = await call(rw, '/evil.svg');
ok('T2: a proxied SVG is sandboxed', svg.csp === PROXIED_DOCUMENT_CSP, svg);
const xml = await call(rw, '/xmlhttp.do');
ok('T2: an untyped proxied answer is sandboxed', xml.csp === PROXIED_DOCUMENT_CSP, xml);
const json = await call(rw, '/api/now/table/incident');
ok('T2: proxied JSON has no CSP', json.status === 200 && json.csp === '', json);
const png = await call(rw, '/logo.png');
ok('T2: a proxied image has no CSP', png.status === 200 && png.csp === '', png);
const pdf = await call(rw, '/sys_attachment.do?sys_id=0123456789abcdef0123456789abcdef');
ok('T2: a proxied PDF has no CSP (the PDF viewer stays)', pdf.status === 200 && pdf.csp === '', pdf);
const shell = await call(rw, '/x/312987/portal/site/guard-test');
ok(
    "T2: the dev host's page keeps its own CSP",
    shell.status === 200 && /script-src 'self'/.test(shell.csp) && !/sandbox/.test(shell.csp),
    shell
);
const asset = await call(rw, '/__rpf/host/logo.svg');
ok("T2: the dev host's own SVG asset has no sandbox", asset.status === 200 && asset.csp === '', asset);
const bootJs = await call(rw, '/__rpf/host/boot.js');
ok("T2: the dev host's script has no sandbox", bootJs.status === 200 && bootJs.csp === '', bootJs);

// T3 / T4 through the read-only browser.
const before = seen.length;
const mutation = await call(ro, '/api/now/graphql', {
    method: 'POST',
    body: JSON.stringify({ query: '# hi\nmutation{x}' }),
});
ok('T3: read-only GraphQL mutation is a 403', mutation.status === 403 && /rpf_read_only/.test(mutation.text), mutation);
const batch = await call(ro, '/api/now/graphql', {
    method: 'POST',
    body: JSON.stringify([{ query: '{ a }' }, { query: 'subscription { s }' }]),
});
ok('T3: read-only batched subscription is a 403', batch.status === 403, batch);
const getMutation = await call(ro, '/api/now/graphql?query=' + encodeURIComponent('mutation { x }'));
ok('T3: read-only GET ?query=mutation is a 403', getMutation.status === 403, getMutation);
ok('T3/T4: nothing refused reached the instance', seen.length === before, seen.slice(before));
const query = await call(ro, '/api/now/graphql', { method: 'POST', body: JSON.stringify({ query: '{ a }' }) });
ok('T3: read-only GraphQL query passes', query.status === 200, query);
const xmlhttp = await call(ro, '/xmlhttp.do?sysparm_processor=X');
ok('T4: read-only GET /xmlhttp.do is a 403', xmlhttp.status === 403 && /GlideAjax/.test(xmlhttp.text), xmlhttp);
const custom = await call(ro, '/api/x_acme/html/page');
ok('T4: read-only GET of another scripted REST is a 403', custom.status === 403, custom);
const table = await call(ro, '/api/now/table/incident?sysparm_limit=1');
ok('T4: read-only Table API GET passes', table.status === 200, table);
const rwXml = await call(rw, '/xmlhttp.do');
ok('T4: a normal browser still reaches /xmlhttp.do', rwXml.status === 200, rwXml);

/* ---------------- L4: annotations ---------------- */

/** A page's annotation with an id of its own. */
const annotation = (i: number) =>
    JSON.stringify({
        id: `ann-20261215120000-${i.toString(16).padStart(6, '0')}`,
        pageUrl: `${dev.url}/x/312987/portal/site/guard`,
        comment: 'taller',
        regions: [{ rect: { x: 0, y: 0, width: 10, height: 10 } }],
    });
const saved = join(dir, '.forge', 'annotations');
asked.length = 0;
const roSave = await call(ro, '/__rpf/annotations', { method: 'POST', body: annotation(0) });
ok(
    'L4: a read-only browser saves no annotation, and nobody is asked to approve it',
    roSave.status === 403 && !existsSync(saved) && asked.length === 0,
    { roSave, asked }
);
ok('L4: the refusal is a sentence the page can show', /read-only preview/.test(JSON.parse(roSave.text).error), roSave);
const boots = await Promise.all(
    [ro, rw].map(async (c) => JSON.parse((await call(c, '/__rpf/api/boot')).text).readOnly)
);
ok('L4: the page knows whether it is read-only', boots[0] === true && boots[1] === false, boots);
const statuses: number[] = [];
for (let i = 1; i <= 21; i++)
    statuses.push((await call(rw, '/__rpf/annotations', { method: 'POST', body: annotation(i) })).status);
ok(
    'L4: a normal browser saves, up to 20 a minute',
    statuses.slice(0, 20).every((s) => s === 200) && statuses[20] === 429 && readdirSync(saved).length === 20,
    statuses
);

await dev.close();
await stopEsbuild();
instance.closeAllConnections?.();
await new Promise<void>((r) => instance.close(() => r()));
rmSync(dir, { recursive: true, force: true });
rmSync(assetsDir, { recursive: true, force: true });
console.log(failures ? `${failures} failed` : 'all ok');
process.exit(failures ? 1 : 0);
