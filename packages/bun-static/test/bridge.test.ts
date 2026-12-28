import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir, tls } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

async function run(...cmd: string[]) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: { ...bunEnv, IDENTITY: JSON.stringify(tls) } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
const MODES = {
  closed: { flags: ["--without", "parts"], note: /^\d+ functions;/ },
  open: { flags: ["--without", "closed"], note: /^some objects are dynamic/ },
  parts: { flags: ["--without", "inference"], note: /compiled in parts/ },
};

describe.concurrent.skipIf(!hasTier)("the bridge", () => {
  test.each([
    ["plain", "closed"],
    ["plain", "open"],
    ["plain", "parts"],
    ["trees", "open"],
    ["trees", "parts"],
    ["originals", "open"],
    ["natives", "open"],
    ["natives", "parts"],
    ["printing", "open"],
    ["printing", "parts"],
    ["values", "open"],
    ["values", "parts"],
    ["realms", "open"],
    ["realms", "parts"],
    ["namespaces", "parts"],
    ["missing", "parts"],
    ["network", "parts"],
    ["spelled", "open"],
    ["patches", "open"],
    ["twins", "open"],
    ["itself", "open"],
    ["delegates", "closed"],
    ["statements", "open"],
    ["statements", "parts"],
    ["unfinished", "closed"],
    ["unfinished", "open"],
    ["json", "closed"],
    ["json", "open"],
    ["json", "parts"],
    ["sizes", "closed"],
    ["sizes", "open"],
    ["rewrites", "parts"],
  ] as const)("%s, %s", async (name, mode) => {
    using directory = tempDir("bun-static-bridge", {});
    const [entry, exe] = [join(import.meta.dir, `bridge/${name}.js`), `${directory}/main`];
    const expected = await run(bunExe(), entry);
    expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
    const { flags, note } = MODES[mode];
    const build = await run(bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, "--check", ...flags);
    expect(build).toMatchObject({ stdout: expect.stringMatching(note), exitCode: 0 });
    expect(await run(exe)).toEqual(expected);
  });

  test("a serializer gets no wrapper for each object of a tree", async () => {
    using directory = tempDir("bun-static-bridge", {});
    const [entry, exe] = [join(import.meta.dir, "bridge/trees.js"), `${directory}/main`];
    const build = await run(bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, ...MODES.open.flags);
    expect(build).toMatchObject({ stdout: expect.stringMatching(MODES.open.note), exitCode: 0 });
    const { stdout, stderr } = await run("env", "BUN_STATIC_STATS=requests", exe, "counted");
    expect(stdout).toBe((await run(bunExe(), entry, "counted")).stdout);
    expect(stderr.split("\n").length).toBeLessThan(500);
  });

  test("AOT applies an array with its present length", async () => {
    using directory = tempDir("bun-static-bridge", { rules: "aot hold" });
    const [entry, exe] = [join(import.meta.dir, "bridge/applied.js"), `${directory}/main`];
    const flags = ["--check", "--signatures", `${directory}/rules`];
    const build = await run(bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, ...flags);
    expect(build).toMatchObject({ stdout: expect.stringContaining("hold"), exitCode: 0 });
    expect(await run(exe)).toEqual({ stdout: (await run(bunExe(), entry)).stdout, stderr: "", exitCode: 0 });
  });

  test.each(["open", "parts"] as const)("joint collections do not put off the engine's full ones, %s", async mode => {
    using directory = tempDir("bun-static-bridge", {});
    const [entry, exe] = [join(import.meta.dir, "bridge/aging.js"), `${directory}/main`];
    const build = await run(bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, ...MODES[mode].flags);
    expect(build).toMatchObject({ exitCode: 0 });
    const { stdout, exitCode } = await run(exe);
    if (!isASAN) expect(parseInt(stdout)).toBeLessThan(18);
    expect(exitCode).toBe(0);
  });

  test.skipIf(isASAN).each(["closed", "open"] as const)("a small server gathers little old garbage, %s", async mode => {
    using directory = tempDir("bun-static-bridge", {});
    const [entry, exe] = [join(import.meta.dir, "joint/small-server.js"), `${directory}/main`];
    const flags = ["--without", mode === "open" ? "closed,parts" : "parts"];
    const build = await run(bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, ...flags);
    expect(build).toMatchObject({ stdout: expect.stringMatching(MODES[mode].note), exitCode: 0 });
    async function growth() {
      await using server = Bun.spawn({ cmd: [exe], env: { ...bunEnv, BUN_GARBAGE_COLLECTOR_LEVEL: "0" } });
      const port = parseInt(Buffer.from((await server.stdout.getReader().read()).value!).toString());
      const ask = async (path: string) => (await fetch(`http://127.0.0.1:${port}${path}`)).text();
      const kilobytes: number[] = [];
      while (kilobytes.length < 200) {
        for (let n = 0; n < 100; n++) await ask("/?n=" + n);
        kilobytes.push(+(await ask("/size")));
      }
      return Math.max(...kilobytes) - kilobytes[0];
    }
    // One collection that comes late makes the peak.
    expect(Math.min(await growth(), await growth(), await growth())).toBeLessThan(8000);
  });

  test.each(["open", "parts"] as const)("cycles are freed early while the heaps are small, %s", async mode => {
    using directory = tempDir("bun-static-bridge", {});
    const [entry, exe] = [join(import.meta.dir, "bridge/cycles.js"), `${directory}/main`];
    const { flags, note } = MODES[mode];
    const build = await run(bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, ...flags);
    expect(build).toMatchObject({ stdout: expect.stringMatching(note), exitCode: 0 });
    const { stdout, ...rest } = await run(exe);
    expect(rest).toEqual({ stderr: "", exitCode: 0 });
    const { amongOthers, small, large } = JSON.parse(stdout);
    expect(amongOthers).toBeLessThan(4);
    expect(small).toBeLessThan(4000);
    expect(large).toBeGreaterThan(4000);
  });

  async function resultOf(file: string, mode: "open" | "parts", ...args: string[]) {
    using directory = tempDir("bun-static-bridge", {});
    const [entry, exe] = [join(import.meta.dir, "bridge", file), `${directory}/main`];
    const { flags, note } = MODES[mode];
    const build = await run(bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, ...flags);
    expect(build).toMatchObject({ stdout: expect.stringMatching(note), exitCode: 0 });
    const { stdout, ...rest } = await run(exe, ...args);
    expect(rest).toEqual({ stderr: "", exitCode: 0 });
    return JSON.parse(stdout);
  }

  test.each(["open", "parts"] as const)("joint collections come before the engine's own, %s", async mode => {
    expect(await resultOf("aging.js", mode, "24000")).toBeLessThan(isASAN ? Infinity : 22);
  });

  test.each(["open", "parts"] as const)("tracing finds the paths of random graphs, %s", async mode => {
    const { live, lost, dead, kept } = await resultOf("graphs.js", mode);
    expect(lost).toBe(0);
    expect(Math.min(live, dead)).toBeGreaterThan(1000);
    expect(kept).toBeLessThan(dead / 100);
  });

  test.each(["open", "parts"] as const)("cycles go about as soon as the engine's own garbage, %s", async mode => {
    expect(await resultOf("pauses.js", mode)).toBeLessThan(3);
  });

  test.each(["open", "parts"] as const)("the cycles of a script go without a full collection, %s", async mode => {
    const { long, sum } = await resultOf("script-pauses.js", mode);
    expect(sum).toBe(8000 * 4950);
    expect(long).toBeLessThan(5);
  });

  test.each(["open", "parts"] as const)("contexts that are used once go early, %s", async mode => {
    expect(await resultOf("contexts.js", mode)).toBeLessThan(isASAN ? Infinity : 55);
  });

  test("a WeakRef does not bring back what tracing has freed", async () => {
    const { cleared, ...rest } = await resultOf("targets.js", "parts");
    expect(rest).toMatchObject({ broken: 0, lost: 0 });
    expect(cleared).toBeGreaterThan(1000);
  });

  test.each(["closed", "open", "parts"] as const)("cycles do not each mark a large heap, %s", async mode => {
    const { long, sum } = await resultOf("host-pauses.js", mode);
    expect(sum).toBe(8000 * 4950);
    expect(long).toBeLessThan(5);
  });

  test("the lists that tracing makes keep no cycles alive", async () => {
    expect(await resultOf("first.js", "open")).toBeLessThan(100);
  });

  test.each(["open", "parts"] as const)("tracing does not copy what only the engine holds, %s", async mode => {
    const { cycles, megabytes } = await resultOf("held.js", mode);
    expect(cycles).toBeLessThan(10);
    expect(megabytes).toBeLessThan(65);
  });

  async function countCollections(name: string) {
    using directory = tempDir("bun-static-bridge", {});
    const [entry, exe] = [join(import.meta.dir, `bridge/${name}.js`), `${directory}/main`];
    const build = await run(bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, ...MODES.open.flags);
    expect(build).toMatchObject({ stdout: expect.stringMatching(MODES.open.note), exitCode: 0 });
    // The collections that the engine begins by itself would end in any round.
    const { stdout, ...rest } = await run("env", "BUN_JSC_useConcurrentGC=0", "BUN_GC_TIMER_DISABLE=1", exe);
    expect(rest).toEqual({ stderr: "", exitCode: 0 });
    return JSON.parse(stdout);
  }

  test("slow young collections do not come early", async () => {
    // It is 98 if their time does not count, and otherwise about 65 on a fast machine.
    const { count, time } = await countCollections("young");
    expect(count).toBeWithin(20, 70 + time / 100);
  });

  test("a single slow young collection does not put off the next", async () => {
    // It is 16 if both are early, and 29 if only the first is.
    expect(await countCollections("slow-once")).toBeLessThan(23);
  });
});

