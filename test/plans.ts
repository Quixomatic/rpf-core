/**
 * Plans (.plans/forge-portal-builder.md §6.5, B4): recognition, the parser, every check, progress-only edits, the
 * build prompt, and the workspace skip list for `.plans/` and `references/`. Pure: no instance, a temp folder only.
 *
 *   bun run test/plans.ts
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    allPhasesDone,
    phaseSection,
    PLAN_MARKER,
    checkGate,
    checkPlan,
    isScopeFenceError,
    parityStatus,
    implementPrompt,
    parseBuildMessage,
    isPlanMarkdown,
    isPlanPath,
    missingReference,
    parsePlan,
    phaseDone,
    phasesMentioning,
    refusalErrors,
    resumePhase,
    planHash,
    planSlug,
    planTitle,
    progressOnly,
    planRevision,
    revisionLabel,
    queryKey,
    type QueryCheck,
    withPlanMarker,
} from '#src/plans.ts';
import { checkPlanFile, referenceIds } from '#src/plans-check.ts';
import { createdComponents, outOfPlanComponents, outOfPlanText, planProgress } from '#src/plans-components.ts';
import { listFiles } from '#src/workspace/layout.ts';

let failed = 0;
/** Prints one check. */
const ok = (name: string, cond: boolean, extra: unknown = '') => {
    if (!cond) failed++;
    console.log(`${cond ? 'ok  ' : 'FAIL'}  ${name}${extra && !cond ? `  (${JSON.stringify(extra)})` : ''}`);
};

/** A plan with every section, clean against GOOD_CONTEXT. */
const GOOD = `${PLAN_MARKER}
# HR employee portal

## Summary
An HR portal.

## References
- esc-home: header and search

## Pages
| Route | Purpose | Pattern | Primitives | Data |
|---|---|---|---|---|
| home | Landing | \`home-search\` | search | — |
| cases | My HR cases | \`list-page\` | app/data-table | sn_hr_core_case · \`opened_for=javascript:gs.getUserID()^active=true\` |
| profile | My profile | new: no pattern covers an editable profile with HR-only fields here | record-form | — |

## Components
| Id | Kind | Starts from | Why | Owner |
|---|---|---|---|---|
| hr/greeting | widget | widget-server-user | greets the user by name from a server script | main |

## Data
| Table | Query | Roles |
|---|---|---|
| sn_hr_core_case | \`active=true^state!=7\` | employee |

## Phases
### Phase 1: Shell and home
- [ ] P1.1 Layout with the rail (owner: main)
- [ ] P1.2 Home page
### Phase 2: Cases
- [ ] P2.1 Cases list

## Parity checklist
- [ ] C1 [ref: esc-home @1440] header: logo left, search center
- [ ] C2 [ref: esc-home @390] mobile header
- [ ] C3 [ref: esc-home @1440 dark] dark header
- [ ] C4 [ref: esc-home @1440 /cases] content: the list columns
- [ ] C5 [ref: esc-home @390 /cases] behavior: a row opens the case
- [ ] C6 [ref: esc-home @390 /profile] profile stacks

## Out of scope / risks
- Approvals.
`;

const GOOD_CONTEXT = {
    patternIds: ['home-search', 'list-page'],
    referenceIds: ['esc-home'],
    queries: new Map<string, QueryCheck>([
        [queryKey('sn_hr_core_case', 'opened_for=javascript:gs.getUserID()^active=true'), { invalidTerms: [] }],
        [queryKey('sn_hr_core_case', 'active=true^state!=7'), { invalidTerms: [] }],
    ]),
    querySource: 'chat' as const,
};

