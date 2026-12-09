import { expect, test } from "bun:test";
import { closeSync, constants, openSync, readdirSync } from "fs";
import { bunEnv, bunExe, isLinux, tempDir } from "harness";
import { join } from "path";

const canHoldUnnamedFiles = (folder: string) => {
  const O_TMPFILE = 0o20000000 | constants.O_DIRECTORY;
  try {
    closeSync(openSync(folder, O_TMPFILE | constants.O_RDWR, 0o600));
    return true;
  } catch {
    return false;
  }
};

// Until it's whole, the executable has no name on Linux, so a build that is killed leaves nothing behind.
test.skipIf(!isLinux)("bun build --compile writes no temporary file that has a name", async () => {
  using dir = tempDir("compile-temporary-file", { "index.ts": `console.log("ran");\n` });
  const folder = String(dir);
  if (!canHoldUnnamedFiles(folder)) return;
  const build = () =>
    Bun.spawn({
      cmd: [bunExe(), "build", "--compile", "./index.ts", "--outfile", "program"],
      cwd: folder,
      env: bunEnv,
      stdio: ["ignore", "ignore", "inherit"],
    });

  await using first = build();
  const seen = new Set<string>();
  while (first.exitCode === null && first.signalCode === null) {
    for (const name of readdirSync(folder)) seen.add(name);
    await Bun.sleep(1);
  }
  for (const name of readdirSync(folder)) seen.add(name);
  expect({ seen: [...seen].sort(), exitCode: await first.exited }).toEqual({
    seen: ["index.ts", "program"],
    exitCode: 0,
  });

  // This one takes the place of the first.
  await using second = build();
  expect(await second.exited).toBe(0);
  expect(readdirSync(folder).sort()).toEqual(["index.ts", "program"]);
  await using program = Bun.spawn({
    cmd: [join(folder, "program")],
    env: bunEnv,
    stdio: ["ignore", "pipe", "inherit"],
  });
  expect({ stdout: await program.stdout.text(), exitCode: await program.exited }).toEqual({
    stdout: "ran\n",
    exitCode: 0,
  });
});
