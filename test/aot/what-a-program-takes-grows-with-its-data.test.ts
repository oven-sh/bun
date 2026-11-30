// run-parallel.ts: `// Sizes: <n> <4n> <16n>`, `// Passes: <n>` and `// Grows: linear`: what one piece of the data of a program costs must not hang on how much data there is.
// `// Grows: the build, linear`: the program writes programs, and what their builds take must grow as they do.
// Both are counted, under --instructions or by a counter of the driver's own. Where nothing is counted a program still runs at each size, and its line says what the clock read.
// The programs of parallel/what-grows-with-its-data and parallel/what-a-build-takes-grows-with-its-program say those lines. Here the driver itself is held:
// it passes what is linear, it fails what is a square where it counts, it passes over no line that it cannot read, and what it reads of a build is what that build held.
import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isLinux, tempDir } from "harness";
import { basename, join } from "node:path";
import "./analysis-scaling/measure-check";
import { without } from "./harness/capabilities";
import { run } from "./harness/run";
import { test } from "./supported";

const head = "// Sizes: 250 1000 4000\n// Passes: 40\n// Grows: linear\n";
const takesItsSize = "const size = Number(process.env.SIZE ?? 100), passes = Number(process.env.PASSES ?? 1);\n";
const runsItsPasses = "let told = 0;\nfor (let pass = 0; pass < passes; pass++) told = once();\nconsole.log(told);\n";
// Each element is weighed by 700 turns of its own: at the smallest size that is half of the work, so the square is not run for long.
const weighs =
  "function weigh(x) { let sum = 0; for (let i = 0; i < 700; i++) sum = (sum + (x ^ i)) | 0; return sum; }\n";
const linear =
  takesItsSize +
  weighs +
  "function once() { const list = []; let sum = 0; for (let i = 0; i < size; i++) { list.push(i); sum = (sum + weigh(i)) | 0; } return sum + list.length; }\n" +
  runsItsPasses;
// And besides, for each element, all that came before it is walked. A turn of that walk costs a third of a turn of weigh(): under 700 turns the growth read 7.02, under 100 over 12.
const square =
  takesItsSize +
  weighs.replace("700", "100") +
  "function seek(list) { let at = -1; for (let i = 0; i < list.length; i++) if (list[i] === -1) at = i; return at; }\n" +
  "function once() { const list = []; let sum = 0; for (let i = 0; i < size; i++) { list.push(i); sum = (sum + weigh(i) + seek(list)) | 0; } return sum + list.length; }\n" +
  runsItsPasses;
const notRead =
  "read: not of the form `// Sizes: <n> <4n> <16n>`, `// Passes: <n>`, `// Grows: linear`, each once" +
  ", or three rising sizes and `// Grows: the build, linear` or `the build, a square`";
const headOfWriter = "// Sizes: 2 4 8\n// Passes: 3\n// Grows: the build, linear\n";
// Where a counter opens, a writer that is read to its end is judged by what its builds take: its programs have to differ by more than two builds of one program do.
const headOfLarger = "// Sizes: 10 20 40\n// Passes: 20\n// Grows: the build, linear\n";
/** It prints a program with PASSES functions of so many statements each. */
const writer = (
  statements: string,
) => `const size = Number(process.env.SIZE ?? 2), copies = Number(process.env.PASSES ?? 1);
const out = [];
for (let copy = 0; copy < copies; copy++) {
  out.push("function work" + copy + "(n) {", "  let x = n;");
  for (let at = 0; at < ${statements}; at++) out.push("  x = (x + " + (at & 7) + ") ^ n;");
  out.push("  return x;", "}");
}
out.push("let told = 0;");
for (let copy = 0; copy < copies; copy++) out.push("told = (told + work" + copy + "(2)) | 0;");
out.push("console.log(told);");
console.log(out.join("\\n"));
`;
// With the address sanitizer nothing is asked of how a program grows.
const isJudged = !isASAN && isLinux && !without("a counter of instructions");
const expected = {
  "linear.js": "pass",
  "a-square.js": isJudged ? "growth: what it takes grows faster than its data" : "pass",
  "sizes-that-are-not-four-times-the-one-before.js": notRead,
  "no-passes.js": notRead,
  "a-word-that-is-not-linear.js": notRead,
  "the-sizes-twice.js": notRead,
  "a-writer.js": "pass",
  "a-writer-that-stops-at-the-last-size.js": isASAN ? "pass" : "growth: it writes no program of the size 8",
  "a-word-on-the-build-that-is-not-read.js": notRead,
  "sizes-of-a-build-that-do-not-rise.js": notRead,
};

