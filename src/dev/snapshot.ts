import type { DevPage } from './agent.ts';

/**
 * Ref snapshots of a dev page for agents: the accessibility tree as compact text lines with short `@eN` handles
 * (`- button "Save" [@e12]`), hints that tell unnamed or look-alike controls apart, line deltas against a per-page
 * baseline, and the one resolver every target string goes through (a ref, or a selector as before).
 *
 * The whole page is read: open shadow roots (they are part of the accessibility tree), same-process iframes and
 * out-of-process iframes (each frame's own tree, read in its own session), up to MAX_FRAME_DEPTH levels. There is no
 * node cap; a snapshot longer than its character budget is cut at a line with a note that says how to narrow it.
 *
 * Refs map to a node's backendDOMNodeId in one document (the frame's loader id). The same node keeps its ref across
 * snapshots while its document lives; numbers are never reused within a page. A ref whose document is gone is stale;
 * a ref whose node was replaced falls back to the one node with the same role and name in that frame, else is stale.
 */

/** How deep iframes inside iframes are read. */
export const MAX_FRAME_DEPTH = 4;

/** A snapshot's default character budget (fits Forge's 24k tool-result limit once JSON escapes its quotes and line breaks). */
export const DEFAULT_SNAPSHOT_CHARS = 16_000;

/** How many change lines an act's observation lists before it summarizes the rest. */
export const OBSERVE_MAX_LINES = 30;

/** Coded failures of target resolution: agents branch on `code`, people read `message`. */
export type TargetErrorCode = 'ref_unknown' | 'ref_stale' | 'not_found';

/** A target that can't be resolved, with a stable code (see TargetErrorCode). */
export class TargetError extends Error {
    readonly code: TargetErrorCode;

    /**
     * @param code the stable code
     * @param message what happened and what to do next
     */
    constructor(code: TargetErrorCode, message: string) {
        super(message);
        this.name = 'TargetError';
        this.code = code;
    }
}

/** An element a target string resolved to. */
export interface ResolvedTarget {
    /** The node in its renderer (per process: pair it with sessionId). */
    backendNodeId: number;
    /** A remote object of the element in its frame's main world (Runtime.callFunctionOn with sessionId). */
    objectId: string;
    /** The out-of-process iframe's session the node lives in; undefined = the page's own session. */
    sessionId?: string;
    /** The frame of the node, when known (always for refs). */
    frameId?: string;
    /** Its accessibility role and name, when known. */
    role?: string;
    name?: string;
    /** The ref (`e12`, without the @) when the target was one. */
    ref?: string;
}

/** What a snapshot shows. */
export interface SnapshotOptions {
    /** Only controls (buttons, links, fields, options, tabs…) and the frames and dialogs around them. */
    interactive?: boolean;
    /** Only the subtrees of every element this matches: a ref (`@e12`), a CSS selector, `text=` or `role=`. */
    selector?: string;
    /** The most nesting levels shown (deeper nodes are left out, with a note). */
    depth?: number;
    /** Leave out unnamed containers and repeated text, shorten long text. */
    compact?: boolean;
    /** When a modal dialog is open, show only it (default true; false = the whole page). */
    modal?: boolean;
    /** The character budget (default DEFAULT_SNAPSHOT_CHARS). */
    maxChars?: number;
    /** Return only what changed since the last snapshot with the same options (the first call sets the baseline). */
    delta?: boolean;
    /** Hints for unnamed and look-alike controls (default true). */
    hints?: boolean;
}

/** A snapshot as tools return it. */
export interface SnapshotResult {
    url: string;
    title: string;
    /** The lines (or, for a delta, the changed lines; empty when unchanged). */
    text: string;
    /** Lines in the full snapshot (before any cut). */
    lines: number;
    /** Refs in the full snapshot. */
    refs: number;
    /** Iframes read (all levels). */
    frames: number;
    /** The text was cut at the character budget. */
    cut?: boolean;
    /** Only the open modal dialog is shown. */
    modal?: boolean;
    /** delta calls: 'baseline' (first call: the full snapshot), 'unchanged' or 'changed'. */
    delta?: 'baseline' | 'unchanged' | 'changed';
    /** delta calls: how many lines were added, removed or changed. */
    changes?: number;
}

/** A ref's record: where its node lives and what it was. */
interface RefRecord {
    ref: string;
    backendNodeId: number;
    /** '' = the page's own session. */
    session: string;
    frameId: string;
    loaderId: string;
    role: string;
    name: string;
}

/** A snapshot baseline for deltas. */
interface Baseline {
    lines: string[];
    /** The main frame's loader id when it was taken (a different one means the page navigated). */
    loaderId: string;
}

/** Per-page snapshot state: the ref map and the delta baselines. DevPage keeps one. */
export class SnapshotState {
    private next = 1;
    /** `${session}|${loaderId}|${backendNodeId}` → ref. */
    private byKey = new Map<string, string>();
    /** ref → record. */
    readonly refs = new Map<string, RefRecord>();
    /** Option signature → baseline. */
    readonly baselines = new Map<string, Baseline>();

    /**
     * The ref of a node, issuing a new one the first time the node is seen in its document.
     * @param r the node's place and identity
     * @returns the ref (without @)
     */
    refFor(r: Omit<RefRecord, 'ref'>): string {
        const key = `${r.session}|${r.loaderId}|${r.backendNodeId}`;
        let ref = this.byKey.get(key);
        if (!ref) {
            ref = `e${this.next++}`;
            this.byKey.set(key, ref);
        }
        // Role and name may change while the node lives (a toggle's label): keep the latest for the fallback.
        this.refs.set(ref, { ...r, ref });
        return ref;
    }

