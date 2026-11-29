#!/usr/bin/env bun
/**
 * data_query / data_sample / data_table_api on the platform Table API, against a fake instance (no network):
 *   - the request is now-sdk query's (parameters, Link-header paging), nextOffsetOf parses the Link header;
 *   - every term's field is checked against sys_dictionary (the table and its parents, dot-walks, ref_ hops):
 *     unknown ones land in invalidTerms and leave appliedQuery; javascript: is refused; orderBy is appended;
 *   - default columns (sys_id, the display field, the common ones), sensitive and journal fields left out, rows
 *     capped, the sample policy (counts and field presence only when off);
 *   - X-Total-Count is approximate when the page comes back short; fields missing from every row are hidden;
 *   - a 401 / 403 from the Table API falls back to the Forge API's /data/query (source: forge-api);
 *     data_table_api doesn't fall back; without the dictionary the Forge API's describe supplies the fields;
 *   - the plan checker: invalid terms by name, `=javascript:gs.getUserID()` run as the "Me" dynamic filter, and the
 *     query_scope_access warning for a caller-restricted table without a read privilege.
 *
 *   bun run test/table-api.ts
 */
import { nextOffsetOf } from '../src/client.ts';
import { ForgeError } from '../src/errors.ts';
import { dataQuery, dataTableApi } from '../src/discover/data.ts';
import { checkableQuery, runPlanQueries, scopeAccessNote } from '../src/plans-check.ts';
import { checkPlan, parsePlan, PLAN_MARKER, queryKey } from '../src/plans.ts';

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

/* ---------------- the fake instance ---------------- */

/** sys_db_object: parent, scope, caller access. */
const TABLES: Record<string, { parent?: string; scope?: string; scopeId?: string; caller?: string; access?: string }> =
    {
        task: {},
        incident: { parent: 'task' },
        sys_user: {},
        cmn_department: {},
        sn_hr_core_case: { parent: 'task', scope: 'sn_hr_core', scopeId: 'hr-scope', caller: '2', access: 'public' },
        kb_knowledge: {},
    };

/** sys_dictionary rows: table → field → [type, reference, attributes, display]. */
const DICT: Record<string, Record<string, [string, string?, string?, boolean?]>> = {
    task: {
        sys_id: ['GUID'],
        number: ['string', '', '', true],
        short_description: ['string'],
        state: ['integer'],
        active: ['boolean'],
        sys_updated_on: ['glide_date_time'],
        opened_for: ['reference', 'sys_user'],
        work_notes: ['journal_input'],
    },
    incident: {
        caller_id: ['reference', 'sys_user'],
        secret: ['password2'],
        u_masked: ['string', '', 'encrypted=true'],
    },
    sys_user: { sys_id: ['GUID'], name: ['string', '', '', true], department: ['reference', 'cmn_department'] },
    cmn_department: { sys_id: ['GUID'], name: ['string', '', '', true] },
    sn_hr_core_case: { hr_service: ['reference', 'sn_hr_core_service'] },
    kb_knowledge: { sys_id: ['GUID'], number: ['string', '', '', true], workflow_state: ['string'] },
};

interface FakeOptions {
    /** Rows the data table returns (before the limit). */
    rows?: Record<string, unknown>[];
    /** X-Total-Count. */
    total?: number | null;
    /** Status the data table read answers with (403: refused). */
    dataStatus?: number;
    /** sys_dictionary refused (the user can't read metadata). */
    noDictionary?: boolean;
    /** The record sample policy. */
    samples?: boolean;
    /** Allowed read privileges: `scopeId|table`. */
    privileges?: string[];
}

/**
 * A ForgeClient stand-in: Table API reads of the metadata tables and one data table, the Forge API's /status,
 * /table and /data/query.
 * @param o the fake's answers
 * @returns the client and the calls it saw
 */