test("what a program takes may grow as its data grows, and no faster", async () => {
  using dir = tempDir("what-a-program-takes-grows-with-its-data", {
    "tsconfig.json": "{}",
    "linear.js": head + linear,
    "a-square.js": head + square,
    "sizes-that-are-not-four-times-the-one-before.js": head.replace("250 1000 4000", "250 500 1000") + linear,
    "no-passes.js": head.replace("// Passes: 40\n", "") + linear,
    "a-word-that-is-not-linear.js": head.replace("linear", "somehow") + linear,
    "the-sizes-twice.js": "// Sizes: 250 1000 4000\n" + head + linear,
    "a-writer.js": headOfLarger + writer("size * 10"),
    "a-writer-that-stops-at-the-last-size.js":
      headOfWriter + 'if (process.env.SIZE === "8") process.exit(1);\n' + writer("size"),
    "a-word-on-the-build-that-is-not-read.js": headOfWriter.replace("linear", "somehow") + writer("size"),
    "sizes-of-a-build-that-do-not-rise.js": headOfWriter.replace("2 4 8", "2 8 4") + writer("size"),
  });
  const root = String(dir);
  const files = Object.keys(expected).map(name => join(root, name));
  const { stdout, exitCode } = await run(
    [bunExe(), join(import.meta.dir, "run-parallel.ts"), `--root=${root}`, "--jobs=4", "--no-erased", ...files],
    root,
    bunEnv,
  );
  const lines = stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map(line => JSON.parse(line))
    .filter(({ state }) => state !== "compiling");
  const verdicts = Object.fromEntries(
    lines.map(({ file, state, stage, message, growth, measured }) => [
      file.slice(root.length + 1).replaceAll("\\", "/"),
      // What stands behind the colon are the numbers of this run. A program that passes and should not says them: they alone tell why.
      state !== "pass"
        ? `${stage}: ${stage === "growth" ? message.split(": ")[0] : message}`
        : expected[basename(file) as keyof typeof expected] === "pass"
          ? "pass"
          : `pass: ${growth}: ${measured}`,
    ]),
  );
  expect(verdicts).toEqual(expected);
  expect(exitCode).toBe(1);
  // The line of a program that passes says how it grew: 4 is linear.
  if (isJudged) expect(lines.find(({ file }) => basename(file) === "linear.js").growth).toBeWithin(2, 6.01);
  else if (!isASAN) expect(lines.find(({ file }) => basename(file) === "a-square.js").measured).toContain("not judged");
}, 240_000);

// The peak of a build is read of that build alone, and of what it still holds. Linux counts for a child what the process that starts it held at its most, and Bun's
// allocator keeps freed pages for as long as MIMALLOC_PURGE_DELAY says, 100 ms where nothing says. Read of a build that the driver starts, the peaks of this writer
// were 419 | 419 | 419 MB behind a driver that had held 384 MB, and 107 | 117 | 199 MB where freed pages are kept for a second against 98 | 112 | 172 MB where they
// are handed back at once. Each of its generators is one large unit for the back end, and what one unit frees is still counted while the next is compiled.
const headOfLargeUnits = (room: string) =>
  `// Sizes: 25 100 400\n// Passes: 4\n// Grows: the build, linear\n// Room of the peak: ${room}\n`;
const writerOfLargeUnits = `const size = Number(process.env.SIZE ?? 2), copies = Number(process.env.PASSES ?? 1);
const out = [];
for (let copy = 0; copy < copies; copy++) {
  out.push("function* steps" + copy + "(list) {", "  let sum = 0;");
  for (let at = 0; at < size; at++)
    out.push("  for (const x" + at + " of list) { const o" + at + " = list[(x" + at + ".i + " + at + ") % list.length]; yield sum; sum += o" + at + ".i; }");
  out.push("  return sum;", "}");
}
out.push("function run(steps) { const made = steps(JSON.parse('[{\\"i\\":1},{\\"i\\":2},{\\"i\\":3}]')); globalThis.held = made; for (;;) { const step = made.next(); if (step.done) return step.value; } }");
out.push("let told = 0;");
for (let copy = 0; copy < copies; copy++) out.push("told = (told + run(steps" + copy + ")) | 0;");
out.push("console.log(told);");
console.log(out.join("\\n"));
`;

