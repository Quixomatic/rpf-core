import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ForgeClient } from '#src/client.ts';
import { ForgeError } from '#src/errors.ts';
import { graphqlDocumentRefusal } from '#src/dev/guard.ts';
import { readManifest } from '#src/workspace/manifest.ts';
import { loadCatalog, useOf } from './catalog.ts';
import { getPattern, type PatternExample } from './patterns.ts';
import { isSampleNode, sampleCode } from './sample-jsx.ts';
import { cut, fallbackNote, hasFeature, instanceInfo } from './instance.ts';
import {
    isJournalField,
    isSensitiveField,
    parseEncodedQuery,
    parseFieldList,
    rebuildQuery,
    type QueryTerm,
} from './discovery-rules.ts';
import { fieldAt, fieldPathProblem, tableSchema } from './schema.ts';

/**
 * ServiceNow data discovery as the signed-in user (.plans/forge-portal-builder.md §5): read-only, capped, sensitive
 * fields never returned, record values only while the instance's sample policy allows them. Rows (data_query,
 * data_sample, data_table_api) come from the platform Table API exactly as `now-sdk query` reads them, with every query
 * term checked against the dictionary through the same API (schema.ts), so tables of other scopes answer as they do
 * for the user; the Forge API's /data/query (GlideRecordSecure in React Portal's scope) is the fallback when the Table
 * API refuses the user. Table search, describe and relations use the Forge API's routes (instances with the
 * `data-discovery` feature); stats and GraphQL the platform APIs. Plus the live example tools: where a component is
 * used and what an example page places.
 */

/** Rows per query (the routes' cap too). */
export const MAX_ROWS = 20;
/** Rows per sample. */
export const MAX_SAMPLE_ROWS = 5;
/** One string value. */
export const MAX_STRING = 200;
/** One result's rows, as JSON. */
export const MAX_BYTES = 24 * 1024;
/** Groups per stats call. */
export const MAX_GROUPS = 50;
/** Field types never returned (the routes' discovery-rules SENSITIVE_TYPES). */
export const SENSITIVE_TYPES = ['password', 'password2', 'glide_encrypted', 'encrypted_text', 'masked'];
/** Journal types: never their text. */
export const JOURNAL_TYPES = ['journal', 'journal_input', 'journal_list'];

const TABLE_RE = /^[a-z0-9_]{2,80}$/;

/**
 * Throws a 400 for a malformed table name (the CLI passes user text straight in).
 * @param table the name
 */
function checkTable(table: string): void {
    if (!TABLE_RE.test(String(table || '')))
        throw new ForgeError(400, 'bad_table', `"${table}" isn't a table name (lowercase letters, digits, _)`);
}

/** A limit clamped to [1, max]. */
const clamp = (n: unknown, fallback: number, max: number) => {
    const v = parseInt(String(n ?? ''), 10);
    return Number.isFinite(v) && v > 0 ? Math.min(v, max) : Math.min(fallback, max);
};

/**
 * A value with long strings cut (rows from the platform APIs; the routes cut their own).
 * @param v any JSON value
 * @returns the copy
 */
export function cutStrings(v: unknown): unknown {
    if (typeof v === 'string') return v.length > MAX_STRING ? v.slice(0, MAX_STRING - 1) + '…' : v;
    if (Array.isArray(v)) return v.map(cutStrings);
    if (v && typeof v === 'object') {
        const o: Record<string, unknown> = {};
        for (const [k, x] of Object.entries(v)) o[k] = cutStrings(x);
        return o;
    }
    return v;
}

/**
 * Rows that fit the byte budget (the last ones dropped).
 * @param rows the rows
 * @returns the kept rows and whether some were dropped
 */
export function capRows<T>(rows: T[]): { rows: T[]; truncated: boolean } {
    const out: T[] = [];
    let size = 2;
    for (const r of rows) {
        size += JSON.stringify(r).length + 1;
        if (size > MAX_BYTES) return { rows: out, truncated: true };
        out.push(r);
    }
    return { rows: out, truncated: false };
}

/**
 * A JSON value shrunk to the byte budget: arrays cut to 20 items, then 5, then 1; flagged when anything was cut.
 * @param v the value
 * @returns the value and whether it was cut
 */
