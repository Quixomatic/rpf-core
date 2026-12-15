/**
 * The wire format between the rpf dev server (forge-core/src/dev) and the dev host page. It is the dev host's own
 * format, built from the workspace's portal.mjs and the instance's public REST answers; it is NOT the instance's
 * BootstrapData / manifest shape, so nothing here has to track the real host's internals.
 */

/** Component kinds, as in component.json and the public docs. */
export type Kind = 'widget' | 'layout' | 'block' | 'primitive' | 'utility';
/** Server modes, as in component.json and the public docs. */
export type ServerMode = 'none' | 'on-load' | 'on-demand';

/** A drop zone of a layout or block. */
export interface RegionDef {
    name: string;
    acceptsContributions: boolean;
    label?: string;
}

/** What the dev host knows about one component (workspace or library). */
export interface DevComponent {
    uniqueId: string;
    name: string;
    kind: Kind;
    serverMode: ServerMode;
    /** Layouts and blocks. */
    regions: RegionDef[];
    /** component.json defaults / the library's default options. */
    defaults: Record<string, unknown>;
    /** 'workspace' = compiled from the workspace folder; 'library' = fetched from the instance. */
    source: 'workspace' | 'library';
    /** Instance sys_id when the component exists there ('' when new). */
    id: string;
    /** Options whose schema property has `x-css-var`: option name → custom property (instance CSS). */
    cssVars: Record<string, string>;
}

/** A placement from portal.mjs (page, variant, panel or portal level). */
export interface DevPlacement {
    /** Instance sys_id when the placement exists there, else a local id (`local:<unit key>`). */
    id: string;
    /** The workspace unit key (placement:<owner>/<key>). */
    unit: string;
    key: string;
    region: string;
    order: number;
    component: string;
    options: Record<string, unknown>;
    classes: string;
    /** Position in the parent block's grid (layout_json), with tablet / mobile overrides. */
    layout: Record<string, unknown>;
    /** Style tokens (style_tokens_json), with tablet / mobile overrides. */
    style: Record<string, unknown>;
    roles: string[];
    /** Blocks: children by drop zone. */
    children?: Record<string, DevPlacement[]>;
}

/** A page variant. */
export interface DevVariant {
    id: string;
    key: string;
    name: string;
    title: string;
    order: number;
    roles: string[];
    condition: string;
    layout: string | null;
    layoutOptions: Record<string, unknown>;
    contentWidth: string;
    defaultPanel: DevDefaultPanel | null;
    regions: Record<string, DevPlacement[]>;
}

/** A page's default side panel. */
export interface DevDefaultPanel {
    key: string;
    args: Record<string, string>;
    mobile: boolean;
}

/** A page from portal.mjs. */
export interface DevPage {
    id: string;
    route: string;
    title: string;
    order: number;
    roles: string[];
    layout: string | null;
    layoutOptions: Record<string, unknown>;
    contentWidth: string;
    defaultPanel: DevDefaultPanel | null;
    regions: Record<string, DevPlacement[]>;
    variants: DevVariant[];
}

/** A side panel from portal.mjs. */
export interface DevPanel {
    id: string;
    key: string;
    title: string;
    icon: string;
    order: number;
    /** Page routes it opens on ([] = every page). */
    pages: string[];
    width: string;
    body: 'default' | 'full';
    roles: string[];
    regions: Record<string, DevPlacement[]>;
}

/** A menu item, as portal.mjs writes it (resolved to NavItem by the dev host). */
export interface DevMenuItem {
    id: string;
    type: 'page' | 'route' | 'url' | 'group' | 'separator' | 'panel';
    label: string;
    icon?: string;
    badge?: string;
    tooltip?: string;
    page?: string;
    route?: string;
    url?: string;
    panel?: string;
    params?: Record<string, string>;
    query?: Record<string, string>;
    record?: { table?: string; sys_id?: string; view?: string; query?: string };
    portal?: string;
    target?: '_self' | '_blank';
    match?: 'exact' | 'prefix';
    collapsed?: boolean;
    roles: string[];
    /**
     * Visibility depends on what only the instance evaluates (a condition script, user criteria on the item or its
     * page). rpf decides these items with the instance's own menus for the user (Node side; the dev host ignores it).
     */
    instanceAudience?: boolean;
    children: DevMenuItem[];
}

