import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "./supported";

test("a file URL in an import names a file of the build", async () => {
  using dir = tempDir("aot-imports-by-file-url", {
    "project/count.mjs": `export default globalThis.count = (globalThis.count ?? 0) + 1; export const url = import.meta.url;`,
    "project/data.json": `{ "name": "data" }`,
    "project/common.cjs": `module.exports = "common";`,
    "out side/é#.mjs": `import { name } from "./beside.mjs"; export default "outside " + name;`,
    "out side/beside.mjs": `export const name = "beside";`,
  });
  const cwd = join(String(dir), "project");
  const url = (path: string) => pathToFileURL(join(String(dir), path)).href;
  await Bun.write(
    join(cwd, "main.mjs"),
    `
      import byURL from "${url("project/count.mjs")}";
      import byPath from "./count.mjs";
      import withQuery, { url } from "${url("project/count.mjs")}?1";
      import data from "${url("project/data.json")}";
      const again = await import("${url("project/count.mjs")}?1");
      const outside = await import("${url("out side/é#.mjs")}");
      console.log(byURL, byPath, withQuery, again.default, url.split("/").pop());
      console.log(data.name, outside.default, require("${url("project/common.cjs")}"));
    `,
  );
  const executable = join(cwd, isWindows ? "main.exe" : "main");
  await using built = Bun.spawn({
    cmd: [bunExe(), "build", "--compile", "--aot", "./main.mjs", "--outfile", executable],
    cwd,
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [buildErrors, buildExitCode] = await Promise.all([built.stderr.text(), built.exited]);
  expect({ buildExitCode, buildErrors }).toEqual({ buildExitCode: 0, buildErrors: expect.any(String) });
  await using ran = Bun.spawn({ cmd: [executable], cwd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([ran.stdout.text(), ran.stderr.text(), ran.exited]);
  const lines = "1 1 2 2 count.mjs?1\ndata outside beside common\n";
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: lines, stderr: "", exitCode: 0 });
});
