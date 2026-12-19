import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { test } from "./harness/default-timeout";
import { run } from "./harness/run";

// The compiler leaves out what the library does for the two.
const program = `
  const fs = require("node:fs");
  const open = [
    require("node:net").createServer().listen(0),
    require("node:http").createServer().listen(0),
    require("node:dgram").createSocket("udp4"),
    fs.watch("."),
  ];
  fs.watchFile(".", () => {});
  const child = require("node:child_process").spawn(process.argv[2], ["--version"], { stdio: "ignore" });
  console.log(process.getActiveResourcesInfo().join() || "none", process._getActiveHandles().length);
  for (const handle of open) handle.close();
  fs.unwatchFile(".");
  child.on("exit", code => {
    require("node:dns").lookup("127.0.0.1", (error, address) => console.log(code, address, fs.existsSync("."), typeof process.permission));
  });`;

test("--aot", async () => {
  using dir = tempDir("no-permission-model", { "program.cjs": program });
  const cwd = String(dir);
  const executable = join(cwd, "program");
  const last = "0 127.0.0.1 true undefined\n";
  expect(await run([bunExe(), "run", "program.cjs", bunExe()], cwd)).toMatchObject({
    stdout: "TCPServerWrap,TCPServerWrap,UDPWrap,FSEventWrap,StatWatcher,ProcessWrap 6\n" + last,
    exitCode: 0,
  });
  const build = [bunExe(), "build", "--compile", "--aot", "program.cjs", "--outfile", executable];
  expect(await run(build, cwd)).toMatchObject({ exitCode: 0 });
  expect(await run([executable, bunExe()], cwd)).toMatchObject({ stdout: "none 0\n" + last, exitCode: 0 });
  expect(await run([executable, bunExe()], cwd, { ...bunEnv, BUN_OPTIONS: "--permission" })).toMatchObject({
    stdout: "",
    stderr: expect.stringContaining("--permission"),
    exitCode: 1,
  });
}, 240_000);
