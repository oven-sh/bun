// node:zlib calls process.binding() when it starts. The function that stands there require()s a mocked module, so the factory of the mock
// is called while node:zlib isn't done. front.mjs imports node:zlib too, and the plugin has its text at once.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

test.concurrent.each(["zlib", "cluster"])("the modules around it load: node:%s", async name => {
  using dir = tempDir("aot-mock-factory-in-built-in-module", {
    "plugin.mjs": `
      import { readFileSync } from "node:fs";
      const front = import.meta.dir + "/front.mjs";
      Bun.plugin({
        name: "front",
        setup(build) {
          build.onLoad({ filter: /front\\.mjs/ }, () => ({ contents: readFileSync(front, "utf8"), loader: "js" }));
        },
      });
    `,
    "front.mjs": `import * as module from "node:${name}"; console.error("LOG front", Object.keys(module).length > 0);`,
    "replaces.cjs": `
      const { binding } = process;
      process.binding = function (name) {
        process.binding = binding;
        console.error("LOG mocked", require("./mocked.mjs?disk").value);
        return binding.call(this, name);
      };
      console.error("LOG required", Object.keys(require("node:${name}")).length > 0);
    `,
    "behind.mjs": `import "./replaces.cjs"; console.error("LOG behind");`,
    "mocked.mjs": `export const value = 1;`,
    "other.mjs": `export const value = 1;`,
    "a.mjs": `
      import "./front.mjs?disk";
      import "./behind.mjs";
      import { value } from "./mocked.mjs?disk";
      console.error("LOG a", value);
    `,
    "a.test.mjs": `
      import { mock, test } from "bun:test";
      test("loads", async () => {
        mock.module("./other.mjs?disk", () => ({ value: 2 }));
        await import("./other.mjs?disk");
        mock.module("./mocked.mjs?disk", () => ({ value: 2 }));
        await import("./a.mjs");
      });
    `,
  });
  const { stderr, exitCode } = await run([bunExe(), "test", "--aot", "--preload", "./plugin.mjs"], String(dir), bunEnv);
  expect(stderr.split("\n").filter(line => line.startsWith("LOG "))).toEqual([
    "LOG mocked 2",
    "LOG required true",
    "LOG front true",
    "LOG behind",
    "LOG a 2",
  ]);
  expect(exitCode).toBe(0);
});
