/**
 * Preview annotations (.plans/forge-portal-builder.md §7.6, phase B8): the user points at something in the running
 * portal (an element, several, or a dragged region), types what they want, and the agent gets exactly what was meant.
 * Shape, limits, labels and the record text follow T3 Code's `PreviewAnnotationPayload` (packages/contracts/src/
 * ipc.ts), `previewAnnotationContextRecord` (apps/web/src/lib/composerContextRecords.ts) and its provider payload
 * (packages/shared/src/composerContextReferences.ts, `preview-annotation`), with what only React Portal knows added
 * per element: the component and placement that rendered it, its region, and the page route and viewport.
 *
 * Pure: no Node or DOM APIs. The dev host builds the payload in the page, Forge's composer and server, the MCP's
 * `annotation_read` and `rpf annotations` all format it with these functions, so every path reads the same record.
 *
 * Deviations from T3, on purpose: no drawing strokes and no live style edits (James asked for select, region and
 * comment); the screenshot is a file next to the annotation, not a data URL inside it.
 */

/** Annotation ids: `ann-`, a UTC timestamp, a random suffix (sortable by time). */
export const ANNOTATION_ID = /^ann-[0-9]{14}-[0-9a-f]{6}$/;
/** The context kind and the id prefix of the composer record (T3's `preview-annotation`). */
export const ANNOTATION_KIND = 'preview-annotation';
/** Characters of the user's comment kept (T3 COMPOSER_CONTEXT_PREVIEW_COMMENT_MAX_CHARS). */
export const ANNOTATION_COMMENT_MAX = 8000;
/** Characters of an element's HTML kept (T3 ELEMENT_CONTEXT_HTML_PREVIEW_LIMIT). */
export const ANNOTATION_HTML_MAX = 4000;
/** Characters of an element's computed styles kept (T3 ELEMENT_CONTEXT_STYLES_LIMIT). */
export const ANNOTATION_STYLES_MAX = 4000;
/** Elements one annotation may carry (T3's record caps elements at 50; its marquee picks at most 20). */
export const ANNOTATION_MAX_ELEMENTS = 20;
/** Regions one annotation may carry. */
export const ANNOTATION_MAX_REGIONS = 20;
/** Padding around the picked area in the screenshot crop (T3 unionRects). */
export const ANNOTATION_CROP_PADDING = 20;
/** Characters of a chip label (T3 PREVIEW_LABEL_MAX_CHARS). */
const LABEL_MAX = 48;
/** The envelope after the message and its entries (T3's `<t3_context>`, under Forge's name, as references use). */
export const CONTEXT_ENVELOPE = 'forge_context';
export const CONTEXT_ENTRY = 'context';

/** A rectangle in CSS pixels of the page's viewport. */
export interface AnnotationRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** A placement as the dev host knows it (the workspace unit an agent edits). */
export interface AnnotationPlacement {
    /** The placement id on the page (instance sys_id, or `local:<unit>` before the first push). */
    id: string;
    /** The workspace unit key, e.g. `placement:page:home/hero` (what workspace_status and the plan name). */
    unit: string | null;
    /** The component's unique id, e.g. `acme/hero-card` or `app-header`. */
    component: string;
    /** The component's display name. */
    name: string | null;
    /** The region (or a block's drop zone) it sits in. */
    region: string | null;
    /** Where it is defined: the portal (every page), the page, a side panel, or inside a block. */
    scope: 'portal' | 'page' | 'panel' | 'block' | null;
}

/** What React Portal knows about the element: who rendered it and where. */
export interface AnnotationPortalContext {
    /** The innermost placement around the element. */
    placement: AnnotationPlacement | null;
    /** Outer placements (blocks) around it, innermost first. */
    within: AnnotationPlacement[];
    /** Component kind (widget, block, layout) and where its code lives (workspace folder or the instance library). */
    kind: string | null;
    source: 'workspace' | 'library' | null;
    /** The embedded widget instance it sits in, when inside an embed (component id). */
    embed: string | null;
    /** The workspace folder of the component's files, when it is a workspace component (filled in by Forge / rpf). */
    files?: string | null;
}