    /**
     * Points a ref at the node that replaced its old one (the role+name fallback).
     * @param rec the ref's record
     * @param backendNodeId the new node
     */
    move(rec: RefRecord, backendNodeId: number): void {
        this.byKey.delete(`${rec.session}|${rec.loaderId}|${rec.backendNodeId}`);
        rec.backendNodeId = backendNodeId;
        this.byKey.set(`${rec.session}|${rec.loaderId}|${backendNodeId}`, rec.ref);
    }
}

/** What snapshot code needs from a page: protocol calls (its own or a frame's session) and its state. */
export interface SnapshotHost {
    /**
     * One protocol call.
     * @param method the method
     * @param params its parameters
     * @param sessionId an out-of-process frame's session (default: the page's)
     * @param timeoutMs the reply deadline
     */
    send(method: string, params?: Record<string, unknown>, sessionId?: string, timeoutMs?: number): Promise<any>;
    /** The session of the out-of-process iframe with this frame (target) id, if attached. */
    frameSession(frameId: string): string | undefined;
    /** The page's ref map and baselines. */
    readonly snapState: SnapshotState;
}

/* ---------------- Reading the tree ---------------- */

/** Roles an agent acts on. */
const INTERACTIVE = new Set([
    'button',
    'link',
    'textbox',
    'searchbox',
    'checkbox',
    'radio',
    'combobox',
    'listbox',
    'option',
    'menuitem',
    'menuitemcheckbox',
    'menuitemradio',
    'tab',
    'switch',
    'slider',
    'spinbutton',
    'treeitem',
    'scrollbar',
    'textarea',
]);

/** Non-control roles that still get a ref (to scope to them, or to tell where something is). */
const LANDMARKS = new Set([
    'heading',
    'img',
    'image',
    'dialog',
    'alertdialog',
    'row',
    'table',
    'grid',
    'treegrid',
    'form',
    'navigation',
    'region',
    'main',
    'tabpanel',
    'article',
    'menu',
    'tablist',
    'iframe',
]);

/** Chrome's own role names, as agents know them; null = leave the node out. */
const ROLE_NAMES: Record<string, string | null> = {
    Iframe: 'iframe',
    IframePresentational: 'iframe',
    MenuListOption: 'option',
    MenuListPopup: 'listbox',
    LabelText: 'label',
    LineBreak: null,
    ListMarker: null,
    InlineTextBox: null,
};

/** Containers that say nothing without a name (folded by compact and interactive views). */
const STRUCTURAL = new Set([
    'generic',
    'none',
    'presentation',
    'group',
    'list',
    'listitem',
    'paragraph',
    'Section',
    'section',
    'LayoutTable',
    'LayoutTableRow',
    'LayoutTableCell',
    'Div',
    'Pre',
    'blockquote',
    'Abbr',
    'Canvas',
    'emphasis',
    'strong',
    'code',
    'time',
    'label',
    'figure',
    'contentinfo',
    'banner',
    'complementary',
]);

/** One node of the snapshot tree. */
interface SNode {
    /** el: an element line; text: a text run; fold: an ignored or nameless node (kept for scoping); frame: an iframe. */
    kind: 'el' | 'text' | 'fold' | 'frame';
    role: string;
    name: string;
    value?: string;
    states: string[];
    backend?: number;
    session: string;
    frameId: string;
    loaderId: string;
    ref?: string;
    interactive: boolean;
    modal?: boolean;
    hint?: string;
    note?: string;
    children: SNode[];
    parent?: SNode;
}

/**
 * Collapses whitespace, drops script text that leaked into a name (a clickable element without a label whose name
 * was computed from contents that include an inline script) and shortens long names.
 * @param raw the computed name
 * @param max the most characters kept
 * @returns the clean name ('' when none)
 */
export function cleanName(raw: unknown, max = 120): string {
    let s = String(raw ?? '')
        .replace(/\s+/g, ' ')
        .trim();
    if (!s) return '';
    if (looksLikeCode(s)) return '';
    if (s.length > max) s = s.slice(0, max - 1) + '…';
    return s;
}

/**
 * Text that reads like JavaScript or CSS rather than words (an inline script or style element's source).
 * @param s the text
 * @returns true when it is most likely code
 */
