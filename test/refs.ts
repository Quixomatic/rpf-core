/**
 * References (.plans/forge-portal-builder.md §7, B5): the index and ref.json, files and folder links, the read rules
 * (realpath, no escape, paging), views and captions, the skip list, and the capture browser against a local page
 * (screenshots per width and mode, the DOM without scripts, landmark styles, and no cookies carried between
 * captures). No instance, no model; the capture part needs Chrome / Edge and is skipped without one.
 *
 *   bun run test/refs.ts
 */
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    DEFAULT_LICENSE,
    addFiles,
    freeRefId,
    getRef,
    linkFolder,
    listRefs,
    mainImage,
    readRefFile,
    removeRef,
    updateRef,
    viewRef,
} from '../src/refs/refs.ts';
import {
    captureReference,
    captureTargets,
    captureUrl,
    looksLikeConvertedPath,
    notFoundReason,
    stripScripts,
    captureProfileDir,
} from '../src/refs/capture.ts';
import { agentProfileDir, findBrowser } from '../src/dev/agent.ts';
import { listFiles } from '../src/workspace/layout.ts';
import { referenceIds } from '../src/plans-check.ts';

let failed = 0;
/** Prints one check. */
const ok = (name: string, cond: boolean, extra: unknown = '') => {
    if (!cond) failed++;
    console.log(`${cond ? 'ok  ' : 'FAIL'}  ${name}${extra && !cond ? `  (${JSON.stringify(extra)})` : ''}`);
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

/** A 1×1 PNG. */
const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
);

const TMP = mkdtempSync(join(tmpdir(), 'rpf-refs-'));
const WS = join(TMP, 'ws');
const OUTSIDE = join(TMP, 'site');
mkdirSync(WS, { recursive: true });
mkdirSync(join(OUTSIDE, 'src'), { recursive: true });
writeFileSync(join(WS, 'portal.mjs'), 'export default {};\n');
writeFileSync(
    join(OUTSIDE, 'src', 'Header.tsx'),
    Array.from({ length: 3000 }, (_, i) => `// line ${i + 1}`).join('\n')
);
writeFileSync(join(OUTSIDE, 'secret.txt'), 'outside');
mkdirSync(join(OUTSIDE, 'node_modules', 'x'), { recursive: true });
writeFileSync(join(OUTSIDE, 'node_modules', 'x', 'i.js'), '');

