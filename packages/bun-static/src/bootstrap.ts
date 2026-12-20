// A large build first compiles the compiler with AOT, and leaves the work to that. Nothing of it is kept.
// Otherwise each thread would interpret, profile and optimize a copy of its own, which doubles the CPU time.

import { serialize } from "bun:jsc";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import type { Bundled, compile, CompileOptions } from "./compile";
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
/** A directory that a fuzzer has filled in that way, for all of its builds in parts. */
const GIVEN_COMPILER = process.env.BUN_STATIC_COMPILER;
/** A smaller program is done before that pays. */
const HANDS_OVER_FROM = GIVEN_COMPILER ? 0 : 1.5e6;
/** With --no-bundle, which needs room next to the output for that. */
const BOOTSTRAPS_FROM = 4e6;

/** What this thread can do meanwhile. */
async function prepare(
  entry: string,
  directory: string,
  options: CompileOptions,
  bundled?: Bundled,
): Promise<CompileOptions["prepared"]> {
  const { systemLibrary } = await import("./system");
  const text = bundled?.flat ?? readFileSync(entry, "utf8");
  const system = systemLibrary(text, options);
  if (!bundled) return { cuts: cutsOf(text), system };
  writeFileSync(join(directory, "bundle"), serialize(await bundled.pack(), { binaryType: "nodebuffer" }));
  const { forkedBy } = await import("./forks");
  return { forked: await forkedBy(realpathSync(entry), bundled.bundle), system };
}

/** Another process would open something else by such a name. */
const OWN_DESCRIPTOR = /^\/(dev\/(fd|std)|proc\/)/;

export async function compileFastest(entry: string, options: CompileOptions): ReturnType<typeof compile> {
  const isAllowed = !options.without?.includes("bootstrap");
  if (isAllowed && options.noBundle && (GIVEN_COMPILER || statSync(entry).size >= BOOTSTRAPS_FROM)) {
    // A temporary directory may refuse to run anything.
    mkdirSync(dirname(options.outfile), { recursive: true });
    return resultOf(await bootstrap(mkdtempSync(`${resolve(options.outfile)}.`), entry, options));
  }
  const handsOver = isAllowed && ![entry, ...Object.values(options)].flat().some(value => OWN_DESCRIPTOR.test(value));
  const compiler = await import("./compile");
  try {
    return await compiler.compile(entry, { ...options, stopsFrom: handsOver ? HANDS_OVER_FROM : undefined });
  } catch (thrown) {
    if (!(thrown instanceof compiler.Bundled)) throw thrown;
    return handOver(entry, { ...options, rules: thrown.rules }, thrown);
  }
}
function resultOf({ error, ...report }: any) {
  if (error) throw new Error(error);
  return report;
}

/** Next to the output, the compiler's files could be taken for assets or modules of the program. */
async function handOver(entry: string, options: CompileOptions, bundled: Bundled) {
  let report;
  try {
    if (options.assets?.some(path => join(realpathSync(tmpdir()), "/").startsWith(join(realpathSync(path), "/"))))
      throw new Error("the temporary directory is an asset");
    const directory = mkdtempSync(resolve(tmpdir(), "bun-static-"));
    // Its input only ends if the command is killed.
    await using _cleaner = Bun.spawn(["/bin/sh", "-c", 'read line; rm -rf "$0"', directory], {
      stdio: ["pipe", "ignore", "ignore"],
      detached: true,
    });
    report = await bootstrap(directory, entry, options, bundled);
    if (/ENOSPC|EDQUOT|No space|has crashed/.test(report.error)) throw new Error(report.error);
  } catch (error) {
    if (GIVEN_COMPILER) throw error;
    // The directory may lack the room, or refuse to run anything.
    progress(`does without the compiled compiler: ${error}`);
    return bundled.compile(entry, options);
  }
  return resultOf(report);
}

/** Returns what parts/main.ts reports, and removes the directory. */
async function bootstrap(executables: string, entry: string, options: CompileOptions, bundled?: Bundled) {
  try {
    const building = GIVEN_COMPILER ? [] : await startCompilerIn(executables);
    for (const name of GIVEN_COMPILER ? ["main", "prelude"] : [])
      symlinkSync(resolve(GIVEN_COMPILER!, name), join(executables, name));
    const preparing = prepare(entry, executables, options, bundled);
    const [prepared] = await Promise.all([preparing, ...building]).finally(() => Promise.allSettled(building));
    progress("compiled the compiler");
    writeFileSync(join(executables, "order"), JSON.stringify([entry, { ...options, prepared }]));
    await using proc = Bun.spawn([join(executables, "main")], {
      env: { ...TUNING, ...process.env, BUN_STATIC_HOME: JSON.stringify({ ...HOME, executables }) },
      stdio: ["pipe", "inherit", "inherit"],
    });
    if (await proc.exited) throw new ToolFailure("the compiler has crashed");
    return JSON.parse(readFileSync(join(executables, "report"), "utf8"));
  } finally {
    rmSync(executables, { recursive: true, force: true });
  }
}