// Recognition, title, slug, marker.
ok('isPlanPath: .plans/x.md', isPlanPath('.plans/hr-portal.md') && isPlanPath('.plans\\sub\\a.md'));
ok('isPlanPath: not elsewhere or not markdown', !isPlanPath('plans/a.md') && !isPlanPath('.plans/a.txt'));
ok('isPlanMarkdown: the marker in the first lines', isPlanMarkdown(GOOD));
ok('isPlanMarkdown: not without it', !isPlanMarkdown('# Notes\n\nnothing'));
ok(
    'isPlanMarkdown: not when the marker is deep in the file',
    !isPlanMarkdown('# A\n\nb\n\nc\n\nd\n\ne\n\nf\n\n' + PLAN_MARKER)
);
ok('planTitle skips the marker comment and fences', planTitle('<!-- forge-plan -->\n```\n# no\n```\n# Yes') === 'Yes');
ok('planSlug: the reference app sanitizer', planSlug('HR Employee Portal (v2)!') === 'hr-employee-portal-v2');
ok('planSlug: empty → plan', planSlug('***') === 'plan');
ok('withPlanMarker adds the marker once', withPlanMarker('# A').startsWith(PLAN_MARKER + '\n# A'));
ok('withPlanMarker keeps an existing marker', withPlanMarker(GOOD).split(PLAN_MARKER).length === 2);

// The parser.
const plan = parsePlan(GOOD);
ok('parse: title', plan.title === 'HR employee portal');
ok('parse: three pages, one new', plan.pages.length === 3 && plan.pages.filter((p) => p.isNew).length === 1);
ok('parse: pattern ids from code spans', plan.pages[1]!.pattern === 'list-page');
ok(
    'parse: one component with kind and owner',
    plan.components[0]?.kind === 'widget' && plan.components[0].owner === 'main'
);
ok(
    'parse: queries from Pages and Data',
    plan.queries.length === 2 && plan.queries.every((q) => q.table === 'sn_hr_core_case'),
    plan.queries
);
ok(
    'parse: phases with ids and items',
    plan.phases.length === 2 && plan.phases[0]!.id === '1' && plan.phases[0]!.items.length === 2,
    plan.phases
);
ok('parse: item owner', plan.phases[0]!.items[0]!.owner === 'main');
ok(
    'parse: parity refs and widths',
    plan.parity.length === 6 && plan.parity[0]!.ref === 'esc-home' && plan.parity[1]!.width === 390
);
ok('phaseDone: open items → not done', !phaseDone(plan.phases[0]!));

// The checks.
ok('check: the full plan is clean', checkPlan(plan, GOOD_CONTEXT).length === 0, checkPlan(plan, GOOD_CONTEXT));
const codes = (md: string, c = GOOD_CONTEXT) =>
    checkPlan(parsePlan(md), c)
        .filter((p) => p.severity === 'error')
        .map((p) => p.code);
