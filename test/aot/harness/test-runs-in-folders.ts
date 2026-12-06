// For test-runs-in-folders-*.test.ts. Each folder two levels below parallel-test-runs/ is a project with test files: parallel-test-runs/<area>/<what it shows>/. It is copied out of the tree and run twice, by
// `bun test` and by `bun test --aot`. What `bun test` prints is the specification: the lines that the tests print, each test file with how its tests end, the errors that the run names, what it counts at its end
// and the exit code must be equal.
// A project needs no expectation of its own. It prints what a wrong answer would change, or expects it in a test, which then fails in one run alone. A preload is named by a bunfig.toml in the folder.
// The test files of a project end in _test, which `bun test` finds: scripts/runner.node.ts takes every name that holds ".test" for a test of the repository.
// The packages of a project lie in a folder `installed`, which the copy has as `node_modules`: git ignores a folder of that name, and so does whatever carries this tree to another machine.
// A project waits for events, never for a time: on a busy machine every time is too short. A factory waits for a gate that the test opens, and a factory, a body or a timer that is waited for resolves a promise.
// Where nothing can say that nothing more comes, the test runs the event loop some 20 times (spinEventLoop): what a failure or a settled factory brings about comes in the first of them.
// A file flags.txt in the folder holds flags for both runs: `--isolate`.
// A file todo.txt in the folder, lines of the form `"<words>" | "<the words for them>": <why>`: the two runs differ today, and in that alone: one says the first words of a line where the other says the second.
// The project is run all the same. It fails by any other difference, and once the two runs agree: the file goes out.
// A file says.json in the folder, { why, printed, tests, exitCode }: `bun test` has more than one answer here, by how busy the machine is: the tests leave a call in flight that nobody awaits, and the run ends
// when they have ended. A compiled run has one answer, the one that `bun test` gives most often: it alone is run, and held to what the file says.
// A file one-thread.txt in the folder says why plain Bun reads the files of the project on one thread: with threads, files complete in the order in which the threads finish.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { existsSync, readFileSync, readdirSync, renameSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { limitThatACaseGets, test } from "../supported";
import { slots } from "./commands";
import { run } from "./run";
import { sharedSlot } from "./shared-slots";

const root = join(import.meta.dir, "..", "parallel-test-runs");
const holdsFile = (folder: string): boolean =>
  readdirSync(folder, { withFileTypes: true }).some(
    entry => !entry.isDirectory() || holdsFile(join(folder, entry.name)),
  );
const foldersIn = (folder: string) =>
  readdirSync(folder, { withFileTypes: true })
    // git holds no folder without a file: one that is left behind in a working tree is no project, nor is one that holds such folders alone.
    .filter(entry => entry.isDirectory() && holdsFile(join(folder, entry.name)))
    .map(entry => entry.name)
    .sort();
// `bun test` runs the files of a folder as the file system lists them. A project whose second file looks at what the first has left needs them in the order of their names.
const testFilesIn = (folder: string) =>
  (readdirSync(folder, { recursive: true }) as string[])
    .map(path => path.replaceAll("\\", "/"))
    .filter(path => /_test\.[cm]?[jt]sx?$/.test(path) && !path.split("/").includes("node_modules"))
    .sort()
    .map(path => "./" + path);

const endsATest = (line: string) => /^\((pass|fail|skip|todo)\) /.test(line);

const flagsOf = (folder: string) =>
  existsSync(join(folder, "flags.txt"))
    ? readFileSync(join(folder, "flags.txt"), "utf8").split(/\s+/).filter(Boolean)
    : [];

const literalPackagesIn = (folder: string) =>
  (readdirSync(folder, { recursive: true }) as string[]).filter(path => path.split(/[\\/]/).includes("node_modules"));

// As isTestStrict() of scripts/runner.node.ts asks.
const takenForTestsOfTheRepository = (folder: string) =>
  (readdirSync(folder, { recursive: true }) as string[]).filter(
    path => /\.(c|m)?(j|t)sx?$/.test(basename(path)) && /\.test|spec\./.test(basename(path)),
  );

