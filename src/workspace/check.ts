import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import type { ForgeClient } from '#src/client.ts';
import { formatFile, prettierNotice, roots } from './layout.ts';
import { readDepsIndex, refreshDeps, tscConfigFor, writeLocalTypes, type DepsResult } from './types.ts';
import { analyze, report, recordOfPath, type Analysis } from './status.ts';
import { checkComponents, dryRunPush } from './push.ts';
import { captureCoverage } from './capture.ts';
import {
    isPlanMarkdown,
    missingReference,
    parsePlan,
    phasesMentioning,
    PLANS_DIR,
    refusalErrors,
    type MissingReference,
} from '#src/plans.ts';
import { outOfPlanComponents, outOfPlanText } from '#src/plans-components.ts';

/**
 * workspace_check (.plans/forge-local-workspace.md §5): everything a push would run into, in one report, with
 * no instance writes.
 *
 *   status      the three-way analysis (conflicts, markers, local changes)
 *   local       Prettier on every changed file (the repo's .prettierrc.json), a small lint of component code
 *               (compiler reserved names, responsive display variants that lose to later widget sheets),
 *               optional tsc (the workspace's editor config, types.ts: tsconfig.json or the base config,
 *               with the host's runtime and kit types and the .forge/deps copies of imported records)
 *   instance    the push dry run with check: true, so the instance compiles every changed component with the
 *               new files (source-service check(), nothing saved) and validates every record (refs, regions,
 *               counters, scope). Its planHash can be pushed directly. When the push is refused (conflicts),
 *               the changed components are still compiled.
 *   updateSet   (updateSet: true) the update-set coverage of capture.ts
 *   missingRefs a refused dry run's records that point at records the request doesn't create, with the
 *               unfinished plan phases that mention each page (expected mid-build: plans.ts checkGate)
 *   warnings    what doesn't stop a push but needs a look: components created outside the plans in progress or
 *               completed (plans-components.ts, .plans/forge-portal-builder.md §3.6); never part of ok
 */

export interface CheckArgs {
    workspace: string;
    force?: boolean;
    removeFiles?: string[];
    tsc?: boolean;
    updateSet?: boolean;
}

const PRETTIER_EXT = /\.(tsx?|jsx?|mjs|cjs|css|json)$/;
const CODE_EXT = /\.(tsx?|jsx?)$/;

/* ---------------- Local checks ---------------- */

/** Text files that differ locally (local changes, conflicts, new files): what a push would send. */
function changedFiles(a: Analysis): string[] {
    const out = a.entries
        .filter((e) => !e.unit && e.l !== null && (e.state === 'local' || e.state === 'conflict'))
        .map((e) => e.id)
        .filter((p) => !p.startsWith('assets/'));
    if (a.entries.some((e) => e.unit && (e.state === 'local' || e.state === 'conflict'))) out.unshift('portal.mjs');
    return out;
}

async function prettierCheck(
    a: Analysis,
    files: string[]
): Promise<{ checked: number; unformatted: string[]; errors: string[] }> {
    const unformatted: string[] = [];
    const errors: string[] = [];
    let checked = 0;
    for (const p of files) {
        if (!PRETTIER_EXT.test(p)) continue;
        const text = readFileSync(join(a.dir, p), 'utf8');
        checked++;
        try {
            if ((await formatFile(p, text)) !== text) unformatted.push(p);
        } catch (e) {
            errors.push(`${p}: ${String((e as Error).message).split('\n')[0]}`);
        }
    }
    return { checked, unformatted, errors };
}

interface LintHit {
    file: string;
    line: number;
    rule: string;
    message: string;
}

const RESERVED =
    /\b(?:const|let|var|function|class)\s+(exports|module|require)\b|[({,]\s*(exports|module|require)\s*[,}:=)]/;
