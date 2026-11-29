import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { importPortal } from '../workspace/layout.ts';
import { decompose } from '../workspace/units.ts';
import type {
    DevCellRenderer,
    DevDefaultPanel,
    DevMenuItem,
    DevPage,
    DevPanel,
    DevPlacement,
    DevVariant,
} from '../../../dev-host/src/protocol.ts';

/**
 * portal.mjs → the dev host's structure (.plans/rpf-dev-and-forge.md §7.2). Pure data mapping from the workspace's
 * own file format (forge-core serialize.ts writes it) to the dev host protocol, plus the instance sys_ids the
 * workspace manifest records for each unit (placement:<owner>/<key>, page:<route>, …), so server calls can use
 * real placements when they exist on the instance.
 */

/** A portal.mjs component reference ('list-view' = app/list-view) → uniqueId. */
export const uidOf = (c: string): string => (String(c).includes('/') ? String(c) : 'app/' + String(c));

/** Role lists in portal.mjs are comma-separated strings (or arrays). */
export function roleList(v: unknown): string[] {
    if (Array.isArray(v)) return v.map(String).filter(Boolean);
    return String(v || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
}

const obj = (v: unknown): Record<string, unknown> =>
    v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

export interface Structure {
    def: any;
    slug: string;
    name: string;
    home: string;
    settings: Record<string, unknown>;
    roles: string[];
    theme: string;
    layout: string | null;
    layoutOptions: Record<string, unknown>;
    regions: Record<string, DevPlacement[]>;
    pages: DevPage[];
    panels: DevPanel[];
    menus: Record<string, { key: string; name: string; items: DevMenuItem[] }>;
    cellRenderers: DevCellRenderer[];
    /** Every component uniqueId the structure names. */
    components: Set<string>;
}

/**
 * The ids of every item in the instance's menus for the signed-in user (bootstrap `menus`, already resolved: roles,
 * user criteria, condition scripts, page access).
 * @param menus bootstrap `menus` (menu key → NavItem trees with `children`)
 * @returns the item ids (instance sys_ids)
 */
export function instanceMenuIds(menus: unknown): Set<string> {
    const out = new Set<string>();
    const walk = (list: unknown) => {
        for (const it of Array.isArray(list) ? list : []) {
            if (!it || typeof it !== 'object') continue;
            if ((it as any).id) out.add(String((it as any).id));
            walk((it as any).children);
        }
    };
    if (menus && typeof menus === 'object') for (const k of Object.keys(menus)) walk((menus as any)[k]);
    return out;
}

/**
 * Menus with the instance's verdict on items rpf can't evaluate (K4): an item flagged `instanceAudience` that exists
 * on the instance is kept only when the instance's own menus for this user hold it. Items that exist only locally
 * (no instance id) stay visible, the documented approximation. Roles and page access stay local, so a local role
 * edit still shows.
 * @param menus the structure's menus
 * @param visible instanceMenuIds of the bootstrap, null when the portal isn't on the instance (nothing changes)
 * @returns the menus to render, and how many items the instance hid
 */
export function applyInstanceAudience(
    menus: Structure['menus'],
    visible: Set<string> | null
): { menus: Structure['menus']; hidden: number } {
    if (!visible) return { menus, hidden: 0 };
    let hidden = 0;
    const filter = (list: DevMenuItem[]): DevMenuItem[] =>
        list
            .filter((it) => {
                // A local item keeps its `item:…` unit key as its id; instance items carry their sys_id.
                const onInstance = /^[0-9a-f]{32}$/.test(it.id);
                if (!it.instanceAudience || !onInstance || visible.has(it.id)) return true;
                hidden++;
                return false;
            })
            .map((it) => (it.children.length ? { ...it, children: filter(it.children) } : it));
    const out: Structure['menus'] = {};
    for (const k of Object.keys(menus)) out[k] = { ...menus[k], items: filter(menus[k].items) };
    return { menus: out, hidden };
}

/**
 * Reads portal.mjs and maps it.
 * @param dir the workspace folder
 * @param ids unit key → instance sys_id (from forge.workspace.json), {} when the portal isn't on the instance
 */
export async function readStructure(dir: string, ids: Record<string, string>): Promise<Structure> {
    const def = await importPortal(join(dir, 'portal.mjs'));
    const used = new Set<string>();
    const idOf = (unit: string) => ids[unit] || 'local:' + unit;
    // The manifest keys placements as push does (units.ts: keyless ones as <parent>/<region>/<c>#n per owner),
    // which differs from the dev unit below (<uid>#<index>): look the instance id up by the placement object's
    // own manifest key, so a pushed keyless placement runs through the real routes instead of always staged.
    const manifestKey = new Map<unknown, string>();
    try {
        for (const u of decompose(def).units.values()) if (u.kind === 'placement') manifestKey.set(u.node, u.key);
    } catch {
        // A file decompose can't read keeps the dev units alone.
    }

    /** Placements of one owner (portal, page:<route>, variant:<route>#<key>, panel:<key>), by region. */
    const placements = (list: unknown, owner: string, defaultRegion: string): Record<string, DevPlacement[]> => {
        const out: Record<string, DevPlacement[]> = {};
        const arr = Array.isArray(list) ? list : [];
        arr.forEach((w: any, i: number) => {
            if (!w || w.active === false) return;
            const uid = uidOf(w.c);
            used.add(uid);
            const key = String(w.key || `${uid}#${i + 1}`);
            const unit = `placement:${owner}/${key}`;
            const mk = manifestKey.get(w);
            const p: DevPlacement = {
                id: (mk && ids[mk]) || idOf(unit),
                unit,
                key,
                region: String(w.region || defaultRegion),
                order: Number(w.order) || 0,
                component: uid,
                options: obj(w.options),
                classes: String(w.classes || ''),
                layout: obj(w.layout),
                style: obj(w.style),
                roles: roleList(w.roles),
            };
            if (w.children && typeof w.children === 'object') {
                const kids: Record<string, DevPlacement[]> = {};
                for (const zone of Object.keys(w.children)) {
                    const sub = placements(w.children[zone], owner, zone);
                    for (const r of Object.keys(sub)) kids[r] = (kids[r] || []).concat(sub[r]);
                }
                p.children = kids;
            }
            (out[p.region] = out[p.region] || []).push(p);
        });
        for (const r of Object.keys(out)) out[r].sort((a, b) => a.order - b.order);
        return out;
    };

    const defaultPanel = (dp: unknown): DevDefaultPanel | null => {
        if (!dp) return null;
        if (typeof dp === 'string') return { key: dp, args: {}, mobile: false };
        const o = obj(dp);
        const args: Record<string, string> = {};
        for (const [k, v] of Object.entries(obj(o.args))) args[k] = String(v);
        return { key: String(o.key || ''), args, mobile: o.mobile === true };
    };

    const layout = def.layout ? uidOf(def.layout) : null;
    if (layout) used.add(layout);

    const pages: DevPage[] = (Array.isArray(def.pages) ? def.pages : [])
        .filter((p: any) => p && p.active !== false)
        .map((p: any): DevPage => {
            const route = String(p.route || '');
            const owner = `page:${route}`;
            const pl = p.layout ? uidOf(p.layout) : null;
            if (pl) used.add(pl);
            const variants: DevVariant[] = (Array.isArray(p.variants) ? p.variants : [])
                .filter((v: any) => v && v.active !== false)
                .map((v: any): DevVariant => {
                    const vo = `variant:${route}#${v.key}`;
                    const vl = v.layout ? uidOf(v.layout) : null;
                    if (vl) used.add(vl);
                    return {
                        id: idOf(vo),
                        key: String(v.key),
                        name: String(v.name || v.key),
                        title: String(v.title || p.title || p.name || route),
                        order: Number(v.order) || 0,
                        roles: roleList(v.roles),
                        condition: String(v.condition || ''),
                        layout: vl,
                        layoutOptions: obj(v.layoutOptions),
                        // A variant's 'inherit' means the portal default, not the base page's width (content-width.md).
                        contentWidth: String(v.contentWidth || 'inherit'),
                        defaultPanel: defaultPanel(v.defaultPanel),
                        regions: placements(v.widgets, vo, 'main'),
                    };
                })
                .sort((a: DevVariant, b: DevVariant) => a.order - b.order);
            return {
                id: idOf(owner),
                route,
                title: String(p.title || p.name || route),
                order: Number(p.order) || 0,
                roles: roleList(p.roles),
                layout: pl,
                layoutOptions: obj(p.layoutOptions),
                contentWidth: String(p.contentWidth || 'inherit'),
                defaultPanel: defaultPanel(p.defaultPanel),
                regions: placements(p.widgets, owner, 'main'),
                variants,
            };
        });

    const panels: DevPanel[] = (Array.isArray(def.panels) ? def.panels : [])
        .filter((p: any) => p && p.active !== false)
        .map((p: any): DevPanel => {
            const owner = `panel:${p.key}`;
            return {
                id: idOf(owner),
                key: String(p.key),
                title: String(p.title || p.key),
                icon: String(p.icon || ''),
                order: Number(p.order) || 0,
                pages: Array.isArray(p.pages) ? p.pages.map(String) : [],
                width: String(p.width || ''),
                body: p.body === 'full' ? 'full' : 'default',
                roles: roleList(p.roles),
                regions: placements(p.widgets, owner, 'main'),
            };
        })
        .sort((a: DevPanel, b: DevPanel) => a.order - b.order);

    /** Whether a portal.mjs node carries user criteria (availableFor / notAvailableFor). */
    const hasCriteria = (n: any) =>
        !!n &&
        ((Array.isArray(n.availableFor) && n.availableFor.length > 0) ||
            (Array.isArray(n.notAvailableFor) && n.notAvailableFor.length > 0));
    // Pages with user criteria: the instance hides their menu items from users the criteria exclude.
    const criteriaPages = new Set<string>();
    for (const p of Array.isArray(def.pages) ? def.pages : []) if (hasCriteria(p)) criteriaPages.add(String(p.route));

    /** Menu items as written (type inferred from the field that's set). */
    const items = (list: unknown, path: string): DevMenuItem[] =>
        (Array.isArray(list) ? list : [])
            // Dynamic items (a `script` that builds items) aren't evaluated by the runtime yet: it drops them.
            .filter((it: any) => it && it.active !== false && it.type !== 'dynamic')
            .slice()
            .sort((a: any, b: any) => (Number(a.order) || 0) - (Number(b.order) || 0))
            .map((it: any): DevMenuItem => {
                const type: DevMenuItem['type'] = it.page
                    ? 'page'
                    : it.panel
                      ? 'panel'
                      : it.route !== undefined
                        ? 'route'
                        : it.url
                          ? 'url'
                          : it.type === 'separator'
                            ? 'separator'
                            : 'group';
                const label = String(it.label || '');
                const id = `item:${path}/${label || type}`;
                return {
                    id: ids[id] || id,
                    type,
                    label,
                    icon: it.icon,
                    badge: it.badge,
                    tooltip: it.tooltip,
                    page: it.page,
                    route: it.route,
                    url: it.url,
                    panel: it.panel,
                    params: it.params,
                    query: it.query,
                    record: it.record,
                    portal: it.portal,
                    target: it.target,
                    match: it.match,
                    collapsed: it.collapsed === true,
                    roles: roleList(it.roles),
                    instanceAudience:
                        !!String(it.condition || '').trim() ||
                        hasCriteria(it) ||
                        (!!it.page && criteriaPages.has(String(it.page))) ||
                        undefined,
                    children: items(it.children, `${path}/${label}`),
                };
            });
    const menus: Structure['menus'] = {};
    for (const m of Array.isArray(def.menus) ? def.menus : []) {
        if (!m || m.active === false) continue;
        menus[m.key] = { key: String(m.key), name: String(m.name || m.key), items: items(m.items, m.key) };
    }

    // Form formatter components the portal maps (record forms load them by component sys_id).
    for (const f of Array.isArray(def.formatters) ? def.formatters : [])
        if (f && f.active !== false && f.c) used.add(uidOf(f.c));

    const cellRenderers: DevCellRenderer[] = (Array.isArray(def.cellRenderers) ? def.cellRenderers : [])
        .filter((r: any) => r && r.active !== false && r.c)
        .map((r: any, i: number): DevCellRenderer => {
            const kit = uidOf(r.c);
            used.add(kit);
            const unit = `cellRenderer:${r.table || ''}/${r.field || r.fieldType || ''}/${r.renderer}`;
            return {
                id: ids[unit] || `local:${unit}#${i}`,
                table: String(r.table || ''),
                field: String(r.field || ''),
                fieldType: String(r.fieldType || ''),
                refTable: String(r.refTable || ''),
                kit,
                renderer: String(r.renderer || ''),
                options: obj(r.options),
                requires: Array.isArray(r.requires) ? r.requires.map(String) : [],
                pages: Array.isArray(r.pages) ? r.pages.map(String) : [],
                roles: roleList(r.roles),
                order: Number(r.order) || 0,
                scope: 'portal',
            };
        });

    return {
        def,
        slug: String(def.slug),
        name: String(def.name || def.slug),
        home: String(def.home || ''),
        settings: obj(def.settings),
        roles: roleList(def.roles),
        theme: String(def.theme || ''),
        layout,
        layoutOptions: obj(obj(def.settings).layoutOptions),
        regions: placements(def.portalWidgets, 'portal', 'main'),
        pages,
        panels,
        menus,
        cellRenderers,
        components: used,
    };
}

/** A workspace component: its folder and component.json meta. */
export interface WorkspaceComponent {
    uniqueId: string;
    dir: string;
    name: string;
    kind: string;
    serverMode: string;
    defaults: Record<string, unknown>;
    regions: { name: string; acceptsContributions: boolean; label?: string }[];
    /** options.schema.json, when present. */
    optionsSchema: Record<string, unknown> | null;
}

/** Option name → `x-css-var` custom property, from an options schema's top-level properties. */
export function cssVarsOf(schema: unknown): Record<string, string> {
    const out: Record<string, string> = {};
    const props = schema && typeof schema === 'object' ? (schema as any).properties : null;
    if (!props || typeof props !== 'object') return out;
    for (const [k, v] of Object.entries(props)) {
        const name = v && typeof v === 'object' ? (v as any)['x-css-var'] : '';
        if (typeof name === 'string' && /^--[A-Za-z0-9_-]+$/.test(name)) out[k] = name;
    }
    return out;
}

/** Every component under `components/@<ns>/<key>/` (component.json present). */
export function workspaceComponents(dir: string): Map<string, WorkspaceComponent> {
    const out = new Map<string, WorkspaceComponent>();
    const root = join(dir, 'components');
    if (!existsSync(root)) return out;
    for (const nsDir of readdirSync(root)) {
        if (!nsDir.startsWith('@')) continue;
        const ns = nsDir.slice(1);
        for (const key of readdirSync(join(root, nsDir))) {
            const cdir = join(root, nsDir, key);
            const cj = join(cdir, 'component.json');
            if (!existsSync(cj)) continue;
            let meta: any = {};
            try {
                meta = JSON.parse(readFileSync(cj, 'utf8'));
            } catch {
                meta = {};
            }
            let regions: WorkspaceComponent['regions'] = [];
            const rj = join(cdir, 'regions.json');
            if (existsSync(rj)) {
                try {
                    regions = JSON.parse(readFileSync(rj, 'utf8'));
                } catch {
                    regions = [];
                }
            } else if (Array.isArray(meta.regions)) regions = meta.regions;
            let optionsSchema: Record<string, unknown> | null = null;
            const sj = join(cdir, 'options.schema.json');
            if (existsSync(sj)) {
                try {
                    optionsSchema = JSON.parse(readFileSync(sj, 'utf8'));
                } catch {
                    optionsSchema = null;
                }
            }
            const uid = `${ns}/${key}`;
            out.set(uid, {
                uniqueId: uid,
                dir: cdir,
                name: String(meta.name || uid),
                kind: String(meta.kind || 'widget'),
                serverMode: String(meta.serverMode || 'none'),
                defaults: obj(meta.defaults),
                regions: Array.isArray(regions) ? regions : [],
                optionsSchema,
            });
        }
    }
    return out;
}
