import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const counted = `
globalThis.runs = (globalThis.runs ?? 0) + 1;
export const run = globalThis.runs;
export const url = import.meta.url;
`;

const files: Record<string, string> = {
  "package.json": `{ "name": "project", "type": "module" }`,
  "x.mjs": counted,
  "alone.mjs": counted,
  "main.ts": `
import * as plain from "./x.mjs";
import * as typed from "./x.mjs" with { type: "ts" };
import * as underQuery from "./x.mjs?ts";
import * as underOtherQuery from "./x.mjs?type=ts";
import * as alone from "./alone.mjs?type=js";
const typedLater = await import("./x.mjs", { with: { type: "ts" } });
const modules = [plain, typed, underQuery, underOtherQuery, alone];
const ends = modules.map(it => it.url.slice(it.url.lastIndexOf("/")));
const runs = modules.map(it => it.run);
console.log(JSON.stringify({ ends, runs, same: (typedLater as unknown) === typed }));
`,
};

test("import one file plainly, with a type and with the type as a query", async () => {
  using dir = tempDir("aot-typed-import-beside-query", files);
  const directory = String(dir);
  const expected = {
    ends: ["/x.mjs", "/x.mjs", "/x.mjs?ts", "/x.mjs?type=ts", "/alone.mjs?type=js"],
    runs: [1, 2, 3, 4, 5],
    same: true,
  };
  const plain = await run([bunExe(), "main.ts"], directory, bunEnv);
  expect(JSON.parse(plain.stdout)).toEqual(expected);
  const program = join(directory, "program");
  const built = await run([bunExe(), "build", "--compile", "--aot", "main.ts", "--outfile", program], directory);
  expect(built.stderr).not.toContain("internal compiler error");
  expect(built.exitCode).toBe(0);
  const compiled = await run([program], directory, bunEnv);
  expect(JSON.parse(compiled.stdout)).toEqual(expected);
  expect(compiled.exitCode).toBe(0);
}, 180_000);

const words = ["json", "jsonc", "json5", "yaml"];

const dataFiles: Record<string, string> = {
  "package.json": `{ "name": "project", "type": "module" }`,
  "x.mjs": counted,
  "list.mjs": `[1]`,
  "main.ts": `
// @ts-nocheck
import text from "./x.mjs" with { type: "text" };
import * as underText from "./x.mjs?text";
import * as underTypeText from "./x.mjs?type=text";
import file from "./x.mjs" with { type: "file" };
import * as underFile from "./x.mjs?file";
${words.map(it => `import ${it} from "./list.mjs" with { type: "${it}" }; import * as under_${it} from "./list.mjs?${it}";`).join("\n")}
const textLater = await import("./x.mjs", { with: { type: "text" } });
const modules = [underText, underTypeText, underFile];
console.log(JSON.stringify({
  text: text.includes("export const run"),
  later: textLater.default === text,
  file: typeof file,
  ends: modules.map(it => it.url.slice(it.url.lastIndexOf("/"))),
  runs: modules.map(it => it.run),
  lists: [${words.join(", ")}],
  keys: [${words.map(it => `Object.keys(under_${it})`).join(", ")}],
}));
`,
};

test("import one file of code as data and with the type as a query", async () => {
  using dir = tempDir("aot-data-import-beside-query", dataFiles);
  const directory = String(dir);
  const expected = {
    text: true,
    later: true,
    file: "string",
    ends: ["/x.mjs?text", "/x.mjs?type=text", "/x.mjs?file"],
    runs: [1, 2, 3],
    lists: words.map(() => [1]),
    keys: words.map(() => []),
  };
  const plain = await run([bunExe(), "main.ts"], directory, bunEnv);
  expect(JSON.parse(plain.stdout)).toEqual(expected);
  const program = join(directory, "program");
  const built = await run([bunExe(), "build", "--compile", "--aot", "main.ts", "--outfile", program], directory);
  expect(built.stderr).not.toContain("internal compiler error");
  expect(built.exitCode).toBe(0);
  const compiled = await run([program], directory, bunEnv);
  expect(JSON.parse(compiled.stdout)).toEqual(expected);
  expect(compiled.exitCode).toBe(0);
}, 180_000);

const computedFiles: Record<string, string> = {
  "package.json": `{ "name": "project", "type": "module" }`,
  "x.mjs": counted,
  "y.mjs": counted,
  "list.mjs": `[1]`,
  "main.ts": `
// @ts-nocheck
import list from "./list.mjs" with { type: "json" };
import * as underJson from "./list.mjs?json";
import * as underText from "./x.mjs?text";
import * as underTypeText from "./x.mjs?type=text";
import * as underTextOnly from "./y.mjs?text";
const name = ["./x", "mjs"].join(".");
const other = ["./y", "mjs"].join(".");
const listName = ["./list", "mjs"].join(".");
const literal = (await import("./y.mjs", { with: { type: "text" } })).default;
const isText = it => typeof it === "string" && it.includes("export const run");
console.log(JSON.stringify({
  list: (await import(listName, { with: { type: "json" } })).default === list,
  keys: Object.keys(underJson),
  text: isText((await import(name, { with: { type: "text" } })).default),
  other: isText((await import(other, { with: { type: "text" } })).default),
  literal: isText(literal),
  ends: [underText, underTypeText, underTextOnly].map(it => it.url.slice(it.url.lastIndexOf("/"))),
  query: (await import(name + "?text")).run === underText.run,
  typeQuery: (await import(name + "?type=text")).run === underTypeText.run,
}));
`,
};

// The last is the program that runs.
const runs: Record<string, string[][]> = {
  "an executable": [["build", "--compile", "--aot", "main.ts", "--outfile", "program"], ["./program"]],
  "a program in place": [
    ["build", "--compile", "--aot", "--compile-in-place", "main.ts", "--outfile", "program"],
    ["./program"],
  ],
  "bun run --aot": [["run", "--aot", "main.ts"]],
};

for (const [name, commands] of Object.entries(runs)) {
  test(`${name}: import one file of code as data by a computed name beside the type as a query`, async () => {
    using dir = tempDir("aot-computed-data-import-beside-query", computedFiles);
    const directory = String(dir);
    const expected = {
      list: true,
      keys: [],
      text: true,
      other: true,
      literal: true,
      ends: ["/x.mjs?text", "/x.mjs?type=text", "/y.mjs?text"],
      query: true,
      typeQuery: true,
    };
    const plain = await run([bunExe(), "main.ts"], directory, bunEnv);
    expect(JSON.parse(plain.stdout)).toEqual(expected);
    for (const [index, [first, ...rest]] of commands.entries()) {
      const command = first === "./program" ? [join(directory, "program")] : [bunExe(), first, ...rest];
      const ran = await run(command, directory, bunEnv);
      expect(ran.stderr).not.toContain("internal compiler error");
      if (index === commands.length - 1) {
        expect(JSON.parse(ran.stdout)).toEqual(expected);
      }
      expect(ran.exitCode).toBe(0);
    }
  }, 180_000);
}
