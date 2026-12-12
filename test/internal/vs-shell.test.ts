import { expect, test } from "bun:test";
import { isCI, isWindows } from "harness";

// CI starts the test runner through scripts/vs-shell.ps1.
test.skipIf(!isWindows || !isCI)("the Visual Studio shell has compilers that run without emulation", () => {
  expect(process.env.VSCMD_ARG_HOST_ARCH).toBe(process.arch);
  expect(process.env.PreferredToolArchitecture).toBeUndefined();
});