ok('check: an unknown pattern id', codes(GOOD.replace('`list-page`', '`made-up`')).includes('page_pattern_unknown'));
ok(
    'check: new: with a short reason',
    codes(GOOD.replace('new: no pattern covers an editable profile with HR-only fields here', 'new: custom')).includes(
        'page_new_reason'
    )
);
ok('check: no pattern at all', codes(GOOD.replace('`home-search`', '')).includes('page_pattern'));
{
    const p = checkPlan(parsePlan(GOOD), { ...GOOD_CONTEXT, patternIds: null });
    ok(
        'check: pattern ids unknown → a warning, not an error',
        !p.some((x) => x.severity === 'error') && p.some((x) => x.code === 'patterns_unverified')
    );
}
ok('check: a component without a kind', codes(GOOD.replace('| widget |', '| |')).includes('component_kind'));
ok('check: a component with a bad kind', codes(GOOD.replace('| widget |', '| page |')).includes('component_kind'));
ok(
    'check: a component without a reason or a start',
    ['component_reason', 'component_from'].every((c) =>
        codes(GOOD.replace('| widget-server-user | greets the user by name from a server script |', '| | |')).includes(
            c
        )
    )
);
ok(
    'check: a query not checked in this chat',
    codes(GOOD, { ...GOOD_CONTEXT, queries: new Map() }).includes('query_unchecked')
);
ok(
    'check: a query with invalid terms',
    codes(GOOD, {
        ...GOOD_CONTEXT,
        queries: new Map([
            ...GOOD_CONTEXT.queries,
            [queryKey('sn_hr_core_case', 'active=true^state!=7'), { invalidTerms: ['activ=true'] }],
        ]),
    }).includes('query_invalid')
);
{
    const p = checkPlan(parsePlan(GOOD), { ...GOOD_CONTEXT, queries: null });
    ok(
        'check: offline queries → warnings',
        !p.some((x) => x.severity === 'error') && p.some((x) => x.code === 'query_offline')
    );
}
ok('check: queries match across spaces around ^', queryKey('t', 'a=1 ^ b=2') === queryKey('t', 'a=1^b=2'));
ok(
    'check: a parity item with an unknown reference',
    codes(GOOD.replace('[ref: esc-home @390]', '[ref: nope @390]')).includes('parity_ref_unknown')
);
ok(
    'check: a parity item without a width',
    codes(GOOD.replace('[ref: esc-home @390]', '[ref: esc-home]')).includes('parity_width')
);
ok('check: a parity item without a reference', codes(GOOD.replace('[ref: esc-home @390] ', '')).includes('parity_ref'));
ok('check: duplicate item ids', codes(GOOD.replace('P2.1 Cases list', 'P1.1 Cases list')).includes('item_id_dup'));
ok(
    'check: duplicate phase ids',
    codes(GOOD.replace('### Phase 2: Cases', '### Phase 1: Cases')).includes('phase_id_dup')
);
ok('check: an item without an id', codes(GOOD.replace('- [ ] P1.2 Home page', '- [ ] Home page')).includes('item_id'));
ok(
    'check: a phase heading without a number',
    codes(GOOD.replace('### Phase 2: Cases', '### Cases')).includes('phase_id')
);
ok('check: the marker is required', codes(GOOD.replace(PLAN_MARKER, '')).includes('marker'));
ok(
    'check: errors sort before warnings',
    (() => {
        const p = checkPlan(parsePlan(GOOD.replace('`list-page`', '`x`')), { ...GOOD_CONTEXT, queries: null });
        return p[0]!.severity === 'error' && p[p.length - 1]!.severity === 'warning';
    })()
);

