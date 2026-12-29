import { createHash } from 'node:crypto';
import { checkPlanOwnership } from './ownership.ts';

export { implementPrompt, parseBuildMessage, type BuildKind, type BuildMessage } from './build-message.ts';

/**
 * Plans (.plans/forge-portal-builder.md §6): a plan is a Markdown file under `.plans/` whose first lines carry
 * `<!-- forge-plan -->`, with conventional sections Forge, `rpf plan check` and the MCP's `plan_check_file` parse:
 *
 *   # <title>
 *   ## Summary
 *   ## References         reference ids from references/index.json, and what to match
 *   ## Pages              | Route | Purpose | Pattern | Primitives | Data |   (Pattern: a find_pattern id or `new: <reason>`)
 *   ## Components         | Id | Kind | Starts from | Why | Owner |       (new components only)
 *   ## Data               | Table | Query | Roles |                      (every query checked with data_query)
 *   ## Phases             ### Phase 1: <name>, then `- [ ] P1.1 <what> (owner: <who>)`
 *   ## Parity checklist   `- [ ] C1 [ref: <reference id> @1440] <what to match>`
 *   ## Out of scope / risks
 *
 * Everything here is pure (no instance, no files): the checks take what they need to know (pattern ids, reference ids,
 * the data_query results) as arguments, so Forge (from its chat), the CLI and the MCP (live) feed the same function.
 * The Forge server imports this module directly: it holds no state, so its second copy in the server bundle is
 * harmless (unlike the client and profile modules, which Forge gets injected; forge-app/src/server/core.ts).
 */

/** The marker a plan file carries in its first lines. */
export const PLAN_MARKER = '<!-- forge-plan -->';

/** The folder plans live in, at the workspace root. */
export const PLANS_DIR = '.plans';

/** The component kinds a new component may have (forge-core create/component-id COMPONENT_KINDS). */
const KINDS = new Set(['widget', 'primitive', 'block', 'layout', 'utility']);

/**
 * The parity checklist size a multi-page plan should reach: two items per page (a desktop and a phone width), capped
 * at the twelve §12.1 asks of the HR acceptance plan.
 */
export const PARITY_MIN = 12;

/**
 * The plan format, as the agent prompts and tool descriptions state it (one text for Forge, the CLI and the MCP).
 */
export const PLAN_FORMAT = `A plan is \`.plans/<slug>.md\`: its first line is \`${PLAN_MARKER}\`, then \`# <title>\` and these sections (leave out the ones that don't apply):
- \`## Summary\`
- \`## References\`: reference ids from references/index.json, each with what to match (look, behavior, content)
- \`## Pages\`: a table \`| Route | Purpose | Pattern | Primitives | Data |\`. Pattern is a find_pattern id, or \`new: <why no pattern fits, 8+ words>\`; Data is \`table · \\\`encoded query\\\`\` with the query the page's widgets really run (a "my" page filters on the user, e.g. \`opened_for=javascript:gs.getUserID()\`), \`table · from the URL\` for a record page, or \`—\`
- \`## Components\`: new components only, \`| Id | Kind | Starts from | Why | Owner |\` (kind: widget, primitive, block, layout or utility; Starts from: the example or template)
- \`## Data\`: \`| Table | Query | Roles |\`, every encoded query checked with data_query (no invalid terms). A query data_query can't run because of a cross-scope fence stays in the table (a query_scope_fenced warning, not an error): never move a query into prose to pass the check. A query_scope_access warning means data_query reads the table as the user, but a server.js running in the workspace's app may be refused (the table restricts other scopes): read it from the client (useTableQuery) or get the app a read privilege
- \`## Phases\`: \`### Phase 1: <name>\`, then items \`- [ ] P1.1 <what> (owner: <who>)\`; phase and item ids are unique; the owner is \`parent\` or a sub-agent's name (sub-agents own component folders; portal.mjs, themes, .plans/ and pushes stay with the parent)
- \`## Parity checklist\`: \`- [ ] C1 [ref: <reference id> @1440] <what to match>\`; inside the brackets optionally \`dark\` and the route (\`[ref: esc-home @1440 dark /hr]\`); after them optionally \`(phase 2)\` (the phase it gates; untagged items gate the last phase) and the kind \`look:\`, \`behavior:\` or \`content:\` (default look). Results are recorded with plan_check, which ticks the box and writes a \`> check: pass · evidence cmp-… · note\` line under the item; never tick a box by hand. A look or content item passes only with evidence (a ref_compare id, a dev_screenshot kept with keep: true, or an image path); a behavior item may pass on its recorded check line. A multi-page plan has at least ${PARITY_MIN} items (two per page up to ${PARITY_MIN}) covering a desktop and a phone width, dark mode and the look
- \`## Out of scope / risks\``;

/** One problem the checks found. */
export interface PlanProblem {
    /** 'error' blocks Approve; 'warning' is shown but doesn't. */
    severity: 'error' | 'warning';
    /** A stable code ('page_pattern', 'query_unchecked', …). */
    code: string;
    /** The section it is in ('Pages', 'Phases', …). */
    section: string;
    /** 1-based line in the file (0 when it is about the whole plan). */
    line: number;
    message: string;
}

/** One checklist item of a phase. */
export interface PlanItem {
    id: string;
    text: string;
    done: boolean;
    line: number;
    owner?: string;
}

/** A phase: `### Phase 1: Shell and home` and its items. */
export interface PlanPhase {
    /** The phase number as written ("1"). */
    id: string;
    /** 1-based position in the file. */
    index: number;
    title: string;
    line: number;
    items: PlanItem[];
}

/** A row of the Pages table. */
export interface PlanPage {
    route: string;
    purpose: string;
    /** The pattern id ('' for a new page). */
    pattern: string;
    isNew: boolean;
    /** The reason after `new:`. */
    reason: string;
    line: number;
    /** The Data cell as written (code marks dropped), '' when empty or '—'. */
    data: string;
    /** The table the Data cell names first ('' when none). */
    dataTable: string;
}

/** A row of the Components table. */
export interface PlanComponent {
    id: string;
    kind: string;
    from: string;
    reason: string;
    owner: string;
    line: number;
}

/** An encoded query the plan relies on (Pages' Data column or the Data section). */
export interface PlanQuery {
    table: string;
    query: string;
    line: number;
    section: string;
    /** The page the query belongs to (Pages' Data column); absent in the Data section. */
    route?: string;
    /** That page's purpose. */
    purpose?: string;
}

/** What a parity item checks (§9.4): how it looks, how it behaves, what it says. */
export type ParityKind = 'look' | 'behavior' | 'content';

/** The result plan_check recorded for a parity item (its `> check:` line). */
export interface ParityCheck {
    status: 'pass' | 'fail' | 'n/a';
    /** A compare id, a kept screenshot id or an image path ('' when none). */
    evidence: string;
    note: string;
    /** When it was recorded (ISO), '' when the line has none. */
    at: string;
    line: number;
}

/** A parity checklist item. */
export interface PlanParityItem {
    id: string;
    text: string;
    ref: string;
    width: number | null;
    done: boolean;
    line: number;
    /** look (default), behavior or content. */
    kind: ParityKind;
    /** `dark` in the brackets ('light' otherwise). */
    mode: 'light' | 'dark';
    /** The route in the brackets ('' when none). */
    route: string;
    /** The phase it gates (`(phase 2)`), '' when untagged (it gates the last phase). */
    phase: string;
    /** The latest recorded result. */
    check?: ParityCheck;
}

