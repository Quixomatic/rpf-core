import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { FORGE_DIR } from '#src/workspace/layout.ts';
import { devRouteUrl } from './stage-protocol.ts';
import {
    checkTarget,
    clickTarget,
    fillTarget,
    hoverTarget,
    scrollPoint,
    selectOption,
    typeInto,
    type ActionResult,
    type ResolvedTarget,
} from './actionability.ts';
import {
    observeBaseline,
    observeChanges,
    SnapshotState,
    takeSnapshot,
    type SnapshotOptions,
    type SnapshotResult,
} from './snapshot.ts';

/**
 * Agent hooks for `rpf dev` (.plans/rpf-dev-and-forge.md D7): open a route of a running dev server in a headless
 * browser, wait until it is idle, and report what an agent needs to see: the problems overlay, console errors,
 * the server-call log, record watch state, the page title, and a screenshot.
 *
 * The browser is the machine's own Chrome / Edge / Chromium (a visible window by default, headless on request, or an
 * attached browser that already runs with remote debugging), driven over the DevTools protocol with Node's built-in
 * WebSocket (no Playwright or Puppeteer dependency), with its own profile under .forge/dev/agent-browser. Agents get
 * full control (navigate, click, type, press, hover, scroll, select, evaluate, accessibility tree, console, network,
 * screenshots). It enters the dev server in READ-ONLY mode by default: rpf refuses writes from that browser (Table API writes, server
 * actions other than initialize / get), so an agent looking at a page can't change instance data by accident.
 */

/** What `rpf dev` writes to .forge/dev/session.json while it runs. */
export interface DevSessionInfo {
    url: string;
    enterUrl: string;
    slug: string;
    pid: number;
    startedAt: string;
}

/** A process is alive (signal 0 probes without killing). */
function alive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch (e: any) {
        return e && e.code === 'EPERM';
    }
}

/**
 * The running dev server of a workspace, or null when none runs (no session file, or its process is gone).
 * @param dir the workspace folder
 */
export function readDevSession(dir: string): DevSessionInfo | null {
    const file = join(dir, FORGE_DIR, 'dev', 'session.json');
    if (!existsSync(file)) return null;
    try {
        const s = JSON.parse(readFileSync(file, 'utf8')) as DevSessionInfo;
        if (!s || !s.url || !s.enterUrl || !alive(Number(s.pid))) return null;
        return s;
    } catch {
        return null;
    }
}

/**
 * GET a JSON path of the dev server with its run cookie (Node side; the server's Host and cookie checks apply).
 * @param s the session
 * @param path e.g. '/__rpf/status'
 */
export async function devJson(s: DevSessionInfo, path: string): Promise<any> {
    const key = new URL(s.enterUrl).searchParams.get('k') || '';
    const res = await fetch(s.url + path, { headers: { Cookie: `rpf_run=${key}`, Accept: 'application/json' } });
    if (!res.ok) throw new Error(`rpf dev ${path}: HTTP ${res.status}`);
    return res.json();
}

/**
 * Sends JSON to the running dev server with the run key (the component stage's PUT /__rpf/stage/state).
 * @param s the dev session (session.json)
 * @param path the server path
 * @param method the HTTP method
 * @param body the JSON body
 */
