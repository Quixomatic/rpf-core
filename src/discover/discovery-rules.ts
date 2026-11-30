// GENERATED from react-portal/src/server/forge/discovery-rules.ts by TurboForge scripts/sync.mjs — do not edit (edit the source, then run
// `node scripts/sync.mjs` in the TurboForge workspace). source-sha256: 556827122a8cac6cfdbf2e9f64a4880d0f833bdeeeb8e8f4c233b93fbf70de84
/**
 * Pure rules of the Forge API's data discovery and catalog routes (discovery.ts, .plans/forge-portal-builder.md §4,
 * §5): encoded query parsing and rebuilding, the caps, the sensitive field types, value trimming, the result budget
 * and the catalog's shaping. Kept free of Glide so Node tests run it (tests/forge-discovery.test.mjs).
 *
 * Server code rules apply: no array spread, no lookbehind regexes, arrays never tested by truthiness (Rhino).
 */

/** Rows a query returns at most. */
export const MAX_ROWS = 20;
/** Rows a sample returns at most (and by default). */
export const MAX_SAMPLE_ROWS = 5;
/** Tables a search returns at most. */
export const MAX_TABLES = 25;
/** Relations of each kind a relations call returns at most. */
export const MAX_RELATIONS = 50;
/** Placements a usage call returns at most. */
export const MAX_USAGE = 50;
/** Characters of one string value; longer ones are cut and end with an ellipsis. */
export const MAX_STRING = 200;
/** Serialized bytes (JSON characters) of the rows of one result; rows past the budget are dropped. */
export const MAX_RESULT_CHARS = 24000;
/** Fields a query returns at most per row. */
export const MAX_FIELDS = 30;
/**
 * Readable rows a query counts at most. The count walks the rows with GlideRecordSecure (row ACLs hide rows from
 * getRowCount's database count, and an aggregate would count rows the caller can't see), so it stops here.
 */
export const COUNT_CAP = 1000;

/**
 * Field types whose values never leave the server, whatever the caller may read: one-way and two-way passwords,
 * encrypted text and masked values. Matched against the dictionary's internal type.
 */
export const SENSITIVE_TYPES = ['password', 'password2', 'glide_encrypted', 'encrypted_text', 'masked'];

/** Journal types: returned as an entry count, never as text. */
export const JOURNAL_TYPES = ['journal', 'journal_input', 'journal_list'];

/**
 * Whether a field's values must never be returned: a sensitive type, or a dictionary attribute that marks the field
 * encrypted (column-level encryption). `edge_encryption_enabled=true` only marks a field as ELIGIBLE for Edge
 * Encryption (the platform sets it on incident.number, short_description and others), so it is not a reason to hide
 * a value; an Edge-encrypted value reaches the instance as ciphertext anyway.
 * @param type the dictionary internal type
 * @param attributes the dictionary attributes ('' when none)
 * @returns true for password, encrypted and masked fields
 */
export function isSensitiveField(type: string, attributes: string): boolean {
    const t = String(type || '').toLowerCase();
    if (SENSITIVE_TYPES.indexOf(t) >= 0) return true;
    const a = String(attributes || '').toLowerCase();
    return /(^|,)\s*(encrypted|encrypt_field)\s*=\s*true/.test(a);
}

/**
 * Whether a field is a journal (work notes, comments): counted, not returned.
 * @param type the dictionary internal type
 * @returns true for journal types
 */
export function isJournalField(type: string): boolean {
    return JOURNAL_TYPES.indexOf(String(type || '').toLowerCase()) >= 0;
}

/**
 * A limit from a query parameter, clamped to [1, max].
 * @param raw the parameter ('' or not a number: the fallback)
 * @param fallback the default
 * @param max the cap
 * @returns the limit
 */
export function clampLimit(raw: string | number | undefined, fallback: number, max: number): number {
    const n = parseInt(String(raw === undefined ? '' : raw), 10);
    if (isNaN(n) || n < 1) return Math.min(fallback, max);
    return Math.min(n, max);
}

