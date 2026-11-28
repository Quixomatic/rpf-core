/**
 * DevPage.locate in a real headless browser (Chrome / Edge; skipped without one): elements inside open shadow roots
 * are found, and text that is in the DOM but hidden (display: none on an ancestor across the shadow boundary, zero
 * size, outside the viewport) reports visible: false with the element and reason responsible.
 *
 *   bun run test/dev-locate.ts
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DevPage, findBrowser, openBrowser } from '../src/dev/agent.ts';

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

const profileDir = mkdtempSync(join(tmpdir(), 'forge-locate-'));
const browser = await openBrowser({ profileDir, headless: true });
try {
    const page = new DevPage(browser, { url: 'http://127.0.0.1:1', pid: 0 } as any);
    await page.init(1024, 768);
    // A portal-like host: the page header lives in a shadow root, the banner subtitle is hidden by its wrapper (the
    // GLM runs' false success), one element has no size and one sits below the fold.
    await page.evaluate(`(() => {
        document.body.style.margin = '0';
        const host = document.createElement('rp-portal');
        document.body.appendChild(host);
        const root = host.attachShadow({ mode: 'open' });
        root.innerHTML = \`
            <header><h1>Pipeline</h1><p class="bar-subtitle">Visible subtitle</p></header>
            <div class="banner" style="display:none"><p class="banner-subtitle">Hidden subtitle</p></div>
            <span class="empty" style="display:inline-block;width:0;height:0;overflow:hidden">Zero box</span>
            <p class="far" style="position:absolute;top:5000px">Far below</p>\`;
        return true;
    })()`);
    ok('document.querySelector misses shadow content', (await page.evaluate(`!document.querySelector('h1')`)) === true);

    const visible = await page.locate('text=Visible subtitle');
    ok('finds text inside a shadow root', visible.length === 1 && visible[0]!.element === 'p.bar-subtitle', visible);
    ok('visible text is visible, with a rect', visible[0]?.visible === true && visible[0]!.rect.height > 0, visible);

    const hidden = await page.locate('text=Hidden subtitle');
    ok('hidden text is still found', hidden.length === 1, hidden);
    ok(
        'and reported hidden by its display: none wrapper',
        hidden[0]?.visible === false &&
            hidden[0]!.hiddenBy?.element === 'div.banner' &&
            hidden[0]!.hiddenBy?.reason === 'display: none',
        hidden
    );

    const zero = await page.locate('text=Zero box');
    ok('a zero-size element is not visible', zero[0]?.visible === false, zero);

    const far = await page.locate('.far');
    ok(
        'a CSS selector pierces shadow roots; off-screen is not visible',
        far.length === 1 && far[0]!.visible === false && /viewport/.test(far[0]!.hiddenBy?.reason || ''),
        far
    );
    ok('no match is an empty list', (await page.locate('text=Nothing like this')).length === 0);
} catch (e) {
    failures++;
    console.log('FAIL  threw', (e as Error).stack || e);
} finally {
    await browser.close();
    // The browser can hold its profile for a moment after closing (Windows): retry, then leave it to the OS.
    try {
        rmSync(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
        // A temp folder; nothing depends on it.
    }
}

console.log(failures ? `\n${failures} failure(s)` : '\nall passed');
process.exit(failures ? 1 : 0);
