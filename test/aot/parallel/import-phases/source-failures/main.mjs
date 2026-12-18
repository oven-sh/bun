// A module without a source is not run by a source phase import, and a later import() runs it once.
const hidden = value => JSON.parse(JSON.stringify(value));
const calls = {
  esm: () => import.source("./esm.mjs"),
  cjs: () => import.source("./cjs.cjs"),
  json: () => import.source("./data.json"),
  builtin: () => import.source("node:fs"),
  bun: () => import.source("bun"),
  "as text": () => import.source("./invalid.wasm", { with: { type: "text" } }),
  "as bytes": () => import.source("./invalid.wasm", { with: { type: "bytes" } }),
  "esm by name": () => import.source(hidden("./esm.mjs")),
  "cjs by name": () => import.source(hidden("./cjs.cjs")),
  statement: () => import("./statement.mjs"),
};
for (const [name, call] of Object.entries(calls)) {
  await call().catch(error => console.log(name, error.name, error.code, error.message.replace(/file:.*\//, "file:")));
}
await import.source("./invalid.wasm").catch(error => console.log(error.name));
await import.source("./missing.wasm").catch(error => console.log(error.code));
await import.source("./invalid.wasm", hidden(1)).catch(error => console.log(error.name));
await import("./esm.mjs");
await import("./cjs.cjs");
