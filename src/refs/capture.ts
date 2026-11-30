import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ForgeClient } from '#src/client.ts';
import { openBrowser, type AgentBrowser } from '#src/dev/agent.ts';
import { mintSession } from '#src/dev/session.ts';
import { FORGE_DIR } from '#src/workspace/layout.ts';
import {
    DEFAULT_LICENSE,
    RefError,
    freeRefId,
    getRef,
    refsDir,
    saveRef,
    type RefEntry,
    type RefLicense,
} from './refs.ts';

/**
 * URL capture (.plans/forge-portal-builder.md §7.4): the capture browser opens a page at each requested width and
 * mode and saves what a builder studies: screenshots, the rendered DOM with scripts removed, and the computed styles
 * of landmark elements (header, nav, headings, buttons, links, cards, inputs).
 *
 * The capture browser is its own headless profile (`.forge/dev/capture-browser`), separate from the agent browser,
 * and every capture runs in a fresh browser context that is disposed afterwards, so it holds no cookies of the
 * instance or the user. `instance: true` captures a page of the profile's instance with a UI session minted the way
 * `rpf dev` mints one (session.ts); its cookies go into that one context only. Profiles whose sign-in can't open a
 * UI session (OAuth, API keys, mTLS without a session) get a clear refusal instead.
 *
 * Egress: an external URL is outbound traffic beyond Forge's list, so the agent's capture is an approval row each
 * time (Forge's gate); captures the user starts (References tab, `rpf refs capture`) run without asking.
 */

export type CaptureMode = 'light' | 'dark';

/** What a capture takes. */
export interface CaptureInput {
    /** http(s) URL; with `instance`, a path on the instance (`/esc`) or a URL on its host. */
    url: string;
    /** CSS widths (default 1440 and 390). */
    widths?: number[];
    /** prefers-color-scheme values (default light). */
    modes?: CaptureMode[];
    /** A wanted id (default from the URL); an existing URL reference with this id is captured again. */
    id?: string;
    title?: string;
    /** Capture a page of the profile's instance with its UI session. */
    instance?: boolean;
    license?: RefLicense;
    notes?: string;
    /**
     * Capture the whole page, also when it scrolls inside a container (app shells like ESC keep the document at the
     * viewport's height and scroll an inner element): the viewport grows to the content's height for the shot, up to
     * MAX_SHOT_HEIGHT. Default false: the viewport, plus whatever the document itself scrolls.
     */
    fullPage?: boolean;
}

/** How the capture runs (tests and Forge set these). */
export interface CaptureRun {
    /** Cookies for the page's origin (instance captures). Never written to the profile: the context is disposed. */
    cookies?: { name: string; value: string }[];
    /** Most time for one page load (default 30 s). */
    timeoutMs?: number;
    /** Time after load for late rendering (default 1200 ms); then the page must also be network-quiet. */
    settleMs?: number;
    /** Most time to wait for the network to go quiet after load (default 20 s): single-page apps load late. */
    quietTimeoutMs?: number;
    /** Profile folder (default `.forge/dev/capture-browser` of the workspace). */
    profileDir?: string;
    /** A visible window (debugging only). */
    headed?: boolean;
    log?: (line: string) => void;
}

export const DEFAULT_WIDTHS = [1440, 390];
/** A full-page screenshot is cut at this height (very long pages would make huge images the model can't use). */
export const MAX_SHOT_HEIGHT = 6000;
/** The DOM file is cut at this size. */
export const MAX_DOM_BYTES = 2 * 1024 * 1024;

/** The capture browser's profile folder of a workspace. */
export const captureProfileDir = (dir: string) => join(dir, FORGE_DIR, 'dev', 'capture-browser');

/**
 * Whether a capture URL or path looks like a Windows path Git Bash (MSYS) made from a Unix-style argument:
 * `rpf refs capture /esc --of-instance` reaches rpf as `C:/Program Files/Git/esc`, which then captured the
 * instance's "Page not found" page (B9 Run A).
 * @param url the URL or path as given
 */
