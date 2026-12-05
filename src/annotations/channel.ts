/**
 * The preview annotation message channel (.plans/forge-portal-builder.md §7.6, B8), shared by its three ends so they
 * check messages the same way:
 * - Forge's Preview tab (rpf-forge preview-annotate.tsx) starts and cancels a session and receives the result;
 * - the dev host page (rpf-dev-host runtime/annotate.ts) runs the picker;
 * - the component stage (rpf-dev-host stage/relay.ts), which wraps the dev host in its own iframe, relays between
 *   the two.
 *
 * Every message is `{ type: 'rpf-annotate', op, nonce, … }`. Forge makes a fresh nonce per session (each "Point at
 * it"), sends it with `start`, and from then on each side accepts only messages that carry it, come from the window
 * it talks to, at the origin it expects, and only while the session is on. Without this any script on the dev
 * origin could post a `submit` and send a chat turn as the user (security audit 2026-12-04, T1). Pure functions, so
 * they are unit-tested without a browser.
 */

/** The `type` of every annotation message. */
export const ANNOTATE_MESSAGE = 'rpf-annotate';

/** What a message asks or says. */
export type AnnotateOp = 'start' | 'cancel' | 'state' | 'submit';

const OPS: readonly AnnotateOp[] = ['start', 'cancel', 'state', 'submit'];

/** A session nonce: 32 lowercase hex characters (128 random bits). */
export const ANNOTATE_NONCE = /^[0-9a-f]{32}$/;

/** One annotation message, as checked by readAnnotateMessage. */
export interface AnnotateMessage {
    type: typeof ANNOTATE_MESSAGE;
    op: AnnotateOp;
    /** The session's nonce (Forge makes it; every message of the session carries it). */
    nonce: string;
    /** start: whether the page may offer Send (a composer is on screen). */
    send?: boolean;
    /** state: whether the page's annotation mode is on. */
    active?: boolean;
    /** submit: 'attach' adds to the composer, 'send' also sends the composer's message. */
    submission?: 'attach' | 'send';
    /** submit: the annotation (untrusted: the receiver normalizes it). */
    annotation?: unknown;
}

/** The message event fields the checks read (a MessageEvent, or a plain object in tests). */
export interface AnnotateEventLike {
    origin: string;
    source: unknown;
    data: unknown;
}

/** What a receiver expects of a message within a session. */
export interface AnnotateGate {
    /** The only origin accepted. */
    origin: string;
    /** The only window accepted as the sender. */
    source: unknown;
    /** The running session's nonce; null when no session is on (nothing is accepted then). */
    nonce: string | null;
}

/**
 * A new session nonce.
 * @param random fills a byte array with random values (default: crypto.getRandomValues; tests pass their own)
 * @returns 32 lowercase hex characters
 */
export function annotateNonce(random: (b: Uint8Array) => Uint8Array = (b) => crypto.getRandomValues(b)): string {
    return Array.from(random(new Uint8Array(16)), (x) => x.toString(16).padStart(2, '0')).join('');
}

/**
 * Whether an origin is a loopback one (http or https on 127.0.0.1, localhost or [::1], any port). Forge and the dev
 * server both run on the user's machine, so a session may only be started from such an origin.
 * @param origin a MessageEvent origin
 */
export function isLoopbackOrigin(origin: string): boolean {
    let u: URL;
    try {
        u = new URL(origin);
    } catch {
        return false;
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    // URL keeps the brackets of an IPv6 host.
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]';
}

/**
 * The message's fields when it is a well-formed annotation message (right type, a known op, a nonce of the right
 * shape); null otherwise. Says nothing about who sent it: see acceptAnnotateMessage.
 * @param data the message data
 */
export function readAnnotateMessage(data: unknown): AnnotateMessage | null {
    if (!data || typeof data !== 'object') return null;
    const d = data as Record<string, unknown>;
    if (d.type !== ANNOTATE_MESSAGE || !OPS.includes(d.op as AnnotateOp)) return null;
    if (typeof d.nonce !== 'string' || !ANNOTATE_NONCE.test(d.nonce)) return null;
    const out: AnnotateMessage = { type: ANNOTATE_MESSAGE, op: d.op as AnnotateOp, nonce: d.nonce };
    if (d.op === 'start') out.send = d.send === true;
    if (d.op === 'state') out.active = d.active === true;
    if (d.op === 'submit') {
        out.submission = d.submission === 'send' ? 'send' : 'attach';
        out.annotation = d.annotation;
    }
    return out;
}

/**
 * A message within a running session: well formed, from the expected window at the expected origin, with the
 * session's nonce. Anything else (no session on, another frame, another origin, a stale or missing nonce) is null.
 * @param e the message event
 * @param gate what the receiver expects
 */
export function acceptAnnotateMessage(e: AnnotateEventLike, gate: AnnotateGate): AnnotateMessage | null {
    if (!gate.nonce || !gate.origin || !gate.source) return null;
    if (e.origin !== gate.origin || e.source !== gate.source) return null;
    const m = readAnnotateMessage(e.data);
    if (!m || m.nonce !== gate.nonce) return null;
    return m;
}

/**
 * A `start` that may open a session: well formed, from the expected parent window, at a loopback origin or the
 * page's own (the component stage relaying Forge's start). Returns null for anything else.
 * @param e the message event
 * @param parent the window allowed to start sessions (the page's parent)
 * @param ownOrigin the receiving page's origin
 */
export function acceptAnnotateStart(e: AnnotateEventLike, parent: unknown, ownOrigin: string): AnnotateMessage | null {
    if (!parent || e.source !== parent) return null;
    if (e.origin !== ownOrigin && !isLoopbackOrigin(e.origin)) return null;
    const m = readAnnotateMessage(e.data);
    return m && m.op === 'start' ? m : null;
}
