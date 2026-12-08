import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A test file that asks for a mocked CommonJS file before a hook of a preload does keeps the run of that file when the mock has ended. The first request decides once, however often the test file is repeated and whichever test file comes next.
const head = `import { afterEach, beforeEach, test, vi } from "bun:test";\n`;
const rates = `globalThis.times = (globalThis.times ?? 0) + 1;\nconst run = "run " + globalThis.times;\nexports.price = run;\nexports.say = () => exports.price;\n`;
const saidIn = (text: string) => text.split("\n").filter(line => line.startsWith("SAID"));

const loads = {
  "a require()": `require("./rates.cjs")`,
  "an import()": `(await import("./rates.cjs"))`,
};

const testFile = (load: string) =>
  `${head}vi.mock("./rates.cjs", () => ({ price: "now", say: () => "now" }));\ntest("one", async () => {\n  console.log("SAID ask", ${load}.say());\n  vi.doUnmock("./rates.cjs");\n});\ntest("two", async () => {\n  console.log("SAID again", ${load}.say());\n});\n`;

async function runBoth(setup: string, testFiles: Record<string, string>, flags: string[]) {
  using dir = tempDir("aot-kept", {
    "package.json": "{}\n",
    "rates.cjs": rates,
    "setup.ts": head + setup,
    ...testFiles,
  });
  const args = [...flags, "--preload", "./setup.ts", ...Object.keys(testFiles).map(file => `./${file}`)];
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "test", ...args], String(dir), bunEnv),
    run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
  ]);
  expect(saidIn(plain.stdout).length).toBeGreaterThan(0);
  expect(saidIn(compiled.stdout)).toEqual(saidIn(plain.stdout));
  expect(compiled.exitCode).toBe(plain.exitCode);
  return compiled;
}

for (const flags of [["--rerun-each=2"], ["--rerun-each=3"], ["--rerun-each=3", "--isolate"]]) {
  for (const [what, load] of Object.entries(loads)) {
    test([what, "in front of doUnmock() and behind it, and a hook of afterEach()", ...flags].join(", "), async () => {
      const compiled = await runBoth(
        `afterEach(() => { require("./rates.cjs"); });\n`,
        { "a.test.ts": testFile(load) },
        flags,
      );
      expect(compiled.stderr).not.toContain("didn't run again");
    });
  }
}

// The hook of beforeEach() asks in front of one test only: of the first one, so before the test file, or of the third one, so behind the test file's first request.
const hookInFrontOfTest = (time: number) =>
  `beforeEach(() => {\n  (globalThis as any).tests = ((globalThis as any).tests ?? 0) + 1;\n  if ((globalThis as any).tests === ${time}) require("./rates.cjs");\n});\nafterEach(() => { require("./rates.cjs"); });\n`;

for (const time of [1, 3]) {
  for (const flags of [["--rerun-each=3"], ["--rerun-each=4", "--isolate"]]) {
    test(["a hook of beforeEach() that asks in front of test", time, ...flags].join(" "), async () => {
      await runBoth(hookInFrontOfTest(time), { "a.test.ts": testFile(loads["a require()"]) }, flags);
    });
  }

  test(["a hook of beforeEach() that asks in front of test", time, "of two test files"].join(" "), async () => {
    const file = testFile(loads["a require()"]);
    await runBoth(hookInFrontOfTest(time), { "a.test.ts": file, "b.test.ts": file }, []);
  });
}