/**
 * A string cut at MAX_STRING characters (an ellipsis marks the cut).
 * @param v any value (null and undefined become '')
 * @param max the cap (default MAX_STRING)
 * @returns the value as a string, at most `max` characters plus the ellipsis
 */
export function cutString(v: unknown, max?: number): string {
    const s = v === null || v === undefined ? '' : String(v);
    const cap = max || MAX_STRING;
    return s.length > cap ? s.substring(0, cap) + '…' : s;
}

/**
 * The first sentence of a description (for catalog lines): up to the first ". " / newline, at most 160 characters.
 * @param text the description
 * @returns the sentence ('' when empty)
 */
export function firstSentence(text: string): string {
    const s = String(text || '')
        .replace(/\s+/g, ' ')
        .trim();
    if (!s) return '';
    const m = s.match(/^(.+?[.!?])(\s|$)/);
    return cutString(m ? m[1] : s, 160);
}

/* ---------------- Encoded queries ---------------- */

/**
 * Encoded query operators, longest first so a prefix never wins (`!=` before `=`, `NOT IN` before `IN`). Matched right
 * after the field name, which is lower case, so the upper-case word operators can't be confused with it.
 */
const OPERATORS = [
    'NOT IN HIERARCHY',
    'IN HIERARCHY',
    'NOT IN',
    'NOTLIKE',
    'ISNOTEMPTY',
    'ISEMPTY',
    'EMPTYSTRING',
    'ANYTHING',
    'STARTSWITH',
    'ENDSWITH',
    'BETWEEN',
    'DATEPART',
    'RELATIVEGT',
    'RELATIVEGE',
    'RELATIVELT',
    'RELATIVELE',
    'RELATIVEEE',
    'MORETHAN',
    'LESSTHAN',
    'NSAMEAS',
    'SAMEAS',
    'DYNAMIC',
    'VALCHANGES',
    'CHANGESFROM',
    'CHANGESTO',
    'GT_OR_EQUALS_FIELD',
    'LT_OR_EQUALS_FIELD',
    'GT_FIELD',
    'LT_FIELD',
    'INSTANCEOF',
    'NOTON',
    'LIKE',
    'ON',
    'IN',
    '!=',
    '>=',
    '<=',
    '=',
    '>',
    '<',
];

/** Field paths: lower-case names joined by dots (dot-walks), as the platform spells them. */
const FIELD_PATH = /^([a-z_][a-z0-9_]*(?:\.[a-z_][a-z0-9_]*)*)/;

/** Keyword search pseudo-field (`123TEXTQUERY321=laptop`): no dictionary field to check. */
const TEXT_QUERY = /^(123TEXTQUERY321|IR_AND_OR_QUERY|IR_OR_QUERY)/;

/** How a term joins the one before it. */
export type TermJoin = '' | '^' | '^OR' | '^NQ';

/** One term of an encoded query. */
export interface QueryTerm {
    /** The term as written (separator excluded). */
    raw: string;
    /** How it joins the previous term ('' for the first). */
    join: TermJoin;
    /** condition | orderby | orderbydesc | groupby | text (keyword search) | invalid (unparsed). */
    kind: 'condition' | 'orderby' | 'orderbydesc' | 'groupby' | 'text' | 'invalid';
    /** The field path (`caller_id.name`), '' for text and invalid terms. */
    field: string;
    operator: string;
    value: string;
}

/** A parsed encoded query. */
export interface ParsedQuery {
    terms: QueryTerm[];
    /** Why the whole query is refused ('' = accepted). */
    refused: string;
}

/** Placeholder for an escaped caret (`^^` in an encoded query is a literal `^`). */
const CARET = '\u0001';

