/**
 * Visual comparison and the parity checklist (.plans/forge-portal-builder.md §9, B6): the pixel diff on generated
 * fixtures, the changed boxes, the composite's size and labels, the style table, source facts read from a fixture
 * source folder (tokens, CSS, Tailwind classes and config, nav items, routes) with file:line evidence and their cache,
 * the source diff, plan_check's evidence rule and its progress-only edit, the phase gate, the reuse report, and an
 * end-to-end ref_compare of a local page in a headless browser (skipped without Chrome / Edge). No instance, no model.
 *
 *   bun run test/compare.ts
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blank, decodePng, encodePng, fill, type Rgba } from '../src/compare/image.ts';
import { DEFAULT_THRESHOLD, fitWidth, pixelDiff } from '../src/compare/pixels.ts';
import { COMPOSITE_MAX, composite } from '../src/compare/composite.ts';
import { styleDiff, type StylesSnapshot } from '../src/compare/styles.ts';
import { sameValue } from '../src/compare/values.ts';
import {
    extractFacts,
    factsCacheFile,
    referenceFacts,
    selectorLandmark,
    tailwindDecls,
    walkCss,
} from '../src/compare/source.ts';
import { mediaApplies, sourceDiff } from '../src/compare/source-diff.ts';
import { compareReference, keepScreenshot, listEvidence, readEvidence } from '../src/compare/compare.ts';
import { checkPlanItem } from '../src/plans-parity.ts';
import { parityGate, parityStatus, parsePlan, progressOnly, recordParityCheck } from '../src/plans.ts';
import { reuseReport } from '../src/reuse.ts';
import { linkFolder } from '../src/refs/refs.ts';
import { captureUrl } from '../src/refs/capture.ts';
import { DevPage, findBrowser, openBrowser } from '../src/dev/agent.ts';

let failed = 0;
/** Prints one check. */
const ok = (name: string, cond: boolean, extra: unknown = '') => {
    if (!cond) failed++;
    console.log(
        `${cond ? 'ok  ' : 'FAIL'}  ${name}${extra !== '' && !cond ? `  (${JSON.stringify(extra).slice(0, 600)})` : ''}`
    );
};
/** Runs fn and returns the error code it threw ('' when none). */
const codeOf = (fn: () => unknown) => {
    try {
        fn();
        return '';
    } catch (e: any) {
        return String(e.code || e.message);
    }
};

const TMP = mkdtempSync(join(tmpdir(), 'rpf-compare-'));

/* ---------------- Pixels ---------------- */

{
    const a = blank(200, 120);
    const b = blank(200, 120);
    fill(b, { x: 40, y: 30, width: 50, height: 20 }, [200, 30, 30, 255]);
    const d = pixelDiff(a, b);
    ok('pixel diff: changed pixels = the square', d.changed === 50 * 20, d.changed);
    ok('pixel diff: percent', d.percent === Math.round(((50 * 20) / (200 * 120)) * 10000) / 100, d.percent);
    ok(
        'pixel diff: one box, tight to the square',
        d.boxes.length === 1 &&
            d.boxes[0]!.x === 40 &&
            d.boxes[0]!.y === 30 &&
            d.boxes[0]!.width === 50 &&
            d.boxes[0]!.height === 20,
        d.boxes
    );
    ok('pixel diff: the box holds every change', d.boxes[0]!.share === 1);
    const px = (img: Rgba, x: number, y: number) => [
        ...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 3),
    ];
    ok(
        'diff image: a changed pixel is pure red',
        JSON.stringify(px(d.diff, 50, 40)) === '[255,0,0]',
        px(d.diff, 50, 40)
    );
    ok(
        'diff image: an unchanged pixel is gray',
        (() => {
            const p = px(d.diff, 5, 5);
            return p[0] === p[1] && p[1] === p[2];
        })()
    );
    ok(
        'identical images: 0 changed, no boxes',
        pixelDiff(a, blank(200, 120)).changed === 0 && pixelDiff(a, blank(200, 120)).boxes.length === 0
    );
    // A small shade change stays under the harness threshold (40 of 255).
    const c = blank(200, 120);
    fill(c, { x: 0, y: 0, width: 200, height: 120 }, [250, 250, 250, 255]);
    ok('threshold: a near-white shift is not a change', pixelDiff(a, c).changed === 0 && DEFAULT_THRESHOLD > 0.15);
    // Five boxes at most, the largest first.
    const many = blank(520, 400);
    for (let i = 0; i < 7; i++)
        fill(many, { x: 10 + i * 70, y: 10, width: 20 + i * 2, height: 20 + i * 4 }, [0, 0, 0, 255]);
    const dm = pixelDiff(blank(520, 400), many);
    ok(
        'boxes: at most five, largest first',
        dm.boxes.length === 5 && dm.boxes[0]!.pixels >= dm.boxes[4]!.pixels,
        dm.boxes.map((x) => x.pixels)
    );
    // Heights differ: only the overlap compares, with a note.
    const tall = blank(200, 300);
    const dh = pixelDiff(a, tall);
    ok('heights differ: overlap compared, note given', dh.height === 120 && !!dh.note && dh.sizes.live.height === 300);
    // A 2× retina reference scales to the live width.
    const retina = fitWidth(blank(400, 240), 200);
    ok('fitWidth: 2× reference to the live width', retina.width === 200 && retina.height === 120);
    // PNG round trip.
    const round = decodePng(encodePng(b));
    ok(
        'png: encode / decode round trip',
        round.width === 200 && Buffer.compare(Buffer.from(round.data), Buffer.from(b.data)) === 0
    );
}

