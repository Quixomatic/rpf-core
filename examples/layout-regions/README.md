# A bespoke layout: seven regions, a side panel region, CSS-only options

Write a layout only when the structure needs regions the stock shell (`app/app-shell`: sidebar, header, subheader,
main, footer, plus header slots and subheader modes) doesn't have. This one adds a quick-actions **rail** beside the
sidebar and a second sub-header row (**subsubheader**) for page tabs.

## Files

- `component.json`: `kind: "layout"`, the `regions` with `acceptsContributions`, and `defaults`. `main` hosts the
  matched page. Side panels are not a region.
- `main.tsx`: `<Region name="…" />` per region and `<SidePanelRegion variant="push" />`. Layouts get
  `{ regions, options }` as props (no `instanceId`).
- `styles.css`: every option is a data attribute switched in CSS. Options never change the element tree, so changing
  one never remounts a widget. The sidebar column has no width of its own: `app-sidebar` sizes it (expanded, or the
  icon rail on Ctrl/Cmd+B) and turns into a sheet on phones, as in `app/app-shell`. Phones also drop the rail.
- `options.schema.json`: the options form (portal `settings.layoutOptions`, a page's `layoutOptions`).

## Using it

```js
// portal.mjs
layout: 'example/workspace-shell',
settings: { layoutOptions: { rail: 'shown', contentPadding: 'md' } },
portalWidgets: [
    { key: 'nav', c: 'app-sidebar', region: 'sidebar', order: 100 },
    { key: 'top', c: 'app-header', region: 'header', order: 100 },
],
```

A page widget can contribute into a region that accepts contributions:

```tsx
import { RegionPortal } from '@portal/runtime';

<RegionPortal region="subsubheader">
    <nav className="flex gap-4 px-4 py-2 text-sm">…</nav>
</RegionPortal>
```

Start your own from it: `scaffold_component { id: '<ns>/<key>', from: 'layout-regions' }` or
`rpf new component <ns>/<key> --from layout-regions`, then rename regions to fit.
