/**
 * Types of `@portal/runtime`, the module compiled widgets import through the host registry
 * (packages/portal-host/src/runtime/portal-runtime.js, plain JS). Hand-maintained: the API reference
 * (`npm run docs:api`) is generated from these declarations, and `npm run docs:api -- --check` fails
 * when a runtime export has no declaration here (or a declaration has no export).
 *
 * Wire shapes (ThemeRef, NavItem, EmbedModel…) come from src/shared/contracts.ts.
 */
declare module '@portal/runtime' {
    import type { ReactNode, ReactElement, ComponentType, RefCallback, RefObject } from 'react';

    export type ThemeRef = import('../../../src/shared/contracts').ThemeRef;
    export type ComponentRef = import('../../../src/shared/contracts').ComponentRef;
    export type RegionDef = import('../../../src/shared/contracts').RegionDef;
    export type NavItem = import('../../../src/shared/contracts').NavItem;
    export type PortalUser = import('../../../src/shared/contracts').PortalUser;
    export type EmbedModel = import('../../../src/shared/contracts').EmbedModel;
    export type NavigateOptions = import('../../../src/shared/contracts').NavigateOptions;
    export type BackParent = import('../../../src/shared/contracts').BackParent;
    export type BackTarget = import('../../../src/shared/contracts').BackTarget;
    export type NavEntry = import('../../../src/shared/contracts').NavEntry;
    export type PortalHostInfo = import('../../../src/shared/contracts').PortalHostInfo;
    export type InShellSettings = import('../../../src/shared/contracts').InShellSettings;
    export type HostChrome = import('../../../src/shared/contracts').HostChrome;

    /**
     * Runtime ABI version of this module (additive changes keep it). '0.4.0' adds in-shell mode (useInShell,
     * usePortal().host); '0.5.0' adds ResizeHandle.
     */
    export const RUNTIME_ABI: string;
    /** The value exports of this module, by name (Studio autocomplete). */
    export const RUNTIME_EXPORTS: string[];

    /* ---------------- Server calls ---------------- */

    /** Options of useServer() / useComponent(). */
    export interface UseServerOptions {
        /** Inputs sent with every call: the latest render's values. Function values are read at call time. */
        pinned?: Record<string, unknown>;
        /** Toast failed calls (default true). Per call: `server.get(input, { toast: false })`. */
        toastErrors?: boolean;
    }

    /** Per-call options of the server actions. */
    export interface ServerCallOptions {
        /** Toast this call's failure (default: the hook's toastErrors). */
        toast?: boolean;
    }

    /** The widget's server actions (useServer().server). */
    export interface ServerActions {
        /** Runs the server script with action `get`; resolves with its data. Local data is unchanged. */
        get(input?: Record<string, unknown>, opts?: ServerCallOptions): Promise<Record<string, unknown>>;
        /** Runs action `update`; the server's data replaces local data. */
        update(input?: Record<string, unknown>, opts?: ServerCallOptions): Promise<Record<string, unknown>>;
        /** Re-runs the initialize path (with pinned and staged inputs) and replaces local data. */
        refresh(opts?: ServerCallOptions): Promise<Record<string, unknown>>;
        /** Stage inputs for the next call only (an object, or a function of the staged inputs). */
        setInputs(inputs: Record<string, unknown> | ((prev: Record<string, unknown>) => Record<string, unknown>)): void;
        /** Stage one input for the next call. */
        setInput(key: string, value: unknown): void;
        /** Send these inputs with every call until unpinned. Function values are read at call time. */
        pinInputs(inputs: Record<string, unknown>): void;
        /** Remove imperative pins: the given keys, or all of them. */
        unpinInputs(keys?: string | string[]): void;
        /** The resolved pinned and staged inputs (debugging). */
        readonly inputs: { pinned: Record<string, unknown>; staged: Record<string, unknown> };
    }

    /** What useServer() / useComponent() return. */
    export interface ServerHandle {
        /** The placement sys_id (page, portal or side panel placement), `<placement>~<key>…` for an embedded instance, `layout:<component sys_id>` for a layout, or `formatter:<component sys_id>` for a form formatter component. */
        instanceId: string;
        /** Effective options (from the current initialize result when present, else the placement's). */
        options: Record<string, unknown>;
        /**
         * `on-load`: the initialize result for the CURRENT URL params (only the params the server script read
         * count), then whatever the last update / refresh returned for those params. Never another record's data:
         * when the params change it is `undefined` (with `pending`) until the new result arrives.
         * `on-demand`: undefined until an update / refresh.
         */
        data: Record<string, unknown> | undefined;
        /** `on-load` only: true until the initialize result for the current params arrives. */
        pending: boolean;
        /**
         * While `pending` after a param change: the data this widget last showed for the OTHER params (to keep the
         * old view, dimmed). Never returned as `data`; undefined otherwise.
         */
        previousData: Record<string, unknown> | undefined;
        /** `previousData !== undefined`. */
        isPreviousData: boolean;
        /** The last failed update / refresh (for the current params), or the initialize error. Carries status, code, details and correlationId. */
        error: Error | null;
        /** The server actions: get · update · refresh · setInputs · setInput · pinInputs · unpinInputs · inputs. */
        server: ServerActions;
    }

    /**
     * The widget's handle on its own instance: its options, its data and its server script (`c.data`,
     * `c.server.get()` in Service Portal). Failed actions toast automatically and the promise still rejects.
     * The widget's `data` is never sent to the server; put what the script needs in `input`.
     * @effects context
     * @example
     * const { data, pending, server } = useServer({ pinned: { tab: 'open' } });
     * server.setInput('q', text);
     * await server.update();
     */
    export function useServer(options?: UseServerOptions): ServerHandle;
    /**
     * The same hook as useServer(), under its original name.
     * @effects context
     */
    export function useComponent(options?: UseServerOptions): ServerHandle;