function fakeClient(o: FakeOptions = {}) {
    const calls: { table: string; o: any }[] = [];
    const routeCalls: { path: string; q: any }[] = [];
    const client: any = {
        instance: 'https://fake.service-now.com',
        async get(path: string, q: any) {
            routeCalls.push({ path, q });
            if (path === '/status')
                return { features: ['data-discovery'], recordSamples: { enabled: o.samples !== false } };
            if (path === '/table') {
                const fields: any[] = [];
                for (const t of [q.name, TABLES[q.name]?.parent].filter(Boolean))
                    for (const [name, d] of Object.entries(DICT[t] || {}))
                        fields.push({ name, type: d[0], ...(d[1] ? { reference: d[1] } : {}) });
                return { table: q.name, fields, extends: TABLES[q.name]?.parent ? [TABLES[q.name]!.parent] : [] };
            }
            if (path === '/data/query') return { table: q.table, count: 3, rows: [{ number: 'R1' }], invalidTerms: [] };
            throw new ForgeError(404, 'nope', path);
        },
        async tableApiQuery(table: string, q: any) {
            calls.push({ table, o: q });
            const query = String(q.query || '');
            if (table === 'sys_db_object') {
                const name = (query.match(/^name=([a-z0-9_]+)/) || [])[1] || '';
                const t = TABLES[name];
                if (!t) return { rows: [], total: 0, nextOffset: null };
                const row: Record<string, string> = {
                    name,
                    sys_scope: t.scopeId || 'global',
                    'sys_scope.scope': t.scope || 'global',
                    caller_access: t.caller || '',
                    access: t.access || '',
                    read_access: 'true',
                };
                let path = 'super_class';
                let cur = t.parent;
                for (let i = 0; i < 6; i++, path += '.super_class') {
                    row[path + '.name'] = cur || '';
                    cur = cur ? TABLES[cur]?.parent : undefined;
                }
                return { rows: [row], total: 1, nextOffset: null };
            }
            if (table === 'sys_dictionary') {
                if (o.noDictionary) throw new ForgeError(403, 'http_403', 'Table API request failed: HTTP 403');
                const names = ((query.match(/^nameIN([^^]+)/) || [])[1] || '').split(',');
                const rows: any[] = [];
                for (const n of names)
                    for (const [element, d] of Object.entries(DICT[n] || {}))
                        rows.push({
                            name: n,
                            element,
                            internal_type: d[0],
                            reference: d[1] || '',
                            attributes: d[2] || '',
                            display: d[3] ? 'true' : 'false',
                        });
                return { rows, total: rows.length, nextOffset: null };
            }
            if (table === 'sys_scope_privilege') {
                const m = query.match(/^source_scope=([^^]+)\^target_name=([^^]+)/);
                const hit = m && (o.privileges || []).includes(`${m[1]}|${m[2]}`);
                return { rows: hit ? [{ sys_id: 'p1' }] : [], total: hit ? 1 : 0, nextOffset: null };
            }
            if (table === 'sys_scope') return { rows: [{ sys_id: 'rp-scope' }], total: 1, nextOffset: null };
            if (o.dataStatus) throw new ForgeError(o.dataStatus, `http_${o.dataStatus}`, `HTTP ${o.dataStatus}`);
            const rows = (o.rows || []).slice(0, q.limit);
            const picked = rows.map((r) => {
                const out: Record<string, unknown> = {};
                for (const f of q.fields || Object.keys(r)) if (f in r) out[f] = r[f];
                return out;
            });
            const total = o.total === undefined ? (o.rows || []).length : o.total;
            return { rows: picked, total, nextOffset: total && q.limit < total ? q.offset + q.limit : null };
        },
    };
    return { client, calls, routeCalls };
}

/** The data-table read among the calls. */
const dataCall = (calls: { table: string; o: any }[], table: string) => calls.find((c) => c.table === table);

/* ---------------- Link header ---------------- */

