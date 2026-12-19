/**
 * The messages that start a plan's build: how they are written (implementPrompt) and how they are recognized
 * (parseBuildMessage). No imports, so a browser bundle can use it as well as the server.
 */

/**
 * Why a build message is sent:
 * - `first`: the user approved the plan and building starts;
 * - `again`: the user pressed Build on a plan that was approved before (after a pause, a stop or a failed turn);
 * - `continue`: the previous phase finished and the next one starts without the user.
 */
export type BuildKind = 'first' | 'again' | 'continue';

/** Each kind's first line: its words before "PHASE <n> OF" and "THIS PLAN". `first` is what older chats hold. */
const HEADS: Record<BuildKind, string> = {
    first: 'PLEASE IMPLEMENT',
    again: 'RESUME BUILDING',
    continue: 'CONTINUE WITH',
};

/** What each kind tells the agent about how the message came to be. */
const ORIGINS: Record<BuildKind, string> = {
    first: 'the user approved this plan.',
    again: 'the user approved this plan earlier and pressed Build again; go on from its open items.',
    continue: 'the phase before this one finished, so this was sent automatically; the user said nothing new.',
};

/** Said by every kind. */
const NO_PUSH =
    'A build message is never approval to push or publish: ask the user before each push or publish, even when the plan lists it.';

/** A build message's first line. */
const HEAD_RE = /^(PLEASE IMPLEMENT|RESUME BUILDING|CONTINUE WITH) (?:PHASE (\S+) OF )?THIS PLAN \((.+)\):$/;

/**
 * The message that builds a plan or one of its phases: a first line that names the kind, the phase and the file (for
 * example `PLEASE IMPLEMENT PHASE 1 OF THIS PLAN (.plans/hr-portal.md):`), a `Note:` line, an empty line and the plan.
 * The whole plan goes once, with the first build: a later build of one phase (`again`, `continue`) carries only that
 * phase's section and the path when `section` is given, since a plan resent every phase filled the context with copies
 * of itself.
 * @param path the plan's project-relative path
 * @param content the plan file
 * @param phase the phase to build (absent: the whole plan, for a plan without phases)
 * @param kind why it is sent (default: the first build after an approval)
 * @param section the phase's section of the plan (plans.ts phaseSection; null or absent: the whole plan)
 */
export function implementPrompt(
    path: string,
    content: string,
    phase?: string,
    kind: BuildKind = 'first',
    section?: string | null
): string {
    const head = `${HEADS[kind]} ${phase ? `PHASE ${phase} OF ` : ''}THIS PLAN (${path}):`;
    const note = `\nNote: ${ORIGINS[kind]} ${NO_PUSH}`;
    if (kind !== 'first' && phase && section)
        return `${head}${note}\n\nPhase ${phase}'s section of ${path} (the whole plan is in that file):\n\n${section}`;
    return `${head}${note}\n\n${String(content || '').trimEnd()}`;
}

/** A build message, read back. */
export interface BuildMessage {
    kind: BuildKind;
    /** The first line as written, with its colon. */
    line: string;
    /** The plan's project-relative path. */
    path: string;
    /** The phase to build, or null for the whole plan. */
    phase: string | null;
    /** The `Note:` line ('' in messages from before 1.0.11). */
    note: string;
    /** The plan's text. */
    plan: string;
}

/**
 * Reads a build message of any kind, including those older versions wrote.
 * @param text a user message's text
 * @returns its parts, or null when it isn't a build message
 */
export function parseBuildMessage(text: string): BuildMessage | null {
    const s = String(text || '').replace(/\r\n/g, '\n');
    const nl = s.indexOf('\n');
    const line = nl < 0 ? s : s.slice(0, nl);
    const m = HEAD_RE.exec(line);
    if (!m) return null;
    const body = nl < 0 ? '' : s.slice(nl + 1);
    const note = /^(Note: [^\n]*)(?:\n\n|\n?$)/.exec(body);
    return {
        kind: (Object.keys(HEADS) as BuildKind[]).find((k) => HEADS[k] === m[1])!,
        line,
        path: m[3]!,
        phase: m[2] ?? null,
        note: note ? note[1]! : '',
        plan: note ? body.slice(note[0].length) : body,
    };
}