try {
    // Files
    const brand = addFiles(WS, {
        files: [
            { name: 'Logo.png', bytes: PNG },
            { name: 'hero.png', bytes: PNG },
        ],
        title: 'Brand',
    });
    ok('files: id from the title', brand.id === 'brand', brand.id);
    ok('files: all images → kind image', brand.kind === 'image');
    ok('files: default license study-only', brand.license === 'study-only' && DEFAULT_LICENSE === 'study-only');
    ok('files: written', existsSync(join(WS, 'references', 'brand', 'Logo.png')));
    const idx = JSON.parse(readFileSync(join(WS, 'references', 'index.json'), 'utf8'));
    ok('index.json: version 1 with the entry', idx.version === 1 && idx.refs[0].id === 'brand');
    ok('plan checks see the id', referenceIds(WS).includes('brand'));
    ok('free id: taken → -2', freeRefId(WS, 'Brand') === 'brand-2');
    const more = addFiles(WS, { into: 'brand', files: [{ name: 'Logo.png', bytes: PNG }] });
    ok('into: no overwrite (Logo-2.png)', more.files.includes('Logo-2.png'), more.files);
    const notes = addFiles(WS, { files: [{ name: 'notes.md', bytes: Buffer.from('# Notes\nheader left\n') }] });
    ok('a text file → kind source', notes.kind === 'source' && notes.id === 'notes');
    ok('ref.json reserved name', codeOf(() => addFiles(WS, { files: [] })) === 'no_files');

    // Update, captions
    const u = updateRef(WS, 'brand', { license: 'own', notes: 'our logo', title: 'Our brand' });
    ok('update: license, notes, title', u.license === 'own' && u.notes === 'our logo' && u.title === 'Our brand');
    ok(
        'update: bad license refused',
        codeOf(() => updateRef(WS, 'brand', { license: 'gpl' as any })) === 'bad_license'
    );
    ok('main image: first image', mainImage(u) === 'Logo.png');
    updateRef(WS, 'brand', { describe: { file: 'Logo.png', text: 'A blue square logo.' } });
    const v = viewRef(WS, 'brand');
    ok('view: base64 + mime', v.mimeType === 'image/png' && Buffer.from(v.base64, 'base64').equals(PNG));
    ok('view: cached description (main image)', v.description === 'A blue square logo.', v.description);
    ok('view: other image without one', viewRef(WS, 'brand', 'hero.png').description === '');
    ok(
        'index keeps the description, not notes',
        !JSON.parse(readFileSync(join(WS, 'references', 'index.json'), 'utf8')).refs[0].notes
    );
    ok('view: a text file refused', codeOf(() => viewRef(WS, 'notes', 'notes.md')) === 'not_image');

    // Folder links and read rules
    ok('link: relative path refused', codeOf(() => linkFolder(WS, { path: 'site' })) === 'bad_path');
    ok('link: inside the workspace refused', codeOf(() => linkFolder(WS, { path: WS })) === 'bad_path');
    const site = linkFolder(WS, { path: OUTSIDE, title: 'Channel guide site' });
    ok('link: kind source, no copy', site.kind === 'source' && site.files.length === 0 && !!site.source.path);
    const list = readRefFile(WS, site.id) as any;
    ok(
        'read: a link lists its files',
        list.kind === 'folder' && list.entries.some((e: any) => e.path === 'src/Header.tsx')
    );
    ok('read: node_modules skipped', !list.entries.some((e: any) => e.path.startsWith('node_modules')));
    const page = readRefFile(WS, site.id, { path: 'src/Header.tsx', from: 10, to: 12 }) as any;
    ok(
        'read: paging',
        page.kind === 'text' &&
            page.from === 10 &&
            page.to === 12 &&
            page.content === '// line 10\n// line 11\n// line 12'
    );
    const capped = readRefFile(WS, site.id, { path: 'src/Header.tsx' }) as any;
    ok('read: 2000 lines at most', capped.to === 2000 && capped.totalLines === 3000);
    ok('read: .. refused', codeOf(() => readRefFile(WS, site.id, { path: '../ws/portal.mjs' })) === 'bad_path');
    ok(
        'read: absolute refused',
        codeOf(() => readRefFile(WS, site.id, { path: join(OUTSIDE, 'secret.txt') })) === 'bad_path'
    );
    let linked = false;
    try {
        symlinkSync(join(WS), join(OUTSIDE, 'escape'), 'junction');
        linked = true;
    } catch {
        // No symlink rights: the escape check is covered by the .. case.
    }
    if (linked)
        ok(
            'read: symlink escape refused',
            codeOf(() => readRefFile(WS, site.id, { path: 'escape/portal.mjs' })) === 'bad_path'
        );
    ok('read: binary image hint', (readRefFile(WS, 'brand', { path: 'hero.png' }) as any).kind === 'binary');
    ok('read: unknown ref', codeOf(() => readRefFile(WS, 'nope')) === 'not_found');

    // Skip list: references/ never shows up in status / push
    ok('workspace engine skips references/', !listFiles(WS).some((f) => f.startsWith('references/')));

    // Remove (the user's Remove only) never touches a linked folder
    removeRef(WS, site.id);
    ok('remove: gone from the index', !getRef(WS, site.id) && existsSync(join(OUTSIDE, 'src', 'Header.tsx')));
    ok(
        'list: survivors',
        listRefs(WS)
            .map((r) => r.id)
            .join(',') === 'brand,notes'
    );

    // Capture: input rules and script stripping
    ok('capture: file: refused', codeOf(() => captureTargets({ url: 'file:///etc/passwd' })) === 'bad_url');
    ok(
        'capture: widths range',
        codeOf(() => captureTargets({ url: 'https://x.test', widths: [100] })) === 'bad_widths'
    );
    ok(
        'capture: defaults 1440 + 390, light',
        JSON.stringify(captureTargets({ url: 'https://x.test' }).widths) === '[1440,390]'
    );
    const stripped = stripScripts(
        '<div onclick="x()"><script>alert(1)</script><a href="javascript:evil()">a</a><link rel="modulepreload" href="/m.js"><noscript>n</noscript></div>'
    );
    ok(
        'strip: scripts, handlers, javascript:, preloads',
        !/script|onclick|javascript|modulepreload|noscript/i.test(stripped),
        stripped
    );
    ok('capture profile is not the agent browser', captureProfileDir(WS) !== agentProfileDir(WS));

    // B9 Run A: Git Bash turned /esc into C:/Program Files/Git/esc, and the 404 page was saved as a capture.
    ok('converted path: C:/Program Files/Git/esc', looksLikeConvertedPath('C:/Program Files/Git/esc'));
    ok('converted path: URL-encoded in a path', looksLikeConvertedPath('/C:/Program%20Files/Git/esc'));
    ok(
        'converted path: a real path is fine',
        !looksLikeConvertedPath('/esc') && !looksLikeConvertedPath('https://x.test/esc')
    );
    ok(
        'converted path: refused with the MSYS hint',
        codeOf(() => captureTargets({ url: 'C:/Program Files/Git/esc' })) === 'bad_url'
    );
    let msys = '';
    try {
        await captureReference(WS, { url: 'C:/Program Files/Git/esc', instance: true }, { client: null });
    } catch (e: any) {
        msys = String(e.message);
    }
    ok('converted path: instance capture refused before anything runs', /MSYS_NO_PATHCONV=1/.test(msys), msys);
    ok('notFoundReason: HTTP 404', /404/.test(notFoundReason(404, {})));
    ok('notFoundReason: the title', /Page not found/.test(notFoundReason(200, { title: 'Page not found' })));
    ok('notFoundReason: the heading', !!notFoundReason(200, { title: 'ServiceNow', h1: '404 - Not Found' }));
    ok(
        'notFoundReason: a normal page',
        notFoundReason(200, { title: 'Employee Center', h1: 'How can we help?' }) === ''
    );
    // B9 hr2: React Portal's error card has no h1 and the usual title.
    ok(
        'notFoundReason: React Portal\'s "Portal not found" card',
        /Portal not found/.test(
            notFoundReason(200, {
                title: 'HR Portal 2',
                h1: '',
                text: 'Portal "hr2" could not load\nPortal not found\nOpen sp\nOpen crm\nOpen app',
                length: 70,
            })
        )
    );
    ok('notFoundReason: a "could not load" heading', !!notFoundReason(200, { title: 'x', h1: 'Page could not load' }));
    ok(
        'notFoundReason: a long real page that mentions "not found" is kept',
        notFoundReason(200, {
            title: 'Help',
            h1: 'Help',
            text: 'If a record is not found, ask the desk.',
            length: 5000,
        }) === ''
    );

    // Capture: a real page in the capture browser
    let browser = '';
    try {
        browser = findBrowser();
    } catch {
        browser = '';
    }
    if (!browser) console.log('skip  capture browser tests (no Chrome / Edge)');
    else {
        const cookiesSeen: string[] = [];
        const server = createServer((req, res) => {
            cookiesSeen.push(String(req.headers.cookie || ''));
            res.setHeader('content-type', 'text/html');
            if (req.url === '/missing') {
                res.end(
                    '<!doctype html><html><head><title>Page not found</title></head><body><h1>Page not found</h1></body></html>'
                );
                return;
            }
            if (req.url === '/portal-missing') {
                res.end(
                    '<!doctype html><html><head><title>HR Portal 2</title></head><body><div class="card"><div>Portal "hr2" could not load</div><pre>Portal not found</pre><button>Open sp</button></div></body></html>'
                );
                return;
            }
            if (req.url === '/gone') {
                res.statusCode = 404;
                res.end('<!doctype html><html><head><title>Gone</title></head><body>no</body></html>');
                return;
            }
            if (req.url === '/shell') {
                res.end(`<!doctype html><html><head><title>Shell</title><style>html,body{margin:0;height:100vh;overflow:hidden}
#scroller{height:100vh;overflow-y:auto}#content{height:2600px;background:linear-gradient(red,blue)}</style></head>
<body><div id="scroller"><div id="content">long</div></div></body></html>`);
                return;
            }
            res.end(`<!doctype html><html><head><title>Fixture page</title>
<style>@media (prefers-color-scheme: dark){body{background:#111;color:#eee}} header{height:64px;background:rgb(10,20,30);color:white} .card{border-radius:12px;padding:16px}</style>
</head><body><header><nav><a href="/x">Home</a></nav></header><main><h1>Welcome</h1><div class="card">A card</div><button>Go</button></main>
<div id="host"></div>
<script>document.getElementById('host').attachShadow({mode:'open'}).innerHTML='<h2 class="shadow-title">From the shadow</h2>';</script>
</body></html>`);
        });
        await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
        const port = (server.address() as any).port;
        const url = `http://127.0.0.1:${port}/home`;
        const ref = await captureUrl(
            WS,
            { url, widths: [1024, 390], modes: ['light', 'dark'] },
            { cookies: [{ name: 'glide_session', value: 'abc' }], settleMs: 200 }
        );
        const folder = join(WS, 'references', ref.id);
        ok('capture: kind url, default license', ref.kind === 'url' && ref.license === 'study-only');
        ok(
            'capture: a PNG per width and mode',
            ['1024-light.png', '390-light.png', '1024-dark.png', '390-dark.png'].every((f) =>
                existsSync(join(folder, f))
            ),
            ref.files
        );
        ok('capture: title from the page', ref.title === 'Fixture page', ref.title);
        const dom = readFileSync(join(folder, 'dom.html'), 'utf8');
        ok('capture: DOM saved without scripts', dom.includes('<h1>Welcome</h1>') && !/<script/i.test(dom));
        ok('capture: shadow roots serialized', dom.includes('From the shadow'));
        const styles = JSON.parse(readFileSync(join(folder, 'styles.json'), 'utf8'));
        ok(
            'capture: header styles',
            styles.landmarks?.header?.[0]?.styles?.['background-color'] === 'rgb(10, 20, 30)',
            styles.landmarks?.header
        );
        ok('capture: card radius', styles.landmarks?.card?.[0]?.styles?.['border-radius'] === '12px');
        ok('capture: shadow h2 found', styles.landmarks?.h2?.[0]?.text === 'From the shadow');
        ok(
            'capture: the cookies reached that page',
            cookiesSeen.some((c) => c.includes('glide_session=abc'))
        );
        const before = cookiesSeen.length;
        await captureUrl(WS, { url, widths: [800], id: 'second' }, { settleMs: 100 });
        const after = cookiesSeen.slice(before);
        ok(
            'capture browser: no cookies carried to the next capture',
            after.length > 0 && after.every((c) => !c.includes('glide_session')),
            after
        );
        ok(
            'capture again: same id replaces files',
            (await captureUrl(WS, { url, widths: [600], id: ref.id }, { settleMs: 50 })).files[0] === '600-light.png'
        );
        ok('capture: old widths removed', !existsSync(join(folder, '1024-light.png')));
        let failedLoad = '';
        try {
            await captureUrl(WS, { url: 'http://127.0.0.1:1/' }, { settleMs: 0, timeoutMs: 5000 });
        } catch (e: any) {
            failedLoad = e.code;
        }
        ok('capture: a page that fails to load is an error', failedLoad === 'load_failed', failedLoad);
        /** A PNG's height from its IHDR chunk. */
        const pngHeight = (f: string) => readFileSync(f).readUInt32BE(20);
        let notFound = '';
        try {
            await captureUrl(WS, { url: `http://127.0.0.1:${port}/missing`, widths: [800] }, { settleMs: 50 });
        } catch (e: any) {
            notFound = e.code;
        }
        ok('capture: a "Page not found" page fails the capture', notFound === 'not_found', notFound);
        let gone = '';
        try {
            await captureUrl(WS, { url: `http://127.0.0.1:${port}/gone`, widths: [800] }, { settleMs: 50 });
        } catch (e: any) {
            gone = e.code;
        }
        ok('capture: an HTTP 404 fails the capture', gone === 'not_found', gone);
        let portalMissing = '';
        try {
            await captureUrl(
                WS,
                { url: `http://127.0.0.1:${port}/portal-missing`, widths: [800], id: 'portal-missing' },
                { settleMs: 50 }
            );
        } catch (e: any) {
            portalMissing = e.code;
        }
        ok(
            'capture: React Portal\'s "Portal not found" page fails the capture',
            portalMissing === 'not_found',
            portalMissing
        );
        ok(
            'capture: refused captures leave no folder under references/',
            !existsSync(join(WS, 'references', 'portal-missing')) &&
                !readdirSync(join(WS, 'references')).some((d) => /missing|gone/.test(d)),
            readdirSync(join(WS, 'references'))
        );
        let recapture = '';
        try {
            await captureUrl(
                WS,
                { url: `http://127.0.0.1:${port}/missing`, widths: [800], id: ref.id },
                { settleMs: 50 }
            );
        } catch (e: any) {
            recapture = e.code;
        }
        ok(
            "capture: a refused recapture keeps the reference's screenshots",
            recapture === 'not_found' && existsSync(join(folder, '600-light.png'))
        );
        const vp = await captureUrl(
            WS,
            { url: `http://127.0.0.1:${port}/shell`, widths: [800], id: 'shell-vp' },
            { settleMs: 50 }
        );
        const fp = await captureUrl(
            WS,
            { url: `http://127.0.0.1:${port}/shell`, widths: [800], id: 'shell-full', fullPage: true },
            { settleMs: 50 }
        );
        const hv = pngHeight(join(WS, 'references', vp.id, '800-light.png'));
        const hf = pngHeight(join(WS, 'references', fp.id, '800-light.png'));
        ok('capture: default is the viewport for an inner-scrolling shell', hv === 900, String(hv));
        ok('capture: fullPage grows past the inner scroller', hf >= 2600 && fp.fullPage === true, String(hf));
        server.close();
    }
} finally {
    // Chrome lets go of its profile folder a moment after it exits.
    try {
        rmSync(TMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch {
        // left in the temp folder
    }
}

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