export function shrinkJson(v: unknown): { value: unknown; truncated: boolean } {
    if (JSON.stringify(v ?? null).length <= MAX_BYTES) return { value: v, truncated: false };
    const capArrays = (x: unknown, n: number): unknown => {
        if (Array.isArray(x)) return x.slice(0, n).map((y) => capArrays(y, n));
        if (x && typeof x === 'object') {
            const o: Record<string, unknown> = {};
            for (const [k, y] of Object.entries(x)) o[k] = capArrays(y, n);
            return o;
        }
        return x;
    };
    for (const n of [20, 5, 1]) {
        const c = capArrays(v, n);
        if (JSON.stringify(c).length <= MAX_BYTES) return { value: c, truncated: true };
    }
    return { value: { cut: JSON.stringify(capArrays(v, 1)).slice(0, MAX_BYTES) }, truncated: true };
}

/**
 * A value's shape without its values (samples off): object keys kept, arrays as their length and their first item's
 * shape, scalars as their type.
 * @param v the value
 * @returns the shape
 */
export function shapeOnly(v: unknown): unknown {
    if (v === null || v === undefined) return null;
    if (Array.isArray(v)) return { items: v.length, ...(v.length ? { first: shapeOnly(v[0]) } : {}) };
    if (typeof v === 'object') {
        const o: Record<string, unknown> = {};
        for (const [k, x] of Object.entries(v)) o[k] = shapeOnly(x);
        return o;
    }
    return `(${typeof v})`;
}

const SAMPLES_OFF =
    'Record samples are off on this instance (x_312987_portal.forge.record_samples is false): no record values are returned.';

/* ---------------- tables ---------------- */

/**
 * describe_table: fields, labels, types, references and choices (GET /table). Instances with data-discovery add the
 * extends chain, the display field, choice labels, reference qualifier kinds and canWrite / canCreate; `include` keeps
 * only the extras asked for (choices → choiceLabels, hierarchy → extends, display → displayField).
 * @param client the Forge client
 * @param o the table and the extras
 * @returns the route's answer
 */
export async function describeTable(
    client: ForgeClient,
    o: { table: string; include?: string[] }
): Promise<Record<string, unknown>> {
    checkTable(o.table);
    const d: any = await client.get('/table', { name: o.table });
    if (!o.include || !d || typeof d !== 'object') return d;
    const want = new Set(o.include);
    if (!want.has('hierarchy')) delete d.extends;
    if (!want.has('display')) delete d.displayField;
    if (!want.has('choices') && Array.isArray(d.fields)) for (const f of d.fields) delete f.choiceLabels;
    return d;
}

/**
 * data_find_tables: tables whose name or label matches, that the user can read (GET /data/tables). Older instances:
 * the Table API on sys_db_object, which only users who may read it (admins) can use.
 * @param client the Forge client
 * @param o query, scope, extends, limit (≤ 25)
 * @returns the route's answer, or the fallback's (marked)
 */
export async function findTables(
    client: ForgeClient,
    o: { query: string; scope?: string; extends?: string; limit?: number }
): Promise<Record<string, unknown>> {
    const limit = clamp(o.limit, 10, 25);
    const info = await instanceInfo(client);
    if (hasFeature(info, 'data-discovery'))
        return client.get('/data/tables', { q: o.query, scope: o.scope, extends: o.extends, limit });
    const words = String(o.query || '')
        .split(/[^A-Za-z0-9_.-]+/)
        .filter(Boolean)
        .slice(0, 4);
    if (!words.length) throw new ForgeError(400, 'bad_query', 'query is required');
    let q = words.map((w) => `nameLIKE${w}^ORlabelLIKE${w}`).join('^');
    if (o.scope) q += `^sys_scope.scope=${o.scope}`;
    if (o.extends) checkTable(o.extends);
    q += '^ORDERBYname';
    let rows: Record<string, unknown>[];
    try {
        ({ rows } = await client.tableQuery('sys_db_object', {
            query: q,
            fields: ['name', 'label', 'super_class.name', 'sys_scope.scope'],
            limit: limit + 1,
        }));
    } catch (e) {
        throw new ForgeError(
            (e as ForgeError).status || 403,
            'fallback_failed',
            `${fallbackNote('data-discovery', 'finding tables falls back to reading sys_db_object, which this user may not read')} (${(e as Error).message})`
        );
    }
    return {
        query: o.query,
        tables: rows.slice(0, limit).map((r) => ({
            name: r.name,
            label: r.label,
            extends: r['super_class.name'] ? [r['super_class.name']] : [],
            scope: r['sys_scope.scope'] || null,
        })),
        more: rows.length > limit,
        source: 'table-api',
        note: fallbackNote(
            'data-discovery',
            'read from sys_db_object with the Table API; canRead is not checked per table and extends is only the parent.'
        ),
    };
}