    /* ---------------- Portal and location ---------------- */

    /** The page on screen. */
    export interface PortalPage {
        id: string;
        route: string;
        title: string;
        params: Record<string, string>;
        contentWidth: string;
        /**
         * The page variant on screen (its URL-param condition matched), or null for the base page.
         * `forced`: Studio's variant override (the `rpvariant` param) picked it.
         */
        variant: { id: string; key: string; name: string; forced?: boolean } | null;
    }

    /** What usePortal() returns. `page`, `path` and `location` are tracked getters: reading them subscribes the caller to navigation. */
    export interface PortalContext {
        portal: {
            id: string;
            slug: string;
            name: string;
            homeRoute: string;
            settings: Record<string, unknown>;
            navigation: unknown;
        };
        /** Pages the user can open. */
        pages: { id: string; route: string; title: string }[];
        theme: ThemeRef | null;
        release: { id: string; version: number } | null;
        navigate: NavigateFn;
        /** Runtime switches. onloadV2: on-load data is keyed by the params it was loaded for (false = legacy mode, kill switch x_312987_portal.runtime.onload_v2). */
        runtime: { onloadV2: boolean };
        /**
         * Where this host renders (RUNTIME_ABI 0.4.0; in-shell mode): full screen (/x/312987/portal) or inside the
         * ServiceNow shell (/x/312987/rp), the regions the portal hides there and the header tools that step aside.
         * Fixed for the portal's life in this host (not tracked). Older hosts: undefined.
         */
        host: PortalHostInfo;
        /** The page on screen (tracked). */
        readonly page: PortalPage | null;
        /** The current portal-relative path (tracked). */
        readonly path: string;
        /** Same as usePortalLocation() (tracked). */
        readonly location: PortalLocation;
    }

    /**
     * The portal, its pages, theme and release, plus the page on screen. Portal-level widgets that never
     * read `page` / `path` / `location` aren't re-rendered by navigation. null outside a portal.
     * @effects context
     */
    export function usePortal(): PortalContext | null;

    /** The normalized location (usePortalLocation()). */
    export interface PortalLocation {
        /** The current portal. */
        portalSlug: string;
        /** Portal-relative page path ('' = home). */
        page: string;
        /** On the portal's home page: page '' or the portal's home route (where Home links go). */
        isHome: boolean;
        /** The `id` URL param. */
        recordId: string;
        /** Standard record params; sysId falls back to recordId. */
        table: string;
        sysId: string;
        view: string;
        query: string;
        /** The query string (the `q` param plus a direct link's `?query`). */
        q: string;
        /** The keys inside `q` as an object (repeated keys become arrays). */
        qParams: Record<string, string | string[]>;
        /** qParams plus the explicit table / sys_id / view / query (explicit win). */
        params: Record<string, string | string[]>;
        /** The open side panel's key ('' = none). Kept out of q, params and the server-call context. */
        panel: string;
        /** The open panel's args as an object. */
        panelArgs: Record<string, string | string[]>;
        /** The same args packed as a query string. */
        panelQ: string;
        mode: 'portal' | 'studio';
        /** The raw host properties (diagnostics). */
        raw: Record<string, unknown>;
    }

    /**
     * The normalized location; re-renders the caller on every change.
     * @effects context
     */
    export function usePortalLocation(): PortalLocation;

    /**
     * navigate(to, opts?) / navigate({ to, …opts }). Resolves true once the navigation is dispatched, or
     * false when a navigation guard (useNavigationGuard) cancelled it; `skipGuard: true` (NavigateOptions) doesn't
     * ask them.
     */
    export type NavigateFn = (
        to: string | ({ to?: string; page?: string } & NavigateOptions),
        opts?: NavigateOptions & {
            recordId?: string;
            q?: Record<string, string> | string | URLSearchParams;
            table?: string;
            sysId?: string;
            view?: string;
            query?: string;
            portalSlug?: string;
            replace?: boolean;
            title?: string;
            /** A side panel key; null closes; false keeps the target page's default panel closed. */
            panel?: string | null | false;
            panelArgs?: Record<string, string> | string | URLSearchParams;
        }
    ) => Promise<boolean>;

    /**
     * The imperative navigate function.
     * @effects context
     * @example
     * const navigate = useNavigate();
     * navigate('form', { table: 'incident', sysId, view: 'ess' });
     */
    export function useNavigate(): NavigateFn;

    /** Props of <Link>. Other props go to the <a> (className, onClick: preventDefault() cancels navigation). */
    export interface LinkProps {
        /** Portal-relative page path; '' = home. */
        to?: string;
        /** Alias of `to`. */
        page?: string;
        /** The `id` param. */
        recordId?: string;
        /** Object, query string or URLSearchParams. */
        q?: Record<string, string> | string | URLSearchParams;
        /** Standard record params, each sent as its own field. */
        table?: string;
        sysId?: string;
        view?: string;
        query?: string;
        /** Navigate to another portal (explicit cross-portal). */
        portalSlug?: string;
        /** Replace the current history entry instead of pushing one (filters, tabs, refinements). */
        replace?: boolean;
        /** Label for the new history entry ("Back to <title>"). */
        title?: string;
        /**
         * Open this side panel with the navigation (null closes it; false also keeps the target page's
         * default side panel from opening). Without `to`, only the panel changes.
         */
        panel?: string | null | false;
        /** The panel's args: object, query string or URLSearchParams. */
        panelArgs?: Record<string, string> | string | URLSearchParams;
        /** Render any element as the clickable element (Base UI style), e.g. a Button. */
        render?: ReactElement;
        children?: ReactNode;
        className?: string;
        onClick?: (event: MouseEvent) => void;
        [attr: string]: unknown;
    }

    /**
     * An in-portal link (an <a> with the real URL; navigation without a reload).
     * @example
     * <Link to="orders/42" recordId="42" q={{ view: 'summary' }}>Order 42</Link>
     */
    export function Link(props: LinkProps): ReactElement;

