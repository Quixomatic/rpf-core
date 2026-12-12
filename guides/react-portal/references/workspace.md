# Workspaces and `portal.mjs`

A workspace is one portal as files. `rpforge init` and `rpforge pull` write it; `rpforge push` sends it back.

## Folder layout

```text
hr-portal/
├── portal.mjs                pages, variants, side panels, menus, placements, audiences (pure data)
├── components/@<ns>/<key>/   one folder per component of the portal's application
│   ├── component.json        name, kind, description, tailwind, serverMode, placeable, active, regions, defaults
│   ├── main.tsx              the client code (default export = the component)
│   ├── server.js             the server script (widgets and layouts with a server)
│   ├── options.schema.json   the options form (JSON Schema)
│   ├── styles.css            author CSS (only when there is any)
│   └── *.ts, *.tsx, *.css    extra source files, imported with relative paths
├── themes/<key>/             theme.json, tokens.json, theme.css (a theme owned by the portal's application)
├── assets/                   images (png, jpeg, gif, webp, avif, ico, svg up to 2 MB) that the files name
├── forge.workspace.json      the manifest: the base state of every record. Commit it with the files
├── README.md, .gitignore, .prettierrc.json   local only, never pushed
├── tsconfig.json             the editor's config (extends .forge/types/tsconfig.base.json); local only
└── .forge/                   gitignored: base snapshot, conflicts, the last plan, overwritten values,
                              types/ (editor types) and deps/ (read-only copies of imported records)
```

- Only records of the **portal's own application** are files. Components it uses from React Portal (the `app/*`
  primitives and widgets) or from other applications are references; the manifest records them as dependencies.
- Builds, releases and other derived records aren't files: the instance makes them on compile and reprocess.
- `.claude/`, `node_modules/`, `.git/` and `.forge/` are never part of the portal.
- A component's namespace and key can't change after it exists. To move one,
  `rpforge rename component:acme/old-card component:acme/new-card` copies the folder to the new key (a create on
  push) and marks the old one `"active": false`.

## The owning application and namespace

