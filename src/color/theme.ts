/**
 * Theme tokens made locally from a brand color or pasted theme CSS (MIT, part of forge-core), so the instance only
 * ever receives finished tokens. Used by the Forge MCP's create_theme and by rpforge.
 *
 * The color code (color.ts, culori) is loaded on first use: commands that never make a theme don't load it.
 */

export type ThemeTokens = { light: Record<string, string>; dark: Record<string, string> };

export interface ColorFrom {
    color: string;
    tint?: 'neutral' | 'tinted';
    contrast?: 'AA' | 'AAA';
    radius?: string;
    sans?: string;
    serif?: string;
    mono?: string;
}

export interface ContrastResult {
    fg: string;
    bg: string;
    ratio: number;
    target: number;
    pass: boolean;
}

/** The color module's functions this file uses (color.ts is plain JavaScript). */
export interface ColorModule {
    themeFromColor(seed: string, options?: Partial<ColorFrom>): ThemeTokens;
    parseThemeCss(text: string): ThemeTokens & { custom: string[]; count: number };
    checkContrast(tokens: Record<string, string>): ContrastResult[];
    canonicalColor(value: string): string;
}

let mod: ColorModule | null = null;

/** The color module (culori), loaded once. */
export async function colorModule(): Promise<ColorModule> {
    if (!mod) {
        try {
            mod = (await import('./color.ts')) as unknown as ColorModule;
        } catch (e) {
            const m = String((e as Error).message || e);
            if (/culori/.test(m))
                throw new Error(
                    `The theme color code needs the culori package, which isn't installed next to this build (${m}). Reinstall the package (or run bun install in its folder).`
                );
            throw e;
        }
    }
    return mod;
}

/** Tokens from a brand color (contrast-safe, light + dark). */
export async function tokensFromColor(from: ColorFrom): Promise<ThemeTokens> {
    return (await colorModule()).themeFromColor(from.color, from);
}

/** Tokens from pasted shadcn theme CSS or JSON (colors become OKLCH). */
export async function tokensFromCss(css: string): Promise<ThemeTokens & { custom: string[] }> {
    const parsed = (await colorModule()).parseThemeCss(css);
    if (!parsed.count) throw new Error('No theme variables found in `css`');
    return { light: parsed.light, dark: parsed.dark, custom: parsed.custom };
}

/** Lay `over` (flat = light, or { light, dark }) on top of `base`. */
export function layTokens(base: ThemeTokens, over: unknown): ThemeTokens {
    const o: any = over && typeof over === 'object' ? over : {};
    const modes = o.light || o.dark ? o : { light: o };
    return { light: { ...base.light, ...(modes.light || {}) }, dark: { ...base.dark, ...(modes.dark || {}) } };
}

/** Contrast summary of a token set (both modes): the failing pairs, one line each. */
export async function contrastSummary(t: ThemeTokens): Promise<string[]> {
    const color = await colorModule();
    const out: string[] = [];
    (['light', 'dark'] as const).forEach((mode) => {
        const set = mode === 'light' ? t.light : { ...t.light, ...t.dark };
        color
            .checkContrast(set)
            .filter((r) => !r.pass)
            .forEach((r) => out.push(`${mode}: ${r.fg} on ${r.bg} ${r.ratio.toFixed(2)}:1 (needs ${r.target})`));
    });
    return out;
}
