/** Version parsing and order, with no imports: the update check, the release notes and Forge's page share it. */

/** A version's parts. */
export interface ParsedVersion {
    nums: number[];
    pre: string[];
}

/** Splits `1.2.3-beta.4+build` into numbers and prerelease identifiers (build metadata ignored, `v` prefix allowed). */
export function parseVersion(v: string): ParsedVersion | null {
    const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(v).trim());
    if (!m) return null;
    return {
        nums: [parseInt(m[1]!, 10), parseInt(m[2] || '0', 10), parseInt(m[3] || '0', 10)],
        pre: m[4] ? m[4].split('.') : [],
    };
}

/**
 * Semver precedence: -1 when a < b, 0 when equal, 1 when a > b. Missing minor / patch count as 0; a prerelease
 * sorts below its release; prerelease identifiers compare numerically when both are numbers, else as strings
 * (numbers first). Unparseable versions compare as equal, so a garbage registry answer never triggers a notice.
 * @param a a version such as `0.1.0` or `1.2.0-beta.2`
 * @param b another version
 * @returns -1, 0 or 1
 */
export function compareVersions(a: string, b: string): number {
    const pa = parseVersion(a);
    const pb = parseVersion(b);
    if (!pa || !pb) return 0;
    for (let i = 0; i < 3; i++) if (pa.nums[i] !== pb.nums[i]) return pa.nums[i]! < pb.nums[i]! ? -1 : 1;
    if (!pa.pre.length || !pb.pre.length) return pa.pre.length === pb.pre.length ? 0 : pa.pre.length ? -1 : 1;
    const n = Math.max(pa.pre.length, pb.pre.length);
    for (let i = 0; i < n; i++) {
        const x = pa.pre[i];
        const y = pb.pre[i];
        if (x === undefined) return -1;
        if (y === undefined) return 1;
        if (x === y) continue;
        const xn = /^\d+$/.test(x);
        const yn = /^\d+$/.test(y);
        if (xn && yn) return parseInt(x, 10) < parseInt(y, 10) ? -1 : 1;
        if (xn !== yn) return xn ? -1 : 1;
        return x < y ? -1 : 1;
    }
    return 0;
}
