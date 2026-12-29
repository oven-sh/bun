import { expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

async function run(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
/** Compares the program with Bun. Returns the last number that it prints if it has an argument. */
async function build(source: string, ...flags: string[]) {
  using cwd = tempDir("bun-static-areas", { "main.mjs": "// @bun\n" + source });
  const command = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--no-bundle"];
  command.push("--without", "inference");
  if (flags.includes("--profile")) {
    expect(await run(cwd, ...command, "--sealed", "--record", "profile")).toMatchObject({ exitCode: 0 });
    expect(await run(cwd, "./main")).toMatchObject({ exitCode: 0 });
  }
  expect(await run(cwd, ...command, ...flags)).toMatchObject({ exitCode: 0 });
  expect(await run(cwd, "./main")).toEqual({ ...(await run(cwd, bunExe(), "main.mjs")), exitCode: 0 });
  return +(await run(cwd, "./main", "measure")).stdout.split("\n").at(-2)!;
}
const many = (length: number, text: (n: number) => string, separator = ",") =>
  Array.from({ length }, (_, n) => text(n)).join(separator);
/** Prints the kilobytes that the process has to itself between two addresses. */
const measure = (from: number, to: number) => `
  if (process.argv[2]) {
    const all = readFileSync("/proc/self/smaps", "latin1").matchAll(/^(\\w+)-[^]*?^Anonymous: *(\\d+)/gm);
    console.log([...all].reduce((sum, [, at, size]) => sum + (parseInt(at, 16) >= ${from} && parseInt(at, 16) < ${to}) * size, 0));
  }
  import { readFileSync } from "node:fs";`;
const PROFILED = ["--sealed", "--profile", "profile"];

test.skipIf(!hasTier || isASAN || process.arch !== "x64")("what changes in the image shares its pages", async () => {
  const source =
    `console.log([${many(4000, n => "f" + n)}].length);` +
    many(4000, n => `function f${n}() { return ${n}; } ${n % 40 ? "" : `f${n}.prototype.n = ${n};`}`, "\n") +
    measure(0x30000000, 0x37000000);
  const [together, apart] = await Promise.all([build(source), build(source, "--without", "inference,areas")]);
  expect(apart - together).toBeGreaterThan(150);
});

test.skipIf(!hasTier || isASAN)("a sum of constant strings takes no room in the heap", async () => {
  const sum = (n: number) =>
    many(10, line => `"This is line ${line} of the text number ${n}, ${"and so on ".repeat(5)}"`, " + ");
  const source =
    `const texts = [${many(2000, sum)}, "${"long ".repeat(20)}" + \`and\` + "\\ud83d" + "\\ude00", 1 + 2 + ${sum(0)}, ${sum(0)} + 1 + 2];
    console.log(texts.filter(text => /9, a/.test(text)).length, texts.slice(-4).join());` +
    measure(0x5d800000, 0xfe000000);
  const [joined, added] = await Promise.all([build(source), build(source, "--without", "inference,sums")]);
  // They have 1.7 MB.
  expect(added - joined).toBeGreaterThan(1024);
});

test.skipIf(!hasTier)("a literal of constants that a run makes dies, and so does what it has been given", async () => {
  const literal = `{ ${many(200, n => `k${n}: "${n}"`)} }`;
  const source = `
    const [refs, map] = [[], new WeakMap()];
    function watch(o) { return refs.push(new WeakRef(o)), o; }
    function attach(key) { map.set(key, watch({})); }
    function give(o) { o.child = watch({}); }
    if (process.argv.length) watch(${literal}), attach(${literal}), give(${literal});
    setImmediate(async () => {
      const alive = () => refs.filter(ref => ref.deref()).length;
      for (let n = 0; n < 20 && alive(); n++) (await new Promise(setImmediate), Bun.gc(true));
      console.log(alive());
    });`;
  expect(await build(source, ...PROFILED)).toBe(0);
});
