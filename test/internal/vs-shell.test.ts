import { expect, test } from "bun:test";
import { isCI, isWindows, tempDir } from "harness";
import { readdirSync, unlinkSync } from "node:fs";
import { linkWindowsImageCache } from "../napi/node-napi-tests/harness";

// CI starts the test runner through scripts/vs-shell.ps1.
test.skipIf(!isWindows || !isCI)("the Visual Studio shell has compilers that run without emulation", () => {
  expect(process.env.VSCMD_ARG_HOST_ARCH).toBe(process.arch);
  expect(process.env.PreferredToolArchitecture).toBeUndefined();
});

test.skipIf(!isWindows || !isCI)("node-gyp is given the headers that the image has", () => {
  using localAppData = tempDir("local-app-data", {});
  const link = linkWindowsImageCache(String(localAppData));
  expect(readdirSync(link)).toEqual(expect.arrayContaining(["include", "installVersion", process.arch]));
  unlinkSync(link);
});
