/**
 * The dev server's startup phases (`rpf dev`, and Forge's Preview while it boots): what the server is doing right
 * now, so a UI can say "Signing in…" or "Compiling components (3/12)…" instead of a blank frame. Pure, so the labels
 * are unit-tested and shared by Forge and the CLI.
 */

/** One startup phase. */
export interface DevPhase {
    /**
     * start: the process is starting the server; structure: reading the workspace (portal.mjs, or the stage);
     * session: signing in to the instance; user: reading the user, the runtime switches and the theme;
     * compile: compiling components (done of total so far); listen: opening the local port.
     */
    step: 'start' | 'structure' | 'session' | 'user' | 'compile' | 'listen';
    /** compile: components compiled so far. */
    done?: number;
    /** compile: components known so far (imports add more while it runs). */
    total?: number;
}

/**
 * The phase as a short sentence for a loader.
 * @param p the phase (undefined: the server hasn't reported one yet)
 * @returns e.g. "Compiling components (3/12)…"
 */
export function devPhaseLabel(p: DevPhase | null | undefined): string {
    switch (p?.step) {
        case 'structure':
            return 'Reading the workspace…';
        case 'session':
            return 'Signing in…';
        case 'user':
            return 'Loading your user and theme…';
        case 'compile':
            return p.total
                ? `Compiling components (${Math.min(p.done || 0, p.total)}/${p.total})…`
                : 'Compiling components…';
        case 'listen':
            return 'Opening the preview…';
        default:
            return 'Starting the dev server…';
    }
}

/**
 * How far the boot is, 0..1, for a determinate bar: each phase a share, compile its own progress.
 * @param p the phase
 * @returns the fraction, or null before the first phase
 */
export function devPhaseProgress(p: DevPhase | null | undefined): number | null {
    if (!p) return null;
    const base: Record<DevPhase['step'], number> = {
        start: 0.02,
        structure: 0.08,
        session: 0.15,
        user: 0.25,
        compile: 0.35,
        listen: 0.95,
    };
    if (p.step === 'compile' && p.total) return 0.35 + 0.6 * Math.min(1, (p.done || 0) / p.total);
    return base[p.step] ?? null;
}

/**
 * The message a dev host page (or the component stage) posts to the frame around it once it has drawn its first
 * render, so Forge's Preview and the stage can drop their "Loading the page…" loader then rather than at the load
 * event (the page renders after its lazy chunks arrive). `{ type: DEV_READY_MESSAGE }`, nothing else.
 */
export const DEV_READY_MESSAGE = 'rpf-dev-ready';
