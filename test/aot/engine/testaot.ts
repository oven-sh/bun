// Runs the tests of the compiler's engine: WebKit's Source/JavaScriptCore/aot/tests, and ../engine-tests: the IR tests that name entries of
// Bun's table of built-ins. `testaot` runs them. CI packs it beside the Bun under test, with `jsc` and the folder `aot-tests`.
//
//   testaot      $TESTAOT, or beside the Bun under test, or in build/release-local, or in build/release
//   aot-tests    $AOT_ENGINE_TESTS, or beside the Bun under test, or aot/tests in $BUN_WEBKIT_PATH or vendor/WebKit
//
// By hand:
//   testaot run <file or folder>.. --show-output      IR tests: a .ir file says what is run on it and what must be printed
//   testaot native <part of a name>                   tests written in C++
import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isCI, isDebug, isWindows, tempDir } from "harness";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { declare } from "../harness/capabilities";
import { slot, slots, withEverySlot } from "../harness/commands";
import { unsupported } from "../harness/compiler";
import { afterAll, givenToThisFile, test } from "../harness/default-timeout";
import { sharedSlot } from "../harness/shared-slots";
import { findTool } from "../shell/find-tools";

const repository = join(import.meta.dir, "..", "..", "..");
const besideBun = dirname(bunExe());
const suffix = isWindows ? ".exe" : "";

export const testaot = process.env.TESTAOT ?? findTool(bunExe(), "testaot");
export const jsc = process.env.JSC ?? findTool(bunExe(), "jsc");
export const engineTests =
  process.env.AOT_ENGINE_TESTS ??
  [
    join(besideBun, "aot-tests"),
    ...[process.env.BUN_WEBKIT_PATH, join(repository, "vendor", "WebKit")]
      .filter(path => path !== undefined)
      .map(path => join(path, "Source", "JavaScriptCore", "aot", "tests")),
  ].find(existsSync);
const engineTestsOfBun = join(import.meta.dir, "..", "engine-tests");

// Neither tool destroys its VM before it exits.
export const toolEnv = bunEnv.ASAN_OPTIONS
  ? { ...bunEnv, ASAN_OPTIONS: `${bunEnv.ASAN_OPTIONS}:detect_leaks=0` }
  : bunEnv;

// abort() prints nothing, and on Linux WTF's CRASH() is std::abort(). With handle_abort=1 a sanitizer prints the caller's stack.
export const commandEnv = toolEnv.ASAN_OPTIONS
  ? { ...toolEnv, ASAN_OPTIONS: `${toolEnv.ASAN_OPTIONS}:handle_abort=1` }
  : toolEnv;

// The tool's own output is discarded. Signals used to suspend threads are passed through. A noreturn crash function has no return address, so break on entry.
const debuggerCommands = [
  "set pagination off",
  "set breakpoint pending on",
  "set inferior-tty /dev/null",
  "handle all nostop noprint pass",
  "handle SIGABRT SIGILL SIGBUS SIGFPE SIGSEGV stop print",
  "break WTF::CrashOnOverflow::crash",
  "break WTFCrashWithInfo",
  "run",
  "bt 40",
];

/**
 * Reruns a command that a signal killed without any stderr output under gdb, if gdb is installed, and returns the backtrace.
 * An intermittent crash will usually not repeat; then it says so and where core dumps go.
 */
