// Which file a request for a module leads to, and when that runs. It is what Bun does, or else the build or the program says so.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

type Files = Record<string, string>;
/** The first file is the entry. */
async function buildAndRun(files: Files, ...flags: string[]) {
  using directory = tempDir("bun-static-requests", files);
  const [cwd, [entry]] = [`${directory}`, Object.keys(files)];
  async function run(...cmd: string[]) {
    if (isASAN) cmd.unshift("setarch", "-R");
    await using proc = Bun.spawn({ cmd, cwd, stderr: "pipe", env: bunEnv });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }
  const expected = await run(bunExe(), entry);
  expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
  const built = await run(bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", "program", "--check", ...flags);
  return { expected, built, actual: built.exitCode ? built : await run(`${cwd}/program`) };
}

const CODE_OF = `const attempt = f => { try { return f(); } catch (error) { return error.code ?? error.name; } };`;
const MADE = `const made = name => process.env.NO_SUCH_NAME ?? name;`;
const DUAL = {
  "node_modules/dual/package.json": `{ "name": "dual", "exports": { "import": "./esm.mjs", "require": "./cjs.cjs" } }`,
  "node_modules/dual/esm.mjs": `export const kind = "esm";`,
  "node_modules/dual/cjs.cjs": `exports.kind = "cjs";`,
};
const RINGS = Array.from({ length: 16 }, (_, n) => `ring${n}`);

const PROGRAMS: Record<string, Files> = {
  "sixteen files that export everything of each other": {
    "main.mjs": `import * as all from "rings/ring3.mjs"; console.log(Object.entries(all).sort().join());`,
    ...Object.fromEntries(
      RINGS.map((name, n) => [
        `node_modules/rings/${name}.mjs`,
        RINGS.map(other => `export * from "./${other}.mjs";`).join("") + `export const ${name} = ${n};`,
      ]),
    ),
  },
  "a member of an enum counts on from a computed one": {
    "main.ts": `import { Kind, inner, Space } from "./kinds"; console.log(JSON.stringify([Kind, Kind.Next, inner(), Space]));`,
    "kinds.ts": `const BASE = 10;
      export enum Kind { Length = "text".length, Next, Twice = Next * 2, Last }
      export function inner() { enum Kind { X = BASE, Next } return Kind; }
      export namespace Space { export enum E { X = BASE + 1, Y, "a b", Z = Math.abs(1), W } }`,
  },
  "require.resolve in a package goes by the rules of require": {
    "main.mjs": `import "tool";`,
    "node_modules/tool/index.js": `const { basename } = require("path");
      const [own, other] = [require.resolve("./x"), require.resolve("dual")];
      console.log(basename(own), basename(other), require(own).kind, require(other).kind);
      import(require.resolve("./x")).then(async m => console.log(m.kind, (await import(other)).kind, (await import(own)).kind));`,
    "node_modules/tool/x.js": `exports.kind = "js";`,
    "node_modules/tool/x.mjs": `export const kind = "mjs";`,
    ...DUAL,
  },
  "a computed name has the conditions of its kind of request": {
    "main.mjs": `${CODE_OF}${MADE}
      for (const name of ["#x", "dual", "self/a"]) console.log(attempt(() => require(made(name)).kind), (await import(made(name))).kind);`,
    "package.json": `{"name":"self","exports":{"./a":"./a.mjs"},"imports":{"#x":{"import":"./a.mjs","require":"./b.cjs"}}}`,
    "a.mjs": `export const kind="a"`,
    "b.cjs": `exports.kind="b"`,
    ...DUAL,
  },
  "a slash at the end asks for a directory": {
    "main.cjs": `${CODE_OF}${MADE}
      for (const name of ["a", "a/", "a/.", "b", "b/", "c/"]) console.log(name, attempt(() => require("./all/" + made(name)).kind)); require("tool");`,
    "all/a.js": `exports.kind = "file";`,
    "all/a/index.js": `exports.kind = "index";`,
    "all/b/index.js": `exports.kind = "b";`,
    "all/c.js": `exports.kind = "c";`,
    "node_modules/tool/index.js": `${CODE_OF}${MADE}
      for (const name of ["a", "a/", "a/.", "b", "b/", "c/"]) console.log(name, attempt(() => require("./all/" + made(name)).kind));`,
    "node_modules/tool/all/a.js": `exports.kind = "file";`,
    "node_modules/tool/all/a/index.js": `exports.kind = "index";`,
    "node_modules/tool/all/b/index.js": `exports.kind = "b";`,
    "node_modules/tool/all/c.js": `exports.kind = "c";`,
  },
  "a computed name finds a Markdown file": {
    "main.mjs": `${MADE} console.log((await import("./d/"+made("a")+".md")).default)`,
    "d/a.md": `# x

|a|b|
|-|-|
|1|~~2~~|

- [x] www.example.com <b>c</b>
`,
  },
};

describe.concurrent.skipIf(!hasTier).each(Object.entries(PROGRAMS))("%s", (_, files) => {
  test.each(["parts", "closed,snapshot", "inference"])("without %p", async without => {
    const { expected, actual } = await buildAndRun(files, "--without", without);
    expect(actual).toEqual(expected);
  });
});

test.concurrent.skipIf(!hasTier)("no other file answers for one that the executable lacks", async () => {
  const { actual } = await buildAndRun({
    "main.cjs": `${CODE_OF} const hidden = name => JSON.parse(JSON.stringify(name));
      require("./table.json"), require("./tool/index.js"), require("dual");
      for (const name of ["./table", "./tool", "./tool/"]) console.log(attempt(() => require(hidden(name)).kind));
      import(hidden("dual")).then(m => console.log(m.kind), error => console.log(error.code));`,
    "table.json": `{ "kind": "data" }`,
    "table.js": `exports.kind = "code";`,
    "tool.js": `exports.kind = "file";`,
    "tool/index.js": `exports.kind = "index";`,
    ...DUAL,
  });
  expect(actual.stdout).toBe("MODULE_NOT_FOUND\nMODULE_NOT_FOUND\nindex\nERR_MODULE_NOT_FOUND\n");
});
