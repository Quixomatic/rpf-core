import { execFile, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Every git command rpf and Forge run in a project goes through here, so a project's own git configuration can't run
 * commands. Opening a folder already runs git in it (status, a quiet fetch), and the folder may come from a ZIP or a
 * share with a `.git/config` someone else wrote.
 *
 * What is the person's keeps working: their global and system settings, their environment, the SSH agent, credential
 * helpers and commit signing. Only settings from the project itself (`--local`, `--worktree` and what those include)
 * are looked at: one that names a program is replaced by the person's own value, or git's default, for that one call.
 * A few plain values people do set per repository are kept (PLAIN). Nothing is ever written to the configuration.
 *
 * Hooks are the project's too. They run only when the person commits (`hooks: 'project'`), as with git itself.
 */

/** How a git call runs. */
export interface GitOptions {
    /** The project folder (absent for commands on loose files, such as merge-file). */
    cwd?: string;
    /** The deadline in ms. */
    timeoutMs?: number;
    /** The most output to take, in bytes. */
    maxBuffer?: number;
    /**
     * Nobody asked for this call (a background check): git, its credential helpers and ssh never ask for anything. They
     * answer from what is stored, or the call fails.
     */
    background?: boolean;
    /** `project` runs the repository's hooks: only for a commit the person makes. Default: the person's own hooks only. */
    hooks?: 'project';
    /** The call puts file contents into the repository or the work tree; refused when that needs a blocked filter. */
    writes?: boolean;
}

/** A finished git call. */
export interface GitResult {
    /** The exit code; null when git didn't run or was stopped. */
    status: number | null;
    stdout: Buffer;
    /** What went wrong: git's own message, or why it didn't run. */
    stderr: string;
}

/** One configuration entry. */
export interface GitConfigEntry {
    scope: string;
    /** Section and name in lower case, a subsection as written: `filter.LFS.clean`. */
    key: string;
    value: string;
}

/** What a project's configuration changes about a call. */
export interface GitGuard {
    /** `-c` settings, in order. */
    config: [string, string][];
    /** Environment variables to set. */
    env: Record<string, string>;
    /** Filters of the project's own whose commands are blocked (file contents can't pass through them). */
    blockedFilters: string[];
    /** The program a fetch starts on the other side, in place of the project's. */
    uploadPack?: string;
    /** Why no call can be made in this repository at all. */
    refusal?: string;
}

/** Commands of git's own or its usual companions that a project may name: they run nothing the project wrote. */
const PLAIN = {
    /** ssh with a key file of the person's, and nothing that runs a program or reads another configuration. */
    ssh: /^ssh(?:\.exe)?(?: -i (?:"[^"$`\\]+"|'[^']+'|[\w~.:/-]+)| -o IdentitiesOnly=(?:yes|no)| -[46]| -p \d+)*$/,
    credential: /^(?:manager|manager-core|store|cache|osxkeychain|wincred|libsecret)$/,
    sign: /^(?:gpg|gpg2|gpgsm|ssh-keygen)(?:\.exe)?$/,
    lfs: /^git-lfs (?:(?:clean|smudge)(?: --skip)? -- %f|filter-process(?: --skip)?)$/,
};

/** A network path inside a command (reading a key from one would connect to that server). */
const NETWORK_PATH = /(?:^|[\s"'])(?:\/\/|\\\\)/;

const LOCAL = new Set(['local', 'worktree']);

/** Reads `git config --list --show-scope -z`: scope, NUL, key, newline, value, NUL (no newline: no value). */
export function parseGitConfig(text: string): GitConfigEntry[] {
    const parts = text.split('\0');
    const out: GitConfigEntry[] = [];
    for (let i = 0; i + 1 < parts.length; i += 2) {
        const entry = parts[i + 1]!;
        const at = entry.indexOf('\n');
        out.push({
            scope: parts[i]!,
            key: at < 0 ? entry : entry.slice(0, at),
            // A name alone means true.
            value: at < 0 ? 'true' : entry.slice(at + 1),
        });
    }
    return out;
}

/**
 * What to change for a call so that nothing from the project's configuration runs.
 * @param entries the configuration git would use, in order
 * @param o.hooks as GitOptions.hooks
 * @param o.env the environment the call gets
 * @param o.noFile a path with no files under it (hooks are looked for there)
 */
export function guardOf(
    entries: GitConfigEntry[],
    o: { hooks?: 'project'; env: NodeJS.ProcessEnv; noFile?: string }
): GitGuard {
    const config: [string, string][] = [];
    const env: Record<string, string> = {};
    const blockedFilters = new Set<string>();
    let uploadPack: string | undefined;
    const mine = entries.filter((e) => !LOCAL.has(e.scope));
    const theirs = entries.filter((e) => LOCAL.has(e.scope));
    /** The person's own value (git takes the last one), else a default. */
    const own = (key: string, fallback: string) => mine.findLast((e) => e.key === key)?.value ?? fallback;
    const done = new Set<string>();
    /** Puts the person's value (or the default) in place of the project's, once per key. */
    const restore = (key: string, fallback: string) => {
        if (done.has(key)) return;
        done.add(key);
        config.push([key, own(key, fallback)]);
    };

    // Whatever the project says: a file monitor is a program, git only opens repositories that look like one at their
    // top (a bare repository hidden in a folder brings its own configuration), no clean-up starts behind a quick
    // check, changed submodules aren't entered (each has a configuration of its own), and `ext::` addresses, which are
    // commands, stay off unless the person allowed them.
    config.push(
        ['core.fsmonitor', 'false'],
        ['safe.bareRepository', 'explicit'],
        ['gc.auto', '0'],
        ['maintenance.auto', 'false'],
        ['diff.ignoreSubmodules', 'dirty'],
        ['submodule.recurse', 'false'],
        ['fetch.recurseSubmodules', 'false'],
        ['protocol.ext.allow', own('protocol.ext.allow', 'never')]
    );
    if (o.hooks !== 'project') config.push(['core.hooksPath', own('core.hookspath', o.noFile ?? '/dev/null')]);

    for (const { key, value } of theirs) {
        const dot = key.indexOf('.');
        const last = key.lastIndexOf('.');
        const section = key.slice(0, dot);
        const name = key.slice(last + 1);
        if (key === 'core.sshcommand') {
            if (PLAIN.ssh.test(value) && !NETWORK_PATH.test(value)) continue;
            // GIT_SSH (a program's path) counts for less than core.sshCommand, so it moves up to keep working.
            const program = o.env.GIT_SSH;
            restore(key, program ? `'${program.replaceAll("'", `'\\''`)}'` : 'ssh');
        } else if (key === 'core.askpass') restore(key, o.env.SSH_ASKPASS || '');
        else if (key === 'core.alternaterefscommand') restore(key, 'true');
        else if (key === 'core.editor' || key === 'sequence.editor') restore(key, 'true');
        // The first matching core.gitProxy wins, so a later one can't replace it; the variable can, and empty means none.
        else if (key === 'core.gitproxy') env.GIT_PROXY_COMMAND ??= o.env.GIT_PROXY_COMMAND ?? '';
        else if (section === 'gpg' && name === 'program') {
            const format = key.slice(dot + 1, last);
            if (!PLAIN.sign.test(value))
                restore(key, format === 'ssh' ? 'ssh-keygen' : format === 'x509' ? 'gpgsm' : 'gpg');
        } else if (key === 'gpg.ssh.defaultkeycommand') restore(key, 'false');
        else if (section === 'filter' && (name === 'clean' || name === 'smudge' || name === 'process')) {
            const filter = key.slice(dot + 1, last);
            const same = mine.findLast((e) => e.key === key)?.value === value;
            if (value === '' || same || (filter === 'lfs' && PLAIN.lfs.test(value))) continue;
            restore(key, '');
            if (own(key, '') === '') {
                blockedFilters.add(filter);
                restore(`filter.${filter}.required`, 'false');
            }
        } else if (section === 'remote' && name === 'uploadpack') {
            // Git takes the first of these, so only the command line can replace one (safeArgs).
            uploadPack = own(key, 'git-upload-pack');
        }
        // An empty helper name fails the call: an address that needs a helper the project chose isn't used.
        else if (section === 'remote' && name === 'vcs') restore(key, '');
        else if (section === 'protocol' && name === 'allow')
            restore(key, key === 'protocol.ext.allow' ? 'never' : 'user');
        else if (section === 'merge' && name === 'driver') restore(key, 'false');
        else if (section === 'diff' && (name === 'external' || name === 'command' || name === 'textconv'))
            restore(key, '');
        else if (section === 'lfs' && (name === 'path' || name === 'clean' || name === 'smudge')) restore(key, 'false');
        else if (section === 'hook' && o.hooks !== 'project')
            restore(`hook.${key.slice(dot + 1, last)}.enabled`, 'false');
    }

    // Helpers add up, so one of the project's can't be replaced by itself: the list starts over with the person's.
    const isHelper = (key: string) => key.startsWith('credential.') && key.endsWith('.helper');
    if (theirs.some((e) => isHelper(e.key) && e.value !== '' && !PLAIN.credential.test(e.value))) {
        config.push(['credential.helper', '']);
        for (const e of entries)
            if (isHelper(e.key) && (!LOCAL.has(e.scope) || e.value === '' || PLAIN.credential.test(e.value)))
                config.push([e.key, e.value]);
    }
    // A partial clone fetches what is missing behind any command, where no flag reaches.
    const partial = entries.some((e) =>
        /^extensions\.partialclone$|^remote\..*\.(?:promisor|partialclonefilter)$/.test(e.key)
    );
    return {
        config,
        env,
        blockedFilters: [...blockedFilters],
        ...(uploadPack ? { uploadPack } : {}),
        ...(uploadPack && partial
            ? {
                  refusal:
                      "This repository is a partial clone whose own settings name a program (uploadpack), and Forge and rpf don't run programs a project chose.",
              }
            : {}),
    };
}

/** Variables that point git at another repository than the folder's (set while rpf runs inside a git hook). */
const REPOSITORY_VARIABLES = new Set([
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_COMMON_DIR',
    'GIT_INDEX_FILE',
    'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES',
    'GIT_NAMESPACE',
    'GIT_PREFIX',
]);

/** The environment of a call, before what the project's configuration adds. */
function baseEnv(o: GitOptions): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {};
    for (const [k, v] of Object.entries(process.env)) if (!REPOSITORY_VARIABLES.has(k.toUpperCase())) env[k] = v;
    // Messages are matched in places: keep them in English (a commit's hooks keep the person's language). A check never
    // waits for, or takes, the index lock.
    if (o.hooks !== 'project') env.LC_ALL = 'C';
    if (!o.writes) env.GIT_OPTIONAL_LOCKS = '0';
    if (o.background)
        Object.assign(env, {
            GIT_TERMINAL_PROMPT: '0',
            GCM_INTERACTIVE: 'never',
            GIT_ASKPASS: '',
            SSH_ASKPASS: '',
            SSH_ASKPASS_REQUIRE: 'never',
        });
    return env;
}

