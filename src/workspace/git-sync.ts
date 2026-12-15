import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { runGit, type GitOptions } from '#src/git.ts';
import { FORGE_DIR, MANIFEST } from './layout.ts';

/**
 * The workspace's other upstream (.plans/forge-repull.md §git): its git repo's remote branch. A workspace is behind
 * when teammates pushed commits the local branch doesn't have, the same counts T3 Code shows for a branch against its
 * upstream (apps/server/src/vcs/GitVcsDriverCore.ts: a quiet fetch, then ahead / behind of HEAD against @{u};
 * pullCurrentBranch: `git pull --ff-only`; GitActionsControl.logic.ts: a diverged branch says "rebase/merge first").
 * Written for rpf; no git remote means there is nothing to report.
 *
 * The two upstreams meet in the base: forge.workspace.json is committed, .forge/base/ (the instance snapshot) isn't. A
 * git pull that brings a teammate's forge.workspace.json makes the local .forge/base/ stale, so gitPull removes it and
 * the engine rebuilds the base from the manifest's commit and the instance (status.ts loadBase), as for a fresh clone.
 * Files the pull brings that the instance doesn't have yet then read as local changes (a push writes them).
 */

export interface GitSync {
    /** The folder is inside a git work tree. */
    repo: boolean;
    branch?: string;
    /** The upstream (origin/main); absent when the branch tracks none (nothing to be behind). */
    upstream?: string;
    /** Commits on the upstream the branch doesn't have. */
    behind: number;
    /** Local commits the upstream doesn't have. */
    ahead: number;
    /** The whole branch's counts (a workspace inside a bigger repo: they decide whether git can fast-forward). */
    branchBehind?: number;
    branchAhead?: number;
    /** Uncommitted changes inside the workspace folder. */
    dirty: number;
    /** Files under the workspace folder the incoming commits change (workspace-relative, up to 50). */
    incoming: string[];
    /** Whether this check fetched, and what went wrong if the fetch failed (the counts are then from the last fetch). */
    fetched: boolean;
    fetchError?: string;
    /** What to do next, in words. */
    next: string;
}

/**
 * Runs git in a folder (no shell, bounded time, nothing from the project's own settings: git.ts).
 * @param cwd the folder
 * @param args the git arguments
 * @param o the deadline and the rest of runGit's options
 */
function git(cwd: string, args: string[], o: Omit<GitOptions, 'cwd'> = {}) {
    const r = runGit(args, { cwd, ...o });
    return { ok: r.status === 0, out: r.stdout.toString('utf8').trim(), err: r.stderr };
}

/** Non-empty lines of git's output. */
const lines = (text: string) => text.split(/\r?\n/).filter(Boolean);

/**
 * Repository paths as workspace-relative paths (git prints paths from the repository root).
 * @param dir the workspace folder
 * @param paths git's paths
 */
function inWorkspace(dir: string, paths: string[]): string[] {
    const top = git(dir, ['rev-parse', '--show-toplevel']).out;
    const prefix = top ? relative(resolve(top), dir).split(sep).join('/') : '';
    return paths.map((p) => (prefix && p.startsWith(prefix + '/') ? p.slice(prefix.length + 1) : p));
}

/**
 * The workspace's git state against its upstream.
 * @param dirArg the workspace folder
 * @param opts.fetch fetch the upstream's remote first (quiet, no tags), as T3's status refresh does
 * @param opts.asked the person asked for it: a credential helper may show its sign-in window. Otherwise nothing asks.
 */
export function gitSync(dirArg: string, opts: { fetch?: boolean; asked?: boolean } = {}): GitSync {
    const dir = resolve(dirArg);
    const none = (next: string, extra: Partial<GitSync> = {}): GitSync => ({
        repo: false,
        behind: 0,
        ahead: 0,
        dirty: 0,
        incoming: [],
        fetched: false,
        next,
        ...extra,
    });
    if (!existsSync(dir) || !git(dir, ['rev-parse', '--is-inside-work-tree']).ok) return none('Not a git repository.');
    const branch = git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).out;
    const up = git(dir, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
    const dirty = lines(git(dir, ['status', '--porcelain', '--', '.']).out).length;
    if (!up.ok) return none('The branch tracks no remote branch.', { repo: true, branch, dirty });
    const upstream = up.out;
    let fetched = false;
    let fetchError: string | undefined;
    if (opts.fetch) {
        const remote = upstream.split('/')[0];
        const f = git(dir, ['fetch', '--quiet', '--no-tags', '--', remote], {
            timeoutMs: 30_000,
            background: !opts.asked,
        });
        fetched = f.ok;
        if (!f.ok) fetchError = lines(f.err)[0] || 'git fetch failed';
    }
    const counts = git(dir, ['rev-list', '--left-right', '--count', 'HEAD...@{u}']).out.split(/\s+/);
    const branchAhead = Number(counts[0]) || 0;
    const branchBehind = Number(counts[1]) || 0;
    // A workspace inside a bigger repository (a monorepo's apps/<name>) is behind only by the commits that touch it;
    // the whole branch's counts still decide whether git can fast-forward.
    const inFolder = (range: string) => Number(git(dir, ['rev-list', '--count', range, '--', '.']).out) || 0;
    const behind = branchBehind ? inFolder('HEAD..@{u}') : 0;
    const ahead = branchAhead ? inFolder('@{u}..HEAD') : 0;
    const incoming = behind
        ? inWorkspace(dir, lines(git(dir, ['diff', '--name-only', 'HEAD...@{u}', '--', '.']).out)).slice(0, 50)
        : [];
    const next =
        branchBehind && branchAhead
            ? `The branch has diverged from ${upstream} (${branchAhead} ahead, ${branchBehind} behind): rebase or merge it with git first.`
            : behind
              ? `Pull git first (rpf pull --git): ${behind} commit(s) on ${upstream}; then pull the instance, then push.`
              : ahead
                ? `${ahead} local commit(s) not on ${upstream} yet (git push shares them).`
                : `Up to date with ${upstream}.`;
    return {
        repo: true,
        branch,
        upstream,
        behind,
        ahead,
        branchBehind,
        branchAhead,
        dirty,
        incoming,
        fetched,
        fetchError,
        next,
    };
}

