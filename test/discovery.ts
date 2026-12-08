#!/usr/bin/env bun
/**
 * The discovery layer's pure parts (.plans/forge-portal-builder.md B3, §11.1), no instance:
 *   - the pattern frontmatter parser matches the repository's docs:patterns script (scripts/docs-patterns/
 *     patterns-lib.mjs) on every docs/patterns page and on fixtures, and a seeded page's ```yaml pattern fence parses
 *     back to the same pattern;
 *   - pitfalls come from the frontmatter or the body's "Pitfalls" list;
 *   - ranking fixtures: find_pattern "my hr cases" → list-page / my-items (the data recipe after them), area filter;
 *     search_catalog "modal" → components:dialog, "grid of records" → app/data-table, "kanban" → the board, "toast"
 *     → sonner, kind and area filters;
 *   - GraphQL mutations and subscriptions refused (comments and strings ignored);
 *   - the result helpers (string cuts, byte budget, shape-only) and the orientation texts within their budgets.
 *
 *   bun run test/discovery.ts
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
    extractPitfalls,
    parsePatternFrontmatter,
    patternFromDoc,
    patternFromFile,
    patternIndexText,
    rankPatterns,
    recipesText,
    type Pattern,
} from '#src/discover/patterns.ts';
import { catalogSummaryText, fallbackCatalog, normalizeCatalog, searchCatalog, useOf } from '#src/discover/catalog.ts';
import {
    capRows,
    cutStrings,
    graphqlRefusal,
    MAX_BYTES,
    shapeOnly,
    shrinkJson,
    withUsage,
    LOOKUP_USAGES,
} from '#src/discover/data.ts';
import { sampleCode } from '#src/discover/sample-jsx.ts';
import { stem, tokens } from '#src/discover/instance.ts';

// The React Portal app checkout (private; RP_APP_DIR, or a react-portal folder next to this repo in the TurboForge
// workspace). Its docs-patterns script is the parity reference; without it those checks are skipped.
const REPO = process.env.RP_APP_DIR || join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'react-portal');
const LIB = join(REPO, 'scripts', 'docs-patterns', 'patterns-lib.mjs');
// Test-only import: never bundled into rpf.
const lib: any = existsSync(LIB) ? await import(pathToFileURL(LIB).href) : null;

let failures = 0;
/**
 * Records one check.
 * @param label what is checked
 * @param cond whether it holds
 * @param detail printed when it fails
 */
