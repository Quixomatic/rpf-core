/**
 * The workspace's git upstream (.plans/forge-repull.md §git), with a local bare repository as the remote and the fake
 * instance of test/fixtures/fake-portal.ts. Two clones play two people: A pulls the portal and pushes it to the repo;
 * B clones it. Then A takes an instance change, edits a component without pushing it to the instance, commits and
 * pushes to git. B sees both upstreams behind (git first in `next`), fast-forwards with gitPull (its stale
 * .forge/base/ is dropped because the manifest moved), and status then reads A's unpushed edit as a local change while
 * the instance check is up to date. A diverged branch is refused; a folder without a remote reports nothing.
 *
 *   bun run test/repull-git.ts
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { pull } from '#src/workspace/pull.ts';
import { analyze, report } from '#src/workspace/status.ts';
import { behind } from '#src/workspace/behind.ts';
import { gitPull, gitSync } from '#src/workspace/git-sync.ts';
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

/**
 * Runs git and throws on failure.
 * @param cwd the folder
 * @param args the arguments
 */
function git(cwd: string, ...args: string[]): string {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
    return String(r.stdout).trim();
}

/** Commits everything with a fixed identity (no global config needed). */
function commit(cwd: string, msg: string): void {
    git(cwd, 'add', '-A');
    git(cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', msg);
}

const state = fakeState();
const { client } = fakeClient(state);
const root = mkdtempSync(join(tmpdir(), 'rpf-repull-git-'));
// A temp folder inside some git repo must not make the loose folder look like part of it.
process.env.GIT_CEILING_DIRECTORIES = root;
configureWorkspace({ repo: '', apps: root, prettierConfigFrom: '', tsc: '', hostTypes: '', typesFrom: '' });
const remote = join(root, 'remote.git');
const a = join(root, 'a');
const b = join(root, 'b');
try {
    git(root, 'init', '-q', '--bare', '-b', 'main', remote);
    git(root, 'clone', '-q', remote, a);
    git(a, 'checkout', '-q', '-b', 'main');

    /* ---------- no remote branch yet: nothing to be behind ---------- */
    const loose = join(root, 'loose');
    mkdirSync(loose);
    ok('not a repo: nothing to report', gitSync(loose).repo === false && gitSync(loose).behind === 0);

    /* ---------- A pulls the portal and pushes it to git ---------- */
    const aw = join(a, 'lab');
    await pull(client, { portal: 'lab', out: aw, updateSet: SET.name });
    commit(a, 'pull lab');
    git(a, 'push', '-q', '-u', 'origin', 'main');
    ok('A: up to date with origin/main', gitSync(aw).upstream === 'origin/main' && gitSync(aw).behind === 0);

    /* ---------- B clones; its first re-pull writes .forge/base ---------- */
    git(root, 'clone', '-q', remote, b);
    const bw = join(b, 'lab');
    await pull(client, { portal: 'lab', out: bw });
    ok('B: .forge/base written by the re-pull', existsSync(join(bw, '.forge', 'base', 'portal.mjs')));
    let bb = await behind(client, { workspace: bw });
    ok('B: clean on both upstreams', bb.behind === 0 && bb.git.behind === 0 && bb.git.upstream === 'origin/main', bb);

    /* ---------- A: an instance change taken, an edit not pushed to the instance, pushed to git ---------- */
    state.pages.about = { title: 'About the lab', mod: 2 };
    await pull(client, { portal: 'lab', out: aw });
    appendFileSync(join(aw, 'components/@acme/card/main.tsx'), '// A edited this (not on the instance yet)\n');
    commit(a, 'take about, edit card');
    git(a, 'push', '-q');

    /* ---------- B: behind on both; git comes first ---------- */
    bb = await behind(client, { workspace: bw });
    ok('B: git behind 1 (fetched)', bb.git.behind === 1 && bb.git.fetched, bb.git);
    ok('B: instance behind 1 (page:about)', bb.behind === 1 && bb.changes[0].key === 'page:about', bb.changes);
    ok('B: next says pull git first', /^Pull git first/.test(bb.next), bb.next);
    ok(
        'B: incoming files named (workspace-relative)',
        bb.git.incoming.some((f) => f.endsWith('components/@acme/card/main.tsx')),
        bb.git.incoming
    );

    /* ---------- B: git pull (fast-forward) ---------- */
    const gp = gitPull(bw);
    ok('gitPull: fast-forwarded', !gp.refused && gp.from !== gp.to && gp.git.behind === 0, gp);
    ok(
        'gitPull: changed files',
        gp.changed.includes('portal.mjs') &&
            gp.changed.includes('forge.workspace.json') &&
            gp.changed.includes('components/@acme/card/main.tsx'),
        gp.changed
    );
    ok(
        'gitPull: the re-pull left the manifest uncommitted; the committed one gave way',
        gp.manifestReplaced === true,
        gp
    );
    ok('gitPull: the stale .forge/base was dropped', gp.baseReset && !existsSync(join(bw, '.forge', 'base')), gp);
    bb = await behind(client, { workspace: bw });
    ok('B after: instance up to date (A synced page:about)', bb.behind === 0, bb.changes);
    ok(
        'B after: A’s unpushed edit is ahead of the instance',
        bb.ahead === 1 && bb.local[0] === 'component:acme/card',
        bb
    );
    const st: any = report(await analyze(bw, client));
    ok(
        'B after: status reads it as one local change, nothing else',
        st.counts.local === 1 && st.counts.instance === 0 && st.counts.conflicts === 0,
        st.counts
    );

    /* ---------- pull { git: true } is the same path ---------- */
    const again: any = await pull(client, { out: bw, git: true, portal: 'lab' });
    ok(
        'pull { git: true }: nothing to pull now',
        again.mode === 'git' && !again.refused && again.changed.length === 0,
        again
    );

    /* ---------- diverged: refused ---------- */
    writeFileSync(join(a, 'NOTES.md'), 'a\n');
    commit(a, 'a note');
    git(a, 'push', '-q');
    writeFileSync(join(b, 'OTHER.md'), 'b\n');
    commit(b, 'b note');
    const dv = gitPull(bw);
    ok('diverged: refused with rebase/merge', dv.refused === true && /diverged/.test(dv.reason || ''), dv);
    ok('diverged: branch counts', dv.git.branchAhead === 1 && dv.git.branchBehind === 1, dv.git);
    // Both commits are outside lab/ (the repo root): the workspace itself is neither behind nor ahead.
    ok(
        'monorepo: commits outside the workspace folder do not count',
        dv.git.ahead === 0 && dv.git.behind === 0,
        dv.git
    );
} finally {
    // Windows can hold a just-finished git's files for a moment: retry, and never fail the suite over cleanup.
    try {
        rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    } catch (e) {
        console.log(`note: left ${root} (${(e as Error).message})`);
    }
}

console.log(failures ? `\n${failures} failure(s)` : '\nall passed');
process.exit(failures ? 1 : 0);
