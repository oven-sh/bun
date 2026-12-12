
import { availableParallelism } from "node:os";
import { resolve } from "node:path";
import { buildWithNodeGyp, isBuilt, tryBuildFast, warmNodeGyp } from "./harness";

const dirs = [...new Set(process.argv.slice(2).map(dir => resolve(dir)))];
if (dirs.length === 0) {
  console.error("prebuild: no addon directories given, nothing to do");
  process.exit(0);
}

const started = performance.now();
const pending = (await Promise.all(dirs.map(async dir => ((await isBuilt(dir)) ? null : dir)))).filter(
  (dir): dir is string => dir !== null,
);
console.log(`prebuild: ${pending.length}/${dirs.length} addon(s) to build`);

let built = 0;
const failed: string[] = [];

let warmed: Promise<void> | undefined;
let withNodeGyp = 0;

async function buildOne(dir: string) {
  try {
    if (!(await tryBuildFast(dir))) {
      withNodeGyp++;
      await (warmed ??= warmNodeGyp());
      await buildWithNodeGyp(dir);
    }
    built++;
  } catch (error) {
    failed.push(dir);
    console.error(`prebuild: ${dir} failed:`, error);
  }
}

// A node-gyp that finds the header cache half filled installs over it, so one addon goes first.
const [first, ...others] = pending;
if (first) await buildOne(first);
const rest = others.values();
await Promise.all(
  Array.from({ length: Math.max(2, Math.min(8, availableParallelism())) }, async () => {
    for (const dir of rest) await buildOne(dir);
  }),
);

const seconds = ((performance.now() - started) / 1000).toFixed(1);
console.log(
  `prebuild: ${built} built, ${withNodeGyp} given to node-gyp, ${dirs.length - pending.length} already built, ${failed.length} left to their tests, in ${seconds}s`,
);
