// A class expression with modifiers behind a decorator, in every place where an expression can stand: a cross product
// of places, lists of modifiers and class bodies, checked by both `bun check` and TypeScript 7, which have to agree. No
// expected output is stored, because TypeScript is the oracle.
//
// TypeScript reads `export` and `declare` in such a list as it reads those of a declaration: after `export` the rest of
// a class that isn't in a block is in the await context, and after `declare` an `await` in the class doesn't get the
// statement parsed again. In a JavaScript file every modifier of TypeScript is an error.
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
// `E` is the expression. `N` makes the names that a script declares its own.
const places = [
  "const cN = E;",
  "function gN(c = E) {}",
  "function gN() { const c = E; }",
  "class QN { m() { const c = E; } }",
  "switch (0) { case 0: const c = E; }",
  "namespace NN { const c = E; }",
  "async function gN() { const c = E; }",
  "const gN = () => E;",
  "{ const c = E; }",
  "switch (0) { case (E, 0): break; }",
  "class QN { static { const c = E; } }",
  "class QN { x = E; }",
  "class QN extends (E) {}",
  "for (const c = E;;) {}",
  "namespace NN { function g() { const c = E; } }",
  "function gN() { { const c = E; } }",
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

/** One file for each combination, as a module and as a script. */
function programs(extension: string, count: { places: number; modifierLists: number; classBodies: number }) {
  const files: Record<string, string> = { "globals.d.ts": "declare const f: any;\n" };
  let n = 0;
  for (const place of places.slice(0, count.places)) {
    // JavaScript has no namespaces.
    if (extension === "js" && place.startsWith("namespace")) continue;
    for (const modifiers of modifierLists.slice(0, count.modifierLists)) {
      for (const body of classBodies.slice(0, count.classBodies)) {
        for (const end of ["export {};\n", ""]) {
          const expression = `@f ${modifiers} ${body}`.replace("  ", " ");
          const statement = place.replaceAll("N", String(n)).replace("E", expression);
          files[`p${String(n++).padStart(4, "0")}.${extension}`] = `${statement}\n${end}`;
        }
      }
    }
  }
  return files;
}

const all = { places: places.length, modifierLists: modifierLists.length, classBodies: classBodies.length };
const some = { places: 5, modifierLists: 6, classBodies: 7 };

test.concurrent.skipIf(!tsc).each<[string, string, typeof all, object]>([
  ["TypeScript files", "ts", all, {}],
  ["TypeScript files with experimentalDecorators", "ts", { ...all, classBodies: 7 }, { experimentalDecorators: true }],
  ["declaration files", "d.ts", some, { skipLibCheck: false }],
  ["JavaScript files that are checked", "js", some, { allowJs: true, checkJs: true }],
  ["JavaScript files that are not checked", "js", some, { allowJs: true }],
  ["JavaScript files with experimentalDecorators", "js", some, { allowJs: true, experimentalDecorators: true }],
])(
  "reads the modifiers behind the decorator of a class expression like tsc, in %s",
  async (_, extension, count, options) => {
    using dir = tempDir("bun-check-differential-class-expressions", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, ...options } }),
      ...programs(extension, count),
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
  },
  longLimit,
);
