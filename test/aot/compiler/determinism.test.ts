// Same sources, same bytes, whatever the number of threads. The application of bench/compiler is built in each dress at 1, 16 and 64 threads.
// The builds of a dress run at once, so that their threads disturb each other. A build counts by its exit code and by the bytes it wrote:
// one that fails is a failure, not a missing sample.
//
// A difference names its stage. Beside each build a second one at the same number of threads writes the program that its front end hands to the engine
// (--aot-out), and testaot prints what Facts and Plan make of one such program at the same numbers of threads. Faults are listed in the order of the
// stages, so the first says where to look:
//   front end                    the programs differ
//   facts, plan                  the texts differ, from the line shown
//   executable with --aot-out    and nothing above: Compile or Image. An id born in the order of threads reached the image, or a sort that reaches it has no total key.
//   executable                   and nothing above: the reading of the bodies. A build that writes its program hands them to the engine inside it, in the program's numbers.
//                                Every other build hands them over beside it, in the numbers of the checker's tasks, and which files share a task follows the schedule.
//
// A race passes most runs, so a test of this file that fails now and then is a race, never a flake. `bun test --rerun-each=100` asks for more runs.
//
// By hand, in a folder that `bun bench/compiler/generate.ts <folder> <features> <dress>` has written (each test prints that command on stderr):
//   bun build --compile --aot --aot-threads=16 main.ts --outfile program
//   bun build --compile --aot --aot-threads=16 --aot-out=program.aot main.ts --outfile writes-program
//   testaot facts $PWD/program.aot enforced references=narrow exclude=CodeOutsideImage,LibraryText threads=16
import { expect, test as testAnywhere, vi } from "bun:test";
import { existsSync, mkdirSync } from "fs";
import { open, rm } from "fs/promises";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { dirname, join } from "path";
import { commandEnv, describeSilentCrash, testaot } from "../engine/testaot";
import { without } from "../harness/capabilities";
import { spawned, withoutDebugInformation } from "../harness/commands";
import { compileCommand, withProgramOutput, withThreads, wordsOfAPlainBuild } from "../harness/flags";
import { describe, test } from "../supported";
import { application, dresses, type Application, type Dress } from "./measure";

const linesOfApplication = 10_000;
// Fewer threads than cores, as many, and many more: threads that wait for a core stop at other places than threads that run.
const threadCounts = [1, 16, 64];
const limitOfACommand = 300_000;
const pieceOfAFile = 2 ** 22;
// With a sanitizer the cases of a file run beside one another (../supported.ts). An executable is 650 MB there, and to hash the six of a dress keeps one
// processor busy for more than half as long as their builds take. So there two dresses are under way, whatever --max-concurrency says: one is built
// while the one before it is hashed and its texts are printed. `inTurn` keeps the builds of the two apart.
vi.setConfig({ maxConcurrency: 2 });

/** The result of one stage at one thread count. `content`: a text, or the length and hash of a file. */
type Outcome = { content: string } | { failure: string };
type Ended = Awaited<ReturnType<typeof spawned>>;

// The last lines of a failed command's output show how far it got.
const lastLines = (text: string) => {
  const lines = text.split("\n");
  return lines.length <= 40 ? text : `.. ${lines.length - 40} lines ..\n${lines.slice(-40).join("\n")}`;
};
// A command that says `error` and exits with 0 has failed all the same.
const failureOf = ({ exitCode, signal, stderr, stdout }: Ended) =>
  exitCode === 0 && !signal && !/^error\b/m.test(stderr)
    ? undefined
    : [
        `exit code ${exitCode}${signal ? ` ${signal}` : ""}: ${stderr || "no stderr output"}`,
        ...(stdout ? [`printed: ${lastLines(stdout)}`] : []),
      ].join("\n");

// An executable is as large as Bun, and thirty are read. A file is hashed piece by piece: it is never held whole, and between two pieces this thread
// hears of the builds that have ended.
async function outcomeOfFile(path: string): Promise<Outcome> {
  const hash = new Bun.CryptoHasher("sha256");
  let length = 0;
  if (existsSync(path)) {
    const piece = Buffer.allocUnsafe(pieceOfAFile);
    const file = await open(path);
    try {
      for (let read; (read = (await file.read(piece, 0, piece.length)).bytesRead); length += read)
        hash.update(piece.subarray(0, read));
    } finally {
      await file.close();
    }
  }
  // Two missing or empty files would compare equal, so a missing or empty file is a failure.
  if (!length) return { failure: "nothing is written" };
  return { content: `${length} bytes, sha256 ${hash.digest("hex")}` };
}

function outcomeOfOutput(run: Ended): Outcome {
  // A tool that rejects its arguments prints that to stdout and exits with 0, so three such outputs would compare equal.
  const refusal = run.stdout.startsWith("bad argument") ? run.stdout.trim() : undefined;
  const failure = failureOf(run) ?? refusal ?? (run.stdout ? undefined : "nothing is printed");
  return failure === undefined ? { content: run.stdout } : { failure };
}

