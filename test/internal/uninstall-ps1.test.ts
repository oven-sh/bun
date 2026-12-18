import { expect, test } from "bun:test";
import { bunEnv, isWindows, tempDir } from "harness";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const system32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");

// Not the whole script, which changes the registry of the account.
test.skipIf(!isWindows)("uninstall.ps1 removes the temporary folders that Bun makes for itself", async () => {
  const script = readFileSync(join(import.meta.dir, "../../src/runtime/cli/uninstall.ps1"), "utf8").replaceAll(
    "\r\n",
    "\n",
  );
  const [removal] = script.match(/^\$FoldersOfBun = [^]*?\nfunction Remove-TemporaryFolders \{[^]*?\n\}\n/m)!;

  using dir = tempDir("uninstall-ps1", {});
  const temp = join(String(dir), "temp");
  const ofBun = [
    "bun-node",
    "bun-node-debug",
    "bun-node-1a2b3c4d5",
    "bunx-123-cowsay@latest",
    ".bun-123-temp-0",
    "bun-node-5d4c3b2a1.old",
  ];
  const ofOthers = [
    ".bun-123",
    ".bun-123-1a2b3c4d5e6f7a8b",
    "bun-node-modules",
    "bun-test",
    "bunx-mine",
    "node-compile-cache",
    "of-others-bun-node",
  ];
  const run = async (...cmd: string[]) => {
    await using proc = Bun.spawn({ cmd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    return stdout;
  };
  for (const name of [...ofBun, ...ofOthers, "bunx-123-runs", "bunx-123-of-another-account"]) {
    mkdirSync(join(temp, name, "folder"), { recursive: true });
    writeFileSync(join(temp, name, "folder", "file"), "");
  }
  const target = join(String(dir), "target");
  mkdirSync(target);
  writeFileSync(join(target, "file"), "");
  symlinkSync(target, join(temp, "bunx-123-link"), "junction");
  symlinkSync(target, join(temp, "bunx-123-cowsay@latest", "link"), "junction");

  const [, sid] = (await run(join(system32, "whoami.exe"), "/user", "/fo", "csv", "/nh")).match(/"(S-[\d-]+)"/)!;
  const icacls = join(system32, "icacls.exe");
  await run(icacls, temp, "/setowner", `*${sid}`, "/T", "/L", "/Q");
  await run(icacls, join(temp, "bunx-123-of-another-account"), "/setowner", "*S-1-5-19", "/T", "/Q");

  const tool = join(temp, "bunx-123-runs", "tool.exe");
  copyFileSync(join(system32, "cmd.exe"), tool);
  await using running = Bun.spawn({ cmd: [tool, "/d", "/q", "/k", "echo ready"], stdin: "pipe", stdout: "pipe" });
  await running.stdout.getReader().read();

  const file = join(String(dir), "remove.ps1");
  writeFileSync(
    file,
    `$ErrorActionPreference = "Stop"\n${removal}\nRemove-TemporaryFolders -Parents @("C:\\", "", "temp", $args[0])\n`,
  );
  const powershell = join(system32, "WindowsPowerShell", "v1.0", "powershell.exe");
  await run(powershell, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file, temp);

  const stay = [...ofOthers, "bunx-123-link", "bunx-123-of-another-account", "bunx-123-runs"];
  expect(readdirSync(temp).sort()).toEqual(stay.sort());
  expect(readdirSync(join(temp, "bunx-123-runs")).sort()).toEqual(["folder", "tool.exe"]);
  expect(readdirSync(target)).toEqual(["file"]);
});
