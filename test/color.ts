/**
 * forge-core's theme color code against the React Portal host's own copy (utilities:color): the same tokens for
 * 20 brand colors in both tints and contrast levels, the same CSS import and the same contrast checks. The host's file
 * is test/fixtures/host-color.js (a synced copy); skipped (exit 0) when it's missing.
 *
 *   bun run test/color.ts
 */
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { contrastSummary, layTokens, tokensFromColor, tokensFromCss } from '#src/color/theme.ts';

// The host's copy, synced from React Portal (TurboForge scripts/sync.mjs).
const HOST = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'host-color.js');
let failures = 0;
function ok(label: string, cond: unknown, detail?: unknown): void {
    if (!cond) failures++;
    console.log(
        `${cond ? 'PASS' : 'FAIL'}  ${label}${cond ? '' : '  ' + String(JSON.stringify(detail)).slice(0, 400)}`
    );
}

const SEEDS = [
    '#ff5c8a',
    '#8fd3ff',
    '#2563eb',
    '#16a34a',
    '#dc2626',
    '#f59e0b',
    '#7c3aed',
    '#0d9488',
    '#db2777',
    '#111827',
    '#facc15',
    '#64748b',
    'oklch(0.55 0.2 260)',
    'hsl(200 80% 40%)',
    'rgb(255 128 0)',
    'rebeccapurple',
    'teal',
    '#00ff00',
    '#ffffff',
    '#000000',
];

// Our own behavior first (works anywhere).
const t = await tokensFromColor({ color: '#ff5c8a', tint: 'tinted' });
ok('a brand color gives light and dark tokens', Object.keys(t.light).length > 20 && Object.keys(t.dark).length > 10, t);
ok('tokens are canonical OKLCH', /^oklch\(/.test(t.light.primary), t.light.primary);
ok(
    'the generated palette meets its contrast targets',
    (await contrastSummary(t)).length === 0,
    await contrastSummary(t)
);
const laid = layTokens(t, { primary: 'oklch(0.5 0.1 10)' });
ok(
    'layTokens lays flat tokens over light only',
    laid.light.primary === 'oklch(0.5 0.1 10)' && laid.dark.primary === t.dark.primary
);
const css = await tokensFromCss(':root { --primary: #2563eb; --background: white; } .dark { --primary: #60a5fa; }');
ok('tokensFromCss reads :root and .dark', /^oklch\(/.test(css.light.primary) && /^oklch\(/.test(css.dark.primary), css);
let threw = false;
try {
    await tokensFromCss('body { color: red }');
} catch {
    threw = true;
}
ok('tokensFromCss refuses CSS without theme variables', threw);

if (!existsSync(HOST)) {
    console.log('SKIP  host parity (no packages/portal-host next to this package)');
} else {
    const host: any = await import(pathToFileURL(HOST).href);
    const core: any = await import('#src/color/color.ts');
    let same = 0;
    for (const seed of SEEDS)
        for (const tint of ['neutral', 'tinted'])
            for (const contrast of ['AA', 'AAA']) {
                const o = { tint, contrast };
                const a = JSON.stringify(core.themeFromColor(seed, o));
                const b = JSON.stringify(host.themeFromColor(seed, o));
                if (a === b) same++;
                else ok(`themeFromColor(${seed}, ${tint}, ${contrast}) matches the host`, false, { core: a, host: b });
            }
    ok(`themeFromColor matches the host for ${SEEDS.length} seeds × 2 tints × 2 levels`, same === SEEDS.length * 4);
    const sample = core.themeFromColor('#2563eb', { tint: 'tinted' }).light;
    ok(
        'checkContrast matches the host',
        JSON.stringify(core.checkContrast(sample)) === JSON.stringify(host.checkContrast(sample))
    );
    const text =
        ':root { --primary: hsl(221 83% 53%); --radius: 0.5rem; --brand: #ff0; } .dark { --primary: 217 91% 60%; }';
    ok(
        'parseThemeCss matches the host',
        JSON.stringify(core.parseThemeCss(text)) === JSON.stringify(host.parseThemeCss(text))
    );
    const exported = Object.keys(host).filter((k) => !(k in core));
    ok('every host export exists in the core copy', exported.length === 0, exported);
}

console.log(failures ? `\n${failures} failure(s)` : '\nall passed');
process.exit(failures ? 1 : 0);
