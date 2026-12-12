# rpforge command reference

`rpforge` (alias `rpf`) needs Node 24 or newer. `rpforge --help` and `rpforge <command> --help` list every flag; this
page covers what an agent needs.

## Global flags

They work before or after the command.

| Flag | Meaning |
|---|---|
| `-p, --profile <name>` | The profile to use (else `RPFORGE_PROFILE`, the workspace's instance, the default) |
| `--dir <folder>` | The workspace folder (default: the current folder and its parents); for a new pull, where it goes |
| `--json` | One JSON document on stdout, progress on stderr |
| `--no-interactive` | Never prompt: a missing answer is exit code 2 naming the flag that supplies it |
| `-y, --yes` | Accept plans and confirmations |
| `--dry-run` | Every write becomes a dry run |
| `-q, --quiet` | No progress output |
| `--no-color`, `--debug` | Plain output; stack traces on errors |

Without a terminal (an agent's shell, CI) rpforge never prompts, the same as `--no-interactive`.

## JSON and exit codes

With `--json` every command prints `{ "ok": true, "command": "...", ... }`. Workspace commands include `profile` and
`instance` and the same result object the Forge MCP's `workspace_*` tools return. Errors are
`{ "ok": false, "command": "...", "error": { "code", "message", "details" } }`.

| Exit code | Meaning |
|---|---|
| 0 | ok |
| 1 | refused, failed, a check that isn't ok, or open conflicts |
| 2 | usage or missing input |
| 3 | sign-in (401, login required, the credential store) |
| 4 | Forge is switched off on the instance (the kill switch), or the instance is incompatible |
| 5 | network |

## Profiles and health

| Command | What it does |
|---|---|
| `rpforge auth add https://dev12345.service-now.com --oauth --login` | React Portal sign-in: a profile named after the host, browser OAuth through the client React Portal installs, signed in right away. `--client-id` / `--redirect-uri` use your own client |
| `rpforge auth add dev --instance dev12345 --kind oauth-code` | Adds a profile. Kinds: `basic`, `oauth-password`, `oauth-client`, `oauth-code`, `bearer`, `apikey`, `mtls`, `session`. Secrets come from stdin, an environment variable or a hidden prompt, never a plain flag |
| `rpforge auth login dev` | Browser sign-in (oauth-code), or fetches a token now (other OAuth kinds) |
| `rpforge auth list` | Profiles and token state, never secrets |
| `rpforge auth use dev` | Sets the default profile |
| `rpforge auth status` | Which profile and why, who Forge runs as |
| `rpforge auth logout dev` | Revokes and forgets cached OAuth tokens |
| `rpforge doctor` | Local and instance health: sign-in, kill switch, capabilities, Forge API level, Global Helpers version, Prettier, installed skills. `--quick` skips the version checks |

Without a profile store (CI), the environment is a complete configuration: `RP_INSTANCE`, `FORGE_AUTH`, `RP_USER`,
`RP_PASSWORD`, `RP_TOKEN` and so on.

## New portals

`rpforge init` is a wizard; every question has a flag (`rpforge init --help`).

| Command | What it does |
|---|---|
| `rpforge init --no-interactive --app x_acme_hr --update-set "HR Portal (React Portal)" --name "HR Portal"` | The dry run: the instance's plan. Nothing is written |
| `rpforge init --no-interactive --app x_acme_hr --update-set "HR Portal (React Portal)" --name "HR Portal" --yes --request-id hr-1` | Creates the draft, pulls it into a workspace. The same `--request-id` on a retry replays instead of duplicating |
| `rpforge init --no-interactive --app x_acme_hr --new-update-set --name "HR Portal" --dry-run` | Plans a new update set too (needs Global Helpers 1.7.0+) |
| `rpforge init --answers-schema` | The JSON schema of an answers file |
| `rpforge init --answers init.json --no-interactive --yes` | Every answer from a file |
| `rpforge init --no-interactive --app <sys_id> --namespace hr-portal --update-set "HR Portal" --name "HR Portal"` | A portal in a global application: the app by sys_id, a named update set of it (Default sets are refused) and the component namespace. Plain Global: `--app global` |
| `rpforge init --save-answers init.json --no-interactive --app x_acme_hr --name "HR Portal"` | Writes the answers (no secrets) for reuse on another instance |

Useful answer flags: `--from template|portal|empty`, `--source <portal>`, `--pages all|none|<routes>`,
`--layout <uid>`, `--theme <key>`, `--theme-copy`, `--brand-color <color>`, `--brand-icon <lucide name>`,
`--footer <text>`, `--roles <list>`, `--out <folder>`, `--no-pull`, `--no-git`, `--no-skills`.

## App packs onto another instance

An app pack is a workspace folder (`portal.mjs`, `components/`, `themes/`, `assets/`) committed with its app.
The `seed` command puts it onto an instance that doesn't have the portal yet.

| Command | What it does |
|---|---|
| `rpforge seed ./hr-portal --no-interactive` | Preflight and the plan: the app exists, the update set, React Portal's version, every component the pack uses has a build, the pack's own components and themes are new, the slug is free; then the empty draft and the push, with one plan hash. Writes nothing |
| `rpforge seed ./hr-portal --no-interactive --new-update-set` | Plans a new update set ("<Portal name> (React Portal)") when the pack's set isn't on the target |
| `rpforge seed ./hr-portal --no-interactive --new-update-set --yes --plan-hash 79e144f4186f78d0` | Creates the update set and the empty draft, tracks the instance with an empty base and force-pushes the pack (compiles, one reprocess), all in that set |
| `rpforge seed ./hr-portal --no-interactive --app x_acme_test --slug hr-test --name "HR test" --update-set "HR test"` | Re-targets the pack (`portal.mjs` follows: slug, name, app, update set, its own `/site/<slug>` links) |
| `rpforge seed ./hr-portal --no-interactive --out ./hr-portal-prod` | Seeds a copy, for a pack that already tracks another instance |
| `rpforge seed ./hr-portal --no-interactive --yes` | On a pack that tracks the instance: finishes a seed whose push stopped, or reports nothing to push |

Seeds never publish and never delete. Records the empty draft made that the pack doesn't list stay on the instance
(`rpforge status` shows them as instance changes).

## Workspaces

| Command | What it does |
|---|---|
| `rpforge pull hr-portal --update-set "HR Portal (React Portal)"` | A fresh pull into `<folder>/<slug>` (`--out` for the exact folder). Inside a workspace, `rpforge pull` re-syncs it three ways. Read-only on the instance |
| `rpforge pull hr-portal --out ./hr --mode adopt --update-set "HR Portal (React Portal)"` | Adopts a folder that already has files (nothing overwritten; the instance becomes the base) |
| `rpforge status` | Behind / ahead of the instance and of git (fetched), local changes, instance changes (who and when), conflicts, renames, untracked files. Exit 1 with open conflicts |
| `rpforge status --quick` | One metadata read: how far behind the instance (and git) the workspace is, which incoming changes collide with your edits |
| `rpforge pull --check` | The re-pull's dry run: what it takes from the instance, the conflicts it leaves, the local changes it keeps |
| `rpforge pull --git` | Fast-forwards the workspace's git branch from its upstream (teammates' commits). Git first, then the instance, then push |
| `rpforge diff` | Unified diffs for files, field diffs for `portal.mjs` records |
| `rpforge diff page:home --against instance` | One entry against the instance now (`base`, `instance`, `local-instance`) |
| `rpforge resolve take-instance page:home` | The instance's version wins |
| `rpforge resolve take-local page:home` | Yours wins; the next push writes it over the instance |
| `rpforge resolve merge components/@acme/order-card/main.tsx` | Files through `git merge-file`, records field by field |
| `rpforge check` | Prettier, the lint, the instance compile of changed components, the push dry run. Writes nothing |
| `rpforge check --tsc` | Adds `tsc --noEmit` with the workspace's editor config (`tsconfig.json`, the host's types, the `.forge/deps` copies; informational) |
| `rpforge types` | Writes the editor types (`tsconfig.json` when missing, `.forge/types/`) and refreshes `.forge/deps` (read-only copies of imported records). `--no-deps` stays offline; `--check` reports what is stale. Every pull does it too (`--no-types` skips) |
| `rpforge check --update-set` | Adds update-set coverage (needs read access to update sets, normally admin) |
| `rpforge push --no-interactive` | The dry run: the plan and its `planHash` |
| `rpforge push --plan-hash 3f9c2a7e` | Writes exactly that plan; refused if anything changed since |
| `rpforge push --yes` | Dry run, then push it if it succeeds (only when the user asked for a direct push) |
| `rpforge push --force --yes --confirm hr-portal` | Makes the instance match the files, overwriting instance changes (listed in the dry run, saved under `.forge/overwritten/`). Only when the user asks |
| `rpforge push --remove-files components/@acme/order-card/old-row.tsx` | Also deletes those source files on the instance |
| `rpforge push --reprocess` | Finishes an interrupted push (owed compiles and the reprocess) |
| `rpforge rename page:pipeline page:deals` | Renames a record so the push updates it (same sys_id) |
| `rpforge new component acme/order-card --kind widget` | Scaffolds `components/@acme/order-card/` in the house style |