/**
 * data_relations: inbound references, many-to-many tables and related lists (GET /data/relations). Needs the
 * data-discovery feature (non-admins can't read the dictionary themselves).
 * @param client the Forge client
 * @param o table and limit (≤ 50 per list)
 * @returns the route's answer
 */
export async function dataRelations(
    client: ForgeClient,
    o: { table: string; limit?: number }
): Promise<Record<string, unknown>> {
    checkTable(o.table);
    const info = await instanceInfo(client);
    if (!hasFeature(info, 'data-discovery'))
        throw new ForgeError(
            404,
            'feature_missing',
            fallbackNote(
                'data-discovery',
                'relations need React Portal 1.74 or later. describe_table shows the table’s own reference fields.'
            )
        );
    return client.get('/data/relations', { table: o.table, limit: clamp(o.limit, 25, 50) });
}

/** data_query / data_sample input. */
export interface QueryInput {
    table: string;
    query?: string;
    fields?: string[];
    orderBy?: string;
    limit?: number;
    /** The first row (sysparm_offset), for the next page: a result's nextOffset. */
    offset?: number;
    displayValue?: boolean | 'all';
}

/** The default columns without `fields` (the route's list): sys_id, the display field and these where they exist. */
const DEFAULT_FIELDS = ['number', 'name', 'short_description', 'title', 'state', 'active', 'sys_updated_on'];

/** One rejected query term or field. */
interface InvalidTerm {
    term: string;
    field: string;
    reason: string;
}

/**
 * A display value option as the Table API spells it.
 * @param dv the input (undefined: the mode's default)
 * @param sample sample mode (display values by default)
 */
const displayParam = (dv: QueryInput['displayValue'], sample: boolean) =>
    dv === undefined ? (sample ? 'true' : 'false') : dv === 'all' ? 'all' : String(!!dv);

/**
 * data_query (sample: data_sample): rows read exactly the way `now-sdk query` reads them (the platform Table API as
 * the signed-in user, so tables of other scopes, such as HR, answer like they do for now-sdk), with rpf's checks on
 * top. Every term's field (dot-walks included) is checked against the dictionary through the same API; unknown ones
 * come back in invalidTerms and are left out of appliedQuery, which is what really runs (the platform would drop them
 * silently). `javascript:` is refused; rows are capped (≤ 20, samples ≤ 5), strings cut, password / encrypted /
 * journal values never returned, and record values only while the instance's sample policy allows them (counts and
 * field presence otherwise). The count is X-Total-Count, counted before row ACLs: marked approximate when the page
 * came back shorter than it should. When the Table API refuses the user (401 / 403: no REST access, an OAuth scope),
 * the Forge API's /data/query answers instead (source: 'forge-api').
 * @param client the Forge client
 * @param o the query
 * @param sample sample mode (≤ 5 rows, display values by default)
 * @returns the result (source: 'table-api' or 'forge-api')
 */
export async function dataQuery(client: ForgeClient, o: QueryInput, sample = false): Promise<Record<string, unknown>> {
    return readRows(client, o, { sample, validate: true });
}

/**
 * data_table_api: exactly what `useTableQuery` would get from the platform Table API (raw values by default), with
 * the discovery rules on top (caps, sensitive fields left out, the sample policy). No term validation, no fallback.
 * @param client the Forge client
 * @param o table, encoded query, fields, limit (≤ 20), displayValue
 * @returns the rows and the count
 */
export async function dataTableApi(client: ForgeClient, o: QueryInput): Promise<Record<string, unknown>> {
    return readRows(client, o, { sample: false, validate: false });
}

/**
 * The Table API read behind data_query, data_sample and data_table_api.
 * @param client the Forge client
 * @param o the query
 * @param mode sample mode; validate (term checks and the Forge API fallback)
 * @returns the result
 */