/** A parsed plan. */
export interface ParsedPlan {
    title: string | null;
    /** The file carries the marker. */
    marker: boolean;
    /** Level-2 headings in order, with their 1-based line. */
    sections: { title: string; line: number }[];
    pages: PlanPage[];
    /** The Pages table has a Pattern column (false when there is no Pages table either). */
    pagesHavePattern: boolean;
    components: PlanComponent[];
    queries: PlanQuery[];
    phases: PlanPhase[];
    parity: PlanParityItem[];
    /** Checklist lines (`- [ ]`) under Phases that have no id, for the id check. */
    unnamedItems: { line: number; text: string }[];
    /**
     * Tables the Data section names outside its table next to filter words ("`sn_hr_core_case` … the filter is …"): a
     * query written as prose, which the query checks never see.
     */
    proseQueries: { table: string; line: number }[];
}

/**
 * Whether a project-relative path is a plan's place: a Markdown file under `.plans/`.
 * @param rel the path (either slash)
 */
export function isPlanPath(rel: string): boolean {
    return /^\.plans\/.+\.md$/i.test(String(rel || '').replace(/\\/g, '/'));
}

/**
 * Whether Markdown is a Forge plan: the marker in its first lines (within the first five non-empty lines).
 * @param text the file
 */
export function isPlanMarkdown(text: string): boolean {
    const head = String(text || '')
        .replace(/^﻿/, '')
        .split(/\r?\n/)
        .filter((l) => l.trim())
        .slice(0, 5);
    return head.some((l) => /<!--\s*forge-plan\s*-->/i.test(l));
}

