# Changelog

All notable changes to @quixomatic/rpf-core. The public rpf packages are released in lockstep:
every release round gives all of them the same version.

## 1.0.16 (2026-12-29)

- **Browser sign-in can't be cancelled or crashed by another page.** While `rpf auth login` (or Forge) waits for the
  instance to send the browser back, only the redirect that carries this sign-in's own state counts. Any other request
  to the sign-in port is answered and ignored, and the wait goes on until the real redirect or the timeout. Unusual
  request paths no longer end the waiting process.
- **Plan builds after the first send one phase.** `implementPrompt` takes the phase's section: a resumed or continued
  build carries its head line, the plan path and that phase's section instead of the whole plan again. New
  `phaseSection` and `allPhasesDone` in `plans.ts`.
- **What a revised plan changed.** New `planRevision` compares an approved plan with its current text, progress aside:
  the new, changed and removed phases, whether anything outside the phases changed, and the added and removed lines.
  `revisionLabel` says it in one line ("new phase 3; changed phase 1").

## 1.0.15 (2026-12-15)

- **Git runs nothing a project's own settings name.** Every git command rpf makes in a project goes through `git.ts`
  (new): programs named in the repository's own configuration are replaced by yours, or git's default, for that call.
  Your global and system git settings, SSH keys and agent, credential helpers and commit signing work as before, and so
  do a plain `ssh -i <key>` command, the usual credential helpers and Git LFS when set up in one repository. A commit or
  pull that needs a filter program only the repository names (git-crypt, for example) is refused with what to do. The
  background check never asks for a password. Needs git 2.26 or later.
- **Prettier settings are read as data.** Formatting in a workspace takes the plain formats (JSON, YAML, TOML, JSON5,
  `package.json`) and never runs a script configuration, a configuration loaded by name, or a plugin. A workspace with
  one is formatted in React Portal's style (or with its other settings, when only plugins were left out), and status,
  check and push say so once.

## 1.0.14 (2026-12-15)

- **`portal.mjs` is read as data.** The file was documented as plain data but was evaluated; now it is parsed and only
  its values are read, so opening a workspace never runs anything from it. Files rpf writes are unchanged. A file with
  code in it (a function, a variable, a spread, an import) is refused with the line, the column and what isn't allowed.
  New dependency: `acorn` 8.19.0.
- **Preview annotations are better protected.** The `rpf dev` page saves none in a read-only browser, and only a person's
  pace of them otherwise. A saved annotation can't be replaced by another with its id, recent ones are never cleaned up
  to make room, the order and the clean-up go by when rpf saved them, and the component folder in a record always comes
  from the workspace. A record saved from the page tells the agent to check with the user; one sent from Forge reads as
  before.

## 1.0.13 (2026-12-12)

