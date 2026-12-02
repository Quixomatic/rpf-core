/**
 * Re-pull (.plans/forge-repull.md) without an instance: a fake GET /workspace/snapshot serves a small portal (two
 * pages and one component) that changes between steps, the way someone editing the portal elsewhere changes it.
 * Covers behind() (the cheap metadata check: behind / ahead / collisions, no content read), status's behind and
 * ahead counts, pullPlan (the dry run: what a pull takes, the conflicts it leaves, nothing written) and the re-pull
 * itself (instance changes taken, local edits kept, collisions left as conflicts), then resolve.
 *
 *   bun run test/repull.ts
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pull, pullPlan } from '#src/workspace/pull.ts';
import { analyze, report } from '#src/workspace/status.ts';
import { behind } from '#src/workspace/behind.ts';
import { resolveEntries } from '#src/workspace/resolve.ts';
import { configureWorkspace } from '#src/workspace/layout.ts';
import { fakeClient, fakeState, SET } from './fixtures/fake-portal.ts';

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

const inst = fakeState();
const { client, asked } = fakeClient(inst);

const root = mkdtempSync(join(tmpdir(), 'rpf-repull-'));
configureWorkspace({ repo: '', apps: root, prettierConfigFrom: '', tsc: '', hostTypes: '', typesFrom: '' });
const dir = join(root, 'lab');
const read = (p: string) => readFileSync(join(dir, p), 'utf8');
try {
    /* ---------- fresh pull: up to date ---------- */
    const r: any = await pull(client, { portal: 'lab', out: dir, updateSet: SET.name });
    ok('fresh pull', r.mode === 'fresh', r);
    let b = await behind(client, { workspace: dir });
    ok('up to date after the pull', b.behind === 0 && b.ahead === 0 && b.collisions === 0, b);
    ok('behind reads metadata only', asked[asked.length - 1].content === 'false', asked[asked.length - 1]);
    ok('up-to-date next text', /^Up to date/.test(b.next), b.next);

    /* ---------- someone changes a page and the component elsewhere ---------- */
    inst.pages.about = { title: 'About the lab', mod: 2 };
    inst.main = 'export default function Card() {\n    return <div>card v2</div>;\n}\n';
    inst.rev = 2;
    const askedBefore = asked.length;
    b = await behind(client, { workspace: dir });
    ok('behind: one metadata read', asked.length === askedBefore + 1 && asked[askedBefore].content === 'false');
    ok('behind: 2 records', b.behind === 2 && b.ahead === 0, b);
    const about = b.changes.find((c) => c.key === 'page:about');
    ok(
        'behind: page:about changed, by whom, no local edit',
        about && about.change === 'changed' && about.updatedBy === 'someone.else' && !about.localEdit,
        b.changes
    );
    ok(
        'behind: the component counts once',
        b.changes.filter((c) => c.key === 'component:acme/card').length === 1,
        b.changes
    );
    let st: any = report(await analyze(dir, client));
    ok('status: behind 2, ahead 0', st.behind === 2 && st.ahead === 0, { behind: st.behind, ahead: st.ahead });

    /* ---------- a local edit of another page: ahead, no collision ---------- */
    const before = read('portal.mjs');
    ok('home title in portal.mjs', before.includes("'Welcome'"), before.slice(0, 400));
    writeFileSync(join(dir, 'portal.mjs'), before.replace("'Welcome'", "'Welcome back'"));
    b = await behind(client, { workspace: dir });
    ok('ahead 1, behind 2, no collision', b.ahead === 1 && b.behind === 2 && b.collisions === 0, b);
    ok('local lists page:home', b.local.includes('page:home'), b.local);

    /* ---------- the instance changes the same page: a collision ---------- */
    inst.pages.home = { title: 'Hello', mod: 2 };
    b = await behind(client, { workspace: dir });
    const home = b.changes.find((c) => c.key === 'page:home');
    ok('collision on page:home', b.collisions === 1 && home && home.localEdit, b.changes);
    ok('next names the conflicts', /collide/.test(b.next), b.next);

    /* ---------- the dry run: what a pull would do, nothing written ---------- */
    const manifestBefore = read('forge.workspace.json');
    const portalBefore = read('portal.mjs');
    const plan: any = await pullPlan(client, { workspace: dir });
    ok('plan: dry run, not up to date', plan.dryRun === true && plan.upToDate === false, plan);
    const takeKeys = plan.take.map((l: any) => l.key);
    ok(
        'plan: takes page:about and the component',
        takeKeys.includes('page:about') && takeKeys.includes('component:acme/card'),
        takeKeys
    );
    ok(
        'plan: page:home is a conflict',
        plan.conflicts.some((l: any) => l.key === 'page:home'),
        plan.conflicts
    );
    ok('plan: keeps nothing else local', plan.keptLocal.length === 0, plan.keptLocal);
    ok('plan wrote nothing', read('forge.workspace.json') === manifestBefore && read('portal.mjs') === portalBefore);
    const viaPull: any = await pull(client, { portal: 'lab', out: dir, check: true });
    ok(
        'pull { check: true } is the plan',
        viaPull.dryRun === true && viaPull.counts.take === plan.counts.take,
        viaPull
    );

    /* ---------- the re-pull ---------- */
    const rp: any = await pull(client, { portal: 'lab', out: dir });
    ok('re-pull is a resync', rp.mode === 'resync', rp);
    ok('re-pull lists the conflict', rp.conflicts.includes('page:home'), rp.conflicts);
    const after = read('portal.mjs');
    ok('instance change taken', after.includes("'About the lab'"), after);
    ok('local edit kept', after.includes("'Welcome back'") && !after.includes("'Hello'"), after);
    ok('component file updated', read('components/@acme/card/main.tsx').includes('card v2'));
    b = await behind(client, { workspace: dir });
    ok(
        'after the pull: only the conflict is behind',
        b.behind === 1 && b.changes[0].key === 'page:home' && b.changes[0].localEdit,
        b
    );
    st = report(await analyze(dir, client));
    ok('status after: 1 conflict, behind 1, ahead 1', st.counts.conflicts === 1 && st.behind === 1 && st.ahead === 1, {
        counts: st.counts,
        behind: st.behind,
        ahead: st.ahead,
    });

    /* ---------- resolve keeps the local side: no longer behind ---------- */
    await resolveEntries(client, { workspace: dir, keys: ['page:home'], action: 'take-local' });
    b = await behind(client, { workspace: dir });
    ok('take-local: behind 0, ahead 1', b.behind === 0 && b.ahead === 1, b);
    const plan2: any = await pullPlan(client, { workspace: dir });
    ok('plan after: up to date', plan2.upToDate === true, plan2);
} finally {
    rmSync(root, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} failure(s)` : '\nall passed');
process.exit(failures ? 1 : 0);
