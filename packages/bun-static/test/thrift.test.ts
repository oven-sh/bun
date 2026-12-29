import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

async function attempt(cwd: string, cmd: string[]) {
  if (isASAN) cmd = ["setarch", "-R", ...cmd];
  await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
async function run(cwd: string, cmd: string[]) {
  const { stdout, ...rest } = await attempt(cwd, cmd);
  expect(rest).toEqual({ stderr: "", exitCode: 0 });
  return stdout;
}
const BUILD = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--without", "inference,floor"];

const sum = (k: number) => `p.x * ${k} + p.y * n - (p.z < n ? p.x : p.z) + p.list[n & 1] * p.list.length`;
const TESTS = Array.from({ length: 30 }, (_, k) => `if (n !== ${k}) s = (s + ${k}) | 0;`).join("\n");
const BUSY = Array.from({ length: 40 }, (_, k) => `function busy${k}(p, n) { let s = ${sum(k)}; ${TESTS} return s; }`);
const SOURCE = `const busy = [${BUSY}];
function seldom(p, n) { return ${sum(41)}; }
function brief(p, n) { return ${sum(42)}; }
function looping(p) {
  let s = 0;
  for (let n = 0; n < p.rounds; n++) s += ${sum(43)} + String(p.z).length;
  return s;
}
const point = JSON.parse('{ "x": 1, "y": 2.5, "z": -3, "rounds": 50, "list": [4, ' + process.argv.length + "] }");
let total = 0;
function repeat(f, times) {
  for (let n = 0; n < times; n++) total += f(point, n);
}
const kind = process.argv[2];
if (kind === "wide") for (const f of busy) repeat(f, 40000);
if (kind === "narrow") repeat(busy[0], 40 * 40000);
repeat(kind === "short" ? brief : seldom, 300);
if (kind !== "short") repeat(looping, 1);
console.log(total);`;

/** The bytes of code of each function. */
async function sizes(cwd: string, flags: string[]) {
  await run(cwd, [...BUILD, ...flags, "--keep", "kept"]);
  for (const kind of ["wide", "short"])
    expect(await run(cwd, ["./main", kind])).toBe(await run(cwd, [bunExe(), "main.mjs", kind]));
  const found: Record<string, number> = { busy0: 0, seldom: 0, brief: 0, looping: 0 };
  for (const line of (await Bun.file(join(`${cwd}`, "kept/perf.map")).text()).split("\n")) {
    const [, size, name] = line.split(/\W+/);
    if (Object.hasOwn(found, name)) found[name] += parseInt(size, 16);
  }
  expect(Object.values(found)).not.toContain(0);
  return found;
}
async function shrunk(cwd: string, flags: string[], kinds: string[]) {
  await run(cwd, [...BUILD, ...flags, "--record", "profile"]);
  for (const kind of kinds) await run(cwd, ["./main", kind]);
  const before = await sizes(cwd, [...flags, "--profile", "profile"]);
  const after = await sizes(cwd, [...flags, "--profile", "profile", "--with", "thrift"]);
  return Object.keys(before).filter(name => after[name] < before[name]);
}

describe.concurrent.skipIf(!hasTier)("--with thrift", () => {
  for (const flags of [[], ["--sealed"]]) {
    test(`only takes fast paths from what is seldom in a long run ${flags}`, async () => {
      using cwd = tempDir("bun-static-thrift", { "main.mjs": SOURCE });
      expect(await shrunk(cwd, flags, ["wide", "short"])).toEqual(["seldom"]);
    });
    test(`does not let one loop make the rest seldom ${flags}`, async () => {
      using cwd = tempDir("bun-static-thrift", { "main.mjs": SOURCE });
      expect(await shrunk(cwd, flags, ["narrow", "short"])).toEqual([]);
    });
  }
  test("is saved with the profile", async () => {
    using cwd = tempDir("bun-static-thrift", { "main.mjs": SOURCE });
    await run(cwd, [...BUILD, "--record", "profile", "--with", "thrift"]);
    await run(cwd, ["./main", "wide"]);
    const plain = await sizes(cwd, ["--profile", "profile", "--save-profile", "plain"]);
    const thrifty = await sizes(cwd, ["--profile", "profile", "--save-profile", "thrifty", "--with", "thrift"]);
    expect(thrifty.seldom).toBeLessThan(plain.seldom);
    expect(await sizes(cwd, ["--profile", "thrifty", "--with", "thrift"])).toEqual(thrifty);
    const { stderr, exitCode } = await attempt(cwd, [...BUILD, "--profile", "plain", "--with", "thrift"]);
    expect(stderr).toContain("was not saved by a build with --with thrift");
    expect(exitCode).toBe(1);
  });
});
