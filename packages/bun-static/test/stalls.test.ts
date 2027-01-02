// By default, the loop only makes the asynchronous calls on files that the kernel answers from its caches.

import { afterAll, describe, expect, test } from "bun:test";
import { readFileSync, statfsSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const outputs = tempDir("bun-static-stalls", {});
afterAll(() => outputs[Symbol.dispose]());
const sourceOf = (name: string) => join(import.meta.dir, "stalls", name);
const hold = join(outputs + "", "hold");
// That takes Linux 5.19.
const canHold =
  hasTier &&
  !!Bun.which("cc") &&
  Bun.spawnSync(["cc", "-pthread", sourceOf("hold.c"), "-o", hold]).success &&
  Bun.spawnSync([hold, "0", "cat", "/dev/null"]).success;

const [EXT4, XFS] = [0xef53, 0x58465342];
const hasCache =
  canHold &&
  [EXT4, XFS].includes(statfsSync(outputs + "").type) &&
  /^Seccomp:\s*0/m.test(readFileSync("/proc/self/status", "utf8"));

async function run(cmd: string[], variables = {}) {
  using cwd = tempDir("bun-static-stalls", {});
  await using proc = Bun.spawn({
    cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd,
    stderr: "pipe",
    env: { ...bunEnv, ...variables },
    cwd: cwd + "",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
async function build(name: string, flags: string) {
  const [cli, output] = [join(import.meta.dir, "../cli.ts"), join(outputs + "", name + flags.replace(/\W/g, ""))];
  const built = await run([bunExe(), cli, sourceOf(name), "-o", output, ...flags.split(" ").filter(Boolean)]);
  expect(built).toMatchObject({ exitCode: 0 });
  return output;
}
// prettier-ignore
const CALLS = ["stat", "missing", "readlink", "realpath", "readdir", "text", "bytes", "blob", "callback", "callback-change", "mkdir", "mkdtemp",
  "access", "overwrite", "create", "append", "rename", "unlink", "refused", "rm", "copy", "long-text", "long-blob"];

const FILTERS = [{}, { BUN_STATIC_TRUST_SECCOMP: "1" }];
const WITH_PIPE = ["sh", "-c", 'mkfifo pipe && exec "$@"', "sh"];
// In a new namespace, only the program's own threads count.
const withThreads = (count: number) => ["timeout", "20", "unshare", "-Ur", "prlimit", "--nproc=" + count];
const canLimit =
  canHold && !process.env.BUN_STATIC_TARGET && !isASAN && Bun.spawnSync([...withThreads(2), "true"]).success;
const printed = (line: string) => ({ stdout: line + "\n", stderr: "", exitCode: 0 });

test.concurrent.skipIf(!canHold).each(["", "--strict", "--sealed"])(
  "a timeout wins against a read that hangs, with the flags %j",
  async flags => {
    expect(await run([hold, "1", await build("timeout.mjs", flags)])).toEqual(printed("timeout\ntext"));
  },
);

describe.skipIf(!hasTier)("in a long queue of other jobs", () => {
  let built: Promise<string> | undefined;
  test.each([
    ["a write to a pipe does not start over", "write", "300000"],
    ["nor does a read", "read", "first second"],
    ["a call keeps its place", "place", "true"],
    ["and does not see what Object.prototype has", "inherited", "undefined"],
  ])("%s", async (_, name, expected) => {
    const output = await (built ??= build("mixed.mjs", "--without inference"));
    expect(await run([...WITH_PIPE, output, name])).toEqual(printed(expected));
  });
});

describe.concurrent.skipIf(!canHold).each(["parts", "closed,parts", "inference"])("without %s", without => {
  const flags = "--without " + without;
  let built: Promise<string> | undefined;
  const many = () => (built ??= build("many.mjs", flags));

  test("a program goes on while a call hangs", async () => {
    const output = await build("calls.mjs", flags);
    for (const name of CALLS) {
      const expected = await run([hold, "1", bunExe(), sourceOf("calls.mjs"), name]);
      expect([name, expected.stdout.split("\n")[0], expected.stderr]).toEqual([name, "held", ""]);
      for (const variables of FILTERS)
        expect({ name, ...(await run([hold, "1", output, name], variables)) }).toEqual({ name, ...expected });
      const stdout = "not " + expected.stdout;
      expect({ name, ...(await run([output, name])) }).toEqual({ name, ...expected, stdout });
    }
  });

  test("and while that of a handle or a stream does", async () => {
    for (const cmd of [[bunExe(), sourceOf("handles.mjs")], [await build("handles.mjs", flags)]])
      for (const variables of FILTERS) expect(await run([hold, "1", ...cmd], variables)).toEqual(printed("7 are held"));
  });

  test("other calls go on beside several that hang", async () => {
    for (const variables of FILTERS)
      expect(await run([hold, "12", await many(), "beside"], variables)).toEqual(printed("120500"));
  });

  let builtLate: Promise<string> | undefined;
  const late = () => (builtLate ??= build("late.mjs", flags));

  test.each([
    ["Bun.write takes its bytes when it is called", "reused"],
    ["the engine takes over a call that hangs, and needs no timers for it", "engine"],
    ["calls that hang do not slow the others down", "pace"],
    ["of writes that are a moment apart, the last one stays", "order"],
    ["a large file is read while the program computes", "meanwhile"],
    ["no timeout passes the calls that have finished", "timeout"],
    ["nor beside the engine", "timeout-engine"],
  ])("%s", async (_, name) => {
    expect(await run([...WITH_PIPE, await late(), name])).toEqual(printed("0"));
  });

  let builtLater: Promise<string> | undefined;
  const later = () => (builtLater ??= build("later.mjs", flags));

  test.each([
    ["a change that has failed is not made again", "failed", "ENOENT,ENOENT,ENOENT,EEXIST,done a,b,c,d,dee"],
    ["rm only removes a file in a later turn", "rm", "a missing"],
    ["a larger file is read while the program computes", "large", "60000000"],
    ["a write does not wait for reads that are held back", "behind", "500 new"],
    ["those are made before their file is unlinked", "unlinked", "500"],
    ["or their directory is removed", "removed", "500"],
    ["or renamed", "renamed", "500"],
  ])("%s", async (_, name, line) => {
    expect(await run([await later(), name])).toEqual(printed(line));
  });

  test("a write does not wait for large reads that are slow", async () => {
    const cmd = ["sh", "-c", 'mkfifo pipe gate && exec timeout 60 "$0" one-thread', await later()];
    expect(await run(cmd, { UV_THREADPOOL_SIZE: "16" })).toEqual(printed("true 40"));
  });

  let builtSlow: Promise<string> | undefined;
  test.serial.skipIf(isASAN || !!process.env.BUN_STATIC_TARGET).each([
    ["a new child", "child"],
    ["another process", "running"],
    ["a symbolic link", "soft"],
    ["a hard link", "hard"],
    ["a descriptor", "descriptor"],
  ])("the reads of a slow program do not see a much later change through %s", async (_, name) => {
    const output = await (builtSlow ??= build("slow-alone.mjs", flags));
    const remover = "timeout 60 sh -c 'until [ -e go ]; do sleep 0.01; done; rm all/file'";
    const prefix = name === "running" ? ["sh", "-c", remover + ' & exec "$@"', "sh"] : [];
    expect(await run([...prefix, output, name, "2000", "100000"])).toEqual(printed("2000"));
  });

  test.skipIf(isASAN || !!process.env.BUN_STATIC_TARGET)("the loop does not copy large files", async () => {
    expect(await run([await later(), "rooms"])).toEqual(printed("true"));
  });

  test("calls share the last descriptors", async () => {
    expect(await run(["sh", "-c", 'ulimit -n 64 && exec "$0" descriptors', await later()])).toEqual(printed("300"));
  });

  test.skipIf(!canLimit)("with few threads, a child and its children get some", async () => {
    expect(await run([...withThreads(10), await build("child.mjs", flags)])).toEqual(printed("0"));
  });

  test("random calls do what they do in Bun", async () => {
    const output = await build("random.mjs", flags);
    const belowPipe = ["sh", "-c", 'mkfifo pipe && mkdir below && cd below && exec "$@"', "sh"];
    for (const text of ["1 1 200", "2 6 50 d", "3 200 5", "4 20 30 de"]) {
      const given = text.split(" ");
      const expected = await run([bunExe(), sourceOf("random.mjs"), ...given.slice(0, 3)]);
      expect(await run([...belowPipe, output, ...given])).toEqual({ ...expected, exitCode: 0 });
    }
  });

  test("only a helper is bound to a core", async () => {
    for (let n = 0; n < 30; n++) expect(await run([await late(), "cores"])).toEqual(printed("0"));
  });

  test.skipIf(!canLimit).each([
    ["the engine gets one", "few-engine"],
    ["the loop makes no call that hangs", "few-hung"],
  ])("with few threads, %s", async (_, name) => {
    for (const count of [2, 3, 4, 5])
      expect(await run([...WITH_PIPE, ...withThreads(count), await late(), name])).toEqual(printed("0"));
  });

  test("a rejection ends the program while a call hangs", async () => {
    expect(await run([...WITH_PIPE, await late(), "rejected"])).toMatchObject({ exitCode: 1 });
  });

  test("an exit does not lose the latest writes", async () => {
    expect(await run(["sh", "-c", '"$0" exit && cat file* | wc -c', await late()])).toEqual(printed("0\n20"));
  });

  test("a buffer stays attached while it is written", async () => {
    for (const cmd of [[bunExe(), sourceOf("transfer.mjs")], [await build("transfer.mjs", flags)]])
      expect(await run([...WITH_PIPE, ...cmd])).toEqual(printed("4096 4096 7 0"));
  });

  test.serial.skipIf(isASAN || !!process.env.BUN_STATIC_TARGET)("threads do not read far ahead of copies", async () => {
    // A few threads would be no faster than the loop.
    const read = async () => run([await many(), "ahead"], { UV_THREADPOOL_SIZE: "16" });
    let result = await read();
    // Threads only wait for a limited time, which a loop that loses its core may exceed. If they never wait, no run fits.
    for (let n = 0; n < 40 && Bun.deepEquals(result, printed("480000000 false")); n++) result = await read();
    expect(result).toEqual(printed("480000000 true"));
  });

  let builtCrowd: Promise<string> | undefined;
  const crowd = () => (builtCrowd ??= build("crowd.mjs", flags));

  test("each call of a long queue has its own arguments and result", async () => {
    for (const name of ["queued", "free"])
      for (const cmd of [[bunExe(), sourceOf("crowd.mjs")], [await crowd()]])
        expect(await run([...WITH_PIPE, ...cmd, name])).toEqual(printed("12000"));
  });

  test.skipIf(isASAN || !!process.env.BUN_STATIC_TARGET)("and takes little memory", async () => {
    const { stdout, ...rest } = await run([...WITH_PIPE, await crowd(), "bytes"]);
    expect(+stdout).toBeWithin(1, 900);
    expect(rest).toEqual({ stderr: "", exitCode: 0 });
  });

  test("the text of a large Blob has no byte order mark", async () => {
    const expected = await run([bunExe(), sourceOf("marks.mjs")]);
    expect(await run([await build("marks.mjs", flags)])).toEqual({ ...expected, exitCode: 0 });
  });

  test.skipIf(!hasCache)("what the kernel has in memory takes no thread", async () => {
    expect(await run([await many(), "threads"])).toEqual(printed("1000 false true"));
  });

  test.skipIf(!hasCache)("nor does a write with --file-calls inline", async () => {
    const output = await build("many.mjs", `--without ${without} --file-calls inline`);
    expect(await run([output, "threads"])).toEqual(printed("1000 false false"));
  });
});

describe.skipIf(!canHold || isASAN || !!process.env.BUN_STATIC_TARGET)("the reads of a slow program", () => {
  let built: Promise<string> | undefined;
  const server = () => (built ??= build("slow-server.mjs", "--without inference"));

  test("do not see a much later change in a server", async () => {
    expect(await run([hold, "0", await server(), "soft", "1150", "400000"])).toEqual(printed("1150"));
  });

  /** The program believes that it has 400 MB. */
  async function runInGroup(prefix: string[], cmd: string[]) {
    const library = join(outputs + "", "group.so");
    await run(["cc", "-shared", "-fPIC", join(import.meta.dir, "scarcity/group.c"), "-o", library]);
    using root = tempDir("bun-static-group", {
      "proc/self/cgroup": "0::/own\n",
      "sys/fs/cgroup/own/memory.max": "400000000\n",
    });
    return await run([...prefix, "env", "LD_PRELOAD=" + library, ...cmd], { ROOT: root + "" });
  }

  test("nor if the files take more than half of its memory", async () => {
    expect(await runInGroup([hold, "0"], [await server(), "soft", "1500", "200000", "50"])).toEqual(printed("1500"));
  });

  test("nor if many small calls follow them", async () => {
    const output = await build("slow-alone.mjs", "--without inference");
    expect(await runInGroup([], [output, "soft", "1250", "200000", "50", "3000"])).toEqual(printed("1250"));
  });

  test.each(["parts", "inference"])("wait if the files would not fit, without %s and a server", async without => {
    const output = await build("slow-alone.mjs", "--without " + without);
    // Without a filter, the first reads take no thread.
    for (const prefix of [[], [hold, "0"]])
      expect(await runInGroup(prefix, [output, "memory", "4000", "200000"])).toEqual(printed("4000\ntrue"));
  });
});

describe.skipIf(!canHold || isASAN || !!process.env.BUN_STATIC_TARGET).each([
  ["burst-alone.mjs", "parts"],
  ["burst-alone.mjs", "inference"],
  ["burst-server.mjs", "inference"],
])("%s without %s", (name, without) => {
  let built: Promise<string> | undefined;
  async function growthOf(limit: number, ...given: string[]) {
    const output = await (built ??= build(name, "--without " + without));
    const variables = { UV_THREADPOOL_SIZE: "2", BUN_STATIC_MEMORY_MB: limit + "" };
    const { stdout, ...rest } = await run([output, ...given], variables);
    expect(rest).toEqual({ stderr: "", exitCode: 0 });
    return parseInt(stdout);
  }

  test("decodes no more large files at once than Bun", async () => {
    expect(await growthOf(200, "40", "10000000", "abcdefg\u3042")).toBeWithin(0, 300);
  });

  test.skipIf(!hasCache)("does not fill its memory from the kernel's cache", async () => {
    const files = name === "burst-server.mjs" ? ["3000", "50000"] : ["130", "1000000"];
    expect(await growthOf(60, ...files, "a")).toBeWithin(0, 90);
  });

  test("does not take calls that hang for large reads", async () => {
    const output = await (built ??= build(name, "--without " + without));
    const variables = { UV_THREADPOOL_SIZE: "16", BUN_STATIC_MEMORY_MB: "150" };
    const { stdout, ...rest } = await run([hold, "6", output, "hung"], variables);
    expect(rest).toEqual({ stderr: "", exitCode: 0 });
    expect(parseFloat(stdout)).toBeWithin(0, 350);
  });
});

describe.skipIf(!canHold || isASAN || !!process.env.BUN_STATIC_TARGET)("a server's change behind large reads", () => {
  let built: Promise<string> | undefined;
  /** How many of five runs print that. Nothing is certain if a thread loses its core. */
  async function countOf(expected: string, script: string, prefix = "") {
    const output = await (built ??= build("behind.mjs", "--without inference"));
    const variables = { UV_THREADPOOL_SIZE: "16", BUN_STATIC_MEMORY_MB: "300" };
    const all: string[] = [];
    while (all.length < 5)
      all.push((await run(["sh", "-c", prefix + '"$0" ' + script, output], variables)).stdout.trim());
    return all.filter(it => it === expected).length;
  }

  test.serial.each(["append", "create", "descriptor", "replace"])("does not wait for them: %s", async name => {
    expect(await countOf("true", name + " look")).toBeGreaterThan(2);
  });

  test.serial("needs no other system calls than Bun", async () => {
    const prefix = `env -i UV_THREADPOOL_SIZE=16 BUN_STATIC_MEMORY_MB=300 WITHOUT_STATX=1 "${hold}" 0 `;
    expect(await countOf("0", "append wait > /dev/null; echo $?", prefix)).toBe(5);
  });

  test.serial("does not slow a long queue", async () => {
    expect(await countOf("true", "long")).toBeGreaterThan(3);
  });

  test.serial("does not let them go on while an exit waits for it", async () => {
    // The shell gets the count of its child. Before the server starts, that has read 16 files.
    const script = "pipe exit; read name bytes < /proc/$$/io; echo $((bytes < 20 * 20000000))";
    expect(await countOf("1", script, "mkfifo pipe; ")).toBeGreaterThan(2);
  });

  test.serial.each(["same", "hard", "soft", "link", "directory", "over", "truncate", "around"])(
    "unless they would see it: %s",
    async name => {
      expect(await countOf("true", name + " wait")).toBeGreaterThan(2);
    },
  );

  test.serial.each([
    ["append exit", "log"],
    ["append throw", "log"],
    ["descriptor exit", "log"],
    ["same exit", "hard"],
  ])("is not lost at the end: %s", async (given, file) => {
    expect(await countOf("a", given + "; tail -c 1 " + file)).toBeGreaterThan(2);
  });
});

test.skipIf(!hasCache || isASAN || !!process.env.BUN_STATIC_TARGET || navigator.hardwareConcurrency < 4)(
  "a busy server leaves its files to threads",
  async () => {
    const output = await build("busy.mjs", "--without inference");
    for (const size of ["small", "large"]) expect([size, await run([output, size])]).toEqual([size, printed("true")]);
  },
);
