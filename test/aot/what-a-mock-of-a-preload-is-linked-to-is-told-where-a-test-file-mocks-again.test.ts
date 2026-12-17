import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// In `bun test` what is linked to the mock that a preload laid over a file keeps that mock where a test file mocks the file again. Where a compiled run gives it the file instead, it names the file.
const head = `import { afterEach, beforeAll, beforeEach, mock, test, vi } from "bun:test";\nimport { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);\nconst ask = async (who, load) => {\n  try {\n    const got = await load();\n    console.log("SAID", who, got.rate ? got.rate() : got.price);\n  } catch (error) {\n    console.log("SAID", who, "threw", error.message.slice(0, 24));\n  }\n};\n`;
const rates = `globalThis.times = (globalThis.times ?? 0) + 1;\nconsole.log("SAID ran rates.cjs", globalThis.times);\nexports.price = "written " + globalThis.times;\n`;
const bill = `import { price } from "./rates.cjs";\nconsole.log("SAID ran bill.mjs", price);\nexport const rate = () => price;\n`;
const setups = {
  "the preload's own import": [
    `import { price } from "./rates.cjs";\nconsole.log("SAID preload", price);\n`,
    "./rates.cjs",
  ],
  "a module that the preload imports": [
    `import { rate } from "./bill.mjs";\nconsole.log("SAID preload", rate());\n`,
    "./bill.mjs",
  ],
};
const mocks = {
  "vi.doMock()": ["", `vi.doMock("./rates.cjs", () => ({ price: "second" }));`],
  "vi.mock()": [`vi.mock("./rates.cjs", () => ({ price: "second" }));\n`, ""],
};
const saidIn = (text: string) => text.split("\n").filter(line => line.startsWith("SAID"));
const isNamed = (text: string) => /^ {2}rates\.cjs(\?actual)?[:,] .*\bran$/m.test(text);

async function compare(files: Record<string, string>, flags: string[], lines: number) {
  using dir = tempDir("aot-named", { "package.json": "{}\n", ...files });
  const args = [...flags, "--preload", "./setup.mjs", "./a.test.mjs"];
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "test", ...args], String(dir), bunEnv),
    run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
  ]);
  expect(saidIn(plain.stdout).length).toBeGreaterThanOrEqual(lines);
  expect(compiled.exitCode).toBe(plain.exitCode);
  if (!isNamed(compiled.stderr)) expect(saidIn(compiled.stdout)).toEqual(saidIn(plain.stdout));
}

for (const flags of [[], ["--isolate"]]) {
  for (const [what, [setup, held]] of Object.entries(setups)) {
    for (const [call, [hoisted, inside]] of Object.entries(mocks)) {
      test([what, call, ...flags].join(", "), async () => {
        await compare(
          {
            "setup.mjs": `import { mock } from "bun:test";\n${setup}mock.module("./rates.cjs", () => ({ price: "first" }));\n`,
            "rates.cjs": rates,
            "bill.mjs": bill,
            "a.test.mjs": `${head}import * as held from "${held}";\n${hoisted}test("mocked again", async () => {\n  ${inside}\n  await ask("linked", () => held);\n  await ask("required", () => require("./rates.cjs"));\n});\n`,
          },
          flags,
          4,
        );
      });
    }
  }
}