/** One picked element (T3 PickedElementPayload, without the React source stack, plus the portal context). */
export interface AnnotationElement {
    tagName: string;
    /** A selector inside the portal's shadow root (dev_inspect's find and DevPage.locate take it). */
    selector: string | null;
    htmlPreview: string;
    /** The nearest named React component (T3's componentName). */
    componentName: string | null;
    /** Computed styles that matter for a visual change, `property: value` lines. */
    styles: string;
    /** Its text, collapsed, at most 160 characters. */
    text: string;
    portal: AnnotationPortalContext | null;
}

/** An element target (T3 PreviewAnnotationElementTarget). */
export interface AnnotationElementTarget {
    id: string;
    element: AnnotationElement;
    rect: AnnotationRect;
}

/** A dragged region (T3 PreviewAnnotationRegionTarget), with the placements it covers. */
export interface AnnotationRegionTarget {
    id: string;
    rect: AnnotationRect;
    placements: AnnotationPlacement[];
}

/** The page's viewport when the annotation was made. */
export interface AnnotationViewport {
    width: number;
    height: number;
    /** The portal's breakpoints: mobile ≤ 639, tablet ≤ 1023, else desktop. */
    device: 'mobile' | 'tablet' | 'desktop';
    theme: 'light' | 'dark';
    devicePixelRatio: number;
    scrollX: number;
    scrollY: number;
    /** The main region's scroller position (the portal scrolls inside it, not the window). */
    mainScrollTop: number;
}

/** The screenshot of the picked spot (a file beside the annotation; T3 keeps a data URL). */
export interface AnnotationScreenshot {
    /** File name in the annotation's folder (`shot.webp` or `shot.png`). */
    file: string;
    mimeType: string;
    width: number;
    height: number;
    /** The crop in viewport CSS pixels. */
    cropRect: AnnotationRect;
}

/** One annotation (T3 PreviewAnnotationPayload, Forge's fields added). */
export interface Annotation {
    version: 1;
    id: string;
    pageUrl: string;
    pageTitle: string | null;
    /** The portal route ('' = home). */
    route: string;
    /** The portal slug and layout on screen. */
    portal: string | null;
    layout: string | null;
    comment: string;
    viewport: AnnotationViewport;
    elements: AnnotationElementTarget[];
    regions: AnnotationRegionTarget[];
    screenshot: AnnotationScreenshot | null;
    createdAt: string;
    /**
     * Who handed it to the store: `forge` (the user sent it from Forge's composer) or `page` (the `rpf dev` page saved
     * it, so any script on that page could have). Set by the store, never taken from the page; absent on older ones.
     */
    via?: AnnotationSource;
    /** When the store saved it (ISO). The order and the clean-up go by this: the id's timestamp is the page's word. */
    savedAt?: string;
}

/** Who handed an annotation to the store. */
export type AnnotationSource = 'forge' | 'page';

/** A new annotation id from a date and six random hex characters. */
export function annotationId(now: Date, hex: string): string {
    const t = now.toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const suffix = (hex.toLowerCase().replace(/[^0-9a-f]/g, '') + '000000').slice(0, 6);
    return `ann-${t}-${suffix}`;
}

/** The device class of a viewport width (the portal's tablet / mobile breakpoints). */
export function deviceOf(width: number): AnnotationViewport['device'] {
    return width <= 639 ? 'mobile' : width <= 1023 ? 'tablet' : 'desktop';
}

/* ---------------- Validation (T3 isPreviewAnnotationPayload: page data is checked, never trusted) ---------------- */

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v : '').slice(0, max);
/**
 * Single-line text from page data: control characters and line breaks become one space. The record is made of
 * `name: value` lines, so a line break in a value would add a line of the page's own to it.
 */
// eslint-disable-next-line no-control-regex
const line = (v: unknown, max: number): string =>
    str(v, max)
        .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
        .trim();
