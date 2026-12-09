/**
 * Ref snapshots (dev/snapshot.ts) in a real headless browser (Chrome / Edge; skipped without one), on a synthetic
 * admin page: a nav, a table with icon-only row actions, an open-shadow-root widget, a same-origin iframe form, a
 * cross-origin (out-of-process) iframe, a clickable card with an inline script, and a modal dialog on demand.
 *
 * Checks: the whole page is read (shadow, both iframes), refs are stable and never reused, hints tell look-alikes
 * apart, interactive / scope / depth / budget views, the name leak, resolveTarget (refs in both frame kinds,
 * selectors, the role+name fallback, ref_stale, ref_unknown, not_found), deltas and the act observation, the modal
 * view, and the pure line diff.
 *
 *   bun run test/dev-snapshot.ts
 *
 * The browser profile goes under RPF_TEST_TMP when set (else the OS temp folder).
 */
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DevPage, findBrowser, openBrowser } from '#src/dev/agent.ts';
import { diffLines, resolveTarget, TargetError } from '#src/dev/snapshot.ts';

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

/* ---------------- The pure diff ---------------- */

const d1 = diffLines(
    ['- a', '  - button "Start" [@e3]', '  - text: x', '- b'],
    ['- a', '  - button "Pause" [@e3]', '  - text: x', '  - dialog "Hi" [@e9]', '- b']
);
ok('diff pairs a changed ref line', d1.includes('~ button "Pause" [@e3] (was: button "Start")'), d1);
ok('diff lists an added line', d1.includes('+ dialog "Hi" [@e9]') && d1.length === 2, d1);
ok('diff of equal lists is empty', diffLines(['- a', '- b'], ['- a', '- b']).length === 0);
ok('diff lists a removed line', diffLines(['- a', '- b'], ['- a'])[0] === '- b', diffLines(['- a', '- b'], ['- a']));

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

const IDLE = `<script>window.__RPF_AGENT__ = { idle: () => ({ idle: true }) };</script>`;
const rows = [1, 2, 3, 4, 5]
    .map(
        (i) =>
            `<tr><td>INC00100${i}</td><td>Printer jam ${i}</td>` +
            `<td><button data-testid="edit-${i}"><svg class="lucide lucide-pencil" width="12" height="12"></svg></button>` +
            `<button data-testid="del-${i}"><svg class="lucide lucide-trash-2" width="12" height="12"></svg></button></td></tr>`
    )
    .join('');
