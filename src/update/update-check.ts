import {
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    rmSync,
    unlinkSync,
    writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { replaceFile } from '#src/fs-replace.ts';
import { rpforgeIdentity } from '#src/profiles/store.ts';

/**
 * The CLI's update check (.plans/rpf-dev-and-forge.md §11): a cached, once-a-day look at the npm registry's
 * `latest` dist-tag for @quixomatic/rpf, a one-line notice after a command when a newer version exists, and the
 * installer detection behind `rpf update`. Everything here is pure or touches only the cache file, so it can be
 * tested without the network; the fetch itself is injected.
 */

export const PACKAGE_NAME = '@quixomatic/rpf';
export const REGISTRY_LATEST = 'https://registry.npmjs.org/@quixomatic%2frpf/latest';
/** How long a registry answer stays fresh. */
export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

export interface UpdateCache {
    /** Epoch ms of the last registry answer (or failed attempt, so a dead network isn't retried every command). */
    checkedAt: number;
    /** The registry's latest version at checkedAt, or null when the attempt failed. */
    latest: string | null;
}

/* ---------------- Versions ---------------- */

interface Parsed {
    nums: number[];
    pre: string[];
}

/** Splits `1.2.3-beta.4+build` into numbers and prerelease identifiers (build metadata ignored, `v` prefix allowed). */
function parse(v: string): Parsed | null {
    const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(v).trim());
    if (!m) return null;
    return {
        nums: [parseInt(m[1], 10), parseInt(m[2] || '0', 10), parseInt(m[3] || '0', 10)],
        pre: m[4] ? m[4].split('.') : [],
    };
}

/**
 * Semver precedence: -1 when a < b, 0 when equal, 1 when a > b. Missing minor / patch count as 0; a prerelease
 * sorts below its release; prerelease identifiers compare numerically when both are numbers, else as strings
 * (numbers first). Unparseable versions compare as equal, so a garbage registry answer never triggers a notice.
 * @param a a version such as `0.1.0` or `1.2.0-beta.2`
 * @param b another version
 * @returns -1, 0 or 1
 */
export function compareVersions(a: string, b: string): number {
    const pa = parse(a);
    const pb = parse(b);
    if (!pa || !pb) return 0;
    for (let i = 0; i < 3; i++) if (pa.nums[i] !== pb.nums[i]) return pa.nums[i] < pb.nums[i] ? -1 : 1;
    if (!pa.pre.length || !pb.pre.length) return pa.pre.length === pb.pre.length ? 0 : pa.pre.length ? -1 : 1;
    const n = Math.max(pa.pre.length, pb.pre.length);
    for (let i = 0; i < n; i++) {
        const x = pa.pre[i];
        const y = pb.pre[i];
        if (x === undefined) return -1;
        if (y === undefined) return 1;
        if (x === y) continue;
        const xn = /^\d+$/.test(x);
        const yn = /^\d+$/.test(y);
        if (xn && yn) return parseInt(x, 10) < parseInt(y, 10) ? -1 : 1;
        if (xn !== yn) return xn ? -1 : 1;
        return x < y ? -1 : 1;
    }
    return 0;
}

/** True when `latest` is a newer release than `current` (a prerelease `latest` never nags a release user). */
export function isNewer(current: string, latest: string | null | undefined): boolean {
    if (!latest) return false;
    const p = parse(latest);
    if (!p || p.pre.length) return false;
    return compareVersions(current, latest) < 0;
}

/* ---------------- Cache ---------------- */

/** The cache file inside the rpf config dir. */
export function cacheFile(home: string): string {
    return join(home, 'update-check.json');
}

/**
 * The cached answer, or null when absent or unreadable (a corrupt file is treated as "never checked").
 * @param home the rpf config dir (~/.rpforge)
 */
export function readCache(home: string): UpdateCache | null {
    const f = cacheFile(home);
    if (!existsSync(f)) return null;
    try {
        const v = JSON.parse(readFileSync(f, 'utf8'));
        if (!v || typeof v.checkedAt !== 'number' || !isFinite(v.checkedAt)) return null;
        return { checkedAt: v.checkedAt, latest: typeof v.latest === 'string' ? v.latest : null };
    } catch {
        return null;
    }
}

