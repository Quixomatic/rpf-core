import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { replaceFile } from '#src/fs-replace.ts';
import type { Installer, RunningRpf } from './update-check.ts';

/**
 * The out-of-process update (after the reference app's `quitAndInstall({ isSilent: true, isForceRunAfter: true })`):
 * Forge writes a job, starts a detached helper (rpforge/src/update-helper.mjs, a plain Node script copied out of the
 * install folder first), and exits. The helper waits for Forge to be gone, runs the installer, sweeps npm's
 * leftovers and starts `rpf forge` again on the same port; it records the outcome in result.json, which the
 * relaunched Forge shows to the page. Doing the install after Forge exits is the point: on Windows a running process
 * keeps its native modules (the keyring addon, esbuild.exe) open, and npm can't replace open files (EBUSY).
 *
 * This module is the Forge side: the job's shape, where its files live, and reading the result. The helper reads the
 * same JSON with no imports from rpf, so the two only share the file format below.
 */

/** The job file's format version (the helper refuses others). */
export const JOB_FORMAT = 1;
/** How long the helper waits for Forge to exit before giving up (nothing is installed then). */
export const WAIT_FOR_EXIT_MS = 30_000;
/** A result older than this is not shown any more (a Forge started days later shouldn't announce an old update). */
export const RESULT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** How the helper starts Forge again: the same runtime and arguments, in the same folder, on the same port. */
export interface RelaunchSpec {
    cmd: string;
    args: string[];
    cwd: string;
    port: number;
}

/** What the helper does, written by Forge (or `rpf update`) before it starts the helper. */
export interface UpdateJob {
    format: number;
    id: string;
    createdAt: string;
    /** The version running now, and the version the installer should bring. */
    from: string;
    target: string;
    installer: Installer;
    /** The installer command (fixed strings, never user input). */
    install: { cmd: string; args: string[]; text: string };
    /** The install folder (…/node_modules/@quixomatic/rpf), for the running-process check and the leftover sweep. */
    root: string;
    /** The rpf home (running/ records, update/ files). */
    home: string;
    /** The process to wait for (Forge); 0 when there is none. */
    waitPid: number;
    waitMs: number;
    /** How to start Forge again; null when nothing is relaunched (a terminal update with no Forge running). */
    relaunch: RelaunchSpec | null;
    /** Other rpf processes from the same install when the job was written (the helper re-checks them). */
    others: RunningRpf[];
    files: UpdateFiles;
}

/** The files of an update, all in <home>/update. */
export interface UpdateFiles {
    job: string;
    /** The helper's own log: the wait, the installer's output, the relaunch. */
    log: string;
    /** The relaunched Forge's output (it has no terminal). */
    forgeLog: string;
    result: string;
}

/** Where the helper is in a job, and how it ended. */
export type UpdatePhase = 'waiting' | 'installing' | 'relaunching' | 'done';

/** What the helper records (result.json); the relaunched Forge reads it to tell the page how the update went. */
export interface UpdateResult {
    id: string;
    phase: UpdatePhase;
    /** The helper's pid (an update is in progress while it runs and the phase isn't done). */
    helperPid: number;
    from: string;
    target: string;
    /** The installer succeeded. */
    ok: boolean;
    /** The installer's exit code (null before it ran, or when it never ran). */
    code: number | null;
    /** Why it failed, as a sentence ('' on success). */
    error: string;
    /** npm's own log of the run, when its output named one. */
    npmLog: string;
    /** Other rpf processes from the install that were still running at install time ("rpf mcp (pid 42)"). */
    others: string[];
    /** The relaunched Forge's pid (0 when none was started) and whether its port answered. */
    relaunchPid: number;
    relaunched: boolean;
    /** The last installer output lines (for the failure view). */
    tail: string[];
    files: UpdateFiles;
    finishedAt: string;
}

/**
 * The update folder and its fixed file names.
 * @param home the rpf home
 */
export function updateFiles(home: string): UpdateFiles {
    const dir = join(home, 'update');
    return {
        job: join(dir, 'job.json'),
        log: join(dir, 'update.log'),
        forgeLog: join(dir, 'forge.log'),
        result: join(dir, 'result.json'),
    };
}

/** What createJob needs; the rest is filled in. */
export interface JobInput {
    home: string;
    from: string;
    target: string;
    installer: Installer;
    install: { cmd: string; args: string[]; text: string };
    root: string;
    waitPid: number;
    relaunch: RelaunchSpec | null;
    others: RunningRpf[];
    /** Overrides for tests. */
    id?: string;
    now?: Date;
    waitMs?: number;
}

