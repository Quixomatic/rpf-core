import type { ParsedPlan, PlanProblem } from './plans.ts';

/**
 * Path ownership for parallel agents (.plans/forge-portal-builder.md §8.3). The reference app gives each delegated
 * thread its own worktree; a React Portal workspace has one `rpf dev` server and one push base, so parallel agents
 * share the folder and split it by ownership instead (SalesWon's build brief):
 *
 * - a build sub-agent writes only inside its `owns` globs (normally `components/@<ns>/<key>/**`);
 * - `portal.mjs`, `themes/`, `forge.workspace.json` (the workspace manifest), `.plans/` and pushes belong to the
 *   parent: children propose page, placement and theme changes in their final report and the parent applies them;
 * - two running children never own the same path.
 *
 * Everything here is pure: Forge's file tools and Claude gate, the plan check (`rpf plan check`, the MCP's
 * `plan_check_file`) and the MCP instructions use the same rules and texts.
 */

/** The paths only the parent agent writes (globs over workspace-relative, forward-slash paths). */
export const PARENT_ONLY = ['portal.mjs', 'themes/**', 'forge.workspace.json', '.plans/**'];

/** The refusal a sub-agent's write outside its paths gets (the tool result; the agent reports it instead). */
export const OWNERSHIP_REFUSAL = 'owned by the parent; report it instead';

/**
 * The ownership rules as agents read them: Forge's sub-agent prompts and SubagentStart hook, and the MCP instructions
 * for Claude Code users who split work across their own sub-agents.
 */
export const OWNERSHIP_RULES = `Parallel agents share one workspace folder, split by ownership:
- A build sub-agent writes only inside the paths it owns (normally \`components/@<ns>/<key>/**\`, one component each).
- \`portal.mjs\`, \`themes/\`, \`forge.workspace.json\` and \`.plans/\` belong to the parent agent, and only the parent pushes. A sub-agent that needs a page, placement or theme change proposes it in its final report; the parent applies it.
- Two sub-agents never own the same path. A write outside your paths is refused: report it instead.
- A sub-agent ends with a final report: what it built, the files it changed, the checks it ran and what is left.`;

/**
 * Converts a glob (`**`, `*`, `?`, `{a,b}`) to a RegExp over workspace-relative forward-slash paths.
 * @param glob e.g. `components/@acme/card/**`
 * @returns an anchored RegExp
 */
export function ownershipGlob(glob: string): RegExp {
    let re = '';
    for (let i = 0; i < glob.length; i++) {
        const c = glob[i]!;
        if (c === '*') {
            if (glob[i + 1] === '*') {
                // `**/` matches zero or more folders; a trailing `**` matches everything below.
                const slash = glob[i + 2] === '/';
                re += slash ? '(?:.*/)?' : '.*';
                i += slash ? 2 : 1;
            } else re += '[^/]*';
        } else if (c === '?') re += '[^/]';
        else if (c === '{') {
            const end = glob.indexOf('}', i);
            if (end < 0) re += '\\{';
            else {
                re += `(?:${glob
                    .slice(i + 1, end)
                    .split(',')
                    .map(escapeRe)
                    .join('|')})`;
                i = end;
            }
        } else re += escapeRe(c);
    }
    return new RegExp(`^${re}$`);
}

/** Escapes a literal for a RegExp. */
function escapeRe(s: string): string {
    return s.replace(/[.+^${}()|[\]\\]/g, '\\$&');
}

/**
 * A glob normalized for comparison: forward slashes, no leading `./`, and a bare folder (`components/@a/card` or
 * `components/@a/card/`) widened to everything below it.
 * @param glob the glob as given
 */
