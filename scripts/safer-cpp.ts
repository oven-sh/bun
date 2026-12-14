// Runs WebKit's Safer C++ checkers over Bun's C++ and compares the number of findings per file and
// checker with safer-cpp-baseline.json. See "safer-cpp.yml" in .github/workflows/CLAUDE.md.
//
//   bun run cpp:safer              fail if a count differs from the baseline
//   bun run cpp:safer --list       also print every finding
//   bun run cpp:safer --baseline   rewrite the baseline

import { availableParallelism } from "node:os";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

const CHECKERS = [
  "alpha.webkit.UncountedCallArgsChecker",
  "alpha.webkit.UncountedLocalVarsChecker",
  "webkit.NoUncountedMemberChecker",
  "webkit.RefCntblBaseVirtualDtor",
  "webkit.UncountedLambdaCapturesChecker",
];
// Not codegen/: bindgen lends each string to Rust as a raw StringImpl*, which the author of a .bind.ts cannot change.
const OWN_SOURCE = /^(src|packages|build\/debug\/unified)\//;

type Unit = { directory: string; file: string; arguments: string[]; output?: string };

const { values: options } = parseArgs({ options: { baseline: { type: "boolean" }, list: { type: "boolean" } } });
if (process.platform === "win32") throw new Error("This script does not support clang-cl.");
const hasBaseline = process.platform === "linux" && process.arch === "x64";
if (options.baseline && !hasBaseline) throw new Error("The baseline is that of Linux x64. Edit the counts by hand.");

const root = resolve(import.meta.dir, "..");
const buildDir = join(root, "build/debug");
const baselineFile = Bun.file(join(import.meta.dir, "safer-cpp-baseline.json"));
const commands: Unit[] = await Bun.file(join(buildDir, "compile_commands.json")).json();

// Entries without an output are for clangd: those sources may compile only inside their unified bundle.
const units = commands.filter(u => u.output && u.file.endsWith(".cpp") && OWN_SOURCE.test(relative(root, u.file)));
const unitWithPch = units.find(u => u.arguments.includes("-include-pch"));
if (!unitWithPch) throw new Error("compile_commands.json has none of Bun's C++ sources");

const stop = new AbortController();

async function clang(unit: Unit, args: string[]) {
  const end = unit.arguments.findIndex(a => a === "-include-pch" || a === "-c");
  const compile = unit.arguments.slice(0, end).map(a => a.replaceAll('\\"', '"'));
  // libstdc++ 15 and later assert at -O0. To the checkers, std::atomic::load() is then a call that can free anything.
  compile.push("-D_GLIBCXX_NO_ASSERTIONS");
  const proc = Bun.spawn({
    cmd: [...compile, "-fdiagnostics-color=never", "-fno-caret-diagnostics", ...args],
    cwd: unit.directory,
    stdout: "ignore",
    stderr: "pipe",
    signal: stop.signal,
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  if (exitCode !== 0) {
    console.error(`clang failed on ${args.at(-1)}:\n${stderr}`);
    stop.abort();
    process.exit(2);
  }
  return stderr;
}

// Not the build's PCH: that one makes Bun's headers system headers, which the checkers skip.
const pch = join(buildDir, "safer-cpp.pch");
await clang(unitWithPch, [
  "-w",
  "-Xclang",
  "-setup-static-analyzer",
  "-fpch-instantiate-templates",
  "-o",
  pch,
  "-x",
  "c++-header",
  join(root, "src/jsc/bindings/root-pch.h"),
]);

// "<file> <checker>" -> location -> message. By location, so that a header or a template counts once.
const findings = new Map<string, Map<string, string>>();

async function analyze(unit: Unit) {
  const stderr = await clang(unit, [
    ...(unit.arguments.includes("-include-pch") ? ["-include-pch", pch] : []),
    "--analyze",
    "--analyzer-no-default-checks",
    "--analyzer-output",
    "text",
    "-Xclang",
    `-analyzer-checker=${CHECKERS.join(",")}`,
    unit.file,
  ]);
  for (const [, path, position, message, checker] of stderr.matchAll(/^(.+?):(\d+:\d+): warning: (.*) \[(\S+)\]$/gm)) {
    const file = relative(root, resolve(unit.directory, path));
    if (!OWN_SOURCE.test(file) || !CHECKERS.includes(checker)) continue;
    const key = `${file} ${checker}`;
    findings.set(key, (findings.get(key) ?? new Map()).set(`${file}:${position}`, `${message} [${checker}]`));
  }
}

function print(key: string) {
  for (const [location, message] of findings.get(key) ?? []) console.log(`${location}: ${message}`);
}

const queue = units.values();
await Promise.all(
  Array.from({ length: availableParallelism() }, async () => {
    for (const unit of queue) await analyze(unit);
  }),
);

const counts = Object.fromEntries([...findings.keys()].sort().map(key => [key, findings.get(key)!.size]));
if (options.list || !hasBaseline) Object.keys(counts).forEach(print);

if (options.baseline) {
  await baselineFile.write(JSON.stringify(counts, null, 2) + "\n");
} else if (hasBaseline) {
  const baseline: Record<string, number> = await baselineFile.json();
  for (const key of Object.keys({ ...baseline, ...counts })) {
    const [allowed, found] = [baseline[key] ?? 0, counts[key] ?? 0];
    if (found === allowed) continue;
    process.exitCode = 1;
    if (found > allowed) {
      console.log(`NEW ${key}: ${allowed} -> ${found}. The new ones are among:`);
      print(key);
    } else {
      console.log(`FIXED ${key}: ${allowed} -> ${found}. Lower the count in scripts/safer-cpp-baseline.json.`);
    }
  }
}
console.log(`${Object.values(counts).reduce((a, b) => a + b, 0)} findings in ${units.length} translation units`);