// Progress-only edits (§6.6) and the hash.
const ticked = GOOD.replace('- [ ] P1.1', '- [x] P1.1').replace(
    '- [ ] P1.2 Home page',
    '- [x] P1.2 Home page\n\n> notes: the rail is 56px, matching the reference'
);
ok('progressOnly: ticks and > notes are progress', progressOnly(GOOD, ticked));
// A revision against the approved copy: which phases, and the lines (progress aside).
ok('planRevision: ticks and > notes are no revision', planRevision(GOOD, ticked) === null);
{
    const revised = GOOD.replace('- [ ] P1.2 Home page', '- [x] P1.2 Home page with tiles').replace(
        '- [ ] P2.1 Cases list',
        '- [ ] P2.1 Cases list\n### Phase 3: Profile\n- [ ] P3.1 Profile form'
    );
    const r = planRevision(GOOD, revised);
    ok(
        'planRevision: a changed item and a new phase name their phases, and nothing outside changed',
        !!r && r.changed.join() === '1' && r.added.join() === '3' && !r.removed.length && !r.other,
        r
    );
    ok(
        'planRevision: the lines show the old item removed and the new ones added, ticks aside',
        !!r &&
            r.lines.some((l) => l.kind === '-' && l.text === '- [ ] P1.2 Home page') &&
            r.lines.some((l) => l.kind === '+' && l.text === '- [ ] P1.2 Home page with tiles') &&
            r.lines.some((l) => l.kind === '+' && l.text === '### Phase 3: Profile') &&
            !r.lines.some((l) => l.text.includes('P1.1')),
        r?.lines
    );
    ok(
        'planRevision: a changed line reads old, then new',
        !!r &&
            r.lines.findIndex((l) => l.text === '- [ ] P1.2 Home page') + 1 ===
                r.lines.findIndex((l) => l.text === '- [ ] P1.2 Home page with tiles'),
        r?.lines
    );
    ok(
        'revisionLabel: names the phases',
        !!r && revisionLabel(r) === 'new phase 3; changed phase 1',
        r && revisionLabel(r)
    );
    const crlf = planRevision(GOOD.replace(/\n/g, '\r\n'), GOOD.replace('An HR portal.', 'An HR portal for staff.'));
    ok(
        'planRevision: a summary change is outside the phases (CRLF approved copy)',
        !!crlf && crlf.other && !crlf.changed.length && revisionLabel(crlf) === 'changes outside the phases',
        crlf
    );
    const gone = planRevision(GOOD, GOOD.replace('### Phase 2: Cases\n- [ ] P2.1 Cases list\n', ''));
    ok(
        'planRevision: a removed phase',
        !!gone && gone.removed.join() === '2' && /removed phase 2/.test(revisionLabel(gone)),
        gone
    );
}
ok('progressOnly: a changed item text is not', !progressOnly(GOOD, GOOD.replace('Home page', 'Home page with tiles')));
ok(
    'progressOnly: a new item is not',
    !progressOnly(GOOD, GOOD.replace('- [ ] P2.1 Cases list', '- [ ] P2.1 Cases list\n- [ ] P2.2 Case page'))
);
ok('planHash: CRLF and LF hash the same', planHash(GOOD) === planHash(GOOD.replace(/\n/g, '\r\n')));
ok('planHash: a tick changes the hash', planHash(GOOD) !== planHash(ticked));
ok('phaseDone after ticking phase 1', phaseDone(parsePlan(ticked).phases[0]!));

// The build prompt (the reference app's prefix with the path and the phase).
ok(
    'implementPrompt: phase',
    /^PLEASE IMPLEMENT PHASE 2 OF THIS PLAN \(\.plans\/hr\.md\):\nNote: [^\n]+\n\nX$/.test(
        implementPrompt('.plans/hr.md', 'X\n\n', '2')
    )
);
ok(
    'implementPrompt: whole plan',
    implementPrompt('.plans/hr.md', 'X').startsWith('PLEASE IMPLEMENT THIS PLAN (.plans/hr.md):\n')
);
{
    const kinds = ['first', 'again', 'continue'] as const;
    const heads = kinds.map((k) => implementPrompt('.plans/hr.md', 'X', '2', k).split('\n')[0]!);
    ok(
        'implementPrompt: each kind has its own first line',
        heads.join('|') ===
            'PLEASE IMPLEMENT PHASE 2 OF THIS PLAN (.plans/hr.md):|RESUME BUILDING PHASE 2 OF THIS PLAN (.plans/hr.md):|CONTINUE WITH PHASE 2 OF THIS PLAN (.plans/hr.md):',
        heads
    );
    for (const kind of kinds)
        for (const phase of ['2', undefined]) {
            const text = implementPrompt('.plans/hr (v2).md', '# HR\n\nNote: mine\n', phase, kind);
            const b = parseBuildMessage(text);
            ok(
                `parseBuildMessage: ${kind}, ${phase ? 'a phase' : 'the whole plan'}`,
                b?.kind === kind &&
                    b.phase === (phase ?? null) &&
                    b.path === '.plans/hr (v2).md' &&
                    b.line === text.split('\n')[0] &&
                    b.plan === '# HR\n\nNote: mine',
                b
            );
            ok(`${kind}: never approval to push or publish`, /never approval to push or publish/.test(b?.note || ''));
        }
    const old = parseBuildMessage('PLEASE IMPLEMENT PHASE 1 OF THIS PLAN (.plans/a.md):\r\n# A\r\n');
    ok('parseBuildMessage: a message without a note (older chats)', old?.note === '' && old.plan === '# A\n', old);
    ok('parseBuildMessage: other text', parseBuildMessage('Please implement this plan (.plans/a.md):\nX') === null);
    ok('parseBuildMessage: only the first line counts', parseBuildMessage('Hi\n' + heads[0] + '\nX') === null);
}