/* ---------------- Composite ---------------- */

{
    const ref = blank(1440, 900, [255, 255, 255, 255]);
    const live = blank(1440, 900, [240, 240, 240, 255]);
    const c = composite(
        ref,
        live,
        { reference: 'REFERENCE · ESC-HOME · 1440 · LIGHT', live: 'LIVE · /HR · 1440 · LIGHT' },
        [{ x: 100, y: 100, width: 200, height: 80 }]
    );
    ok(
        'composite: within the size cap',
        c.image.width <= COMPOSITE_MAX.width && c.image.height <= COMPOSITE_MAX.height,
        [c.image.width, c.image.height]
    );
    ok(
        'composite: two halves side by side (scaled to fit)',
        c.scale < 1 && c.image.width > 1440 * c.scale * 2,
        c.scale
    );
    // The label bar is dark with light text: some light pixels inside the first bar.
    const bar = { y0: 12, y1: 12 + 30 };
    let light = 0;
    let dark = 0;
    for (let y = bar.y0; y < bar.y1; y++)
        for (let x = 12; x < 300; x++) {
            const i = (y * c.image.width + x) * 4;
            if (c.image.data[i]! > 200) light++;
            else if (c.image.data[i]! < 40) dark++;
        }
    ok('composite: labeled (text on a dark bar)', light > 50 && dark > 500, { light, dark });
    ok('composite: not cropped for a 900px page', !c.cropped);
    const long = composite(blank(1440, 6000), blank(1440, 5000), { reference: 'R', live: 'L' });
    ok(
        'composite: a long page is cut and says so',
        long.cropped && long.image.height <= COMPOSITE_MAX.height && long.shownHeight < 6000
    );
    writeFileSync(join(TMP, 'composite.png'), encodePng(c.image));
}

/* ---------------- Values and the style table ---------------- */

{
    ok(
        'values: oklch and hex of the same color match',
        sameValue('color', 'oklch(0.628 0.2577 29.23)', '#ff0000') === true
    );
    ok('values: different colors differ', sameValue('background-color', '#0b5cab', '#123456') === false);
    ok(
        'values: lengths within a pixel match',
        sameValue('height', '64px', '64.4px') === true && sameValue('height', '64px', '56px') === false
    );
    ok('values: rem is 16px', sameValue('font-size', '1rem', '16px') === true);
    ok(
        'values: padding shorthand compares by side',
        sameValue('padding', '0 24px', '0px 24px 0px 24px') === true &&
            sameValue('padding', '0 24px', '0px 16px') === false
    );
    ok(
        'values: first font family',
        sameValue('font-family', '"Inter", sans-serif', 'Inter, system-ui') === true &&
            sameValue('font-family', 'Inter', 'Arial') === false
    );
    ok(
        'values: weights within 50',
        sameValue('font-weight', 'bold', '700') === true && sameValue('font-weight', '400', '600') === false
    );
    const hit = (styles: Record<string, string>, height = 64) => ({
        element: 'header',
        text: '',
        rect: { x: 0, y: 0, width: 1440, height },
        styles,
    });
    const ref: StylesSnapshot = {
        landmarks: {
            header: [
                hit({ 'background-color': 'rgb(11, 92, 171)', height: '64px', 'font-family': 'Inter, sans-serif' }),
            ],
            footer: [hit({}, 40)],
            h1: [hit({ 'font-size': '32px', 'font-weight': '700', color: 'rgb(17, 17, 17)' })],
        },
    };
    const live: StylesSnapshot = {
        landmarks: {
            header: [
                hit(
                    { 'background-color': 'oklch(0.3 0.06 250)', height: '56px', 'font-family': 'Inter, sans-serif' },
                    56
                ),
            ],
            h1: [hit({ 'font-size': '32px', 'font-weight': '700', color: '#111111' })],
        },
    };
    const d = styleDiff(ref, live);
    const props = d.mismatches.map((m) => `${m.landmark}.${m.property}`).sort();
    ok(
        'style table: header height and background differ',
        props.includes('header.height') && props.includes('header.background-color'),
        props
    );
    ok(
        'style table: matching values are not listed',
        !props.includes('header.font-family') && !props.some((p) => p.startsWith('h1.')),
        props
    );
    ok('style table: a landmark only the reference has is missing', d.missing.includes('footer'));
    ok(
        'style table: hex shown for colors',
        d.mismatches.find((m) => m.property === 'background-color')!.reference === '#0b5cab'
    );
}

