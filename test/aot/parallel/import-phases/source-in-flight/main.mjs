// A statement needs its source at once, also at every step of an import.source() of the same file.
import path0 from "./0.wasm";
import path1 from "./1.wasm";
import path2 from "./2.wasm";
import path3 from "./3.wasm";
import path4 from "./4.wasm";

const cases = [
  [path0, () => require("./0.mjs")],
  [path1, () => require("./1.mjs")],
  [path2, () => require("./2.mjs")],
  [path3, () => require("./3.mjs")],
  [path4, () => require("./4.mjs")],
];
for (const [steps, [path, load]] of cases.entries()) {
  const call = import.source(path);
  for (let step = 0; step < steps; step++) await 0;
  console.log(steps, load().default === (await call));
}