    /* ---------------- Layout and navigation ---------------- */

    /** Props of <Region>. */
    export interface RegionProps {
        /** The layout region's name (the main region renders the matched page). */
        name: string;
        className?: string;
        /** 'contents' renders no wrapper box. */
        contents?: boolean;
        /** The wrapper element (default 'div'). */
        as?: string;
    }

    /**
     * Rendered by layouts: the region's portal-level placements (they stay mounted across navigation),
     * then the page's placements, then the RegionPortal contributions. Navigation never re-renders a Region.
     */
    export function Region(props: RegionProps): ReactElement;

    /** Lets a page or widget contribute into a layout region; the contribution unmounts with its owner. */
    export function RegionPortal(props: { region: string; children?: ReactNode }): ReactElement | null;

    /** What useBlock() returns. */
    export interface BlockContext {
        placementId: string;
        /** Effective block options. */
        options: Record<string, unknown>;
        /** The instance's resolved drop zones. */
        regions: RegionDef[];
        /** Spread on the block's root element (merging className): data-rp-placement (the instance CSS target) and the instance's classes. */
        rootProps: Record<string, string | undefined> & { className?: string };
    }

    /**
     * Blocks only: the block instance's placement, options, drop zones and root props.
     * @effects context
     */
    export function useBlock(): BlockContext;

    /**
     * The effective layout: { layout, options, mainRegion, regions, hiddenRegions, inShell }.
     * @effects context
     */
    export function useLayout(): {
        layout: ComponentRef | null;
        options: Record<string, unknown>;
        mainRegion: string;
        regions: RegionDef[];
        /** Regions the portal hides in this host (in the shell: settings.inShell.hideRegions; empty full screen). */
        hiddenRegions: ReadonlySet<string>;
        /** The host renders inside the ServiceNow shell. */
        inShell: boolean;
    };

    /**
     * Is this host rendering inside the ServiceNow shell (/x/312987/rp)? Never changes for a mounted host. Widgets
     * and layouts may adapt (e.g. drop a duplicate sign-out); what hides is the portal's own setting
     * (usePortal().host.hiddenRegions / stepAside). RUNTIME_ABI 0.4.0.
     * @effects context
     */
    export function useInShell(): boolean;

    /**
     * The header link to the page on screen in the other experience: inside ServiceNow 'Open full screen' (when the
     * portal's mode allows full screen), full screen 'Open in ServiceNow' (mode 'both'). null when there's none, the
     * portal hides it (stepAside 'fullScreenLink'), or in Studio's designer. Opens in a new tab. RUNTIME_ABI 0.4.0.
     * @effects context
     */
    export function useExperienceSwitch(): {
        href: string;
        label: string;
        /** A components:icon name. */
        icon: string;
        target: '_blank';
        chrome: HostChrome;
    } | null;

    /** What useNavigation() returns. */
    export interface NavigationResult {
        items: NavItem[];
        /** Root → active, for breadcrumbs. */
        activePath: NavItem[];
        active: NavItem | null;
        menu: { key: string; name: string } | null;
        path: string;
        source: 'menu' | 'navigation' | 'pages' | 'none';
    }

    /**
     * A portal menu (by key; default the portal's primary navigation), resolved for this user, with the active item computed from the current path.
     * @effects context
     */
    export function useNavigation(key?: string): NavigationResult;

    /** What useSidebar() returns. */
    export interface SidebarState {
        state: 'expanded' | 'collapsed';
        open: boolean;
        setOpen(open: boolean): void;
        toggleSidebar(): void;
        /** The portal frame is narrower than 768px. */
        isMobile: boolean;
        openMobile: boolean;
        setOpenMobile(open: boolean): void;
        /** A collapsible sidebar is mounted. */
        available: boolean;
    }

    /**
     * The portal shell's sidebar state. Outside a portal shell: an inert expanded state.
     * @effects context
     */
    export function useSidebar(): SidebarState;

    /**
     * The element overlays render into (inside the portal's shadow root).
     * @effects context
     */
    export function usePortalContainer(): Element;

    /* ---------------- Theme ---------------- */

    /**
     * Light / dark mode (the next-themes API).
     * @effects context
     */
    export function useTheme(): {
        theme: 'light' | 'dark' | 'system';
        /** A mode, or a function of the current one (next-themes' updater form). Unknown values are ignored. */
        setTheme(
            theme: 'light' | 'dark' | 'system' | ((current: 'light' | 'dark' | 'system') => 'light' | 'dark' | 'system')
        ): void;
        resolvedTheme: 'light' | 'dark';
        systemTheme: 'light' | 'dark';
        themes: string[];
    };

    /* ---------------- User, properties, messages, utilities ---------------- */

    /** What useUser() returns: the bootstrap user plus role checks. */
    export interface UserContext {
        sysId: string;
        userName: string;
        name: string;
        firstName: string;
        lastName: string;
        email: string;
        title: string;
        /** '/<attachment>.iix' or null. */
        avatar: string | null;
        roles: string[];
        timeZone: string;
        language: string;
        isImpersonating: boolean;
        /** The impersonator's user name (needs the global helper app). */
        impersonatedBy?: string | null;
        signedIn: boolean;
        /** True for admin too, like gs.hasRole. */
        hasRole(name: string): boolean;
        hasAnyRole(names: string[]): boolean;
    }

    /**
     * The signed-in user, with hasRole / hasAnyRole.
     * @effects context
     */
    export function useUser(): UserContext;

    /**
     * One exposed system property (x_312987_portal.public.* or the portal's settings.exposedProperties). Cached per portal.
     * @effects read
     */
    export function useProperty(name: string): { value: string | null; isLoading: boolean; error: unknown };
    /**
     * Several exposed system properties in one request.
     * @effects read
     */
    export function useProperties(names: string[]): {
        values: Record<string, string | null>;
        isLoading: boolean;
        error: unknown;
    };

