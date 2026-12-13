import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const late = `
export const read = import.meta.url;
export const path = import.meta.path;
const meta = import.meta;
export const computed = ["url", "dir", "file"].map(name => meta[name]).join(" ");
export const resolved = import.meta.resolve("./other.mjs");
`;

const files: Record<string, string> = {
  "package.json": `{ "name": "project", "type": "module" }`,
  "late.mjs": late,
  "other.mjs": `export const other = import.meta.url;\n`,
  "again.mjs": late,
  "imports.ts": `
import * as typed from "./late.mjs" with { type: "ts" };
import * as plain from "./late.mjs";
import * as dynamic from "./again.mjs";
export const answers = async () => {
  const typedLater = await import("./again.mjs", { with: { type: "js" } });
  return {
    statement: JSON.stringify(typed) === JSON.stringify(plain),
    call: JSON.stringify(typedLater) === JSON.stringify(dynamic),
    twice: typed !== plain,
    ends: typed.read.endsWith("/late.mjs") && typed.computed.endsWith(" late.mjs") && !typed.computed.includes("?"),
  };
};
`,
  "main.ts": `
import { answers } from "./imports";
import { other } from "./other.mjs";
import { other as underQuery } from "./other.mjs?ts";
import { other as underOwnLoader } from "./other.mjs?js";
const end = (url: string) => url.slice(url.lastIndexOf("/"));
console.log(JSON.stringify({ ...(await answers()), plain: end(other), query: end(underQuery), ownLoader: end(underOwnLoader) }));
`,
  "a.test.ts": `
import { expect, test } from "bun:test";
import { answers } from "./imports";
test("answers", async () => {
  expect(await answers()).toEqual({ statement: true, call: true, twice: true, ends: true });
});
`,
};

test("import.meta of a typed import names the file", async () => {
  using dir = tempDir("aot-import-meta-of-typed-import", files);
  const directory = String(dir);
  const expected = {
    statement: true,
    call: true,
    twice: true,
    ends: true,
    plain: "/other.mjs",
    query: "/other.mjs?ts",
    ownLoader: "/other.mjs?js",
  };
  const plain = await run([bunExe(), "main.ts"], directory, bunEnv);
  expect(JSON.parse(plain.stdout)).toEqual(expected);
  const program = join(directory, "program");
  const built = await run([bunExe(), "build", "--compile", "--aot", "main.ts", "--outfile", program], directory);
  expect(built.exitCode).toBe(0);
  const compiled = await run([program], directory, bunEnv);
  expect(JSON.parse(compiled.stdout)).toEqual(expected);
  expect(compiled.exitCode).toBe(0);
}, 180_000);

test("import.meta of a typed import in a test run", async () => {
  using dir = tempDir("aot-import-meta-of-typed-import-test", files);
  const directory = String(dir);
  for (const words of [[], ["--aot"]]) {
    const ran = await run([bunExe(), "test", ...words, "a.test.ts"], directory, bunEnv);
    expect(ran.stderr).toContain(" 1 pass");
    expect(ran.exitCode).toBe(0);
  }
}, 180_000);

test("a module beside an entry point of the same name has a URL of its own", async () => {
  using dir = tempDir("aot-import-meta-beside-entry-point", {
    "package.json": `{ "name": "project", "type": "module" }`,
    "main.ts": `import "./uses.mjs";\nconsole.log("entry point", import.meta.main, import.meta.url === Reflect.get(globalThis, "urlBeside"));\n`,
    "main.js": `export const url = import.meta.url;\nexport const computed = [import.meta].map(meta => meta["url"])[0];\n`,
    "uses.mjs": `import { computed, url } from "./main.js";\nglobalThis.urlBeside = url;\nconsole.log("beside", computed === url);\n`,
  });
  const directory = String(dir);
  const expected = "beside true\nentry point true false\n";
  const plain = await run([bunExe(), "main.ts"], directory, bunEnv);
  expect(plain.stdout).toBe(expected);
  const program = join(directory, "program");
  for (const naming of [[], ["--entry-naming", "[name].js"]]) {
    const build = [bunExe(), "build", "--compile", "--aot", ...naming, "main.ts", "--outfile", program];
    const built = await run(build, directory);
    expect(built.exitCode).toBe(0);
    const compiled = await run([program], directory, bunEnv);
    expect(compiled.stdout).toBe(expected);
    expect(compiled.exitCode).toBe(0);
  }
}, 180_000);
