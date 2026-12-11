import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { generateRaces, kindNames } from "./race-generator.mjs";

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

async function compileAndRun(text: string, ...args: string[]) {
  using dir = tempDir("threads-compiled-races", { "races.js": text });
  const executable = join(String(dir), isWindows ? "races.exe" : "races");
  const source = join(String(dir), "races.js");
  expect(await run(bunExe(), "compile", source, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  return await run(executable, ...args);
}

test("random operations race", async () => {
  const seeds = Array.from({ length: 24 }, (_, index) => index + 1);
  const { stderr, exitCode } = await compileAndRun(generateRaces(kindNames, seeds), "500");
  const lastRound = stderr.slice(stderr.lastIndexOf("seed "));
  expect(lastRound).toMatch(/^seed 24,.*(\n {4}.*)+\n$/);
  expect(exitCode).toBe(0);
}, 120_000);

test("threads read the stacks of errors that another has made", async () => {
  const result = await compileAndRun(String.raw`
    const inner = [n => new Error("a" + n), n => [n].map(m => new TypeError("b" + m))[0], n => new AggregateError([n])];
    function first(n) { return (m => new Error("c" + m))(n + 1); }
    function second(n) { return [n].map(m => (k => new RangeError("d" + k))(m))[0]; }
    const makers = [...inner, first, second];
    const framesOf = error => error.stack.split("\n").slice(1).join("\n");
    const make = n => makers[n % 5](n);
    const fill = () => Array.from({ length: 5000 }, (_, n) => make(n));
    const batches = [0, 1, 2, 3, 4].map(fill);
    const expected = batches.pop().slice(0, 5).map(framesOf);
    const countWrong = batch => batch.filter((error, n) => framesOf(error) !== expected[n % 5]).length;
    console.log(batches.map(batch => new Thread(countWrong, batch)).map(thread => thread.join()).join());
  `);
  expect(result).toEqual({ stdout: "0,0,0,0\n", stderr: "", exitCode: 0 });
}, 120_000);
