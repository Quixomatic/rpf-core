/**
 * create/plan-create.ts: the create_portal dry run with and without an in-progress update set (B9 Run A: "A new set"
 * failed for a newly installed app). A fake client records the requests; no instance.
 *
 *   bun run test/plan-create.ts
 */
import {
    LOCAL_PLAN_PREFIX,
    confirmCreatePlan,
    createsSignature,
    dryRunCreatePortal,
} from '../src/create/plan-create.ts';

let failed = 0;
/** Prints one check. */
const ok = (name: string, cond: boolean, extra: unknown = '') => {
    if (!cond) failed++;
    console.log(`${cond ? 'ok  ' : 'FAIL'}  ${name}${extra && !cond ? `  (${JSON.stringify(extra)})` : ''}`);
};

/**
 * A fake client: create_portal answers a plan whose summary names the app it ran in (the body's app, else the user's
 * current one), and refuses a request without app and set while the current app is Global.
 * @param o the current app's name, extra creates on later dry runs, a Global current app
 */
function fakeClient(o: { current?: string; drift?: boolean; global?: boolean } = {}) {
    const posts: any[] = [];
    let n = 0;
    const client = {
        post: async (path: string, body: any) => {
            posts.push({ path, body });
            if (o.global && !body.app) throw new Error('409 wrong_scope: Your current application is Global');
            n++;
            const creates = [
                { table: 'x_312987_portal_portal', display: body.slug },
                { table: 'x_312987_portal_page', display: `${body.slug}/home` },
            ];
            if (o.drift && n > 1) creates.push({ table: 'x_312987_portal_page', display: `${body.slug}/extra` });
            const app = body.app ? 'HR Test' : o.current || 'Acme CRM';
            return {
                plan: {
                    summary: `Create portal ${body.slug} as an inactive draft in ${app}`,
                    creates,
                    warnings: body.updateSet ? [`Created in ${app}, update set "Default". Switched.`] : [],
                    hash: `h-${app}`,
                },
            };
        },
    };
    return { client: client as any, posts };
}

const app = { id: 'a1', scope: 'x_hr_test', name: 'HR Test', current: false };
const apps = [app, { id: 'a2', scope: 'x_acme', name: 'Acme CRM', current: true }];
const body = { app: 'x_hr_test', slug: 'hr', name: 'HR', dryRun: true, updateSet: '' };

// 1. A set exists: previewed against it, exact hash, the new set named in the warning.
{
    const f = fakeClient();
    const r = await dryRunCreatePortal(f.client, {
        app,
        sets: [{ id: 's1', isDefault: true }],
        setRef: '',
        newSetName: 'HR portal',
        apps,
        body,
    });
    ok('set: previews against the default set', f.posts[0].body.updateSet === 's1' && r.via === 'set');
    ok('set: the instance hash', r.planHash === 'h-HR Test');
    ok('set: the warning names the new set', /the new update set "HR portal"/.test(r.plan.warnings[0]), r.plan);
}

// 2. No set, the app is current: planned in it without a set.
{
    const f = fakeClient();
    const r = await dryRunCreatePortal(f.client, {
        app: { ...app, current: true },
        sets: [],
        setRef: '',
        newSetName: 'HR portal',
        apps,
        body,
    });
    ok(
        'current-app: no updateSet, the app kept',
        r.via === 'current-app' && f.posts[0].body.updateSet === undefined && f.posts[0].body.app === 'x_hr_test',
        f.posts
    );
    ok('current-app: exact hash', r.planHash === 'h-HR Test');
    ok(
        'current-app: the review names the new set',
        r.plan.warnings.some((w: string) => /HR portal/.test(w))
    );
}

// 3. No set, another app is current: provisional, named for the target, confirmed after the set exists.
{
    const f = fakeClient();
    const r = await dryRunCreatePortal(f.client, { app, sets: [], setRef: '', newSetName: 'HR portal', apps, body });
    ok(
        'provisional: planned without app and set',
        r.via === 'provisional' && f.posts[0].body.app === undefined && f.posts[0].body.updateSet === undefined,
        f.posts
    );
    ok(
        'provisional: a local signature as the hash',
        r.planHash.startsWith(LOCAL_PLAN_PREFIX) && r.plan.hash === r.planHash
    );
    ok('provisional: the summary names the target app', /in HR Test$/.test(r.plan.summary), r.plan.summary);
    const hash = await confirmCreatePlan(f.client, { planHash: r.planHash, app, setRef: 's9', body });
    ok('confirm: planned again against the new set, the instance hash returned', hash === 'h-HR Test', hash);
    ok('confirm: that dry run used the new set', f.posts[1].body.updateSet === 's9' && f.posts[1].body.dryRun === true);
}

// 3b. The plan changed between the review and the create: refused.
{
    const f = fakeClient({ drift: true });
    const r = await dryRunCreatePortal(f.client, { app, sets: [], setRef: '', newSetName: 'HR portal', apps, body });
    let code = '';
    try {
        await confirmCreatePlan(f.client, { planHash: r.planHash, app, setRef: 's9', body });
    } catch (e) {
        code = (e as any).code;
    }
    ok('confirm: different creates → plan_changed', code === 'plan_changed');
}

// 3c. Global is current: a refusal that says how to get past it.
{
    const f = fakeClient({ global: true });
    let err: any = null;
    try {
        await dryRunCreatePortal(f.client, { app, sets: [], setRef: '', newSetName: 'HR portal', apps, body });
    } catch (e) {
        err = e;
    }
    ok(
        'provisional refused: no_update_set with the fix',
        err?.code === 'no_update_set' && /application picker/.test(err.message),
        err?.message
    );
}

// An exact hash passes through confirm untouched (no request).
{
    const f = fakeClient();
    const h = await confirmCreatePlan(f.client, { planHash: 'abc', app, setRef: 's1', body });
    ok('confirm: an instance hash is used as is', h === 'abc' && f.posts.length === 0);
}
ok(
    'createsSignature ignores order',
    createsSignature({
        creates: [
            { table: 'a', display: '1' },
            { table: 'b', display: '2' },
        ],
    }) ===
        createsSignature({
            creates: [
                { table: 'b', display: '2' },
                { table: 'a', display: '1' },
            ],
        })
);

console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
