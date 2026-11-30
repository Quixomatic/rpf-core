/**
 * The one-Forge lock (src/forge-lock.ts) and the format guard (src/format.ts), offline: take, refuse, stale and
 * half-written records, compare-and-delete, the port update, release on exit (a real child process), the health
 * probe that tells a live Forge from a reused pid, and config.json / credentials.enc refusing to overwrite a newer
 * format.
 *
 *   bun run test/forge-lock.ts
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import {
    acquireForgeLock,
    confirmHolder,
    forgeAnswers,
    forgeLockFile,
    readForgeLock,
    removeForgeLock,
    type ForgeLock,
} from '../src/forge-lock.ts';
import { assertWritable, fileFormat, FormatTooNewError, FORMAT_TOO_NEW } from '../src/format.ts';
import { CredentialStore, EnvKeyProvider, readProfiles, writeProfiles } from '../src/index.ts';

let failures = 0;
/** One assertion line. */
function ok(label: string, cond: unknown, detail?: unknown): void {
    if (!cond) failures++;
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${cond ? '' : '  ' + JSON.stringify(detail)}`);
}
/** The error a function throws, or null. */
function throws(fn: () => unknown): any {
    try {
        fn();
        return null;
    } catch (e) {
        return e;
    }
}

const TMP = mkdtempSync(join(tmpdir(), 'forge-lock-'));
/** A fresh home per case. */
let n = 0;
const home = () => join(TMP, `h${n++}`);

// --- the lock ---
{
    const h = home();
    const a = acquireForgeLock(h, { kind: 'browser', version: '1.0.0' }, { noExitHook: true });
    ok('lock: the first Forge takes it', a.acquired);
    if (a.acquired) {
        const rec = JSON.parse(readFileSync(forgeLockFile(h), 'utf8'));
        ok(
            'lock: record names pid, kind, version, format',
            rec.pid === process.pid && rec.kind === 'browser' && rec.version === '1.0.0' && rec.format === 1
        );
        ok('lock: no port while starting', rec.port === undefined);
        a.setPort(4321);
        ok('lock: setPort records the port', readForgeLock(h)?.port === 4321);
        // A second Forge (another pid; this process counts as alive).
        const b = acquireForgeLock(h, { kind: 'desktop', version: '2.0.0' }, { pid: 999_001, noExitHook: true });
        ok(
            'lock: a second Forge gets the holder instead',
            !b.acquired && b.holder.pid === process.pid && b.holder.port === 4321
        );
        a.release();
        ok('lock: release removes the file', !existsSync(forgeLockFile(h)));
        a.release();
        ok('lock: a second release is harmless', !existsSync(forgeLockFile(h)));
    }
}
{
    const h = home();
    const dead = acquireForgeLock(h, { kind: 'browser', version: '1' }, { pid: 999_002, noExitHook: true });
    ok('stale: a record exists', dead.acquired && existsSync(forgeLockFile(h)));
    const isAlive = (pid: number) => pid !== 999_002;
    ok(
        'stale: readForgeLock drops a dead holder',
        readForgeLock(h, { isAlive }) === null && !existsSync(forgeLockFile(h))
    );
    acquireForgeLock(h, { kind: 'browser', version: '1' }, { pid: 999_002, noExitHook: true });
    const next = acquireForgeLock(h, { kind: 'desktop', version: '2' }, { isAlive, noExitHook: true });
    ok('stale: the next Forge takes over a dead holder', next.acquired && next.lock.kind === 'desktop');
}
{
    const h = home();
    acquireForgeLock(h, { kind: 'browser', version: '1' }, { pid: 1, noExitHook: true });
    writeFileSync(forgeLockFile(h), '{"pid": 12');
    const r = acquireForgeLock(h, { kind: 'desktop', version: '2' }, { noExitHook: true });
    ok('half-written: an unreadable record is replaced', r.acquired);
}
{
    const h = home();
    const a = acquireForgeLock(h, { kind: 'browser', version: '1' }, { noExitHook: true });
    const stranger = { pid: 4242, startedAt: '2020-01-01T00:00:00.000Z' };
    ok(
        'compare-and-delete: another record is never removed',
        !removeForgeLock(h, stranger) && existsSync(forgeLockFile(h))
    );
    if (a.acquired) ok('compare-and-delete: its own record is', removeForgeLock(h, a.lock));
}
{
    // Release on exit: a real child takes the lock and exits without releasing by hand.
    const h = home();
    const script = join(TMP, 'child.ts');
    writeFileSync(
        script,
        `import { acquireForgeLock } from ${JSON.stringify(join(import.meta.dir, '..', 'src', 'forge-lock.ts'))};\n` +
            `const r = acquireForgeLock(${JSON.stringify(h)}, { kind: 'browser', version: 'child' });\n` +
            `console.log(r.acquired ? 'took' : 'refused');\n`
    );
    const r = spawnSync(process.execPath, ['run', script], { encoding: 'utf8' });
    ok('exit: the child took the lock', r.stdout.includes('took'), r.stderr);
    ok('exit: its exit handler released it', !existsSync(forgeLockFile(h)));
}

// --- the health probe ---
{
    const rec: ForgeLock = { format: 1, pid: 77, kind: 'browser', version: '1', startedAt: 'x', port: 5000 };
    const answer = (body: unknown, status = 200) =>
        (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    ok(
        'probe: a Forge with the same pid is live',
        await forgeAnswers(rec, answer({ forge: true, pid: 77, host: 'browser' }))
    );
    ok('probe: a reused pid (another Forge pid) is not', !(await forgeAnswers(rec, answer({ forge: true, pid: 78 }))));
    ok('probe: something else on the port is not', !(await forgeAnswers(rec, answer({ hello: 1 }))));
    const refused = (async () => {
        throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    ok('probe: nothing listening is not', !(await forgeAnswers(rec, refused)));
    ok(
        'probe: no port yet is not',
        !(await forgeAnswers({ ...rec, port: undefined }, answer({ forge: true, pid: 77 })))
    );

    // confirmHolder: a starting holder that gets its port, and one that never does.
    const h = home();
    const a = acquireForgeLock(h, { kind: 'desktop', version: '1' }, { noExitHook: true });
    if (a.acquired) {
        setTimeout(() => a.setPort(6001), 100);
        const live = await confirmHolder(h, a.lock, {
            waitMs: 3000,
            sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 50))),
            fetchImpl: answer({ forge: true, pid: process.pid, host: 'desktop' }),
        });
        ok('confirm: waits for a starting holder and confirms it', live?.port === 6001);
        a.release();
    }
    const h2 = home();
    const b = acquireForgeLock(h2, { kind: 'browser', version: '1' }, { noExitHook: true });
    if (b.acquired) {
        const live = await confirmHolder(h2, b.lock, {
            waitMs: 150,
            sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 30))),
            fetchImpl: answer({ forge: true, pid: process.pid }),
        });
        ok('confirm: a holder that never listens is not live', live === null);
        b.release();
    }
}

// --- the format guard ---
{
    const f = join(TMP, 'fmt.json');
    ok('format: a missing file has none', fileFormat(f) === undefined);
    writeFileSync(f, '{"format": 3}');
    ok('format: reads the number', fileFormat(f) === 3);
    const e = throws(() => assertWritable(f, 1));
    ok(
        'format: a newer file refuses the write',
        e instanceof FormatTooNewError && e.code === FORMAT_TOO_NEW && /Nothing was changed/.test(e.message)
    );
    ok(
        'format: the same or older format is writable',
        !throws(() => assertWritable(f, 3)) && !throws(() => assertWritable(f, 4))
    );
    writeFileSync(f, 'not json');
    ok('format: an unreadable file has none (other checks report it)', fileFormat(f) === undefined);

    const cfg = join(TMP, 'config.json');
    writeFileSync(cfg, JSON.stringify({ format: 2, default: 'x', profiles: {} }));
    const before = readFileSync(cfg, 'utf8');
    const w = throws(() => writeProfiles({ format: 1, default: '', defaults: {}, profiles: {} }, cfg));
    ok(
        'config.json: a newer one is never overwritten',
        w?.code === FORMAT_TOO_NEW && readFileSync(cfg, 'utf8') === before,
        w?.message
    );
    const own = join(TMP, 'config-own.json');
    writeProfiles({ format: 1, default: '', defaults: {}, profiles: {} }, own);
    ok('config.json: its own format writes as before', readProfiles(own).format === 1);

    const keys = new EnvKeyProvider({ RPFORGE_ENCRYPTION_KEY: randomBytes(32).toString('base64') } as any);
    const enc = join(TMP, 'credentials.enc');
    writeFileSync(enc, JSON.stringify({ format: 2, iv: 'x', data: 'y' }));
    const c = throws(() => new CredentialStore(enc, keys).write({ format: 1, secrets: {}, tokens: {} }));
    ok(
        'credentials.enc: a newer envelope is never overwritten',
        c?.code === FORMAT_TOO_NEW && !existsSync(enc + '.prev'),
        c?.message
    );
}

rmSync(TMP, { recursive: true, force: true });
console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
