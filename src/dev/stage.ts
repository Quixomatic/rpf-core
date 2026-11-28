import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readManifest } from '../workspace/manifest.ts';
import { formatFile } from '../workspace/layout.ts';
import type { Structure, WorkspaceComponent } from './structure.ts';
import type { DevPage, DevPlacement } from '../../../dev-host/src/protocol.ts';
import { cleanStageState, emptyStageState, type StageFile, type StageState } from './stage-protocol.ts';

/**
 * The component stage of `rpf dev` (.plans/component-workspaces.md §5): in a component workspace there is no
 * portal.mjs, so the dev server renders a synthetic one-page portal built from stage.json: one page `stage` with
 * the current component placed in `main` with the stage's options (a layout component becomes the page's layout
 * instead), under the slug of the portal whose theme was picked. Everything else (compile, sheet, proxy, staging)
 * is the normal dev server.
 */

/** The stage file at the workspace root (committed, never pushed: workspace LOCAL_ONLY). */
export const STAGE_FILE = 'stage.json';
/** The slug the stage renders under when no portal's theme is picked. */
export const STAGE_SLUG = 'rpf-stage';
/**
 * The theme the stage renders with when none is picked: a React Portal preset (shadcn's neutral palette). Without
 * any theme the kit's color tokens wouldn't exist and components would render unstyled.
 */
export const STAGE_DEFAULT_THEME = 'shadcn-neutral';

/** The stage page's route (`page-id/stage`). */
export const STAGE_ROUTE = 'stage';

/**
 * True for a component workspace: the manifest says so, or there is no portal.mjs but there are components.
 * @param dir the workspace folder
 */
export function isComponentWorkspace(dir: string): boolean {
    let m = null;
    try {
        m = readManifest(dir);
    } catch {
        m = null;
    }
    if (m && m.kind === 'component') return true;
    if (m && m.kind === 'portal') return false;
    return !existsSync(join(dir, 'portal.mjs')) && existsSync(join(dir, 'components'));
}

/**
 * stage.json as data (missing or broken = empty; every state cleaned).
 * @param dir the workspace folder
 */
export function readStageFile(dir: string): StageFile {
    const f = join(dir, STAGE_FILE);
    let raw: any = null;
    try {
        raw = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
    } catch {
        raw = null;
    }
    const out: StageFile = { components: {} };
    if (raw && typeof raw.current === 'string') out.current = raw.current;
    const comps = raw && raw.components && typeof raw.components === 'object' ? raw.components : {};
    for (const uid of Object.keys(comps)) out.components[uid] = cleanStageState(comps[uid]);
    return out;
}

/**
 * Writes stage.json (sorted components, the workspace's Prettier style), only when the content changes, so the
 * watcher doesn't rebuild for a no-op save.
 * @param dir the workspace folder
 * @param file the stage file
 * @returns true when the file changed
 */
export async function writeStageFile(dir: string, file: StageFile): Promise<boolean> {
    const comps: Record<string, StageState> = {};
    for (const uid of Object.keys(file.components).sort()) comps[uid] = file.components[uid];
    const body = { current: file.current, components: comps };
    const text = await formatFile(STAGE_FILE, JSON.stringify(body, null, 4) + '\n');
    const f = join(dir, STAGE_FILE);
    if (existsSync(f) && readFileSync(f, 'utf8') === text) return false;
    writeFileSync(f, text, 'utf8');
    return true;
}

/**
 * The component the stage shows: the asked one if it is in the workspace, else stage.json's current, else the
 * first component (uniqueId order). '' when the workspace has none.
 * @param components the workspace components
 * @param file stage.json
 * @param asked a uniqueId from the request (?c=)
 */
export function currentComponent(components: Map<string, WorkspaceComponent>, file: StageFile, asked?: string): string {
    if (asked && components.has(asked)) return asked;
    if (file.current && components.has(file.current)) return file.current;
    return Array.from(components.keys()).sort()[0] || '';
}

/** The state of one component (an empty one when stage.json has none). */
export function stateOf(file: StageFile, uid: string): StageState {
    return file.components[uid] ? cleanStageState(file.components[uid]) : emptyStageState();
}

/**
 * The synthetic portal of the stage, in the dev server's Structure shape.
 * @param components the workspace components
 * @param uid the component shown ('' = none)
 * @param state its stage state
 * @param themeKey the theme to render with ('' = none: the kit's defaults)
 * @param id the component's instance sys_id ('' when it isn't on the instance)
 */
export function stageStructure(
    components: Map<string, WorkspaceComponent>,
    uid: string,
    state: StageState,
    themeKey: string
): Structure & { stage: { component: string; kind: string; note: string } } {
    const comp = uid ? components.get(uid) : undefined;
    const kind = comp ? comp.kind : '';
    const used = new Set<string>();
    const regions: Record<string, DevPlacement[]> = {};
    let layout: string | null = null;
    let note = '';
    if (!comp) note = 'This workspace has no components yet: rpf new component <namespace>/<key>';
    else if (kind === 'layout') {
        // A layout is the page's layout: its regions stay empty (the stage shows the frame itself).
        layout = uid;
        used.add(uid);
    } else if (kind === 'utility') note = `${uid} is a utility: it exports code, so there is nothing to render`;
    else {
        used.add(uid);
        regions.main = [
            {
                // A local placement: server calls run staged (D5), never through an instance placement.
                id: `local:placement:page:${STAGE_ROUTE}/stage`,
                unit: `placement:page:${STAGE_ROUTE}/stage`,
                key: 'stage',
                region: 'main',
                order: 0,
                component: uid,
                options: { ...state.options },
                classes: '',
                layout: {},
                style: {},
                roles: [],
            },
        ];
    }
    const page: DevPage = {
        id: `local:page:${STAGE_ROUTE}`,
        route: STAGE_ROUTE,
        title: comp ? comp.name : 'Stage',
        order: 0,
        roles: [],
        layout,
        layoutOptions: {},
        contentWidth: 'full',
        defaultPanel: null,
        regions,
        variants: [],
    };
    const slug = state.themePortal || STAGE_SLUG;
    return {
        def: null,
        slug,
        name: comp ? `${comp.name} (stage)` : 'rpf stage',
        home: STAGE_ROUTE,
        settings: { contentWidth: 'full' },
        roles: [],
        theme: themeKey,
        layout: null,
        layoutOptions: {},
        regions: {},
        pages: [page],
        panels: [],
        menus: {},
        cellRenderers: [],
        components: used,
        stage: { component: uid, kind, note },
    };
}
