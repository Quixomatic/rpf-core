/**
 * The Forge API-level handshake (.plans/rp-cli.md §9.2). The instance reports `forgeApi` (an integer bumped when
 * a Forge route or payload changes shape) in GET /status; a client declares the range it speaks. Versions of
 * React Portal and of the clients stay independent: compatibility is checked, not implied by version numbers.
 *
 * Today's /status doesn't report a level yet (that is server change S1, phase C3): such an instance is "unknown",
 * treated as level 1 (the Forge API as of React Portal 1.50) with a warning, never as an error.
 */

/** The Forge API levels this core speaks. */
export const FORGE_API = { min: 1, max: 1 } as const;

export type CompatState = 'ok' | 'unknown' | 'too-old' | 'too-new';

export interface Compat {
    /** The instance's level (null = not reported). */
    level: number | null;
    state: CompatState;
    message: string;
}

export function checkForgeApi(status: any, range: { min: number; max: number } = FORGE_API): Compat {
    const raw = status && status.forgeApi;
    const level = typeof raw === 'number' ? raw : /^\d+$/.test(String(raw || '')) ? parseInt(String(raw), 10) : null;
    if (level === null)
        return {
            level,
            state: 'unknown',
            message: `The instance doesn't report a Forge API level (a React Portal from before the handshake); assuming level ${range.min}.`,
        };
    if (level < range.min)
        return {
            level,
            state: 'too-old',
            message: `The instance's Forge API is level ${level}; this client needs ${range.min}–${range.max}: update React Portal on the instance.`,
        };
    if (level > range.max)
        return {
            level,
            state: 'too-new',
            message: `The instance's Forge API is level ${level}; this client knows up to ${range.max}: update rpf: rpf update (or npm install -g @quixomatic/rpf@latest).`,
        };
    return { level, state: 'ok', message: `Forge API level ${level} (this client: ${range.min}–${range.max})` };
}
