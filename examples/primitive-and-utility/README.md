# A primitive and a utility, imported by a widget

Three components that show the layering rule: shared UI goes in a **primitive**, shared logic in a **utility**, and
the placeable **widget** composes them.

| Component | Kind | Imported as |
|---|---|---|
| `example/stat-tile` | primitive | `import { StatTile } from 'components:example/stat-tile'` |
| `example/number-format` | utility | `import { useCompactFormat } from 'utilities:example/number-format'` |
| `example/work-summary` | widget (placed on pages) | not imported; `c: 'example/work-summary'` in portal.mjs |

## Notes

- A primitive's default export is its Studio preview; importers get the named exports.
- A utility's `main.tsx` has no default export: hooks and helpers only.
- Record imports compile once per component and are shared by every widget that imports them; widgets never copy a
  primitive's code.
- Copy all three into a workspace with `rpf examples copy primitive-and-utility --ns <your namespace>`: the
  `example` namespace is renamed in folders and import specifiers.