/** Writes the cache atomically (temp file + rename) so two parallel commands never leave half a file. */
export function writeCache(home: string, c: UpdateCache): void {
    const f = cacheFile(home);
    mkdirSync(dirname(f), { recursive: true });
    const tmp = `${f}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(c) + '\n');
    replaceFile(tmp, f);
}

/** True when the cache is missing, unreadable, from the future (clock change) or older than the interval. */
export function isStale(c: UpdateCache | null, now = Date.now(), interval = CHECK_INTERVAL_MS): boolean {
    if (!c) return true;
    return c.checkedAt > now || now - c.checkedAt >= interval;
}

/* ---------------- When to stay silent ---------------- */

export interface SilenceInput {
    env: Record<string, string | undefined>;
    /** stderr is a terminal. */
    tty: boolean;
    json?: boolean;
    quiet?: boolean;
    /** The command speaks a protocol on stdio (`rpf mcp`): never write anything. */
    protocol?: boolean;
    /** The config's `updateCheck` setting (false turns it off). */
    configEnabled?: boolean;
}

/**
 * Why the update notice must stay silent, or '' when it may show. CI, non-TTY stderr, --json, --quiet and the MCP
 * protocol mode are silent; RPF_NO_UPDATE_CHECK=1, NO_UPDATE_NOTIFIER (the common convention) or the config's
 * `updateCheck: false` turn the check off entirely, and so does the dev identity (RPFORGE_IDENTITY=dev: a workspace
 * build, updated from source, never from npm).
 */
export function silenceReason(i: SilenceInput): string {
    const on = (v: string | undefined) => !!v && v !== '0' && v.toLowerCase() !== 'false';
    if (i.protocol) return 'protocol';
    if (rpforgeIdentity(i.env) === 'dev') return 'dev';
    if (on(i.env.RPF_NO_UPDATE_CHECK) || on(i.env.NO_UPDATE_NOTIFIER)) return 'env';
    if (i.configEnabled === false) return 'config';
    if (on(i.env.CI)) return 'ci';
    if (i.json) return 'json';
    if (i.quiet) return 'quiet';
    if (!i.tty) return 'not-tty';
    return '';
}

/* ---------------- Registry ---------------- */

export type FetchLike = (
    url: string,
    init?: { signal?: AbortSignal; headers?: Record<string, string> }
) => Promise<{
    ok: boolean;
    json(): Promise<any>;
}>;

/**
 * Asks the registry for the latest version. Never throws: null on any failure (offline, timeout, bad JSON).
 * @param fetchImpl fetch (injected for tests)
 * @param timeoutMs abort after this long
 */
export async function fetchLatest(fetchImpl: FetchLike, timeoutMs = 2000): Promise<string | null> {
    try {
        const res = await fetchImpl(REGISTRY_LATEST, {
            signal: AbortSignal.timeout(timeoutMs),
            headers: { Accept: 'application/json' },
        });
        if (!res.ok) return null;
        const body = await res.json();
        return body && typeof body.version === 'string' && parse(body.version) ? body.version : null;
    } catch {
        return null;
    }
}

/**
 * Refreshes the cache when stale and returns the (possibly refreshed) cache. A failed fetch is cached too (latest
 * null), so the next attempt waits a full interval.
 */
export async function refreshCache(home: string, fetchImpl: FetchLike, now = Date.now()): Promise<UpdateCache> {
    const cached = readCache(home);
    if (!isStale(cached, now)) return cached as UpdateCache;
    const latest = await fetchLatest(fetchImpl);
    const next: UpdateCache = { checkedAt: now, latest: latest || (cached && cached.latest) || null };
    try {
        writeCache(home, next);
    } catch {
        // A read-only home isn't worth an error: the check just repeats next time.
    }
    return next;
}

/* ---------------- Installer detection ---------------- */

export type Installer = 'npm' | 'pnpm' | 'bun' | 'yarn' | 'unknown';

/**
 * The global install command per installer (unknown → npm's, printed rather than run).
 * @param i the installer
 * @param target what to install (default the registry's latest; a tarball path when testing an update locally)
 */
export function installCommand(
    i: Installer,
    target = `${PACKAGE_NAME}@latest`
): { cmd: string; args: string[]; text: string } {
    const table: Record<Installer, [string, string[]]> = {
        npm: ['npm', ['install', '-g', target]],
        pnpm: ['pnpm', ['add', '-g', target]],
        bun: ['bun', ['add', '-g', target]],
        yarn: ['yarn', ['global', 'add', target]],
        unknown: ['npm', ['install', '-g', target]],
    };
    const [cmd, args] = table[i];
    return { cmd, args, text: [cmd].concat(args).join(' ') };
}

/**
 * How rpf was installed, from where its entry script lives (the most reliable signal), then the user agent of the
 * package manager that launched it. Path patterns: bun `/.bun/install/global/`, pnpm `/pnpm/global/` or
 * `/.pnpm/`, yarn `/.config/yarn/global/` or `/Yarn/Data/global/`, npm `…/node_modules/@quixomatic/rpf/` anywhere
 * else (npm's global root: `%APPDATA%/npm`, `/usr/local/lib`, nvm, volta …). A source checkout is `unknown`.
 * @param entry the path of the running CLI script (process.argv[1], resolved)
 * @param userAgent npm_config_user_agent, when a package manager started us
 */
export function detectInstaller(entry: string, userAgent?: string): Installer {
    // Both separators: an entry path can come from either OS (and the tests check Windows paths everywhere).
    const p = (entry || '').replace(/\\/g, '/').toLowerCase();
    if (p.includes('/.bun/install/global/')) return 'bun';
    if (p.includes('/pnpm/global/') || p.includes('/.pnpm/') || p.includes('/pnpm-global/')) return 'pnpm';
    if (p.includes('/yarn/global/') || p.includes('/yarn/data/global/') || p.includes('/.yarn/')) return 'yarn';
    if (p.includes('/node_modules/@quixomatic/rpf/')) return 'npm';
    const ua = (userAgent || '').toLowerCase();
    if (ua.startsWith('pnpm/')) return 'pnpm';
    if (ua.startsWith('bun/')) return 'bun';
    if (ua.startsWith('yarn/')) return 'yarn';
    if (ua.startsWith('npm/')) return 'npm';
    return 'unknown';
}

/** The one-line notice (no color; the caller styles it). */
export function noticeText(current: string, latest: string, installer: Installer): string {
    return `rpf ${latest} is available (you have ${current}): run \`rpf update\` (${installCommand(installer).text})`;
}

