// A function of a WebAssembly module with a memory has two copies of its code in an executable: one for a memory with guard pages, which
// leaves an access behind the end to the fault handler, and one that checks the bounds of each access. A function that reads a field of
// a reference has two as well: one leaves a null reference to the fault handler, and one tests the reference. --aot-small-wasm keeps the
// copy that checks alone and runs it with every memory. The optimizing tier writes it wherever it writes the copy that does not check.
// The modules are those of parallel/webassembly.
import { describe, expect } from "bun:test";
import { readdirSync, readFileSync, rmSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { built, slot, spawned, unsupported } from "./harness/commands";
import { afterAll, test } from "./harness/default-timeout";
import { buildFlags, runtimeEnvironment } from "./harness/flags";
import { withoutDebugInformation } from "./harness/without-debug-information";

const stored = join(import.meta.dir, "parallel", "webassembly");
const programs = [
  "accesses-behind-calls-that-grow/main.ts",
  "bounds-checked-memory/main.ts",
  "faults-without-frame/main.ts",
  "gc-objects/main.ts",
  "proven-addresses/main.ts",
  "shared-memory-atomics/main.ts",
];
// Each of these builds every program of the folder with the flag, and run-parallel.ts holds what it prints to plain Bun.
const builtWithTheFlag = ["small-wasm/main.ts", "small-wasm-without-fast-memory/main.ts"];
// It imports other programs too, and runs them without guard pages as the second of the two above does.
const alsoImportsPrograms = "checking-flavor/main.ts";

const sources = {
  "entry.ts": programs.map(name => `await import(${JSON.stringify(join(stored, name))});`).join("\n") + "\n",
  "build.ts": `const [entry, outfile] = process.argv.slice(2);
const { success, logs } = await Bun.build({ entrypoints: [entry], compile: { aot: true, outfile, aotSmallWasm: true, explain: "statistics" } });
for (const log of logs) console.log(log.message);
if (!success) process.exit(1);
`,
};

const counted = (build: { stdout: string; stderr: string }, name: string) =>
  Number(new RegExp("\\b" + name + "\\D+(\\d+)").exec(build.stderr + build.stdout)?.[1]);
const copies = (build: { stdout: string; stderr: string }) => ({
  withTwoCopies: counted(build, "WasmFunctionsWithTwoCopies"),
  bytesOfSecondCopies: counted(build, "WasmSecondCopyBytesEmitted"),
  checkingCopies: counted(build, "WasmOptimizedCheckingCopies") + counted(build, "WasmBaselineCheckingCopies"),
});
const onlyOneCopy = { withTwoCopies: 0, bytesOfSecondCopies: 0, checkingCopies: 0 };

describe.skipIf(!!unsupported)("compile/aot/small-wasm", () => {
  const folder = String(tempDir("aot-small-wasm", sources));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));
  const executable = (name: string) => join(folder, isWindows ? name + ".exe" : name);

  const build = (name: string, flags: string[]) =>
    slot(async () => {
      const result = await spawned(
        [
          bunExe(),
          "build",
          "--compile",
          ...withoutDebugInformation,
          "--aot",
          ...flags,
          "--explain=statistics",
          "./entry.ts",
          "--outfile",
          executable(name),
        ],
        folder,
        bunEnv,
      );
      built(result);
      return result;
    });
  let usual: ReturnType<typeof build> | undefined;
  let small: ReturnType<typeof build> | undefined;
  const usualBuild = () => (usual ??= build("usual", []));
  const smallBuild = () => (small ??= build("small", [buildFlags.smallWasm]));

  test.each(builtWithTheFlag)("%s imports every program of parallel/webassembly", name => {
    const inFolder = readdirSync(stored, { withFileTypes: true })
      .map(entry =>
        entry.isDirectory()
          ? readdirSync(join(stored, entry.name))
              .filter(file => /^main\.[cm]?[jt]s$/.test(file))
              .map(file => entry.name + "/" + file)
          : /(?<!\.d)\.[cm]?[jt]s$/.test(entry.name)
            ? [entry.name]
            : [],
      )
      .flat()
      .filter(program => !builtWithTheFlag.includes(program) && program !== alsoImportsPrograms)
      .sort();
    const imported = [...readFileSync(join(stored, name), "utf8").matchAll(/^await import\("\.\.\/(.+)"\);$/gm)]
      .map(match => match[1])
      .sort();
    expect(imported).toEqual(inFolder);
  });

  test("each function has one copy, and the code of the modules is smaller", async () => {
    const [usual, small] = await Promise.all([usualBuild(), smallBuild()]);
    expect(copies(usual).withTwoCopies).toBeGreaterThan(0);
    expect(copies(small)).toEqual(onlyOneCopy);
    expect(counted(small, "WasmFunctionsCompiled")).toBe(counted(usual, "WasmFunctionsCompiled"));
    expect(counted(small, "WasmCodeBytesEmitted")).toBeLessThan(counted(usual, "WasmCodeBytesEmitted"));
  }, 600_000);

  test.each([
    ["a memory with guard pages", {}],
    ["a memory without guard pages", { BUN_JSC_useWasmFastMemory: "0" }],
  ])(
    "the one copy runs with %s and prints what plain Bun prints",
    async (_, memory) => {
      await smallBuild();
      const env = { ...bunEnv, ...memory };
      const [compiled, plain] = await Promise.all([
        slot(() => spawned([executable("small")], folder, { ...env, [runtimeEnvironment.forbidsInterpreter]: "1" })),
        slot(() => spawned([bunExe(), "./entry.ts"], folder, env)),
      ]);
      expect(plain.stdout).toContain("shared behind call");
      expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
    },
    600_000,
  );

  test("compile.aotSmallWasm of Bun.build keeps one copy, as --aot-small-wasm", async () => {
    const result = await slot(() =>
      spawned([bunExe(), "./build.ts", join(folder, "entry.ts"), executable("by-the-api")], folder, bunEnv),
    );
    built(result);
    expect(counted(result, "WasmFunctionsCompiled")).toBeGreaterThan(0);
    expect(copies(result)).toEqual(onlyOneCopy);
  }, 600_000);

  test("without --aot the flag is refused", async () => {
    const result = await slot(() =>
      spawned(
        [bunExe(), "build", "--compile", buildFlags.smallWasm, "./entry.ts", "--outfile", executable("refused")],
        folder,
        bunEnv,
      ),
    );
    expect({ stderr: result.stderr.trim(), exitCode: result.exitCode }).toEqual({
      stderr: "error: --aot-small-wasm requires --aot",
      exitCode: 1,
    });
  });
});
