import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

test("import() in a CommonJS file does not get what require() with a type left", async () => {
  using dir = tempDir("aot-path-required-as-text", {
    "package.json": `
      { "name": "path-required-as-text" }
    `,
    "data.json": `
      { "value": "parsed" }
    `,
    "a.test.cjs": `
      const { test } = require("bun:test");
      test("required as text", async () => {
        const text = require("./data.json", { type: "text" });
        console.log("first", typeof text.default, text.value);
        const again = await import("./data.json");
        console.log("second", typeof again.default, again.value);
        console.log("third", require("./data.json") === again ? "same" : typeof require("./data.json").default);
      });
    `,
  });
  const seenWith = async (...flags: string[]) => {
    const { stdout, exitCode } = await run([bunExe(), "test", ...flags, "./a.test.cjs"], String(dir), bunEnv);
    return { lines: stdout.split("\n").filter(line => /^(first|second|third) /.test(line)), exitCode };
  };
  const [plain, compiled] = await Promise.all([seenWith(), seenWith("--aot")]);
  expect(plain.lines).toContain("second object parsed");
  expect(compiled).toEqual(plain);
}, 120_000);
