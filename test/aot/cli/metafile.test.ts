// `--metafile` and `--metafile-md` with `--aot`: the file has the format that `bun build --metafile` writes, and its inputs are
// those of the same build without `--aot`, and the files that have the types. What else differs is written down here, each with its reason.
import { Database } from "bun:sqlite";
import { expect } from "bun:test";
import { copyFileSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDirWithBunTypes as tempDir } from "harness";
import { join } from "path";
import { isBunTypesFile, withoutBunTypes } from "../harness/bun-types";
import { built, slot, spawned } from "../harness/commands";
import { describe, test } from "../supported";

const env = { ...bunEnv, NO_COLOR: "1" };
const bun = (cwd: string, ...args: string[]) => spawned([bunExe(), ...args], cwd, env);
const executable = (folder: string, name: string) => join(folder, isWindows ? name + ".exe" : name);
const buildLimit = 300_000;

interface Import {
  path: string;
  kind: string;
  external?: boolean;
  original?: string;
  with?: { type: string };
}
interface Metafile {
  inputs: Record<string, { bytes: number; imports: Import[]; format?: string }>;
  outputs: Record<
    string,
    {
      bytes: number;
      inputs: Record<string, { bytesInOutput: number }>;
      imports: Import[];
      exports: string[];
      inlinedStrings?: string[];
      entryPoint?: string;
    }
  >;
}

const program = {
  "main.ts": `import { escape } from "node:querystring";
import { sep } from "path";
import settings from "./settings.json";
import { twice } from "./lib/twice";
import note from "./note.txt" with { type: "text" };
import { viaBarrel } from "kit";
export * from "./lib/names";
const old = require("./lib/old.cjs");
const late = await import("./lib/late");
const worker = new Worker(new URL("./worker.ts", import.meta.url).href);
const answer = await new Promise(resolve => (worker.onmessage = event => resolve(event.data)));
worker.terminate();
console.log(
  twice(settings.count), old.name, late.late(), answer, note.trim(), viaBarrel(), typeof escape, sep.length,
  require.resolve("./lib/old.cjs").endsWith("old.cjs"),
);
`,
  "worker.ts": `import { twice } from "./lib/twice";\npostMessage("worker" + twice(2));\n`,
  "settings.json": `{ "count": 21, "unused": "x" }\n`,
  "note.txt": "a note\n",
  "lib/twice.ts": `export function twice(n: number): number {\n  return n * 2;\n}\n`,
  "lib/names.ts": `export const first = "first";\nexport const second = "second";\nexport const Ａ = 1;\nexport const 𠮷 = 2;\n`,
  "lib/old.cjs": `exports.name = "old";\nexports.separator = require("node:path").sep;\n`,
  "lib/late.ts": `import { twice } from "./twice";\nexport function late(): string {\n  return "late" + twice(1);\n}\n`,
  "node_modules/kit/package.json": `{ "name": "kit", "version": "1.0.0", "type": "module", "main": "./index.js", "sideEffects": false }\n`,
  "node_modules/kit/index.js": `export { viaBarrel } from "./behind-the-barrel.js";\nexport { other } from "./other.js";\n`,
  "node_modules/kit/index.d.ts": `export function viaBarrel(): string;\nexport function other(): string;\n`,
  "node_modules/kit/behind-the-barrel.js": `export function viaBarrel() {\n  return "barrel";\n}\n`,
  "node_modules/kit/other.js": `export function other() {\n  return "other";\n}\n`,
};
const behindTheBarrel = "node_modules/kit/behind-the-barrel.js";
const typesOfKit = "node_modules/kit/index.d.ts";
const printed = "42 old late2 worker4 a note barrel function 1 true\n";

/** A metafile without the rows of the types of Bun, which `tempDir` gives every program. */
function programFilesOnly({ inputs, outputs }: Metafile): Metafile {
  const ownRows = Object.entries(outputs).map(([path, output]) => [
    path,
    { ...output, inputs: withoutBunTypes(output.inputs) },
  ]);
  return { inputs: withoutBunTypes(inputs), outputs: Object.fromEntries(ownRows) };
}
const read = (path: string) => programFilesOnly(JSON.parse(readFileSync(path, "utf8")));
const line = (it: Import) =>
  [it.kind, it.path, it.external ? "external" : "", it.original ?? "", it.with?.type ?? ""].join(" ").trimEnd();

/** What a tool that reads a metafile does: from the entry points, over every import that is not external. */
function walk(metafile: Metafile, from: string[]) {
  const reached = new Set<string>();
  const pending = [...from];
  while (pending.length > 0) {
    const path = pending.pop()!;
    if (reached.has(path)) continue;
    reached.add(path);
    for (const it of metafile.inputs[path].imports) if (!it.external) pending.push(it.path);
  }
  return [...reached].sort();
}

