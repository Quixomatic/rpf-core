import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { ForgeClient } from './client.ts';
import { dataQuery } from './discover/data.ts';
import { hasFeature, instanceInfo } from './discover/instance.ts';
import { loadInstancePatterns, workspacePatterns } from './discover/patterns.ts';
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

/**
 * Runs each distinct query of a plan through data_query (one row each; the count and invalidTerms are what matter).
 * @param client the instance's client
 * @param plan the parsed plan
 * @returns results by queryKey
 */
export async function runPlanQueries(client: ForgeClient, plan: ParsedPlan): Promise<Map<string, QueryCheck>> {
    const out = new Map<string, QueryCheck>();
    for (const q of plan.queries) {
        const key = queryKey(q.table, q.query);
        if (out.has(key)) continue;
        try {
            const r: any = await dataQuery(client, { table: q.table, query: q.query, limit: 1 });
            out.set(key, { invalidTerms: Array.isArray(r?.invalidTerms) ? r.invalidTerms.map(String) : [] });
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
    const queries = client ? await runPlanQueries(client, plan) : null;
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