test.skipIf(isASAN || !isLinux)(
  "the peak of a build is read of the build alone, whatever the driver held and however long freed pages are kept",
  async () => {
    using dir = tempDir("the-peak-of-a-build-is-read-of-the-build-alone", {
      "tsconfig.json": "{}",
      "with-room.js": headOfLargeUnits("400 MB: nothing that is read here is over it") + writerOfLargeUnits,
      // The largest build holds some 70 MB more than the smallest: over this bound whatever the machine.
      "with-little-room.js": headOfLargeUnits("1 MB: so that the bound is passed") + writerOfLargeUnits,
      "holds-much.js": "Buffer.alloc(384 * 2 ** 20, 1);\n",
    });
    const root = String(dir);
    /** How the driver judges a writer, the three peaks that it read and the most that the last may be, in MB. `inFront`: flags of the Bun that runs the driver. */
    const read = async (writer: string, env: Record<string, string>, ...inFront: string[]) => {
      const { stdout } = await run(
        [
          bunExe(),
          ...inFront,
          join(import.meta.dir, "run-parallel.ts"),
          `--root=${root}`,
          "--jobs=4",
          "--no-erased",
          join(root, writer),
        ],
        root,
        { ...bunEnv, ...env },
      );
      const [{ state, stage, message, measured }] = stdout
        .split(/\r?\n/)
        .filter(Boolean)
        .map(line => JSON.parse(line))
        .filter(({ state }) => state !== "compiling");
      // A writer that passes says them in `measured`, one that is over its bound in its message.
      const [, ...numbers] =
        /(\d+) \| (\d+) \| (\d+) MB .* at most (\d+) MB at the last$/.exec(measured ?? message) ?? [];
      return {
        verdict: state === "pass" ? "pass" : `${stage}: ${message.split(": ")[0]}`,
        peaks: numbers.slice(0, 3).map(Number),
        mayHold: Number(numbers[3]),
      };
    };
    const [behindMuch, atOnce] = await Promise.all([
      read("with-room.js", { MIMALLOC_PURGE_DELAY: "1000" }, "--preload", join(root, "holds-much.js")),
      read("with-little-room.js", { MIMALLOC_PURGE_DELAY: "0" }),
    ]);
    expect({ behindMuch: behindMuch.verdict, atOnce: atOnce.verdict }).toEqual({
      behindMuch: "pass",
      atOnce: "growth: what the build holds at its peak grows faster than its program",
    });
    // The megabyte of room, and 200 bytes for each of the 157,500 bytes that the largest program has more than the smallest.
    expect(atOnce.mayHold - atOnce.peaks[0]).toBe(31);
    // Two builds of one program differ by a megabyte or two, and under a busy machine the small ones by some more.
    const differs = (peak: number, size: number) => Math.abs(peak - atOnce.peaks[size]) > 16;
    expect(
      behindMuch.peaks.map((peak, size) =>
        differs(peak, size) ? `${peak} MB, not ${atOnce.peaks[size]} MB` : "the same",
      ),
    ).toEqual(["the same", "the same", "the same"]);
  },
);

// The program that this one writes takes its own text away where plain Bun runs it, so the build whose peak is read finds no entry point.
const writerOfWhatIsGone = writer("size").replace(
  "const out = [];",
  `const out = ['try { require("node:fs").rmSync(process.argv[1]); } catch {}'];`,
);
const endsOtherwise =
  "compile: the build of its program of the size 2 whose peak is read did not end as the build before it: " +
  'the process that started it told "1 <bytes>" and ended with exit code 0';

