import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { PLANS_DIR, isPlanMarkdown, parsePlan, type ParsedPlan, type PlanProblem } from './plans.ts';

/**
 * Components built outside the plan (.plans/forge-portal-builder.md §3.6, "During the build"): a component folder
 * created in the workspace (not in the base of the last pull) that no plan in progress or completed lists in its
 * Components table gets a warning. `rpf plan check`, the MCP's `plan_check_file`, workspace_check and Forge's plan card
 * all read it from here.
 *
 * Only node:fs and the pure plan parser: Forge's server imports this module directly, like plans.ts.
 */

/** How far a plan has got, from its checkboxes alone (the file is the one source every caller has). */
export type PlanProgress = 'draft' | 'in progress' | 'completed';

/** A plan of the workspace and how far it has got. */
export interface WorkspacePlan {
    /** `.plans/<file>.md`. */
    path: string;
    plan: ParsedPlan;
    progress: PlanProgress;
}

/** Components created in the workspace that the active plans don't list. */
export interface OutOfPlanReport {
    /** Component ids (`ns/key`) created here and named by no plan in progress or completed. */
    components: string[];
    /** The plans in progress or completed they were checked against. */
    plans: { path: string; progress: PlanProgress }[];
}

/**
 * How far a plan has got: draft while no phase item is ticked, completed when every item is, in progress between.
 * A plan without phase items reads as a draft (nothing tells that it started).
 * @param plan the parsed plan
 */
export function planProgress(plan: ParsedPlan): PlanProgress {
    const items = plan.phases.flatMap((p) => p.items);
    const done = items.filter((i) => i.done).length;
    if (!items.length || !done) return 'draft';
    return done === items.length ? 'completed' : 'in progress';
}

/**
 * The marker plans in the workspace's `.plans/`, each with its progress.
 * @param dir the workspace folder
 */
export function workspacePlans(dir: string): WorkspacePlan[] {
    const root = join(dir, PLANS_DIR);
    if (!existsSync(root)) return [];
    const out: WorkspacePlan[] = [];
    for (const f of readdirSync(root).sort()) {
        if (!/\.md$/i.test(f)) continue;
        try {
            const text = readFileSync(join(root, f), 'utf8');
            if (!isPlanMarkdown(text)) continue;
            const plan = parsePlan(text);
            out.push({ path: `${PLANS_DIR}/${f}`, plan, progress: planProgress(plan) });
        } catch {
            // An unreadable file isn't a plan.
        }
    }
    return out;
}

/**
 * The component ids (`ns/key`) with a folder under `<root>/components/@ns/key`.
 * @param root a workspace folder or its base copy
 */
function componentFolders(root: string): Set<string> {
    const out = new Set<string>();
    const base = join(root, 'components');
    if (!existsSync(base)) return out;
    for (const ns of readdirSync(base)) {
        if (!ns.startsWith('@')) continue;
        const nsDir = join(base, ns);
        if (!statSync(nsDir).isDirectory()) continue;
        for (const key of readdirSync(nsDir))
            if (statSync(join(nsDir, key)).isDirectory()) out.add(`${ns.slice(1)}/${key}`);
    }
    return out;
}

/**
 * Components created in this workspace: folders the base of the last pull (`.forge/base/`) doesn't have. Without a
 * base (never pulled) nothing can be told apart, so none count.
 * @param dir the workspace folder
 */
export function createdComponents(dir: string): string[] {
    const baseDir = join(dir, '.forge', 'base');
    if (!existsSync(baseDir)) return [];
    const base = componentFolders(baseDir);
    return [...componentFolders(dir)].filter((c) => !base.has(c)).sort();
}

/**
 * Whether a plan's Components table names a component: the full id, or the key alone (plans often write
 * `hr-greeting` or `@x_acme/hr-greeting` or `components/@x_acme/hr-greeting/`).
 * @param plan the parsed plan
 * @param uid the component id (`ns/key`)
 */
export function planListsComponent(plan: ParsedPlan, uid: string): boolean {
    const key = uid.split('/')[1] || uid;
    return plan.components.some((c) => {
        const id = c.id
            .replace(/^components\//, '')
            .replace(/^@/, '')
            .replace(/\/+$/, '')
            .replace(/^`|`$/g, '');
        return id === uid || id === key || id.endsWith(`/${key}`);
    });
}

/**
 * The components created in the workspace that no plan in progress or completed lists (none when there is no such
 * plan: a workspace without a started plan builds freely).
 * @param dir the workspace folder
 * @param plans the workspace's plans (default: read from .plans/)
 */
export function outOfPlanComponents(dir: string, plans: WorkspacePlan[] = workspacePlans(dir)): OutOfPlanReport {
    const active = plans.filter((p) => p.progress !== 'draft');
    if (!active.length) return { components: [], plans: [] };
    const components = createdComponents(dir).filter((uid) => !active.some((p) => planListsComponent(p.plan, uid)));
    return { components, plans: active.map((p) => ({ path: p.path, progress: p.progress })) };
}

/**
 * The plan-check warnings for one plan file: when it is in progress or completed, each component created in the
 * workspace that neither it nor another active plan lists (`component_not_in_plan`).
 * @param dir the workspace folder
 * @param path the plan's workspace-relative path (to tell it from the others)
 * @param plan the parsed plan
 */
export function outOfPlanProblems(dir: string, path: string, plan: ParsedPlan): PlanProblem[] {
    const progress = planProgress(plan);
    if (progress === 'draft') return [];
    const others = workspacePlans(dir).filter((p) => p.path !== path);
    const report = outOfPlanComponents(dir, [{ path, plan, progress }, ...others]);
    const head = plan.sections.find((s) => /^components\b/i.test(s.title));
    return report.components.map((uid) => ({
        severity: 'warning' as const,
        code: 'component_not_in_plan',
        section: 'Components',
        line: head ? head.line : 0,
        message: `New component not in the plan: ${uid} (the plan is ${progress}). Add it to the Components table with its kind, what it starts from and why no existing component covers it, or reuse an existing one.`,
    }));
}

/**
 * The same as a short line for workspace_check (one per run, '' when nothing is out of plan).
 * @param report the report
 */
export function outOfPlanText(report: OutOfPlanReport): string {
    if (!report.components.length) return '';
    const n = report.components.length;
    return `${n} new component${n === 1 ? '' : 's'} not in the plan (${report.components.join(', ')}; checked against ${report.plans.map((p) => `${p.path}, ${p.progress}`).join('; ')}): add ${n === 1 ? 'it' : 'them'} to the plan's Components table with a reason, or reuse existing components.`;
}
