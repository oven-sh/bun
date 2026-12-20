
import { availableParallelism } from "node:os";
import { join, resolve } from "node:path";
import { isCI, isWindows } from "../../harness";
import { buildWithNodeGyp, isBuilt, linkWindowsImageCache, tryBuildFast, warmNodeGyp } from "./harness";

const dirs = [...new Set(process.argv.slice(2).map(dir => resolve(dir)))];
if (dirs.length === 0) {
  console.error("prebuild: no addon directories given, nothing to do");
  process.exit(0);
}

const started = performance.now();
if (isWindows && isCI) {
  try {
    linkWindowsImageCache(process.env.LOCALAPPDATA!);
  } catch (error) {
    console.error("prebuild: node-gyp will download its headers:", error);
  }
}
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

// On a new Windows machine the first run of node-gyp takes 25 s longer, most of it in MSBuild. That would count
// against the limit of the next test that needs one.
async function runNodeGypOnce() {
  const dir = join(import.meta.dir, ".prebuild");
  try {
    await Bun.write(join(dir, "empty.cc"), "#include <node.h>\n#include <uv.h>\n");
    await Bun.write(join(dir, "binding.gyp"), `{ "targets": [{ "target_name": "empty", "sources": ["empty.cc"] }] }`);
    await (warmed ??= warmNodeGyp());
    await buildWithNodeGyp(dir);
  } catch (error) {
    console.error("prebuild: node-gyp did not run to its end:", error);
  }
}

// A node-gyp that finds the header cache half filled installs over it, so one addon goes first.
const [first, ...others] = pending;
if (first) await buildOne(first);
const once = first && isWindows && isCI && withNodeGyp === 0 ? runNodeGypOnce() : undefined;
const rest = others.values();
await Promise.all(
  Array.from({ length: Math.max(2, Math.min(8, availableParallelism())) }, async () => {
    for (const dir of rest) await buildOne(dir);
  }),
);
await once;

const seconds = ((performance.now() - started) / 1000).toFixed(1);
console.log(
  `prebuild: ${built} built, ${withNodeGyp} given to node-gyp, ${dirs.length - pending.length} already built, ${failed.length} left to their tests, in ${seconds}s`,
);