export async function describeSilentCrash(
  cmd: string[],
  cwd: string | undefined,
  env: Record<string, string | undefined>,
) {
  const coreDumps = existsSync("/proc/sys/kernel/core_pattern")
    ? `core_pattern is ${readFileSync("/proc/sys/kernel/core_pattern", "utf8").trim()}`
    : "where core dumps go is unknown";
  const gdb = isWindows ? null : Bun.which("gdb");
  if (!gdb) return `no stderr output; gdb is not installed; ${coreDumps}`;
  await using rerun = Bun.spawn({
    cmd: [gdb, "-q", "-batch", ...debuggerCommands.flatMap(command => ["-ex", command]), "--args", ...cmd],
    cwd,
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: 600_000,
    killSignal: "SIGKILL",
  });
  const [stdout, stderr] = await Promise.all([rerun.stdout.text(), rerun.stderr.text(), rerun.exited]);
  const backtrace = `${stdout}\n${stderr}`
    .split("\n")
    .filter(line => /^(#\d+ |Thread \d+ .*(received signal|hit Breakpoint)|Program |\[Inferior )/.test(line));
  return `no stderr output; ${coreDumps}; rerun under gdb:\n${backtrace.join("\n")}`;
}

export const whyNoTestaot =
  unsupported ??
  (testaot
    ? undefined
    : "testaot not found: $TESTAOT is not set, and there is no testaot next to the Bun under test or in build/release-local or build/release");
export const whyNoEngineTests =
  whyNoTestaot ??
  (engineTests
    ? undefined
    : "the engine's tests were not found: $AOT_ENGINE_TESTS is not set, there is no aot-tests folder next to the Bun under test, and there is no Source/JavaScriptCore/aot/tests in $BUN_WEBKIT_PATH or vendor/WebKit");
/** `run-in-shell` and the native tests start the `jsc` that lies beside `testaot`. */
export const whyNoShell =
  whyNoTestaot ??
  (existsSync(join(dirname(testaot!), "jsc" + suffix)) ? undefined : `there is no jsc next to ${testaot}`);
export const whyNoNativeTests = whyNoEngineTests ?? whyNoShell;

/** `limit`: the milliseconds after which the command is ended. bun:test ends what a case started when the time of the case is up, but not where cases run beside one another. */
export async function runTool(
  cmd: string[],
  cwd?: string,
  env: Record<string, string | undefined> = {},
  limit?: number,
) {
  const start = performance.now();
  await using child = Bun.spawn({
    cmd,
    cwd,
    env: { ...toolEnv, ...env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    ...(limit !== undefined && { timeout: limit, killSignal: "SIGKILL" }),
  });
  const [stdout, written, exitCode] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
  const everyLine = stdout.split(/\r?\n/);
  // A command that rejects its arguments prints that as its first line, does nothing else, and exits with 0.
  if (exitCode === 0 && /^(error: )?(bad|missing) argument\b/.test(everyLine[0]))
    throw new Error(`${cmd.join(" ")}: ${everyLine[0]}`);
  // Under the debugger it would run as long again.
  const endedAtItsLimit = limit !== undefined && child.signalCode === "SIGKILL" && performance.now() - start >= limit;
  const stderr = endedAtItsLimit
    ? `ended at its limit of ${Math.round(limit / 1000)} seconds\n${written}`.trimEnd()
    : child.signalCode && !written.trim()
      ? await describeSilentCrash(cmd, cwd, { ...toolEnv, ...env })
      : written;
  return { lines: everyLine.filter(line => line !== ""), everyLine, stderr, exitCode };
}
// These run tests. Some of their child processes crash on purpose, and the tests check the signal.
const commandsThatStartTests = new Set(["native", "all", "run"]);
export const run = (...args: string[]) =>
  runTool([testaot!, ...args], undefined, commandsThatStartTests.has(args[0]) ? {} : commandEnv);

/**
 * A FAIL line names the pattern that matched nothing, and some name the line of the output that it was held against.
 * This prints the start of what each command of the file printed, and the lines around those.
 */
async function printOutputOfFailedTests(lines: string[], cwd?: string) {
  const files = new Set(lines.flatMap(line => line.match(/^FAIL (.+?\.ir):\d+: /)?.[1] ?? []));
  for (const file of [...files].slice(0, 8)) {
    const named = lines
      .filter(line => line.startsWith(`FAIL ${file}:`))
      .flatMap(line => /\boutput line (\d+) /.exec(line)?.[1] ?? [])
      .map(Number);
    const { everyLine, stderr } = await runTool([testaot!, "run", file, "--show-output"], cwd);
    let at = Infinity;
    const shown = everyLine.flatMap(line => {
      at = line.startsWith("OUTPUT ") ? 0 : at + 1;
      if (at <= 20) return [line];
      return named.some(number => Math.abs(at - number) <= 8) ? [`${at}: ${line}`] : [];
    });
    console.error([...shown, stderr].join("\n"));
  }
}

// Each is what a FAIL line has between "FAIL " and ": ", with forward slashes, under a TODO that says what it waits for.
const failsToday: string[] = [];

/**
 * How many were run: those that passed, those that fail under a `# TODO:`, and those that `failsToday` lets fail.
 * ./what-a-todo-of-an-ir-test-stands-for.test.ts shows what such a line stands for. `limit`: as for `runTool`.
 */
export async function expectEveryTestPasses(
  args: string[],
  cwd?: string,
  env?: Record<string, string>,
  limit?: number,
) {
  const { lines, stderr, exitCode } = await runTool([testaot!, ...args], cwd, env, limit);
  await printOutputOfFailedTests(lines, cwd);
  const failed = lines.filter(
    line =>
      line.startsWith("FAIL ") && !failsToday.some(name => line.replaceAll("\\", "/").startsWith(`FAIL ${name}: `)),
  );
  // In front of its FAIL line a native test has said which check failed, and where.
  const shown = lines.filter(line => !/^(PASS|TODO|SKIP|  still fails:) /.test(line));
  expect(failed.length ? shown.slice(-60) : []).toEqual([]);
  // A file of IR tests has a FAIL line for each of its commands that fails, and counts once in the last line.
  const listed = new Set(
    lines.filter(line => line.startsWith("FAIL ")).map(line => /^FAIL (.+?\.ir):\d+: /.exec(line)?.[1] ?? line),
  ).size;
  expect({ lastLine: lines.at(-1), stderr, exitCode }).toEqual({
    lastLine: expect.stringMatching(new RegExp(`^[1-9][0-9]* passed, ${listed} failed, [0-9]+ todo$`)),
    stderr: expect.any(String),
    exitCode: listed ? 1 : 0,
  });
  // A file with a line `# AS-USERS-BUILD:` shows nothing where the checks are on from outside: testaot does not run it, says what turns them on, and counts it among
  // the passed. Its own assertions and sanitizer may; a check word may where this call passes one. Anything else leaves the file unrun in a run that looks green.
  const asksForCheck = args.some(arg => arg.startsWith("--option=check="));
  const notRun = [...lines, ...stderr.split(/\r?\n/)]
    .filter(line => line.startsWith("NOT RUN, not as users build here: "))
    .filter(line => !/^NOT RUN, not as users build here: this testaot has (assertions|the sanitizer): /.test(line))
    .filter(line => !(asksForCheck && line.startsWith("NOT RUN, not as users build here: the command line asks for a check: ")));
  expect(notRun).toEqual([]);
  const [, passed, todo] = /^(\d+) passed, \d+ failed, (\d+) todo$/.exec(lines.at(-1)!)!;
  return Number(passed) + Number(todo) + listed;
}

export const skipOrFail = (why: string) =>
  // CI packs the tools wherever Bun has the compiler.
  isCI && !unsupported
    ? test(`${why}: does ../harness/tests-that-start-tools-of-the-engine.ts see that this file imports ./testaot.ts?`, () =>
        expect(why).toBeUndefined())
    : test.skip(`${why}: test/aot/engine/testaot.ts says where it is looked for`, () => {});

// A command line of Windows holds 32,767 characters.
const longestCommandLine = isWindows ? 24_000 : 200_000;
function inCommandLines(paths: string[]) {
  const lists: string[][] = [[]];
  let length = 0;
  for (const path of paths) {
    if (length + path.length + 1 > longestCommandLine) {
      lists.push([]);
      length = 0;
    }
    lists.at(-1)!.push(path);
    length += path.length + 1;
  }
  return lists.filter(list => list.length);
}

// `testaot run` gives sixteen files to a process, which runs them one after another, and ends a process that has printed nothing for 300 seconds.
// Each of these takes 3 to 8 minutes in a debug build, and 15 to 35 seconds with a sanitizer, where sixteen others take 10. So each has a
// `testaot run` to itself, beside the others of its part: the fifteen do not wait for it, and a run of one file has no such limit.
const alone = [
  "answers/anchored-pattern-of-run-time-begins-with-its-attempt-in-a-text-of-middling-length.ir",
  "answers/structure-of-a-learned-name-lives-through-an-allocation.ir",
  "link/regexp-texts/a-chain-of-prototypes-is-paid-for-by-its-length.ir",
  "link/regexp-texts/a-name-that-a-long-chain-lacks-is-paid-for.ir",
  "link/regexp-texts/a-written-list-pays-for-its-places.ir",
  "link/regexp-texts/built-in-that-works-long-uses-up-the-allowance.ir",
];

/** Every `parts`-th IR test of each folder, from the `part`-th on. A new test needs no list: it is in one of the parts. */
export function irTests(part: number, parts: number) {
  if (whyNoEngineTests) return void skipOrFail(whyNoEngineTests);
  const isOfPart = (_: string, index: number) => index % parts === part - 1;
  const mineAlone = alone.filter(isOfPart);
  // What `test` makes of 600_000. The cases of a part run beside one another, so each `testaot run` is ended at the limit of its case here.
  const limit = Math.max(600_000, givenToThisFile);
  // Where the tests of `alone` take long, each has a processor to itself. `--jobs=1` is another command: it starts a process for every file.
  const forTheRest = slots - mineAlone.length;
  const jobs = (isASAN || isDebug) && mineAlone.length && forTheRest > 1 ? [`--jobs=${forTheRest}`] : [];
  const folders = [
    [engineTests!, "the engine"],
    [engineTestsOfBun, "Bun"],
  ] as const;
  for (const [before, [folder, whose]] of folders.entries()) {
    const isAlone = (path: string) => folder === engineTests && alone.includes(path.replaceAll("\\", "/"));
    const mine = readdirSync(folder, { recursive: true, encoding: "utf8" })
      .filter(path => path.endsWith(".ir") && !isAlone(path))
      .sort()
      .filter(isOfPart);
    // A run of many files keeps its processors busy. So the two of a part take turns, and the limit of the second holds the first too.
    test.concurrent(
      `${mine.length} IR tests of ${whose}`,
      () =>
        withEverySlot(0, async () => {
          const end = performance.now() + limit;
          let ran = 0;
          for (const paths of inCommandLines(mine)) {
            const left = Math.max(1, Math.round(end - performance.now()));
            ran += await expectEveryTestPasses(["run", ...jobs, ...paths], folder, undefined, left);
          }
          // A file that `testaot run` did not count was not run.
          expect(ran).toBe(mine.length);
        }),
      limit * (before + 1),
    );
  }
  for (const path of mineAlone)
    test.concurrent(
      path,
      async () => expect(await expectEveryTestPasses(["run", path], engineTests, undefined, limit)).toBe(1),
      limit,
    );
}

// `testaot native` runs one test at a time, and one test takes a hundred times as long as another. So a file has many small shares, and
// as many of them run at once as there are processors: whoever is done takes the next. CI runs several of these files at once, and
// a share keeps its processor busy, so the files count their shares together.
const sharesOfAFile = 16;

/** Every `parts`-th native test, from the `part`-th on. */
export function nativeTests(part: number, parts: number) {
  if (whyNoNativeTests) return void skipOrFail(whyNoNativeTests);
  const sharesUnderWay = join(dirname(testaot!), "native-tests-under-way");
  const images = tempDir("native-test-images", {});
  afterAll(() => images[Symbol.dispose]());
  const env = isWindows ? {} : { AOT_TEST_IMAGES: String(images) };
  for (let slice = 0; slice < sharesOfAFile; slice++) {
    const share = `${(part - 1) * sharesOfAFile + slice + 1}/${parts * sharesOfAFile}`;
    test.concurrent(
      `native tests: --part=${share}`,
      () =>
        slot(() =>
          sharedSlot(sharesUnderWay, slots, () => expectEveryTestPasses(["native", `--part=${share}`], undefined, env)),
        ),
      600_000,
    );
  }
}

declare("testaot", () => whyNoTestaot);
declare("AOT engine tests", () => whyNoNativeTests);
