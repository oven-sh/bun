// One program for each way in which a program can come by the path of a module. Each has a subject, seenFolder/seenSubject, whose path that way reads or finds, and a bystander,
// quietFolder/quietBystander, whose path nobody reads. Built with --obfuscate the program prints what it prints without, unless `obfuscated` says otherwise, and the executable holds of
// the four names those that are listed. It doesn't hold the path of a module that nobody reads, so a path that is made when the program runs may find nothing.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDirWithBunTypes as tempDir } from "harness";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { built, slot, spawned } from "../harness/commands";
import { bytesAndStoredStrings } from "../harness/executable-bytes";
import { buildFlags } from "../harness/flags";
import { describe, test } from "../supported";

const env = { ...bunEnv, NO_COLOR: "1" };
const buildLimit = 300_000;
const names = ["seenFolder", "seenSubject", "quietFolder", "quietBystander"];

async function compile(folder: string, entry: string, name: string, ...flags: string[]) {
  built(await spawned([bunExe(), "compile", entry, "--outfile", name, ...flags], folder, env));
  return join(folder, isWindows ? name + ".exe" : name);
}

async function buildBoth(files: Record<string, string>, folder: string) {
  const entry = Object.keys(files).find(file => file.startsWith("main."))!;
  const reference = await spawned([await compile(folder, entry, "reference")], folder, env);
  const executable = await compile(folder, entry, "obfuscated", buildFlags.obfuscate);
  const obfuscated = await spawned([executable], folder, env);
  const bytes = bytesAndStoredStrings(executable);
  return { reference, obfuscated, held: names.filter(name => bytes.includes(name)) };
}

