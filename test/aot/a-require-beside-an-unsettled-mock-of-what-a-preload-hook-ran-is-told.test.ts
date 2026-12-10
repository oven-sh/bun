import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// What a hook of a preload has run belongs to no test file, so in `bun test` a require() beside a factory that has not settled runs it again. Where a compiled run answers with the run it has, it names the file.
const head = `import { afterEach, beforeAll, beforeEach, mock, test, vi } from "bun:test";\nimport { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);\nconst ask = async (who, load) => {\n  try {\n    const got = await load();\n    console.log("SAID", who, got.rate ? got.rate() : got.price);\n  } catch (error) {\n    console.log("SAID", who, "threw", error.message.slice(0, 24));\n  }\n};\n`;
const rates = `globalThis.times = (globalThis.times ?? 0) + 1;\nconsole.log("SAID ran rates.cjs", globalThis.times);\nexports.price = "written " + globalThis.times;\n`;
const later = `console.log("SAID ran later.cjs");\nexports.rate = () => require("./rates.cjs").price;\n`;
const hooks = {
  "a require() in beforeAll()": `beforeAll(() => ask("hook", () => require("./rates.cjs")));\n`,
  "an import() in beforeAll()": `beforeAll(() => ask("hook", () => import("./rates.cjs")));\n`,
};
const factories = {
  "a factory that awaits": `async () => {\n    await 1;\n    return { price: "late" };\n  }`,
  "a factory that takes the original": `async original => ({ ...(await original()), price: "over" })`,
};
const loads = {
  "a require()": `await ask("test", () => require("./rates.cjs"));`,
  "a require() in a function": `await ask("test", () => require("./later.cjs"));`,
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
  for (const [hook, setup] of Object.entries(hooks)) {
    for (const [what, factory] of Object.entries(factories)) {
      for (const [load, call] of Object.entries(loads)) {
        test([hook, what, load, ...flags].join(", "), async () => {
          await compare(
            {
              "setup.mjs": head + setup,
              "rates.cjs": rates,
              "later.cjs": later,
              "a.test.mjs": `${head}test("mocked", async () => {\n  vi.doMock("./rates.cjs", ${factory});\n  ${call}\n});\ntest("again", async () => {\n  await ask("again", () => require("./rates.cjs"));\n});\n`,
            },
            flags,
            4,
          );
        });
      }
    }
  }
}
