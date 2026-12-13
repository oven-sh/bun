// The paths are written, so the executable holds each of the files under every type that reads text as data.
const type = globalThis.neverSet ? "json" : "text";
const code = await import(globalThis.neverSet ? "./first.mjs" : "./second.mjs", { with: { type } });
const data = await import(globalThis.neverSet ? "./first.txt" : "./second.txt", {
  with: { type: globalThis.neverSet ?? "toml" },
});
console.log(JSON.stringify(code.default), JSON.stringify(data.default));