/**
 * Splits an encoded query into terms with their joins. The query is refused (never run) when it holds a
 * `javascript:` value (a script on the server) or is longer than 4000 characters.
 * @param query the encoded query
 * @returns the terms, or the refusal
 */
export function parseEncodedQuery(query: string): ParsedQuery {
    const q = String(query || '').trim();
    const out: ParsedQuery = { terms: [], refused: '' };
    if (!q) return out;
    if (q.length > 4000) {
        out.refused = 'The query is longer than 4000 characters';
        return out;
    }
    if (/javascript\s*:/i.test(q)) {
        out.refused = 'javascript: values run a script on the server and are refused; use a literal value';
        return out;
    }
    const text = q.split('^^').join(CARET);
    // Separators: ^NQ (new query), ^OR (or), ^ (and). Scan left to right so each term keeps its own join.
    let join: TermJoin = '';
    let i = 0;
    while (i <= text.length) {
        let next = text.indexOf('^', i);
        if (next < 0) next = text.length;
        const raw = text.substring(i, next).split(CARET).join('^');
        if (raw && raw !== 'EQ') out.terms.push(parseTerm(raw, join));
        if (next >= text.length) break;
        const rest = text.substring(next);
        if (rest.indexOf('^NQ') === 0) {
            join = '^NQ';
            i = next + 3;
        } else if (rest.indexOf('^OR') === 0 && !/^\^ORDERBY/.test(rest)) {
            join = '^OR';
            i = next + 3;
        } else {
            join = '^';
            i = next + 1;
        }
    }
    return out;
}

/**
 * One term: ORDERBY / ORDERBYDESC / GROUPBY, a keyword search, or `<field><operator><value>`.
 * @param raw the term text
 * @param join how it joins the previous term
 * @returns the parsed term (kind invalid when no field and operator are found)
 */
function parseTerm(raw: string, join: TermJoin): QueryTerm {
    const t: QueryTerm = { raw, join, kind: 'invalid', field: '', operator: '', value: '' };
    const order = raw.match(/^(ORDERBYDESC|ORDERBY|GROUPBY)(.*)$/);
    if (order) {
        t.kind = order[1] === 'ORDERBYDESC' ? 'orderbydesc' : order[1] === 'ORDERBY' ? 'orderby' : 'groupby';
        t.field = order[2];
        return t;
    }
    if (TEXT_QUERY.test(raw)) {
        t.kind = 'text';
        return t;
    }
    const m = raw.match(FIELD_PATH);
    if (!m) return t;
    const rest = raw.substring(m[1].length);
    for (let k = 0; k < OPERATORS.length; k++) {
        if (rest.indexOf(OPERATORS[k]) === 0) {
            t.kind = 'condition';
            t.field = m[1];
            t.operator = OPERATORS[k];
            t.value = rest.substring(OPERATORS[k].length);
            return t;
        }
    }
    return t;
}

/**
 * Rebuilds an encoded query from the terms that pass `keep`. Terms sit in segments (split by `^NQ`) and OR chains
 * (a term joined by `^` or `^NQ` starts a chain; `^OR` terms extend it). A kept term joins the previous kept one with
 * `^NQ` across segments, `^OR` inside the same chain and `^` otherwise: dropping `a` from `a^ORb^c` gives `b^c`, and
 * dropping `c` from `a^c^ORd` gives `a^d`. Carets inside values are escaped again.
 * @param terms the parsed terms
 * @param keep which terms stay
 * @returns the encoded query
 */
export function rebuildQuery(terms: QueryTerm[], keep: (t: QueryTerm) => boolean): string {
    let out = '';
    let segment = 0;
    let chain = 0;
    let lastSegment = -1;
    let lastChain = -1;
    for (let i = 0; i < terms.length; i++) {
        const t = terms[i];
        if (i > 0) {
            if (t.join === '^NQ') segment++;
            if (t.join !== '^OR') chain++;
        }
        if (!keep(t)) continue;
        let j = '';
        if (lastSegment >= 0) j = segment !== lastSegment ? '^NQ' : chain === lastChain ? '^OR' : '^';
        out += j + t.raw.split('^').join('^^');
        lastSegment = segment;
        lastChain = chain;
    }
    return out;
}

