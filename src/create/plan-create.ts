import { createHash } from 'node:crypto';
import type { ForgeClient } from '#src/client.ts';
import { appKind, appLabel, isGlobalKind, offerableSets, plannedDependency, type AppKind } from '#src/apps.ts';

/**
 * The create_portal dry run for a new portal (`rpf init`, Forge's new-project wizard, `rpf seed`), including the
 * case a brand-new application has no in-progress update set yet (B9 Run A: "A new set" never worked for a newly
 * installed app, because the dry run previewed the session switch against an existing set).
 *
 * The instance's plan hash covers what gets created and the target application, never the set, so any way of
 * planning in the right application gives the same hash:
 *
 * 1. `set`: an in-progress set of the app exists (the chosen one, else the default, else any): the dry run previews
 *    the switch with it. The hash is the instance's, exact.
 * 2. `current-app`: no set, but the app is the user's current application: the dry run runs in it without a set
 *    (the write route requires the app to be current). Exact too.
 * 3. `provisional`: neither. The dry run runs in the user's current application (no `app`), which plans the same
 *    records under another app's name. The plan the user reviews carries a local signature of its creates
 *    (`local:<sha>`) instead of the instance's hash; the create first makes the update set, plans again against
 *    it, and goes on only when the creates match the signature (confirmCreatePlan).
 *
 * Nothing here writes: the update set is created by the caller, after the user approved.
 */

/** The prefix of a plan hash that is a local signature of a provisional plan's creates. */
export const LOCAL_PLAN_PREFIX = 'local:';

/** An application as `GET /apps?list=authoring` lists it. */
export interface PlanApp {
    id: string;
    scope: string;
    name?: string;
    current?: boolean;
    /** The kind and display label (instances that resolve applications; apps.ts derives them otherwise). */
    kind?: AppKind;
    label?: string;
    reactPortal?: boolean;
}

/** What the dry run found. */
export interface CreatePlan {
    /** The instance's plan (summary, creates, warnings, hash), adjusted to name the target app and set. */
    plan: Record<string, any>;
    /** How it was planned (see the module comment). */
    via: 'set' | 'current-app' | 'provisional';
    /** What the create sends back: the instance's hash, or `local:<signature>` for a provisional plan. */
    planHash: string;
}

/**
 * A signature of a plan's creates: their tables and display names, sorted. Two dry runs that create the same records
 * agree on it whichever application they were planned in.
 * @param plan the instance's plan
 */
export function createsSignature(plan: Record<string, any> | null | undefined): string {
    const rows = (Array.isArray(plan?.creates) ? plan!.creates : [])
        .map((c: any) => `${String(c?.table || '')}|${String(c?.display || '')}`)
        .sort();
    return createHash('sha256').update(rows.join('\n')).digest('hex').slice(0, 16);
}

/**
 * Plans create_portal in the target application (see the module comment for the three ways).
 * @param client the profile's client
 * @param o the target app, its in-progress sets, the chosen set ('' for a new one), the new set's name, the apps list
 *          (to name the current app in a provisional plan) and the create_portal body (without dryRun / updateSet)
 * @returns the plan, how it was made and the hash the create sends
 * @throws when the instance refuses the dry run (a provisional dry run refused by the user's current application
 *         gets a message saying how to get past it)
 */
