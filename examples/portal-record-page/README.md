# A record page: header, form, tabs, related lists, side panels and a variant

One URL (`record`, opened with `table` + `sys_id`) that works for every table, plus a **page variant** that gives
incidents their own arrangement. Configured entirely with React Portal's record widgets, placed by reference.

## Files

- `portal.mjs`: a fragment. Merge the `pages` entry and the two `panels` into your portal.mjs.

## What to notice

- The default placements: `record-tabs` in the shell's `tabs` header slot (Details, then a tab per side panel with
  live counts) and `record-form`. The form draws the record header itself (title, highlights, presence) in the
  shell's header slots. `record-header` is a primitive: import it into your own widget, never place it.
- `variants`: the first variant whose `condition` matches the URL params (`table=incident`) replaces the page's
  placements. Here a `split` block puts the form beside a compact `activity-card`; block children are listed per
  drop zone (`start`, `end`).
- `panels`: side panels with their own placements, offered on the pages in `pages`. `record-tabs` counts the
  `attachments` and `related` panels by key (its `attachmentsPanel` / `relatedPanel` options default to those keys).
  `body: 'full'` gives a panel's widgets the whole panel.
- The layout must render `<SidePanelRegion>` (app-shell does) for panels to open.

Read more: `read_doc concepts/page-variants`, `read_doc concepts/side-panels`, `read_doc primitives/record-header`.
