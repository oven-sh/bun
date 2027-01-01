// The engine's threads can make results faster than closed code takes them.

import { afterAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, libcPathForDlopen, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

const outputs = tempDir("bun-static-backlog", {});
afterAll(() => outputs[Symbol.dispose]());
const source = (name: string) => join(import.meta.dir, "backlog", name);
const canMeasure = hasTier && !isASAN && !process.env.BUN_STATIC_TARGET;
const LITTLE = { BUN_STATIC_MEMORY_MB: "50" };
/** With many, one may get to the last job early. */
const TWO_THREADS = { UV_THREADPOOL_SIZE: "2" };

async function run(cmd: string[], variables = {}) {
  using directory = tempDir("bun-static-backlog", {});
  const [cwd, env] = [String(directory), { ...bunEnv, ...variables }];
  const prefix = isASAN ? ["setarch", "-R"] : [];
  await using proc = Bun.spawn({ cmd: [...prefix, ...cmd], stderr: "pipe", cwd, env });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
async function build(name: string, flags = "--without parts") {
  const [cli, output] = [join(import.meta.dir, "../cli.ts"), join(String(outputs), name + flags.replace(/\W/g, ""))];
  const built = await run([bunExe(), cli, source(name), "-o", output, ...flags.split(" ")]);
  if (!/closed|inference/.test(flags)) expect(built.stdout + built.stderr).not.toContain("objects are dynamic");
  expect(built).toMatchObject({ exitCode: 0 });
  return output;
}
/** Where transparent huge pages are set to "always", as on Debian, the heap ends in one, of which up to 2 MB are unused. */
function withoutHugePages(...cmd: string[]) {
  const code = `import { dlopen } from "bun:ffi";
const PR_SET_THP_DISABLE = 41, [libc, ...cmd] = process.argv.slice(1);
const { prctl } = dlopen(libc, { prctl: { args: ["int", "u64", "u64", "u64", "u64"], returns: "int" } }).symbols;
prctl(PR_SET_THP_DISABLE, 1, 0, 0, 0);
process.execve(cmd[0], cmd, process.env);`;
  return [bunExe(), "-e", code, libcPathForDlopen(), ...cmd];
}
/** In one of five runs. Threads do not wait long for a loop whose processor other tests have. */
async function expectBelow(limit: number, measure: () => Promise<number>) {
  let least = Infinity;
  for (let n = 0; n < 5 && least >= limit; n++) least = Math.min(least, await measure());
  expect(least).toBeLessThan(limit);
}

describe.skipIf(!canMeasure)("a burst of reads in a closed server", () => {
  let built: Promise<string> | undefined;
  async function burst(way: string, count: number, size: number, variables = {}) {
    using directory = tempDir("bun-static-backlog", {});
    const cmd = [await (built ??= build("server.mjs")), way, String(count), String(size)];
    await using server = Bun.spawn({ cmd, cwd: String(directory), env: { ...bunEnv, ...variables }, timeout: 60_000 });
    const port = parseInt(Buffer.from((await server.stdout.getReader().read()).value!).toString());
    const [right, growth, atOnce] = (await (await fetch("http://127.0.0.1:" + port)).text()).split(",").map(Number);
    expect(right).toBe(count);
    return { growth, atOnce };
  }

  test.each(["text", "engine"])("keeps to little memory: %s", async way => {
    await expectBelow(400e6, async () => (await burst(way, 10000, 100_000, LITTLE)).growth);
  });

  test("does not hold up the writes behind it", async () => {
    const output = await build("logged.mjs");
    await expectBelow(50, async () => parseInt((await run([output], { UV_THREADPOOL_SIZE: "8" })).stdout));
  });

  test("goes on while the server waits for a later job", async () => {
    await burst("sleep", 2000, 100_000, TWO_THREADS);
  });

  test("and while it parses the earlier files", async () => {
    const output = await build("parsed.mjs");
    await expectBelow(1, async () => parseInt((await run([output], TWO_THREADS)).stdout));
  });

  test.each(["text", "bytes"])("leaves little behind if the files fill the memory: %s", async kind => {
    const [output, variables] = [await build("kept.mjs"), { BUN_STATIC_MEMORY_MB: "36", ...TWO_THREADS }];
    const cmd = withoutHugePages(output, kind);
    await expectBelow(2.6e6, async () => parseInt((await run(cmd, variables)).stdout));
  });

  test("takes little memory for each that is pending", async () => {
    await expectBelow(800, async () => (await burst("text", 100_000, 10)).growth / 100_000);
  });

  test.skipIf(!existsSync("/proc/thread-self/io"))("of Bun.file is not made all at once", async () => {
    expect((await burst("blob", 1000, 100_000)).atOnce).toBeLessThan(40e6);
    expect((await burst("blob", 1000, 100_000, LITTLE)).atOnce).toBeLessThan(20e6);
  });
});

describe.skipIf(!canMeasure).each(["inference", "parts", "closed,parts"])(
  "a server's first read, without %s,",
  without => {
    let built: Promise<string> | undefined;
    async function isLate(way: string, variables = {}, prefix: string[] = []) {
      using directory = tempDir("bun-static-backlog", {});
      const cmd = [...prefix, await (built ??= build("first.mjs", "--without " + without)), way];
      await using server = Bun.spawn({
        cmd,
        cwd: String(directory),
        env: { ...bunEnv, ...variables },
        timeout: 60_000,
      });
      const port = parseInt(Buffer.from((await server.stdout.getReader().read()).value!).toString());
      return parseInt(await (await fetch("http://127.0.0.1:" + port)).text());
    }

    test.each(["readFile", "Bun.file"])("does not wait for the loop if there is plenty of room: %s", async way => {
      await expectBelow(1, () => isLate(way));
    });

    test("lets it make room first if there is not", async () => {
      await expectBelow(1, async () => 1 - (await isLate("readFile", { BUN_STATIC_MEMORY_MB: "260" })));
    });

    test("leaves the looking to the loop if few descriptors are left", async () => {
      const prefix = ["sh", "-c", 'ulimit -n 64 && exec "$@"', "sh"];
      await expectBelow(1, async () => 1 - (await isLate("readFile", {}, prefix)));
    });

    test.if(!!Bun.which("cc"))("does not read the environment, which foreign code may be changing", async () => {
      const LD_PRELOAD = join(String(outputs), without.replace(",", "-") + ".so");
      const compiled = await run(["cc", "-shared", "-fPIC", source("getenv.c"), "-o", LD_PRELOAD]);
      expect(compiled).toMatchObject({ exitCode: 0 });
      await expectBelow(1, () => isLate("readFile", { LD_PRELOAD }));
    });
  },
);

describe.skipIf(!canMeasure)("with little memory, the engine's threads", () => {
  let built: Promise<string> | undefined;
  async function jobs(kind: string, delay: string) {
    const output = await (built ??= build("jobs.mjs"));
    // On a busy machine, many would keep the loop from its processor for longer than they pause.
    const variables = { ...LITTLE, UV_THREADPOOL_SIZE: delay === "sleep" || delay === "spin" ? "2" : "4" };
    const { stdout, ...rest } = await run(["timeout", "-sKILL", "120", output, kind, delay], variables);
    const [right, growth, timePerWork] = stdout.split(",").map(Number);
    expect({ right, ...rest }).toEqual({ right: 4000, stderr: "", exitCode: 0 });
    return { growth, timePerWork };
  }

  test.each([
    ["zstd", "slow"],
    ["file", "slow"],
    ["zstd", "mixed"],
  ])("wait for the program to take their results: %s, %s", async (kind, delay) => {
    await expectBelow(200e6, async () => (await jobs(kind, delay)).growth);
  });

  test("do not wait while it sleeps", async () => {
    await expectBelow(3, async () => (await jobs("zstd", "sleep")).timePerWork);
  });

  test("go on while it polls for a later job", async () => {
    await jobs("zstd", "spin");
  });

  test("read while it is busy with something else", async () => {
    const output = await build("busy.mjs");
    await expectBelow(1, async () => parseInt((await run([output], { BUN_STATIC_MEMORY_MB: "400" })).stdout));
  });

  test("read while it collects garbage of its own", async () => {
    const output = await build("awaits.mjs");
    await expectBelow(1, async () => parseInt((await run([output], { BUN_STATIC_MEMORY_MB: "1000" })).stdout));
  });

  test("do not put off the reads of a slow program until a much later change", async () => {
    const cmd = [await build("late.mjs"), "hard", "2000", "100000"];
    await expectBelow(1, async () => 2000 - parseInt((await run(cmd, { BUN_STATIC_MEMORY_MB: "210" })).stdout));
  });
});

test.concurrent.skipIf(!hasTier).each(["parts", "parts --check", "closed,parts"])(
  "each read gets its own outcome without %s",
  async without => {
    const expected = await run([bunExe(), source("outcomes.mjs")]);
    expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
    const output = await build("outcomes.mjs", "--without " + without);
    for (const variables of [{}, LITTLE, { BUN_STATIC_STRESS: "2" }, { BUN_STATIC_STRESS: "3", BUN_STATIC_DROP: "8" }])
      expect(await run([output], variables)).toMatchObject({ stdout: expected.stdout, exitCode: 0 });
  },
);