    /**
     * A translated UI message (fallback, then the key, while loading). Keys asked in the same tick go out in one request.
     * @effects read
     */
    export function useMessage(key: string, fallback?: string): string;
    /**
     * Several translated UI messages.
     * @effects read
     */
    export function useMessages(keys: string[]): {
        messages: Record<string, string>;
        isLoading: boolean;
        error: unknown;
    };

    /** Toast options (Sonner). */
    export interface ToastOptions {
        description?: ReactNode;
        duration?: number;
        id?: string | number;
        action?: { label: ReactNode; onClick: (event: MouseEvent) => void };
        [key: string]: unknown;
    }

    /**
     * Sonner's toast, rendered in the portal's overlay layer.
     * @effects ui
     */
    export const toast: ((message: ReactNode, opts?: ToastOptions) => string | number) & {
        success(message: ReactNode, opts?: ToastOptions): string | number;
        error(message: ReactNode, opts?: ToastOptions): string | number;
        info(message: ReactNode, opts?: ToastOptions): string | number;
        warning(message: ReactNode, opts?: ToastOptions): string | number;
        loading(message: ReactNode, opts?: ToastOptions): string | number;
        promise<T>(promise: Promise<T>, msgs: { loading?: ReactNode; success?: ReactNode; error?: ReactNode }): unknown;
        dismiss(id?: string | number): void;
    };

    /**
     * Fill a message template: positional `{0}` from an array or the rest arguments, named `{name}` from an object.
     * @effects pure
     * @example
     * format('Hello {0}', ['Ada']);            // 'Hello Ada'
     * format('Hello {name}', { name: 'Ada' }); // 'Hello Ada'
     * format('{0} of {1}', 3, 10);             // '3 of 10'
     */
    export function format(template: string, ...values: unknown[]): string;

    /** What usePortalUtils() returns (the spUtils equivalent). */
    export interface PortalUtils {
        /** Info toast. */
        addInfoMessage(message: ReactNode, opts?: ToastOptions): void;
        /** Error toast. */
        addErrorMessage(message: ReactNode, opts?: ToastOptions): void;
        /** Neutral toast, 2.5 s. */
        addTrivialMessage(message: ReactNode, opts?: ToastOptions): void;
        /** Sonner's toast. */
        toast: typeof toast;
        format: typeof format;
        /** Batched like useMessage. */
        getMessage(key: string): Promise<string>;
        /** Smooth-scroll an element (or the first match in the portal's shadow root) into view. */
        scrollTo(target: string | Element, options?: ScrollIntoViewOptions): void;
        /** Same-origin JSON fetch with the session and X-UserToken; throws an ApiError with the ServiceNow message on non-2xx. */
        fetchJson<T = unknown>(url: string, init?: RequestInit): Promise<T>;
        /** Refetch the current page manifest and all on-load data (the page stays on screen until the new data is in). */
        refresh(): Promise<void>;
        /** { Accept, 'X-UserToken', 'Content-Type' } for your own fetch. */
        getHeaders(): Record<string, string>;
        /** Fetch an embedded widget's model. */
        getWidget(
            component: unknown,
            options?: Record<string, unknown>,
            settings?: { key?: string }
        ): Promise<EmbedModel>;
        /** Back for the active portal (as goBack). */
        goBack(opts?: { parent?: BackParent; fallbackHome?: boolean }): Promise<boolean>;
    }

    /**
     * Toasts, messages, scrolling, same-origin fetch, refresh and Back (Service Portal's spUtils).
     * @effects ui
     */
    export function usePortalUtils(): PortalUtils;

    /* ---------------- Table data ---------------- */

    /** Options of useRecord(). */
    export interface UseRecordOptions {
        fields?: string | string[];
        displayValue?: boolean | 'all';
        /** Refetch when the record changes (AMB). */
        live?: boolean;
        /** Default 250. */
        liveThrottleMs?: number;
    }

    /**
     * One record through the Table API (the user's session, ACLs apply), cached with TanStack Query.
     * @effects read
     */
    export function useRecord(
        table: string,
        sysId: string,
        options?: UseRecordOptions
    ): {
        data: Record<string, unknown> | undefined;
        isLoading: boolean;
        error: unknown;
        refetch(): Promise<unknown>;
        /** The record was deleted (live mode). */
        deleted: boolean;
    };

    /** Options of useTableQuery(). */
    export interface UseTableQueryOptions {
        /** Encoded query. */
        query?: string;
        fields?: string | string[];
        limit?: number;
        /** 'field' or '-field' (descending), or a list. */
        orderBy?: string | string[];
        displayValue?: boolean | 'all';
        /** Refetch when rows change (AMB). */
        live?: boolean;
        /** Default 1000. */
        liveThrottleMs?: number;
    }

    /**
     * Rows of a table query through the Table API, cached with TanStack Query.
     * @effects read
     */
    export function useTableQuery(
        table: string,
        options?: UseTableQueryOptions
    ): { data: Record<string, unknown>[]; isLoading: boolean; error: unknown; refetch(): Promise<unknown> };

    /* ---------------- Live updates ---------------- */

    /** One record change from AMB. */
    export interface RecordWatchEvent {
        table: string;
        sysId: string;
        /** Relative to the filter. */
        action: 'entry' | 'change' | 'exit';
        operation: 'insert' | 'update' | 'delete';
        /** Changed field names. */
        changes: string[];
        /** sys_mod_count. */
        modCount: number;
        updatedOn: string;
        fromUser: string;
        displayValue: string;
        /** Raw server payload. */
        record: unknown;
        raw: unknown;
    }

    /** AMB connection state. */
    export type AmbConnection = 'connecting' | 'open' | 'broken' | 'closed' | 'unavailable';

