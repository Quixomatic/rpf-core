/**
 * A project's own git configuration runs nothing (src/git.ts). Each case puts a program in one setting of a real
 * repository: plain git runs it (the control, where this git has the setting), runGit doesn't. The person's own
 * settings keep working: global ssh command, GIT_SSH, credential helper, signing program, and the hooks of their commits.
 *
 *   bun run test/git.ts
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { guardOf, parseGitConfig, runGit, runGitAsync, type GitConfigEntry } from '#src/git.ts';
import { gitPull, gitSync } from '#src/workspace/git-sync.ts';

let failures = 0;

/**
 * Records one check.
 * @param label what is checked
 * @param cond the result
 * @param detail printed on failure
 */
function ok(label: string, cond: unknown, detail?: unknown): void {
    if (!cond) failures++;
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${cond ? '' : '  ' + JSON.stringify(detail)?.slice(0, 600)}`);
}

const ROOT = mkdtempSync(join(tmpdir(), 'rpf-git-')).split('\\').join('/');
const GLOBAL = `${ROOT}/global.gitconfig`;
const MARKS = `${ROOT}/marks.txt`;
const MARK = `${ROOT}/mark.sh`;
/** Who the commits are by; nothing of this machine's own configuration is read. */
const GLOBAL_BASE =
    '[user]\n\tname = Test\n\temail = test@example.invalid\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n';
for (const k of Object.keys(process.env)) if (/^GIT_|^SSH_ASKPASS/i.test(k)) delete process.env[k];
Object.assign(process.env, {
    GIT_CONFIG_GLOBAL: GLOBAL,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CEILING_DIRECTORIES: ROOT,
    GIT_TERMINAL_PROMPT: '0',
    MARKS,
});
writeFileSync(GLOBAL, GLOBAL_BASE);
// Appends its first argument to MARKS, drains its input and fails: whatever runs it, leaves a trace.
writeFileSync(MARK, '#!/bin/sh\necho "$1" >> "$MARKS"\ncat > /dev/null 2>&1 < /dev/null\nexit 1\n', { mode: 0o755 });

/** Runs plain git and returns it. */
const raw = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
/** The same, where it has to work. */
function git(cwd: string, ...args: string[]): string {
    const r = raw(cwd, ...args);
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr || r.error}`);
    return String(r.stdout).trim();
}
/** What ran since the last look. */
function ran(): string[] {
    const text = existsSync(MARKS) ? readFileSync(MARKS, 'utf8') : '';
    rmSync(MARKS, { force: true });
    return text.split('\n').filter(Boolean);
}
/** Whether only the person's program ran (git may ask ssh what it is before it uses it, so more than once). */
function onlyMine(): boolean {
    const marks = ran();
    return marks.length > 0 && marks.every((m) => m === 'mine');
}
/** A command for a setting git gives to a shell. */
const cmd = (name: string) => `sh '${MARK}' ${name}`;

/** Lets git's cached view of a folder's settings lapse (runGit remembers one for a moment). */
const lapse = () => new Promise((r) => setTimeout(r, 1600));

