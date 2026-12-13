import { afterAll, beforeAll, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { isHardened } from "../../../aot/hardened";
import { generate } from "./module-graphs-generator.mjs";

const isSlow = isDebug || isASAN;
const graphs = Object.entries({
  "commonjs require": [13, 24],
  "commonjs require late": [12],
  "commonjs require untaken late": [54, 9, 20],
  "commonjs require packages late": [5, 6, 7],
  "commonjs require awaits throws packages late": [10, 11],
  "commonjs require throws": [29],
  "commonjs require throws late": [28, 3452],
  "commonjs require awaits cycles": [8, 14, 22],
  "commonjs require awaits cycles throws": [39, 45],
  "commonjs require awaits cycles throws late": [18, 3421],
  "require awaits cycles throws dynamic": [4, 37, 43],
  "awaits": [1, 2, 3],
}).flatMap(([features, seeds]) => seeds.slice(isSlow ? -1 : 0).map(seed => ({ seed, features: features.split(" ") })));
const seedsOfRequests = isSlow ? ["1"] : ["1", "2", "3", "4", "5", "6", "7", "8"];

let dir: ReturnType<typeof tempDir>;
const executable = (name: string) => join(String(dir), isWindows ? `${name}.exe` : name);
const builds = {
  "compiled": ["main.mjs"],
  "during-startup": ["startup.mjs", "--aot-testing=CheckSharingAtRunTime"],
  // A hardened build loads no code from disk.
  ...(isHardened
    ? { "with-packages-compiled-in": ["packages.mjs"] }
    : { "with-packages-from-disk": ["packages.mjs", "--aot-allow-code-from-disk", "--external", "package/*"] }),
  "after-failures": ["failures.mjs", ...(isHardened ? [] : ["--aot-allow-code-from-disk", "--external", "package/*"])],
};

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd: String(dir), env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

beforeAll(async () => {
  const withPackages = graphs.filter(({ features }) => features.includes("packages"));
  const withStartup = generate([...graphs, { seed: 7028, features: ["commonjs", "require", "untaken", "startup"] }]);
  const features = "require cycles hoisted backthrows retries packages late".split(" ");
  const withFailures = generate([271, 85, 160, 17, 216].slice(isSlow ? -1 : 0).map(seed => ({ seed, features })));
  dir = tempDir("threads-module-graphs", {
    ...withFailures,
    ...withStartup,
    ...generate(graphs),
    "failures.mjs": withFailures["main.mjs"],
    "startup.mjs": withStartup["main.mjs"],
    "packages.mjs": generate(withPackages)["main.mjs"],
  });
  for (const [name, flags] of Object.entries(builds))
    expect(await run(bunExe(), "compile", ...flags, "--outfile", executable(name))).toMatchObject({
      exitCode: 0,
    });
}, 120_000);

afterAll(() => dir[Symbol.dispose]());

// One at a time, so that the four threads of each run get a processor.
test.each(seedsOfRequests)("threads load random graphs at once, from source: %s", async seed => {
  expect(await run(bunExe(), "--useJSThreads", "main.mjs", seed)).toEqual({ stdout: "end", stderr: "", exitCode: 0 });
});

for (const name in builds)
  test.each(seedsOfRequests)(`threads load random graphs at once, ${name}: %s`, async seed => {
    expect(await run(executable(name), seed)).toEqual({ stdout: "end", stderr: "", exitCode: 0 });
  });
