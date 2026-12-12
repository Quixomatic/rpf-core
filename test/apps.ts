/**
 * Owning applications as the tooling shows them (src/apps.ts): kinds (sent or derived for old instances and
 * manifests), display labels, lookups by id with two global applications sharing the scope name `global`, the
 * instance's `ambiguous_app` refusal, Default update sets hidden for both Global kinds, namespace suggestions and
 * checks, the workspace namespace (scaffold.ts), planned dependencies, and the create dry run never previewing a
 * Global kind's Default set (plan-create.ts).
 *
 *   bun run test/apps.ts
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
    ambiguousCandidates,
    ambiguousMessage,
    appHint,
    appKind,
    appLabel,
    dependencyLine,
    findApp,
    isGlobalKind,
    manifestApp,
    namespaceProblemFor,
    offerableSets,
    plannedDependency,
    portalAppRef,
    setRefusal,
    suggestNamespace,
    withKind,
} from '#src/apps.ts';
import { resolveNewComponentId, workspaceNamespace } from '#src/create/scaffold.ts';
import { dryRunCreatePortal } from '#src/create/plan-create.ts';
import { ForgeError } from '#src/errors.ts';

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

const A = '8d9f7aed18864795ab9cbc12c4e6de04';
const B = '7e0a5c29ad6945f2a02b738aad5ca0fb';
const RP = '3947d92c0000000000000000000000aa';
const SAW = 'aaaa0000bbbb1111cccc2222dddd3333';

/** `/apps?list=authoring` of a newer instance: kind and label on every row, two global apps with one scope name. */
const NEW_ROWS = [
    {
        id: RP,
        name: 'React Portal',
        scope: 'x_312987_portal',
        kind: 'react-portal',
        label: 'React Portal',
        allowed: true,
    },
    { id: SAW, name: 'SalesWon CRM', scope: 'x_saw_crm', kind: 'scoped', label: 'SalesWon CRM', allowed: true },
    { id: A, name: 'HR Portal', scope: 'global', kind: 'global-app', label: 'HR Portal · Global app', allowed: true },
    { id: B, name: 'Spike B', scope: 'global', kind: 'global-app', label: 'Spike B · Global app', allowed: true },
    { id: 'global', name: 'Global', scope: 'global', kind: 'global', label: 'Global (no application)', allowed: true },
];
/** The same rows from an older instance: no kind, no label. */
const OLD_ROWS = NEW_ROWS.map((r) => ({ id: r.id, name: r.name, scope: r.scope }));

/* ---- kinds and labels ---- */
for (let i = 0; i < NEW_ROWS.length; i++) {
    ok(`kind derived = sent: ${NEW_ROWS[i].label}`, appKind(OLD_ROWS[i]) === NEW_ROWS[i].kind, appKind(OLD_ROWS[i]));
    ok(
        `label derived = sent: ${NEW_ROWS[i].label}`,
        appLabel(OLD_ROWS[i]) === NEW_ROWS[i].label,
        appLabel(OLD_ROWS[i])
    );
}
ok('reactPortal flag of old rows', appKind({ id: RP, scope: 'whatever', reactPortal: true }) === 'react-portal');
ok('an unknown sent kind is derived', appKind({ id: A, scope: 'global', kind: 'other' }) === 'global-app');
ok('the sent label wins', appLabel({ id: A, scope: 'global', name: 'x', label: 'Custom' }) === 'Custom');
ok('Global kinds', isGlobalKind('global-app') && isGlobalKind('global') && !isGlobalKind('scoped'));
ok('Global kind of a row', isGlobalKind(OLD_ROWS[2]) && !isGlobalKind(OLD_ROWS[1]));
ok('never a bare global', !OLD_ROWS.map(appLabel).includes('global'));
ok('hint: scope for scoped', appHint(OLD_ROWS[1]) === 'x_saw_crm');
ok('hint: badge for global apps', appHint(OLD_ROWS[2]) === 'Global app' && appHint(OLD_ROWS[4]) === 'Global');
ok(
    'withKind fills both',
    withKind(OLD_ROWS[3]).kind === 'global-app' && withKind(OLD_ROWS[3]).label === 'Spike B · Global app'
);
ok(
    'manifest app keeps id and kind',
    JSON.stringify(manifestApp(NEW_ROWS[2])) ===
        JSON.stringify({ id: A, name: 'HR Portal', scope: 'global', kind: 'global-app' })
);
ok('portal.mjs app: scope for scoped', portalAppRef(OLD_ROWS[1]) === 'x_saw_crm');
ok('portal.mjs app: id for a global app', portalAppRef(OLD_ROWS[2]) === A);
ok('portal.mjs app: global for plain Global', portalAppRef(OLD_ROWS[4]) === 'global');