export async function devSend(s: DevSessionInfo, path: string, method: string, body: unknown): Promise<any> {
    const key = new URL(s.enterUrl).searchParams.get('k') || '';
    const res = await fetch(s.url + path, {
        method,
        headers: { Cookie: `rpf_run=${key}`, Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    if (!res.ok) throw new Error(`rpf dev ${path}: ${(json && json.error) || `HTTP ${res.status}`}`);
    return json;
}

/* ---------------- Browser ---------------- */

/** Candidate browser executables per platform (RPF_CHROME wins). */
function browserCandidates(): string[] {
    const env = process.env.RPF_CHROME ? [process.env.RPF_CHROME] : [];
    if (process.platform === 'win32') {
        const roots = [process.env['PROGRAMFILES'], process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(
            Boolean
        ) as string[];
        const rel = [
            'Google\\Chrome\\Application\\chrome.exe',
            'Microsoft\\Edge\\Application\\msedge.exe',
            'Chromium\\Application\\chrome.exe',
        ];
        return env.concat(roots.flatMap((r) => rel.map((p) => join(r, p))));
    }
    if (process.platform === 'darwin')
        return env.concat([
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Chromium.app/Contents/MacOS/Chromium',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        ]);
    return env.concat([
        '/usr/bin/google-chrome',
        '/usr/bin/google-chrome-stable',
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
        '/snap/bin/chromium',
        '/usr/bin/microsoft-edge',
    ]);
}

/** The first installed browser, or a clear error naming RPF_CHROME. */
export function findBrowser(): string {
    for (const c of browserCandidates()) if (c && existsSync(c)) return c;
    throw new Error('No Chrome, Edge or Chromium found for rpf preview: install one or set RPF_CHROME to its path');
}

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };

/** How long a protocol call may wait for its reply by default (ms). */
export const CDP_TIMEOUT_MS = 30_000;

/** Calls that can legitimately take longer than the default (a slow page load, a large full-page capture). */
const SLOW_METHODS: Record<string, number> = {
    'Page.navigate': 60_000,
    'Page.captureScreenshot': 60_000,
    'Accessibility.getFullAXTree': 60_000,
};

/** The start of the error a call that got no reply in time rejects with (DevPage.waitIdle looks for it). */
export const BLOCKED_PREFIX = 'The page is blocked or not answering';

/** A minimal DevTools protocol client over one browser WebSocket (flat sessions). */
class Cdp {
    private seq = 0;
    private pending = new Map<number, Pending>();
    private listeners = new Set<(m: any) => void>();
    constructor(private ws: WebSocket) {
        ws.addEventListener('message', (ev: MessageEvent) => {
            const m = JSON.parse(String(ev.data));
            if (m.id) {
                // A reply. One that comes after its call timed out has no taker and is dropped.
                const p = this.pending.get(m.id);
                if (!p) return;
                this.pending.delete(m.id);
                if (m.error) p.reject(new Error(`${m.error.message} (${m.error.code})`));
                else p.resolve(m.result);
            } else for (const l of this.listeners) l(m);
        });
        ws.addEventListener('close', () => {
            for (const p of this.pending.values()) p.reject(new Error('browser connection closed'));
            this.pending.clear();
        });
    }

    /**
     * One protocol call; sessionId targets a page. Every call has a deadline: a page held by an open dialog or an
     * endless script never answers, and without one every later call would queue behind it forever.
     * @param method the protocol method
     * @param params its parameters
     * @param sessionId the page session (none: the browser)
     * @param timeoutMs the reply deadline (default 30 s; 60 s for navigation, screenshots and the AX tree; 0 = none)
     * @returns the call's result
     */
    send(method: string, params: Record<string, unknown> = {}, sessionId?: string, timeoutMs?: number): Promise<any> {
        const id = ++this.seq;
        const ms = timeoutMs ?? SLOW_METHODS[method] ?? CDP_TIMEOUT_MS;
        return new Promise((resolve, reject) => {
            const timer =
                ms > 0
                    ? setTimeout(() => {
                          if (!this.pending.delete(id)) return;
                          reject(
                              new Error(
                                  `${BLOCKED_PREFIX}: ${method} got no reply in ${Math.round(ms / 100) / 10} s (an ` +
                                      'endless script, a hung navigation or an unanswered dialog). dev_inspect include ' +
                                      'console shows the page log; dev_open loads the page again.'
                              )
                          );
                      }, ms)
                    : null;
            this.pending.set(id, {
                resolve: (v) => {
                    if (timer) clearTimeout(timer);
                    resolve(v);
                },
                reject: (e) => {
                    if (timer) clearTimeout(timer);
                    reject(e);
                },
            });
            this.ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
        });
    }

    /** Resolves with the first event matching the predicate (or rejects after ms). */
    waitFor(pred: (m: any) => boolean, ms: number): Promise<any> {
        return new Promise((resolve, reject) => {
            const t = setTimeout(() => {
                this.listeners.delete(l);
                reject(new Error('timed out waiting for the browser'));
            }, ms);
            const l = (m: any) => {
                if (!pred(m)) return;
                clearTimeout(t);
                this.listeners.delete(l);
                resolve(m);
            };
            this.listeners.add(l);
        });
    }

    /** Subscribes to every event; returns the unsubscribe. */
    on(l: (m: any) => void): () => void {
        this.listeners.add(l);
        return () => this.listeners.delete(l);
    }

    /** Closes the WebSocket (pending calls reject). */
    close(): void {
        try {
            this.ws.close();
        } catch {
            // Already closed.
        }
    }
}

/* ---------------- The controlled browser ---------------- */

export interface BrowserOptions {
    /** No window (CI, scripts). Default: a visible window the user can watch. */
    headless?: boolean;
    /** Attach to a browser that already runs with remote debugging (e.g. http://127.0.0.1:9222) instead of launching one. */
    attach?: string;
    /** Profile folder of a launched browser (default .forge/dev/agent-browser of the workspace). */
    profileDir?: string;
    /**
     * Which page of the workspace's browser (default ''): parallel agents each drive their own page in the one
     * browser (.plans/forge-portal-builder.md §8.3), the coordinator's "own tab" rule. Pages are kept per key.
     */
    pageKey?: string;
}

/** A connected browser: rpf's own (launched) or an attached one (never closed by rpf). */
export interface AgentBrowser {
    cdp: Cdp;
    launched: boolean;
    close(): Promise<void>;
}

/**
 * Waits until a child process has exited.
 * @param p the process
 * @param ms the longest wait
 * @returns true when it exited in time
 */
function exited(p: ChildProcess, ms: number): Promise<boolean> {
    if (p.exitCode !== null || p.signalCode !== null) return Promise.resolve(true);
    return new Promise((done) => {
        const t = setTimeout(() => done(false), ms);
        p.once('exit', () => {
            clearTimeout(t);
            done(true);
        });
    });
}

/**
 * Launches rpf's own browser (its profile folder, a visible window unless headless) or attaches to a running one.
 * @param o launch / attach options
 */
export async function openBrowser(o: BrowserOptions & { profileDir: string }): Promise<AgentBrowser> {
    let wsUrl = '';
    let proc: ChildProcess | null = null;
    if (o.attach) {
        const v: any = await (await fetch(o.attach.replace(/\/$/, '') + '/json/version')).json();
        wsUrl = v.webSocketDebuggerUrl;
    } else {
        mkdirSync(o.profileDir, { recursive: true });
        const portFile = join(o.profileDir, 'DevToolsActivePort');
        const args = [
            '--remote-debugging-port=0',
            `--user-data-dir=${o.profileDir}`,
            '--no-first-run',
            '--no-default-browser-check',
            '--disable-extensions',
            'about:blank',
        ];
        if (o.headless) args.unshift('--headless=new', '--hide-scrollbars');
        // Chrome writes the port it picked into the profile folder. A Chrome that exits at once usually found the
        // profile still locked by the previous one (closing, or killed a moment ago): it hands over and quits. Wait
        // and launch again until the overall deadline instead of failing on the first try.
        const end = Date.now() + 20000;
        let port = '';
        while (!port && Date.now() < end) {
            rmSync(portFile, { force: true });
            // visible-window: a browser; --headless decides whether it shows.
            const p = spawn(findBrowser(), args, { stdio: 'ignore' });
            proc = p;
            while (!port && Date.now() < end) {
                await new Promise((r) => setTimeout(r, 100));
                try {
                    if (existsSync(portFile)) port = readFileSync(portFile, 'utf8').split(/\r?\n/)[0].trim();
                } catch {
                    // Windows: Chrome still holds the file it is writing (EBUSY); read it on the next round.
                }
                if (p.exitCode !== null) break;
            }
            if (!port && p.exitCode !== null) await new Promise((r) => setTimeout(r, 500));
        }
        if (!port || !proc) {
            if (proc) proc.kill();
            throw new Error('The browser did not start (no DevTools port)');
        }
        const v: any = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
        wsUrl = v.webSocketDebuggerUrl;
    }
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
        ws.addEventListener('open', () => resolve(), { once: true });
        ws.addEventListener('error', () => reject(new Error('could not connect to the browser')), { once: true });
    });
    const cdp = new Cdp(ws);
    const launched = !o.attach;
    return {
        cdp,
        launched,
        async close() {
            if (launched) await cdp.send('Browser.close').catch(() => {});
            cdp.close();
            // Wait for the process to be gone (killed after 2 s), so the profile is free for the next launch, from
            // this process or the next command.
            if (proc) {
                const p = proc;
                if (!(await exited(p, 2000))) {
                    p.kill();
                    await exited(p, 3000);
                }
            }
        },
    };
}

/** Options of DevPage.open (a route of the dev server). */
export interface OpenOptions {
    /**
     * Portal-relative route ('' = home), as in the site URL (`orders/42`), or a site path starting with '/'. A
     * `?name=value` suffix is split off into params.
     */
    route?: string;
    /**
     * URL params of the page (table, sysId, view, query, any page param): dash-cased into the site URL's one
     * `/params/` segment (`sysId` / `sys_id` → `sys-id`), values encoded.
     */
    params?: Record<string, unknown>;
    width?: number;
    height?: number;
    /** Force the mode on the portal's host element (never the stored preference). */
    theme?: 'light' | 'dark';
    /** Allow writes from this page (default false: read-only). */
    write?: boolean;
    /** Most time to wait for idle after load (default 20 s). */
    timeoutMs?: number;
}

/** What an agent sees of the page: location, idle state, problems, console, server calls, record watch. */
export interface PageReport {
    url: string;
    title: string;
    idle: boolean;
    readOnly: boolean;
    problems: unknown[];
    console: unknown[];
    serverLog: unknown[];
    amb: unknown;
}

/** One element DevPage.locate found, with whether a user could see it. */
export interface LocatedElement {
    /** Tag and the first classes, e.g. `p.text-muted-foreground`. */
    element: string;
    /** Its text, trimmed to 160 characters. */
    text: string;
    /** Rendered, non-empty, not transparent, not clipped away and at least partly inside the viewport. */
    visible: boolean;
    /** Viewport rectangle, rounded (x, y, width, height). */
    rect: { x: number; y: number; width: number; height: number };
    /** Why it can't be seen, and the element responsible (itself or an ancestor across shadow roots). */
    hiddenBy?: { element: string; reason: string };
}

/**
 * Finds elements by `text=<text>` (the smallest elements whose text contains it, hidden ones included) or a CSS
 * selector, across open shadow roots, and reports each one's visibility: the text being in the DOM is not proof a
 * user can see it (a `display: none` banner still has its text). Expression body evaluated in the page.
 */
const LOCATE = `
(sel, max) => {
    const all = [];
    const walk = (root) => { for (const el of root.querySelectorAll('*')) { all.push(el); if (el.shadowRoot) walk(el.shadowRoot); } };
    walk(document);
    const describe = (el) => el.tagName.toLowerCase() + [...el.classList].slice(0, 3).map((c) => '.' + c).join('');
    // Parent across shadow boundaries (a shadow root's host) and slots.
    const up = (el) => el.assignedSlot || el.parentElement || (el.parentNode && el.parentNode.host) || null;
    let hits;
    if (sel.startsWith('text=')) {
        const t = sel.slice(5).trim().toLowerCase();
        const has = all.filter((el) => (el.textContent || '').toLowerCase().includes(t) && !['SCRIPT', 'STYLE', 'TEMPLATE'].includes(el.tagName));
        hits = has.filter((el) => !has.some((o) => o !== el && el.contains(o)));
    } else hits = all.filter((el) => el.matches && el.matches(sel));
    const vw = innerWidth, vh = innerHeight;
    return hits.slice(0, max).map((el) => {
        const r = el.getBoundingClientRect();
        let hiddenBy = null;
        for (let n = el; n && n.nodeType === 1 && !hiddenBy; n = up(n)) {
            const s = getComputedStyle(n);
            if (s.display === 'none') hiddenBy = { element: describe(n), reason: 'display: none' };
            else if (s.visibility === 'hidden' || s.visibility === 'collapse') hiddenBy = { element: describe(n), reason: 'visibility: ' + s.visibility };
            else if (Number(s.opacity) === 0) hiddenBy = { element: describe(n), reason: 'opacity: 0' };
            else if (s.contentVisibility === 'hidden') hiddenBy = { element: describe(n), reason: 'content-visibility: hidden' };
            else if (n !== el && /hidden|clip/.test(s.overflow)) {
                const p = n.getBoundingClientRect();
                if (p.width === 0 || p.height === 0 || r.right <= p.left || r.left >= p.right || r.bottom <= p.top || r.top >= p.bottom)
                    hiddenBy = { element: describe(n), reason: 'clipped by overflow' };
            }
        }
        if (!hiddenBy && (r.width === 0 || r.height === 0)) hiddenBy = { element: describe(el), reason: 'zero size' };
        if (!hiddenBy && (r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh)) hiddenBy = { element: describe(el), reason: 'outside the viewport (scroll to it)' };
        return {
            element: describe(el),
            text: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 160),
            visible: !hiddenBy,
            rect: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
            ...(hiddenBy ? { hiddenBy } : {}),
        };
    });
}`;

/** Ring buffer push. */
function keep<T>(list: T[], v: T, max = 300): void {
    list.push(v);
    if (list.length > max) list.splice(0, list.length - max);
}

/**
 * One controlled page of a dev server: navigate, act (click, type, press, hover, scroll, select), evaluate, read
 * the accessibility tree, screenshots, console and network logs. The page enters read-only unless `write`.
 */
export class DevPage {
    private sessionId = '';
    private targetId = '';
    private network: { at: number; method: string; url: string; status?: number; ms?: number; failed?: string }[] = [];
    private consoleLog: { at: number; level: string; text: string }[] = [];
    private requests = new Map<string, { at: number; method: string; url: string }>();
    /** When the main frame started a cross-document navigation that hasn't loaded yet (0 = none). */
    private navigatingSince = 0;
    /** Counts main-frame navigations, so an answer that straddles one is recognized as the old page's. */
    private navSeq = 0;
    /** navSeq when waitIdle last found the page idle (a screenshot after a later navigation waits for idle first). */
    private idleSeq = 0;
    readOnly = true;
    /** Ref snapshots: the page's `@eN` map and delta baselines (snapshot.ts). */
    readonly snapState = new SnapshotState();
    /** Out-of-process iframes attached to this page: frame (target) id → their flat session id. */
    private frameSessions = new Map<string, string>();

    constructor(
        private browser: AgentBrowser,
        private session: DevSessionInfo
    ) {}

    /**
     * One protocol call on this page.
     * @param method the protocol method
     * @param params its parameters
     * @param timeoutMs the reply deadline (default: Cdp.send's)
     */
    private call(method: string, params: Record<string, unknown> = {}, timeoutMs?: number): Promise<any> {
        return this.browser.cdp.send(method, params, this.sessionId, timeoutMs);
    }

    /**
     * One protocol call on this page, or on one of its out-of-process iframes (snapshot refs and resolved targets
     * carry that session).
     * @param method the protocol method
     * @param params its parameters
     * @param session an out-of-process frame's session id (default: the page's), or `{ sessionId, timeoutMs }`
     * @param timeoutMs the reply deadline (default: Cdp.send's)
     * @returns the call's result
     */
    send(
        method: string,
        params: Record<string, unknown> = {},
        session?: string | { sessionId?: string; timeoutMs?: number },
        timeoutMs?: number
    ): Promise<any> {
        const o = typeof session === 'object' && session ? session : { sessionId: session, timeoutMs };
        return this.browser.cdp.send(method, params, o.sessionId || this.sessionId, o.timeoutMs);
    }

    /**
     * The session of an out-of-process iframe of this page (attached automatically).
     * @param frameId the frame's id (its target id)
     * @returns the session id, or undefined when that frame isn't attached
     */
    frameSession(frameId: string): string | undefined {
        return this.frameSessions.get(frameId);
    }

    /**
     * Keeps the map of out-of-process iframes (cross-site frames run in their own renderer, with their own session):
     * auto-attached on the page and, for frames inside them, on each frame's session.
     * @param m a protocol event
     */
    private trackFrames(m: any): void {
        if (m.method === 'Target.attachedToTarget') {
            const from = m.sessionId;
            const ours = from === this.sessionId || [...this.frameSessions.values()].includes(from);
            const info = m.params?.targetInfo;
            if (!ours || !info || info.type !== 'iframe') return;
            const sid = String(m.params.sessionId);
            this.frameSessions.set(String(info.targetId), sid);
            this.browser.cdp
                .send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sid)
                .catch(() => {});
        } else if (m.method === 'Target.detachedFromTarget') {
            const sid = m.params?.sessionId;
            for (const [k, v] of this.frameSessions) if (v === sid) this.frameSessions.delete(k);
        }
    }

    /**
     * A ref snapshot of the page (snapshot.ts): the accessibility tree of every frame as compact lines with `@eN`
     * refs and hints; scoped, filtered, cut to a budget, or as a delta, as the options say.
     * @param o what to show
     * @returns the snapshot
     */
    snapshot(o: SnapshotOptions = {}): Promise<SnapshotResult> {
        return takeSnapshot(this, o);
    }

    /** Sets the baseline an act's observation compares with (right before the act). */
    observeBaseline(): Promise<void> {
        return observeBaseline(this);
    }

    /**
     * What changed since observeBaseline, one line per change ('unchanged' when nothing did).
     * @returns the observation
     */
    observe(): Promise<'unchanged' | string[]> {
        return observeChanges(this);
    }

    /** A cross-document navigation of the main frame is under way (stale after 30 s: it hung or was cancelled). */
    get navigating(): boolean {
        return this.navigatingSince > 0 && Date.now() - this.navigatingSince < 30_000;
    }

    /**
     * Answers a JavaScript dialog the page opened, so it never holds the page: while a dialog is open the page
     * answers no protocol call at all. beforeunload (a guard's "Leave site?") and alert are accepted, so the
     * navigation goes on; confirm and prompt are dismissed (Cancel), so an agent never agrees to something by
     * accident (a delete confirmation). Each one is written to the page log that dev_inspect shows.
     * @param p the Page.javascriptDialogOpening params
     */
    private answerDialog(p: any): void {
        const accept = p.type === 'beforeunload' || p.type === 'alert';
        keep(this.consoleLog, {
            at: Date.now(),
            level: 'dialog',
            text: `${p.type} dialog${p.message ? ` "${String(p.message).slice(0, 500)}"` : ''} ${
                accept ? 'accepted' : 'dismissed (Cancel)'
            } by rpf${p.type === 'beforeunload' ? ': the page is left' : ''}`,
        });
        this.call('Page.handleJavaScriptDialog', { accept }, 5000).catch(() => {});
    }

    /**
     * Tracks main-frame navigations from page events (waitIdle must not report the old page idle while a new one
     * is on its way).
     * @param method the event
     * @param p its params
     */
    private trackNavigation(method: string, p: any): void {
        const main = (p.frameId || (p.frame && p.frame.id)) === this.targetId;
        if (method === 'Page.frameRequestedNavigation' && main) {
            this.navigatingSince = Date.now();
            this.navSeq++;
        } else if (
            method === 'Page.frameStartedNavigating' &&
            main &&
            !/samedocument/i.test(String(p.navigationType || ''))
        ) {
            if (!this.navigatingSince) this.navSeq++;
            this.navigatingSince = Date.now();
        } else if (method === 'Page.loadEventFired' || (method === 'Page.frameStoppedLoading' && main))
            this.navigatingSince = 0;
    }

    /** Creates the page (a new window in an attached browser) and starts the logs. */
    async init(width = 1440, height = 900): Promise<void> {
        const { cdp } = this.browser;
        const t = await cdp.send('Target.createTarget', { url: 'about:blank', newWindow: true });
        this.targetId = t.targetId;
        const a = await cdp.send('Target.attachToTarget', { targetId: this.targetId, flatten: true });
        this.sessionId = a.sessionId;
        cdp.on((m) => {
            if (m.method === 'Target.attachedToTarget' || m.method === 'Target.detachedFromTarget') this.trackFrames(m);
        });
        cdp.on((m) => {
            if (m.sessionId !== this.sessionId) return;
            const p = m.params || {};
            if (m.method === 'Page.javascriptDialogOpening') return this.answerDialog(p);
            if (m.method.startsWith('Page.')) return this.trackNavigation(m.method, p);
            if (m.method === 'Network.requestWillBeSent')
                this.requests.set(p.requestId, { at: Date.now(), method: p.request.method, url: p.request.url });
            else if (m.method === 'Network.responseReceived') {
                const r = this.requests.get(p.requestId);
                if (r) {
                    keep(this.network, { ...r, status: p.response.status, ms: Date.now() - r.at });
                    this.requests.delete(p.requestId);
                }
            } else if (m.method === 'Network.loadingFailed') {
                const r = this.requests.get(p.requestId);
                if (r) keep(this.network, { ...r, failed: p.errorText, ms: Date.now() - r.at });
                this.requests.delete(p.requestId);
            } else if (m.method === 'Runtime.consoleAPICalled')
                keep(this.consoleLog, {
                    at: Date.now(),
                    level: p.type,
                    text: (p.args || [])
                        .map((x: any) => (x.value !== undefined ? String(x.value) : x.description || ''))
                        .join(' ')
                        .slice(0, 2000),
                });
            else if (m.method === 'Runtime.exceptionThrown')
                keep(this.consoleLog, {
                    at: Date.now(),
                    level: 'exception',
                    text: String(
                        (p.exceptionDetails &&
                            (p.exceptionDetails.exception?.description || p.exceptionDetails.text)) ||
                            ''
                    ).slice(0, 2000),
                });
        });
        await this.call('Page.enable');
        await this.call('Runtime.enable');
        await this.call('Network.enable');
        // Out-of-process iframes get their own sessions (ref snapshots read their trees; targets resolve in them).
        await this.call('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
        await this.resize(width, height);
    }

    /** Sets the viewport size. */
    async resize(width: number, height: number): Promise<void> {
        await this.call('Emulation.setDeviceMetricsOverride', {
            width,
            height,
            deviceScaleFactor: 1,
            mobile: width < 640,
        });
    }

    /**
     * Evaluates an expression in the page (promises awaited) and returns its JSON value.
     * @param expression the expression
     * @param timeoutMs the reply deadline (default 30 s)
     */
    async evaluate(expression: string, timeoutMs?: number): Promise<any> {
        let r: any;
        try {
            r = await this.call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, timeoutMs);
        } catch (e: any) {
            // The document the expression ran in went away under it (a navigation): say so plainly.
            if (/Execution context was destroyed|Inspected target navigated|Cannot find context/i.test(e?.message))
                throw new Error(
                    'The page navigated while the expression ran (its document is gone); the new page is loading: ' +
                        'dev_wait_idle, then look again'
                );
            throw e;
        }
        if (r.exceptionDetails)
            throw new Error(
                (r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text
            );
        return r.result.value;
    }

    /**
     * Opens a route through the enter link (sets the run cookie and the read-only cookie), then waits for idle.
     * @param o the route, its params, the viewport and mode
     * @returns the page report
     */
    async open(o: OpenOptions = {}): Promise<PageReport> {
        if (o.width || o.height) await this.resize(o.width || 1440, o.height || 900);
        this.readOnly = !o.write;
        const to = devRouteUrl(this.session.slug, o.route || '', o.params);
        const url = `${this.session.enterUrl}&to=${encodeURIComponent(to)}${o.write ? '' : '&mode=readonly'}`;
        const loaded = this.browser.cdp.waitFor(
            (m) => m.sessionId === this.sessionId && m.method === 'Page.loadEventFired',
            45000
        );
        // A failed navigation never fires the load event: don't leave that wait rejecting unobserved.
        loaded.catch(() => {});
        const nav = await this.call('Page.navigate', { url });
        if (nav && nav.errorText) throw new Error(`Could not open ${to}: ${nav.errorText}`);
        await loaded;
        await this.waitIdle(o.timeoutMs || 20000);
        if (o.theme) await this.setTheme(o.theme);
        return this.report();
    }

    /** Forces light / dark on the portal's host element (the sheets key off :host(.dark)). */
    async setTheme(theme: 'light' | 'dark'): Promise<void> {
        await this.evaluate(
            `(() => { const h = document.querySelector('rp-dev-portal'); if (h) { h.classList.toggle('dark', ${theme === 'dark'}); h.style.colorScheme = '${theme}'; } })()`
        );
    }

    /**
     * Waits until nothing is in flight for `quietMs` (the dev host's own request counter; AMB's long poll excluded).
     * Never idle while a navigation of the main frame is under way, and an answer that straddles one (the old
     * page's) doesn't count. Each probe gets only the time that is left, so a blocked page can't hold this past
     * its timeout; when the page never answered at all, that is an error rather than `false`.
     * @param timeoutMs the most time to wait
     * @param quietMs how long nothing may have been in flight
     * @returns true when idle was reached
     */
    async waitIdle(timeoutMs = 20000, quietMs = 600): Promise<boolean> {
        const end = Date.now() + timeoutMs;
        let answered = false;
        let blocked: Error | null = null;
        while (Date.now() < end) {
            if (!this.navigating) {
                const seq = this.navSeq;
                const left = Math.max(250, end - Date.now());
                const idle = await this.evaluate(
                    `(() => { const a = window.__RPF_AGENT__; return !!(a && a.idle(${quietMs}).idle); })()`,
                    Math.min(left, 15000)
                ).then(
                    (v) => {
                        answered = true;
                        return v;
                    },
                    (e: any) => {
                        if (String(e?.message).startsWith(BLOCKED_PREFIX)) blocked = e;
                        else answered = true;
                        return false;
                    }
                );
                if (idle && seq === this.navSeq && !this.navigating) {
                    this.idleSeq = seq;
                    return true;
                }
            }
            await new Promise((r) => setTimeout(r, 150));
        }
        if (!answered && blocked) throw blocked;
        return false;
    }

    /** The page as an agent sees it. */
    async report(): Promise<PageReport> {
        const data = await this.evaluate(`(() => {
            const a = window.__RPF_AGENT__;
            return {
                url: location.href, title: document.title, idle: !!(a && a.idle(600).idle),
                problems: a ? a.problems() : [], console: a ? a.console() : [], serverLog: a ? a.serverLog() : [],
                amb: a ? a.amb() : null,
            };
        })()`);
        return { ...data, readOnly: this.readOnly };
    }

    /**
     * Elements matching `text=<text>` or a CSS selector, across open shadow roots (where the portal renders, so
     * `document.querySelector` misses it), each with whether a user could see it and, if not, why.
     * @param selector `text=<text>` or a CSS selector
     * @param max the most elements to return (default 10)
     * @returns the matches in document order
     */
    async locate(selector: string, max = 10): Promise<LocatedElement[]> {
        return (await this.evaluate(`(${LOCATE})(${JSON.stringify(selector)}, ${Math.max(1, Math.floor(max))})`)) || [];
    }

    /**
     * Emulates `prefers-color-scheme` for the page (ref_compare: the capture browser takes references that way, so
     * our page is shot the same way on top of the host's dark class).
     * @param mode light or dark
     */
    async colorScheme(mode: 'light' | 'dark'): Promise<void> {
        await this.call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: mode }] });
    }

    /**
     * The elements under viewport points, across open shadow roots (the innermost element at each point), as
     * ref_compare names what sits under its changed areas. Same shape as locate's results.
     * @param points viewport points
     * @returns one element per point (null where nothing is)
     */
    async elementsAt(points: { x: number; y: number }[]): Promise<(LocatedElement | null)[]> {
        return (
            (await this.evaluate(`((points) => {
                const describe = (el) => el.tagName.toLowerCase() + [...el.classList].slice(0, 3).map((c) => '.' + c).join('');
                return points.map((p) => {
                    let el = document.elementFromPoint(p.x, p.y);
                    // Into open shadow roots until the innermost element.
                    for (let i = 0; el && el.shadowRoot && i < 20; i++) {
                        const inner = el.shadowRoot.elementFromPoint(p.x, p.y);
                        if (!inner || inner === el) break;
                        el = inner;
                    }
                    if (!el) return null;
                    const r = el.getBoundingClientRect();
                    return {
                        element: describe(el),
                        text: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 160),
                        visible: true,
                        rect: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
                    };
                });
            })(${JSON.stringify(points)})`)) || []
        );
    }

    /**
     * Clicks an element with real mouse events at its click point, after the actionability checks (actionability.ts):
     * refuses hidden, disabled, off-screen, detached and covered targets with a coded ActionError at once. A
     * checkbox, radio, switch or toggle button reports its state afterwards.
     * @param target a selector, a ref (`@e12`) or a resolved target
     * @param o mouse button and click count
     * @returns the element, toggle state and warnings
     */
    async click(
        target: string | ResolvedTarget,
        o: { button?: 'left' | 'right'; clickCount?: number } = {}
    ): Promise<ActionResult> {
        return clickTarget(this, target, o);
    }

    /**
     * Hovers an element after the checks (visible, in view, not covered).
     * @param target a selector, a ref or a resolved target
     * @returns the element and warnings
     */
    async hover(target: string | ResolvedTarget): Promise<ActionResult> {
        return hoverTarget(this, target);
    }

    /**
     * Types text like a user: into `target` after clicking it (appended at the end), or into the focused element.
     * Refuses targets that can't take text (not_editable, read_only, disabled) and warns when the field ends up
     * holding something else (value_changed).
     * @param text the text
     * @param target the field, or none for the focused element
     * @returns the field, its value and warnings
     */
    async type(text: string, target?: string | ResolvedTarget): Promise<ActionResult> {
        return typeInto(this, text, target);
    }

    /**
     * Replaces a field's value (select all, then type; '' clears it), with type's checks and read-back.
     * @param target the field
     * @param text the new value
     * @returns the field, its value and warnings
     */
    async fill(target: string | ResolvedTarget, text: string): Promise<ActionResult> {
        return fillTarget(this, target, text);
    }

    /**
     * Sets a checkbox, radio or switch (or toggle button) to checked or unchecked; already there = no click.
     * @param target the control or its label
     * @param checked the wanted state (default true)
     * @returns the control, its state and warnings
     */
    async check(target: string | ResolvedTarget, checked = true): Promise<ActionResult> {
        return checkTarget(this, target, checked);
    }

    /** Presses a key: Enter, Tab, Escape, Backspace, ArrowDown…, or a character; modifiers as "Control+a". */
    async press(combo: string): Promise<void> {
        const parts = combo.split('+');
        const key = parts.pop() as string;
        const mods = { Alt: 1, Control: 2, Meta: 4, Shift: 8 } as Record<string, number>;
        const modifiers = parts.reduce((n, p) => n | (mods[p] || 0), 0);
        const named: Record<string, { code: string; keyCode: number; text?: string }> = {
            Enter: { code: 'Enter', keyCode: 13, text: '\r' },
            Tab: { code: 'Tab', keyCode: 9 },
            Escape: { code: 'Escape', keyCode: 27 },
            Backspace: { code: 'Backspace', keyCode: 8 },
            Delete: { code: 'Delete', keyCode: 46 },
            ArrowUp: { code: 'ArrowUp', keyCode: 38 },
            ArrowDown: { code: 'ArrowDown', keyCode: 40 },
            ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
            ArrowRight: { code: 'ArrowRight', keyCode: 39 },
            Home: { code: 'Home', keyCode: 36 },
            End: { code: 'End', keyCode: 35 },
            PageUp: { code: 'PageUp', keyCode: 33 },
            PageDown: { code: 'PageDown', keyCode: 34 },
            ' ': { code: 'Space', keyCode: 32, text: ' ' },
        };
        const k = named[key] || {
            code: key.length === 1 ? 'Key' + key.toUpperCase() : key,
            keyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0,
            text: key.length === 1 && !(modifiers & 7) ? key : undefined,
        };
        const base = { key, code: k.code, windowsVirtualKeyCode: k.keyCode, modifiers };
        await this.call('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', ...base, text: k.text });
        await this.call('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    }

    /**
     * Scrolls the page (or inside the element `target`, scrolled into view first) by dy / dx pixels with the mouse
     * wheel.
     * @param dy pixels down (negative = up)
     * @param dx pixels right
     * @param target the element to scroll inside (a selector, a ref or a resolved target)
     */
    async scroll(dy: number, dx = 0, target?: string | ResolvedTarget): Promise<void> {
        const at = target ? await scrollPoint(this, target) : { x: 400, y: 400 };
        await this.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX: dx, deltaY: dy });
    }

    /**
     * Picks an option of a native <select>, or of an ARIA combobox / listbox (opened with a real click, the option
     * clicked with the checks). Refuses with option_not_found (listing the options), ambiguous, disabled or
     * not_selectable; reads the selection back.
     * @param target the select, combobox or listbox (or its label)
     * @param value the option's value or label
     * @returns what the control shows and warnings
     */
    async select(target: string | ResolvedTarget, value: string): Promise<ActionResult> {
        return selectOption(this, target, value);
    }

    /**
     * Waits (up to `ms`) until no cross-document navigation of the main frame is under way.
     * @param ms the most time to wait
     */
    private async settleNavigation(ms: number): Promise<void> {
        const end = Date.now() + ms;
        while (this.navigating && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
    }

    /**
     * A PNG screenshot (base64) of the viewport, or the full page; the rpf dock is hidden in it. Taken after a
     * navigation under way has landed (a capture asked for while a new document commits never gets its frame, and
     * one taken just before shows the old page); a capture that a navigation overtook is taken once more.
     * @param o fullPage, withDock
     * @returns the PNG as base64
     */
    async screenshot(o: { fullPage?: boolean; withDock?: boolean } = {}): Promise<string> {
        let last: Error | null = null;
        for (let attempt = 0; attempt < 3; attempt++) {
            await this.settleNavigation(20000);
            // A page that navigated since it was last idle is loaded but may not be rendered yet (a blank shot).
            if (this.navSeq !== this.idleSeq) await this.waitIdle(15000).catch(() => false);
            const seq = this.navSeq;
            try {
                // A capture takes well under a second; one a navigation swallowed is taken again sooner this way.
                const data = await this.captureOnce(o, o.fullPage ? 30000 : 8000);
                // No navigation started while it was taken: it shows the page as it stands.
                if (seq === this.navSeq && !this.navigating) return data;
            } catch (e: any) {
                if (seq === this.navSeq && !/navigated/i.test(String(e?.message))) throw e;
                last = e;
            }
        }
        // The page kept navigating: one last capture of whatever is there.
        if (last) await this.settleNavigation(20000);
        return this.captureOnce(o);
    }

    /**
     * One capture, with the dock hidden around it unless withDock.
     * @param o fullPage, withDock
     * @param timeoutMs the capture's reply deadline (default 60 s)
     * @returns the PNG as base64
     */
    private async captureOnce(o: { fullPage?: boolean; withDock?: boolean }, timeoutMs?: number): Promise<string> {
        if (!o.withDock)
            await this.evaluate(
                `(() => { const r = document.querySelector('rp-dev-portal'); const d = r && r.shadowRoot && r.shadowRoot.querySelector('[data-rpf-overlay]'); if (d) d.style.visibility = 'hidden'; })()`
            );
        try {
            const r = await this.call(
                'Page.captureScreenshot',
                { format: 'png', captureBeyondViewport: !!o.fullPage },
                timeoutMs
            );
            return r.data;
        } finally {
            if (!o.withDock)
                await this.evaluate(
                    `(() => { const r = document.querySelector('rp-dev-portal'); const d = r && r.shadowRoot && r.shadowRoot.querySelector('[data-rpf-overlay]'); if (d) d.style.visibility = ''; })()`
                ).catch(() => {});
        }
    }

    /**
     * The accessibility tree, pruned to what matters for finding things: role, name, value, state, nested; ignored
     * and nameless generic nodes are folded into their children. At most `max` nodes.
     */
    async accessibility(max = 400): Promise<unknown[]> {
        const { nodes } = await this.call('Accessibility.getFullAXTree');
        const byId = new Map<string, any>(nodes.map((n: any) => [n.nodeId, n]));
        let count = 0;
        const build = (n: any): any[] => {
            if (!n || count >= max) return [];
            const kids = (n.childIds || []).flatMap((id: string) => build(byId.get(id)));
            const role = n.role && n.role.value;
            const name = n.name && n.name.value;
            if (n.ignored || ((role === 'generic' || role === 'none' || role === 'StaticText') && !name)) return kids;
            if (role === 'StaticText' || role === 'InlineTextBox') return name ? [{ text: name }] : [];
            count++;
            const out: any = { role, name: name || undefined };
            if (n.value && n.value.value !== undefined && n.value.value !== '') out.value = n.value.value;
            for (const p of n.properties || [])
                if (
                    ['focused', 'checked', 'expanded', 'selected', 'disabled', 'pressed'].includes(p.name) &&
                    p.value.value
                )
                    out[p.name] = p.value.value;
            if (kids.length) out.children = kids;
            return [out];
        };
        const root = nodes.find((n: any) => !n.parentId);
        return build(root);
    }

    /** Console messages and uncaught exceptions the page logged (CDP side), oldest first. */
    consoleMessages(): { at: number; level: string; text: string }[] {
        return this.consoleLog.slice();
    }

    /** Network requests (method, url, status, time), oldest first. */
    networkLog(): { at: number; method: string; url: string; status?: number; ms?: number; failed?: string }[] {
        return this.network.slice();
    }

    /** Closes the page. */
    async close(): Promise<void> {
        await this.browser.cdp.send('Target.closeTarget', { targetId: this.targetId }).catch(() => {});
    }
}