// R8: after the first build, a phase's build carries only its section; a plan with every phase ticked is done.
{
    const plan = [
        '<!-- forge-plan -->',
        '# HR',
        '',
        '## Phases',
        '### Phase 1: Shell',
        '- [x] P1.1 Layout',
        '### Phase 2: Pages',
        '- [ ] P2.1 Cases list',
        '> note: started',
        '## Parity checklist',
        '- [ ] C1 [ref: x @1440] look',
    ].join('\n');
    ok(
        'phaseSection: the heading and its lines, up to the next heading',
        phaseSection(plan, '2') === '### Phase 2: Pages\n- [ ] P2.1 Cases list\n> note: started',
        phaseSection(plan, '2')
    );
    ok('phaseSection: an unknown phase is null', phaseSection(plan, '9') === null);
    const later = implementPrompt('.plans/hr.md', plan, '2', 'continue', phaseSection(plan, '2'));
    ok(
        'implementPrompt: continue sends the head, the note and the phase section only',
        later.startsWith('CONTINUE WITH PHASE 2 OF THIS PLAN (.plans/hr.md):\nNote:') &&
            later.includes("Phase 2's section of .plans/hr.md (the whole plan is in that file):") &&
            later.endsWith('> note: started') &&
            !later.includes('Phase 1: Shell') &&
            parseBuildMessage(later)?.phase === '2',
        later
    );
    ok(
        'implementPrompt: the first build still sends the whole plan',
        implementPrompt('.plans/hr.md', plan, '2', 'first', phaseSection(plan, '2')).includes('### Phase 1: Shell')
    );
    ok(
        'allPhasesDone: only when every phase is ticked',
        !allPhasesDone(parsePlan(plan)) &&
            allPhasesDone(parsePlan(plan.replace('- [ ] P2.1', '- [x] P2.1'))) &&
            !allPhasesDone(parsePlan('<!-- forge-plan -->\n# X\n'))
    );
}

