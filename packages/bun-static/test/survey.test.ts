import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const canMeasure =
  !isASAN &&
  existsSync("/proc/self/pagemap") &&
  /KernelPageSize: *4 kB/.test(readFileSync("/proc/self/smaps", "latin1"));

const many = (text: (n: number) => string) => Array.from({ length: 200 }, (_, n) => text(n)).join("");
const source = `// @bun
  import { readFileSync } from "node:fs";
  const items = Array.from({ length: 30000 }, (_, n) => ({ n, name: "the item number " + n, list: [n, n + 1], last: null }));
  const [way, stride = 300] = process.argv.slice(2);
  const make = length => Array.from({ length }, (_, n) => ({ n, last: null, a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 }));
  ${many(n => `const usual${n} = make(4), seldom${n} = make(60);`)}
  function change(list) { for (const item of list) item.last = way; }
  function seldom() { ${many(n => `change(seldom${n});`)} }
  function work() {
    ${many(n => `change(usual${n});`)}
    if (way === "seldom") seldom();
    let sum = 0;
    for (let n = 0; n < items.length; n += +stride) {
      const [changed, read] = [items[n], items[n + (stride >> 1)]];
      changed.last = [way + n];
      sum += read.name.charCodeAt(16) + read.list[1];
    }
    Bun.gc(true);
    for (let n = 0; n < items.length; n += +stride) sum += items[n].last[0].length;
    console.log(sum);
    if (way === "measure") {
      const [, mapped, own] = /^5d800000-[^]*?^Rss: *(\\d+)[^]*?^Anonymous: *(\\d+)/m.exec(readFileSync("/proc/self/smaps", "latin1"));
      console.log(JSON.stringify({ mapped: +mapped, own: +own }));
    }
    if (way === "engine") console.log((0, eval)(\`(function () { return \${sum}; })()\`));
    if (way === "killed") setTimeout(() => process.kill(process.pid, "SIGKILL"), 800);
  }
  // Pages have just been noted by then, so the loop has to wake up for the next time.
  way === "killed" ? setTimeout(work, 5) : work();`;
const MARKS = 16 << 20;

describe.skipIf(!hasTier)("the layout of the build's heap by a coverage", () => {
  let cwd: ReturnType<typeof tempDir>;
  const path = (name: string) => join(`${cwd}`, name);
  async function run(...cmd: string[]) {
    await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, stderr: "pipe", env: bunEnv });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }
  async function build(name: string, flags: string) {
    const all = `main.mjs -o ${name} --no-bundle --sealed --without inference ${flags}`;
    const { stdout, stderr, exitCode } = await run(bunExe(), join(import.meta.dir, "../cli.ts"), ...all.split(" "));
    if (exitCode) throw new Error(stderr);
    return stdout + stderr;
  }
  async function compare(name: string, ...args: string[]) {
    expect(await run("./" + name, ...args)).toEqual(await run(bunExe(), "main.mjs", ...args));
  }
  /** In kilobytes. */
  async function measure(coverage: Uint8Array, flags = " --with survey"): Promise<{ mapped: number; own: number }> {
    writeFileSync(path("given"), coverage);
    await build("main", "--profile profile --coverage given" + flags);
    await Promise.all([compare("main", "same"), compare("main", "all", "1")]);
    return JSON.parse((await run("./main", "measure")).stdout.split("\n")[1]);
  }
  let empty: Buffer, plain: Awaited<ReturnType<typeof measure>>;
  async function record(way: string, before = empty) {
    writeFileSync(path("coverage"), before);
    await compare("recorder", way);
    return readFileSync(path("coverage"));
  }

  beforeAll(async () => {
    cwd = tempDir("bun-static-survey", { "main.mjs": source });
    await build("main", "--record profile");
    for (const way of ["seldom", ...Array(5).fill("exit")]) await compare("main", way);
    await build("recorder", "--profile profile --record-coverage coverage --with survey");
    empty = readFileSync(path("coverage"));
    plain = await measure(await record("exit"), "");
  }, 300_000);
  afterAll(() => cwd[Symbol.dispose]());

  test.skipIf(!canMeasure).each(["exit", "engine", "killed"])("has together what a run touches (%s)", async way => {
    const { mapped, own } = await measure(await record(way));
    expect(plain.own - own).toBeGreaterThan(300);
    expect(plain.mapped - mapped).toBeGreaterThan(1000);
  });

  test.skipIf(!canMeasure)("keeps apart what only a seldom run reaches", async () => {
    const usual = await record("exit");
    const [alone, mixed] = [await measure(usual), await measure(await record("seldom", usual))];
    expect(mixed.own - alone.own).toBeLessThan(100);
  });

  test("wrong contents only make it worse, and a wrong size is refused", async () => {
    const good = await record("exit");
    const count = MARKS / 4 + 1 + Math.ceil(good.readUInt32LE(MARKS) / 4);
    await measure(good.map((byte, n) => (n >= MARKS + 4 && n >> 2 !== count && n % 3 === 0 ? n * 37 : byte)));
    for (const bad of [
      good.subarray(0, -8),
      good.subarray(0, MARKS + 1),
      Buffer.from(good).fill(255, MARKS, MARKS + 4),
    ])
      await expect(measure(bad)).rejects.toThrow("was not made by --record-coverage");
  });

  test("is only recorded on request, and its lack is told", async () => {
    await build("main", "--profile profile --record-coverage other");
    await compare("main", "exit");
    expect(readFileSync(path("other")).length).toBe(MARKS);
    expect(await build("main", "--profile profile --coverage other --with survey")).toContain("has no survey");
  });

  test("a run leaves the survey of another build alone", async () => {
    const other = Buffer.from(empty);
    other[MARKS] ^= 1;
    for (const before of [other, empty.subarray(0, MARKS), empty.subarray(0, MARKS + 8)])
      expect((await record("exit", before)).subarray(MARKS).equals(before.subarray(MARKS))).toBe(true);
  });
});