export function normalizeOwns(glob: string): string {
    let g = String(glob || '')
        .trim()
        .replace(/\\/g, '/')
        .replace(/^\.\//, '');
    if (g.endsWith('/')) g += '**';
    else if (!/[*?{]/.test(g) && !/\.[A-Za-z0-9]+$/.test(g.split('/').pop() || '')) g += '/**';
    return g;
}

/** The part of a glob before its first wildcard (`components/@a/card/` for `components/@a/card/**`). */
function staticPrefix(glob: string): string {
    const i = glob.search(/[*?{]/);
    return i < 0 ? glob : glob.slice(0, i);
}

/**
 * Whether a workspace-relative path is the parent's alone.
 * @param rel the path (forward slashes)
 */
export function isParentOnly(rel: string): boolean {
    return PARENT_ONLY.some((g) => ownershipGlob(g).test(rel));
}

/**
 * Why a sub-agent may not write a path, or '' when it may: parent-only paths are refused for every sub-agent, and a
 * build sub-agent writes only inside its `owns`.
 * @param rel the workspace-relative path (forward slashes)
 * @param owns the sub-agent's globs (a research sub-agent has none and writes nothing)
 * @returns the refusal text ('' = allowed)
 */
export function ownershipRefusal(rel: string, owns: string[] | undefined): string {
    if (isParentOnly(rel)) return `${rel} is ${OWNERSHIP_REFUSAL}`;
    const globs = (owns || []).map(normalizeOwns);
    if (!globs.some((g) => ownershipGlob(g).test(rel)))
        return `${rel} is outside your paths (${globs.join(', ') || 'none: research sub-agents write nothing'}): ${OWNERSHIP_REFUSAL}`;
    return '';
}

/**
 * Checks a sub-agent's `owns` before it starts: relative globs that stay inside the workspace, narrower than the
 * whole folder, and never covering a parent-only path.
 * @param owns the globs
 * @returns the problem ('' = fine)
 */
export function ownsProblem(owns: string[]): string {
    if (!owns.length) return 'A build sub-agent needs `owns`: the paths it may write (e.g. components/@ns/key/**).';
    for (const raw of owns) {
        const g = normalizeOwns(raw);
        if (!g || g.startsWith('/') || /^[A-Za-z]:/.test(g) || g.split('/').includes('..'))
            return `${raw}: owned paths are relative to the workspace and stay inside it.`;
        if (!staticPrefix(g).includes('/'))
            return `${raw}: too broad; own a component folder (components/@ns/key/**) instead.`;
        const re = ownershipGlob(g);
        const probe = ['portal.mjs', 'themes/default.json', 'forge.workspace.json', '.plans/plan.md'].find((p) =>
            re.test(p)
        );
        if (probe || isParentOnly(staticPrefix(g)) || isParentOnly(`${staticPrefix(g)}x`))
            return `${raw}: covers ${probe || staticPrefix(g)}, which belongs to the parent.`;
    }
    return '';
}

/**
 * Whether two sets of globs can match the same path (conservative: one static prefix contains the other's).
 * @param a one sub-agent's globs
 * @param b another's
 * @returns the first overlapping pair as text, or '' when they are disjoint
 */
export function ownsOverlap(a: string[], b: string[]): string {
    for (const x of a.map(normalizeOwns))
        for (const y of b.map(normalizeOwns)) {
            // A path both could match starts with both static prefixes, so one prefix contains the other.
            const px = staticPrefix(x);
            const py = staticPrefix(y);
            if (px.startsWith(py) || py.startsWith(px)) return `${x} and ${y}`;
        }
    return '';
}

/**
 * Whether a plan's owner names the parent (or nobody): those items aren't sub-agent work.
 * @param owner the `(owner: …)` text
 */
export function ownerIsParent(owner: string | undefined): boolean {
    return (
        !owner || /^(parent|main|main agent|me|you|lead|coordinator|self|parent chat|orchestrator)$/i.test(owner.trim())
    );
}

/** Phrases in a phase item that name parent-only work. */
const PARENT_WORK = /portal\.mjs|\bthemes?\/|\btheme\b|forge\.workspace\.json|\.plans\/|\bpush(es|ed|ing)?\b/i;

/** A component id in a phase item (`@acme/card`). */
const COMPONENT_REF = /@[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+/g;

/**
 * The plan check's ownership rules (warnings): a sub-agent owner on an item that names parent-only work (portal.mjs,
 * themes, the manifest, plans, pushes), and one component given to two different sub-agent owners.
 * @param plan the parsed plan
 * @returns the problems found
 */
export function checkPlanOwnership(plan: ParsedPlan): PlanProblem[] {
    const out: PlanProblem[] = [];
    const owners = new Map<string, { owners: Set<string>; line: number }>();
    for (const ph of plan.phases)
        for (const it of ph.items) {
            if (ownerIsParent(it.owner)) continue;
            const text = it.text.replace(/\(owner:[^)]*\)/i, '');
            if (PARENT_WORK.test(text))
                out.push({
                    severity: 'warning',
                    code: 'owner_parent_only',
                    section: 'Phases',
                    line: it.line,
                    message: `${it.id}: portal.mjs, themes, forge.workspace.json, .plans/ and pushes belong to the parent agent, not ${it.owner}. Give this item to the parent (owner: parent), or have ${it.owner} propose it in its report.`,
                });
            for (const id of text.match(COMPONENT_REF) || []) {
                const e = owners.get(id) || { owners: new Set<string>(), line: it.line };
                e.owners.add(it.owner!.trim().toLowerCase());
                owners.set(id, e);
            }
        }
    for (const [id, e] of owners)
        if (e.owners.size > 1)
            out.push({
                severity: 'warning',
                code: 'owner_overlap',
                section: 'Phases',
                line: e.line,
                message: `${id} is given to ${[...e.owners].join(' and ')}: two sub-agents never own the same component.`,
            });
    return out;
}