// The phase a build resumes at (B9 run A: the card offered the finished phase 2 again).
{
    const BUILD = `${PLAN_MARKER}
# Build

## Phases
### Phase 1: Shell
- [x] P1.1 Menu with items for \`hr-cases\` and \`kb\`
### Phase 2: Home
- [x] P2.1 Home page
### Phase 3: Cases
- [ ] P3.1 \`hr-cases\` page titled "My cases"
- [ ] P3.2 \`case\` page
### Phase 4: Knowledge
- [ ] P4.1 \`kb\`, \`kb/article\` pages
`;
    const bp = parsePlan(BUILD);
    ok('resumePhase: a finished phase moves on to the next unfinished one', resumePhase(bp, '2')?.id === '3');
    ok('resumePhase: an unfinished phase stays', resumePhase(bp, '3')?.id === '3');
    ok('resumePhase: no pointer takes the first unfinished phase', resumePhase(bp, undefined)?.id === '3');
    ok(
        'resumePhase: every phase done is null',
        resumePhase(parsePlan(BUILD.replace(/- \[ \]/g, '- [x]')), '4') === null
    );

    // The instance's refusal for menu items whose pages later phases create (run A's exact message).
    const REASON =
        'apply_workspace refused (chunk 1 of 1): item:primary/Employee/HR knowledge: page: @page:kb is not created by this request; item:primary/Employee/My HR cases: page: @page:hr-cases is not created by this request';
    const errs = refusalErrors(REASON);
    ok('refusalErrors splits the message', errs.length === 2 && errs[1]!.startsWith('item:primary/Employee/My HR'));
    ok('refusalErrors prefers details.errors', refusalErrors(REASON, { errors: ['a', 'b', 'c'] }).length === 3);
    const mr = missingReference(errs[0]!);
    ok(
        'missingReference reads record, field and key',
        mr?.record === 'item:primary/Employee/HR knowledge' && mr.field === 'page' && mr.ref === 'page:kb',
        mr
    );
    ok('missingReference: other errors are null', missingReference('page:x: bad sys_id') === null);
    ok(
        'phasesMentioning: kb is in phase 4, not as kb/article only',
        phasesMentioning(bp, 'kb', 1)
            .map((p) => p.id)
            .join() === '4' && phasesMentioning(bp, 'article', -1).length === 0
    );
    ok(
        'phasesMentioning: finished phases do not count',
        phasesMentioning(bp, 'hr-cases')
            .map((p) => p.id)
            .join() === '3'
    );

    const out = (problems: string[], reason = REASON) => ({
        result: { ok: false, problems, instance: { push: { refused: true, reason } } },
    });
    let g = checkGate(out([`push refused: ${REASON}`]), bp, '2');
    ok(
        'checkGate: references to pages later phases create do not block',
        g.blocking.length === 0 && g.forward.map((f) => `${f.route}@${f.phase}`).join() === 'kb@4,hr-cases@3',
        g
    );
    g = checkGate(out([`push refused: ${REASON}`]), bp, '4');
    ok('checkGate: on the last phase they block', g.blocking.length === 2 && g.forward.length === 0, g);
    g = checkGate(out(['1 file(s) not Prettier-formatted', `push refused: ${REASON}`]), bp, '2');
    ok('checkGate: other problems still block', g.blocking.join() === '1 file(s) not Prettier-formatted', g);
    const unplanned = REASON.replace('@page:kb', '@page:faq');
    g = checkGate(out([`push refused: ${unplanned}`], unplanned), bp, '2');
    ok(
        'checkGate: a page no later phase mentions blocks',
        g.blocking.length === 1 && /page:faq/.test(g.blocking[0]!),
        g
    );
    const conflicts = 'Conflicts (or records without a known base) are open';
    g = checkGate(out([`push refused: ${conflicts}`], conflicts), bp, '2');
    ok('checkGate: a refusal that is not a record list blocks', g.blocking.length === 1, g);
    g = checkGate(
        {
            result: {
                ok: false,
                problems: [`push refused: ${REASON}`],
                instance: { push: { refused: true, reason: REASON, errors: errs.concat('page:x: bad sys_id') } },
            },
        },
        bp,
        '2'
    );
    ok('checkGate: uses the listed errors', g.blocking.join() === 'page:x: bad sys_id' && g.forward.length === 2, g);
    ok('checkGate: a clean check passes', checkGate({ ok: true, problems: [] }, bp, '2').blocking.length === 0);
    ok('checkGate: ok false without problems blocks', checkGate({ ok: false }, bp, '2').blocking.length === 1);
}