export interface GitPullResult {
    refused?: boolean;
    reason?: string;
    /** HEAD before and after. */
    from?: string;
    to?: string;
    /** Files under the workspace folder the pull changed (workspace-relative). */
    changed: string[];
    /** The pull changed forge.workspace.json: the local instance snapshot (.forge/base/) was dropped to be rebuilt. */
    baseReset: boolean;
    /**
     * The local forge.workspace.json had uncommitted sync state (every re-pull rewrites it) and the incoming commits
     * change it: the committed copy was restored first so git could fast-forward (the files stay; the base is rebuilt).
     */
    manifestReplaced?: boolean;
    git: GitSync;
}

/**
 * The instance renames a manifest's text holds (they're local work until committed and pushed).
 * @param text the manifest's JSON
 */
function renamesOf(text: string): string {
    try {
        return JSON.stringify(Object.values(JSON.parse(text).instances || {}).map((i: any) => i.renames || []));
    } catch {
        return '?';
    }
}

/**
 * Fast-forwards the workspace's branch to its upstream (`git pull --ff-only`, T3's pull). Refused when the branch has
 * diverged (rebase or merge it with git) or when git refuses (local edits in the way: git's message says which). Never
 * touches the instance.
 * @param dirArg the workspace folder
 */
export function gitPull(dirArg: string): GitPullResult {
    const dir = resolve(dirArg);
    const before = gitSync(dir, { fetch: true, asked: true });
    const refuse = (reason: string): GitPullResult => ({
        refused: true,
        reason,
        changed: [],
        baseReset: false,
        git: before,
    });
    if (!before.repo) return refuse('Not a git repository.');
    if (!before.upstream) return refuse('The branch tracks no remote branch: nothing to pull.');
    if (before.fetchError) return refuse(`git fetch failed: ${before.fetchError}`);
    if (before.branchBehind && before.branchAhead) return refuse(before.next);
    if (!before.branchBehind) return { changed: [], baseReset: false, git: before };
    const from = git(dir, ['rev-parse', 'HEAD']).out;

    // forge.workspace.json is the engine's: every re-pull rewrites it, so it is often uncommitted, and git would refuse
    // the whole pull over it. When the incoming commits change it, the local copy gives way (the base is rebuilt from
    // the incoming one and the instance; the files themselves are untouched), unless it holds local renames that
    // aren't committed: those would be lost, so the user commits first.
    const manifestFile = join(dir, MANIFEST);
    const localManifest = existsSync(manifestFile) ? readFileSync(manifestFile, 'utf8') : null;
    let manifestReplaced = false;
    if (git(dir, ['status', '--porcelain', '--', MANIFEST]).out && before.incoming.includes(MANIFEST)) {
        const committed = git(dir, ['show', `HEAD:./${MANIFEST}`]).out;
        if (renamesOf(localManifest || '') !== renamesOf(committed))
            return refuse(
                `${MANIFEST} holds local renames that aren't committed: commit them, then pull git (the incoming commits change it too)`
            );
        git(dir, ['checkout', '--', MANIFEST], { writes: true });
        manifestReplaced = true;
    }
    const p = git(dir, ['pull', '--ff-only', '--quiet'], { timeoutMs: 120_000, writes: true });
    if (!p.ok) {
        // Nothing was pulled: the local manifest goes back as it was.
        if (manifestReplaced && localManifest !== null) writeFileSync(manifestFile, localManifest);
        return refuse(`git pull --ff-only refused: ${lines(p.err).slice(0, 3).join(' ')}`);
    }
    const to = git(dir, ['rev-parse', 'HEAD']).out;
    const changed = inWorkspace(dir, lines(git(dir, ['diff', '--name-only', `${from}..${to}`, '--', '.']).out));
    let baseReset = false;
    if (changed.includes(MANIFEST) && existsSync(join(dir, FORGE_DIR, 'base'))) {
        // The base now belongs to a teammate's sync: the old snapshot would misread every record they synced.
        rmSync(join(dir, FORGE_DIR, 'base'), { recursive: true, force: true });
        baseReset = true;
    }
    return { from, to, changed, baseReset, manifestReplaced, git: gitSync(dir) };
}
