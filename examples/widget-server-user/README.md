# Widget with a server script: the signed-in user

A widget whose `server.js` reads the current user's `sys_user` record with `GlideRecordSecure`, and whose `main.tsx`
shows it through `useServer()` with a pending state.

## Files

- `component.json`: `kind: "widget"`, `placeable: true`, **`serverMode: "on-load"`** (the workspace file's spelling;
  the record field is `server_mode`). `server.js` runs only when `serverMode` is set: `on-load` runs it before the
  first render and on every client call, `on-demand` only when the client calls `server.get / update / refresh`.
- `server.js`: an IIFE that fills `data`. `input` is the client's call input, `options` the placement's effective
  options, `data` starts empty on every call.
- `main.tsx`: `useServer()` returns `{ data, pending, error, server }`. `data` is undefined until the first result.
- `options.schema.json` + `defaults` in `component.json`: one boolean option, read by both sides.

## Notes

- Only the name? `useUser()` from `@portal/runtime` has it on the client with no server script. The server version is
  for fields beyond it, read with the visitor's ACLs.
- Start a component from it: `scaffold_component { id: '<ns>/<key>', from: 'widget-server-user' }` (MCP) or
  `rpf new component <ns>/<key> --from widget-server-user`.