const shown = (line: string | undefined) => line?.slice(0, 400) ?? "no line";

function differenceBetween(content: string, reference: string) {
  if (content === reference) return undefined;
  const [lines, others] = [content.split("\n"), reference.split("\n")];
  const found = lines.findIndex((line, index) => line !== others[index]);
  const at = found < 0 ? lines.length : found;
  const where = others.length > 1 ? `line ${at + 1}: ` : "";
  return `${where}${shown(lines[at])} | at threads=${threadCounts[0]}: ${shown(others[at])}`;
}

/** Faults in the order of the stages. A stage's outcomes are in the order of `threadCounts`, and each is compared with the first. */
const faultsOf = (stages: Record<string, Outcome[]>) =>
  Object.entries(stages).flatMap(([stage, outcomes]) =>
    outcomes.flatMap((outcome, index) => {
      const reference = outcomes[0];
      const fault =
        "failure" in outcome
          ? outcome.failure
          : reference && "content" in reference
            ? differenceBetween(outcome.content, reference.content)
            : undefined;
      return fault === undefined ? [] : [`${stage} at threads=${threadCounts[index]}: ${fault}`];
    }),
  );

let carrier: string[] | undefined;

/** Starts the two builds at one thread count. `runs`: the two processes. An outcome follows when what its build wrote is hashed. */
function buildAt(threads: number, app: Application) {
  // An executable holds its own file name, so the builds that are compared write one name, each into the folder of its thread count.
  const folder = join(app.folder, `threads-${threads}`);
  mkdirSync(folder);
  const program = join(folder, "program.aot");
  const started = (name: string, flags: string[]) => {
    const executable = join(folder, isWindows ? `${name}.exe` : name);
    const command = [
      bunExe(),
      ...compileCommand,
      withThreads(threads),
      ...flags,
      ...(carrier ??= withoutDebugInformation()),
      app.entry,
      "--outfile",
      executable,
    ];
    const run = spawned(command, app.folder, bunEnv, limitOfACommand);
    const outcome = run.then(async (ended): Promise<Outcome> => {
      const failure = failureOf(ended);
      if (failure !== undefined) return { failure };
      const written = await outcomeOfFile(executable);
      // Nothing starts it. Where the system still holds it, it goes with the folder.
      await rm(executable, { force: true }).catch(() => {});
      return written;
    });
    return { run, outcome };
  };
  const [plain, withProgram] = [started("program", []), started("writes-program", [withProgramOutput(program)])];
  const frontEnd = withProgram.run.then(async (ended): Promise<Outcome> => {
    const written = await outcomeOfFile(program);
    // Where no program is written, the failure of the build says why.
    const failure = "failure" in written ? failureOf(ended) : undefined;
    return failure === undefined ? written : { failure };
  });
  return {
    threads,
    program,
    runs: [plain.run, withProgram.run],
    frontEnd,
    executableWithProgram: withProgram.outcome,
    executable: plain.outcome,
  };
}
type Builds = ReturnType<typeof buildAt>[];

// The dresses are built in turn: six builds keep the processors busy. A dress starts when the builds of the dress before it that have several threads
// have ended. What is left of that dress runs beside the new builds: its two builds on one thread, which keep one processor each and take twice as
// long in a debug build, the hashing and testaot.
let turn: Promise<unknown> = Promise.resolve();
function inTurn(start: () => Builds) {
  const mine = turn.then(start);
  turn = mine
    .then(builds => Promise.all(builds.flatMap(build => (build.threads > 1 ? build.runs : []))))
    .catch(() => {});
  return mine;
}

// testaot spells an engine flag without --aot-: threads=16.
const wordOf = (flag: string) => flag.replace(/^--aot-/, "");

const printedBy = (command: string, program: string, ...words: string[]) =>
  Promise.all(
    threadCounts.map(async threads => {
      const cmd = [testaot!, command, program, ...words, ...wordsOfAPlainBuild, wordOf(withThreads(threads))];
      const run = await spawned(cmd, dirname(program), commandEnv, limitOfACommand);
      if (run.signal && !run.stderr.trim()) run.stderr = await describeSilentCrash(cmd, dirname(program), commandEnv);
      return outcomeOfOutput(run);
    }),
  );

// Every testaot run reads the same program file, so a front-end difference is not reported again under facts and plan. It is the file of the build that
// ends first, so the texts are printed beside the builds that end later.
async function textsOf(builds: Builds): Promise<[facts: Outcome[], plan: Outcome[]]> {
  const written = builds.map(async build => ("content" in (await build.frontEnd) ? build.program : Promise.reject()));
  const program = await Promise.any(written).catch(() => undefined);
  return program ? Promise.all([printedBy("facts", program, "enforced"), printedBy("plan", program)]) : [[], []];
}

