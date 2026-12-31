import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// `bun test` reads the text of a file that import() asks for on another thread, so the file runs in a later turn of the event loop, not in the jobs behind the runner's call of the test.
// What the file leaves unhandled is reported behind the jobs of that turn, and in those the test has gone on to its end. The runner reports it before it leaves the test, so the test fails.
// A compiled run has the file at once: the report comes while the runner is still in its call of the test. The verdicts have to be the same.
const sources = {
  "package.json": `{ "type": "module" }`,
  "src/rejects.ts": `
    console.log("rejects.ts runs");
    queueMicrotask(() => console.log("job of rejects.ts"));
    Promise.reject(new Error("rejected in rejects.ts"));
    export const v = 1;`,
  "src/throws-in-a-job.cjs": `
    console.log("throws-in-a-job.cjs runs");
    queueMicrotask(() => {
      throw new Error("thrown in a job of throws-in-a-job.cjs");
    });
    exports.v = 2;`,
};
const rejects = `test("imports a file that leaves a rejection unhandled", async () => {
      queueMicrotask(() => console.log("job of the test"));
      console.log("imported", (await import("./src/rejects.ts")).v);
    });`;
const oneTest = { ...sources, "loads.test.ts": `import { test } from "bun:test";\n${rejects}` };
const fourTests = {
  ...sources,
  "loads.test.ts": `
    import { test } from "bun:test";
    ${rejects}
    test("next", () => console.log("next"));
    test("imports a file that throws in a job", async () => {
      console.log("imported", (await import("./src/throws-in-a-job.cjs")).default.v);
    });
    test("last", () => console.log("last"));`,
};

const evaluated = {
  ...sources,
  "loads.test.ts": `
    import { test } from "bun:test";
    test("code made at run time imports the file", async () => {
      console.log("imported", (await new Function("return import('./src/rejects.ts')")()).v);
    });`,
};

async function runTests(folder: string, flags: string[], words = "") {
  const env = {
    ...bunEnv,
    NO_COLOR: "1",
    BUN_DEBUG_TEST_AOT_WORDS: words,
    BUN_FEATURE_FLAG_DISABLE_ASYNC_TRANSPILER: "0",
  };
  const { stdout, stderr, exitCode } = await run([bunExe(), "test", ...flags, "."], folder, env);
  return {
    printed: stdout.replace(/^bun test .*\n/, ""),
    verdicts: stderr.replace(/ \[[\d.]+m?s\]$/gm, "").match(/^(?:\((?:pass|fail)\) .*| \d+ (?:pass|fail|errors?))$/gm),
    errors: stderr.match(/^error: .*$/gm),
    exitCode,
  };
}

test.each(["TestRunLayers:0"])(
  "the test that imports fails by the rejection, and not the next one: %s",
  async words => {
    using dir = tempDir("an-unhandled-rejection-in-an-imported-file", fourTests);
    const folder = String(dir);
    const plain = await runTests(folder, []);
    expect(plain.verdicts).toEqual([
      "(fail) imports a file that leaves a rejection unhandled",
      "(pass) next",
      "(fail) imports a file that throws in a job",
      "(pass) last",
      " 2 pass",
      " 2 fail",
    ]);
    expect(plain.errors).toEqual(["error: rejected in rejects.ts", "error: thrown in a job of throws-in-a-job.cjs"]);
    expect(await runTests(folder, ["--aot"], words)).toEqual(plain);
  },
  240_000,
);

// As one program this was right.
test.each(["TestRunLayers:0"])(
  "so does a test in which code made at run time imports: %s",
  async words => {
    using dir = tempDir("an-unhandled-rejection-behind-evaluated-code", evaluated);
    const folder = String(dir);
    const plain = await runTests(folder, []);
    expect(plain.verdicts).toEqual(["(fail) code made at run time imports the file", " 0 pass", " 1 fail"]);
    expect(await runTests(folder, ["--aot"], words)).toEqual(plain);
  },
  240_000,
);

test("the only test fails by the rejection too", async () => {
  using dir = tempDir("an-unhandled-rejection-behind-the-only-test", oneTest);
  const folder = String(dir);
  const plain = await runTests(folder, []);
  expect(plain.verdicts?.slice(-2)).toEqual([" 0 pass", " 1 fail"]);
  expect(await runTests(folder, ["--aot"])).toEqual(plain);
}, 240_000);
