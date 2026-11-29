/**
 * The agent browser's robustness (B9 Run A) and the dev URL / instance id helpers:
 *
 * - site URLs: dev_open params dash-cased into the one /params/ segment, a `?a=b` route suffix split off;
 * - wire ids: local placement ids with `#` go to the instance under an alias and come back under their own name;
 * - in a real headless browser (skipped without Chrome / Edge): a beforeunload dialog after a real click no longer
 *   holds the page (sync location.assign, Page.navigate), alert is accepted and confirm dismissed, each logged;
 *   waitIdle doesn't report the old page idle during a navigation; a page that never answers fails with a clear
 *   error after the call's deadline instead of hanging.
 *
 *   bun run test/dev-agent.ts
 */
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BLOCKED_PREFIX, DevPage, findBrowser, openBrowser } from '../src/dev/agent.ts';
import { devRouteUrl, paramName, siteUrl, stageUrl } from '../src/dev/stage-protocol.ts';
import { INSTANCE_ID, WireIds, wireId } from '../src/dev/wire-ids.ts';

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

/* ---------------- Site URLs ---------------- */

const S = '/x/312987/portal/site/hr';
ok('paramName dash-cases', paramName('sysId') === 'sys-id' && paramName('sys_id') === 'sys-id', paramName('sysId'));
ok('paramName keeps dashes', paramName('page-id') === 'page-id' && paramName('recordId') === 'record-id');
ok('home without params', siteUrl('hr', '') === S);
ok(
    'record page: one params segment, dash-cased, encoded',
    siteUrl('hr', 'case', { table: 'sn_hr_core_case', sysId: 'abc' }) ===
        `${S}/params/page-id/case/table/sn_hr_core_case/sys-id/abc`,
    siteUrl('hr', 'case', { table: 'sn_hr_core_case', sysId: 'abc' })
);
ok('slash routes stay one page id', devRouteUrl('hr', 'kb/article') === `${S}/params/page-id/kb%2Farticle`);
ok(
    'a ?a=b suffix becomes params',
    devRouteUrl('hr', 'list?table=incident&query=active=true') ===
        `${S}/params/page-id/list/table/incident/query/active%3Dtrue`,
    devRouteUrl('hr', 'list?table=incident&query=active=true')
);
ok(
    'params win over the suffix',
    devRouteUrl('hr', 'list?table=a', { table: 'b' }) === `${S}/params/page-id/list/table/b`
);
ok('a site path is kept', devRouteUrl('hr', '/x/312987/portal/site/hr/params/page-id/x') === `${S}/params/page-id/x`);
ok('empty params are left out', siteUrl('hr', 'case', { table: '', sysId: undefined }) === `${S}/params/page-id/case`);
ok(
    'stageUrl unchanged',
    stageUrl('st', { table: 't', sysId: 's', q: [['a', 'b c']] }) ===
        '/x/312987/portal/site/st/params/page-id/stage/table/t/sys-id/s/q/a%3Db%2520c',
    stageUrl('st', { table: 't', sysId: 's', q: [['a', 'b c']] })
);

/* ---------------- Wire ids ---------------- */

const local = 'local:placement:page:home/x_312987_hr_test/hr-greeting#4';
ok('a # id is not an instance id', !INSTANCE_ID.test(local));
ok('its wire id is', INSTANCE_ID.test(wireId(local)) && wireId(local).endsWith('hr-greeting~h4'), wireId(local));
ok('a valid id goes as it is', wireId('1954ba9283b41390e8fbc9a6feaad36a') === '1954ba9283b41390e8fbc9a6feaad36a');
ok('other characters are escaped', INSTANCE_ID.test(wireId('a b?c~')), wireId('a b?c~'));
const batch = new WireIds();
const a1 = batch.out(local);
const a2 = batch.out('local:placement:page:home/x_312987_hr_test/hr-greeting~h4');
ok('collisions in a batch get distinct names', a1 !== a2 && INSTANCE_ID.test(a2), [a1, a2]);
const back = batch.back({ [a1]: { ok: true }, [a2]: { ok: false } }) as Record<string, any>;
ok('answers come back under the real ids', back[local]?.ok === true && Object.keys(back).length === 2, back);

/* ---------------- The browser ---------------- */

let browserPath = '';
try {
    browserPath = findBrowser();
} catch {
    browserPath = '';
}
if (!browserPath) {
    console.log('SKIP  browser checks: no Chrome or Edge found');
    process.exit(failures ? 1 : 0);
}

