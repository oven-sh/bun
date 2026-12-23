// For mocks-from-one-test-file-to-the-next-*.test.ts and mocks-laid-twice.test.ts. Each case of everyday-mock-cases-of-several-steps.ts is laid out as a project of its own and run by `bun test` and by
// `bun test --aot`, each run in a folder and a process of its own. What `bun test` says is the specification.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { test } from "../supported";
import type { EverydayMockCase } from "./everyday-mock-cases";
import { mocksInAChain } from "./everyday-mock-cases-in-a-chain";
import { mocksFromOneTestFileToTheNext, mocksLaidTwice } from "./everyday-mock-cases-of-several-steps";
import { run } from "./run";

const wordsOfAll = process.env.AOT_TEST_RUN_WORDS ?? "";

async function ran(files: Record<string, string>, words: string, oneThread: boolean, ...flags: string[]) {
  using dir = tempDir("aot-everyday-mock", files);
  const env = {
    ...bunEnv,
    NO_COLOR: "1",
    BUN_FEATURE_FLAG_DISABLE_ASYNC_TRANSPILER: oneThread ? "1" : "0",
    BUN_DEBUG_TEST_AOT_WORDS: words,
    // What a shell may ask every build and every start to log on stderr. The first also adds a line to `bun test`.
    BUN_JSC_logAOTPhaseTimes: undefined,
    BUN_AOT_VERBOSE: undefined,
  };
  const testFiles = Object.keys(files)
    .filter(name => name.includes(".test."))
    .sort()
    .map(name => "./" + name);
  const { stdout, stderr, exitCode } = await run([bunExe(), "test", ...flags, ...testFiles], String(dir), env);
  // Without the times, which no two runs share, and without what a word of AOT_TEST_RUN_WORDS makes a compiled run say of its build.
  const lines = stderr
    .split("\n")
    .filter(line => line !== "" && !line.startsWith("AOT test run | "))
    .map(line => line.replace(/ \[[\d.]+m?s\]$/, ""));
  const namesFault = (line: string) => /^(==\d+==ERROR: |SUMMARY: )\w+Sanitizer/.test(line);
  const fault = lines.findIndex(namesFault);
  // A run that came to its end says how many tests it ran. The exit code alone does not tell: a report of AddressSanitizer ends a run with 1, as a failed test does, unless it is told to
  // abort, and it may come behind that line.
  const hasDied = exitCode > 1 || fault >= 0 || !lines.some(line => /^Ran \d+ tests? across \d+ files?\./.test(line));
  // A run that dies says why in its last lines. A report of a sanitizer says it in its first, and many follow: of a report the beginning is kept, and the line that sums it up.
  const why =
    fault < 0 ? lines.slice(-12) : [...lines.slice(fault, fault + 12), ...lines.slice(fault + 12).filter(namesFault)];
  return {
    outcome: {
      printed: stdout.split("\n").filter(line => line.startsWith("SAID ")),
      tests: lines.filter(line => /^\((pass|fail|skip|todo)\) /.test(line)),
      exitCode,
      // A run that is killed says nothing, so how it ended comes last.
      lastWords: hasDied ? [...why, `exit code ${exitCode}`] : [],
      // A compiled run ends with a list of the files that it did not run again where `bun test` does: `  room.cjs, while 2-second.test.mjs ran`.
      didNotRunAgain: (stdout + "\n" + stderr).split("\n").filter(line => /^ {2}\S+, while \S+ ran$/.test(line)).length,
    },
    // All of both streams, for a judge that holds every line to `bun test`. The judges of the other families compare the outcome whole, so it stays beside it.
    wrote: { stdout: stdout.split("\n"), stderr: lines },
  };
}
type Ran = Awaited<ReturnType<typeof ran>>;
type Outcome = Ran["outcome"];
type Wrote = Ran["wrote"];

function each(
  cases: EverydayMockCase[],
  part: number,
  parts: number,
  judge: (name: string, plain: Outcome, compiled: Outcome, wrote: { plain: Wrote; compiled: Wrote }) => void,
  plainOnOneThread = false,
) {
  const stretch = Math.ceil(cases.length / parts);
  for (const { name, files } of cases.slice((part - 1) * stretch, part * stretch)) {
    test(name, async () => {
      const [plain, compiled] = await Promise.all([
        ran(files, "", plainOnOneThread),
        ran(files, wordsOfAll, false, "--aot"),
      ]);
      // A run that died fails its case, with its last words, also where the two runs are known to part.
      expect({ plain: plain.outcome.lastWords, compiled: compiled.outcome.lastWords }).toEqual({
        plain: [],
        compiled: [],
      });
      // A run that printed nothing would be the same as any other that printed nothing.
      expect(plain.outcome.printed).not.toBeEmpty();
      judge(name, plain.outcome, compiled.outcome, { plain: plain.wrote, compiled: compiled.wrote });
    });
  }
}
// Also for failing-module-mocks.ts and everyday-failing-tests.ts.
export { each };

// Each test file prints one line at its end: what the room says, what the hall says, and how often the files that use the lamp have run so far. A look that throws says `threw` and the
// name of the error, which is no such line.
const shapeOf = (line: string) => line.replace(/^(SAID \S+) \w+,\w+ ran \d+$/, "$1 <room>,<hall> ran <count>");