/** Flags every call gets: no pager, whatever names one. */
const FLAGS = ['--no-pager'];
/** The arguments that list the configuration with where each entry comes from (git 2.26 or later). */
const LIST = [...FLAGS, '-c', 'safe.bareRepository=explicit', 'config', '--list', '--show-scope', '--includes', '-z'];
/** How long a folder's configuration is remembered: one status is many git calls. */
const REMEMBER_MS = 1500;
const remembered = new Map<string, { at: number; entries: GitConfigEntry[] }>();

/** The git call for arguments and a guard. A key with `=` in it can't be a `-c` setting and goes in the environment. */
function commandOf(
    args: string[],
    guard: GitGuard,
    base: NodeJS.ProcessEnv
): { args: string[]; env: NodeJS.ProcessEnv } {
    const flags: string[] = [];
    const env = { ...base, ...guard.env };
    let count = Number(env.GIT_CONFIG_COUNT) || 0;
    for (const [key, value] of guard.config) {
        if (!key.includes('=')) flags.push('-c', `${key}=${value}`);
        else {
            env[`GIT_CONFIG_KEY_${count}`] = key;
            env[`GIT_CONFIG_VALUE_${count}`] = value;
            env.GIT_CONFIG_COUNT = String(++count);
        }
    }
    return { args: [...FLAGS, ...flags, ...args], env };
}

