/**
 * Release notes from the packages' CHANGELOGs (src/update/release-notes.ts): reading a CHANGELOG, what is left out,
 * the order and the sections, merged duplicates, a missing version, the length limit, and fetching them from a local
 * server (a missing tag, one package failing, a server that never answers, offline).
 *
 *   bun run test/release-notes.ts
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
    APP_NOTES_PACKAGES,
    ITEM_LENGTH_LIMIT,
    NOTES_VERSIONS,
    NPM_NOTES_PACKAGES,
    changelogVersions,
    fetchReleaseNotes,
    gatherReleaseNotes,
    plainItem,
    shortenItem,
    type NotesFetch,
} from '../src/update/release-notes.ts';

let failures = 0;
/** One assertion line. */
function ok(label: string, cond: unknown, detail?: unknown): void {
    if (!cond) failures++;
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${cond ? '' : '  ' + JSON.stringify(detail)}`);
}

/* ---------------- One CHANGELOG ---------------- */
{
    const v = changelogVersions(`# Changelog

Intro text.

## 1.2.0 (unreleased)

- **A bold lead.** It wraps
  over two lines with \`a. B code\` in it. Test: \`test/x.ts\`.
- Tests: something internal.
- \`dev/thing.ts\` (new): a library module.
- \`someFunction(a, b)\` takes another argument.
- With details (rpf-core):
  nothing nested here
- A parent entry.
  - A detail of it.
- Parts of one thing:
  - First part.
  - Second part
    on two lines.

## 1.1.0 (2026-01-02)

- Lockstep release with the other packages. No changes in this package.
`);
    ok(
        'changelog: versions and dates',
        v.map((x) => `${x.version}:${x.releasedAt}`).join() === '1.2.0:undefined,1.1.0:2026-01-02',
        v
    );
    ok(
        'changelog: wrapped lines joined, test notes, tests, library modules and details left out',
        JSON.stringify(v[0]!.items) ===
            JSON.stringify([
                '**A bold lead.** It wraps over two lines with `a. B code` in it.',
                'With details: nothing nested here',
                'A parent entry.',
                'First part.',
                'Second part on two lines.',
            ]),
        v[0]!.items
    );
    ok('changelog: a lockstep entry is no change', v[1]!.items.length === 0, v[1]);
    const odd = changelogVersions('## 1.0.0\n- Shows "<button#x>" and `<code>` to @someone, not a@b.c or `@ref`.\n');
    ok(
        'changelog: tags and mentions in prose are kept as text',
        odd[0]!.items[0] === 'Shows "\\<button#x>" and `<code>` to `@someone`, not a@b.c or `@ref`.',
        odd[0]!.items
    );
}

/* ---------------- Items ---------------- */
{
    const long = `${'First sentence here. '.repeat(10)}${'x'.repeat(400)}.`;
    const short = shortenItem(long);
    ok('shorten: whole sentences', short.length <= ITEM_LENGTH_LIMIT && /here\.$/.test(short), short);
    const one = shortenItem(`**${'word '.repeat(90)}** and \`code\``);
    ok(
        'shorten: one long sentence is cut between words, bold closed',
        /word\*\*…$/.test(one) && one.length <= ITEM_LENGTH_LIMIT,
        one
    );
    ok('shorten: a short item is untouched', shortenItem('Short `a`.') === 'Short `a`.');
    ok(
        'plain text: no Markdown marks',
        plainItem('**Bold** `code` [label](https://example.com) \\<tag>') === 'Bold code label <tag>',
        plainItem('**Bold** `code` [label](https://example.com) \\<tag>')
    );
}

/* ---------------- Several packages ---------------- */

/**
 * A CHANGELOG with the given versions.
 * @param versions the entries by version, newest first
 */