// Pages with the dev host's idle hook; /slow answers after 1.5 s (a navigation that takes a while).
const page = (name: string) =>
    `<!doctype html><title>${name}</title><script>window.__RPF_AGENT__ = { idle: () => ({ idle: true }) };</script>` +
    `<button id="b" style="width:200px;height:80px">${name}</button>`;
const server = createServer((req, res) => {
    const name = String(req.url || '/').slice(1) || 'home';
    const send = () => {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(page(name));
    };
    if (name === 'slow') setTimeout(send, 1500);
    else send();
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
const origin = `http://127.0.0.1:${(server.address() as any).port}`;

const profileDir = mkdtempSync(join(tmpdir(), 'forge-agent-'));
const browser = await openBrowser({ profileDir, headless: true });
const p = new DevPage(browser, { url: origin, enterUrl: origin + '/?k=x', slug: 'x', pid: 0 } as any);
const call = (m: string, params: Record<string, unknown> = {}) => (p as any).call(m, params);
/** Navigates with the protocol and waits for the load. */
const goto = async (path: string) => {
    await call('Page.navigate', { url: origin + path });
    await p.waitIdle(10000);
};
try {
    await p.init(800, 600);
    await goto('/form');
    // A "Leave site?" guard and a real click (sticky user activation): the case that held the page in Run A.
    await p.evaluate(`window.addEventListener('beforeunload', (e) => e.preventDefault()); true`);
    await p.click('#b');
    const t0 = Date.now();
    const r = await p.evaluate(`location.assign('/next'); 'nav'`, 10000).catch((e) => 'error: ' + e.message);
    ok('sync location.assign behind a beforeunload guard returns', r === 'nav' || /navigated/.test(String(r)), r);
    ok('waitIdle after it', (await p.waitIdle(10000)) === true);
    ok('the page moved on', (await p.evaluate('location.pathname')) === '/next', Date.now() - t0);
    ok(
        'the dialog was logged',
        p.consoleMessages().some((m) => m.level === 'dialog' && /beforeunload dialog accepted/.test(m.text)),
        p.consoleMessages()
    );

    // Page.navigate (dev_open's way) behind the same guard.
    await p.evaluate(`window.addEventListener('beforeunload', (e) => e.preventDefault()); true`);
    await p.click('#b');
    await goto('/third');
    ok('Page.navigate behind a beforeunload guard goes through', (await p.evaluate('location.pathname')) === '/third');

    // alert accepted, confirm dismissed (an agent never agrees to a delete by accident).
    const answers = await p.evaluate(`(() => { alert('x'); return confirm('Delete?'); })()`, 10000);
    ok('confirm is dismissed', answers === false, answers);
    ok(
        'alert and confirm are logged',
        p.consoleMessages().filter((m) => m.level === 'dialog').length >= 4,
        p.consoleMessages().filter((m) => m.level === 'dialog')
    );

    // waitIdle during a slow navigation: the old page must not count as idle.
    await p.evaluate(`setTimeout(() => location.assign('/slow'), 0); true`);
    await new Promise((res) => setTimeout(res, 100));
    ok('waitIdle waits for the new page', (await p.waitIdle(10000)) === true);
    ok('it is the new page', (await p.evaluate('location.pathname')) === '/slow');

    // A page that never answers: the call fails after its deadline, with the clear error.
    p.evaluate('while (true) {}', 60000).catch(() => {});
    await new Promise((res) => setTimeout(res, 200));
    const t1 = Date.now();
    const blocked = await p.evaluate('1 + 1', 1500).then(
        () => 'answered',
        (e) => String(e.message)
    );
    ok('a blocked page fails with a clear error', blocked.startsWith(BLOCKED_PREFIX), blocked);
    ok('after the deadline, not forever', Date.now() - t1 < 5000, Date.now() - t1);
    let idleErr = '';
    await p.waitIdle(1500).catch((e) => (idleErr = String(e.message)));
    ok('waitIdle on a blocked page is an error, not a hang', idleErr.startsWith(BLOCKED_PREFIX), idleErr);
} finally {
    await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
    server.close();
    try {
        rmSync(profileDir, { recursive: true, force: true });
    } catch {
        // The browser may still hold the profile for a moment.
    }
}
console.log(failures ? `\n${failures} failure(s)` : '\nall passed');
process.exit(failures ? 1 : 0);
