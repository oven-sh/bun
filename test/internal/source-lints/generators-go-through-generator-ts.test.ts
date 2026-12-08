// The build can only hold a generator to the files that its step declares if they all go through `writeOutputs()`, and
// only sees what it reads if it does the reading itself. What it is told, it is told by `readOptions()`.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const src = join(import.meta.dirname, "..", "..", "..", "src");

const rules = {
  writes:
    /(?<!\w)(?:writeIfChanged|Bun\.write|createWriteStream|writeSync|(?:appendFile|copyFile|cp|mkdir|mkdtemp|rename|rm|rmdir|symlink|unlink|writeFile)(?:Sync)?)\(|\boutdir\b.*[,}]$/,
  spawns: /"(?:node:)?(?:child_process|worker_threads)"|Bun\.spawn|Bun\.\$|new Worker\(/,
  "lists unseen": /Bun\.Glob\(/,
  "reads argv": /\b(?:process|Bun)\.argv\b/,
  "shares a global": /\bglobalThis(?:\.\w+|\[.+?\])\s*(?:\?\?|\|\|)?=[^=]/,
  waits: /Bun\.sleep|setTimeout\(/,
};

test("only these do", () => {
  const files = [
    ...readdirSync(join(src, "codegen"), { recursive: true, encoding: "utf8" })
      .filter(file => file.endsWith(".ts"))
      .map(file => `codegen/${file.replaceAll("\\", "/")}`),
    "node-fallbacks/build-fallbacks.ts",
  ].filter(file => !file.startsWith("codegen/builtins/host/"));
  expect(files.length).toBeGreaterThan(40);

  const found = files.sort().flatMap(file => {
    const lines = readFileSync(join(src, file), "utf8")
      .split(/\r?\n/)
      .filter(line => !/^\s*(?:\/\/|\/?\*)/.test(line));
    return Object.entries(rules)
      .filter(([, pattern]) => lines.some(line => pattern.test(line)))
      .map(([what]) => `${file} ${what}`);
  });
  expect(found).toEqual([
    // perl, whose script is an input of the step.
    "codegen/create-hash-table.ts spawns",
    // What the engine's files are imported from has to be known before anything runs.
    "codegen/engine-directory.ts reads argv",
    "codegen/generator.ts writes",
    "codegen/generator.ts reads argv",
    // No step of the build.
    "codegen/lint-rule-docs.ts writes",
    "codegen/lint-rule-docs.ts spawns",
    "codegen/lint-rule-docs.ts reads argv",
  ]);
});
