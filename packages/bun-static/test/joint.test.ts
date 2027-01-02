// One joint collection frees what a model says is unreachable, and nothing else. See static_tier/joint.h.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { judge } from "./joint/judge.mjs";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

describe.skipIf(!hasTier || isASAN).each(["parts", "inference"])("graphs over both heaps, --without %s", without => {
  test.each(["builtins", "script", "realm"])(
    "%s",
    async name => {
      using directory = tempDir("bun-static-joint", {});
      async function run(cmd: string[], env = {}) {
        await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env: { ...bunEnv, ...env } });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
        return stdout;
      }
      const [cli, source] = [join(import.meta.dir, "../cli.ts"), join(import.meta.dir, "joint", name + ".mjs")];
      await run([bunExe(), cli, source, "-o", "main", "--check", "--without", without]);
      for (const seed of ["0", "2", "3"]) {
        const result = judge(
          await run(["./main", seed, "100"], { BUN_STATIC_LIST_MARKED: "1", BUN_STATIC_STRESS: seed }),
        );
        expect(result).toMatchObject({ censuses: 100, lost: 0 });
        // The stacks are scanned conservatively.
        expect(result.exact).toBeGreaterThan(90);
        expect(result.lasting).toBeLessThan(5);
      }
      // The engine then makes a full collection of what was meant to be young.
      const env = { BUN_STATIC_LIST_MARKED: "1", BUN_STATIC_STRESS: "2", BUN_JSC_useGenerationalGC: "0" };
      expect(judge(await run(["./main", "4", "100"], env))).toMatchObject({ censuses: 100, lost: 0 });
    },
    600_000,
  );

  test("with WeakRefs and registries", async () => {
    using directory = tempDir("bun-static-joint", {});
    const $ = new Bun.$.Shell().cwd(String(directory)).env(bunEnv);
    const [cli, source] = [join(import.meta.dir, "../cli.ts"), join(import.meta.dir, "joint/weak.mjs")];
    await $`${bunExe()} ${cli} ${source} -o main --check --without ${without}`.quiet();
    for (const seed of [0, 2, 3]) {
      const lines = await $`BUN_STATIC_STRESS=${seed} ./main ${seed} 100`.text();
      const { made, left, waiting } = JSON.parse(lines.trim().split("\n").at(-1)!);
      expect(made).toBeGreaterThan(2000);
      // The stacks are scanned conservatively.
      expect(Math.max(left, waiting)).toBeLessThan(100);
    }
  }, 600_000);

  test.skipIf(without !== "inference")(
    "with symbols as targets",
    async () => {
      using directory = tempDir("bun-static-joint", {});
      const $ = new Bun.$.Shell().cwd(String(directory)).env(bunEnv);
      const [cli, source] = [join(import.meta.dir, "../cli.ts"), join(import.meta.dir, "joint/weak-symbols.mjs")];
      await $`${bunExe()} ${cli} ${source} -o main --without ${without}`.quiet();
      for (const seed of [1, 2, 3, 4]) {
        const { made, called } = await $`./main ${seed} 100000`.json();
        expect(called).toBeGreaterThan(made / 2);
      }
    },
    600_000,
  );

  test("rings through pending promises", async () => {
    using directory = tempDir("bun-static-joint", {});
    async function run(cmd: string[], env = {}) {
      await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env: { ...bunEnv, ...env } });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout, stderr, exitCode };
    }
    const [cli, source] = [join(import.meta.dir, "../cli.ts"), join(import.meta.dir, "joint/promises.mjs")];
    const built = await run([bunExe(), cli, source, "-o", "main", "--check", "--without", without]);
    expect(built).toMatchObject({ exitCode: 0 });
    for (const seed of ["0", "2", "3"]) {
      const result = await run(["./main", seed], { BUN_STATIC_STRESS: seed });
      expect(result).toEqual({ stdout: "freed\n100\n", stderr: "", exitCode: 0 });
    }
  }, 600_000);
});

describe.skipIf(!hasTier || isASAN).each(["parts", "inference"])(
  "a lost wrapper does not show, --without %s",
  without => {
    test.concurrent.each([
      "joint/tied.mjs",
      "joint/tied-open.mjs",
      "joint/tied-files.mjs",
      "joint/owners.mjs",
      "spelled/shown-methods.js",
    ])(
      "%s",
      async name => {
        using directory = tempDir("bun-static-joint", {});
        async function run(cmd: string[], env = {}) {
          await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env: { ...bunEnv, ...env } });
          const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
          expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
          return stdout;
        }
        const [cli, source] = [join(import.meta.dir, "../cli.ts"), join(import.meta.dir, name)];
        await run([bunExe(), cli, source, "-o", "main", "--check", "--without", without]);
        // With these, shown-methods.js prints through the engine.
        const args = ["2", "wild"];
        const output = (env = {}) => run(["./main", ...args], { BUN_STATIC_STRESS: "0", ...env });
        const expected = await output({ BUN_JSC_useGC: "0" });
        if (name === "joint/owners.mjs") expect(expected).toContain("url.searchParams strong 2 true");
        else expect(expected).toBe(await run([bunExe(), source, ...args]));
        expect(await output({ COLLECTS: "jointly" })).toBe(expected);
        if (name.includes("tied")) expect(await output({ COLLECTS: "young" })).toBe(expected);
        expect(await output({ BUN_STATIC_DROP: name === "joint/owners.mjs" ? "1" : "100" })).toBe(expected);
      },
      600_000,
    );
  },
);

