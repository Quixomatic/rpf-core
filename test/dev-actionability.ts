/**
 * The agent browser's actionability checks and form actions (dev/actionability.ts) in a real headless browser
 * (Chrome / Edge; skipped without one), on a synthetic page served by a tiny local server:
 *
 * - click refuses hidden (display: none across a shadow boundary, opacity 0, visibility, zero size), disabled
 *   (disabled, a disabled fieldset, aria-disabled, inert), off-screen and covered targets with coded errors naming
 *   the cause, fast; a target below the fold is scrolled to; shadow roots, a same-origin iframe and a cross-site
 *   (out-of-process) iframe work, and a cover over an iframe is found from inside it;
 * - type / fill refuse buttons, checkboxes, read-only and disabled fields, read the value back and warn on a mask or
 *   maxlength; fill replaces, type appends;
 * - check sets native, label-wrapped hidden and ARIA checkboxes and reports the state; click reports it too;
 * - select picks native options (option_not_found lists them), an ARIA combobox with a portaled listbox, a filtered
 *   combobox, and refuses a non-select.
 *
 * Browser profiles go under RPF_TEST_TMP when set (else the OS temp folder).
 *
 *   bun run test/dev-actionability.ts
 */
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DevPage, findBrowser, openBrowser } from '#src/dev/agent.ts';
import { ActionError } from '#src/dev/actionability.ts';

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

/**
 * Runs an action that must be refused, and returns the error (or the result when it wasn't).
 * @param fn the action
 * @returns the ActionError, or a marker object
 */
async function refused(fn: () => Promise<unknown>): Promise<{ code?: string; message: string; ms: number }> {
    const t0 = Date.now();
    try {
        const r = await fn();
        return { message: 'not refused: ' + JSON.stringify(r), ms: Date.now() - t0 };
    } catch (e: any) {
        return {
            code: e instanceof ActionError ? e.code : e?.code,
            message: String(e?.message),
            ms: Date.now() - t0,
        };
    }
}

let browserPath = '';
try {
    browserPath = findBrowser();
} catch {
    browserPath = '';
}
if (!browserPath) {
    console.log('SKIP  no Chrome or Edge found');
    process.exit(0);
}

/** The cross-site frame's page (served on "localhost" while the main page is on 127.0.0.1: another site). */
const CHILD = `<!doctype html><body style="margin:0">
<button id="xbtn" onclick="parent.postMessage('xbtn', '*')" style="margin:10px">Cross-site</button>
</body>`;

