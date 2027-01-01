import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

const fixture = join(import.meta.dir, "regexp-last-index-fixture.ts");
const numbers = Array.from({ length: 20 }, (_, i) => i).join();

const cases = Object.entries({
  "a thread sees its own stores": ["6,6,9"],
  "a RegExp that the compiler knows": ["bb 6cc 9dd11", "0,3,3,6,6,9", "3,3,6,9,0"],
  "matches in loops": ["3 3 5 5 0 0 c 2 d 5 cc,c 2 dd,d 5"],
  "replace() stores zero": ["0,0"],
  "the first match behind a synchronization point": ["6,9,11,6,0,3"],
  "more RegExps than recent entries": ["true,true"],
  "a RegExp that is neither global nor sticky": ["1,1,1,1,5,5,1,1,1,1,5,1"],
  "a literal that is given to a method of a string or of an object": [",0,3,6,9,6/6/9,6/6/9"],
  "the last store to a contended RegExp": Array(2).fill("2,4,6,6,0,7,1,8,9,5"),
  "a contended lastIndex never goes back": [0, 0],
  "matches before the first thread": [6, 9, 9],
  "threads that are preempted": [0, 1, 2, 3, 4, 5],
  "other values, collection and freezing": ["cc", 8, true, 8, false],
  "many RegExps, some of which die": ["true,true"],
  "freezing while another thread stores": 0,
  "freezing one that is neither global nor sticky": 0,
  "synchronization points": [Array(9).fill("3,1").join(" ")],
  "handoff by a promise": [numbers, true],
  "an async generator that another thread has resumed": 6,
  "handoff under a Lock": numbers,
  "tokenizers that share a RegExp": [3, 6, 9, 11],
}).map(([name, result]) => [name, JSON.stringify(result)]);

const run = (...cmd: string[]) => runWith(bunEnv, ...cmd);

async function runWith(env: typeof bunEnv, ...cmd: string[]) {
  if (cmd.includes("threads that are preempted")) env = { ...env, BUN_JSC_jsThreadCarriers: "1" };
  await using proc = Bun.spawn({ cmd, env, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

// The threads of a case spin, so the cases do not run concurrently.
describe("bun --useJSThreads", () => {
  test.each(cases)("%s", async (name, stdout) => {
    expect(await run(bunExe(), "--useJSThreads", fixture, name)).toEqual({ stdout, stderr: "", exitCode: 0 });
  });

  test("the RegExp that a snapshot makes of expect.stringMatching()", async () => {
    using dir = tempDir("threads-snapshot-regexp", {
      "a.test.js": `
        import { expect, test } from "bun:test";
        test("it", () => {
          let regExp, step = 0;
          expect.addSnapshotSerializer({ test: value => void (value instanceof RegExp && (regExp = value)), serialize: String });
          expect(expect.stringMatching("a")).toMatchInlineSnapshot("StringMatching /a/");
          const other = new Thread(() => {
            while (step < 1);
            regExp.lastIndex = 5;
            step = 2;
          });
          regExp.lastIndex = 1;
          for (step = 1; step < 2; );
          console.log("lastIndex", regExp.lastIndex);
          other.join();
        });`,
    });
    const { stdout, exitCode } = await run(bunExe(), "test", "--useJSThreads", join(String(dir), "a.test.js"));
    expect(stdout).toEndWith("lastIndex 1");
    expect(exitCode).toBe(0);
  });
});

describe.each([
  ["as analyzed", []],
  ["with everything shared", ["--aot-testing=ShareEverything"]],
])("bun compile, %s", (_, flags) => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-regexp-last-index", {});
    executable = join(String(dir), isWindows ? "last-index.exe" : "last-index");
    expect(await run(bunExe(), "compile", ...flags, fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.each(cases)("%s", async (name, stdout) => {
    expect(await run(executable, name)).toEqual({ stdout, stderr: "", exitCode: 0 });
  });

  test.each(cases)("striped at the first conflict: %s", async (name, stdout) => {
    const env = { ...bunEnv, BUN_JSC_contendedWritesToStripeMap: "1" };
    expect(await runWith(env, executable, name)).toEqual({ stdout, stderr: "", exitCode: 0 });
  });
});