testAnywhere("reports each failure and each difference under its stage", () => {
  const alike = { content: "a\nb\n" };
  expect(
    faultsOf({
      "front end": [alike, alike, alike],
      facts: [alike, { content: "a\nc\n" }, { content: "a\n" }],
      executable: [{ content: "1 bytes" }, { failure: "exit code 1" }, { content: "2 bytes" }],
    }),
  ).toEqual([
    "facts at threads=16: line 2: c | at threads=1: b",
    "facts at threads=64: line 2:  | at threads=1: b",
    "executable at threads=16: exit code 1",
    "executable at threads=64: 2 bytes | at threads=1: 1 bytes",
  ]);
});

testAnywhere("a file counts by every byte of it, and a missing or an empty file is a failure", async () => {
  // Two pieces and a byte, alike but for the last byte. Every executable begins with the same copy of Bun, so a hash of the first piece alone would match.
  const zeros = Buffer.alloc(2 * pieceOfAFile + 1);
  const other = Buffer.from(zeros).fill(1, zeros.length - 1);
  using folder = tempDir("aot-determinism-of-files", { zeros, other, empty: "" });
  const outcomes = ["zeros", "other", "empty", "missing"].map(name => outcomeOfFile(join(String(folder), name)));
  expect(await Promise.all(outcomes)).toEqual([
    { content: "8388609 bytes, sha256 4459f957d031a8b782dfee09d2c7070a4b5e6c33130a8f20ac35393fd97fc57a" },
    { content: "8388609 bytes, sha256 df0845ea56080599292f448e3256dfd56b5922861609a68a1269e93430134734" },
    { failure: "nothing is written" },
    { failure: "nothing is written" },
  ]);
});

testAnywhere("an output that refuses, is empty, says `error` or ends by a signal is a failure", () => {
  const ended: Ended = { stdout: "", stderr: "", exitCode: 0, signal: null };
  expect(
    [
      { ...ended, stdout: "mechanisms all\nlayout L0 None\n" },
      { ...ended, stdout: "bad argument nonsense\n" },
      ended,
      { ...ended, stdout: "mechanisms all\n", stderr: "error: the plan is not written\n" },
      { ...ended, stderr: "testaot facts: threads=0: the number of threads is at least 1\n", exitCode: 2 },
      { ...ended, stdout: "mechanisms all\n", exitCode: 139, signal: "SIGSEGV" as const },
    ].map(outcomeOfOutput),
  ).toEqual([
    { content: "mechanisms all\nlayout L0 None\n" },
    { failure: "bad argument nonsense" },
    { failure: "nothing is printed" },
    { failure: "exit code 0: error: the plan is not written\n\nprinted: mechanisms all\n" },
    { failure: "exit code 2: testaot facts: threads=0: the number of threads is at least 1\n" },
    { failure: "exit code 139 SIGSEGV: no stderr output\nprinted: mechanisms all\n" },
  ]);
});

describe(`the same bytes at ${threadCounts.join(", ")} threads`, () => {
  const whyNoTexts = without("testaot");
  const found = new Map<Dress, Record<string, Outcome[]>>();

  for (const dress of dresses) {
    test(
      dress,
      async () => {
        using app = application(linesOfApplication, dress);
        console.error(`${dress}: bun bench/compiler/generate.ts <folder> ${app.features} ${dress}`);
        const builds = await inTurn(() => threadCounts.map(threads => buildAt(threads, app)));
        const [frontEnd, [facts, plan], executableWithProgram, executable] = await Promise.all([
          Promise.all(builds.map(build => build.frontEnd)),
          whyNoTexts ? [[], []] : textsOf(builds),
          Promise.all(builds.map(build => build.executableWithProgram)),
          Promise.all(builds.map(build => build.executable)),
        ]);
        const stages = {
          "front end": frontEnd,
          facts,
          plan,
          "executable with --aot-out": executableWithProgram,
          executable,
        };
        found.set(dress, stages);
        expect(faultsOf(stages)).toEqual([]);
      },
      // The builds of the dress before it, its own, and testaot.
      3 * limitOfACommand + 60_000,
    );
  }

  // A hash or a text that did not depend on the program would also match at every thread count. So at no stage are two dresses alike.
  test.serial("every dress has other bytes and other texts", () => {
    const stages = ["front end", ...(whyNoTexts ? [] : ["facts", "plan"]), "executable with --aot-out", "executable"];
    const contentOf = (dress: Dress, stage: string) => {
      const first = found.get(dress)?.[stage]?.[0];
      return first && "content" in first ? first.content : undefined;
    };
    const faults = stages.flatMap(stage =>
      dresses.flatMap((dress, at) => {
        if (contentOf(dress, stage) === undefined) return [`${stage}: nothing of ${dress}`];
        const twin = dresses.slice(0, at).find(other => contentOf(other, stage) === contentOf(dress, stage));
        return twin ? [`${stage}: ${dress} and ${twin} are alike`] : [];
      }),
    );
    expect(faults).toEqual([]);
  });
});