    /**
     * Live record changes for a table and encoded query ('' / null = the whole table). With `invalidate`
     * (default) the table's cached reads refresh, throttled.
     * @effects read
     */
    export function useRecordWatch(
        table: string,
        query: string | null,
        onChange?: (event: RecordWatchEvent) => void,
        options?: { enabled?: boolean; invalidate?: boolean; debounceMs?: number }
    ): {
        status: 'idle' | 'subscribing' | 'subscribed' | 'denied' | 'error';
        error?: unknown;
        connection: AmbConnection;
        channel: string;
        lastEvent: RecordWatchEvent | null;
    };

    /**
     * Any AMB channel; `onMessage` may change identity freely. One subscription per channel is shared.
     * @effects read
     */
    export function useAmbChannel(
        channel: string,
        onMessage: (message: unknown) => void,
        options?: { enabled?: boolean; graphQLSubscription?: string }
    ): {
        status: 'idle' | 'subscribing' | 'subscribed' | 'denied' | 'error';
        error?: unknown;
        connection: AmbConnection;
    };

    /**
     * The AMB connection state, and when it last resumed.
     * @effects read
     */
    export function useAmbStatus(): { connection: AmbConnection; resumedAt: number | null };

    /* ---------------- Embedded widgets ---------------- */

    /** Props of <Embed>. Other props go to the embedded widget. */
    export interface EmbedProps {
        /** The model from $sp.getWidget() or getWidget(). Its component must be a widget the current component imports. */
        model: EmbedModel | null | undefined;
        /** Rendered while there is no model. */
        fallback?: ReactNode;
        /** Instance key among siblings (default from the model). */
        embedKey?: string;
        [prop: string]: unknown;
    }

    /** Renders whatever widget a model names; a placeholder when the current component doesn't import it. */
    export function Embed(props: EmbedProps): ReactElement | null;

    /**
     * Fetch an embedded widget's model on mount and whenever the component, options or key change, and whenever
     * a URL param its server script read changes. `model` is only the model for the current params; while a new
     * one loads, the old one is `previousModel`.
     * @example
     * const { model } = useEmbeddedWidget(RecordDetail, { sys_id }, { key: 'detail', enabled: !!sys_id });
     * return model ? <RecordDetail model={model} /> : null;
     */
    export function useEmbeddedWidget(
        component: ComponentType<any> | string,
        options?: Record<string, unknown>,
        settings?: { key?: string; enabled?: boolean }
    ): {
        model: EmbedModel | null;
        previousModel: EmbedModel | null;
        pending: boolean;
        error: unknown;
        refetch(): Promise<EmbedModel | null>;
    };

    /**
     * The imperative model fetcher bound to the calling widget instance (action initialize with the embed
     * chain). Rejects when the component isn't a widget this component imports.
     */
    export function useGetWidget(): (
        component: ComponentType<any> | string,
        options?: Record<string, unknown>,
        settings?: { key?: string }
    ) => Promise<EmbedModel>;

    /**
     * [ref, inView]: inView turns true once the element nears the viewport and stays true. disabled reports true at once.
     * @effects ui
     */
    export function useInViewOnce(settings?: {
        rootMargin?: string;
        disabled?: boolean;
    }): [RefCallback<Element>, boolean];

    /* ---------------- History and Back ---------------- */

    /**
     * The Back target for this tab: the previous entry in this portal, else the declared parent, else
     * home. `go()` runs the navigation guards first and resolves false when cancelled.
     * @effects context
     */
    export function useBackTarget(opts?: { parent?: BackParent; fallbackHome?: boolean }): BackTarget;
    /** Imperative Back for the active portal (the current entry's). */
    export function goBack(opts?: { parent?: BackParent; fallbackHome?: boolean }): Promise<boolean>;
    /**
     * Label the current history entry (Back labels, the history menu). '' / null clears it.
     * @effects ui
     */
    export function useEntryTitle(title: string | null | undefined): void;
    /**
     * Like useState, but the value belongs to the current history entry: Back / Forward restores it. JSON values only.
     * @effects ui
     */
    export function useHistoryState<T>(key: string, initial: T): [T, (value: T | ((prev: T) => T)) => void];
    /**
     * Remember an element's scroll per history entry and restore it on Back / Forward (retrying while content loads).
     * @effects ui
     */
    export function useScrollRestoration(target: RefObject<Element | null> | 'main', key?: string): void;
    /**
     * After a delete: flag every entry of the record so Back skips it.
     * @effects ui
     */
    export function markEntries(match: { table: string; sysId: string }, flags: { gone?: boolean }): void;
    /**
     * While `when` is true, navigate(), <Link> and Back await `confirm()` (resolve true to leave). The browser's own back button can't be stopped.
     * @effects ui
     */
    export function useNavigationGuard(when: boolean, confirm: () => boolean | Promise<boolean>): void;
    /**
     * The tab's navigation history (oldest first, with labels), the cursor, and the epoch: the history's
     * id, which changes when a fresh tab or a restore that doesn't match starts a new history.
     * @effects context
     */
    export function useNavHistory(): { entries: NavEntry[]; cursor: number; epoch: string };

    /* ---------------- Side panels ---------------- */

    /** A side panel record, as the shell knows it. */
    export interface PanelInfo {
        key: string;
        title: string;
        icon: string;
        body?: 'default' | 'full';
    }

