"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { letters } from "dough";
import { jsonStringify } from "../../bun-core/string/index.ts";

const RUSHSTACK_ESLINT_PATCH: Bytes = letters(
  '// ------------- `@rushstack/eslint-patch` -------------\n//\n// `eslint-config-next` loads it, and so do others. It changes the ESLint that has loaded the configuration, and looks for it above\n// itself, from `module.parent` to `module.parent`: `@eslint/eslintrc`, then ESLint. Where they are not, it throws, and here nothing\n// has loaded ESLint. So those that `eslint` would be in this directory are put above the first of these modules, or else those that\n// the package with the configuration finds.\n//\n// The script that runs a configuration file has this part too: `evaluate.rs`.\n{\n  const Module = require("node:module");\n  const { dirname, join } = require("node:path");\n  const resolveFilename = Module._resolveFilename;\n  const ofThePatch = /[\\\\/]@rushstack[\\\\/]eslint-patch[\\\\/]/;\n  const looksUp = /[\\\\/]lib(?:-commonjs)?[\\\\/]_patch-base\\.js$/;\n  const standIn = (file, parent) => ({ id: file, filename: file, path: dirname(file), parent });\n  Module._resolveFilename = function (request, from) {\n    const file = Reflect.apply(resolveFilename, this, arguments);\n    if (request !== "./_patch-base" || !ofThePatch.test(file) || !looksUp.test(file) || file in require.cache)\n      return file;\n    const above = [];\n    for (let module = from; module; module = module.parent) above.push(module);\n    try {\n      const paths = [process.cwd(), ...above.filter(it => !ofThePatch.test(it.filename)).map(it => it.path)];\n      const eslint = dirname(require.resolve("eslint/package.json", { paths }));\n      const eslintrc = dirname(require.resolve("@eslint/eslintrc/package.json", { paths: [eslint] }));\n      const value = standIn(join(eslintrc, "dist", "eslintrc.cjs"), standIn(join(eslint, "lib", "api.js")));\n      // What a module has for `parent` takes nothing but a module.\n      Object.defineProperty(above.at(-1), "parent", { value, configurable: true, writable: true });\n    } catch {\n      // ESLint is not installed. It says what it says without it.\n    }\n    return file;\n  };\n}\n',
);

/** The part of the program that the config file script also needs. */
export function eslintPatch(): Bytes {
  return RUSHSTACK_ESLINT_PATCH;
}

/** Writes `{ cwd, measures }`. `measures` tells the program to report what it loads. */
export function writeStart(cwd: Bytes, measures: boolean, out: Pinned<Buf>): void {
  "use inline";
  out.addShort(0x3a22647763227bn, 7);
  jsonStringify(cwd, out);
  out.add(measures ? letters(',"measures":true}') : letters(',"measures":false}'));
}
