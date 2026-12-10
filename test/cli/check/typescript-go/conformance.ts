import { afterAll, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { readdirSync, readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";

// TypeScript's compiler and conformance tests, run as typescript-go's own test runner runs them: in memory, every
// configuration a test asks for. What they produce has to be what typescript-go commits, byte for byte.
// See README.md.
const reference = "/testdata/baselines/reference";
const suites = [
  ["compiler", "/_submodules/TypeScript/tests/cases/compiler", `${reference}/submodule/compiler`],
  ["conformance", "/_submodules/TypeScript/tests/cases/conformance", `${reference}/submodule/conformance`],
  ["own-compiler", "/testdata/tests/cases/compiler", `${reference}/compiler`],
  ["own-conformance", "/testdata/tests/cases/conformance", `${reference}/conformance`],
].map(([name, cases, baselines]) => `${name}=${cases}=${baselines}=${baselines}/names.txt`);

const only = process.env.ONLY;

// A debug build is 10 to 100 times slower, so it runs a sample. It is always the same sample.
const sample = only ? 1 : isDebug || isASAN ? 40 : undefined;

// The runner is compiled into debug and canary builds only.
export const hasRunner =
  isDebug || Bun.spawnSync({ cmd: [bunExe(), "--revision"], env: bunEnv }).stdout.includes("canary");

/**
 * Declares the tests of one file of `../conformance`. CI limits the time a test file may take, so the files divide
 * TypeScript's tests among them: this one runs every `shards`-th, from the `shard`-th. The sample, or the tests that
 * `ONLY` selects, are few enough for the first file.
 */
export function conformance(shard: number, shards: number) {
  const isSkipped = !hasRunner || (sample !== undefined && shard > 0);
  const dir = tempDir("typescript-go", {});
  afterAll(() => dir[Symbol.dispose]());

  let written: Promise<string> | undefined;
  const bundle = () =>
    (written ??= (async () => {
      const path = join(String(dir), "bundle.txt");
      const files = [Bun.zstdDecompressSync(await Bun.file(join(import.meta.dir, "bundle.zst")).bytes())];
      // If two files have the same path, the last one counts.
      const overrides = join(import.meta.dir, "overrides");
      for (const name of readdirSync(overrides)) {
        const bytes = readFileSync(join(overrides, name));
        const header = `=== ${reference}/submodule/compiler/${name} ${bytes.length}\n`;
        files.push(Buffer.from(header), bytes, Buffer.from("\n"));
      }
      await Bun.write(path, Buffer.concat(files));
      return path;
    })());
  const runWith = async (...flags: string[]) => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "check",
        "--run-typescript-tests",
        // The paths below are paths in it.
        `--bundle=${await bundle()}`,
        "--lib=/internal/bundled/libs",
        "--testlib=/_submodules/TypeScript/tests/lib",
        `--threads=${availableParallelism()}`,
        `--every=${sample ?? shards}`,
        `--first=${shard}`,
        ...flags,
        ...(only ? [`--only=${only}`] : []),
        ...suites,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
    });
    return await proc.stdout.text();
  };

  // One run compares all the kinds.
  let ran: Promise<string> | undefined;
  const run = () => (ran ??= runWith("--types-and-symbols", "--declarations", "--traces"));

  // They wait for the same run.
  test.concurrent.skipIf(isSkipped).each([
    ["Errors", "the errors", ".errors.txt"],
    ["Types", "the type of every expression", ".types"],
    ["Symbols", "the symbol of every name", ".symbols"],
    ["Declarations", "the declaration files", ".js, except for the JavaScript in it"],
    ["Traces", "the log of module resolution", ".trace.json"],
  ])(
    "%s: TypeScript's tests have %s that typescript-go has (%s)",
    async kind => {
      const stdout = await run();
      // The runner prints the first 50.
      expect(stdout.split("\n").filter(line => line.startsWith(`FAIL ${kind} `))).toEqual([]);
      expect(stdout).toMatch(new RegExp(`100\\.00%  of \\d+ ${kind}, byte for byte`));
    },
    10 * 60_000,
  );

  // Which file is checked first depends on timing. A task can be discarded, by timing, and its file checked again. Whatever the first
  // visit has shared by then stays.
  // `bun build --compile --aot` lowers a file with the types of the visit that counts, so they are compared too.
  test.concurrent.skipIf(isSkipped)(
    "Errors, Types, Symbols: the same if the last file is checked first and every file's first visit is discarded",
    async () => {
      // Each run uses every core, so they take turns.
      await run();
      const stdout = await runWith("--last-file-first", "--discard-first-visits", "--types-and-symbols");
      expect(stdout.split("\n").filter(line => line.startsWith("FAIL "))).toEqual([]);
      for (const kind of ["Errors", "Types", "Symbols"]) {
        expect(stdout).toMatch(new RegExp(`100\\.00%  of \\d+ ${kind}, byte for byte`));
      }
    },
    10 * 60_000,
  );
}