/**
 * Subcommand flags that keep a project's programs out where configuration can't: external diffs and text conversions,
 * and submodules, each with a configuration of its own.
 */
function safeArgs(args: string[], guard: GitGuard): string[] {
    const [sub, ...rest] = args;
    if (sub === 'diff' || sub === 'show' || sub === 'log') return [sub, '--no-ext-diff', '--no-textconv', ...rest];
    if (sub === 'status') return [sub, '--ignore-submodules=dirty', ...rest];
    if (sub === 'fetch' || sub === 'pull')
        return [
            sub,
            '--no-recurse-submodules',
            ...(guard.uploadPack ? [`--upload-pack=${guard.uploadPack}`] : []),
            ...rest,
        ];
    return args;
}

/** A result for a call that wasn't made. */
const refusal = (stderr: string): GitResult => ({ status: null, stdout: Buffer.alloc(0), stderr });

/** Why the configuration can't be read, in words (without it nothing else runs: it couldn't be checked). */
function configError(stderr: string): string {
    return /show-scope/.test(stderr)
        ? "This git is too old to check a project's settings safely: update git (2.26 or later)."
        : stderr || "git couldn't read this folder's configuration.";
}

/** The refusal for files that need a blocked filter. */
const filterError = (filters: string[]) =>
    `This repository's own git settings give a filter program (${filters.join(', ')}) for files here, and Forge and rpf don't run programs a project chose. Use git itself for this, or set the filter up in your global git settings.`;

