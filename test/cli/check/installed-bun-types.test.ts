// `bun check` gets the global `Bun` from the installed types and the global `JSON` from TypeScript's library.
import { expect, test } from "bun:test";
import { bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run } from "../../aot/harness/run";

const options = (more: object) =>
  JSON.stringify({
    compilerOptions: {
      strict: true,
      noEmit: true,
      target: "esnext",
      module: "esnext",
      moduleResolution: "bundler",
      lib: ["esnext"],
      ...more,
    },
  });

const smallTypes = {
  "types/bun/package.json": JSON.stringify({ name: "@types/bun", version: "1.0.0", types: "index.d.ts" }),
  "types/bun/index.d.ts": `/// <reference path="./bun.ns.d.ts" />\ndeclare module "bun" { function inspect(value: unknown): string; }\n`,
  "types/bun/bun.ns.d.ts": `import * as BunModule from "bun";\ndeclare global { export import Bun = BunModule; }\n`,
};
const typesOfThisRepository = {
  typeRoots: [join(import.meta.dir, "..", "..", "..", "packages")],
  types: ["bun-types"],
  skipLibCheck: true,
};
const worlds: Record<string, Record<string, string>> = {
  "no types of Bun": { "tsconfig.json": options({ typeRoots: ["./no-types-here"] }) },
  "a small @types/bun": {
    "tsconfig.json": options({ typeRoots: ["./types"], types: ["bun"], skipLibCheck: false }),
    ...smallTypes,
  },
  "the types of Bun of this repository": { "tsconfig.json": options(typesOfThisRepository) },
};

const usesGlobalBun = `export const shown = Bun.inspect(1);\n`;

const passesTypeArguments = `export const text = JSON.stringify<{ a: number }>({ a: 1 });
export const throughGlobalThis = globalThis.JSON.parse<{ a: number }>("{}");
const own = { parse: (text: string) => text };
export const ofItsOwn = own.parse<string>("{}");
export const two = JSON.parse<{ a: number }, string>("{}");
export const isWhatIsWritten: string = JSON.parse<{ a: number }>("{}");
`;

const cannotFindBun =
  "error TS2868: Cannot find name 'Bun'. Do you need to install type definitions for Bun? Try `bun add -d @types/bun` and then add 'bun' to the types field in your tsconfig.";

async function check(files: Record<string, string>, ...args: string[]) {
  using dir = tempDir("check-installed-bun-types", files);
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", ...args], String(dir));
  return { stdout: stdout.trim().split("\n"), stderr, exitCode };
}

for (const [world, files] of Object.entries(worlds)) {
  test.concurrent(`with ${world}: the global Bun is declared only by installed types`, async () => {
    const expected =
      world === "no types of Bun"
        ? { stdout: ["a.ts(1,22): " + cannotFindBun], exitCode: 1 }
        : { stdout: [""], exitCode: 0 };
    expect(await check({ ...files, "a.ts": usesGlobalBun })).toMatchObject(expected);
  });

  test.concurrent(`with ${world}: JSON.parse and JSON.stringify take no type arguments`, async () => {
    expect(await check({ ...files, "a.ts": passesTypeArguments })).toMatchObject({
      stdout: [
        "a.ts(1,36): error TS2558: Expected 0 type arguments, but got 1.",
        "a.ts(2,56): error TS2558: Expected 0 type arguments, but got 1.",
        "a.ts(4,35): error TS2558: Expected 0 type arguments, but got 1.",
        "a.ts(5,31): error TS2558: Expected 0 type arguments, but got 2.",
        "a.ts(6,51): error TS2558: Expected 0 type arguments, but got 1.",
      ],
      exitCode: 1,
    });
  });
}

test("without the types of Bun, the global Bun is not found, and the note says how to get them", async () => {
  const { stdout, stderr, exitCode } = await check({
    ...worlds["no types of Bun"],
    "a.ts": `export const server = Bun.serve({});\n`,
  });
  expect({ stdout, exitCode }).toEqual({ stdout: ["a.ts(1,23): " + cannotFindBun], exitCode: 1 });
  expect(stderr).toContain(
    "note: Bun's type definitions (console, fetch, Bun, bun:test) are not installed. Run: bun add -d @types/bun",
  );
});

test("types of Bun that tsconfig.json leaves out stay out", async () => {
  const tsconfig = JSON.stringify({ ...JSON.parse(options({ typeRoots: ["./types"], types: [] })), files: ["a.ts"] });
  const files = { "tsconfig.json": tsconfig, ...smallTypes, "a.ts": usesGlobalBun };
  const { stdout, stderr, exitCode } = await check(files);
  expect({ stdout, exitCode }).toEqual({ stdout: ["a.ts(1,22): " + cannotFindBun], exitCode: 1 });
  expect(stderr).toContain(
    "note: Bun's type definitions (console, fetch, Bun, bun:test) are installed, but tsconfig.json does not include them.",
  );
});

test("a global Bun that the project declares is the project's", async () => {
  for (const declaration of [
    `declare var Bun: { answer: 42 };\n`,
    `export {};\ndeclare global {\n  var Bun: { answer: 42 };\n}\n`,
  ]) {
    const files = {
      ...worlds["no types of Bun"],
      "bun.d.ts": declaration,
      "a.ts": `export const answer: 42 = Bun.answer;\n`,
    };
    expect(await check(files)).toMatchObject({ stdout: [""], exitCode: 0 });
  }
});

