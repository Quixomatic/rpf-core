import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import {
    PLANS_DIR,
    ParityError,
    isPlanMarkdown,
    parityGate,
    parityStatus,
    parsePlan,
    recordParityCheck,
    type ParityStatus,
    type PlanParityItem,
} from './plans.ts';
import { evidenceExists, readEvidence } from './compare/evidence.ts';

/**
 * plan_check (.plans/forge-portal-builder.md §9.4): records a parity checklist result in the plan file itself, the
 * same way for the MCP (Claude Code, Forge's agents on both connection kinds), the CLI (`rpf plan item`) and Forge's
 * Compare tab ("Mark passed / failed"). The plan file stays the one source of truth: the item's box is ticked and a
 * `> check:` line under it holds the status, the evidence and the note, which is a progress-only edit (§6.6) and so
 * never counts as a change since approval.
 *
 * The evidence rule: a look or content item can only pass with evidence (a ref_compare id, a kept screenshot id, or an
 * image in the workspace) that exists: what a page looks like and what it says both show on a screenshot. Behavior
 * items may pass on the note (they are checked with dev_act, which leaves no image).
 */

/** What plan_check takes. */
export interface PlanItemInput {
    /** The parity item id (C1). */
    item: string;
    status: 'pass' | 'fail' | 'n/a';
    /** A compare id (cmp-…), a kept screenshot id (shot-…) or an image path in the workspace. */
    evidence?: string;
    note: string;
    /** The plan file (default: the newest plan in .plans/ that has the item). */
    plan?: string;
}

/** What plan_check returns. */
export interface PlanItemResult {
    path: string;
    item: string;
    kind: PlanParityItem['kind'];
    status: PlanItemInput['status'];
    evidence: string;
    note: string;
    /** The phase the item gates and what still blocks that phase after this result. */
    gate: { phase: string; blocking: { id: string; status: ParityStatus }[] };
    warnings: string[];
}

/**
 * The plan files of a workspace with the marker, newest first.
 * @param dir the workspace folder
 */
export function planFiles(dir: string): string[] {
    const root = join(dir, PLANS_DIR);
    if (!existsSync(root)) return [];
    return readdirSync(root)
        .filter((n) => n.toLowerCase().endsWith('.md'))
        .map((n) => ({ rel: `${PLANS_DIR}/${n}`, at: statSync(join(root, n)).mtimeMs }))
        .filter((f) => {
            try {
                return isPlanMarkdown(readFileSync(join(dir, f.rel), 'utf8'));
            } catch {
                return false;
            }
        })
        .sort((a, b) => b.at - a.at)
        .map((f) => f.rel);
}

/**
 * The plan file an item is in: the given path, else the newest plan in .plans/ whose parity checklist has the item.
 * @throws ParityError no_plan
 */
function findPlan(dir: string, item: string, plan?: string): string {
    if (plan) {
        const abs = isAbsolute(plan) ? plan : resolve(dir, plan);
        if (!existsSync(abs)) throw new ParityError('no_plan', `${plan}: no such file`);
        return abs;
    }
    for (const rel of planFiles(dir)) {
        const p = parsePlan(readFileSync(join(dir, rel), 'utf8'));
        if (p.parity.some((x) => x.id === item)) return join(dir, rel);
    }
    throw new ParityError('no_plan', `No plan in ${PLANS_DIR}/ has a parity item ${item} (pass plan: the plan's path)`);
}

/**
 * Records a parity result (see the module comment).
 * @param dir the workspace folder
 * @param input the item, status, evidence, note and optionally the plan
 * @returns where it was recorded and what the item's phase still waits on
 * @throws ParityError for a missing plan or item, a look item passed without evidence, evidence that doesn't exist
 */
export function checkPlanItem(dir: string, input: PlanItemInput): PlanItemResult {
    const status = String(input.status || '').toLowerCase() as PlanItemInput['status'];
    if (!['pass', 'fail', 'n/a'].includes(status)) throw new ParityError('bad_status', 'status is pass, fail or n/a');
    const note = String(input.note || '').trim();
    if (!note) throw new ParityError('bad_status', 'note is required: say what you compared and what you saw');
    const abs = findPlan(dir, input.item, input.plan);
    const text = readFileSync(abs, 'utf8');
    const before = parsePlan(text);
    const item = before.parity.find((p) => p.id === input.item);
    if (!item) throw new ParityError('no_item', `The parity checklist has no item ${input.item}`);
    const evidence = String(input.evidence || '').trim();
    const warnings: string[] = [];
    if (status === 'pass' && item.kind !== 'behavior' && !evidence)
        throw new ParityError(
            'evidence_required',
            `${item.id} is a ${item.kind} item: pass needs evidence (a ref_compare id like cmp-…, a dev_screenshot kept with keep: true, or an image path)`
        );
    if (evidence) {
        if (!evidenceExists(dir, evidence))
            throw new ParityError(
                'evidence_missing',
                `No evidence ${evidence} in this workspace (.forge/compare/ or an image file)`
            );
        const ev: any = readEvidence(dir, evidence);
        if (ev?.kind === 'compare' && item.ref && ev.ref !== item.ref)
            warnings.push(`${evidence} compared reference "${ev.ref}", but ${item.id} names "${item.ref}".`);
        if (ev?.kind === 'compare' && item.width && ev.width !== item.width)
            warnings.push(`${evidence} was taken at ${ev.width}px; ${item.id} is checked at ${item.width}px.`);
    }
    const next = recordParityCheck(text, item.id, {
        status,
        evidence,
        note,
        at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    });
    writeFileSync(abs, next);
    const after = parsePlan(next);
    const updated = after.parity.find((p) => p.id === item.id)!;
    if (parityStatus(updated) === 'unverified')
        warnings.push(`${item.id} reads as unverified: a ${item.kind} item needs evidence to count.`);
    const last = after.phases[after.phases.length - 1]?.id || '';
    const phase = updated.phase || last;
    const rel = relative(dir, abs).split(sep).join('/');
    return {
        path: rel.startsWith('..') ? abs : rel,
        item: item.id,
        kind: item.kind,
        status,
        evidence,
        note,
        gate: { phase, blocking: parityGate(after, phase).blocking },
        warnings,
    };
}