ok(
    'nextOffsetOf: the next link',
    nextOffsetOf(
        '<https://x/api/now/table/incident?sysparm_offset=0&sysparm_limit=10>;rel="first",<https://x/api/now/table/incident?sysparm_offset=10&sysparm_limit=10>;rel="next"'
    ) === 10
);
ok('nextOffsetOf: no next link', nextOffsetOf('<https://x?sysparm_offset=0>;rel="first"') === null);
ok('nextOffsetOf: no header', nextOffsetOf(null) === null);

/* ---------------- term checks ---------------- */

{
    const rows = [
        { sys_id: 'a', number: 'INC1', short_description: 'x'.repeat(300), state: '1', active: 'true' },
        { sys_id: 'b', number: 'INC2', short_description: 'two', state: '2', active: 'true' },
    ];
    const { client, calls } = fakeClient({ rows, total: 2 });
    const r: any = await dataQuery(client, {
        table: 'incident',
        query: 'active=true^bogus=1^ORcaller_id.department.name=Sales^caller_id.nope=2^ref_sn_hr_core_case.hr_service=x',
        orderBy: '-number',
    });
    ok(
        'invalid terms: unknown field, unknown dot-walk hop, ref_ to a table that does not extend incident',
        r.invalidTerms.map((t: any) => t.term).join('|') ===
            'bogus=1|caller_id.nope=2|ref_sn_hr_core_case.hr_service=x',
        r.invalidTerms
    );
    ok(
        'invalid terms: the reason names the table',
        /nope isn't a field of sys_user/.test(r.invalidTerms[1].reason),
        r.invalidTerms
    );
    ok(
        'appliedQuery drops them, keeps the dot-walk, and appends orderBy',
        r.appliedQuery === 'active=true^caller_id.department.name=Sales^ORDERBYDESCnumber',
        r.appliedQuery
    );
    ok('source table-api, validated', r.source === 'table-api' && r.validated === true, r);
    const c = dataCall(calls, 'incident')!;
    ok('the read runs the applied query', c.o.query === r.appliedQuery, c.o);
    ok('default limit 10, raw values', c.o.limit === 10 && c.o.displayValue === 'false', c.o);
    ok(
        'default columns: sys_id, the display field, then common fields',
        JSON.stringify(r.fields) ===
            JSON.stringify(['sys_id', 'number', 'short_description', 'state', 'active', 'sys_updated_on']),
        r.fields
    );
    ok('strings cut at 200', String(r.rows[0].short_description).length === 200, r.rows[0]);
    ok('a full page: count exact', r.count === 2 && !r.countApproximate, r);
    ok('the warning names the dropped conditions', /silently drops/.test(r.warning || ''), r.warning);
}

{
    const { client } = fakeClient({ rows: [] });
    const r: any = await dataQuery(client, { table: 'sn_hr_core_case', query: 'ref_sn_hr_core_case.hr_service=x' });
    ok('a ref_ hop naming the table itself is valid', r.invalidTerms.length === 0, r.invalidTerms);
    const t: any = await dataQuery(client, {
        table: 'task',
        query: 'ref_sn_hr_core_case.hr_service=x^ref_incident.nope=1',
    });
    ok(
        'ref_ hops from task: an extension field is valid, an unknown one is not',
        t.invalidTerms.length === 1 && t.invalidTerms[0].term === 'ref_incident.nope=1',
        t.invalidTerms
    );
}

{
    const { client } = fakeClient();
    let err: any = null;
    try {
        await dataQuery(client, { table: 'incident', query: 'caller_id=javascript:gs.getUserID()' });
    } catch (e) {
        err = e;
    }
    ok('javascript: is refused before anything is sent', err && err.code === 'query_refused', err && err.message);
}

/* ---------------- fields ---------------- */