/* ---- lookups ---- */
ok('by id: global app A', findApp(OLD_ROWS, A).app === OLD_ROWS[2]);
ok('by id: global app B', findApp(OLD_ROWS, B).app === OLD_ROWS[3]);
ok('global = plain Global', findApp(OLD_ROWS, 'global').app === OLD_ROWS[4]);
ok('a unique scope name', findApp(OLD_ROWS, 'x_saw_crm').app === OLD_ROWS[1]);
ok('unknown', findApp(OLD_ROWS, 'x_nope').app === null && !findApp(OLD_ROWS, 'x_nope').ambiguous);
const shared = [
    OLD_ROWS[2],
    OLD_ROWS[3],
    { id: 'c0ffee00c0ffee00c0ffee00c0ffee00', name: 'Twin', scope: 'x_twin' },
    { id: 'd0ffee00d0ffee00d0ffee00d0ffee00', name: 'Twin 2', scope: 'x_twin' },
];
const amb = findApp(shared, 'x_twin');
ok('scope names compare case-insensitively', findApp(OLD_ROWS, 'X_SAW_CRM').app === OLD_ROWS[1]);
const capital = findApp(OLD_ROWS, 'Global');
ok(
    "'Global' (not the literal) is ambiguous among every Global owner",
    capital.app === null && capital.ambiguous!.length === 3 && capital.ambiguous!.some((c) => c.id === 'global'),
    capital
);
ok('a shared scope name is ambiguous', amb.app === null && amb.ambiguous!.length === 2, amb);
ok('ambiguous lists labels', amb.ambiguous![1].label === 'Twin 2');

const err = new ForgeError(400, 'ambiguous_app', 'ambiguous', {
    candidates: [
        { id: A, label: 'HR Portal · Global app' },
        { id: B, label: 'Spike B · Global app' },
    ],
});
const cands = ambiguousCandidates(err);
ok('ambiguous_app candidates', cands !== null && cands.length === 2 && cands[0].id === A, cands);
ok('other errors have none', ambiguousCandidates(new ForgeError(404, 'not_found', 'x')) === null);
ok('message names ids and labels', ambiguousMessage('global-ish', cands!).includes(`${B} = Spike B · Global app`));

/* ---- update sets ---- */
const SETS = [
    { id: 's-def', name: 'Default', isDefault: true },
    { id: 's-a', name: 'HR Portal work', isDefault: false },
    { id: 's-ro', name: 'Locked', isDefault: false, writable: false },
];
ok(
    'scoped: Default offered',
    offerableSets(SETS, 'scoped')
        .map((s) => s.id)
        .join() === 's-def,s-a'
);
ok(
    'global app: Default hidden',
    offerableSets(SETS, 'global-app')
        .map((s) => s.id)
        .join() === 's-a'
);
ok(
    'plain Global: Global Default hidden',
    offerableSets(SETS, 'global')
        .map((s) => s.id)
        .join() === 's-a'
);
ok('not writable: hidden for every kind', !offerableSets(SETS, 'react-portal').some((s) => s.id === 's-ro'));
ok('Default refused for a global app', /Default update set/.test(setRefusal(SETS[0], OLD_ROWS[2])));
ok('Default fine for a scoped app', setRefusal(SETS[0], OLD_ROWS[1]) === '');

/* ---- namespaces ---- */
ok('suggest: scoped = scope', suggestNamespace(OLD_ROWS[1]) === 'x_saw_crm');
ok('suggest: React Portal = app', suggestNamespace(OLD_ROWS[0]) === 'app');
ok('suggest: global app from its name', suggestNamespace(OLD_ROWS[2]) === 'hr-portal');
ok('suggest: none for plain Global', suggestNamespace(OLD_ROWS[4]) === '');
ok('suggest: a restricted name is not suggested', suggestNamespace({ id: A, scope: 'global', name: 'App' }) === '');
ok('suggest: a name starting with a digit', suggestNamespace({ id: A, scope: 'global', name: '1 HR' }) === '');
ok('problem: restricted', /reserved/.test(namespaceProblemFor('sn', OLD_ROWS[2], OLD_ROWS)));
ok('problem: global is restricted', /reserved/.test(namespaceProblemFor('global', OLD_ROWS[4], OLD_ROWS)));
ok('problem: another app scope', /SalesWon CRM/.test(namespaceProblemFor('x_saw_crm', OLD_ROWS[2], OLD_ROWS)));
ok('problem: own scope is fine', namespaceProblemFor('x_saw_crm', OLD_ROWS[1], OLD_ROWS) === '');
ok('problem: none', namespaceProblemFor('hr-portal', OLD_ROWS[2], OLD_ROWS) === '');