/* ---------------- Source facts ---------------- */

const SRC = join(TMP, 'site');
const files: Record<string, string> = {
    'src/styles/tokens.css': `/* Brand tokens */\n:root {\n    --brand: #0b5cab;\n    --header-h: 64px;\n    --radius: 8px;\n}\n`,
    'src/styles/header.css': `.site-header {\n    height: var(--header-h);\n    background: var(--brand);\n    padding: 0 24px;\n}\n.site-header:hover {\n    background: red;\n}\n@media (min-width: 768px) {\n    .site-header {\n        padding: 0 32px;\n    }\n}\n.site-header .logo {\n    height: 20px;\n}\n`,
    'src/styles/app.scss': `$ink: #111111;\nbody {\n    color: $ink;\n    .card {\n        border-radius: var(--radius);\n    }\n}\n`,
    'src/components/Header.tsx': `export function Header() {\n    return (\n        <header className="site-header h-16 px-6">\n            <nav>\n                <a href="/">Home</a>\n                <Link to="/cases">My cases</Link>\n                <Link to="/kb">Knowledge</Link>\n            </nav>\n        </header>\n    );\n}\n`,
    'src/pages/Home.tsx': `export default () => (\n    <main>\n        <h1>Welcome</h1>\n        <button className="btn">Open a case</button>\n        <footer>© Example</footer>\n    </main>\n);\n`,
    'src/routes.ts': `export const routes = [\n    { path: '/cases', element: 'Cases' },\n    { path: '/kb', element: 'Knowledge' },\n];\n`,
    'tailwind.config.js': `module.exports = {\n    theme: {\n        extend: {\n            colors: {\n                brand: '#0b5cab',\n            },\n            fontFamily: {\n                sans: ['Inter', 'sans-serif'],\n            },\n            screens: {\n                tablet: '820px',\n            },\n        },\n    },\n};\n`,
    'node_modules/x/index.css': `.ignored { color: red; }`,
};
for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(SRC, ...rel.split('/').slice(0, -1)), { recursive: true });
    writeFileSync(join(SRC, ...rel.split('/')), text);
}

{
    const decls = walkCss(files['src/styles/header.css']!);
    const media = decls.find((d) => d.media && d.prop === 'padding');
    ok('css walker: declarations with lines', decls.find((d) => d.prop === 'height')?.line === 2, decls.slice(0, 3));
    ok('css walker: media conditions', media?.media === '(min-width: 768px)' && media.line === 11, media);
    const nested = walkCss(files['src/styles/app.scss']!);
    ok(
        'css walker: SCSS nesting and $variables',
        nested.some((d) => d.selector === 'body .card' && d.prop === 'border-radius') &&
            nested.some((d) => d.prop === '$ink')
    );
    ok(
        'selector landmarks',
        selectorLandmark('.site-header') === 'header' &&
            selectorLandmark('.site-header .logo') === '' &&
            selectorLandmark('.site-header:hover') === '' &&
            selectorLandmark('body .card') === 'card'
    );
    ok(
        'tailwind classes',
        JSON.stringify(tailwindDecls('h-16 px-6 md:h-20 text-sm font-semibold rounded-lg')) ===
            JSON.stringify([
                { prop: 'height', value: '64px', cls: 'h-16' },
                { prop: 'padding-left', value: '24px', cls: 'px-6' },
                { prop: 'padding-right', value: '24px', cls: 'px-6' },
                { prop: 'font-size', value: '14px', cls: 'text-sm' },
                { prop: 'font-weight', value: '600', cls: 'font-semibold' },
                { prop: 'border-radius', value: '8px', cls: 'rounded-lg' },
            ])
    );
    ok(
        'media applies by width',
        mediaApplies('(min-width: 768px)', 1440) && !mediaApplies('(min-width: 768px)', 390) && mediaApplies('', 390)
    );
}

