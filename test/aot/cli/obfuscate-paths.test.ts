// One program for each way in which a program can come by the path of a module. Each has a subject, seenFolder/seenSubject, whose path that way reads or finds, and a bystander,
// quietFolder/quietBystander, whose path nobody reads. Its row stores what it prints. Built with --obfuscate the program prints the same, unless `obfuscated` says otherwise, and the
// executable holds of the four names those that are listed. It doesn't hold the path of a module that nobody reads, so a path that is made when the program runs may find nothing.
// What a build without the flag writes holds every one of the names that the program spells, be it an executable or, on the lane with a sanitizer, the program alone.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDirWithBunTypes as tempDir } from "harness";
import { rmSync, writeFileSync } from "node:fs";
import { open, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { built, slot, spawned } from "../harness/commands";
import { buildFlags } from "../harness/flags";
import { withoutDebugInformation } from "../harness/without-debug-information";
import { describe, test } from "../supported";

const env = { ...bunEnv, NO_COLOR: "1" };
const buildLimit = 300_000;
const names = ["seenFolder", "seenSubject", "quietFolder", "quietBystander"];
const ranToItsEnd = { stderr: "", exitCode: 0, signal: null };
type Run = Awaited<ReturnType<typeof spawned>>;

async function compile(folder: string, entry: string, name: string, ...flags: string[]) {
  built(
    await spawned([bunExe(), "compile", entry, "--outfile", name, ...withoutDebugInformation, ...flags], folder, env),
  );
  return join(folder, isWindows ? name + ".exe" : name);
}

/** The strings that the images of an executable store. What an image only shows, such as the name of a function, is coded there: its characters do not stand in the file. */
async function storedStrings(executable: string) {
  // The command takes no other flag, not from the environment either.
  const { BUN_OPTIONS: _, ...plain } = bunEnv;
  const printed = await spawned([bunExe(), "build", "--aot-stored-strings", executable], dirname(executable), plain);
  if (printed.signal || !printed.stdout) throw new Error(`no stored strings of ${executable}: ${printed.stderr}`);
  return printed.stdout;
}

/**
 * Which of the names an executable holds, in its bytes or in a string that one of its images stores. It is the size of Bun, so it is read a piece at a time from its end: the program lies there,
 * in front of the table of symbols where Bun has one. A name that was found is not looked for again, and the stored strings are asked for where a name is still missing. Nothing here
 * holds the thread of the test for long, so the builds of the other cases go on.
 */
async function namesIn(path: string) {
  const pieceSize = 1 << 22;
  const overlap = Math.max(...names.map(name => name.length)) - 1;
  const piece = Buffer.allocUnsafe(pieceSize + overlap);
  const missing = new Set(names);
  {
    await using file = await open(path, "r");
    const { size } = await file.stat();
    for (let end = size; end > 0 && missing.size > 0;) {
      const start = Math.max(0, end - pieceSize);
      // A piece reaches into the one that was read before it, so a name that lies across both is whole in it.
      const length = Math.min(end - start + overlap, size - start);
      // A read may return fewer bytes than were asked for. It returns none only at the end of the file.
      for (let filled = 0; filled < length;) {
        const { bytesRead } = await file.read(piece, filled, length - filled, start + filled);
        if (bytesRead === 0) throw new Error(`${path} ends at ${start + filled}, in front of its ${size} bytes`);
        filled += bytesRead;
      }
      const seen = piece.subarray(0, length);
      for (const name of missing) if (seen.includes(name)) missing.delete(name);
      end = start;
    }
  }
  if (missing.size > 0) {
    const stored = await storedStrings(path);
    for (const name of missing) if (stored.includes(name)) missing.delete(name);
  }
  return names.filter(name => !missing.has(name));
}

/** The names that a program spells, in the path of a file or in its text. */
const spelledBy = (files: Record<string, string>) => names.filter(name => JSON.stringify(files).includes(name));

/** What a run printed, with <image> for the root of the image, which is B:\~BUN\root on Windows, and <sources> for the temporary folder of the case. */
const shown = (printed: string, folder: string) =>
  printed
    .replaceAll("\\", "/")
    .replaceAll(folder.replaceAll("\\", "/"), "<sources>")
    .replace(/(?:\/\$bunfs|\/?B:\/~BUN)\/root/g, "<image>");
const asShown = (run: Run, folder: string) => ({ ...run, stdout: shown(run.stdout, folder) });

async function buildBoth(files: Record<string, string>, folder: string) {
  const entry = Object.keys(files).find(file => file.startsWith("main."))!;
  const plain = await compile(folder, entry, "reference");
  const reference = await spawned([plain], folder, env);
  const heldByReference = await namesIn(plain);
  // A case holds one executable at a time: each is the size of Bun. On Windows a program that has just ended may not be removed yet, and goes with its folder.
  if (!isWindows) await rm(plain);
  const executable = await compile(folder, entry, "obfuscated", buildFlags.obfuscate);
  const obfuscated = await spawned([executable], folder, env);
  return { reference, obfuscated, held: { reference: heldByReference, obfuscated: await namesIn(executable) } };
}

// `prints`: what the program prints, as `shown` gives it. `obfuscated`: what it prints built with --obfuscate, where that is something else.
const ways: Record<
  string,
  { held: string[]; prints: string | RegExp; obfuscated?: string; files: Record<string, string> }
> = {
  "cache-entry-under-a-resolved-name": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 subject undefined undefined\n",
    files: {
      "main.cjs":
        'const { quiet } = require("./quietFolder/quietBystander");\nconst { value } = require("./seenFolder/seenSubject");\nconst entry = require.cache[require.resolve("./seenFolder/seenSubject")];\nconsole.log(quiet(1), value, entry && entry.id, entry && entry.filename);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "cache-entry-stored-under-a-resolved-name": {
    held: ["seenFolder", "seenSubject", "quietFolder", "quietBystander"],
    prints: '2 subject [ "stored", true, true ]\n[ undefined, false, false ]\n',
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
    prints: "2 subject \n",
    files: {
      "main.cjs":
        'const { quiet } = require("./quietFolder/quietBystander");\nconst { value } = require("./seenFolder/seenSubject");\nconsole.log(quiet(1), value, Object.keys(require.cache).sort().join());\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "children-and-parent-of-module-objects": {
    held: ["seenFolder", "seenSubject", "quietFolder", "quietBystander"],
    prints: "2 subject . <image>/seenFolder/seenSubject.cjs\n",
    files: {
      "main.cjs":
        'const { quiet } = require("./quietFolder/quietBystander");\nconst { value, up } = require("./seenFolder/seenSubject.cjs");\nconsole.log(quiet(1), value, up, module.children.map(child => child.id).sort().join());\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.cjs": 'exports.value = "subject";\nexports.up = module.parent && module.parent.id;\n',
    },
  },
  "get-builtin-module-of-a-made-name": {
    held: [],
    prints: "2 subject string\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconst name = Buffer.from("bm9kZTpvcw==", "base64").toString(); // @ts-expect-error\nconsole.log(quiet(1), value, typeof process.getBuiltinModule(name).EOL);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "load-by-import-meta-require": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 subject subject\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nlet found; try { found = import.meta.require("./seenFolder/" + made).value; } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "load-by-import-of-a-made-name": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 subject\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nlet found; try { found = (await import("./seenFolder/" + made)).value; } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "load-by-main-module-require": {
    held: ["seenFolder", "seenSubject", "quietFolder", "quietBystander"],
    prints:
      /^2 subject threw Cannot load '<image>\/seenFolder\/seenSubject\.ts': this executable can't load a module from a dynamic path\./,
    files: {
      "main.cjs":
        'const { quiet } = require("./quietFolder/quietBystander");\nconst { value } = require("./seenFolder/seenSubject");\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nlet found; try { found = process.mainModule.require("./seenFolder/" + made).value; } catch (e) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "load-by-module-load": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 subject nothing\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nimport Module from "node:module";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nlet found; try { const loaded = (Module as any)._load(import.meta.dir + "/seenFolder/" + made + ".ts"); found = loaded === undefined ? "nothing" : loaded.value; } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "load-by-module-require": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 subject subject\n",
    files: {
      "main.cjs":
        'const { quiet } = require("./quietFolder/quietBystander");\nconst { value } = require("./seenFolder/seenSubject");\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nlet found; try { found = module.require("./seenFolder/" + made).value; } catch (e) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "load-by-require-let-go": {
    held: ["seenFolder", "seenSubject"],
    prints:
      /^2 subject threw Cannot load '<image>\/seenFolder\/seenSubject\.ts': this executable can't load a module from a dynamic path\./,
    obfuscated: "2 subject threw Cannot find module './seenFolder/seenSubject'\nRequire stack:\n- <image>/main.ts\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nconst loader = [require][Number(made.length > 90)];\nlet found; try { found = loader("./seenFolder/" + made).value; } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "load-by-require-of-a-made-name": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 subject\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nlet found; try { found = require("./seenFolder/" + made).value; } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "load-by-a-require-made-for-a-url-that-a-function-is-given": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 subject\n",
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
    prints: "2 subject\n",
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
    prints: "2 subject <image>/main.ts <image>/main.ts undefined true\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), value, process.argv[1], Bun.main, require.main && require.main.filename, import.meta.main);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "message-of-a-require-of-a-module-that-awaits": {
    held: ["seenFolder", "seenSubject"],
    prints:
      '2 TypeError: require() async module "<image>/seenFolder/awaits.mjs" is unsupported. use "await import()" instead.\n',
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { ask } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), ask());\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      // require() hands over a module whose awaits all wait for settled promises. A job settles this one later.
      "seenFolder/awaits.mjs":
        "export const waited = await new Promise(resolve => queueMicrotask(() => resolve(1)));\n",
      "seenFolder/seenSubject.ts":
        'export const ask = () => { try { return require("./awaits.mjs"); } catch (e: any) { return e.name + ": " + e.message; } };\n',
    },
  },
  "message-of-a-require-that-finds-nothing": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 Cannot find module './nothing-here'\nRequire stack:\n- <image>/seenFolder/seenSubject.ts\n",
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
    prints: "2 Cannot find module './nothing-seenSubject' imported from <image>/seenFolder/seenSubject.ts\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { ask } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), await ask());\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts":
        'const made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nexport const ask = () => import("./nothing-" + made).catch((e: any) => e.message);\n',
    },
  },
  // require() hands over a module whose awaits all wait for settled promises. No message is made, and the program prints the module.
  "no-message-of-a-require-of-a-module-whose-awaits-are-settled": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 Module {\n  waited: 1,\n}\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { ask } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), ask());\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/awaits.mjs": "export const waited = await Promise.resolve(1);\n",
      "seenFolder/seenSubject.ts":
        'export const ask = () => { try { return require("./awaits.mjs"); } catch (e: any) { return e.name + ": " + e.message; } };\n',
    },
  },
  "nobody-reads-anything": {
    held: [],
    prints: "2 subject\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), value);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "nobody-reads-anything-beside-a-text": {
    held: [],
    prints: "2 subject true\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), value, new Function("a", "return a + " + process.argv.length)(1) > 0);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "own-dirname-of-a-commonjs-file": {
    held: ["seenFolder"],
    prints: "2 <sources>/seenFolder\n",
    obfuscated: "2 <image>/seenFolder\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport subject from "./seenFolder/seenSubject.cjs";\nconsole.log(quiet(1), subject.read);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.cjs": "exports.read = __dirname;\n",
    },
  },
  "own-filename-of-a-commonjs-file": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 <sources>/seenFolder/seenSubject.cjs\n",
    obfuscated: "2 <image>/seenFolder/seenSubject.cjs\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport subject from "./seenFolder/seenSubject.cjs";\nconsole.log(quiet(1), subject.read);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.cjs": "exports.read = __filename;\n",
    },
  },
  "own-import-meta-dir": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 <image>/seenFolder,<image>/seenFolder\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { read } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), read);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": "export const read = [import.meta.dir, import.meta.dirname].join();\n",
    },
  },
  "own-import-meta-file": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 seenSubject.ts,<image>/seenFolder/seenSubject.ts\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { read } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), read);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": "export const read = [import.meta.file, import.meta.filename].join();\n",
    },
  },
  "own-import-meta-let-go": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 []\n",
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
    prints: "2 <image>/seenFolder/seenSubject.ts\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { read } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), read);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": "export const read = import.meta.path;\n",
    },
  },
  "own-import-meta-url": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 file://<image>/seenFolder/seenSubject.ts\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { read } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), read);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": "export const read = import.meta.url;\n",
    },
  },
  "own-module-id-filename-paths": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 .,<image>/seenFolder/seenSubject.cjs,<image>/seenFolder,true\n",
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
    prints: '2 ["exports","require"]\n',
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
    prints: "2 file://<image>/seenFolder/beside.txt\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { read } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), read);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const read = new URL("./beside.txt", import.meta.url).href;\n',
    },
  },
  "resolve-by-bun-resolve-of-a-made-name": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 subject <image>/seenFolder/seenSubject.ts\n",
    obfuscated: "2 subject threw Cannot find module './seenFolder/seenSubject' imported from <image>\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nlet found; try { found = await Bun.resolve("./seenFolder/" + made, import.meta.dir); } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "resolve-by-bun-resolve-sync-of-a-made-name": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 subject <image>/seenFolder/seenSubject.ts\n",
    obfuscated: "2 subject threw Cannot find module './seenFolder/seenSubject' imported from <image>\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nlet found; try { found = Bun.resolveSync("./seenFolder/" + made, import.meta.dir); } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "resolve-by-create-require": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 subject <sources>/seenFolder/seenSubject.ts subject\n",
    obfuscated: "2 subject <image>/seenFolder/seenSubject.ts subject\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nimport { createRequire } from "node:module";\nconst own = createRequire(import.meta.url);\nlet found; try { found = own.resolve("./seenFolder/" + made) + " " + own("./seenFolder/" + made).value; } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "resolve-by-import-meta-resolve-of-a-constant": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 subject file://<image>/seenFolder/seenSubject\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), value, import.meta.resolve("./seenFolder/seenSubject"));\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "resolve-by-import-meta-resolve-of-a-made-name": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 subject file://<image>/seenFolder/seenSubject\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nlet found; try { found = import.meta.resolve("./seenFolder/" + made); } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "resolve-by-import-meta-resolve-sync-of-a-made-name": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 subject <image>/seenFolder/seenSubject.ts\n",
    obfuscated: "2 subject threw Cannot find module './seenFolder/seenSubject' imported from <image>/main.ts\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nlet found; try { found = import.meta.resolveSync("./seenFolder/" + made); } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "resolve-by-module-resolve-filename": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 subject <sources>/seenFolder/seenSubject.ts\n",
    obfuscated: "2 subject threw Cannot find module './seenFolder/seenSubject'\nRequire stack:\n- <image>/main.ts\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nimport Module from "node:module";\nlet found; try { found = (Module as any)._resolveFilename("./seenFolder/" + made, { id: import.meta.path, filename: import.meta.path, paths: [] }); } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "import-of-a-choice-with-a-type": {
    held: ["seenSubject"],
    prints: "2 subject\n",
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
    prints: "2 subject <sources>/seenFolder/seenSubject.ts\n",
    obfuscated: "2 subject <image>/seenFolder/seenSubject.ts\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconsole.log(quiet(1), value, require.resolve("./seenFolder/seenSubject"));\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "resolve-by-require-resolve-of-a-made-name": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 subject <sources>/seenFolder/seenSubject.ts\n",
    obfuscated: "2 subject <image>/seenFolder/seenSubject.ts\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nlet found; try { found = require.resolve("./seenFolder/" + made); } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "resolve-by-require-resolve-taken-as-a-value": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 subject <image>/seenFolder/seenSubject.ts\n",
    obfuscated: "2 subject threw Cannot find module './seenFolder/seenSubject'\nRequire stack:\n- <image>/main.ts\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nimport { value } from "./seenFolder/seenSubject";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nconst resolve = require.resolve;\nlet found; try { found = resolve("./seenFolder/" + made); } catch (e: any) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "text-that-is-evaluated-requires-through-main-module": {
    held: ["seenFolder", "seenSubject", "quietFolder", "quietBystander"],
    prints: "2 subject 5\n",
    files: {
      "main.cjs":
        'const { quiet } = require("./quietFolder/quietBystander");\nconst { value } = require("./seenFolder/seenSubject");\nlet found; try { found = (0, eval)("process.mainModule.require(\'./quietFolder/quietBystander\').quiet(4)"); } catch (e) { found = "threw " + e.message; }\nconsole.log(quiet(1), value, found);\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'export const value = "subject";\n',
    },
  },
  "worker-by-a-constant-path": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 worker says seenSubject.ts\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nconst worker = new Worker("./seenFolder/seenSubject.ts");\nconsole.log(quiet(1), await new Promise(resolve => { worker.onmessage = event => resolve(event.data); worker.onerror = event => resolve("error " + event.message); }));\nworker.terminate();\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'postMessage("worker says " + [import.meta.file].join());\n',
    },
  },
  "worker-by-a-made-path": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 worker says seenSubject.ts\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nconst made = Buffer.from("c2VlblN1YmplY3Q=", "base64").toString();\nconst worker = new Worker("./seenFolder/" + made + ".ts");\nconsole.log(quiet(1), await new Promise(resolve => { worker.onmessage = event => resolve(event.data); worker.onerror = event => resolve("error " + event.message); }));\nworker.terminate();\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'postMessage("worker says " + [import.meta.file].join());\n',
    },
  },
  "worker-by-a-url-of-import-meta-url": {
    held: ["seenFolder", "seenSubject"],
    prints: "2 worker says seenSubject.ts\n",
    files: {
      "main.ts":
        'import { quiet } from "./quietFolder/quietBystander";\nconst worker = new Worker(new URL("./seenFolder/seenSubject.ts", import.meta.url).href);\nconsole.log(quiet(1), await new Promise(resolve => { worker.onmessage = event => resolve(event.data); worker.onerror = event => resolve("error " + event.message); }));\nworker.terminate();\n',
      "quietFolder/quietBystander.ts": "export const quiet = (n: number) => n + 1;\n",
      "seenFolder/seenSubject.ts": 'postMessage("worker says " + [import.meta.file].join());\n',
    },
  },
};