const lineOrNull = (v: unknown, max: number): string | null => line(v, max) || null;
const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/**
 * Cuts text to a limit with an ellipsis, never splitting a surrogate pair (T3 truncateString).
 * @param value the text
 * @param limit the most characters
 */
export function clampText(value: string, limit: number): string {
    if (value.length <= limit) return value;
    let cut = Math.max(0, limit - 1);
    const c = value.charCodeAt(cut - 1);
    if (c >= 0xd800 && c <= 0xdbff) cut--;
    return `${value.slice(0, cut)}…`;
}

/** A rectangle from page data, or null when a field isn't a finite number. */
function rectOf(v: unknown): AnnotationRect | null {
    if (!isObj(v)) return null;
    const out = { x: v.x, y: v.y, width: v.width, height: v.height };
    for (const k of ['x', 'y', 'width', 'height'] as const) {
        const n = out[k];
        if (typeof n !== 'number' || !Number.isFinite(n)) return null;
    }
    return {
        x: Math.round(out.x as number),
        y: Math.round(out.y as number),
        width: Math.max(0, Math.round(out.width as number)),
        height: Math.max(0, Math.round(out.height as number)),
    };
}

/** A placement from page data (null without an id and a component). */
function placementOf(v: unknown): AnnotationPlacement | null {
    if (!isObj(v)) return null;
    const id = line(v.id, 300);
    const component = line(v.component, 200);
    if (!id || !component) return null;
    const scope = v.scope;
    return {
        id,
        unit: lineOrNull(v.unit, 300),
        component,
        name: lineOrNull(v.name, 200),
        region: lineOrNull(v.region, 120),
        scope: scope === 'portal' || scope === 'page' || scope === 'panel' || scope === 'block' ? scope : null,
    };
}

/** The portal context of an element from page data. */
function portalOf(v: unknown): AnnotationPortalContext | null {
    if (!isObj(v)) return null;
    const within = Array.isArray(v.within) ? v.within.slice(0, 10).map(placementOf).filter(Boolean) : [];
    return {
        placement: placementOf(v.placement),
        within: within as AnnotationPlacement[],
        kind: lineOrNull(v.kind, 40),
        source: v.source === 'workspace' || v.source === 'library' ? v.source : null,
        embed: lineOrNull(v.embed, 200),
        ...(line(v.files, 300) ? { files: line(v.files, 300) } : {}),
    };
}

/**
 * An annotation from untrusted data (a page's message, a request body, a file), clamped to the limits, or null when
 * it isn't one: no valid id, no page URL, or nothing picked. Strings are cut (T3 normalizeElementContextSelection),
 * never rejected for length.
 * @param raw the data
 */