/* ---------------- Updating while rpf runs ---------------- */

/**
 * The installed package's root folder for an entry script (the folder whose package.json is @quixomatic/rpf), or ''
 * when the script isn't inside a global install (a source checkout).
 * @param entry the running CLI script (process.argv[1])
 */
export function installRoot(entry: string): string {
    let dir = dirname(entry || '.');
    for (let i = 0; i < 6; i++) {
        try {
            const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
            if (pkg?.name === PACKAGE_NAME) {
                // Only an installed copy: <...>/node_modules/@quixomatic/rpf.
                const scope = dirname(dir);
                return basename(scope) === '@quixomatic' && basename(dirname(scope)) === 'node_modules' ? dir : '';
            }
        } catch {
            // No package.json here: keep walking up.
        }
        const up = dirname(dir);
        if (up === dir) break;
        dir = up;
    }
    return '';
}

/** npm's move-aside folder for the old copy during an update (`.rpf-<random>` next to the package). */
const LEFTOVER = /^\.rpf-[A-Za-z0-9]{4,}$/;

/**
 * Removes what an earlier update left behind: npm moves the old copy aside as `.rpf-<random>` and deletes it after
 * installing, but on Windows a file another process still has open (esbuild.exe, a native addon a running rpf
 * loaded) can't be deleted, so the folder stays. Best effort: whatever is still in use is kept for the next sweep.
 * @param root the installed package folder (installRoot); '' does nothing
 * @returns the folders removed and the ones that are still (partly) in use
 */