async function readRows(
    client: ForgeClient,
    o: QueryInput,
    mode: { sample: boolean; validate: boolean }
): Promise<Record<string, unknown>> {
    checkTable(o.table);
    const { sample, validate } = mode;
    const limit = sample ? clamp(o.limit, MAX_SAMPLE_ROWS, MAX_SAMPLE_ROWS) : clamp(o.limit, 10, MAX_ROWS);
    const offset = Math.max(0, parseInt(String(o.offset ?? 0), 10) || 0);
    const parsed = parseEncodedQuery(String(o.query || ''));
    if (parsed.refused) throw new ForgeError(400, 'query_refused', parsed.refused);
    const dv = displayParam(o.displayValue, sample);
    const [info, schema] = await Promise.all([instanceInfo(client), tableSchema(client, o.table)]);

    // Term checks: every field path once.
    const problems = new Map<string, Promise<string>>();
    const problemOf = (path: string) => {
        if (!problems.has(path)) problems.set(path, fieldPathProblem(client, o.table, path));
        return problems.get(path)!;
    };
    const checks = !!schema && validate;
    const invalidTerms: InvalidTerm[] = [];
    const bad = new Set<QueryTerm>();
    if (checks)
        for (const t of parsed.terms) {
            if (t.kind === 'text') continue;
            const reason =
                t.kind === 'invalid'
                    ? 'not a term this check can read (field, operator, value)'
                    : await problemOf(t.field);
            if (reason) {
                bad.add(t);
                invalidTerms.push({ term: t.raw, field: t.field, reason });
            }
        }
    let appliedQuery = checks ? rebuildQuery(parsed.terms, (t) => !bad.has(t)) : String(o.query || '').trim();

    // Columns: the requested ones that exist, else sys_id, the display field and the common ones the table has.
    const invalidFields: InvalidTerm[] = [];
    const list = parseFieldList((o.fields || []).join(','));
    for (const f of list.invalid) invalidFields.push({ term: f, field: f, reason: 'not a field name' });
    let fields: string[] = [];
    for (const f of list.fields) {
        const reason = schema ? await problemOf(f) : '';
        if (reason) invalidFields.push({ term: f, field: f, reason });
        else fields.push(f);
    }
    if (!list.fields.length) {
        fields = ['sys_id'];
        if (schema && schema.displayField && schema.fields[schema.displayField]) fields.push(schema.displayField);
        for (const f of DEFAULT_FIELDS)
            if (fields.length < 8 && !fields.includes(f) && schema && schema.fields[f]) fields.push(f);
    }

    const ob = String(o.orderBy || '').trim();
    if (ob) {
        const desc = ob.startsWith('-');
        const field = desc ? ob.slice(1) : ob;
        const reason = /^[a-z_][a-z0-9_.]*$/.test(field) ? (checks ? await problemOf(field) : '') : 'not a field name';
        if (reason) invalidFields.push({ term: ob, field, reason });
        else appliedQuery += `${appliedQuery ? '^' : ''}ORDERBY${desc ? 'DESC' : ''}${field}`;
    }

    // Sensitive and journal fields by their dictionary entry (the last hop's, for dot-walks).
    const sensitive: string[] = [];
    const journals: string[] = [];
    const kept: string[] = [];
    for (const f of fields) {
        const fi = schema ? await fieldAt(client, o.table, f) : null;
        if (fi && isSensitiveField(fi.type, fi.attributes)) sensitive.push(f);
        else if (fi && isJournalField(fi.type)) journals.push(f);
        else kept.push(f);
    }
    if (!kept.length) kept.push('sys_id');

    let page: Awaited<ReturnType<ForgeClient['tableApiQuery']>>;
    try {
        page = await client.tableApiQuery(o.table, {
            query: appliedQuery,
            fields: kept,
            limit,
            offset,
            displayValue: dv,
        });
    } catch (e) {
        const status = (e as ForgeError).status;
        if (!validate || (status !== 401 && status !== 403)) throw e;
        return forgeApiQuery(client, o, sample, limit, String((e as Error).message || e));
    }
    const { rows, total, nextOffset } = page;

    // Fields the user may not read come back missing from every row (field ACLs), not empty.
    const hidden = rows.length ? kept.filter((f) => rows.every((r) => !(f in r))) : [];
    const expected = total === null ? rows.length : Math.max(0, Math.min(limit, total - offset));
    const approximate = total !== null && rows.length < expected;
    const out: Record<string, unknown> = {
        table: o.table,
        query: String(o.query || ''),
        appliedQuery,
        invalidTerms,
        count: total ?? rows.length,
        ...(approximate
            ? {
                  countApproximate: true,
                  countNote: `X-Total-Count counts rows before ACLs: this page returned ${rows.length} of ${expected} expected, so the user may see fewer than ${total}.`,
              }
            : {}),
        fields: kept,
        limit,
        ...(offset ? { offset } : {}),
        sample,
        samples: info.recordSamples,
        source: 'table-api',
        validated: checks,
        ...(nextOffset !== null ? { nextOffset } : {}),
        ...(hidden.length ? { hiddenFields: hidden } : {}),
        ...(sensitive.length ? { sensitiveFields: sensitive } : {}),
        ...(journals.length ? { journalFields: journals } : {}),
        ...(invalidFields.length ? { invalidFields } : {}),
    };
    if (validate && !schema)
        out.note =
            'The table could not be described (sys_dictionary and the Forge API), so terms and field types were not checked.';
    if (invalidTerms.length)
        out.warning =
            'Some terms name fields that do not exist; the platform silently drops such conditions, so they were left out of appliedQuery and the count. Fix them before using this query in a widget.';
    if (!validate)
        out.warning =
            'No term validation (data_table_api): a condition on a field that does not exist is dropped silently by the platform; data_query checks every term.';
    if (!info.recordSamples) {
        const presence: Record<string, number> = {};
        for (const r of rows)
            for (const f of kept) {
                const v = (r as any)[f];
                const raw = v && typeof v === 'object' ? (v.value ?? v.display_value) : v;
                if (raw !== '' && raw !== null && raw !== undefined) presence[f] = (presence[f] || 0) + 1;
            }
        return {
            ...out,
            rows: [],
            rowsExamined: rows.length,
            fieldPresence: presence,
            note: [out.note, SAMPLES_OFF].filter(Boolean).join(' '),
        };
    }
    const capped = capRows(rows.map((r) => cutStrings(r) as Record<string, unknown>));
    return { ...out, rows: capped.rows, ...(capped.truncated ? { truncated: true } : {}) };
}