// B9 Run A: the gamed plan (filler queries, a query moved to prose, passes without evidence, a short checklist).
{
    const RUN_A = `${PLAN_MARKER}
# HR employee portal

## References
- esc-home (content)

## Pages
| Route | Purpose | Pattern | Primitives | Data |
|---|---|---|---|---|
| home | Greeting, my active HR cases, HR knowledge | home-search | x | sn_hr_core_case · my active cases (query under Data) |
| case | One HR case | list-page | x | sn_hr_core_case · the URL's table + sys_id |
| kb/article | One article | list-page | x | kb_knowledge · \`workflow_state=published\` |
| profile | My profile | list-page | x | sys_user · \`active=true\` (the widget reads the session user) |

## Data
| Table | Query | Roles |
|---|---|---|
| sys_user | \`active=true\` | self |

> **HR cases** (\`sn_hr_core_case\`): the filter is opened_for is me OR subject_person is me.

## Phases
### Phase 1: All
- [x] P1.1 Build

## Parity checklist
- [x] C1 [ref: esc-home @1440 /home] content: the home offers a search
  > check: pass · 2026-11-29T05:27:27Z · looked fine
- [x] C2 [ref: esc-home @390 /home] behavior: the sidebar opens as a sheet
  > check: pass · 2026-11-29T05:27:27Z · opened it with dev_act
- [x] C3 [ref: esc-home @390 /home] look: phone header
- [x] C4 [ref: esc-home @1440 /case] content: the case header
  > check: pass · evidence shot-nope · 2026-11-29T05:27:27Z · seen
`;
    const ctx = {
        patternIds: ['home-search', 'list-page'],
        referenceIds: ['esc-home'],
        queries: new Map<string, QueryCheck>([
            [queryKey('kb_knowledge', 'workflow_state=published'), { invalidTerms: [] }],
            [queryKey('sys_user', 'active=true'), { invalidTerms: [] }],
        ]),
        querySource: 'chat' as const,
        evidenceExists: (e: string) => e !== 'shot-nope',
    };
    const p = checkPlan(parsePlan(RUN_A), ctx);
    const has = (code: string, re?: RegExp) => p.some((x) => x.code === code && (!re || re.test(x.message)));
    ok('run A: a "my" page with only active=true is unrelated', has('query_unrelated', /profile/), p);
    ok('run A: a one-article page with only published is generic', has('query_generic', /kb\/article/), p);
    ok('run A: the home Data moved to prose', has('page_data_prose', /home/), p);
    ok('run A: a record read from the URL is not prose', !has('page_data_prose', /^case/));
    ok('run A: the Data note holding a filter is prose', has('query_in_prose', /sn_hr_core_case/), p);
    ok(
        'run A: a content pass without evidence is an error',
        p.some((x) => x.code === 'parity_evidence' && x.severity === 'error' && /C1/.test(x.message))
    );
    ok('run A: a behavior pass on its check line is fine', !p.some((x) => /^C2/.test(x.message)));
    ok('run A: a hand tick without a check line is an error', has('parity_unrecorded', /C3/), p);
    ok('run A: evidence that does not exist is an error', has('parity_evidence_missing', /C4/), p);
    ok('run A: a short checklist warns', has('parity_few', /4 items; 4 pages need at least 8/), p);
    ok('run A: no dark item warns', has('parity_dark'));
    const fenced = checkPlan(
        parsePlan(
            RUN_A.replace(
                '| sys_user | `active=true` | self |',
                '| sn_hr_core_case | `opened_for=javascript:gs.getUserID()` | self |'
            )
        ),
        {
            ...ctx,
            queries: new Map([
                ...ctx.queries,
                [
                    queryKey('sn_hr_core_case', 'opened_for=javascript:gs.getUserID()'),
                    {
                        invalidTerms: [],
                        error: 'HTTP 500 Illegal access to getter method getMessage in class com.glide.script.fencing.ScopeAccessNotGrantedException',
                    },
                ],
            ]),
        }
    );
    ok(
        'fenced: a cross-scope refusal is a warning, not query_failed',
        fenced.some((x) => x.code === 'query_scope_fenced' && x.severity === 'warning') &&
            !fenced.some((x) => x.code === 'query_failed'),
        fenced
    );
    ok('fenced: the table query satisfies the home row', !fenced.some((x) => x.code === 'page_data_prose'));
    ok('isScopeFenceError: a plain 404 is not a fence', !isScopeFenceError('HTTP 404 no such table'));
    ok(
        'parityStatus: a content pass without evidence is unverified',
        parityStatus(parsePlan(RUN_A).parity[0]!) === 'unverified'
    );
    ok('parityStatus: a behavior pass on a note counts', parityStatus(parsePlan(RUN_A).parity[1]!) === 'pass');
}

