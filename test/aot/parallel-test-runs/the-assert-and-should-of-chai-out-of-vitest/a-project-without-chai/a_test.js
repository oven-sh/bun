import { expect, test } from "wrap";
import * as all from "vitest";
export * from "vitest";

const said = error => (error.name + ": " + error.message).replaceAll(import.meta.dir, "<project>");

test("a file that takes neither name loads without chai", async () => {
  const loaded = await import("vitest");
  const self = await import("./a_test.js");
  console.log("assert: " + typeof all.assert + ", " + typeof loaded.assert + ", " + typeof self.assert);
  console.log("one module: " + (loaded === all) + ", test: " + (self.test === test));
  expect(loaded.test).toBe(test);
});

test("only a named import fails as it is loaded", async () => {
  console.log("out of the package: " + (await import("./takes-of-package.js").then(() => "loaded", said)));
  console.log("export { assert }: " + (await import("./takes-of-export.js").then(() => "loaded", said)));
  console.log("a named import: " + (await import("./takes-by-name.js").then(() => "loaded", said)));
  expect(() => all.assert(true)).toThrow('need the package "chai"');
});
