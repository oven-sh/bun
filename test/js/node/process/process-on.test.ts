import { describe, expect, it } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import path from "path";

describe("process.on", () => {
  it("when called from the main thread", () => {
    const result = Bun.spawnSync({
      cmd: [bunExe(), path.join(__dirname, "process-on-fixture.ts")],
      env: bunEnv,
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    });

    expect(result.exitCode).toBe(0);
  });

  it("should work inside --compile", () => {
    using dir = tempDir("process-on-test", {
      "process-on-fixture.ts": require("fs").readFileSync(require.resolve("./process-on-fixture.ts"), "utf-8"),
      "package.json": `{
        "name": "process-on-test",
        "type": "module",
        "scripts": {
          "start": "bun run process-on-fixture.ts"
        }
      }`,
    });
    const result1 = Bun.spawnSync({
      cmd: [bunExe(), "build", "--compile", path.join(String(dir), "./process-on-fixture.ts"), "--outfile=./out"],
      env: bunEnv,
      cwd: dir,
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    });

    expect(result1.exitCode).toBe(0);

    const result2 = Bun.spawnSync({
      cmd: ["./out"],
      env: bunEnv,
      cwd: dir,
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    });
    expect(result2.exitCode).toBe(0);
  });

  it("should work inside a macro", () => {
    using dir = tempDir("process-on-test", {
      "process-on-fixture.ts": require("fs").readFileSync(require.resolve("./process-on-fixture.ts"), "utf-8"),
      "entry.ts": `import { initialize } from "./process-on-fixture.ts" with {type: "macro"};
      initialize();`,
      "package.json": `{
        "name": "process-on-test",
        "type": "module",
        "scripts": {
          "start": "bun run entry.ts"
        }
      }`,
    });

    expect(
      Bun.spawnSync({
        cmd: [bunExe(), "build", "--target=bun", path.join(String(dir), "entry.ts"), "--outfile=./out.ts"],
        env: bunEnv,
        cwd: dir,
        stdin: "inherit",
        stdout: "inherit",
        stderr: "inherit",
      }).exitCode,
    ).toBe(0);

    const result2 = Bun.spawnSync({
      cmd: [bunExe(), "run", "./out.ts"],
      env: bunEnv,
      cwd: dir,
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    });
    expect(result2.exitCode).toBe(0);
  });
});

it.concurrent.each([
  ["", "beforeExit 0\nexit 0\nlistener\n", 0],
  ["process.exit(3);", "exit 3\nlistener\n", 3],
  ["throw new Error('thrown');", "exit 1\nlistener\n", 1],
])("a replaced process.emit sees the end of the process: %j", async (end, expected, expectedExitCode) => {
  const script = `
    process.on("exit", () => console.log("listener"));
    const { emit } = process;
    process.emit = function (event, code) {
      if (/exit/i.test(event)) console.log(event, String(code));
      return emit.apply(this, arguments);
    };
    ${end}`;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stderr: "ignore" });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect({ stdout, exitCode }).toEqual({ stdout: expected, exitCode: expectedExitCode });
});

it.concurrent.each([true, false])("process calls errorMonitor listeners first (handled: %p)", async handled => {
  const script = `
    const seen = [];
    process.on("exit", () => console.log(seen.join("|")));
    process.on(${handled} ? "error" : "uncaughtException", error => seen.push("listener " + error));
    process.on(require("events").errorMonitor, (...args) => seen.push("monitor " + args));
    const { emit } = process;
    process.emit = function (type) {
      if (typeof type === "symbol") seen.push(type.description);
      return emit.apply(this, arguments);
    };
    process.emit("other");
    process.emit("error", new Error("oops"), 1);`;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stderr: "pipe" });
  expect(await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited])).toEqual([
    "events.errorMonitor|monitor Error: oops,1|listener Error: oops\n",
    "",
    0,
  ]);
});

it.concurrent("a replaced process.emit() can filter warnings", async () => {
  const script = `
    const { emit } = process;
    process.emit = function (type, warning) {
      return type === "warning" && warning.message === "hidden" ? false : emit.apply(this, arguments);
    };
    process.removeAllListeners("warning").on("warning", warning => console.log(warning.message));
    process.emitWarning("hidden");
    process.emitWarning("shown");`;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stderr: "pipe" });
  expect(await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited])).toEqual(["shown\n", "", 0]);
});
