import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier, targetsASAN } from "./tier";

const spawn = (cmd: string[], variables = {}) =>
  Bun.spawn({ cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd, stderr: "pipe", env: { ...bunEnv, ...variables } });

async function run(cmd: string[], variables = {}) {
  await using proc = spawn(cmd, variables);
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ cmd, stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return { stdout, stderr };
}

async function build(name: string, directory: string, ...flags: string[]) {
  const [source, output] = [resolve(import.meta.dir, "static-workers", name), join(directory, "main")];
  const cli = join(import.meta.dir, "../cli.ts");
  expect((await run([bunExe(), cli, source, "-o", output, "--with=workers", ...flags])).stdout).toContain("is static");
  return [source, output];
}

const needsEngine = (name: string) => name.startsWith("engine");

async function compareAll(source: string, output: string, variables = {}) {
  for (const name of (await run([bunExe(), source])).stdout.trim().split(" ")) {
    const expected = await run([bunExe(), source, name]);
    expect({ name, ...(await run([output, name], variables)) }).toEqual({ name, ...expected });
  }
}

const childrenOf = (pid: number | string) =>
  readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8").match(/\d+/g) ?? [];

describe.concurrent.skipIf(!hasTier)("static workers", () => {
  test.each(["--check", "--sealed"])("do what Bun's do, without the engine (%s)", async flag => {
    using directory = tempDir("bun-static-workers", {});
    const [source, output] = await build("main.mjs", String(directory), flag);
    await compareAll(source, output);
    for (const name of (await run([output])).stdout.trim().split(" ")) {
      const { stderr } = await run([output, name], { BUN_STATIC_STATS: "1" });
      expect([name, stderr.includes("starting the engine")]).toEqual([name, needsEngine(name)]);
    }
    await compareAll(source, output, { BUN_STATIC_STRESS: "500" });
  });

  test("add to a profile", async () => {
    using directory = tempDir("bun-static-workers", {});
    const profile = join(String(directory), "profile");
    await compareAll(...((await build("main.mjs", String(directory), "--record", profile)) as [string, string]));
    await compareAll(...((await build("main.mjs", String(directory), "--profile", profile)) as [string, string]));
  });

  test("leave it to the engine where there can be none", async () => {
    using directory = tempDir("bun-static-workers", {});
    const [source, output] = await build("main.mjs", String(directory));
    for (const name of ["endings", "stops", "facts", "shared", "synchronous", "nested", "stdio", "broadcast"])
      expect(await run([output, name], { BUN_STATIC_WORKERS: "engine" })).toEqual(await run([bunExe(), source, name]));
  });

  test("may start at the entry", async () => {
    using directory = tempDir("bun-static-workers", {});
    const [source, output] = await build("itself.mjs", String(directory), "--verify-prebuilt", "--sealed");
    const { stdout, stderr } = await run([output], { BUN_STATIC_STATS: "1" });
    expect(stdout).toBe((await run([bunExe(), source])).stdout);
    expect(stderr).not.toContain("starting the engine");
  });

  // AddressSanitizer has its shadow there.
  test
    .skipIf(isASAN || targetsASAN)
    .each([
      { BUN_STATIC_LOWER_HEAP: "6" },
      { BUN_STATIC_UPPER_HEAP: "always" },
      { BUN_STATIC_LOWER_HEAP: "6", BUN_STATIC_ACT_LARGE: "1" },
    ])("go on in the upper heap %j", async variables => {
    using directory = tempDir("bun-static-workers", {});
    const [source, output] = [join(import.meta.dir, "static-workers/upper.mjs"), `${directory}/main`];
    await run([bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", output, "--with=workers"], variables);
    for (const filler of ["main", "worker", "none"]) {
      const { stdout, stderr } = await run([output, "30", filler], { BUN_STATIC_STATS: "1" });
      expect(stdout).toBe((await run([bunExe(), source, "30", filler])).stdout);
      expect(stderr).not.toContain("starting the engine");
    }
  });

  test("clone as Bun does, whatever getters do", async () => {
    const scene = JSON.stringify(join(import.meta.dir, "scenes/clones.mjs"));
    using directory = tempDir("bun-static-workers", {
      "worker.mjs": "",
      "main.mjs": `import ${scene};
        new Worker(new URL("./worker.mjs", import.meta.url));
        const { port1 } = new MessageChannel();
        console.log(structuredClone(port1, { transfer: [port1] }) === port1);
        const { port1: near, port2: far } = new MessageChannel();
        far.onmessage = ({ data }) => (console.log(data), far.close());
        near.postMessage(new Uint8Array(Object.setPrototypeOf(Uint8Array.of(1, 2).buffer, null)));`,
    });
    const [source, output] = await build(`${directory}/main.mjs`, String(directory), "--check");
    for (const way of ["clone", "transfer", "port"])
      for (const oddity of "012") {
        const { stdout } = await run([bunExe(), source, way, oddity]);
        for (const variables of [{}, { BUN_STATIC_WORKERS: "engine" }])
          expect((await run([output, way, oddity], variables)).stdout).toBe(stdout);
      }
  });

  test("clone after the prototypes have been changed", async () => {
    using directory = tempDir("bun-static-workers", {
      "worker.mjs": "",
      "change.mjs": "Array.prototype[7] = 1; delete Array.prototype[7];",
      "main.mjs": `import "./change.mjs";
        import ${JSON.stringify(join(import.meta.dir, "scenes/clones.mjs"))};
        new Worker(new URL("./worker.mjs", import.meta.url));
        const view = new BigInt64Array(2);
        Object.prototype.get = () => {};
        view.key = new Proxy(view, {})[1] = 1n;
        const entries = Object.entries(view);
        delete Object.prototype.get;
        console.log(entries);`,
    });
    const [source, output] = await build(`${directory}/main.mjs`, String(directory), "--check");
    for (const oddity of "012")
      expect((await run([output, "port", oddity])).stdout).toBe((await run([bunExe(), source, "port", oddity])).stdout);
  });

  test("bear with replaced built-ins", async () => {
    using directory = tempDir("bun-static-workers", {});
    const [source, output] = await build("patched.mjs", String(directory), "--check");
    expect(await run([output])).toEqual(await run([bunExe(), source]));
  });

  test("have the paths of inherited descriptors, and keep a backlog together", async () => {
    using directory = tempDir("bun-static-workers", {});
    const [, output] = await build("main.mjs", String(directory));
    const { stdout } = await run(["sh", "-c", 'printf piped | "$0" inherited 9<&0', output]);
    expect(stdout).toMatch(/^message piped\nmessage Error: ELOOP.*\nexit 0 -1\n$/);
    expect((await run([output, "backlog"])).stdout).toBe("2000 true\n5000 true\n");
  });

  test("wait for their writes when they exit, but not for their reads", async () => {
    using directory = tempDir("bun-static-workers", {});
    const [, output] = await build("main.mjs", String(directory), "--file-calls=threads");
    expect((await run([output, "pendingReads", String(directory)])).stdout).toBe("left\n");
  });

  test("live and die with the program", async () => {
    using directory = tempDir("bun-static-workers", {});
    const [, output] = await build("main.mjs", String(directory));
    for (const victim of ["main", "zygote", "worker"] as const) {
      await using proc = spawn([output, "lasting"]);
      await proc.stdout.getReader().read();
      const [zygote] = childrenOf(proc.pid);
      const workers = childrenOf(zygote!);
      expect(workers).toHaveLength(5);
      process.kill(+{ main: proc.pid, zygote, worker: workers[1] }[victim]!, "SIGKILL");
      // It ends when none of them has it open.
      expect(await proc.stderr.text()).toBe("");
      expect((await proc.exited, proc.signalCode)).toBe("SIGKILL");
    }
    await using killed = spawn([output, "killed"]);
    expect([await killed.stdout.text(), (await killed.exited, killed.signalCode)]).toEqual(["", "SIGTERM"]);
    expect(await run([output, "races"])).toEqual({ stdout: "done\n", stderr: "" });
    expect((await run([output, "user", "setuid"])).stdout).toMatch(/ENOTSUP|EOPNOTSUPP/);
  });
});
