// A build leaves its work to a copy of the compiler that AOT has compiled: that of dist.ts, or else one that it makes for itself.
// Otherwise each thread would interpret, profile and optimize a copy of its own, which doubles the CPU time.

import { serialize } from "bun:jsc";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import type { Bundled, compile, CompileOptions } from "./compile";
import { builtDist } from "./dist";
import { commandFor, HOME, ownFile } from "./home";
import { textOfLoader } from "./parts/regexp";
import { cutsOf } from "./skim";
import { progress, runBun, startCleaner, ToolFailure } from "./tools";

const TUNING = {
  // Each of the many heaps would otherwise triple between collections, or double on a smaller machine.
  BUN_JSC_heapGrowthMaxIncrease: "0.5",
  BUN_JSC_smallHeapGrowthFactor: "1.5",
  // A helper collects between two items. A collection in the middle of one would make its garbage old.
  BUN_JSC_largeHeapSize: "32000000",
};

/** AOT would take a file that it has compiled for its own if a program imported that too. Returns the copy of this package. */
async function copySources(entries: string[], root: string) {
  const entrypoints = entries.map(path => ownFile("..", path));
  const { metafile } = await Bun.build({ entrypoints, target: "bun", external: ["acorn"], metafile: true });
  const copy = join(root, "packages/bun-static");
  const add = (name: string, path: string) => Bun.write(join(copy, name), readFileSync(path));
  await add("node_modules/acorn/index.js", Bun.resolveSync("acorn", HOME.sources));
  for (const path in metafile!.inputs) {
    // What is outside this package is in Bun's own sources, to which a symbolic link may have led.
    await add(relative(ownFile(".."), path).replace(/^\.\..*\/src\//, "../../src/"), path);
  }
  return copy;
}
/**
 * Makes one program for all of those entries, in the file "compiler". Its first argument says which of them runs.
 * What it returns does not need this thread.
 */
export async function startCompilerIn(directory: string, ...more: string[]) {
  const entries = ["src/parts/main.ts", "src/parts/prelude-main.ts", ...more];
  const root = resolve(directory, "sources");
  const copy = await copySources([...entries, "src/parts/worker.ts"], root);
  const write = (name: string, text: string) => writeFileSync(join(copy, name), text);
  const cases = entries.map(path => `case "${basename(path, ".ts")}": await import("./${path}"); break;`);
  write("compiler.ts", `switch (process.argv.splice(2, 1)[0]) { ${cases.join(" ")} }`);
  // Code from a string would only be interpreted.
  write("src/parts/regexp.ts", `// @ts-nocheck\nexport const loader = () => ${textOfLoader()}, textOfLoader = 0;`);
  // The types make it a tenth faster. Those of Bun need not be installed.
  const compilerOptions = { strict: true, noCheck: true, target: "esnext", lib: ["esnext"], module: "preserve" };
  write("tsconfig.json", JSON.stringify({ compilerOptions: { ...compilerOptions, types: [] } }));
  writeFileSync(join(root, "package.json"), "{}");
  const flags = ["--no-script", "--env=disable", "--no-compile-runtime", "--aot-allow-code-from-disk"];
  // Names resolve as in the command. That has read the other two files already.
  flags.push("--compile-autoload-tsconfig", "--compile-autoload-package-json");
  flags.push("--no-compile-autoload-dotenv", "--no-compile-autoload-bunfig");
  const building = runBun(
    ["compile", ...flags, "compiler.ts", "--outfile", resolve(directory, "compiler")],
    undefined,
    copy,
  );
  return [building.then(() => rmSync(root, { recursive: true }))];
}
/** A directory that a fuzzer or build.ts has filled in that way, for all builds in parts. */
const GIVEN_COMPILER = process.env.BUN_STATIC_COMPILER || builtDist();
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

/** It could not be read again after a return to plain Bun. */
const isPipe = (path: string) => existsSync(path) && statSync(path).isFIFO();

/** Bun's own settings may change how the program's files are found and transpiled, and a compiled compiler lacks them. */
function hasSettings() {
  const tables = existsSync("bunfig.toml") ? Object.keys(Bun.TOML.parse(readFileSync("bunfig.toml", "utf8"))) : [];
  return [...tables, ...process.execArgv].some(name => !/^(test|install|--smol|--no-install)$/.test(name));
}
/** cli.ts sees to a deeper stack. */
const NEEDS_PLAIN_BUN = /the program needs a JIT|Macros are disabled|Maximum call stack size|Not enough stack space/;
/** Goes on as another command, with the same arguments. */
function become(command: string[], compiler?: string): never {
  const env = { ...TUNING, ...process.env, BUN_STATIC_HOME: JSON.stringify({ ...HOME, compiler }) };
  return process.execve!(command[0], [...command, ...process.argv.slice(2)], env);
}

export async function compileFastest(entry: string, options: CompileOptions): ReturnType<typeof compile> {
  if (HOME.compiler)
    return (await import("./compile")).compile(entry, options).catch(error => {
      const reason = NEEDS_PLAIN_BUN.exec(`${error?.errors ?? error}`);
      if (!reason) throw error;
      progress(`does without the compiled command: ${reason}`);
      become([HOME.bun, ...HOME.execArgv, ownFile("../cli.ts")]);
    });
  const isAllowed = !options.without?.includes("bootstrap");
  const values = [entry, ...Object.values(options)].flat().filter(value => typeof value === "string");
  const handsOver = isAllowed && !values.some(value => OWN_DESCRIPTOR.test(value));
  if (handsOver && builtDist() && !process.env.BUN_STATIC_HOME && !hasSettings() && !values.some(isPipe)) {
    const compiler = join(builtDist(), "compiler");
    progress("starts the compiled command");
    become(commandFor("cli", compiler), compiler);
  }
  if (isAllowed && options.noBundle && (GIVEN_COMPILER || statSync(entry).size >= BOOTSTRAPS_FROM)) {
    // A temporary directory may refuse to run anything.
    mkdirSync(dirname(options.outfile), { recursive: true });
    return resultOf(await bootstrap(mkdtempSync(`${resolve(options.outfile)}.`), entry, options));
  }
  const compiler = await import("./compile");
  try {
    return await compiler.compile(entry, { ...options, stopsFrom: handsOver ? 0 : undefined });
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
    await using _cleaner = startCleaner(directory);
    report = await bootstrap(directory, entry, options, bundled);
    if (/ENOSPC|EDQUOT|No space|has crashed/.test(report.error)) throw new Error(report.error);
  } catch (error) {
    if (process.env.BUN_STATIC_COMPILER) throw error;
    // The directory may lack the room, or refuse to run anything.
    progress(`does without the compiled compiler: ${error}`);
    return bundled.compile(entry, options);
  }
  return resultOf(report);
}

/** Returns what parts/main.ts reports, and removes the directory. */
async function bootstrap(temporary: string, entry: string, options: CompileOptions, bundled?: Bundled) {
  let stock: Bun.Subprocess | undefined;
  try {
    const building = GIVEN_COMPILER ? [] : await startCompilerIn(temporary);
    const preparing = prepare(entry, temporary, options, bundled).then(async prepared => {
      if (GIVEN_COMPILER || !bundled) return prepared;
      const { compileStockAhead, mayUseStock } = await import("./parts/stock");
      if (mayUseStock(options)) stock = compileStockAhead(temporary, bundled.flat, prepared!.system!);
      return prepared;
    });
    const [prepared] = await Promise.all([preparing, ...building]).finally(() => Promise.allSettled(building));
    progress("compiled the compiler");
    writeFileSync(join(temporary, "order"), JSON.stringify([entry, { ...options, prepared }]));
    const compiler = resolve(GIVEN_COMPILER || temporary, "compiler");
    await using proc = Bun.spawn(commandFor("main", compiler), {
      env: { ...TUNING, ...process.env, BUN_STATIC_HOME: JSON.stringify({ ...HOME, compiler, temporary }) },
      stdio: ["pipe", "inherit", "inherit"],
    });
    if (await proc.exited) throw new ToolFailure("the compiler has crashed");
    return JSON.parse(readFileSync(join(temporary, "report"), "utf8"));
  } finally {
    stock?.kill("SIGKILL");
    await stock?.exited;
    rmSync(temporary, { recursive: true, force: true });
  }
}
