# A list page in portal.mjs

A page with React Portal's `app/list-view` widget placed and configured, plus a menu item for it. No component code:
lists are configured, not written.

## Files

- `portal.mjs`: a fragment. Merge its `pages` entry into your portal.mjs `pages`, and its menu item into your
  `primary` menu's `items` (don't add a second `primary` menu).

## What to notice

- `c: 'list-view'` is `app/list-view`: React Portal's own components drop the `app/` prefix in portal.mjs.
- `fixedQuery` is always applied and hidden from the user (here: the visitor's own incidents);
  `query` is the default, user-editable filter. Both are encoded queries.
- `recordPage: 'record'` opens rows on the portal's record page (see the `portal-record-page` example).
- `toolbarPlacement: 'header'` puts the search and filters into the shell's header slots.
- Every placement has a stable `key`; `order` decides the order.
- The options are described by `components:app/list-view#options`: `lookup_api components:app/list-view`
  (CLI: `rpf api components:app/list-view`).

Before relying on a query, check it returns what you expect for the audience (as that user).
