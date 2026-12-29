// Runs the tests as CI does: each file in a process of its own.
// bun test/run.ts [--shard 1/4] [static system ...]

import { readdirSync, statfsSync } from "node:fs";
import { availableParallelism, freemem, tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import * as ci from "../../../scripts/buildkite.ts";
import { hasTier } from "./tier";

const { values, positionals } = parseArgs({
  options: { shard: { type: "string", default: "1/1" } },
  allowPositionals: true,
});
const [shard, shards] = values.shard.split("/").map(Number);
const all = positionals.length
  ? positionals.map(name => `${name}.test.ts`)
  : readdirSync(import.meta.dir).filter(name => name.endsWith(".test.ts"));
// On 16 processors, four tests at once. The others take under a minute on average.
// prettier-ignore
const MINUTES: Record<string, number> = {
  long: 11, upper: 7, system: 6.5, parts: 6, margins: 6, ropes: 9, choice: 5, checkers: 4.5, "found-memory": 3.5,
  language: 3.5, scarcity: 3.5, solver: 3, changes: 3, "found-growth": 3, static: 3, packages: 3, "found-modules": 2.5,
  modules: 2.5, shortcuts: 2.5, outside: 2.5, "found-system": 2, dropped: 2, forecasts: 2, storage: 2, steps: 2,
  annotations: 2, crowds: 2, ownership: 2, utilities: 2, "harden-ordinary": 2, "found-bridge": 2, serve: 2, dist: 2,
  scenes: 2, "harden-own": 1.5, lasting: 1.5, unforeseen: 1.5, requests: 1.5, "module-objects": 1.5, building: 1.5,
  peaks: 1.5, stale: 1.5, "found-parts": 1.5, rlimits: 1.5, "upper-suites": 1.5, "harden-types": 1.5, relief: 1.5,
  "found-text": 1.5, stepping: 1.5, pages: 1.5, records: 1.5, "harden-native": 1.5, heat: 1.5, tours: 1.5,
  stretches: 9, joint: 2.5, coverage: 2, cells: 2, clients: 2, ration: 2, floor: 1.5,
};
const minutesOf = (file: string) => MINUTES[file.split(".")[0]] ?? 0.6;
// The longest that is left goes to the shard that has the least.
const loads = new Array<number>(shards).fill(0);
const files: string[] = [];
for (const file of all.sort().sort((a, b) => minutesOf(b) - minutesOf(a))) {
  const least = loads.indexOf(Math.min(...loads));
  loads[least] += minutesOf(file);
  if (least === shard - 1) files.push(file);
}
if (!files.length) throw new Error(`there are no tests in shard ${values.shard}`);

// A build has threads of its own, and some tests measure time. A build takes about 2 GB, and a test may have three at once.
const concurrency = Math.ceil(Math.min(availableParallelism() / 2, totalmem() / (8 * 2 ** 30), 20));

/** The output, if it fails. */
async function failureOf(file: string, ...args: string[]) {
  ci.startGroup(file);
  await using child = Bun.spawn({
    cmd: [process.execPath, ...args, `./${file}`],
    cwd: join(import.meta.dir, ".."),
    // With any option, a program starts by another path.
    env: { ...process.env, BUN_OPTIONS: undefined, BUN_ENABLE_CRASH_REPORTING: "0" },
    stdio: ["ignore", "inherit", "pipe"],
  });
  let output = "";
  for await (const text of child.stderr.pipeThrough(new TextDecoderStream())) {
    process.stderr.write(text);
    output += text;
  }
  return (await child.exited) ? ci.stripAnsi(output).replace(/^(\(pass\)|✓) .*\n/gm, "") : undefined;
}

function report(file: string, output: string) {
  const path = `packages/bun-static/${file}`;
  // The comment on a pull request only has this line. The error of a test comes before its name.
  const test = /^(?:\(fail\)|✗) (.*)/m.exec(output);
  const error = /^(?:error|panic.*?|\w*Error)(: .{1,300})/m.exec(output.slice(0, test?.index));
  const last = [...output.matchAll(/^error: (.{1,200})/gm)].at(-1);
  // Only a number, since the comment is public and a text may come from the environment.
  const received = error && /^Received: [-\d.]+$/m.exec(output.slice(error.index, test?.index));
  const reason = (error?.[1] ?? "") + (received ? ` ${received[0]}` : "");
  const first = ci.escapeHtml(!test && last ? last[1] : (test?.[1] ?? "failed") + reason);
  ci.reportAnnotationToBuildkite({
    label: path,
    style: process.env.STATIC_TIER_SOFT_FAIL ? "warning" : "error",
    content: [
      `<details><summary><a href="${ci.getFileUrl(path)}"><code>${path}</code></a> - ${first} on <a href="${ci.getBuildUrl()}">${ci.getBuildLabel()}</a></summary>`,
      "```terminal\n" + ci.escapeCodeBlock(output.slice(-20_000)) + "\n```",
      "</details>\n\n",
    ].join("\n\n"),
  });
}

// A job reports nothing if Buildkite ends it for its time, or if its machine stops answering.
const progress = `progress-${process.env.BUILDKITE_STEP_KEY}-${shard}`;
const lostIn = Number(process.env.BUILDKITE_RETRY_COUNT) && ci.getBuildMetadata(progress);
if (lostIn) report(lostIn, "error: the previous attempt of this job ended in this file");
let running: { file: string; since: number; lacks: Set<string> };
function begin(file: string) {
  running = { file, since: performance.now(), lacks: new Set() };
  if (ci.isBuildkite) Bun.spawnSync(["buildkite-agent", "meta-data", "set", progress, file], { timeout: 30_000 });
}
function reportLack(what: string) {
  const { file, since, lacks } = running;
  if (lacks.has(what)) return;
  lacks.add(what);
  const seconds = Math.round((performance.now() - since) / 1000);
  const left = files.length - files.findIndex(name => `test/${name}` === file) - 1;
  report(file, `error: the job is almost out of ${what}, ${seconds} s into this file, with ${left} more`);
}
function checkRoom() {
  const { bavail, bsize } = statfsSync(tmpdir());
  if (freemem() < totalmem() / 10) reportLack("memory");
  if (bavail * bsize < 2 ** 31) reportLack("disk space");
}
begin("build.ts");
const minutesOfJob = Number(process.env.BUILDKITE_TIMEOUT);
if (minutesOfJob) setTimeout(reportLack, (minutesOfJob - 6) * 60_000 - performance.now(), "time").unref();
if (ci.isBuildkite) setInterval(checkRoom, 250).unref();

// A change of src/js or of WebKit mostly ends here.
const NO_TIER = "error: this Bun has no static tier, so its tests would all be skipped";
const obstacle = hasTier ? await failureOf("build.ts") : (console.error(NO_TIER), NO_TIER);
if (obstacle !== undefined) {
  report("build.ts", obstacle);
  ci.markBuildkiteStepReported();
  process.exit(1);
}

const failed: string[] = [];
for (const file of files) {
  begin(`test/${file}`);
  const output = await failureOf(`test/${file}`, "test", "--timeout=900000", `--max-concurrency=${concurrency}`);
  if (output === undefined) continue;
  failed.push(file);
  report(`test/${file}`, output);
}
ci.markBuildkiteStepReported();
console.log(`${files.length - failed.length} of ${files.length} files pass.`);
for (const file of failed) console.log(`Failed: ${file}`);
process.exitCode = failed.length ? 1 : 0;