- **Portals in global applications and plain Global.** `apps.ts` (new) reads an application's kind (`scoped`,
  `global-app`, `global`, `react-portal`) and display label from the instance's `/apps` rows, deriving both for older
  instances and manifests; it never resolves a scope name itself. `findApp` matches by sys_id, `global` (plain Global)
  or a scope name exactly one app holds (case-insensitive, as the instance compares; `Global` or any other spelling of
  `global` but the literal names every Global owner); a name several apps share reports the candidates (and `ambiguousCandidates`
  reads the instance's `ambiguous_app`). `offerableSets` / `setRefusal` leave Default sets out for both Global kinds;
  `suggestNamespace` / `namespaceProblemFor` pick and check a workspace namespace. Test: `test/apps.ts`.
- `forge.workspace.json`: the app entry is written as `{ id, name, scope, kind }` (`id` authoritative; `kind` derived
  for older manifests), and a top-level `namespace` (from `pull({ namespace })`) holds the component namespace new
  components take. `workspaceNamespace` (scaffold.ts) reads it, else the app's default; orientation's catalog and the
  workspace block use it instead of the scope name, and `resolveNewComponentId` takes it for bare keys.
- Labels instead of scope names: status, behind, push, capture and remote-write reports, pull and push refusals and
  the update-set coverage's other-app rows name the app by its label ("HR Portal · Global app"), never a bare `global`.
  portal.mjs names a global application by sys_id (`global` for plain Global).
- Pushes and creates show the dependency on React Portal the instance plans: the push dry run carries `dependency`
  (create, raise or none), and the create dry run keeps it on the plan. A push whose recorded update set is a Default
  set of a Global kind is refused; a pull offers only named sets for them. The create dry run never previews a Global
  kind's Default set.
- Guides: "Where portals live" (the three kinds, sys_ids, the named update set rule, ES5 server scripts, the
  namespace, the automatic dependency on React Portal and its minimum version, the two switches), plus `--app` by
  sys_id and `--namespace` in cli.md, the manifest fields in workspace.md and `ambiguous_app`,
  `needs_app_update_set` and `kind_disabled` in troubleshooting.md.

## 1.0.12 (2026-12-11)

- Lockstep release with the other rpf packages. No changes in this package.

## 1.0.11 (2026-12-11)
- Sign-in: a lock on the credentials file no longer signs you out. When a refreshed token couldn't be saved, the saved
  sign-in was cleared with "The saved sign-in expired"; now the fresh token is used from memory and saved a few seconds
  later. The saved sign-in is cleared only when the instance refuses the refresh token, not when it is unreachable or
  answers with a gateway error. Test: `test/token-save.ts`.
- `fs-replace.ts` (new): `renameRetry`, `replaceFile` and `replaceFolder`. Every file rpf writes through a temp file
  (credentials, tokens, profiles, references, Forge's lock, the update files) now waits out a short Windows lock
  (EPERM, EBUSY, EACCES) instead of failing. Test: `test/fs-replace.ts`.
- `rpf types` / `workspace_types`: refreshing `.forge/deps` keeps the old copies when the new ones can't be put in place.
- No console windows flash on Windows while a workspace is compared, merged or type-checked (git and tsc run hidden).
  `test/child-process.ts` keeps it that way.
- `build-message.ts` (new, no imports): `implementPrompt(path, content, phase?, kind?)` takes why a build message is
  sent (`first`, `again`, `continue`), each with its own first line, and says in every one that it is never approval to
  push or publish. `parseBuildMessage(text)` reads them back, older ones included. `plans.ts` still exports both.
- `stageHelper` needs the folder for its copy (`<home>/update`) and removes copies earlier updates left behind.
- `update/release-notes.ts` (new): a release's notes gathered from the packages' CHANGELOGs, for the update offer.
  `gatherReleaseNotes()` takes the offered version and the four before it, leaves out lockstep entries, tests and library
  internals, lists a change several packages name once, and groups by product part; `fetchReleaseNotes()` reads the
  public CHANGELOGs under one deadline and never throws. Test: `test/release-notes.ts`.

## 1.0.10 (2026-12-09)
- `dev/snapshot.ts` (new): ref snapshots of the agent browser's page. `DevPage.snapshot(options)` returns the
  accessibility tree as compact text lines with short refs (`- button "Save" [@e12] disabled`, indented by nesting).
  Test: `test/dev-snapshot.ts` (a synthetic page in headless Chrome; profiles under `RPF_TEST_TMP` when set).
  - The whole page: open shadow roots, same-process iframes and out-of-process iframes (each frame's own tree, in
    its own session; `DevPage` now auto-attaches out-of-process frames), up to 4 levels. No node cap: a snapshot
    longer than its budget (`maxChars`, default 16000) is cut at a line with a note on how to narrow it.
  - Refs map to a node in one document, stay the same across snapshots while it lives and are never reused within
    a page. A node replaced by a re-render falls back to the one node with the same role and name in its frame.
  - Options: `interactive` (controls only), `selector` (scope to every match of a ref or selector), `depth`,
    `compact`, `modal` (when a modal dialog is open only it is shown, unless `modal: false`).
  - Hints for unnamed and look-alike controls: `hint="icon:lucide-trash-2; testid:del-3; in:<row or card text>"`
    (icon class, image file, test id, name / id attributes, the surrounding text). Names that are script source
    (an inline script inside an unlabeled clickable element) are dropped.
  - Deltas: `delta: true` returns only the changed lines since the last snapshot with the same options (`+`, `-`,
    `~ … (was: …)`), or `unchanged`. `DevPage.observeBaseline()` / `observe()` give an act's changes, one line each
    (at most 30), or a "navigated" line.
  - `resolveTarget(page, target)`: one resolver for target strings, a ref (`@e12`) or a selector (CSS through shadow
    roots and same-origin iframes, `text=`, `role=`), returning the node, a remote object, and the frame session
    for out-of-process frames. Coded `TargetError`s: `ref_unknown`, `ref_stale` (the document changed, or the node
    is gone with no unique stand-in), `not_found`.
  - `DevPage.send(method, params, session?)`: protocol calls on the page or one of its frame sessions;
    `DevPage.frameSession(frameId)`.
- `dev/actionability.ts` (new): real click checks and form checks for the agent browser. `DevPage.click`, `hover`,
  `type`, `select` and the new `fill` and `check` take a selector, a ref (`@e12`, through `resolveTarget`) or a
  resolved target, and return an `ActionResult` (the element, toggle state, the field's value, `selected`,
  `warnings`). Test: `test/dev-actionability.ts` (a synthetic page in headless Chrome; profiles under `RPF_TEST_TMP`).
  - Before any input: the target must be attached, visible (no `display: none`, `visibility`, `opacity: 0` or zero
    size on it or an ancestor across shadow roots), enabled for clicks (`disabled`, a disabled fieldset,
    `aria-disabled`, `inert`, outside an open modal `<dialog>`), scrolled into view (instant, then up to 300 ms for
    layout to settle) and inside the viewport, and the topmost element at its click point, hit-tested through open
    shadow roots, same-origin iframes and out-of-process iframes (`DOM.getFrameOwner`). A refusal throws
    `ActionError` at once with a code (`not_visible`, `disabled`, `off_screen`, `covered`, `detached`, `not_found`,
    `ref_unknown`, `ref_stale`) and a message naming the cause: `<button#save> is covered by <div#consent-banner> at
    its click point (512, 700)`. Before this, clicks on hidden, disabled or covered elements "succeeded".
  - `type` (appends at the end; the focused field when no target) and `fill` (replaces; `''` clears; date, time,
    color and range inputs set through their value) refuse `not_editable`, `read_only` and `disabled`, read the value
    back and warn `value_changed: filled "12345678" → "1234-5678"` when a mask, `maxlength` or the page changed it.
    Password values are never echoed.
  - `check(target, checked)` sets a checkbox, radio, switch or toggle button (clicking its label when the input is a
    hidden styled one), leaves one already in that state alone, and reports `checked` / `pressed`; `click` reports
    the state of a toggle too. `not_checkable` for anything else, `state_unchanged` when the click didn't take.
  - `select` handles native `<select>` (value, label or text; `option_not_found` lists the options; disabled
    options refused) and ARIA comboboxes and listboxes: opens the combobox with a real click, finds its popup
    (`aria-controls`, else the newest visible listbox, portals included), types into the filter when the option
    isn't rendered yet, clicks the option with the same checks, reads the result back. `ambiguous` when a partial
    label matches several options, `not_selectable` for other elements; a popup it opened is closed on failure.

## 1.0.9 (2026-12-08)
- Studio Library parity (React Portal `.plans/studio-library.md` P6):
  - `searchCatalog` uses the instance's synonym and phrase groups when GET /catalog sends them (`synonyms`,
    `phrases`; React Portal 1.90+, generated from its `scripts/docs-api/synonyms.json`), so `search_catalog` and
    Studio's Library rank alike. The bundled `CATALOG_SYNONYMS` / `CATALOG_PHRASES` stay as the fallback for older
    instances; malformed groups are ignored.
  - `lookupApi` (`withUsage()`): a manifest entry's `sample` tree prints as `use`, the import and JSX Studio's
    Library shows (`discover/sample-jsx.ts`, a port of the Library's printer, Prettier style); `usages` (composition
    examples from seeded components) is capped at 3; `effects` passes through. Older manifests are unchanged.
  - Tests in `test/discovery.ts`.

## 1.0.8 (2026-12-06)
- `dev/guard.ts` (new, pure): the `rpf dev` proxy guards, closing the security audit's T2, T3 and T4 (2026-12-04).
  Test: `test/dev-guard.ts` (as functions and through a dev server against a fake instance, under Bun and Node).
  - T2: an instance response the browser could render as a document (HTML, XHTML, SVG, any XML type, or no type)
    now gets `Content-Security-Policy: sandbox; default-src 'none'` from the proxy (`isDocumentType()`,
    `PROXIED_DOCUMENT_CSP`). The instance's own CSP is still dropped, so before this an HTML answer from a scripted
    REST, or an SVG attachment, ran script as the dev origin with the proxied session. JSON, images, PDFs (Chrome's
    viewer stays), scripts and styles are unchanged, and the dev host's own pages and assets keep their own headers.
  - T3: the read-only browser's GraphQL check parses the request instead of matching `mutation` in the raw body
    (`graphqlRequestRefusal()`, graphql-js's parser): a JSON body, single or batched, and every `?query=` URL
    parameter (GET included). Every operation in every document must be a query; mutations and subscriptions are
    refused, and so is anything that isn't JSON, doesn't parse or has no operation. `data_graphql`'s guard
    (`graphqlRefusal()`) uses the same parser.
  - T4: read-only browsers no longer trust the HTTP method. A GET or HEAD the dev server would proxy passes only
    when it's a read rpf knows (`readOnlyGetRefusal()`, an allowlist): AMB, Table, Aggregate and Attachment API
    reads, GraphQL queries, the UI APIs record forms read through, Service Catalog item, category and catalog reads,
    React Portal's runtime read routes, `/sys_attachment.do?sys_id=` downloads and images. `/xmlhttp.do`
    (GlideAjax), other scripted REST GETs, `sys_action` / `sysparm_processor` / `sysparm_ck` parameters, and paths
    with `;`, `%2e`, `%2f`, `%5c` or a backslash (which Tomcat could route to another endpoint) are refused, as are
    GETs of rpf's POST-only server-call routes. In Forge, a refused GET goes to the same "Browser writes" approval
    as a refused write.
- New dependency: `graphql` 17.1.0 (only `graphql/language/parser` is imported).

## 1.0.7 (2026-12-05)

- Lockstep release with the other rpf packages (rpf-forge 1.0.7: the Build plan tab). No changes in this package.

## 1.0.6 (2026-12-05)

- `annotations/channel.ts` (new, pure): the preview annotation message channel shared by Forge, the component
  stage and the dev host page. Every message carries a per-session nonce (`annotateNonce()`, 128 random bits);
  `acceptAnnotateMessage()` takes a message only while a session is on, from the expected window, at the expected
  origin, with that nonce; `acceptAnnotateStart()` opens a session only from the parent window at a loopback origin
  (or the page's own, for the stage relay). Closes the security audit's T1 (2026-12-04): any script on the dev origin
  could post a `submit` and send a chat turn as the user. Test: `test/annotations.ts`.
- The stage's options form reads `enumNames` (the react-jsonschema-form convention) as select labels, after
  `oneOf` titles and `x-enum-labels`. Existing components such as `tfp/process-shell` use it. Test:
  `test/component-workspace.ts`.

- `dev/phase.ts` (new, pure): the dev server's startup phases (reading the workspace, signing in, the user and
  theme, compiling with done/total counts, opening the port), `devPhaseLabel()` ("Compiling components (3/12)…"),
  `devPhaseProgress()` and `DEV_READY_MESSAGE`. `startDevServer({ onPhase })` reports them as it boots, once per
  compiled component during the compile. Test: `test/dev-phase.ts`.

## 1.0.5 (2026-12-05)

- Synced `types/host-kit.d.ts` (React Portal 1.88.2): `utilities:dnd-kit` declares its exports (`@dnd-kit/core`,
  `@dnd-kit/sortable`, `CSS` and `useCombinedRefs` from `@dnd-kit/utilities`); `Input`, `Textarea`, `Label`,
  `InputGroupInput` and `InputGroupTextarea` take `ref`; `SelectValue` takes a render function as children and a
  `placeholder`. The `.forge/types/kit-libs.d.ts` shim of 1.0.4 is gone (its code too): a refresh deletes a leftover
  copy, which would now export `CSS` twice.

- `.forge/deps` follows type-only imports (`import type` / `export type … from`) one hop further than value imports
  (`TYPE_HOPS` = 3, the same 150-record cap): a type imported from a record past the second hop came from the `any`
  stub, which is an error (TS2709, "Cannot use namespace as a type") inside the copies. On SalesWon: 33 records (2 at
  hop 3), no TS2709 left. `typeOnlySpecifiers()` is exported. Test: `test/types.ts`.

- The agent browser (`rpf dev` tools, `rpf refs compare`, MCP `dev_*` / `ref_compare`) no longer fails to start
  right after the previous one closed. Closing now waits until the browser process is gone (killed after 2 s), and a
  launch whose browser exits at once (the profile still locked by the one before) is retried until the 20 s deadline.
  This was the flaky rpf-cli test "refs compare: text output leads with the source" (Publish run 47409561843: the
  second command's browser quit in 0.3 s). `test/dev-close.ts` waits for the closed streams instead of a fixed 200 ms.

- `workspace/import-targets.ts` (new, pure): where an import of component code points in a workspace, the compiler's
  and the editor config's rules as data. Relative files (the compiler's extensions, then `index.*`),
  `components:` / `utilities:<ns>/<key>` (the workspace folder, then `.forge/deps`), the host kit and
  `@portal/runtime` (their `declare module` line in `.forge/types`). `importTargets()`, `declareModuleLine()`,
  `specifierAt()` (the specifier under a column of a line). The base config's record `paths` come from its
  `RECORD_TARGETS`. Used by Forge's Ctrl/Cmd+click. Test: `test/types.ts`.

## 1.0.4 (2026-12-04)

- Workspace editor types (`workspace/types.ts`): VS Code's TypeScript now understands React Portal's import names in
  a local workspace (completions, hovers and go to definition on `components:*`, `utilities:*` and
  `@portal/runtime`).
  - `tsconfig.json` at the root: one line, `"extends": "./.forge/types/tsconfig.base.json"`. Written only when the
    workspace has none; a `tsconfig.json` or `jsconfig.json` of the user's own is never changed (a warning names the
    `extends` line to add). Skipping it (`tsconfig: false`, init's `--no-tsconfig`) is remembered in
    `.forge/types/state.json`. `tsconfig.json` joins `LOCAL_ONLY`, so it is never pushed and never reads as untracked.
  - `.forge/types/`: `tsconfig.base.json` (the instance compiler's options; `paths` map `components:<ns>/<key>` and
    `utilities:<ns>/<key>` to the workspace's `components/@<ns>/<key>/main.tsx`, then to `.forge/deps/`, and `react`,
    `react-dom` and their subpaths to the copied types), the host's `portal-runtime.d.ts` and `host-kit.d.ts`,
    `stubs.d.ts` (anything else is `any`) and `node_modules/` with React's types (`@types/react`, `@types/react-dom`,
    `csstype`) and the libraries `host-kit.d.ts` re-exports (`utilities:react-query` is `export * from
    '@tanstack/react-query'`): TanStack Query, Table and Virtual with their cores, and dnd-kit. Declarations,
    `package.json` and licenses only, no `.d.cts` or legacy builds; rewritten only when a version changes.
    `kit-libs.d.ts` declares `utilities:dnd-kit`'s exports while `host-kit.d.ts` declares that module without any (it
    goes away by itself once the host's file has them).
  - `.forge/deps/@<ns>/<key>/`: read-only copies of the records the workspace's components import but don't hold
    (two import hops, at most 150 records), read with `GET /component/source`, with `index.json` (revision, hop) and a
    README. A refresh replaces the set; a missing record is reported and typed as `any`; no access to component source
    or every read failing keeps the old copies.
  - `workspaceTypes()` is `rpf types` / MCP `workspace_types`; `check: true` (`typesStatus`) reports what is stale and
    writes nothing.
- `pull()` refreshes the editor types after every fresh, adopt and re-sync pull (`types: false` skips it, `deps:
  false` skips the copies, `tsconfig` as above); a dry run (`check`) and `git` write none. A types failure never fails
  the pull: it comes back as `types.error`.
- `check --tsc` / `workspace_check { tsc: true }` compiles with the same config: the root `tsconfig.json` when it
  extends the base, else the base. The `@app/*` second mapping is gone (it resolved the host kit's
  `components:button` to an app record named `button`), tsc runs from the workspace folder, and records outside the
  workspace are typed from their `.forge/deps` copies instead of `any` (made once when the workspace has none). The
  `.forge/tsconfig.json` and `.forge/stubs.d.ts` that older runs left are removed. It never writes the root config.
- The host declarations ship with rpf-core in `types/` (`portal-runtime.d.ts`, `host-kit.d.ts`), synced from React
  Portal's host by the TurboForge sync. New dependencies, the versions rpf-dev-host runs: `@types/react` and
  `@types/react-dom` 19.3.0, `@tanstack/react-query` 5.108.0, `@tanstack/react-table` 8.21.3, `@tanstack/react-virtual`
  3.14.26, `@dnd-kit/core` 6.3.1, `@dnd-kit/sortable` 10.0.0, `@dnd-kit/utilities` 3.2.2. `TYPE_PACKAGES`,
  `typePackageDirs()` and `copyTypePackage()` are exported for rpf's build.
- `rpf dev`'s compile passes `tsconfigRaw: {}` to esbuild, so no `tsconfig.json` (the workspace's, or one in a folder
  above) changes how components compile; the instance compiler reads none either.