/**
 * The distinct field paths a parsed query names (conditions and orderings), in order.
 * @param terms the parsed terms
 * @returns field paths, unique
 */
export function queryFields(terms: QueryTerm[]): string[] {
    const out: string[] = [];
    for (let i = 0; i < terms.length; i++) {
        const f = terms[i].field;
        if (f && out.indexOf(f) < 0) out.push(f);
    }
    return out;
}

/**
 * A comma-separated field list from a query parameter: trimmed, lower-case, unique, valid names only, capped.
 * @param raw the parameter
 * @returns { fields, invalid } (invalid: names that aren't field paths)
 */
export function parseFieldList(raw: string): { fields: string[]; invalid: string[] } {
    const fields: string[] = [];
    const invalid: string[] = [];
    const parts = String(raw || '').split(',');
    for (let i = 0; i < parts.length; i++) {
        const f = parts[i].trim();
        if (!f) continue;
        const m = f.match(FIELD_PATH);
        if (!m || m[1] !== f) {
            if (invalid.indexOf(f) < 0) invalid.push(f);
            continue;
        }
        if (fields.indexOf(f) < 0 && fields.length < MAX_FIELDS) fields.push(f);
    }
    return { fields, invalid };
}

/**
 * Rows trimmed to the result budget: rows are kept in order until their JSON passes MAX_RESULT_CHARS.
 * @param rows the shaped rows
 * @param budget the character budget (default MAX_RESULT_CHARS)
 * @returns { rows, truncated }
 */
export function withinBudget<T>(rows: T[], budget?: number): { rows: T[]; truncated: boolean } {
    const cap = budget || MAX_RESULT_CHARS;
    const out: T[] = [];
    let size = 2;
    for (let i = 0; i < rows.length; i++) {
        const s = JSON.stringify(rows[i]).length + 1;
        if (size + s > cap) return { rows: out, truncated: true };
        size += s;
        out.push(rows[i]);
    }
    return { rows: out, truncated: false };
}

/**
 * The record sample policy from the property value: only the exact string "false" turns samples off (the default is
 * on, James's decision); anything else, including a missing property, keeps them on.
 * @param raw the property value
 * @returns true when record values may be returned
 */
export function samplesAllowed(raw: unknown): boolean {
    return String(raw === undefined || raw === null ? 'true' : raw).trim() !== 'false';
}

/* ---------------- Catalog ---------------- */

/** One component record as the catalog lists it. */
export interface CatalogComponent {
    uniqueId: string;
    kind: string;
    scope: string;
    name: string;
    summary: string;
    area: string;
    exports: string[];
    optionKeys: string[];
    buildState: string;
    usedOn: number | null;
    placeable: boolean;
}

/** Generated data of one manifest module (catalog-data.ts). */
export interface CatalogModuleData {
    /** host-kit, primitive, utility, widget, layout, block or the namespace (charts). */
    group?: string;
    name?: string;
    area?: string;
    summary?: string;
    /** Host kit: exports with their kind and a one-line summary. */
    exports?: { name: string; kind: string; summary?: string }[];
    /** Records: export names only. */
    exportNames?: string[];
    /** Host kit: the main component's prop names. */
    props?: string[];
}

/**
 * The area of a component: the manifest's area for its module (`components:<uid>` or `utilities:<uid>`), else, for
 * another app's component, its namespace (React Portal's own namespaces without an area stay '').
 * @param uid `<namespace>/<key>`
 * @param kind the component kind
 * @param areas module id → generated data
 * @returns the area or ''
 */
