// Data that dies while a program allocates next to nothing. See lull.h.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

describe.skipIf(!hasTier || isASAN).each(["parts", "parts,closed", "inference"])("--without %s", without => {
  async function build(name: string, flags: string[] = [], env = bunEnv) {
    const directory = tempDir("bun-static-dropped", {});
    const [cli, source] = ["../cli.ts", "scarcity/" + name + ".mjs"].map(path => join(import.meta.dir, path));
    const cmd = [bunExe(), cli, source, "-o", "main", "--without", without, ...flags];
    await using proc = Bun.spawn({ cmd, cwd: String(directory), env, stdout: "ignore", stderr: "pipe" });
    expect({ stderr: await proc.stderr.text(), exitCode: await proc.exited }).toMatchObject({ exitCode: 0 });
    return directory;
  }
  async function start(cwd: unknown, limit: number, ...args: string[]) {
    const proc = Bun.spawn({
      cmd: ["./main", ...args],
      cwd: String(cwd),
      env: { ...bunEnv, BUN_STATIC_MEMORY_MB: String(limit) },
    });
    const printed = parseInt(Buffer.from((await proc.stdout.getReader().read()).value!).toString());
    const get = async (step: string) => (await fetch(`http://127.0.0.1:${printed}/${step}`)).json();
    const size = (label = "RssAnon:") =>
      parseInt(readFileSync(`/proc/${proc.pid}/status`, "utf8").split(label)[1]) >> 10;
    return Object.assign(proc, { printed, get, size });
  }
  async function expectToShrink(size: () => number, meanwhile = async () => {}, goal = 120) {
    for (const end = Date.now() + 60_000; size() >= goal && Date.now() < end; await Bun.sleep(700)) await meanwhile();
    expect(size()).toBeLessThan(goal);
  }

  test.concurrent(
    "a server gives back a dropped cache while light requests keep coming",
    async () => {
      using cwd = await build("dropping-server");
      await using server = await start(cwd, 1600);
      while (server.size() < 300) await server.get("fill");
      expect(await server.get("drop")).toBe(31);
      await expectToShrink(server.size, () => server.get("work"));
      await server.get("stop");
      expect(await server.exited).toBe(0);
    },
    300_000,
  );

  test.concurrent(
    "so does a program that only has a timer",
    async () => {
      using cwd = await build("dropping-job");
      // In parts, one that waits all the time would get a rest.
      await using job = await start(cwd, 1000, without === "inference" ? "400" : "1e6");
      expect(job.printed).toBe(31);
      await expectToShrink(job.size);
    },
    300_000,
  );

  test.concurrent.if(without !== "inference")(
    "and one that always has an immediate or a task",
    async () => {
      using cwd = await build("restless-job");
      await Promise.all(
        ["short", "long", "tasks"].map(async kind => {
          await using job = await start(cwd, 1000, kind, import.meta.path);
          expect(job.printed).toBe(31);
          await expectToShrink(job.size);
          // The garbage of its turns does not take that memory again.
          for (let n = 0; n < 50; n++, await Bun.sleep(100)) expect(job.size(), kind).toBeLessThan(120);
        }),
      );
    },
    300_000,
  );

  // In parts, it would get a rest.
  test.concurrent.if(without !== "inference")(
    "one whose data is alive is not stopped for a collection",
    async () => {
      using cwd = await build("keeping-job");
      await using job = await start(cwd, 1600);
      expect(job.printed).toBe(50);
      const before = job.size();
      // Nothing else shows that it has looked.
      await Bun.sleep(14_000);
      expect(job.size()).toBeGreaterThan(before - 35);
    },
    300_000,
  );

  test.concurrent(
    "nor is one whose data is in an async function",
    async () => {
      using cwd = await build("awaiting-job");
      await using job = await start(cwd, 1600);
      expect(job.printed).toBe(50);
      const before = job.size();
      await Bun.sleep(16_000);
      expect(job.size()).toBeGreaterThan(before - 35);
    },
    300_000,
  );

  test.concurrent(
    "weak maps and objects of the engine only cause a collection once they are dropped",
    async () => {
      using cwd = await build("holding-job");
      await Promise.all(
        ["weak", "blobs", "weak entries", "weak map", "blobs entries"].map(async args => {
          await using job = await start(cwd, 2000, ...args.split(" "));
          expect(job.printed).toBe(50);
          if (args.includes(" ")) return await expectToShrink(job.size);
          const before = job.size();
          await Bun.sleep(14_000);
          expect(job.size(), args).toBeGreaterThan(before - 35);
        }),
      );
    },
    300_000,
  );

  test.concurrent.if(without !== "parts")(
    "a program that only waits loses the targets of its WeakRefs, and its registries call back",
    async () => {
      using cwd = await build("weak-job");
      await Promise.all(
        ["references own", "references engine", "registry own", "registry engine"].map(async args => {
          await using job = await start(cwd, 1000, without === "inference" ? "400" : "1e6", ...args.split(" "));
          expect(job.printed).toBe(10);
          if (args.startsWith("references")) return await expectToShrink(job.size);
          for (const end = Date.now() + 60_000; job.exitCode === null && Date.now() < end;) await Bun.sleep(200);
          expect(job.exitCode, args).toBe(7);
        }),
      );
    },
    300_000,
  );

  test.concurrent.if(without !== "parts")(
    "the targets of a few WeakRefs make room for one long job",
    async () => {
      using cwd = await build("swapping-job");
      for (const home of ["own", "engine"]) {
        await using job = await start(cwd, 520, home);
        expect(job.printed, home).toBeLessThan(520);
      }
    },
    300_000,
  );

  test.concurrent(
    "a look does not make a table of the build resident",
    async () => {
      using cwd = await build("table-job", without === "inference" ? ["--sealed"] : []);
      await using job = await start(cwd, 300);
      expect(job.printed).toBe(44);
      const mapped = () => job.size("VmRSS:") - job.size();
      await Bun.sleep(6_000);
      const before = mapped();
      await Bun.sleep(8_000);
      expect(mapped()).toBeLessThan(before + 4);
    },
    300_000,
  );

  test.concurrent.if(without === "inference")(
    "nor does it bring back what a rest has dropped",
    async () => {
      using cwd = await build("keeping-job");
      await using job = await start(cwd, 1600);
      await Bun.sleep(9_000);
      const before = job.size();
      await Bun.sleep(5_000);
      for (let tries = 30; job.size() > before + 2 && tries--;) await Bun.sleep(300);
      expect(job.size()).toBeLessThanOrEqual(before + 2);
    },
    300_000,
  );

  test.concurrent.if(without === "inference")(
    "fractions in a list of the build do not hide what has been dropped",
    async () => {
      using cwd = await build("sampling-job", ["--sealed"]);
      await using job = await start(cwd, 150);
      expect(job.printed).toBe(29);
      // It takes 28 MB with the chains and 3 MB without, and they may be gone already.
      await expectToShrink(job.size, undefined, Math.max(job.size() - 12, 10));
    },
    300_000,
  );

  test.concurrent.if(without === "parts")(
    "long turns do not hold up the look",
    async () => {
      using cwd = await build("toiling-job");
      await using job = await start(cwd, 2000);
      expect(job.printed).toBe(200);
      const kept = job.size() - 200;
      await expectToShrink(() => job.size() - kept);
    },
    300_000,
  );

  test.concurrent(
    "a look survives stale addresses, also in the upper heap",
    async () => {
      using cwd = await build("churning-job", ["--check"], { ...bunEnv, BUN_STATIC_UPPER_HEAP: "soon" });
      for (let seed = 0; seed < 8; seed++) {
        const env = { ...bunEnv, BUN_STATIC_UPPER_SEED: String(seed), BUN_STATIC_STRESS: String(4 * seed + 3) };
        await using job = Bun.spawn({ cmd: ["./main"], cwd: String(cwd), env, stderr: "ignore" });
        expect([seed, await job.stdout.text(), await job.exited]).toEqual([seed, "97000\n", 0]);
      }
    },
    300_000,
  );

  test.concurrent.if(without === "inference")(
    "and numbers where a list has been",
    async () => {
      using cwd = await build("reusing-job", ["--check"], { ...bunEnv, BUN_STATIC_UPPER_HEAP: "always" });
      for (const seed of ["7", "11", "15", "19"]) {
        const env = { ...bunEnv, BUN_STATIC_UPPER_SEED: String(2 ** 32 + (64 << 20)), BUN_STATIC_STRESS: seed };
        await using job = Bun.spawn({ cmd: ["./main"], cwd: String(cwd), env, stderr: "ignore" });
        expect([await job.stdout.text(), await job.exited]).toEqual(["6000\n", 0]);
      }
    },
    300_000,
  );

  test.concurrent.if(without !== "inference")(
    "what is replaced may lead to an object with methods",
    async () => {
      using cwd = await build("first-logger");
      await using job = await start(cwd, 1000);
      expect([job.printed, await job.exited]).toEqual([1, 0]);
    },
    300_000,
  );

  test.concurrent.if(without !== "inference")(
    "a collection of the build can be replaced",
    async () => {
      using cwd = await build("first-caches");
      await Promise.all(
        ["map", "set", "store", "optional", "keys"].map(async kind => {
          await using job = await start(cwd, 1400, kind);
          expect(job.printed).toBe(250);
          await expectToShrink(job.size);
        }),
      );
    },
    300_000,
  );

  test.concurrent.if(without !== "inference")(
    "a dead list of the image goes with what a long turn has left",
    async () => {
      using cwd = await build("first-list");
      await using server = await start(cwd, 512);
      expect([await server.get("fill"), await server.get("drop")]).toEqual([1, 0]);
      for (let n = 0; n < 10; n++) await server.get("look");
      expect(server.size()).toBeLessThan(180);
    },
    300_000,
  );
});