export function looksLikeConvertedPath(url: string): boolean {
    const u = String(url || '').trim();
    let decoded = u;
    try {
        decoded = decodeURI(u);
    } catch {
        // Not URI-encoded: test it as it is.
    }
    return /^\/?[a-z]:[\\/]/i.test(decoded) || /Program Files[\\/]Git[\\/]/i.test(decoded);
}

/**
 * The refusal for a converted path, with the fix.
 * @param url the URL or path as given
 */
function convertedPathError(url: string): RefError {
    return new RefError(
        'bad_url',
        `"${url}" looks like a Windows path, not a page: Git Bash (MSYS) turns an argument like /esc into C:/Program Files/Git/esc. Run the command with MSYS_NO_PATHCONV=1 (MSYS_NO_PATHCONV=1 rpf refs capture /esc --of-instance), or pass the full https:// URL.`
    );
}

/**
 * Checks and normalizes the capture input.
 * @returns the URL, widths and modes to use
 * @throws RefError for a non-http(s) URL, a path Git Bash converted, or out-of-range widths
 */
export function captureTargets(input: CaptureInput): { url: URL; widths: number[]; modes: CaptureMode[] } {
    if (looksLikeConvertedPath(input.url)) throw convertedPathError(input.url);
    let url: URL;
    try {
        url = new URL(String(input.url || '').trim());
    } catch {
        throw new RefError('bad_url', `Not a URL: ${input.url}`);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:')
        throw new RefError('bad_url', 'Only http and https pages can be captured');
    const widths = [...new Set((input.widths?.length ? input.widths : DEFAULT_WIDTHS).map((w) => Math.round(w)))];
    if (widths.length > 4 || widths.some((w) => !(w >= 320 && w <= 2560)))
        throw new RefError('bad_widths', 'Widths are 1 to 4 values between 320 and 2560');
    const modes = [...new Set(input.modes?.length ? input.modes : (['light'] as CaptureMode[]))];
    if (modes.some((m) => m !== 'light' && m !== 'dark')) throw new RefError('bad_modes', 'Modes are light and dark');
    return { url, widths, modes };
}

/**
 * Removes what could run from a DOM snapshot: script and noscript elements, script preloads, inline event handlers
 * and javascript: URLs. The result is study material, never opened as a page by Forge.
 * @param html the serialized document
 */
export function stripScripts(html: string): string {
    return html
        .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
        .replace(/<script\b[^>]*\/?>/gi, '')
        .replace(/<noscript\b[\s\S]*?<\/noscript\s*>/gi, '')
        .replace(/<link\b[^>]*\bas\s*=\s*["']?script["']?[^>]*>/gi, '')
        .replace(/<link\b[^>]*\brel\s*=\s*["']?modulepreload["']?[^>]*>/gi, '')
        .replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
        .replace(/(href|src|action|formaction)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1=$2#$2');
}

/**
 * Serializes the page in the browser: the document with its open shadow roots as declarative shadow DOM (portals
 * render inside shadow roots), else outerHTML.
 */
const DOM_SCRIPT = `(() => {
  const roots = [];
  const walk = (root) => { for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) { roots.push(el.shadowRoot); walk(el.shadowRoot); } } };
  walk(document);
  const html = document.documentElement;
  const attrs = Array.from(html.attributes).map((a) => ' ' + a.name + '="' + a.value.replace(/"/g, '&quot;') + '"').join('');
  let inner;
  try { inner = html.getHTML({ serializableShadowRoots: true, shadowRoots: roots }); } catch (e) { inner = html.innerHTML; }
  return '<!doctype html>\\n<html' + attrs + '>' + inner + '</html>';
})()`;

/** The computed style properties saved per landmark element. */
export const STYLE_PROPS = [
    'display',
    'position',
    'font-family',
    'font-size',
    'font-weight',
    'line-height',
    'letter-spacing',
    'text-transform',
    'color',
    'background-color',
    'background-image',
    'border',
    'border-radius',
    'box-shadow',
    'padding',
    'margin',
    'gap',
    'width',
    'height',
    'max-width',
];

/** Landmarks and their selectors (matched across open shadow roots). */
export const LANDMARKS: Record<string, string> = {
    body: 'body',
    header: 'header,[role=banner]',
    nav: 'nav,[role=navigation]',
    main: 'main,[role=main]',
    h1: 'h1',
    h2: 'h2',
    h3: 'h3',
    button: 'button,[role=button],input[type=submit]',
    link: 'a[href]',
    // A card itself (`card`, `case-card`, `card-body`), not a container of cards (`cards`, `card-grid`).
    card: '[class~="card" i],[class*="-card " i],[class$="-card" i],article',
    input: 'input:not([type=hidden]):not([type=submit]),textarea,select',
    footer: 'footer,[role=contentinfo]',
};

/** Collects the first three visible matches of each landmark with their computed styles, rect and text. */
export const STYLES_SCRIPT = `((landmarks, props) => {
  const all = [];
  const walk = (root) => { for (const el of root.querySelectorAll('*')) { all.push(el); if (el.shadowRoot) walk(el.shadowRoot); } };
  walk(document);
  const label = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + Array.from(el.classList).slice(0, 3).map((c) => '.' + c).join('');
  const out = {};
  for (const [name, sel] of Object.entries(landmarks)) {
    const hits = [];
    for (const el of all) {
      if (hits.length >= 3) break;
      let match = false;
      try { match = el.matches(sel); } catch (e) { match = false; }
      if (!match) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const cs = getComputedStyle(el);
      const styles = {};
      for (const p of props) { const v = cs.getPropertyValue(p); if (v && v !== 'none' && v !== 'normal' && v !== 'auto' && v !== '0px') styles[p] = v; }
      hits.push({ element: label(el), text: (el.innerText || el.value || '').trim().replace(/\\s+/g, ' ').slice(0, 80), rect: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }, styles });
    }
    if (hits.length) out[name] = hits;
  }
  const vars = {};
  const rs = getComputedStyle(document.documentElement);
  for (let i = 0; i < rs.length && Object.keys(vars).length < 200; i++) { const n = rs[i]; if (n.startsWith('--')) vars[n] = rs.getPropertyValue(n).trim(); }
  return { url: location.href, title: document.title, viewport: { width: innerWidth, height: innerHeight }, landmarks: out, rootVariables: vars };
})`;

/** What the page says about itself, to tell a "Page not found" capture from a real one. */
const NOT_FOUND_SCRIPT = `(() => {
  const h = document.querySelector('h1');
  const text = (document.body ? document.body.innerText : '').trim();
  return { title: document.title || '', h1: h ? (h.innerText || '').trim().slice(0, 120) : '', text: text.slice(0, 400), length: text.length };
})()`;

/**
 * Titles, headings and short page texts of error pages: the instance's own "Page not found", and React Portal's error
 * card ("Portal "hr2" could not load · Portal not found", no h1, the usual title).
 */
const NOT_FOUND_RE = /\b(page not found|not found|404|page does ?n[o']?t exist|could ?n[o']?t load|failed to load)\b/i;

/** A page this short is little more than its message, so an error phrase anywhere in it makes it an error page. */
const SHORT_PAGE_CHARS = 300;

/**
 * Why a capture is an error page, or '' when it isn't: the main document answered 4xx/5xx, its title or main heading
 * says "Page not found" / 404 / "could not load" (ServiceNow answers an unknown path with 200 and such a page), or the
 * whole page is a short error message (React Portal's "Portal not found" card).
 * @param status the main document's HTTP status (0 when unknown)
 * @param page the title, the first h1, the start of the body text and the body text's full length
 */
export function notFoundReason(
    status: number,
    page: { title?: string; h1?: string; text?: string; length?: number }
): string {
    if (status >= 400) return `the page answered HTTP ${status}`;
    const title = String(page.title || '').trim();
    const h1 = String(page.h1 || '').trim();
    if (NOT_FOUND_RE.test(title)) return `its title is "${title}"`;
    if (NOT_FOUND_RE.test(h1)) return `its heading is "${h1}"`;
    const text = String(page.text || '').trim();
    const length = typeof page.length === 'number' ? page.length : text.length;
    if (length < SHORT_PAGE_CHARS && NOT_FOUND_RE.test(text))
        return `it reads "${text.replace(/\s+/g, ' ').slice(0, 80)}"`;
    return '';
}

/**
 * How much the tallest inner scroll container hides (scrollHeight minus clientHeight, across open shadow roots), for
 * full-page captures of app shells whose document never scrolls.
 */
const INNER_SCROLL_SCRIPT = `(() => {
  let best = 0;
  const walk = (root) => { for (const el of root.querySelectorAll('*')) {
    const cs = getComputedStyle(el);
    if (/(auto|scroll|overlay)/.test(cs.overflowY) && el.clientHeight > 200) best = Math.max(best, el.scrollHeight - el.clientHeight);
    if (el.shadowRoot) walk(el.shadowRoot);
  } };
  walk(document);
  return best;
})()`;

/**
 * Captures a URL into a reference: `<width>-<mode>.png` per width and mode, `dom.html` and `styles.json` (from the
 * first width and mode), and ref.json. Capturing again into the same id replaces its files.
 * @param dir the workspace folder
 * @param input the URL, widths, modes and metadata
 * @param run browser settings and cookies (instance captures)
 * @returns the saved reference
 * @throws RefError for bad input, a page that failed to load, or no browser
 */
export async function captureUrl(dir: string, input: CaptureInput, run: CaptureRun = {}): Promise<RefEntry> {
    const { url, widths, modes } = captureTargets(input);
    const log = run.log || (() => {});
    const existing = input.id ? getRef(dir, input.id) : null;
    if (existing && existing.kind !== 'url' && existing.kind !== 'instance')
        throw new RefError('taken', `"${input.id}" is a ${existing.kind} reference; pick another id`);
    const id = existing?.id || freeRefId(dir, input.id || input.title || `${url.hostname}${url.pathname}`);
    const folder = join(refsDir(dir), id);
    const profileDir = run.profileDir || captureProfileDir(dir);
    const timeoutMs = run.timeoutMs ?? 30_000;
    const settleMs = run.settleMs ?? 1200;
    let browser: AgentBrowser | null = null;
    let contextId = '';
    // A capture that fails (an error page, a page that doesn't load) leaves no empty folder behind for a new reference.
    const newFolder = !existsSync(folder);
    let saved = false;
    try {
        browser = await openBrowser({ headless: !run.headed, profileDir });
        const cdp = browser.cdp;
        // A fresh context per capture: no cookies, storage or cache carry over from earlier captures.
        contextId = (await cdp.send('Target.createBrowserContext', { disposeOnDetach: true })).browserContextId;
        if (run.cookies?.length)
            await cdp.send('Storage.setCookies', {
                browserContextId: contextId,
                cookies: run.cookies.map((c) => ({
                    name: c.name,
                    value: c.value,
                    url: url.origin,
                    secure: url.protocol === 'https:',
                    httpOnly: true,
                })),
            });
        const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId: contextId });
        const { sessionId: sid } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
        await cdp.send('Page.enable', {}, sid);
        await cdp.send('Runtime.enable', {}, sid);
        // Requests in flight, so a capture waits for a single-page app (ESC, Workspace) to finish loading its data.
        await cdp.send('Network.enable', {}, sid);
        const inflight = new Set<string>();
        let lastNet = Date.now();
        // The main document's status of the current navigation (an error page fails the capture).
        let docStatus = 0;
        cdp.on((m) => {
            if (m.sessionId !== sid) return;
            if (m.method === 'Network.responseReceived' && m.params.type === 'Document' && !docStatus)
                docStatus = Number(m.params.response?.status || 0);
            if (m.method === 'Network.requestWillBeSent') inflight.add(m.params.requestId);
            else if (m.method === 'Network.loadingFinished' || m.method === 'Network.loadingFailed')
                inflight.delete(m.params.requestId);
            else return;
            lastNet = Date.now();
        });
        /** Waits until nothing was in flight for 800 ms (long-polls and sockets aside), up to quietTimeoutMs. */
        const quiet = async () => {
            const end = Date.now() + (run.quietTimeoutMs ?? 20_000);
            while (Date.now() < end) {
                if (inflight.size <= 1 && Date.now() - lastNet > 800) return;
                await new Promise((r) => setTimeout(r, 150));
            }
        };
        /**
         * Makes the folder before the first file is written, once the first page passed the error check; a capture
         * again replaces the old screenshots then (other widths would otherwise linger), so a refused recapture keeps
         * them.
         */
        let prepared = false;
        const prepare = () => {
            if (prepared) return;
            prepared = true;
            mkdirSync(folder, { recursive: true });
            for (const f of existing?.files || [])
                if (/^\d+-(light|dark)\.png$/.test(f)) rmSync(join(folder, f), { force: true });
        };
        const files: string[] = [];
        let title = '';
        for (const mode of modes)
            for (const width of widths) {
                const mobile = width <= 500;
                await cdp.send(
                    'Emulation.setDeviceMetricsOverride',
                    { width, height: mobile ? 844 : 900, deviceScaleFactor: 1, mobile },
                    sid
                );
                await cdp.send(
                    'Emulation.setEmulatedMedia',
                    { features: [{ name: 'prefers-color-scheme', value: mode }] },
                    sid
                );
                const loaded = cdp
                    .waitFor((m) => m.method === 'Page.loadEventFired' && m.sessionId === sid, timeoutMs)
                    .catch(() => null);
                docStatus = 0;
                const nav = await cdp.send('Page.navigate', { url: url.href }, sid);
                if (nav.errorText) throw new RefError('load_failed', `${url.href} did not load (${nav.errorText})`);
                await loaded;
                await new Promise((r) => setTimeout(r, settleMs));
                await quiet();
                // An error page is not a reference: fail instead of saving it as a successful capture.
                const said = await cdp.send(
                    'Runtime.evaluate',
                    { expression: NOT_FOUND_SCRIPT, returnByValue: true },
                    sid
                );
                const why = notFoundReason(docStatus, said.result?.value || {});
                if (why)
                    throw new RefError(
                        'not_found',
                        `${url.href} is an error page, so nothing was captured (${why}). Check the URL${looksLikeConvertedPath(decodeURIComponent(url.pathname)) ? '; Git Bash converted the path: run with MSYS_NO_PATHCONV=1' : ''}.`
                    );
                const viewH = mobile ? 844 : 900;
                if (input.fullPage) {
                    // Grow the viewport by what the tallest inner scroller hides, so 100vh shells lay out in full.
                    const extra = await cdp.send(
                        'Runtime.evaluate',
                        { expression: INNER_SCROLL_SCRIPT, returnByValue: true },
                        sid
                    );
                    const hidden = Math.max(0, Number(extra.result?.value || 0));
                    if (hidden > 0) {
                        await cdp.send(
                            'Emulation.setDeviceMetricsOverride',
                            { width, height: Math.min(viewH + hidden, MAX_SHOT_HEIGHT), deviceScaleFactor: 1, mobile },
                            sid
                        );
                        await new Promise((r) => setTimeout(r, settleMs));
                        await quiet();
                    }
                }
                const metrics = await cdp.send('Page.getLayoutMetrics', {}, sid);
                const content = metrics.cssContentSize || metrics.contentSize || { height: viewH };
                const height = Math.max(200, Math.min(Math.ceil(content.height), MAX_SHOT_HEIGHT));
                const shot = await cdp.send(
                    'Page.captureScreenshot',
                    { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 } },
                    sid
                );
                const name = `${width}-${mode}.png`;
                prepare();
                writeFileSync(join(folder, name), Buffer.from(shot.data, 'base64'));
                files.push(name);
                log(`captured ${name} (${width}×${height})`);
                // The DOM and styles once, from the first width and mode (the widest light one by default).
                if (files.length === 1) {
                    const dom = await cdp.send(
                        'Runtime.evaluate',
                        { expression: DOM_SCRIPT, returnByValue: true },
                        sid
                    );
                    let html = stripScripts(String(dom.result?.value || ''));
                    if (Buffer.byteLength(html) > MAX_DOM_BYTES)
                        html = html.slice(0, MAX_DOM_BYTES) + '\n<!-- cut: the document was larger than 2 MB -->';
                    writeFileSync(join(folder, 'dom.html'), html);
                    const st = await cdp.send(
                        'Runtime.evaluate',
                        {
                            expression: `${STYLES_SCRIPT}(${JSON.stringify(LANDMARKS)}, ${JSON.stringify(STYLE_PROPS)})`,
                            returnByValue: true,
                        },
                        sid
                    );
                    const styles = st.result?.value || {};
                    title = String(styles.title || '');
                    writeFileSync(join(folder, 'styles.json'), JSON.stringify(styles, null, 2) + '\n');
                }
            }
        const now = new Date().toISOString();
        const entry = saveRef(dir, {
            ...(existing || {}),
            id,
            title: input.title?.trim() || existing?.title || title || url.hostname,
            kind: input.instance ? 'instance' : 'url',
            files: [...files, 'dom.html', 'styles.json'],
            source: { url: url.href },
            license: input.license || existing?.license || DEFAULT_LICENSE,
            tags: existing?.tags || [],
            createdAt: existing?.createdAt || now,
            capturedAt: now,
            widths,
            modes,
            ...(input.fullPage ? { fullPage: true } : {}),
            ...((input.notes ?? existing?.notes) ? { notes: input.notes ?? existing?.notes } : {}),
            // A new capture makes old captions wrong.
            description: undefined,
            descriptions: undefined,
        });
        saved = true;
        return entry;
    } finally {
        if (!saved && newFolder) rmSync(folder, { recursive: true, force: true });
        if (browser) {
            if (contextId)
                await browser.cdp.send('Target.disposeBrowserContext', { browserContextId: contextId }).catch(() => {});
            await browser.close().catch(() => {});
        }
    }
}

/**
 * The UI session cookies of the profile's instance, minted the way `rpf dev` mints its browsing session.
 * @param client the profile's client
 * @returns the cookies (name / value)
 * @throws RefError `no_ui_session` when the sign-in kind can't open one (OAuth, API keys)
 */
export async function instanceCookies(client: ForgeClient): Promise<{ name: string; value: string }[]> {
    const session = await mintSession(client.configuration, client.auth, '');
    const header = session.mode === 'session' ? session.cookie() : '';
    if (!header)
        throw new RefError(
            'no_ui_session',
            `This profile's sign-in (${client.auth.kind}) can't open a UI session on the instance, so its pages can't be captured. Open the page in your browser, take a screenshot and drop it into the composer or the References tab instead.`
        );
    return header
        .split(/;\s*/)
        .map((p) => {
            const eq = p.indexOf('=');
            return { name: p.slice(0, eq), value: p.slice(eq + 1) };
        })
        .filter((c) => c.name);
}

/**
 * The capture entry the CLI, the MCP's ref_capture and Forge share: an external URL as it is, or (with `instance`)
 * a path or URL on the profile's instance with its UI session.
 * @param dir the workspace folder
 * @param input the capture input
 * @param o the instance client (needed for `instance`), browser settings
 * @throws RefError for an instance capture without a profile, or a URL on another host
 */
export async function captureReference(
    dir: string,
    input: CaptureInput,
    o: { client?: ForgeClient | null } & CaptureRun = {}
): Promise<RefEntry> {
    if (!input.instance) return captureUrl(dir, input, o);
    if (looksLikeConvertedPath(input.url)) throw convertedPathError(input.url);
    if (!o.client) throw new RefError('no_instance', 'instance: true needs an rpf profile for this workspace');
    const base = new URL(o.client.instance);
    const target = /^https?:\/\//i.test(input.url)
        ? new URL(input.url)
        : new URL(input.url.startsWith('/') ? input.url : `/${input.url}`, base);
    if (target.host !== base.host)
        throw new RefError('bad_url', `instance: true captures pages of ${base.host} only (got ${target.host})`);
    const cookies = await instanceCookies(o.client);
    return captureUrl(dir, { ...input, url: target.href }, { ...o, cookies });
}
