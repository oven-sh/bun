// A class expression with modifiers behind a decorator, in every place where an expression can stand: a cross product
// of places, lists of modifiers and class bodies, checked by both `bun check` and TypeScript 7, which have to agree. No
// expected output is stored, because TypeScript is the oracle.
//
// TypeScript reads `export` and `declare` in such a list as it reads those of a declaration: after `export` the rest of
// a class that isn't in a block is in the await context, and after `declare` an `await` in the class doesn't get the
// statement parsed again. In a JavaScript file every modifier of TypeScript is an error.
//
// The same cross product for a class declaration, in every place where a statement can stand.
import { afterAll, expect, test } from "bun:test";
import { bunExe, tempDir } from "harness";
import { unlinkSync } from "node:fs";
import { join } from "node:path";
import { endChildren, longLimit } from "../children";
import { linesOf, tsc } from "./differential";

afterAll(endChildren);

const modifierLists = [
  "",
  "export",
  "declare",
  "abstract",
  "export default",
  "export declare",
  "declare export",
  "export abstract",
  "default",
  "public",
];
const classBodies = [
  "class {}",
  "class { [await] = 1 }",
  "class { [await f] = 1 }",
  "class extends (await) {}",
  "class extends (await f) {}",
  "class extends (await (f)) {}",
  "class { [await (f)] = 1 }",
  "class { static { await f; } }",
  "class await {}",
  "class { m() { return await (f); } }",
  "class K<T = typeof await> { [await] = 1 }",
];
// `E` is the expression. `#` is the number of the file, which makes the names that a script declares its own.
const places = [
  "const c# = E;",
  "function g#(c = E) {}",
  "function g#() { const c = E; }",
  "class Q# { m() { const c = E; } }",
  "switch (0) { case 0: const c = E; }",
  "namespace N# { const c = E; }",
  "async function g#() { const c = E; }",
  "const g# = () => E;",
  "{ const c = E; }",
  "switch (0) { case (E, 0): break; }",
  "class Q# { static { const c = E; } }",
  "class Q# { x = E; }",
  "class Q# extends (E) {}",
  "for (const c = E;;) {}",
  "namespace N# { function g() { const c = E; } }",
  "function g#() { { const c = E; } }",
];

const compilerOptions = {
  strict: true,
  noEmit: true,
  target: "esnext",
  module: "esnext",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
};
const globals = "declare const f: any;\ndeclare class Base<T> {\n  base: T;\n}\n";

/** One file for each combination, as a module and as a script. */
function programs(extension: string, count: { places: number; modifierLists: number; classBodies: number }) {
  const files: Record<string, string> = { "globals.d.ts": globals };
  let n = 0;
  for (const place of places.slice(0, count.places)) {
    // JavaScript has no namespaces.
    if (extension === "js" && place.startsWith("namespace")) continue;
    for (const modifiers of modifierLists.slice(0, count.modifierLists)) {
      for (const body of classBodies.slice(0, count.classBodies)) {
        for (const end of ["export {};\n", ""]) {
          const expression = `@f ${modifiers} ${body}`.replace("  ", " ");
          const statement = place.replaceAll("#", String(n)).replace("E", expression);
          files[`p${String(n++).padStart(4, "0")}.${extension}`] = `${statement}\n${end}`;
        }
      }
    }
  }
  return files;
}

const all = { places: places.length, modifierLists: modifierLists.length, classBodies: classBodies.length };
const some = { places: 5, modifierLists: 6, classBodies: 7 };

const declarationModifiers = [
  "",
  "declare",
  "export",
  "export declare",
  "export default",
  "abstract",
  "declare abstract",
  "export abstract",
];
const declarationDecorators = ["", "@f ", "@(await (f)) "];
const declarationBodies = [
  "class C# {}",
  "class C# { [await] = 1 }",
  "class C# extends (await) {}",
  "class C# extends (await f) {}",
  "class C# extends (await (f)) {}",
  "class C# { [await (f)] = 1 }",
  "class C# { @(await (f)) m() {} }",
  "class C#<T = typeof await> {}",
  "class C# { x = await (f) }",
  "class C# { static { await f; } }",
  "class C# { m(a = await (f)) {} }",
];
// Here the `await` isn't an expression. Other readers of a name meet it.
const namesInDeclarations = [
  "class C# implements await {}",
  "class C# extends Base<await> {}",
  "class C# { [await: string]: any }",
  "class C# { x = { await } }",
  "class C# { m<await>() {} }",
];
// `D` is the declaration.
const declarationPlaces = [
  "D",
  "if (1) D",
  "{ D }",
  "function h#() { D }",
  "namespace N# { D }",
  "x: D",
  "switch (0) { case 0: D }",
];
const plainEnds = ["export {};\n", ""];
// With these the parser that recovers reads the file: a class expression that only it reads, and a syntax error.
const endsForRecovery = ["const y# = @f declare class {};\n", "declare const z#: = 1;\n"];

