import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { removedAtTheEnd, run } from "./harness/run";
import { test } from "./supported";

// A declaration that makes no value when it runs may have the name of an entry of an export list. A JSDoc `@typedef {..} s.Foo` is
// one: a namespace `s` that holds only a type, and that the file exports. What the module exports as `s` is then what the list
// says, wherever the declaration stands (#51354). Inside the file the name is no variable: a read of it finds the global.
type Declaration = [extension: string, text: string];
const declarations: Declaration[] = [
  ["js", `/** @typedef {number} s.Foo */`],
  ["js", `/** @typedef {number} s.Inner.Foo */`],
  ["js", `/**\n * @callback s.Foo\n * @param {number} a\n */`],
  ["ts", `export namespace s { export type Foo = number }`],
  ["ts", `export namespace s { export type A = 1 }\nexport namespace s { export type B = 2 }`],
  ["ts", `export declare namespace s { type Foo = number }`],
];
const refusedByTsc: Declaration[] = [
  ["ts", `export declare namespace s { const x: number }`],
  ["ts", `export declare function s(): void;`],
  ["ts", `export function s(a: number): void;`],
  ["ts", `export declare class s {}`],
  ["ts", `export declare const s: number;`],
  ["ts", `export declare enum s { a }`],
];
const lists: [text: string, read: string][] = [
  [`const f = () => 1;\nexport { f as s };`, "1"],
  [`const s = () => 1;\nexport { s };`, "1"],
  [`import { f } from "./values.mjs";\nexport { f as s };`, "2"],
  [`export { f as s } from "./values.mjs";`, "2"],
  [`export * as s from "./values.mjs";`, "default,f"],
  // Not a list: a declaration that makes the value.
  [`export const s = () => 1;`, "1"],
  [`export function s() {\n  return 1;\n}`, "1"],
];
// The name is a global, which the file reads where it loads and in a function. tsc accepts each.
const besideGlobal: Declaration[] = [
  ["ts", `export interface Buffer {\n  x: number;\n}`],
  ["ts", `export type Buffer = number;`],
  ["ts", `export namespace Buffer { export type Foo = number }`],
  ["js", `/** @typedef {number} Buffer */`],
  ["js", `/** @typedef {number} Buffer.Foo */`],
];
const readsGlobal = [
  `const f = () => 1;`,
  `export { f as Buffer };`,
  `export const inside = Buffer.name;`,
  `export const later = () => Buffer.name;`,
].join("\n");
const importsOfTheName: [text: string, read: string][] = [
  [`import { f as s } from "./values.mjs";\nexport { s };`, "2"],
  [`import s from "./values.mjs";\nexport { s };`, "2"],
  [`import * as s from "./values.mjs";\nexport { s };`, "default,f"],
];

type Row = { extension: string; declaration: string; list: string; printed: string; unchecked?: boolean };

// Each row is two modules: the declaration in front of the list, and behind it.
function program(rows: Row[]) {
  const files: Record<string, string> = {
    "package.json": `{ "name": "project", "type": "module" }`,
    "values.mjs": `export const f = () => 2;\nexport default f;\n`,
    "issue.js": `/** @typedef {number} s.Foo */\nconst f = () => 1;\nexport { f as s };\n`,
  };
  const main = [
    `import { s } from "./issue.js";`,
    `const read = s => (typeof s === "function" ? s() : Object.keys(s).join());`,
    `async function show(name, load) {`,
    `  try {`,
    `    const module = await load();`,
    `    const inside = "inside" in module ? [module.inside, module.later()] : [];`,
    `    console.log(name, Object.keys(module).join(), read(module.s ?? module.Buffer), ...inside);`,
    `  } catch (error) {`,
    `    console.log(name, "throws", error.message);`,
    `  }`,
    `}`,
    `await show("a name of an import statement", () => ({ s }));`,
  ];
  const expected = ["a name of an import statement s 1"];
  for (const { extension, declaration, list, printed, unchecked } of rows) {
    for (const text of [`${declaration}\n${list}`, `${list}\n${declaration}`]) {
      const name = `${expected.length}.${extension}`;
      files[name] = `${unchecked ? "// @ts-nocheck\n" : ""}${text}\n`;
      main.push(`await show("${name}", () => import("./${name}"));`);
      expected.push(`${name} ${printed}`);
    }
  }
  files["main.mjs"] = main.join("\n") + "\n";
  return { files, expected };
}

async function printsAsPlainBun({ files, expected }: ReturnType<typeof program>) {
  using dir = tempDir("aot-export-list-beside-no-value", files);
  const plain = await run([bunExe(), "main.mjs"], String(dir), bunEnv);
  expect(plain.stdout.trim().split("\n")).toEqual(expected);
  expect(plain.exitCode).toBe(0);

  const executable = join(String(dir), "program");
  await using _ = removedAtTheEnd(executable);
  const built = await run(
    [bunExe(), "build", "--compile", "--aot", "./main.mjs", "--outfile", executable],
    String(dir),
    bunEnv,
  );
  expect(built.stderr).not.toContain("error");
  expect(built.exitCode).toBe(0);
  const ran = await run([executable], String(dir), bunEnv);
  expect(ran.stdout.trim().split("\n")).toEqual(expected);
  expect(ran.exitCode).toBe(0);
}

test("a name of an export list beside a declaration that makes no value", async () => {
  const listed = [...declarations, ...refusedByTsc].flatMap(([extension, declaration]) =>
    lists.map(([list, read]): Row => ({ extension, declaration, list, printed: `s ${read}`, unchecked: true })),
  );
  const printed = "Buffer,inside,later 1 Buffer Buffer";
  const read = besideGlobal.map(([extension, declaration]): Row => ({
    extension,
    declaration,
    list: readsGlobal,
    printed,
  }));
  // Here the list names an import of the name, which the declaration leaves as it is.
  const imported = declarations.flatMap(([extension, declaration]) =>
    importsOfTheName.map(([list, read]): Row => ({
      extension,
      declaration,
      list,
      printed: `s ${read}`,
      unchecked: true,
    })),
  );
  await printsAsPlainBun(program([...listed, ...read, ...imported]));
});

// tsc refuses each of these files. A declaration that would make a value takes the name from the import, so the list exports a variable that nothing stores to.
test.todo("an import under the name of an exported declaration that makes no value", async () => {
  const rows = refusedByTsc.flatMap(([extension, declaration]) =>
    importsOfTheName.map(([list, read]): Row => ({
      extension,
      declaration,
      list,
      printed: `s ${read}`,
      unchecked: true,
    })),
  );
  await printsAsPlainBun(program(rows));
});