const changelog = (versions: Record<string, string[]>) =>
    `# Changelog\n\n${Object.entries(versions)
        .map(([v, items]) => `## ${v} (2026-01-01)\n\n${items.map((i) => `- ${i}`).join('\n')}\n`)
        .join('\n')}`;
const lockstep = ['Lockstep release with the other rpf packages. No changes in this package.'];
/** Seven versions of every package; Forge has a change in each. */
const all = Object.fromEntries(
    APP_NOTES_PACKAGES.map(({ repo }) => [
        repo,
        changelog(
            Object.fromEntries(
                [10, 9, 8, 7, 6, 5, 4].map((n) => [
                    `1.0.${n}`,
                    repo === 'rpf-forge' ? [`Forge change ${n}.`] : lockstep,
                ])
            )
        ),
    ])
);
{
    const logs = {
        ...all,
        'rpf-desktop': changelog({ '1.0.10': ['The window opens faster.'], '1.0.9': lockstep }),
        'rpf-mcp': changelog({ '1.0.10': ['A new tool.'] }),
        'rpf-cli': changelog({
            '1.0.10': [
                'No windows flash on Windows when rpf runs git in the background.',
                '`rpf types` keeps the old copies.',
            ],
        }),
        'rpf-core': changelog({
            '1.0.10': ['No windows flash on Windows while a workspace is merged.', 'Sign-in lasts longer.'],
        }),
    };
    const r = gatherReleaseNotes(APP_NOTES_PACKAGES, logs, '1.0.10');
    ok('gather: nothing missing', r.missing.length === 0, r.missing);
    ok(
        'gather: five versions, newest first (by number, not text)',
        r.notes.length === NOTES_VERSIONS && r.notes.map((n) => n.version).join() === '1.0.10,1.0.9,1.0.8,1.0.7,1.0.6',
        r.notes
    );
    ok(
        'gather: sections in the packages’ order',
        r.notes[0]!.sections.map((s) => s.title).join() === 'Forge,CLI and MCP,Desktop app',
        r.notes[0]
    );
    ok(
        'gather: a change listed twice is kept once, in the CLI’s words',
        r.notes[0]!.sections[1]!.items.join('|') ===
            'Sign-in lasts longer.|No windows flash on Windows when rpf runs git in the background.|`rpf types` keeps the old copies.|A new tool.',
        r.notes[0]!.sections[1]
    );
    ok('gather: the count is of what is shown', r.notes[0]!.totalItems === 6, r.notes[0]);
    ok('gather: dated', r.notes[0]!.releasedAt === '2026-01-01');
    ok('gather: lockstep entries leave no section', r.notes[1]!.sections.length === 1, r.notes[1]);
    const since = gatherReleaseNotes(APP_NOTES_PACKAGES, logs, '1.0.9', { after: '1.0.7' });
    ok('gather: between two versions', since.notes.map((n) => n.version).join() === '1.0.9,1.0.8', since.notes);
    const gone = gatherReleaseNotes(APP_NOTES_PACKAGES, { ...logs, 'rpf-mcp': undefined }, '1.0.11');
    ok(
        'gather: packages without the version are named',
        gone.missing.length === APP_NOTES_PACKAGES.length,
        gone.missing
    );
    const some = gatherReleaseNotes(
        APP_NOTES_PACKAGES,
        { ...logs, 'rpf-mcp': changelog({ '1.0.1': ['x'] }) },
        '1.0.10'
    );
    ok('gather: only the package that lacks it', some.missing.join() === 'rpf-mcp', some.missing);
}

/* ---------------- Fetching ---------------- */
{
    /** For the reads that must succeed: a busy machine can be slower than the default deadline. */
    const PATIENT_MS = 60_000;
    const asked: string[] = [];
    let hang = false;
    let broken = '';
    const server = createServer((req, res) => {
        const [, , repo = '', ref = ''] = (req.url ?? '').split('/');
        asked.push(`${repo}@${ref}`);
        if (hang) return;
        if (repo === broken) return void res.writeHead(500).end();
        // rpf-mcp's tag is missing: its main branch answers.
        if (repo === 'rpf-mcp' && ref !== 'main') return void res.writeHead(404).end();
        res.writeHead(200, { 'content-type': 'text/plain' }).end(all[repo] ?? '');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    // Bun sometimes freezes for about 10 s on a process's first local connections (Windows): spend that here, not in
    // a case with a deadline.
    await fetch(base).then((r) => r.text());
    asked.length = 0;
    const viaServer: NotesFetch = (url, init) => fetch(url.replace('https://raw.githubusercontent.com', base), init);

    const r = await fetchReleaseNotes('1.0.10', { fetchImpl: viaServer, timeoutMs: PATIENT_MS });
    ok('fetch: complete, five versions', r.complete && r.notes.length === NOTES_VERSIONS, r);
    ok(
        'fetch: the release’s tag, or main when it has none',
        asked.includes('rpf-forge@v1.0.10') && !asked.includes('rpf-forge@main') && asked.includes('rpf-mcp@main'),
        asked
    );
    ok(
        'fetch: npm installs have no desktop app',
        !asked.some((a) => a.startsWith('rpf-desktop')) && NPM_NOTES_PACKAGES.length === 5,
        asked
    );

    broken = 'rpf-cli';
    const partial = await fetchReleaseNotes('1.0.10', { fetchImpl: viaServer, timeoutMs: PATIENT_MS });
    ok(
        'fetch: one package failing leaves the others',
        !partial.complete && partial.notes[0]?.sections[0]?.title === 'Forge',
        partial
    );

    hang = true;
    const t0 = Date.now();
    const slow = await fetchReleaseNotes('1.0.10', { fetchImpl: viaServer, timeoutMs: 200 });
    ok(
        'fetch: a server that never answers costs the timeout',
        !slow.notes.length && !slow.complete && Date.now() - t0 < 4000,
        Date.now() - t0
    );
    const deaf = await fetchReleaseNotes('1.0.10', { fetchImpl: () => new Promise(() => {}), timeoutMs: 100 });
    ok('fetch: so does a fetch that ignores its signal', !deaf.notes.length);
    const offline = await fetchReleaseNotes('1.0.10', { fetchImpl: () => Promise.reject(new Error('offline')) });
    ok('fetch: offline gives no notes and no error', !offline.notes.length && !offline.complete);
    server.closeAllConnections();
    server.close();
}

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
