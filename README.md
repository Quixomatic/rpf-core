# rpf-core

`@quixomatic/rpf-core` is the shared core of the rpf tools for React Portal. React Portal is a ServiceNow application
for building portals with React. The application is a paid product, sold separately; the rpf tools that work with it
are free and MIT-licensed.

rpf-core holds what the [rpf CLI](https://github.com/Quixomatic/rpf-cli), its
[MCP server](https://github.com/Quixomatic/rpf-mcp) and [Forge](https://github.com/Quixomatic/rpf-forge) have in
common: instance profiles and sign-in with an encrypted credential store, the Forge API client, discovery, local
workspaces (pull, status, diff, check, push), plans, design references, compare, component templates, the Claude Code
guides (skills) and the examples. It ships as TypeScript source and is meant to be bundled into a tool. To use React
Portal from the terminal, install [`@quixomatic/rpf`](https://www.npmjs.com/package/@quixomatic/rpf) instead.

## Requirements

- Node 24 or newer. Bun 1.4 or newer to run the TypeScript directly (tests, scripts).
- A ServiceNow instance with React Portal installed and Forge enabled, and a user with a React Portal Studio role.
  Every call runs as that user through the instance's Forge API (`/api/x_312987_portal/rp_forge`) and read-only Table
  API calls, so the user's roles decide what works.

## Install

```sh
npm i @quixomatic/rpf-core
```

The package is TypeScript with `.ts` import specifiers and a `#src/*` import map. Load it through something that
compiles TypeScript: a bundler (rpf bundles it with esbuild into one ESM file), Vite, or Bun. Node's type stripping
does not apply to files inside `node_modules`.

## Usage

The root export re-exports the sign-in and client layer: errors, config, transport, auth, client, login, compat,
profiles, the workspace layout and formatting. Everything else is imported by path.

```ts
import { ForgeClient, checkForgeApi, resolveConfig } from '@quixomatic/rpf-core';
import { listExamples } from '@quixomatic/rpf-core/examples.ts';

// A saved profile (as `rpf auth add` writes it), else RP_* environment variables.
const { config } = resolveConfig({ profile: 'dev' });
const client = new ForgeClient(config);

const status = await client.get('/status');
console.log(checkForgeApi(status).message);

for (const e of listExamples()) console.log(e.id, e.title);
```

### What's inside

| Area | Where | What |
|---|---|---|
| Settings and sign-in | `config.ts`, `auth.ts`, `login.ts`, `transport.ts` | `RP_*` / `FORGE_*` settings into one `Config`; eight sign-in kinds (`basic`, `oauth-password`, `oauth-client`, `oauth-code` with PKCE, `bearer`, `apikey`, `mtls`, `session`); token cache and refresh |
| Profiles and credentials | `profiles/` | Named profiles in `~/.rpforge/config.json` (`RPFORGE_HOME` moves the folder; `RPFORGE_IDENTITY=dev`, set by workspace dev runs, makes the default `~/.rpforge-dev`). Secrets and OAuth tokens live in one AES-256-GCM file, `credentials.enc`, whose key sits in the OS keyring. Without a keyring (CI, containers), `RPFORGE_KEY_SOURCE=env` takes the key from `RPFORGE_ENCRYPTION_KEY` (base64, 32 bytes) |
| Forge API client | `client.ts`, `compat.ts`, `errors.ts` | `ForgeClient`: authenticated requests with one retry after a 401, Table API reads, GraphQL queries; the Forge API level check |
| Discovery | `discover/`, `orient.ts`, `reuse.ts` | Catalog search, data lookups (tables, fields, validated encoded queries, counts), patterns, instance features; the orientation document; the reuse report |
| Local workspaces | `workspace/` | Pull, three-way status, diff, resolve, check, push (dry run, then the push of exactly that plan), rename, seed |
| Create and templates | `create/` | The new draft portal plan, component scaffolds and their templates |
| `rpf dev` | `dev/` | The local preview server: components compiled with esbuild, the Tailwind sheet, the instance session, the component stage |
| Plans | `plans.ts`, `plans-*.ts` | Plan file checks and parity checklists |
| References and compare | `refs/`, `compare/`, `annotations/` | Design references and page captures, comparisons in layers (source values, computed styles, pixels), preview annotations |
| Color | `color/` | Contrast-checked light and dark themes from a brand color |
| Guides and examples | `guides.ts`, `examples.ts`, `guides/`, `examples/` | The `react-portal` and `react-portal-theme` Claude Code skills, and small complete examples in the workspace formats |
| Housekeeping | `update/`, `forge-lock.ts` | The update check, one Forge per rpf home |

The examples: `widget-server-user`, `widget-options`, `primitive-and-utility`, `header-slot-widget`, `layout-regions`,
`portal-list-page`, `portal-record-page`, `side-panel`, `theme`, `component-workspace` (see `examples/index.json`).

## How it fits

| Repository | npm | What |
|---|---|---|
| [rpf-core](https://github.com/Quixomatic/rpf-core) (this one) | `@quixomatic/rpf-core` | The shared core, TypeScript source |
| [rpf-dev-host](https://github.com/Quixomatic/rpf-dev-host) | `@quixomatic/rpf-dev-host` | The browser host behind `rpf dev` |
| [rpf-mcp](https://github.com/Quixomatic/rpf-mcp) | bundled in `@quixomatic/rpf` (not on npm) | The Forge MCP server |
| [rpf-cli](https://github.com/Quixomatic/rpf-cli) | `@quixomatic/rpf` | The `rpf` command |
| [rpf-forge](https://github.com/Quixomatic/rpf-forge) | `@quixomatic/rpf-forge` | `rpf forge`, the local agent workspace (add-on) |
| [rpf-desktop](https://github.com/Quixomatic/rpf-desktop) | not on npm | React Portal Forge, the desktop app |

The CLI bundles rpf-core, rpf-mcp and the rpf-dev-host build, so `@quixomatic/rpf` is the one package most people
install. Forge is an add-on installed next to it. The desktop app bundles rpf and rpf-forge. All public packages are
released in lockstep with the same version (1.x).

## Contributing / development

The rpf repositories are developed side by side in one folder, linked by a pnpm workspace:

```yaml
# pnpm-workspace.yaml, in the folder that holds the checkouts
packages:
  - rpf-core
  - rpf-dev-host
  - rpf-mcp
  - rpf-cli
  - rpf-forge
  - rpf-desktop
nodeLinker: hoisted
```

`pnpm install` at the workspace root links them; dependencies between the packages are `workspace:*` (publishing
replaces them with the exact version). The package scripts run with Bun, so install Bun 1.4+ as well.

- **Imports.** A repository's own code is imported through the `#src/*` alias (package.json
  `"imports": { "#src/*": "./src/*" }` plus the matching tsconfig `paths`), never through `../` chains. Other packages
  are imported by name, e.g. `@quixomatic/rpf-core/workspace/pull.ts`.
- **Style.** Prettier with the shared `.prettierrc.json`: semicolons, single quotes, 4 spaces, 120 columns. JSDoc on
  every function.
- **Changelog.** Every change gets a `CHANGELOG.md` entry.
- **Synced files.** `src/discover/discovery-rules.ts`, `src/create/component-id.ts` and `test/fixtures/host-color.js`
  are copies of React Portal's own files (listed in `.sync-manifest.json`). Don't edit them here; `pnpm sync:check`
  fails on hand edits.

Scripts:

| Script | What |
|---|---|
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm test` | The unit tests (profiles, workspaces, discovery, plans, refs, compare, the Forge lock, …) |
| `pnpm test:discovery`, `test:refs`, `test:compare`, `test:color` | One area's tests |
| `pnpm sync:check` | Checks that the synced files are untouched |

## License

MIT © TurboForge LLC (see [LICENSE](./LICENSE)). React Portal itself, the ServiceNow application, is a separate
proprietary product and is not part of this package.