let crossOrigin = '';
const pages: Record<string, () => string> = {
    '/': () =>
        `<!doctype html><title>Admin</title>${IDLE}<body>` +
        `<nav aria-label="Main"><a href="/a">Home</a> <a href="/b">Cases</a></nav>` +
        `<h1>Cases</h1>` +
        `<label><input type="checkbox" id="agree"> Agree</label>` +
        `<button id="toggle" onclick="this.textContent = this.textContent === 'Start' ? 'Pause' : 'Start'">Start</button>` +
        `<button id="unique">Refresh</button>` +
        `<div id="card" onclick="void 0" style="cursor:pointer"><script>(() => { const e = document.documentElement; e.dataset.theme = 'light'; if (e) { e.style.colorScheme = 'light'; } })()</script>Card body</div>` +
        `<table><thead><tr><th>Number</th><th>Short</th><th>Actions</th></tr></thead><tbody>${rows}</tbody></table>` +
        `<rp-widget id="w"></rp-widget>` +
        `<script>const r = document.getElementById('w').attachShadow({ mode: 'open' });` +
        `r.innerHTML = '<section><button>Approve</button><button>Reject</button></section>';</script>` +
        `<iframe id="same" title="Same form" src="/form" width="300" height="120"></iframe>` +
        `<iframe id="cross" title="Cross widget" src="${crossOrigin}/cross" width="300" height="120"></iframe>` +
        `</body>`,
    '/form': () => `<!doctype html><title>form</title><input aria-label="Email" value="a@b.c"><button>Send</button>`,
    '/cross': () => `<!doctype html><title>cross</title><button>Remote action</button>`,
    '/other': () => `<!doctype html><title>Other</title>${IDLE}<button>Elsewhere</button>`,
};
const server = createServer((req, res) => {
    const f = pages[String(req.url || '/').split('?')[0]!] as (() => string) | undefined;
    res.writeHead(f ? 200 : 404, { 'Content-Type': 'text/html' });
    res.end(f ? f() : 'no');
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
const port = (server.address() as any).port;
const origin = `http://127.0.0.1:${port}`;
// Another site (localhost vs 127.0.0.1): the iframe runs out of process.
crossOrigin = `http://localhost:${port}`;

const profileDir = mkdtempSync(join(process.env.RPF_TEST_TMP || tmpdir(), 'rpf-snapshot-'));
const browser = await openBrowser({ profileDir, headless: true });
const p = new DevPage(browser, { url: origin, enterUrl: origin + '/?k=x', slug: 'x', pid: 0 } as any);

/**
 * Navigates and waits until the page and its out-of-process frame (when expected) are there.
 * @param path the path
 * @param oopif wait for the cross-origin frame's session
 */
async function goto(path: string, oopif = false): Promise<void> {
    await p.send('Page.navigate', { url: origin + path });
    await p.waitIdle(10000);
    const end = Date.now() + 5000;
    while (oopif && Date.now() < end) {
        const s = await p.snapshot({ hints: false });
        if (/Remote action/.test(s.text)) break;
        await new Promise((r) => setTimeout(r, 100));
    }
}

/**
 * The ref of the first line matching a pattern.
 * @param text the snapshot
 * @param re the pattern
 * @returns the ref with @, or ''
 */
function refOf(text: string, re: RegExp): string {
    const line = text.split('\n').find((l) => re.test(l)) || '';
    return '@' + (/\[@(e\d+)\]/.exec(line)?.[1] || '');
}

/**
 * The code of a rejected promise.
 * @param pr the promise
 * @returns the TargetError code, or 'resolved' / the message
 */
async function codeOf(pr: Promise<unknown>): Promise<string> {
    try {
        await pr;
        return 'resolved';
    } catch (e) {
        return e instanceof TargetError ? e.code : String((e as Error).message);
    }
}

try {
    await p.init(1280, 900);
    await goto('/', true);

    const t0 = Date.now();
    const full = await p.snapshot();
    const ms = Date.now() - t0;
    console.log(`      full snapshot: ${full.text.length} chars, ${full.lines} lines, ${full.refs} refs, ${ms} ms`);
    if (process.env.RPF_SNAPSHOT_DUMP) console.log(full.text);
    ok('reads the main page', /- heading "Cases" \[@e\d+\] level=1/.test(full.text), full.text);
    ok('reads an open shadow root', /button "Approve" \[@e\d+\]/.test(full.text) && /button "Reject"/.test(full.text));
    ok(
        'reads a same-origin iframe',
        /iframe "Same form" \[@e\d+\]/.test(full.text) && /textbox "Email" \[@e\d+\]: "a@b.c"/.test(full.text),
        full.text
    );
    ok('reads an out-of-process iframe', /button "Remote action" \[@e\d+\]/.test(full.text), full.text);
    ok('counts both frames', full.frames === 2, full.frames);
    ok('every table row', (full.text.match(/INC00100\d/g) || []).length >= 5);
    ok('no script text leaks into a name', !/=>|dataset\.theme|colorScheme/.test(full.text), full.text);
    ok('the clickable card keeps its words', /Card body/.test(full.text));
    ok('checkbox state', /checkbox "Agree" \[@e\d+\] unchecked/.test(full.text), full.text);

    const del1 = full.text.split('\n').find((l) => /testid:del-1/.test(l)) || '';
    ok(
        'hints tell icon-only look-alikes apart',
        /icon:lucide-trash-2/.test(del1) && /in:INC001001 Printer jam 1/.test(del1),
        del1
    );
    ok('a named unique control gets no hint', !/button "Refresh" \[@e\d+\] hint/.test(full.text));

    const again = await p.snapshot();
    ok('refs are stable across snapshots', refOf(again.text, /"Refresh"/) === refOf(full.text, /"Refresh"/));

    const inter = await p.snapshot({ interactive: true });
    ok(
        'interactive: controls only',
        !/heading|text:/.test(inter.text) &&
            /button "Approve"/.test(inter.text) &&
            /iframe "Same form"/.test(inter.text),
        inter.text
    );
    ok('interactive is smaller', inter.text.length < full.text.length);

    const scoped = await p.snapshot({ selector: 'tbody tr:first-child' });
    console.log(`      scoped (first row): ${scoped.text.length} chars`);
    ok('scope to a CSS selector', /INC001001/.test(scoped.text) && !/INC001002/.test(scoped.text), scoped.text);
    // The row whose first cell is INC001003 (the row line right before that cell).
    const lines = full.text.split('\n');
    const rowRef = refOf(lines[lines.findIndex((l) => /cell "INC001003"/.test(l)) - 1] || '', /row/);
    const byRef = await p.snapshot({ selector: rowRef });
    ok('scope to a ref', /INC001003/.test(byRef.text) && !/INC001001/.test(byRef.text), [rowRef, byRef.text]);
    const every = await p.snapshot({ selector: 'tbody tr', interactive: true });
    ok('scope takes every match', (every.text.match(/testid:del-/g) || []).length === 5, every.text);
    const none = await p.snapshot({ selector: '.nothing-here' });
    ok('an empty scope says so', /nothing in the accessibility tree matches/.test(none.text), none.text);

    const shallow = await p.snapshot({ depth: 1 });
    ok('depth leaves deeper nodes out, with a note', /# depth 1: \d+ deeper/.test(shallow.text), shallow.text);
    const small = await p.snapshot({ maxChars: 1000 });
    ok(
        'the budget cuts at a line with a note',
        small.cut === true && /# cut at 1000 characters/.test(small.text) && small.text.length < 1300,
        small.text.length
    );

    // resolveTarget: refs (page, shadow, out-of-process frame), selectors, errors.
    const approve = await resolveTarget(p, refOf(full.text, /"Approve"/));
    ok(
        'a ref in a shadow root resolves',
        approve.objectId && approve.role === 'button' && approve.name === 'Approve' && !approve.sessionId,
        approve
    );
    const remote = await resolveTarget(p, refOf(full.text, /"Remote action"/));
    ok('a ref in an out-of-process frame carries its session', !!remote.sessionId && !!remote.frameId, remote);
    const txt = await p.send(
        'Runtime.callFunctionOn',
        {
            objectId: remote.objectId,
            functionDeclaration: 'function () { return this.textContent; }',
            returnByValue: true,
        },
        remote.sessionId
    );
    ok('its object works in that session', txt?.result?.value === 'Remote action', txt);
    const css = await resolveTarget(p, 'section button:last-child');
    ok('a CSS selector pierces shadow roots', css.name === 'Reject', css);
    const inFrame = await resolveTarget(p, 'text=Send');
    ok('a text= selector reaches a same-origin iframe', inFrame.role === 'button' && inFrame.name === 'Send', inFrame);
    ok('no match: not_found', (await codeOf(resolveTarget(p, '#missing'))) === 'not_found');
    ok('a ref never issued: ref_unknown', (await codeOf(resolveTarget(p, '@e99999'))) === 'ref_unknown');

    // A re-render replaces a unique node: the ref follows the one node with the same role and name.
    const refresh = refOf(full.text, /"Refresh"/);
    await p.evaluate(
        `(() => { const o = document.getElementById('unique'); const n = o.cloneNode(true); o.replaceWith(n); })()`
    );
    const moved = await resolveTarget(p, refresh);
    ok(
        'a replaced unique node falls back by role and name',
        moved.name === 'Refresh' && moved.ref === refresh.slice(1),
        moved
    );
    // A replaced look-alike has no unique stand-in: stale.
    const edit2 = refOf(full.text, /testid:edit-2/);
    await p.evaluate(
        `(() => { const o = document.querySelector('[data-testid=edit-2]'); o.replaceWith(o.cloneNode(true)); })()`
    );
    ok('a replaced look-alike is ref_stale', (await codeOf(resolveTarget(p, edit2))) === 'ref_stale');

    // Deltas: baseline, unchanged, then one change.
    const b = await p.snapshot({ delta: true, interactive: true, compact: true });
    ok('the first delta call is the baseline', b.delta === 'baseline' && b.text.length > 100, b.delta);
    const u = await p.snapshot({ delta: true, interactive: true, compact: true });
    ok('nothing changed: unchanged', u.delta === 'unchanged' && u.text === '', u);
    await p.evaluate(`document.getElementById('agree').click()`);
    const c = await p.snapshot({ delta: true, interactive: true, compact: true });
    console.log(`      delta after one checkbox: ${c.text.length} chars`);
    ok(
        'one change: one line',
        c.delta === 'changed' && c.changes === 1 && /^~ checkbox "Agree" \[@e\d+\] checked/.test(c.text),
        c
    );

    // The act observation (dev_act).
    await p.observeBaseline();
    await p.evaluate(`document.getElementById('toggle').click()`);
    const obs = await p.observe();
    ok(
        'observe names what the act changed',
        Array.isArray(obs) && obs.some((l) => /^~ button "Pause" \[@e\d+\] \(was: button "Start"\)/.test(l)),
        obs
    );
    await p.observeBaseline();
    ok('observe with no change: unchanged', (await p.observe()) === 'unchanged');

    // A modal dialog: only it is shown.
    await p.evaluate(
        `(() => { const d = document.createElement('div'); d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-label', 'Confirm'); d.innerHTML = '<p>Delete it?</p><button>Cancel</button><button>Delete</button>'; document.body.appendChild(d); })()`
    );
    const m = await p.snapshot();
    ok(
        'modal view: the dialog only',
        m.modal === true && /dialog "Confirm"/.test(m.text) && !/INC001001/.test(m.text),
        m.text
    );
    const whole = await p.snapshot({ modal: false });
    ok('modal: false shows the page', /INC001001/.test(whole.text));

    // Navigation: refs of the old document are stale, numbers are never reused.
    const oldRef = refOf(full.text, /"Approve"/);
    await goto('/other');
    ok('after a navigation, old refs are ref_stale', (await codeOf(resolveTarget(p, oldRef))) === 'ref_stale');
    const other = await p.snapshot();
    const n = Number(refOf(other.text, /"Elsewhere"/).slice(2));
    ok('new refs get new numbers', n > Number(oldRef.slice(2)), [n, oldRef]);
} catch (e) {
    failures++;
    console.log('FAIL  threw', (e as Error).stack || e);
} finally {
    await browser.close();
    server.close();
    try {
        rmSync(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
        // A temp folder; nothing depends on it.
    }
}

console.log(failures ? `\n${failures} failure(s)` : '\nall passed');
process.exit(failures ? 1 : 0);
