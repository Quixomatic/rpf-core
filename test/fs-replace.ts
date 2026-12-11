/**
 * Renames that wait out a lock (fs-replace.ts): the retry on Windows' lock errors, the atomic file replace and the
 * folder swap that puts the old folder back when the new one can't move in. The locks are injected, so this runs the
 * same on every platform. Temp folders go under RPF_TEST_TMP when set.
 *
 *   bun run test/fs-replace.ts
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RENAME_TRIES, renameRetry, replaceFile, replaceFolder } from '#src/fs-replace.ts';

let failed = 0;
/** Prints one check. */
const ok = (name: string, cond: boolean, extra: unknown = '') => {
    if (!cond) failed++;
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + JSON.stringify(extra)}`);
};

/**
 * Windows with a rename that is refused when `refuse` says so.
 * @param refuse gets the target and the number of the call; returns the error code, or '' to rename for real
 */
function locked(refuse: (to: string, call: number) => string) {
    const s = { calls: 0, waited: 0 };
    return {
        s,
        o: {
            platform: 'win32',
            sleep: (ms: number) => void (s.waited += ms),
            rename: (from: string, to: string) => {
                const code = refuse(to, ++s.calls);
                if (code) throw Object.assign(new Error(code), { code });
                renameSync(from, to);
            },
        },
    };
}

/** The error code a call throws, '' when it doesn't. */
function codeOf(fn: () => void): string {
    try {
        fn();
        return '';
    } catch (e) {
        return String((e as NodeJS.ErrnoException).code);
    }
}

const TMP = mkdtempSync(join(process.env.RPF_TEST_TMP || tmpdir(), 'rpf-fs-replace-'));
const file = join(TMP, 'a.json');
const tmp = join(TMP, 'a.json.tmp');
/** A new temp file beside an old target. */
const files = () => {
    writeFileSync(file, 'old');
    writeFileSync(tmp, 'new');
};

for (const code of ['EPERM', 'EBUSY', 'EACCES']) {
    files();
    const l = locked((_, n) => (n <= 3 ? code : ''));
    renameRetry(tmp, file, l.o);
    ok(`renameRetry: ${code} three times, then through`, readFileSync(file, 'utf8') === 'new' && l.s.calls === 4, l.s);
}
{
    files();
    const l = locked(() => 'EBUSY');
    const code = codeOf(() => replaceFile(tmp, file, l.o));
    ok('replaceFile: a lock that stays is thrown', code === 'EBUSY' && l.s.calls === RENAME_TRIES, l.s);
    ok('replaceFile: it waited less than a second in all', l.s.waited > 300 && l.s.waited < 1000, l.s);
    ok('replaceFile: the old file stays, the temp file goes', readFileSync(file, 'utf8') === 'old' && !existsSync(tmp));
}
{
    const l = locked(() => 'ENOENT');
    ok('renameRetry: another error is thrown at once', codeOf(() => renameRetry(tmp, file, l.o)) === 'ENOENT');
    ok('renameRetry: … after one try', l.s.calls === 1);
    const p = locked(() => 'EACCES');
    codeOf(() => renameRetry(tmp, file, { ...p.o, platform: 'linux' }));
    ok('renameRetry: no retry where the code means missing rights', p.s.calls === 1, p.s);
}

/* ---------------- The folder swap ---------------- */
const target = join(TMP, 'deps');
const next = target + '.next';
/** Deletes a tree. */
const remove = (d: string) => rmSync(d, { recursive: true, force: true });
/** A new folder beside an old one. */
const folders = () => {
    for (const [d, text] of [
        [target, 'old'],
        [next, 'new'],
    ] as const) {
        remove(d);
        mkdirSync(d);
        writeFileSync(join(d, 'x'), text);
    }
};
/** What the target holds, '' when it is missing. */
const held = () => (existsSync(join(target, 'x')) ? readFileSync(join(target, 'x'), 'utf8') : '');
{
    folders();
    replaceFolder(next, target, remove);
    ok(
        'replaceFolder: swapped, nothing left over',
        held() === 'new' && !existsSync(next) && !existsSync(target + '.old')
    );
}
{
    folders();
    // Only the new folder can't move in; putting the old one back works.
    const l = locked((to, n) => (to === target && n <= 1 + RENAME_TRIES ? 'EPERM' : ''));
    const code = codeOf(() => replaceFolder(next, target, remove, l.o));
    ok(
        'replaceFolder: the new one is refused: thrown, the old one is back',
        code === 'EPERM' && held() === 'old',
        code
    );
}
{
    folders();
    const l = locked((to) => (to.endsWith('.old') ? 'EBUSY' : ''));
    const code = codeOf(() => replaceFolder(next, target, remove, l.o));
    ok('replaceFolder: the old one is in use: thrown, untouched', code === 'EBUSY' && held() === 'old', code);
}
{
    folders();
    // Killed between the two renames: only the copy that moved aside is there.
    renameSync(target, target + '.old');
    const l = locked((to, n) => (to === target && n > 2 && n <= 2 + RENAME_TRIES ? 'EPERM' : ''));
    codeOf(() => replaceFolder(next, target, remove, l.o));
    ok('replaceFolder: an interrupted swap is put right first', held() === 'old', held());
}
{
    remove(target);
    remove(target + '.old');
    mkdirSync(next, { recursive: true });
    writeFileSync(join(next, 'x'), 'new');
    replaceFolder(next, target, remove);
    ok('replaceFolder: the first time there is no old folder', held() === 'new');
}

remove(TMP);
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
