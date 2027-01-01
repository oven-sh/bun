// The same program built again and again yields the same executable, byte for byte, whatever the number of threads. The compiler works on
// many threads, and a fact that one of them writes while another reads shows up in one build of many: as a build that aborts, as a build
// that reports an error of the compiler, or as an executable that differs and then behaves differently.
//
//   bun test test/aot/repeated-builds                            a few builds of each program, all at once so that the threads disturb each other
//   AOT_REPEATED_BUILDS=300 bun test test/aot/repeated-builds    as many of each
//   AOT_PROGRAMS=<text> bun test test/aot/repeated-builds        the programs whose path contains the text
//
// A build counts by its exit code and by the bytes it wrote. A build that fails is a failure, not a missing sample.
//
// A race passes most runs. What one run of this file lets through the next ones catch, and AOT_REPEATED_BUILDS asks for more: a test of this
// file that fails now and then is a race, never a flake.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { availableParallelism } from "os";
import { basename, dirname, join } from "path";
import { spawned, unsupported, withoutDebugInformation } from "./harness/commands";
import { buildFlags, withThreads } from "./harness/flags";

const requested = Number(process.env.AOT_REPEATED_BUILDS);
const wanted = process.env.AOT_PROGRAMS ?? "";
const isSlowBun = isASAN || isDebug;
// Fewer threads than cores, as many, and many more: threads that wait for a core stop at other places than threads that run.
const threadCounts = [1, 16, 64];

const twoFilesRequire = {
  path: "repeated-builds/two-files-require-unknown-names/main.mjs",
  builds: 3,
  // The files are compiled, and nothing reads their text: a require() of an unknown name with the type text doesn't load code.
  absent: "only the source of a file has this",
};

const programs: { path: string; builds: number; flags?: string[]; absent?: string }[] = [
  // What it prints depends on which methods the compiler has seen their classes assign to.
  { path: "repeated-builds/methods-reassigned-by-class.ts", builds: 3 },
  // Whether an access runs code is a fact about every object on a prototype chain, and accessors get onto the chains in every way.
  { path: "parallel/relational-summaries/accessors-arrive-on-chain-in-every-way.js", builds: 3 },
  // Three small functions are inlined into a loop, and the prototype later gets accessors under the name of the field they update.
  { path: "repeated-builds/optional-field-hot-loop.ts", builds: 9 },
  // Which files are found first depends on the threads: the two that require unknown names, and the four that they may load.
  twoFilesRequire,
  { ...twoFilesRequire, flags: [buildFlags.obfuscate] },
  // Which load of a file is found first depends on the threads, and which of two packages that share a file.
  { path: "repeated-builds/packages-with-main-and-module/main.mjs", builds: 3 },
  // Programs large enough that the flow analysis spreads them over its lanes, too large for a slow build and for Windows. Each says how many builds it needs.
  ...readdirSync(join(import.meta.dir, "repeated-builds"))
    .filter(name => name.endsWith(".txt") && !isSlowBun && !isWindows)
    .sort()
    .map(name => `repeated-builds/${name}`)
    .map(path => ({
      path,
      builds: Number(/^\/\/ Builds: (\d+)/.exec(readFileSync(join(import.meta.dir, path), "utf8"))![1]),
    })),
];

const root = String(tempDir("aot-repeated-builds", {}));
afterAll(() => rmSync(root, { recursive: true, force: true }));

// In a .txt program, a line that starts with /*a..b*/ stands for its copies with @ replaced by a to b.
function expanded(program: string): string {
  const path = join(root, "expanded", basename(program, ".txt"), "main.mjs");
  mkdirSync(dirname(path), { recursive: true });
  const text = readFileSync(join(import.meta.dir, program), "utf8").replaceAll(
    /^\/\*(\d+)\.\.(\d+)\*\/ ?(.*)$/gm,
    (_, first, last, line) =>
      Array.from({ length: last - first + 1 }, (_, index) => line.replaceAll("@", String(+first + index))).join("\n"),
  );
  writeFileSync(path, text);
  return path;
}

describe("compile/aot/repeated builds", () => {
  if (unsupported) return void test.skip(unsupported, () => {});
  const carrier = withoutDebugInformation();
  for (const { path: program, builds: usualBuilds, flags = [], absent } of programs) {
    if (!program.includes(wanted)) continue;
    const builds = requested || (isSlowBun ? Math.min(usualBuilds, threadCounts.length) : usualBuilds);
    // Each build takes some hundred megabytes, so not one for each core of a large machine.
    const atOnce = Math.max(2, Math.min(builds, availableParallelism(), 12));
    test(
      [program, ...flags].join(" "),
      async () => {
        const path = program.endsWith(".txt") ? expanded(program) : join(import.meta.dir, program);
        const found = new Map<string, number[]>();
        let next = 0;
        const lane = async (number: number) => {
          // An executable holds its own name, so all have one name, each in a folder of its lane.
          const executable = join(
            root,
            [program, ...flags].join(" ").replaceAll(/[^a-z]+/g, "-"),
            String(number),
            isWindows ? "program.exe" : "program",
          );
          mkdirSync(dirname(executable), { recursive: true });
          for (let build = next++; build < builds; build = next++) {
            const threads = threadCounts[build % threadCounts.length];
            const built = await spawned(
              [
                bunExe(),
                "build",
                "--compile",
                "--aot",
                withThreads(threads),
                ...carrier,
                ...flags,
                path,
                "--outfile",
                executable,
              ],
              dirname(path),
              bunEnv,
            );
            const bytes = built.exitCode === 0 && !built.signal ? readFileSync(executable) : undefined;
            const outcome = !bytes
              ? `exit code ${built.exitCode} ${built.signal ?? ""} ${built.stderr.slice(0, 600)}`
              : absent && bytes.includes(absent)
                ? `the executable holds the text: ${absent}`
                : new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
            found.set(outcome, [...(found.get(outcome) ?? []), threads]);
            rmSync(executable, { force: true });
          }
        };
        await Promise.all(Array.from({ length: atOnce }, (_, number) => lane(number)));
        const outcomes = [...found].map(([outcome, threads]) => ({
          outcome: /^[0-9a-f]{64}$/.test(outcome) ? "built" : outcome,
          builds: threads.length,
        }));
        expect(outcomes).toEqual([{ outcome: "built", builds }]);
      },
      builds * 60_000,
    );
  }
});
