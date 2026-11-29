import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { ForgeClient } from './client.ts';
import { dataQuery } from './discover/data.ts';
import { hasFeature, instanceInfo } from './discover/instance.ts';
import { loadInstancePatterns, workspacePatterns } from './discover/patterns.ts';
import { hasReadPrivilege, scopeIdOf, tableAccess } from './discover/schema.ts';
import { instanceKey, readManifest } from './workspace/manifest.ts';
import {
    checkPlan,
    isScopeFenceError,
    parsePlan,
    queryKey,
    type ParsedPlan,
    type PlanProblem,
    type QueryCheck,
} from './plans.ts';
import { outOfPlanProblems } from './plans-components.ts';
import { evidenceExists } from './compare/evidence.ts';

/**
 * The plan checks with their inputs gathered (.plans/forge-portal-builder.md §6.5): the pattern ids find_pattern knows
 * (the instance's patterns collection plus the workspace's patterns/), the reference ids in references/index.json and,
 * for `rpf plan check` and the MCP's `plan_check_file`, every encoded query run through data_query (read-only, as the
 * signed-in user). Forge uses `planContext` for the first two and its chat's own data_query calls for the third.
 */

/** What the checks know beyond the file: pattern and reference ids. */
export interface PlanContextFacts {
    /** null when the instance's patterns couldn't be read (no client, an older instance, the instance down). */
    patternIds: string[] | null;
    referenceIds: string[];
    /** Why pattern ids are unknown ('' when they are known). */
    patternsNote: string;
}

/**
 * The reference ids in `references/index.json` (`{ refs: [{ id }] }`, .plans/forge-portal-builder.md §7.1); [] when
 * the file is missing or unreadable.
 * @param dir the workspace folder
 */
export function referenceIds(dir: string): string[] {
    const f = join(dir || '.', 'references', 'index.json');
    if (!existsSync(f)) return [];
    try {
        const j = JSON.parse(readFileSync(f, 'utf8'));
        const refs = Array.isArray(j?.refs) ? j.refs : Array.isArray(j) ? j : [];
        return refs.map((r: any) => String(r?.id || '')).filter(Boolean);
    } catch {
        return [];
    }
}

/**
 * Pattern and reference ids for a workspace. Pattern ids come from the instance's collection (cached the way
 * find_pattern caches it) plus the workspace's patterns/; without the instance's they are unknown (null), because the
 * workspace's alone would flag every instance pattern as unknown.
 * @param dir the workspace folder
 * @param client the instance's client (null offline)
 */
export async function planContext(dir: string, client: ForgeClient | null): Promise<PlanContextFacts> {
    const refs = referenceIds(dir);
    if (!client) return { patternIds: null, referenceIds: refs, patternsNote: 'no instance' };
    try {
        const info = await instanceInfo(client);
        if (!hasFeature(info, 'patterns'))
            return {
                patternIds: null,
                referenceIds: refs,
                patternsNote: info.error || 'the instance has no patterns collection (React Portal before 1.74)',
            };
        const remote = await loadInstancePatterns(client, { dir, info });
        const ids = new Set([...workspacePatterns(dir).map((p) => p.id), ...remote.patterns.map((p) => p.id)]);
        return { patternIds: [...ids].sort(), referenceIds: refs, patternsNote: '' };
    } catch (e) {
        return { patternIds: null, referenceIds: refs, patternsNote: String((e as Error)?.message || e) };
    }
}

/** React Portal's own scope: whose scripts run a workspace's server.js when the workspace names no app. */
const PORTAL_SCOPE = 'x_312987_portal';

/**
 * The app whose scope a workspace's on-load server.js runs in: the workspace manifest's app for this instance (else
 * its first instance's), else React Portal's own scope.
 * @param client the instance's client
 * @param dir the workspace folder ('' for none)
 * @returns the scope name and its sys_id ('' when it couldn't be resolved)
 */
export async function workspaceApp(client: ForgeClient, dir: string): Promise<{ scope: string; id: string }> {
    try {
        const m = dir ? readManifest(dir) : null;
        const inst = m ? m.instances[instanceKey(client.instance)] || Object.values(m.instances)[0] : null;
        if (inst && inst.app && inst.app.scope && inst.app.id) return { scope: inst.app.scope, id: inst.app.id };
    } catch {
        // An unreadable manifest: React Portal's scope below.
    }
    try {
        return { scope: PORTAL_SCOPE, id: await scopeIdOf(client, PORTAL_SCOPE) };
    } catch {
        return { scope: PORTAL_SCOPE, id: '' };
    }
}

/**
 * Why a table rpf can read may still refuse a server.js running in another app's scope ('' when nothing says so):
 * the table is accessible from its own scope only, its "Can read" for other scopes is off, or it has Caller
 * Restriction and the app holds no allowed read privilege (sys_db_object, sys_scope_privilege, read with the Table
 * API). Tables of the app's own scope never warn.
 * @param client the instance's client
 * @param table the table
 * @param app the reading app (workspaceApp)
 * @returns the note
 */
export async function scopeAccessNote(
    client: ForgeClient,
    table: string,
    app: { scope: string; id: string }
): Promise<string> {
    const a = await tableAccess(client, table);
    if (!a || a.scope === app.scope || (app.id && a.scopeId === app.id)) return '';
    const reasons: string[] = [];
    if (a.access === 'package_private') reasons.push(`it is accessible from ${a.scope} only`);
    else {
        if (!a.readAccess) reasons.push(`its "Can read" for other application scopes is off`);
        if (a.callerAccess === '2') {
            const allowed = app.id ? await hasReadPrivilege(client, app.id, table) : null;
            if (allowed !== true)
                reasons.push(
                    `it has Caller Restriction and ${app.scope} holds no allowed read privilege on it${allowed === null ? ' (sys_scope_privilege could not be read)' : ''}`
                );
        }
    }
    if (!reasons.length) return '';
    return `rpf reads ${table} (${a.scope}) as you through the Table API, but an on-load server.js running in ${app.scope} may be refused: ${reasons.join('; ')}. Read it from the client (useTableQuery) or give ${app.scope} a read privilege.`;
}