    /** What useSidePanel() returns. */
    export interface SidePanelState {
        open: boolean;
        /** '' when none is open. */
        key: string;
        args: Record<string, string | string[]>;
        panel: PanelInfo | null;
        /** What the content set (setTitle / PanelHeaderTitle), else the panel's title. */
        title: string;
        /** The page's record, the context panels read. */
        record: { table: string; sysId: string } | null;
        /** The panels the user may open on this page. */
        panels: PanelInfo[];
        /** Panels show as a sheet. */
        isMobile: boolean;
        /** The layout renders a SidePanelRegion. */
        available: boolean;
        /** The user's resized width for the open panel (px). */
        savedWidth: number | null;
        /** The page's default side panel key ('' = none, or this user can't open it here). */
        defaultKey: string;
        /** The open panel is the page's default panel. */
        isDefault: boolean;
        /** A navigation on the current page: pushes an entry when none is open, replaces when one is. False when a guard cancels. */
        openPanel(key: string, args?: Record<string, string> | string, opts?: { replace?: boolean }): Promise<boolean>;
        /** Goes back when the entry below is the same page without the panel, else replaces. False when nothing is open. */
        close(): Promise<boolean>;
        /** close() when `key` is open, else openPanel(key, args). */
        toggle(key: string, args?: Record<string, string> | string): Promise<boolean>;
        /** Replace the open panel's args (a replace navigation). */
        setArgs(args: Record<string, string> | string): Promise<boolean>;
    }

    /**
     * The portal shell's side panel. Outside a portal shell: an inert closed state.
     * @effects ui
     */
    export function useSidePanel(): SidePanelState;

    /**
     * Inside a side panel's widgets: the panel's key, args and controls; { inPanel: false } elsewhere.
     * @effects context
     */
    export function useSidePanelContent():
        | {
              inPanel: true;
              key: string;
              args: Record<string, string | string[]>;
              panel: PanelInfo;
              close(): Promise<boolean>;
              setArgs(args: Record<string, string> | string): Promise<boolean>;
              setTitle(title: string): void;
          }
        | { inPanel: false };

    /** Props of <SidePanelRegion>. */
    export interface SidePanelRegionProps {
        /** 'push': an aside beside main that slides in while main shrinks; 'overlay': a drawer over the page. Phones always get a sheet. */
        variant?: 'push' | 'overlay';
        /** Default width in px (400). The user's resized width wins, then the panel record's width. */
        width?: number;
        /** Default 280. */
        minWidth?: number;
        /** Default 720. */
        maxWidth?: number;
        /** A drag and keyboard handle on the inner edge (default true). */
        resizable?: boolean;
        /** While no panel is open, a thin rail with this page's panels (default false). */
        rail?: boolean;
        /** Push only: below this main width (px, default 560) the panel opens as an overlay. */
        minMainWidth?: number;
        /** Render the title in the header (default true). */
        showTitle?: boolean;
        className?: string;
        openClassName?: string;
        closedClassName?: string;
    }

    /** Rendered by layouts where the side panel goes (right side only). */
    export function SidePanelRegion(props: SidePanelRegionProps): ReactElement | null;
    /** Panel content → the chrome's title (replaces the panel record's title while mounted). */
    export function PanelHeaderTitle(props: { children?: ReactNode }): ReactElement | null;
    /** Panel content → the header's right-side meta slot. */
    export function PanelHeaderMeta(props: { children?: ReactNode }): ReactElement | null;
    /** Panel content → the panel footer (hidden while empty). */
    export function PanelFooter(props: { children?: ReactNode }): ReactElement | null;

    /* ---------------- Resize handle ---------------- */

    /** Props of <ResizeHandle>. */
    export interface ResizeHandleProps {
        /**
         * The edge of the resized element the handle sits on: 'left' (default) for a right-hand element, where
         * dragging left (or ArrowLeft) widens it; 'right' for a left-hand element, where dragging right widens it.
         */
        side?: 'left' | 'right';
        /** The current width in px: the keyboard steps from it, and it's the separator's aria-valuenow. */
        width: number;
        /** The smallest width in px. */
        min: number;
        /** The largest width in px. */
        max: number;
        /** Every pointer move while dragging, with the clamped width (for a live preview). */
        onResize?: (px: number) => void;
        /** The final width: when a drag ends, and on each resize key (arrows, Home, End). Save it here. */
        onCommit: (px: number) => void;
        /**
         * The resized element: a drag starts from its measured width, and it carries `data-resizing` while
         * dragging (turn width transitions off with `data-[resizing]:transition-none`).
         */
        targetRef?: RefObject<HTMLElement | null>;
        /**
         * With targetRef: a custom property (e.g. '--my-column-width') set on the target to the live width while
         * dragging, without a re-render.
         */
        cssVar?: string;
        /** Arrow-key step in px (default 16). */
        step?: number;
        /** Shift + arrow step in px (default 64). */
        largeStep?: number;
        /** The separator's aria-label (default 'Resize panel'). */
        label?: string;
        /** Extra classes, e.g. another offset from the edge. */
        className?: string;
        /** Other attributes (data-*, id…) go on the separator. */
        [attribute: `data-${string}`]: string | undefined;
    }

    /**
     * The drag and keyboard handle on a resizable edge (RUNTIME_ABI 0.5.0), the one side panels use: a 6px
     * separator straddling the edge with a ring line on hover and focus. It's absolutely positioned, so put it in
     * the resized element (or a wrapper on that edge) with `position: relative`. Arrows move by `step` (Shift:
     * `largeStep`), Home / End go to `min` / `max`.
     * @example
     * const [width, setWidth] = useState(288);
     * const ref = useRef<HTMLDivElement>(null);
     * <div ref={ref} className="relative w-(--col-width) shrink-0" style={{ '--col-width': width + 'px' }}>
     *     <ResizeHandle side="right" width={width} min={240} max={480} targetRef={ref} cssVar="--col-width"
     *         label="Resize the steps column" onCommit={setWidth} />
     * </div>
     */
    export function ResizeHandle(props: ResizeHandleProps): ReactElement;

    /* ---------------- Page tabs ---------------- */