const WS = join(TMP, 'ws');
mkdirSync(WS, { recursive: true });
writeFileSync(
    join(WS, 'portal.mjs'),
    `export default { slug: 'test', pages: [{ route: 'home', widgets: [{ c: 'app-hero' }] }, { route: 'cases', widgets: [{ c: 'list-view' }, { c: 'acme/case-card' }] }] };\n`
);
linkFolder(WS, { path: SRC, title: 'Example site', id: 'site', license: 'study-only' } as any);

let facts = referenceFacts(WS, 'site');
{
    const tok = facts.tokens.find((t) => t.name === '--header-h');
    ok(
        'facts: tokens with file:line',
        tok?.file === 'src/styles/tokens.css' && tok.line === 4 && tok.value === '64px',
        tok
    );
    const h = facts.rules.find((r) => r.landmark === 'header' && r.property === 'height' && r.file.endsWith('.css'));
    ok(
        'facts: landmark rule resolved through var()',
        h?.resolved === '64px' && h.line === 2 && h.file === 'src/styles/header.css',
        h
    );
    ok(
        'facts: hover and descendant rules are not the landmark',
        !facts.rules.some((r) => r.selector.includes(':hover') || r.selector.includes('.logo'))
    );
    ok(
        'facts: Tailwind classes on the landmark',
        facts.rules.some(
            (r) =>
                r.file === 'src/components/Header.tsx' && r.property === 'height' && r.value === '64px' && r.line === 3
        )
    );
    ok(
        'facts: nav items with targets',
        facts.nav.map((n) => n.text).join(',') === 'Home,My cases,Knowledge' && facts.nav[2]!.detail === '/kb',
        facts.nav
    );
    ok('facts: routes from the route file', facts.routes.map((r) => r.text).includes('/kb'));
    ok(
        'facts: headings and button copy',
        facts.headings[0]?.text === 'Welcome' && facts.copy[0]?.text === 'Open a case'
    );
    ok(
        'facts: landmarks',
        ['header', 'nav', 'main', 'footer'].every((t) => facts.landmarks.some((l) => l.text === t))
    );
    ok(
        'facts: breakpoints (media and Tailwind screens)',
        facts.breakpoints.some((b) => b.value === 'min-width: 768px') &&
            facts.breakpoints.some((b) => b.value === 'min-width: 820px'),
        facts.breakpoints
    );
    ok(
        'facts: Tailwind config font',
        facts.fonts.some((f) => f.name === 'tw.font-sans' && f.value.startsWith('Inter')),
        facts.fonts
    );
    ok(
        'facts: palette',
        facts.colors.some((c) => c.value === '#0b5cab')
    );
    ok('facts: node_modules skipped', !facts.files.some((f) => f.includes('node_modules')));
    ok('facts: cached per reference', existsSync(factsCacheFile(WS, 'site')));
    const again = referenceFacts(WS, 'site');
    ok('facts: cache reused while nothing changed', again.readAt === facts.readAt);
    writeFileSync(join(SRC, 'src', 'styles', 'extra.css'), 'h1 { font-size: 32px; }\n');
    const fresh = referenceFacts(WS, 'site');
    ok(
        'facts: a new file rebuilds the cache',
        fresh.readAt !== facts.readAt && fresh.rules.some((r) => r.landmark === 'h1')
    );
    facts = fresh;
    ok(
        'facts: extractFacts works on texts alone',
        extractFacts([{ file: 'a.css', text: 'header { height: 70px; }' }], { ref: 'x', fingerprint: '' }).rules[0]
            ?.value === '70px'
    );
}