{
    const rows = [{ sys_id: 'a', number: 'INC1', 'caller_id.name': 'Fred' }];
    const { client, calls } = fakeClient({ rows, total: 1 });
    const r: any = await dataQuery(client, {
        table: 'incident',
        fields: ['number', 'caller_id.name', 'secret', 'u_masked', 'work_notes', 'nope', 'Bad Name', 'state'],
    });
    const c = dataCall(calls, 'incident')!;
    ok(
        'sensitive fields never requested',
        r.sensitiveFields.join() === 'secret,u_masked' && !c.o.fields.includes('secret'),
        r
    );
    ok(
        'journal fields never requested',
        r.journalFields.join() === 'work_notes' && !c.o.fields.includes('work_notes'),
        r
    );
    ok('invalid fields reported', r.invalidFields.map((f: any) => f.term).join() === 'Bad Name,nope', r.invalidFields);
    ok(
        'the dot-walk column is read',
        c.o.fields.includes('caller_id.name') && r.rows[0]['caller_id.name'] === 'Fred',
        r
    );
    ok('a field missing from every row is hidden', (r.hiddenFields || []).join() === 'state', r.hiddenFields);
}

/* ---------------- counts, samples, paging ---------------- */

{
    const rows = [{ sys_id: 'a' }, { sys_id: 'b' }];
    const { client } = fakeClient({ rows, total: 50 });
    const r: any = await dataQuery(client, { table: 'incident', limit: 5 });
    ok(
        'a short page: the count is approximate',
        r.count === 50 && r.countApproximate === true && /before ACLs/.test(r.countNote),
        r
    );
}

{
    const rows = Array.from({ length: 30 }, (_, i) => ({ sys_id: String(i), number: 'N' + i }));
    const { client, calls } = fakeClient({ rows, total: 30 });
    const r: any = await dataQuery(client, { table: 'incident', limit: 50, offset: 20 });
    const c = dataCall(calls, 'incident')!;
    ok('limit capped at 20, offset passed', c.o.limit === 20 && c.o.offset === 20, c.o);
    const s: any = await dataQuery(client, { table: 'incident', limit: 9 }, true);
    const sc = calls.filter((x) => x.table === 'incident').pop()!;
    ok(
        'sample: at most 5 rows, display values',
        sc.o.limit === 5 && sc.o.displayValue === 'true' && s.sample === true,
        sc.o
    );
    ok('nextOffset from the page', s.nextOffset === 5, s.nextOffset);
}

{
    const rows = [{ sys_id: 'a', number: 'INC1', short_description: '' }];
    const { client } = fakeClient({ rows, total: 1, samples: false });
    const r: any = await dataQuery(client, { table: 'incident', fields: ['number', 'short_description'] });
    ok(
        'samples off: no rows, field presence only',
        Array.isArray(r.rows) && !r.rows.length && r.fieldPresence.number === 1 && !r.fieldPresence.short_description,
        r
    );
    ok('samples off: the note says why', /record_samples/.test(r.note), r.note);
}

/* ---------------- fallbacks ---------------- */

for (const status of [401, 403]) {
    const { client, routeCalls } = fakeClient({ dataStatus: status });
    const r: any = await dataQuery(client, { table: 'sn_hr_core_case', query: 'active=true', limit: 3 });
    const route = routeCalls.find((c) => c.path === '/data/query');
    ok(
        `Table API ${status}: the Forge API answers (source forge-api)`,
        r.source === 'forge-api' && route && route.q.limit === 3 && /refused/.test(r.tableApiError ? r.note : ''),
        r
    );
    let err: any = null;
    try {
        await dataTableApi(client, { table: 'sn_hr_core_case' });
    } catch (e) {
        err = e;
    }
    ok(`Table API ${status}: data_table_api does not fall back`, err && err.status === status, err && err.message);
}

{
    const { client } = fakeClient({ dataStatus: 400 });
    let err: any = null;
    try {
        await dataQuery(client, { table: 'incident' });
    } catch (e) {
        err = e;
    }
    ok('a 400 is not a reason to fall back', err && err.status === 400, err && err.message);
}

{
    const { client, routeCalls } = fakeClient({ rows: [{ sys_id: 'a' }], noDictionary: true });
    const r: any = await dataQuery(client, { table: 'incident', query: 'caller_id.name=Fred^nope=1' });
    ok(
        'no dictionary access: the Forge API describe supplies the fields',
        routeCalls.some((c) => c.path === '/table') && r.invalidTerms.map((t: any) => t.term).join() === 'nope=1',
        r
    );
}