    /**
     * A page tab. Static tabs are declared by the page (never in the URL); opened tabs are added at run time
     * and their keys (`<kind>:<id>`) live in the URL params `tab` / `tabs` / `tabArgs`.
     */
    export interface TabDescriptor {
        key: string;
        /** A registered or page-local kind; static tabs may omit it and give `render`. */
        kind?: string;
        title?: string;
        icon?: string;
        params?: Record<string, string>;
        /** Static tabs: show a close button that calls onClose. Opened tabs: default true (from the kind). */
        closable?: boolean;
        /** The tab it was opened from (the drill-down chain); closing a tab closes its descendants. */
        parent?: string;
        /** Stay mounted (hidden and inert) after the first visit. */
        keepAlive?: boolean;
        badge?: number;
        /** Set by the content (useTab().setDirty). */
        dirty?: boolean;
        /** True for opened (URL) tabs. */
        opened?: boolean;
        /** Static tabs: the content (a component render; hooks are fine). */
        render?: (params: Record<string, string>, tab: TabContentApi) => ReactNode;
        /** Static tabs with closable: the page's own close (e.g. clear a selection). */
        onClose?: () => unknown;
    }

    /** A kind of opened tab. */
    export interface TabKind {
        /** params → the id part of the key (letters, digits, _ . : -). */
        keyOf(params: Record<string, string>): string;
        /** The id part → params, or null when it isn't valid. */
        paramsOf?(id: string): Record<string, string> | null;
        render(params: Record<string, string>, tab: TabContentApi): ReactNode;
        /** A title until the content sets one. */
        title?(params: Record<string, string>): string;
        icon?: string;
        keepAlive?: boolean;
        /** Default true. */
        closable?: boolean;
    }

    /** Options of each tab operation. */
    export interface TabOpOptions {
        /** Override the history rule (deeper = push, sideways / up = replace, closing the active tab = pop). */
        history?: 'push' | 'replace' | 'pop';
        /** navigate() fields that change in the same history entry (page, table, sysId, q, …). */
        target?: Record<string, unknown>;
        /** The active tab's args (packed k=v&k=v or an object). */
        args?: Record<string, string> | string;
        skipGuard?: boolean;
    }

    export interface TabsApi {
        /** Strip order: static tabs, each followed by the opened tabs below it. */
        list: TabDescriptor[];
        active: string;
        activeTab: TabDescriptor | null;
        defaultKey: string;
        /** The active tab's args. */
        args: Record<string, string>;
        /** true: the site route carries the tab params; false: in-memory fallback; null: not known yet. */
        supported: boolean | null;
        /** Opened keys from the URL that no kind could read. */
        invalid: string[];
        open(
            desc: string | (Partial<TabDescriptor> & { kind?: string; params?: Record<string, string> }),
            opts?: TabOpOptions & { activate?: boolean; parent?: string }
        ): Promise<boolean>;
        activate(key: string, opts?: TabOpOptions): Promise<boolean>;
        close(key: string, opts?: TabOpOptions): Promise<boolean>;
        replace(oldKey: string, desc: string | Partial<TabDescriptor>, opts?: TabOpOptions): Promise<boolean>;
        /** Close opened tabs (except `keep`); `activate` picks the active tab ('' = the default). */
        reset(opts?: TabOpOptions & { keep?: string[]; activate?: string }): Promise<boolean>;
        move(key: string, index: number, opts?: TabOpOptions): Promise<boolean>;
        setArgs(args: Record<string, string> | string, opts?: TabOpOptions): Promise<boolean>;
        setMeta(key: string, patch: { title?: string; dirty?: boolean; badge?: number; icon?: string }): void;
        kindOf(kind: string): TabKind | null;
        keyFor(desc: string | Partial<TabDescriptor>): string;
    }

    /** Inside a tab's content. */
    export interface TabContentApi {
        inTab: boolean;
        key: string;
        kind?: string;
        params: Record<string, string>;
        active: boolean;
        args?: Record<string, string>;
        setTitle?(title: string): void;
        setDirty?(dirty: boolean): void;
        setBadge?(badge: number | undefined): void;
        setIcon?(icon: string): void;
        close?(opts?: TabOpOptions): Promise<boolean>;
        activate?(opts?: TabOpOptions): Promise<boolean>;
        openChild?(
            desc: string | Partial<TabDescriptor>,
            opts?: TabOpOptions & { activate?: boolean }
        ): Promise<boolean>;
        setArgs?(args: Record<string, string> | string, opts?: TabOpOptions): Promise<boolean>;
    }

    /**
     * The page's tab set (runtime-only: the component owns it in code; no records, no Studio config).
     * One tab set per page.
     * @effects ui
     */
    export function useTabs(options?: {
        static?: TabDescriptor[];
        kinds?: Record<string, TabKind>;
        /** Opened tabs (default 8). */
        max?: number;
        overflow?: 'replace-oldest' | 'refuse';
        defaultKey?: string;
    }): TabsApi;
    /** Provides a useTabs() result to a strip, the outlet and the tabs' content. */
    export function TabsProvider(props: { value: TabsApi; children?: ReactNode }): ReactElement;
    /**
     * The provided tabs, or null outside a TabsProvider.
     * @effects context
     */
    export function useTabsContext(): TabsApi | null;
    /**
     * Inside a tab's content; { inTab: false } elsewhere.
     * @effects context
     */
    export function useTab(): TabContentApi;
    /** The active tab (and kept-alive ones, hidden). */
    export function TabOutlet(props: { className?: string; style?: Record<string, unknown> }): ReactElement | null;
    /**
     * Register a kind of opened tab for every page; returns an unregister function.
     * @effects ui
     */
    export function registerTabKind(kind: string, def: TabKind): () => void;
    /**
     * `<kind>:<id>`, or '' when malformed.
     * @effects pure
     */
    export function makeTabKey(kind: string, id: string): string;
    /**
     * DOM id of a tab ('tab') or its panel ('panel'), for aria-controls / aria-labelledby.
     * @effects pure
     */
    export function tabDomId(key: string, part?: 'tab' | 'panel'): string;

    /* ---------------- Browser-tab title ---------------- */

