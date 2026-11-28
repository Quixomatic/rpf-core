# A theme: theme.json, tokens.json and theme.css

## Files (`themes/<key>/`)

- `theme.json`: `key`, `name`, `source: "custom"`, `order`, `active`, `description`.
- `tokens.json`: `{ "light": { … }, "dark": { … } }`, token names without the leading `--` (OKLCH colors, fonts,
  radius). Generated here with `rpf themes generate --color "#0f766e" --tint tinted --radius 0.75rem --out …`, which
  also checks contrast; re-check after hand edits with `rpf themes generate --from-css themes/<key>/tokens.json`.
- `theme.css`: optional portal-wide base CSS (links, selection), loaded first. Never component styling.

## Using it

Put the folder in a workspace and set `theme: 'teal-harbor'` in portal.mjs; the push creates the theme. Components
read tokens as Tailwind utilities (`bg-card`, `text-primary`) or raw variables (`var(--card)`).

The `react-portal-theme` skill covers the whole workflow (brand colors, fonts, contrast).
