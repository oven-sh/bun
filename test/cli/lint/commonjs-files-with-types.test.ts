import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "path";

const files = {
  "package.json": JSON.stringify({ type: "commonjs" }),
  "strict.js": `"use strict";\n\nconst a = require("./other.js");\nthis.b = a;\nmodule.exports = a;\n`,
  "view.jsx": `"use strict";\n\nconst React = require("react");\nmodule.exports = () => <p />;\n`,
  "in-function.js": `var a = 1;\nfunction b() {\n  "use strict";\n  return a;\n}\nmodule.exports = b;\n`,
  "return.js": `if (process.argv.length > 9) return;\nmodule.exports = 1;\n`,
  "other.js": `var a = 010;\nwith (a) toString();\nmodule.exports = a;\n`,
  "module.js": `"use strict";\nimport a from "./strict.js";\nexport const b = a;\nthis;\n`,
  "exported.ts": `"use strict";\nexport const a = 1;\n`,
  "meta.js": `"use strict";\nconsole.log(import.meta.url);\n`,
  "await.js": `"use strict";\nawait 1;\n`,
};

async function lint(cwd: string, ...args: string[]) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "lint", ...args, "."],
    cwd,
    env: { ...bunEnv, NO_COLOR: "1" },
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  return { stdout, exitCode };
}

const rules = (...names: string[]) => `[lint.rules]\n${names.map(name => `"${name}" = "error"\n`).join("")}`;
const withoutTypes = ["strict", "no-invalid-this", "no-octal", "no-with", "no-undef"];
const withTypes = [...withoutTypes, "typescript/await-thenable"];

// With each of these, the type checker treats some files without an `import` or an `export` as modules.
describe.concurrent.each([
  ["no tsconfig.json", undefined],
  ["module: nodenext", { module: "nodenext" }],
  ["moduleDetection: force", { module: "commonjs", moduleDetection: "force" }],
  ["jsx: react-jsx", { module: "commonjs", jsx: "react-jsx" }],
])("CommonJS files with a rule that needs types, %s", (_, options) => {
  const project = (names: string[]) => ({
    ...files,
    ...(options && {
      "tsconfig.json": JSON.stringify({ compilerOptions: { ...options, allowJs: true, noEmit: true } }),
    }),
    "bunfig.toml": rules(...names),
  });

  test("the other rules report the same", async () => {
    const reports = async (names: string[]) => {
      using dir = tempDir("lint-commonjs", project(names));
      const { stdout } = await lint(String(dir), "--format=json");
      return JSON.parse(stdout)
        .flatMap(({ filePath, messages }) =>
          messages.map(it => `${filePath.slice(String(dir).length + 1)}:${it.line} ${it.ruleId} ${it.message}`),
        )
        .filter((it: string) => !it.includes("await-thenable"))
        .sort();
    };
    const [without, withOne] = await Promise.all([reports(withoutTypes), reports(withTypes)]);
    expect(withOne).toEqual(without);
    expect(without.filter((it: string) => it.includes(" strict ")).map((it: string) => it.split(":")[0])).toEqual([
      "await.js",
      "exported.ts",
      // At the top, where it's missing, and in the function.
      "in-function.js",
      "in-function.js",
      "meta.js",
      "module.js",
      "other.js",
      "return.js",
    ]);
  });

  test('--fix removes "use strict" only from modules', async () => {
    using dir = tempDir("lint-commonjs-fix", project(["strict", "typescript/await-thenable"]));
    await lint(String(dir), "--fix");
    const changed: string[] = [];
    for (const [name, text] of Object.entries(files)) {
      if ((await Bun.file(join(String(dir), name)).text()) !== text) changed.push(name);
    }
    expect(changed.filter(name => files[name].includes("use strict"))).toEqual([
      "module.js",
      "exported.ts",
      "meta.js",
      "await.js",
    ]);
  });
});
