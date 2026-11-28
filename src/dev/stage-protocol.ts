/**
 * The component stage's wire format (rpf dev in a component workspace, .plans/component-workspaces.md §5): what the
 * stage chrome page reads from and writes to the rpf dev server. Shared by forge-core (server) and the dev host's
 * stage entry (browser).
 */

/** Device presets of the stage frame (CSS pixels); `full` fills the stage. */
export const STAGE_WIDTHS = { phone: 390, tablet: 820, laptop: 1280, full: 0 } as const;
export type StageWidth = keyof typeof STAGE_WIDTHS | number;

/** The URL params and context a component is shown with (the runtime's own param names). */
export interface StageParams {
    table?: string;
    sysId?: string;
    view?: string;
    query?: string;
    /** Extra name/value pairs: the runtime carries them in `q` (a query string). */
    q?: [string, string][];
}

/** One component's stage settings (stage.json `components[uid]`). */
export interface StageState {
    /** Option values over the component's defaults. */
    options: Record<string, unknown>;
    params: StageParams;
    /** Show it with the theme of this portal (slug), as if it were placed there. */
    themePortal?: string;
    /** Or with this theme key (wins over themePortal). */
    theme?: string;
    mode?: 'light' | 'dark' | 'system';
    width?: StageWidth;
}

/** stage.json at the workspace root (committed, never pushed). */
export interface StageFile {
    current?: string;
    components: Record<string, StageState>;
}

/** A workspace component as the stage lists it. */
export interface StageComponent {
    uniqueId: string;
    name: string;
    kind: string;
    serverMode: string;
    defaults: Record<string, unknown>;
    optionsSchema: Record<string, unknown> | null;
}

/** GET /__rpf/stage/info */
export interface StageInfo {
    /** The portal slug the frame renders under (the theme portal's, else `rpf-stage`). */
    slug: string;
    current: string;
    components: StageComponent[];
    state: StageState;
    /** Server script preview (staging) as the instance reports it. */
    server: { available: boolean; message?: string };
    instance: string;
}

/** An empty stage state. */
export function emptyStageState(): StageState {
    return { options: {}, params: {}, mode: 'system', width: 'full' };
}

/** The frame width in pixels for a state (0 = fill the stage). */
export function stageWidthPx(w: StageWidth | undefined): number {
    if (typeof w === 'number' && w > 0) return Math.max(240, Math.min(3840, Math.round(w)));
    if (typeof w === 'string' && w in STAGE_WIDTHS) return STAGE_WIDTHS[w as keyof typeof STAGE_WIDTHS];
    return 0;
}

/**
 * The site URL the frame opens: `/x/312987/portal/site/<slug>/params/page-id/stage/…` with the context as
 * dash-cased pairs in the one `params` segment (the UI Builder format the runtime parses), extra pairs packed in `q`.
 * @param slug the stage portal slug
 * @param p the params
 */
export function stageUrl(slug: string, p: StageParams): string {
    const pairs: [string, string | undefined][] = [
        ['page-id', 'stage'],
        ['table', p.table],
        ['sys-id', p.sysId],
        ['view', p.view],
        ['query', p.query],
        [
            'q',
            (p.q || [])
                .filter(([k]) => String(k || '').trim())
                .map(([k, v]) => `${encodeURIComponent(k.trim())}=${encodeURIComponent(v || '')}`)
                .join('&'),
        ],
    ];
    const parts: string[] = [];
    for (const [name, v] of pairs) if (v) parts.push(name, encodeURIComponent(v));
    return `/x/312987/portal/site/${encodeURIComponent(slug)}/params/${parts.join('/')}`;
}

/** Strips a state read from disk or a request down to the known fields with the right types. */
export function cleanStageState(v: unknown): StageState {
    const s: any = v && typeof v === 'object' ? v : {};
    const str = (x: unknown) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, 500) : undefined);
    const params: StageParams = {};
    const p = s.params && typeof s.params === 'object' ? s.params : {};
    for (const k of ['table', 'sysId', 'view', 'query'] as const) {
        const val = str(p[k]);
        if (val) params[k] = val;
    }
    if (Array.isArray(p.q))
        params.q = p.q
            .filter((e: unknown) => Array.isArray(e) && typeof e[0] === 'string')
            .slice(0, 50)
            .map((e: unknown[]) => [String(e[0]).slice(0, 100), String(e[1] ?? '').slice(0, 1000)] as [string, string]);
    const out: StageState = {
        options: s.options && typeof s.options === 'object' && !Array.isArray(s.options) ? s.options : {},
        params,
        mode: s.mode === 'light' || s.mode === 'dark' ? s.mode : 'system',
        width:
            typeof s.width === 'number' ? stageWidthPx(s.width) : s.width in STAGE_WIDTHS ? s.width : ('full' as const),
    };
    const tp = str(s.themePortal);
    if (tp) out.themePortal = tp;
    const th = str(s.theme);
    if (th) out.theme = th;
    return out;
}
