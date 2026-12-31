import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

// require(file, { type: "file" }) gives the path of the file and runs nothing. It stays in the require cache, but an import() runs the file.
test.each([
  ["without exports", ``, []],
  ["with exports", `exports.where = "file";`, ["default", "where"]],
])("import() runs a CommonJS file %s that was require()d as a path", async (_, text, names) => {
  using dir = tempDir("import-after-typed-require", {
    "file.cjs": `globalThis.runs = (globalThis.runs ?? 0) + 1; ${text}`,
    "main.cjs": `
      const path = require("./file.cjs", { type: "file" });
      const runsBefore = globalThis.runs ?? 0;
      import("./file.cjs").then(async first => {
        const second = await import("./file.cjs");
        console.log(JSON.stringify({
          isPath: path === require.resolve("./file.cjs"),
          runsBefore,
          runs: globalThis.runs,
          isSame: first === second,
          exports: Object.keys(first),
          requiresPath: require("./file.cjs") === path,
        }));
      });`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.cjs"],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(JSON.parse(stdout)).toEqual({
    isPath: true,
    runsBefore: 0,
    runs: 1,
    isSame: true,
    exports: names,
    requiresPath: true,
  });
  expect(exitCode).toBe(0);
});