/** The fixture page: every case the checks have to tell apart. */
const PAGE = (childOrigin: string) => `<!doctype html>
<html><head><style>
    body { margin: 0; font: 14px sans-serif; scroll-behavior: smooth; }
    section { padding: 6px; }
    #banner { position: fixed; left: 0; right: 0; bottom: 0; height: 80px; background: #eee; z-index: 10; }
</style></head><body>
<section>
    <button id="ok" onclick="log('ok')">OK</button>
    <button id="dis" disabled onclick="log('dis')">Disabled</button>
    <fieldset disabled><button id="fsb" onclick="log('fsb')">In fieldset</button></fieldset>
    <div id="aria" role="button" aria-disabled="true" onclick="log('aria')">Aria disabled</div>
    <div inert><button id="inert" onclick="log('inert')">Inert</button></div>
    <button id="op" style="opacity:0" onclick="log('op')">Transparent</button>
    <button id="vis" style="visibility:hidden">Invisible</button>
    <button id="zero" style="width:0;height:0;padding:0;border:0;overflow:hidden">Zero</button>
    <button id="away" style="position:fixed;left:-500px;top:10px">Away</button>
    <div id="host"></div>
</section>
<section>
    <input id="name" value="">
    <input id="phone" placeholder="digits">
    <input id="short" maxlength="3">
    <input id="ro" readonly value="fixed">
    <input id="pw" type="password">
    <input id="date" type="date">
    <textarea id="ta">ab</textarea>
    <div id="ce" contenteditable="true">x</div>
</section>
<section>
    <input id="cb" type="checkbox">
    <label id="styled"><input id="hiddencb" type="checkbox" style="position:absolute;opacity:0;width:1px;height:1px"> Styled</label>
    <div id="ariacb" role="checkbox" aria-checked="false" tabindex="0" onclick="this.setAttribute('aria-checked', this.getAttribute('aria-checked') === 'true' ? 'false' : 'true')">Aria box</div>
    <select id="sel"><option value="a">Apple</option><option value="b">Banana</option><option value="c" disabled>Cherry</option></select>
    <button id="combo" role="combobox" aria-expanded="false" aria-controls="combo-list" onclick="toggleCombo()">Pick a fruit</button>
    <input id="filter" role="combobox" aria-expanded="false" aria-controls="filter-list" oninput="filterList()" placeholder="Search">
    <ul id="filter-list" role="listbox" style="display:none"></ul>
</section>
<section>
    <iframe id="same" style="width:300px;height:80px;border:4px solid #888;padding:6px" srcdoc="<button id=inner onclick=&quot;parent.log('inner')&quot;>Inner</button>"></iframe>
    <div style="position:relative;display:inline-block">
        <iframe id="covered-frame" style="width:300px;height:80px;border:0" srcdoc="<button id=under>Under</button>"></iframe>
        <div id="frame-cover" style="position:absolute;inset:0;background:rgba(0,0,0,.1)"></div>
    </div>
    <iframe id="cross" style="width:300px;height:80px;border:0" src="${childOrigin}/child"></iframe>
</section>
<div style="height:2000px"></div>
<button id="far" onclick="log('far')">Far below</button>
<div style="height:400px"></div>
<div id="banner"><button id="consent">Accept</button></div>
<button id="behind" style="position:fixed;bottom:20px;left:20px;z-index:1" onclick="log('behind')">Behind the banner</button>
<script>
    window.__log = [];
    function log(x) { window.__log.push(x); }
    addEventListener('message', (e) => log(e.data));
    // A shadow-root widget: a visible button, and one hidden by a wrapper inside the shadow root.
    const root = document.getElementById('host').attachShadow({ mode: 'open' });
    root.innerHTML = '<button class="approve">Approve</button><div style="display:none"><button class="ghost">Ghost</button></div>';
    root.querySelector('.approve').onclick = () => log('approve');
    // A phone mask: 8 digits become 1234-5678.
    const phone = document.getElementById('phone');
    phone.addEventListener('input', () => {
        const d = phone.value.replace(/\\D/g, '').slice(0, 8);
        phone.value = d.length > 4 ? d.slice(0, 4) + '-' + d.slice(4) : d;
    });
    // A combobox whose listbox is portaled to the end of the body when it opens.
    function toggleCombo() {
        const b = document.getElementById('combo');
        let list = document.getElementById('combo-list');
        if (list) { list.remove(); b.setAttribute('aria-expanded', 'false'); return; }
        list = document.createElement('div');
        list.id = 'combo-list';
        list.setAttribute('role', 'listbox');
        list.style.cssText = 'position:fixed;top:40px;left:300px;background:#fff;border:1px solid #999;z-index:20';
        for (const [v, l] of [['apple', 'Apple'], ['banana', 'Banana'], ['blueberry', 'Blueberry']]) {
            const o = document.createElement('div');
            o.setAttribute('role', 'option');
            o.dataset.value = v;
            o.textContent = l;
            o.style.padding = '4px';
            o.onclick = () => { b.textContent = l; list.remove(); b.setAttribute('aria-expanded', 'false'); };
            list.appendChild(o);
        }
        document.body.appendChild(list);
        b.setAttribute('aria-expanded', 'true');
    }
    // Escape closes it, as real comboboxes do.
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.getElementById('combo-list')) toggleCombo(); });
    // A filtered combobox: options render only for what was typed.
    function filterList() {
        const input = document.getElementById('filter');
        const list = document.getElementById('filter-list');
        list.innerHTML = '';
        const q = input.value.toLowerCase();
        for (const l of ['Alpha', 'Beta', 'Gamma']) if (q && l.toLowerCase().includes(q)) {
            const li = document.createElement('li');
            li.setAttribute('role', 'option');
            li.textContent = l;
            li.onclick = () => { input.value = l; list.style.display = 'none'; };
            list.appendChild(li);
        }
        list.style.display = list.children.length ? 'block' : 'none';
        input.setAttribute('aria-expanded', String(!!list.children.length));
    }
</script>
</body></html>`;