`forge.workspace.json` records, per instance, the owning application as `{ id, name, scope, kind }`: `id` is its
sys_id (`global` for plain Global) and is what rpforge goes by; `kind` is `scoped`, `global-app`, `global` or
`react-portal` (older workspaces don't have it; rpforge works it out). The top-level `namespace` is the component
namespace new components of the workspace take: `rpforge init` records it, and global applications and plain Global
need it, having no unique scope name. Without it, a scoped app's workspace uses its scope name. See "Where portals
live" in the skill for the update set rule, ES5 server scripts and the dependency on React Portal.

## Editor types (VS Code)

Every pull (and `rpforge types`, MCP `workspace_types`) writes what an editor's TypeScript service needs to understand
React Portal's import names, so VS Code gives completions, hovers and go to definition on `components:*`,
`utilities:*` and `@portal/runtime` imports:

- `tsconfig.json` at the root, one line: `"extends": "./.forge/types/tsconfig.base.json"`. Written only when the
  workspace has none; add your own options to it. A `tsconfig.json` (or `jsconfig.json`) of your own is never
  changed: rpforge warns and names the `extends` line to add.
- `.forge/types/`: the base config (the instance compiler's options, `paths` for `components:<ns>/<key>` →
  `components/@<ns>/<key>/main.tsx`, then `.forge/deps/`), the host's `portal-runtime.d.ts` and `host-kit.d.ts`, the
  React types and the libraries the kit re-exports (TanStack Query, Table, Virtual, dnd-kit), and `stubs.d.ts`
  (anything else is `any`).
- `.forge/deps/@<ns>/<key>/`: read-only copies of the records your components import but the workspace doesn't hold
  (`app/*`, other applications' components), two import hops deep (three for type-only imports). Refreshed on every
  pull and by `rpforge types`; edits there are lost.

After a fresh clone (`.forge/` is gitignored), run `rpforge types` once. `rpforge check --tsc` type-checks with the
same config.

## Staying current: behind the instance, behind git

A workspace has two upstreams, and either can move while you work:

- **The instance.** Someone edits the portal in Studio, another agent seeds it, a teammate pushes their workspace.
  `rpforge status --quick` (MCP `workspace_behind`) answers in one metadata read: how many records the instance
  changed since your base (`behind`), how many you changed (`ahead`), and which incoming changes land on records you
  edited too (collisions). `rpforge pull --check` (`workspace_pull { check: true }`) shows what a re-pull takes and the
  conflicts it leaves; `rpforge pull` (`workspace_pull`) takes it: untouched files update, your edits stay, collisions
  stay yours as conflicts (`.forge/conflicts/`) for `rpforge resolve`. A pull never writes to the instance.
- **Git.** Teammates push commits to the workspace's repository. `rpforge status` and `status --quick` fetch and show
  `git main ↔ origin/main: behind N · ahead M` (nothing without a remote). `rpforge pull --git`
  (`workspace_pull { git: true }`) fast-forwards (`git pull --ff-only`); a diverged branch is refused: rebase or merge
  it with git. When the incoming commits bring a new `forge.workspace.json`, the local `.forge/base/` is dropped and
  rebuilt from it; files a teammate committed but never pushed to the instance then read as local changes.

When both are behind, the order is **git first, then the instance, then push**: a teammate's commits may already hold
the instance changes and their base. `rpforge push` (and Forge's push dialog) warns when either upstream is ahead of
you ("pull first"); it still writes only your changes and leaves theirs alone. Before editing a workspace that others
may have changed, check it: `rpforge status --quick` or `workspace_behind`.

## `portal.mjs`

`export default { ... }`: pure data. No imports, logic, variables or comments (notes go in README.md); rpforge reads
it as a module, rewrites it on pull, and formats it with Prettier. Records are matched by natural key, never by
position, so reordering the file changes nothing; `order` fields decide the order.

```js
export default {
    slug: 'hr-portal',
    name: 'HR Portal',
    description: 'Employee self-service',
    app: 'x_acme_hr',
    updateSet: 'HR Portal (React Portal)',
    active: false,
    isDefault: false,
    isTemplate: false,
    roles: '',
    theme: 'hr-portal',
    layout: 'app-shell',
    home: 'home',
    settings: {
        contentWidth: '6xl',
        layoutOptions: { texture: 'plain', contentPadding: 'md' },
    },
    portalWidgets: [
        { c: 'app-sidebar', region: 'sidebar', order: 100, options: { brand: 'HR Portal', brandIcon: 'users' } },
        { c: 'app-header', region: 'header', order: 100, options: { sidebarTrigger: true } },
    ],
    pages: [
        {
            route: 'home',
            name: 'Home',
            order: 100,
            widgets: [
                {
                    key: 'welcome',
                    c: 'acme/welcome-card',
                    order: 100,
                    options: { title: 'Welcome' },
                },
                {
                    key: 'cases',
                    c: 'list-view',
                    order: 200,
                    options: { table: 'x_acme_hr_case', title: 'My cases', pageSize: 20, recordPage: 'record' },
                },
            ],
        },
        {
            route: 'record',
            name: 'Record',
            order: 200,
            contentWidth: 'full',
            widgets: [
                { key: 'header', c: 'record-header', order: 100 },
                { key: 'form', c: 'record-form', order: 200 },
            ],
            variants: [
                {
                    key: 'case',
                    name: 'Case',
                    order: 100,
                    condition: 'table=x_acme_hr_case',
                    widgets: [
                        {
                            key: 'layout',
                            c: 'split',
                            order: 100,
                            children: {
                                start: [{ key: 'form', c: 'record-form', order: 100 }],
                                end: [{ key: 'tabs', c: 'record-tabs', order: 100 }],
                            },
                        },
                    ],
                },
            ],
        },
    ],
    panels: [
        {
            key: 'help',
            title: 'Help',
            icon: 'circle-help',
            order: 100,
            widgets: [{ key: 'faq', c: 'acme/faq', order: 100 }],
        },
    ],
    menus: [
        {
            key: 'primary',
            name: 'Primary',
            items: [
                { page: 'home', label: 'Home', icon: 'house', order: 100 },
                { panel: 'help', label: 'Help', icon: 'circle-help', order: 200 },
                {
                    label: 'More',
                    order: 300,
                    children: [{ url: 'https://example.com/policies', label: 'Policies', order: 100, target: '_blank' }],
                },
            ],
        },
    ],
};
```

### Fields

- **Portal:** `slug`, `name`, `description`, `app` (the owning application: its scope name, a global application's
  sys_id, or `global` for plain Global), `updateSet` (where pushes write), `active` (leave
  it `false`: publishing happens in Studio), `roles` (comma-separated audience roles; empty = every signed-in user),
  `theme` (a theme key), `layout` (the default layout component), `home` (a page route), `settings`
  (`contentWidth`, `layoutOptions`, …), `nav`, `availableFor` / `notAvailableFor` (user criteria by name).
- **Component references** (`c`, `layout`): React Portal's own `app/*` components drop the `app/` prefix
  (`'list-view'` is `app/list-view`); everything else is `<ns>/<key>` (`'acme/welcome-card'`).
- **Placements** (`portalWidgets` on every page, `widgets` on pages, variants and panels):
  `{ key, c, region?, order, active?, roles?, options?, layout?, style?, visibility?, classes?, children?, availableFor?, notAvailableFor? }`.
  `region` defaults to `main` (or, for children, the zone they're listed under). `key` is stable and unique within its
  page, variant, panel or the portal: give every new placement one. `children` maps a block's drop zones to
  placements.
- **Pages:** `{ route, name, title?, order, active?, roles?, defaultPanel?, layout?, contentWidth?, layoutOptions?, widgets, variants? }`.
  Routes can have params (`orders/:id`).
- **Page variants:** `{ key, name, title?, order, active?, roles?, condition, defaultPanel?, layout?, contentWidth?, layoutOptions?, widgets }`.
  The first matching variant (by `order`) replaces the page's placements. Conditions test URL params
  (`table=x_acme_hr_case`). Read `rpforge docs read concepts/page-variants` for the operators.
- **Side panels:** `{ key, title, icon?, pages?, width?, body?, roles?, order, active?, widgets }`. `pages` lists
  routes (none = every page); `body: 'full'` gives the widgets the whole panel.
- **Menus:** `{ key, name, items }`. An item is one of `page` (a route), `panel` (a panel key), `route`, `url`, or a
  group with `children`, plus `label`, `icon` (Lucide name), `order`, `active?`, `roles?`, `tooltip?`,
  `match: 'exact'`, `target`, `badge`, `condition`, `availableFor`.
- **Audiences:** `roles` everywhere is a comma-separated string. `availableFor` / `notAvailableFor` name user criteria
  records; a push makes the links match the list (the criteria records themselves are never changed).
- **Removing something:** set `active: false` and push. Deleting the entry from the file only reports it as removed
  locally; nothing on the instance is deleted.

Layouts own regions (`header`, `sidebar`, `main`, …) and options (`layoutOptions`). Look them up:
`rpforge components --kind layout` and `rpforge components get app/app-shell`.

## Themes in a workspace

`themes/<key>/theme.json` (`key`, `name`, `source`, `order`, `active`, `description`) and `tokens.json`
(`{ "light": {...}, "dark": {...} }`). A new folder plus `theme: '<key>'` in `portal.mjs` creates the theme on push.
Presets and themes of other applications are referenced by key only. See the `react-portal-theme` skill.

## Images

Files in `assets/` become images of the portal's application, referenced by file name (`logo: '/hr-logo.svg'`). SVGs
with scripts, event handlers, external references or DOCTYPE declarations are refused. Image writes need Global
Helpers 1.6.0+.