    /** Options of useDocumentTitle(). undefined / null = "not mine" (a lower caller's value, or the default, shows). */
    export interface DocumentTitleOptions {
        /** Replaces the {Title} part ('' = none: "{Portal} | ServiceNow"). */
        title?: string | null;
        /** Appended to {Title} with " · " ("Quote builder · Line items"); a detail without a title stands in for it. */
        detail?: string | null;
        /** Put before the whole title ("(3) ", "● "); keep your own trailing space. */
        prefix?: string | null;
    }

    /** Where the {Title} part came from. */
    export type TitleSource = 'widget' | 'entry' | 'navigate' | 'q' | 'page' | 'home' | 'none';

    /** The browser-tab title, in parts. text = "{prefix}{title}{ · detail} | {portal} | {suffix}" (empty parts skipped). */
    export interface TitleParts {
        title: string;
        detail: string;
        prefix: string;
        /** settings.title.name, else the portal's name. */
        portal: string;
        /** The platform's product name ("ServiceNow"), '' when the portal's settings.title.suffix is false. */
        suffix: string;
        source: TitleSource;
        text: string;
        /** This host writes the tab title right now (it owns the URL and is visible, and the kill switch is on). */
        writing: boolean;
    }

    /**
     * Set this component's part of the browser-tab title while it is mounted. With several callers the deepest or most
     * recently mounted wins, field by field (a title resets the detail to its own); unmounting reverts. Side panels and
     * page tabs leave the title alone unless they call it. No-op in Studio's designer preview.
     */
    export function useDocumentTitle(opts?: DocumentTitleOptions): void;
    /**
     * The current title parts (re-renders when they change), or null outside a portal.
     * @effects context
     */
    export function useTitleParts(): TitleParts | null;

    /* ---------------- Formatters ---------------- */

    /** Props of <FormatterSlot>. */
    export interface FormatterSlotProps {
        /** The formatter component's sys_id (the portal's manifest lists the ones that apply). */
        componentId: string;
        /** Passed to the component's default export, next to instanceId and options. */
        props?: Record<string, unknown>;
        /** Rendered when the portal has no such formatter component, or it has no build. */
        fallback?: ReactNode;
    }

    /** Renders a formatter component: loads its build, injects its CSS, provides its instance context and wraps it in an error boundary. */
    export function FormatterSlot(props: FormatterSlotProps): ReactElement | null;

    /**
     * True in Studio (the component preview and the page designer).
     * @effects context
     */
    export function useDesignMode(): boolean;

    /* ---------------- List cell renderers ---------------- */

    /** One list cell renderer row (x_312987_portal_view_config, kind cell_renderer) as the bootstrap carries it. */
    export interface CellRendererRow {
        id: string;
        /** '' = any table (type rules only). */
        table: string;
        /** A field or dot-walk path from `table` ('' for a type rule). */
        field: string;
        /** A type rule's glide internal type ('' for a field row). */
        fieldType: string;
        /** Type rules on references: only references to this table ('' = any). */
        refTable: string;
        /** The kit's component sys_id (a key of CellRendererConfig.kits). */
        kit: string;
        /** Key in the kit's `cellRenderers` export. */
        renderer: string;
        options: Record<string, unknown>;
        /** Extra columns the renderer reads; '.x' is relative to the field, others to the record. */
        requires: string[];
        /** Page sys_ids (empty = every page). */
        pages: string[];
        roles: string[];
        order: number;
        scope: 'portal' | 'all';
    }

    /** The portal's list cell renderers for the signed-in user (roles already applied). */
    export interface CellRendererConfig {
        kits: Record<string, ComponentRef>;
        rows: CellRendererRow[];
        /** Chains (the table, then its parents) of every row table. */
        chains: Record<string, string[]>;
    }

    /**
     * This portal's list cell renderer rows for the user, or null (none apply). Use components:app/cell-renderer.
     * @effects context
     */
    export function useCellRendererConfig(): CellRendererConfig | null;

    /**
     * Loads component builds and returns their module namespaces (named exports + default), keyed by
     * component sys_id; their CSS is injected once. 'empty' = no refs.
     */
    /**
     * Replaces the portal's cell renderer rows for a subtree (Studio previews a draft this way). value null =
     * no renderers at all.
     */
    export function CellRendererConfigProvider(props: {
        value: CellRendererConfig | null;
        children?: ReactNode;
    }): ReactElement;

    export function useComponentNamespaces(refs: ComponentRef[] | null | undefined): {
        status: 'empty' | 'loading' | 'ready';
        namespaces: Record<string, Record<string, any>>;
        error: Error | null;
    };

    // ---- Param conditions (page variants): filter-format strings over URL params ----
    export interface ParamTerm {
        field: string;
        op: string;
        value: string;
    }
    /** groups (^NQ) → AND clauses (^) → OR alternatives (^OR). */
    export type ParamGroups = ParamTerm[][][];
    export type ParamBag = { [name: string]: string | string[] | null | undefined };
    /** The condition builder's string operators, longest first. */
    export const PARAM_OPERATORS: string[];
    export const PARAM_OPERATOR_LABELS: Record<string, string>;
    /** @effects pure */
    export function parseParamCondition(encoded: string | null | undefined): {
        ok: boolean;
        groups: ParamGroups;
        error: string;
    };
    /** @effects pure */
    export function matchParamCondition(
        encoded: string | null | undefined,
        params: ParamBag | null | undefined
    ): boolean;
    /** @effects pure */
    export function explainParamCondition(
        encoded: string | null | undefined,
        params: ParamBag | null | undefined
    ): {
        matched: boolean;
        valid: boolean;
        error: string;
        terms: { group: number; term: string; field: string; op: string; value: string; matched: boolean }[];
    };
    /** @effects pure */
    export function serializeParamCondition(groups: ParamGroups): string;
    /** @effects pure */
    export function paramConditionFields(encoded: string | null | undefined): string[];
}