Keys, as `status` lists them: `page:<route>`, `variant:<route>#<key>`, `panel:<key>`, `menu:<key>`,
`item:<menu>/<label>`, `placement:<owner>/<key>`, `component:<ns>/<key>`, `theme:<key>`, or a file path.

## Lookups (read-only)

| Command | What it does |
|---|---|
| `rpforge portals` | Portals: slug, name, draft or live, owning app |
| `rpforge components order` | Search the component catalog (name, unique id, description) |
| `rpforge components --kind primitive --limit 300` | Every primitive (`widget`, `primitive`, `block`, `layout`, `utility`) |
| `rpforge components get app/record-list` | Import specifier, options schema, defaults, regions, exports |
| `rpforge docs page variants` | Search the guide and API reference: path, title, snippet |
| `rpforge docs read concepts/page-variants` | Print a page |
| `rpforge docs read authoring/styling --heading "Cascade layers"` | Print one section |
| `rpforge api useTableQuery` | Exact API reference for a hook or function |
| `rpforge api components:dialog` | A host-kit module and its exports |
| `rpforge api components:app/record-form` | A record component's props |
| `rpforge patterns <intent>` | Patterns for what you build: primitives, data, examples, first pitfalls (no intent: every pattern) |
| `rpforge patterns show list-page` | A pattern's example page live (or a page: `portal:route`): layout, regions, placements with full options |
| `rpforge catalog <words>` | The kit and every component ranked by meaning, with synonyms (`--kind`, `--area`, `--refresh`) |
| `rpforge usage app/list-view` | Where a component is placed, with each placement's options |
| `rpforge data tables <words>` | Tables you can read whose name or label matches (`--scope`, `--extends`) |
| `rpforge data table <name>` | Fields, types, references, choices with labels, the extends chain |
| `rpforge data query <table> [query]` | Count and rows (≤ 20) as you through the Table API (like `now-sdk query`); every term checked (`--fields`, `--order-by`, `--display-value`, `--offset`) |
| `rpforge data sample <table> [query]` | A few records (≤ 5, display values) |
| `rpforge data relations <table>` | Inbound references, many-to-many tables, related lists |
| `rpforge data stats <table> [query] --group-by state` | Counts, per value with `--group-by` |
| `rpforge data graphql '<query>'` | A GraphQL query as you (`@file` or `-` for stdin; mutations refused) |
| `rpforge themes` | Themes and presets, which portals use them |
| `rpforge themes get ocean-breeze` | A theme's `tokens.json` and `theme.css` |
| `rpforge themes generate --color "#2563eb"` | Contrast-checked light and dark tokens from a brand color, made locally |

## Skills and the MCP server

| Command | What it does |
|---|---|
| `rpforge skills install` | Copies these skills into the project's `.claude/skills/` |
| `rpforge skills install --global` | Into `~/.claude/skills/` |
| `rpforge skills update` | Brings installed skills up to this rpforge; files you edited are reported and left alone |
| `rpforge skills update --force` | Overwrites edited files, saving yours as `<file>.orig` |
| `rpforge skills list` | What ships, and what's installed where |
| `rpforge mcp --profile dev` | The Forge MCP server on stdio (`claude mcp add forge -- rpforge mcp --profile dev`) |