const pathInExecutable = /(\$bunfs|~BUN)[\\/]root[\\/]seenFolder/;
const notFound = /^2 subject threw Cannot find module '\.[\\/]seenFolder[\\/]seenSubject'/;
const ways: Record<string, { held: string[]; obfuscated?: RegExp; files: Record<string, string> }> = {
  "cache-entry-under-a-resolved-name": {
    held: ["seenFolder", "seenSubject"],
    files: {
      "main.cjs":
        'const { quiet } = require("./quietFolder/quietBystander");\nconst { value } = require("./seenFolder/seenSubject");\nconst entry = require.cache[require.resolve("./seenFolder/seenSubject")];\nconsole.log(quiet(1), value, entry && entry.id, entry && entry.filename);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "cache-entry-stored-under-a-resolved-name": {
    held: ["seenFolder", "seenSubject", "quietFolder", "quietBystander"],
    files: {
      "main.cjs": `const { quiet } = require("./quietFolder/quietBystander");
const path = require.resolve("./seenFolder/seenSubject");
const shown = () => [require.cache[path]?.exports.value, path in require.cache, Object.keys(require.cache).includes(path)];
require.cache[path] = { exports: { value: "stored" } };
console.log(quiet(1), require("./seenFolder/seenSubject").value, shown());
delete require.cache[path];
Object.defineProperty(require.cache, "defined", { value: {}, enumerable: true, configurable: true, writable: true });
require.cache.defined = {};
console.log(shown());
`,
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "cache-keys-of-require-cache": {
    held: [],
    files: {
      "main.cjs":
        'const { quiet } = require("./quietFolder/quietBystander");\nconst { value } = require("./seenFolder/seenSubject");\nconsole.log(quiet(1), value, Object.keys(require.cache).sort().join());\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "children-and-parent-of-module-objects": {
    held: ["seenFolder", "seenSubject", "quietFolder", "quietBystander"],
    files: {
      "main.cjs":
        'const { quiet } = require("./quietFolder/quietBystander");\nconst { value, up } = require("./seenFolder/seenSubject.cjs");\nconsole.log(quiet(1), value, up, module.children.map(child => child.id).sort().join());\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.cjs": 'exports.value = "subject";\nexports.up = module.parent && module.parent.id;\n',
    },
  },
  "get-builtin-module-of-a-made-name": {
    held: [],
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconst name = Buffer.from("bm9kZTpvcw==", "base64").toString(); // @ts-expect-error\nconsole.log(quiet(1), value, typeof process.getBuiltinModule(name).EOL);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "load-by-import-meta-require": {
    held: ["seenFolder", "seenSubject"],
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nlet found; try { found = import.meta.require("./seenFolder/" + made).value; } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "load-by-import-of-a-made-name": {
    held: ["seenFolder", "seenSubject"],
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nlet found; try { found = (await import("./seenFolder/" + made)).value; } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "load-by-main-module-require": {
    held: ["seenFolder", "seenSubject", "quietFolder", "quietBystander"],
    files: {
      "main.cjs":
        'const { quiet } = require("./quietFolder/quietBystander");\nconst { value } = require("./seenFolder/seenSubject");\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nlet found; try { found = process.mainModule.require("./seenFolder/" + made).value; } catch (e) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "load-by-module-load": {
    held: ["seenFolder", "seenSubject"],
    obfuscated: /^2 subject threw Cannot find module '[^\n']+[\\/]seenFolder[\\/]seenSubject\.ts'\n$/,
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nimport Module from "node:module";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nlet found; try { const loaded = (Module as any)._load(import.meta.dir + "/seenFolder/" + made + ".ts"); found = loaded === undefined ? "nothing" : loaded.value; } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "load-by-module-require": {
    held: ["seenFolder", "seenSubject"],
    files: {
      "main.cjs":
        'const { quiet } = require("./quietFolder/quietBystander");\nconst { value } = require("./seenFolder/seenSubject");\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nlet found; try { found = module.require("./seenFolder/" + made).value; } catch (e) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "load-by-require-let-go": {
    held: ["seenFolder", "seenSubject"],
    obfuscated: notFound,
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nconst loader = [require][Number(made.length > 90)];\nlet found; try { found = loader("./seenFolder/" + made).value; } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "load-by-require-of-a-made-name": {
    held: ["seenFolder", "seenSubject"],
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nlet found; try { found = require("./seenFolder/" + made).value; } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "load-by-a-require-made-for-a-url-that-a-function-is-given": {
    held: ["seenFolder", "seenSubject"],
    files: {
      "main.mjs": `import { createRequire } from "node:module";
import { quiet } from "./quietFolder/quietBystander";
console.log(quiet(1), (url => createRequire(url)("./seenFolder/seenSubject.json"))(import.meta.url));
`,
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.json": '"subject"',
    },
  },
  "load-by-a-require-made-for-a-url-that-a-function-is-given-with-a-name": {
    held: ["seenFolder", "seenSubject"],
    files: {
      "main.mjs": `import { createRequire } from "node:module";
import { quiet } from "./quietFolder/quietBystander";
const load = (url, name) => createRequire(url)(name);
console.log(quiet(1), load(import.meta.url, "./seenFolder/seenSubject.json"));
`,
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.json": '"subject"',
    },
  },
  "main-by-argv-bun-main-and-require-main": {
    held: [],
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), value, process.argv[1], Bun.main, require.main && require.main.filename, import.meta.main);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "message-of-a-require-of-a-module-that-awaits": {
    held: [],
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { ask } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), ask());\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/awaits.mjs": "export const waited = await Promise.resolve(1);\n",
      "seenFolder/seenSubject.ts":
        'export const ask = () => { try { return require("./awaits.mjs"); } catch (e: any) { return e.name + ": " + e.message; } };\n',
    },
  },
  "message-of-a-require-that-finds-nothing": {
    held: ["seenFolder", "seenSubject"],
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { ask } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), ask());\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts":
        'export const ask = () => { try { return require("./nothing-here"); } catch (e: any) { return e.message; } };\n',
    },
  },
  "message-of-an-import-that-finds-nothing": {
    held: ["seenFolder", "seenSubject"],
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { ask } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), await ask());\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts":
        'const made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nexport const ask = () => import("./nothing-" + made).catch((e: any) => e.message);\n',
    },
  },
  "require-of-es-modules": {
    held: [],
    files: {
      "main.ts": `import { quiet } from "./quietFolder/quietBystander";
const given: any = process.argv.length > 0;
const a = given ? require("./seenFolder/seenSubject-a") : null;
const b = given && require("./seenFolder/seenSubject-b");
function load() { return require("./seenFolder/seenSubject-c"); }
let lazy: any;
const d = () => (lazy ??= require("./seenFolder/seenSubject-d"));
let e: any;
try { e = require("./seenFolder/seenSubject-e"); } catch {}
function destructure() { const { value } = require("./seenFolder/seenSubject-f"); return value; }
const { value: g } = require("./seenFolder/seenSubject-g");
const h = async () => (await import("./seenFolder/seenSubject-h")).value;
import { value as i } from "./seenFolder/seenSubject-i";
const again = () => require("./seenFolder/seenSubject-i");
console.log(quiet(1), a.value, b.value, load().value, d().value, d().value, e.value, destructure(), g, await h(), i, again().value);
`,
      "seenFolder/seenSubject-a.ts": `export const value = "a";
`,
      "seenFolder/seenSubject-b.ts": `export const value = "b";
`,
      "seenFolder/seenSubject-c.ts": `export const value = "c";
`,
      "seenFolder/seenSubject-d.ts": `export const value = "d";
`,
      "seenFolder/seenSubject-e.ts": `export const value = "e";
`,
      "seenFolder/seenSubject-f.ts": `export const value = "f";
`,
      "seenFolder/seenSubject-g.ts": `export const value = "g";
`,
      "seenFolder/seenSubject-h.ts": `export const value = "h";
`,
      "seenFolder/seenSubject-i.ts": `export const value = "i";
`,
      "quietFolder/quietBystander.ts": `export const quiet = (n: number) => n + 1;
`,
    },
  },
  "require-in-a-cycle": {
    held: [],
    files: {
      "main.ts": `import { quiet } from "./quietFolder/quietBystander";
import { run } from "./middle";
console.log(quiet(1), run());
`,
      "middle.ts": `export const own = () => 1;
let lazy: any;
export const run = () => [require("./seenFolder/seenSubject-a").given(), (lazy ??= require("./seenFolder/seenSubject-b")).given()].join();
`,
      "seenFolder/seenSubject-a.ts": `import { own } from "../middle";
export const given = () => own();
`,
      "seenFolder/seenSubject-b.ts": `import { own } from "../middle";
export const given = () => own();
`,
      "quietFolder/quietBystander.ts": `export const quiet = (n: number) => n + 1;
`,
    },
  },
  "require-in-a-commonjs-file": {
    held: [],
    files: {
      "main.cjs": `const { quiet } = require("./quietFolder/quietBystander");
const load = () => require("./seenFolder/seenSubject-a");
const b = process.argv.length > 0 ? require("./seenFolder/seenSubject-b") : null;
console.log(quiet(1), load().value, b.value);
`,
      "seenFolder/seenSubject-a.ts": `export const value = "a";
`,
      "seenFolder/seenSubject-b.cjs": `exports.value = "b";
`,
      "quietFolder/quietBystander.ts": `export const quiet = (n: number) => n + 1;
`,
    },
  },
  "require-of-json": {
    held: [],
    files: {
      "main.ts": `import { quiet } from "./quietFolder/quietBystander";
const load = () => require("./seenFolder/seenSubject-a.json");
const b = process.argv.length > 0 ? require("./seenFolder/seenSubject-b.json") : null;
console.log(quiet(1), load().value, b.value);
`,
      "seenFolder/seenSubject-a.json": `{ "value": "a" }
`,
      "seenFolder/seenSubject-b.json": `{ "value": "b" }
`,
      "quietFolder/quietBystander.ts": `export const quiet = (n: number) => n + 1;
`,
    },
  },
  "nobody-reads-anything": {
    held: [],
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), value);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "nobody-reads-anything-beside-a-text": {
    held: [],
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), value, new Function("a", "return a + " + process.argv.length)(1) > 0);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "own-dirname-of-a-commonjs-file": {
    held: ["seenFolder"],
    obfuscated: pathInExecutable,
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport subject from "./seenFolder/seenSubject.cjs";\nconsole.log(quiet(1), subject.read);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.cjs": "exports.read = __dirname;\n",
    },
  },
  "own-filename-of-a-commonjs-file": {
    held: ["seenFolder", "seenSubject"],
    obfuscated: pathInExecutable,
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport subject from "./seenFolder/seenSubject.cjs";\nconsole.log(quiet(1), subject.read);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.cjs": "exports.read = __filename;\n",
    },
  },
  "own-import-meta-dir": {
    held: ["seenFolder", "seenSubject"],
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { read } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), read);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": "export const read = [import.meta.dir, import.meta.dirname].join();\n",
    },
  },
  "own-import-meta-file": {
    held: ["seenFolder", "seenSubject"],
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { read } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), read);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": "export const read = [import.meta.file, import.meta.filename].join();\n",
    },
  },
  "own-import-meta-let-go": {
    held: ["seenFolder", "seenSubject"],
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { read } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), read);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts":
        "export const read = JSON.stringify(((m: any) => Object.keys(m).sort().map(k => typeof m[k] === 'string' ? m[k] : k))(import.meta));\n",
    },
  },
  "own-import-meta-path": {
    held: ["seenFolder", "seenSubject"],
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { read } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), read);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": "export const read = import.meta.path;\n",
    },
  },
  "own-import-meta-url": {
    held: ["seenFolder", "seenSubject"],
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { read } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), read);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": "export const read = import.meta.url;\n",
    },
  },
  "own-module-id-filename-paths": {
    held: ["seenFolder", "seenSubject"],
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport subject from "./seenFolder/seenSubject.cjs";\nconsole.log(quiet(1), subject.read);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.cjs":
        "exports.read = [module.id, module.filename, module.path, module.paths.length > 0].join();\n",
    },
  },
  "own-module-let-go": {
    held: ["seenFolder", "seenSubject"],
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport subject from "./seenFolder/seenSubject.cjs";\nconsole.log(quiet(1), subject.read);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.cjs":
        "exports.read = JSON.stringify(((m) => Object.keys(m).sort().map(k => typeof m[k] === 'string' ? m[k] : k))(module));\n",
    },
  },
  "own-url-made-of-import-meta-url": {
    held: ["seenFolder", "seenSubject"],
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { read } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), read);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const read = new URL("./beside.txt", import.meta.url).href;\n',
    },
  },
  "resolve-by-bun-resolve-of-a-made-name": {
    held: ["seenFolder", "seenSubject"],
    obfuscated: notFound,
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nlet found; try { found = await Bun.resolve("./seenFolder/" + made, import.meta.dir); } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "resolve-by-bun-resolve-sync-of-a-made-name": {
    held: ["seenFolder", "seenSubject"],
    obfuscated: notFound,
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nlet found; try { found = Bun.resolveSync("./seenFolder/" + made, import.meta.dir); } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "resolve-by-create-require": {
    held: ["seenFolder", "seenSubject"],
    obfuscated: pathInExecutable,
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nimport { createRequire } from "node:module";\nconst own = createRequire(import.meta.url);\nlet found; try { found = own.resolve("./seenFolder/" + made) + " " + own("./seenFolder/" + made).value; } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "resolve-by-import-meta-resolve-of-a-constant": {
    held: ["seenFolder", "seenSubject"],
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), value, import.meta.resolve("./seenFolder/seenSubject"));\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "resolve-by-import-meta-resolve-of-a-made-name": {
    held: ["seenFolder", "seenSubject"],
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nlet found; try { found = import.meta.resolve("./seenFolder/" + made); } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "resolve-by-import-meta-resolve-sync-of-a-made-name": {
    held: ["seenFolder", "seenSubject"],
    obfuscated: notFound,
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nlet found; try { found = import.meta.resolveSync("./seenFolder/" + made); } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "resolve-by-module-resolve-filename": {
    held: ["seenFolder", "seenSubject"],
    obfuscated: notFound,
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nimport Module from "node:module";\nlet found; try { found = (Module as any)._resolveFilename("./seenFolder/" + made, { id: import.meta.path, filename: import.meta.path, paths: [] }); } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "import-of-a-choice-with-a-type": {
    held: ["seenSubject"],
    files: {
      "main.mjs": `import { quiet } from "./quietFolder/quietBystander";
const loaded = await import(process.argv[99] ? "./other.json" : "./seenSubject.json", { with: { type: "json" } });
console.log(quiet(1), loaded.default);
`,
      "other.json": '"other"',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenSubject.json": '"subject"',
    },
  },
  "resolve-by-require-resolve-of-a-constant": {
    held: ["seenFolder", "seenSubject"],
    obfuscated: pathInExecutable,
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), value, require.resolve("./seenFolder/seenSubject"));\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "resolve-by-require-resolve-of-a-made-name": {
    held: ["seenFolder", "seenSubject"],
    obfuscated: pathInExecutable,
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nlet found; try { found = require.resolve("./seenFolder/" + made); } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "resolve-by-require-resolve-taken-as-a-value": {
    held: ["seenFolder", "seenSubject"],
    obfuscated: notFound,
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nconst resolve = require.resolve;\nlet found; try { found = resolve("./seenFolder/" + made); } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "text-that-is-evaluated-requires-through-main-module": {
    held: ["seenFolder", "seenSubject", "quietFolder", "quietBystander"],
    files: {
      "main.cjs":
        'const { quiet } = require("./quietFolder/quietBystander");\nconst { value } = require("./seenFolder/seenSubject");\nlet found; try { found = (0, eval)("process.mainModule.require(\'./quietFolder/quietBystander\').quiet(4)"); } catch (e) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "import-of-a-name-that-may-be-absent": {
    held: ["seenFolder", "seenSubject"],
    files: {
      "main.ts": `import { made } from "./quietFolder/quietBystander.mjs";
console.log(made(1));
`,
      "quietFolder/quietBystander.mjs": `import { make } from "../seenFolder/seenSubject.cjs";
export const made = n => make(n);
`,
      "seenFolder/seenSubject.cjs": `module.exports = require(process.argv[99] ? "./first.cjs" : "./second.cjs");
`,
      "seenFolder/first.cjs": `exports.make = n => n + 1;
`,
      "seenFolder/second.cjs": `exports["ma" + "ke"] = n => n + 2;
`,
    },
  },
  "worker-by-a-constant-path": {
    held: ["seenFolder", "seenSubject"],
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nconst worker = new Worker("./seenFolder/seenSubject.ts");\nconsole.log(quiet(1), await new Promise(resolve => { worker.onmessage = event => resolve(event.data); worker.onerror = event => resolve("error " + event.message); }));\nworker.terminate();\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'postMessage("worker says " + [import.meta.file].join());\n',
    },
  },
  "worker-by-a-made-path": {
    held: ["seenFolder", "seenSubject"],
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nconst worker = new Worker("./seenFolder/" + made + ".ts");\nconsole.log(quiet(1), await new Promise(resolve => { worker.onmessage = event => resolve(event.data); worker.onerror = event => resolve("error " + event.message); }));\nworker.terminate();\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'postMessage("worker says " + [import.meta.file].join());\n',
    },
  },
  "worker-by-a-url-of-import-meta-url": {
    held: ["seenFolder", "seenSubject"],
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nconst worker = new Worker(new URL("./seenFolder/seenSubject.ts", import.meta.url).href);\nconsole.log(quiet(1), await new Promise(resolve => { worker.onmessage = event => resolve(event.data); worker.onerror = event => resolve("error " + event.message); }));\nworker.terminate();\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'postMessage("worker says " + [import.meta.file].join());\n',
    },
  },
};

describe.concurrent("by each way to the path of a module an obfuscated executable answers as one that is not", () => {
  for (const [way, { held, obfuscated, files }] of Object.entries(ways)) {
    test(
      way,
      () =>
        slot(async () => {
          using dir = tempDir("aot-obfuscate-way", files);
          const both = await buildBoth(files, String(dir));
          expect({ ...both.obfuscated }).toMatchObject({
            stdout: obfuscated ? expect.stringMatching(obfuscated) : both.reference.stdout,
            exitCode: both.reference.exitCode,
          });
          expect(both.reference.exitCode).toBe(0);
          expect(both.held).toEqual(held);
        }),
      buildLimit,
    );
  }
});

describe.concurrent("an obfuscated executable says nothing about its sources:", () => {
  // The run time shows the modules of the image as files of the folder of the executable. An obfuscated executable says nothing about its sources: it shows those whose paths it holds.
  test(
    "the file system shows of the image what the executable holds",
    () =>
      slot(async () => {
        const files = {
          "main.ts":
            'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nimport { readdirSync, existsSync } from "node:fs";\nlet walk; try { walk = readdirSync(import.meta.dir).sort().join(); } catch (e: any) { walk = "threw " + e.code; }\nconsole.log(quiet(1), value, Bun.embeddedFiles.length, walk, existsSync(import.meta.dir + "/quietFolder/quietBystander.ts"));\n',
          "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
          "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
        };
        using dir = tempDir("aot-obfuscate-walk", files);
        const both = await buildBoth(files, String(dir));
        expect(both.reference.stdout).toBe("2 subject 0 main.ts,quietFolder,seenFolder true\n");
        expect(both.obfuscated.stdout).toBe("2 subject 0 main.ts false\n");
      }),
    buildLimit,
  );

  test(
    "require.resolve() gives an absolute path back only for a file outside the root that isn't code, JSON or an asset",
    () =>
      slot(async () => {
        using dir = tempDir("aot-obfuscate-absolute", {
          "notes.txt": "notes",
          "hosts": "127.0.0.1 localhost",
          "asset.txt": "asset",
          "shared.cjs": "exports.path = __filename;",
          "tool": "exports.path = __filename;",
          "typed": "export const path = import.meta.path;",
          "app/imports.mjs": 'export { path } from "../typed" with { type: "js" };',
          "settings.toml": "port = 1",
          "removed.toml": "port = 2",
          "app/seenFolder/seenSubject.ts": 'export const value = "subject";\n',
        });
        const [notes, hosts, asset, app] = ["notes.txt", "hosts", "asset.txt", "app"].map(name =>
          join(String(dir), name),
        );
        const paths = [
          app + "/../notes.txt",
          hosts,
          asset,
          join(app, "seenFolder", "seenSubject.ts"),
          app + "/../shared.cjs",
          app + "/../tool",
          app + "/../typed",
          app + "/../settings.toml",
          app + "/../removed.toml",
        ];
        writeFileSync(
          join(app, "main.cjs"),
          `const [notes, hosts, asset, subject, shared, tool, typed, settings, removed] = [${paths.map(path => `require.resolve(${JSON.stringify(path)})`)}];
console.log(notes);
console.log(hosts);
console.log(subject);
console.log(shared === require("../shared.cjs").path, tool === require("../tool").path, typed === require("./imports.mjs").path);
console.log(require("../settings.toml").port, require("../removed.toml").port, require(removed).port);
console.log([notes, asset, settings].map(path => require("node:fs").readFileSync(path, "utf8")).join());
`,
        );
        const executable = await compile(app, "main.cjs", "obfuscated", buildFlags.obfuscate, "--asset=../asset.txt");
        rmSync(asset);
        rmSync(join(String(dir), "removed.toml"));
        const { stdout, stderr, exitCode } = await spawned([executable], app, env);
        const subject = expect.stringMatching(pathInExecutable);
        expect({ lines: stdout.split("\n"), stderr, exitCode }).toEqual({
          lines: [notes, hosts, subject, "true true true", "1 2 2", "notes,asset,port = 1", ""],
          stderr: "",
          exitCode: 0,
        });
      }),
    buildLimit,
  );

  // A text that is evaluated finds no file of the program, with --obfuscate or without. Without, the run time knows the path for that of a file of the image and says what to do about it.
  test(
    "a text that is evaluated is refused a file of the program in both, in other words",
    () =>
      slot(async () => {
        const files = {
          "main.ts":
            'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconst text = "return import(" + JSON.stringify(import.meta.dir + "/quietFolder/quietBystander.ts") + ").then(m => typeof m.quiet, e => \'threw \' + e.message)";\nconsole.log(quiet(1), value, await new Function(text)());\n',
          "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
          "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
        };
        using dir = tempDir("aot-obfuscate-text", files);
        const both = await buildBoth(files, String(dir));
        expect(both.reference.stdout).toStartWith("2 subject threw Cannot load ");
        expect(both.reference.stdout).toContain("this executable can't load a module from a dynamic path");
        expect(both.obfuscated.stdout).toStartWith("2 subject threw Cannot find module ");
      }),
    buildLimit,
  );
});
