import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, readFileSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const { RUNTIME } = hasTier ? await import("../src/runtime") : ({} as never);
const CLI = [bunExe(), join(import.meta.dir, "../cli.ts")];

// The build makes the table. "wait" ends once the program is down to one thread.
const SOURCE = `// @bun
import { readdirSync, readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
var table = Array.from({ length: 4000 }, (_, n) => Array.from({ length: 500 }, (_, k) => n + k / 2));
function main(steps) {
  const threads = () => readdirSync("/proc/self/task").length;
  const status = name => +new RegExp(name + ":(.*)kB").exec(readFileSync("/proc/self/status", "latin1"))[1] >> 10;
  const list = n => Array.from({ length: n }, (_, k) => ({ k, text: "item " + k }));
  const result = {};
  let kept = [];
  for (const step of steps) {
    if (step === "grow") result.length = (kept = list(40000)).length;
    if (step === "read") result.sum = table.reduce((sum, row) => sum + row[0] + row[250] + row[499], 0);
    if (step === "write") for (const row of table.slice(0, 1000)) row[0] = row[499] = 1.5;
    if (step === "engine") result.engine = runInNewContext(steps.length + " + 1");
    if (step === "linger") Bun.sleepSync(300);
    if (step === "wait") for (const end = Date.now() + 5000; threads() > 1 && Date.now() < end; ) Bun.sleepSync(1);
    if (step === "look") Object.assign(result, { threads: threads(), resident: status("VmRSS"), anonymous: status("RssAnon"), faults: process.resourceUsage().majorPageFault, blocks: process.resourceUsage().fsRead });
    if (step === "maps") result.ofCode = readFileSync("/proc/self/maps", "latin1").split(" r-xp ").length;
    if (step === "fds") result.fds = readdirSync("/proc/self/fd").join();
    if (step === "churn") {
      const first = process.memoryUsage().heapUsed, sizes = [];
      for (let n = 0; n < 4000; n++) (kept[n % 20] = list(1000)), sizes.push((process.memoryUsage().heapUsed - first) >> 20);
      Object.assign(result, { most: Math.max(...sizes), later: Math.max(...sizes.slice(3000)) });
    }
  }
  console.log(JSON.stringify(result));
}
main(process.argv[2] === "--version" ? ["wait", "look"] : process.argv.slice(2));`;