function markOf(folder: string) {
  if (!existsSync(join(folder, "todo.txt"))) return undefined;
  const lines = readFileSync(join(folder, "todo.txt"), "utf8").trimEnd().split(/\r?\n/);
  const marks = lines.map(line => {
    const [, one, other] = /^"([^"]+)" \| "([^"]+)": \S/.exec(line) ?? [];
    if (other === undefined) throw new Error(`${folder}/todo.txt has a line that is not of the form \`"<words>" | "<the words for them>": <why>\``);
    return [one, other];
  });
  return (outcome: unknown) =>
    JSON.parse(marks.reduce((text, [one, other]) => text.replaceAll(one, other), JSON.stringify(outcome)));
}

function saidOf(folder: string) {
  if (!existsSync(join(folder, "says.json"))) return undefined;
  const { printed, tests, exitCode } = JSON.parse(readFileSync(join(folder, "says.json"), "utf8"));
  return { printed, tests, exitCode, lastWords: [], reported: [] };
}

function layPackages(folder: string) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const name = entry.name === "installed" ? "node_modules" : entry.name;
    if (name !== entry.name) renameSync(join(folder, entry.name), join(folder, name));
    layPackages(join(folder, name));
  }
}

// A file under.txt in the folder holds words for BUN_DEBUG_TEST_AOT_WORDS, `testing=CheckWalkAtRunTime,check=Validate`: the project is compiled and run once more under them, and held to the same.
// It is the witness of a fault that showed only there. AOT_TEST_RUN_WORDS puts every compiled run of every project under its words: how a bench looks for what nobody knows of yet.
// bunEnv drops each BUN_DEBUG_ variable of whoever runs this file.
const wordsOfAll = process.env.AOT_TEST_RUN_WORDS ?? "";

// CI runs three of these files at once, and each of their tests starts two runs, so that six runs stand beside one another for each processor. The files count their runs together.
const runsUnderWay = join(dirname(bunExe()), "test-runs-under-way");

// What a case asks for, and what ../supported says that it gets. Undefined: nothing says it, and a run has no limit.
const limitOfACase = 180_000;
const limitOfThisCase = limitThatACaseGets(limitOfACase);
const leftOfItsCase = (caseBegan: number) =>
  limitOfThisCase === undefined ? undefined : limitOfThisCase - (performance.now() - caseBegan);
// A run that has not ended half a minute before its case does is killed, and the case fails with what the run wrote up to there: a case that passes its own limit shows nothing of its runs, and
// `bun test` ends no child of a case that ran beside others, so that the run would hold its slot until the file ends. The time counts from where the case began: a run waits for its slot, and the
// run under under.txt starts when the other two have ended. A run that starts in the last minute of its case has half a minute all the same, or what is left of the case: it may still end in
// time. One that starts when its case is over has a millisecond: `run` takes 0 for no limit.
const beforeTheCaseEnds = 30_000;
const limitOfARun = (left: number | undefined) =>
  left === undefined
    ? undefined
    : Math.max(1, Math.round(Math.max(left - beforeTheCaseEnds, Math.min(left, beforeTheCaseEnds))));
// What `run` answers for a child that a signal ended: this much above the number of the signal. The limit ends a run with SIGKILL, which is 9.
const endedBySignal = 128;

// What each run wrote to stderr, for the message of a failure: the lines that differ do not say why a build stopped, where an error was thrown or what a sanitizer found.
// Each line is set in, so that none of them reads as a line of the run that shows them.
const stderrOf = new WeakMap<object, string>();
function saidBy(runs: Record<string, object>) {
  const kept = 8192;
  return Object.entries(runs)
    .map(([command, outcome]) => {
      const stderr = (stderrOf.get(outcome) ?? "").trim();
      const shown =
        stderr.length <= 4 * kept
          ? stderr
          : `${stderr.slice(0, kept)}\n[${stderr.length - 2 * kept} characters are left out here]\n${stderr.slice(-kept)}`;
      return `\`${command}\` wrote to stderr:\n${shown.replace(/^(?=.)/gm, "    ")}`;
    })
    .join("\n");
}

