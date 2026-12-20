import { spawnSync } from "bun";
import { expect, it } from "bun:test";
import { bunExe, isWindows } from "harness";

it("process.exit(1) works", () => {
  const { exitCode } = spawnSync([bunExe(), import.meta.dir + "/exit-code-1.js"]);
  expect(exitCode).toBe(1);
});

it("await on a thrown value reports exit code 1", () => {
  const { exitCode } = spawnSync([bunExe(), import.meta.dir + "/exit-code-await-throw-1.js"]);
  expect(exitCode).toBe(1);
});

it("unhandled promise rejection reports exit code 1", () => {
  const { exitCode } = spawnSync([bunExe(), import.meta.dir + "/exit-code-unhandled-throw.js"]);
  expect(exitCode).toBe(1);
});

it("handled promise rejection reports exit code 0", () => {
  const { exitCode } = spawnSync([bunExe(), import.meta.dir + "/exit-code-handled-throw.js"]);
  expect(exitCode).toBe(1);
});

it("process.exit(0) works", () => {
  const { exitCode } = spawnSync([bunExe(), import.meta.dir + "/exit-code-0.js"]);
  expect(exitCode).toBe(0);
});

it.skipIf(!isWindows)("preserves the full unsigned Windows exit code", async () => {
  const onExit = Promise.withResolvers<number | null>();
  const child = Bun.spawn(["cmd", "/d", "/c", "exit -196608"], {
    onExit(_, code) {
      onExit.resolve(code);
    },
  });
  const expected = 0xfffd0000;
  expect(await child.exited).toBe(expected);
  expect(child.exitCode).toBe(expected);
  expect(await onExit.promise).toBe(expected);
  expect(spawnSync(["cmd", "/d", "/c", "exit 256"]).exitCode).toBe(256);
  expect(spawnSync(["cmd", "/d", "/c", "exit 257"]).exitCode).toBe(257);
});