export function sweepLeftovers(root: string): { removed: string[]; kept: string[] } {
    const out = { removed: [] as string[], kept: [] as string[] };
    if (!root) return out;
    const scope = dirname(root);
    let names: string[] = [];
    try {
        names = readdirSync(scope);
    } catch {
        return out;
    }
    for (const name of names) {
        if (!LEFTOVER.test(name)) continue;
        const dir = join(scope, name);
        try {
            rmSync(dir, { recursive: true, force: true, maxRetries: 2 });
            out.removed.push(dir);
        } catch {
            out.kept.push(dir);
        }
    }
    return out;
}

/** A long-running rpf process (forge, dev, mcp), as recorded in the rpf home while it runs. */
export interface RunningRpf {
    pid: number;
    command: string;
    /** Its install folder (installRoot), '' for a source checkout. */
    root: string;
    startedAt: string;
    /** Forge only: its port, and that it can update itself out of process (`rpf update` asks it to). */
    port?: number;
    handoff?: boolean;
}

/** The folder of running-process records. */
function runningDir(home: string): string {
    return join(home, 'running');
}

/**
 * Records this process as a running rpf until it exits, so `rpf update` (and Forge's updater) can say what still
 * holds the install's files.
 * @param home the rpf config dir
 * @param command the long-running command (forge, dev, mcp)
 * @param root this process's install folder (installRoot)
 * @param extra Forge's port and handoff support
 */
export function markRunning(
    home: string,
    command: string,
    root: string,
    extra: Pick<RunningRpf, 'port' | 'handoff'> = {}
): void {
    const file = join(runningDir(home), `${process.pid}.json`);
    try {
        mkdirSync(runningDir(home), { recursive: true });
        const rec: RunningRpf = { pid: process.pid, command, root, startedAt: new Date().toISOString(), ...extra };
        writeFileSync(file, JSON.stringify(rec) + '\n');
    } catch {
        // A read-only home only costs the warning.
        return;
    }
    process.once('exit', () => {
        try {
            unlinkSync(file);
        } catch {
            // Already gone.
        }
    });
}

/** True when a process with this pid exists (signal 0 only checks; EPERM means it exists but isn't ours). */
export function alive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch (e) {
        return (e as NodeJS.ErrnoException).code === 'EPERM';
    }
}

/**
 * The other rpf processes running from an install. Records of processes that are gone (killed before their exit
 * handler ran) are deleted on the way.
 * @param home the rpf config dir
 * @param root the install folder to match ('' matches none)
 * @param isAlive pid check (injected in tests)
 */
export function listRunning(home: string, root: string, isAlive: (pid: number) => boolean = alive): RunningRpf[] {
    const out: RunningRpf[] = [];
    let names: string[] = [];
    try {
        names = readdirSync(runningDir(home));
    } catch {
        return out;
    }
    for (const name of names) {
        const file = join(runningDir(home), name);
        let rec: RunningRpf;
        try {
            rec = JSON.parse(readFileSync(file, 'utf8'));
        } catch {
            continue;
        }
        if (!rec || typeof rec.pid !== 'number' || rec.pid === process.pid) continue;
        if (!isAlive(rec.pid)) {
            try {
                unlinkSync(file);
            } catch {
                // Someone else cleaned it.
            }
            continue;
        }
        if (root && rec.root === root) out.push(rec);
    }
    return out;
}

/**
 * The warning `rpf update` prints when rpf processes from the same install are running.
 * @param running the processes (listRunning)
 * @param platform process.platform
 * @returns the warning, '' when none run
 */
export function runningWarning(running: RunningRpf[], platform: string): string {
    if (!running.length) return '';
    const list = running.map((r) => `rpf ${r.command} (pid ${r.pid})`).join(', ');
    return platform === 'win32'
        ? `Still running from this install: ${list}. Windows keeps their files open, so npm may leave a .rpf-* folder behind. Stop them first, or run rpf update again after they stop to clean it up.`
        : `Still running from this install: ${list}. They keep the old version until you restart them.`;
}
