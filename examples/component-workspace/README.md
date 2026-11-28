# A component workspace

Build components of one scoped application without a portal: no `portal.mjs`, just `components/@<ns>/<key>/`.

## Files

- `forge.workspace.json` with `"kind": "component"`. `rpf init --component` (or Forge's Component start) writes it
  and fills `instances` on the first pull: the app, the update set, the tracked component ids and their base state.
  Never edit it by hand. The empty `instances` here only shows the shape.
- `stage.json`: the component stage's presets per component (options, URL params, theme, light / dark, width).
  Committed, never pushed.
- `components/@example/greeting/`: one widget.

## The loop

1. New component: `scaffold_component { id: '<ns>/<key>', kind: 'widget' }` (MCP) or
   `rpf new component <ns>/<key> --kind widget`. It joins the tracked list.
2. Preview on the **stage**: `rpf dev` serves `/__rpf/stage` (a picker, the options form, params, theme, widths).
   Agents: `dev_stage { component: '<ns>/<key>', options: {…}, width: 'phone' }`, then `dev_open` with route
   `stage` (and `screenshot: true`).
3. `rpf check` / `workspace_check`: Prettier, the lint, the instance compiling every changed component, the push
   dry run.
4. Push into the workspace's app and update set: `rpf push` (two steps), or Push in Forge.