/** The platform's "Me" dynamic filter (sys_filter_option_dynamic, script gs.getUserID()). */
const DYNAMIC_ME = 'DYNAMIC90d1921e5f510100a9ad2572f2b477fe';

/**
 * A plan query data_query will run: `field=javascript:gs.getUserID()` (how plans write "my" filters, which
 * data_query refuses as a script) becomes the platform's equivalent "Me" dynamic filter, so the rest of the query
 * still gets checked. Any other `javascript:` stays (and is refused).
 * @param query the plan's encoded query
 * @returns the query to run
 */
export function checkableQuery(query: string): string {
    return String(query || '').replace(
        /([^!<>=])=\s*javascript:\s*gs\.(?:getUserID\(\)|getUser\(\)\.getID\(\))/g,
        (_m, before) => before + DYNAMIC_ME
    );
}

/**
 * Runs each distinct query of a plan through data_query (one row each; the count and invalidTerms are what matter),
 * and notes tables a server.js in the workspace's app may not read (scopeAccessNote).
 * @param client the instance's client
 * @param plan the parsed plan
 * @param dir the workspace folder (its app decides the scope notes; React Portal's scope without one)
 * @returns results by queryKey
 */
export async function runPlanQueries(
    client: ForgeClient,
    plan: ParsedPlan,
    dir = ''
): Promise<Map<string, QueryCheck>> {
    const out = new Map<string, QueryCheck>();
    const notes = new Map<string, Promise<string>>();
    let app: Promise<{ scope: string; id: string }> | null = null;
    const noteFor = (table: string) => {
        app = app || workspaceApp(client, dir);
        const a = app;
        if (!notes.has(table))
            notes.set(
                table,
                a.then((x) => scopeAccessNote(client, table, x)).catch(() => '')
            );
        return notes.get(table)!;
    };
    for (const q of plan.queries) {
        const key = queryKey(q.table, q.query);
        if (out.has(key)) continue;
        try {
            const r: any = await dataQuery(client, { table: q.table, query: checkableQuery(q.query), limit: 1 });
            const invalidTerms = Array.isArray(r?.invalidTerms)
                ? r.invalidTerms.map((t: any) => String(t && typeof t === 'object' ? t.term : t))
                : [];
            const scopeAccess = await noteFor(q.table);
            out.set(key, { invalidTerms, ...(scopeAccess ? { scopeAccess } : {}) });
        } catch (e) {
            const error = String((e as Error)?.message || e).split('\n')[0]!;
            // A cross-scope refusal says nothing about the query itself: the checks warn instead of failing.
            out.set(key, { invalidTerms: [], error, ...(isScopeFenceError(error) ? { fenced: true } : {}) });
        }
    }
    return out;
}

/** A plan check report (the CLI's --json and the MCP's result). */
export interface PlanCheckReport {
    path: string;
    title: string | null;
    /** No errors (warnings allowed): Approve would be enabled. */
    ok: boolean;
    errors: number;
    warnings: number;
    problems: PlanProblem[];
    phases: { id: string; title: string; items: number; done: number }[];
    counts: { pages: number; components: number; queries: number; parity: number };
    /** Why some checks couldn't run ('' when all did). */
    note: string;
}

/**
 * Checks a plan file the way Forge's Approve does, with data queries run live (`offline` skips them and the pattern
 * lookup; both become warnings).
 * @param file the plan (absolute, or relative to `dir`)
 * @param o the workspace folder, the client (null offline), offline
 * @returns the report
 * @throws when the file doesn't exist
 */
export async function checkPlanFile(
    file: string,
    o: { dir: string; client: ForgeClient | null; offline?: boolean }
): Promise<PlanCheckReport> {
    const abs = isAbsolute(file) ? file : resolve(o.dir || '.', file);
    if (!existsSync(abs)) throw new Error(`${file}: no such file`);
    const text = readFileSync(abs, 'utf8');
    const plan = parsePlan(text);
    const client = o.offline ? null : o.client;
    const facts = await planContext(o.dir, client);
    const queries = client ? await runPlanQueries(client, plan, o.dir || '') : null;
    const rel = relative(o.dir || '.', abs)
        .split(sep)
        .join('/');
    const problems = checkPlan(plan, {
        patternIds: facts.patternIds,
        referenceIds: facts.referenceIds,
        queries,
        querySource: 'live',
        evidenceExists: (ev) => evidenceExists(o.dir || '.', ev),
    });
    // Components the workspace gained outside this plan (and every other started plan), once it is under way.
    problems.push(...outOfPlanProblems(o.dir || '.', rel, plan));
    const errors = problems.filter((p) => p.severity === 'error').length;
    return {
        path: rel.startsWith('..') ? abs : rel,
        title: plan.title,
        ok: errors === 0,
        errors,
        warnings: problems.length - errors,
        problems,
        phases: plan.phases.map((p) => ({
            id: p.id,
            title: p.title,
            items: p.items.length,
            done: p.items.filter((i) => i.done).length,
        })),
        counts: {
            pages: plan.pages.length,
            components: plan.components.length,
            queries: plan.queries.length,
            parity: plan.parity.length,
        },
        note: [
            facts.patternIds ? '' : `pattern ids not verified (${facts.patternsNote})`,
            client ? '' : 'queries not run (offline)',
        ]
            .filter(Boolean)
            .join('; '),
    };
}
