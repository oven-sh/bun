import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A test file that runs again takes the original of a mock over a CommonJS file that a hook of a preload has run, and ends such a mock, as `bun test` does.
const head = `import { beforeAll, beforeEach, test, vi } from "bun:test";\nimport { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);\n`;
const rates = `globalThis.times = (globalThis.times ?? 0) + 1;\nconst run = "run " + globalThis.times;\nexports.price = run;\nexports.say = () => exports.price;\n`;
const saidIn = (text: string) => text.split("\n").filter(line => line.startsWith("SAID"));

const factories = {
  "a factory that awaits": `async () => {\n  await 1;\n  return { price: "late", say: () => "late" };\n}`,
  "a factory that takes the original": `async original => ({ ...(await original()), price: "over" })`,
  "importActual()": `async () => ({ ...(await vi.importActual("./rates.cjs")), price: "over" })`,
};

async function runBoth(files: Record<string, string>, flags: string[]) {
  using dir = tempDir("aot-again", { "package.json": "{}\n", "rates.cjs": rates, ...files });
  const args = [...flags, "--preload", "./setup.mjs", "./a.test.mjs"];
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "test", ...args], String(dir), bunEnv),
    run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
  ]);
  return { plain, compiled };
}

for (const [what, factory] of Object.entries(factories)) {
  if (what === "a factory that awaits") continue;
  for (const hook of [`require("./rates.cjs")`, `await import("./rates.cjs")`]) {
    test([what, "over a file that", hook, "ran in beforeAll()"].join(" "), async () => {
      const { plain, compiled } = await runBoth(
        {
          "setup.mjs": `${head}beforeAll(async () => { ${hook}; });\n`,
          "a.test.mjs": `${head}test("mocked", async () => {\n  vi.doMock("./rates.cjs", ${factory});\n  console.log("SAID ask", (await import("./rates.cjs")).say());\n});\n`,
        },
        ["--rerun-each=2"],
      );
      expect(compiled.stderr).not.toContain("Failed to evaluate module");
      expect(saidIn(compiled.stdout).length).toBe(saidIn(plain.stdout).length);
      expect(compiled.exitCode).toBe(plain.exitCode);
    });
  }
}

for (const [what, factory] of Object.entries({
  ...factories,
  "a factory that returns at once": `() => ({ price: "now", say: () => "now" })`,
})) {
  for (const flags of [["--rerun-each=3"], ["--rerun-each=3", "--isolate"]]) {
    test([what, "ended with doUnmock(), and a hook of beforeEach()", ...flags].join(", "), async () => {
      const { plain, compiled } = await runBoth(
        {
          "setup.mjs": `${head}beforeEach(async () => { require("./rates.cjs"); });\n`,
          "a.test.mjs": `${head}vi.mock("./rates.cjs", ${factory});\ntest("one", async () => {\n  console.log("SAID ask", (await import("./rates.cjs")).say());\n  vi.doUnmock("./rates.cjs");\n});\ntest("two", async () => {\n  console.log("SAID again", (await import("./rates.cjs")).say());\n});\n`,
        },
        flags,
      );
      expect(saidIn(plain.stdout).length).toBe(6);
      expect(saidIn(compiled.stdout)).toEqual(saidIn(plain.stdout));
      expect(compiled.exitCode).toBe(plain.exitCode);
    });
  }
}
