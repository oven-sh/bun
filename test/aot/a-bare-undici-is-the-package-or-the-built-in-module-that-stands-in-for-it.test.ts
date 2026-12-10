// A bare "undici" is the package in node_modules. Where there is none, the built-in module "bun:undici" stands in for it.
// The executable holds whichever of the two the build found, and loads that one wherever it runs: it runs no code from disk.
import { expect } from "bun:test";
import { bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const undici = (marker: string) => ({
  "node_modules/undici/package.json": `{ "name": "undici", "version": "99.0.0", "main": "index.js" }`,
  "node_modules/undici/index.js": `module.exports = { marker: "${marker}" };`,
});

test.concurrent.each([
  // An executable loads no file of a package under a name that comes when it runs, so only the built-in module is asked for so.
  ["the installed package", undici("installed"), "installed", []],
  ["the built-in module where the package is not installed", {}, "built-in", ["undici"]],
])("%s", async (_, files, expected, nameAtRunTime) => {
  using dir = tempDir("aot-bare-undici", {
    ...files,
    "entry.mjs": `
      import * as statically from "undici";
      const say = m => m.marker ?? (typeof m.request === "function" ? "built-in" : "unknown");
      const loaded = [statically, await import("undici"), require("undici")];
      // Names that the program computes: one that the compiler folds, and one that comes when the program runs.
      loaded.push(require(["und", "ici"].join("")));
      // From a folder that the program gives, which is one of the executable.
      loaded.push(require(require.resolve("undici", { paths: [import.meta.dir] })));
      const name = process.argv[2];
      if (name) loaded.push(require(name), await import(name));
      console.log(loaded.map(say).join(" "));
    `,
  });
  const build = await run([bunExe(), "build", "--compile", "--aot", "entry.mjs", "--outfile", "out"], String(dir));
  // The build warns that the name from run time may be of a file that the executable lacks.
  expect({ stderr: build.stderr, exitCode: build.exitCode }).toEqual({
    stderr: expect.not.stringContaining("error:"),
    exitCode: 0,
  });

  const count = 5 + 2 * nameAtRunTime.length;
  const everywhere = { stdout: Array(count).fill(expected).join(" ") + "\n", stderr: "", exitCode: 0 };
  using withoutPackage = tempDir("aot-bare-undici-runs", {});
  using withOtherPackage = tempDir("aot-bare-undici-runs", undici("on disk"));
  const executable = join(String(dir), "out");
  expect(await run([executable, ...nameAtRunTime], String(withoutPackage))).toEqual(everywhere);
  expect(await run([executable, ...nameAtRunTime], String(withOtherPackage))).toEqual(everywhere);
});