const DISPLAY_VARIANT =
    /(?:^|[\s"'`])((?:max-)?(?:sm|md|lg|xl|2xl):(?:block|flex|grid|hidden|inline|inline-block|inline-flex|contents|table))(?![!\w-])/;

/** Component code lint: rules the instance compiler can't see until it's too late (memory: compiler-reserved-names, widget-tailwind-cascade-bug). */
export function lintText(file: string, text: string): LintHit[] {
    const hits: LintHit[] = [];
    if (!CODE_EXT.test(file)) return hits;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
        const ln = lines[i];
        if (/^\s*(\/\/|\*)/.test(ln)) continue;
        const r = RESERVED.exec(ln);
        if (r)
            hits.push({
                file,
                line: i + 1,
                rule: 'reserved-name',
                message: `"${r[1] || r[2]}" as a local, parameter or prop shadows the compiled module object (Sucrase CJS): rename it`,
            });
        const d = DISPLAY_VARIANT.exec(ln);
        if (d)
            hits.push({
                file,
                line: i + 1,
                rule: 'display-variant',
                message: `${d[1]} can lose to a base display utility of a widget styled later on the page: use ${d[1]}! if it must win`,
            });
    }
    return hits;
}

function lint(a: Analysis, files: string[]): LintHit[] {
    const out: LintHit[] = [];
    for (const p of files)
        if (p.startsWith('components/')) out.push(...lintText(p, readFileSync(join(a.dir, p), 'utf8')));
    return out;
}

/** TypeScript's tsc.js, resolved from the workspace, then from this package ('' = not installed). */
function findTsc(dir: string): string {
    for (const from of [join(dir, 'x.js'), import.meta.url]) {
        try {
            return createRequire(from).resolve('typescript/lib/tsc.js');
        } catch {
            // not installed there
        }
    }
    return '';
}

/**
 * tsc --noEmit over the workspace's components (informational), with the same config the editor uses (types.ts):
 * the types under .forge/types are refreshed first, and the dependency copies are made once when the workspace has
 * none yet (every pull refreshes them). The root tsconfig.json is never written here: check is a report, its writes
 * stay under .forge/.
 * @param client the instance client (the first dependency copy)
 * @param a the analysis (the workspace folder)
 * @param files the changed files (their diagnostics are listed)
 * @returns the tsc summary, or why it was skipped
 */
export async function tscCheck(
    client: ForgeClient,
    a: Pick<Analysis, 'dir'>,
    files: string[]
): Promise<Record<string, unknown>> {
    const tscJs = roots.tsc || findTsc(a.dir);
    if (!tscJs || !existsSync(tscJs))
        return {
            skipped: tscJs
                ? `TypeScript not found at ${tscJs} (npm install in the repo root)`
                : 'TypeScript not found (install typescript in the workspace or next to the CLI)',
        };
    const local = writeLocalTypes(a.dir, { leaveRoot: true });
    let deps: DepsResult | undefined;
    if (!readDepsIndex(a.dir)) {
        try {
            deps = await refreshDeps(client, a.dir);
        } catch (e) {
            deps = { records: 0, files: 0, missing: [], failed: [], skipped: String((e as Error).message || e) };
        }
    }
    const config = tscConfigFor(a.dir);
    // From the workspace folder, so diagnostics name workspace-relative paths (components/@ns/key/main.tsx(3,7)).
    const r = spawnSync('node', [tscJs, '-p', config, '--pretty', 'false'], {
        cwd: a.dir,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true,
    });
    const lines = String(r.stdout || '')
        .split(/\r?\n/)
        .filter((l) => /error TS\d+/.test(l))
        .map((l) => l.split('\\').join('/'));
    const changed = new Set(files);
    const inChanged = lines.filter((l) => [...changed].some((f) => l.startsWith(f + '(')));
    return {
        config,
        errors: lines.length,
        inChangedFiles: inChanged.length,
        diagnostics: inChanged.slice(0, 50),
        deps: deps ? { records: deps.records, skipped: deps.skipped } : undefined,
        warnings: local.warnings.length ? local.warnings : undefined,
        note: 'Informational: the instance compile (Sucrase, no type check) is authoritative. Records outside the workspace are typed from their .forge/deps copies (rpf types refreshes them), or as any.',
    };
}

/* ---------------- Missing references ---------------- */

/** A missing reference with the plan phases that say they create it. */
interface MissingRefReport extends MissingReference {
    /** Unfinished phases of the workspace's plans that mention the page's route (pages only). */
    plannedIn?: { plan: string; phase: string }[];
}

/**
 * The records a refused dry run points at that the request doesn't create, each with the unfinished plan phases
 * (`.plans/*.md`) that mention the page's route: a menu item for a page a later phase builds is expected mid-build,
 * which the agent (and Forge's auto-continue) can tell from a real problem.
 * @param dir the workspace folder
 * @param errors the refusal's single errors
 */
function missingRefs(dir: string, errors: string[]): MissingRefReport[] {
    const refs = errors.map(missingReference).filter((r): r is MissingReference => !!r);
    if (!refs.length) return [];
    const plans: { path: string; plan: ReturnType<typeof parsePlan> }[] = [];
    try {
        for (const f of readdirSync(join(dir, PLANS_DIR))) {
            if (!/\.md$/i.test(f)) continue;
            const text = readFileSync(join(dir, PLANS_DIR, f), 'utf8');
            if (isPlanMarkdown(text)) plans.push({ path: `${PLANS_DIR}/${f}`, plan: parsePlan(text) });
        }
    } catch {
        // No .plans/ folder: nothing is planned.
    }
    return refs.map((r) => {
        if (!r.ref.startsWith('page:')) return r;
        const route = r.ref.slice('page:'.length);
        const plannedIn = plans.flatMap((p) =>
            phasesMentioning(p.plan, route).map((ph) => ({ plan: p.path, phase: ph.id }))
        );
        return plannedIn.length ? { ...r, plannedIn } : r;
    });
}

/* ---------------- The tool ---------------- */

/**
 * Runs workspace_check (see the module comment): local checks, the push dry run with compiles, optional update-set
 * coverage, the missing references and the out-of-plan warnings.
 * @param client the workspace's instance client
 * @param args the workspace and options
 * @returns the report (`ok` false when something would stop a push)
 */
export async function check(client: ForgeClient, args: CheckArgs): Promise<Record<string, unknown>> {
    const started = Date.now();
    const a = await analyze(args.workspace, client, { full: true });
    const rep: any = report(a);
    const files = changedFiles(a);

    const prettier = await prettierCheck(a, files);
    const lintHits = lint(a, files);
    const tsc = args.tsc ? await tscCheck(client, a, files) : undefined;

    // The push dry run with compile checks (saves .forge/last-plan.json: its planHash is pushable).
    let push: any;
    try {
        push = await dryRunPush(
            client,
            { workspace: a.dir, force: args.force, removeFiles: args.removeFiles },
            { analysis: a, check: true }
        );
    } catch (e) {
        push = { refused: true, reason: (e as Error).message, details: (e as any).details };
    }
    let compiles: unknown[] = [];
    const compileProblems: string[] = [];
    if (push.refused) {
        const c = await checkComponents(client, a);
        compiles = c.checks;
        compileProblems.push(...c.problems);
    } else for (const ch of push.chunks || []) compiles.push(...(ch.checks || []));
    const compileErrors = compiles.filter((c: any) => !c.ok);

    const updateSet = args.updateSet ? await captureCoverage(client, a) : undefined;

    const changedComponents = [
        ...new Set(files.filter((p) => p.startsWith('components/')).map((p) => recordOfPath(p).group)),
    ];
    const problems: string[] = [];
    if (rep.conflicts.length) problems.push(`${rep.conflicts.length} conflict(s)`);
    if (rep.markers.length) problems.push(`conflict markers in ${rep.markers.join(', ')}`);
    if (compileErrors.length) problems.push(`${compileErrors.length} component(s) don't compile`);
    if (prettier.unformatted.length) problems.push(`${prettier.unformatted.length} file(s) not Prettier-formatted`);
    if (prettier.errors.length) problems.push(`${prettier.errors.length} file(s) Prettier can't parse`);
    if (lintHits.some((h) => h.rule === 'reserved-name')) problems.push('compiler reserved names in component code');
    if (push.refused) problems.push(`push refused: ${push.reason}`);
    if (push.problems && push.problems.length) problems.push(...push.problems);
    if (updateSet && (updateSet as any).error) problems.push(String((updateSet as any).error));
    else if (updateSet && !(updateSet as any).ok)
        problems.push(`${(updateSet as any).counts.gaps} record(s) not captured in the update set`);

    // A refusal's single errors, and the ones that only point at records the request doesn't create yet.
    const refusal = push.refused && /^apply_workspace refused/.test(String(push.reason || ''));
    const pushErrors = refusal ? refusalErrors(String(push.reason), push.details) : [];
    const missing = missingRefs(a.dir, pushErrors);
    const planned = missing.filter((m) => m.plannedIn);
    const hints: string[] = [];
    if (missing.length)
        hints.push(
            `${missing.length} record(s) point at ${missing.length === 1 ? 'a record' : 'records'} the workspace doesn't have (${[...new Set(missing.map((m) => m.ref))].join(', ')}): ` +
                (planned.length === missing.length
                    ? 'each is a page an unfinished plan phase creates, so this is expected until that phase is built (the push stays refused until then).'
                    : 'create them, or take the records out (or set active: false) until their target exists.')
        );

    // Not a push problem, so not in ok: a component no started plan lists (§3.6, "New component not in the plan").
    const outOfPlan = outOfPlanComponents(a.dir);
    const warnings = [outOfPlanText(outOfPlan), await prettierNotice()].filter(Boolean);

    return {
        dir: a.dir,
        portal: a.inst.portal,
        ok: !problems.length,
        problems,
        warnings: warnings.length ? warnings : undefined,
        outOfPlan: outOfPlan.components.length ? outOfPlan : undefined,
        missingRefs: missing.length ? missing : undefined,
        hints: hints.length ? hints : undefined,
        status: {
            counts: rep.counts,
            conflicts: rep.conflicts.length ? rep.conflicts : undefined,
            markers: rep.markers.length ? rep.markers : undefined,
            hints: rep.hints.length ? rep.hints : undefined,
        },
        changed: { files: files.length, components: changedComponents },
        local: {
            prettier,
            lint: lintHits.length ? lintHits : undefined,
            tsc,
        },
        instance: {
            compiles,
            compileProblems: compileProblems.length ? compileProblems : undefined,
            push: push.refused
                ? {
                      refused: true,
                      reason: push.reason,
                      errors: pushErrors.length ? pushErrors : undefined,
                      conflicts: push.conflicts,
                  }
                : {
                      nothingToPush: push.nothingToPush,
                      planHash: push.planHash,
                      next: push.next,
                      chunks: (push.chunks || []).map((c: any) => ({ ...c, checks: undefined })),
                      kept: push.kept,
                      problems: push.problems,
                      overwrites: push.overwrites,
                      instanceChangesLeftAlone: push.instanceChangesLeftAlone,
                  },
        },
        updateSet,
        ms: Date.now() - started,
    };
}