describe.concurrent.skipIf(!hasTier).each(["parts", "inference"])("the engine's collections without %s", without => {
  /** Returns the kind of each, and the KB that the engine has counted since the last. */
  async function collectionsOf(name: string, prefix: string, ...args: string[]) {
    const source = await Bun.file(join(import.meta.dir, "bridge", name)).text();
    using directory = tempDir("bun-static-bridge", { "main.js": prefix + source });
    const [cli, exe] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
    expect(await run(bunExe(), cli, `${exe}.js`, "-o", exe, "--without", without)).toMatchObject({ exitCode: 0 });
    const { stderr, ...rest } = await run("env", "BUN_JSC_logGC=1", "BUN_GARBAGE_COLLECTOR_LEVEL=0", exe, ...args);
    expect(rest).toEqual({ stdout: (await run(bunExe(), `${exe}.js`, ...args)).stdout, exitCode: 0 });
    return Array.from(stderr.matchAll(/=> (Eden|Full)Collection, ca=(\d+)/g), ([, kind, size]) => ({ kind, size }));
  }

  test.each([
    ["of the engine", ""],
    [
      "of the program",
      "new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 2, 8, 1, 1, 97, 1, 98, 2, 0, 1])), { a: { b: new WebAssembly.Memory({ initial: 1 }) } });",
    ],
    ["beside another realm", 'import vm from "node:vm"; vm.runInNewContext("x.y", { x: {} });'],
  ])("do not come with each view of a memory %s", async (_, prefix) => {
    expect((await collectionsOf("same-bytes.js", prefix)).length).toBeWithin(1, 80);
  });

  test("are not brought on by large buffers of the program", async () => {
    const all = await collectionsOf("fresh-bytes.js", "");
    expect(all).not.toBeEmpty();
    expect(all.filter(({ size }) => +size > 1000).length).toBeLessThan(20);
  });

  test("are not all full if it keeps the latest of those", async () => {
    const all = await collectionsOf("fresh-bytes.js", "", "kept");
    expect(all.filter(({ kind }) => kind === "Full").length).toBeWithin(1, 350);
  });
});
