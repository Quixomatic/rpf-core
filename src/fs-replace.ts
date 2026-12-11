import { existsSync, renameSync, rmSync } from 'node:fs';

/**
 * Putting a finished temp file or folder in place of the old one. On Windows a rename fails for a moment while another
 * program (a virus scanner, an indexer, an editor, a second rpf) has the target open, so every write-temp-then-rename
 * goes through here: it tries again for a short while instead of failing on the first lock.
 * Built-in modules only.
 */

/** The error codes Windows gives for a file that is open somewhere else. */
const LOCK_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
/** How often a rename is tried in all. */
export const RENAME_TRIES = 10;

/** Overrides for tests. */
export interface RenameOptions {
    /** The rename itself. */
    rename?: (from: string, to: string) => void;
    /** Waits between two tries (blocking). */
    sleep?: (ms: number) => void;
    /** The platform (default: this one). */
    platform?: string;
}

/** Blocks this thread for a moment: the writers are synchronous, so their wait is too. */
function sleepSync(ms: number): void {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Renames a file or folder, trying again while Windows reports it as locked (EPERM, EBUSY, EACCES): up to
 * RENAME_TRIES times over about 0.7 s. Other errors, and any error on other platforms (where these codes mean missing
 * rights, not a lock), are thrown at once.
 * @param from the source path
 * @param to the target path (a file there is replaced)
 * @param o overrides for tests
 * @throws the last rename error
 */
export function renameRetry(from: string, to: string, o: RenameOptions = {}): void {
    const rename = o.rename ?? renameSync;
    const sleep = o.sleep ?? sleepSync;
    for (let attempt = 1; ; attempt++) {
        try {
            return rename(from, to);
        } catch (e) {
            const locked =
                (o.platform ?? process.platform) === 'win32' &&
                LOCK_CODES.has(String((e as NodeJS.ErrnoException)?.code));
            if (!locked || attempt >= RENAME_TRIES) throw e;
            sleep(Math.min(attempt * 20, 100));
        }
    }
}

/**
 * The last step of an atomic file write: puts the temp file in place (renameRetry). When that fails for good the temp
 * file is removed, and the old file is untouched.
 * @param tmp the finished temp file, in the target's folder
 * @param file the target
 * @param o overrides for tests
 * @throws the last rename error
 */
export function replaceFile(tmp: string, file: string, o: RenameOptions = {}): void {
    try {
        renameRetry(tmp, file, o);
    } catch (e) {
        try {
            rmSync(tmp, { force: true });
        } catch {
            // The rename error is the one to report.
        }
        throw e;
    }
}

/**
 * Puts a finished folder in place of another without a moment where neither exists for good: the old folder moves
 * aside (`<target>.old`), the new one moves in, then the old one is deleted. When the new one can't move in, the old
 * one moves back.
 * @param next the finished new folder, beside the target
 * @param target the folder to replace (it may not exist yet)
 * @param remove deletes a folder tree (read-only files included)
 * @param o overrides for tests
 * @throws the rename error (the target is the old folder again)
 */
export function replaceFolder(
    next: string,
    target: string,
    remove: (dir: string) => void,
    o: RenameOptions = {}
): void {
    const old = target + '.old';
    // A run that was killed between the two renames left only the copy it had moved aside.
    if (!existsSync(target) && existsSync(old)) renameRetry(old, target, o);
    if (!existsSync(target)) return renameRetry(next, target, o);
    remove(old);
    renameRetry(target, old, o);
    try {
        renameRetry(next, target, o);
    } catch (e) {
        renameRetry(old, target, o);
        throw e;
    }
    try {
        remove(old);
    } catch {
        // A file in it is still open: the next replace removes it.
    }
}