{
    const hit = (styles: Record<string, string>, height = 56) => ({
        element: 'header.rp',
        text: '',
        rect: { x: 0, y: 0, width: 1440, height },
        styles,
    });
    const d = sourceDiff(
        facts,
        {
            styles: {
                landmarks: {
                    header: [hit({ height: '56px', 'background-color': 'rgb(18, 52, 86)', padding: '0px 16px' })],
                    body: [hit({ 'font-family': 'Arial, sans-serif', color: 'rgb(17, 17, 17)' }, 900)],
                    h1: [hit({ 'font-size': '32px' }, 40)],
                },
            },
            structure: {
                landmarks: ['header', 'nav', 'main'],
                headings: [{ level: 1, text: 'Welcome' }],
                nav: ['Home', 'My cases'],
                buttons: ['Home', 'My cases', 'Open a case'],
                colors: ['rgb(17, 17, 17)', 'rgb(18, 52, 86)'],
                vars: { '--radius': '6px' },
            },
        },
        { width: 1440, routes: ['home', 'cases'] }
    );
    const msg = d.mismatches.map((m) => m.message);
    ok(
        'source diff: header height with file:line',
        msg.some((m) =>
            /^header height: reference 64px \(src\/(styles\/header\.css:2|components\/Header\.tsx:3)\), ours 56px$/.test(
                m
            )
        ),
        msg
    );
    ok(
        'source diff: background from the token',
        msg.some((m) => m.startsWith('header background: reference #0b5cab')),
        msg
    );
    ok(
        'source diff: the media rule decides at 1440 (32px)',
        msg.some((m) => /header padding.*32px/.test(m)),
        msg
    );
    ok(
        'source diff: missing nav item named',
        msg.some((m) => m.includes('"Knowledge"') && m.includes('src/components/Header.tsx:7')),
        msg
    );
    ok(
        'source diff: missing landmark',
        msg.some((m) => m.includes('<footer>')),
        msg
    );
    ok(
        'source diff: route without a page',
        msg.some((m) => m.includes('/kb') && m.includes('portal.mjs')),
        msg
    );
    ok(
        'source diff: font',
        msg.some((m) => m.startsWith('body font family: reference inter')),
        msg
    );
    ok(
        'source diff: same-named token',
        msg.some((m) => m.startsWith('--radius: reference 8px')),
        msg
    );
    ok(
        'source diff: brand color not used',
        msg.some((m) => m.includes('#0b5cab') && m.includes('not used')),
        msg
    );
    ok(
        'source diff: matching facts are not listed',
        !msg.some((m) => m.includes('"My cases"') || m.includes('Welcome') || m.includes('h1 font-size')),
        msg
    );
    ok('source diff: counts', d.checks > d.mismatches.length && d.matching > 0);
    const narrow = sourceDiff(
        facts,
        {
            styles: { landmarks: { header: [hit({ padding: '0px 24px' })] } },
            structure: { landmarks: [], headings: [], nav: [], buttons: [], colors: [], vars: {} },
        },
        { width: 390 }
    );
    ok(
        'source diff: at 390 the base padding decides',
        !narrow.mismatches.some((m) => m.what === 'header padding'),
        narrow.mismatches.filter((m) => m.area === 'style')
    );
}

/* ---------------- plan_check and the gate ---------------- */

