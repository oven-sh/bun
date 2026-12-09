import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// An option of the engine takes a built-in away, and a compiled program has cells for what lies below it. A test run locks other
// built-ins than an executable does, so it is asked on its own: the code under test reads below the built-in at load, in a
// function and in a loop that never runs, and the run ends as the same run without `--aot` does.
const files = {
  "product.js": `
    export const atLoad = [];
    for (let turn = 0; turn < 3; turn++) {
      try {
        atLoad.push(Temporal.Duration.from({ hours: turn + 1 }).total("minutes"));
      } catch (error) {
        atLoad.push(error.constructor.name);
      }
    }
    export function stamp(hours) {
      return Temporal.Now.instant().add({ hours }).epochMilliseconds > 0;
    }
    export function exportsOf(modules) {
      let names = 0;
      for (const module of modules) names += WebAssembly.Module.exports(module).length;
      return names;
    }
    export function isStack(value) {
      const stack = globalThis.DisposableStack;
      return stack !== undefined && value instanceof stack;
    }`,
  "below.test.js": `
    import { expect, test } from "bun:test";
    import { atLoad, exportsOf, isStack, stamp } from "./product.js";
    const told = call => {
      try {
        return String(call());
      } catch (error) {
        return error.constructor.name;
      }
    };
    test("reads below what an option can take away", () => {
      const answers = [atLoad.join(","), told(() => exportsOf([])), told(() => exportsOf([{}])), told(() => isStack({}))];
      for (let turn = 0; turn < 200; turn++) answers[4] = told(() => stamp(turn));
      console.log(answers.join(" | "));
      expect(answers).toHaveLength(5);
    });`,
};

async function runTests(directory: string, env: Record<string, string | undefined>, ...flags: string[]) {
  const { stdout, stderr, exitCode } = await run([bunExe(), "test", "--timeout=60000", ...flags], directory, env);
  // A crash prints only there, and the comparison would hide it.
  if (exitCode !== 0) console.error(stderr);
  return {
    stdout,
    results: [...stderr.matchAll(/^\((pass|fail)\) (.*?)(?: \[.*\])?$/gm)].map(match => `${match[1]} ${match[2]}`),
    exitCode,
  };
}

test.concurrent.each([
  ["no variable", {}],
  ["BUN_JSC_useTemporal=0", { BUN_JSC_useTemporal: "0" }],
  ["BUN_JSC_useWasm=0", { BUN_JSC_useWasm: "0" }],
  ["BUN_JSC_useExplicitResourceManagement=0", { BUN_JSC_useExplicitResourceManagement: "0" }],
])("a test run under %s reads below the built-in as a run without --aot does", async (_, variables) => {
  using dir = tempDir("test-run-below-absent-built-in", files);
  const env = { ...bunEnv, ...variables };
  const plain = await runTests(String(dir), env);
  expect(plain.stdout).toContain(" | ");
  expect(await runTests(String(dir), env, "--aot")).toEqual(plain);
  expect(plain.exitCode).toBe(0);
});