/** `ls-files` arguments for the files that go through one of the filters (git's own attribute match). */
const filteredFiles = (filters: string[]) => [
    'ls-files',
    '-co',
    '--exclude-standard',
    '--',
    ...filters.map((f) => `:(top,attr:filter=${f})`),
];

/**
 * Why a call that writes can't be made: a submodule (or one inside it) whose own settings name a filter program.
 * @param dir a folder of the repository
 * @param env the call's environment
 * @param call runs git
 * @param depth how many submodules down this is
 * @returns the reason, '' for none
 */
function submoduleFilters(
    dir: string,
    env: NodeJS.ProcessEnv,
    call: (args: string[], env: NodeJS.ProcessEnv, cwd: string) => GitResult,
    depth = 0
): string {
    const listed = call(
        [...FLAGS, '-c', 'core.fsmonitor=false', 'ls-files', '-s', '-z', '--full-name', ':/'],
        env,
        dir
    );
    // Not a repository, or no files yet: the call itself says so.
    if (listed.status !== 0) return '';
    // Mode 160000 is a submodule: "160000 <commit> 0<tab><path from the top>".
    const paths = listed.stdout
        .toString('utf8')
        .split('\0')
        .filter((l) => l.startsWith('160000 '))
        .map((l) => l.slice(l.indexOf('\t') + 1));
    if (!paths.length) return '';
    const top = call([...FLAGS, 'rev-parse', '--show-toplevel'], env, dir)
        .stdout.toString('utf8')
        .trim();
    for (const path of paths) {
        const sub = join(top, path);
        // Without a .git of its own it isn't checked out, and git doesn't look inside.
        if (!existsSync(join(sub, '.git'))) continue;
        const config = call(LIST, env, sub);
        if (config.status !== 0) return `The submodule ${path} couldn't be checked: ${configError(config.stderr)}`;
        const { blockedFilters } = guardOf(parseGitConfig(config.stdout.toString('utf8')), { env });
        if (blockedFilters.length) return `In the submodule ${path}: ${filterError(blockedFilters)}`;
        const deeper =
            depth < 10 ? submoduleFilters(sub, env, call, depth + 1) : 'Submodules are nested too deeply to check.';
        if (deeper) return deeper;
    }
    return '';
}

