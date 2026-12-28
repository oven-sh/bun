// Modules and exports that are not there.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const TIME = 180_000;

async function run(cwd: string, ...cmd: string[]) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, cwd, stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
async function agrees(files: Record<string, string>, flags: string[]) {
  using dir = tempDir("static-missing", files);
  const [entry] = Object.keys(files);
  const build = await run(dir, bunExe(), CLI, entry, "-o", "program", "--check", ...flags);
  expect(build).toMatchObject({ stderr: "", exitCode: 0 });
  const expected = await run(dir, bunExe(), entry);
  expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
  expect(await run(dir, "./program")).toEqual({
    ...expected,
    stdout: expected.stdout.replaceAll(`${dir}`, "/$bunfs/root"),
  });
}
const CLI = join(import.meta.dir, "../cli.ts");
const SHOW = "console.log(e.name, e.code, e.message, e.specifier, e.referrer, String(e.requireStack))";
const PROGRAMS: Record<string, Record<string, string>> = {
  "an optional dependency": {
    "main.cjs": 'require("p").load();',
    "node_modules/p/index.js": `try { require("absent/x"); } catch (e) { ${SHOW}; }
      exports.load = () => { try { require("./absent"); } catch (e) { ${SHOW}; } };`,
  },
  "a file of the program": { "main.cjs": `try { require("./absent"); } catch (e) { ${SHOW}; }` },
  "an import of a package that is loaded later": {
    "main.mjs": `for (const load of [() => import("p"), () => import("q")]) await load().catch(e => ${SHOW});`,
    "node_modules/p/index.js": 'import "@absent/a/b"; export const a = 1;',
    "node_modules/q/index.js": 'import "./absent"; export const a = 1;',
  },
  "a built-in export, in a package with a fallback": {
    "main.mjs": 'console.log(await import("p").then(p => p.f(), e => e.name + e.message));',
    "node_modules/p/index.js": 'import { format, absent } from "util"; export const f = () => format(typeof absent);',
  },
  "a built-in export, in a program that only reads members of that module": {
    "main.mjs":
      'import fs from "fs"; import "q"; console.log(fs.existsSync("/"), await import("p").catch(e => e.message));',
    "node_modules/q/index.js": 'const files = require("fs"); files.statSync("/"); require("fs").statSync("/");',
    "node_modules/p/index.js": 'import { absent } from "node:fs"; export const f = () => absent();',
  },
  "text that spells an import loads nothing": {
    "main.mjs": `console.log('import { a } from "sqlite"; import { a } from "test"; import { a } from "_tls_wrap";');`,
  },
  "types and text are no missing exports": {
    "main.ts": `import { PathLike, existsSync } from "node:fs"; import * as types from "./types";
      console.log(existsSync("/" as PathLike), types.a, 'import { absent } from "fs";');`,
    "types.ts": 'export type { PathLike } from "node:fs"; export const a = 1;',
  },
};

describe.skipIf(!hasTier).concurrent.each(["", "--without=inference"])("flags: %s", flag => {
  test.each(Object.keys(PROGRAMS))("%s", name => agrees(PROGRAMS[name], flag ? [flag] : []), TIME);
});
test.skipIf(!hasTier).concurrent.each([
  ["fs", 'const fs = require("fs"); add(fs);'],
  ["fs", 'add(require("node:fs"));'],
  ["fs/promises", 'const fs = require("fs"); add(fs.promises);'],
])(
  "a package may import a computed name of %s after %s",
  async (module, adding) => {
    using dir = tempDir("static-missing", {
      "main.mjs": 'import "adds"; console.log((await import("p")).f());',
      "node_modules/adds/index.js": `function add(o) { for (const key of ["stat"]) o[key + "Later"] = o[key]; } ${adding}`,
      "node_modules/p/index.js": `import { statLater } from "${module}"; export const f = path => path ? statLater(path) : 1;`,
    });
    expect(await run(dir, bunExe(), CLI, "main.mjs", "-o", "program")).toMatchObject({ exitCode: 0 });
    expect(await run(dir, "./program")).toEqual({ stdout: "1\n", stderr: "", exitCode: 0 });
    expect(await run(dir, bunExe(), "main.mjs")).toEqual({ stdout: "1\n", stderr: "", exitCode: 0 });
  },
  TIME,
);
test.skipIf(!hasTier)(
  "a warning names a built-in export that keeps Bun from starting",
  async () => {
    using dir = tempDir("static-missing", { "main.mjs": 'import { absent } from "node:fs"; console.log(absent);' });
    const { stderr, exitCode } = await run(dir, bunExe(), CLI, "main.mjs", "-o", "program");
    expect(stderr).toContain('has no export named "absent"');
    expect(exitCode).toBe(0);
  },
  TIME,
);