/** One file for each combination and each of `ends`. */
function declarations(extension: string, bodies: string[], placeCount: number, ends: string[]) {
  const files: Record<string, string> = { "globals.d.ts": globals };
  let n = 0;
  for (const place of declarationPlaces.slice(0, placeCount)) {
    // JavaScript has no namespaces.
    if (extension === "js" && place.startsWith("namespace")) continue;
    for (const modifiers of declarationModifiers) {
      for (const decorator of declarationDecorators) {
        for (const body of bodies) {
          for (const end of ends) {
            const declaration = `${decorator}${modifiers} ${body}`.replace("  ", " ").trimStart();
            const text = `${place.replace("D", declaration)}\n${end}`.replaceAll("#", String(n));
            files[`p${String(n++).padStart(4, "0")}.${extension}`] = text;
          }
        }
      }
    }
  }
  return files;
}

// A heritage clause and a member of an exported class. `@1` and `@2` are places: in each file one of them is `await`
// and the others are a name.
const placesInExportedClass: [string, string][] = [
  ["<T extends @1 = @2>", ""],
  ["extends @1", ""],
  ["extends @1<@2>", ""],
  ["extends q(@1)", ""],
  ["extends q<@1>(@2)", ""],
  ["extends (@1)", ""],
  ["extends q.@1", ""],
  ["extends @1.q", ""],
  ["implements @1", ""],
  ["implements q<@1>", ""],
  ["implements q, @1", ""],
  ["extends q implements @1.r", ""],
  ["", "a: @1;"],
  ["", "[@1]: q;"],
  ["", "static a?: @1;"],
  ["", "@1: q;"],
  ["", "@1(): void;"],
  ["", "m(@1: q): void;"],
  ["", "m(a: @1): void;"],
  ["", "m(...@1: q[]): void;"],
  ["", "m({ @1 }: q): void;"],
  ["", "m([@1]: q): void;"],
  ["", "m(): @1;"],
  ["", "m(this: @1): void;"],
  ["", "m(a: q): a is @1;"],
  ["", "m(a: q): asserts a is @1;"],
  ["", "m(@1: q): @1 is r;"],
  ["", "get a(): @1;"],
  ["", "set a(@1: q);"],
  ["", "constructor(private @1: q);"],
  ["", "[@1: string]: q;"],
  ["", "[a: string]: @1;"],
  ["", "[a: @1]: q;"],
  ["", "@@1 a: q;"],
  ["", "@(@1) a: q;"],
  ["", "@q(@1) a: q;"],
  ["", "@q<@1>() a: q;"],
  ["", "m<@1>(): void;"],
  ["", "m<a extends @1>(): void;"],
  ["", "m<a = @1>(): void;"],
  ["", "m<const @1>(): void;"],
  ["", "a: `${@1}`;"],
  ["", "a: typeof @1;"],
  ["", "a: q[@1];"],
  ["", "a: keyof @1;"],
  ["", "a: { @1: q };"],
  ["", "a: { [@1]: q };"],
  ["", "a: { [@1: string]: q };"],
  ["", "a: (@1: q) => r;"],
  ["", "a: (b: q) => @1;"],
  ["", "a: new (@1: q) => r;"],
  ["", "a: [@1: q];"],
  ["", "a: [b: @1];"],
  ["", "a: q extends @1 ? r : s;"],
  ["", "a: q extends infer @1 ? r : s;"],
  ["", "a: { [@1 in q]: r };"],
  ["", "a: { [b in @1]: r };"],
  ["", "a: import('m').@1;"],
  ["", "a: q.@1;"],
  ["", "a: @1.q;"],
  ["", "a: @1<q>;"],
  ["", "a: q<@1>;"],
];

/** One declaration file for each place of each entry, with a class that `head` starts. */
function exportedClasses(head: string) {
  const names = "declare const q: any;\ndeclare const r: any;\ndeclare const z1: any;\ndeclare const z2: any;\n";
  const types = "interface q {}\ninterface r {}\ninterface s {}\ntype z1 = any;\ntype z2 = any;\n";
  const files: Record<string, string> = { "globals.d.ts": names + types };
  let n = 0;
  for (const [heritage, member] of placesInExportedClass) {
    const text = `${head} C${n}${heritage && " "}${heritage} { ${member} }\n`;
    for (const [place] of text.matchAll(/@\d/g)) {
      const program = text.replaceAll(place, "await").replace(/@(\d)/g, "z$1");
      files[`p${String(n++).padStart(4, "0")}.d.ts`] = program;
    }
  }
  return files;
}

/** Checks the files with both. TypeScript is the oracle. */
async function agreesWithTsc(files: Record<string, string>, options: object) {
  using dir = tempDir("bun-check-differential-class-expressions", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, ...options } }),
    ...files,
  });
  const root = String(dir);
  const check = async () => {
    const [theirs, ours] = await Promise.all([
      linesOf([tsc!, "-p", ".", "--pretty", "false"], root, root),
      linesOf([bunExe(), "check"], root, root),
    ]);
    return { theirs, ours: ours.filter(line => line.includes(": error TS")) };
  };
  const first = await check();
  expect(first.ours).toEqual(first.theirs);
  // A syntax error in one file keeps TypeScript from checking the others. So the files that had an error go, and the
  // rest is checked once more.
  for (const name of new Set(first.theirs.map(line => line.split("(")[0]))) unlinkSync(join(root, name));
  const second = await check();
  expect(second.ours).toEqual(second.theirs);
}

