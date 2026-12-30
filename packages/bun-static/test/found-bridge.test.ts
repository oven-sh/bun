import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

async function run(...cmd: string[]) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.concurrent.skipIf(!hasTier)("found by fuzzing the bridge", () => {
  test.each([
    ["crossing", "--without closed"],
    ["crossing", "--without inference"],
    ["guests", "--without closed --check"],
    ["guests", "--without inference"],
    ["inheriting", "--without closed --check"],
    ["inheriting", "--without inference"],
    ["taming", "--check"],
    ["taming", "--without parts --check"],
    ["taming", "--without inference"],
    ["taming", "--without inference --sealed"],
    ["timeout", "--without inference"],
    ["timeout-spelling", "--without parts"],
    ["timeout-computed", "--without parts"],
    ["timeout-computed", "--without inference"],
    ["timeout-unnamed", "--without parts"],
    ["timeout-unnamed", "--without inference"],
    ["timeout-builtins", "--without closed --check"],
    ["timeout-builtins", "--without inference"],
    ["timeout-builtins", "--without inference --sealed"],
    ["timeout-loading", "--without inference"],
    ["timeout-loading", "--without inference --sealed"],
    ["timeout-resolving", "--without inference"],
    ["timeout-contexts", "--without closed,parts"],
    ["timeout-contexts", "--without inference"],
    ["timeout-parsing", "--without inference"],
    ["printed-arguments", "--without parts --check"],
    ["long-arguments", "--without parts --check"],
    ["long-arguments", "--without closed,parts"],
    ["long-arguments", "--without inference,system"],
    ["arguments-getters", "--without closed,parts --check"],
    ["arguments-getters", "--without inference,system"],
    ["timer-functions", "--without parts"],
    ["long-lists", "--without inference"],
    ["thenables-closed", "--without parts --check"],
    ["thenables", "--without closed --check"],
    ["thenables", "--without inference"],
    ["thenables", "--without inference --sealed"],
    ["timeout-recursions", "--without closed,parts"],
    ["timeout-recursions", "--without inference"],
    ["timeout-recursions", "--without inference --sealed"],
    ["timeout-sparse", "--without closed,parts --check"],
    ["timeout-sparse", "--without inference"],
    ["timeout-waiting", "--without closed,parts"],
    ["timeout-waiting", "--without inference"],
    ["timeout-waiting", "--without inference --sealed"],
    ["default-realms", "--without closed --check"],
    ["default-realms", "--without inference"],
    ["default-realms", "--without inference --sealed"],
    ["origins", "--without closed --check"],
    ["origins", "--without inference"],
    ["origins", "--without inference --sealed"],
    ["clocks", "--without parts --check"],
    ["clocks", "--without closed,parts"],
    ["clocks", "--without inference"],
    ["clocks", "--without inference --sealed"],
    ["no-calls", "--without closed,parts"],
    ["no-calls", "--without inference"],
    ["early-frames", "--without closed,parts --check"],
    ["early-frames", "--without inference"],
    ["waiters", "--without inference"],
    ["waiters-realms", "--without inference"],
    ["kept-copies", "--without closed,parts --check"],
    ["kept-copies", "--without inference"],
    ["kept-copies", "--without inference --sealed"],
    ["detached", "--without closed,parts --check"],
    ["detached", "--without inference"],
    ["enqueued", "--without parts --check"],
    ["enqueued", "--without closed,parts --check"],
    ["enqueued", "--without inference,system"],
    ["enqueued-memory", "--without parts --check"],
    ["enqueued-memory", "--without closed,parts --check"],
    ["growing-memory", "--without closed,parts --check"],
    ["growing-memory", "--without inference,system"],
    ["enqueued-fill", "--without parts --check"],
    ["enqueued-fill", "--without closed,parts --check"],
    ["taken-buffers", "--without closed,parts --check"],
    ["added-properties", "--without closed,parts --check"],
    ["added-properties", "--without inference"],
    ["keys", "--without closed --check"],
    ["keys", "--without inference --check"],
    ["edges", "--without closed --check"],
    ["edges", "--without inference"],
    ["last-cycle", "--without inference"],
    ["reparenting", "--without closed --check"],
    ["reparenting", "--without inference"],
    ["above-process", "--without inference"],
    ["above-process", "--without inference,system"],
    ["recompiled", "--without closed,parts"],
    ["recompiled", "--without inference"],
    ["recompiled", "--without inference,system"],
    ["stopped-aborts", "--without closed,parts"],
    ["stopped-aborts", "--without inference"],
    ["stopped-aborts", "--without inference,system"],
    ["endless-events", "--without closed,parts"],
    ["endless-events", "--without inference"],
    ["endless-events", "--without inference,system"],
    ["restored", "--without closed,parts"],
    ["restored", "--without inference"],
    ["replaced-globals", "--without closed,parts"],
    ["replaced-globals", "--without inference"],
    ["joint", "--without closed,parts"],
    ["joint", "--without inference"],
    ["depths", "--without closed --check"],
    ["depths", "--without inference"],
    ...(isASAN ? [] : [["garbage", "--without closed"]]),
    ["ids", "--without parts --check"],
    ["ids", "--without closed"],
    ["ids", "--without inference"],
    ["dead-keys", "--without parts"],
    ["joint-closed", "--without parts"],
    ["joint-closed", "--without inference"],
    ["other-decoder", "--without parts"],
    ["other-decoder", "--without parts,closed"],
    ["plugins", "--without parts"],
    ["plugins", "--without inference"],
    ["subscribers", "--without parts"],
    ["subscribers", "--without inference"],
    ["plain", "--without parts --check"],
    ["plain", "--without inference --check"],
    ["wrapped-console", "--without parts"],
    ["wrapped-console", "--without inference"],
    ["wrapped-console", "--without inference --sealed"],
    ["wrapped-classes", "--without parts"],
    ["wrapped-classes", "--without inference"],
    ["wrapped-members", "--without parts"],
    ["wrapped-members", "--without inference"],
  ])("%s %s", async (name, flags) => {
    using directory = tempDir("bun-static-found", {});
    const [entry, exe] = [join(import.meta.dir, `found/bridge/${name}.js`), `${directory}/main`];
    const expected = await run(bunExe(), entry);
    expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
    const cli = [
      ...(name === "ids" ? ["env", "BUN_STATIC_ID_BITS=16"] : []),
      bunExe(),
      join(import.meta.dir, "../cli.ts"),
    ];
    const build = await run(...cli, entry, "-o", exe, ...flags.split(" "));
    expect(build).toMatchObject({ exitCode: 0 });
    expect(await run(exe)).toEqual(expected);
  });

  test("a program stays closed though it allows code from disk", async () => {
    using directory = tempDir("bun-static-found", { "main.mjs": `new HTMLRewriter().list = [process.argv.length];` });
    const flags = ["-o", `${directory}/main`, "--allow-code-from-disk"];
    const { stdout, stderr, exitCode } = await run(
      bunExe(),
      join(import.meta.dir, "../cli.ts"),
      `${directory}/main.mjs`,
      ...flags,
    );
    expect(stdout + stderr).not.toContain("dynamic");
    expect(exitCode).toBe(0);
  });

  test.each(["parts", "inference"])("code from disk may set a timeout, without %s", async mode => {
    using directory = tempDir("bun-static-found", {
      "program/main.mjs": `(await import(process.argv[2])).default(n => n + 1, {
        empty() { for (;;); },
        sums() { for (let n = 0, sum = 0, list = new Float64Array(8); sum >= 0; n++) sum += list[n & 7]; },
        scans() { for (let list = [1, 2]; list[0]; ) for (let n = 0; n < list.length; n++) list[n] |= n; },
        returns() { const list = [1, 2]; for (let n = 0; n < list.length; n++) n -= list[0]; },
        forgets() { let n = 0, sum = 0; while (n < process.argv.length) sum++; },
        nests() { let n = 0; for (;;) while (n < 2) n++; },
        follows() { for (let n = 0; n < 2; n++); for (;;); },
        tail: function again(n = 0) { return again(n ^ 1); },
        catches() { for (;;) try { for (;;); } catch {} },
        recurs: () => (function fib(n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); })(100),
        executor: () => new Promise(() => (function both(n) { return n && both(n - 1) + both(n - 1); })(100)),
        async promised() { return (function both(n) { return n && both(n - 1) + both(n - 1); })(100); },
      });`,
      "plugin.mjs": `import { runInNewContext } from "node:vm";
        export default (next, endless) => {
          for (const code of ["for (;;);", "for (;;) next(1);", ...Object.keys(endless).map(name => name + "()")])
            try {
              console.log(runInNewContext("next(1)", { next }, { timeout: 60_000 }));
              runInNewContext(code, { next, ...endless }, { timeout: 20 });
            } catch (error) {
              console.log(error.code);
            }
        };`,
    });
    const [cli, exe] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
    const flags = ["-o", exe, "--without", mode, "--allow-code-from-disk"];
    expect(await run(bunExe(), cli, `${directory}/program/main.mjs`, ...flags)).toMatchObject({ exitCode: 0 });
    expect(await run(exe, `${directory}/plugin.mjs`)).toMatchObject({
      stdout: "2\nERR_SCRIPT_EXECUTION_TIMEOUT\n".repeat(14),
      stderr: "",
      exitCode: 0,
    });
  });
});