/**
 * The fallback when the Table API refuses the user: the Forge API's /data/query (GlideRecordSecure inside React
 * Portal's scope, so other scopes' caller-restricted tables refuse it). Instances without data-discovery have no
 * route: the Table API's refusal stands.
 * @param client the Forge client
 * @param o the query
 * @param sample sample mode
 * @param limit the clamped limit
 * @param why the Table API's refusal
 * @returns the route's answer, marked source: 'forge-api'
 * @throws ForgeError naming both refusals when the route fails too
 */
async function forgeApiQuery(
    client: ForgeClient,
    o: QueryInput,
    sample: boolean,
    limit: number,
    why: string
): Promise<Record<string, unknown>> {
    const info = await instanceInfo(client);
    if (!hasFeature(info, 'data-discovery'))
        throw new ForgeError(
            403,
            'table_api_refused',
            `${why} (and this instance has no Forge API /data/query to fall back on)`
        );
    try {
        const r: any = await client.get('/data/query', {
            table: o.table,
            query: o.query,
            fields: o.fields && o.fields.length ? o.fields.join(',') : undefined,
            orderBy: o.orderBy,
            limit,
            displayValue: o.displayValue === undefined ? undefined : displayParam(o.displayValue, sample),
            mode: sample ? 'sample' : undefined,
        });
        return {
            ...r,
            source: 'forge-api',
            validated: true,
            tableApiError: why,
            note: [
                r && r.note,
                `The Table API refused this user (${why}): React Portal's /data/query answered instead.`,
            ]
                .filter(Boolean)
                .join(' '),
        };
    } catch (e) {
        const fe = e as ForgeError;
        throw new ForgeError(
            fe.status || 403,
            fe.code || 'query_failed',
            `The Table API refused this user (${why}), and the Forge API's /data/query failed too: ${fe.message}`
        );
    }
}

/* ---------------- stats ---------------- */

/**
 * data_stats: counts from the platform Aggregate API as the user: the total, or the count per value of groupBy (at
 * most 50 groups, largest first). While samples are off, group values are withheld (they are record values): the
 * total and the number of groups come back.
 * @param client the Forge client
 * @param o table, encoded query, groupBy
 * @returns the counts
 */