test.concurrent.skipIf(!tsc).each<[string, string, typeof all, object]>([
  ["TypeScript files", "ts", all, {}],
  ["TypeScript files with experimentalDecorators", "ts", { ...all, classBodies: 7 }, { experimentalDecorators: true }],
  ["declaration files", "d.ts", some, { skipLibCheck: false }],
  ["JavaScript files that are checked", "js", some, { allowJs: true, checkJs: true }],
  ["JavaScript files that are not checked", "js", some, { allowJs: true }],
  ["JavaScript files with experimentalDecorators", "js", some, { allowJs: true, experimentalDecorators: true }],
])(
  "reads the modifiers behind the decorator of a class expression like tsc, in %s",
  (_, extension, count, options) => agreesWithTsc(programs(extension, count), options),
  longLimit,
);

// The parser that doesn't recover leaves an `await` in such a class to the one that does. In a JavaScript file that
// first parser is another one than in a TypeScript file.
const everyPlace = declarationPlaces.length;
const withNames = [...declarationBodies, ...namesInDeclarations];
test.concurrent.skipIf(!tsc).each<[string, string, string[], number, string[], object]>([
  ["TypeScript files", "ts", declarationBodies, everyPlace, plainEnds, {}],
  ["declaration files", "d.ts", withNames, everyPlace, plainEnds, { skipLibCheck: false }],
  ["declaration files that are not checked", "d.ts", withNames, 2, plainEnds, { skipLibCheck: true }],
  ["JavaScript files that are checked", "js", declarationBodies, 2, plainEnds, { allowJs: true, checkJs: true }],
  ["TypeScript files that are all modules", "ts", declarationBodies, 2, plainEnds, { moduleDetection: "force" }],
  ["TypeScript files that the parser that recovers reads", "ts", declarationBodies, 2, endsForRecovery, {}],
  ["declaration files that the parser that recovers reads", "d.ts", withNames, 2, endsForRecovery, {}],
])(
  "reads an await in a class declaration with export or declare like tsc, in %s",
  (_, extension, bodies, placeCount, ends, options) =>
    agreesWithTsc(declarations(extension, bodies, placeCount, ends), options),
  longLimit,
);

// Each reader of a name has to know that the rest of an exported class is in the await context.
test.concurrent.skipIf(!tsc).each<[string, string, object]>([
  ["an exported class", "export class", { skipLibCheck: false }],
  ["an exported class that is not checked", "export declare class", { skipLibCheck: true }],
  ["a class without export", "declare class", { skipLibCheck: false }],
])(
  "in a declaration file, reads an await at each place of %s like tsc",
  (_, head, options) => agreesWithTsc(exportedClasses(head), options),
  longLimit,
);

// TypeScript parses a statement again if an `await` was a name in it. Which statements those are is asked for each
// file, and a file can be asked about while another one is checked. So the answer must not depend on the threads.
test.concurrent.skipIf(!tsc).each<[string, Record<string, string>]>([
  [
    "a file that another file imports",
    {
      "b.ts": "export const c = class extends (await (g)) {};\nconst pad = 1;\nexport const n = await (g);\n",
      "z.ts": 'import { c } from "./b";\nexport const k = new c();\nawait g;\n',
    },
  ],
  [
    "three files that import one another",
    {
      "a.ts": `import { c } from "./b";
import { k } from "./z";
export const d = [c, k];
const e = [await (g), @f export class extends (await (f)) {}];
await f;
`,
      "b.ts": `export const c = [await (g), @f export class extends (await (f)) {}];
await f;
export const n = await (g);
`,
      "z.ts": `import { d } from "./a";
export const k = [@f export class extends (await (f)) {}, await f, d];
await g;
`,
    },
  ],
])(
  "finds the statements that are parsed again for an await like tsc at every thread count, in %s",
  async (_, files) => {
    using dir = tempDir("bun-check-differential-class-expressions", {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { ...compilerOptions, module: "commonjs", moduleResolution: undefined },
      }),
      "globals.d.ts": "declare const f: any;\ndeclare const g: any;\n",
      ...files,
    });
    const root = String(dir);
    const theirs = await linesOf([tsc!, "-p", ".", "--pretty", "false"], root, root);
    for (const threads of [1, 8, 8, 8, 8, 8, 8]) {
      const ours = await linesOf([bunExe(), "check", `--threads=${threads}`], root, root);
      expect({ threads, errors: ours.filter(line => line.includes(": error TS")) }).toEqual({
        threads,
        errors: theirs,
      });
    }
  },
  longLimit,
);
