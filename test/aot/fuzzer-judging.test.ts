// Tests the fuzzer's own judging (test/aot/fuzz) with a stand-in for the compiler. A fuzzer that books a failure as
// "skipped", or never finishes a run, looks like one that finds nothing.
//
//   a build that stops at a type error is checked with TypeScript: skipped if TypeScript rejects the program too, a finding if it accepts it
//   --project controls the project files: no tsconfig.json, an empty one, or the one from `bun init` with Bun's typings installed
//   a program that must be the entry point of its build is never a module of a shared build
//   after the end of a run a few failures are confirmed, the rest are listed, and nothing is built again
//   a build or a run that exceeds its memory limit is killed and reported, and everything a runner started exits with the fuzzer
//   a generated program cannot signal any process but itself
//   a program that fails in plain Bun is not run again for every mode
//   a multi-file program gets its own folder, alone and in a shared build, and TypeScript checks all its files
//   a finding in a multi-file program is first tried as a single file; if it needs the files, files are removed first, then lines
//   a shared build is one program with many modules; in the mode separate-entry-points each program is a further entry point and runs in a Worker; either way each is judged by its own output and exit code
//   for two long lines that differ, the shown part starts a little before the first difference
//   where a source says so, an executable built without the compiler is a second reference
//   a miscompilation that is planted ends in findings/ with what it goes away without, in fuzz() and in run.ts as it is started by hand
//   where plain Bun gives up on a regular expression, an executable may give up too or find the match, and nothing else
//   a program over which TypeScript takes too long is skipped, and the fuzzer's one thread goes on meanwhile
//   a fault of the fuzzer itself is written down and counted, costs no finding where it can be helped, and is the exit code of run.ts
import { afterAll, expect, test as one } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { withAnotherCall } from "./fuzz/another-call-of-what-the-program-holds";
import { withFourCallers } from "./fuzz/four-callers";
import { fuzz } from "./fuzz/fuzzer";
import { withOwnCopies } from "./fuzz/own-copies";
import { Random } from "./fuzz/random";
import { reduceFiles, type Whole } from "./fuzz/reduce";
import { meant as pastTheLimitOfSteps } from "./fuzz/regexp-heavy-backtracking";
import {
  ProductRunner,
  canIsolate,
  compare,
  projects,
  refusalInOneWording,
  spawned,
  wholeText,
  type Judged,
  type Program,
  type Runner,
  type Verdict,
} from "./fuzz/runners";
import {
  allSources,
  anotherCallSuffix,
  fourCallersSuffix,
  multiFileSuffix,
  neverTakenSuffix,
  ownCopiesSuffix,
  rewrittenSuffix,
  storedPrograms,
} from "./fuzz/sources";
import { bunTypesFolder, typeChecker } from "./fuzz/type-check";

const timeout = 300_000;
// A run that asks for a number of programs should end by that number. A slow build with other tests beside it draws few in a
// minute.
const untilTheCount = 280;
const options = { baseFlags: [], threads: 1, buildSeconds: 60, runSeconds: 60, checkSeconds: untilTheCount };
// The tests run concurrently: each has its own folders, and none waits for the clock.
const test = one.concurrent;
const unless = (condition: boolean) => (condition ? one.skip : one.concurrent);
// The project of `bun init` has Bun's typings installed beside the program. The cases that ask about it need them.
const typings = bunTypesFolder();
if (!typings)
  console.error(
    `SKIPPED: ${import.meta.file}: the cases about the project of \`bun init\`: Bun's typings are not installed`,
  );
/** A folder for one call of a runner, so that calls do not have to wait for each other. */
const within = (folder: unknown, name: string) => (
  mkdirSync(join(String(folder), name), { recursive: true }),
  join(String(folder), name)
);

// Runs programs like Bun and fails every build with the same message.
function refusesEveryBuild(folder: string, words = "TS2554: Expected 0 arguments, but got 1."): string {
  const path = join(folder, "stand-in");
  writeFileSync(
    path,
    `#!/bin/sh\ncase "$1" in\nbuild) ls -a > seen.txt; find . -type f | sort > files.txt; echo "error: ${words}" >&2; exit 1;;\n*) exec "${bunExe()}" "$@";;\nesac\n`,
  );
  chmodSync(path, 0o755);
  return path;
}

// What a program is judged as when its build is refused with those words: a finding where TypeScript accepts the program,
// skipped where TypeScript refuses it too.
const refusedByTheBuildAlone: Verdict = {
  kind: "build refused",
  detail: "TS2554: Expected 0 arguments, but got 1. | TypeScript accepts the program",
  signature: "TSN: Expected N arguments, but got N.",
};
const refusedByTypeScriptToo: Verdict = { kind: "skipped", why: "type error TS2554, as in TypeScript" };

// The cases that put programs to the real TypeScript ask through one runner. A checker keeps its thread, and what it reads
// before its first answer (TypeScript, its library files, Bun's typings) is most of what a question costs.
let asksTypeScript: { runner: ProductRunner; folder: ReturnType<typeof tempDir> } | undefined;
function runnerThatAsksTypeScript(): ProductRunner {
  if (!asksTypeScript) {
    const folder = tempDir("aot-fuzzer-asks-typescript", {});
    asksTypeScript = { folder, runner: new ProductRunner(refusesEveryBuild(String(folder)), options) };
  }
  return asksTypeScript.runner;
}
afterAll(() => asksTypeScript?.folder[Symbol.dispose]());

unless(isWindows || !typeChecker() || !typings)(
  "a build rejected for a type error is a finding if TypeScript accepts the program",
  async () => {
    using folder = tempDir("aot-fuzzer-judges", {});
    const runner = runnerThatAsksTypeScript();
    let asked = 0;
    const judge = async (text: string, flags: string[] = []) =>
      (await runner.judge(within(folder, `question-${asked++}`), [{ text, extension: "ts" }], flags))[0].verdict;
    // The project's compiler options matter: with those of `bun init` an element may be undefined.
    const reads = `const list = [1];\nconst n: number = list[0];\nconsole.log(n);\n`;
    const [accepted, refused, withoutOptions, asBunInitLeavesIt, shared] = await Promise.all([
      judge(`const n: number = 1;\nconsole.log(n);\n`),
      judge(`const n: number = "text";\nconsole.log(n);\n`),
      judge(reads, ["--project=no-tsconfig"]),
      judge(reads, ["--project=bun-init"]),
      // In a shared build each program is judged separately.
      judge(`console.log(1);\n`, ["--decoy-shapes=1"]),
    ]);
    expect({ accepted, refused, withoutOptions, asBunInitLeavesIt, shared }).toEqual({
      accepted: refusedByTheBuildAlone,
      refused: refusedByTypeScriptToo,
      withoutOptions: refusedByTheBuildAlone,
      asBunInitLeavesIt: refusedByTypeScriptToo,
      shared: refusedByTheBuildAlone,
    });
  },
  timeout,
);

unless(isWindows)(
  "where a source says so, an executable is right if it prints what one built without the compiler prints",
  async () => {
    using folder = tempDir("aot-fuzzer-second-reference", {});
    // Plain Bun prints 1. An executable built with --aot prints 2, and one built without prints what the file `without` says.
    const path = join(String(folder), "stand-in");
    writeFileSync(
      path,
      `#!/bin/sh\ncase "$1" in\nbuild) said=$(cat without); for each; do [ "$each" = --aot ] && said=2; done; printf '#!/bin/sh\\necho %s\\n' "$said" > "$each"; chmod +x "$each";;\n*) exec "${bunExe()}" "$@";;\nesac\n`,
    );
    chmodSync(path, 0o755);
    const judge = async (name: string, without: string, more: Partial<Program>) => {
      const where = within(folder, name);
      writeFileSync(join(where, "without"), without);
      const program: Program = { text: "console.log(1);\n", extension: "js", ...more };
      return (await new ProductRunner(path, options).judge(where, [program], []))[0].verdict;
    };
    const follows = { followsExecutableWithoutCompiler: "as without the compiler" };
    const [same, other, notAsked] = await Promise.all([
      judge("same", "2", follows),
      judge("other", "3", follows),
      judge("not-asked", "2", {}),
    ]);
    const differs: Verdict = { kind: "different output", detail: `plain "1" compiled "2"`, signature: "values 1 2" };
    expect({ same, other, notAsked }).toEqual({
      same: { kind: "skipped", why: "as without the compiler" },
      other: differs,
      notAsked: differs,
    });
  },
  timeout,
);