describe.concurrent("--metafile with --aot", () => {
  test(
    "lists the modules and the imports that the build without --aot lists",
    () =>
      slot(async () => {
        using dir = tempDir("aot-metafile", program);
        const folder = String(dir);
        const build = (...flags: string[]) => bun(folder, "build", "--compile", ...flags, "main.ts", "worker.ts");
        built(await build("--metafile=plain.json", "--outfile", "plain/app"));
        built(await build("--aot", "--metafile=aot.json", "--metafile-md=notes/aot.md", "--outfile", "aot/app"));

        const ran = await spawned([executable(join(folder, "aot"), "app")], folder, env);
        expect({ stdout: ran.stdout, exitCode: ran.exitCode }).toEqual({ stdout: printed, exitCode: 0 });

        const [plain, aot] = [read(join(folder, "plain.json")), read(join(folder, "aot.json"))];
        // The type checker reads it, and it is in no output.
        const { [typesOfKit]: types, ...code } = aot.inputs;
        expect(types).toEqual({ bytes: program[typesOfKit].length, imports: [] });
        expect(Object.keys(code).sort()).toEqual(Object.keys(plain.inputs).sort());
        // Nothing reads what it exports, and the package says that it has no side effects.
        expect(Object.keys(aot.inputs)).not.toContain("node_modules/kit/other.js");

        for (const [path, input] of Object.entries(code)) {
          const expected = plain.inputs[path];
          expect({ path, format: input.format }).toEqual({ path, format: expected.format });
          expect({ path, bytes: input.bytes }).toEqual({ path, bytes: expected.bytes });
          const imports = expected.imports
            // The bundler's own helpers.
            .filter(it => it.path !== "bun:wrap")
            // The bundler lists the import of a file that it leaves out, as external where it has not resolved it.
            .filter(it => (it.external ? !it.path.startsWith(".") : it.path in plain.inputs));
          expect({ path, imports: input.imports.map(line).sort() }).toEqual({
            path,
            imports: imports.map(line).sort(),
          });
        }
        expect(aot.inputs["note.txt"].bytes).toBe(program["note.txt"].length);
        expect(aot.inputs["main.ts"].imports.map(line)).toEqual([
          "import-statement querystring external node:querystring",
          "import-statement path external",
          "import-statement settings.json  ./settings.json json",
          "import-statement lib/twice.ts  ./lib/twice",
          "import-statement note.txt  ./note.txt text",
          "import-statement node_modules/kit/index.js  kit",
          "import-statement lib/names.ts  ./lib/names",
          "require-call lib/old.cjs  ./lib/old.cjs",
          "dynamic-import lib/late.ts  ./lib/late",
          "require-resolve lib/old.cjs  ./lib/old.cjs",
        ]);

        // Nothing is bundled: the one output is the executable, whichever number of entry points the build has.
        // It is listed by the name of the file that was written. The build without --aot lists the name that --outfile has.
        const app = isWindows ? "./app.exe" : "./app";
        expect(Object.keys(plain.outputs).sort()).toEqual(["./app", "./worker.js"]);
        expect(Object.keys(aot.outputs)).toEqual([app]);
        const output = aot.outputs[app];
        expect({ ...output, bytes: 0, inputs: Object.keys(output.inputs).sort() }).toEqual({
          bytes: 0,
          inputs: Object.keys(aot.inputs).sort(),
          imports: [],
          exports: plain.outputs["./app"].exports,
          // The strings in the machine code of the executable.
          inlinedStrings: expect.any(Array),
          entryPoint: "main.ts",
        });
        // By UTF-16 code units: as UTF-8, "𠮷" is after "Ａ".
        expect(output.exports).toEqual(["first", "second", "𠮷", "Ａ"]);
        const codeBytes = Object.values(output.inputs).map(it => it.bytesInOutput);
        expect(output.inputs["main.ts"].bytesInOutput).toBeGreaterThan(0);
        expect(output.inputs["lib/late.ts"].bytesInOutput).toBeGreaterThan(0);
        expect(output.inputs[typesOfKit].bytesInOutput).toBe(0);
        expect(codeBytes.every(bytes => Number.isInteger(bytes) && bytes >= 0)).toBe(true);
        expect(output.bytes).toBeGreaterThan(codeBytes.reduce((sum, bytes) => sum + bytes, 0));

        expect(walk(aot, ["main.ts", "worker.ts"])).toEqual(Object.keys(code).sort());

        const markdown = readFileSync(join(folder, "notes", "aot.md"), "utf8");
        expect(markdown).toContain("# Bundle Analysis Report");
        expect(markdown).toContain(behindTheBarrel);
      }),
    buildLimit,
  );

  const unused = "function unused() { return import('./unused.mjs'); }\nconsole.log(1);\n";
  const reader = `import { readFileSync } from "node:fs";
const text = path => readFileSync(import.meta.require.resolve(path), "utf8");
`;
  const kit = `{ "name": "kit", "version": "1.0.0", "main": "./index.js" }\n`;
  const addon = Buffer.from("not an addon");
  interface Case {
    files: (folder: string) => Record<string, string | Buffer>;
    listed: string[];
    notListed?: string[];
    flags?: string[];
  }
  const cases: Record<string, Case> = {
    "a file that a module which is left out imports as a file": {
      files: () => ({
        "main.mjs": `import { known } from "./k.mjs";\nif (!known) import("./unused.mjs");\n`,
        "k.mjs": "export const known = true;\n",
        "unused.mjs": `import file from "./dir/data.txt" with { type: "file" };\nconsole.log(file);\n`,
        "dir/data.txt": "data\n",
      }),
      listed: ["k.mjs", "unused.mjs", "dir/data.txt"],
    },
    "a module that only a module which is left out imports": {
      files: () => ({
        "main.mjs": `import { known } from "./k.mjs";\nif (!known) import("./unused.mjs");\n`,
        "k.mjs": "export const known = true;\n",
        "unused.mjs": `import "./inner.mjs";\nimport "./nothing.mjs";\nconsole.log(2);\n`,
        "inner.mjs": `import file from "./data.txt" with { type: "file" };\nconsole.log(file);\n`,
        "nothing.mjs": "console.log(3);\n",
        "data.txt": "data\n",
      }),
      listed: ["k.mjs", "unused.mjs", "inner.mjs", "data.txt"],
      notListed: ["nothing.mjs"],
    },
    "a module that is left out behind another one": {
      files: () => ({
        "main.mjs": unused,
        "unused.mjs": `import "./inner.mjs";\nimport "./nothing.mjs";\nconsole.log(2);\n`,
        "inner.mjs": `import file from "./data.txt" with { type: "file" };\nconsole.log(file);\n`,
        "nothing.mjs": "console.log(3);\n",
        "data.txt": "data\n",
      }),
      listed: ["unused.mjs", "inner.mjs", "data.txt"],
      notListed: ["nothing.mjs"],
    },
    "the addon of a module that is left out": {
      files: () => ({ "main.mjs": unused, "unused.mjs": `import.meta.require("./x.node");\n`, "x.node": addon }),
      listed: ["unused.mjs", "x.node"],
    },
    "the page of a module that is left out": {
      files: () => ({
        "main.mjs": unused,
        "unused.mjs": `import page from "./page.html";\nconsole.log(page);\n`,
        "page.html": `<script type="module" src="./app.js"></script>\n`,
        "app.js": "console.log(1);\n",
      }),
      listed: ["unused.mjs", "page.html", "app.js"],
    },
    "a module that is left out and whose import a constant of another file rules out": {
      files: () => ({
        "main.mjs": unused,
        "unused.mjs": `import { known } from "./k.mjs";\nif (!known) import("./ruled-out.mjs");\n`,
        "k.mjs": "export const known = true;\n",
        "ruled-out.mjs": `import file from "./data.txt" with { type: "file" };\nconsole.log(file);\n`,
        "data.txt": "data\n",
      }),
      listed: ["unused.mjs", "k.mjs", "ruled-out.mjs", "data.txt"],
    },
    "a text that names the addon of a module which is left out": {
      files: () => ({
        "main.mjs": `import { known } from "./k.mjs";\nif (!known) import("./unused.mjs");\n`,
        "k.mjs": "export const known = true;\n",
        "unused.mjs": `import { name } from "./names.mjs";\nimport.meta.require("./" + name + ".node");\n`,
        "names.mjs": `export { default as name } from "./dir/name.txt" with { type: "text" };\n`,
        "dir/name.txt": "x",
        "x.node": addon,
      }),
      listed: ["k.mjs", "unused.mjs", "names.mjs", "dir/name.txt", "x.node"],
    },
    "constants that name the addon of a module which is left out": {
      files: () => ({
        "main.mjs": unused,
        "unused.mjs": `import { name } from "./names.mjs";\nimport.meta.require("./" + name + ".node");\n`,
        "names.mjs": `import "./nothing.mjs";\nexport * from "./name.mjs";\nexport const other = 1;\n`,
        "name.mjs": `import { first } from "./first.mjs";\nexport const name = first;\n`,
        "first.mjs": `export const first = "x";\n`,
        "nothing.mjs": "console.log(3);\n",
        "x.node": addon,
      }),
      listed: ["unused.mjs", "names.mjs", "name.mjs", "first.mjs", "x.node"],
      notListed: ["nothing.mjs"],
    },
    "a module that exports the function by which a module that is left out loads an addon": {
      files: () => ({
        "main.mjs": unused,
        "unused.mjs": `import { load } from "./load.mjs";\nload("./x.node");\n`,
        "load.mjs": `import { createRequire } from "node:module";\nexport const load = createRequire(import.meta.url);\n`,
        "x.node": addon,
      }),
      listed: ["unused.mjs", "load.mjs", "x.node"],
    },
    "the files that the names of a CSS module come from": {
      files: () => ({
        "main.mjs": `import names from "./a.module.css";\nconsole.log(names.a);\n`,
        "a.module.css": `.a { composes: b from "./dir/b.module.css"; }\n`,
        "dir/b.module.css": `.b { composes: c from "../c.module.css"; }\n`,
        "c.module.css": ".c { color: red; }\n",
      }),
      listed: ["a.module.css", "dir/b.module.css", "c.module.css"],
    },
    "the CSS module of a module that the program doesn't have any more": {
      files: () => ({
        "main.mjs": `import { known } from "./k.mjs";\nif (!known) import("./unused.mjs");\n`,
        "k.mjs": "export const known = true;\n",
        "unused.mjs": `import names from "./a.module.css";\nconsole.log(names.a);\n`,
        "a.module.css": `.a { composes: b from "./b.module.css"; }\n`,
        "b.module.css": ".b { color: red; }\n",
      }),
      listed: ["k.mjs"],
      notListed: ["unused.mjs", "a.module.css", "b.module.css"],
    },
    "the page of a module that the program doesn't have any more": {
      files: () => ({
        "main.mjs": `import { known } from "./k.mjs";\nif (!known) import("./unused.mjs");\n`,
        "k.mjs": "export const known = true;\n",
        "unused.mjs": `import page from "./page.html";\nconsole.log(page);\n`,
        "page.html": `<script type="module" src="./app.js"></script>\n`,
        "app.js": "console.log(1);\n",
      }),
      listed: ["k.mjs"],
      notListed: ["unused.mjs", "page.html", "app.js"],
    },
    "--asset": {
      files: () => ({ "main.mjs": "console.log(1);\n", "assets/a.txt": "a\n", "assets/in/b.txt": "b\n" }),
      flags: ["--asset", "./assets"],
      listed: ["assets/a.txt", "assets/in/b.txt"],
    },
    "an --asset with the bytes of a file that a module imports under the same name": {
      files: () => ({
        "main.mjs": `import path from "./dir/a.txt" with { type: "file" };\nconsole.log(path);\n`,
        "dir/a.txt": "a\n",
        "a.txt": "a\n",
      }),
      flags: ["--asset", "./a.txt", "--asset-naming=[name].[ext]"],
      listed: ["dir/a.txt", "a.txt"],
    },
    "--asset with --compile-in-place": {
      files: () => ({ "main.mjs": "console.log(1);\n", "assets/a.txt": "a\n", "assets/in/b.txt": "b\n" }),
      flags: ["--compile-in-place", "--asset", "./assets"],
      listed: ["assets/a.txt", "assets/in/b.txt"],
    },
    "a file that a package reads": {
      files: () => ({
        "main.mjs": `import { data } from "kit";\nconsole.log(data);\n`,
        "node_modules/kit/package.json": kit,
        "node_modules/kit/index.js": `const { readFileSync } = require("fs");
exports.data = readFileSync(require("path").join(__dirname, "data.txt"), "utf8");
`,
        "node_modules/kit/data.txt": "data\n",
      }),
      listed: ["node_modules/kit/index.js", "node_modules/kit/data.txt"],
    },
    "values that only decide a branch": {
      files: () => ({
        "main.mjs": `import { isOn } from "./flag.mjs";
import settings from "./settings.json";
if (isOn) console.log("on");
if (settings.level === "high") console.log("high");
`,
        "flag.mjs": `import { name } from "./name.mjs";\nexport const isOn = name === "a";\n`,
        "name.mjs": `export const name = "b";\n`,
        "settings.json": `{ "level": "low" }\n`,
      }),
      listed: ["flag.mjs", "name.mjs", "settings.json"],
    },
    "a variable of an .env file that the build replaces by its value": {
      files: () => ({
        "main.mjs": "console.log(process.env.PUBLIC_NAME);\n",
        ".env": "PUBLIC_NAME=name\n",
        ".env.local": "OTHER=other\n",
      }),
      flags: ["--env=PUBLIC_*"],
      listed: [".env"],
      notListed: [".env.local"],
    },
    "variables of .env files whose values are part of another one's value": {
      files: () => ({
        "main.mjs": "console.log(process.env.PUBLIC_URL);\n",
        ".env": "PUBLIC_URL=${API_ROOT}/v1\n",
        ".env.local": "API_HOST=host\nOTHER=other\n",
        ".env.production": "API_ROOT=${API_NOT_SET:-$API_HOST}/api\n",
        ".env.production.local": "UNUSED=unused\n",
      }),
      flags: ["--production", "--env=PUBLIC_*"],
      listed: [".env", ".env.local", ".env.production"],
      notListed: [".env.production.local"],
    },
    "a variable of an .env file whose value takes one from the environment": {
      files: () => ({
        "main.mjs": "console.log(process.env.PUBLIC_NAME);\n",
        ".env": "PUBLIC_NAME=${NO_COLOR}\n",
        ".env.local": "NO_COLOR=2\n",
      }),
      flags: ["--env=PUBLIC_*"],
      listed: [".env"],
      notListed: [".env.local"],
    },
    "an .env file whose variables are read at run time": {
      files: () => ({ "main.mjs": "console.log(process.env.PUBLIC_NAME);\n", ".env": "PUBLIC_NAME=name\n" }),
      listed: [],
      notListed: [".env"],
    },
    "a define of bunfig.toml": {
      files: () => ({ "main.mjs": "console.log(NAME);\n", "bunfig.toml": `[define]\nNAME = "'name'"\n` }),
      listed: ["bunfig.toml"],
    },
    "a loader of bunfig.toml": {
      files: () => ({
        "main.mjs": `import data from "./data.foo";\nconsole.log(data.a);\n`,
        "data.foo": `{ "a": 1 }\n`,
        "bunfig.toml": `[loader]\n".foo" = "json"\n`,
      }),
      listed: ["data.foo", "bunfig.toml"],
    },
    "a variable of an .env file that has another value in the environment": {
      files: () => ({ "main.mjs": "console.log(process.env.NO_COLOR);\n", ".env": "NO_COLOR=2\n" }),
      flags: ["--env=NO_*"],
      listed: [],
      notListed: [".env"],
    },
    "a variable of an .env file that --define replaces": {
      files: () => ({ "main.mjs": "console.log(process.env.PUBLIC_NAME);\n", ".env": "PUBLIC_NAME=name\n" }),
      flags: ["--env=PUBLIC_*", "--define", "process.env.PUBLIC_NAME='other'"],
      listed: [],
      notListed: [".env"],
    },
    "a variable with a dot in its name that --define replaces": {
      files: () => ({ "main.mjs": "console.log(process.env.PUBLIC_A.B);\n", ".env": "PUBLIC_A.B=name\n" }),
      flags: ["--env=PUBLIC_*", "--define", "process.env.PUBLIC_A.B='other'"],
      listed: [],
      notListed: [".env"],
    },
    "NODE_ENV of an .env file, which gives way to the mode of the build": {
      files: () => ({ "main.mjs": "console.log(process.env.NODE_ENV);\n", ".env": "NODE_ENV=development\n" }),
      flags: ["--env=inline"],
      listed: [],
      notListed: [".env"],
    },
    "a define of bunfig.toml that --define replaces": {
      files: () => ({ "main.mjs": "console.log(NAME);\n", "bunfig.toml": `[define]\nNAME = "'name'"\n` }),
      flags: ["--define", "NAME='other'"],
      listed: [],
      notListed: ["bunfig.toml"],
    },
    "a loader of bunfig.toml that --loader replaces": {
      files: () => ({
        "main.mjs": `import data from "./data.foo";\nconsole.log(data.a);\n`,
        "data.foo": `{ "a": 1 }\n`,
        "bunfig.toml": `[loader]\n".foo" = "text"\n`,
      }),
      flags: ["--loader", ".foo:json"],
      listed: ["data.foo"],
      notListed: ["bunfig.toml"],
    },
    "a file beside a database that is not its log": {
      files: () => ({
        "main.mjs": `import path from "./data.db" with { type: "file" };\nconsole.log(path);\n`,
        "data.db": "SQLite format 3\0 and no database",
        "data.db-wal": "no log",
      }),
      listed: ["data.db"],
      notListed: ["data.db-wal"],
    },
    "a bunfig.toml without a define or a loader": {
      files: () => ({ "main.mjs": "console.log(1);\n", "bunfig.toml": `telemetry = false\n` }),
      listed: [],
      notListed: ["bunfig.toml"],
    },
    "a module that is left out and loads nothing": {
      files: () => ({ "main.mjs": unused, "unused.mjs": "console.log(2);\n" }),
      listed: [],
      notListed: ["unused.mjs"],
    },
  };
  // On Windows the build evaluates no text out of a file that is named by its whole path.
  const casesOffWindows: Record<string, Case> = {
    "a text that a module which is left out chooses an addon by": {
      files: folder => ({
        "main.mjs": unused,
        "unused.mjs": `${reader}const r = import.meta.require;
eval("(() => r('./" + text("${folder}/dir/name.txt")[0] + ".node'))");
`,
        "dir/name.txt": "x",
        "x.node": addon,
        "r.node": addon,
      }),
      listed: ["unused.mjs", "dir/name.txt", "x.node"],
      notListed: ["r.node"],
    },
    "a text that a worker evaluates": {
      files: folder => ({
        "main.mjs": `new Worker(new URL("./worker.mjs", import.meta.url)).terminate();\n`,
        "worker.mjs": `${reader}console.log(new Function(text("${folder}/dir/code.txt"))());\n`,
        "dir/code.txt": "return 1;\n",
      }),
      listed: ["worker.mjs", "dir/code.txt"],
    },
  };
  const listsEveryFile = ({ files, listed, notListed = [], flags = [] }: Case) =>
    slot(async () => {
      using dir = tempDir("aot-metafile-every-file", {});
      const folder = realpathSync(String(dir));
      const written = files(folder.replaceAll("\\", "/"));
      for (const [path, contents] of Object.entries(written)) await Bun.write(join(folder, path), contents);
      const build = ["build", "--compile", "--aot", "--metafile=meta.json", ...flags, "main.mjs", "--outfile", "app"];
      built(await bun(folder, ...build));
      const { inputs, outputs } = read(join(folder, "meta.json"));
      const [output] = Object.values(outputs);
      const all = ["main.mjs", ...listed];
      const found = {
        missing: all.filter(path => !(path in inputs)),
        notInOutput: all.filter(path => !(path in output.inputs)),
        tooMany: notListed.filter(path => path in inputs),
        bytes: listed.map(path => inputs[path]?.bytes),
      };
      expect(found).toEqual({
        missing: [],
        notInOutput: [],
        tooMany: [],
        bytes: listed.map(path => written[path].length),
      });
    });
  const nameOfCase = "lists every file that is in the executable or decided what is: %s";
  test.each(Object.entries(cases))(nameOfCase, (_, it) => listsEveryFile(it), buildLimit);
  test.skipIf(isWindows).each(Object.entries(casesOffWindows))(nameOfCase, (_, it) => listsEveryFile(it), buildLimit);

  test(
    "a file of --asset is listed, and stays a file if it is the source of the entry point",
    () =>
      slot(async () => {
        using dir = tempDir("aot-metafile-source-as-asset", {
          "src/index.mjs": `import { Worker, isMainThread } from "node:worker_threads";
if (isMainThread) {
  new Worker("/$bunfs/root/src/index.mjs").on("error", ({ message }) => console.log(message.split("'")[0]));
} else {
  console.log("the file has run");
}
`,
        });
        const folder = String(dir);
        const flags = ["--metafile=meta.json", "--entry-naming=[name]-entry.[ext]", "--asset", "./src"];
        built(await bun(folder, "build", "--compile", "--aot", ...flags, "src/index.mjs", "--outfile", "app"));
        expect(Object.keys(read(join(folder, "meta.json")).inputs)).toEqual(["src/index.mjs"]);
        const ran = await spawned([executable(folder, "app")], folder, env);
        expect(ran).toMatchObject({ stdout: "Cannot load \n", exitCode: 0 });
      }),
    buildLimit,
  );

  test(
    "a file that a plugin gives has one row, with the name and the size that the plugin gave it",
    () =>
      slot(async () => {
        const importer = `import file from "virtual:logo.png";\nconsole.log(file);\n`;
        const rows = { "main.mjs": expect.any(Number), "virtual:logo.png": "from the plugin".length };
        const programs = {
          "in-program": { files: { "main.mjs": importer }, rows },
          "left-out": {
            files: { "main.mjs": unused, "unused.mjs": importer },
            rows: { ...rows, "unused.mjs": importer.length },
          },
          "ruled-out": {
            files: {
              "main.mjs": `import { known } from "./k.mjs";\nif (!known) import("./unused.mjs");\n`,
              "k.mjs": "export const known = true;\n",
              "unused.mjs": importer,
            },
            rows: { ...rows, "k.mjs": expect.any(Number), "unused.mjs": importer.length },
          },
          "on-a-page": {
            files: {
              "main.mjs": `import page from "./page.html";\nconsole.log(typeof page);\n`,
              "page.html": `<script type="module" src="./app.js"></script>\n`,
              "app.js": importer,
            },
            rows: { ...rows, "page.html": expect.any(Number), "app.js": importer.length },
          },
        };
        const build = `const { metafile } = await Bun.build({
  entrypoints: ["./main.mjs"], compile: { outfile: "./app", aot: true }, metafile: true,
  plugins: [{
    name: "virtual",
    setup(build) {
      build.onResolve({ filter: /^virtual:/ }, ({ path }) => ({ path: path.slice(8), namespace: "virtual" }));
      build.onLoad({ filter: /.*/, namespace: "virtual" }, () => ({ contents: "from the plugin", loader: "file" }));
    },
  }],
});
console.log(JSON.stringify(Object.fromEntries(Object.entries(metafile.inputs).map(([path, { bytes }]) => [path, bytes]))));
`;
        for (const [name, { files, rows }] of Object.entries(programs)) {
          using dir = tempDir("aot-metafile-plugin-" + name, { ...files, "logo.png": "on disk", "build.mjs": build });
          const result = await bun(String(dir), "build.mjs");
          built(result);
          expect({ name, rows: withoutBunTypes(JSON.parse(result.stdout)) }).toEqual({ name, rows });
        }
      }),
    buildLimit,
  );

  test(
    "Bun.build doesn't list an .env file that only gives NODE_ENV",
    () =>
      slot(async () => {
        using dir = tempDir("aot-metafile-build-mode", {
          "main.mjs": "console.log(process.env.NODE_ENV);\n",
          ".env": "NODE_ENV=development\n",
          "build.mjs": `const { metafile } = await Bun.build({
  entrypoints: ["./main.mjs"], compile: { outfile: "./app", aot: true }, env: "inline", metafile: true,
});
console.log(JSON.stringify({ mode: process.env.NODE_ENV, inputs: metafile.inputs }));
`,
        });
        const folder = String(dir);
        const { NODE_ENV: _, ...without } = env;
        const builds = await spawned([bunExe(), "build.mjs"], folder, without);
        built(builds);
        const { mode, inputs } = JSON.parse(builds.stdout);
        expect({ mode, inputs: Object.keys(withoutBunTypes(inputs)) }).toEqual({
          mode: "development",
          inputs: ["main.mjs"],
        });
        const ran = await spawned([executable(folder, "app")], folder, without);
        expect(ran).toMatchObject({ stdout: "production\n", exitCode: 0 });
      }),
    buildLimit,
  );

  test.skipIf(isWindows)(
    "lists a pipe that --env-file names, and reads it once",
    () =>
      slot(async () => {
        using dir = tempDir("aot-metafile-env-pipe", { "main.mjs": "console.log(process.env.PUBLIC_NAME);\n" });
        const folder = realpathSync(String(dir));
        const pipe = join(folder, "variables");
        expect(Bun.spawnSync(["mkfifo", pipe]).exitCode).toBe(0);
        await using writer = Bun.spawn(["sh", "-c", 'echo PUBLIC_NAME=name > "$1"', "sh", pipe]);
        const flags = ["--metafile=meta.json", "--env=PUBLIC_*", "--env-file=variables"];
        built(await bun(folder, "build", "--compile", "--aot", ...flags, "main.mjs", "--outfile", "app"));
        expect(await writer.exited).toBe(0);
        expect(Object.keys(read(join(folder, "meta.json")).inputs).sort()).toEqual(["main.mjs", "variables"]);
        const ran = await spawned([executable(folder, "app")], folder, env);
        expect(ran).toMatchObject({ stdout: "name\n", exitCode: 0 });
      }),
    buildLimit,
  );

  test(
    "lists the log of an embedded SQLite database, whose contents the build adds to it",
    () =>
      slot(async () => {
        using dir = tempDir("aot-metafile-database-log", {
          "main.mjs": `import { Database } from "bun:sqlite";
import path from "./data.db" with { type: "file" };
console.log(new Database(path, { readonly: true }).query("select value from kept").get().value);
`,
        });
        const folder = String(dir);
        {
          using database = new Database(join(folder, "open.db"));
          database.run("pragma journal_mode = wal");
          database.run("create table kept (value)");
          database.run("insert into kept values ('in the log')");
          for (const end of ["", "-wal"]) copyFileSync(join(folder, "open.db" + end), join(folder, "data.db" + end));
        }
        built(await bun(folder, "build", "--compile", "--aot", "--metafile=meta.json", "main.mjs", "--outfile", "app"));
        const inputs = Object.keys(read(join(folder, "meta.json")).inputs).sort();
        const ran = await spawned([executable(folder, "app")], folder, env);
        expect({ inputs, stdout: ran.stdout, exitCode: ran.exitCode }).toEqual({
          inputs: ["data.db", "data.db-wal", "main.mjs"],
          stdout: "in the log\n",
          exitCode: 0,
        });
      }),
    buildLimit,
  );

  test(
    "the executable is the one that the build without --metafile writes",
    () =>
      slot(async () => {
        using dir = tempDir("aot-metafile-same-executable", {
          "main.ts": `import { twice } from "./twice";\nconsole.log(twice(21));\n`,
          "twice.ts": program["lib/twice.ts"],
        });
        const folder = String(dir);
        const hash = async (outdir: string, ...flags: string[]) => {
          built(await bun(folder, "build", "--compile", "--aot", ...flags, "main.ts", "--outfile", outdir + "/app"));
          return new Bun.CryptoHasher("sha256")
            .update(readFileSync(executable(join(folder, outdir), "app")))
            .digest("hex");
        };
        expect(await hash("with", "--metafile=meta.json")).toBe(await hash("without"));
      }),
    buildLimit,
  );

  test(
    "what the program finds when it runs is external, and the files with its types are listed",
    () =>
      slot(async () => {
        using dir = tempDir("aot-metafile-external", {
          "main.ts": `/// <reference path="./marked-external.d.ts" />
import type { Shape } from "./shape";
import { unused } from "./unused";
import * as marked from "marked-external";
import test from "node:test";
let missing: unknown;
try {
  missing = require("./not-there");
} catch {}
const shape: Shape = { name: process.argv[2] ?? "b" };
const chosen = require("./chosen/" + shape.name + ".ts");
console.log(typeof marked, typeof test, typeof missing, chosen.name, import.meta.resolve("./resolved.ts").endsWith("resolved.ts"));
`,
          "marked-external.d.ts": `declare module "marked-external";\n`,
          "shape.ts": `export interface Shape {\n  name: string;\n}\n`,
          "unused.ts": `export const unused = 1;\n`,
          "resolved.ts": `export const resolved = 1;\n`,
          "chosen/a.ts": `export const name = "a";\n`,
          "chosen/b.ts": `export const name = "b";\n`,
        });
        const folder = String(dir);
        built(
          await bun(
            // Only the metafile is read. An executable that loads code at run time would hold every built-in module.
            ...[folder, "build", "--compile", "--aot", "--no-builtin-modules", "--external", "marked-external"],
            ...["--metafile=meta.json", "main.ts", "--outfile", "app"],
          ),
        );
        const metafile = read(join(folder, "meta.json"));
        expect(Object.keys(metafile.inputs).sort()).toEqual([
          "chosen/a.ts",
          "chosen/b.ts",
          "main.ts",
          "marked-external.d.ts",
          "resolved.ts",
          "shape.ts",
          "unused.ts",
        ]);
        expect(metafile.inputs["main.ts"].imports.map(line).sort()).toEqual([
          "import-statement marked-external external",
          "import-statement node:test external",
          "require-call ./not-there external",
          "require-call chosen/a.ts  ./chosen/a.ts",
          "require-call chosen/b.ts  ./chosen/b.ts",
          "require-resolve resolved.ts  ./resolved.ts",
        ]);
      }),
    buildLimit,
  );

  test(
    "lists the files that are read for their types alone",
    () =>
      slot(async () => {
        using dir = tempDir("aot-metafile-types", {
          "main.ts": `/// <reference path="./referenced.d.ts" />
import type { Reply } from "kit";
import type { Answer } from "./answer";
import type { Other } from "./other";
function count(other: Other): number {
  return other.count ?? 0;
}
const answer = JSON.parse(process.argv[2] ?? '{"id":1}') as Answer;
const replies = JSON.parse(process.argv[3] ?? '[{"ok":true}]') as Reply[];
function unused() {
  return import("./unused");
}
const referenced: Referenced = { count: 2 };
console.log(answer.id, replies[0].ok, count(referenced));
`,
          "referenced.d.ts": `interface Referenced {\n  count: number;\n}\n`,
          "unused.ts": `import file from "./data.txt" with { type: "file" };\nconsole.log(file, "binturong");\n`,
          "data.txt": "data\n",
          "answer.ts": `import type { Column } from "./column";
export interface Answer extends Record<Column, string> {
  id: number;
  okapi?: { tapir: number };
}
`,
          "column.ts": `export type Column = "serval" | "caracal";\n`,
          "other.ts": `export interface Other {\n  count?: number;\n  quokka?: string;\n}\n`,
          "node_modules/kit/package.json": `{ "name": "kit", "version": "1.0.0", "types": "./index.d.ts" }\n`,
          "node_modules/kit/index.d.ts": `export * from "./reply";\n`,
          "node_modules/kit/reply.d.ts": `export interface Reply {\n  ok: boolean;\n  binturong: string;\n}\n`,
        });
        const folder = String(dir);
        built(await bun(folder, "build", "--compile", "--aot", "--metafile=meta.json", "main.ts", "--outfile", "app"));
        const { inputs, outputs } = read(join(folder, "meta.json"));
        const listed = [
          "answer.ts",
          "column.ts",
          "data.txt",
          "main.ts",
          "node_modules/kit/index.d.ts",
          "node_modules/kit/reply.d.ts",
          "other.ts",
          "referenced.d.ts",
          "unused.ts",
        ];
        expect(Object.keys(inputs).sort()).toEqual(listed);
        expect(Object.values(outputs).map(output => Object.keys(output.inputs).sort())).toEqual([listed]);
        expect(inputs["column.ts"]).toEqual({ bytes: 43, imports: [] });
        const [{ inputs: bytes }] = Object.values(outputs);
        expect(bytes["column.ts"]).toEqual({ bytesInOutput: 0 });
        const all: Metafile = JSON.parse(readFileSync(join(folder, "meta.json"), "utf8"));
        expect(Object.keys(all.inputs).filter(isBunTypesFile)).not.toBeEmpty();

        const ran = await spawned([executable(folder, "app")], folder, env);
        expect({ stdout: ran.stdout, exitCode: ran.exitCode }).toEqual({ stdout: "1 true 2\n", exitCode: 0 });
      }),
    buildLimit,
  );

  test(
    "lists the files that are read for the texts of new Function()",
    () =>
      slot(async () => {
        const text = (number: number) => `return n + ${number}; // text ${number}\n`;
        using dir = tempDir("aot-metafile-texts", {
          "main.mjs": "",
          "other.mjs": `console.log(new Function("return 1")());\n`,
          "beside/one.txt": text(1),
          "beside/two.txt": text(10),
          "beside/only-read.txt": "not compiled\n",
          "node_modules/kit/package.json": `{ "name": "kit", "version": "1.0.0", "main": "./index.js" }\n`,
          "node_modules/kit/index.js": `const { readFileSync } = require("fs");
const text = name => readFileSync(require.resolve(name), "utf8");
exports.third = new Function("n", text("./third.txt"));
`,
          "node_modules/kit/third.txt": text(100),
        });
        const folder = String(dir).replaceAll("\\", "/");
        // On Windows a path begins with a drive, and the build evaluates no text out of a file that is named that way.
        const ofWholePaths = isWindows ? [] : ["beside/one.txt", "beside/only-read.txt", "beside/two.txt"];
        const program = isWindows
          ? `console.log(third(1));\n`
          : `const one = new Function("n", readFileSync(import.meta.require.resolve("${folder}/beside/one.txt"), "utf8"));
const two = new Function("n", readFileSync(require.resolve("${folder}/beside/two.txt"), "utf8"));
const read = readFileSync(import.meta.require.resolve("${folder}/beside/only-read.txt"), "utf8");
console.log(one(1), two(1), third(1), read.length);
`;
        await Bun.write(
          join(folder, "main.mjs"),
          `import { readFileSync } from "node:fs";\nimport { third } from "kit";\n${program}`,
        );
        const build = (name: string) =>
          bun(
            ...[folder, "build", "--compile", "--aot", `--metafile=${name}.json`, `--metafile-md=${name}.md`],
            ...[name + ".mjs", "--outfile", name],
          );
        built(await build("main"));
        built(await build("other"));

        const texts = [...ofWholePaths, "node_modules/kit/third.txt"];
        const { inputs, outputs } = read(join(folder, "main.json"));
        const listed = ["main.mjs", "node_modules/kit/index.js", ...texts].sort();
        expect(Object.keys(inputs).sort()).toEqual(listed);
        expect(Object.values(outputs).map(output => Object.keys(output.inputs).sort())).toEqual([listed]);
        for (const path of texts) {
          const bytes = readFileSync(join(folder, path)).length;
          expect({ path, ...inputs[path] }).toEqual({ path, bytes, imports: [] });
        }
        const markdown = readFileSync(join(folder, "main.md"), "utf8");
        expect(texts.filter(path => !markdown.includes(path))).toEqual([]);
        expect(Object.keys(read(join(folder, "other.json")).inputs)).toEqual(["other.mjs"]);

        const ran = await spawned([executable(folder, "main")], folder, env);
        expect({ stdout: ran.stdout, exitCode: ran.exitCode }).toEqual({
          stdout: isWindows ? "101\n" : "2 11 101 13\n",
          exitCode: 0,
        });
      }),
    buildLimit,
  );

  // On Windows the build evaluates no text out of a file that is named by its whole path.
  test.skipIf(isWindows)(
    "lists every file that gives a text or decides on one, however many give the same one",
    () =>
      slot(async () => {
        const text = "return n + 1;\n";
        using dir = tempDir("aot-metafile-same-texts", {
          "dir/a.txt": text,
          "dir/b.txt": text,
          "dir/c.txt": text,
          "dir/unused.txt": text,
          "dir/bytes.bin": Buffer.from([122, 122, 255, 128]),
          "other/a.txt": "return n + 10;\n",
          "other/inner/empty.txt": "",
          "other/linked.txt": text,
          "k.mjs": "export const known = true, r = 1, x = 1;\n",
        });
        const folder = realpathSync(String(dir));
        symlinkSync(join(folder, "other", "inner"), join(folder, "dir", "link"));
        symlinkSync(join(folder, "other", "linked.txt"), join(folder, "dir", "linked.txt"));
        const start = `import { readFileSync } from "node:fs";
const text = path => readFileSync(import.meta.require.resolve(path), "utf8");
const make = path => new Function("n", text(path));
`;
        const makes = (...paths: string[]) =>
          start + `console.log(${paths.map(path => `make(${JSON.stringify(path)})(1)`).join(", ")});\n`;
        const kept = `${start}const made = {};
const keep = path => { const code = text(path); if (!made[code]) made[code] = new Function("n", code); return made[code]; };
console.log(keep("${folder}/dir/a.txt")(1), keep("${folder}/dir/b.txt")(1));
`;
        const constant = `${start}const build = code => new Function("n", code);
console.log(build(text("${folder}/dir/a.txt"))(1), build(${JSON.stringify(text)})(1));
`;
        const either = `${start}const build = code => new Function("n", code);
const first = text("${folder}/dir/a.txt");
console.log((first ? build(first) : build(text("${folder}/dir/b.txt")))(1));
`;
        const compared = `${start}const build = code => new Function("n", code);
const first = text("${folder}/dir/a.txt");
let last;
for (const letter of ["r", "x"]) if (first[0] === letter) last = build("/*" + letter + "*/ return n + 1");
console.log(last(1));
`;
        const ruledOut = `${start}const build = code => new Function("n", code);
console.log(text("${folder}/dir/a.txt")[0] === "x" ? build("return n + 1")(1) : "none");
`;
        const measured = `${start}const build = code => new Function("n", code);
console.log(build("return n + " + text("${folder}/dir/bytes.bin").length)(1));
`;
        const parsedAgain = `import { readFileSync } from "node:fs";
import * as K from "./k.mjs";
const text = path => readFileSync(import.meta.require.resolve(path), "utf8");
const make = (c, v) => eval("(() => K." + c + " + " + v + ")");
if (!K.known) make(text("${folder}/dir/a.txt")[0], 1);
if (process.argv[9]) { make("r", K.r); make("x", K.x); let K; }
console.log(typeof make(process.argv[2], 1));
`;
        const cases: Record<string, { source: string; listed: string[]; printed: string }> = {
          "two-spellings": {
            source: makes(`${folder}/dir/a.txt`, `/.${folder}/dir/a.txt`),
            listed: ["dir/a.txt"],
            printed: "2 2",
          },
          "two-files": {
            source: makes(`${folder}/dir/a.txt`, `${folder}/dir/b.txt`),
            listed: ["dir/a.txt", "dir/b.txt"],
            printed: "2 2",
          },
          "three-files": {
            source: makes(`${folder}/dir/a.txt`, `${folder}/dir/b.txt`, `${folder}/dir/c.txt`),
            listed: ["dir/a.txt", "dir/b.txt", "dir/c.txt"],
            printed: "2 2 2",
          },
          "two-files-kept-under-their-text": {
            source: kept,
            listed: ["dir/a.txt", "dir/b.txt"],
            printed: "2 2",
          },
          "a-file-and-a-constant": { source: constant, listed: ["dir/a.txt"], printed: "2 2" },
          "a-file-or-another-with-its-text": { source: either, listed: ["dir/a.txt"], printed: "2" },
          "a-text-that-a-file-is-compared-with": { source: compared, listed: ["dir/a.txt"], printed: "2" },
          "a-text-that-a-file-rules-out": { source: ruledOut, listed: ["dir/a.txt"], printed: "none" },
          "a-module-that-is-parsed-again": { source: parsedAgain, listed: ["dir/a.txt", "k.mjs"], printed: "function" },
          "a-file-that-is-not-utf-8": { source: measured, listed: ["dir/bytes.bin"], printed: "5" },
          "a-folder-above-a-link": {
            source: makes(`${folder}/dir/link/../a.txt`),
            listed: ["dir/a.txt"],
            printed: "2",
          },
          "a-link-to-a-file": { source: makes(`${folder}/dir/linked.txt`), listed: ["other/linked.txt"], printed: "2" },
        };
        for (const [name, { source, listed, printed }] of Object.entries(cases)) {
          await Bun.write(join(folder, name + ".mjs"), source);
          built(
            await bun(
              folder,
              "build",
              "--compile",
              "--aot",
              `--metafile=${name}.json`,
              name + ".mjs",
              "--outfile",
              name,
            ),
          );
          const inputs = Object.keys(read(join(folder, name + ".json")).inputs).sort();
          const ran = await spawned([executable(folder, name)], folder, env);
          expect({ name, inputs, stdout: ran.stdout, exitCode: ran.exitCode }).toEqual({
            name,
            inputs: [name + ".mjs", ...listed].sort(),
            stdout: printed + "\n",
            exitCode: 0,
          });
        }
      }),
    buildLimit,
  );

  test(
    "counts the class names of a CSS module that two pages share",
    () =>
      slot(async () => {
        const name = Buffer.alloc(1000, "x").toString();
        using dir = tempDir("aot-metafile-shared-css-module", {
          "main.js": `import a from "./a.html";\nimport b from "./b.html";\nconsole.log(typeof a, typeof b);\n`,
          "a.html": `<script type="module" src="./a.js"></script>\n`,
          "b.html": `<script type="module" src="./b.js"></script>\n`,
          "a.js": `import styles from "./shared.module.css";\nconsole.log("a", styles);\n`,
          "b.js": `import styles from "./shared.module.css";\nconsole.log("b", styles);\n`,
          "shared.module.css": `.${name} { top: 0 }\n`,
        });
        const folder = String(dir);
        built(await bun(folder, "build", "--compile", "--aot", "--splitting", "--metafile=aot.json", "main.js"));
        const [{ inputs }] = Object.values(read(join(folder, "aot.json")).outputs);
        // Once in the stylesheet, and as a key and a value in each script.
        expect(Math.floor(inputs["shared.module.css"].bytesInOutput / name.length)).toBe(5);
      }),
    buildLimit,
  );

  test(
    "lists the files of an HTML page that the build without --aot lists",
    () =>
      slot(async () => {
        using dir = tempDir("aot-metafile-files-of-a-page", {
          "main.ts": `import page from "./page.html";
import { shared } from "./shared";
import second from "./second.html";
console.log(typeof page, typeof second, shared(1));
`,
          "shared.ts": `import { deep } from "./deep";\nexport function shared(n: number) {\n  return deep(n) + 1;\n}\n`,
          "deep.ts": `export function deep(n: number) {\n  return n * 2;\n}\n`,
          "page.html": `<!doctype html><html><head><link rel="stylesheet" href="./style.css"><script type="module" src="./app.ts"></script></head><body><img src="./logo.svg"></body></html>\n`,
          "second.html": `<!doctype html><html><head><script type="module" src="./app.ts"></script></head><body></body></html>\n`,
          "style.css": `@import "./base.css";\nbody {\n  background: url("./large.png");\n}\n`,
          "base.css": `p {\n  color: red;\n}\n`,
          "large.png": Buffer.alloc(200_000, "png").toString(),
          "logo.svg": `<svg xmlns="http://www.w3.org/2000/svg"></svg>\n`,
          "app.ts": `import { helper } from "./client/helper";
import settings from "./settings.json";
import { shared } from "./shared";
console.log(shared(2), helper(), settings.count);
import("./client/late").then(it => it.late());
`,
          "settings.json": program["settings.json"],
          "client/helper.ts": `export function helper() {\n  return 1;\n}\n`,
          "client/late.ts": `export function late() {\n  console.log("late");\n}\n`,
        });
        const folder = String(dir);
        const build = (...flags: string[]) => bun(folder, "build", "--compile", ...flags, "main.ts");
        built(await build("--metafile=plain.json", "--outfile", "plain/app"));
        built(await build("--aot", "--metafile=aot.json", "--outfile", "aot/app"));
        const [plain, aot] = [read(join(folder, "plain.json")), read(join(folder, "aot.json"))];
        const imports = ({ inputs }: Metafile) =>
          Object.fromEntries(Object.entries(inputs).map(([path, it]) => [path, it.imports.map(line).sort()]));
        expect(imports(aot)).toEqual(imports(plain));
        expect(Object.keys(aot.inputs)).toContain("client/late.ts");
        // The bundler says 0 for a file that it copies.
        expect(aot.inputs["large.png"]).toEqual({ bytes: 200_000, imports: [] });
        const copied = ["large.png", "logo.svg"];
        for (const [path, { bytes, format }] of Object.entries(aot.inputs)) {
          const expected = plain.inputs[path];
          expect({ path, format }).toEqual({ path, format: expected.format });
          if (!copied.includes(path)) expect({ path, bytes }).toEqual({ path, bytes: expected.bytes });
        }
        const [output] = Object.values(aot.outputs);
        expect(Object.keys(output.inputs).sort()).toEqual(Object.keys(aot.inputs).sort());
        for (const path of ["app.ts", "base.css", "client/helper.ts", "client/late.ts", "style.css"]) {
          expect({ path, hasBytes: output.inputs[path].bytesInOutput > 0 }).toEqual({ path, hasBytes: true });
        }
        expect(walk(aot, ["main.ts"])).toEqual(Object.keys(aot.inputs).sort());
      }),
    buildLimit,
  );

  test(
    "--splitting: an import() of an HTML page names its file",
    () =>
      slot(async () => {
        using dir = tempDir("aot-metafile-split-page", {
          "main.ts": `import page from "./page.html";\nconsole.log(typeof page);\n`,
          "page.html": `<script type="module" src="./app.ts"></script>\n`,
          "app.ts": `import("./late").then(it => console.log(it.late));\n`,
          "late.ts": `export const late = 1;\n`,
        });
        const folder = String(dir);
        const flags = ["--compile", "--aot", "--splitting", "--metafile=aot.json"];
        built(await bun(folder, "build", ...flags, "--outfile", "app", "main.ts"));
        expect(read(join(folder, "aot.json")).inputs["app.ts"].imports).toEqual([
          { path: "late.ts", kind: "dynamic-import", original: "./late" },
        ]);
      }),
    buildLimit,
  );

  test(
    "a WebAssembly file that the program only names is listed",
    () =>
      slot(async () => {
        using dir = tempDir("aot-metafile-web-assembly", {
          "main.ts": `import { readFileSync } from "node:fs";
import { name } from "./glue";
const { exports } = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(process.argv[2] + "/" + name)));
console.log((exports as { add(a: number, b: number): number }).add(1, 2));
`,
          "glue.ts": `export const name: string = "add.wasm";\n`,
        });
        const folder = String(dir);
        const add = Uint8Array.fromHex(
          "0061736d0100000001070160027f7f017f030201000707010361646400000a09010700200020016a0b",
        );
        writeFileSync(join(folder, "add.wasm"), add);
        built(await bun(folder, "build", "--compile", "--aot", "--metafile=meta.json", "main.ts", "--outfile", "app"));
        const { stdout, stderr, exitCode } = await spawned([executable(folder, "app"), folder], folder, env);
        expect({ stdout, stderr, exitCode }).toEqual({ stdout: "3\n", stderr: "", exitCode: 0 });
        const metafile = read(join(folder, "meta.json"));
        expect(Object.keys(metafile.inputs).sort()).toEqual(["add.wasm", "glue.ts", "main.ts"]);
        expect(metafile.inputs["add.wasm"]).toEqual({ bytes: add.length, imports: [] });
      }),
    buildLimit,
  );

  test(
    "the import of an HTML page has the kind that the build without --aot gives it",
    () =>
      slot(async () => {
        using dir = tempDir("aot-metafile-html", {
          "main.ts": `import page from "./page.html";\nconsole.log(typeof page);\n`,
          "page.html": `<!doctype html><html><head><title>made up</title></head><body><p>made up</p></body></html>\n`,
        });
        const folder = String(dir);
        const build = (...flags: string[]) => bun(folder, "build", "--compile", ...flags, "main.ts");
        built(await build("--metafile=plain.json", "--outfile", "plain/app"));
        built(await build("--aot", "--metafile=aot.json", "--outfile", "aot/app"));
        const kinds = (name: string) =>
          read(join(folder, name)).inputs["main.ts"].imports.map(it => it.kind + " " + it.path);
        expect({ aot: kinds("aot.json"), plain: kinds("plain.json") }).toEqual({
          aot: ["html_manifest page.html"],
          plain: ["html_manifest page.html"],
        });
      }),
    buildLimit,
  );

  test(
    "Bun.build",
    () =>
      slot(async () => {
        using dir = tempDir("aot-metafile-api", {
          ...program,
          "main.ts": program["main.ts"].replace(/^.*\bworker\b.*\n/gm, "").replace(" answer,", ""),
          "build.ts": `const entrypoints = ["./main.ts"];
const inResult = await Bun.build({ entrypoints, metafile: true, compile: { outfile: "./first/app", aot: true } });
const inFiles = await Bun.build({
  entrypoints,
  outdir: "./second",
  metafile: { json: "meta/build.json", markdown: "meta/build.md" },
  compile: { outfile: "app", aot: true },
});
process.stdout.write(
  JSON.stringify({
    success: [inResult.success, inFiles.success],
    outputs: [inResult.outputs.length, inFiles.outputs.length],
    inResult: inResult.metafile,
    inFiles: inFiles.metafile,
  }),
);
`,
        });
        const folder = String(dir);
        const build = await bun(folder, "build.ts");
        expect({ stderr: build.stderr, exitCode: build.exitCode }).toEqual({ stderr: expect.any(String), exitCode: 0 });
        const result = JSON.parse(build.stdout);
        expect({ ...result, inResult: undefined, inFiles: undefined }).toEqual({
          success: [true, true],
          outputs: [1, 1],
        });
        const metafile = programFilesOnly(result.inResult);
        const { [typesOfKit]: types, ...code } = metafile.inputs;
        expect(types).toEqual({ bytes: program[typesOfKit].length, imports: [] });
        expect(walk(metafile, ["main.ts"])).toEqual(Object.keys(code).sort());
        expect(Object.keys(code)).toContain(behindTheBarrel);
        expect(Object.values(metafile.outputs).map(output => output.entryPoint)).toEqual(["main.ts"]);

        expect(programFilesOnly(result.inFiles).inputs).toEqual(metafile.inputs);
        expect(read(join(folder, "second", "meta", "build.json")).inputs).toEqual(metafile.inputs);
        expect(readFileSync(join(folder, "second", "meta", "build.md"), "utf8")).toStartWith(
          "# Bundle Analysis Report",
        );
      }),
    buildLimit,
  );
});