export async function dataStats(
    client: ForgeClient,
    o: { table: string; query?: string; groupBy?: string }
): Promise<Record<string, unknown>> {
    checkTable(o.table);
    if (o.groupBy && !/^[a-z0-9_.]{1,120}$/.test(o.groupBy))
        throw new ForgeError(400, 'bad_field', `"${o.groupBy}" isn't a field name`);
    if (/javascript:/i.test(String(o.query || '')))
        throw new ForgeError(400, 'query_refused', 'javascript: values are refused in encoded queries');
    const info = await instanceInfo(client);
    const res = await client.stats(o.table, { query: o.query, groupBy: o.groupBy });
    const count = (x: any) => Number((x && x.stats && x.stats.count) ?? 0) || 0;
    const base = { table: o.table, query: o.query || '', source: 'stats-api' };
    if (!o.groupBy) return { ...base, count: count(res) };
    const groups = (Array.isArray(res) ? res : [])
        .map((g: any) => {
            const f = Array.isArray(g.groupby_fields) ? g.groupby_fields[0] || {} : {};
            const raw = f.value && typeof f.value === 'object' ? f.value.value : f.value;
            const display =
                f.display_value !== undefined
                    ? f.display_value
                    : f.value && typeof f.value === 'object'
                      ? f.value.display_value
                      : undefined;
            return {
                value: cut(raw ?? '', MAX_STRING),
                ...(display !== undefined && display !== raw ? { label: cut(display, MAX_STRING) } : {}),
                count: count(g),
            };
        })
        .sort((a: any, b: any) => b.count - a.count);
    const total = groups.reduce((a: number, g: any) => a + g.count, 0);
    if (!info.recordSamples)
        return {
            ...base,
            groupBy: o.groupBy,
            count: total,
            groupCount: groups.length,
            samples: false,
            warning: SAMPLES_OFF,
        };
    return {
        ...base,
        groupBy: o.groupBy,
        count: total,
        groups: groups.slice(0, MAX_GROUPS),
        ...(groups.length > MAX_GROUPS ? { more: groups.length - MAX_GROUPS } : {}),
    };
}

/* ---------------- GraphQL ---------------- */

/**
 * Why a GraphQL document is refused ('' when it may run): mutations and subscriptions are refused before anything is
 * sent, like the dev server's read-only browser (both use dev/guard.ts). The document is parsed, so comments, strings
 * and aliases can't hide an operation; a document that doesn't parse is refused.
 * @param query the document
 * @returns the reason, or ''
 */
export function graphqlRefusal(query: string): string {
    const why = graphqlDocumentRefusal(query);
    return /^GraphQL (mutation|subscription)s are refused$/.test(why)
        ? `${why}: data_graphql only runs queries (read-only)`
        : why;
}

/**
 * data_graphql: a GraphQL query against the platform API as the user; mutations and subscriptions refused before
 * sending; the result trimmed to the byte budget, and only its shape while samples are off.
 * @param client the Forge client
 * @param o the query and its variables
 * @returns { data, errors } (or the data's shape)
 */
export async function dataGraphql(
    client: ForgeClient,
    o: { query: string; variables?: Record<string, unknown> }
): Promise<Record<string, unknown>> {
    const why = graphqlRefusal(o.query);
    if (why) throw new ForgeError(400, 'graphql_refused', why);
    const info = await instanceInfo(client);
    const body = await client.graphql(o.query, o.variables);
    const errors = Array.isArray(body && body.errors)
        ? body.errors.slice(0, 5).map((e: any) => cut(e && e.message ? e.message : e, 300))
        : undefined;
    if (!info.recordSamples)
        return {
            samples: false,
            shape: shapeOnly(body && body.data),
            ...(errors ? { errors } : {}),
            warning: SAMPLES_OFF,
        };
    const s = shrinkJson(cutStrings(body && body.data));
    return { data: s.value, ...(errors ? { errors } : {}), ...(s.truncated ? { truncated: true } : {}) };
}

/* ---------------- where used, live examples ---------------- */

/**
 * where_used: the active placements of a component the user can read (GET /usage: portal, page / panel / variant,
 * region, order, options trimmed). Older instances: the workspace's portal.mjs, searched for the id.
 * @param client the Forge client
 * @param o component, portal, limit and the workspace folder (fallback)
 * @returns the placements
 */
export async function whereUsed(
    client: ForgeClient,
    o: { component: string; portal?: string; limit?: number; dir?: string }
): Promise<Record<string, unknown>> {
    const info = await instanceInfo(client);
    if (hasFeature(info, 'catalog'))
        return client.get('/usage', { component: o.component, portal: o.portal, limit: clamp(o.limit, 25, 50) });
    const note = fallbackNote('catalog', "there is no GET /usage, so only this workspace's portal.mjs was searched.");
    const dir = o.dir || '';
    const file = dir ? join(dir, 'portal.mjs') : '';
    if (!file || !existsSync(file))
        throw new ForgeError(
            404,
            'feature_missing',
            `${fallbackNote('catalog', 'where_used needs React Portal 1.74, or a portal workspace to search (no portal.mjs here).')} get_page shows one page's placements.`
        );
    let slug = '';
    try {
        const m = readManifest(dir);
        const inst: any = m ? Object.values(m.instances)[0] : null;
        slug = (inst && inst.portal && inst.portal.slug) || '';
    } catch {
        slug = '';
    }
    const id = String(o.component).replace(/^components:/, '');
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    const placements: Record<string, unknown>[] = [];
    let route: string | null = null;
    for (let i = 0; i < lines.length; i++) {
        const l = lines[i]!;
        const r = l.match(/^\s*route:\s*['"]([^'"]*)['"]/);
        if (r) route = r[1]!;
        if (l.includes(`'${id}'`) || l.includes(`"${id}"`) || l.includes('`' + id + '`'))
            placements.push({ portal: slug || null, page: route, line: i + 1, text: cut(l.trim(), 160) });
    }
    const limit = clamp(o.limit, 25, 50);
    return {
        component: id,
        total: placements.length,
        placements: placements.slice(0, limit),
        more: placements.length > limit,
        source: 'workspace',
        note,
    };
}

