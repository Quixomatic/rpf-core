# A side panel with its own placements, opened from a page

## Files

- `portal.mjs`: a fragment with a `panels` entry (`get-help`, two React Portal widgets placed inside it by
  reference), a menu item that opens it (`{ panel: 'get-help' }`) and a page placement of the button below. Merge the
  entries into your portal.mjs.
- `components/@example/help-button`: a widget that toggles the panel with `useSidePanel()`.

## What to notice

- A panel is a record with placements, like a page. `pages: [...]` limits where it's offered (none = every page);
  `body: 'full'` gives its widgets the whole panel; `width` sets its default width.
- Three ways to open one: a menu item `{ panel: '<key>' }`, `<Link panel="<key>">`, or `useSidePanel().openPanel` /
  `toggle` in code. A page's `defaultPanel` opens one when the page loads.
- The layout decides where panels appear by rendering `<SidePanelRegion>` (push beside main, or overlay).

Read more: `read_doc concepts/side-panels`.
