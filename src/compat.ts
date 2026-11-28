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

/**
 * Compares two dotted versions numerically (`1.73.10` > `1.73.9`); missing parts count as 0, a pre-release or build
 * suffix is ignored.
 * @param a a version
 * @param b another version
 * @returns negative when a < b, 0 when equal, positive when a > b
 */
export function compareVersions(a: string, b: string): number {
    const parts = (v: string) =>
        String(v || '')
            .replace(/^v/, '')
            .split(/[-+]/)[0]
            .split('.')
            .map((x) => parseInt(x, 10) || 0);
    const x = parts(a);
    const y = parts(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
        const d = (x[i] || 0) - (y[i] || 0);
        if (d) return d;
    }
    return 0;
}

/**
 * Whether a version satisfies a minimum requirement such as `>=1.73.0` (the only form examples declare; a bare
 * version means the same). An unknown version (empty) is treated as satisfying it: the caller can't tell, so it
 * doesn't refuse.
 * @param version the instance's version ('' = unknown)
 * @param range `>=x.y.z` or `x.y.z`
 * @returns true when the version meets it or is unknown
 */
export function meetsVersion(version: string, range: string): boolean {
    if (!version || !range) return true;
    const min = String(range)
        .trim()
        .replace(/^>=\s*/, '');
    return compareVersions(version, min) >= 0;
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