- Guides: `workspace.md` ("Editor types (VS Code)", the folder layout) and `cli.md` (`rpforge types`, `check --tsc`).
- Tests: `test/types.ts` (the generated files and mappings, own / jsconfig / skipped root configs, the dependency
  copies against a fake instance, `tscCheck`, and TypeScript's language service over the fixture: resolution, no
  diagnostics, go to definition, hover, completions of the kit, `@portal/runtime`, `utilities:react-query` and
  `utilities:dnd-kit`); `test/component-workspace.ts` (a pull writes the types).

## 1.0.3 (2026-12-04)

- Update-set capture check: view rules, record header fields, form formatters and list cell renderers keep their
  legacy wire names (`x_312987_portal_view_rule`, `_record_field`, `_formatter`, `_cell_renderer`), but since React
  Portal 1.85.0 the rows live in `x_312987_portal_view_config` (a `kind` each), and their `sys_update_xml` entries are
  named after it. `captureTable()` maps the four names. Test: `test/capture.ts`.

- Update-set capture check (`workspace/capture.ts`, `rpf status` / the push plan's capture lines): criteria records
  keep their legacy wire names (`x_312987_portal_page_uc`, …`_no`), but since React Portal 1.80.0 the links live in
  `x_312987_portal_criteria_link`, and their `sys_update_xml` entries are named after it. `captureTable()` maps the 14
  legacy names, so criteria links no longer read "not captured". Test: `test/capture.ts`.

## 1.0.2 (2026-12-02)

- `listEvidence` (MCP `compare_list`, `rpf compare` lists) sorts newest first by `createdAt` instead of by id: two results saved in the same second came back in random order (a flaky CI failure in rpf-cli).

- Staying current (.plans/forge-repull.md in react-portal): `workspace/behind.ts` `behind()` answers "is this workspace
  behind its instance?" from one metadata read (`content=false`, no file content): the records the instance changed since
  the base (who and when), the records changed locally (`localChanges()`, local reads only) and which incoming changes
  collide with local edits. `pullPlan()` (`pull({ check: true })`) is the re-pull's dry run: what it takes, the conflicts it
  leaves, what it restores and keeps; it writes nothing. `resolve.ts` `resyncPlan()` holds the decisions both share.
- `status()` reports `behind` / `ahead` (records, conflicts on both sides) and `git`; the push dry run (and its conflict
  refusal) adds `behind`, `pullFirst`, `gitBehind` and `gitFirst` so front ends can say "pull first".
- The git upstream: `workspace/git-sync.ts` `gitSync()` (a quiet fetch, then behind / ahead of `@{u}` for the commits
  that touch the workspace folder, branch-wide counts, incoming files) and `gitPull()` (`git pull --ff-only`; refused
  when diverged). A pull that brings a new `forge.workspace.json` drops the stale `.forge/base/` (rebuilt from it and the
  instance), and an uncommitted, regenerated manifest gives way to the incoming one unless it holds local renames.
  `pull({ git: true })` runs it. Tests: `test/repull.ts`, `test/repull-git.ts` (local bare repo), shared fake instance
  `test/fixtures/fake-portal.ts`.
- Guides: "Staying current: behind the instance, behind git" in `references/workspace.md`; the new commands in
  `references/cli.md`.

## 1.0.1 (2026-12-01)

- React Portal sign-in: `checkOAuthClient()` asks the instance anonymously (a GET of `oauth_auth.do`) whether it has
  the oauth-code client and its redirect, so an instance without React Portal's client (`react-portal-forge-mcp`) is
  named before the browser opens: "This instance doesn't have React Portal's sign-in client…; use a custom OAuth client
  or basic auth". `loginWithCode()` runs it first (`check: false` skips it) and throws `oauth_client_missing` /
  `oauth_bad_redirect`; `assertOAuthClient()` and `oauthClientMessage()` are exported. New `FORGE_OAUTH_REDIRECT_URI`,
  `FORGE_OAUTH_CLIENT_LABEL` and `usesBuiltInClient()`; `describeAuth()` shows the built-in client as
  "oauth-code (React Portal sign-in)". A busy port 8765 names the likely cause (another sign-in waiting).
- `profileNameFor()` (a profile name from an instance's host) and `looksLikeInstance()`.
- `rpforgeIdentity()` and `RPFORGE_IDENTITY=dev`: the dev identity's rpf home defaults to `~/.rpforge-dev` instead of
  `~/.rpforge` (`RPFORGE_HOME` still wins), and `silenceReason()` keeps the npm update notice off for it.
  `rpforgeHome()` takes an optional environment and user folder (tests).

## 1.0.0 (2026-11-30)

- First release as its own repository, split out of the React Portal tooling with its history. Earlier changes are in
  the history of this repository and in [rpf's changelog](https://github.com/Quixomatic/rpf-cli/blob/main/CHANGELOG.md).
