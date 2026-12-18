import { expect, test } from "bun:test";
import { tempDir } from "harness";
import { join } from "path";

// A bundle that leaves a function of the runtime out doesn't make room for the globals that the function names.
test("a variable named like a global keeps its name", async () => {
  using dir = tempDir("names-of-the-runtime", {
    "entry.js": `export { default } from "./sets.cjs";`,
    "sets.cjs": `var Set = globalThis.Set, Map = globalThis.Map; module.exports = [new Set(), new Map()];`,
  });
  const built = await Bun.build({ entrypoints: [join(String(dir), "entry.js")], target: "bun" });
  const text = await built.outputs[0].text();
  expect(text).toContain("new Set");
  expect(text).not.toMatch(/\b(Set|Map)\d/);
});