/* ---------------- plan checks ---------------- */

ok(
    'checkableQuery: a "my" filter becomes the Me dynamic filter',
    checkableQuery('opened_for=javascript:gs.getUserID()^active=true') ===
        'opened_forDYNAMIC90d1921e5f510100a9ad2572f2b477fe^active=true'
);
ok(
    'checkableQuery: != and other scripts are left (and refused)',
    checkableQuery('opened_for!=javascript:gs.getUserID()') === 'opened_for!=javascript:gs.getUserID()' &&
        checkableQuery('x=javascript:new Foo()') === 'x=javascript:new Foo()'
);

{
    const { client } = fakeClient({ rows: [{ sys_id: 'a' }] });
    const restricted = await scopeAccessNote(client, 'sn_hr_core_case', { scope: 'x_acme_app', id: 'acme-scope' });
    ok(
        'scope note: caller restriction without a privilege',
        /Caller Restriction/.test(restricted) && /x_acme_app/.test(restricted),
        restricted
    );
    const own = await scopeAccessNote(client, 'sn_hr_core_case', { scope: 'sn_hr_core', id: 'hr-scope' });
    ok('scope note: the table’s own scope never warns', own === '', own);
    const global = await scopeAccessNote(client, 'kb_knowledge', { scope: 'x_acme_app', id: 'acme-scope' });
    ok('scope note: a global table without restrictions never warns', global === '', global);
    const { client: granted } = fakeClient({ privileges: ['acme-scope|sn_hr_core_case'] });
    const g = await scopeAccessNote(granted, 'sn_hr_core_case', { scope: 'x_acme_app', id: 'acme-scope' });
    ok('scope note: an allowed read privilege clears it', g === '', g);
}

{
    const plan = parsePlan(`${PLAN_MARKER}
# HR

## Data
| Table | Query | Roles |
|---|---|---|
| sn_hr_core_case | \`opened_for=javascript:gs.getUserID()^active=true\` | self |
| incident | \`active=true^bogus=1\` | itil |
| kb_knowledge | \`workflow_state=published\` | self |

## Phases
### Phase 1: All
- [ ] P1.1 Build (owner: parent)
`);
    const { client, calls } = fakeClient({ rows: [{ sys_id: 'a' }] });
    const q = await runPlanQueries(client, plan, '');
    const hr = q.get(queryKey('sn_hr_core_case', 'opened_for=javascript:gs.getUserID()^active=true'))!;
    ok(
        'plan queries: the "my" query runs as the Me dynamic filter',
        calls.some((c) => c.table === 'sn_hr_core_case' && /^opened_forDYNAMIC/.test(c.o.query)) && !hr.error,
        hr
    );
    ok(
        'plan queries: a caller-restricted table gets a scope note',
        /Caller Restriction/.test(hr.scopeAccess || ''),
        hr
    );
    const inc = q.get(queryKey('incident', 'active=true^bogus=1'))!;
    ok('plan queries: invalid terms by name', inc.invalidTerms.join() === 'bogus=1', inc);
    const problems = checkPlan(plan, { patternIds: [], referenceIds: [], queries: q, querySource: 'live' });
    ok(
        'checkPlan: query_scope_access is a warning',
        problems.some((p) => p.code === 'query_scope_access' && p.severity === 'warning'),
        problems
    );
    ok(
        'checkPlan: invalid terms quoted by name',
        problems.some((p) => p.code === 'query_invalid' && /`bogus=1`/.test(p.message)),
        problems
    );
    ok(
        'checkPlan: the global table has no scope warning',
        !problems.some((p) => p.code === 'query_scope_access' && /kb_knowledge/.test(p.message))
    );
}

console.log(failures ? `\n${failures} failure(s)` : '\nall passed');
if (failures) process.exit(1);
