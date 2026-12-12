import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// vi.doMock() with { spy: true } imports the original of a module that is loaded already. The next test file require()s the module before that import has finished: a file below it takes long to parse.

const functions = Array.from(
  { length: 50_000 },
  (_, i) => `function unused${i}(a, b) { return a + b * ${i} + "x".length; }`,
);

test("require() of it finishes the load", async () => {
  using dir = tempDir("aot-spy-load", {
    "package.json": "{}\n",
    "bunfig.toml": `[test]\npreload = ["./setup.ts"]\n`,
    "setup.ts": `import { beforeEach, mock, vi } from "bun:test";
mock.module("rate", () => ({ rate: () => "preload" }));
beforeEach(() => void vi.doMock("rate", { spy: true }));
await import("rate");
`,
    "node_modules/rate/package.json": `{ "name": "rate", "version": "1.0.0", "type": "module", "main": "index.js" }\n`,
    "node_modules/rate/index.js": `import { one } from "./slow.js";\nexport const rate = () => "rate " + one;\n`,
    "node_modules/rate/slow.js": `export const one = 1;\n${functions.join("\n")}\n`,
    "read.cjs": `const it = require("rate");\nexports.read = () => it.rate();\n`,
    "a.test.ts": `import { jest, test } from "bun:test";
test("a", async () => {
  jest.dontMock("rate");
  for (let i = 0; i < 100; i++) await new Promise(resolve => setImmediate(resolve));
});
`,
    "b.test.ts": `import { test } from "bun:test";
import read from "./read.cjs";
test("b", () => console.log("HEARD", read.read()));
`,
  });
  const runs = Array.from({ length: 4 }, () =>
    run([bunExe(), "test", "--aot", "./a.test.ts", "./b.test.ts"], String(dir), bunEnv),
  );
  for (const { stdout, stderr, exitCode } of await Promise.all(runs)) {
    expect(stderr).not.toContain("require() async module");
    expect(stdout).toContain("HEARD rate 1");
    expect(exitCode).toBe(0);
  }
});