// What runs gives `import * as` of a text file, of Markdown and of a file that is imported for its path a module namespace
// object, and the string is its `default`.
const namespacesOfStrings = {
  ...worlds["the types of Bun of this repository"],
  "notes.txt": "some words\n",
  "a.ts": `import text, * as textFile from "./notes.txt";
import sameText, * as textModule from "./notes.txt" with { type: "text" };
import path, * as fileModule from "./notes.txt" with { type: "file" };
import html, * as mdModule from "./notes.txt" with { type: "md" };
import sameHtml, * as markdownModule from "./notes.txt" with { type: "markdown" };
export const namespaces: object[] = [textFile, textModule, fileModule, mdModule, markdownModule];
export const strings: string[] = [text, sameText, path, html, sameHtml];
export const defaults: string[] = [
  textFile.default,
  textModule.default,
  fileModule.default,
  mdModule.default,
  markdownModule.default,
];
`,
};

test.concurrent.each([[[]], [["--aot", "a.ts"]]])(
  "with the types of Bun of this repository: the namespace of a text file or of a file path has the string as its default, bun check %j",
  async args => {
    expect(await check(namespacesOfStrings, ...args)).toMatchObject({ stdout: [""], exitCode: 0 });
  },
);

test.concurrent("with the types of Bun of this repository: the namespace of a text file is not the text", async () => {
  const files = {
    ...worlds["the types of Bun of this repository"],
    "a.ts": `import * as textFile from "./notes.txt";\nexport const text: string = textFile;\n`,
  };
  expect(await check(files)).toMatchObject({
    stdout: [`a.ts(2,14): error TS2322: Type 'typeof import("*.txt")' is not assignable to type 'string'.`],
    exitCode: 1,
  });
});

// A diagnostic names the module of such a namespace by its pattern and its attributes.
test.concurrent.each(["file", "text", "md", "markdown", "bytes"])(
  "with the types of Bun of this repository: the namespace of a file imported with { type: %j } is not its default",
  async type => {
    const files = {
      ...worlds["the types of Bun of this repository"],
      "notes.txt": "some words\n",
      "a.ts": `import * as all from "./notes.txt" with { type: "${type}" };\nexport const value: string = all;\n`,
    };
    const expected = {
      stdout: [
        `a.ts(2,14): error TS2322: Type 'typeof import("*", { with: { type: "${type}" } })' is not assignable to type 'string'.`,
      ],
      exitCode: 1,
    };
    expect(await check(files)).toMatchObject(expected);
    expect(await check(files, "--aot", "a.ts")).toMatchObject(expected);
  },
);

// TypeScript refuses attributes on a module whose name is no pattern (TS1550), and still names them in the type.
test.concurrent(
  "the namespace of a module that is declared with attributes and without a pattern is named with them",
  async () => {
    const files = {
      ...worlds["no types of Bun"],
      "thing.d.ts": `declare module "virtual:thing" with { type: "thing" } {\n  const thing: string;\n  export default thing;\n}\n`,
      "a.ts": `import * as all from "virtual:thing" with { type: "thing" };\nexport const value: string = all;\n`,
    };
    expect(await check(files)).toMatchObject({
      stdout: [
        `a.ts(2,14): error TS2322: Type 'typeof import("virtual:thing", { with: { type: "thing" } })' is not assignable to type 'string'.`,
        `thing.d.ts(1,16): error TS1550: An ambient module declaration with import attributes must use a pattern name with an '*' character.`,
      ],
      exitCode: 1,
    });
  },
);

// `require()` of a text file gives the namespace object under `bun run`, and the text in a bundle and in an executable that
// imports the file nowhere (docs/compiler/compatibility.mdx). No declaration says both. The types of Bun have the namespace
// object, and a build stops where tsc does.
const lacksLength = `error TS2339: Property 'length' does not exist on type 'typeof import("*.txt")'.`;
const isNoText = `error TS2345: Argument of type 'typeof import("*.txt")' is not assignable to parameter of type 'string'.`;
const whatIsRequired: [string, string[], string[]][] = [
  ["has the text as its default", [`export const length: number = notes.default.length;`], []],
  ["has no length", [`export const length: number = notes.length;`], [`a.ts(2,37): ${lacksLength}`]],
  [
    "is no text beside an import of the file",
    [
      `import text, * as all from "./notes.txt";`,
      `const shout = (text: string) => text.toUpperCase();`,
      `export const shouted = [shout(text), shout(all.default), shout(notes)];`,
    ],
    [`a.ts(4,64): ${isNoText}`],
  ],
];

// A JavaScript file is type checked by `bun check` under checkJs. A build with --aot does not type check it.
test.concurrent(
  "with the types of Bun of this repository: a text file that require() loads in checked JavaScript",
  async () => {
    const files = {
      "tsconfig.json": options({ ...typesOfThisRepository, module: "preserve", allowJs: true, checkJs: true }),
      "notes.txt": "some words\n",
      "a.cjs": `const notes = require("./notes.txt");\nexports.length = notes.length;\nexports.text = notes.default.trim();\n`,
    };
    expect(await check(files)).toMatchObject({ stdout: [`a.cjs(2,24): ${lacksLength}`], exitCode: 1 });
    expect(await check(files, "--aot", "a.cjs")).toMatchObject({ stdout: [""], exitCode: 0 });
  },
);

test.concurrent.each(whatIsRequired)(
  "with the types of Bun of this repository: a text file that import = require() loads %s",
  async (_, lines, errors) => {
    const files = {
      "tsconfig.json": options({ ...typesOfThisRepository, module: "preserve" }),
      "notes.txt": "some words\n",
      "a.ts": [`import notes = require("./notes.txt");`, ...lines, ""].join("\n"),
    };
    const expected = { stdout: errors.length ? errors : [""], exitCode: errors.length ? 1 : 0 };
    expect(await check(files)).toMatchObject(expected);
    expect(await check(files, "--aot", "a.ts")).toMatchObject(expected);
  },
);