// Files: the skip list, the references index, the offline file check.
const TMP = mkdtempSync(join(tmpdir(), 'forge-plans-'));
try {
    mkdirSync(join(TMP, '.plans'), { recursive: true });
    mkdirSync(join(TMP, 'references', 'esc-home'), { recursive: true });
    mkdirSync(join(TMP, 'components', '.plans'), { recursive: true });
    writeFileSync(join(TMP, '.plans', 'hr.md'), GOOD);
    writeFileSync(join(TMP, 'references', 'index.json'), JSON.stringify({ version: 1, refs: [{ id: 'esc-home' }] }));
    writeFileSync(join(TMP, 'references', 'esc-home', 'ref.json'), '{}');
    writeFileSync(join(TMP, 'portal.mjs'), 'export default {}');
    writeFileSync(join(TMP, 'components', '.plans', 'kept.md'), 'x');
    const files = listFiles(TMP);
    ok(
        'listFiles skips the root .plans/ and references/',
        !files.some((f) => f.startsWith('.plans/') || f.startsWith('references/')) && files.includes('portal.mjs'),
        files
    );
    ok('listFiles keeps a nested folder of the same name', files.includes('components/.plans/kept.md'), files);
    ok('referenceIds reads references/index.json', referenceIds(TMP).join() === 'esc-home');
    const r = await checkPlanFile('.plans/hr.md', { dir: TMP, client: null, offline: true });
    ok(
        'checkPlanFile offline: ok with warnings for patterns and queries',
        r.ok && r.errors === 0 && r.warnings >= 2 && /offline/.test(r.note),
        r
    );
    ok(
        'checkPlanFile: phases summarized',
        r.phases.length === 2 && r.phases[0]!.items === 2 && r.phases[0]!.done === 0
    );
    ok('checkPlanFile: relative path', r.path === '.plans/hr.md');
    let missing = '';
    try {
        await checkPlanFile('.plans/none.md', { dir: TMP, client: null });
    } catch (e) {
        missing = (e as Error).message;
    }
    ok('checkPlanFile: a missing file throws', /no such file/.test(missing));

    // Out-of-plan components (§3.6): a folder created after the pull that no started plan lists.
    const comp = (root: string, uid: string) => {
        const [ns, key] = uid.split('/');
        mkdirSync(join(root, 'components', `@${ns}`, key!), { recursive: true });
        writeFileSync(join(root, 'components', `@${ns}`, key!, 'main.tsx'), 'export default () => null;\n');
    };
    comp(join(TMP, '.forge', 'base'), 'x_acme/old-card');
    comp(TMP, 'x_acme/old-card');
    comp(TMP, 'hr/greeting');
    comp(TMP, 'x_acme/section-heading');
    ok(
        'createdComponents: folders the base lacks',
        createdComponents(TMP).join() === 'hr/greeting,x_acme/section-heading'
    );
    ok('planProgress: a plan with nothing ticked is a draft', planProgress(parsePlan(GOOD)) === 'draft');
    ok('outOfPlanComponents: nothing while every plan is a draft', outOfPlanComponents(TMP).components.length === 0);
    const started = GOOD.replace('- [ ] P1.1', '- [x] P1.1');
    writeFileSync(join(TMP, '.plans', 'hr.md'), started);
    const oop = outOfPlanComponents(TMP);
    ok(
        'outOfPlanComponents: an unlisted component of a plan in progress',
        oop.components.join() === 'x_acme/section-heading' && oop.plans[0]?.progress === 'in progress',
        oop
    );
    const r2 = await checkPlanFile('.plans/hr.md', { dir: TMP, client: null, offline: true });
    ok(
        'checkPlanFile: component_not_in_plan warning',
        r2.problems.some((p) => p.code === 'component_not_in_plan' && /section-heading/.test(p.message)),
        r2.problems
    );
    ok('outOfPlanText names the component', /section-heading/.test(outOfPlanText(oop)));
} finally {
    rmSync(TMP, { recursive: true, force: true });
}

console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