/** The signed-in user (the public PortalUser shape). */
export interface DevUser {
    sysId: string;
    userName: string;
    name: string;
    firstName: string;
    lastName: string;
    email: string;
    title: string;
    avatar: string | null;
    roles: string[];
    timeZone: string;
    language: string;
    isImpersonating: boolean;
    impersonatedBy?: string | null;
}

/** A list cell renderer row (the public CellRendererRow shape, kits by uniqueId). */
export interface DevCellRenderer {
    id: string;
    table: string;
    field: string;
    fieldType: string;
    refTable: string;
    kit: string;
    renderer: string;
    options: Record<string, unknown>;
    requires: string[];
    pages: string[];
    roles: string[];
    order: number;
    scope: 'portal' | 'all';
}

/** Everything the dev host needs to render the portal. */
export interface DevBoot {
    /**
     * The component stage (component workspaces, .plans/component-workspaces.md §5): the page has no layout and
     * the dev host renders its main region in a plain frame. `note` replaces it when there is nothing to render.
     */
    stage?: { component: string; kind: string; note: string } | null;
    /** Module generation: bumped on every rebuild; part of component URLs. */
    gen: number;
    instance: string;
    portal: {
        id: string;
        slug: string;
        name: string;
        homeRoute: string;
        settings: Record<string, unknown>;
        /** Portal audience roles ([] = every signed-in user). */
        roles: string[];
        /** The portal exists on the instance (server calls can use real placements). */
        onInstance: boolean;
    };
    user: DevUser;
    theme: {
        key: string;
        name: string;
        tokens: Record<string, string>;
        tokensDark: Record<string, string> | null;
        css: string;
    } | null;
    layout: string | null;
    layoutOptions: Record<string, unknown>;
    regions: Record<string, DevPlacement[]>;
    pages: DevPage[];
    panels: DevPanel[];
    menus: Record<string, { key: string; name: string; items: DevMenuItem[] }>;
    cellRenderers: DevCellRenderer[];
    /** Components by uniqueId (everything the structure names, plus their record imports once compiled). */
    components: Record<string, DevComponent>;
    runtime: { onloadV2: boolean; documentTitle: boolean };
    /** rpf holds a UI session (cookies + token): record watch works. 'header' = per-request auth, no AMB. */
    session: 'session' | 'header';
    /** This browser entered read-only (rpf's agent browser): its writes and annotations are refused. */
    readOnly: boolean;
    /** URL of the portal utilities sheet for this generation. */
    sheet: string;
    /** Problems to show in the overlay (compile errors, missing components, approximations). */
    problems: DevProblem[];
}

/** One problem for the overlay. */
export interface DevProblem {
    level: 'error' | 'warning' | 'info';
    component?: string;
    file?: string;
    line?: number;
    column?: number;
    message: string;
}

/** A server-sent event from rpf dev. */
export type DevEvent =
    | { type: 'remount'; gen: number; changed: string[]; ms: number }
    | { type: 'css'; gen: number; changed: string[] }
    | { type: 'structure'; gen: number }
    | { type: 'problems'; problems: DevProblem[] }
    | { type: 'reload' };

/** The answer of /__rpf/c/<gen>/<uid>.js is an ES module with these exports. */
export interface CompiledModule {
    /** Host specifiers the module requires (react, @portal/runtime, components:…, utilities:…). */
    deps: string[];
    /** Runs the component's CommonJS-style code against `require` and returns module.exports. */
    factory(require: (specifier: string) => unknown): Record<string, unknown>;
    /** Author CSS (styles.css + imported .css), unlayered. */
    css: string;
}