const PLAN = `<!-- forge-plan -->
# HR portal

## Phases

### Phase 1: Shell
- [ ] P1.1 Header (owner: parent)

### Phase 2: Pages
- [ ] P2.1 Cases list

## Parity checklist
- [ ] C1 [ref: site @1440 /home] (phase 1) look: header: logo left, search center
- [ ] C2 [ref: site @1440] behavior: clicking a case opens its record
- [ ] C3 [ref: site @390 dark /cases] content: the list shows my cases
`;
{
    mkdirSync(join(WS, '.plans'), { recursive: true });
    const file = join(WS, '.plans', 'hr.md');
    writeFileSync(file, PLAN);
    const p = parsePlan(PLAN);
    ok(
        'parity: kind, phase, mode and route parsed',
        p.parity[0]!.kind === 'look' &&
            p.parity[0]!.phase === '1' &&
            p.parity[0]!.route === '/home' &&
            p.parity[1]!.kind === 'behavior' &&
            p.parity[2]!.mode === 'dark' &&
            p.parity[2]!.route === '/cases' &&
            p.parity[2]!.kind === 'content',
        p.parity
    );
    ok(
        'gate: phase 1 waits on C1; the last phase on the untagged items',
        JSON.stringify(parityGate(p, '1').blocking.map((b) => b.id)) === '["C1"]' &&
            JSON.stringify(parityGate(p, '2').blocking.map((b) => b.id)) === '["C2","C3"]'
    );
    ok(
        'evidence rule: a look item cannot pass without evidence',
        codeOf(() => checkPlanItem(WS, { item: 'C1', status: 'pass', note: 'looks right' })) === 'evidence_required'
    );
    ok(
        'evidence rule: unknown evidence refused',
        codeOf(() =>
            checkPlanItem(WS, { item: 'C1', status: 'pass', evidence: 'cmp-20261128000000-abcdef', note: 'x' })
        ) === 'evidence_missing'
    );
    ok(
        'evidence rule: a note is required',
        codeOf(() => checkPlanItem(WS, { item: 'C2', status: 'pass', note: ' ' })) === 'bad_status'
    );
    ok(
        'unknown item refused',
        codeOf(() => checkPlanItem(WS, { item: 'C9', status: 'fail', note: 'x' })) === 'no_plan'
    );
    const shot = keepScreenshot(WS, encodePng(blank(10, 10)).toString('base64'), { url: 'http://x' });
    ok(
        'kept screenshot is evidence',
        readEvidence(WS, shot)?.kind === 'shot' && listEvidence(WS).some((e) => e.id === shot)
    );
    const r1 = checkPlanItem(WS, {
        item: 'C1',
        status: 'pass',
        evidence: shot,
        note: 'header matches: logo left, search centered',
    });
    const after1 = readFileSync(file, 'utf8');
    ok(
        'plan_check pass: box ticked and a check line under it',
        /- \[x\] C1 /.test(after1) &&
            new RegExp(`\\n  > check: pass · evidence ${shot} · \\d{4}-\\d\\d-\\d\\dT[\\d:]+Z · header matches`).test(
                after1
            ),
        after1
    );
    ok('plan_check: a progress-only edit (not a change since approval)', progressOnly(PLAN, after1));
    ok('plan_check: phase 1 no longer blocked', r1.gate.phase === '1' && r1.gate.blocking.length === 0, r1.gate);
    ok('plan_check: status reads back', parityStatus(parsePlan(after1).parity[0]!) === 'pass');
    const r2 = checkPlanItem(WS, { item: 'C1', status: 'fail', evidence: shot, note: 'search is left-aligned' });
    const after2 = readFileSync(file, 'utf8');
    ok(
        'plan_check fail: box unticked, the old check line replaced',
        /- \[ \] C1 /.test(after2) && (after2.match(/> check:/g) || []).length === 1 && after2.includes('check: fail'),
        after2
    );
    ok('plan_check fail: phase 1 blocked again', r2.gate.blocking[0]?.status === 'fail');
    const r3 = checkPlanItem(WS, {
        item: 'C2',
        status: 'pass',
        note: 'dev_act: clicked INC0010001, the record page opened',
    });
    ok('behavior item passes on a note', r3.status === 'pass' && /- \[x\] C2 /.test(readFileSync(file, 'utf8')));
    checkPlanItem(WS, { item: 'C3', status: 'n/a', note: 'no dark mode on the reference' });
    ok('n/a counts as done for the gate', parityGate(parsePlan(readFileSync(file, 'utf8')), '2').blocking.length === 0);
    ok(
        'a hand tick on a look item without evidence is unverified',
        parityStatus(parsePlan(PLAN.replace('- [ ] C1', '- [x] C1')).parity[0]!) === 'unverified'
    );
    const crlf = recordParityCheck(PLAN.replace(/\n/g, '\r\n'), 'C2', {
        status: 'pass',
        evidence: '',
        note: 'ok',
        at: '',
    });
    ok('CRLF plans keep their line endings', crlf.includes('\r\n  > check: pass · ok\r\n'));
}

/* ---------------- Reuse report ---------------- */

