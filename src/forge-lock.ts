import { mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { replaceFile } from './fs-replace.ts';
import { alive } from './update/update-check.ts';

/**
 * One Forge at a time per rpf home (.plans/forge-desktop.md §4.3). `rpf forge` (browser mode, npm) and the Forge
 * desktop app (its bundled rpf, run by Electron) share `~/.rpforge`, and chats and the edit ledger are not safe for
 * two writers. Whichever starts first holds `forge.lock`; the second one hands off to it (opens its project there,
 * or asks it to stop) instead of starting a second server.
 *
 * The lock is a small JSON record created with an exclusive open (`wx`), so two starts racing for it can't both win.
 * A record whose process is gone (killed before its exit handler ran) is stale and is replaced. A record whose pid
 * was reused by an unrelated process after a reboot is caught by the health probe (forgeAnswers): only a Forge that
 * answers on the recorded port with the recorded pid counts as live.
 *
 * `rpf dev` and `rpf mcp` never take this lock: Claude Code + the CLI/MCP keep working whatever Forge does.
 */

/** Which kind of Forge holds the lock: `rpf forge` in a browser, or the desktop app. */
export type ForgeHostKind = 'browser' | 'desktop';

/** The lock file's record format (the format guard's rule applies: a newer one is never overwritten while live). */
export const FORGE_LOCK_FORMAT = 1;

/** The lock record in `<home>/forge.lock`. */
export interface ForgeLock {
    format: number;
    /** The process that runs the Forge server (the desktop app's server child, not its window process). */
    pid: number;
    kind: ForgeHostKind;
    /** The rpf version that holds it. */
    version: string;
    startedAt: string;
    /** Set once the server listens; absent while it is still starting. */
    port?: number;
}

/** The outcome of acquireForgeLock. */
export type AcquireResult =
    | { acquired: true; lock: ForgeLock; setPort(port: number): void; release(): void }
    | { acquired: false; holder: ForgeLock };

/** What acquireForgeLock and readForgeLock can be given (tests inject pids and the liveness check). */
export interface LockOptions {
    /** pid check (default: signal 0). */
    isAlive?: (pid: number) => boolean;
    /** The pid to record (default: this process). */
    pid?: number;
    /** Skip the exit handler that releases the lock (tests that release by hand). */
    noExitHook?: boolean;
}

/**
 * The lock file's path.
 * @param home the rpf home
 */
export function forgeLockFile(home: string): string {
    return join(home, 'forge.lock');
}

/**
 * Parses a lock file's text.
 * @param text the file content
 * @returns the record, or null when it isn't one (a half-written file counts as none)
 */
function parseLock(text: string): ForgeLock | null {
    try {
        const v = JSON.parse(text);
        if (!v || typeof v.pid !== 'number' || (v.kind !== 'browser' && v.kind !== 'desktop')) return null;
        return v as ForgeLock;
    } catch {
        return null;
    }
}

/**
 * Removes the lock file only if it still holds this exact record (compare and delete), so a process clearing a stale
 * record can't delete a fresh one another process wrote in between.
 * @param home the rpf home
 * @param rec the record expected in the file
 * @returns true when the file was removed
 */
export function removeForgeLock(home: string, rec: Pick<ForgeLock, 'pid' | 'startedAt'>): boolean {
    const file = forgeLockFile(home);
    let current: ForgeLock | null;
    try {
        current = parseLock(readFileSync(file, 'utf8'));
    } catch {
        return false;
    }
    if (!current || current.pid !== rec.pid || current.startedAt !== rec.startedAt) return false;
    try {
        unlinkSync(file);
        return true;
    } catch {
        return false;
    }
}

/**
 * The Forge that holds the lock, if its process is alive. A record of a dead process is removed on the way.
 * @param home the rpf home
 * @param o.isAlive pid check (tests)
 * @returns the live holder's record, or null when no Forge holds the lock
 */
export function readForgeLock(home: string, o: LockOptions = {}): ForgeLock | null {
    const isAlive = o.isAlive ?? alive;
    let rec: ForgeLock | null;
    try {
        rec = parseLock(readFileSync(forgeLockFile(home), 'utf8'));
    } catch {
        return null;
    }
    if (!rec) return null;
    if (!isAlive(rec.pid)) {
        removeForgeLock(home, rec);
        return null;
    }
    return rec;
}

/**
 * Takes the one-Forge lock, or names the Forge that holds it.
 * @param home the rpf home
 * @param rec who is asking: its kind and rpf version
 * @param o pid and liveness overrides (tests)
 * @returns `acquired` with setPort/release, or the live holder
 */
export function acquireForgeLock(
    home: string,
    rec: { kind: ForgeHostKind; version: string },
    o: LockOptions = {}
): AcquireResult {
    const file = forgeLockFile(home);
    mkdirSync(home, { recursive: true, mode: 0o700 });
    const lock: ForgeLock = {
        format: FORGE_LOCK_FORMAT,
        pid: o.pid ?? process.pid,
        kind: rec.kind,
        version: rec.version,
        startedAt: new Date().toISOString(),
    };
    // Two tries: the second one after clearing a stale record. A third loser means a live Forge won the race.
    for (let attempt = 0; attempt < 2; attempt++) {
        let fd: number;
        try {
            fd = openSync(file, 'wx', 0o600);
        } catch (e) {
            if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
            const holder = readForgeLock(home, o);
            if (holder) return { acquired: false, holder };
            // readForgeLock removed a dead holder's record (or the file was half-written and unreadable): retry.
            if (attempt === 0) {
                try {
                    const raw = readFileSync(file, 'utf8');
                    // An unparsable leftover (a crash mid-write) is cleared too; a parsable one was handled above.
                    if (!parseLock(raw)) unlinkSync(file);
                } catch {
                    // Gone already.
                }
            }
            continue;
        }
        try {
            writeFileSync(fd, JSON.stringify(lock) + '\n');
        } finally {
            closeSync(fd);
        }
        let released = false;
        const release = () => {
            if (released) return;
            released = true;
            removeForgeLock(home, lock);
        };
        if (!o.noExitHook) process.once('exit', release);
        return {
            acquired: true,
            lock,
            setPort(port: number) {
                lock.port = port;
                // Atomic replace, so a reader never sees a half-written record.
                const tmp = `${file}.${lock.pid}.tmp`;
                writeFileSync(tmp, JSON.stringify(lock) + '\n', { mode: 0o600 });
                replaceFile(tmp, file);
            },
            release,
        };
    }
    const holder = readForgeLock(home, o);
    if (holder) return { acquired: false, holder };
    throw new Error(`Couldn't take Forge's lock (${file}); remove it if no Forge is running.`);
}

/** What `GET /__forge/health` answers (no secrets: the pid and the host kind only). */
export interface ForgeHealth {
    forge: true;
    pid: number;
    host: ForgeHostKind;
}

/**
 * True when the lock's holder answers as a Forge on its port with its pid (so a reused pid isn't mistaken for one).
 * @param rec the holder's record (must have a port)
 * @param fetchImpl fetch (tests)
 * @param timeoutMs how long to wait for the answer
 */
export async function forgeAnswers(
    rec: ForgeLock,
    fetchImpl: typeof fetch = fetch,
    timeoutMs = 2000
): Promise<boolean> {
    if (!rec.port) return false;
    try {
        const r = await fetchImpl(`http://127.0.0.1:${rec.port}/__forge/health`, {
            signal: AbortSignal.timeout(timeoutMs),
        });
        if (!r.ok) return false;
        const h = (await r.json()) as Partial<ForgeHealth>;
        return h.forge === true && h.pid === rec.pid;
    } catch {
        return false;
    }
}

/**
 * Waits for a starting holder to record its port, then checks it answers. A holder that never gets a port within
 * the wait (it hung or crashed between taking the lock and listening) or doesn't answer counts as not live.
 * @param home the rpf home
 * @param holder the record acquireForgeLock returned
 * @param o.waitMs how long to wait for the port (default 15 s: a cold start builds nothing, it only listens)
 * @param o.fetchImpl, o.isAlive, o.sleep test hooks
 * @returns the live holder with its port, or null when it isn't a live Forge
 */
export async function confirmHolder(
    home: string,
    holder: ForgeLock,
    o: {
        waitMs?: number;
        fetchImpl?: typeof fetch;
        isAlive?: (pid: number) => boolean;
        sleep?: (ms: number) => Promise<void>;
    } = {}
): Promise<ForgeLock | null> {
    const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const until = Date.now() + (o.waitMs ?? 15_000);
    let rec: ForgeLock | null = holder;
    while (rec && !rec.port && Date.now() < until) {
        await sleep(200);
        rec = readForgeLock(home, { isAlive: o.isAlive });
        if (rec && (rec.pid !== holder.pid || rec.startedAt !== holder.startedAt)) return confirmHolder(home, rec, o);
    }
    if (!rec || !rec.port) return null;
    return (await forgeAnswers(rec, o.fetchImpl)) ? rec : null;
}
