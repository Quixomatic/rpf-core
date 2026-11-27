/**
 * Theme shadow layers (docs/guide/concepts/themes.md "Shadows", internals/compiler.md row 7). Every shadow size
 * reads one CSS variable per length and color of each layer (`--rp-shadow-<size>-<n>-x|y|b|s|c`), so Tailwind's
 * shadow color and opacity modifiers (`shadow-lg shadow-black/50`) keep working on top.
 *
 *   - Without shadow tokens the layers hold Tailwind's own default shadows.
 *   - A theme that sets any of the six inputs (shadow-color, -opacity, -blur, -spread, -offset-x, -offset-y) gets
 *     every size derived from them, the shadcn theme-editor recipe: the first layer is the inputs at
 *     `opacity × m` (2xs / xs: ½, 2xl: 2½), and sm … xl add a tighter second layer.
 *
 * Shared by the portal sheet input (tailwind.ts) and the dev host's theme token CSS (dev-host boot.tsx).
 */

/** The six shadow inputs a theme may set (shadow-color is the only per-mode one). */
export const SHADOW_INPUTS = [
    'shadow-color',
    'shadow-opacity',
    'shadow-blur',
    'shadow-spread',
    'shadow-offset-x',
    'shadow-offset-y',
];

/** Defaults of the inputs (themes.md table), for the ones a theme leaves out. */
export const SHADOW_INPUT_DEFAULTS: Record<string, string> = {
    'shadow-color': 'oklch(0 0 0)',
    'shadow-opacity': '0.1',
    'shadow-blur': '3px',
    'shadow-spread': '0px',
    'shadow-offset-x': '0px',
    'shadow-offset-y': '1px',
};

type Layer = [x: string, y: string, blur: string, spread: string, color: string];

/** Per size: Tailwind's default layers, the first layer's strength m, and the second layer's [y, blur]. */
const SIZES: { size: string; m: number; second?: [string, string]; tw: Layer[] }[] = [
    { size: '2xs', m: 0.5, tw: [['0px', '1px', '0px', '0px', 'rgb(0 0 0 / 0.05)']] },
    { size: 'xs', m: 0.5, tw: [['0px', '1px', '2px', '0px', 'rgb(0 0 0 / 0.05)']] },
    {
        size: 'sm',
        m: 1,
        second: ['1px', '2px'],
        tw: [
            ['0px', '1px', '3px', '0px', 'rgb(0 0 0 / 0.1)'],
            ['0px', '1px', '2px', '-1px', 'rgb(0 0 0 / 0.1)'],
        ],
    },
    {
        size: 'md',
        m: 1,
        second: ['2px', '4px'],
        tw: [
            ['0px', '4px', '6px', '-1px', 'rgb(0 0 0 / 0.1)'],
            ['0px', '2px', '4px', '-2px', 'rgb(0 0 0 / 0.1)'],
        ],
    },
    {
        size: 'lg',
        m: 1,
        second: ['4px', '6px'],
        tw: [
            ['0px', '10px', '15px', '-3px', 'rgb(0 0 0 / 0.1)'],
            ['0px', '4px', '6px', '-4px', 'rgb(0 0 0 / 0.1)'],
        ],
    },
    {
        size: 'xl',
        m: 1,
        second: ['8px', '10px'],
        tw: [
            ['0px', '20px', '25px', '-5px', 'rgb(0 0 0 / 0.1)'],
            ['0px', '8px', '10px', '-6px', 'rgb(0 0 0 / 0.1)'],
        ],
    },
    { size: '2xl', m: 2.5, tw: [['0px', '25px', '50px', '-12px', 'rgb(0 0 0 / 0.25)']] },
];

const PARTS = ['x', 'y', 'b', 's', 'c'];

/** The input color at opacity × m. */
const strength = (m: number) =>
    `color-mix(in oklab, var(--shadow-color) calc(var(--shadow-opacity) * ${m * 100}%), transparent)`;

/**
 * The per-layer variables plus the composed `--shadow-<size>` (for authored CSS), as declarations.
 * @param derive true: from the theme's inputs; false: Tailwind's defaults
 */
export function shadowDeclarations(derive: boolean): string[] {
    const out: string[] = [];
    for (const s of SIZES) {
        const layers: Layer[] = derive
            ? [
                  [
                      'var(--shadow-offset-x)',
                      'var(--shadow-offset-y)',
                      'var(--shadow-blur)',
                      'var(--shadow-spread)',
                      strength(s.m),
                  ] as Layer,
              ].concat(
                  s.second
                      ? [
                            [
                                'var(--shadow-offset-x)',
                                s.second[0],
                                s.second[1],
                                'calc(var(--shadow-spread) - 1px)',
                                strength(1),
                            ] as Layer,
                        ]
                      : []
              )
            : s.tw;
        const composed: string[] = [];
        layers.forEach((layer, i) => {
            PARTS.forEach((p, j) => out.push(`--rp-shadow-${s.size}-${i + 1}-${p}: ${layer[j]};`));
            composed.push(PARTS.map((p) => `var(--rp-shadow-${s.size}-${i + 1}-${p})`).join(' '));
        });
        out.push(`--shadow-${s.size}: ${composed.join(', ')};`);
    }
    return out;
}

/** The `@theme inline` lines: each size from its layer variables (lengths in calc() so Tailwind sees the color). */
export function shadowThemeLines(): string[] {
    return SIZES.map((s) => {
        const layers = s.tw.map((_, i) => {
            const v = (p: string) => `var(--rp-shadow-${s.size}-${i + 1}-${p})`;
            return ['x', 'y', 'b', 's']
                .map((p) => `calc(${v(p)})`)
                .concat([v('c')])
                .join(' ');
        });
        return `    --shadow-${s.size}: ${layers.join(', ')};`;
    });
}

/**
 * A theme token value as the host reads it: bare-number shadow lengths get px ("0" → "0px"), a percentage
 * opacity becomes a fraction ("10%" → "0.1").
 */
export function normalizeShadowToken(name: string, value: string): string {
    const v = String(value).trim();
    if (/^shadow-(blur|spread|offset-x|offset-y)$/.test(name) && /^-?(\d+\.?\d*|\.\d+)$/.test(v)) return v + 'px';
    if (name === 'shadow-opacity' && /^\d+\.?\d*%$/.test(v)) return String(parseFloat(v) / 100);
    return value;
}

/** The theme sets at least one shadow input. */
export function hasShadowInputs(tokens: Record<string, string> | null | undefined): boolean {
    return !!tokens && SHADOW_INPUTS.some((k) => tokens[k] !== undefined && String(tokens[k]).trim() !== '');
}
