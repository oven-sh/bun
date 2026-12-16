// Every `import source` of a file binds one WebAssembly.Module, also through re-exports and in a cycle. A plain import is still the path.
import { seenInCycle } from "./cycle.ts";
import source add from "./add.wasm";
// @ts-ignore
import path from "./add.wasm";
import source mul from "./mul.bin" with { type: "wasm" };
import * as stars from "./stars.mjs";

export function readSource() {
  return add;
}
const run = (module: any) => (new WebAssembly.Instance(module).exports.add as Function)(3, 4);
console.log(run(add), run(mul), typeof add, typeof path);
console.log(seenInCycle === add, Object.keys(stars), stars.shared === add, require("./late.mjs").default === add);
