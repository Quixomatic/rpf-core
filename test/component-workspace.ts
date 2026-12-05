/**
 * Component-only workspaces without an instance (.plans/component-workspaces.md): the manifest kind, the tracked
 * component list, a pull and three-way status against a fake component snapshot (fresh, local edit, new local
 * component, instance change, foreign and missing components), the push dry run's chunk shape, and the stage's
 * structure, state cleaning, URL and options form.
 *
 *   bun run test/component-workspace.ts
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pull } from '#src/workspace/pull.ts';
import { analyze, report } from '#src/workspace/status.ts';
import { dryRunPush } from '#src/workspace/push.ts';
import { applyOps } from '#src/workspace/resolve.ts';
import { readManifest, writeManifest, isComponentManifest, type Manifest } from '#src/workspace/manifest.ts';
import { configureWorkspace } from '#src/workspace/layout.ts';
import { localComponentIds, trackedComponents } from '#src/workspace/tracked.ts';
import { decompose } from '#src/workspace/units.ts';
import { currentComponent, isComponentWorkspace, stageStructure, STAGE_SLUG } from '#src/dev/stage.ts';
import { cleanStageState, stageUrl, stageWidthPx } from '#src/dev/stage-protocol.ts';
import { workspaceComponents } from '#src/dev/structure.ts';
import { stageFields, parseFieldValue, fieldText } from '#src/dev/schema-fields.ts';

let failures = 0;

/**
 * Records one check.
 * @param label what is checked
 * @param cond the result
 * @param detail printed on failure
 */
function ok(label: string, cond: unknown, detail?: unknown): void {
    if (!cond) failures++;
    console.log(
        `${cond ? 'PASS' : 'FAIL'}  ${label}${cond ? '' : '  ' + String(JSON.stringify(detail)).slice(0, 600)}`
    );
}

/** The field lists of the two component tables (src/server/forge/workspace.ts SCHEMA). */
const SCHEMA = {
    x_312987_portal_component: {
        fields: [
            'name',
            'namespace',
            'key',
            'unique_id',
            'kind',
            'description',
            'placeable',
            'active',
            'client_script',
            'css',
            'tailwind',
            'script',
            'server_mode',
            'options_schema_json',
            'default_options_json',
            'regions_json',
            'exports_json',
        ],
        booleans: ['placeable', 'active', 'tailwind'],
    },
    x_312987_portal_source_file: { fields: ['component', 'path', 'target', 'content_text'], booleans: [] },
};

const APP = { id: 'a'.repeat(32), scope: 'x_acme_kit', name: 'Acme kit' };
const SET = { id: 'b'.repeat(32), name: 'Acme components' };

/** A component as the component snapshot returns it (content=true). */
function comp(uid: string, n: number, main: string, extra: Record<string, string> = {}): any {
    return {
        table: 'x_312987_portal_component',
        id: String(n).padStart(32, 'c'),
        scope: APP.id,
        modCount: 3,
        updatedOn: '2026-11-28 10:00:00',
        updatedBy: 'admin',
        hash: 'h-' + uid + '-' + main.length,
        uniqueId: uid,
        revision: 4,
        files: [],
        fields: {
            name: uid.split('/')[1],
            namespace: uid.split('/')[0],
            key: uid.split('/')[1],
            unique_id: uid,
            kind: 'widget',
            description: '',
            tailwind: 'true',
            server_mode: 'none',
            placeable: 'true',
            active: 'true',
            regions_json: '',
            default_options_json: '{"title":"Hi"}',
            exports_json: '',
            client_script: main,
            css: '',
            script: '',
            options_schema_json: '',
            ...extra,
        },
    };
}

/** A fake Forge client answering GET /workspace/snapshot in component mode from a mutable component list. */
function fakeClient(state: { comps: any[]; foreign?: { uid: string; app: string }[] }) {
    const asked: any[] = [];
    return {
        asked,
        client: {
            get: async (path: string, q: any) => {
                if (path !== '/workspace/snapshot') throw new Error('unexpected GET ' + path);
                asked.push(q);
                if (q.portal) throw new Error('a component workspace asked for a portal');
                const want = String(q.components || '')
                    .split(',')
                    .filter(Boolean);
                const items = state.comps.filter((c) => want.includes(c.uniqueId));
                return {
                    format: 1,
                    kind: 'component',
                    reactPortal: '1.73.0',
                    instance: 'https://dev000.service-now.com',
                    user: 'admin',
                    portal: null,
                    app: APP,
                    missing: want.filter(
                        (u) =>
                            !state.comps.some((c) => c.uniqueId === u) &&
                            !(state.foreign || []).some((f) => f.uid === u)
                    ),
                    foreign: (state.foreign || []).filter((f) => want.includes(f.uid)),
                    schema: SCHEMA,
                    records: [],
                    theme: null,
                    criteria: [],
                    images: [],
                    updateSets: [SET],
                    usage: {},
                    components: { total: items.length, offset: 0, items, next: null },
                    refs: {},
                };
            },
            post: async () => {
                throw new Error('no writes in this test');
            },
        } as any,
    };
}