describe.skipIf(!hasTier || isASAN)("the launch of a large program", () => {
  let cwd: ReturnType<typeof tempDir>;
  async function run(...cmd: string[]) {
    await using proc = Bun.spawn({
      cmd,
      cwd: `${cwd}`,
      stderr: "pipe",
      env: { ...bunEnv, BUN_STATIC_MIN_PLANNED: "0" },
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }
  async function outputOf(...cmd: string[]) {
    const result = await run(...cmd);
    expect(result).toMatchObject({ exitCode: 0 });
    return result.stdout;
  }
  const resultOf = async (command: string) => JSON.parse(await outputOf(...command.split(" ")));
  const rehearse = (name: string, script: string) => run(...CLI, "--rehearse", name, "--", "sh", "-c", script);
  const uncache = (name: string) => outputOf("sh", "-c", 'sync "$0"; dd if="$0" iflag=nocache count=0', name);
  const script = "./main grow read write linger; cp main copy; ./copy grow read write engine linger";

  beforeAll(async () => {
    cwd = tempDir("bun-static-launch", { "main.mjs": SOURCE });
    const build = [...CLI, "main.mjs", "--no-bundle", "--sealed", "-o"];
    await outputOf(...build, "recording", "--record", "profile");
    await resultOf("./recording grow");
    await outputOf(...build, "plain", "--profile", "profile");
    copyFileSync(`${cwd}/plain`, `${cwd}/main`);
    expect((await rehearse("main", script)).stdout).toMatch(/ 2 runs elsewhere: [1-9].* 1 runs with the engine: [1-9]/);
  }, 300_000);
  afterAll(() => cwd[Symbol.dispose]());

  test("leaves little garbage, and not for long", async () => {
    const { most, later } = await resultOf("./plain churn");
    expect(most).toBeLessThan(18);
    expect(later).toBeLessThan(14);
  });

  test.each(["grow fds write read", "write grow engine read"])(
    "has the same results after a rehearsal: %s",
    async steps => {
      const expected = await resultOf("./plain " + steps);
      await uncache("main");
      for (const _ of ["cold", "warm"]) expect(await resultOf("./main " + steps)).toEqual(expected);
    },
  );

  test.skipIf(availableParallelism() < 2)("has its pages mapped ahead, unless it only prints its version", async () => {
    await resultOf("./main read wait look");
    const [short, long] = [await resultOf("./main --version"), await resultOf("./main wait look")];
    const done = await resultOf("./main write read wait look");
    expect(long.threads).toBe(1);
    expect(long.resident - short.resident).toBeGreaterThan(12);
    expect(done.resident - long.resident).toBeLessThan(3);
  });

  test.skipIf(availableParallelism() < 2)("has each of them mapped ahead with --map-by-page", async () => {
    await outputOf(...CLI, "main.mjs", "--no-bundle", "--sealed", "-o", "single", "--profile=profile", "--map-by-page");
    expect(await rehearse("single", "./single grow read linger")).toMatchObject({ exitCode: 0 });
    const [before, after] = [await resultOf("./single wait look"), await resultOf("./single wait read look")];
    expect(after.resident - before.resident).toBeLessThan(3);
    // From the disk, the code is still cut into small mappings, so that a fault reads little of it.
    const mappingsOf = async (name: string) => (await uncache(name), (await resultOf(`./${name} wait maps`)).ofCode);
    expect(await mappingsOf("single")).toBeGreaterThan((await mappingsOf("main")) / 2);
  });

  test("fills little more of the heap than it needs", async () => {
    const [plain, main] = await Promise.all(
      ["plain", "main"].map(name => resultOf("./" + name + " write grow grow wait look")),
    );
    expect(main.threads).toBe(1);
    expect(main.anonymous - plain.anonymous).toBeLessThan(3);
  });

  test.each([false, true])(
    "waits for the disk less often, with one processor too (partly cached: %p)",
    async isPartly => {
      const [, processor] = /Cpus_allowed_list:\s*(\d+)/.exec(readFileSync("/proc/self/status", "latin1"))!;
      const faultsOf = async (name: string) =>
        (await uncache(name),
        isPartly && (await outputOf("./" + name, "--version")),
        await resultOf(`taskset -c ${processor} ./${name} wait read look`)).faults;
      // Both are 0 in a file system that is all in memory.
      expect(await faultsOf("main")).toBeLessThanOrEqual((await faultsOf("plain")) / 2);
    },
  );

  test("still reads ahead what the profile knows and the rehearsal does not", async () => {
    for (let n = 0; n < 9; n++) await resultOf("./recording grow read");
    await outputOf(...CLI, "main.mjs", "--no-bundle", "--sealed", "-o", "later", "--profile", "profile");
    const end = Math.ceil(statSync(join(cwd + "", "later")).size / RUNTIME.SEGMENT) * RUNTIME.SEGMENT;
    expect(await rehearse("later", "./later linger")).toMatchObject({ exitCode: 0 });
    for (const kind of ["cold", "without lists"]) {
      if (kind === "without lists") truncateSync(join(cwd + "", "later"), end);
      await uncache("later");
      expect((await resultOf("./later wait read look")).faults, kind).toBeLessThan(1000);
    }
  });

  test("reads ahead just what whole runs have touched, however late", async () => {
    for (let n = 0; n < 9; n++) await resultOf("./recording grow read");
    await outputOf(...CLI, "main.mjs", "--no-bundle", "--sealed", "-o", "whole", "--profile", "profile");
    async function fromDisk(...flags: string[]) {
      await outputOf(
        ...CLI,
        "--rehearse",
        "whole",
        ...flags,
        "--",
        "./whole",
        ...Array(8).fill("linger"),
        "write",
        "linger",
      );
      await uncache("whole");
      const { blocks, faults } = await resultOf("./whole wait look");
      await uncache("whole");
      const waits = (await resultOf("./whole wait write look")).faults - faults;
      expect(await resultOf("./whole write engine read")).toEqual(await resultOf("./plain write engine read"));
      return { megabytes: blocks / 2048, waits };
    }
    // It touches a quarter of the 16 MB of the table.
    const [start, whole] = [await fromDisk(), await fromDisk("--whole-runs")];
    expect(whole.megabytes).toBeLessThanOrEqual(start.megabytes && start.megabytes - 8);
    expect(whole.waits).toBeLessThan(100);
  }, 120_000);

  test("is not harmed by a wrong list", async () => {
    const { IMAGE, CODE, CARDS, STATE, STACK_BOTTOM, HEAP, SEGMENT } = RUNTIME;
    const end = Math.ceil(statSync(`${cwd}/plain`).size / SEGMENT) * SEGMENT;
    const touches = [0, 2 << 20, IMAGE, CODE, CARDS, STATE, STACK_BOTTOM, HEAP, 2 ** 32, 2 ** 44].flatMap(at =>
      [0, 1, 2, 3, 99].flatMap(how => [-8, 0].flatMap(lead => [at / 4096 + lead, 2000 | (how << 16)])),
    );
    const everywhere = [...Array(8).fill(touches.length / 2), ...Array(8).fill(touches).flat()];
    const steps = "grow write wait read engine";
    for (const [n, words] of [everywhere, [], [5], [0, 0, 0, 0, 1, -1, -1, -1, ...touches, 1]].entries()) {
      const parts = [readFileSync(`${cwd}/main`).subarray(0, end), Buffer.from(new Uint32Array(words).buffer)];
      writeFileSync(`${cwd}/wrong${n}`, Buffer.concat(parts), { mode: 0o755 });
      await uncache("wrong" + n);
      for (const _ of ["cold", "warm"])
        expect(await resultOf(`./wrong${n} ${steps}`)).toEqual(await resultOf("./plain " + steps));
    }
  });

  test.each(["plain", "main"])("stays as it was if a rehearsal fails: %s", async name => {
    const before = Bun.hash(readFileSync(`${cwd}/${name}`));
    expect(await rehearse(name, "exit 3")).toMatchObject({
      stderr: "error: the command has ended with 3\n",
      exitCode: 1,
    });
    expect(await rehearse(name, "true")).toMatchObject({
      stderr: expect.stringContaining("not seen to start"),
      exitCode: 1,
    });
    expect(await rehearse(name, "kill $PPID; exec sleep 100")).toMatchObject({ exitCode: 1 });
    expect(Bun.hash(readFileSync(`${cwd}/${name}`))).toBe(before);
  });

  test("can be rehearsed again, but not without a profile", async () => {
    copyFileSync(`${cwd}/main`, `${cwd}/again`);
    expect(await rehearse("again", "./again linger")).toMatchObject({ exitCode: 0 });
    expect(statSync(`${cwd}/again`).size).toBeLessThan(statSync(`${cwd}/main`).size);
    expect(await resultOf("./again grow read")).toEqual(await resultOf("./plain grow read"));
    for (const name of ["recording", "main.mjs"])
      expect(await rehearse(name, "true")).toMatchObject({
        stderr: expect.stringContaining("with a profile"),
        exitCode: 1,
      });
  });
});