/** One placement as show_example lists it. */
interface ExamplePlacement {
    region: string;
    order: number;
    component: string;
    kind?: string;
    options: unknown;
    parent?: string;
    inactive?: true;
}

/**
 * show_example: an example page live, through the existing routes (GET /page, the catalog): its layout and options,
 * regions, every placement with its component and full options in order, and each component's one-line summary and
 * option keys. Pick it by pattern (its first example, or the one on `page`), or by portal and page.
 * @param client the Forge client
 * @param o pattern, portal, page and the workspace (workspace patterns, the catalog cache)
 * @returns the page as the agent should copy it
 */
export async function showExample(
    client: ForgeClient,
    o: { pattern?: string; portal?: string; page?: string; dir?: string }
): Promise<Record<string, unknown>> {
    let example: PatternExample | null = null;
    let others: PatternExample[] = [];
    let patternInfo: Record<string, unknown> | null = null;
    if (o.pattern) {
        const p = await getPattern(client, o.pattern, o.dir || '');
        if (!p)
            throw new ForgeError(
                404,
                'not_found',
                `No pattern "${o.pattern}"${hasFeature(await instanceInfo(client), 'patterns') ? '' : ' (this instance has no patterns collection: give portal and page instead)'}: find_pattern lists them`
            );
        patternInfo = { id: p.id, title: p.title, primitives: p.primitives, pitfalls: p.pitfalls.slice(0, 3) };
        const want = o.page ? String(o.page).replace(/^[^:]*:/, '') : '';
        example = p.examples.find((e) => !want || e.page === want) || null;
        if (!example)
            throw new ForgeError(
                404,
                'no_example',
                `Pattern ${p.id} has ${want ? `no example on "${o.page}"` : 'no example page'}${p.examples.length ? `: ${p.examples.map((e) => `${e.portal}:${e.page}`).join(', ')}` : ''}`
            );
        others = p.examples.filter((e) => e !== example);
    } else {
        const page = String(o.page || '');
        const [portal, route] = page.includes(':')
            ? [page.split(':')[0]!, page.split(':').slice(1).join(':')]
            : [o.portal || '', page];
        if (!portal || !route)
            throw new ForgeError(400, 'bad_input', 'Give a pattern, or a page as "portal:route" (or portal + page)');
        example = { portal, page: route };
    }
    const d: any = await client.get('/page', { ref: `${example.portal}:${example.page}` });
    const flat = (groups: any, withOptions: boolean): ExamplePlacement[] => {
        const out: ExamplePlacement[] = [];
        for (const [region, list] of Object.entries<any>(groups || {}))
            for (const pl of Array.isArray(list) ? list : [])
                out.push({
                    region: String(pl.region || region),
                    order: Number(pl.order) || 0,
                    component: String((pl.component && pl.component.uniqueId) || ''),
                    ...(pl.component && pl.component.kind ? { kind: String(pl.component.kind) } : {}),
                    options: withOptions ? (pl.options ?? {}) : undefined,
                    ...(pl.parentId ? { parent: String(pl.parentId) } : {}),
                    ...(pl.active === false ? { inactive: true as const } : {}),
                });
        return out.sort((a, b) => a.region.localeCompare(b.region) || a.order - b.order);
    };
    const placements = flat(d && d.placements, true);
    const chrome = flat(d && d.portalPlacements, false).map(({ options: _o, ...rest }) => rest);
    const ids = [...new Set(placements.map((p) => p.component).filter(Boolean))];
    if (d && d.layout && d.layout.uniqueId) ids.push(String(d.layout.uniqueId));
    const components: Record<string, unknown> = {};
    try {
        const cat = await loadCatalog(client, { dir: o.dir });
        for (const id of ids) {
            const e = cat.entries.find((x) => x.id === id);
            if (e)
                components[id] = {
                    kind: e.kind,
                    name: e.name,
                    ...(e.summary ? { summary: cut(e.summary, 160) } : {}),
                    optionKeys: e.keys,
                    use: useOf(e),
                };
        }
    } catch {
        // No catalog: the placements still say which components and options.
    }
    const page = (d && d.page) || {};
    return {
        ...(patternInfo ? { pattern: patternInfo } : {}),
        example: { ...example, url: `/x/312987/portal/site/${example.portal}/params/page-id/${example.page}` },
        page: {
            title: page.title || page.name || '',
            route: page.route || example.page,
            layout: (d && d.layout && d.layout.uniqueId) || null,
            layoutOptions: page.layoutOptions || {},
            contentWidth: page.contentWidth || null,
            ...(page.defaultPanelKey ? { defaultPanel: page.defaultPanelKey } : {}),
        },
        regions: ((d && d.layout && d.layout.regions) || []).map((r: any) => String(r.name || r)),
        placements,
        portalChrome: chrome,
        components,
        ...(others.length ? { otherExamples: others } : {}),
        next: `read_component_source <id> for a component's code, describe_component <id> for its options schema, where_used <id> for other pages that place it.`,
    };
}