const root = mkdtempSync(join(tmpdir(), 'rpf-cw-'));
configureWorkspace({ repo: '', apps: root, prettierConfigFrom: '', tsc: '', hostTypes: '', typesFrom: '' });
try {
    /* ---------- manifest ---------- */
    const mdir = join(root, 'm');
    mkdirSync(mdir);
    const m: Manifest = { format: 1, kind: 'component', ignore: [], images: [], instances: {} };
    await writeManifest(mdir, m);
    const back = readManifest(mdir);
    ok('manifest keeps kind component', back && back.kind === 'component' && isComponentManifest(back), back);
    writeFileSync(join(mdir, 'forge.workspace.json'), JSON.stringify({ format: 1, kind: 'page', instances: {} }));
    let refused = '';
    try {
        readManifest(mdir);
    } catch (e) {
        refused = String((e as Error).message);
    }
    ok('unknown kind refused', /unknown kind/.test(refused), refused);
    writeFileSync(join(mdir, 'forge.workspace.json'), JSON.stringify({ format: 1, instances: {} }));
    ok('portal manifest has no kind', !isComponentManifest(readManifest(mdir)));
    ok('decompose(null) is empty', decompose(null).units.size === 0);

    /* ---------- pull (fresh) ---------- */
    const state = {
        comps: [comp('acme/card', 1, 'export default function Card() {\n    return <div>card</div>;\n}\n')],
    };
    const f = fakeClient(state);
    const dir = join(root, 'kit');
    const r: any = await pull(f.client, { app: APP.scope, components: ['acme/card'], out: dir, updateSet: SET.name });
    ok('fresh pull', r.mode === 'fresh' && r.kind === 'component', r);
    ok(
        'asked app + components, no portal',
        f.asked[0].app === APP.scope && f.asked[0].components === 'acme/card' && !f.asked[0].portal,
        f.asked[0]
    );
    ok(
        'component files written',
        existsSync(join(dir, 'components/@acme/card/main.tsx')) &&
            existsSync(join(dir, 'components/@acme/card/component.json'))
    );
    ok('no portal.mjs', !existsSync(join(dir, 'portal.mjs')));
    ok('base marker written', existsSync(join(dir, '.forge/base/.base')));
    ok(
        'pull wrote the editor types (tsconfig.json, .forge/types)',
        r.types &&
            r.types.tsconfig === 'written' &&
            existsSync(join(dir, 'tsconfig.json')) &&
            existsSync(join(dir, '.forge/types/tsconfig.base.json')),
        r.types
    );
    const man = readManifest(dir)!;
    const inst = Object.values(man.instances)[0];
    ok(
        'manifest: component kind, app, set, list',
        man.kind === 'component' &&
            inst.app.id === APP.id &&
            inst.updateSet.id === SET.id &&
            (inst.components || []).join() === 'acme/card',
        { kind: man.kind, inst }
    );
    ok('detected as a component workspace', isComponentWorkspace(dir));

    /* ---------- status ---------- */
    let a = await analyze(dir, f.client);
    ok('status clean after pull', report(a).clean === true, report(a));
    writeFileSync(
        join(dir, 'components/@acme/card/main.tsx'),
        'export default function Card() {\n    return <div>edited</div>;\n}\n'
    );
    mkdirSync(join(dir, 'components/@acme/new-one'), { recursive: true });
    writeFileSync(join(dir, 'components/@acme/new-one/component.json'), '{ "name": "New one", "kind": "widget" }\n');
    writeFileSync(
        join(dir, 'components/@acme/new-one/main.tsx'),
        'export default function N() {\n    return null;\n}\n'
    );
    writeFileSync(join(dir, 'stage.json'), '{ "components": {} }\n');
    ok(
        'tracked = list + base + local folders',
        trackedComponents(dir, inst).join() === 'acme/card,acme/new-one',
        trackedComponents(dir, inst)
    );
    ok('local component ids', localComponentIds(dir).join() === 'acme/card,acme/new-one');
    a = await analyze(dir, f.client);
    const rep: any = report(a);
    const ids = a.entries.filter((e) => e.state === 'local').map((e) => e.id);
    ok('local edit seen', ids.includes('components/@acme/card/main.tsx'), ids);
    ok('new local component seen', ids.includes('components/@acme/new-one/main.tsx'), ids);
    ok(
        'stage.json is local-only (not untracked, not a change)',
        !a.untracked.includes('stage.json') && !ids.includes('stage.json'),
        a.untracked
    );
    ok(
        'the new component was asked for',
        String(f.asked[f.asked.length - 1].components)
            .split(',')
            .includes('acme/new-one')
    );
    void rep;

    /* ---------- push dry run: chunk shape ---------- */
    const posts: any[] = [];
    const pc: any = {
        ...f.client,
        post: async (path: string, body: any) => {
            posts.push({ path, body });
            return {
                result: {
                    plan: {
                        hash: 'p1',
                        summary: 'Component push',
                        creates: [],
                        updates: [],
                        deactivates: [],
                        warnings: [],
                    },
                    dryRun: true,
                },
            };
        },
    };
    await dryRunPush(pc, { workspace: dir }).catch((e: any) => posts.push({ error: String(e && e.message) }));
    const body = posts.find((x) => x.path === '/write/apply_workspace');
    ok(
        'push sends components, not a portal',
        body &&
            !body.body.portal &&
            (body.body.components || []).join() === 'acme/card,acme/new-one' &&
            body.body.targetApp === APP.id &&
            body.body.updateSet === SET.id,
        posts
    );
    ok(
        'push carries only component tables',
        body && body.body.records.every((r: any) => /_component$|_source_file$/.test(r.table)),
        body && body.body.records.map((r: any) => r.table)
    );
    ok(
        'new component is a create',
        body && body.body.records.some((r: any) => !r.id && r.fields.unique_id === 'acme/new-one'),
        body && body.body.records
    );

    /* ---------- instance change ---------- */
    rmSync(join(dir, 'components/@acme/new-one'), { recursive: true });
    writeFileSync(
        join(dir, 'components/@acme/card/main.tsx'),
        readFileSync(join(dir, '.forge/base/components/@acme/card/main.tsx'))
    );
    state.comps[0] = comp(
        'acme/card',
        1,
        'export default function Card() {\n    return <div>changed on the instance</div>;\n}\n'
    );
    state.comps[0].modCount = 4;
    state.comps[0].revision = 5;
    a = await analyze(dir, f.client);
    const inS = a.entries.filter((e) => e.state === 'instance').map((e) => e.id);
    ok(
        'instance change seen',
        inS.includes('components/@acme/card/main.tsx'),
        a.entries.filter((e) => e.state !== 'clean')
    );

    /* ---------- converged → rebased (what a push does after writing) ---------- */
    const pushed = 'export default function Card() {\n    return <div>pushed</div>;\n}\n';
    writeFileSync(join(dir, 'components/@acme/card/main.tsx'), pushed);
    state.comps[0] = comp('acme/card', 1, pushed);
    state.comps[0].modCount = 5;
    state.comps[0].revision = 6;
    a = await analyze(dir, f.client, { full: true });
    const conv = a.entries.filter((e) => e.state === 'converged');
    ok(
        'push result reads as converged',
        conv.some((e) => e.id === 'components/@acme/card/main.tsx'),
        a.entries.filter((e) => e.state !== 'clean')
    );
    await applyOps(
        a,
        f.client,
        conv.map((e) => ({ e, local: 'keep' as const })),
        { instState: { syncedBy: 'push' } }
    );
    ok('rebase writes no portal.mjs', !existsSync(join(dir, '.forge/base/portal.mjs')));
    a = await analyze(dir, f.client);
    ok(
        'clean after the rebase',
        report(a).clean === true,
        a.entries.filter((e) => e.state !== 'clean')
    );

    /* ---------- foreign / missing ---------- */
    const f2 = fakeClient({ comps: [], foreign: [{ uid: 'app/list-view', app: 'x_312987_portal' }] });
    let msg = '';
    try {
        await pull(f2.client, {
            app: APP.scope,
            components: ['app/list-view'],
            out: join(root, 'k2'),
            updateSet: SET.name,
        });
    } catch (e) {
        msg = String((e as Error).message);
    }
    ok('foreign component refused', /Not in x_acme_kit: app\/list-view \(x_312987_portal\)/.test(msg), msg);
    msg = '';
    try {
        await pull(f2.client, {
            app: APP.scope,
            components: ['acme/ghost'],
            out: join(root, 'k3'),
            updateSet: SET.name,
        });
    } catch (e) {
        msg = String((e as Error).message);
    }
    ok('missing component refused', /No component acme\/ghost/.test(msg), msg);

    /* ---------- the stage ---------- */
    const comps = workspaceComponents(dir);
    const st = cleanStageState({
        options: { title: 'X' },
        params: { table: 'incident', sysId: 'x', bogus: 1, q: [['tab', 'notes'], [3]] },
        width: 'tablet',
        mode: 'dark',
        themePortal: 'sp',
    });
    ok(
        'state cleaned',
        st.params.table === 'incident' &&
            !(st.params as any).bogus &&
            (st.params.q || []).length === 1 &&
            st.width === 'tablet' &&
            st.mode === 'dark',
        st
    );
    ok('bad width falls back to full', cleanStageState({ width: 'huge' }).width === 'full');
    ok(
        'custom width clamped',
        stageWidthPx(99999) === 3840 && stageWidthPx(10) === 240 && stageWidthPx('phone') === 390
    );
    ok(
        'stage URL in the UIB params format',
        stageUrl('sp', st.params) ===
            '/x/312987/portal/site/sp/params/page-id/stage/table/incident/sys-id/x/q/tab%3Dnotes',
        stageUrl('sp', st.params)
    );
    const s = stageStructure(comps, 'acme/card', st, 'sp-light');
    const pl = s.pages[0].regions.main[0];
    ok(
        'stage page with the placement and options',
        s.pages[0].route === 'stage' &&
            pl.component === 'acme/card' &&
            pl.options.title === 'X' &&
            pl.id.startsWith('local:'),
        s.pages[0]
    );
    ok('stage slug = theme portal', s.slug === 'sp' && s.theme === 'sp-light');
    ok('no portal = rpf-stage', stageStructure(comps, 'acme/card', cleanStageState({}), '').slug === STAGE_SLUG);
    const lay = new Map(comps);
    lay.set('acme/shell', { ...comps.get('acme/card')!, uniqueId: 'acme/shell', kind: 'layout' });
    const ls = stageStructure(lay, 'acme/shell', st, '');
    ok('a layout is the page layout', ls.pages[0].layout === 'acme/shell' && !ls.pages[0].regions.main, ls.pages[0]);
    const ut = new Map(comps);
    ut.set('acme/util', { ...comps.get('acme/card')!, uniqueId: 'acme/util', kind: 'utility' });
    ok('a utility gets a note', /utility/.test(stageStructure(ut, 'acme/util', st, '').stage.note));
    ok(
        'current: asked, then file, then first',
        currentComponent(comps, { components: {}, current: 'acme/nope' }, '') === 'acme/card' &&
            currentComponent(lay, { components: {}, current: 'acme/shell' }) === 'acme/shell'
    );

    /* ---------- options form ---------- */
    const fields = stageFields(
        {
            properties: {
                title: { type: 'string', title: 'Title', default: 'Hi' },
                size: { type: 'string', enum: ['sm', 'lg'], enumNames: ['Small', 'Large'] },
                count: { type: 'integer', minimum: 1 },
                show: { type: 'boolean' },
                tags: { type: 'array', items: { type: 'string' } },
                cfg: { type: 'object' },
                tone: {
                    type: 'string',
                    oneOf: [
                        { const: 'a', title: 'Alpha' },
                        { const: 'b', title: 'Beta' },
                    ],
                },
            },
        },
        { title: 'Hi', extra: 5 }
    );
    ok(
        'field kinds',
        fields.map((x) => x.kind).join() === 'text,select,integer,boolean,list,json,select,number',
        fields.map((x) => x.kind)
    );
    ok('oneOf labels', fields[6].choices.map((c) => c.label).join() === 'Alpha,Beta');
    ok('enumNames labels', fields[1].choices.map((c) => c.label).join() === 'Small,Large');
    ok('integer parse', parseFieldValue(fields[2], '3.7') === 3);
    ok('list parse', JSON.stringify(parseFieldValue(fields[4], 'a, b,,c')) === '["a","b","c"]');
    ok('empty clears', parseFieldValue(fields[0], '') === undefined);
    let bad = false;
    try {
        parseFieldValue(fields[5], '{nope');
    } catch {
        bad = true;
    }
    ok('bad JSON throws', bad);
    ok('list text', fieldText(fields[4], ['a', 'b']) === 'a, b');
    ok('label from name', fields[2].label === 'Count');
} finally {
    rmSync(root, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