/** The agent browser profile folder of a workspace. */
export const agentProfileDir = (dir: string) => join(dir, FORGE_DIR, 'dev', 'agent-browser');

/**
 * Agent sessions per workspace, kept for a long-running host (the MCP server): one browser per workspace folder and
 * one page per page key in it (the parent's '' and one per parallel agent), opened on first use.
 */
const sessions = new Map<
    string,
    { browser: AgentBrowser; session: DevSessionInfo; pages: Map<string, Promise<DevPage>> }
>();

/**
 * The workspace's controlled page for a page key, creating the browser and page on first use (and again when the
 * dev server restarted with another URL or key, which closes every page of the old browser).
 * @param dir the workspace folder
 * @param o browser options (first use only) and the page key
 */
export async function agentPage(
    dir: string,
    o: BrowserOptions = {}
): Promise<{ page: DevPage; session: DevSessionInfo }> {
    const session = readDevSession(dir);
    if (!session) throw new Error(`No rpf dev server runs for ${dir}: start it with \`rpf dev\` in that workspace`);
    const key = String(o.pageKey || '').slice(0, 120);
    let cur = sessions.get(dir);
    if (cur && cur.session.enterUrl !== session.enterUrl) {
        for (const p of cur.pages.values()) await p.then((x) => x.close()).catch(() => {});
        await cur.browser.close().catch(() => {});
        sessions.delete(dir);
        cur = undefined;
    }
    if (!cur) {
        const browser = await openBrowser({ ...o, profileDir: o.profileDir || agentProfileDir(dir) });
        cur = { browser, session, pages: new Map() };
        sessions.set(dir, cur);
    }
    const pages = cur.pages;
    let page = pages.get(key);
    if (!page) {
        const p = new DevPage(cur.browser, session);
        const opening: Promise<DevPage> = p.init().then(() => p);
        page = opening;
        pages.set(key, opening);
        // A page that failed to open is opened again on the next call instead of being cached.
        opening.catch(() => pages.get(key) === opening && pages.delete(key));
    }
    return { page: await page, session };
}