export async function dryRunCreatePortal(
    client: ForgeClient,
    o: {
        app: PlanApp;
        sets: { id: string; isDefault?: boolean; writable?: boolean }[];
        setRef: string;
        newSetName: string;
        apps?: PlanApp[];
        body: Record<string, unknown>;
    }
): Promise<CreatePlan> {
    // Global applications and plain Global never write into a Default set: only named sets preview the switch.
    const kind = appKind(o.app);
    const usable = offerableSets(o.sets, kind);
    const previewSet = o.setRef || (usable.find((s) => s.isDefault) || usable[0] || { id: '' }).id;
    const target = appLabel(o.app);
    const base: Record<string, unknown> = { ...o.body, dryRun: true };
    delete base.updateSet;
    const named = (plan: Record<string, any>) => {
        if (!o.setRef && Array.isArray(plan.warnings))
            plan.warnings = plan.warnings.map((w: string) =>
                /^Created in /.test(w) ? w.replace(/update set "[^"]*"/, `the new update set "${o.newSetName}"`) : w
            );
        return plan;
    };
    if (previewSet) {
        const dry: any = await client.post('/write/create_portal', {
            ...base,
            app: base.app || o.app.id,
            updateSet: previewSet,
        });
        const plan = withDependency(named(dry.plan || {}), dry);
        return { plan, via: 'set', planHash: String(plan.hash || '') };
    }
    // A Global kind current without a named set has Global Default current, which writes refuse: no current-app plan.
    if (o.app.current && !isGlobalKind(kind)) {
        const dry: any = await client.post('/write/create_portal', { ...base, app: base.app || o.app.id });
        const plan = withDependency(dry.plan || {}, dry);
        if (Array.isArray(plan.warnings))
            plan.warnings.unshift(
                `Created in ${target}, the new update set "${o.newSetName}". Your application picker is switched for this request only and restored at its end.`
            );
        return { plan, via: 'current-app', planHash: String(plan.hash || '') };
    }
    const noApp: Record<string, unknown> = { ...base };
    delete noApp.app;
    let dry: any;
    try {
        dry = await client.post('/write/create_portal', noApp);
    } catch (e) {
        const msg = String((e as Error)?.message || e);
        throw Object.assign(
            new Error(
                `${target} has no ${isGlobalKind(kind) ? 'named ' : ''}in-progress update set yet, and the portal can't be previewed in your current application (${msg.split('\n')[0]}). Switch your application picker to ${target} (or to any scoped application) and plan again, or create an in-progress update set in ${target} first.`
            ),
            { code: 'no_update_set' }
        );
    }
    const plan = dry.plan || {};
    // The dry run ran in the current application: name the target app instead, so the review shows where it lands.
    // Its dependency entry (if any) is the current app's, not the target's: dropped, the real plan reports it.
    delete plan.dependency;
    const cur = (o.apps || []).find((a) => a.current);
    if (cur && cur.name && typeof plan.summary === 'string') plan.summary = plan.summary.split(cur.name).join(target);
    plan.warnings = [
        `Created in ${target}, the new update set "${o.newSetName}". The update set is created first; the portal plan is then made again against it and the create stops if it differs from this one.`,
        ...(Array.isArray(plan.warnings) ? plan.warnings.filter((w: string) => !/^Created in /.test(w)) : []),
    ];
    const planHash = LOCAL_PLAN_PREFIX + createsSignature(plan);
    plan.hash = planHash;
    return { plan, via: 'provisional', planHash };
}

/**
 * A plan with the dependency on React Portal the instance planned (on the plan, or beside it in the response).
 * @param plan the instance's plan
 * @param res the whole dry-run response
 * @returns the plan, with `dependency` when one was planned
 */
function withDependency(plan: Record<string, any>, res: any): Record<string, any> {
    const dep = plannedDependency(plan) || plannedDependency(res);
    if (dep) plan.dependency = dep;
    return plan;
}

/**
 * The instance hash to create with. For an exact plan it is the approved hash; for a provisional one (`local:…`) the
 * dry run is made again against the update set that now exists, and its creates must match the approved signature.
 * @param client the profile's client
 * @param o the approved hash, the app, the update set the create uses and the create_portal body (without dryRun)
 * @returns the instance's plan hash
 * @throws `plan_changed` when the creates differ from what was reviewed
 */
export async function confirmCreatePlan(
    client: ForgeClient,
    o: { planHash: string; app: PlanApp; setRef: string; body: Record<string, unknown> }
): Promise<string> {
    if (!o.planHash.startsWith(LOCAL_PLAN_PREFIX)) return o.planHash;
    const dry: any = await client.post('/write/create_portal', {
        ...o.body,
        app: o.body.app || o.app.id,
        updateSet: o.setRef,
        dryRun: true,
    });
    const plan = dry.plan || {};
    if (LOCAL_PLAN_PREFIX + createsSignature(plan) !== o.planHash)
        throw Object.assign(
            new Error(
                'The portal plan changed since it was reviewed (planned again against the new update set): review it again; the update set exists now, pick it as an in-progress set'
            ),
            { code: 'plan_changed' }
        );
    return String(plan.hash || '');
}
