import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { chmodSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "./supported";

// A tsconfig.json without "include" takes in every file under its folder, and a build reads them for what they may declare for
// every file. What is wrong in one that the program does not refer to stops no build. A file that "files" names has to be there.
const beside = "export type Beside = number;\nexport const beside = 1;\n";

async function buildWithUnreadable(main: string, configuration = {}) {
  using dir = tempDir("aot-unreadable-beside", {
    "tsconfig.json": JSON.stringify(configuration),
    "main.ts": main,
    "beside.ts": beside,
  });
  const folder = String(dir);
  chmodSync(join(folder, "beside.ts"), 0);
  try {
    const executable = join(folder, "main-of-the-test");
    await using built = Bun.spawn({
      cmd: [bunExe(), "build", "--compile", "--aot", "./main.ts", "--outfile", executable],
      cwd: folder,
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([built.stderr.text(), built.exited]);
    if (exitCode !== 0) return { stderr, exitCode, stdout: undefined };
    await using ran = Bun.spawn({ cmd: [executable], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    return { stderr, exitCode, stdout: await ran.stdout.text() };
  } finally {
    chmodSync(join(folder, "beside.ts"), 0o644);
  }
}

// Root reads every file, and Windows has no such permission: there src/sema/driver/compile/tests/load.rs is the test.
function permissionsCount() {
  if (isWindows) return false;
  using dir = tempDir("aot-unreadable-control", { "closed.ts": beside });
  const path = join(String(dir), "closed.ts");
  chmodSync(path, 0);
  try {
    readFileSync(path);
    return false;
  } catch {
    return true;
  } finally {
    chmodSync(path, 0o644);
  }
}
const isRefused = permissionsCount();

test.skipIf(!isRefused).each([
  ["no include", {}],
  ["an include", { include: ["./*.ts"] }],
])("nothing in the program refers to the file, found by %s", async (_, configuration) => {
  const { stderr, exitCode, stdout } = await buildWithUnreadable(`console.log("main ran");\n`, configuration);
  expect({ stderr, exitCode, stdout }).toEqual({
    stderr: expect.stringContaining("TS5083"),
    exitCode: 0,
    stdout: "main ran\n",
  });
  expect(stderr).not.toContain("error:");
});

test.skipIf(!isRefused).each([
  ["an import for its effects", `import "./beside";\n`, {}],
  ["an import of a type", `import type { Beside } from "./beside";\nexport const all: Beside[] = [];\n`, {}],
  ["a reference", `/// <reference path="./beside.ts" />\nexport {};\n`, {}],
  ["files", "export {};\n", { files: ["main.ts", "beside.ts"] }],
  ["files beside an include", "export {};\n", { files: ["beside.ts"], include: ["./*.ts"] }],
])("%s stops the build", async (_, main, configuration) => {
  const { stderr, exitCode } = await buildWithUnreadable(main, configuration);
  expect(stderr).toContain("TS5083");
  expect(stderr).toContain("beside.ts");
  expect(exitCode).toBe(1);
});
