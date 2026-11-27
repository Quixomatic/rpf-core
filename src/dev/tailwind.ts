import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { SHADOW_INPUT_DEFAULTS, shadowDeclarations, shadowThemeLines } from '../../../dev-host/src/runtime/shadows.ts';

/**
 * The portal utilities sheet for `rpf dev` (.plans/rpf-dev-and-forge.md §4.2–4.3): one Tailwind v4 sheet with every
 * utility in `@layer rp-portal`, compiled from the union of the class candidates of every loaded component, the kit
 * and the placements' classes. That's the state an instance portal is in after its reprocess (one sheet per portal),
 * so the cascade locally matches what visitors get.
 *
 * The input is written from the public compiler docs (layer order, the `dark` variant matching `:host(.dark)` and
 * `.dark`, the shadcn color tokens through `@theme inline`, `tw-animate-css` and `shadcn/tailwind.css` imported).
 * Tailwind's `compile()` is done once; `build()` is incremental (it only ever adds candidates), which keeps a
 * rebuild after a save in the tens of milliseconds.
 */

/** Color tokens the theme provides as raw CSS variables (shadcn set + charts + sidebar). */
export const COLOR_TOKENS = [
    'background',
    'foreground',
    'card',
    'card-foreground',
    'popover',
    'popover-foreground',
    'primary',
    'primary-foreground',
    'secondary',
    'secondary-foreground',
    'muted',
    'muted-foreground',
    'accent',
    'accent-foreground',
    'destructive',
    'destructive-foreground',
    'border',
    'input',
    'ring',
    'chart-1',
    'chart-2',
    'chart-3',
    'chart-4',
    'chart-5',
    'sidebar',
    'sidebar-foreground',
    'sidebar-primary',
    'sidebar-primary-foreground',
    'sidebar-accent',
    'sidebar-accent-foreground',
    'sidebar-border',
    'sidebar-ring',
    'success',
    'success-foreground',
    'warning',
    'warning-foreground',
    'info',
    'info-foreground',
];

/** The portal sheet's input stylesheet. */
export function portalInput(): string {
    const colors = COLOR_TOKENS.map((t) => `    --color-${t}: var(--${t});`).join('\n');
    return [
        '@layer theme, base, components, utilities, rp-variants, rp-portal, rp-instance, rp-instance-variants;',
        '@import "tailwindcss/theme" layer(theme);',
        '@import "tw-animate-css";',
        '@import "shadcn/tailwind.css";',
        '@custom-variant dark (&:where(:host(.dark), :host(.dark) *, .dark, .dark *));',
        '@theme inline {',
        colors,
        '    --radius-sm: calc(var(--radius) - 4px);',
        '    --radius-md: calc(var(--radius) - 2px);',
        '    --radius-lg: var(--radius);',
        '    --radius-xl: calc(var(--radius) + 4px);',
        // Theme shadow layers (dev-host runtime/shadows.ts): each size reads its per-layer variables.
        ...shadowThemeLines(),
        '}',
        '@import "tailwindcss/utilities" layer(rp-portal);',
    ].join('\n');
}

/** The framework sheet: Tailwind's preflight in `base`, plus a minimal base for the shadow root. */
export function frameworkInput(): string {
    return [
        '@layer theme, base, components, utilities, rp-variants, rp-portal, rp-instance, rp-instance-variants;',
        '@import "tailwindcss/preflight" layer(base);',
        // Status tokens have framework defaults (docs: concepts/themes.md), so a theme may leave them out. The
        // values are the dev host's own (Tailwind palette green / amber / violet); the theme's tokens come later
        // in the shadow root and win.
        ':host {',
        '    --success: oklch(0.627 0.17 149.2); --success-foreground: oklch(0.985 0 0);',
        '    --warning: oklch(0.769 0.165 70.1); --warning-foreground: oklch(0.21 0.04 60);',
        '    --info: oklch(0.606 0.25 292.7); --info-foreground: oklch(0.985 0 0);',
        '    --destructive-foreground: oklch(0.985 0 0);',
        '}',
        // Shadow inputs and layers at their defaults (Tailwind's own shadows); a theme with shadow tokens overrides.
        ':host {',
        ...Object.entries(SHADOW_INPUT_DEFAULTS).map(([k, v]) => `    --${k}: ${v};`),
        ...shadowDeclarations(false).map((l) => '    ' + l),
        '}',
        ':host(.dark) {',
        '    --success: oklch(0.723 0.19 149.6); --warning: oklch(0.828 0.17 84.4); --info: oklch(0.702 0.183 293.5);',
        '}',
        '@layer base {',
        '    *, ::after, ::before { border-color: var(--border); outline-color: color-mix(in oklab, var(--ring) 50%, transparent); }',
        '    :host { display: block; background: var(--background); color: var(--foreground);',
        '        font-family: var(--font-sans, ui-sans-serif, system-ui, sans-serif); line-height: 1.5;',
        '        -webkit-font-smoothing: antialiased; }',
        '}',
    ].join('\n');
}

export interface SheetSources {
    /** Where tw-animate.css and shadcn-tailwind.css live (the dev host's assets/css). */
    cssDir: string;
}

/**
 * Resolves the stylesheets the inputs import: Tailwind's own sheets from the installed tailwindcss package, the
 * two kit sheets from the dev host's assets.
 */
function stylesheetLoader(src: SheetSources) {
    const req = createRequire(import.meta.url);
    const twDir = dirname(req.resolve('tailwindcss/package.json'));
    const files: Record<string, string> = {
        'tailwindcss/theme': join(twDir, 'theme.css'),
        'tailwindcss/utilities': join(twDir, 'utilities.css'),
        'tailwindcss/preflight': join(twDir, 'preflight.css'),
        'tw-animate-css': join(src.cssDir, 'tw-animate.css'),
        'shadcn/tailwind.css': join(src.cssDir, 'shadcn-tailwind.css'),
    };
    return async (id: string, base: string) => {
        const path = files[id];
        if (!path) throw new Error(`rpf dev: unknown stylesheet import "${id}"`);
        return { path, base: dirname(path), content: readFileSync(path, 'utf8') };
    };
}

/** One compiled Tailwind input with its incremental candidate set. */
export class Sheet {
    private compiler: any = null;
    private known = new Set<string>();
    private css = '';
    /** Bumped whenever the sheet's text changes. */
    rev = 0;

    constructor(
        private input: string,
        private src: SheetSources
    ) {}

    /** Compiles the input on first use. */
    private async ensure(): Promise<any> {
        if (this.compiler) return this.compiler;
        const tw: any = await import('tailwindcss');
        this.compiler = await tw.compile(this.input, {
            base: this.src.cssDir,
            loadStylesheet: stylesheetLoader(this.src),
        });
        this.css = this.compiler.build([]);
        return this.compiler;
    }

    /**
     * Adds candidates; rebuilds only when there are new ones.
     * @returns true when the sheet changed
     */
    async add(candidates: Iterable<string>): Promise<boolean> {
        const c = await this.ensure();
        const fresh: string[] = [];
        for (const k of candidates) if (!this.known.has(k)) fresh.push(k);
        if (!fresh.length) return false;
        for (const k of fresh) this.known.add(k);
        const next = c.build(fresh);
        if (next === this.css) return false;
        this.css = next;
        this.rev++;
        return true;
    }

    /** The current CSS text. */
    async text(): Promise<string> {
        await this.ensure();
        return this.css;
    }

    /** How many candidates have been offered. */
    get size(): number {
        return this.known.size;
    }
}
