// Runs the programs under ./parallel: each must exit and print under `bun build --compile --aot` as it does under `bun <file>`.
//
//   bun test/aot/run-parallel.ts test/aot/parallel/classes/super-call.ts ..
//   bun test/aot/run-parallel.ts --jobs=4 --files-from=<a file with one path a line>      as scripts/runner.node.ts starts it
//   --no-erased       leaves out every build but the first: for whoever asks the system or this driver, and not the compiler. scripts/runner.node.ts says it
//   --under="<flags>"   behind its first build every program has one more, with these flags, and no other: how a bench looks for what nobody knows of yet
//   --one-guess-in=<n>   see below: which guesses fail on purpose in the build that has such. `<n>:<seed>` draws other turns. Never 1
//   --root=<folder>   the programs lie under that folder, not under ./parallel
//   --memory=<MB>     what all that runs at once may hold together. Without it: seven eighths of what the machine has available at the start
//   --seconds=<n>     the time limit of a run. Default: 90, or 240 under ASAN. --seconds-of-a-build=<n> is that of a build
//   --more-flags="--aot-check=Validate"   every build takes these flags too: the programs under the compiler's own checks. A check counts, prints and
//                     keeps more than a build without it: what a program says that a build counts or prints is not asked, and no `// Todo:` is held to fail
//   --env-of-the-executable="A=b C=d"   every executable runs with these variables too. No build does, and no reference: the programs under a collector that is forced, say.
//                     What a run counts, how it grows and what it prints of what the compiler saves hang on when the collector runs: they are not asked, and no `// Todo:` is held to fail
//   --instructions    how a program grows with its data, or a build with its program, is counted by `perf stat` (Linux): for a machine on which this process may open no counter of its own
//   --deal            builds and runs nothing: prints a line for each program, { ms, files }, with what all its builds take. scripts/runner.node.ts deals the programs to the shards by it
//   --keep-statistics   the first build of every program is asked what it counted, and the line of the file says it: `statistics: { <name>: <n>, .. }`, without the zeros:
//                     for whoever sums over all programs how often each mechanism of the compiler fires, build of Bun by build of Bun. CI does not say it
//
// THE FRAMES OF A STACK TRACE ARE NOT HELD TO PLAIN BUN: their number, names, lines and columns. The message is. A program that does not print as its reference does is compared once more
// without the lines that are frames and without the place behind the name of a file (`main.js:3:14`). If it still differs it may print frames as data (`error.stack.split("\n")[1]`): it is built and run once more,
// and so is its reference, behind a module that gives every stack trace the same ten frames (Error.prepareStackTrace). It passes if the two agree then, all four runs end alike,
// and each line in which the first two differ is another line behind that module ON BOTH SIDES: a line that plain Bun prints the same with other frames holds no frame, and what differs in it counts.
// (The second build is another program, and in other company a fault may not show.)
// A program that asks which file it began with (process.mainModule, require.main, import.meta.main, module.parent) is not built once more: behind that module every such answer is another one
// on both sides, frames or no frames, so a wrong line would pass.
// The line of a program that passes so says `framesDiffer: true`, and the last line of the run says how many did, and how many are skipped by a `// Todo: only frames (..): <why this driver cannot tell>`.
//
// NEITHER RUN IS MADE AGAIN WHERE THE TWO PART. A program of which plain Bun has more than one answer fails, and what it races for is fixed in the program.
//
// Every program is built in each way of harness/ways.ts: as written, and with its types erased.
// Where the compiler checks the types of no file, erasing them writes the bytes of the first build again: that build is left out, `ways` says "no types to erase" of it, and stderr counts these.
// The build where guesses fail counts the files: it takes --explain=statistics for that. Not of a program in TypeScript, nor of one whose first build is asked more than the others or whose lines name the flag.
// Each executable is held to the same run of plain Bun. Only the first build is asked what the program says that a build counts or prints.
// A program that says `// Under: <flags>: <why>` is built once more with those flags: it is the witness of a fault that showed only there.
// And every program is built once more with --aot-testing=FailSpeculations:<n>: one guess in n fails on purpose though its value would have passed. So each program with a loop or a guess walks the ways
// from its typed copies into the closed ones, which its own values seldom or never take, and must still print what plain Bun prints. n is 3, 2 and 7 in turns, by the number of CI's build, and 3
// anywhere else; the way in the line of a program names it. With 1 no typed copy is entered at all, and nothing is seen.
// And once more with --aot-harden=proof-checks: what the compiler has proven is asked again at run time, and a proof that does not hold stops the program by name. A stored program is right, so a stop
// there is a proof that is false or a question that is. The last line on stderr counts the builds of each way: a way that a flag leaves out is missing there, and --no-erased is named.
//
// Every program is built by itself, as anybody builds it: in its folder, with nothing but --compile --aot, a number of threads and its flags. What a build makes of a program
// goes by all that the build holds, and beside others a fault may not show: so nothing here is ever joined into one program, also not to compile Bun's library once for many.
// The first build of a program, the one where guesses fail and the one where proofs are checked differ in words of the engine alone. So on Linux the first forks in front of the engine,
// once for each of the two (BUN_AOT_FURTHER_BUILDS: src/runtime/cli/compile_command/further_builds.rs), and the program is read, checked and lowered once. One program in 64, in turns by
// the number of CI's build, is also built apart in the three ways, and fails if a byte differs. With slots to spare all are built apart: --jobs=1 forks for a single program too.
//
// A program may begin with comment lines that say how it is built and run:
//   // Flags: --aot-huge-heap          more flags for the build. A word that begins with ./ or ../ is a path from the folder of the program
//   // Entry points: ./child.cjs       further entry points, for what the program loads under a computed name. The program is what starts
//   // Runs by itself: <why>           it keeps more threads busy than a machine has processors: its runs come last, each with nothing beside it
//   // Env: TZ=America/New_York        the environment of both runs, one variable a line
//   // Env of the executable: A=b       the same, for the executable alone
//   // Env of the build: A=b            the same, for the build alone
//   // Build prints: 2 x <line>         how often the build prints exactly that line
//   // Build prints on x64: 2 x <line>  the same where process.arch is that word, and nothing anywhere else: what a compiler says of its machine code
//   // Reference: bun build --compile  it is compared with an executable built without --aot, with the flags that such a build takes
//   // Exit code: 3                    what both runs end with. Without the line a reference that does not end with 0 fails the program: two runs that
//                                      stop at the same error agree and show nothing
//   // Todo: <what>: <why>             it does not pass today. It is run all the same and reported as skipped, and fails once it passes: the line goes out.
//                                      It stands for the one difference that <what> names, and the program fails by any other:
//                                        it grows                  how it or its build grows is over its bound. What it prints is held as ever
//                                                                  Whether a build's mark is met is said only where instructions are counted: elsewhere half of its bound is not asked
//                                        "collected" | "KEPT"      it prints one of the two words where its reference prints the other. Everything else that the two print, and how they end, is held as ever
//                                        only frames (..)          see above
//                                      A line that says none of the three fails the program, on whatever platform the line is for.
//                                      No `Todo` of any kind stands for a death: what a signal ends, what passes a limit of time or memory, a report of a sanitizer,
//                                      a failed assertion and an internal compiler error fail the program whatever it is marked with
//   // Todo on win32 x64: <why>        the same where process.platform and process.arch are those two, and nothing anywhere else. There it goes before a `// Todo:`
//   // Todo under ASAN: <why>          the same where Bun is built with the address sanitizer, and nothing anywhere else. There it goes before the other two
//                                      How a program or its build grows is not asked under ASAN, so no `// Todo:` of a program that says `// Grows:` is held to fail there,
//                                      nor where no instructions are counted
//   // Todo under --aot-erase-types: <why>   its build with those flags does not pass today. The others are held as ever. It fails once that one passes: the line goes out.
//   // Todo under a check: <why>       the same for every build with --aot-check= among its flags
//   // No build under --aot-harden=proof-checks: <why>   it is not built with those flags. The others are held as ever. For a build that outgrows the machine: <why> says how large it is
//                                      It names one of the ways in which every program is built whatever the build of CI, or one of the program's own `// Under:`.
//                                      It and the two `// Prints what ..:` stand in the head
//                                      and say why: a line that does not fails the program (harness/lines-that-leave-out.ts). stderr lists what they leave out behind the
//                                      counts of the builds, and every-stored-program-is-built-once-more-where-guesses-fail.test.ts holds the list of all of them
//   // Under: <flags>: <why>           it is built once more with those flags, and held to the same. A line for each such build
//   // Prints what the compiler saves: <what>   its output counts cells, promises or the like. What it prints is compared in the first build alone, and not under --more-flags.
//                                      Every other build is made and run: `ways` says "built and run, not compared" of it, not "pass"
//   // Prints what goes by the copy that runs: <what>   the same, for what the language leaves open and a typed copy of its code answers otherwise than the closed one: the bytes of a NaN
//   // STATISTIC: <name> (= | >= | <=) <n>   what the build must have counted
//   // STATISTIC on x64: <name> (= | >= | <=) <n>   the same where process.arch is that word, and nothing anywhere else. The word is x64 or arm64
//   // COUNT: <name> (= | >= | <=) <n>       what the executable of the first build must have counted when it ends: no clock, and the same on every machine.
//                                      A name as BUN_JSC_aotCountsPath writes it (operation:operationAOTGetById, counter:CompiledStructuresCreated), or
//                                      `operations`: all calls into the run time. The run has no collection. What the program starts counts too
//   // COUNTER: <name> (= | >= | <=) <n>     the same, with the name without its kind (CompiledStructuresCreated, operationAOTGetById)
//   // COUNTER in every build: <name> (= | >= | <=) <n>   the same, for a count that depends neither on the build's flags nor on collections (WasmInstancesInterpreted):
//                                      it is asked of every build's executable, and the run is the ordinary one, with collections
//                                      Each of the three may end with ` Todo: <why>`: it is not met today. It is asked all the same, and fails once it is met: the words go out.
//                                      ` Todo on win32: <why>`: the same where process.platform is that, and the bound is held as ever anywhere else.
//                                      ` Todo on linux x64: <why>`: where process.arch is the second word too: how often the allocator asks for room hangs on it.
//                                      What was counted for it stands in the line of the file: `goalsNotMet: { "<name> <= <n>": <counted> }`. The bound alone says
//                                      neither how far off it is nor that it moves further off: tools/goals-that-grew.ts holds two runs against one another.
//                                      The rest of the program is held as ever. A name that nothing counts fails with or without them.
//                                      A line that begins like one of the three and is not of that form fails the program: nothing that looks like a bound is passed over.
//                                      In a folder with a main file they may stand in any file: none of the others is a program
//   // Sizes: 1000 4000 16000          what one piece of its data costs must not hang on how much data there is. The program makes its data of the size that SIZE says and
//   // Passes: 350                     does its deed PASSES times over. Three sizes, each four times the one before. The executable of the first build is run at each, and
//   // Grows: linear                   (t(16n) - t(4n)) / (t(4n) - t(n)) is at most 6: the differences strike out the start, linear gives 4, n log n less than 5, a square 16.
//                                      t is a count of instructions: under --instructions, and without it wherever Linux lets this process open a counter of its own (in CI:
//                                      Alpine on x64). Elsewhere the executable is run at each size all the same and held to end as the program ends, and what the clock
//                                      read is said and not judged. So a square that only the code for one platform has shows only where that platform counts.
//                                      All three lines or none. Not asked under --more-flags or ASAN.
//                                      Whoever writes one: the passes make some 200 M instructions at the smallest size; what it keeps alive stays small (past some 30,000
//                                      cells a unit costs twice as much, once, in plain Bun too: three sizes cannot tell that step from a square); plain Bun is linear in it
//   // Grows: the build, linear        the program is a WRITER: it prints a program of the size SIZE that holds PASSES copies of its function under names of their own. Any three
//                                      rising sizes. Each of the three programs is built with one thread, and its executable must print what plain Bun prints of it. What the
//                                      build holds at its peak may rise by 200 bytes for each byte that the program grows by (the dearest takes 70), and 32 MB.
//                                      The peak is the most memory of its own that the build held (its anonymous pages, looks 2 ms apart, of the first and the last size): one
//                                      reading where that is inside the bound by 10 MB, else the greatest of three. It holds no page of the executable: how many of those a build
//                                      maps hangs on how they came into the page cache, and differs by 25 MB for the same build. Where anonymous pages can't be read (macOS,
//                                      Windows) it is the largest resident set that the kernel counted for the build.
//   // Room of the peak: 62 MB: <why>  in place of the 32 MB, for a writer whose short lines each copy much code in line: its peak rises in line with its size and by more than its
//                                      text says. The why names the cause and the numbers that were read.
//                                      WHERE INSTRUCTIONS ARE COUNTED what the build takes must grow as the size does: (t3 - t2) / (t2 - t1) is at most 1.5 times (s3 - s2) / (s2 - s1).
//                                      That is under --instructions, and without it wherever Linux lets this process open a counter of its own (in CI: Alpine on x64, as for build-scaling).
//                                      Only a count says that: a build has a long start of its own, and by the clock what lies between two builds drowns in it
//   // Grows: the build, a square      the same, held against the squares of the sizes: what is so today and ought to be linear. Work that doubles with each step is over both
// Those lines may also stand at the end, in front of the last comment: a stored output may name lines of the program, and a line more at the top moves them.
// It may end with a comment that says what is expected where that is not what plain Bun does:
//   /* Output: .. */                   what the executable prints. Behind a line `exit code <n>` stands the line that names the error
//   /* Output under ASAN: .. */        the same under ASAN, where plain Bun cannot say it. Elsewhere plain Bun is the reference
//   /* Build errors: .. */             the build ends with exit code 1 and these `error:` lines
//
// Prints a line of JSON when it takes a file ({ file, state: "compiling" }) and one when the file is through
// ({ file, state: "pass", compileMs, runMs, plainMs, buildMB, runMB, plainMB }, { file, state: "fail", stage, message, expected, actual } or { file, state: "skip", message }).
// One such line a file, when every way to build it is through. `ways` says how each went.
//
// Every build and every run has a time limit. What passes it is ended with everything it started, and the program fails alone.
// What a signal ends is judged at once, by that signal: nothing writes a core dump, and nothing that it leaves behind is waited for.
// All that runs at once shares the memory that the machine has: where that runs short, what holds most is ended, and its program fails alone.
// An executable is as large as Bun. What is built is run before more is built, and an executable goes when its program is judged.
// However the driver ends, nothing that it started runs on and its temporary folder is gone.
// Its last line, on stderr, says where the time went.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statfsSync, statSync, writeFileSync } from "node:fs";
import { availableParallelism, constants, tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { measureHere, openInstructionCounter } from "./analysis-scaling/measure-here";
import { lineThatLeavesOut, whyLineThatLeavesOutIsNotRead } from "./harness/lines-that-leave-out";
import { buildFlags, runtimeEnvironment } from "./harness/flags";
import { availableMemory, endAtMemoryLimitTogether, processesBelow } from "./harness/memory-limit";
import { stacksOf } from "./harness/stacks-of-a-run";
import { ways } from "./harness/ways";
import { withoutCoreDump } from "./harness/without-core-dump";
import "./harness/without-installing-packages";

/** `overLimit`: why the driver ended it. */
type Output = { exitCode: number | null; signal: string | null; stdout: string; stderr: string; overLimit?: string };
type Bound = { name: string; relation: string; bound: number; todo?: string };
type Program = {
  file: string;
  path: string;
  flags: string[];
  env: Record<string, string>;
  envOfExecutable: Record<string, string>;
  envOfBuild: Record<string, string>;
  buildPrints: { times: number; line: string }[];
  entryPoints: string[];
  comparesWithCompiled: boolean;
  printsWhatIsSaved: boolean;
  runsByItself: boolean;
  weight: number;
  namesModules: boolean;
  asksForEntryPoint: boolean;
  exitCode: number;
  todo?: string;
  todoOfBuildWith: (flags: readonly string[]) => string | undefined;
  isNotBuiltWith: (flags: readonly string[]) => boolean;
  marksNotRead: string[];
  /** The lines `// No build under ..:` and `// Prints what ..:` that name no way, say no reason or stand below the head. */
  linesThatLeaveOutNotRead: string[];
  /** The flags of each further build that it asks for. */
  under: string[][];
  statistics: Bound[];
  counts: Bound[];
  countsInEveryBuild: Bound[];
  boundsNotRead: string[];
  /** What `// Sizes:` and `// Passes:` say. */
  growth?: { sizes: number[]; passes: number; of: "the run" | "the build"; power: number; roomOfPeakMB?: number };
  growthNotRead?: string;
  output?: string;
  buildErrors?: string;
  way: "compiled" | `under ${string}`;
  /** Of a build behind the first: why it does not pass today. */
  todoOfWay?: string;
  /** How many files the compiler checks: the build where guesses fail tells it, the one with erased types waits for it. Undefined where that build counted nothing. */
  tellFilesChecked?: (count?: number) => void;
  filesChecked?: Promise<number | undefined>;
  /** Of a first build: the builds that it makes in forks of itself. */
  forksFor?: Program[];
  /** Of such a build: what the fork made. Undefined where there was none. */
  forked?: PromiseWithResolvers<Build | undefined>;
  isBuiltApartToo?: boolean;
};
type Build = { executable: string; output: Output; ms: number; peakMB: number; differsFromBuildApart?: boolean };

// A weight of one is what the build of a small program takes.
const msOfWeight = 300;
// Whoever names one of these, in whichever of its files, brings thousands of functions of Bun's library, and takes as long to build as eight other programs.
const namesMuchOfTheLibrary =
  /["'`](?:node:)?(?:assert|child_process|cluster|console|crypto|dgram|diagnostics_channel|dns|events|fs|https?|http2|inspector|net|perf_hooks|readline|repl|stream|tls|tty|util|v8|worker_threads|zlib)(?:\/[a-z]+)?["'`]|\bWorker\b|\bprocess\.std(?:in|out|err)\b/;
// So does whoever lets one of these stand as a value: all that hangs on it is out of the compiler's sight.
const handsOutObjectOfHost = /(?<![.\w$"'`:])(?:globalThis|process|Bun)\b(?!\s*\??\.\s*[A-Za-z_$])(?!["'`:])/;
// Whoever names one of these, in whichever of its files, gets another answer behind another entry point.
const asksForEntryPoint = /\bmainModule\b|\brequire\s*\.\s*main\b|\bmeta\s*\.\s*main\b|\bmodule\s*\.\s*parent\b/;
// And whoever was seen to take long, which no text tells: the table by which the shards are dealt lists only such programs.
const tests = resolve(import.meta.dir, "..");
const tookMs = new Map(
  Object.entries<{ default?: number }>(JSON.parse(readFileSync(join(tests, "expected-durations.json"), "utf8")))
    .filter(([path]) => path.startsWith("aot/"))
    .map(([path, lanes]) => [join(tests, path), lanes.default ?? 0]),
);
/** Asks the file and the files that it names by relative paths, and those that they name. */
function someFileOf(path: string, holds: (text: string) => boolean) {
  const paths = [path];
  for (const path of paths) {
    const text = readFileSync(path, "utf8");
    if (holds(text)) return true;
    for (const [, name] of text.matchAll(/(?:\bfrom|\bimport|\bimport\(|\brequire\()\s*["'](\.\.?\/[^"'\n]+)["']/g)) {
      const named = resolve(dirname(path), name);
      const found = ["", ".ts", ".js", ".mjs", ".cjs", ".tsx", ".mts", ".cts"]
        .map(extension => named + extension)
        .find(candidate => statSync(candidate, { throwIfNoEntry: false })?.isFile());
      if (found && /\.[cm]?[jt]sx?$/.test(found) && !paths.includes(found)) paths.push(found);
    }
  }
  return false;
}
// What a program took in CI, in milliseconds: its build and its runs. One that takes under a second has no entry.
const tookInCI: Record<string, { default?: number } | undefined> = (() => {
  try {
    return JSON.parse(readFileSync(join(import.meta.dir, "..", "expected-durations.json"), "utf8"));
  } catch {
    return {};
  }
})();
/** In milliseconds. */
const expectedTimeOf = (program: Program) =>
  tookInCI[relative(join(import.meta.dir, ".."), program.path).replaceAll("\\", "/")]?.default ?? 800 * program.weight;
const longestTextShown = 16 * 1024;

const option = (name: string) =>
  process.argv.find(argument => argument.startsWith(`--${name}=`))?.slice(name.length + 3);
const root = resolve(option("root") ?? join(import.meta.dir, "parallel"));
const listed = option("files-from");
const files = listed
  ? readFileSync(listed, "utf8").split(/\r?\n/).filter(Boolean)
  : process.argv.slice(2).filter(argument => !argument.startsWith("--"));
const jobs = Number(option("jobs")) || availableParallelism();
const takesTheFirstBuildAlone = process.argv.includes("--no-erased");
const moreFlags = option("more-flags")?.split(/\s+/).filter(Boolean) ?? [];
const envOfEveryExecutable = Object.fromEntries(
  (option("env-of-the-executable")?.split(/\s+/).filter(Boolean) ?? []).map(word => word.split(/=(.*)/s).slice(0, 2)),
);
const runsAreAsUsersRunThem = !Object.keys(envOfEveryExecutable).length;
const countsInstructions = process.argv.includes("--instructions");
const keepsStatistics = process.argv.includes("--keep-statistics");
const statisticsKept = new Map<string, Record<string, number>>();
/** Of each bound that says ` Todo:` here and was asked: what was counted. */
const countedForGoalsNotMet = new Map<string, Record<string, number>>();
const goalsNotMetOf = (file: string) =>
  countedForGoalsNotMet.has(file) ? { goalsNotMet: countedForGoalsNotMet.get(file) } : {};
if (countsInstructions && !Bun.which("perf")) throw new Error("--instructions: there is no `perf` here");
let opensCounter: boolean | undefined;
/** Asked by the first program that needs it: where no counter opens, a line on stderr says why. */
function opensCounterOfItsOwn() {
  if (opensCounter === undefined) {
    const close = process.platform === "linux" ? openInstructionCounter(0) : undefined;
    close?.();
    opensCounter = !!close;
  }
  return opensCounter;
}
const isASAN = (() => {
  try {
    return require("bun:internal-for-testing").isASANEnabled() as boolean;
  } catch {
    return basename(process.execPath).includes("asan");
  }
})();
const askedOfAll = option("under")?.split(/\s+/).filter(Boolean);
const isCheck = (flag: string) => flag.startsWith("--aot-check=");
const numberOfBuild = Number(process.env.BUILDKITE_BUILD_NUMBER ?? 0);
const oneGuessIn = option("one-guess-in") ?? String([3, 2, 7][numberOfBuild % 3]);
if (!/^(?:[2-9]|[1-9]\d+)(?::\d+)?$/.test(oneGuessIn)) throw new Error(`--one-guess-in=${oneGuessIn}: <n> or <n>:<seed>, and n over 1`);
const whereGuessesFail = [`--aot-testing=FailSpeculations:${oneGuessIn}`];
const whereProofsAreChecked = ["--aot-harden=proof-checks"];
const waysBehindTheFirst = ways.map(({ flags }) => flags).filter(flags => flags.length > 0);
const isOneOfTheWays = (flags: readonly string[]) => waysBehindTheFirst.some(way => way.join(" ") === flags.join(" "));
/** The flags of each build of a program behind the first. */
function furtherBuilds({ under, flags: own, buildErrors, isNotBuiltWith }: Program) {
  if (takesTheFirstBuildAlone || moreFlags.length || buildErrors !== undefined) return [];
  const asked: (readonly string[])[] = askedOfAll
    ? [askedOfAll]
    : [...waysBehindTheFirst, whereGuessesFail, whereProofsAreChecked, ...under.filter(flags => !isOneOfTheWays(flags))];
  const seen = new Set<string>();
  return asked.filter(flags => {
    const key = flags.join(" ");
    if (seen.has(key) || flags.every(flag => own.includes(flag)) || isNotBuiltWith(flags)) return false;
    seen.add(key);
    return true;
  });
}
const erasesTypes = (flags: readonly string[]) => flags.join(" ") === buildFlags.eraseTypes;
/**
 * Whether the compiler is asked. Names do not tell that there are none: it reads TypeScript in a file without an extension too, or behind `with { type: "ts" }`.
 * A first build that is asked more than the others takes a report, ends in front of its run, runs without collections or is not held to the memory of plain Bun: the second stands for the plain one.
 */
function mayHaveNoTypesToErase(program: Program) {
  const { path, statistics, buildPrints, counts, growth, under, todoOfBuildWith } = program;
  const builds = furtherBuilds(program);
  return (
    !/\.[cm]?tsx?$/.test(path) &&
    !(statistics.length || buildPrints.length || counts.length || growth) &&
    !(under.some(erasesTypes) || todoOfBuildWith([buildFlags.eraseTypes]) !== undefined) &&
    builds.includes(whereGuessesFail) &&
    builds.some(erasesTypes)
  );
}
const withoutTypesToErase = new Set<Program>();
// A driver that is killed outright leaves its folder. Every build writes into the folder, and none takes hours.
for (const name of readdirSync(tmpdir())) {
  if (!name.startsWith("aot-parallel-")) continue;
  const left = join(tmpdir(), name);
  if (Date.now() - (statSync(left, { throwIfNoEntry: false })?.mtimeMs ?? Infinity) > 2 * 60 * 60_000)
    rmSync(left, { recursive: true, force: true });
}
const folder = mkdtempSync(join(tmpdir(), "aot-parallel-"));
let saidAt = 0;
let lastTaken: object | undefined;
const say = (line: object) => {
  saidAt = performance.now();
  console.log(JSON.stringify(line));
};
// What a stored output and the search for `error` lines rely on. Both runs get the same environment: a program may print it.
const { FORCE_COLOR: _, ...inherited } = process.env;
const environment = {
  ...inherited,
  NO_COLOR: "1",
  TZ: "Etc/UTC",
  BUN_AOT_VERBOSE: "1",
  // For the builds. No user sets it, so what is RUN runs without it, the executable and plain Bun alike (`envOfRuns`): the reference is `bun <file>` as users run it.
  // On one thread plain Bun reads the texts in the order in which they are asked for, which hid what a ring of modules does at default flags.
  BUN_FEATURE_FLAG_DISABLE_ASYNC_TRANSPILER: "1",
  // A Bun ends with the process that started it, and takes along what it started itself.
  BUN_FEATURE_FLAG_NO_ORPHANS: "1",
  // A Bun that a signal ends starts a command that sends a report. It goes where scripts/runner.node.ts says, or nowhere.
  ...(!inherited.BUN_CRASH_REPORT_URL && { BUN_ENABLE_CRASH_REPORTING: "0" }),
  ...(isASAN && {
    // The slow unwinder aborts in a frame of compiled code and cuts the report off.
    ASAN_OPTIONS:
      (inherited.ASAN_OPTIONS ?? "allow_user_segv_handler=1:disable_coredump=0:detect_leaks=0") +
      ":fast_unwind_on_fatal=1",
  }),
};
// A build is a user's build: with the two variables that Bun's tests run under it would find the modules of Bun's own tests.
const { BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING: __, BUN_GARBAGE_COLLECTOR_LEVEL: ___, ...environmentOfUser } = environment;
// But for where it goes: the build writes the program alone, a file that starts as the executable would, and not a copy of Bun with the program behind it.
// `// Env of the build: BUN_AOT_WRITES_PROGRAM_ALONE=0` is for a program that asks about the file, AOT_REAL_EXECUTABLES=1 around the driver for all of them.
// On Linux alone: nothing starts such a file on Windows, and nobody has seen one start on macOS.
const environmentOfBuilds = {
  ...environmentOfUser,
  ...(process.platform === "linux" &&
    !process.env.AOT_REAL_EXECUTABLES && { BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING: "1", BUN_AOT_WRITES_PROGRAM_ALONE: "1" }),
};
let hasFailed = false;

let free = jobs;
const waiting: (() => void)[] = [];
type WaitingBuild = {
  weight: number;
  asksFor: { room: boolean; last: boolean; oneSlot?: boolean };
  start: (slots: number) => void;
};
const waitingBuilds: WaitingBuild[] = [];
/** The longest first: what is left for the end is short. */
function takeLongestBuild() {
  const isFull = !hasRoomForExecutables();
  let longest = -1;
  for (let index = 0; index < waitingBuilds.length; index++) {
    const [one, other] = [waitingBuilds[index], waitingBuilds[longest]];
    if (isFull && one.asksFor.room) continue;
    if (!other || (one.asksFor.last === other.asksFor.last ? one.weight > other.weight : other.asksFor.last))
      longest = index;
  }
  return longest < 0 ? undefined : waitingBuilds.splice(longest, 1)[0];
}
/** Whenever slots are free again, or an executable is gone. A build that waits for room holds no slots: the runs that make room need them. */
function startBuilds() {
  while (free > 0) {
    const build = takeLongestBuild();
    if (!build) return;
    const given = Math.min(free, sharesOf(build.weight));
    takeFreeSlots(given);
    onDisk.underWay++;
    build.start(given);
  }
}
let expectedTimeOfAll = Infinity;
/** On one thread the longest build of a shard takes nearly as long as all the others together on the other slots. How many slots' worth of all the builds one is. */
const sharesOf = (expectedTime: number) => Math.max(1, Math.round(expectedTime / (expectedTimeOfAll / jobs)));
// Where the time went, in milliseconds. `inFlight`: summed over the slots that are taken.
const spent = { notedAt: 0, inFlight: 0, withFreeSlots: 0, beforeFirstSlot: 0, lastFullAt: 0, forMemory: 0 };
let waitForMemory = 0;
/** In front of every change of `free` and of `waitForMemory`. */
function noteTime() {
  const now = performance.now();
  const passed = now - spent.notedAt;
  spent.inFlight += (jobs - free - waitForMemory) * passed;
  if (free + waitForMemory > 0) spent.withFreeSlots += passed;
  else spent.lastFullAt = now;
  if (waitForMemory > 0) spent.forMemory += passed;
  if (!spent.beforeFirstSlot) spent.beforeFirstSlot = now;
  spent.notedAt = now;
}
function takeFreeSlots(count: number) {
  noteTime();
  free -= count;
}
async function withSlot<T>(work: () => Promise<T>): Promise<T> {
  if (free > 0) takeFreeSlots(1);
  else await new Promise<void>(resolve => waiting.push(resolve));
  try {
    await untilThereIsRoom();
    return await work();
  } finally {
    giveBack(1);
  }
}
const othersAreThrough = Promise.withResolvers<void>();
let lastByItself = othersAreThrough.promise;
/** Every slot, once all that shares the slots is through: nothing waits with slots in its hand. One at a time. */
function withEverySlot<T>(work: () => Promise<T>): Promise<T> {
  const result = lastByItself.then(async () => {
    const held = free;
    takeFreeSlots(held);
    // The build of another such program may still hold some.
    const rest = Array.from({ length: jobs - held }, () => new Promise<void>(resolve => waiting.push(resolve)));
    try {
      await Promise.all(rest);
      await untilThereIsRoom();
      return await work();
    } finally {
      giveBack(jobs);
    }
  });
  lastByItself = result.then(
    () => {},
    () => {},
  );
  return result;
}
function giveBack(slots: number) {
  for (; slots > 0; slots--) {
    const next = waiting.shift();
    if (next) next();
    else takeFreeSlots(-1);
  }
  startBuilds();
}
const memory = endAtMemoryLimitTogether(
  Number(option("memory")) * 2 ** 20 || (availableMemory() * 7) / 8,
  "the fattest",
);
const sizeOfBun = statSync(process.execPath).size;
const leftOnDisk = () => {
  const { bavail, bsize } = statfsSync(folder);
  return bavail * bsize;
};
// A build copies Bun and then writes the executable.
const hasRoomFor = (isBuild: boolean) =>
  memory.hasRoom() && (!isBuild || running.size === 0 || leftOnDisk() > 3 * sizeOfBun);
async function untilThereIsRoom(isBuild = false) {
  if (hasRoomFor(isBuild)) return;
  noteTime();
  waitForMemory++;
  while (!hasRoomFor(isBuild)) await Bun.sleep(50);
  noteTime();
  waitForMemory--;
}
const onDisk = { bytes: 0, executables: 0, mostBytes: 0, mostExecutables: 0, largest: 0, underWay: 0 };
/** Where starts are slow (seconds for the first start of each executable on macOS), builds would fill the disk with what waits for its run. With nothing under way one build may always start. */
const hasRoomForExecutables = () =>
  free === jobs || onDisk.bytes + onDisk.underWay * onDisk.largest <= leftOnDisk() / 4;
/** Answers what removes it. */
function noteExecutable(path: string) {
  let size = statSync(path, { throwIfNoEntry: false })?.size ?? 0;
  onDisk.bytes += size;
  onDisk.executables += size ? 1 : 0;
  onDisk.largest = Math.max(onDisk.largest, size);
  onDisk.mostBytes = Math.max(onDisk.mostBytes, onDisk.bytes);
  onDisk.mostExecutables = Math.max(onDisk.mostExecutables, onDisk.executables);
  return () => {
    rmSync(path, { force: true });
    onDisk.bytes -= size;
    onDisk.executables -= size ? 1 : 0;
    size = 0;
    startBuilds();
  };
}
let buildsToStart = 0;
/** A build has a thread for each slot that it holds: as many as it has shares of all the builds while others wait, and its share of the free ones when few are left. */
async function withSlotsOfBuild<T>(
  weight: number,
  asksFor: WaitingBuild["asksFor"],
  work: (threads: number) => Promise<T>,
): Promise<T> {
  buildsToStart++;
  const slots = new Promise<number>(start => waitingBuilds.push({ weight, asksFor, start }));
  // The builds that are asked for in one turn all count.
  await Promise.resolve();
  startBuilds();
  let held = await slots;
  const spare = Math.max(Math.min(sharesOf(weight) - held, free), Math.floor(free / buildsToStart--));
  const more = asksFor.oneSlot ? 0 : spare;
  takeFreeSlots(more);
  held += more;
  try {
    await untilThereIsRoom(true);
    return await work(held);
  } finally {
    onDisk.underWay--;
    // Once whoever waits for the build has asked for the runs of what it made: they come first.
    setImmediate(giveBack, held);
  }
}

const isWindows = process.platform === "win32";
/** In seconds, for a run or a build of weight one, and for each further unit of weight. Several times what a busy machine takes. */
const timeLimit = (cmd: string[], weight = 1) =>
  (Number(option(cmd[1] === "build" ? "seconds-of-a-build" : "seconds")) || (isASAN || cmd.some(isCheck) ? 240 : 90)) +
  (isASAN ? 30 : 15) * (weight - 1);
const secondsToAnswer = 3;

/** CPU time and the state and wait channel of each thread, from /proc. */
function describeThreads(pid: number) {
  if (process.platform !== "linux") return "";
  try {
    let seconds = 0;
    const states = new Map<string, number>();
    for (const thread of readdirSync(`/proc/${pid}/task`)) {
      const read = (file: string) => readFileSync(`/proc/${pid}/task/${thread}/${file}`, "utf8").trim();
      // The fields after the parenthesized name: state first, utime and stime (in 1/100 s) at 11 and 12.
      const stat = read("stat");
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      seconds += (Number(fields[11]) + Number(fields[12])) / 100;
      const waitChannel = read("wchan");
      const state = `${fields[0]}${waitChannel && waitChannel !== "0" ? ` ${waitChannel}` : ""}`;
      states.set(state, (states.get(state) ?? 0) + 1);
    }
    const threads = [...states].sort((a, b) => b[1] - a[1]).map(([state, count]) => `${count} ${state}`);
    return ` (CPU time ${seconds.toFixed(1)} s; threads: ${threads.join(", ")})`;
  } catch {
    return "";
  }
}

/** Each child leads a process group of its own, which holds whatever it starts. */
const running = new Set<number>();
function endGroup(pid: number, signal: "SIGTERM" | "SIGKILL") {
  // The group of process 1 or 0 would be everybody, or this driver.
  if (!(pid > 1)) return;
  try {
    if (!isWindows) process.kill(-pid, signal);
    else if (signal === "SIGKILL")
      Bun.spawnSync(["taskkill", "/pid", String(pid), "/t", "/f"], { stdio: ["ignore", "ignore", "ignore"] });
  } catch {}
}
process.on("exit", () => {
  for (const pid of running) endGroup(pid, "SIGKILL");
  // On Windows the file of an executable stays in use for a moment behind its end.
  try {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {}
});
for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"] as const) process.on(signal, () => process.exit(2));
// Whoever reads these lines ends a driver that says nothing for minutes. A build may take that long.
setInterval(() => {
  if (lastTaken && running.size && performance.now() - saidAt > 60_000) say(lastTaken);
}, 10_000).unref();

const processes = Object.fromEntries(
  ["builds", "executables", "references"].map(kind => [kind, { count: 0, ms: 0, cpuMs: 0, longestMs: 0, longest: "" }]),
);
let lastToEnd = "";
function noteProcess(cmd: string[], cwd: string, ms: number, cpuMs: number) {
  const isBuild = cmd[1] === "build";
  const isReference = cmd[0] === process.execPath;
  const entryPoint = cmd.find(word => /^\.\.?\//.test(word) || word.startsWith(root));
  // An executable has the name of its program, and runs in the folder of the program.
  const what = relative(
    root,
    isBuild ? resolve(cwd, entryPoint ?? ".") : isReference ? cmd[1] : join(cwd, basename(cmd[0])),
  );
  const kind = processes[isBuild ? "builds" : isReference ? "references" : "executables"];
  kind.count++;
  kind.ms += ms;
  kind.cpuMs += cpuMs;
  if (ms > kind.longestMs) [kind.longestMs, kind.longest] = [ms, what];
  lastToEnd = `${isBuild ? "the build of " : ""}${what}`;
}
function describeTime() {
  noteTime();
  const wall = performance.now();
  const inSeconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
  return [
    `${basename(import.meta.path)}: ${inSeconds(wall)} for ${files.length} programs, ${(spent.inFlight / wall).toFixed(2)} of ${jobs} jobs in flight`,
    ...Object.entries(processes).map(
      ([name, { count, ms, cpuMs, longestMs, longest }]) =>
        `${count} ${name}: ${inSeconds(ms)}, ${inSeconds(cpuMs)} of CPU, the longest ${inSeconds(longestMs)}: ${longest}`,
    ),
    `${inSeconds(spent.withFreeSlots)} with fewer in flight: ${inSeconds(spent.beforeFirstSlot)} before the first build, ` +
      `${inSeconds(spent.forMemory)} waiting for memory or disk, ${inSeconds(wall - Math.max(spent.lastFullAt, spent.beforeFirstSlot))} at the end, behind ${lastToEnd}`,
    `${Math.round(onDisk.mostBytes / 2 ** 20)} MB in ${onDisk.mostExecutables} executables on disk at most`,
  ].join(" | ");
}

async function start(cmd: string[], cwd: string, env: Record<string, string | undefined>, seconds = timeLimit(cmd)) {
  const began = performance.now();
  const child = Bun.spawn({
    cmd: withoutCoreDump(cmd),
    cwd,
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    detached: !isWindows,
  });
  const { pid } = child;
  running.add(pid);
  // A build that is asked to end says what each of its threads is still compiling.
  const answers = cmd[1] === "build" && !isWindows;
  const forks = !!env.BUN_AOT_FURTHER_BUILDS;
  using held = memory.watch({ pid, leadsAGroup: true }, cmd[1] !== "build" || forks, answers);
  let ranOver = false;
  let threadsAtLimit = "";
  let stacksAtLimit = "";
  const end = (signal: "SIGTERM" | "SIGKILL") => {
    if (!ranOver) threadsAtLimit = describeThreads(forks ? (processesBelow(pid)[1] ?? pid) : pid);
    // They stand behind what the run itself has said. A build says what its threads are at.
    if (!ranOver && cmd[1] !== "build") stacksAtLimit = stacksOf(pid);
    ranOver = true;
    endGroup(pid, signal);
  };
  const endIn = (ms: number) => [
    setTimeout(end, ms, "SIGKILL"),
    ...(answers ? [setTimeout(end, ms - secondsToAnswer * 1000, "SIGTERM")] : []),
  ];
  const timers = endIn(seconds * 1000);
  /** Each build that the process makes has all the time that their front end has left. */
  const textOfForks = async () => {
    let text = "";
    let left: number | undefined;
    let ended = 0;
    for await (const chunk of child.stderr.pipeThrough(new TextDecoderStream())) {
      text += chunk;
      if (text.includes("[aot] further build 1\n")) left ??= seconds * 1000 - (performance.now() - began);
      const endedBefore = ended;
      ended = text.match(/\[aot\] further build \d+ ended by /g)?.length ?? 0;
      if (ended === endedBefore || ranOver || child.exitCode !== null || child.signalCode) continue;
      timers.splice(0).forEach(clearTimeout);
      timers.push(...endIn(left!));
    }
    return text;
  };
  // What a signal ended has printed all that it will. What it leaves behind, as the command that sends the report, has a second.
  if (!isWindows)
    child.exited.then(() => (child.signalCode || forks) && timers.push(setTimeout(endGroup, 1000, pid, "SIGKILL")));
  try {
    // What the child started may hold its pipes open when the child itself is gone: the limits hold until they close.
    const [stdout, stderr, exitCode] = await Promise.all([
      child.stdout.text(),
      forks ? textOfForks() : child.stderr.text(),
      child.exited,
    ]);
    const output: Output = {
      exitCode: child.signalCode ? null : exitCode,
      signal: child.signalCode,
      stdout,
      stderr: stderr + stacksAtLimit,
      overLimit: held.exceeded
        ? held.held
        : ranOver
          ? `it ran over ${seconds} s${threadsAtLimit}`
          : describeFullDisk(exitCode, stderr),
    };
    const ms = Math.round(performance.now() - began);
    noteProcess(cmd, cwd, ms, Number(child.resourceUsage()?.cpuTime.total ?? 0) / 1000);
    const userMs = Number(child.resourceUsage()?.cpuTime.user ?? 0) / 1000;
    // Nothing is held on Windows, where the watcher tells nothing either.
    const mostResidentMB = isWindows ? 0 : Math.round(Number(child.resourceUsage()?.maxRSS ?? 0) / 2 ** 20);
    return { output, ms, userMs, peakMB: Math.round(held.peak / 2 ** 20), mostResidentMB };
  } finally {
    timers.forEach(clearTimeout);
    if (!isWindows) endGroup(pid, "SIGKILL");
    running.delete(pid);
  }
}
const describeFullDisk = (exitCode: number | null, stderr: string) =>
  exitCode !== 0 && stderr.includes("ENOSPC")
    ? `the disk is full: ${Math.round(leftOnDisk() / 2 ** 20)} MB are left for ${folder}`
    : undefined;
const describeEnd = ({ exitCode, signal, overLimit }: Output) =>
  `${signal ?? `exit code ${exitCode}`}${overLimit ? `: ${overLimit}` : ""}`;

/** What the two runs must agree on. Below an uncaught error stand frames with paths, which differ between an executable and its sources. */
const compared = ({ exitCode, signal, stdout, stderr }: Output) => ({
  exitCode,
  signal,
  // A duration that a program measures is not part of its behavior.
  stdout: stdout.replace(/ [0-9]+ms$/gm, ""),
  stderr:
    exitCode === 0
      ? stderr
          .replace(/^\(node:[0-9]+\) /gm, "(node) ")
          .replace(/^\(Use `[^`\n]* --trace-warnings /gm, "(Use `bun --trace-warnings ")
      : (stderr.split("\n").find(line => /^(error|[A-Za-z]*Error)\b/.test(line)) ?? ""),
});
// A Bun built with assertions keeps the line breaks of the built-ins written in JavaScript, so plain Bun prints `map (native:17:41)` there.
// An executable has the positions of a release build, `map (native:1:11)`, and so has a stored output.
// A program may print the line alone: `iter (native:4)` there, `iter (native:3)` in an executable.
const comparedWithPlain = (output: Output) => {
  const { stdout, ...rest } = compared(output);
  return { ...rest, stdout: isASAN ? stdout.replace(/\b(native|unknown):\d+(?::\d+)?/g, "$1") : stdout };
};
/** `    at name (file:3:14)`, `    at /folder/file.js:3:14`, `    at map (native)`. A line that only begins with `at` is a line of the program. */
const isFrame = (line: string) =>
  /^\s+at (?:.+ )?\((?:[^()]*:\d+(?::\d+)?|native|unknown|\[native code\])\)$|^\s+at [^\s()]*[\/\\.][^\s()]*:\d+(?::\d+)?$|^\s+at <anonymous>$/.test(
    line,
  );
/**
 * Without the lines that are frames, the lines of the source that are quoted above an error down to the caret below them, and the place behind the name of a file: `/folder/main.js:3:14` is `main.js`.
 * NOTHING ELSE: `3:14`, `sum:42`, `{a:1}`, `  at 12:30 it rang` and `1 | 2` are answers of a program.
 */
function withoutFrames(text: string) {
  const kept: string[] = [];
  for (const line of text.split("\n")) {
    if (isFrame(line)) continue;
    if (/^\s*\^+\s*$/.test(line)) {
      while (kept.length && /^\s*\d+ \| /.test(kept.at(-1)!)) kept.pop();
      continue;
    }
    kept.push(line);
  }
  return kept.join("\n").replace(/(?:[^\s'":()]*[\/\\])?([^\s'":()\/\\]+\.[cm]?[jt]sx?)(?::\d+)+/g, "$1");
}
const agreeButForFrames = (one: ReturnType<typeof comparedWithPlain>, other: ReturnType<typeof comparedWithPlain>) =>
  Bun.deepEquals(
    { ...one, stdout: withoutFrames(one.stdout), stderr: withoutFrames(one.stderr) },
    { ...other, stdout: withoutFrames(other.stdout), stderr: withoutFrames(other.stderr) },
  );
/** A module that runs the program where every stack trace has the same ten frames. */
const behindTheSameFrames = (path: string) =>
  [
    `const frames = "\\n    at frame (file:1:1)".repeat(10);`,
    `Error.prepareStackTrace = error => {`,
    `  try {`,
    `    return String(error) + frames;`,
    `  } catch {`,
    `    return "Error" + frames;`,
    `  }`,
    `};`,
    `await import(${JSON.stringify(path)});`,
    ``,
  ].join("\n");
/** Each line in which `one` and `other` differ is another line in the run of the same side where the frames are others. */
function differOnlyInLinesWithFrames(one: string, other: string, oneAgain: string, otherAgain: string) {
  const [lines, others, again, othersAgain] = [one, other, oneAgain, otherAgain].map(text => withoutFrames(text).split("\n"));
  if (lines.length !== others.length || lines.length !== again.length || lines.length !== othersAgain.length) return false;
  return lines.every((line, at) => line === others[at] || (line !== again[at] && others[at] !== othersAgain[at]));
}
let programsWhoseFramesDiffer = 0;
let programsMarkedForFramesAlone = 0;
/** The lines of `text` that are not the same in `other`, each with the line before and the line after it. */
function differingLines(text: string, other: string) {
  const [lines, others] = [text.split("\n"), other.split("\n")];
  const kept: string[] = [];
  let same = 0;
  const countSame = () => void (same && kept.push(`(${same} lines that are the same)`), (same = 0));
  lines.forEach((line, at) => {
    if ([at - 1, at, at + 1].some(near => near >= 0 && near < lines.length && lines[near] !== others[near])) {
      countSame();
      kept.push(line);
    } else same++;
  });
  countSame();
  return kept.join("\n");
}
const shown = (output: Output) => ({
  ...output,
  stdout: output.stdout.slice(0, longestTextShown),
  stderr: output.stderr.slice(0, longestTextShown),
});

const withoutLinesOfImage = (stderr: string) => stderr.replace(/^\[aot\] .*\r?\n/gm, "");

/** What no mark stands for. A `Todo` says that a program answers otherwise than its reference, or that its build refuses it: not that something dies. */
const deathOf = ({ signal, overLimit, stderr }: Output) =>
  signal ??
  overLimit ??
  /^.*(?:internal compiler error \(|ERROR: AddressSanitizer|ASSERTION FAILED|panicked at ).*$/m.exec(stderr)?.[0];

/** What a `// Todo` of a program, or of one of its builds, stands for: the stage at which it fails today and, where that is what it prints, the two words of which one is printed for the other. */
type Mark = { stage: "growth" | "compare"; alike?: readonly [string, string] };
function readMark(said: string): Mark | undefined {
  if (said.startsWith("it grows: ")) return { stage: "growth" };
  if (said.startsWith("only frames")) return { stage: "compare" };
  const [, one, other] = /^"([^"]+)" \| "([^"]+)": ./.exec(said) ?? [];
  return one === undefined ? undefined : { stage: "compare", alike: [one, other] };
}
/** Whether the two print the same once nobody tells the one word from the other. */
type AlikeBut = (one: string, other: string) => boolean;
function standsFor(said: string, { stage, alikeBut }: Record<string, unknown>) {
  const mark = readMark(said);
  return mark?.stage === stage && (!mark.alike || (alikeBut as AlikeBut | undefined)?.(...mark.alike) === true);
}
const notWhatItsMarkStandsFor = (verdict: Record<string, unknown>) =>
  verdict.stage === "read"
    ? verdict
    : { ...verdict, message: `${verdict.message}: its \`// Todo\` does not stand for that` };

const waysLeft = new Map<string, number>();
const verdicts = new Map<string, Record<string, unknown>[]>();
/** A file has one verdict: of the ways that fail the first build, or else whichever failed first; or else the first. */
function settle(program: Program, verdict: Record<string, unknown>) {
  if (program.todoOfWay !== undefined && !verdict.died)
    verdict =
      verdict.state === "fail"
        ? standsFor(program.todoOfWay, verdict)
          ? { state: "todo" }
          : notWhatItsMarkStandsFor(verdict)
        : {
            state: "fail",
            stage: "todo",
            message: `${program.way}: it passes: its \`// Todo under ..:\` line goes out`,
          };
  const all = [...(verdicts.get(program.file) ?? []), { file: program.file, way: program.way, ...verdict }];
  verdicts.set(program.file, all);
  if (all.length < waysLeft.get(program.file)!) return;
  const sum = (name: string) => all.reduce((total, verdict) => total + Number(verdict[name] ?? 0), 0);
  const failed = all.some(({ state }) => state === "fail");
  const failsOtherwise =
    program.todo !== undefined && all.find(verdict => verdict.state === "fail" && !standsFor(program.todo!, verdict));
  if (failsOtherwise && !all.some(({ died }) => died)) {
    hasFailed = true;
    return say({ ...notWhatItsMarkStandsFor(failsOtherwise), ...goalsNotMetOf(program.file) });
  }
  if (program.todo !== undefined && !all.some(({ died }) => died)) {
    // Whichever way ends last settles the file, and only the first build says how it grows.
    const growth = asWritten.find(({ file }) => file === program.file)?.growth;
    // Where nothing is counted, only the peak is judged of how a build grows, and nothing of how a program grows: a mark may stand for the instructions, and a run that has not
    // counted them has not seen it met.
    const isHalfJudged = growth && !countsInstructions && !opensCounterOfItsOwn();
    if (failed || moreFlags.length || !runsAreAsUsersRunThem || (isASAN && growth) || isHalfJudged) {
      if (program.todo.startsWith("only frames")) programsMarkedForFramesAlone++;
      return say({ file: program.file, state: "skip", message: `todo: ${program.todo}`, ...goalsNotMetOf(program.file) });
    }
    hasFailed = true;
    return say({
      file: program.file,
      state: "fail",
      stage: "todo",
      message: "it passes: its `// Todo:` line goes out",
      ...goalsNotMetOf(program.file),
    });
  }
  hasFailed ||= failed;
  say({
    ...(all.find(({ died, way }) => died && way === "compiled") ??
      all.find(({ died }) => died) ??
      all.find(({ state, way }) => state === "fail" && way === "compiled") ??
      all.find(({ state }) => state === "fail") ?? {
        ...all.find(({ way }) => way === "compiled"),
        compileMs: sum("compileMs"),
        runMs: sum("runMs"),
        plainMs: sum("plainMs"),
      }),
    ways: Object.fromEntries(
      all.map(({ way, state, isCompared }) => [way, isCompared === false ? "built and run, not compared" : state]),
    ),
    ...(statisticsKept.has(program.file) && { statistics: statisticsKept.get(program.file) }),
    ...goalsNotMetOf(program.file),
  });
}
// A long output is cut where it is shown, and the cut must not hide the difference.
const leavingOutTheSame = (output: Output, other: Output) => ({
  ...output,
  stdout: differingLines(output.stdout, other.stdout),
  stderr: differingLines(output.stderr, other.stderr),
});
function fail(
  program: Program,
  stage: string,
  message: string,
  actual?: Output,
  expected?: Output,
  alikeBut?: AlikeBut,
  again?: { buildAgain: Output } | { expectedAgain: Output; actualAgain: Output },
) {
  settle(program, {
    state: "fail",
    stage,
    message: program.way === "compiled" ? message : `${program.way}: ${message}`,
    died: actual && deathOf(actual),
    alikeBut,
    expected: expected && shown(actual ? leavingOutTheSame(expected, actual) : expected),
    actual: actual && shown(expected ? leavingOutTheSame(actual, expected) : actual),
    ...again,
  });
}

/** Only a COUNT names what is counted with its kind in front. */
function readBound(line: string): (Bound & { kind: string }) | undefined {
  const [, kind, processor = process.arch, name, relation, bound, platform, arch, todo] =
    /^\/\/ (STATISTIC(?: on (x64|arm64))?|COUNT|COUNTER|COUNTER in every build): ([\w:]+) (=|>=|<=) (\d+)(?: Todo(?: on (\w+)(?: (\w+))?)?: (.+))?$/.exec(
      line,
    ) ?? [];
  if (kind === undefined || (kind !== "COUNT" && name.includes(":"))) return undefined;
  const isTodoHere =
    (platform === undefined || platform === process.platform) && (arch === undefined || arch === process.arch);
  return { kind: processor === process.arch ? kind.replace(/ on .*/, "") : kind, name, relation, bound: Number(bound), todo: isTodoHere ? todo : undefined };
}

function read(file: string): Program {
  const path = resolve(file);
  const text = readFileSync(path, "utf8");
  const head =
    /^(?:#!.*\r?\n)?(?:\/\/.*\r?\n)*/.exec(text)![0] +
    (/\n((?:\/\/.*\r?\n)+)\/\* (?:Output|Output under ASAN|Build errors):\r?\n(?:(?!\*\/)[^])*\*\/\s*$/.exec(text)?.[1] ?? "");
  const lines = (name: string) =>
    [...head.matchAll(new RegExp(`^// ${name}:[ \\t]+(.*)$`, "gm"))].map(([, value]) => value.trim());
  const words = (name: string) => lines(name).flatMap(value => value.split(/\s+/));
  const last = (name: string) =>
    new RegExp(`(?:^|\\n)/\\* ${name}:\\r?\\n((?:(?!\\*/)[^])*)\\*/\\s*$`)
      .exec(text)?.[1]
      .replaceAll("*\\/", "*/")
      .replaceAll("\r\n", "\n");
  const flags = [...words("Flags"), ...moreFlags.filter(flag => !words("Flags").includes(flag))];
  const others = /[\\/]main\.[a-z]+$/.test(path)
    ? readdirSync(dirname(path), { recursive: true, encoding: "utf8" })
        .filter(name => /\.[cm]?[jt]sx?$/.test(name) && !name.includes("node_modules"))
        .map(name => join(dirname(path), name))
        .filter(other => other !== path && statSync(other).isFile())
    : [];
  const texts = [text, ...others.map(other => readFileSync(other, "utf8"))];
  const boundLines = texts.flatMap(text =>
    Array.from(text.matchAll(/^\/\/ (?:STATISTIC(?: on \w+)?|COUNT|COUNTER|COUNTER in every build):.*$/gm), ([line]) => line),
  );
  const bounds = boundLines.map(readBound).filter(bound => bound !== undefined);
  const namesModules = someFileOf(path, text => namesMuchOfTheLibrary.test(text));
  const saidOfGrowth = [lines("Sizes"), lines("Passes"), lines("Grows")];
  const sizes = (saidOfGrowth[0][0] ?? "").split(/\s+/).map(Number);
  const passes = Number(saidOfGrowth[1][0]);
  const growsWithProgram = saidOfGrowth[2][0]?.startsWith("the build, ") ?? false;
  const growthIsRead =
    saidOfGrowth.every(said => said.length === 1) &&
    sizes.length === 3 &&
    sizes.every(
      (size, index) =>
        Number.isSafeInteger(size) &&
        size > 0 &&
        (index === 0 || (growsWithProgram ? size > sizes[index - 1] : size === 4 * sizes[index - 1])),
    ) &&
    Number.isSafeInteger(passes) &&
    passes > 0 &&
    ["linear", "the build, linear", "the build, a square"].includes(saidOfGrowth[2][0]);
  return {
    file,
    path,
    flags,
    env: Object.fromEntries(lines("Env").map(line => line.split(/=(.*)/s).slice(0, 2))),
    envOfExecutable: {
      ...envOfEveryExecutable,
      ...Object.fromEntries(lines("Env of the executable").map(line => line.split(/=(.*)/s).slice(0, 2))),
    },
    envOfBuild: Object.fromEntries(lines("Env of the build").map(line => line.split(/=(.*)/s).slice(0, 2))),
    buildPrints: [...lines("Build prints"), ...lines(`Build prints on ${process.arch}`)].map(line => {
      const [, times, text] = /^(\d+) x (.*)$/.exec(line)!;
      return { times: Number(times), line: text };
    }),
    entryPoints: words("Entry points"),
    comparesWithCompiled: lines("Reference").includes("bun build --compile"),
    printsWhatIsSaved: lines("Prints what the compiler saves").length + lines("Prints what goes by the copy that runs").length > 0,
    runsByItself: lines("Runs by itself").length > 0,
    weight: tookMs.has(path)
      ? Math.max(8, Math.round(tookMs.get(path)! / msOfWeight))
      : namesModules || someFileOf(path, text => handsOutObjectOfHost.test(text))
        ? 8
        : 1,
    namesModules,
    asksForEntryPoint: texts.some(text => asksForEntryPoint.test(text)),
    exitCode: Number(lines("Exit code")[0] ?? 0),
    todo:
      (isASAN ? lines("Todo under ASAN")[0] : undefined) ??
      lines(`Todo on ${process.platform} ${process.arch}`)[0] ??
      lines("Todo")[0],
    marksNotRead: Array.from(
      head.matchAll(/^\/\/ Todo(?: on \w+ \w+| under ASAN| under a check)?:[ \t]+(.*)$/gm),
      ([line, said]) => (readMark(said.trim()) ? [] : [line]),
    ).flat(),
    todoOfBuildWith: flags =>
      lines(`Todo under ${flags.join(" ")}`)[0] ?? (flags.some(isCheck) ? lines("Todo under a check")[0] : undefined),
    linesThatLeaveOutNotRead: Array.from(text.matchAll(lineThatLeavesOut), ([line, what, why]) => {
      const refusal = whyLineThatLeavesOutIsNotRead(
        what,
        why,
        head.split(/\r?\n/).includes(line),
        [...waysBehindTheFirst, whereProofsAreChecked, ...lines("Under").map(said => said.split(": ", 1)[0].split(/\s+/))].map(way => way.join(" ")),
      );
      return refusal ? [`${line.slice(0, 120)}: ${refusal}`] : [];
    }).flat(),
    isNotBuiltWith: flags => lines(`No build under ${flags.join(" ")}`).length > 0,
    under: lines("Under").map(line => line.split(": ", 1)[0].split(/\s+/).filter(Boolean)),
    statistics: bounds.filter(({ kind }) => kind === "STATISTIC"),
    counts: bounds.filter(({ kind }) => kind === "COUNT" || kind === "COUNTER"),
    countsInEveryBuild: bounds.filter(({ kind }) => kind === "COUNTER in every build"),
    boundsNotRead: boundLines.filter(line => !readBound(line)),
    growth: growthIsRead
      ? {
          sizes,
          passes,
          of: growsWithProgram ? "the build" : "the run",
          power: saidOfGrowth[2][0].endsWith("a square") ? 2 : 1,
          roomOfPeakMB: Number.parseInt(lines("Room of the peak")[0] ?? "") || undefined,
        }
      : undefined,
    growthNotRead:
      growthIsRead || saidOfGrowth.every(said => said.length === 0)
        ? undefined
        : "not of the form `// Sizes: <n> <4n> <16n>`, `// Passes: <n>`, `// Grows: linear`, each once" +
          ", or three rising sizes and `// Grows: the build, linear` or `the build, a square`",
    output: last("Output") ?? (isASAN ? last("Output under ASAN") : undefined),
    buildErrors: last("Build errors"),
    way: "compiled",
  };
}

/** The first error of its build that points into the program. */
function findErrorInProgram(stderr: string, { path }: Program) {
  const builtIn = dirname(path);
  let error: string | undefined;
  for (const line of stderr.split(/\r?\n/)) {
    if (/^error\b/.test(line)) error = line;
    const [, file] = /^\s+at (.+):\d+:\d+$/.exec(line) ?? [];
    if (!file || error === undefined) continue;
    const named = resolve(builtIn, file);
    if (named === path || (/[\\/]main\.[a-z]+$/.test(path) && named.startsWith(builtIn + sep))) return error;
    error = undefined;
  }
  return undefined;
}

let executables = 0;
const nextExecutable = (name: string) =>
  join(folder, `${name}-${executables++}${process.platform === "win32" ? ".exe" : ""}`);

/**
 * The files of an executable as they are named elsewhere than on Windows: /$bunfs for B:\~BUN and B:/~BUN, and / for B:/, which lies above it.
 * What is stored, in the comment Output and in what a build is to print, names them so.
 */
const asNamedElsewhere = (text: string) =>
  isWindows
    ? text
        .replace(/B:[\\/]~BUN(?=[\\/])[^\s'":]*/g, path => "/$bunfs" + path.slice(7).replaceAll("\\", "/"))
        .replace(/(?<!\w)B:\/(?=[^\s'":])/g, "/")
    : text;

/**
 * As it stands in the comment Output.
 * What an option of the engine logs goes through the C library, which on Windows ends a line with a carriage return and a line feed.
 */
const asText = ({ exitCode, stdout, stderr }: ReturnType<typeof compared>) =>
  asNamedElsewhere(stdout + (exitCode ? `exit code ${exitCode}\n${stderr}\n` : stderr.replaceAll("\r\n", "\n")));

const countedByBuild = (buildOutput: string) =>
  new Map(Array.from(buildOutput.matchAll(/^(\w+) (\d+)$/gm), ([, name, value]) => [name, Number(value)] as const));

/**
 * What the files that BUN_JSC_aotCountsPath names hold: each line under its name and under its name without its kind, and all calls into the run time together.
 * An operation that nothing called has a line too, so a name without one is a name that nothing counts.
 */
function countedByRun(text: string) {
  const counted = new Map([["operations", 0]]);
  const add = (name: string, count: number) => counted.set(name, (counted.get(name) ?? 0) + count);
  for (const line of text.split("\n")) {
    const [count, name] = line.split("\t");
    if (name === undefined) continue;
    add(name, Number(count));
    add(name.slice(name.indexOf(":") + 1), Number(count));
    if (name.startsWith("operation:")) add("operations", Number(count));
  }
  return counted;
}

// A collection drops what the run time has learned about some places, and when one comes depends on the clock.
const withoutCollections = {
  BUN_GC_TIMER_DISABLE: "1",
  BUN_JSC_percentCPUPerMBForEdenTimer: "0",
  BUN_JSC_percentCPUPerMBForFullTimer: "0",
  BUN_JSC_smallHeapSize: "2000000000",
  BUN_JSC_largeHeapSize: "2000000000",
};

function unmetBounds(file: string, counted: Map<string, number>, bounds: Bound[], who: "build" | "executable") {
  return bounds.flatMap(({ name, relation, bound, todo }) => {
    // With AddressSanitizer the allocators have shorter free lists, so compiled code calls the run time for a new one more often.
    if (isASAN && name === "operations") return [];
    const value = counted.get(name);
    if (value === undefined) return [`${name} ${relation} ${bound}, but the ${who} counted nothing of that name`];
    const isMet = relation === "=" ? value === bound : relation === ">=" ? value >= bound : value <= bound;
    if (todo !== undefined) {
      countedForGoalsNotMet.set(file, { ...countedForGoalsNotMet.get(file), [`${name} ${relation} ${bound}`]: value });
      return isMet ? [`${name} ${relation} ${bound} is met: its \`Todo:\` goes out`] : [];
    }
    return isMet ? [] : [`${name} ${relation} ${bound}, but the ${who} counted ${value}`];
  });
}

// A linear program reads 3.9 to 5.2, a square 14 to 16.
const mostThatIsLinear = 6;
/**
 * How what the executable takes grows with its data. A run that does not end as the program ends fails it.
 * The clock is no count: on one kind of machine two programs that counted read 3.92 and 4.08 read 10.15 and 9.66 by it, the second by the least of seven runs at each size.
 */
async function measureGrowth(
  { growth, exitCode }: Program,
  executable: string,
  cwd: string,
  env: Record<string, string | undefined>,
): Promise<{ growth: number; measured?: string; message?: string; output?: Output }> {
  const { sizes } = growth!;
  const isCounted = countsInstructions || opensCounterOfItsOwn();
  // A count has no noise to speak of, and an eighth of the work says the same.
  const passes = isCounted ? Math.max(1, Math.round(growth!.passes / 8)) : growth!.passes;
  const counted = `${executable}.instructions`;
  const take = async (size: number): Promise<{ output: Output; taken: number }> => {
    // How much the collector's helper threads count hangs on how busy the machine is.
    const sized = { BUN_JSC_numberOfGCMarkers: "1", ...env, SIZE: String(size), PASSES: String(passes) };
    if (isCounted && !countsInstructions) {
      const run = await withSlot(() => measureHere(cwd, [executable], timeLimit([executable]) * 1000, sized));
      const output = {
        exitCode: run.signalCode ? null : run.exitCode,
        signal: run.signalCode,
        stdout: run.stdout,
        stderr: run.stderr,
        overLimit: run.exceededMemoryLimit ? "it held more than it may" : undefined,
      };
      const endsAsTheProgram = !output.overLimit && !output.signal && output.exitCode === exitCode;
      return { output, taken: endsAsTheProgram ? (run.instructions ?? NaN) / 1e6 : NaN };
    }
    const cmd = countsInstructions
      ? ["perf", "stat", "-x,", "-e", "instructions:u", "-o", counted, "--", executable]
      : [executable];
    const { output, userMs } = await withSlot(() => start(cmd, cwd, sized));
    if (output.overLimit || output.signal || output.exitCode !== exitCode) return { output, taken: NaN };
    if (!countsInstructions) return { output, taken: userMs };
    const written = await Bun.file(counted)
      .text()
      .catch(() => "");
    rmSync(counted, { force: true });
    const [, instructions] = /^(\d+),,instructions/m.exec(written) ?? [];
    return { output, taken: Number(instructions) / 1e6 };
  };
  const all: number[] = [];
  for (const size of sizes) {
    const { output, taken } = await take(size);
    if (Number.isNaN(taken))
      return {
        growth: NaN,
        message: `at the size ${size} it ended by ${describeEnd(output)}, or nothing was counted`,
        output,
      };
    all.push(taken);
  }
  const grows = (all[2] - all[1]) / Math.max(all[1] - all[0], Number.MIN_VALUE);
  const rounded = Math.round(grows * 100) / 100;
  const measured = `${all.map(taken => Math.round(taken)).join(" | ")} ${isCounted ? "M instructions" : "ms, which is not judged,"} at the sizes ${sizes.join(" | ")}, ${passes} passes`;
  if (!isCounted || grows <= mostThatIsLinear) return { growth: rounded, measured };
  return {
    growth: rounded,
    message: `what it takes grows faster than its data: ${rounded}, and at most ${mostThatIsLinear} is linear (4 is, 16 is a square): ${measured}`,
  };
}

const roomOfPeakMB = 32;
const readingsOfPeak = 3;
const marginOfOneReadingMB = 10;
const bytesOfPeakForAByteOfProgram = 200;
const mostThatGrowsAsProgram = 1.5;
const parserOfJavaScript = new Bun.Transpiler({ loader: "js" });
/** A written program is named as its text reads: a type error stops the build of TypeScript alone. */
function isJavaScript(text: string) {
  try {
    parserOfJavaScript.scan(text);
    return true;
  } catch {
    return false;
  }
}

/** How what a build takes grows with the program: the program at hand writes the programs that are built. */
async function measureGrowthOfBuild(
  { growth, path }: Program,
  executable: string,
  cwd: string,
  env: Record<string, string | undefined>,
  command: (entry: string, outfile: string) => string[],
): Promise<{ growth?: number; measured?: string; message?: string; output?: Output }> {
  const { sizes, passes, power, roomOfPeakMB: room = roomOfPeakMB } = growth!;
  const counted = `${executable}.instructions`;
  const taken: number[] = [];
  const bytes: number[] = [];
  const resident: number[] = [];
  const built: { size: number; cmd: string[]; output: Output }[] = [];
  const removals: (() => void)[] = [];
  using _ = { [Symbol.dispose]: () => removals.forEach(remove => remove()) };
  for (const size of sizes) {
    const written = await withSlot(() =>
      start([process.execPath, path], cwd, { ...env, SIZE: String(size), PASSES: String(passes) }),
    );
    if (written.output.overLimit || written.output.exitCode !== 0)
      return { message: `it writes no program of the size ${size}`, output: written.output };
    const entry = `${executable}-of-the-size-${size}.${isJavaScript(written.output.stdout) ? "js" : "ts"}`;
    const outfile = nextExecutable("written");
    writeFileSync(entry, written.output.stdout);
    removals.push(() => rmSync(entry, { force: true }));
    const cmd = command(entry, outfile);
    const build = await withSlot(() =>
      start(
        countsInstructions ? ["perf", "stat", "-x,", "-e", "instructions:u", "-o", counted, "--", ...cmd] : cmd,
        folder,
        // What is freed goes back to the system on a timer: when that comes moves the peak by 30 MB.
        { ...environmentOfBuilds, MIMALLOC_PURGE_DELAY: "0" },
        timeLimit(cmd, 8),
      ),
    );
    removals.push(noteExecutable(outfile));
    if (build.output.overLimit || build.output.exitCode !== 0)
      return {
        message: `the build of its program of the size ${size} ended with ${describeEnd(build.output)}`,
        output: build.output,
      };
    const compiled = await withSlot(() => start([outfile], folder, env));
    const plain = await withSlot(() => start([process.execPath, entry], folder, env));
    if (compiled.output.stdout !== plain.output.stdout || compiled.output.exitCode !== plain.output.exitCode)
      return { message: `its program of the size ${size} does not print as plain Bun does`, output: compiled.output };
    built.push({ size, cmd, output: build.output });
    resident.push(build.mostResidentMB || build.peakMB);
    bytes.push(written.output.stdout.length);
    if (!countsInstructions) {
      if (!opensCounterOfItsOwn()) continue;
      const again = await withSlot(() => measureHere(folder, cmd, timeLimit(cmd, 8) * 1000, environmentOfBuilds));
      if (again.exitCode !== 0 || again.instructions === undefined)
        return { message: "nothing was counted", output: build.output };
      taken.push(again.instructions / 1e6);
      continue;
    }
    const text = await Bun.file(counted)
      .text()
      .catch(() => "");
    rmSync(counted, { force: true });
    const [, instructions] = /^(\d+),,instructions/m.exec(text) ?? [];
    if (instructions === undefined) return { message: "nothing was counted", output: build.output };
    taken.push(Number(instructions) / 1e6);
  }
  const mayHoldAbove = (first: number) =>
    first + room + (bytesOfPeakForAByteOfProgram * (bytes[2] - bytes[0])) / 2 ** 20;
  // Read after all three programs were built, the first and the last size in turn. A look may come too late to see the most, so the greatest reading is the peak.
  const readings: [number[], number[]] = [[], []];
  let isReadable = process.platform === "linux";
  for (let turn = 0; turn < readingsOfPeak && isReadable; turn++) {
    for (const [index, { size, cmd, output }] of [built[0], built[2]].entries()) {
      const told = await withSlot(() =>
        startWatched(cmd, folder, { ...environmentOfBuilds, MIMALLOC_PURGE_DELAY: "0" }, timeLimit(cmd, 8)),
      );
      const peak = mostResidentTold(told.output, output);
      if (peak === undefined)
        return {
          message: `the build of its program of the size ${size} ended otherwise when its peak was read`,
          output: told.output,
        };
      if (peak === 0) isReadable = false;
      readings[index].push(peak);
    }
    if (turn === 0 && readings[1][0] + marginOfOneReadingMB <= mayHoldAbove(readings[0][0])) break;
  }
  const [first, last] = isReadable ? readings.map(all => Math.max(...all)) : [resident[0], resident[2]];
  const said = `at the sizes ${sizes.join(" | ")}, ${passes} copies`;
  const mayHold = mayHoldAbove(first);
  if (last > mayHold)
    return {
      message: `what the build holds at its peak grows faster than its program: ${first} | ${last} MB at the sizes ${sizes[0]} | ${sizes[2]}, ${passes} copies, and at most ${Math.round(mayHold)} MB at the last`,
    };
  if (taken.length !== sizes.length) return {};
  const asTheSizes = (sizes[2] ** power - sizes[1] ** power) / (sizes[1] ** power - sizes[0] ** power);
  const grows = (taken[2] - taken[1]) / Math.max(taken[1] - taken[0], Number.MIN_VALUE) / asTheSizes;
  const rounded = Math.round(grows * 100) / 100;
  if (grows <= mostThatGrowsAsProgram) return { growth: rounded };
  return {
    growth: rounded,
    message:
      `what the build takes grows faster than ${power === 2 ? "the square of " : ""}its program: ${rounded} times as fast, and at most ${mostThatGrowsAsProgram}: ` +
      `${taken.map(count => Math.round(count)).join(" | ")} M instructions ${said}`,
  };
}

/**
 * A run below a process that holds little and prints how the run ended and what it held at most. Linux counts for a child what the process that
 * starts it holds, until the child runs its program: a driver that held 334 MB was told so of /bin/true.
 */
function startBelowSmallProcess(cmd: string[], cwd: string, env: Parameters<typeof start>[2], envOfRunAlone = {}) {
  const script = `const env = { ...process.env, ...${JSON.stringify(envOfRunAlone)} };
    const child = Bun.spawn({ cmd: ${JSON.stringify(cmd)}, env, stdio: ["ignore", "ignore", "ignore"] });
    await child.exited;
    console.log(child.exitCode + " " + child.resourceUsage().maxRSS);`;
  return start([process.execPath, "-e", script], cwd, env);
}

/**
 * A build below a process that holds little and prints how the build ended and the most anonymous memory that looks 2 ms apart saw of it (0 where no look saw any).
 * The kernel keeps no such count of its own, and the resident set it does keep holds the pages of the executable, which differ by how they came into the page cache.
 */
function startWatched(cmd: string[], cwd: string, env: Parameters<typeof start>[2], seconds: number) {
  const script = `const { readFileSync } = require("node:fs");
    const child = Bun.spawn({ cmd: ${JSON.stringify(cmd)}, env: process.env, stdio: ["ignore", "ignore", "ignore"] });
    let most = 0;
    while (child.exitCode === null && child.signalCode === null) {
      try {
        most = Math.max(most, Number(/^Anonymous: +(\\d+) kB/m.exec(readFileSync("/proc/" + child.pid + "/smaps_rollup", "utf8"))[1]));
      } catch {}
      await Bun.sleep(2);
    }
    await child.exited;
    console.log(child.exitCode + " " + most * 1024);`;
  return start([process.execPath, "-e", script], cwd, env, seconds);
}

/** What the small process told, where it ended by itself and its run ended as `run` did. */
function mostResidentTold(told: Output, run: Output) {
  const [, exitCode, bytes] = /^(\d+) (\d+)\n$/.exec(told.stdout) ?? [];
  const isTold = told.exitCode === 0 && !told.overLimit && exitCode === `${run.exitCode}`;
  return isTold ? Math.round(Number(bytes) / 2 ** 20) : undefined;
}

/** Every way to build a file is held to one run of the reference. */
const references = new Map<string, ReturnType<typeof start>>();

const flagsOfBuild = ({ flags }: Program) => [
  ...flags,
  ...(flags.includes(whereProofsAreChecked[0]) ? ["--aot-testing=CheckDictionaryReadProofs"] : []),
];
const commandOfBuild = (program: Program, threads: number, entry: string, outfile: string) => [
  process.execPath,
  "build",
  "--compile",
  "--aot",
  `--aot-threads=${threads}`,
  ...flagsOfBuild(program),
  ...(program.statistics.length || program.tellFilesChecked || (keepsStatistics && program.way === "compiled")
    ? ["--explain=statistics"]
    : []),
  entry,
  ...program.entryPoints,
  "--outfile",
  outfile,
];
const executableOf = (program: Program) => nextExecutable(basename(program.path).replace(/\.[a-z]+$/, ""));
/** `forksFor`: the builds that it makes too. */
async function startBuild(program: Program, threads: number, executable: string, forksFor: Program[] = []): Promise<Build> {
  say((lastTaken = { file: program.file, way: program.way, state: "compiling" }));
  const cmd = commandOfBuild(program, threads, "./" + basename(program.path), executable);
  const own = flagsOfBuild(program);
  const lines = forksFor.map(later => flagsOfBuild(later).filter(flag => !own.includes(flag)));
  const env = {
    ...environmentOfBuilds,
    ...program.envOfBuild,
    ...(lines.length && { BUN_AOT_FURTHER_BUILDS: lines.map(flags => flags.join(" ")).join("\n") }),
  };
  return { executable, ...(await start(cmd, dirname(program.path), env, timeLimit(cmd, program.weight))) };
}
// What runs by itself runs behind all others, and until then its executable would take the room of theirs.
const buildApart = (program: Program) =>
  withSlotsOfBuild(expectedTimeOf(program), { room: true, last: program.runsByItself }, threads =>
    startBuild(program, threads, executableOf(program)),
  );
const inForks = { asked: 0, made: 0, heldAgainstBuildsApart: 0 };
/** Hands each of `forksFor` what its fork made. Undefined where the process ended in a fork: the first build was not made. */
function buildAndFork(first: Program) {
  const later = first.forksFor!;
  const asksFor = { room: true, last: first.runsByItself, oneSlot: true };
  return withSlotsOfBuild(expectedTimeOf(first) * (1 + later.length), asksFor, async () => {
    const executable = executableOf(first);
    const hashOf = ({ executable, output }: Build) =>
      output.exitCode !== 0 || output.overLimit ? undefined : existsSync(executable) && Bun.hash(readFileSync(executable));
    const apart = new Map<Program, { build: Build; hash: ReturnType<typeof hashOf> }>();
    for (const program of first.isBuiltApartToo ? [first, ...later] : []) {
      // Under the same name, which is among the bytes.
      const build = await startBuild(program, 1, executable);
      apart.set(program, { build, hash: hashOf(build) });
      rmSync(executable, { force: true });
    }
    /** Where one of the two failed, that one. */
    const heldAgainstBuildApart = (program: Program, build: Build): Build => {
      const other = apart.get(program);
      if (!other || hashOf(build) === undefined) return build;
      if (other.hash === undefined) return { ...other.build, executable: build.executable };
      inForks.heldAgainstBuildsApart++;
      return { ...build, differsFromBuildApart: hashOf(build) !== other.hash };
    };
    const whole = await startBuild(first, 1, executable, later);
    const ofFork =
      /\[aot\] further build (\d+)\n[^]*?(?:\[aot\] further build \1 ended by (exit code|signal|errno) (\d+)\n|$)/g;
    let endedInFork = false;
    for (const [stderr, number, how, code] of whole.output.stderr.matchAll(ofFork)) {
      endedInFork = how === undefined;
      // The system refused the process or the name of its file.
      if (how === "errno") continue;
      const exitCode = how === "exit code" ? Number(code) : null;
      const signal = how === "signal" ? nameOfSignal(Number(code)) : null;
      const end = endedInFork ? whole.output : { exitCode, signal, overLimit: describeFullDisk(exitCode, stderr) };
      const program = later[Number(number) - 1];
      const output = { ...end, stdout: "", stderr };
      program.forked!.resolve(
        heldAgainstBuildApart(program, { ...whole, executable: `${executable}.${number}`, output, ms: 0 }),
      );
      inForks.made++;
    }
    inForks.asked += later.length;
    for (const program of later) program.forked!.resolve(undefined);
    if (endedInFork) return undefined;
    whole.output.stderr = whole.output.stderr.replace(ofFork, "");
    return heldAgainstBuildApart(first, whole);
  });
}
const nameOfSignal = (signal: number) =>
  Object.entries(constants.signals).find(([, number]) => number === signal)?.[0] ?? `signal ${signal}`;

async function run(program: Program): Promise<void> {
  if (program.boundsNotRead.length)
    return fail(
      program,
      "read",
      `not of the form \`// STATISTIC | STATISTIC on x64 | COUNT | COUNTER | COUNTER in every build: <name> (= | >= | <=) <n>\`: ${program.boundsNotRead.join("; ")}`,
    );
  if (program.growthNotRead) return fail(program, "read", program.growthNotRead);
  if (program.marksNotRead.length)
    return fail(
      program,
      "read",
      'not of the form `// Todo..: it grows: <why>`, `// Todo..: "<a word>" | "<the word for it>": <why>` or `// Todo: only frames (..): <why>`: ' +
        program.marksNotRead.join("; "),
    );
  if (program.linesThatLeaveOutNotRead.length)
    return fail(
      program,
      "read",
      program.linesThatLeaveOutNotRead.join("; "),
    );
  if ("BUN_FEATURE_FLAG_DISABLE_ASYNC_TRANSPILER" in { ...program.env, ...program.envOfExecutable })
    return fail(program, "read", "no user sets BUN_FEATURE_FLAG_DISABLE_ASYNC_TRANSPILER: what is run runs without it");
  if (program.filesChecked && (await program.filesChecked) === 0) {
    withoutTypesToErase.add(program);
    return settle(program, { state: "no types to erase" });
  }
  const cwd = dirname(program.path);
  const command = (threads: number, entry: string, outfile: string) => commandOfBuild(program, threads, entry, outfile);
  const forked = program.forked && (await program.forked.promise);
  const build = forked ?? (program.forksFor && (await buildAndFork(program))) ?? (await buildApart(program));
  const { executable } = build;
  program.tellFilesChecked?.(countedByBuild(build.output.stderr).get("SourceFilesChecked"));
  const remove = noteExecutable(executable);
  try {
    if (build.differsFromBuildApart)
      return fail(program, "compile", "built apart it has other bytes than where it shares the front end", build.output);
    if (build.output.overLimit) {
      const still = build.output.stderr.split("\n").filter(line => line.startsWith("Still "));
      return fail(
        program,
        "compile",
        [`the build ended with ${describeEnd(build.output)}`, ...still].join("\n  "),
        build.output,
      );
    }
    if (program.buildErrors !== undefined) {
      // Each distinct error counts once. A Bun built with assertions names the token behind some of the messages of the parser.
      const lines = build.output.stderr.split(/\r?\n/).filter(line => line.startsWith("error: "));
      const errors =
        [...new Set(lines.map(line => asNamedElsewhere(line.replace(/ \(token: T\w+\)$/, ""))))].join("\n") + "\n";
      if (errors === program.buildErrors && build.output.exitCode === 1)
        return settle(program, { state: "pass", compileMs: build.ms });
      return fail(
        program,
        "compile",
        "the build does not end with exit code 1 and the errors that the program lists",
        build.output,
      );
    }
    if (build.output.exitCode !== 0 || /^error\b/m.test(build.output.stderr))
      return fail(
        program,
        "compile",
        findErrorInProgram(build.output.stderr, program) ?? `the build ended with ${describeEnd(build.output)}`,
        build.output,
      );
    if (!existsSync(executable)) return fail(program, "compile", "the build wrote no executable", build.output);
    if (keepsStatistics && program.way === "compiled")
      statisticsKept.set(
        program.file,
        Object.fromEntries([...countedByBuild(build.output.stderr)].filter(([, count]) => count)),
      );
    const unmet =
      program.way === "compiled" && !moreFlags.length
        ? unmetBounds(program.file, countedByBuild(build.output.stderr), program.statistics, "build")
        : [];
    const printed = build.output.stderr.split(/\r?\n/).map(asNamedElsewhere);
    for (const { times, line } of moreFlags.length ? [] : program.buildPrints) {
      const found = printed.filter(text => text === line).length;
      if (found !== times) unmet.push(`the build prints ${found} x ${line}, not ${times} x`);
    }
    if (unmet.length) return fail(program, "compile", unmet.join("; "), build.output);
    const env = { ...environment, ...program.env };
    const { BUN_FEATURE_FLAG_DISABLE_ASYNC_TRANSPILER: _, ...envOfRuns } = env;
    const stored = program.output;
    const withSlotOfRun = program.runsByItself ? withEverySlot : withSlot;
    const runReference = async (entry = program.path, run = start) => {
      if (!program.comparesWithCompiled) return withSlotOfRun(() => run([process.execPath, entry], cwd, envOfRuns));
      const other = nextExecutable("reference");
      let remove = () => {};
      try {
        const flags = program.flags.filter(flag => !/^--(aot|no-compile-function-source$)/.test(flag));
        const built = await withSlot(() =>
          start(
            [
              process.execPath,
              "build",
              "--compile",
              ...flags,
              entry,
              ...program.entryPoints,
              "--outfile",
              other,
            ],
            cwd,
            environmentOfBuilds,
          ),
        );
        remove = noteExecutable(other);
        if (built.output.exitCode !== 0) return built;
        return await withSlotOfRun(() => run([other], cwd, envOfRuns));
      } finally {
        remove();
      }
    };
    const reference = () => {
      if (stored !== undefined) return undefined;
      const known = references.get(program.path);
      if (known) return known.then(({ output, peakMB, mostResidentMB }) => ({ output, ms: 0, peakMB, mostResidentMB }));
      const first = runReference();
      references.set(program.path, first);
      return first;
    };
    // One behind the other: what holds much in one holds much in the other.
    // A file for each process: the program may start itself again.
    const asksFirstBuild =
      program.way === "compiled" && program.counts.length > 0 && !moreFlags.length && runsAreAsUsersRunThem;
    const counts = asksFirstBuild || program.countsInEveryBuild.length ? `${basename(executable)}.counts-` : undefined;
    const compiled = await withSlotOfRun(() =>
      start([executable], cwd, {
        ...envOfRuns,
        ...(asksFirstBuild && withoutCollections),
        ...(counts && { [runtimeEnvironment.countsPath]: join(folder, `${counts}%p`) }),
        ...program.envOfExecutable,
      }),
    );
    if (compiled.output.overLimit)
      return fail(program, "run", `it ended by ${describeEnd(compiled.output)}`, compiled.output);
    const written = counts ? readdirSync(folder).filter(name => name.startsWith(counts)) : [];
    const counted = countedByRun(written.map(name => readFileSync(join(folder, name), "utf8")).join(""));
    for (const name of written) rmSync(join(folder, name), { force: true });
    const plain = await reference();
    if (compiled.output.signal)
      return fail(program, "run", `it ended by ${describeEnd(compiled.output)}`, compiled.output, plain?.output);
    // The executable ran compiled code and did not fall back to the source it holds.
    if (!compiled.output.stderr.includes("[aot] module: "))
      return fail(program, "run", "it did not run compiled code", compiled.output, plain?.output);
    compiled.output.stderr = withoutLinesOfImage(compiled.output.stderr);
    // What compiled code lays in store ahead of a deed shows in nothing that a program prints. Of 8,046 programs the worst held 1.48 times what plain Bun held.
    // Not where a program grows its data on purpose, where collections are off for a count, or under a sanitizer.
    // Both sides are told with the driver's memory in them, and the watcher may look at neither at its most: what looks too much is run again.
    // Then the largest process of each side is compared. What all processes of a run hold together is known by the watcher's looks alone.
    const isTooMuch = (most: number, mostOfPlain: number) => most > 2 * mostOfPlain + 64;
    if (
      !isASAN &&
      !moreFlags.length &&
      runsAreAsUsersRunThem &&
      !program.growth &&
      !asksFirstBuild &&
      plain &&
      (isTooMuch(compiled.mostResidentMB, plain.mostResidentMB) || isTooMuch(compiled.peakMB, plain.peakMB))
    ) {
      const again = await withSlotOfRun(() =>
        startBelowSmallProcess([executable], cwd, envOfRuns, program.envOfExecutable),
      );
      const plainAgain = await runReference(program.path, (cmd, cwd, env) => startBelowSmallProcess(cmd, cwd, env));
      const most = mostResidentTold(again.output, compiled.output);
      const mostOfPlain = mostResidentTold(plainAgain.output, plain.output);
      if (most === undefined || mostOfPlain === undefined || isTooMuch(most, mostOfPlain))
        return fail(
          program,
          "memory",
          `it held ${most ?? "untold"} MB at most, and plain Bun ${mostOfPlain ?? "untold"} MB`,
          again.output,
          plainAgain.output,
        );
    }
    const askedOfRun = [...(asksFirstBuild ? program.counts : []), ...program.countsInEveryBuild];
    const unmetByRun = unmetBounds(program.file, counted, askedOfRun, "executable");
    if (unmetByRun.length) return fail(program, "count", unmetByRun.join("; "), compiled.output, plain?.output);
    const grown =
      program.way === "compiled" && program.growth && !moreFlags.length && runsAreAsUsersRunThem && !isASAN
        ? program.growth.of === "the build"
          ? await measureGrowthOfBuild(program, executable, cwd, envOfRuns, (entry, outfile) =>
              command(1, entry, outfile),
            )
          : await measureGrowth(program, executable, cwd, { ...envOfRuns, ...program.envOfExecutable })
        : undefined;
    if (grown?.message) return fail(program, "growth", grown.message, grown.output ?? compiled.output);
    const passes = {
      state: "pass",
      ...(grown && { growth: grown.growth, measured: grown.measured }),
      compileMs: build.ms,
      runMs: compiled.ms,
      buildMB: build.peakMB,
      runMB: compiled.peakMB,
      plainMB: plain?.peakMB,
    };
    if ((moreFlags.length || !runsAreAsUsersRunThem || program.way !== "compiled") && program.printsWhatIsSaved) {
      if (compiled.output.exitCode !== program.exitCode)
        return fail(program, "run", `it ended with ${describeEnd(compiled.output)}, not with ${program.exitCode}`, compiled.output, plain?.output);
      return settle(program, { ...passes, isCompared: false });
    }
    const passesButForFrames = () => (programsWhoseFramesDiffer++, settle(program, { ...passes, framesDiffer: true }));
    if (stored !== undefined) {
      if (asText(compared(compiled.output)) === stored) return settle(program, passes);
      if (withoutFrames(asText(compared(compiled.output))) === withoutFrames(stored)) return passesButForFrames();
      return fail(
        program,
        "compare",
        "it does not print what its last comment says",
        compiled.output,
        { exitCode: null, signal: null, stdout: stored, stderr: "" },
        (one, other) => asText(compared(compiled.output)).replaceAll(one, other) === stored.replaceAll(one, other),
      );
    }
    if (plain!.output.exitCode !== program.exitCode || plain!.output.overLimit)
      return fail(
        program,
        "reference",
        `the reference ended with ${describeEnd(plain!.output)}, not with ${program.exitCode}: see \`// Exit code:\``,
        compiled.output,
        plain!.output,
      );
    if (Bun.deepEquals(comparedWithPlain(compiled.output), comparedWithPlain(plain!.output)))
      return settle(program, { ...passes, plainMs: plain!.ms });
    if (agreeButForFrames(comparedWithPlain(compiled.output), comparedWithPlain(plain!.output))) return passesButForFrames();
    const differs = (again?: Parameters<typeof fail>[6]) =>
      fail(
        program,
        "compare",
        "it does not exit and print as plain Bun does",
        compiled.output,
        plain!.output,
        (one, other) => {
          const [mine, its] = [compiled, plain!].map(({ output }) => comparedWithPlain(output));
          return Bun.deepEquals(
            { ...mine, stdout: mine.stdout.replaceAll(one, other) },
            { ...its, stdout: its.stdout.replaceAll(one, other) },
          );
        },
        again,
      );
    if (program.asksForEntryPoint) return differs();
    const entry = `${executable}-behind-the-same-frames.mjs`;
    const other = nextExecutable("behind-the-same-frames");
    writeFileSync(entry, behindTheSameFrames(program.path));
    let removeOther = () => {};
    try {
      // The first executable is still there: whoever holds one does not wait for room.
      const asksFor = { room: false, last: false };
      const rebuilt = await withSlotsOfBuild(expectedTimeOf(program), asksFor, threads => {
        const cmd = command(threads, entry, other);
        return start(cmd, cwd, { ...environmentOfBuilds, ...program.envOfBuild }, timeLimit(cmd, program.weight));
      });
      removeOther = noteExecutable(other);
      if (rebuilt.output.overLimit || rebuilt.output.exitCode !== 0) return differs({ buildAgain: shown(rebuilt.output) });
      const compiledAgain = await withSlotOfRun(() => start([other], cwd, { ...envOfRuns, ...program.envOfExecutable }));
      const plainAgain = await runReference(entry);
      compiledAgain.output.stderr = withoutLinesOfImage(compiledAgain.output.stderr);
      const isTheSameAgain = Bun.deepEquals(plainAgain.output, compiledAgain.output);
      const again = {
        expectedAgain: shown(isTheSameAgain ? plainAgain.output : leavingOutTheSame(plainAgain.output, compiledAgain.output)),
        actualAgain: shown(leavingOutTheSame(compiledAgain.output, plainAgain.output)),
      };
      if (compiledAgain.output.overLimit || compiledAgain.output.signal || plainAgain.output.overLimit) return differs(again);
      const [first, reference, second, referenceAgain] = [compiled, plain!, compiledAgain, plainAgain].map(run => comparedWithPlain(run.output));
      if ([first, second, referenceAgain].some(({ exitCode }) => exitCode !== reference.exitCode)) return differs(again);
      if (
        agreeButForFrames(second, referenceAgain) &&
        differOnlyInLinesWithFrames(first.stdout, reference.stdout, second.stdout, referenceAgain.stdout) &&
        differOnlyInLinesWithFrames(first.stderr, reference.stderr, second.stderr, referenceAgain.stderr)
      )
        return passesButForFrames();
      differs(again);
    } finally {
      removeOther();
      rmSync(entry, { force: true });
    }
  } finally {
    remove();
  }
}

const refusal = /^error: --aot ((?:only supports|isn't available) .*)$/m.exec(
  Bun.spawnSync([process.execPath, "build", "--compile", "--aot", "./no-such-file.ts"], {
    cwd: root,
    timeout: timeLimit([]) * 1000,
    killSignal: "SIGKILL",
  }).stderr.toString(),
)?.[1];
// Whoever deals asks what belongs together. What a Bun cannot build is said where the programs are run.
const deals = process.argv.includes("--deal");
if (refusal && !deals) {
  for (const file of files) say({ file, state: "skip", message: `--aot ${refusal}` });
  console.error(`SKIPPED all ${files.length} programs: --aot ${refusal}`);
  process.exit(0);
}

const asWritten = files.map(read);
const all = [
  ...asWritten,
  ...asWritten.flatMap(program => {
    const asked = mayHaveNoTypesToErase(program) ? Promise.withResolvers<number | undefined>() : undefined;
    return furtherBuilds(program).map(flags => {
      const way = `under ${flags.join(" ")}` as const;
      return {
        ...program,
        way,
        todoOfWay: program.todoOfBuildWith(flags),
        marksNotRead: [program.todoOfBuildWith(flags) ?? []].flat().filter(said => !readMark(said)),
        linesThatLeaveOutNotRead: [],
        flags: [...program.flags, ...flags.filter(flag => !program.flags.includes(flag))],
        statistics: [],
        counts: [],
        boundsNotRead: [],
        growth: undefined,
        growthNotRead: undefined,
        buildPrints: [],
        tellFilesChecked: flags === whereGuessesFail ? asked?.resolve : undefined,
        filesChecked: erasesTypes(flags) ? asked?.promise : undefined,
        forked:
          flags === whereGuessesFail || flags === whereProofsAreChecked
            ? Promise.withResolvers<Build | undefined>()
            : undefined,
      };
    });
  }),
];
for (const { file } of all) waysLeft.set(file, (waysLeft.get(file) ?? 0) + 1);
all.sort((one, other) => expectedTimeOf(other) - expectedTimeOf(one));
expectedTimeOfAll = all.reduce((sum, program) => sum + (program.filesChecked ? 0 : expectedTimeOf(program)), 0);
if (deals) {
  // A build with a check takes about twice as long as one without.
  const buildsOf = (program: Program) =>
    furtherBuilds(program).reduce(
      (builds, flags) => builds + (flags.some(isCheck) ? 2 : 1),
      mayHaveNoTypesToErase(program) ? 0 : 1,
    );
  for (const program of all)
    if (program.way === "compiled")
      console.log(JSON.stringify({ ms: program.weight * buildsOf(program) * msOfWeight, files: [program.file] }));
  process.exit(0);
}
const mayBeForked = Map.groupBy(
  all.filter(program => program.forked),
  program => program.file,
);
for (const [index, first] of asWritten.entries()) {
  const later = mayBeForked.get(first.file) ?? [];
  const forks =
    environmentOfBuilds.BUN_AOT_WRITES_PROGRAM_ALONE && !isASAN && sharesOf(expectedTimeOf(first) * (1 + later.length)) === 1;
  if (forks && later.length) [first.forksFor, first.isBuiltApartToo] = [later, index % 64 === numberOfBuild % 64];
  else for (const program of later) program.forked = undefined;
}
const runs = all.map(program =>
  run(program).finally(() => {
    program.tellFilesChecked?.();
    for (const later of program.forksFor ?? []) later.forked!.resolve(undefined);
  }),
);
void Promise.all(runs.filter((_, index) => !all[index].runsByItself)).then(() => othersAreThrough.resolve());
await Promise.all(runs);
console.error(describeTime());
const built = all.filter(program => !withoutTypesToErase.has(program));
const buildsOfWays = new Map<string, number>();
for (const { way } of built) buildsOfWays.set(way, (buildsOfWays.get(way) ?? 0) + 1);
console.error(
  `builds by way: ${Array.from(buildsOfWays, ([way, builds]) => `${way} ${builds}`).join(" | ")}` +
    (takesTheFirstBuildAlone ? " | --no-erased leaves out every build behind the first" : "") +
    (withoutTypesToErase.size ? ` | no types to erase in ${withoutTypesToErase.size}` : ""),
);
if (inForks.asked)
  console.error(
    `${inForks.made} of ${inForks.asked} builds in forks of the first | ${inForks.heldAgainstBuildsApart} held against a build apart`,
  );
const notCompared = built.filter(({ way, printsWhatIsSaved }) => way !== "compiled" && printsWhatIsSaved);
const notBuilt = asWritten.flatMap(program =>
  furtherBuilds({ ...program, isNotBuiltWith: () => false })
    .filter(program.isNotBuiltWith)
    .map(flags => ({ file: program.file, way: `under ${flags.join(" ")}` })),
);
console.error(
  [
    `left out by a line: ${notCompared.length} not compared | ${notBuilt.length} not built`,
    ...notCompared.map(({ file, way }) => `  not compared: ${file} ${way}`),
    ...notBuilt.map(({ file, way }) => `  not built: ${file} ${way}`),
  ].join("\n"),
);
if (programsWhoseFramesDiffer || programsMarkedForFramesAlone)
  console.error(
    `${programsWhoseFramesDiffer} builds differ from their reference in the frames of stack traces alone, and pass | ` +
      `${programsMarkedForFramesAlone} programs are skipped because a \`// Todo: only frames\` says that of them where this driver cannot tell`,
  );
process.exit(hasFailed ? 1 : 0);
