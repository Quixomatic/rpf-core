/**
 * The dev server's startup phases (dev/phase.ts): the loader's labels and the progress fraction.
 *
 *   bun run test/dev-phase.ts
 */
import { devPhaseLabel, devPhaseProgress } from '#src/dev/phase.ts';

let failures = 0;
/**
 * Records one check.
 * @param label what is checked
 * @param cond the result
 * @param detail printed on failure
 */
function ok(label: string, cond: unknown, detail?: unknown): void {
    if (!cond) failures++;
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${cond ? '' : '  ' + JSON.stringify(detail)}`);
}

ok('no phase yet: starting', devPhaseLabel(undefined) === 'Starting the dev server…');
ok('structure', devPhaseLabel({ step: 'structure' }) === 'Reading the workspace…');
ok('session', devPhaseLabel({ step: 'session' }) === 'Signing in…');
ok('user', devPhaseLabel({ step: 'user' }) === 'Loading your user and theme…');
ok(
    'compile with counts',
    devPhaseLabel({ step: 'compile', done: 3, total: 12 }) === 'Compiling components (3/12)…',
    devPhaseLabel({ step: 'compile', done: 3, total: 12 })
);
ok(
    'compile never shows more done than total',
    devPhaseLabel({ step: 'compile', done: 13, total: 12 }).includes('12/12')
);
ok('compile without a total', devPhaseLabel({ step: 'compile' }) === 'Compiling components…');
ok('listen', devPhaseLabel({ step: 'listen' }) === 'Opening the preview…');
ok('progress: none before the first phase', devPhaseProgress(null) === null);
const a = devPhaseProgress({ step: 'session' })!;
const b = devPhaseProgress({ step: 'compile', done: 0, total: 10 })!;
const c = devPhaseProgress({ step: 'compile', done: 5, total: 10 })!;
const d = devPhaseProgress({ step: 'listen' })!;
ok('progress grows phase by phase and through the compile', a < b && b < c && c < d && d < 1, [a, b, c, d]);

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
