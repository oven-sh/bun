// What a program makes of the memory that it finds around it. The files are as Linux 7.0 has them.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { renameSync, writeFileSync } from "node:fs";
import { release } from "node:os";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { spawnWatched } from "./shortage";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const [MB, GROUP] = [2 ** 20, "sys/fs/cgroup/"];
type Files = Record<string, string>;
const bytes = (size: number) => size * MB + "\n";
const lines = (sizes: object) =>
  Object.entries({ first: 0, ...sizes }).reduce((text, [name, size]) => text + name + " " + bytes(size), "");
const machine = (MemTotal: number, sizes = {}) => ({
  "proc/meminfo": Object.entries({ MemTotal, ...sizes }).reduce(
    (text, [name, size]) => text + name + ":   " + size * 1024 + " kB\n",
    "",
  ),
});
const limit = (size: number, folder = "outer/inner/") => ({ [GROUP + folder + "memory.max"]: bytes(size) });
const use = (sizes: object, folder = "outer/inner/") => ({ [GROUP + folder + "memory.stat"]: lines(sizes) });
const anonymous = (size: number) => ({ "Active(anon)": size, AnonPages: size });

describe.skipIf(!hasTier || isASAN || !Bun.which("cc"))("the memory around a program", () => {
  let directory: ReturnType<typeof tempDir>;
  const here = (path: string) => join(import.meta.dir, path);
  async function run(cmd: string[], env = {}) {
    await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env: { ...bunEnv, ...env } });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    return stdout.trim().split(" ");
  }
  const build = (name: string, without: string, ...flags: string[]) =>
    run([bunExe(), here("../cli.ts"), here("scarcity/" + name + ".mjs"), "-o", name, "--without", without, ...flags]);
  beforeAll(async () => {
    directory = tempDir("bun-static-neighbors", {});
    await run(["cc", "-shared", "-fPIC", here("scarcity/group.c"), "-o", "group.so"]);
    await Promise.all([build("waiting", "inference"), build("margins", "parts")]);
  }, 600_000);
  afterAll(() => directory[Symbol.dispose]());

  const rootWith = (files: Files) =>
    tempDir("bun-static-group", {
      "proc/self/cgroup": "0::/outer/inner\n",
      "proc/sys/vm/min_free_kbytes": "0\n",
      ...machine(2000),
      ...files,
    });
  const within = (root: object, swap: number, total = 2000) => ({
    LD_PRELOAD: "./group.so",
    ROOT: String(root),
    MACHINE_MB: String(total),
    SWAP_MB: String(swap),
  });

  /** Whether the server finds its memory short by the time it has 70 MB more than "own". The files change when it has that. */
  async function isShort(files: Files, changes: Files = {}, swap = 0, total = 2000, own = 300, exe = "./waiting") {
    using root = rootWith(files);
    await using proc = spawnWatched([exe, "serve", "0"], String(directory), {
      ...bunEnv,
      ...within(root, swap, total),
    });
    const port = parseInt(Buffer.from((await proc.stdout.getReader().read()).value!).toString());
    async function ask(path: string) {
      expect(await (await fetch("http://127.0.0.1:" + port + path)).text()).toBe("ok");
    }
    for (let size = 100; size <= own; size += 100) await ask("/fill/" + size);
    const before = proc.shortages();
    for (const [name, text] of Object.entries(changes))
      (writeFileSync(root + "/next", text), renameSync(root + "/next", root + "/" + name));
    // The limits are read once a second.
    await Bun.sleep(1100);
    for (const path of ["/", "/fill/" + (own + 70), "/"]) await ask(path);
    return proc.shortages() > before;
  }
  const older = {
    "proc/self/cgroup": "4:memory:/of/the/host\n",
    [GROUP + "memory/memory.limit_in_bytes"]: "9223372036854771712\n",
    [GROUP + "memory/memory.stat"]: lines({ hierarchical_memory_limit: 400 }),
  };
  const nested = { ...limit(800), ...limit(1000, "outer/") };
  // prettier-ignore
  const CASES: [string, boolean, Files, Files?, number?][] = [
    ["a limit that has been lowered", true, limit(1000), limit(400)],
    ["a limit that has been raised", false, limit(400), limit(1000)],
    ["the buffers of Unix sockets", true, limit(600), use({ anon: 300, active_anon: 300, kernel: 260 })],
    ["the kernel's caches", false, limit(600), use({ anon: 300, active_anon: 300, kernel: 260, slab_reclaimable: 255 })],
    ["a wider group that is full", true, nested, use({ anon: 940, active_anon: 940 }, "outer/")],
    ["a wider group with cached files", false, nested, use({ anon: 300, active_anon: 300, file: 690 }, "outer/")],
    ["a machine that is full", true, {}, machine(2000, anonymous(1900))],
    ["a machine that is full before the group", true, limit(800), machine(2000, anonymous(1920))],
    ["a machine that can swap the others out", false, {}, machine(2000, anonymous(1900)), 2000],
    ["a machine whose swap is full too", true, {}, machine(2000, { ...anonymous(1900), SwapTotal: 2000, SwapFree: 0 }), 2000],
    ["a machine with caches that it does not list", false, machine(2000, { MemAvailable: 30, ...anonymous(300) })],
    ["a container that poses as a small machine", true, machine(400)],
    ["what the kernel of its host uses", false, machine(600, { ...anonymous(370), PageTables: 200 })],
    ["the same, if sysinfo() poses too", false, {}, machine(2000, { MemAvailable: 1700, ...anonymous(300), Hugetlb: 1600 })],
    ["the sockets of a group that poses as the machine", true, { ...machine(600), ...limit(600) }, use({ anon: 300, active_anon: 300, sock: 260 })],
    ["a group in a machine that poses as endless", true, { "proc/meminfo": "MemTotal: 9007199254740991 kB\n", ...limit(400) }, {}, 2000],
    ["a group that an older kind of container cannot see", true, older],
  ];
  for (const [name, expected, ...rest] of CASES)
    test(
      "it is short for " + name + ": " + expected,
      async () => expect(await isShort(...rest)).toBe(expected),
      60_000,
    );

  test("it leaves room for its static workers", async () => {
    await build("workers", "inference", "--with=workers");
    const isShortIn = (exe: string) => isShort(limit(1000), use({ anon: 820, active_anon: 820 }), 0, 2000, 300, exe);
    expect([await isShortIn("./waiting"), await isShortIn("./workers")]).toEqual([false, true]);
  }, 600_000);

  test("it is not short while a quarter of what the others leave is free", async () => {
    expect(await isShort(machine(4000), machine(4000, anonymous(3720)), 0, 4000, 700)).toBe(false);
  }, 60_000);

  test("malloc only gets its thread if the others leave little", async () => {
    await build("engine", "inference");
    async function hasThread(used: number) {
      using root = rootWith(machine(16000, anonymous(used)));
      return (await run(["./engine", "threads"], within(root, 0, 16000))).join().includes("scavenger");
    }
    expect(await Promise.all([100, 14000, 15500].map(hasThread))).toEqual([false, false, true]);
  }, 300_000);

  test.skipIf(release().localeCompare("5.9", "en", { numeric: true }) < 0).each(["parts", "inference"])(
    "the limit is known without a free descriptor, --without %s",
    async without => {
      await build("exhausted", without);
      using root = rootWith(limit(400));
      await using proc = spawnWatched(["sh", "-c", "ulimit -n 100 && exec ./exhausted"], String(directory), {
        ...bunEnv,
        ...within(root, 0),
      });
      const port = parseInt(Buffer.from((await proc.stdout.getReader().read()).value!).toString());
      let size = 0;
      while (!proc.shortages() && size < 400)
        expect(await (await fetch("http://127.0.0.1:" + port)).text()).toBe("EMFILE " + (size += 10));
      expect([proc.shortages() > 0, size > 300]).toEqual([true, true]);
    },
    300_000,
  );

  test.each(["parts", "inference"])(
    "a filter may forbid the way around that, --without %s",
    async without => {
      await Promise.all([build("opener", without), run(["cc", here("scarcity/trap.c"), "-o", "trap"])]);
      expect(await run(["./trap", "./opener"])).toEqual(["100"]);
    },
    300_000,
  );

  describe.each([
    ["nested", 330],
    ["chain", 260],
  ])("%s fits", (name, size) => {
    test.each([
      ["with swap", { ...limit(size / 2), [GROUP + "outer/inner/memory.swap.max"]: bytes(size / 2) }, 2000],
      ["past a soft limit", { ...limit(size), [GROUP + "outer/inner/memory.high"]: bytes(size / 2) }, 0],
    ])(
      "%s",
      async (_, files, swap) => {
        using root = rootWith(files);
        expect(+(await run(["./margins", name, "1"], within(root, swap)))[1]).toBeLessThan(size);
      },
      120_000,
    );
  });

  test("what the kernel has taken of a text is not kept as well", async () => {
    await build("stalled", "inference");
    const all = await Promise.all(["bytes", "texts", "same"].map(kind => run(["./stalled", kind])));
    expect(all.map(([, isRight]) => isRight)).toEqual(["true", "true", "true"]);
    const [bytes, texts, same] = all.map(([size]) => +size);
    expect(texts).toBeLessThan(bytes + 20);
    expect(same).toBeLessThan(30);
  }, 300_000);

  test.each(["parts", "parts,closed"])(
    "an idle server gives back garbage that takes much of its memory, --without %s",
    async without => {
      await build("spike", without);
      const after = async (held: number, size: number, seconds: number) =>
        (await run(["./spike", String(held), String(seconds)], { BUN_STATIC_MEMORY_MB: String(size) }))[0];
      const all = await Promise.all([after(250, 600, 60), after(250, 4000, 8), after(500, 1700, 8)]);
      expect(all).toEqual(["freed", "kept", "kept"]);
      // At some sizes, the image has just been searched when the list is dropped.
      const sizes = [225, 300, 325, 350];
      expect(await Promise.all(sizes.map(held => after(held, 600, 60)))).toEqual(sizes.map(() => "freed"));
    },
    300_000,
  );
});
