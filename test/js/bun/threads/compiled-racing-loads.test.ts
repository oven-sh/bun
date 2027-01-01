import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { generate, generateLoops, generateSums, generateUses } from "./compiled-racing-loads-generator";
import { runInterpreted } from "./schedules";

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

let dir: ReturnType<typeof tempDir>;
let executable: string;

beforeAll(async () => {
  dir = tempDir("threads-compiled-racing-loads", {});
  executable = join(String(dir), isWindows ? "program.exe" : "program");
  const fixture = join(import.meta.dir, "compiled-racing-loads-fixture.js");
  expect(await run(bunExe(), "compile", fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
}, 120_000);

afterAll(() => dir[Symbol.dispose]());

async function expectToPass(name: string) {
  expect(await run(executable, name)).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
}

test.each(["testIsRepeated", "testIsRepeatedBehindLoad", "testIsRepeatedBehindCall"])("%s", expectToPass);
test("loadIsUsedBehindNextLoad", () => expectToPass("loadIsUsedBehindNextLoad"));

describe.each([
  ["reads", 1, generate],
  ["reads", 2, generate],
  ["loops", 1, generateLoops],
  ["loops", 2, generateLoops],
])("generated %s, seed %d", (kind, seed, write) => {
  let program: string;

  beforeAll(async () => {
    const source = join(String(dir), `${kind}-${seed}.ts`);
    program = join(String(dir), `${kind}-${seed}${isWindows ? ".exe" : ""}`);
    await Bun.write(source, write(seed, 200));
    expect(await run(bunExe(), "compile", source, "--outfile", program)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  test("no older value follows a newer one", async () => {
    expect(await run(program)).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
  });
});

test.each([
  ["uses", 300, generateUses],
  ["sums", 100, generateSums],
])(
  "generated %s of reads that may be of one place are right",
  async (kind, count, write) => {
    const source = join(String(dir), `${kind}.ts`);
    const program = join(String(dir), isWindows ? `${kind}.exe` : kind);
    await Bun.write(source, write(1, count));
    expect(await run(bunExe(), "compile", source, "--outfile", program)).toMatchObject({ exitCode: 0 });
    const { stdout } = await runInterpreted(source);
    expect(stdout.split("\n")).toHaveLength(count + 1);
    expect(await run(program)).toEqual({ stdout, stderr: "", exitCode: 0 });
  },
  120_000,
);

test("a product of matrices that have rows in common is right", async () => {
  const fixture = join(import.meta.dir, "compiled-racing-loads-products-fixture.ts");
  const program = join(String(dir), isWindows ? "products.exe" : "products");
  expect(await run(bunExe(), "compile", fixture, "--outfile", program)).toMatchObject({ exitCode: 0 });
  expect(await run(program)).toEqual({ stdout: "0 wrong\n", stderr: "", exitCode: 0 });
}, 120_000);