export function componentArea(uid: string, kind: string, areas: Record<string, CatalogModuleData>): string {
    const mod = moduleIdOf(uid, kind);
    const d = areas[mod];
    if (d && d.area) return d.area;
    const ns = String(uid || '').split('/')[0];
    return ns === 'app' || ns === 'charts' ? '' : ns;
}

/**
 * The import specifier (manifest module id) of a component: `utilities:<uid>` for a utility, else `components:<uid>`.
 * @param uid `<namespace>/<key>`
 * @param kind the component kind
 * @returns the module id
 */
export function moduleIdOf(uid: string, kind: string): string {
    return (kind === 'utility' ? 'utilities:' : 'components:') + String(uid || '');
}

/**
 * Export names of a component: the generated manifest's exports for React Portal's own modules, else the top-level
 * keys of its exports_json (cell renderers and the like), capped at 30.
 * @param data the generated module data (or undefined)
 * @param exportsJson the record's parsed exports_json (or null)
 * @returns export names
 */
export function exportNames(data: CatalogModuleData | undefined, exportsJson: unknown): string[] {
    const out: string[] = [];
    const names = data && Array.isArray(data.exportNames) ? data.exportNames : [];
    for (let i = 0; i < names.length && out.length < 30; i++) out.push(names[i]);
    const list = data && Array.isArray(data.exports) ? data.exports : [];
    for (let i = 0; i < list.length && out.length < 30; i++) out.push(list[i].name);
    if (out.length) return out;
    if (exportsJson && typeof exportsJson === 'object' && !Array.isArray(exportsJson)) {
        const keys = Object.keys(exportsJson as Record<string, unknown>);
        for (let i = 0; i < keys.length && out.length < 30; i++) out.push(keys[i]);
    }
    return out;
}

/**
 * Canonical JSON (sorted keys): the same bytes for the same content, so the catalog hash only moves when the content
 * does.
 * @param x any JSON value
 * @returns the canonical JSON text
 */
export function canonicalJson(x: unknown): string {
    if (Array.isArray(x)) {
        const parts: string[] = [];
        for (let i = 0; i < x.length; i++) parts.push(canonicalJson(x[i]));
        return '[' + parts.join(',') + ']';
    }
    if (x && typeof x === 'object') {
        const obj = x as Record<string, unknown>;
        const keys = Object.keys(obj).sort();
        const parts: string[] = [];
        for (let i = 0; i < keys.length; i++) {
            if (obj[keys[i]] === undefined) continue;
            parts.push(JSON.stringify(keys[i]) + ':' + canonicalJson(obj[keys[i]]));
        }
        return '{' + parts.join(',') + '}';
    }
    return JSON.stringify(x === undefined ? null : x);
}

/**
 * Catalog rows sorted for a stable hash and a readable list: by area ('' last), then unique id.
 * @param rows the component rows
 * @returns the same rows, sorted in place
 */
export function sortCatalog(rows: CatalogComponent[]): CatalogComponent[] {
    return rows.sort((a, b) => {
        const aa = a.area || '￿';
        const ba = b.area || '￿';
        if (aa !== ba) return aa < ba ? -1 : 1;
        return a.uniqueId < b.uniqueId ? -1 : a.uniqueId > b.uniqueId ? 1 : 0;
    });
}

/**
 * Ranks a table for a search: exact name 0, name prefix 1, label prefix 2, name contains 3, label contains 4,
 * anything else 5 (lower is better).
 * @param name the table name
 * @param label the table label
 * @param query the search text (lower case)
 * @returns the rank
 */
export function tableRank(name: string, label: string, query: string): number {
    const n = String(name || '').toLowerCase();
    const l = String(label || '').toLowerCase();
    const q = String(query || '')
        .trim()
        .toLowerCase();
    if (!q) return 5;
    if (n === q) return 0;
    if (n.indexOf(q) === 0) return 1;
    if (l.indexOf(q) === 0) return 2;
    if (n.indexOf(q) >= 0) return 3;
    if (l.indexOf(q) >= 0) return 4;
    return 5;
}