{
    const R = join(TMP, 'reuse');
    const base = join(R, '.forge', 'base');
    const w = (root: string, rel: string, text: string) => {
        mkdirSync(join(root, ...rel.split('/').slice(0, -1)), { recursive: true });
        writeFileSync(join(root, ...rel.split('/')), text);
    };
    w(
        base,
        'portal.mjs',
        `export default { pages: [{ route: 'home', widgets: [{ c: 'app-hero' }] }, { route: 'about', widgets: [{ c: 'markdown' }] }] };\n`
    );
    w(
        base,
        'components/@acme/old/main.tsx',
        `import { Card } from 'components:card';\nexport default function Old() { return <Card />; }\n`
    );
    w(
        R,
        'portal.mjs',
        `export default { pages: [{ route: 'home', widgets: [{ c: 'app-hero' }, { c: 'acme/case-card' }] }, { route: 'about', widgets: [{ c: 'markdown' }] }, { route: 'cases', widgets: [{ c: 'list-view' }, { c: 'case-card' }, { c: 'app/record-list' }] }] };\n`
    );
    w(
        R,
        'components/@acme/old/main.tsx',
        `import { Card } from 'components:card';\nexport default function Old() { return <Card />; }\n`
    );
    w(
        R,
        'components/@acme/case-card/main.tsx',
        `import { Card, CardTitle } from 'components:card';\nimport { Badge } from 'components:badge';\nexport default function CaseCard() {\n    return (\n        <Card>\n            <CardTitle>Case</CardTitle>\n            <table><tbody /></table>\n            <button onClick={() => {}}>Open</button>\n        </Card>\n    );\n}\n`
    );
    w(R, 'components/@acme/case-card/component.json', `{ "kind": "widget" }\n`);
    const rep = await reuseReport(R);
    ok(
        'reuse: new and changed pages',
        JSON.stringify(rep.pages) ===
            JSON.stringify([
                { route: 'home', change: 'changed' },
                { route: 'cases', change: 'new' },
            ]),
        rep.pages
    );
    ok(
        'reuse: placements split (by uid and by key)',
        rep.placements.total === 5 &&
            rep.placements.created === 2 &&
            rep.placements.existing === 3 &&
            rep.placements.reusePercent === 60,
        rep.placements
    );
    ok('reuse: the untouched page is not counted', !rep.placements.byComponent.some((b) => b.component === 'markdown'));
    ok(
        'reuse: created components',
        JSON.stringify(rep.components.created) === '["acme/case-card"]' && rep.components.changed.length === 0,
        rep.components
    );
    ok(
        'reuse: kit imports in new code',
        rep.kit.imports === 2 && rep.kit.modules.join(',') === 'components:badge,components:card',
        rep.kit
    );
    ok(
        'reuse: hand-rolled equivalents with lines',
        rep.handRolled.some((h) => h.found === '<table>' && h.line === 7) &&
            rep.handRolled.some((h) => h.found === '<button>' && h.line === 8),
        rep.handRolled
    );
    ok('reuse: lines written', rep.lines.written === 11 && rep.lines.files === 1, rep.lines);
    ok(
        'reuse: summary',
        rep.summary.some((s) => s.includes('60% reuse')),
        rep.summary
    );
    const noBase = await reuseReport(WS);
    ok(
        'reuse: without a base everything is new',
        !noBase.hasBase && noBase.pages.length === 2 && noBase.summary[0]!.includes('never pulled')
    );
}

/* ---------------- ref_compare end to end (local pages, headless browser) ---------------- */