/**
 * A page of the workspace's agent browser that is already open, without opening a browser or a page: tools that only
 * need a canvas (re-encoding an image for the model) borrow one when it's there.
 * @param dir the workspace folder
 * @returns the page, or null when this process has none open
 */
export async function openedAgentPage(dir: string): Promise<DevPage | null> {
    const cur = sessions.get(dir);
    if (!cur) return null;
    for (const p of cur.pages.values()) {
        const page = await p.catch(() => null);
        if (page) return page;
    }
    return null;
}

/**
 * The URL of the blank page that re-encodes images for the model. Forge's live view of the agent browser skips pages
 * with this URL, so the encoder never takes over the Agent tab.
 */
export const IMAGE_ENCODER_URL = 'about:blank#forge-image-encoder';

/** A page that only evaluates scripts (the image encoder's canvas). */
export interface EvaluatingPage {
    evaluate(expression: string, timeoutMs?: number): Promise<any>;
}

/** Blank encoder pages, per browser: the workspace's agent browser, or an attached one by endpoint. */
const encoderPages = new Map<string, Promise<EvaluatingPage>>();

/**
 * A page that can re-encode an image for the model (a canvas) without a dev server: an open page of the workspace's
 * agent browser when there is one, else a blank page (IMAGE_ENCODER_URL, opened once and reused) in a browser this
 * process can already reach: the workspace's agent browser, or the attached one (Forge's agent browser,
 * FORGE_DEV_ATTACH). It never launches a browser, so a plain `rpf mcp` without either gets null (the image goes as
 * PNG). B9 hr2: ref_view and ref_compare sent PNG until a dev_open had opened a page.
 * @param dir the workspace folder
 * @param attach the attached browser's DevTools endpoint, if any
 * @returns the page, or null
 */
