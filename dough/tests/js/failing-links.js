// What is left of a graph that could not be linked, and names that Bun's transpiler takes away.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "failing-links-"));
const files = {
  "first.mjs": `import "./second.mjs"; import { none } from "./leaf.mjs"; console.log("first", none);`,
  "second.mjs": `import "./first.mjs"; console.log("second");`,
  "leaf.mjs": `export const some = 1;`,
  "passes.mjs": `export { default as it } from "./leaf.mjs";`,
  "importer.mjs": `import * as names from "./thrower.cjs"; console.log("importer", Object.keys(names).length);`,
  "thrower.cjs": `exports.value = 1; queueMicrotask(() => require("./importer.mjs")); throw new Error("thrower");`,
  "names.js": `
    const show = f => console.log(JSON.stringify(f.name), f, f.bind(null).name);
    function returned() { const f = () => {}; return f; }
    function handed() { const f = function () {}; show(f); }
    function stored() { let g; const f = () => {}; g = f; return g; }
    function keyed() { const f = async () => {}; return { key: f }; }
    function twice() { const f = () => {}; show(f); return f; }
    function later() { const f = () => {}; console.log("between"); return f; }
    const outermost = () => {};
    show(outermost), show(returned()), handed(), show(stored()), show(keyed().key), twice(), show(later());`,
};
for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);

for (const name of ["first.mjs", "second.mjs", "first.mjs", "passes.mjs", "importer.mjs", "names.js"]) {
  await import(join(dir, name)).then(
    () => console.log(name, "is there"),
    e => console.log(name, e.name, e.message.replace(dir, "")),
  );
}
rmSync(dir, { recursive: true });