unless(isWindows || !typings)(
  "--project selects the project files",
  async () => {
    using folder = tempDir("aot-fuzzer-beside", {});
    const runner = new ProductRunner(refusesEveryBuild(String(folder), "it builds nothing"), options);
    await Promise.all(
      Object.entries(projects).map(async ([name, { tsconfig, hasTypings }]) => {
        const where = within(folder, name);
        const program: Program = { text: `console.log(1);\n`, extension: "ts" };
        const [{ verdict }] = await runner.judge(where, [program], [`--project=${name}`]);
        // What lay beside the program when the build began, without the folder itself and the one above it.
        const beside = readFileSync(join(where, "seen.txt"), "utf8")
          .split("\n")
          .filter(file => /[^.]/.test(file));
        expect([name, beside.sort(), verdict]).toEqual([
          name,
          [...(hasTypings ? ["node_modules"] : []), "program.ts", "seen.txt", ...(tsconfig ? ["tsconfig.json"] : [])],
          // Its words name no error of TypeScript, so TypeScript is not asked.
          { kind: "build error", detail: "error: it builds nothing", signature: "error: it builds nothing" },
        ]);
        if (tsconfig) expect(JSON.parse(readFileSync(join(where, "tsconfig.json"), "utf8"))).toEqual(tsconfig);
        if (hasTypings) expect(existsSync(join(where, "node_modules", "@types", "bun", "index.d.ts"))).toBe(true);
      }),
    );
  },
  timeout,
);

// A runner that builds nothing: it records what it is asked and fails whatever the program's text says. A build of n
// seconds advances the test's clock by n, so nothing waits.
function standIn(judged: (programs: Program[]) => void, seconds = 0, clock = { now: 0 }): Runner {
  const run = { stdout: "", stderr: "", exitCode: 0, signal: null, timedOut: false };
  return {
    name: "product",
    binary: "stand-in",
    batch: 8,
    supportsOwnBuild: true,
    accepts: () => true,
    allows: () => true,
    modes: () => [{ name: "default", flags: [] }],
    disabling: () => [],
    switches: async () => [],
    async judge(_folder, programs): Promise<Judged[]> {
      judged(programs);
      clock.now += seconds * 1000;
      return programs.map((program, index) => ({
        plain: run,
        verdict: seconds
          ? {
              kind: "different output",
              detail: `plain ${Bun.hash.crc32(program.text).toString(36).replace(/\d/g, "")} compiled x`,
              signature: `values ${index}`,
            }
          : { kind: "same" },
      }));
    },
  };
}

// Before a run of fuzz() draws its first program it lists every stored program, four times over, and ./parallel holds tens
// of thousands of files. The runs here name their sources, and none of those reads a stored program, so each run is given
// a place where nothing is stored. Only `every source makes a program` reads ./parallel.
const settings = (folder: string) => ({
  out: join(folder, "out"),
  work: join(folder, "work"),
  programsRoot: join(folder, "stored-programs"),
  known: [],
  minFreeBytes: 0,
  reduceSeconds: 0,
  attribute: false,
  firstSeed: 1,
});

// A runner whose every build prints 833 where plain Bun prints 733, unless the written types are taken away.
function miscompiles(): Runner {
  const run = (stdout: string) => ({ stdout, stderr: "", exitCode: 0, signal: null, timedOut: false });
  return {
    ...standIn(() => {}),
    switches: async () => ["types", "something-else"],
    disabling: names => names.map(name => `--without-${name}`),
    judge: async (_folder, programs, flags): Promise<Judged[]> =>
      programs.map(() =>
        flags.includes("--without-types")
          ? { plain: run("733\n"), verdict: { kind: "same" } }
          : {
              plain: run("733\n"),
              verdict: { kind: "different output", detail: "plain 733 compiled 833", signature: "values" },
            },
      ),
  };
}

const asked = (folder: string, runner: Runner) => ({
  ...settings(folder),
  attribute: true,
  reduceSeconds: 60,
  runners: [{ runner, jobs: 1 }],
  sources: ["number-range-boundaries"],
  seconds: untilTheCount,
  programs: 8,
});

/** What findings/ holds: of each finding its kind, what differs, and what it goes away without. */
const storedIn = (out: string) =>
  readdirSync(join(out, "findings")).map(name => {
    const { kind, detail, guilty } = JSON.parse(readFileSync(join(out, "findings", name, "finding.json"), "utf8"));
    return { kind, detail, guilty };
  });
/** The faults of the fuzzer itself that a run wrote down. */
const driverErrorsIn = (out: string) =>
  existsSync(join(out, "driver-errors.txt")) ? readFileSync(join(out, "driver-errors.txt"), "utf8") : "";
/**
 * What a status line counts, under the names it has there. The time of day and the rate, which stand there too, differ
 * from run to run.
 */
const countsOf = (status: string): Record<string, string> =>
  Object.fromEntries(
    status
      .trim()
      .split(" | ")
      .flatMap(part => {
        const named = /^(programs|compiled runs|skipped|findings|reductions|driver errors):? (.*)$/.exec(part);
        return named ? [[named[1], named[2]] as const] : [];
      }),
  );
const waysToCount = ["known", "repeated", "unstable", "only in a shared build", "of the runner", "same without --aot", "not confirmed", "distinct in this run", "distinct stored"] as const; // prettier-ignore
/** The findings of a run as its status line counts them. A way that is not named here has counted none. */
const counted = (findings: number, ways: Partial<Record<(typeof waysToCount)[number], number>>) =>
  `${findings}: ${waysToCount.map(way => `${way} ${ways[way] ?? 0}`).join(", ")}`;
// One finding is stored, and every other program fails as it does.
const oneStoredOf = (findings: number) =>
  counted(findings, { "repeated": findings - 1, "distinct in this run": 1, "distinct stored": 1 });

test(
  "a planted miscompilation ends in findings/ with what it goes away without",
  async () => {
    using folder = tempDir("aot-fuzzer-planted", {});
    const summary = await fuzz(asked(String(folder), miscompiles()));
    const out = join(String(folder), "out");
    expect(driverErrorsIn(out)).toBe("");
    expect(storedIn(out)).toEqual([{ kind: "different output", detail: "plain 733 compiled 833", guilty: ["types"] }]);
    expect(summary).toMatchObject({
      programs: 8,
      findings: 8,
      distinct: [expect.stringMatching(/^different-output-types-/)],
      driverErrors: 0,
    });
    // The other seven programs fail alike: each is counted, and none is reduced or stored.
    expect(countsOf(summary.status)).toMatchObject({
      "findings": oneStoredOf(8),
      "reductions": "1",
      "driver errors": "0",
    });
  },
  timeout,
);

