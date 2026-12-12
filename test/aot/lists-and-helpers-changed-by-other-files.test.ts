import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const routes: Record<string, [string, string]> = {
  "an import": ["export {};", 'import { NAME } from "./lib.js";'],
  "a namespace": ["export {};", 'import * as all from "./lib.js";\nconst { NAME } = all;'],
  "an export from": ['export { NAME } from "./lib.js";', 'import { NAME } from "./middle.js";'],
  "an export of everything": ['export * from "./lib.js";', 'import { NAME } from "./middle.js";'],
  "an export under another name": [
    'import { NAME } from "./lib.js";\nexport { NAME as other };',
    'import { other as NAME } from "./middle.js";',
  ],
  "a default": ['import { NAME } from "./lib.js";\nexport default NAME;', 'import NAME from "./middle.js";'],
};
const mains: Record<string, string> = {
  "imported at run time":
    'import { show } from "./lib.js";\nconsole.log(show());\nawait import("./changer.js");\nconsole.log(show());\n',
  "imported": 'import { show } from "./lib.js";\nimport "./changer.js";\nconsole.log(show(), show());\n',
};
const list = `export const names = ["a"];
function reset(o, depth) { if (depth > 5) return reset(o, depth - 1); for (const name of names) o[name] = [3]; }
function sum(o, depth) { if (depth > 5) return sum(o, depth - 1); let total = 0; for (let i = 0; i < o.b.length; i++) { reset(o, 1); total += o.b[i]; } return total; }
export function show() { const o = { a: [1, 2], b: [3, 4, 5] }; return sum(o, 1) + JSON.stringify(o); }
`;
const helper = `export function Between() {}
function inherit(child, parent) { Between.prototype = parent.prototype; child.prototype = new Between(); }
function Base() {}
Base.prototype.name = () => "base";
function First() {}
inherit(First, Base);
export function show() { function Second() {} inherit(Second, Base); return [new First().name(), new Second().name(), new Second() instanceof Base].join(); }
`;
const changes = [
  ["names", list, 'names.push("b");'],
  ["names", list, 'names[0] = "b";'],
  ["Between", helper, 'Between.prototype.name = () => "changed";'],
];
const files: [string, string, Record<string, string>, string[]][] = [];
for (const [route, [middle, imports]] of Object.entries(routes))
  for (const [way, main] of Object.entries(mains))
    for (const [name, lib, change] of changes)
      for (const flags of [[], ["--splitting"]])
        if (!(lib === helper && way === "imported at run time"))
          files.push([
            [change, route, way, ...flags].join(", "),
            "main.js",
            {
              "lib.js": lib,
              "middle.js": middle.replaceAll("NAME", name) + "\n",
              "changer.js": `${imports.replaceAll("NAME", name)}\n${change}\n`,
              "main.js": main,
            },
            flags,
          ]);

test.concurrent.each(files)(
  "a list of names or a helper's constructor that another file changes: %s",
  async (_, file, program, flags) => {
    using dir = tempDir("aot-lists-and-helpers-changed-by-other-files", program);
    const directory = String(dir);
    const env = { ...bunEnv, NO_COLOR: "1" };
    const built = await run(
      [bunExe(), "build", "--compile", "--aot", "--format=esm", ...flags, file, "--outfile", "program"],
      directory,
      env,
    );
    expect(built).toMatchObject({ exitCode: 0 });
    const [plain, compiled] = await Promise.all([
      run([bunExe(), file], directory, env),
      run([join(directory, isWindows ? "program.exe" : "program")], directory, env),
    ]);
    expect(plain).toMatchObject({ exitCode: 0 });
    expect(compiled).toEqual({ stdout: plain.stdout, stderr: plain.stderr, exitCode: 0 });
  },
);
