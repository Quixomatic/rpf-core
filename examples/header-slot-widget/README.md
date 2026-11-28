# A widget that renders into the shell's header slots

Put toolbars, counts or a primary button in the header the layout already has, instead of writing a new layout.

## How it works

- The header widget (React Portal's `app/app-subheader` in `app/app-shell`) renders outlets:
  `<HeaderSlotOutlet name="left" />`, `center`, `right`, plus `below` (banner mode) and `tabs`.
- Any page widget contributes with `<HeaderSlot name="right">…</HeaderSlot>` from `utilities:app/header-slots`. The
  content is a React portal: state and events stay with the contributing widget, and it unmounts with the page.
- `fallback`: `"inline"` renders in place when the layout has no such slot; `"none"` renders nothing.
- A whole layout region (not a slot inside a header widget) takes `<RegionPortal region="header">` from
  `@portal/runtime` instead, when the layout declares that region with `acceptsContributions: true`.

## In portal.mjs

```js
{
    route: 'requests',
    name: 'My requests',
    order: 200,
    layoutOptions: { subheader: 'bar' },
    widgets: [
        { key: 'actions', c: 'example/page-actions', order: 10, options: { label: 'New request', page: 'catalog' } },
        { key: 'list', c: 'list-view', order: 100, options: { table: 'sc_req_item', toolbarPlacement: 'inline' } },
    ],
}
```

Read more: `read_doc primitives/header-slots` (CLI: `rpf docs read primitives/header-slots`).
