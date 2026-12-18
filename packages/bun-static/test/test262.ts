// Runs an eighth of test262 at run time under --check. A test may be unsupported, but must not fail where Bun passes.
// TEST262=<checkout> bun test/test262.ts <results.json> <shard from 0 to 7 | test>...

import { mkdtempSync, rmSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";

const root = process.env.TEST262;
/** Runs the tests that need sloppy mode instead. */
const isSloppy = !!process.env.SLOPPY;
const [output, ...selection] = process.argv.slice(2);
if (!root || !selection.length)
  throw new Error("usage: TEST262=<checkout> bun test/test262.ts <results.json> <shard | test>...");
const files = [...new Bun.Glob("{built-ins,language}/**/*.js").scanSync(join(root, "test"))]
  .filter(f => !/Temporal|_FIXTURE|property-escapes|dynamic-import/.test(f))
  .filter(f => selection.includes(f) || selection.includes(`${Bun.hash.crc32(f) % 8}`))
  .sort();
const directory = mkdtempSync(join(tmpdir(), "bun-static-test262-"));

async function run(...cmd: string[]) {
  const proc = Bun.spawn({ cmd, stderr: "pipe", timeout: 120_000, killSignal: "SIGKILL" });
  const [stdout, stderr, code] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, code, timedOut: proc.signalCode === "SIGKILL" };
}

async function verdict(file: string, exe: string): Promise<[string, string?]> {
  const source = await Bun.file(join(root!, "test", file)).text();
  const list = (name: string) =>
    new RegExp(`^\\s*${name}: *\\[(.*)\\]`, "m").exec(source)?.[1].match(/[\w./-]+/g) ?? [];
  const flags: string[] = list("flags");
  if (/^negative:|\$262/m.test(source) || flags.some(flag => /raw|module/.test(flag))) return ["skipped"];
  if (flags.includes("noStrict") !== isSloppy) return ["skipped"];
  const entry = isSloppy ? `${exe}.cjs` : `${exe}.mjs`;
  const harness = await Promise.all(
    ["assert.js", "sta.js", ...list("includes")].map(f => Bun.file(join(root!, "harness", f)).text()),
  );
  // The first output ends the build-time part, which would otherwise run the test in JavaScriptCore.
  await Bun.write(
    entry,
    `${harness.join("\n")}
    Object.setPrototypeOf(Test262Error.prototype, Error.prototype);
    function $DONE(error) { console.log(error ? "failed: " + error.message : "done"); }
    console.log("start");\n${source}\n;${flags.includes("async") ? "" : "$DONE();"}${isSloppy ? "" : "export {};"}`,
  );
  const passes = (result: { code: number; stdout: string }) => !result.code && result.stdout === "start\ndone\n";
  if (!passes(await run(process.execPath, entry))) return ["skipped"];
  const build = await run(
    process.execPath,
    join(import.meta.dir, "../cli.ts"),
    entry,
    "-o",
    exe,
    "--check",
    ...(process.env.FLAGS?.split(" ") ?? []),
  );
  const actual = build.code ? build : await run(exe);
  const detail = (actual.stdout.replace("start\n", "") + actual.stderr).slice(0, 1200);
  if (actual.timedOut) return ["timed out"];
  if (/^(error|fatal): (unsupported|out of memory)/.test(actual.stderr)) return ["unsupported", detail];
  if (build.code) return ["compiler failed", detail];
  return passes(actual) ? ["passed"] : [actual.code > 1 ? "memory error" : "wrong", detail];
}

const results: { file: string; outcome: string; detail?: string }[] = [];
const pending = files.values();
await Promise.all(
  Array.from({ length: availableParallelism() }, async (_, worker) => {
    for (const file of pending) {
      const [outcome, detail] = await verdict(file, join(directory, `program${worker}`));
      results.push({ file, outcome, detail });
    }
  }),
);
rmSync(directory, { recursive: true });
await Bun.write(output, JSON.stringify(results));
for (const [outcome, list] of Map.groupBy(results, r => r.outcome)) console.log(list.length, outcome);
if (results.some(r => r.outcome === "memory error")) process.exitCode = 1;