/**
 * A new job (not yet written).
 * @param i the job's facts
 * @returns the job
 */
export function createJob(i: JobInput): UpdateJob {
    return {
        format: JOB_FORMAT,
        id: i.id ?? randomBytes(6).toString('hex'),
        createdAt: (i.now ?? new Date()).toISOString(),
        from: i.from,
        target: i.target,
        installer: i.installer,
        install: i.install,
        root: i.root,
        home: i.home,
        waitPid: i.waitPid,
        waitMs: i.waitMs ?? WAIT_FOR_EXIT_MS,
        relaunch: i.relaunch,
        others: i.others,
        files: updateFiles(i.home),
    };
}

/**
 * Writes a JSON file atomically (temp file + rename), so a reader never sees half of it.
 * @param file the target
 * @param value what to write
 */
function writeJsonAtomic(file: string, value: unknown): void {
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
    replaceFile(tmp, file);
}

/**
 * Writes the job and clears the previous result, so the page never mistakes an old outcome for this one.
 * @param job the job (createJob)
 * @returns the job file
 */
export function writeJob(job: UpdateJob): string {
    mkdirSync(join(job.home, 'update'), { recursive: true });
    rmSync(job.files.result, { force: true });
    writeJsonAtomic(job.files.job, job);
    return job.files.job;
}

/**
 * The last helper result, or null when there is none, it can't be read, or it is older than RESULT_MAX_AGE_MS.
 * @param home the rpf home
 * @param now the clock (tests)
 */
export function readResult(home: string, now = Date.now()): UpdateResult | null {
    const f = updateFiles(home).result;
    if (!existsSync(f)) return null;
    try {
        const r = JSON.parse(readFileSync(f, 'utf8')) as UpdateResult;
        if (!r || typeof r.id !== 'string' || typeof r.phase !== 'string') return null;
        const at = Date.parse(r.finishedAt || '');
        if (r.phase === 'done' && isFinite(at) && now - at > RESULT_MAX_AGE_MS) return null;
        return r;
    } catch {
        return null;
    }
}

/**
 * Forgets the last result (the page showed it).
 * @param home the rpf home
 * @param id only this job's result ('' or absent: whichever is there)
 */
export function clearResult(home: string, id?: string): void {
    const r = readResult(home, 0);
    if (r && id && r.id !== id) return;
    rmSync(updateFiles(home).result, { force: true });
}

/**
 * The job still in progress, when a helper is running one (its result isn't `done` and its pid is alive): a second
 * update must not start then.
 * @param home the rpf home
 * @param isAlive pid check (tests)
 * @returns the running job's result, or null
 */
export function activeUpdate(home: string, isAlive: (pid: number) => boolean): UpdateResult | null {
    const r = readResult(home, 0);
    if (!r || r.phase === 'done' || !r.helperPid) return null;
    return isAlive(r.helperPid) ? r : null;
}

/** The folder name of a staged helper copy (the helper removes its own by this prefix). */
const STAGE_PREFIX = 'rpf-update-';

/**
 * Copies the helper script out of the install folder into its own folder, so the process that runs it holds nothing in
 * the folder npm replaces (on Windows a process's script and working folder count as in use). Copies an earlier helper
 * left behind (it was killed, or the computer shut down) are removed; call it only when no update is running.
 * @param helperFile the shipped helper (dist/update-helper.mjs)
 * @param id the job id (names the folder)
 * @param base where the copy's folder goes: <home>/update
 * @returns the copy's path
 */
export function stageHelper(helperFile: string, id: string, base: string): string {
    if (!existsSync(helperFile)) throw new Error(`The update helper is missing from this install (${helperFile}).`);
    const dir = join(base, STAGE_PREFIX + id);
    for (const name of existsSync(base) ? readdirSync(base) : []) {
        if (!name.startsWith(STAGE_PREFIX)) continue;
        try {
            rmSync(join(base, name), { recursive: true, force: true });
        } catch {
            // Still in use: a later update removes it.
        }
    }
    mkdirSync(dir, { recursive: true });
    // A .mjs name keeps Node treating it as ESM without a package.json next to it.
    const copy = join(dir, 'update-helper.mjs');
    copyFileSync(helperFile, copy);
    return copy;
}
