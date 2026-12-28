import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

// Top-level `await import(self)` is a spec-level deadlock under the new
// pure-C++ module loader (Node prints an "unsettled top-level await" warning
// and exits). A static self-import yields the same namespace object without
// blocking evaluation on itself.
import * as Self from "./esModule.test.ts";

test("__esModule defaults to undefined", () => {
  expect((Self as any).__esModule).toBeUndefined();
});

test("__esModule is settable", () => {
  (Self as any).__esModule = true;
  expect((Self as any).__esModule).toBe(true);
  (Self as any).__esModule = false;
  expect((Self as any).__esModule).toBe(undefined);
  (Self as any).__esModule = true;
  expect((Self as any).__esModule).toBe(true);
  (Self as any).__esModule = undefined;
});

test("require of self sets __esModule", () => {
  expect((Self as any).__esModule).toBeUndefined();
  {
    const Self = require("./esModule.test.ts");
    expect(Self.__esModule).toBe(true);
  }
  expect((Self as any).__esModule).toBe(true);
  expect(Object.getOwnPropertyNames(Self)).toBeEmpty();
});

// Vitest takes a module for a transpiled one if `"__esModule" in module.default`, and then looks for all exports in there.
// The default export of zod is a namespace, so `import { z } from "zod"` was undefined. https://github.com/oven-sh/bun/issues/49751
test("__esModule is only in the namespace of a module that was required", async () => {
  using dir = tempDir("esmodule-in-namespace", {
    "inner.mjs": `export const object = 1;`,
    "outer.mjs": `import * as z from "./inner.mjs"; export * from "./inner.mjs"; export { z, z as default };`,
    "marked.mjs": `export const __esModule = true; export default 1;`,
    "main.mjs": `
      import { createRequire } from "node:module";
      import * as outer from "./outer.mjs";
      import * as marked from "./marked.mjs";
      const inner = outer.default;

      const isPrimitive = value => !(typeof value === "object" || typeof value === "function") || value == null;
      function interopModule(mod) {
        let defaultExport = "default" in mod ? mod.default : mod;
        if (!isPrimitive(defaultExport) && "__esModule" in defaultExport) mod = defaultExport;
        return mod;
      }
      const has = namespace =>
        [namespace.__esModule, "__esModule" in namespace, Reflect.has(namespace, "__esModule")].join();
      const objects = { outer, inner, proxy: new Proxy(inner, {}), heir: Object.create(inner) };
      // The JIT must not change an answer, nor take the one for an object as the one for the next.
      function count(object) {
        let count = 0;
        for (let i = 0; i < 2e4; i++) if ("__esModule" in object) count++;
        return count;
      }
      const print = title =>
        console.log(title, typeof interopModule(outer).z, ...Object.values(objects).flatMap(it => [has(it), count(it)]));

      print("import:");
      createRequire(import.meta.url)("./inner.mjs");
      print("require:");
      inner.__esModule = false;
      print("unset:");
      console.log("exported:", has(marked));

      const end = {};
      const closesCycle = { get has() { Object.setPrototypeOf(end, new Proxy(end, {})); } };
      Object.setPrototypeOf(end, new Proxy(Object.create(inner), closesCycle));
      console.log("cycle:", typeof ("__esModule" in end));
    `,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "main.mjs"], env: bunEnv, cwd: String(dir), stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout.trim().split("\n")).toEqual([
    `import: object ,false,false 0 ,false,false 0 ,false,false 0 ,false,false 0`,
    // require() returns the namespace that import gives, so Vitest's code is misled from here on.
    `require: undefined ,false,false 0 true,true,true 20000 ,true,true 20000 ,true,true 20000`,
    `unset: object ,false,false 0 ,false,false 0 ,false,false 0 ,false,false 0`,
    `exported: true,true,true`,
    `cycle: boolean`,
  ]);
  expect(exitCode).toBe(0);
});