describe.concurrent("by each way to the path of a module an obfuscated executable answers as one that is not", () => {
  for (const [way, { held, prints, obfuscated, files }] of Object.entries(ways)) {
    test(
      way,
      () =>
        slot(async () => {
          // The folder holds an executable the size of Bun, so it is removed off the thread of the test.
          await using dir = tempDir("aot-obfuscate-way", files);
          const both = await buildBoth(files, String(dir));
          expect(asShown(both.reference, String(dir))).toEqual({
            stdout: typeof prints === "string" ? prints : expect.stringMatching(prints),
            ...ranToItsEnd,
          });
          // A row without `obfuscated` holds the two runs to the same bytes.
          if (obfuscated === undefined) expect(both.obfuscated).toEqual(both.reference);
          else expect(asShown(both.obfuscated, String(dir))).toEqual({ stdout: obfuscated, ...ranToItsEnd });
          expect(both.held).toEqual({ reference: spelledBy(files), obfuscated: held });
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
        await using dir = tempDir("aot-obfuscate-walk", files);
        const both = await buildBoth(files, String(dir));
        expect(both.reference).toEqual({ stdout: "2 subject 0 main.ts,quietFolder,seenFolder true\n", ...ranToItsEnd });
        expect(both.obfuscated).toEqual({ stdout: "2 subject 0 main.ts false\n", ...ranToItsEnd });
        // The program spells the path of the bystander itself. No path of a module is left.
        expect(both.held).toEqual({ reference: names, obfuscated: ["quietFolder", "quietBystander"] });
      }),
    buildLimit,
  );

  test(
    "require.resolve() gives an absolute path back only for a file outside the root that isn't code, JSON or an asset",
    () =>
      slot(async () => {
        await using dir = tempDir("aot-obfuscate-absolute", {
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
        const { stdout, ...rest } = await spawned([executable], app, env);
        // The two paths outside the root are compared as they are printed. The third line is a path in the image.
        const lines = stdout.split("\n").map((line, at) => (at === 2 ? shown(line, app) : line));
        expect({ lines, ...rest }).toEqual({
          lines: [
            notes,
            hosts,
            "<image>/seenFolder/seenSubject.ts",
            "true true true",
            "1 2 2",
            "notes,asset,port = 1",
            "",
          ],
          ...ranToItsEnd,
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
        await using dir = tempDir("aot-obfuscate-text", files);
        const both = await buildBoth(files, String(dir));
        expect(asShown(both.reference, String(dir))).toEqual({
          stdout: expect.stringMatching(
            /^2 subject threw Cannot load '<image>\/quietFolder\/quietBystander\.ts': this executable can't load a module from a dynamic path\./,
          ),
          ...ranToItsEnd,
        });
        expect(asShown(both.obfuscated, String(dir))).toEqual({
          stdout: "2 subject threw Cannot find module '<image>/quietFolder/quietBystander.ts' imported from .\n",
          ...ranToItsEnd,
        });
        expect(both.held).toEqual({ reference: names, obfuscated: ["quietFolder", "quietBystander"] });
      }),
    buildLimit,
  );
});