test.each([new Error("the runner cannot say"), new DOMException("the runner cannot say", "DataCloneError")])(
  "a fault in asking what a finding goes away without is counted and does not cost the finding: %s",
  async fault => {
    using folder = tempDir("aot-fuzzer-planted-fault", {});
    const runner = miscompiles();
    runner.switches = async () => {
      throw fault;
    };
    const summary = await fuzz(asked(String(folder), runner));
    const out = join(String(folder), "out");
    // The finding is stored as it is without the answer, and the fault is counted once: only one finding is asked about.
    expect(storedIn(out)).toEqual([{ kind: "different output", detail: "plain 733 compiled 833", guilty: [] }]);
    expect(driverErrorsIn(out)).toContain("the runner cannot say");
    expect(summary).toMatchObject({
      programs: 8,
      findings: 8,
      distinct: [expect.stringMatching(/^different-output-no-switch-/)],
      driverErrors: 1,
    });
    expect(countsOf(summary.status)).toMatchObject({
      "findings": oneStoredOf(8),
      "reductions": "1",
      "driver errors": "1",
    });
  },
  timeout,
);

// Runs programs like Bun. An executable that it builds with --aot prints 833 for 733, unless the written types are erased.
// The answer is made at the build: what runs a generated program may start no process of its own.
function printsAnotherNumber(folder: string): string {
  const path = join(folder, "stand-in");
  writeFileSync(
    path,
    `#!/bin/sh
case "$1" in
build)
  wrong= entry= out= last=
  for word in "$@"; do
    case "$word" in
    --aot) wrong=s/733/833/ ;;
    *.ts | *.js) [ -n "$entry" ] || [ "$last" = --outfile ] || entry="$word" ;;
    esac
    [ "$last" = --outfile ] && out="$word"
    last="$word"
  done
  for word in "$@"; do [ "$word" = --aot-erase-types ] && wrong=; done
  printf '#!/bin/sh\\necho %s\\n' "$("${bunExe()}" run "$entry" | sed "$wrong")" > "$out"
  chmod +x "$out"
  ;;
*) exec "${bunExe()}" "$@" ;;
esac
`,
  );
  chmodSync(path, 0o755);
  return path;
}