// All that `bun test` writes to stderr here: no error and no warning.
const threePasses = [
  "1-first.test.mjs:",
  "(pass) first",
  "2-second.test.mjs:",
  "(pass) second",
  "3-third.test.mjs:",
  "(pass) third",
  " 3 pass",
  " 0 fail",
  "Ran 3 tests across 3 files.",
];

// What a compiled run writes behind that: nothing, but for one list where a mock without a factory is laid over a JSON file or a CommonJS package that nothing has loaded yet.
// So none of the files with code runs from source, where the two runs would agree whatever the compiler did, and none keeps what an earlier run of it computed.
const listsBehindTheReport: [cases: RegExp, list: string[]][] = [
  [
    /^a-json-file--(\S+--bare--at-the-top|asks-each-time--bare--in-the-test)$/,
    [
      "1 file ran from source in the interpreter during this run, so the tests that used them didn't test the code your executable runs:",
      "  lamp.json?actual: it was imported under a query, while 1-first.test.mjs ran",
    ],
  ],
  [
    /^a-commonjs-package--(\S+--bare--at-the-top|asks-each-time--bare--in-the-test)$/,
    [
      "1 mocked file may have run more often, or had other values, during this run than without --aot:",
      "  node_modules/@made-up/lamp/index.js: importers that bypass its mock share no instance with the mock's factory, while 2-second.test.mjs ran",
    ],
  ],
];

// A compiled run may keep what the top-level code of a file computed where `bun test` runs the file again, and then lists the file at its end. No case here comes to that
// today: each prints the lines of `bun test`, and fails once it does not.
export function mocksFromOneTestFileToTheNextIn(part: number, parts: number) {
  each(mocksFromOneTestFileToTheNext(), part, parts, (name, plain, compiled, wrote) => {
    // What a line says is up to `bun test`. That every test file passes and prints its line is up to the case.
    expect({ exitCode: plain.exitCode, printed: plain.printed.map(shapeOf), stderr: wrote.plain.stderr }).toEqual({
      exitCode: 0,
      printed: ["first", "second", "third"].map(file => `SAID ${file} <room>,<hall> ran <count>`),
      stderr: threePasses,
    });
    expect(compiled).toEqual(plain);
    const [, list = []] = listsBehindTheReport.find(([cases]) => cases.test(name)) ?? [];
    expect(wrote.compiled).toEqual({ stdout: wrote.plain.stdout, stderr: [...threePasses, ...list] });
  });
}

// Where the two runs part today. Such a case is run and fails by nothing; where the two runs agree it says so, and once they always do its line goes out.
const partsInAChain: [cases: RegExp, what: string][] = [
  [
    /^([a-z-]+--imported|(a-spy|a-file-among-the-mocks|a-factory-that-waits)--the-original-asked-for|a-factory-that-waits--imported-at-run-time)--one--modules-reset-meanwhile$/,
    "the modules are reset while the brook itself waits for the spring",
  ],
  [
    /^[a-z-]+--imported--(one|two|three)--unmocked-meanwhile$/,
    "the mock is ended while a file that imports the spring is loaded",
  ],
  [
    /^(bare|a-spy|a-file-among-the-mocks)--required--one--unmocked-meanwhile$/,
    "the mock is ended while a file that requires the spring is loaded",
  ],
  [
    /^a-factory-over-the-original--required--(?!(one|two)--(laid-in-a-preload|loads-begun-in-another-file)$)/,
    "require() meets a factory that waits for the original",
  ],
  [
    /^a-factory-that-waits--(imported-at-run-time|required)--(one|two|three)--unmocked-meanwhile$/,
    "the mock is ended while its factory waits",
  ],
  [
    /^a-factory-that-waits--(imported-at-run-time|required)--one--laid-in-the-test$/,
    "the brook itself asks for the spring while the factory waits",
  ],
  [
    /^a-factory-that-waits--imported--((one|two|three)--laid-in-the-test|three--(loads-begun-in-another-file|laid-in-a-preload)|(two|three)--modules-reset-meanwhile)$/,
    "a file that imports the spring is loaded while the factory waits",
  ],
];

// Plain Bun reads the files on one thread: with threads it completes loads in the order in which the threads finish.
export function mocksInAChainIn(part: number, parts: number) {
  const judge = (name: string, plain: Outcome, compiled: Outcome) => {
    if (!partsInAChain.some(([names]) => names.test(name))) {
      expect({ ...compiled, didNotRunAgain: 0 }).toEqual(plain);
      return;
    }
    // Which load in flight ends first is a matter of time, so that the two runs part is asked of nobody.
    if (Bun.deepEquals({ ...compiled, didNotRunAgain: 0 }, plain))
      console.error(`A LISTED PARTING AGREES WITH bun test: ${name}`);
  };
  each(mocksInAChain(), part, parts, judge, true);
}

export function mocksLaidTwiceIn(part: number, parts: number) {
  each(mocksLaidTwice(), part, parts, (_, plain, compiled) => {
    expect({ ...compiled, didNotRunAgain: 0 }).toEqual(plain);
  });
}
