import { assert, expect, test } from "vitest";
import * as all from "vitest";
import whole, * as beside from "vitest";
import * as chai from "chai";
import { again, every, should } from "./names.ts";
import * as own from "./own.ts";

test("each way to the names gives those of chai", async () => {
  const name = "vitest";
  const loaded = await import("vitest");
  const byTemplate = await import(`vitest`);
  const byChoice = await import(process.argv.length > 0 ? "vitest" : "bun:test");
  const byConstant = await import(name);
  console.log("a namespace: " + (all.assert === chai.assert) + ", " + (all.should === chai.should));
  console.log("a namespace beside a default: " + (beside.assert === assert) + ", " + typeof whole);
  console.log("export { assert as again }: " + (again === assert) + ", " + (should === chai.should));
  console.log("export * as every: " + (every.assert === assert) + ", " + (every.test === test));
  console.log("import(): " + (loaded.assert === assert) + ", " + (byTemplate.assert === assert) + ", " + (byChoice.assert === assert));
  console.log("import() of a constant that the transpiler writes in its place: " + (byConstant.assert === assert));
  console.log("one module: " + (loaded === all) + ", " + (every === all) + ", " + (beside === all));
  console.log("export * beside the file's own name: " + own.assert + ", " + (own.should === chai.should) + ", " + (own.test === test));
  console.log("the names above those of the default: " + Object.keys(all).filter(name => !(name in all.default)).join(" "));
  expect(all.test).toBe(test);
});