describe.skipIf(!hasTier || isASAN)("tied wrappers", () => {
  async function numberOf(name: string, args: number[] = [], env = {}) {
    using directory = tempDir("bun-static-joint", {});
    async function run(cmd: string[], env = {}) {
      await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env: { ...bunEnv, ...env } });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
      return stdout;
    }
    const [cli, source] = [join(import.meta.dir, "../cli.ts"), join(import.meta.dir, "joint", name + ".mjs")];
    await run([bunExe(), cli, source, "-o", "main", "--without", "parts"]);
    return parseFloat(await run(["./main", ...args.map(String)], env));
  }

  test("a young collection that the engine makes full keeps the old ones", async () => {
    expect(await numberOf("unasked", [], { BUN_JSC_useGenerationalGC: "0" })).toBe(100);
  }, 600_000);

  test("the weak handles of one are not read for each of its neighbors", async () => {
    expect(await numberOf("pauses", [0, 30000, 500])).toBeLessThan(6);
  }, 600_000);

  test("old weak keys are not looked up", async () => {
    expect(await numberOf("pauses", [100000, 0, 9000])).toBeLessThan(3);
  }, 600_000);

  test("the copy of a file does not stay if it has no state", async () => {
    expect(await numberOf("fresh-files")).toBeLessThan(0.1);
  }, 600_000);
});

test.skipIf(!hasTier || isASAN)(
  "a chain is followed right after a heap snapshot",
  async () => {
    using directory = tempDir("bun-static-joint", {});
    async function run(...cmd: string[]) {
      await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env: bunEnv });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout, stderr, exitCode };
    }
    const [cli, source] = [join(import.meta.dir, "../cli.ts"), join(import.meta.dir, "joint/snapshot.mjs")];
    expect(await run(bunExe(), cli, source, "-o", "main", "--without", "inference")).toMatchObject({ exitCode: 0 });
    for (let n = 0; n < 5; n++) expect(await run("./main")).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
  },
  600_000,
);

test.skipIf(!hasTier || isASAN)(
  "idle parameters get their remains before a collection starts another",
  async () => {
    using directory = tempDir("bun-static-joint", {});
    async function run(cmd: string[], env = {}) {
      await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env: { ...bunEnv, ...env } });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout, stderr, exitCode };
    }
    const [cli, source] = [join(import.meta.dir, "../cli.ts"), join(import.meta.dir, "joint/idle.mjs")];
    const built = await run([bunExe(), cli, source, "-o", "main", "--check", "--without", "inference"]);
    expect(built).toMatchObject({ exitCode: 0 });
    for (let seed = 2; seed < 18; seed++)
      expect(await run(["./main"], { BUN_STATIC_STRESS: `${seed}` })).toEqual({
        stdout: "4000\n",
        stderr: "",
        exitCode: 0,
      });
  },
  600_000,
);

test.skipIf(!hasTier || isASAN).each(["parts", "inference"])(
  "a search for symbols keeps the engine's objects in their entries, --without %s",
  async without => {
    using directory = tempDir("bun-static-joint", {});
    async function run(cmd: string[], env = {}) {
      await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env: { ...bunEnv, ...env } });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout, stderr, exitCode };
    }
    const [cli, source] = [join(import.meta.dir, "../cli.ts"), join(import.meta.dir, "joint/symbols.mjs")];
    const build = [bunExe(), cli, source, "-o", "main", "--without", without];
    expect(await run(build)).toMatchObject({ exitCode: 0 });
    for (let limit = 30; limit < 70; limit += 5) {
      const result = await run(["./main", "10000"], { BUN_STATIC_MEMORY_MB: `${limit}` });
      expect(result).toEqual({ stdout: "0 10000\n", stderr: "", exitCode: 0 });
    }
    expect(await run([...build, "--check"])).toMatchObject({ exitCode: 0 });
    for (let seed = 2; seed < 18; seed++) {
      const result = await run(["./main", "200"], { BUN_STATIC_STRESS: `${seed}` });
      expect(result).toEqual({ stdout: "0 200\n", stderr: "", exitCode: 0 });
    }
  },
  600_000,
);

test.skipIf(!hasTier || isASAN)(
  "detached views do not bring about full collections of the engine",
  async () => {
    using directory = tempDir("bun-static-joint", {});
    async function run(cmd: string[], env = {}) {
      await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env: { ...bunEnv, ...env } });
      const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
      return stderr;
    }
    const [cli, source] = [join(import.meta.dir, "../cli.ts"), join(import.meta.dir, "joint/detached.mjs")];
    await run([bunExe(), cli, source, "-o", "main", "--without", "inference"]);
    for (const how of ["given away", "left behind"]) {
      const log = await run(["./main", how], { BUN_JSC_logGC: "1", BUN_GARBAGE_COLLECTOR_LEVEL: "0" });
      expect(log.split("FullCollection").length - 1, how).toBeLessThan(20);
    }
  },
  600_000,
);