/**
 * Starts the fixture server on a free port of 127.0.0.1.
 * @returns the server and its port
 */
async function serve(): Promise<{ server: Server; port: number }> {
    let port = 0;
    const server = createServer((req, res) => {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(req.url === '/child' ? CHILD : PAGE(`http://localhost:${port}`));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    port = (server.address() as any).port;
    return { server, port };
}

const { server, port } = await serve();
// localhost must reach the same server for the cross-site frame: listen there too (IPv6 or v4, whichever resolves).
const server6 = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(req.url === '/child' ? CHILD : '');
});
await new Promise<void>((r) => {
    server6.once('error', () => r());
    server6.listen(port, '::1', () => r());
});

const profileDir = mkdtempSync(join(process.env.RPF_TEST_TMP || tmpdir(), 'rpf-actionability-'));
const browser = await openBrowser({ profileDir, headless: true });
try {
    const page = new DevPage(browser, { url: 'http://127.0.0.1:1', pid: 0 } as any);
    await page.init(1024, 768);
    const loaded = browser.cdp.waitFor((m) => m.method === 'Page.loadEventFired', 15000);
    await page.send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
    await loaded;
    await new Promise((r) => setTimeout(r, 400));
    const log = () => page.evaluate('window.__log.slice()');

    /* ---- Click checks ---- */
    const okClick = await page.click('#ok');
    ok('a plain button is clicked', (await log()).includes('ok') && okClick.element === '<button#ok>', okClick);

    const shadow = await page.click('.approve');
    ok('a button inside an open shadow root is clicked', (await log()).includes('approve'), shadow);

    const ghost = await refused(() => page.click('.ghost'));
    ok(
        'display: none inside the shadow root: not_visible naming the wrapper',
        ghost.code === 'not_visible' && /display: none on <div>/.test(ghost.message),
        ghost
    );
    const op = await refused(() => page.click('#op'));
    ok('opacity 0: not_visible', op.code === 'not_visible' && /opacity: 0/.test(op.message), op);
    const vis = await refused(() => page.click('#vis'));
    ok('visibility hidden: not_visible', vis.code === 'not_visible' && /visibility: hidden/.test(vis.message), vis);
    const zero = await refused(() => page.click('#zero'));
    ok('zero size: not_visible', zero.code === 'not_visible' && /zero size/.test(zero.message), zero);

    const dis = await refused(() => page.click('#dis'));
    ok('disabled button: disabled', dis.code === 'disabled', dis);
    const fsb = await refused(() => page.click('#fsb'));
    ok('inside a disabled fieldset: disabled, naming it', fsb.code === 'disabled' && /fieldset/.test(fsb.message), fsb);
    const aria = await refused(() => page.click('#aria'));
    ok('aria-disabled: disabled', aria.code === 'disabled' && /aria-disabled/.test(aria.message), aria);
    const inert = await refused(() => page.click('#inert'));
    ok('inert ancestor: disabled', inert.code === 'disabled' && /inert/.test(inert.message), inert);
    ok(
        'refused clicks dispatched nothing',
        !(await log()).some((x: string) => ['dis', 'fsb', 'aria', 'inert', 'op'].includes(x))
    );

    const away = await refused(() => page.click('#away'));
    ok('a fixed element off the page: off_screen', away.code === 'off_screen', away);

    const behind = await refused(() => page.click('#behind'));
    ok(
        'covered: names the cover and the point',
        behind.code === 'covered' && /covered by <div#banner> at its click point \(\d+, \d+\)/.test(behind.message),
        behind
    );
    ok('a covered click fails fast (< 1 s)', behind.ms < 1000, behind.ms);
    ok('and was not dispatched', !(await log()).includes('behind'));

    const far = await page.click('#far');
    ok(
        'a target below the fold is scrolled to and clicked (smooth scroll-behavior ignored)',
        (await log()).includes('far'),
        far
    );
    await page.evaluate('scrollTo(0, 0)');

    const missing = await refused(() => page.click('#nope'));
    ok(
        'no match: not_found',
        missing.code === 'not_found' && /No element matches #nope/.test(missing.message),
        missing
    );

    /* ---- Frames ---- */
    const inner = await page.click('#inner');
    ok('a button in a same-origin iframe (border + padding offset) is clicked', (await log()).includes('inner'), inner);
    const under = await refused(() => page.click('#under'));
    ok(
        'a cover over an iframe is found from inside it',
        under.code === 'covered' && /<div#frame-cover>/.test(under.message),
        under
    );

    // The cross-site frame: an out-of-process iframe with its own session (resolved by its frame session).
    const crossId: string | undefined = await page.evaluate(`document.getElementById('cross') ? 'x' : undefined`);
    let crossSession: string | undefined;
    for (let i = 0; i < 30 && !crossSession; i++) {
        // An out-of-process frame isn't in the parent's frame tree: its target id is its frame id.
        const { targetInfos } = await browser.cdp.send('Target.getTargets');
        const child = (targetInfos || []).find((t: any) => t.type === 'iframe' && /\/child$/.test(t.url || ''));
        crossSession = child ? page.frameSession(child.targetId) : undefined;
        if (!crossSession) await new Promise((r) => setTimeout(r, 100));
    }
    if (crossId && crossSession) {
        const ev = await page.send(
            'Runtime.evaluate',
            { expression: `document.getElementById('xbtn')`, returnByValue: false },
            crossSession
        );
        const d = await page.send('DOM.describeNode', { objectId: ev.result.objectId }, crossSession);
        const xr = await page.click({
            backendNodeId: d.node.backendNodeId,
            objectId: ev.result.objectId,
            sessionId: crossSession,
        });
        await new Promise((r) => setTimeout(r, 200));
        ok('a button in an out-of-process iframe is clicked at the right point', (await log()).includes('xbtn'), {
            xr,
            log: await log(),
        });
        ok('no partial-check warning for a frame directly in the page', !xr.warnings, xr);
    } else
        console.log(
            'SKIP  no out-of-process iframe (site isolation off, or localhost unreachable)',
            JSON.stringify(await page.send('Page.getFrameTree'))
        );

    /* ---- Form checks ---- */
    const btnFill = await refused(() => page.fill('#ok', 'x'));
    ok(
        'fill on a button: not_editable',
        btnFill.code === 'not_editable' && /<button#ok>/.test(btnFill.message),
        btnFill
    );
    const cbType = await refused(() => page.type('x', '#cb'));
    ok(
        'type into a checkbox: not_editable, says use check',
        cbType.code === 'not_editable' && /check/.test(cbType.message),
        cbType
    );
    const ro = await refused(() => page.fill('#ro', 'x'));
    ok('read-only field: read_only', ro.code === 'read_only', ro);
    const selType = await refused(() => page.type('x', '#sel'));
    ok('type into a select: not_editable', selType.code === 'not_editable', selType);

    const name = await page.fill('#name', 'Ada');
    ok('fill sets the value, no warning', name.value === 'Ada' && !name.warnings, name);
    const name2 = await page.type(' Lovelace', '#name');
    ok('type appends at the end', name2.value === 'Ada Lovelace' && !name2.warnings, name2);
    const name3 = await page.fill('#name', 'Grace');
    ok('fill replaces', name3.value === 'Grace', name3);
    const cleared = await page.fill('#name', '');
    ok('fill with "" clears', cleared.value === '', cleared);

    const phone = await page.fill('#phone', '12345678');
    ok(
        'a mask: value_changed typed → shown',
        phone.value === '1234-5678' && phone.warnings?.[0] === 'value_changed: filled "12345678" → "1234-5678"',
        phone
    );
    const short = await page.fill('#short', 'abcdef');
    ok(
        'maxlength: value_changed names it',
        short.value === 'abc' && /maxlength 3/.test(short.warnings?.[0] || ''),
        short
    );
    const pw = await page.fill('#pw', 'secret');
    ok('a password field: no value echoed', pw.value === undefined && !pw.warnings, pw);
    const date = await page.fill('#date', '2026-01-31');
    ok('a date input is set through its value', date.value === '2026-01-31' && !date.warnings, date);
    const ta = await page.type('c', '#ta');
    ok('textarea: type appends', ta.value === 'abc', ta);
    const ce = await page.fill('#ce', 'rich');
    ok('contenteditable: fill replaces', ce.value === 'rich' && !ce.warnings, ce);

    await page.click('#name');
    const focused = await page.type('Z');
    ok(
        'type without a target goes to the focused field',
        focused.value === 'Z' && focused.element === '<input#name>',
        focused
    );
    await page.click('#ok');
    const notFocused = await refused(() => page.type('Z'));
    ok('type without a target refuses a focused button', notFocused.code === 'not_editable', notFocused);

    /* ---- Checkboxes ---- */
    const cb = await page.check('#cb');
    ok('check: native checkbox checked', cb.checked === true, cb);
    const cbAgain = await page.check('#cb');
    ok('check again: left alone, still checked', cbAgain.checked === true && !cbAgain.warnings, cbAgain);
    const cbOff = await page.check('#cb', false);
    ok('uncheck', cbOff.checked === false, cbOff);
    const hidden = await page.check('#hiddencb');
    ok('a hidden styled input is checked through its label', hidden.checked === true && !hidden.warnings, hidden);
    const ariaCb = await page.check('#ariacb');
    ok('an ARIA checkbox reports aria-checked', ariaCb.checked === true, ariaCb);
    const clicked = await page.click('#ariacb');
    ok('click on a checkbox reports the resulting state', clicked.checked === false, clicked);
    const notBox = await refused(() => page.check('#ok'));
    ok('check on a button: not_checkable', notBox.code === 'not_checkable', notBox);

    /* ---- Select ---- */
    const sel = await page.select('#sel', 'Banana');
    ok(
        'native select by label',
        sel.selected === 'Banana' && (await page.evaluate(`document.getElementById('sel').value`)) === 'b',
        sel
    );
    const selV = await page.select('#sel', 'a');
    ok('native select by value', selV.selected === 'Apple', selV);
    const noOpt = await refused(() => page.select('#sel', 'Durian'));
    ok(
        'missing option: option_not_found listing the options',
        noOpt.code === 'option_not_found' && /Durian/.test(noOpt.message),
        noOpt
    );
    const disOpt = await refused(() => page.select('#sel', 'Cherry'));
    ok('disabled option: disabled', disOpt.code === 'disabled', disOpt);

    const combo = await page.select('#combo', 'Banana');
    ok(
        'ARIA combobox: opened, portaled option clicked, shows it',
        combo.selected === 'Banana' &&
            (await page.evaluate(`document.getElementById('combo').textContent`)) === 'Banana',
        combo
    );
    const amb = await refused(() => page.select('#combo', 'b'));
    ok('ARIA combobox: a partial match of two options is ambiguous', amb.code === 'ambiguous', amb);
    ok('and the combobox was closed again', (await page.evaluate(`!document.getElementById('combo-list')`)) === true);
    const comboMissing = await refused(() => page.select('#combo', 'Kiwi'));
    ok(
        'ARIA combobox: option_not_found lists its options',
        comboMissing.code === 'option_not_found' && /"Apple"/.test(comboMissing.message),
        comboMissing
    );
    const filtered = await page.select('#filter', 'Gamma');
    ok(
        'a filtered combobox: types into it, then picks',
        filtered.selected === 'Gamma' && (await page.evaluate(`document.getElementById('filter').value`)) === 'Gamma',
        filtered
    );
    const notSel = await refused(() => page.select('#ok', 'x'));
    ok('select on a button: not_selectable', notSel.code === 'not_selectable', notSel);
} finally {
    await browser.close();
    server.close();
    server6.close();
    rmSync(profileDir, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