/* ---------------- lookup_api: how to use it ---------------- */

/** Composition examples lookup_api keeps per entry. */
export const LOOKUP_USAGES = 3;

/**
 * The Studio Library's "how to use it" fields on lookup_api matches (React Portal 1.90+ manifests): a `sample` tree
 * becomes `use` (the import and JSX, as the Library prints it), `usages` (composition examples from seeded records)
 * keeps LOOKUP_USAGES, and `effects` (pure | context | read | ui | write) passes through. Older manifests have none
 * of these and pass unchanged.
 * @param res the /lookup answer
 * @returns the same answer, matches rewritten
 */
export function withUsage(res: any): any {
    if (!res || !Array.isArray(res.matches)) return res;
    return {
        ...res,
        matches: res.matches.map((m: any) => {
            if (!m || typeof m !== 'object') return m;
            const out: any = { ...m };
            if (m.sample && isSampleNode(m.sample)) {
                const own = String(m.id || '').split('#')[0] || '';
                out.use = sampleCode(m.sample, own);
                delete out.sample;
            }
            if (Array.isArray(m.usages)) out.usages = m.usages.slice(0, LOOKUP_USAGES);
            return out;
        }),
    };
}

/* ---------------- lookup_api fallback ---------------- */

const COMPONENT_SYMBOL = /^(?:components:|utilities:)?([a-z][a-z0-9_-]*\/[a-z][a-z0-9-]*)(?:#.*)?$/;

/**
 * lookup_api with a fallback for components the API manifest doesn't describe (other apps' components, such as
 * x_acme_hr/greeting): their exports and option keys from describe_component (GET /component).
 * @param client the Forge client
 * @param symbol the symbol
 * @returns the manifest's answer, or the component's metadata as a match (marked)
 */
export async function lookupApi(client: ForgeClient, symbol: string): Promise<Record<string, unknown>> {
    let first: any = null;
    let error: unknown = null;
    try {
        first = await client.get('/lookup', { symbol });
        if (first && Array.isArray(first.matches) && first.matches.length) return withUsage(first);
    } catch (e) {
        error = e;
    }
    const m = String(symbol || '').match(COMPONENT_SYMBOL);
    if (!m) {
        if (error) throw error;
        return first;
    }
    let c: any;
    try {
        c = await client.get('/component', { ref: m[1] });
    } catch {
        if (error) throw error;
        return first;
    }
    const props = c && c.optionsSchema && c.optionsSchema.properties ? Object.keys(c.optionsSchema.properties) : [];
    const kind = String((c && c.kind) || '');
    return {
        symbol,
        source: 'describe_component',
        note: 'Not in the API manifest (another app’s component, or one without a manifest entry): exports and options from the component record. read_component_source shows its code.',
        matches: [
            {
                id: `${kind === 'utility' ? 'utilities' : 'components'}:${c.uniqueId || m[1]}`,
                kind: kind || 'component',
                name: c.name || m[1],
                summary: cut(c.description, 300),
                exports: c.exports ?? null,
                optionKeys: props,
                ...(c.regions ? { regions: c.regions } : {}),
            },
        ],
    };
}