async function outcomeOf(dir: string, words: string, caseBegan: number, ...flags: string[]) {
  layPackages(dir);
  // As users run it: whoever runs this file may have switched the thread off that reads the texts.
  const oneThread = !flags.includes("--aot") && existsSync(join(dir, "one-thread.txt")) ? "1" : "0";
  const env = {
    ...bunEnv,
    NO_COLOR: "1",
    BUN_FEATURE_FLAG_DISABLE_ASYNC_TRANSPILER: oneThread,
    BUN_DEBUG_TEST_AOT_WORDS: words,
  };
  const files = testFilesIn(dir);
  const { stdout, stderr, exitCode, limit, lasted } = await sharedSlot(runsUnderWay, slots, async () => {
    const limit = limitOfARun(leftOfItsCase(caseBegan));
    const started = performance.now();
    const ended = await run([bunExe(), "test", ...flags, ...files], dir, env, limit);
    return { ...ended, limit, lasted: performance.now() - started };
  });
  // The times differ from run to run, and each run has a folder of its own.
  const steady = stderr
    .split("\n")
    .filter(Boolean)
    .map(line => line.replace(/ \[[\d.]+m?s\]$/, "").replaceAll(dir, "."));
  // `bun test` names a test file above its tests, and with --rerun-each the run too: `a_test.mjs: (run #2)`.
  const names = new Set(files.map(file => file.slice("./".length)));
  const namesATestFile = (line: string) =>
    names.has(/^(.+?):(?: \(run #\d+\))?$/.exec(line)?.[1].replaceAll("\\", "/") ?? "");
  // What a run counts at its end, every line from ` N pass` to `Ran N tests across M files.`: the tests by how they ended, the errors between them, the snapshots, the calls of expect() and the
  // test files.
  const ran = steady.findLastIndex(line => /^Ran \d+ tests? across \d+ files?\.$/.test(line));
  const counted = steady.findLastIndex((line, index) => index < ran && /^ \d+ pass$/.test(line));
  const outcome = {
    printed: stdout.split("\n").filter(line => line && !line.startsWith("bun test v")),
    // Each test under the file that it is of: the tests of two files may have one title.
    tests: steady.filter(line => endsATest(line) || namesATestFile(line)),
    // The lines that name an error, as told() of ./commands reads the one of a program: a test may fail in both runs, and for another reason in each.
    // A compiled run finds a mistake of syntax when it builds, and says where behind the message: ` (2:28)`.
    errors: steady
      .filter(line => /^(error|[A-Za-z]*Error)\b/.test(line))
      .map(line => line.replace(/ \(\d+:\d+\)$/, "")),
    counts: counted < 0 ? [] : steady.slice(counted, ran + 1),
    exitCode,
    // A run that dies says why here.
    lastWords: exitCode > 1 ? steady.slice(-12) : [],
    // The lines on which a sanitizer names a fault. Its report ends a run with 1, as a failed test does, unless it is told to abort.
    reported: steady.filter(line => /^(==\d+==ERROR|SUMMARY): /.test(line)),
  };
  const isKilledAtItsLimit = limit !== undefined && exitCode === endedBySignal + 9 && lasted >= limit;
  const inSeconds = (milliseconds: number) => Math.round(milliseconds / 1000);
  const left = inSeconds(leftOfItsCase(caseBegan) ?? 0);
  const when = left > 0 ? `${left} s before the time limit of its case` : "when the time limit of its case had passed";
  stderrOf.set(outcome, isKilledAtItsLimit ? `${stderr}\nKILLED after ${inSeconds(lasted)} s, ${when}` : stderr);
  return outcome;
}

/**
 * One file took ten minutes, and CI's runner tries a file that fails four times. So `parts` files share the projects, each a stretch of them in the order of their names.
 */
export function testRunsInFolders(part: number, parts: number) {
  const projects = foldersIn(root).flatMap(area => foldersIn(join(root, area)).map(project => [area, project]));
  const stretch = Math.ceil(projects.length / parts);
  for (const [area, project] of projects.slice((part - 1) * stretch, part * stretch)) {
    test(`${area}/${project}`, async () => {
      const began = performance.now();
      // See the head of this file: such a folder stays behind where the tree is carried, and the project then runs without its packages.
      expect(literalPackagesIn(join(root, area, project)).slice(0, 3)).toEqual([]);
      // See the head of this file: the runner would run such a file where it lies, by itself and without the packages of its project, and here it would be no test file that is named in its order.
      expect(takenForTestsOfTheRepository(join(root, area, project)).slice(0, 3)).toEqual([]);
      const said = saidOf(join(root, area, project));
      if (said) {
        using dir = tempDir("aot-test-run-in-folder", join(root, area, project));
        const flags = flagsOf(join(root, area, project));
        const compiled = await outcomeOf(String(dir), wordsOfAll, began, "--aot", ...flags);
        // The file has the lines of the tests without the names of their files, and neither the errors nor the counts.
        const { printed, tests, exitCode, lastWords, reported } = compiled;
        expect(
          { printed, tests: tests.filter(endsATest), exitCode, lastWords, reported },
          saidBy({ "bun test --aot": compiled }),
        ).toEqual(said);
        return;
      }
      // A folder for each run: a build leaves files beside what it reads.
      using plainDir = tempDir("aot-test-run-in-folder", join(root, area, project));
      using compiledDir = tempDir("aot-test-run-in-folder", join(root, area, project));
      const flags = flagsOf(join(root, area, project));
      const [plain, compiled] = await Promise.all([
        outcomeOf(String(plainDir), "", began, ...flags),
        outcomeOf(String(compiledDir), wordsOfAll, began, "--aot", ...flags),
      ]);
      const bothSaid = saidBy({ "bun test --aot": compiled, "bun test": plain });
      // Two runs that a signal ends alike, or that hang alike up to their limit, would agree. So would two that end with the report of a sanitizer.
      expect(plain.exitCode, bothSaid).toBeLessThan(endedBySignal);
      expect({ plain: plain.reported, compiled: compiled.reported }, bothSaid).toEqual({ plain: [], compiled: [] });
      // Neither run is made again: where plain Bun has more than one answer the project fails, and what it races for is fixed in the project.
      const butForItsMark = markOf(join(root, area, project));
      // A run in which plain says nothing would pass for the wrong reason: it prints, or a test of it passes by what it expects.
      const ended = plain.tests.filter(endsATest);
      const saysOfPlain = plain.printed.length + ended.filter(line => line.startsWith("(pass) ")).length;
      expect(saysOfPlain, bothSaid).toBeGreaterThan(0);
      expect(ended.length, bothSaid).toBeGreaterThan(0);
      if (butForItsMark) {
        expect(butForItsMark(compiled), bothSaid).toEqual(butForItsMark(plain));
        expect(compiled, "the two runs agree: todo.txt goes out").not.toEqual(plain);
        return;
      }
      expect(compiled, bothSaid).toEqual(plain);
      if (!existsSync(join(root, area, project, "under.txt"))) return;
      using checkedDir = tempDir("aot-test-run-in-folder", join(root, area, project));
      const words = readFileSync(join(root, area, project, "under.txt"), "utf8").trim();
      const checked = await outcomeOf(String(checkedDir), words, began, "--aot", ...flags);
      expect(checked, saidBy({ [`bun test --aot, under ${words}`]: checked, "bun test": plain })).toEqual(plain);
    }, limitOfACase);
  }
}