test.skipIf(isASAN || !isLinux)(
  "a build whose peak is read and that ends otherwise fails the program whatever its mark, and every way to build a writer leaves what was read on its line",
  async () => {
    const expected = {
      "a-writer.js": "pass",
      "its-program-is-gone.js": endsOtherwise,
      // Nothing was read of how the build grows, so the mark does not stand for that.
      "its-program-is-gone-behind-a-mark.js": endsOtherwise + ": its `// Todo` does not stand for that",
    };
    using dir = tempDir("a-build-whose-peak-is-read-ends-otherwise", {
      "tsconfig.json": "{}",
      "a-writer.js": headOfLarger + writer("size * 10"),
      "its-program-is-gone.js": headOfWriter + writerOfWhatIsGone,
      "its-program-is-gone-behind-a-mark.js": headOfWriter + "// Todo: it grows: some day\n" + writerOfWhatIsGone,
    });
    const root = String(dir);
    const files = Object.keys(expected).map(name => join(root, name));
    // Every way to build: the first build is the one that is judged of how it grows, and another may end in front of it.
    const { stdout } = await run(
      [bunExe(), join(import.meta.dir, "run-parallel.ts"), `--root=${root}`, "--jobs=4", ...files],
      root,
      bunEnv,
    );
    const lines = stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .map(line => JSON.parse(line))
      .filter(({ state }) => state !== "compiling");
    const verdicts = Object.fromEntries(
      lines.map(({ file, state, stage, message }) => [
        basename(file),
        state === "pass" ? "pass" : `${stage}: ${message.replace(/told "1 \d+"/, 'told "1 <bytes>"')}`,
      ]),
    );
    expect(verdicts).toEqual(expected);
    const lineOf = (name: string) => lines.find(({ file }) => basename(file) === name);
    expect(lineOf("a-writer.js").measured).toMatch(
      /^\d+ \| \d+ \| \d+ MB at the sizes 10 \| 20 \| 40, 20 copies, and at most \d+ MB at the last$/,
    );
    // The build says why: its entry point is gone.
    expect(lineOf("its-program-is-gone.js").actual.stderr).toContain("-of-the-size-2.js");
  },
);

// Where the processor's counters may be read. In a container they often may not.
const counts =
  !!Bun.which("perf") &&
  /^\d+,,instructions/m.test(
    Bun.spawnSync({ cmd: ["perf", "stat", "-x,", "-e", "instructions:u", "true"], stderr: "pipe" }).stderr.toString(),
  );

async function expectBuildsAreJudged(...flags: string[]) {
  const expected = {
    "a-writer.js": "pass",
    "says-linear-and-writes-a-square.js": "growth: what the build takes grows faster than its program",
    "says-a-square-and-writes-one.js": "pass",
    "linear.js": "pass",
    "a-square.js": "growth: what it takes grows faster than its data",
  };
  using dir = tempDir("what-a-build-takes-grows-with-its-program", {
    "tsconfig.json": "{}",
    "a-writer.js": headOfLarger + writer("size * 10"),
    "says-linear-and-writes-a-square.js": headOfLarger + writer("size * size"),
    "says-a-square-and-writes-one.js": headOfLarger.replace("linear", "a square") + writer("size * size"),
    "linear.js": head + linear,
    "a-square.js": head + square,
  });
  const root = String(dir);
  const files = Object.keys(expected).map(name => join(root, name));
  const { stdout, exitCode } = await run(
    [
      bunExe(),
      join(import.meta.dir, "run-parallel.ts"),
      `--root=${root}`,
      "--jobs=4",
      "--no-erased",
      ...flags,
      ...files,
    ],
    root,
    bunEnv,
  );
  const verdicts = Object.fromEntries(
    stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .map(line => JSON.parse(line))
      .filter(({ state }) => state !== "compiling")
      .map(({ file, state, stage, message }) => [
        file.slice(root.length + 1).replaceAll("\\", "/"),
        state === "pass" ? "pass" : `${stage}: ${message.split(": ")[0]}`,
      ]),
  );
  expect(verdicts).toEqual(expected);
  expect(exitCode).toBe(1);
}

test.skipIf(!counts || isASAN)(
  "counted, a build may take more as its program grows, and no faster",
  () => expectBuildsAreJudged("--instructions"),
  240_000,
);

// As CI runs the driver: no lane has `perf`. Where Linux lets a process open a counter, the driver opens its own.
test.skipIf(isASAN || !isLinux || !!without("a counter of instructions"))(
  "a build is judged by the driver's own counter where nobody asks for perf",
  () => expectBuildsAreJudged(),
  240_000,
);
