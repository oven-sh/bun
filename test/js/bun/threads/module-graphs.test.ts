import { afterAll, beforeAll, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { generate } from "./module-graphs-generator.mjs";

const isSlow = isDebug || isASAN;
const graphs = Object.entries({
  "commonjs require": [13, 24],
  "commonjs require late": [12],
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
let executable: string;

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd: String(dir), env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

beforeAll(async () => {
  dir = tempDir("threads-module-graphs", generate(graphs));
  executable = join(String(dir), isWindows ? "program.exe" : "program");
  expect(await run(bunExe(), "compile", "main.mjs", "--outfile", executable)).toMatchObject({ exitCode: 0 });
}, 120_000);

afterAll(() => dir[Symbol.dispose]());

// One at a time, so that the four threads of each run get a processor.
test.each(seedsOfRequests)("threads load random graphs at once, from source: %s", async seed => {
  expect(await run(bunExe(), "--useJSThreads", "main.mjs", seed)).toEqual({ stdout: "end", stderr: "", exitCode: 0 });
});

test.each(seedsOfRequests)("threads load random graphs at once, compiled: %s", async seed => {
  expect(await run(executable, seed)).toEqual({ stdout: "end", stderr: "", exitCode: 0 });
});

// All threads share the loader for these, so an import() can go on on another thread, or be a deadlock under join().
test.todo('threads load graphs with the feature "untaken" at once, compiled');