export async function imageEncoderPage(dir: string, attach?: string): Promise<EvaluatingPage | null> {
    const open = await openedAgentPage(dir).catch(() => null);
    if (open) return open;
    const cur = sessions.get(dir);
    const key = cur ? `session:${dir}` : attach ? `attach:${attach}` : '';
    if (!key) return null;
    let made = encoderPages.get(key);
    if (!made) {
        const opening = (async (): Promise<EvaluatingPage> => {
            const browser = cur ? cur.browser : await openBrowser({ attach, profileDir: '' });
            const { cdp } = browser;
            const t = await cdp.send('Target.createTarget', { url: IMAGE_ENCODER_URL, background: true });
            const a = await cdp.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
            const sessionId = String(a.sessionId);
            return {
                async evaluate(expression: string, timeoutMs?: number) {
                    try {
                        const r = await cdp.send(
                            'Runtime.evaluate',
                            { expression, returnByValue: true, awaitPromise: true },
                            sessionId,
                            timeoutMs
                        );
                        if (r.exceptionDetails)
                            throw new Error(
                                (r.exceptionDetails.exception && r.exceptionDetails.exception.description) ||
                                    r.exceptionDetails.text
                            );
                        return r.result.value;
                    } catch (e) {
                        // The page or the browser went away (Forge restarted its browser): open a new one next time.
                        if (encoderPages.get(key) === opening) encoderPages.delete(key);
                        throw e;
                    }
                },
            };
        })();
        made = opening;
        encoderPages.set(key, opening);
        opening.catch(() => encoderPages.get(key) === opening && encoderPages.delete(key));
    }
    return made.catch(() => null);
}

/**
 * Closes one page key's page (a parallel agent finished); the browser and the other pages stay.
 * @param dir the workspace folder
 * @param pageKey the page key
 * @returns true when a page was open
 */
export async function closeAgentPage(dir: string, pageKey: string): Promise<boolean> {
    const cur = sessions.get(dir);
    const page = cur?.pages.get(pageKey);
    if (!cur || !page) return false;
    cur.pages.delete(pageKey);
    await page.then((x) => x.close()).catch(() => {});
    return true;
}

/**
 * The page keys open for a workspace (tests, diagnostics).
 * @param dir the workspace folder
 */
export function agentPageKeys(dir: string): string[] {
    return [...(sessions.get(dir)?.pages.keys() || [])];
}

/** Closes every agent browser this process opened (exit hook). */
export async function closeAgentBrowsers(): Promise<void> {
    for (const [dir, s] of sessions) {
        await s.browser.close().catch(() => {});
        sessions.delete(dir);
    }
}
