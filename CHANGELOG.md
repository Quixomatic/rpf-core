# Changelog

All notable changes to @quixomatic/rpf-core. The public rpf packages are released in lockstep:
every release round gives all of them the same version.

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