let n = 0;
/** A repository with one commit and a tracked upstream, `origin`. */
function repo(url = `${ROOT}/origin.git`): string {
    const dir = `${ROOT}/r${++n}`;
    mkdirSync(dir);
    git(dir, 'init', '-q', '-b', 'main');
    writeFileSync(join(dir, 'a.txt'), 'one\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'one');
    git(dir, 'remote', 'add', 'origin', url);
    git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    git(dir, 'branch', '-q', '--set-upstream-to=origin/main', 'main');
    return dir;
}

git(ROOT, 'init', '-q', '--bare', '-b', 'main', 'origin.git');
git(repo(), 'push', '-q', 'origin', 'main');
console.log(`(${git(ROOT, '--version')})`);

let server: ChildProcess | undefined;
try {
    /* ---------------- A fetch, as the automatic check makes it ---------------- */

    // A server that asks for a sign-in, for the credential helpers.
    // In a process of its own: the calls here wait for git, which waits for it.
    server = spawn(
        process.execPath,
        [
            '-e',
            "const s=require('http').createServer((q,r)=>{r.writeHead(401,{'WWW-Authenticate':'Basic realm=x'});r.end()});s.listen(0,'127.0.0.1',()=>console.log(s.address().port))",
        ],
        { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true }
    );
    const port = await new Promise<string>((r) => server!.stdout!.once('data', (d) => r(String(d).trim())));
    const http = `http://127.0.0.1:${port}/x.git`;
    const SSH = 'ssh://nobody@host.invalid/x.git';

    /** One setting of the project's that a fetch would run, with the address that reaches it. */
    const FETCH: [string, string, [string, string][]][] = [
        ['core.sshCommand', SSH, [['core.sshCommand', cmd('it')]]],
        [
            'core.sshCommand, plain ssh with an option that runs a program',
            SSH,
            [['core.sshCommand', `ssh -o ProxyCommand="${cmd('it')}"`]],
        ],
        ['remote.origin.uploadpack', `${ROOT}/origin.git`, [['remote.origin.uploadpack', cmd('it')]]],
        ['remote.origin.vcs', 'x', [['remote.origin.vcs', 'ext']]],
        ['core.gitProxy', 'git://host.invalid/x.git', [['core.gitProxy', MARK]]],
        ['an ext:: address the project allows', `ext::sh ${MARK} it`, [['protocol.ext.allow', 'always']]],
        [
            'an ext:: address behind url.insteadOf',
            'short:x',
            [
                [`url.ext::sh ${MARK} .insteadOf`, 'short:'],
                ['protocol.allow', 'always'],
            ],
        ],
        ['core.askPass', http, [['core.askPass', MARK]]],
    ];
    for (const [label, url, config] of FETCH) {
        const dir = repo(url);
        for (const [k, v] of config) git(dir, 'config', k, v);
        raw(dir, 'fetch', '--quiet');
        const control = ran().length > 0;
        const r = gitSync(dir, { fetch: true });
        const marks = ran();
        ok(`fetch: ${label} doesn't run${control ? '' : ' (nor with plain git here)'}`, !marks.length && r.repo, {
            marks,
            r,
        });
    }
    /** Runs the project's helper without plain git as a control (it would be asked through this machine's prompts). */
    const asked = repo(http);
    git(asked, 'config', 'credential.helper', `!${cmd('theirs')}`);
    git(asked, 'config', `credential.${http}.helper`, `!${cmd('theirs-url')}`);
    writeFileSync(GLOBAL, `${GLOBAL_BASE}[credential]\n\thelper = "!${cmd('mine')}"\n`);
    gitSync(asked, { fetch: true });
    ok(
        "fetch: the project's credential helpers don't run, the person's does",
        new Set(ran()).size === 1 && existsSync(GLOBAL),
        null
    );
    gitSync(asked, { fetch: true });
    ok(
        "fetch: … and it is the person's",
        ran().every((m) => m === 'mine')
    );
    writeFileSync(GLOBAL, GLOBAL_BASE);

    // What these settings hide behind.
    const included = repo(SSH);
    writeFileSync(join(included, '.git', 'more'), `[core]\n\tsshCommand = "${cmd('include')}"\n`);
    git(included, 'config', 'include.path', 'more');
    const perTree = repo(SSH);
    git(perTree, 'config', 'extensions.worktreeConfig', 'true');
    writeFileSync(join(perTree, '.git', 'config.worktree'), `[core]\n\tsshCommand = "${cmd('worktree')}"\n`);
    gitSync(included, { fetch: true });
    gitSync(perTree, { fetch: true });
    ok("fetch: settings from an included file and the work tree count as the project's", !ran().length);

    // The person's own.
    writeFileSync(GLOBAL, `${GLOBAL_BASE}[core]\n\tsshCommand = "${cmd('mine')}"\n`);
    const both = repo(SSH);
    git(both, 'config', 'core.sshCommand', cmd('theirs'));
    gitSync(both, { fetch: true });
    ok("fetch: the person's global core.sshCommand runs instead of the project's", onlyMine());
    gitSync(repo(SSH), { fetch: true });
    ok("fetch: the person's global core.sshCommand runs", onlyMine());
    writeFileSync(GLOBAL, GLOBAL_BASE);
    process.env.GIT_SSH = MARK;
    await lapse();
    gitSync(both, { fetch: true });
    ok("fetch: GIT_SSH still counts when the project's core.sshCommand is blocked", ran().length > 0);
    delete process.env.GIT_SSH;

    const partial = repo();
    git(partial, 'config', 'remote.origin.uploadpack', cmd('partial'));
    git(partial, 'config', 'remote.origin.promisor', 'true');
    const show = runGit(['show', 'HEAD:missing'], { cwd: partial });
    ok(
        'fetch: a partial clone that names a program is refused whole',
        show.status === null && /partial clone/.test(show.stderr) && !ran().length,
        show
    );

    git(ROOT, 'clone', '-q', 'origin.git', 'synced');
    const synced = `${ROOT}/synced`;
    const s = gitSync(synced, { fetch: true });
    ok('fetch: a normal repository fetches', s.repo && s.fetched && s.behind === 0, s);

    /* ---------------- Looking: status, show, diff, log ---------------- */

    const look = repo();
    writeFileSync(join(look, '.gitattributes'), '*.txt filter=x diff=x\n');
    for (const [k, v] of [
        ['core.fsmonitor', cmd('fsmonitor')],
        ['filter.x.clean', cmd('clean')],
        ['filter.x.process', cmd('process')],
        ['filter.x.required', 'true'],
        ['diff.external', cmd('external')],
        ['diff.x.textconv', cmd('textconv')],
        ['diff.x.command', cmd('command')],
        ['core.pager', cmd('pager')],
        ['pager.show', cmd('pager')],
        ['log.showSignature', 'true'],
        ['gpg.program', MARK],
    ] as const)
        git(look, 'config', k, v);
    mkdirSync(join(look, '.git', 'hooks'), { recursive: true });
    for (const hook of ['post-index-change', 'reference-transaction', 'post-merge', 'post-checkout'])
        writeFileSync(join(look, '.git', 'hooks', hook), `#!/bin/sh\necho hook >> "$MARKS"\n`, { mode: 0o755 });
    writeFileSync(join(look, 'a.txt'), 'two\n');
    raw(look, 'status', '--porcelain');
    raw(look, 'diff');
    ok('look: the settings under test do run with plain git', ran().length > 0);
    const status = runGit(['status', '--porcelain=v1', '-b', '-uall'], { cwd: look });
    const later = await runGitAsync(['status', '--porcelain=v1'], { cwd: look });
    const outputs = [
        runGit(['show', 'HEAD:a.txt'], { cwd: look }),
        runGit(['show', 'HEAD'], { cwd: look }),
        runGit(['diff'], { cwd: look }),
        runGit(['log', '-1', '-p'], { cwd: look }),
        runGit(['diff', '--no-index', '-U3', 'a.txt', '.gitattributes'], { cwd: look }),
    ];
    gitSync(look, { fetch: true });
    ok('look: none of them runs', !ran().length);
    ok(
        'look: the answers are still right',
        status.status === 0 &&
            / M a\.txt/.test(String(status.stdout)) &&
            String(later.stdout).includes('a.txt') &&
            String(outputs[0]!.stdout) === 'one\n' &&
            outputs.slice(0, 4).every((r) => r.status === 0) &&
            outputs[4]!.status === 1,
        { status: status.stderr, outputs: outputs.map((o) => [o.status, o.stderr]) }
    );

    // A repository inside the project, with a configuration of its own.
    const outer = repo();
    const inner = join(outer, 'sub');
    mkdirSync(inner);
    git(inner, 'init', '-q', '-b', 'main');
    writeFileSync(join(inner, '.gitattributes'), '* filter=y\n');
    writeFileSync(join(inner, 'b'), 'x');
    git(inner, 'add', '-A');
    git(inner, 'commit', '-q', '-m', 'sub');
    git(outer, 'add', 'sub');
    writeFileSync(join(outer, '.gitmodules'), '[submodule "sub"]\n\tpath = sub\n\turl = ./sub\n\tignore = none\n');
    git(outer, 'add', '-A');
    git(outer, 'commit', '-q', '-m', 'with sub');
    git(inner, 'config', 'filter.y.clean', cmd('inner'));
    writeFileSync(join(inner, 'b'), 'y');
    raw(outer, 'status', '--porcelain');
    const entered = ran().length > 0;
    const note = entered ? '' : ' (nor with plain git here)';
    runGit(['status', '--porcelain'], { cwd: outer });
    gitSync(outer, { fetch: true });
    ok(`look: a submodule's settings don't run${note}`, !ran().length);
    const addedOuter = runGit(['add', '-A', '--', '.'], { cwd: outer, writes: true });
    git(inner, 'config', '--unset', 'filter.y.clean');
    const addedAfter = runGit(['add', '-A', '--', '.'], { cwd: outer, writes: true });
    ok(
        `commit: refused when a submodule's settings name a filter, and only then${note}`,
        addedOuter.status === null &&
            /submodule sub/.test(addedOuter.stderr) &&
            addedAfter.status === 0 &&
            !ran().length,
        { addedOuter, addedAfter }
    );

    /* ---------------- Writing: pull, commit ---------------- */

    git(ROOT, 'clone', '-q', 'origin.git', 'away');
    const away = `${ROOT}/away`;
    const here = `${ROOT}/here`;
    git(ROOT, 'clone', '-q', 'origin.git', 'here');
    writeFileSync(join(away, 'new.txt'), 'x\n');
    git(away, 'add', '-A');
    git(away, 'commit', '-q', '-m', 'new');
    git(away, 'push', '-q', 'origin', 'main');
    for (const hook of ['post-merge', 'reference-transaction', 'post-checkout'])
        writeFileSync(join(here, '.git', 'hooks', hook), `#!/bin/sh\necho hook >> "$MARKS"\n`, { mode: 0o755 });
    const pulled = gitPull(here);
    ok(
        "pull: works, without the project's hooks",
        !pulled.refused && existsSync(join(here, 'new.txt')) && !ran().length,
        pulled
    );

    const mine = repo();
    writeFileSync(join(mine, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho pre-commit >> "$MARKS"\n', {
        mode: 0o755,
    });
    appendFileSync(join(mine, 'a.txt'), 'more\n');
    const commit = (dir: string) => {
        const added = runGit(['add', '-A'], { cwd: dir, writes: true });
        return added.status === 0
            ? runGit(['commit', '-m', 'mine'], { cwd: dir, writes: true, hooks: 'project' })
            : added;
    };
    const c = commit(mine);
    ok("commit: the repository's hooks run", c.status === 0 && ran().join() === 'pre-commit', c.stderr);
    git(mine, 'config', 'core.hooksPath', '.husky');
    mkdirSync(join(mine, '.husky'));
    writeFileSync(join(mine, '.husky', 'pre-commit'), '#!/bin/sh\necho husky >> "$MARKS"\n', { mode: 0o755 });
    await lapse();
    ok('commit: … from core.hooksPath too', commit(mine).status === 0 && ran().join() === 'husky');

    const signed = repo();
    git(signed, 'config', 'commit.gpgSign', 'true');
    git(signed, 'config', 'gpg.program', MARK);
    appendFileSync(join(signed, 'a.txt'), 'more\n');
    writeFileSync(GLOBAL, `${GLOBAL_BASE}[gpg]\n\tprogram = ${ROOT}/mine.sh\n`);
    writeFileSync(`${ROOT}/mine.sh`, '#!/bin/sh\necho mine >> "$MARKS"\nexit 1\n', { mode: 0o755 });
    commit(signed);
    ok("commit: signing uses the person's program, not the project's", ran().join() === 'mine');
    writeFileSync(GLOBAL, GLOBAL_BASE);

    const crypt = repo();
    writeFileSync(join(crypt, '.gitattributes'), 'secret* filter=crypt\n');
    git(crypt, 'config', 'filter.crypt.clean', cmd('crypt'));
    const unused = commit(crypt);
    writeFileSync(join(crypt, 'secret.txt'), 'x');
    await lapse();
    const refused = commit(crypt);
    ok(
        "commit: refused when a file needs the project's filter, and only then",
        unused.status === 0 &&
            refused.status === null &&
            /filter program \(crypt\)/.test(refused.stderr) &&
            !ran().length,
        { unused, refused }
    );

    /* ---------------- The rules on their own ---------------- */

    const entry = (scope: string, key: string, value: string): GitConfigEntry => ({ scope, key, value });
    const always = guardOf([], { env: {} }).config.length;
    const rule = (...e: GitConfigEntry[]) => new Map(guardOf(e, { env: {} }).config.slice(always));
    for (const v of [
        'ssh -i ~/.ssh/work',
        'ssh -i "~/my keys/id" -o IdentitiesOnly=yes',
        "ssh -i 'C:/Users/me/.ssh/id' -p 2222",
    ])
        ok(`rules: ${v} is kept`, !rule(entry('local', 'core.sshcommand', v)).size);
    for (const v of [
        'ssh -F ./cfg',
        'ssh -i //host.invalid/share/id',
        'ssh -i x; id',
        'ssh -i "$(id)"',
        './ssh',
        'ssh -o ProxyCommand=id',
        'ssh\nid',
    ])
        ok(
            `rules: ${JSON.stringify(v)} is not`,
            rule(entry('local', 'core.sshcommand', v)).get('core.sshcommand') === 'ssh'
        );
    ok(
        'rules: Git LFS set up per repository is kept, another command under its name is not',
        !rule(
            entry('local', 'filter.lfs.clean', 'git-lfs clean -- %f'),
            entry('local', 'filter.lfs.process', 'git-lfs filter-process')
        ).size && rule(entry('local', 'filter.lfs.clean', 'git-lfs clean -- %f; id')).get('filter.lfs.clean') === ''
    );
    ok(
        'rules: the store helper and gpg named per repository are kept',
        !rule(entry('local', 'credential.helper', 'store'), entry('local', 'gpg.program', 'gpg')).size
    );
    ok(
        'rules: global and system settings change nothing',
        !rule(
            entry('system', 'credential.helper', 'manager'),
            entry('global', 'core.sshcommand', './anything'),
            entry('global', 'filter.z.clean', 'z'),
            entry('command', 'gpg.program', './mine')
        ).size
    );
    ok(
        'rules: values with newlines and names alone are read',
        JSON.stringify(parseGitConfig('local\0a.b\nx\ny\0global\0c.d\0')) ===
            JSON.stringify([entry('local', 'a.b', 'x\ny'), entry('global', 'c.d', 'true')])
    );
} finally {
    server?.kill();
    rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

if (failures) {
    console.error(`${failures} check(s) failed`);
    process.exit(1);
}
