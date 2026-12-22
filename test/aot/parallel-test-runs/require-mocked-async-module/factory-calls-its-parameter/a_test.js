// require() of a mocked async module whose factory calls its parameter.
import { test, vi } from "bun:test";
const lines = [];
let open;
globalThis.gate = new Promise(resolve => {
  open = resolve;
});
test("a later import gets the mock", async () => {
  open();
  vi.doMock("./kiln.mjs", async original => {
    lines.push("factory called");
    const real = await original();
    lines.push("factory has it");
    return { look: () => "stand-in over " + real.look() };
  });
  try {
    lines.push("require gave " + Object.keys(import.meta.require("./kiln.mjs")).join());
  } catch (error) {
    lines.push("require threw " + error.name);
  }
  open();
  lines.push(
    "an import gave " +
      (await import("./kiln.mjs").then(
        it => it.look(),
        error => error.name,
      )),
  );
  console.log(lines.join(" > "));
});