export function normalizeAnnotation(raw: unknown): Annotation | null {
    if (!isObj(raw)) return null;
    const id = str(raw.id, 40);
    const pageUrl = line(raw.pageUrl, 2000);
    if (!ANNOTATION_ID.test(id) || !/^https?:\/\//.test(pageUrl)) return null;
    const elements: AnnotationElementTarget[] = [];
    for (const t of Array.isArray(raw.elements) ? raw.elements.slice(0, ANNOTATION_MAX_ELEMENTS) : []) {
        if (!isObj(t) || !isObj(t.element)) continue;
        const e = t.element;
        const rect = rectOf(t.rect);
        const tagName = line(e.tagName, 60).toLowerCase();
        if (!rect || !tagName) continue;
        elements.push({
            id: line(t.id, 60) || `element-${elements.length + 1}`,
            element: {
                tagName,
                selector: lineOrNull(e.selector, 1000),
                htmlPreview: clampText(str(e.htmlPreview, 100_000).replace(/\r\n/g, '\n').trim(), ANNOTATION_HTML_MAX),
                componentName: lineOrNull(e.componentName, 200),
                styles: clampText(str(e.styles, 100_000).replace(/\r\n/g, '\n').trim(), ANNOTATION_STYLES_MAX),
                text: clampText(str(e.text, 2000).replace(/\s+/g, ' ').trim(), 160),
                portal: portalOf(e.portal),
            },
            rect,
        });
    }
    const regions: AnnotationRegionTarget[] = [];
    for (const r of Array.isArray(raw.regions) ? raw.regions.slice(0, ANNOTATION_MAX_REGIONS) : []) {
        if (!isObj(r)) continue;
        const rect = rectOf(r.rect);
        if (!rect || rect.width < 3 || rect.height < 3) continue;
        const placements = Array.isArray(r.placements) ? r.placements.slice(0, 20).map(placementOf) : [];
        regions.push({
            id: line(r.id, 60) || `region-${regions.length + 1}`,
            rect,
            placements: placements.filter(Boolean) as AnnotationPlacement[],
        });
    }
    if (!elements.length && !regions.length) return null;
    const vp = isObj(raw.viewport) ? raw.viewport : {};
    const width = Math.max(1, Math.round(num(vp.width, 1440)));
    const shot = isObj(raw.screenshot) ? raw.screenshot : null;
    const crop = shot ? rectOf(shot.cropRect) : null;
    return {
        version: 1,
        id,
        pageUrl,
        pageTitle: lineOrNull(raw.pageTitle, 300),
        route: line(raw.route, 500).replace(/^\/+/, ''),
        portal: lineOrNull(raw.portal, 120),
        layout: lineOrNull(raw.layout, 200),
        comment: clampText(str(raw.comment, 100_000).trim(), ANNOTATION_COMMENT_MAX),
        viewport: {
            width,
            height: Math.max(1, Math.round(num(vp.height, 900))),
            device: deviceOf(width),
            theme: vp.theme === 'dark' ? 'dark' : 'light',
            devicePixelRatio: Math.max(0.5, Math.min(4, num(vp.devicePixelRatio, 1))),
            scrollX: Math.round(num(vp.scrollX)),
            scrollY: Math.round(num(vp.scrollY)),
            mainScrollTop: Math.round(num(vp.mainScrollTop)),
        },
        elements,
        regions,
        screenshot:
            shot && crop && /^shot\.(webp|png)$/.test(String(shot.file))
                ? {
                      file: String(shot.file),
                      mimeType: String(shot.file).endsWith('.png') ? 'image/png' : 'image/webp',
                      width: Math.round(num(shot.width)),
                      height: Math.round(num(shot.height)),
                      cropRect: crop,
                  }
                : null,
        createdAt: line(raw.createdAt, 40) || new Date(0).toISOString(),
        ...(raw.via === 'forge' || raw.via === 'page' ? { via: raw.via } : {}),
        ...(line(raw.savedAt, 40) ? { savedAt: line(raw.savedAt, 40) } : {}),
    };
}

/* ---------------- Crop ---------------- */

/**
 * The screenshot crop for an annotation (T3 unionRects): the union of the picked rectangles with padding, clipped to
 * the viewport. Null when nothing visible remains (everything picked is off screen).
 * @param rects the picked rectangles (elements' and regions')
 * @param viewport the viewport size
 * @param padding the padding (default ANNOTATION_CROP_PADDING)
 */
export function annotationCrop(
    rects: AnnotationRect[],
    viewport: { width: number; height: number },
    padding = ANNOTATION_CROP_PADDING
): AnnotationRect | null {
    const usable = rects.filter((r) => r.width > 0 && r.height > 0);
    if (!usable.length) return null;
    const left = Math.max(0, Math.min(...usable.map((r) => r.x)) - padding);
    const top = Math.max(0, Math.min(...usable.map((r) => r.y)) - padding);
    const right = Math.min(viewport.width, Math.max(...usable.map((r) => r.x + r.width)) + padding);
    const bottom = Math.min(viewport.height, Math.max(...usable.map((r) => r.y + r.height)) + padding);
    if (right - left < 1 || bottom - top < 1) return null;
    return {
        x: Math.floor(left),
        y: Math.floor(top),
        width: Math.ceil(right - left),
        height: Math.ceil(bottom - top),
    };
}

/* ---------------- Labels and the record text ---------------- */

/** The component a target names first: the placement's display name, else its id. */
function placementLabel(p: AnnotationPlacement): string {
    return p.name && p.name !== p.component ? `${p.name} (${p.component})` : p.component;
}

/**
 * The chip label (T3 previewAnnotationContextLabel): the comment cut to 48 characters, else the first picked
 * component's name, else the page title, else "Preview annotation".
 * @param a the annotation
 */
export function annotationLabel(a: Pick<Annotation, 'comment' | 'elements' | 'regions' | 'pageTitle'>): string {
    const comment = a.comment.trim().replace(/\s+/g, ' ');
    if (comment) return comment.length <= LABEL_MAX ? comment : `${comment.slice(0, LABEL_MAX - 1).trimEnd()}…`;
    const p = a.elements[0]?.element.portal?.placement || a.regions[0]?.placements[0];
    return p?.name || p?.component || a.pageTitle?.trim() || 'Preview annotation';
}

/**
 * What was picked, in words (T3 previewAnnotationTargetSummary; English, the agent reads it).
 * @param a the annotation
 */
export function annotationTargets(a: Pick<Annotation, 'elements' | 'regions'>): string {
    const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;
    const parts: string[] = [];
    if (a.elements.length) parts.push(plural(a.elements.length, 'selected element'));
    if (a.regions.length) parts.push(plural(a.regions.length, 'marked region'));
    return parts.join(', ');
}

/** Indents every line by two spaces (T3 indent). */
function indent(text: string): string {
    return text
        .split('\n')
        .map((l) => `  ${l}`)
        .join('\n');
}

/** A rectangle as `x 12, y 40, 320×48`. */
function rectText(r: AnnotationRect): string {
    return `x ${r.x}, y ${r.y}, ${r.width}×${r.height}`;
}

/** A placement line: `Hero card (acme/hero) · placement:page:home/hero · region main · page`. */
function placementLine(p: AnnotationPlacement): string {
    return [
        placementLabel(p),
        p.unit || p.id,
        p.region ? `region ${p.region}` : '',
        p.scope === 'portal' ? 'portal-wide (every page)' : p.scope || '',
    ]
        .filter(Boolean)
        .join(' · ');
}

/**
 * One element's lines (T3 formatElementDetails, with the portal component, placement and region).
 * @param e the element
 * @param rect where it was on screen
 */
function elementLines(e: AnnotationElement, rect: AnnotationRect): string[] {
    const lines = [`tag: ${e.tagName}`];
    if (e.selector) lines.push(`selector: ${e.selector}`);
    const p = e.portal;
    if (p?.placement) {
        lines.push(`portal component: ${placementLabel(p.placement)}${p.kind ? ` (${p.kind})` : ''}`);
        lines.push(`placement: ${placementLine(p.placement)}`);
    }
    if (p?.within.length) lines.push(`inside: ${p.within.map(placementLine).join(' → ')}`);
    if (p?.embed) lines.push(`embedded widget: ${p.embed}`);
    if (p?.files) lines.push(`files: ${p.files}`);
    else if (p?.source === 'library') lines.push('files: none in this workspace (a library component on the instance)');
    if (e.componentName) lines.push(`react component: ${e.componentName}`);
    if (e.text) lines.push(`text: ${e.text}`);
    lines.push(`rect: ${rectText(rect)}`);
    if (e.htmlPreview) lines.push('html:', indent(e.htmlPreview));
    if (e.styles) lines.push('styles:', indent(e.styles));
    return lines;
}

/** How the screenshot reached the model, for the record's `screenshot:` line. */
export interface AnnotationShotNote {
    /** The attachment's file name in this message (the model sees the image above the text). */
    attachment?: string;
    /** Where it is saved, relative to the workspace (or absolute). */
    path?: string;
}

/**
 * The record body the agent reads (T3 formatComposerContextProviderPayload, `preview-annotation`): page, route,
 * viewport, comment, targets, the screenshot, each element with its portal component and placement, each region
 * with what it covers, and how to read it again. The same text in the chat envelope, `annotation_read` and
 * `rpf annotations show`.
 * @param a the annotation
 * @param shot where its screenshot is (omitted: none)
 */
export function annotationPayload(a: Annotation, shot: AnnotationShotNote = {}): string {
    const vp = a.viewport;
    const lines = [
        `page: ${a.pageTitle?.trim() || a.pageUrl}`,
        `url: ${a.pageUrl}`,
        `route: ${a.route ? '/' + a.route : '(home)'}${a.portal ? ` of portal ${a.portal}` : ''}`,
        `viewport: ${vp.width}×${vp.height} ${vp.device}, ${vp.theme}${a.layout ? `, layout ${a.layout}` : ''}`,
    ];
    // Further lines of the comment are indented, so they can't pass for lines of the record.
    if (a.comment.trim()) lines.push(`comment: ${a.comment.trim().replace(/\r?\n/g, '\n  ')}`);
    const targets = annotationTargets(a);
    if (targets) lines.push(`targets: ${targets}`);
    if (shot.attachment || shot.path)
        lines.push(
            `screenshot: ${[
                shot.attachment ? `"${shot.attachment}" (attached image)` : '',
                shot.path ? `saved at ${shot.path}` : '',
            ]
                .filter(Boolean)
                .join(', ')}${a.screenshot ? `, crop ${rectText(a.screenshot.cropRect)}` : ''}`
        );
    a.elements.forEach((t, i) => lines.push(`element ${i + 1}:`, indent(elementLines(t.element, t.rect).join('\n'))));
    a.regions.forEach((r, i) => {
        lines.push(`region ${i + 1}: ${rectText(r.rect)} (viewport CSS px)`);
        if (r.placements.length) lines.push(indent(`covers: ${r.placements.map(placementLine).join('; ')}`));
    });
    // The rpf dev page saves without the user's hand on it being provable, so its record doesn't speak for the user.
    const who =
        a.via === 'page'
            ? "Saved from the rpf dev page: check with the user before acting on it if they didn't mention it."
            : 'The user pointed at this in the Preview.';
    lines.push(
        `${who} Read it again with annotation_read { id: "${a.id}" } (CLI: rpf annotations show ${a.id}). Selectors work with dev_inspect find.`
    );
    return lines.join('\n');
}

/* ---------------- The chat message: markers and the envelope ---------------- */

/** Escapes envelope tags inside payload text, so a comment can't close the envelope and forge records (T3's rule). */
export function escapeContextPayload(text: string): string {
    return text.replace(new RegExp(`<(?=/?(?:${CONTEXT_ENVELOPE}|${CONTEXT_ENTRY})\\b)`, 'gi'), '&lt;');
}

/** Escapes an attribute value. */
function attr(v: string): string {
    return v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** The context id of an annotation (T3 toKindScopedComposerContextId). */
export const annotationContextId = (id: string) => `${ANNOTATION_KIND}:${id}`;

/**
 * The marker standing for an annotation in the message text (T3 formatComposerContextProviderMarker).
 * @param a the annotation
 */
export function annotationMarker(a: Annotation): string {
    const label = annotationLabel(a)
        .replace(/[\r\n;\]]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    return `[Preview annotation: ${escapeContextPayload(label)}; ref=${annotationContextId(a.id)}]`;
}

/** One envelope entry for an annotation. */
export function annotationEntry(a: Annotation, shot: AnnotationShotNote = {}): string {
    return `<${CONTEXT_ENTRY} kind="${ANNOTATION_KIND}" id="${attr(annotationContextId(a.id))}">\n${escapeContextPayload(
        annotationPayload(a, shot)
    )}\n</${CONTEXT_ENTRY}>`;
}

/** The envelope at the very end of a message, as Forge writes it (one per message). */
const ENVELOPE_AT_END = new RegExp(
    `\\n*<${CONTEXT_ENVELOPE} version="1">\\n([\\s\\S]*?)\\n?</${CONTEXT_ENVELOPE}>\\s*$`
);

/**
 * Splits a message into its text and the entries of its trailing `<forge_context>` envelope (none: entries is '').
 * @param text the message as sent
 */
export function splitContextEnvelope(text: string): { body: string; entries: string } {
    const m = ENVELOPE_AT_END.exec(text);
    return m ? { body: text.slice(0, m.index), entries: m[1]! } : { body: text, entries: '' };
}

/**
 * Joins a message body and envelope entries (an existing envelope's entries come first), or returns the body alone.
 * @param body the text before the envelope
 * @param entries the entries, already formatted
 */
export function joinContextEnvelope(body: string, entries: string[]): string {
    const list = entries.filter(Boolean);
    if (!list.length) return body;
    return `${body.replace(/\s+$/, '')}\n\n<${CONTEXT_ENVELOPE} version="1">\n${list.join('\n')}\n</${CONTEXT_ENVELOPE}>`;
}

/**
 * The message with annotations (T3 projectComposerContextForProvider): a marker per annotation after the text, and
 * one entry each in the envelope at the end (merged into an envelope already there).
 * @param text what the user typed (may be empty: an annotation can be sent on its own)
 * @param list the annotations and where each screenshot is
 */
export function withAnnotations(text: string, list: { annotation: Annotation; shot?: AnnotationShotNote }[]): string {
    if (!list.length) return text;
    const { body, entries } = splitContextEnvelope(text);
    const markers = list.map((x) => annotationMarker(x.annotation)).join(' ');
    const head = [body.trim(), markers].filter(Boolean).join('\n\n');
    return joinContextEnvelope(head, [entries, ...list.map((x) => annotationEntry(x.annotation, x.shot))]);
}

/** A sent message's piece: text, or an annotation marker (its label and the entry text when the envelope has it). */
export type AnnotatedPart =
    | { type: 'text'; text: string }
    | { type: 'annotation'; id: string; label: string; payload: string | null };

const MARKER = /\[Preview annotation: ([^\]]*?); ref=preview-annotation:(ann-[0-9]{14}-[0-9a-f]{6})\]/g;

/**
 * A sent message as the bubble shows it: the envelope dropped, each annotation marker a part of its own with the
 * entry's text (for the chip's tooltip). Text without markers comes back as one text part.
 * @param text the message as sent
 */
export function splitAnnotations(text: string): AnnotatedPart[] {
    const { body, entries } = splitContextEnvelope(text);
    if (!body.includes('[Preview annotation: ')) return [{ type: 'text', text: entries ? body.trimEnd() : text }];
    const payloads = new Map<string, string>();
    const entry = new RegExp(
        `<${CONTEXT_ENTRY} kind="${ANNOTATION_KIND}" id="preview-annotation:(ann-[0-9-a-f]+)">\\n([\\s\\S]*?)\\n</${CONTEXT_ENTRY}>`,
        'g'
    );
    for (const m of entries.matchAll(entry)) payloads.set(m[1]!, m[2]!.replace(/&lt;/g, '<'));
    const parts: AnnotatedPart[] = [];
    let at = 0;
    for (const m of body.matchAll(MARKER)) {
        const before = body.slice(at, m.index);
        if (before.trim() || !parts.length)
            parts.push({ type: 'text', text: before.replace(/\s+$/, before.trim() ? '\n' : '') });
        parts.push({
            type: 'annotation',
            id: m[2]!,
            label: m[1]!.replace(/&lt;/g, '<'),
            payload: payloads.get(m[2]!) || null,
        });
        at = m.index! + m[0].length;
    }
    const rest = body.slice(at);
    if (rest.trim()) parts.push({ type: 'text', text: rest.replace(/^\s+/, ' ') });
    return parts.filter((p) => p.type !== 'text' || p.text !== '');
}
