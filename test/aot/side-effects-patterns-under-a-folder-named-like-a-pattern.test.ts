import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

test("the folder of a package is not part of its sideEffects patterns", async () => {
  const folder = "[client] {a,b} @(c)";
  // The lists name "main", because the resolver already keeps a file that is listed itself.
  const dual = (name: string, pattern: string) => ({
    "package.json": JSON.stringify({ name, main: "lib/index.cjs", module: "index.mjs", sideEffects: [pattern] }),
    "lib/index.cjs": `exports.value = 1;`,
    "index.mjs": `console.log("${name}"); export const value = 1;`,
  });
  using dir = tempDir("aot-side-effects-folder", {
    [folder]: {
      "package.json": `{ "name": "app" }`,
      "main.mjs": `import { used } from "shelf"; console.log(used);`,
      "node_modules/shelf": {
        "package.json": `{ "name": "shelf", "main": "index.mjs" }`,
        "index.mjs": `export * as A from "a"; export * as B from "b"; export * as C from "c"; export const used = 1;`,
      },
      "node_modules/a": dual("a", "*.cjs"),
      "node_modules/b": dual("b", "./lib/*.cjs"),
      "node_modules/c": dual("c", "*.css"),
    },
  });
  const cwd = join(String(dir), folder);
  const executable = join(String(dir), isWindows ? "compiled.exe" : "compiled");
  const build = await run(
    [bunExe(), "build", "--compile", "--aot", "./main.mjs", "--outfile", executable],
    cwd,
    bunEnv,
  );
  expect(build).toMatchObject({ exitCode: 0 });
  expect(await run([executable], cwd, bunEnv)).toMatchObject({ stdout: "a\nb\n1\n", exitCode: 0 });
}, 240_000);