/* ---- workspace namespace ---- */
const root = mkdtempSync(join(tmpdir(), 'rpf-apps-'));
try {
    /**
     * Writes a forge.workspace.json.
     * @param name the folder name
     * @param app the instance's app entry
     * @param namespace the top-level namespace (optional)
     * @returns the folder
     */
    const ws = (name: string, app: Record<string, unknown>, namespace?: string): string => {
        const dir = join(root, name);
        rmSync(dir, { recursive: true, force: true });
        mkdirSync(dir, { recursive: true });
        const m: Record<string, unknown> = { format: 1, ignore: [], images: [], instances: { dev1: { app } } };
        if (namespace) m.namespace = namespace;
        writeFileSync(join(dir, 'forge.workspace.json'), JSON.stringify(m));
        return dir;
    };
    ok(
        'ws: scoped app without namespace = scope',
        workspaceNamespace(ws('s', { id: SAW, scope: 'x_saw_crm', name: 'SalesWon CRM' })) === 'x_saw_crm'
    );
    ok(
        'ws: global app without namespace = none',
        workspaceNamespace(ws('g', { id: A, scope: 'global', name: 'HR Portal' })) === ''
    );
    ok(
        'ws: global app with namespace',
        workspaceNamespace(ws('g2', { id: A, scope: 'global', name: 'HR Portal', kind: 'global-app' }, 'hr-portal')) ===
            'hr-portal'
    );
    ok(
        'ws: plain Global with namespace',
        workspaceNamespace(ws('p', { id: 'global', scope: 'global', name: 'Global' }, 'hr')) === 'hr'
    );
    ok(
        'ws: React Portal = app',
        workspaceNamespace(ws('rp', { id: RP, scope: 'x_312987_portal', name: 'React Portal' })) === 'app'
    );
    ok('ws: no manifest', workspaceNamespace(join(root, 'none')) === '');

    const bare = resolveNewComponentId('order-card', 'global', 'hr-portal');
    ok('bare key takes the workspace namespace', bare.uid === 'hr-portal/order-card' && !bare.problem, bare);
    const noNs = resolveNewComponentId('order-card', 'global', '');
    ok('bare key without a namespace is a problem', !!noNs.problem, noNs);
    ok('restricted refused for global', !!resolveNewComponentId('app/x', 'global', 'hr').problem);
    ok('scoped default unchanged', resolveNewComponentId('card', 'x_saw_crm').uid === 'x_saw_crm/card');
} finally {
    rmSync(root, { recursive: true, force: true });
}

/* ---- planned dependencies ---- */
const dep = { action: 'create', appId: A, appLabel: 'HR Portal · Global app', minVersion: '1.95.0' };
ok('dependency on the response', plannedDependency({ plan: {}, dependency: dep }) === dep);
ok('dependency on the plan', plannedDependency({ dependency: dep }) === dep);
ok('no dependency', plannedDependency({ plan: { hash: 'x' } }) === null && plannedDependency(null) === null);
ok(
    'create line',
    dependencyLine(dep as any) === 'HR Portal · Global app gets a dependency on React Portal 1.95.0 (minimum version)'
);
ok('raise line', /raised to 1\.96\.0/.test(dependencyLine({ action: 'raise', appLabel: 'X', minVersion: '1.96.0' })));
ok('none line', /already depends/.test(dependencyLine({ action: 'none', appLabel: 'X', minVersion: '1.95.0' })));

/* ---- the create dry run never previews a Default set of a Global kind ---- */
/**
 * A client stub recording create_portal bodies.
 * @param reply what each POST answers
 * @returns the stub and its calls
 */
function stub(reply: any): { client: any; calls: any[] } {
    const calls: any[] = [];
    return {
        calls,
        client: {
            post: async (_path: string, body: any) => {
                calls.push(body);
                return reply;
            },
        },
    };
}
const run = async () => {
    const s1 = stub({ plan: { hash: 'h1', creates: [], warnings: [] }, dependency: dep });
    const r1 = await dryRunCreatePortal(s1.client, {
        app: { ...OLD_ROWS[2], current: false },
        sets: [SETS[0], SETS[1]],
        setRef: '',
        newSetName: 'New',
        body: { name: 'HR' },
    });
    ok('global app: previews with the named set', s1.calls[0].updateSet === 's-a', s1.calls);
    ok(
        'global app: dependency kept on the plan',
        r1.plan.dependency && r1.plan.dependency.action === 'create',
        r1.plan
    );

    const s2 = stub({ plan: { hash: 'h2', creates: [{ table: 't', display: 'd' }], warnings: [] } });
    const r2 = await dryRunCreatePortal(s2.client, {
        app: { ...OLD_ROWS[4], current: true },
        sets: [SETS[0]],
        setRef: '',
        newSetName: 'New Global set',
        body: { name: 'HR' },
    });
    ok(
        'plain Global with only Global Default: provisional, no current-app plan',
        r2.via === 'provisional' && !('app' in s2.calls[0]),
        s2.calls
    );

    const s3 = stub({ plan: { hash: 'h3', creates: [], warnings: [] } });
    await dryRunCreatePortal(s3.client, {
        app: { ...OLD_ROWS[1], current: false },
        sets: [SETS[0], SETS[1]],
        setRef: '',
        newSetName: 'New',
        body: { name: 'SW' },
    });
    ok('scoped: previews with its Default (unchanged)', s3.calls[0].updateSet === 's-def', s3.calls);
};
await run();

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
