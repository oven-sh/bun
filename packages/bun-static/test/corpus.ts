// Differential test against Bun on the programs of test/aot/parallel, with memory checking on.
// [FLAGS="--without closed"] bun test/corpus.ts <results.json> <even | odd | program...>

import { mkdtempSync, rmSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = join(import.meta.dir, "../../../test/aot/parallel");
const PROGRAMS = ["*/*.{ts,mjs,js,cjs}", "*/*/main.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"];
const [output, ...selection] = process.argv.slice(2);
const half = ["even", "odd"].indexOf(selection[0]);
const files =
  half < 0
    ? selection
    : PROGRAMS.flatMap(pattern => [...new Bun.Glob(pattern).scanSync(root)])
        .filter(f => Bun.hash.crc32(f) % 2 === half)
        .sort();
const flags = process.env.FLAGS?.split(" ") ?? [];
const open = new Set<string>();
const directory = mkdtempSync(join(tmpdir(), "bun-static-corpus-"));

async function run(...cmd: string[]) {
  const proc = Bun.spawn({ cmd, cwd: directory, stderr: "pipe", timeout: 120_000, killSignal: "SIGKILL" });
  const [stdout, stderr, code] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, code, timedOut: proc.signalCode === "SIGKILL" };
}

async function verdict(file: string, exe: string): Promise<[string, string?]> {
  const path = resolve(root, file);
  const build = await run(process.execPath, join(import.meta.dir, "../cli.ts"), path, "-o", exe, "--check", ...flags);
  if (/^some objects are dynamic|compiled in parts/.test(build.stdout)) open.add(file);
  if (build.timedOut) return ["build timed out"];
  if (build.code)
    return [build.stderr.startsWith("error: unsupported") ? "refused" : "compiler failed", build.stderr.slice(0, 1500)];
  const [actual, expected] = await Promise.all([run("env", "BUN_STATIC_STATS=1", exe), run(process.execPath, path)]);
  if (actual.timedOut) return ["run timed out"];
  const fatal = /^fatal: .*/m.exec(actual.stderr)?.[0];
  if (fatal || actual.code > 128)
    return [/unsupported|out of memory/.test(fatal ?? "") ? "aborted" : "memory error", fatal ?? `${actual.code}`];
  if (actual.stdout === expected.stdout && actual.code === expected.code)
    return [actual.stderr.includes("starting the engine") ? "same, with the engine" : "same"];
  // An executable differs from `bun run` in some ways on purpose.
  if (!(await run(process.execPath, "compile", path, "--outfile", exe)).code) {
    const compiled = await run(exe);
    if (actual.stdout === compiled.stdout && actual.code === compiled.code) return ["same as AOT"];
  }
  let at = 0;
  while (at < expected.stdout.length && actual.stdout[at] === expected.stdout[at]) at++;
  const around = (text: string) => text.slice(Math.max(at - 30, 0), at + 60);
  return [
    "different",
    JSON.stringify([
      around(expected.stdout),
      around(actual.stdout),
      /^\w*[eE]rror.*/m.exec(actual.stderr)?.[0].slice(0, 160),
    ]),
  ];
}

const results: { file: string; outcome: string; detail?: string; open: boolean }[] = [];
const pending = files.values();
await Promise.all(
  Array.from({ length: availableParallelism() }, async (_, worker) => {
    for (const file of pending) {
      const [outcome, detail] = await verdict(file, join(directory, `program${worker}`));
      results.push({ file, outcome, detail, open: open.has(file) });
    }
  }),
);
rmSync(directory, { recursive: true });
await Bun.write(output, JSON.stringify(results));
for (const [outcome, list] of Map.groupBy(results, r => r.outcome))
  console.log(list.length, outcome, `(${list.filter(r => r.open).length} open)`);
if (results.some(r => r.outcome === "memory error")) process.exitCode = 1;
