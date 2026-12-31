import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// vi.resetModules(), then a require() of a CommonJS file whose exports are getters.
const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));
async function both(files: Record<string, string>, args: string[]) {
  using dir = tempDir("aot-require-after-reset", { "package.json": "{}\n", ...files });
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "test", ...args], String(dir), bunEnv),
    run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
  ]);
  return { plain, compiled };
}

const lib = `const run = (globalThis.runs = (globalThis.runs ?? 0) + 1);\nObject.defineProperty(exports, "word", { enumerable: true, get() { console.log("HEARD getter of run", run); return "word"; } });\n`;
const imported = `import { test, vi } from "bun:test";\ntest("a", async () => { console.log("HEARD", (await import("./lib.cjs")).word); vi.resetModules();`;
const required = `console.log("HEARD", require("./lib.cjs").word);`;

test("in the same test file", async () => {
  const { plain, compiled } = await both({ "lib.cjs": lib, "a.test.js": `${imported} ${required} });\n` }, [
    "./a.test.js",
  ]);
  expect(heardIn(plain.stdout)).toEqual(["HEARD getter of run 1", "HEARD word", "HEARD getter of run 2", "HEARD word"]);
  expect(heardIn(compiled.stdout)).toEqual(heardIn(plain.stdout));
});

test("in the next test file", async () => {
  const { plain, compiled } = await both(
    {
      "lib.cjs": lib,
      "a.test.js": `${imported} });\n`,
      "b.test.js": `import { test } from "bun:test";\ntest("b", () => { ${required} });\n`,
    },
    ["./a.test.js", "./b.test.js"],
  );
  expect(heardIn(plain.stdout)).toEqual(["HEARD getter of run 1", "HEARD word", "HEARD getter of run 2", "HEARD word"]);
  expect(heardIn(compiled.stdout)).toEqual(heardIn(plain.stdout));
});