let browserPath = '';
try {
    browserPath = findBrowser();
} catch {
    browserPath = '';
}
if (!browserPath) console.log('skip  ref_compare end to end: no Chrome / Edge / Chromium');
else {
    const AGENT = `<script>window.__RPF_AGENT__={idle:()=>({idle:true}),problems:()=>[],console:()=>[],serverLog:()=>[],amb:()=>null};</script>`;
    const page = (
        header: string,
        color: string,
        nav: string[],
        footer: boolean
    ) => `<!doctype html><html><head><title>t</title><style>
body { margin: 0; font-family: Arial, sans-serif; color: #111111; background: #ffffff; }
@media (prefers-color-scheme: dark) { body { background: #111111; color: #eeeeee; } }
header { height: ${header}; background: ${color}; color: #ffffff; display: flex; align-items: center; padding: 0 16px; }
nav a { margin-right: 12px; color: #ffffff; text-decoration: none; }
h1 { font-size: 28px; margin: 16px; }
footer { height: 40px; background: #eeeeee; }
</style>${AGENT}</head><body><header><nav>${nav.map((n) => `<a href="#">${n}</a>`).join('')}</nav></header><main><h1>Welcome</h1><p style="margin:16px">Hello</p><button>Open a case</button></main>${footer ? '<footer>f</footer>' : ''}</body></html>`;
    const REF_HTML = page('64px', '#0b5cab', ['Home', 'My cases', 'Knowledge'], true);
    const LIVE_HTML = page('56px', '#123456', ['Home', 'My cases'], false);
    const server = createServer((req, res) => {
        const u = new URL(req.url || '/', 'http://x');
        if (u.pathname === '/__rpf/enter') {
            res.writeHead(302, { Location: u.searchParams.get('to') || '/' });
            return res.end();
        }
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(u.pathname.startsWith('/ref') ? REF_HTML : LIVE_HTML);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as any).port;
    const base = `http://127.0.0.1:${port}`;
    const browser = await openBrowser({ headless: true, profileDir: join(TMP, 'browser') });
    try {
        const dev = new DevPage(browser, {
            url: base,
            enterUrl: `${base}/__rpf/enter?k=test`,
            slug: 'test',
            pid: process.pid,
            startedAt: '',
        });
        await dev.init();
        // A URL capture of the reference page: screenshots, dom.html (its <style> is source), styles.json.
        await captureUrl(
            WS,
            { url: `${base}/ref`, widths: [800], id: 'refpage' },
            { profileDir: join(TMP, 'capture'), settleMs: 200, quietTimeoutMs: 2000 }
        );
        const r = await compareReference(WS, { ref: 'refpage', route: 'cases', width: 800 }, { page: dev });
        ok('compare: all three layers ran', JSON.stringify(r.layers) === '["source","styles","pixels"]', r.layers);
        const src = r.source as any;
        ok(
            'compare source: header height from dom.html with its line',
            src.mismatches.some((m: any) =>
                /^header height: reference 64px \(dom\.html:\d+\), ours 56px$/.test(m.message)
            ),
            src.mismatches?.map((m: any) => m.message)
        );
        ok(
            'compare source: the missing nav item',
            src.mismatches.some((m: any) => m.message.includes('"Knowledge"'))
        );
        const st = r.styles as any;
        ok(
            'compare styles: header height and background',
            st.mismatches.some(
                (m: any) =>
                    m.landmark === 'header' && m.property === 'height' && m.reference === '64px' && m.live === '56px'
            ) && st.mismatches.some((m: any) => m.property === 'background-color'),
            st.mismatches
        );
        ok('compare styles: footer missing', st.missing.includes('footer'));
        const px = r.pixels as any;
        ok(
            'compare pixels: a diff with boxes and the elements under them',
            px.percent > 0 && px.boxes.length > 0 && px.boxes[0].elements.length > 0,
            px
        );
        ok('compare: the summary leads with source', r.summary[0]!.startsWith('Source'));
        const folder = join(WS, '.forge', 'compare', r.id);
        ok(
            'compare: images and result saved',
            ['reference.png', 'live.png', 'diff.png', 'composite.png', 'result.json'].every((f) =>
                existsSync(join(folder, f))
            )
        );
        const comp = decodePng(readFileSync(join(folder, 'composite.png')));
        ok(
            'compare: composite within the cap',
            comp.width <= COMPOSITE_MAX.width && comp.height <= COMPOSITE_MAX.height
        );
        const same = await compareReference(
            WS,
            { ref: 'refpage', route: '/ref', width: 800, kind: 'pixels' },
            { page: dev }
        );
        // A dark capture against the same page in dark (prefers-color-scheme emulated on our page too).
        await captureUrl(
            WS,
            { url: `${base}/ref`, widths: [800], modes: ['dark'], id: 'refdark' },
            { profileDir: join(TMP, 'capture'), settleMs: 200, quietTimeoutMs: 2000 }
        );
        const dark = await compareReference(
            WS,
            { ref: 'refdark', route: '/ref', width: 800, mode: 'dark', kind: 'pixels' },
            { page: dev }
        );
        ok('compare: dark mode is emulated on our page', (dark.pixels as any).percent === 0, dark.pixels);
        ok(
            'compare: the same page is 0% changed',
            (same.pixels as any).percent === 0 && same.layers.join() === 'pixels',
            same.pixels
        );
        const region = await compareReference(
            WS,
            { ref: 'refpage', route: 'cases', width: 800, kind: 'pixels', region: 'h1' },
            { page: dev }
        );
        ok(
            'compare: region crops both to the element',
            (region.pixels as any).width < 800 && region.notes.some((n) => n.startsWith('Region h1')),
            region.pixels
        );
        const sourceOnly = await compareReference(
            WS,
            { ref: 'site', route: 'cases', width: 1440, kind: 'source' },
            { page: dev }
        );
        ok(
            'compare: a source folder compares by source',
            sourceOnly.layers.join() === 'source' &&
                (sourceOnly.source as any).mismatches.some((m: any) =>
                    m.message.includes('src/components/Header.tsx:7')
                )
        );
        const pixelsOfSource = await compareReference(
            WS,
            { ref: 'site', route: 'cases', kind: 'pixels' },
            { page: dev }
        );
        ok('compare: a source folder has no image to diff', 'skipped' in (pixelsOfSource.pixels as any));
        const pass = checkPlanItem(WS, { item: 'C1', status: 'pass', evidence: r.id, note: 'compared' });
        ok(
            'plan_check: a compare id of another reference warns',
            pass.warnings.some((w) => w.includes('refpage')),
            pass.warnings
        );
    } finally {
        await browser.close();
        server.close();
    }
}

// The browser may hold its profile folder for a moment after closing.
await new Promise((r) => setTimeout(r, 1500));
try {
    rmSync(TMP, { recursive: true, force: true });
} catch {
    // Left for the OS to clean (Windows keeps the profile locked briefly).
}
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