/** A heading's text, or null when the line isn't an ATX heading (the reference app's headingText). */
function headingText(line: string): string | null {
    const heading = line.match(/^ {0,3}#{1,6}([ \t].*)?$/);
    if (!heading) return null;
    const text = heading[1] ?? '';
    return text.replace(/[ \t]#+[ \t]*$/, '').trim();
}

/**
 * The plan's title: its first heading outside code fences and HTML comments (the reference app's proposedPlanTitle,
 * packages/shared/src/proposedPlanText.ts).
 * @param markdown the plan
 * @returns the title, or null without a heading
 */
export function planTitle(markdown: string): string | null {
    let fence = '';
    let comment = false;
    for (const line of String(markdown || '')
        .replace(/^﻿/, '')
        .split(/\r?\n/)) {
        const [, marker = '', info = ''] = line.match(/^ {0,3}(`{3,}|~{3,})([^\r\n]*)$/) ?? [];
        if (fence) {
            if (marker[0] === fence[0] && marker.length >= fence.length && /^[ \t]*$/.test(info)) fence = '';
            continue;
        }
        if (comment || /^ {0,3}<!--/.test(line)) {
            comment = !line.includes('-->');
            continue;
        }
        // CommonMark: a backtick fence's info string cannot contain a backtick.
        if (marker && (marker[0] !== '`' || !info.includes('`'))) {
            fence = marker;
            continue;
        }
        const heading = headingText(line);
        if (heading) return heading;
    }
    return null;
}

/**
 * A file name segment from a title (the reference app's sanitizePlanFileSegment, apps/web/src/proposedPlan.ts).
 * @param title the plan's title
 * @returns lowercase words joined by dashes, "plan" when nothing is left
 */
export function planSlug(title: string): string {
    const s = String(title || '')
        .toLowerCase()
        .replace(/[`'".,!?()[\]{}]+/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60)
        .replace(/-+$/, '');
    return s || 'plan';
}

/**
 * Markdown with the marker as its first line (added when missing), ending in one newline: how Forge saves a plan
 * captured in plan mode.
 * @param markdown the plan
 */
export function withPlanMarker(markdown: string): string {
    const body = String(markdown || '')
        .replace(/^﻿/, '')
        .trimEnd();
    return (isPlanMarkdown(body) ? body : `${PLAN_MARKER}\n${body}`) + '\n';
}

/** The plan file's hash (sha256 of its text with LF line endings): what Approve stores as `approvedHash`. */
export function planHash(text: string): string {
    return createHash('sha256')
        .update(String(text || '').replace(/\r\n/g, '\n'))
        .digest('hex');
}

/**
 * The text a progress-only edit leaves unchanged (§6.6): checkboxes unticked, `>` note lines and blank lines dropped,
 * trailing spaces trimmed.
 * @param text a plan
 */
function withoutProgress(text: string): string {
    return String(text || '')
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map((l) => l.replace(/^(\s*[-*+]\s+)\[[ xX]\]/, '$1[ ]').trimEnd())
        .filter((l) => l.trim() && !/^\s*>/.test(l))
        .join('\n');
}

/**
 * Whether `current` differs from the approved text only by progress: ticked or unticked checkboxes and `>` notes
 * (§6.6). Such edits don't count as changes since approval.
 * @param approved the text that was approved
 * @param current the file now
 */
export function progressOnly(approved: string, current: string): boolean {
    return withoutProgress(approved) === withoutProgress(current);
}

/** What a revision of an approved plan changes against the approved copy, progress aside. */
export interface PlanRevision {
    /** Phases the approved plan didn't have. */
    added: string[];
    /** Phases whose title or items changed (their text or scope; ticks and `>` notes don't count). */
    changed: string[];
    /** Phases the approved plan had and this one doesn't. */
    removed: string[];
    /** Parts outside the phases changed (the summary, the pages, notes). */
    other: boolean;
    /** The lines that differ, progress aside: `+` new, `-` gone (at most 80). */
    lines: { kind: '+' | '-'; text: string }[];
}

/**
 * A phase's text with its progress taken out, for comparing an approved phase with its current one.
 * @param p the phase
 */
function phaseText(p: PlanPhase): string {
    return [p.title.trim(), ...p.items.map((i) => i.text.trim())].join('\n');
}

/**
 * The lines that differ between two texts (a longest-common-subsequence diff; plans are short enough to compare in
 * full).
 * @param a the approved lines
 * @param b the current lines
 * @returns the removed and added lines, in order
 */
function diffLines(a: string[], b: string[]): { kind: '+' | '-'; text: string }[] {
    const n = a.length;
    const m = b.length;
    const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--)
        for (let j = m - 1; j >= 0; j--)
            lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    const out: { kind: '+' | '-'; text: string }[] = [];
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
        if (i < n && j < m && a[i] === b[j]) {
            i++;
            j++;
        } else if (i < n && (j >= m || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) out.push({ kind: '-', text: a[i++]! });
        // On a tie the removed line goes first, so a changed line reads old, then new.
        else out.push({ kind: '+', text: b[j++]! });
    }
    return out;
}

/**
 * What changed in an approved plan beyond progress: ticking or unticking items and `>` note lines keep the approval
 * (progressOnly); a new phase, new items, or changed item text or scope need it again.
 * @param approved the text that was approved
 * @param current the file now
 * @returns the revision, or null when only progress changed
 */
export function planRevision(approved: string, current: string): PlanRevision | null {
    if (progressOnly(approved, current)) return null;
    const lf = (t: string) => String(t || '').replace(/\r\n/g, '\n');
    const a = parsePlan(lf(approved));
    const b = parsePlan(lf(current));
    const before = new Map(a.phases.map((p) => [p.id, p]));
    const after = new Map(b.phases.map((p) => [p.id, p]));
    const added = b.phases.filter((p) => !before.has(p.id)).map((p) => p.id);
    const removed = a.phases.filter((p) => !after.has(p.id)).map((p) => p.id);
    const changed = b.phases
        .filter((p) => before.has(p.id) && phaseText(before.get(p.id)!) !== phaseText(p))
        .map((p) => p.id);
    /** The text with every phase section taken out, progress aside. */
    const outside = (text: string, plan: ParsedPlan) => {
        let t = lf(text);
        for (const p of plan.phases) {
            const section = phaseSection(t, p.id);
            if (section) t = t.replace(section, '');
        }
        return withoutProgress(t);
    };
    const other = outside(approved, a) !== outside(current, b);
    const lines = diffLines(withoutProgress(approved).split('\n'), withoutProgress(current).split('\n')).slice(0, 80);
    return { added, changed, removed, other, lines };
}

/**
 * A revision in one line: "new phase 7; changed phase 3".
 * @param r the revision
 */
export function revisionLabel(r: PlanRevision): string {
    const parts = [
        r.added.length ? `new phase${r.added.length > 1 ? 's' : ''} ${r.added.join(', ')}` : '',
        r.changed.length ? `changed phase${r.changed.length > 1 ? 's' : ''} ${r.changed.join(', ')}` : '',
        r.removed.length ? `removed phase${r.removed.length > 1 ? 's' : ''} ${r.removed.join(', ')}` : '',
        r.other ? 'changes outside the phases' : '',
    ].filter(Boolean);
    return parts.join('; ') || 'changed text';
}

/**
 * The cells of a Markdown table row (`| a | b |`), with `\|` kept as a literal bar.
 * @param line the row
 */
function cells(line: string): string[] {
    const s = line.trim().replace(/^\|/, '').replace(/\|$/, '');
    const out: string[] = [];
    let cur = '';
    let code = false;
    for (let i = 0; i < s.length; i++) {
        const ch = s[i]!;
        if (ch === '\\' && s[i + 1] === '|') {
            cur += '|';
            i++;
        } else if (ch === '`') {
            code = !code;
            cur += ch;
        } else if (ch === '|' && !code) {
            out.push(cur.trim());
            cur = '';
        } else cur += ch;
    }
    out.push(cur.trim());
    return out;
}

/** A table: its header cells and its rows (cells and 1-based line). */
interface Table {
    header: string[];
    rows: { cells: string[]; line: number }[];
}

/**
 * The first Markdown table in a section's lines.
 * @param lines the section's lines with their 1-based line numbers
 */
function firstTable(lines: { text: string; line: number }[]): Table | null {
    for (let i = 0; i + 1 < lines.length; i++) {
        const head = lines[i]!.text.trim();
        const sep = lines[i + 1]!.text.trim();
        if (!head.startsWith('|') || !/^\|?\s*:?-{2,}/.test(sep)) continue;
        const rows: Table['rows'] = [];
        for (let j = i + 2; j < lines.length && lines[j]!.text.trim().startsWith('|'); j++)
            rows.push({ cells: cells(lines[j]!.text), line: lines[j]!.line });
        return { header: cells(head).map((h) => h.toLowerCase()), rows };
    }
    return null;
}

/** The index of the first header cell matching a pattern (-1 when none does). */
const column = (t: Table, re: RegExp) => t.header.findIndex((h) => re.test(h));

/** A cell without Markdown code marks and emphasis. */
const plain = (s: string | undefined) =>
    String(s ?? '')
        .replace(/`/g, '')
        .replace(/\*\*|__/g, '')
        .trim();

/** A row that only says there is nothing (— , none, n/a). */
const emptyRow = (c: string[]) => c.every((x) => !plain(x) || /^(—|-|–|none|n\/a)$/i.test(plain(x)));

/** A table name as the platform spells it. */
const TABLE_RE = /^[a-z0-9_]{2,80}$/;

/** Words that say a line of prose describes a filter (a query written as text instead of an encoded query). */
const PROSE_FILTER_RE = /\b(filter|query|queries|encoded|condition|where)\b|=|\^|\bLIKE\b|\bis me\b|DYNAMIC/i;

/**
 * The (table, query) pairs in a text: `table · \`query\`` (the Pages Data column) or two code spans, the first a table.
 * @param text a cell or a bullet line
 */
function queriesIn(text: string): { table: string; query: string }[] {
    const spans = [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]!.trim());
    const bare = text.split(/[·|:]/)[0]!.replace(/`/g, '').trim();
    if (spans.length >= 2 && TABLE_RE.test(spans[0]!)) return [{ table: spans[0]!, query: spans[1]! }];
    if (spans.length >= 1 && TABLE_RE.test(bare) && spans[0] !== bare) return [{ table: bare, query: spans[0]! }];
    return [];
}

/** An item line: `- [ ] P1.1 text`, its tick, id and rest. */
const ITEM_RE = /^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/;
/** An item or checklist id: P1.1, C12, A3.2.1. */
const ID_RE = /^([A-Za-z]{1,3}\d+(?:\.\d+)*)\b[.:)]?\s*(.*)$/;

/**
 * Parses a plan's sections, tables, phases and checklists.
 * @param markdown the plan file
 */
export function parsePlan(markdown: string): ParsedPlan {
    const all = String(markdown || '')
        .replace(/^﻿/, '')
        .replace(/\r\n/g, '\n')
        .split('\n');
    const plan: ParsedPlan = {
        title: planTitle(markdown),
        marker: isPlanMarkdown(markdown),
        sections: [],
        pages: [],
        pagesHavePattern: false,
        components: [],
        queries: [],
        phases: [],
        parity: [],
        unnamedItems: [],
        proseQueries: [],
    };
    // Split into level-2 sections, skipping code fences (a fenced `## x` isn't a heading).
    const bySection = new Map<string, { text: string; line: number }[]>();
    let current = '';
    let fence = '';
    all.forEach((text, i) => {
        const f = text.match(/^ {0,3}(`{3,}|~{3,})/);
        if (f) fence = fence ? (f[1]![0] === fence[0] ? '' : fence) : f[1]!;
        const h2 = !fence && /^ {0,3}##(?!#)\s+/.test(text) ? headingText(text) : null;
        if (h2) {
            current = h2;
            plan.sections.push({ title: h2, line: i + 1 });
            bySection.set(h2, []);
            return;
        }
        if (current) bySection.get(current)!.push({ text, line: i + 1 });
    });
    const section = (re: RegExp) => {
        const key = [...bySection.keys()].find((k) => re.test(k.toLowerCase()));
        return key ? { key, lines: bySection.get(key)! } : null;
    };

    const pages = section(/^pages\b/);
    if (pages) {
        const t = firstTable(pages.lines);
        if (t) {
            const iRoute = column(t, /route|path|page/);
            const iPurpose = column(t, /purpose|what/);
            const iPattern = column(t, /pattern/);
            const iData = column(t, /data/);
            plan.pagesHavePattern = iPattern >= 0;
            for (const r of t.rows) {
                if (emptyRow(r.cells)) continue;
                const raw = iPattern >= 0 ? (r.cells[iPattern] ?? '') : '';
                const isNew = /^`?\s*new\s*:/i.test(raw.trim());
                const spans = [...raw.matchAll(/`([^`]+)`/g)].map((m) => m[1]!.trim());
                const id = isNew ? '' : (spans[0] ?? plain(raw).split(/\s+/)[0] ?? '').replace(/^pat\//, '');
                const dataCell = iData >= 0 ? (r.cells[iData] ?? '') : '';
                const data = emptyRow([dataCell]) ? '' : plain(dataCell);
                const bare = data.split(/[·|:(]/)[0]!.trim();
                const page: PlanPage = {
                    route: plain(r.cells[iRoute >= 0 ? iRoute : 0]),
                    purpose: plain(iPurpose >= 0 ? r.cells[iPurpose] : ''),
                    pattern: id,
                    isNew,
                    reason: isNew ? plain(raw.replace(/^`?\s*new\s*:/i, '')) : '',
                    line: r.line,
                    data,
                    dataTable: TABLE_RE.test(bare) ? bare : '',
                };
                plan.pages.push(page);
                for (const q of queriesIn(dataCell))
                    plan.queries.push({
                        ...q,
                        line: r.line,
                        section: pages.key,
                        route: page.route,
                        purpose: page.purpose,
                    });
            }
        }
    }

    const comps = section(/^components\b/);
    if (comps) {
        const t = firstTable(comps.lines);
        if (t) {
            const iId = column(t, /^id$|component|name/);
            const iKind = column(t, /kind|type/);
            const iFrom = column(t, /start|example|template|from/);
            const iWhy = column(t, /why|reason/);
            const iOwner = column(t, /owner/);
            for (const r of t.rows) {
                if (emptyRow(r.cells)) continue;
                plan.components.push({
                    id: plain(r.cells[iId >= 0 ? iId : 0]),
                    kind: plain(iKind >= 0 ? r.cells[iKind] : '').toLowerCase(),
                    from: plain(iFrom >= 0 ? r.cells[iFrom] : ''),
                    reason: plain(iWhy >= 0 ? r.cells[iWhy] : ''),
                    owner: plain(iOwner >= 0 ? r.cells[iOwner] : ''),
                    line: r.line,
                });
            }
        }
    }

    const data = section(/^data\b/);
    if (data) {
        const t = firstTable(data.lines);
        if (t) {
            const iTable = column(t, /table/);
            const iQuery = column(t, /query|filter|condition/);
            for (const r of t.rows) {
                if (emptyRow(r.cells) || iTable < 0 || iQuery < 0) continue;
                const table = plain(r.cells[iTable]);
                const q = String(r.cells[iQuery] ?? '').trim();
                const span = q.match(/`([^`]+)`/);
                const query = span ? span[1]!.trim() : plain(q);
                if (TABLE_RE.test(table) && query && !/^(—|-|–|none|n\/a)$/i.test(query))
                    plan.queries.push({ table, query, line: r.line, section: data.key });
            }
        }
        for (const l of data.lines)
            if (/^\s*[-*+]\s/.test(l.text))
                for (const q of queriesIn(l.text)) plan.queries.push({ ...q, line: l.line, section: data.key });
        // Prose outside the table that names a table next to filter words: a query moved out of the checks' reach.
        for (const l of data.lines) {
            if (l.text.trim().startsWith('|') || queriesIn(l.text).length) continue;
            const named = l.text.match(/`([a-z][a-z0-9]*(?:_[a-z0-9]+)+)`/);
            if (named && PROSE_FILTER_RE.test(l.text)) plan.proseQueries.push({ table: named[1]!, line: l.line });
        }
    }

    const phases = section(/^phases\b/);
    if (phases) {
        let phase: PlanPhase | null = null;
        for (const l of phases.lines) {
            const h = /^ {0,3}###(?!#)\s+/.test(l.text) ? headingText(l.text) : null;
            if (h) {
                const m = h.match(/^phase\s+([0-9]+(?:\.[0-9]+)?)\s*[:.—–-]?\s*(.*)$/i);
                phase = {
                    id: m ? m[1]! : '',
                    index: plan.phases.length + 1,
                    title: m ? m[2]!.trim() : h,
                    line: l.line,
                    items: [],
                };
                plan.phases.push(phase);
                continue;
            }
            const it = l.text.match(ITEM_RE);
            if (!it) continue;
            const rest = it[2]!.replace(/^\*\*|\*\*/g, '').trim();
            const idm = rest.match(ID_RE);
            if (!idm || !phase) {
                plan.unnamedItems.push({ line: l.line, text: rest });
                continue;
            }
            const owner = idm[2]!.match(/\(owner:\s*([^)]+)\)/i)?.[1]?.trim();
            phase.items.push({
                id: idm[1]!,
                text: idm[2]!.trim(),
                done: it[1] !== ' ',
                line: l.line,
                ...(owner ? { owner } : {}),
            });
        }
    }

    const parity = section(/^parity\b/);
    if (parity)
        for (const l of parity.lines) {
            // A `> check:` line belongs to the item above it (the latest one wins).
            const check = parseCheckLine(l.text);
            if (check) {
                const last = plan.parity[plan.parity.length - 1];
                if (last) last.check = { ...check, line: l.line };
                continue;
            }
            const it = l.text.match(ITEM_RE);
            if (!it) continue;
            const rest = it[2]!.trim();
            const idm = rest.match(ID_RE);
            const ref = rest.match(/\[\s*ref\s*:\s*([^\]\s@]+)\s*(?:@\s*(\d{2,5}))?([^\]]*)\]/i);
            const extra = ref ? ref[3] || '' : '';
            const after = ref ? rest.slice(rest.indexOf(ref[0]) + ref[0].length) : rest;
            const kind = after.match(/^\s*(?:\(\s*phase[^)]*\)\s*)?\(?\s*(look|behaviou?r|content)\s*[:)]/i);
            const kindWord = kind ? kind[1]!.toLowerCase() : '';
            plan.parity.push({
                id: idm ? idm[1]! : '',
                text: rest,
                ref: ref ? ref[1]! : '',
                width: ref && ref[2] ? Number(ref[2]) : null,
                done: it[1] !== ' ',
                line: l.line,
                kind: kindWord.startsWith('behav') ? 'behavior' : kindWord === 'content' ? 'content' : 'look',
                mode: /\bdark\b/i.test(extra) ? 'dark' : 'light',
                route: (extra.match(/(?:^|\s)(\/[^\s\]]*)/) || [])[1] || '',
                phase: (rest.match(/\(\s*phase\s*:?\s*([0-9]+(?:\.[0-9]+)?)\s*\)/i) || [])[1] || '',
            });
        }
    return plan;
}

/** What a data_query call found for a query (no invalid terms = valid). */
export interface QueryCheck {
    invalidTerms: string[];
    /** The call failed (the table doesn't exist, the user can't read it, the instance was down). */
    error?: string;
    /**
     * The call was refused by a cross-scope fence (React Portal's scope may not read the table), not by the query.
     * The checks warn (`query_scope_fenced`) instead of failing, so the query stays in the plan where it can be read.
     * Set by whoever runs the query (isScopeFenceError). Since data_query reads rows with the Table API as the user,
     * this is left for when nothing could read the table.
     */
    fenced?: boolean;
    /**
     * The query ran, but the table restricts other scopes (sys_db_object caller access, "accessible from", "can
     * read") and the workspace's app holds no read privilege: an on-load server.js in that app may be refused. The
     * checks warn (`query_scope_access`).
     */
    scopeAccess?: string;
}

/**
 * Whether a data_query failure is the platform's cross-scope fence rather than a problem with the query: the scoped
 * GlideRecord refuses the table (ScopeAccessNotGrantedException, "Illegal access to …", "cross-scope" messages).
 * @param error the failure's message
 */
export function isScopeFenceError(error: string | undefined): boolean {
    return /ScopeAccessNotGranted|cross[- ]scope|Illegal access to|scope access|not accessible from scope/i.test(
        String(error || '')
    );
}

/** What the checks need to know beyond the file. */
export interface PlanCheckContext {
    /** Pattern ids find_pattern knows; null when they couldn't be loaded (the id check becomes a warning). */
    patternIds: string[] | null;
    /** Reference ids in references/index.json ([] when there is none). */
    referenceIds: string[];
    /**
     * data_query results by `queryKey(table, query)`; null when queries can't be checked at all (offline).
     * Forge fills it from this chat's data_query calls, the CLI and the MCP by running data_query.
     */
    queries: Map<string, QueryCheck> | null;
    /** Where query results came from, for the message: 'chat' (Forge) or 'live' (the CLI and the MCP). */
    querySource?: 'chat' | 'live';
    /**
     * Whether a parity item's evidence (cmp-…, shot-…, an image path) exists in the workspace; absent when the caller
     * can't tell (the evidence is then taken as named).
     */
    evidenceExists?: (evidence: string) => boolean;
}

/**
 * The key a query is matched by: the table and the query with whitespace around `^` and the ends removed.
 * @param table the table
 * @param query the encoded query
 */
export function queryKey(table: string, query: string): string {
    return `${String(table).trim()}|${String(query)
        .trim()
        .replace(/\s*\^\s*/g, '^')}`;
}

/** The words of a reason. */
const words = (s: string) => s.split(/\s+/).filter((w) => /[a-z0-9]/i.test(w)).length;

/** Query terms that only say "the usual rows" (active, published, an order): they describe no page in particular. */
const GENERIC_TERM_RE =
    /^(active=(true|1)|active!=(false|0)|workflow_state=published|sys_idISNOTEMPTY|ORDERBY(DESC)?[a-z0-9_.]+)$/i;

/** A term (or a value) that ties a query to the signed-in user. */
const USER_TERM_RE = /gs\.getUserID|gs\.getUser\b|gs\.getUserName|javascript:\s*gs\.|DYNAMIC|getMyGroups|\bme\b/i;

/** A page that is about the signed-in user ("My cases", "my profile", "your requests"). */
const USER_PAGE_RE = /\b(my|mine|own|your)\b|\bprofile\b|signed-in|logged-in|current user/i;

/** A Data cell that says the record comes from the page's URL (a record page has no encoded query). */
const FROM_URL_RE = /\b(url|route|params?|sys[_-]?id)\b/i;

/**
 * The terms of an encoded query (split on ^, ^OR and ^NQ), without empties.
 * @param query the encoded query
 */
function queryTerms(query: string): string[] {
    return String(query || '')
        .split(/\^NQ|\^OR|\^/)
        .map((t) => t.trim())
        .filter(Boolean);
}

/**
 * Checks that the plan's queries describe the pages they belong to, where that can be told from the text (warnings):
 * - `query_generic`: every term is generic (`active=true`, `workflow_state=published`, an order), so the query
 *   says nothing about what the page shows (a filler written to pass the query check);
 * - `query_unrelated`: a page about the signed-in user ("My cases", "My profile") whose query has no user term;
 * - `page_data_prose`: a Pages row whose Data names a table with no encoded query, while the Data section has none
 *   for that table either (and it isn't a record read from the URL);
 * - `query_in_prose`: the Data section describes a table's filter in prose instead of its table.
 * @param plan the parsed plan
 * @returns the problems
 */
export function checkQueryFit(plan: ParsedPlan): PlanProblem[] {
    const out: PlanProblem[] = [];
    const warn = (code: string, section: string, line: number, message: string) =>
        out.push({ severity: 'warning', code, section, line, message });
    const generic = new Set<string>();
    for (const q of plan.queries) {
        const terms = queryTerms(q.query);
        const label = q.route ? `${q.route}: ${q.table} · ${q.query}` : `${q.table} · ${q.query}`;
        const pageText = `${q.route || ''} ${q.purpose || ''}`;
        const onlyGeneric = terms.length > 0 && terms.every((t) => GENERIC_TERM_RE.test(t));
        // Only a generic query on a "my" page: a home page mixing "my cases" with a knowledge query is fine.
        if (q.route && onlyGeneric && USER_PAGE_RE.test(pageText) && !USER_TERM_RE.test(q.query))
            warn(
                'query_unrelated',
                q.section,
                q.line,
                `${label}: the page is about the signed-in user, but the query has no user term (javascript:gs.getUserID(), a DYNAMIC filter). Write the query the page's widgets run.`
            );
        else if (onlyGeneric) {
            const key = queryKey(q.table, q.query) + '|' + (q.route || '');
            if (generic.has(key)) continue;
            generic.add(key);
            warn(
                'query_generic',
                q.section,
                q.line,
                `${label}: only generic terms (active, published, an order), so it doesn't say what ${q.route ? 'this page' : 'the portal'} shows. Write the filter the widget runs, \`${q.table} · from the URL\` for a record page, or "—" when the widget picks its own rows.`
            );
        }
    }
    const queried = new Set(plan.queries.map((q) => q.table));
    for (const p of plan.pages) {
        if (!p.dataTable || queried.has(p.dataTable) || FROM_URL_RE.test(p.data)) continue;
        warn(
            'page_data_prose',
            'Pages',
            p.line,
            `${p.route || `line ${p.line}`}: Data names ${p.dataTable} without an encoded query, and the Data section has none for it. Write "${p.dataTable} · \`<encoded query>\`"; a query data_query can't run stays in the plan (a warning), never in prose.`
        );
    }
    for (const q of plan.proseQueries) {
        if (queried.has(q.table)) continue;
        warn(
            'query_in_prose',
            'Data',
            q.line,
            `${q.table}: its filter is described in prose, so no check sees it. Put it in the Data table as an encoded query (a cross-scope table becomes a query_scope_fenced warning, not an error).`
        );
    }
    return out;
}

/**
 * Why a parity item's recorded state doesn't hold up (§9.4), or null when it does: a ticked box without a
 * plan_check result, a pass on a look or content item without evidence (behavior items may pass on their check line,
 * dev_act leaves no image), evidence that doesn't exist in the workspace.
 * @param p the item
 * @param exists whether evidence exists (absent: not checked)
 */
export function parityEvidenceProblem(
    p: PlanParityItem,
    exists?: (evidence: string) => boolean
): { code: string; message: string } | null {
    if (!p.check)
        return p.done
            ? {
                  code: 'parity_unrecorded',
                  message:
                      'ticked without a recorded result. Record it with plan_check (pass needs evidence: a ref_compare id, a kept dev_screenshot or an image path).',
              }
            : null;
    if (p.check.status !== 'pass') return null;
    if (!p.check.evidence)
        return p.kind === 'behavior'
            ? null
            : {
                  code: 'parity_evidence',
                  message: `a ${p.kind} item passed without evidence. Record it again with plan_check and a ref_compare id, a dev_screenshot kept with keep: true, or an image path.`,
              };
    if (exists && !exists(p.check.evidence))
        return {
            code: 'parity_evidence_missing',
            message: `the evidence ${p.check.evidence} isn't in this workspace (.forge/compare/, kept screenshots or an image file).`,
        };
    return null;
}

/**
 * Warnings about the checklist as a whole: too few items for the pages (two per page up to PARITY_MIN), no phone or
 * no desktop width, no dark item, no look item, or no checklist at all while the plan has references.
 * @param plan the parsed plan
 * @param referenceIds the workspace's reference ids
 * @returns the problems
 */
export function checkParityCoverage(plan: ParsedPlan, referenceIds: string[]): PlanProblem[] {
    const out: PlanProblem[] = [];
    const hasRefs = (referenceIds || []).length > 0 || plan.sections.some((s) => /^references\b/i.test(s.title));
    if (!plan.pages.length || !hasRefs) return out;
    const head = plan.sections.find((s) => /^parity\b/i.test(s.title));
    const line = head ? head.line : 0;
    const warn = (code: string, message: string) =>
        out.push({ severity: 'warning', code, section: 'Parity checklist', line, message });
    const min = Math.min(PARITY_MIN, plan.pages.length * 2);
    const n = plan.parity.length;
    if (!n) {
        warn(
            'parity_missing',
            `The plan has references but no parity checklist: add at least ${min} items (\`- [ ] C1 [ref: <id> @1440] …\`).`
        );
        return out;
    }
    if (n < min)
        warn(
            'parity_few',
            `The parity checklist has ${n} item${n === 1 ? '' : 's'}; ${plan.pages.length} pages need at least ${min} (each page at a desktop and a phone width, with reference ids).`
        );
    const widths = plan.parity.map((p) => p.width || 0).filter(Boolean);
    if (!widths.some((w) => w >= 1024) || !widths.some((w) => w <= 480))
        warn('parity_widths', 'Check at a desktop width (@1440) and a phone width (@390): the checklist misses one.');
    if (!plan.parity.some((p) => p.mode === 'dark'))
        warn('parity_dark', 'No item checks dark mode: add one (`[ref: <id> @1440 dark]`).');
    if (!plan.parity.some((p) => p.kind === 'look'))
        warn('parity_look', 'Every item is content or behavior: add look items (layout, spacing, type, color).');
    return out;
}

/**
 * Runs the plan checks (§6.5): pattern ids or justified `new:` pages, complete new-component rows, data queries
 * checked with no invalid terms, parity items naming an existing reference and a width, unique phase and item ids.
 * @param plan the parsed plan
 * @param c what the checks need to know
 * @returns the problems, errors first
 */
export function checkPlan(plan: ParsedPlan, c: PlanCheckContext): PlanProblem[] {
    const out: PlanProblem[] = [];
    const add = (severity: PlanProblem['severity'], code: string, section: string, line: number, message: string) =>
        out.push({ severity, code, section, line, message });
    if (!plan.marker)
        add('error', 'marker', 'Plan', 1, `The first line must be ${PLAN_MARKER} (Forge recognizes plans by it).`);
    if (!plan.title) add('error', 'title', 'Plan', 1, 'The plan needs a `# <title>` heading.');

    const patterns = c.patternIds ? new Set(c.patternIds) : null;
    if (plan.pages.length && !plan.pagesHavePattern)
        add('error', 'pages_columns', 'Pages', plan.pages[0]!.line - 2, 'The Pages table needs a Pattern column.');
    let unverified = 0;
    for (const p of plan.pages) {
        if (!plan.pagesHavePattern) break;
        const label = p.route || `line ${p.line}`;
        if (p.isNew) {
            if (words(p.reason) < 8)
                add(
                    'error',
                    'page_new_reason',
                    'Pages',
                    p.line,
                    `${label}: \`new:\` needs a reason of 8 or more words (why no pattern fits).`
                );
        } else if (!p.pattern)
            add(
                'error',
                'page_pattern',
                'Pages',
                p.line,
                `${label}: name a pattern id (find_pattern) or \`new: <reason>\`.`
            );
        else if (patterns && !patterns.has(p.pattern))
            add(
                'error',
                'page_pattern_unknown',
                'Pages',
                p.line,
                `${label}: find_pattern doesn't know the pattern \`${p.pattern}\`.`
            );
        else if (!patterns) unverified++;
    }
    if (unverified)
        add(
            'warning',
            'patterns_unverified',
            'Pages',
            0,
            `${unverified} pattern id${unverified === 1 ? '' : 's'} not verified: the instance's patterns couldn't be read.`
        );

    for (const comp of plan.components) {
        const label = comp.id || `line ${comp.line}`;
        if (!comp.kind || !KINDS.has(comp.kind))
            add(
                'error',
                'component_kind',
                'Components',
                comp.line,
                `${label}: a kind (widget, primitive, block, layout or utility) is required${comp.kind ? `, not "${comp.kind}"` : ''}.`
            );
        if (!comp.reason)
            add(
                'error',
                'component_reason',
                'Components',
                comp.line,
                `${label}: say why no pattern or component covers it.`
            );
        if (!comp.from)
            add(
                'error',
                'component_from',
                'Components',
                comp.line,
                `${label}: name the example or template it starts from (scaffold_component \`from\`).`
            );
    }

    const seenQueries = new Set<string>();
    for (const q of plan.queries) {
        const key = queryKey(q.table, q.query);
        if (seenQueries.has(key)) continue;
        seenQueries.add(key);
        const label = `${q.table} · ${q.query}`;
        if (!c.queries) {
            add(
                'warning',
                'query_offline',
                q.section,
                q.line,
                `${label}: not checked (no instance to run data_query).`
            );
            continue;
        }
        const r = c.queries.get(key);
        if (!r)
            add(
                'error',
                'query_unchecked',
                q.section,
                q.line,
                c.querySource === 'live'
                    ? `${label}: data_query didn't answer for it.`
                    : `${label}: check it with data_query in this chat first.`
            );
        else if (r.fenced || (r.error && isScopeFenceError(r.error)))
            add(
                'warning',
                'query_scope_fenced',
                q.section,
                q.line,
                `${label}: data_query can't read ${q.table} across the scope fence, so the query isn't validated. Keep it here as written; check its fields with describe_table.`
            );
        else if (r.error) add('error', 'query_failed', q.section, q.line, `${label}: data_query failed (${r.error}).`);
        else if (r.invalidTerms.length)
            add(
                'error',
                'query_invalid',
                q.section,
                q.line,
                `${label}: invalid terms ${r.invalidTerms.map((t) => `\`${t}\``).join(', ')} (the platform drops them silently).`
            );
        if (r && !r.error && !r.fenced && r.scopeAccess)
            add('warning', 'query_scope_access', q.section, q.line, `${label}: ${r.scopeAccess}`);
    }

    out.push(...checkQueryFit(plan));

    const refs = new Set(c.referenceIds);
    const parityIds = new Set<string>();
    for (const p of plan.parity) {
        const label = p.id || `line ${p.line}`;
        if (!p.id) add('error', 'parity_id', 'Parity checklist', p.line, 'Parity items need an id (C1, C2, …).');
        else if (parityIds.has(p.id))
            add('error', 'parity_id_dup', 'Parity checklist', p.line, `${p.id} is used twice.`);
        if (p.id) parityIds.add(p.id);
        if (!p.ref)
            add(
                'error',
                'parity_ref',
                'Parity checklist',
                p.line,
                `${label}: name a reference, \`[ref: <id> @1440]\`.`
            );
        else if (!refs.has(p.ref))
            add(
                'error',
                'parity_ref_unknown',
                'Parity checklist',
                p.line,
                `${label}: references/index.json has no reference \`${p.ref}\`.`
            );
        if (p.ref && !p.width)
            add(
                'error',
                'parity_width',
                'Parity checklist',
                p.line,
                `${label}: give the width it is compared at (@1440).`
            );
        const evidence = parityEvidenceProblem(p, c.evidenceExists);
        if (evidence) add('error', evidence.code, 'Parity checklist', p.line, `${label}: ${evidence.message}`);
    }
    out.push(...checkParityCoverage(plan, c.referenceIds));

    const phaseIds = new Set<string>();
    const itemIds = new Set<string>();
    for (const ph of plan.phases) {
        if (!ph.id)
            add('error', 'phase_id', 'Phases', ph.line, `"${ph.title}": phases are headed "### Phase <n>: <name>".`);
        else if (phaseIds.has(ph.id)) add('error', 'phase_id_dup', 'Phases', ph.line, `Phase ${ph.id} is used twice.`);
        if (ph.id) phaseIds.add(ph.id);
        if (!ph.items.length)
            add('warning', 'phase_empty', 'Phases', ph.line, `Phase ${ph.id || ph.index} has no items (- [ ] P1.1 …).`);
        for (const it of ph.items) {
            if (itemIds.has(it.id)) add('error', 'item_id_dup', 'Phases', it.line, `${it.id} is used twice.`);
            itemIds.add(it.id);
        }
    }
    for (const u of plan.unnamedItems)
        add('error', 'item_id', 'Phases', u.line, `"${u.text.slice(0, 60)}": items need an id (P1.1, P1.2, …).`);
    // Parallel agents (§8.3): sub-agent owners on parent-only work, one component given to two sub-agents.
    out.push(...checkPlanOwnership(plan));

    return out.sort((a, b) => (a.severity === b.severity ? a.line - b.line : a.severity === 'error' ? -1 : 1));
}

/* ---------------- Parity results (§9.4) ---------------- */

/** A `> check:` line under a parity item: `> check: pass · evidence cmp-… · 2026-11-28T10:00:00Z · the note`. */
const CHECK_RE = /^\s*>\s*check\s*:\s*(pass|fail|n\/a)\b\s*(?:·\s*)?(.*)$/i;

/**
 * Reads a `> check:` line.
 * @param line a line of the plan
 * @returns the status, evidence, time and note, or null when the line isn't one
 */
export function parseCheckLine(line: string): Omit<ParityCheck, 'line'> | null {
    const m = String(line || '').match(CHECK_RE);
    if (!m) return null;
    let evidence = '';
    let at = '';
    const note: string[] = [];
    for (const part of m[2]!.split(/\s+·\s+/)) {
        const p = part.trim();
        if (!p) continue;
        const ev = p.match(/^evidence\s+(\S+)$/i);
        if (ev && !evidence) evidence = ev[1]!;
        else if (/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(p) && !at) at = p;
        else note.push(p);
    }
    return { status: m[1]!.toLowerCase() as ParityCheck['status'], evidence, note: note.join(' · '), at };
}

/**
 * Writes a `> check:` line (without indentation).
 * @param c the result
 */
export function formatCheckLine(c: Omit<ParityCheck, 'line'>): string {
    const note = String(c.note || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 400);
    return ['> check: ' + c.status, c.evidence ? `evidence ${c.evidence}` : '', c.at, note].filter(Boolean).join(' · ');
}

/**
 * Where a parity item stands: its recorded result, or open; a pass without the evidence it needs, and any box ticked by
 * hand without a recorded result, is unverified.
 */
export type ParityStatus = 'pass' | 'fail' | 'n/a' | 'open' | 'unverified';

/**
 * A parity item's status for the Build plan tab and the gate (§9.4): look and content items pass only with evidence,
 * behavior items on their recorded check line (dev_act leaves no image); a hand tick without a check line counts for
 * nothing.
 * @param p the item
 */
export function parityStatus(p: PlanParityItem): ParityStatus {
    if (p.check) {
        if (p.check.status === 'pass' && p.kind !== 'behavior' && !p.check.evidence) return 'unverified';
        return p.check.status;
    }
    return p.done ? 'unverified' : 'open';
}

/**
 * The parity items a phase must pass before the build goes on (§6.6, §9.4): items tagged `(phase <id>)`, and for the
 * last phase also the untagged ones. A plan without phases has all of them on its one build.
 * @param plan the parsed plan
 * @param phaseId the phase (absent or '' for a plan without phases)
 * @returns the items and the ones still blocking (not pass or n/a)
 */
export function parityGate(
    plan: ParsedPlan,
    phaseId?: string
): { items: PlanParityItem[]; blocking: { id: string; status: ParityStatus }[] } {
    const last = plan.phases[plan.phases.length - 1]?.id || '';
    const items = plan.parity.filter((p) =>
        !plan.phases.length || !phaseId ? true : p.phase ? p.phase === phaseId : phaseId === last
    );
    const blocking = items
        .map((p) => ({ id: p.id || `line ${p.line}`, status: parityStatus(p) }))
        .filter((b) => b.status !== 'pass' && b.status !== 'n/a');
    return { items, blocking };
}

/** Thrown by recordParityCheck for an item the plan doesn't have. */
export class ParityError extends Error {
    constructor(
        readonly code: 'no_item' | 'no_section' | 'evidence_required' | 'evidence_missing' | 'bad_status' | 'no_plan',
        message: string
    ) {
        super(message);
    }
}

/**
 * Records a parity result in the plan's text (§9.4): ticks the item's box for pass and n/a (unticks it for fail),
 * replaces its `> check:` lines with one new line under it. Only the checkbox and `>` lines change, so the edit
 * doesn't count as a change since approval (§6.6). Pure: the caller checks the evidence and writes the file.
 * @param text the plan file
 * @param id the parity item id (C1)
 * @param c the result (status, evidence, note, at)
 * @returns the new text
 * @throws ParityError when the plan has no parity section or no such item
 */
export function recordParityCheck(text: string, id: string, c: Omit<ParityCheck, 'line'>): string {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = String(text || '').split(/\r?\n/);
    let start = -1;
    let end = lines.length;
    let fence = '';
    for (let i = 0; i < lines.length; i++) {
        const f = lines[i]!.match(/^ {0,3}(`{3,}|~{3,})/);
        if (f) fence = fence ? (f[1]![0] === fence[0] ? '' : fence) : f[1]!;
        if (fence || !/^ {0,3}##(?!#)\s+/.test(lines[i]!)) continue;
        if (start >= 0) {
            end = i;
            break;
        }
        if (/^ {0,3}##\s+parity\b/i.test(lines[i]!)) start = i;
    }
    if (start < 0) throw new ParityError('no_section', 'The plan has no "## Parity checklist" section');
    let at = -1;
    for (let i = start + 1; i < end; i++) {
        const it = lines[i]!.match(ITEM_RE);
        const idm = it ? it[2]!.trim().match(ID_RE) : null;
        if (idm && idm[1] === id) {
            at = i;
            break;
        }
    }
    if (at < 0) throw new ParityError('no_item', `The parity checklist has no item ${id}`);
    const tick = c.status === 'fail' ? ' ' : 'x';
    lines[at] = lines[at]!.replace(/^(\s*[-*+]\s+)\[[ xX]\]/, `$1[${tick}]`);
    // Drop the item's earlier check lines (up to the next item or the section's end).
    let j = at + 1;
    while (j < end && !ITEM_RE.test(lines[j]!)) {
        if (CHECK_RE.test(lines[j]!)) {
            lines.splice(j, 1);
            end--;
        } else j++;
    }
    const indent = (lines[at]!.match(/^(\s*)/) || ['', ''])[1] + '  ';
    lines.splice(at + 1, 0, indent + formatCheckLine(c));
    return lines.join(eol);
}

/** How far a phase is: done when every item is ticked (a phase without items counts as done). */
export function phaseDone(p: PlanPhase): boolean {
    return p.items.every((i) => i.done);
}

/**
 * Whether every phase of a plan is done (false for a plan without phases: it builds as a whole).
 * @param plan the parsed plan
 */
export function allPhasesDone(plan: ParsedPlan): boolean {
    return plan.phases.length > 0 && plan.phases.every((p) => phaseDone(p));
}

/**
 * A phase's section of a plan: its `### Phase <id>` heading and the lines up to the next heading of level 1-3.
 * @param content the plan file
 * @param phase the phase id
 * @returns the section, or null when the plan has no such phase
 */
export function phaseSection(content: string, phase: string): string | null {
    const lines = String(content || '').split(/\r?\n/);
    const p = parsePlan(content).phases.find((x) => x.id === phase);
    if (!p || p.line < 1) return null;
    let end = lines.length;
    for (let i = p.line; i < lines.length; i++)
        if (/^#{1,3}\s/.test(lines[i]!)) {
            end = i;
            break;
        }
    return lines
        .slice(p.line - 1, end)
        .join('\n')
        .trimEnd();
}

/**
 * The phase a build resumes at: the given phase while it has open items, otherwise the first unfinished phase after
 * it, otherwise the first unfinished one anywhere (null when every phase is done). A phase pointer left on a finished
 * phase (a build that stopped after ticking it) must not send that phase again.
 * @param plan the parsed plan
 * @param phaseId the phase the record points at ('' or absent: none)
 */
export function resumePhase(plan: ParsedPlan, phaseId?: string): PlanPhase | null {
    const at = plan.phases.findIndex((p) => p.id === phaseId);
    if (at >= 0 && !phaseDone(plan.phases[at]!)) return plan.phases[at]!;
    return plan.phases.slice(at + 1).find((p) => !phaseDone(p)) || plan.phases.find((p) => !phaseDone(p)) || null;
}

/* ---------------- workspace_check problems against a plan ---------------- */

/** A record the push dry run refused because it points at a record the request doesn't create. */
export interface MissingReference {
    /** The refusing record's key (`item:primary/Employee/HR knowledge`). */
    record: string;
    /** The reference field (`page`), or `owner`. */
    field: string;
    /** The key it points at (`page:kb`). */
    ref: string;
}

/** A missing reference to a page that a later, unfinished phase of the plan creates. */
export interface ForwardReference extends MissingReference {
    /** The page's route. */
    route: string;
    /** The phase that mentions the route. */
    phase: string;
}

/**
 * The instance's single errors in a refused apply_workspace: the error's `details.errors` when present, otherwise
 * its message (`apply_workspace refused (chunk 1 of 1): a; b; c`) split back into its parts.
 * @param reason the refusal message
 * @param details the error's details (`{ errors: string[] }` from the instance)
 */
export function refusalErrors(reason: string, details?: unknown): string[] {
    const listed = (details as { errors?: unknown } | undefined)?.errors;
    if (Array.isArray(listed) && listed.length) return listed.map(String);
    const text = String(reason || '');
    const m = /^apply_workspace refused(?: \([^)]*\))?: ([\s\S]*)$/.exec(text);
    return (m ? m[1]! : text)
        .split('; ')
        .map((s) => s.trim())
        .filter(Boolean);
}

/**
 * Reads one refusal error as a missing reference (`<record>: <field>: @<key> is not created by this request`, the
 * instance's checkRef, or `<record>: owner @<key> …`); null for any other error.
 * @param error one error of refusalErrors
 */
export function missingReference(error: string): MissingReference | null {
    const m = /^(.+?): (?:([a-z_]+): |(owner) )@?(\S+) is not created by this request$/.exec(String(error || ''));
    return m ? { record: m[1]!, field: m[2] || m[3]!, ref: m[4]! } : null;
}

/**
 * The unfinished phases that mention a route as a word (`` `kb` ``, "the kb page"; `kb/article` doesn't count for
 * `kb`), in their title or items.
 * @param plan the parsed plan
 * @param route the route (a leading slash is ignored)
 * @param after only phases after this index (-1: all)
 */
export function phasesMentioning(plan: ParsedPlan, route: string, after = -1): PlanPhase[] {
    const r = String(route || '').replace(/^\//, '');
    if (!r) return [];
    const word = new RegExp(`(^|[^\\w/-])/?${r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w/-])`);
    return plan.phases
        .slice(after + 1)
        .filter((p) => !phaseDone(p) && (word.test(p.title) || p.items.some((i) => word.test(i.text))));
}

/**
 * Splits a workspace_check result into what stops a build at the end of a phase and what is expected mid-build
 * (§6.6): the push dry run refusing records that point at pages a later, unfinished phase of the approved plan
 * creates (a menu item for a page phase 4 builds) is expected; every other problem (a refused write for another
 * reason, compile errors, Prettier, conflicts, lint) still blocks. Pure, so Forge's auto-continue and the CLI read
 * check results the same way.
 * @param output the workspace_check tool output (`{ result }` or the result itself)
 * @param plan the parsed plan
 * @param phaseId the phase that just ended ('' or absent: none, so nothing counts as a later phase)
 * @returns the blocking problems (readable lines) and the expected forward references
 */
export function checkGate(
    output: unknown,
    plan: ParsedPlan,
    phaseId?: string
): { blocking: string[]; forward: ForwardReference[] } {
    const o = output as Record<string, any> | null | undefined;
    const r = (o && typeof o === 'object' && 'result' in o ? o.result : o) as Record<string, any> | null | undefined;
    if (!r || typeof r !== 'object') return { blocking: [], forward: [] };
    const at = phaseId ? plan.phases.findIndex((p) => p.id === phaseId) : -1;
    const blocking: string[] = [];
    const forward: ForwardReference[] = [];
    /** Sorts one refusal error into forward or blocking. */
    const sort = (error: string) => {
        const ref = missingReference(error);
        const route = ref && ref.ref.startsWith('page:') ? ref.ref.slice('page:'.length) : '';
        const phase = route && at >= 0 ? phasesMentioning(plan, route, at)[0] : undefined;
        if (ref && phase) forward.push({ ...ref, route, phase: phase.id });
        else blocking.push(error);
    };
    const problems: string[] = Array.isArray(r.problems) ? r.problems.map(String) : [];
    const push = r.instance?.push;
    for (const p of problems) {
        if (!p.startsWith('push refused: ')) {
            blocking.push(p);
            continue;
        }
        const reason = push?.refused && push.reason ? String(push.reason) : p.slice('push refused: '.length);
        const errors = Array.isArray(push?.errors) ? push.errors.map(String) : refusalErrors(reason);
        // A refusal that isn't apply_workspace's list (conflicts, an update set no longer in progress) blocks as is.
        if (!/^apply_workspace refused/.test(reason) && !Array.isArray(push?.errors)) blocking.push(p);
        else for (const e of errors) sort(e);
    }
    // Older or partial outputs: ok false (or errors) without a problems list still stop the build.
    if (!problems.length && (r.ok === false || r.clean === false || (Array.isArray(r.errors) && r.errors.length)))
        blocking.push(
            ...(Array.isArray(r.errors) && r.errors.length ? r.errors.map(String) : ['workspace_check failed'])
        );
    return { blocking, forward };
}

/**
 * A short text of the problems for the agent (a write's result, Claude's hook context).
 * @param path the plan
 * @param problems the problems
 */
export function problemsText(path: string, problems: PlanProblem[]): string {
    const errors = problems.filter((p) => p.severity === 'error');
    if (!problems.length) return `Plan checks passed for ${path}.`;
    const lines = problems.slice(0, 30).map((p) => `- ${p.severity}${p.line ? ` (line ${p.line})` : ''}: ${p.message}`);
    return (
        `Plan checks for ${path}: ${errors.length} error${errors.length === 1 ? '' : 's'}, ` +
        `${problems.length - errors.length} warning${problems.length - errors.length === 1 ? '' : 's'}. ` +
        `Fix the errors (Approve stays disabled until they are gone):\n${lines.join('\n')}`
    );
}
