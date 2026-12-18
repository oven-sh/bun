// A large build first compiles the compiler with AOT, and leaves the work to that. Nothing of it is kept.
// Otherwise each thread would interpret, profile and optimize a copy of its own, which doubles the CPU time.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { CompileOptions } from "./compile";
import { HOME, ownFile } from "./home";
import { textOfLoader } from "./parts/regexp";
import { cutsOf } from "./skim";
import { progress, runBun, ToolFailure } from "./tools";

/** The threads go through gigabytes, and would spend a tenth of their time on page faults. */
const TUNING = { MIMALLOC_ALLOW_THP: "1", MIMALLOC_PURGE_DELAY: "1000", BUN_JSC_largeHeapSize: "400000000" };

async function bundle(directory: string, ...entries: string[]) {
  const { outputs } = await Bun.build({
    entrypoints: entries.map(path => ownFile(path)),
    // Code from a string would only be interpreted.
    files: { [ownFile("parts/regexp.ts")]: `export const loader = () => ${textOfLoader()}, textOfLoader = 0;` },
    target: "bun",
    outdir: directory,
    naming: "[name].js",
  });
  return outputs.map(({ path }) => basename(path));
}
async function build(directory: string, names: string[]) {
  const flags = ["--aot-allow-code-from-disk", "--no-compile-autoload-dotenv", "--no-compile-autoload-bunfig"];
  const command = ["compile", "--no-script", "--env=disable", ...flags, ...names];
  await runBun([...command, "--outfile", basename(names[0], ".js")], undefined, directory);
}
export async function startCompilerIn(directory: string) {
  const programs = await Promise.all([
    bundle(directory, "parts/main.ts", "parts/worker.ts"),
    bundle(directory, "parts/prelude.ts"),
  ]);
  return programs.map(names => build(directory, names));
}
/** A directory that a fuzzer has filled in that way, for all of its builds with --no-bundle. */
export const GIVEN_COMPILER = process.env.BUN_STATIC_COMPILER;

/** What this thread can do meanwhile. */
async function prepare(entry: string): Promise<CompileOptions["prepared"]> {
  const { systemLibrary } = await import("./system");
  return { cuts: cutsOf(readFileSync(entry, "utf8")), system: systemLibrary() };
}

/** Returns what parts/main.ts reports. */
export async function bootstrap(entry: string, options: CompileOptions) {
  // A temporary directory may refuse to run anything.
  mkdirSync(dirname(options.outfile), { recursive: true });
  const executables = mkdtempSync(`${resolve(options.outfile)}.`);
  try {
    const building = GIVEN_COMPILER ? [] : await startCompilerIn(executables);
    for (const name of GIVEN_COMPILER ? ["main", "prelude"] : [])
      symlinkSync(resolve(GIVEN_COMPILER!, name), join(executables, name));
    const [prepared] = await Promise.all([prepare(entry), ...building]).finally(() => Promise.allSettled(building));
    progress("compiled the compiler");
    writeFileSync(join(executables, "order"), JSON.stringify([entry, { ...options, prepared }]));
    await using proc = Bun.spawn([join(executables, "main")], {
      env: { ...TUNING, ...process.env, BUN_STATIC_HOME: JSON.stringify({ ...HOME, executables }) },
      stdio: ["pipe", "inherit", "inherit"],
    });
    if (await proc.exited) throw new ToolFailure("the compiler has crashed");
    const { error, ...report } = JSON.parse(readFileSync(join(executables, "report"), "utf8"));
    if (error) throw new Error(error);
    return report;
  } finally {
    rmSync(executables, { recursive: true, force: true });
  }
}