function looksLikeCode(s: string): boolean {
    if (s.length < 24) return false;
    const signals = [
        /=>/,
        /\bfunction\s*\(/,
        /[;{}]\s*(const|let|var|return|if)\b/,
        /\)\s*\{/,
        /[a-z-]+\s*:\s*[^;]+;\s*[a-z-]+\s*:/,
    ];
    const hits = signals.filter((r) => r.test(s)).length;
    const punct = (s.match(/[{}();=<>[\]]/g) || []).length / s.length;
    return hits >= 2 || (hits >= 1 && punct > 0.08);
}

/** Context of one snapshot run: caches per session, counts. */
interface ReadCtx {
    host: SnapshotHost;
    /** session → frameId → { loaderId, url }. */
    frames: Map<string, Map<string, { loaderId: string; url: string }>>;
    framesRead: number;
}

/**
 * The frames of one session (Page.getFrameTree flattened), cached for the run.
 * @param ctx the run
 * @param session the session ('' = the page)
 * @returns frame id → loader id and URL
 */
async function framesOf(ctx: ReadCtx, session: string): Promise<Map<string, { loaderId: string; url: string }>> {
    let m = ctx.frames.get(session);
    if (m) return m;
    m = await sessionFrames(ctx.host, session);
    ctx.frames.set(session, m);
    return m;
}

/**
 * The frames of one session, uncached.
 * @param host the page
 * @param session the session ('' = the page)
 * @returns frame id → loader id and URL (the first entry is the session's root frame)
 */
async function sessionFrames(
    host: SnapshotHost,
    session: string
): Promise<Map<string, { loaderId: string; url: string }>> {
    const m = new Map<string, { loaderId: string; url: string }>();
    const { frameTree } = await host.send('Page.getFrameTree', {}, session || undefined);
    const walk = (t: any) => {
        if (!t || !t.frame) return;
        m.set(t.frame.id, { loaderId: t.frame.loaderId, url: t.frame.url });
        for (const c of t.childFrames || []) walk(c);
    };
    walk(frameTree);
    return m;
}

/**
 * Reads one frame's accessibility tree into snapshot nodes. Iframes inside it are read too (their own trees, in
 * this session or an out-of-process frame's), up to MAX_FRAME_DEPTH.
 * @param ctx the run
 * @param session the session ('' = the page)
 * @param frameId the frame (undefined: the session's root frame)
 * @param level how many iframes deep this frame is (0 = the page)
 * @returns the frame's top-level nodes
 */
async function readFrame(ctx: ReadCtx, session: string, frameId: string | undefined, level: number): Promise<SNode[]> {
    const frames = await framesOf(ctx, session);
    const fid = frameId || [...frames.keys()][0] || '';
    const loaderId = frames.get(fid)?.loaderId || '';
    const { nodes } = await ctx.host.send(
        'Accessibility.getFullAXTree',
        frameId ? { frameId } : {},
        session || undefined,
        60_000
    );
    const byId = new Map<string, any>(nodes.map((n: any) => [n.nodeId, n]));
    const iframes: SNode[] = [];

    /**
     * One AX node and its subtree as snapshot nodes.
     * @param n the AX node
     * @returns zero or more nodes (folded ones keep their children)
     */
    const convert = (n: any): SNode[] => {
        if (!n) return [];
        const raw = String(n.role?.value || '');
        const known = ROLE_NAMES[raw];
        if (known === null) return [];
        const mapped: string = known ?? raw;
        const base = { session, frameId: fid, loaderId, states: [] as string[], interactive: false, children: [] };
        if (raw === 'StaticText') {
            const text = cleanName(n.name?.value, 400);
            return text ? [{ ...base, kind: 'text', role: 'text', name: text }] : [];
        }
        const kids = (n.childIds || []).flatMap((id: string) => convert(byId.get(id)));
        const name = cleanName(n.name?.value);
        const backend = typeof n.backendDOMNodeId === 'number' ? n.backendDOMNodeId : undefined;
        if (mapped === 'iframe') {
            const f: SNode = { ...base, kind: 'frame', role: 'iframe', name, backend, children: [] };
            iframes.push(f);
            return [f];
        }
        if (n.ignored || raw === 'RootWebArea' || ((mapped === 'generic' || mapped === 'none') && !name))
            return [{ ...base, kind: 'fold', role: mapped, name: '', backend, children: kids }];
        const node: SNode = { ...base, kind: 'el', role: mapped, name, backend, children: kids };
        const props: Record<string, any> = {};
        for (const p of n.properties || []) props[p.name] = p.value?.value;
        node.interactive = INTERACTIVE.has(mapped) || (props.focusable === true && !STRUCTURAL.has(mapped));
        const value = n.value?.value;
        if (value !== undefined && value !== '' && value !== name) node.value = cleanName(value, 100);
        const s = node.states;
        if (props.level !== undefined && mapped === 'heading') s.push(`level=${props.level}`);
        if (props.checked !== undefined)
            s.push(props.checked === 'true' ? 'checked' : props.checked === 'mixed' ? 'checked=mixed' : 'unchecked');
        if (props.pressed !== undefined && props.pressed !== 'false') s.push('pressed');
        if (props.expanded !== undefined) s.push(props.expanded ? 'expanded' : 'collapsed');
        if (props.selected === true) s.push('selected');
        if (props.disabled === true) s.push('disabled');
        if (props.readonly === true) s.push('readonly');
        if (props.required === true) s.push('required');
        if (props.invalid && props.invalid !== 'false') s.push('invalid');
        if (props.focused === true) s.push('focused');
        if (props.modal === true) {
            node.modal = true;
            s.push('modal');
        }
        return [node];
    };

    const root = nodes.find((n: any) => !n.parentId);
    const top = convert(root);

    // The iframes: each one's own tree (same session: a same-process frame; else its out-of-process session).
    await Promise.all(
        iframes.map(async (f) => {
            if (level + 1 > MAX_FRAME_DEPTH) {
                f.note = `nested deeper than ${MAX_FRAME_DEPTH} frames: not read`;
                return;
            }
            try {
                const d = await ctx.host.send('DOM.describeNode', { backendNodeId: f.backend }, session || undefined);
                const child = String(d?.node?.frameId || '');
                if (!child) {
                    f.note = 'no document';
                    return;
                }
                const src = (d.node.attributes || []).reduce(
                    (a: string, v: string, i: number, all: string[]) => (i % 2 === 0 && v === 'src' ? all[i + 1] : a),
                    ''
                );
                if (src) f.note = `src=${shortUrl(src)}`;
                if (frames.has(child)) {
                    ctx.framesRead++;
                    f.children = await readFrame(ctx, session, child, level + 1);
                    return;
                }
                const oop = ctx.host.frameSession(child);
                if (oop) {
                    ctx.framesRead++;
                    f.children = await readFrame(ctx, oop, undefined, level + 1);
                    return;
                }
                f.note = (f.note ? f.note + '; ' : '') + 'not loaded';
            } catch (e: any) {
                f.note = `could not be read: ${String(e?.message || e).slice(0, 120)}`;
            }
        })
    );
    return top;
}

/**
 * A URL without its origin when it has a path, shortened.
 * @param u the URL
 * @returns a short form
 */
function shortUrl(u: string): string {
    const s = u.length > 80 ? u.slice(0, 79) + '…' : u;
    return s.replace(/"/g, "'");
}

/**
 * Sets parent links, assigns refs, and returns every element node in document order.
 * @param state the page's ref map
 * @param roots the top-level nodes
 * @returns all nodes, flattened
 */
function link(state: SnapshotState, roots: SNode[]): SNode[] {
    const all: SNode[] = [];
    const walk = (n: SNode, parent?: SNode) => {
        n.parent = parent;
        all.push(n);
        if (
            (n.kind === 'el' && (n.interactive || LANDMARKS.has(n.role))) ||
            (n.kind === 'frame' && n.backend !== undefined)
        ) {
            if (n.backend !== undefined)
                n.ref = state.refFor({
                    backendNodeId: n.backend,
                    session: n.session,
                    frameId: n.frameId,
                    loaderId: n.loaderId,
                    role: n.role,
                    name: n.name,
                });
        }
        for (const c of n.children) walk(c, n);
    };
    for (const r of roots) walk(r);
    return all;
}

/* ---------------- Hints ---------------- */

/** Icon class prefixes worth naming (lucide-trash, fa-pen, bi-x, mdi-delete, icon-edit…). */
const ICON_CLASS = /^(lucide-|fa-|bi-|mdi-|ti-|ri-|ph-|icon-|glyphicon-|heroicon|tabler-|material-)/;

/** Generated ids that tell nothing apart (React, Radix, Headless UI, long numbers). */
const GENERATED_ID = /^(radix-|:r|react-|headlessui-|mui-|rc-|ember)|[0-9a-f]{8,}|\d{4,}|:/i;

/**
 * The text of a subtree for the "in:" hint: text runs and names of non-control nodes, controls left out.
 * @param n the subtree
 * @param skip a subtree left out (the control itself)
 * @param out words collected so far
 * @param max stop after this many characters
 */
function contextText(n: SNode, skip: SNode, out: string[], max: number): void {
    if (n === skip || out.join(' ').length >= max) return;
    if (n.kind === 'text') {
        out.push(n.name);
        return;
    }
    if (n.kind === 'el' && n.interactive) return;
    if (n.kind === 'el' && n.name && n.role !== 'row') {
        out.push(n.name);
        return;
    }
    for (const c of n.children) contextText(c, skip, out, max);
}

/**
 * The nearest ancestor's text (a table row's or a card's), without the control's own.
 * @param n the control
 * @returns up to 60 characters, or ''
 */
function contextOf(n: SNode): string {
    let child = n;
    for (let p = n.parent, i = 0; p && i < 8 && p.kind !== 'frame'; p = p.parent, i++) {
        const words: string[] = [];
        for (const c of p.children) if (c !== child) contextText(c, n, words, 60);
        const t = words.join(' ').replace(/\s+/g, ' ').trim();
        if (t) return t.length > 60 ? t.slice(0, 59) + '…' : t;
        child = p;
    }
    return '';
}

/**
 * Attributes of a described DOM node as a map.
 * @param node a DOM.describeNode node
 * @returns name → value
 */
function attrs(node: any): Record<string, string> {
    const out: Record<string, string> = {};
    const a: string[] = node?.attributes || [];
    for (let i = 0; i + 1 < a.length; i += 2) out[a[i]!] = a[i + 1]!;
    return out;
}

/**
 * Hint parts from a control's own DOM (and a few levels below it): icon class, image file, test id, name, id.
 * @param node the described node (with children)
 * @returns parts like `icon:lucide-trash`
 */
function domHints(node: any): string[] {
    const parts: string[] = [];
    const own = attrs(node);
    let icon = '';
    let img = '';
    const visit = (d: any, depth: number) => {
        if (!d || depth > 4) return;
        const a = attrs(d);
        if (!icon) {
            const cls = (a.class || '').split(/\s+/).find((c) => ICON_CLASS.test(c));
            if (cls) icon = cls;
            else if (a['data-icon']) icon = a['data-icon'];
            else if (d.localName === 'use') icon = (a.href || a['xlink:href'] || '').replace(/^.*#/, '');
        }
        if (!img && d.localName === 'img' && a.src) img = (a.src.split(/[?#]/)[0] || '').split('/').pop() || '';
        for (const c of d.children || []) visit(c, depth + 1);
    };
    visit(node, 0);
    if (icon) parts.push(`icon:${icon}`);
    if (img) parts.push(`img:${img.slice(0, 60)}`);
    const testid = own['data-testid'] || own['data-test-id'] || own['data-test'] || own['data-cy'] || own['data-qa'];
    if (testid) parts.push(`testid:${testid.slice(0, 60)}`);
    if (own.name) parts.push(`name:${own.name.slice(0, 60)}`);
    if (own.id && !GENERATED_ID.test(own.id)) parts.push(`id:${own.id.slice(0, 60)}`);
    return parts;
}

/**
 * Adds hints to controls without a name and to look-alikes (the same role and name more than once on the page):
 * their icon, image, test id, name or id, and the text of the row or card they sit in.
 * @param host the page
 * @param all every node of the snapshot
 */
async function addHints(host: SnapshotHost, all: SNode[]): Promise<void> {
    const controls = all.filter((n) => n.kind === 'el' && (n.interactive || n.role === 'img' || n.role === 'image'));
    const count = new Map<string, number>();
    for (const n of controls) count.set(`${n.role}|${n.name}`, (count.get(`${n.role}|${n.name}`) || 0) + 1);
    const need = controls.filter((n) => !n.name || (count.get(`${n.role}|${n.name}`) || 0) > 1);
    await Promise.all(
        need.map(async (n) => {
            const parts: string[] = [];
            if (n.backend !== undefined) {
                const d = await host
                    .send('DOM.describeNode', { backendNodeId: n.backend, depth: 4 }, n.session || undefined)
                    .catch(() => null);
                if (d?.node) parts.push(...domHints(d.node));
            }
            const ctx = contextOf(n);
            if (ctx) parts.push(`in:${ctx}`);
            if (parts.length) n.hint = parts.join('; ').replace(/"/g, "'");
        })
    );
}

/* ---------------- Scoping ---------------- */

/**
 * Every element a selector matches, across open shadow roots and same-origin iframes (the page's session), as an
 * expression body: `text=` (the smallest visible elements whose text contains it), `role=<role>[name=<name>]`, or
 * CSS. `first` stops at the first match (resolveTarget), with the same order and rules as DevPage's selectors.
 */
const FIND_ALL = `
(sel, first) => {
    const all = [];
    const walk = (root) => {
        for (const el of root.querySelectorAll('*')) {
            all.push(el);
            if (el.shadowRoot) walk(el.shadowRoot);
            if (el.tagName === 'IFRAME') { try { if (el.contentDocument) walk(el.contentDocument); } catch (e) {} }
        }
    };
    walk(document);
    const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    let hits;
    if (sel.startsWith('text=')) {
        const t = sel.slice(5).trim().toLowerCase();
        const has = all.filter((el) => !['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT'].includes(el.tagName) && visible(el) && (el.innerText || el.textContent || '').trim().toLowerCase().includes(t));
        hits = has.filter((el) => !has.some((o) => o !== el && el.contains(o)));
    } else {
        const m = /^role=([a-z]+)(?:\\[name=(.+)\\])?$/.exec(sel);
        if (m) {
            const implicit = { button: 'BUTTON', link: 'A', textbox: 'INPUT,TEXTAREA', checkbox: 'INPUT' };
            const name = m[2] ? m[2].replace(/^['"]|['"]$/g, '').toLowerCase() : null;
            hits = all.filter((el) => {
                const role = el.getAttribute('role') || (implicit[m[1]] && implicit[m[1]].split(',').includes(el.tagName) ? m[1] : '');
                if (role !== m[1] || !visible(el)) return false;
                if (!name) return true;
                const label = (el.getAttribute('aria-label') || el.innerText || el.value || '').trim().toLowerCase();
                return label.includes(name);
            });
        } else hits = all.filter((el) => el.matches && el.matches(sel));
    }
    return first ? hits[0] || null : hits;
}`;

/** A ref target: `@e12` (or `e12` with the @ left off, when it looks like one). */
const REF = /^@?(e\d+)$/;

/**
 * Whether a target string is a ref.
 * @param target the target
 * @returns the ref without @, or null
 */
export function parseRef(target: string): string | null {
    const m = REF.exec(String(target || '').trim());
    return m ? m[1]! : null;
}

/**
 * The backend node ids of every element a selector matches in the page's session.
 * @param host the page
 * @param selector the selector
 * @returns the ids, in document order
 */
async function selectorNodes(host: SnapshotHost, selector: string): Promise<number[]> {
    const r = await host.send('Runtime.evaluate', {
        expression: `(${FIND_ALL})(${JSON.stringify(selector)}, false)`,
        objectGroup: 'rpf-snapshot',
    });
    if (r.exceptionDetails)
        throw new TargetError(
            'not_found',
            `Bad selector ${selector}: ${r.exceptionDetails.exception?.description?.split('\n')[0] || r.exceptionDetails.text}`
        );
    const arr = r.result?.objectId;
    if (!arr) return [];
    try {
        const props = await host.send('Runtime.getProperties', { objectId: arr, ownProperties: true });
        const ids = await Promise.all(
            (props.result || [])
                .filter((p: any) => /^\d+$/.test(p.name) && p.value?.objectId)
                .map((p: any) =>
                    host.send('DOM.describeNode', { objectId: p.value.objectId }).then(
                        (d: any) => d?.node?.backendNodeId as number,
                        () => 0
                    )
                )
        );
        return ids.filter(Boolean);
    } finally {
        await host.send('Runtime.releaseObjectGroup', { objectGroup: 'rpf-snapshot' }).catch(() => {});
    }
}

/* ---------------- Rendering ---------------- */

/** Render settings of one snapshot. */
interface RenderOpts {
    interactive: boolean;
    compact: boolean;
    depth: number;
}

/**
 * The line of one node (without indentation).
 * @param n the node
 * @returns e.g. `- button "Save" [@e12] disabled hint="icon:lucide-save"`
 */
function lineOf(n: SNode): string {
    let s = `- ${n.role}`;
    if (n.name) s += ` "${n.name.replace(/"/g, "'")}"`;
    if (n.ref) s += ` [@${n.ref}]`;
    if (n.states.length) s += ' ' + n.states.join(' ');
    if (n.note) s += ` (${n.note})`;
    if (n.hint) s += ` hint="${n.hint}"`;
    if (n.value !== undefined) s += `: "${n.value.replace(/"/g, "'")}"`;
    return s;
}

/**
 * Whether a subtree has a control (the interactive view keeps frames and dialogs only around controls).
 * @param n the subtree
 * @returns true when a control is in it
 */
function hasControl(n: SNode): boolean {
    if (n.kind === 'el' && n.interactive) return true;
    return n.children.some(hasControl);
}

/**
 * Renders nodes as indented lines.
 * @param nodes the nodes
 * @param o the render settings
 * @param level the indentation level
 * @param parentName the enclosing element's name (text that repeats it is left out)
 * @param out the lines
 * @returns how many nodes were left out by the depth limit
 */
function render(nodes: SNode[], o: RenderOpts, level: number, parentName: string, out: string[]): number {
    let deeper = 0;
    let texts: string[] = [];
    const pad = '  '.repeat(level);
    const flush = () => {
        if (!texts.length) return;
        let t = texts.join(' ').replace(/\s+/g, ' ').trim();
        texts = [];
        if (!t) return;
        if (o.compact && t.length > 80) t = t.slice(0, 79) + '…';
        if (level >= o.depth) {
            deeper++;
            return;
        }
        out.push(`${pad}- text: ${t}`);
    };
    for (const n of nodes) {
        if (n.kind === 'text') {
            if (o.interactive) continue;
            const pn = parentName.toLowerCase();
            if (pn && pn.includes(n.name.toLowerCase())) continue;
            texts.push(n.name);
            continue;
        }
        flush();
        if (n.kind === 'fold') {
            deeper += render(n.children, o, level, parentName, out);
            continue;
        }
        let shown = true;
        if (o.interactive) {
            const context =
                n.kind === 'frame' || n.role === 'dialog' || n.role === 'alertdialog' ? hasControl(n) : false;
            shown = (n.kind === 'el' && n.interactive) || context;
        } else if (o.compact && n.kind === 'el' && !n.ref && !n.name && !n.value && STRUCTURAL.has(n.role))
            shown = false;
        if (!shown) {
            deeper += render(n.children, o, level, parentName, out);
            continue;
        }
        if (level >= o.depth) {
            deeper++;
            continue;
        }
        out.push(pad + lineOf(n));
        // A field's text run repeats its value; a control's repeats its name.
        deeper += render(n.children, o, level + 1, [n.name, n.value].filter(Boolean).join(' '), out);
    }
    flush();
    return deeper;
}

/* ---------------- Snapshots ---------------- */

/**
 * The page's location, title and main-frame loader id.
 * @param host the page
 * @returns url, title, loaderId
 */
async function pageInfo(host: SnapshotHost): Promise<{ url: string; title: string; loaderId: string }> {
    const [r, frames] = await Promise.all([
        host.send('Runtime.evaluate', {
            expression: '({ url: location.href, title: document.title })',
            returnByValue: true,
        }),
        sessionFrames(host, ''),
    ]);
    const v = r?.result?.value || {};
    return {
        url: String(v.url || ''),
        title: String(v.title || ''),
        loaderId: [...frames.values()][0]?.loaderId || '',
    };
}

/**
 * Reads the whole page (every frame) as snapshot nodes with refs.
 * @param host the page
 * @param hints add hints
 * @returns the roots, every node, and how many frames were read
 */
async function readPage(host: SnapshotHost, hints: boolean): Promise<{ roots: SNode[]; all: SNode[]; frames: number }> {
    const ctx: ReadCtx = { host, frames: new Map(), framesRead: 0 };
    const roots = await readFrame(ctx, '', undefined, 0);
    const all = link(host.snapState, roots);
    if (hints) await addHints(host, all);
    return { roots, all, frames: ctx.framesRead };
}

/**
 * The nodes of the snapshot's scope: every match of a selector or the ref's node (a match that is folded in the
 * tree, an ignored container, still scopes to what is inside it).
 * @param host the page
 * @param all every node
 * @param selector a ref or a selector
 * @returns the scope roots (outermost matches only)
 */
async function scopeNodes(host: SnapshotHost, all: SNode[], selector: string): Promise<SNode[]> {
    const keys = new Set<string>();
    const ref = parseRef(selector);
    if (ref) {
        const t = await resolveTarget(host, selector);
        keys.add(`${t.sessionId || ''}|${t.backendNodeId}`);
    } else for (const id of await selectorNodes(host, selector)) keys.add(`|${id}`);
    const hits = all.filter((n) => n.backend !== undefined && keys.has(`${n.session}|${n.backend}`));
    // Outermost only: a match inside another match is already in its subtree.
    const set = new Set(hits);
    return hits.filter((n) => {
        for (let p = n.parent; p; p = p.parent) if (set.has(p)) return false;
        return true;
    });
}

/**
 * The options that make one baseline (deltas compare snapshots taken with the same ones).
 * @param o the options
 * @returns a signature
 */
function signature(o: SnapshotOptions): string {
    return JSON.stringify([!!o.interactive, o.selector || '', o.depth || 0, !!o.compact, o.modal !== false]);
}

/**
 * Takes a snapshot of the page: the accessibility tree of every frame as lines with refs, scoped, filtered and cut
 * to the budget as asked. With delta, only what changed since the last snapshot with the same options.
 * @param host the page
 * @param o what to show
 * @returns the snapshot
 */
export async function takeSnapshot(host: SnapshotHost, o: SnapshotOptions = {}): Promise<SnapshotResult> {
    const info = await pageInfo(host);
    const { all, roots, frames } = await readPage(host, o.hints !== false);
    let show = roots;
    const notes: string[] = [];
    let modal = false;
    if (o.selector) {
        show = await scopeNodes(host, all, o.selector);
        if (!show.length) notes.push(`# nothing in the accessibility tree matches ${o.selector}`);
    } else if (o.modal !== false) {
        const dialogs = all.filter((n) => n.kind === 'el' && n.modal);
        if (dialogs.length) {
            show = dialogs;
            modal = true;
            notes.push('# a modal dialog is open: only it is shown (modal: false shows the whole page)');
        }
    }
    const lines: string[] = [];
    const depth = o.depth && o.depth > 0 ? o.depth : Infinity;
    const deeper = render(show, { interactive: !!o.interactive, compact: !!o.compact, depth }, 0, '', lines);
    if (deeper) notes.push(`# depth ${depth}: ${deeper} deeper node(s) left out`);
    const full = [...notes, ...lines];
    const refs = new Set<string>();
    for (const l of lines) {
        const m = /\[@(e\d+)\]/.exec(l);
        if (m) refs.add(m[1]!);
    }
    const base: SnapshotResult = {
        url: info.url,
        title: info.title,
        text: '',
        lines: full.length,
        refs: refs.size,
        frames,
        ...(modal ? { modal: true } : {}),
    };
    const budget = Math.max(1000, Math.min(o.maxChars || DEFAULT_SNAPSHOT_CHARS, 500_000));
    if (o.delta) {
        const sig = signature(o);
        const prev = host.snapState.baselines.get(sig);
        host.snapState.baselines.set(sig, { lines: full, loaderId: info.loaderId });
        if (prev) {
            if (prev.loaderId !== info.loaderId)
                return {
                    ...cutText(full, budget, base),
                    delta: 'changed',
                    changes: full.length,
                };
            const changes = diffLines(prev.lines, full);
            if (!changes.length) return { ...base, delta: 'unchanged', changes: 0 };
            return { ...cutText(changes, budget, base), delta: 'changed', changes: changes.length };
        }
        return { ...cutText(full, budget, base), delta: 'baseline' };
    }
    host.snapState.baselines.set(signature(o), { lines: full, loaderId: info.loaderId });
    return cutText(full, budget, base);
}

/**
 * Joins lines up to the budget, cutting at a line with a note on how to see the rest.
 * @param lines the lines
 * @param budget the most characters
 * @param base the result to fill
 * @returns the result with text (and cut when cut)
 */
function cutText(lines: string[], budget: number, base: SnapshotResult): SnapshotResult {
    let size = 0;
    let n = 0;
    for (; n < lines.length; n++) {
        if (size + lines[n]!.length + 1 > budget) break;
        size += lines[n]!.length + 1;
    }
    if (n === lines.length) return { ...base, text: lines.join('\n') };
    const shown = lines.slice(0, n);
    shown.push(
        `# cut at ${budget} characters: ${n} of ${lines.length} lines shown. Scope it (selector: a ref or a CSS ` +
            'selector, every match), or use interactive: true, compact: true or depth to see the rest'
    );
    return { ...base, text: shown.join('\n'), cut: true };
}

/* ---------------- Deltas ---------------- */

/**
 * The changed lines between two snapshots, one per change: `+ line` (new), `- line` (gone), and
 * `~ line (was: old)` when a line with the same ref changed (a toggled label, a new state).
 * @param before the old lines
 * @param after the new lines
 * @returns the change lines (indentation dropped)
 */
export function diffLines(before: string[], after: string[]): string[] {
    let start = 0;
    while (start < before.length && start < after.length && before[start] === after[start]) start++;
    let endA = before.length;
    let endB = after.length;
    while (endA > start && endB > start && before[endA - 1] === after[endB - 1]) {
        endA--;
        endB--;
    }
    const a = before.slice(start, endA);
    const b = after.slice(start, endB);
    const removed: string[] = [];
    const added: string[] = [];
    if (a.length * b.length <= 4_000_000) {
        // Longest common subsequence over the middle; what isn't in it was removed or added.
        const n = a.length;
        const m = b.length;
        const dp = new Uint32Array((n + 1) * (m + 1));
        for (let i = n - 1; i >= 0; i--)
            for (let j = m - 1; j >= 0; j--)
                dp[i * (m + 1) + j] =
                    a[i] === b[j]
                        ? dp[(i + 1) * (m + 1) + j + 1]! + 1
                        : Math.max(dp[(i + 1) * (m + 1) + j]!, dp[i * (m + 1) + j + 1]!);
        let i = 0;
        let j = 0;
        while (i < n && j < m) {
            if (a[i] === b[j]) {
                i++;
                j++;
            } else if (dp[(i + 1) * (m + 1) + j]! >= dp[i * (m + 1) + j + 1]!) removed.push(a[i++]!);
            else added.push(b[j++]!);
        }
        while (i < n) removed.push(a[i++]!);
        while (j < m) added.push(b[j++]!);
    } else {
        removed.push(...a);
        added.push(...b);
    }
    const refOf = (l: string) => /\[@(e\d+)\]/.exec(l)?.[1];
    const goneByRef = new Map<string, string>();
    for (const l of removed) {
        const r = refOf(l);
        if (r) goneByRef.set(r, l);
    }
    const out: string[] = [];
    const paired = new Set<string>();
    for (const l of added) {
        const r = refOf(l);
        const old = r ? goneByRef.get(r) : undefined;
        if (old !== undefined && r) {
            paired.add(r);
            out.push(
                `~ ${l.trim().replace(/^- /, '')} (was: ${old.trim().replace(/^- /, '').replace(` [@${r}]`, '')})`
            );
        } else out.push(`+ ${l.trim().replace(/^- /, '')}`);
    }
    const gone = removed.filter((l) => !paired.has(refOf(l) || '')).map((l) => `- ${l.trim().replace(/^- /, '')}`);
    return [...gone, ...out];
}

/**
 * Sets the baseline an act's observation compares with (call right before the act).
 * @param host the page
 */
export async function observeBaseline(host: SnapshotHost): Promise<void> {
    host.snapState.baselines.delete(signature({}));
    await takeSnapshot(host, { delta: true });
}

/**
 * What an act changed on the page, one line per change, against observeBaseline's snapshot: 'unchanged', the
 * change lines (at most OBSERVE_MAX_LINES, then a summary line), or, when the page navigated, one line saying so.
 * @param host the page
 * @returns the observation
 */
export async function observeChanges(host: SnapshotHost): Promise<'unchanged' | string[]> {
    const before = host.snapState.baselines.get(signature({}));
    const r = await takeSnapshot(host, { delta: true, maxChars: 500_000 });
    if (r.delta === 'unchanged') return 'unchanged';
    const after = host.snapState.baselines.get(signature({}));
    if (before && after && before.loaderId !== after.loaderId)
        return [`navigated to ${r.url} (refs of the old page are stale): dev_snapshot reads the new page`];
    const lines = r.text ? r.text.split('\n') : [];
    if (lines.length <= OBSERVE_MAX_LINES) return lines;
    return [
        ...lines.slice(0, OBSERVE_MAX_LINES),
        `… ${lines.length - OBSERVE_MAX_LINES} more change(s): dev_snapshot (scoped to the changed part) reads them`,
    ];
}

/* ---------------- Resolving targets ---------------- */

/**
 * Resolves a target string to an element: a ref from the latest snapshots (`@e12`) or a selector (CSS through open
 * shadow roots and same-origin iframes, `text=<text>`, `role=<role>[name=<name>]`; the first match).
 *
 * A ref whose document is gone (the page or its frame navigated) throws `ref_stale`; a ref never issued on this page
 * throws `ref_unknown`; a ref whose node was replaced resolves to the one node with the same role and name in that
 * frame (and then keeps pointing at it), else throws `ref_stale`. A selector that matches nothing throws `not_found`.
 * @param page the dev page
 * @param target the target string
 * @returns the element
 */
export async function resolveTarget(page: DevPage | SnapshotHost, target: string): Promise<ResolvedTarget> {
    const host = page as SnapshotHost;
    const ref = parseRef(target);
    if (ref) return resolveRef(host, ref);
    const r = await host.send('Runtime.evaluate', { expression: `(${FIND_ALL})(${JSON.stringify(target)}, true)` });
    if (r.exceptionDetails)
        throw new TargetError(
            'not_found',
            `Bad selector ${target}: ${r.exceptionDetails.exception?.description?.split('\n')[0] || r.exceptionDetails.text}`
        );
    const objectId = r.result?.objectId;
    if (!objectId || r.result.subtype === 'null') throw new TargetError('not_found', `No element matches ${target}`);
    const d = await host.send('DOM.describeNode', { objectId });
    const backendNodeId = Number(d?.node?.backendNodeId);
    const ax = await host
        .send('Accessibility.getPartialAXTree', { backendNodeId, fetchRelatives: false })
        .catch(() => null);
    const node = ax?.nodes?.[0];
    const role = node?.role?.value ? String(ROLE_NAMES[node.role.value] ?? node.role.value) : undefined;
    const name = node?.name?.value ? cleanName(node.name.value) : undefined;
    return { backendNodeId, objectId, ...(role ? { role } : {}), ...(name ? { name } : {}) };
}

/**
 * Resolves a ref (see resolveTarget).
 * @param host the page
 * @param ref the ref without @
 * @returns the element
 */
async function resolveRef(host: SnapshotHost, ref: string): Promise<ResolvedTarget> {
    const rec = host.snapState.refs.get(ref);
    if (!rec)
        throw new TargetError(
            'ref_unknown',
            `@${ref} was not issued on this page: take a dev_snapshot and use a ref from it`
        );
    const label = `@${ref} (${rec.role}${rec.name ? ` "${rec.name}"` : ''})`;
    // A frame session that is gone (its iframe was removed or navigated away) has no frames: stale below.
    const frames = await sessionFrames(host, rec.session).catch(() => new Map());
    if (frames.get(rec.frameId)?.loaderId !== rec.loaderId)
        throw new TargetError(
            'ref_stale',
            `${label} belongs to a document that is no longer loaded (the page or its frame navigated): take a new dev_snapshot`
        );
    const sid = rec.session || undefined;
    const found = await liveObject(host, rec.backendNodeId, sid);
    if (found)
        return {
            backendNodeId: rec.backendNodeId,
            objectId: found,
            ...(sid ? { sessionId: sid } : {}),
            frameId: rec.frameId,
            role: rec.role,
            name: rec.name,
            ref,
        };
    // The node was replaced (a re-render): the one node with the same role and name in that frame takes its place.
    const isRoot = [...frames.keys()][0] === rec.frameId;
    const { nodes } = await host.send(
        'Accessibility.getFullAXTree',
        rec.session && isRoot ? {} : { frameId: rec.frameId },
        sid,
        60_000
    );
    const same = (nodes || []).filter((n: any) => {
        if (n.ignored || typeof n.backendDOMNodeId !== 'number') return false;
        const raw = String(n.role?.value || '');
        const role = raw in ROLE_NAMES ? ROLE_NAMES[raw] : raw;
        return role === rec.role && cleanName(n.name?.value) === rec.name;
    });
    if (same.length === 1) {
        const id = same[0].backendDOMNodeId as number;
        const obj = await liveObject(host, id, sid);
        if (obj) {
            host.snapState.move(rec, id);
            return {
                backendNodeId: id,
                objectId: obj,
                ...(sid ? { sessionId: sid } : {}),
                frameId: rec.frameId,
                role: rec.role,
                name: rec.name,
                ref,
            };
        }
    }
    throw new TargetError(
        'ref_stale',
        `${label} is no longer in the page and ${
            same.length
                ? `${same.length} elements now match its role and name`
                : 'nothing with its role and name replaced it'
        }: take a new dev_snapshot`
    );
}

/**
 * A remote object of a node that is still in its document, or null (gone, or detached from the DOM).
 * @param host the page
 * @param backendNodeId the node
 * @param sessionId its session
 * @returns the object id, or null
 */
async function liveObject(host: SnapshotHost, backendNodeId: number, sessionId?: string): Promise<string | null> {
    try {
        const r = await host.send('DOM.resolveNode', { backendNodeId }, sessionId);
        const objectId = r?.object?.objectId;
        if (!objectId) return null;
        const c = await host.send(
            'Runtime.callFunctionOn',
            { objectId, functionDeclaration: 'function () { return this.isConnected; }', returnByValue: true },
            sessionId
        );
        return c?.result?.value === true ? objectId : null;
    } catch {
        return null;
    }
}