// It draws the one stored program twice. What fails a second time in the same way is counted, and is not looked at again.
async function startedByHand(folder: string, more: string) {
  await using run = Bun.spawn({
    cmd: [
      bunExe(),
      join(import.meta.dir, "fuzz", "run.ts"),
      ...[
        "--bun",
        printsAnotherNumber(folder),
        "--out",
        join(folder, "out"),
        "--programs-root",
        join(folder, "stored"),
      ],
      ..."--sources stored-programs --single-file --batch 1 --programs 2 --jobs 1 --seed 1".split(" "),
      ...`--seconds ${untilTheCount} --min-free-gb 0 ${more}`.split(" "),
    ],
    env: bunEnv,
    cwd: folder,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([run.stdout.text(), run.stderr.text(), run.exited]);
  return { stdout, stderr, exitCode, driverErrors: driverErrorsIn(join(folder, "out")) };
}

const storedProgram = { stored: { "prints-a-number.ts": "const count: number = 700 + 33;\nconsole.log(count);\n" } };
const printsAnother = { kind: "different output", detail: `plain "733" compiled "833"` };

unless(isWindows)(
  "run.ts stores a planted miscompilation and ends with exit code 0",
  async () => {
    using folder = tempDir("aot-fuzzer-by-hand", storedProgram);
    const { stdout, stderr, exitCode, driverErrors } = await startedByHand(String(folder), "--reduce-seconds 60");
    expect({ stderr, driverErrors }).toEqual({ stderr: "", driverErrors: "" });
    expect(storedIn(join(String(folder), "out"))).toEqual([{ ...printsAnother, guilty: ["types"] }]);
    expect(countsOf(stdout)).toMatchObject({
      "programs": "2 (product stored-programs 2)",
      "compiled runs": "product default 2, product erased 2",
      "findings": oneStoredOf(2),
      "reductions": "1",
      "driver errors": "0",
    });
    expect(exitCode).toBe(0);
  },
  timeout,
);

unless(isWindows)(
  "run.ts ends with exit code 1 where the fuzzer itself failed",
  async () => {
    using folder = tempDir("aot-fuzzer-by-hand-fault", storedProgram);
    // The list of findings cannot be written.
    mkdirSync(join(String(folder), "out", "findings.tsv"), { recursive: true });
    // A finding is put on that list last, whatever was done for it before. So the run is asked for the least: it neither
    // reduces the program nor asks what the finding goes away without.
    const least = "--reduce-seconds 0 --no-attribution";
    const { stdout, stderr, exitCode, driverErrors } = await startedByHand(String(folder), least);
    expect(stderr).toBe("");
    expect(driverErrors).toContain("findings.tsv");
    // The finding itself is stored all the same.
    expect(storedIn(join(String(folder), "out"))).toEqual([{ ...printsAnother, guilty: [] }]);
    // The fault ends the round of the first program, ahead of its build without the types. The run goes on to the second.
    expect(countsOf(stdout)).toMatchObject({
      "programs": "2 (product stored-programs 2)",
      "compiled runs": "product default 2, product erased 1",
      "findings": oneStoredOf(2),
      "reductions": "1",
      "driver errors": "1",
    });
    expect(exitCode).toBe(1);
  },
  timeout,
);

test("where plain Bun gives up on a regular expression, only an executable that finds the match is excused", () => {
  const gaveUp = "0: test true\n1: replaceAll 28, and the language says 2\n";
  const right = "0: test true\n1: replaceAll 2\n";
  expect(pastTheLimitOfSteps(gaveUp, right)).toBe(
    "plain Bun gives up at its limit of steps, and the executable finds the match",
  );
  expect(pastTheLimitOfSteps(right, gaveUp)).toBeUndefined();
  expect(pastTheLimitOfSteps(gaveUp, "0: test true\n1: replaceAll 3, and the language says 2\n")).toBeUndefined();
  expect(pastTheLimitOfSteps(gaveUp, "0: test false, and the language says true\n1: replaceAll 2\n")).toBeUndefined();
});

unless(isWindows)(
  "TypeScript is asked in a thread of its own, and not for ever",
  async () => {
    using folder = tempDir("aot-fuzzer-slow-checker", {
      // A TypeScript that never answers.
      "typescript/package.json": `{ "name": "typescript", "main": "index.js" }`,
      "typescript/index.js": `module.exports = {
  ScriptTarget: {}, ModuleKind: {}, ModuleResolutionKind: {}, sys: {},
  convertCompilerOptionsFromJson: () => ({ options: {} }),
  getDefaultLibFilePath: () => "/lib/lib.d.ts",
  createProgram() { for (;;); },
};`,
      "asks.ts": `import { ProductRunner } from ${JSON.stringify(join(import.meta.dir, "fuzz", "runners"))};
const runner = new ProductRunner(process.argv[2], { baseFlags: [], threads: 1, buildSeconds: 60, runSeconds: 60, checkSeconds: 1 });
let ticks = 0;
const timer = setInterval(() => ticks++, 20);
const [{ verdict }] = await runner.judge(process.argv[3], [{ text: "console.log(1);\\n", extension: "ts" }], []);
clearInterval(timer);
console.log(JSON.stringify(verdict), ticks > 20 ? "the thread went on" : "the thread stood: " + ticks);
process.exit(0);`,
    });
    await using asks = Bun.spawn({
      cmd: [bunExe(), "asks.ts", refusesEveryBuild(String(folder)), within(folder, "question")],
      env: { ...bunEnv, AOT_FUZZ_TYPESCRIPT: join(String(folder), "typescript") },
      cwd: String(folder),
      stdout: "pipe",
      stderr: "pipe",
      timeout: 60_000,
      killSignal: "SIGKILL",
    });
    const [stdout, stderr, exitCode] = await Promise.all([asks.stdout.text(), asks.stderr.text(), asks.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: `{"kind":"skipped","why":"type error TS2554, and TypeScript takes too long to say"} the thread went on\n`,
      stderr: "",
      exitCode: 0,
    });
  },
  timeout,
);

unless(isWindows)(
  "a program that holds a function is put to TypeScript, and a question that cannot be sent costs no other",
  async () => {
    using folder = tempDir("aot-fuzzer-checker-messages", {
      // A TypeScript that accepts everything.
      "typescript/package.json": `{ "name": "typescript", "main": "index.js" }`,
      "typescript/index.js": `module.exports = {
  ScriptTarget: {}, ModuleKind: {}, ModuleResolutionKind: {}, sys: {},
  convertCompilerOptionsFromJson: () => ({ options: {} }),
  getDefaultLibFilePath: () => "/lib/lib.d.ts",
  createProgram: () => ({ getSourceFiles: () => [], getOptionsDiagnostics: () => [], getGlobalDiagnostics: () => [] }),
};`,
      "asks.ts": `import { ProductRunner } from ${JSON.stringify(join(import.meta.dir, "fuzz", "runners"))};
import { typeCheckerApart } from ${JSON.stringify(join(import.meta.dir, "fuzz", "type-check"))};
const runner = new ProductRunner(process.argv[2], { baseFlags: [], threads: 1, buildSeconds: 60, runSeconds: 60 });
const program = { text: "console.log(1);\\n", extension: "ts", meant: () => undefined };
console.log((await runner.judge(process.argv[3], [program], []))[0].verdict.kind);
const check = typeCheckerApart({}, 20);
for (const text of ["1;", () => {}, "2;"])
  console.log(await check([{ text }]).then(JSON.stringify, error => error.name));
process.exit(0);`,
    });
    await using asks = Bun.spawn({
      cmd: [bunExe(), "asks.ts", refusesEveryBuild(String(folder)), within(folder, "question")],
      env: { ...bunEnv, AOT_FUZZ_TYPESCRIPT: join(String(folder), "typescript") },
      cwd: String(folder),
      stdout: "pipe",
      stderr: "pipe",
      timeout: 60_000,
      killSignal: "SIGKILL",
    });
    const [stdout, stderr, exitCode] = await Promise.all([asks.stdout.text(), asks.stderr.text(), asks.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "build refused\n[[]]\nDataCloneError\n[[]]\n",
      stderr: "",
      exitCode: 0,
    });
  },
  timeout,
);

// Every executable that it builds sleeps for longer than a case may take. Where collections are forced, its own runs sleep too, if asked to, and end at once if not: how long Bun itself takes under them is
// not what is asked here.
function buildsWhatNeverEnds(folder: string, sleepsTooWhereSlowed: boolean): string {
  const path = join(folder, "stand-in");
  writeFileSync(
    path,
    `#!/bin/sh
case "$1" in
build)
  while [ "$1" != --outfile ]; do shift; done
  printf '#!/bin/sh\\nexec sleep 3000\\n' > "$2"
  chmod +x "$2" ;;
*)
  [ -z "$BUN_JSC_slowPathAllocsBetweenGCs" ] || ${sleepsTooWhereSlowed ? "exec sleep 3000" : "exit 0"}
  exec "${bunExe()}" "$@" ;;
esac
`,
  );
  chmodSync(path, 0o755);
  return path;
}

unless(isWindows).each([1, 2])(
  "a run that does not end under forced collections is a hang only where plain Bun ends under them: %d to a build",
  async count => {
    const kinds = async (sleepsTooWhereSlowed: boolean, flags: string[]) => {
      using folder = tempDir("aot-fuzzer-hangs", {});
      const runner = new ProductRunner(buildsWhatNeverEnds(String(folder), sleepsTooWhereSlowed), {
        ...options,
        compiledRunSeconds: 2,
      });
      const programs = Array.from({ length: count }, (_, at) => ({
        text: `console.log(${at});\n`,
        extension: "js" as const,
      }));
      const judged = await runner.judge(within(folder, "question"), programs, flags);
      return judged.map(({ verdict }) => (verdict.kind === "skipped" ? verdict.why : verdict.kind));
    };
    const slowed = ["--run-env=BUN_JSC_slowPathAllocsBetweenGCs=1"];
    const each = (said: string) => Array.from({ length: count }, () => said);
    // Each of the three has a runner and a folder of its own, and does little but wait two seconds for a run that does not
    // end. So the three wait at once.
    expect(await Promise.all([kinds(true, slowed), kinds(false, slowed), kinds(true, [])])).toEqual([
      each("plain Bun does not end under these settings either"),
      each("hang"),
      each("hang"),
    ]);
  },
  timeout,
);

test(
  "a program that must be the entry point gets its own build",
  async () => {
    using folder = tempDir("aot-fuzzer-alone", {});
    const builds: Program[][] = [];
    const summary = await fuzz({
      ...settings(String(folder)),
      runners: [{ runner: standIn(programs => builds.push(programs)), jobs: 1 }],
      sources: ["workers-terminated-midway", "number-range-boundaries"],
      seconds: untilTheCount,
      programs: 64,
    });
    const isItsOwnWorker = (program: Program) => program.text.includes("new Worker(new URL(import.meta.url)");
    expect(summary.programs).toBe(64);
    // Each program is in one build.
    const built = builds.flat();
    expect([built.length, new Set(built).size]).toEqual([64, 64]);
    expect(builds.filter(build => build.some(isItsOwnWorker)).length).toBeGreaterThan(10);
    expect(builds.filter(build => build.some(isItsOwnWorker) && build.length > 1)).toEqual([]);
    expect(builds.some(build => build.length > 1)).toBe(true);
  },
  timeout,
);

test(
  "after the last call nothing is built again and failures are listed",
  async () => {
    using folder = tempDir("aot-fuzzer-late", {});
    let calls = 0;
    const clock = { now: 0 };
    // Every program fails with its own message, and the first build outlasts the run.
    const summary = await fuzz({
      ...settings(String(folder)),
      now: () => clock.now,
      runners: [{ runner: standIn(() => void calls++, 9, clock), jobs: 1 }],
      sources: ["number-range-boundaries"],
      seconds: 6,
      batch: 8,
    });
    const out = join(String(folder), "out");
    const listed = readFileSync(join(out, "failures.tsv"), "utf8").trim().split("\n").length;
    const notConfirmed = readFileSync(join(out, "not-confirmed.tsv"), "utf8").trim().split("\n").length;
    expect(listed).toBe(8);
    // `lastCall` is a third of the run after its end, so the one build that outlasted the run leaves nothing to
    // confirm.
    expect(notConfirmed).toBe(8);
    expect(countsOf(summary.status).findings).toBe(counted(8, { "not confirmed": 8 }));
    expect(summary).toMatchObject({ programs: 8, findings: 8, distinct: [], driverErrors: 0 });
    expect(readdirSync(join(out, "findings"))).toEqual([]);
    expect(calls).toBe(1);
  },
  timeout,
);

test(
  "after the last call, failures that load cannot cause are stored unreduced with their companions",
  async () => {
    using folder = tempDir("aot-fuzzer-late-stop", {});
    const clock = { now: 0 };
    const runner = standIn(() => {}, 9, clock);
    const judge = runner.judge.bind(runner);
    runner.judge = async (where, programs, flags) =>
      (await judge(where, programs, flags)).map((each, index) =>
        index
          ? { ...each, verdict: { kind: "same" as const } }
          : { ...each, verdict: { kind: "crash" as const, detail: "stopped", signature: "stopped" } },
      );
    runner.store = (where, programs) => (
      writeFileSync(join(where, "count.txt"), String(programs.length)),
      "commands\n"
    );
    await fuzz({
      ...settings(String(folder)),
      now: () => clock.now,
      runners: [{ runner, jobs: 1 }],
      sources: ["number-range-boundaries"],
      seconds: 6,
      batch: 8,
    });
    const out = join(String(folder), "out");
    const [name, ...rest] = readdirSync(join(out, "findings"));
    expect(rest).toEqual([]);
    expect(name).toStartWith("crash-not-tried-again-");
    expect(storedIn(out)).toEqual([{ kind: "crash", detail: "stopped", guilty: ["not tried again"] }]);
    expect(readFileSync(join(out, "findings", name, "count.txt"), "utf8")).toBe("8");
  },
  timeout,
);

test(
  "a program that fails in plain Bun is tried in one mode only",
  async () => {
    using folder = tempDir("aot-fuzzer-plain", {});
    let judged = 0;
    const runner: Runner = {
      ...standIn(() => {}),
      batch: 1,
      modes: () => ["default", "erased"].map(name => ({ name, flags: [] })),
      judge: async (_folder, programs) =>
        programs.map(() => {
          judged++;
          return {
            plain: { stdout: "", stderr: "", exitCode: null, signal: null, timedOut: true },
            verdict: { kind: "skipped", why: "plain run too slow" },
          };
        }),
    };
    const summary = await fuzz({
      ...settings(String(folder)),
      runners: [{ runner, jobs: 1 }],
      sources: ["number-range-boundaries"],
      seconds: untilTheCount,
      programs: 8,
      batch: 1,
    });
    expect(summary.programs).toBe(8);
    expect(judged).toBe(8);
    expect(countsOf(summary.status).skipped).toBe(
      "base differs 0, plain run failed, not tried in mode erased 8, plain run too slow 8",
    );
  },
  timeout,
);

// It grows to 1 GB, twice its limit, and stays there. The watcher polls every tenth of a second on this test's
// thread, and a program that grew forever would use all of the machine's memory while that thread is busy.
const holdsTwiceWhatItMay = `const kept = []; while (kept.length < 8192) kept.push(new Array(1 << 14).fill(kept.length)); for (;;);`;

// Runs programs like Bun; each of its builds grows to twice its memory limit.
function everyBuildHoldsTooMuch(folder: string): string {
  const path = join(folder, "stand-in");
  writeFileSync(
    path,
    `#!/bin/sh\ncase "$1" in\nbuild) exec "${bunExe()}" -e '${holdsTwiceWhatItMay}';;\n*) exec "${bunExe()}" "$@";;\nesac\n`,
  );
  chmodSync(path, 0o755);
  return path;
}

// Alone, not concurrently: nothing else may keep the thread busy that watches the memory.
one.skipIf(isWindows)(
  "a run over its memory limit is skipped, a build over it is a finding",
  async () => {
    using folder = tempDir("aot-fuzzer-judges", {});
    // A Bun with AddressSanitizer takes 256 MB to print one line: under a limit of 256 MB that run, too, was now and then over it.
    const runner = new ProductRunner(everyBuildHoldsTooMuch(String(folder)), { ...options, memory: 512 * 2 ** 20 });
    const judge = async (text: string) => (await runner.judge(String(folder), [{ text, extension: "js" }], []))[0];
    expect((await judge(holdsTwiceWhatItMay)).verdict).toEqual({
      kind: "skipped",
      why: "plain run takes too much memory",
    });
    const { verdict, compiled } = await judge(`console.log(1);\n`);
    expect(verdict).toEqual({ kind: "build hang", detail: "took too much memory", signature: "took too much memory" });
    expect(compiled!.build).toMatchObject({ timedOut: true, ranOutOfMemory: true, signal: null, exitCode: null });
  },
  timeout,
);

// Alone, not concurrently: it waits on a clock, and a case beside it held the thread for 193 s under a sanitizer on eight busy processors, longer than the process had.
// The process has nearly as long as the case: its limit is only there for a case that dies.
one.skipIf(isWindows)(
  "processes started by a runner exit when the fuzzer is killed",
  async () => {
    using folder = tempDir("aot-fuzzer-judges", {
      "fuzzer.ts": `import { spawned } from ${JSON.stringify(join(import.meta.dir, "fuzz", "runners"))};
await spawned([process.execPath, "-e", 'require("fs").writeFileSync("pid", String(process.pid)); setInterval(() => {}, 1000);'], import.meta.dir, 290);`,
    });
    const written = join(String(folder), "pid");
    await using fuzzer = Bun.spawn({
      cmd: [bunExe(), "fuzzer.ts"],
      cwd: String(folder),
      env: bunEnv,
      stdio: ["ignore", "inherit", "inherit"],
    });
    while (!existsSync(written) || !readFileSync(written, "utf8")) await Bun.sleep(20);
    const pid = Number(readFileSync(written, "utf8"));
    const isAlive = () => {
      try {
        return process.kill(pid, 0);
      } catch {
        return false;
      }
    };
    try {
      expect(isAlive()).toBe(true);
      fuzzer.kill("SIGKILL");
      await fuzzer.exited;
      for (let waited = 0; isAlive() && waited < 10_000; waited += 20) await Bun.sleep(20);
      expect(isAlive()).toBe(false);
    } finally {
      if (isAlive()) process.kill(pid, "SIGKILL");
    }
  },
  timeout,
);

unless(!canIsolate())(
  "a generated program cannot signal any process but itself",
  async () => {
    using folder = tempDir("aot-fuzzer-apart", {});
    // It only signals if it is PID 1 of its own namespace: a program is never started as PID 1 anywhere else.
    const signals = `if (process.pid !== 1) process.exit(7);
for (const whom of [0, -1, ${process.pid}, ${process.ppid}]) {
  try {
    process.kill(whom, "SIGKILL");
    console.log("sent");
  } catch (error) {
    console.log(error.code);
  }
}`;
    const run = await spawned([bunExe(), "-e", signals], String(folder), 60, undefined, undefined, true);
    // Its process group is itself, and PID 1 cannot be killed from inside its namespace. There is no other process.
    const expected = [0, -1, process.pid, process.ppid].map(whom => (whom === 0 || whom === 1 ? "sent" : "ESRCH"));
    expect(run).toMatchObject({ exitCode: 0, signal: null, stdout: expected.join("\n") + "\n" });
  },
  timeout,
);

const inThreeFiles = (second: string): Program => ({
  extension: "ts",
  text: `import { twice } from "./declared-2";\nexport const one: number = 1;\nprint(String(twice(4)));\n`,
  files: {
    "declared-1.ts": `import { one } from "./main";\nexport function plusOne(n: number): number {\n  return n + one;\n}\n`,
    "declared-2.ts": second,
  },
});
const twice = `import { plusOne } from "./declared-1";\nexport function twice(n: number): number {\n  print("twice");\n  return plusOne(n) * 2;\n}\n`;

unless(isWindows || !typeChecker())(
  "a multi-file program gets its own folder and is judged as a whole",
  async () => {
    using folder = tempDir("aot-fuzzer-files", {});
    const runner = runnerThatAsksTypeScript();
    // The error is in a file that the entry point imports.
    const wrong = twice.replace("return plusOne(n) * 2", `return plusOne("n") * 2`);
    // What another version of TypeScript infers from JavaScript says nothing about the build.
    const { "declared-2.ts": typed, ...rest } = inThreeFiles(twice).files!;
    const besideJavaScript = { ...rest, "declared-2.js": typed.replaceAll(/: number/g, "") };
    const [[alone], [withAnError], [mixed], shared] = await Promise.all([
      runner.judge(within(folder, "alone"), [inThreeFiles(twice)], []),
      runner.judge(within(folder, "wrong"), [inThreeFiles(wrong)], []),
      runner.judge(within(folder, "mixed"), [{ ...inThreeFiles(twice), files: besideJavaScript }], []),
      runner.judge(
        within(folder, "shared"),
        [{ text: `console.log(1);\n`, extension: "ts" }, inThreeFiles(twice), inThreeFiles(wrong)],
        [],
      ),
    ]);
    expect(alone.plain.stdout).toBe("twice\n10\n");
    expect(
      readFileSync(join(String(folder), "alone", "files.txt"), "utf8")
        .split("\n")
        .filter(file => /^\.\/p/.test(file)),
    ).toEqual(["./program/declared-1.ts", "./program/declared-2.ts", "./program/main.ts"]);
    expect(alone.verdict).toEqual(refusedByTheBuildAlone);
    expect(withAnError.verdict).toEqual(refusedByTypeScriptToo);
    expect(mixed).toMatchObject({
      plain: { stdout: "twice\n10\n" },
      verdict: { kind: "skipped", why: "type error TS2554, beside JavaScript" },
    });
    expect(shared.map(each => each.plain.stdout)).toEqual(["1\n", "twice\n10\n", "twice\nNaN\n"]);
    expect(shared.map(each => each.verdict)).toEqual([
      refusedByTheBuildAlone,
      refusedByTheBuildAlone,
      refusedByTypeScriptToo,
    ]);
    // Nothing of one program is left behind for the next.
    for (const name of ["alone", "wrong", "mixed", "shared"])
      expect(readdirSync(join(String(folder), name)).filter(name => /^p(rogram$|\d)/.test(name))).toEqual([]);
  },
  timeout,
);

test("the reducer removes files first, then lines", async () => {
  const whole: Whole = {
    text: `import { a } from "./declared-1";\nimport { b, unused } from "./declared-2";\nimport { c } from "./declared-3";\nconsole.log(a());\nconsole.log(b());\nconsole.log(c());\n`,
    files: {
      "declared-1.ts": `export function a() {\n  return 1;\n}\n`,
      "declared-2.ts": `import { helper } from "./declared-4";\nexport function b() {\n  return helper() + 1;\n}\nexport function unused() {\n  return 3;\n}\n`,
      "declared-3.ts": `import { helper } from "./declared-4";\nexport function c() {\n  return helper();\n}\n`,
      "declared-4.ts": `export function helper() {\n  return 2;\n}\nexport const more = 4;\n`,
    },
  };
  const parser = new Bun.Transpiler({ loader: "ts" });
  const asked: number[] = [];
  // It fails as long as b() is called in a different file than the one that declares it, and every import resolves.
  const shows = ({ text, files = {} }: Whole) => {
    const all: Record<string, string> = { "main.ts": text, ...files };
    for (const each of Object.values(all))
      for (const [, names, from] of each.matchAll(/import\s*\{\s*([^}]*?)\s*\}\s*from\s*"\.\/([\w-]+)"/g))
        for (const name of names.split(/\s*,\s*/).filter(Boolean))
          if (!new RegExp(`export (function|const) ${name}\\b`).test(all[from + ".ts"] ?? "")) return false;
    for (const each of Object.values(all))
      for (const [, name] of each.matchAll(/\b(a|b|c|helper)\(\)(?! \{)/g))
        if (!new RegExp(`(function|[{,]) ${name}\\b`).test(each)) return false;
    return /\bb\(\)/.test(text) && !/function b\b/.test(text);
  };
  const reduced = await reduceFiles(whole, {
    entry: "main.ts",
    width: 4,
    seconds: 60,
    parses(candidate) {
      try {
        return (parser.transformSync(candidate), true);
      } catch {
        return false;
      }
    },
    fails: async candidates => (
      asked.push(...candidates.map(each => Object.keys(each.files ?? {}).length)),
      candidates.map(shows)
    ),
  });
  const dense = (text: string) => text.replace(/[\s;]/g, "");
  expect(dense(reduced.text)).toBe(`import{b}from"./declared-2"b()`);
  // Without a body it is an overload, which parses.
  expect(Object.entries(reduced.files!).map(([path, text]) => [path, dense(text)])).toEqual([
    ["declared-2.ts", "exportfunctionb()"],
  ]);
  // Candidates with fewer files come before any that only has fewer lines.
  expect(asked.slice(0, 4)).toEqual([3, 3, 3, 3]);
});

test(
  "a multi-file finding is first tried as a single file",
  async () => {
    // The sources that are asked here read no stored program either: see `settings`.
    using nothingStored = tempDir("aot-fuzzer-no-stored-programs", {});
    const sources = await allSources(String(nothingStored), new Set(), true);
    const source = "number-range-boundaries-multi-file";
    // A runner that only takes single-file programs gets nothing else.
    expect(
      sources[source](
        1,
        standIn(() => {}),
      ),
    ).toBeUndefined();
    expect(Object.keys(sources[source](1, { ...standIn(() => {}), supportsMultiFile: true })!.files!)).not.toEqual([]);
    // As a module it would print a different `this`, compiled and plain, than as the script it is.
    const asksForThis = "class-definition-throws";
    const takesFiles = { ...standIn(() => {}), supportsMultiFile: true };
    expect(sources[asksForThis](54301000265, takesFiles)!.text).toContain(`show("after", this);`);
    expect(sources[asksForThis + "-multi-file"](54301000265, takesFiles)).toBeUndefined();
    const drawn = Array.from({ length: 400 }, (_, seed) => sources[source](seed, takesFiles));
    // TypeScript and JavaScript import from each other.
    const mixed = drawn
      .slice(0, 40)
      .filter(program => program && Object.keys(program.files!).some(path => path.endsWith(".js")));
    expect(mixed.length).toBeGreaterThan(4);
    // Some of the JavaScript has a declaration file, which is not one of the program's own files.
    const declared = drawn.slice(0, 200).flatMap(program =>
      Object.keys(program?.files ?? {})
        .filter(path => path.endsWith(".d.ts"))
        .map(path => [
          program!.files![path.replace(/\.d\.ts$/, ".js")] !== undefined,
          program!.files![path],
          program!.notes,
        ]),
    );
    expect(declared.length).toBeGreaterThan(4);
    for (const [isBesideJavaScript, text, notes] of declared)
      expect([isBesideJavaScript, text, notes]).toEqual([
        true,
        expect.stringContaining("export declare "),
        expect.stringContaining("beside declarations that say too little"),
      ]);
    for (const program of mixed)
      expect([program!.extension, program!.notes]).toEqual(["ts", expect.stringContaining("in JavaScript")]);
    // If a declaration file is invalid, the program's tsconfig.json turns off checking such files.
    const unchecked = drawn.filter(program => program?.files!["tsconfig.json"]);
    expect(unchecked.length).toBeGreaterThan(2);
    for (const program of unchecked) {
      expect(JSON.parse(program!.files!["tsconfig.json"]).compilerOptions).toMatchObject({
        skipLibCheck: true,
        strict: true,
      });
      expect(
        Object.entries(program!.files!)
          .filter(([path]) => path.endsWith(".d.ts"))
          .map(([, text]) => text)
          .join(""),
      ).toMatch(/Missing|Absent|NotDeclared|notDeclared|declaredTwice|InvalidRing|invalidArguments|invalidMember/);
      expect(program!.notes).toContain("under skipLibCheck");
    }
    // Some JavaScript with declarations becomes a package, and importers of the file import the package.
    const withPackages = drawn.filter(program =>
      Object.keys(program?.files ?? {}).some(path => path.startsWith("node_modules/")),
    );
    expect(withPackages.length).toBeGreaterThan(4);
    const kinds = new Set<string>();
    for (const program of withPackages) {
      const names = Object.keys(program!.files!).flatMap(
        path => /^node_modules\/([\w-]+)\/package\.json$/.exec(path)?.[1] ?? [],
      );
      for (const name of names) {
        expect(Object.keys(program!.files!)).toContain(`node_modules/${name}/index.js`);
        expect(Object.keys(program!.files!)).toContain(`node_modules/${name}/index.d.ts`);
        expect(wholeText(program!)).toContain(`from "${name}"`);
        expect(wholeText(program!)).not.toContain(`from "./${name}"`);
      }
      expect(program!.notes).toContain("as packages");
      for (const name of names) {
        const { type } = JSON.parse(program!.files![`node_modules/${name}/package.json`]);
        kinds.add(type);
        expect(/^(import|export) /m.test(program!.files![`node_modules/${name}/index.js`])).toBe(type === "module");
      }
    }
    expect([...kinds].sort()).toEqual(["commonjs", "module"]);
    // Some TypeScript has incomplete annotations, and the checker is silenced there.
    const quiet = drawn.slice(0, 200).filter(program => program?.notes.includes("under @ts-nocheck"));
    expect(quiet.length).toBeGreaterThan(4);
    for (const program of quiet)
      expect(Object.entries(program!.files!).filter(([path, text]) => path.endsWith(".ts") && text.startsWith("// @ts-nocheck\n"))).not.toEqual([]); // prettier-ignore
    // Some entry points import through a file that only re-exports what the others export.
    const barrels = drawn.slice(0, 60).filter(program => program?.files!["barrel.ts"]);
    expect(barrels.length).toBeGreaterThan(4);
    for (const program of barrels) {
      expect(program!.text).toContain(`from "./barrel";`);
      expect(program!.text).not.toMatch(/from "\.\/declared-/);
      expect(program!.files!["barrel.ts"]).toMatch(/^(export (\*|(type )?\{[^}]*\}) from "(\.\/)?declared-\d+";\n)+$/);
    }
    // The smallest of them with three or more files is the one that is reduced.
    const firstSeed = drawn.reduce(
      (best, program, seed) =>
        program &&
        Object.keys(program.files!).length > 2 &&
        (best < 0 || wholeText(program).length < wholeText(drawn[best]!).length)
          ? seed
          : best,
      -1,
    );
    const stored = async (fails: (program: Program) => boolean) => {
      using folder = tempDir("aot-fuzzer-files-first", {});
      const runner = { ...standIn(() => {}), supportsMultiFile: true };
      const judge = runner.judge.bind(runner);
      runner.judge = async (where, programs, flags) =>
        (await judge(where, programs, flags)).map((each, index) =>
          fails(programs[index])
            ? { ...each, verdict: { kind: "crash" as const, detail: "stopped", signature: "stopped" } }
            : each,
        );
      await fuzz({
        ...settings(String(folder)),
        runners: [{ runner, jobs: 1 }],
        sources: [source],
        firstSeed,
        seconds: untilTheCount,
        programs: 1,
        batch: 1,
        reduceSeconds: 20,
      });
      const [name, ...rest] = readdirSync(join(String(folder), "out", "findings"));
      expect(rest).toEqual([]);
      const finding = join(String(folder), "out", "findings", name);
      return {
        files: readdirSync(finding).sort(),
        reduced: existsSync(join(finding, "reduced")) ? readdirSync(join(finding, "reduced")).sort() : [],
        original: readdirSync(join(finding, "original")).length,
        ...JSON.parse(readFileSync(join(finding, "finding.json"), "utf8")),
      };
    };
    const [anywhere, acrossFiles] = await Promise.all([
      stored(() => true),
      stored(program => Object.keys(program.files ?? {}).length > 0),
    ]);
    const crash = { source, kind: "crash", detail: "stopped" };
    expect(anywhere).toMatchObject({ ...crash, failsAsSingleFile: true, reduced: [] });
    expect(anywhere.files).toEqual(["compiled.txt", "finding.json", "original", "plain.txt", "reduced.ts"]);
    expect(anywhere.original).toBeGreaterThan(1);
    expect(acrossFiles).toMatchObject({ ...crash, failsAsSingleFile: false });
    expect(acrossFiles.files).toEqual(["compiled.txt", "finding.json", "original", "plain.txt", "reduced"]);
    expect(acrossFiles.reduced).toContain("main.ts");
    expect(acrossFiles.reduced.length).toBe(2);
  },
  timeout,
);

test(
  "each program of a shared build is judged by its own output and exit code, as a module and as an entry point",
  async () => {
    using folder = tempDir("aot-fuzzer-each-a-program", {});
    const runner = new ProductRunner(bunExe(), options);
    const programs: Program[] = [
      { text: `console.log("first", [1, 2].length);\n`, extension: "js" },
      { text: `const n: number = 2;\nconsole.log("second", n);\n`, extension: "ts" },
      { text: `import { third } from "./other";\nconsole.log(third);\nprocess.exitCode = 3;\n`, extension: "ts", files: { "other.ts": `export const third = "third";\n` } }, // prettier-ignore
    ];
    const judgedIn = async (name: string) => {
      const { flags } = runner.modes(programs[0]).find(mode => mode.name === name)!;
      const judged = await runner.judge(within(folder, name), programs, flags);
      expect(judged.map(({ verdict }) => verdict.kind)).toEqual(["same", "same", "same"]);
      expect(judged.map(({ compiled }) => [compiled!.run!.stdout.trim(), compiled!.run!.exitCode])).toEqual([["first 2", 0], ["second 2", 0], ["third", 3]]); // prettier-ignore
    };
    await Promise.all([judgedIn("default"), judgedIn("separate-entry-points")]);
  },
  timeout,
);

test("a refused write reads the same from a test run and from an executable", () => {
  const start = "s4 refused TypeError: Cannot assign to Blob.prototype.kept4 because built-in objects are read-only";
  const executable = `${start} in a compiled executable, and the build didn't see your code assign to this one. Spell out the object and the name where it does, as in Blob.prototype.kept4 = value (bun compile differs from bun run here: https://bun.com/docs/compiler/compatibility)`;
  const testRun = `${start} in compiled code, and the build didn't see a test add this one. Spell out the object and the name where the test does it, as in Blob.prototype.kept4 = value (https://bun.com/docs/compiler/debugging#run-your-tests-compiled)`;
  expect(refusalInOneWording(`${executable} | next\nlast`)).toBe(`${start} | next\nlast`);
  expect(refusalInOneWording(`${testRun} | next\nlast`)).toBe(`${start} | next\nlast`);
  expect(refusalInOneWording(testRun.replaceAll("kept4", "kept5"))).not.toBe(refusalInOneWording(executable));
  expect(refusalInOneWording(`${testRun} | one`)).not.toBe(refusalInOneWording(`${executable} | other`));
  expect(refusalInOneWording(`${start} in compiled code\n(https://bun.com/docs/compiler/x)`)).toContain(
    "in compiled code",
  );
});

test("only plain's stack overflow is put down to the depth of the stack", () => {
  const ran = (stdout: string) => ({ stdout, stderr: "", exitCode: 0, signal: null, timedOut: false });
  const detail = (plain: string, compiled: string) => {
    const verdict = compare(
      standIn(() => {}),
      { text: "", extension: "js" },
      ran(plain),
      { build: ran(""), run: ran(compiled) },
    );
    return verdict.kind === "different output" ? verdict.detail : verdict.kind;
  };
  const overflow = "RangeError: Maximum call stack size exceeded.";
  expect(detail(`a TypeError: cyclic\n`, `a ${overflow}\n`)).toBe(
    `plain "a TypeError: cyclic" compiled "a ${overflow}"`,
  );
  expect(detail(`a 10432 ${overflow}\n`, `a 9120 ${overflow}\n`)).toEndWith(" | the line tells of a stack overflow");
  expect(detail(`a ${overflow}\n`, `a done\n`)).toEndWith(" | the line tells of a stack overflow");
});

test("an executable that prints as plain is a finding where its build says that the compiler gave something up", () => {
  const ran = (stdout: string, stderr = "") => ({ stdout, stderr, exitCode: 0, signal: null, timedOut: false });
  const verdict = (said: string, compiled = "1\n") =>
    compare(
      standIn(() => {}),
      { text: "", extension: "js" },
      ran("1\n"),
      { build: ran("", said), run: ran(compiled) },
    );
  expect(verdict("")).toEqual({ kind: "same" });
  expect(verdict("   [12ms]  bundle  1 module\n")).toEqual({ kind: "same" });
  const words = "AOT: the walk of fN Body failed, in fN: made up";
  expect(verdict("   [12ms]  bundle  1 module\nAOT: the walk of f11 Body failed, in f11: made up\n")).toEqual({
    kind: "internal compiler error",
    detail: words,
    signature: words,
  });
  // What the executable prints comes first.
  expect(verdict("AOT: made up\n", "2\n").kind).toBe("different output");
});

test("for two long lines that differ, the shown part starts a little before the first difference", () => {
  const ran = (stdout: string) => ({ stdout, stderr: "", exitCode: 0, signal: null, timedOut: false });
  const detail = (plain: string, compiled: string) => {
    const verdict = compare(
      standIn(() => {}),
      { text: "", extension: "js" },
      ran(plain),
      { build: ran(""), run: ran(compiled) },
    );
    return verdict.kind === "different output" ? verdict.detail : verdict.kind;
  };
  const alike = "x".repeat(300);
  expect(detail(`first\n${alike}one tail\n`, `first\n${alike}another tail\n`)).toBe(
    `at character 300 of the line plain "..${"x".repeat(40)}one tail" compiled "..${"x".repeat(40)}another tail"`,
  );
  expect(detail(`${alike}\n`, `${alike}more\n`)).toBe(
    `at character 300 of the line plain "..${"x".repeat(40)}" compiled "..${"x".repeat(40)}more"`,
  );
  expect(detail("a 1\n", "a 2\n")).toBe(`plain "a 1" compiled "a 2"`);
  expect(detail("a\n", "a\nb\n")).toBe(`plain "" compiled "b"`);
});

test(
  "an accepted difference also matches in a long line",
  async () => {
    using folder = tempDir("aot-fuzzer-long-line", {});
    const run = { stdout: "", stderr: "", exitCode: 0, signal: null, timedOut: false };
    const detail = `at character 121 of the line plain "..| string \\"class C {" compiled "..| string \\"class C { static n = 0; }"`;
    const summary = await fuzz({
      ...settings(String(folder)),
      known: [join(import.meta.dir, "fuzz", "accepted-differences.tsv")],
      runners: [
        {
          runner: {
            ...standIn(() => {}),
            judge: async (_folder, programs) =>
              programs.map(() => ({
                plain: run,
                verdict: { kind: "different output", detail, signature: "values a b" },
              })),
          },
          jobs: 1,
        },
      ],
      sources: ["number-range-boundaries"],
      seconds: untilTheCount,
      programs: 8,
    });
    expect(countsOf(summary.status).findings).toBe(counted(8, { known: 8 }));
    expect(summary).toMatchObject({ programs: 8, findings: 0, distinct: [], driverErrors: 0 });
    expect(readdirSync(join(String(folder), "out", "findings"))).toEqual([]);
  },
  timeout,
);

test("a refused stored program costs no seed, and a refused family does not give its seeds to one program", () => {
  using folder = tempDir("aot-fuzzer-refused-stored-programs", {
    ...Object.fromEntries(
      Array.from({ length: 30 }, (_, index) => [`a/${index + 10}.ts`, "console.log(process.argv.length);\n"]),
    ),
    ...Object.fromEntries(Array.from({ length: 7 }, (_, index) => [`b/${index}.ts`, `console.log(${index});\n`])),
  });
  const source = storedPrograms(String(folder), "stored-programs", (seed, count) => seed % count)!;
  const drawn = Array.from(
    { length: 37 },
    (_, seed) =>
      source(
        seed,
        standIn(() => {}),
      )?.notes ?? "nothing",
  );
  expect(drawn.slice(30)).toEqual(Array.from({ length: 7 }, (_, index) => join("b", `${index}.ts`)));
  expect(drawn.slice(0, 30).filter(notes => !notes.startsWith("b"))).toEqual([]);
  expect(new Set(drawn.slice(0, 30)).size).toBeGreaterThan(1);
});

// Alone, after the others: it loads every generator, and their data makes each collection slower.
one.skipIf(isWindows)(
  "every source makes a program",
  async () => {
    const sources = await allSources(join(import.meta.dir, "parallel"), new Set(), true);
    const runner = { ...standIn(() => {}), supportsMultiFile: true };
    const startPython = ["by-python", "scripted-cases"];
    const asked = Object.keys(sources).filter(
      name =>
        !startPython.includes(name) &&
        !name.endsWith(multiFileSuffix) &&
        !name.endsWith(rewrittenSuffix) &&
        !name.endsWith(neverTakenSuffix) &&
        !name.endsWith(anotherCallSuffix) &&
        !name.endsWith(ownCopiesSuffix) &&
        !name.endsWith(fourCallersSuffix),
    );
    expect(asked.length).toBeGreaterThan(300);
    const seeds = Array.from({ length: 24 }, (_, seed) => seed);
    expect(asked.filter(name => !seeds.some(seed => sources[name](seed, runner)))).toEqual([]);
  },
  timeout,
);

test("what a program does at its top is done by four callers", () => {
  const text = `const seen = [];
function f(z) {
  seen.push(z);
  return z;
}
const g = z => f(z) + 1;
const list = [1, 2];
f(list[0]);
console.log(g(list[1]), seen.join());
`;
  const body = `const list = [1, 2];\nf(list[0]);\nconsole.log(g(list[1]), seen.join());\n}`;
  expect(withFourCallers("program.js", text)).toBe(`const seen = [];
function f(z) {
  seen.push(z);
  return z;
}
const g = z => f(z) + 1;
function driveA() {
${body}
function driveB() {
${body}
function driveC() {
${body}
function driveD() {
${body}
for (let round = 0; round < 2; round++) {
  driveA();
  driveB();
  driveC();
  driveD();
}
`);
  const waits = withFourCallers("program.js", `function f() {}\nawait f();\nconst driveA = 1;\nf(driveA);\n`)!;
  expect(waits).toStartWith("function f() {}\nawait f();\nfunction driveA_() {\nconst driveA = 1;\nf(driveA);\n}");
  expect(withFourCallers("program.js", "function f() {}\nawait f();\n")).toBeUndefined();
  expect(withFourCallers("program.js", "function f() {}\nawait (f());\nconst x = await [f()][0];\n")).toBeUndefined();
});

test("each user of a shared function or class gets a copy of its own", () => {
  const text = `function same(x) {
  return x;
}
class Box {
  v = 1;
}
function one() {
  return same(new Box().v);
}
function two(same) {
  return same;
}
function three() {
  const held = { same };
  return held.same(2) + new Box().v;
}
console.log(one(), two(3), three());
`;
  const written = Array.from({ length: 40 }, (_, seed) => withOwnCopies("program.js", text, new Random(seed)) ?? "");
  const whole = written.find(text => text.includes("function same_2(x)") && text.includes("class Box_2 {"))!;
  expect(whole).toContain("const held = { same: same_2 };\n  return held.same(2) + new Box_2().v;");
  expect(whole).toContain("function one() {\n  return same(new Box().v);\n}");
  expect(written.filter(text => text && !text.includes("function two(same) {\n  return same;\n}"))).toEqual([]);
  const alone = "function f() {\n  return 1;\n}\nconsole.log(f());\n";
  expect(Array.from({ length: 40 }, (_, seed) => withOwnCopies("program.js", alone, new Random(seed)))).toEqual(
    Array(40).fill(undefined),
  );
});

test("another call brings no import statement into a text that names what only a CommonJS file has", () => {
  const written = (test: string) =>
    Array.from({ length: 40 }, (_, seed) => {
      const text = `function f(a) {\n  return ${test} ? a : 0;\n}\nconsole.log(f(1));\n`;
      return withAnotherCall("program.js", text, new Random(seed)) ?? "";
    });
  expect(written("a > 0").some(text => text.startsWith("import "))).toBe(true);
  expect(written(`typeof module === "object"`).filter(text => text.startsWith("import "))).toEqual([]);
  expect(written(`typeof module === "object"`).every(text => text.includes("try {\n  f("))).toBe(true);
});