function ok(label: string, cond: unknown, detail?: unknown): void {
    if (!cond) failures++;
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${cond ? '' : '  ' + JSON.stringify(detail).slice(0, 700)}`);
}

/* ---------------- parser parity ---------------- */

const FIXTURES: Record<string, string> = {
    'my-items': `---
id: my-items
title: My items
intents: [my items, my requests, my tickets, my cases, things I opened]
area: home
primitives: [app/my-items, app/list-view]
data: { source: graphql-list, tables: [task, sc_req_item], hooks: [useListData] }
examples:
  - { portal: sp, page: home, note: "the home page's my items card" }
related: [list-page]
pitfalls:
  - "Use opened_by OR requested_for: a request opened for someone else is theirs"
  - The fixedQuery must name fields of the table
---

# My items
`,
    'record-page': `---
id: record-page
title: Record page
intents: [record page, form page, details, ticket view]
area: records
primitives: [app/record-header, app/record-form, app/record-tabs]
examples:
  - { portal: sp, page: ticket }
---

# Record page

**Pitfalls:**

1. A field the visitor can't read shows empty.
2. Related lists need the relationship name,
   not the table.

**How to adapt:** set the table.
`,
    'data/hr': `---
id: data/hr
title: HR cases and services
intents: [hr, hr case, hr cases, employee case, hr service]
area: data
primitives: [app/list-view]
data: { tables: [sn_hr_core_case, sn_hr_core_service], source: GlideRecordSecure }
examples:
  - { portal: sp, page: home }
---

# HR data

## Pitfalls

- Employees see their own cases only.
- No HR cases exist on a fresh instance.
`,
    quoted: `---
id: quoted
title: 'Quoted: title'
intents: ["a, b", 'c']
area: lists
primitives: [components:dialog]
options: { app/list-view: [table, "fixedQuery"] }
examples:
  - { portal: app, page: x, note: "with \\"escapes\\"" }
---
body`,
};
// A frozen copy of the first list-page pattern (docs/patterns changes as the pattern lab writes it).
const listPage = `---
id: list-page
title: Record list page
intents: [list, record list, my cases, my requests, table, records, browse records, search records]
area: lists
primitives: [app/list-view, app/data-table, utilities:app/list-data, app/condition-builder]
data: { source: graphql-list, tables: [any table the visitor can read], hooks: [useListData] }
options: { app/list-view: [table, fixedQuery, query, columns, recordPage, showSavedFilters, liveUpdates] }
examples:
  - { portal: starter, page: list, note: "the starter template's records page" }
  - { portal: app, page: incidents-list, note: "a fixed table (incident) with chosen columns" }
related: [record-page, my-items]
---

# Record list page

**When:** a page that lists records of one table.

**Pitfalls:**

1. A condition on a field that doesn't exist is dropped silently by the platform, so the list shows everything:
   check the query with \`data_query\` first.
2. A field the visitor can't read shows as an empty column: check the columns as the persona.

**How to adapt:** place \`app/list-view\` on the page.
`;
// The list page as the instance serves it (seeded through patterns-lib); without the app, parsed from its source.
const fromDoc = lib
    ? patternFromDoc(lib.renderPatternBody(listPage), 'pat/list-page')
    : patternFromFile(listPage, 'patterns/list-page.md');
if (lib) {
    const pages: Record<string, string> = { ...FIXTURES };
    for (const f of lib.patternFiles(join(REPO, 'docs', 'patterns')))
        pages['docs/' + f.rel] = readFileSync(f.file, 'utf8');
    for (const [name, text] of Object.entries(pages)) {
        const a = parsePatternFrontmatter(text);
        const b = lib.parsePatternFrontmatter(text);
        ok(`parser parity with patterns-lib.mjs: ${name}`, JSON.stringify(a) === JSON.stringify(b), [a.data, b.data]);
    }
    // Every real page: its seeded form (the fence) parses to the same pattern as its source.
    for (const [name, text] of Object.entries(pages)) {
        if (!name.startsWith('docs/')) continue;
        const src = patternFromFile(text, name);
        if (!src) continue;
        const doc = patternFromDoc(lib.renderPatternBody(text), 'pat/' + src.id);
        ok(
            `seeded round trip: ${name}`,
            !!doc &&
                JSON.stringify({ ...doc, source: '', path: '' }) === JSON.stringify({ ...src, source: '', path: '' }),
            [doc, src]
        );
    }
    const fromFile = patternFromFile(listPage, 'patterns/list-page.md');
    ok(
        'a seeded page (the ```yaml pattern fence) parses to the same pattern as its source',
        !!fromDoc &&
            !!fromFile &&
            JSON.stringify({ ...fromDoc, source: '', path: '' }) ===
                JSON.stringify({ ...fromFile, source: '', path: '' }),
        [fromDoc, fromFile]
    );
    ok(
        'list-page: id, intents, primitives, examples, pitfalls',
        fromDoc?.id === 'list-page' &&
            fromDoc.intents.includes('my cases') &&
            fromDoc.primitives.includes('app/list-view') &&
            fromDoc.examples.length === 2 &&
            fromDoc.pitfalls.length === 2 &&
            /dropped silently/.test(fromDoc.pitfalls[0]!),
        fromDoc
    );
} else console.log('skip  docs-patterns parity (no React Portal checkout: set RP_APP_DIR)');
ok('an index page (no fence) is not a pattern', patternFromDoc('# Patterns\n\nSee the list.', 'pat/index') === null);

/* ---------------- pitfalls ---------------- */

const pat = (name: string) => patternFromFile(FIXTURES[name]!, `patterns/${name}.md`)!;
ok('pitfalls from the frontmatter list', pat('my-items').pitfalls.length === 2, pat('my-items').pitfalls);
ok(
    'pitfalls from a bold label, numbered, wrapped lines joined, the next label ends them',
    JSON.stringify(pat('record-page').pitfalls) ===
        JSON.stringify([
            "A field the visitor can't read shows empty.",
            'Related lists need the relationship name, not the table.',
        ]),
    pat('record-page').pitfalls
);
ok('pitfalls from a ## heading with bullets', pat('data/hr').pitfalls.length === 2, pat('data/hr').pitfalls);
ok('no pitfalls section: none', extractPitfalls({}, '# x\n\nbody').length === 0);

/* ---------------- find_pattern ranking ---------------- */

const all: Pattern[] = [
    { ...fromDoc!, source: 'instance' },
    pat('my-items'),
    pat('record-page'),
    pat('data/hr'),
    pat('quoted'),
];
let ranked = rankPatterns(all, 'my hr cases');
const top2 = ranked.slice(0, 2).map((r) => r.pattern.id);
ok(
    'find_pattern "my hr cases" → list-page / my-items first',
    top2.includes('list-page') && top2.includes('my-items'),
    ranked.map((r) => [r.pattern.id, r.score])
);
ok(
    'find_pattern "my hr cases": the HR data recipe is still listed, after them',
    ranked.findIndex((r) => r.pattern.id === 'data/hr') >= 2,
    ranked.map((r) => r.pattern.id)
);
ok(
    'find_pattern: why names the matched intent',
    ranked.find((r) => r.pattern.id === 'list-page')!.why.some((w) => w === 'intent "my cases"'),
    ranked[0]
);
ranked = rankPatterns(all, 'hr case table query');
ok('find_pattern: a data question puts the recipe first', ranked[0]?.pattern.id === 'data/hr', ranked);
ranked = rankPatterns(all, 'my hr cases', { area: 'data' });
ok(
    'find_pattern: area filters',
    ranked.length === 1 && ranked[0]!.pattern.id === 'data/hr',
    ranked.map((r) => r.pattern.id)
);
ranked = rankPatterns(all, 'a ticket details page');
ok('find_pattern "a ticket details page" → record-page', ranked[0]?.pattern.id === 'record-page', ranked);
ranked = rankPatterns(all, 'record list', { docHits: ['pat/list-page'] });
ok('find_pattern: docs search hits add to the score', ranked[0]?.pattern.id === 'list-page', ranked);
ok('find_pattern: nothing matches → []', rankPatterns(all, 'zzzz qqqq').length === 0);
ok('find_pattern: limit holds (max 8)', rankPatterns(all, 'my record list page', { limit: 2 }).length === 2);

/* ---------------- search_catalog ranking ---------------- */

const raw = {
    reactPortal: '1.74.0',
    hash: 'abc',
    hostKit: [
        {
            id: 'components:dialog',
            name: 'Dialog',
            area: null,
            summary: 'Dialog, DialogTrigger, DialogContent: shadcn/ui Dialog on Base UI',
            exports: [{ name: 'Dialog' }, { name: 'DialogContent' }],
            props: ['className', 'showCloseButton'],
        },
        {
            id: 'components:alert-dialog',
            name: 'Alert Dialog',
            summary: 'A modal confirmation',
            exports: [{ name: 'AlertDialog' }],
            props: [],
        },
        { id: 'components:sheet', name: 'Sheet', summary: 'A panel from the edge', exports: [{ name: 'Sheet' }] },
        {
            id: 'components:button',
            name: 'Button',
            summary: 'Buttons',
            exports: [{ name: 'Button' }],
            props: ['variant'],
        },
        { id: 'components:sonner', name: 'Sonner', summary: 'Notifications', exports: [{ name: 'toast' }] },
        { id: 'components:tabs', name: 'Tabs', summary: 'Tabs', exports: [{ name: 'Tabs' }] },
    ],
    components: [
        {
            uniqueId: 'app/confirm-dialog',
            kind: 'primitive',
            scope: 'x_312987_portal',
            name: 'Confirm Dialog',
            summary: 'Confirmation dialogs',
            area: 'dialogs',
            exports: ['ConfirmDialog'],
            optionKeys: [],
            usedOn: 0,
        },
        {
            uniqueId: 'app/data-table',
            kind: 'primitive',
            scope: 'x_312987_portal',
            name: 'Data Table',
            summary: 'Record lists on TanStack Table',
            area: 'lists',
            exports: ['RecordList'],
            optionKeys: [],
            usedOn: 0,
        },
        {
            uniqueId: 'app/grid',
            kind: 'block',
            scope: 'x_312987_portal',
            name: 'Grid',
            summary: 'A real CSS grid.',
            area: '',
            exports: ['Grid'],
            optionKeys: ['columns'],
            usedOn: 12,
        },
        {
            uniqueId: 'app/list-view',
            kind: 'widget',
            scope: 'x_312987_portal',
            name: 'List View',
            summary: 'components:app/list-view',
            area: 'lists',
            exports: [],
            optionKeys: ['table', 'fixedQuery'],
            usedOn: 19,
        },
        {
            uniqueId: 'app/record-board',
            kind: 'widget',
            scope: 'x_312987_portal',
            name: 'Record Board',
            summary: "A placeable kanban of any table's records",
            area: 'work-views',
            exports: [],
            optionKeys: ['lanes'],
            usedOn: 2,
        },
        {
            uniqueId: 'app/list-data',
            kind: 'utility',
            scope: 'x_312987_portal',
            name: 'List Data',
            summary: 'useListData',
            area: 'lists',
            exports: ['useListData'],
            optionKeys: [],
            usedOn: 0,
        },
        {
            uniqueId: 'rpfc/tabs',
            kind: 'primitive',
            scope: 'x_rpfc',
            name: 'Tabs',
            summary: 'Tabs',
            area: 'rpfc',
            exports: ['Tabs'],
            optionKeys: [],
            usedOn: 9,
        },
    ],
};
const cat = normalizeCatalog(raw);
ok(
    'catalog: a summary that only repeats the import specifier is dropped',
    cat.entries.find((e) => e.id === 'app/list-view')!.summary === ''
);
const first = (q: string, o: any = {}) => searchCatalog(cat, { query: q, ...o })[0]?.id;
ok(
    'search_catalog "modal" → components:dialog',
    first('modal') === 'components:dialog',
    searchCatalog(cat, { query: 'modal' })
);
ok(
    'search_catalog "grid of records" → app/data-table',
    first('grid of records') === 'app/data-table',
    searchCatalog(cat, { query: 'grid of records' })
);
ok('search_catalog "kanban" → app/record-board', first('kanban') === 'app/record-board');
ok('search_catalog "toast" → components:sonner', first('toast') === 'components:sonner');
ok('search_catalog "dialog" → the kit dialog before look-alikes', first('dialog') === 'components:dialog');
ok('search_catalog "drawer" → components:sheet', first('drawer') === 'components:sheet');
ok('search_catalog: kind filter', first('dialog', { kind: 'primitive' }) === 'app/confirm-dialog');
ok('search_catalog: area filter', first('list', { area: 'lists', kind: 'utility' }) === 'app/list-data');
ok(
    'search_catalog: the kit before another app at the same match (even a placed one)',
    first('tabs') === 'components:tabs',
    searchCatalog(cat, { query: 'tabs' })
);
ok('search_catalog: nothing matches → []', searchCatalog(cat, { query: 'zzzz' }).length === 0);
const hit = searchCatalog(cat, { query: 'modal' })[0]!;
ok(
    'search_catalog: a hit says how code uses it and why it matched',
    hit.use === "import from 'components:dialog'" && /for "modal"/.test(hit.why[0]!),
    hit
);
ok(
    'use: utility, widget, layout, primitive',
    useOf({ id: 'app/x', kind: 'utility' } as any) === "import from 'utilities:app/x'" &&
        /placed/.test(useOf({ id: 'app/x', kind: 'widget' } as any)) &&
        /layout/.test(useOf({ id: 'app/x', kind: 'layout' } as any)) &&
        useOf({ id: 'app/x', kind: 'primitive' } as any) === "import from 'components:app/x'"
);
const fb = fallbackCatalog(
    [{ uniqueId: 'app/list-view', kind: 'widget', description: 'A list. More.', optionKeys: ['table'] }],
    ['components:dialog', 'components:alert-dialog'],
    '1.70.0'
);
ok(
    'fallback catalog: kit ids with names, records with first sentences, marked',
    fb.source === 'fallback' &&
        fb.entries[1]!.name === 'Alert Dialog' &&
        fb.entries[2]!.summary === 'A list.' &&
        /no "catalog" feature/.test(fb.note || ''),
    fb
);
ok(
    'fallback catalog: "modal" still finds the kit dialog',
    searchCatalog(fb, { query: 'modal' })[0]?.id === 'components:dialog'
);

/* ---------------- Instance synonyms, lookup_api usage (Studio Library P6) ---------------- */

const withSyn = normalizeCatalog({ ...raw, synonyms: [['popup', 'tabs']], phrases: [['tab strip', 'tabs']] });
ok('catalog: the instance synonyms are kept', !!withSyn.synonyms && withSyn.synonyms[0]![0] === 'popup');
ok(
    'search_catalog: the instance synonyms replace the bundled ones',
    searchCatalog(withSyn, { query: 'popup' })[0]?.id === 'components:tabs' && first('popup') !== 'components:tabs'
);
ok('catalog: malformed synonyms are ignored', !normalizeCatalog({ ...raw, synonyms: [1, 2] }).synonyms);
const looked = withUsage({
    symbol: 'components:tabs#Tabs',
    matches: [
        {
            id: 'components:tabs#Tabs',
            kind: 'component',
            effects: 'pure',
            sample: {
                $: 'Tabs',
                props: { defaultValue: 'a' },
                children: [
                    { $: 'TabsList', children: [{ $: 'TabsTrigger', props: { value: 'a' }, children: ['A'] }] },
                    { $: 'components:button#Button', props: { onClick: { $fn: 'onClick' } }, children: ['Go'] },
                ],
            },
            usages: [1, 2, 3, 4, 5].map((n) => ({ from: 'app/x' + n, file: 'main.tsx', line: n, snippet: '<Tabs />' })),
        },
        { id: 'components:card#Card', kind: 'component' },
    ],
});
const m0 = looked.matches[0];
ok(
    "lookup_api: a sample prints as the Library's code",
    !m0.sample &&
        m0.use ===
            [
                "import { Button } from 'components:button';",
                "import { Tabs, TabsList, TabsTrigger } from 'components:tabs';",
                '',
                '<Tabs defaultValue="a">',
                '    <TabsList>',
                '        <TabsTrigger value="a">A</TabsTrigger>',
                '    </TabsList>',
                '    <Button onClick={() => {}}>Go</Button>',
                '</Tabs>',
            ].join('\n'),
    m0.use
);
ok('lookup_api: usages are capped', m0.usages.length === LOOKUP_USAGES);
ok('lookup_api: effects pass through, other matches unchanged', m0.effects === 'pure' && !looked.matches[1].use);
ok(
    'sample code: runtime samples import from @portal/runtime',
    sampleCode({ $: 'Link', props: { to: 'orders/42' }, children: ['Order'] }, '@portal/runtime') ===
        'import { Link } from \'@portal/runtime\';\n\n<Link to="orders/42">Order</Link>'
);

/* ---------------- GraphQL guard ---------------- */

ok(
    'graphql: a query runs',
    graphqlRefusal('query { GlideRecord_Query { incident { _results { number { value } } } } }') === ''
);
ok('graphql: an anonymous query runs', graphqlRefusal('{ a { b } }') === '');
ok('graphql: a mutation is refused', /mutations are refused/.test(graphqlRefusal('mutation { x }')));
ok('graphql: a named mutation is refused', !!graphqlRefusal('mutation Write($a: String) { x(a: $a) }'));
ok('graphql: a subscription is refused', /subscriptions are refused/.test(graphqlRefusal('subscription { x }')));
ok('graphql: a mutation after a query in one document is refused', !!graphqlRefusal('query A { a } mutation B { b }'));
ok(
    'graphql: the word in a string or a comment does not refuse',
    graphqlRefusal('query { a(q: "mutation") } # mutation later') === '' &&
        graphqlRefusal('query { a(q: """subscription""") }') === ''
);
ok('graphql: empty is refused', !!graphqlRefusal('  '));

/* ---------------- result helpers ---------------- */

ok('cutStrings: 200 characters', (cutStrings({ a: ['x'.repeat(300)] }) as any).a[0].length === 200);
const big = Array.from({ length: 200 }, (_, i) => ({ i, s: 'y'.repeat(190) }));
const capped = capRows(big);
ok(
    'capRows: within the byte budget, flagged',
    capped.truncated && JSON.stringify(capped.rows).length <= MAX_BYTES && capped.rows.length > 50
);
const shrunk = shrinkJson({ data: { list: big } });
ok('shrinkJson: within the budget, flagged', shrunk.truncated && JSON.stringify(shrunk.value).length <= MAX_BYTES);
ok(
    'shapeOnly: keys and types, no values',
    JSON.stringify(shapeOnly({ a: [{ n: 'INC1', c: 2 }, { n: 'INC2' }], b: true, z: null })) ===
        JSON.stringify({ a: { items: 2, first: { n: '(string)', c: '(number)' } }, b: '(boolean)', z: null })
);
ok('tokens: camelCase and plurals', tokens('DialogContent cases entries').join(' ') === 'dialog content case entry');
ok('stem: leaves short words and -ss alone', stem('bus') === 'bus' && stem('class') === 'class');

/* ---------------- orientation texts ---------------- */

const many: Pattern[] = Array.from({ length: 40 }, (_, i) => ({
    ...pat('my-items'),
    id: `pattern-number-${i}`,
    title: `A fairly long pattern title number ${i}`,
}));
const idx = patternIndexText(many, 3100);
ok(
    `pattern index: 40 patterns within the budget (${idx.text.length} chars)`,
    idx.text.length <= 3100 && /pattern-number-39/.test(idx.text) && /find_pattern/.test(idx.text)
);
ok('pattern index: data recipes go to their own block', !patternIndexText(all, 3100).text.includes('data/hr'));
ok('recipes: tables listed', /sn_hr_core_case/.test(recipesText(all, 1100)));
const sum = catalogSummaryText(cat, 'x_acme_hr', 4700);
ok(
    'catalog summary: counts, areas by placements, kit, other apps',
    /6 host-kit modules, 7 active components/.test(sum.text) &&
        /lists \(3\): app\/list-view/.test(sum.text) &&
        /rpfc 1/.test(sum.text) &&
        /search_catalog/.test(sum.text),
    sum.text
);

console.log(failures ? `\n${failures} failure(s)` : '\nall passed');
process.exit(failures ? 1 : 0);