/**
 * Runs git and waits for it.
 * @param args the command and its arguments
 * @param o where and how
 * @returns the outcome; it never throws
 */
export function runGit(args: string[], o: GitOptions = {}): GitResult {
    const base = baseEnv(o);
    const call = (a: string[], env: NodeJS.ProcessEnv, cwd = o.cwd): GitResult => {
        const r = spawnSync('git', a, {
            cwd,
            env,
            windowsHide: true,
            timeout: o.timeoutMs ?? 15_000,
            maxBuffer: o.maxBuffer ?? 64 * 1024 * 1024,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        return {
            status: r.status,
            stdout: r.stdout ?? Buffer.alloc(0),
            stderr: String(r.stderr || '').trim() || (r.error ? String(r.error.message || r.error) : ''),
        };
    };
    const known = recall(o.cwd);
    let entries = known;
    if (!entries) {
        const listed = call(LIST, base);
        if (listed.status !== 0) return refusal(configError(listed.stderr));
        entries = remember(o.cwd, listed.stdout);
    }
    const guard = guardOf(entries, { hooks: o.hooks, env: base });
    if (guard.refusal) return refusal(guard.refusal);
    const run = (a: string[]) => {
        const c = commandOf(safeArgs(a, guard), guard, base);
        return call(c.args, c.env);
    };
    // Staging looks inside submodules whatever the flags and settings say, and each has settings of its own.
    if (o.writes) {
        const inside = submoduleFilters(o.cwd ?? process.cwd(), base, call);
        if (inside) return refusal(inside);
    }
    if (o.writes && guard.blockedFilters.length) {
        const files = run(filteredFiles(guard.blockedFilters));
        if (files.status !== 0 || files.stdout.length) return refusal(filterError(guard.blockedFilters));
    }
    return run(args);
}

/**
 * runGit without blocking.
 * @param args the command and its arguments
 * @param o where and how (calls that write are made with runGit)
 * @returns the outcome; it never rejects
 */
export async function runGitAsync(args: string[], o: Omit<GitOptions, 'writes' | 'hooks'> = {}): Promise<GitResult> {
    const base = baseEnv(o);
    const call = (a: string[], env: NodeJS.ProcessEnv) =>
        new Promise<GitResult>((done) => {
            const child = execFile(
                'git',
                a,
                {
                    cwd: o.cwd,
                    env,
                    encoding: 'buffer',
                    windowsHide: true,
                    timeout: o.timeoutMs ?? 15_000,
                    maxBuffer: o.maxBuffer ?? 64 * 1024 * 1024,
                },
                (e, stdout, stderr) =>
                    done({
                        status: !e ? 0 : typeof e.code === 'number' ? e.code : null,
                        stdout,
                        stderr:
                            String(stderr || '').trim() ||
                            (e ? (e.killed ? 'git took too long to answer.' : e.message) : ''),
                    })
            );
            child.stdin?.end();
        });
    let entries = recall(o.cwd);
    if (!entries) {
        const listed = await call(LIST, base);
        if (listed.status !== 0) return refusal(configError(listed.stderr));
        entries = remember(o.cwd, listed.stdout);
    }
    const guard = guardOf(entries, { env: base });
    if (guard.refusal) return refusal(guard.refusal);
    const c = commandOf(safeArgs(args, guard), guard, base);
    return call(c.args, c.env);
}

/** A folder's configuration when it was read a moment ago. */
function recall(cwd: string | undefined): GitConfigEntry[] | undefined {
    const r = remembered.get(cwd ?? '');
    return r && Date.now() - r.at < REMEMBER_MS ? r.entries : undefined;
}

/** Keeps a folder's configuration for the calls that follow. */
function remember(cwd: string | undefined, listed: Buffer): GitConfigEntry[] {
    const entries = parseGitConfig(listed.toString('utf8'));
    const now = Date.now();
    for (const [k, v] of remembered) if (now - v.at >= REMEMBER_MS) remembered.delete(k);
    remembered.set(cwd ?? '', { at: now, entries });
    return entries;
}
