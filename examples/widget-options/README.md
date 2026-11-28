# Widget options: schema, defaults and the options prop

A widget with no server script whose behavior is entirely placement options.

## Files

- `options.schema.json`: JSON Schema that drives the page designer's form. Shown here: a plain string, a textarea
  (`format: "textarea"`), an enum with quick-value buttons (`x-presets`), a color that becomes a CSS variable on the
  placement (`format: "color"` + `x-css-var`), and a boolean.
- `component.json` `defaults`: the default options object. Effective options are the defaults overlaid (shallowly) by
  the placement's `options`.
- `main.tsx`: reads `options` from its props. No `serverMode`, so no server script runs.

## In portal.mjs

```js
{ key: 'maintenance', c: 'example/notice-banner', order: 50, options: { tone: 'warning', dismissible: true } }
```

## Notes

- Write full Tailwind class names (`TONES` maps a tone to its classes); a class built at runtime (`'bg-' + tone`) is
  invisible to the compiler.
- Anything that grants authority (a table, a query) should be `"x-embed": "server"` so only a parent's server script
  can set it.
