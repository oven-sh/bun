import { expect } from "bun:test";
import { renameSync } from "fs";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "path";
import { built, slot, spawned } from "./harness/commands";
import { test } from "./harness/default-timeout";
import { describe } from "./supported";

describe("compile/aot/a-folder-of-the-executable-leads-to-the-main-file-of-its-package-json", () => {
  test("by a path that the program makes as it runs", () =>
    slot(async () => {
      using dir = tempDir("aot-main-file-of-a-folder", {
        "app/main.cjs": `const path = require("node:path"), Module = require("node:module");
const load = name => require("./files/" + name);
const rest = process.argv.length > 9 ? "" : ["main", "nested", "both", "plain"];
for (const name of rest) {
  const at = path.join(__dirname, "files", name);
  const ways = {
    require: () => load(name).file,
    _resolveFilename: () => Module._resolveFilename(at, module),
    "with a slash": () => Module._resolveFilename(at + "/", module),
    paths: () => require.resolve("./" + name, { paths: [path.join(__dirname, "files")] }),
    createRequire: () => Module.createRequire(__filename).resolve(at),
    resolveSync: () => Bun.resolveSync(at, __dirname),
  };
  for (const way in ways) {
    try {
      console.log(name, way, path.relative(__dirname, ways[way]()));
    } catch (error) {
      console.log(name, way, error.code);
    }
  }
}
`,
        "app/files/main/package.json": `{ "main": "e.cjs" }`,
        "app/files/main/e.cjs": `exports.file = __filename;`,
        "app/files/nested/package.json": `{ "main": "./lib" }`,
        "app/files/nested/lib/index.js": `exports.file = __filename;`,
        "app/files/both/package.json": `{ "main": "e.cjs" }`,
        "app/files/both/e.cjs": `exports.file = __filename;`,
        "app/files/both/index.js": `exports.file = __filename;`,
        "app/files/plain/index.js": `exports.file = __filename;`,
      });
      const folder = join(String(dir), "app");
      const plain = await spawned([bunExe(), "main.cjs"], folder, bunEnv);
      const entries = ["./main.cjs", "./files/both/index.js"];
      built(
        await spawned(
          [bunExe(), "build", "--compile", "--aot", ...entries, "--outfile", "../executable"],
          folder,
          bunEnv,
        ),
      );
      renameSync(folder, join(String(dir), "away"));
      const compiled = await spawned([join(String(dir), "executable")], String(dir), bunEnv);
      const files = { main: "main/e.cjs", nested: "nested/lib/index.js", both: "both/e.cjs", plain: "plain/index.js" };
      const ways = ["require", "_resolveFilename", "with a slash", "paths", "createRequire", "resolveSync"];
      const lines = Object.entries(files).flatMap(([name, file]) =>
        ways.map(way => `${name} ${way} ${join("files", file)}\n`),
      );
      expect(plain.stdout).toBe(lines.join(""));
      expect(compiled).toMatchObject({ stdout: plain.stdout, stderr: "", exitCode: 0 });
    }));
});
