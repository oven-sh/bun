import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "path";

const manifest = (name: string, more: object = {}) =>
  JSON.stringify({ name, version: "1.0.0", type: "module", main: "index.js", ...more });
const kit = (name: string) => ({
  [`node_modules/${name}/package.json`]: manifest(name, { sideEffects: false }),
  [`node_modules/${name}/index.js`]: `export { used } from "./used.js"; import { other } from "./other.js"; export { other };`,
  [`node_modules/${name}/used.js`]: `export const used = "used of ${name}";`,
  [`node_modules/${name}/other.js`]: `(globalThis.ran ??= []).push("${name}"); export const other = "other of ${name}";`,
});
const files = {
  "package.json": manifest("app"),
  "main.js": `
    import { used } from "shared";
    import { used as usedOfDeep } from "deep";
    import { used as usedOfAlone } from "alone";
    import { found } from "on-disk";
    console.log(used, "|", usedOfDeep, "|", usedOfAlone, "|", found);
    console.log(globalThis.ran.sort().join());
  `,
  ...kit("shared"),
  ...kit("deep"),
  ...kit("alone"),
  // It isn't part of the program, and neither is what it depends on.
  "node_modules/on-disk/package.json": manifest("on-disk", {
    dependencies: { between: "*" },
    peerDependencies: { shared: "*" },
  }),
  "node_modules/on-disk/index.js": `import { other } from "shared"; import * as between from "between"; export const found = other + " and " + between.found;`,
  "node_modules/between/package.json": manifest("between", { dependencies: { deep: "*", "on-disk": "*" } }),
  "node_modules/between/index.js": `import * as deep from "deep"; export const found = Object.keys(deep).sort().join();`,
};

test("--compile-in-place keeps the exports that a package left on disk may import", async () => {
  using dir = tempDir("in-place-exports-for-external-packages", files);
  await using build = Bun.spawn({
    cmd: [
      bunExe(),
      "build",
      "--compile",
      "--aot",
      "--compile-in-place",
      "--external",
      "on-disk",
      "./main.js",
      "--outfile",
      "./program",
    ],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [buildOutput, buildErrors, buildExitCode] = await Promise.all([
    build.stdout.text(),
    build.stderr.text(),
    build.exited,
  ]);
  if (buildExitCode !== 0) throw new Error(buildOutput + buildErrors);
  await using proc = Bun.spawn({
    cmd: [join(String(dir), "program")],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({
    // Nothing on disk depends on "alone", so the file behind its other export is still left out.
    stdout: "used of shared | used of deep | used of alone | other of shared and other,used\ndeep,shared\n",
    stderr: "",
    exitCode: 0,
  });
});
