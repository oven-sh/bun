// Native plugins of `Bun.build` (onBeforeParse) with `compile: { aot: true }` and without `aot`: build-both-ways.ts.
// ./build-plugins-native/shout.c is built with the system's C compiler against the headers in src/runtime/napi, without node-gyp.
import { afterAll, beforeAll, expect } from "bun:test";
import { rmSync } from "fs";
import { bunEnv, isWindows, tempDir } from "harness";
import { join, resolve } from "path";
import { buildBothWays } from "./build-both-ways";
import { spawned } from "./harness/commands";

const systemCC = process.env.CC || Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");
if (!systemCC || isWindows)
  console.error(
    "SKIPPED: test/aot/build-plugins-native.test.ts: it needs a C compiler ($CC, cc, gcc or clang), and is not written for Windows",
  );
else {
  const folder = String(tempDir("aot-build-plugins-native", {}));
  const addon = join(folder, "shout.node");
  afterAll(() => rmSync(folder, { recursive: true, force: true }));
  beforeAll(async () => {
    const compile = await spawned(
      [
        systemCC,
        "-shared",
        "-fPIC",
        ...(process.platform === "darwin" ? ["-undefined", "dynamic_lookup"] : []),
        "-I" + resolve(import.meta.dir, "../../src/runtime/napi"),
        "-I" + resolve(import.meta.dir, "../../packages/bun-native-bundler-plugin-api"),
        join(import.meta.dir, "build-plugins-native", "shout.c"),
        "-o",
        addon,
      ],
      folder,
      bunEnv,
    );
    expect({ stderr: compile.stderr, exitCode: compile.exitCode }).toEqual({
      stderr: expect.not.stringContaining("error"),
      exitCode: 0,
    });
  });

  const napiModule = `const napiModule = require(${JSON.stringify(addon)});`;
  const files = {
    "main.ts": `import { a } from "./a"; import text from "./note.txt"; console.log("quiet main", a, text);`,
    "a.ts": `export const a: string = "quiet a";`,
    "note.txt": "quiet text",
    "types.d.ts": `declare module "*.txt" { const text: string; export default text; }`,
  };

  const importedWithTypes = {
    "main.ts": `// @ts-nocheck
import { readFileSync } from "node:fs";
import script from "./run.sh" with { type: "text" };
import path from "./worker.js" with { type: "file" };
import data from "./data.txt" with { type: "json" };
import { a } from "./a.ts";
import source from "./a.ts" with { type: "text" };
console.log([script, readFileSync(path, "utf8"), data.word, a, source].join("\\n"));`,
    "run.sh": "echo quiet",
    "worker.js": `export const word = "quiet";`,
    "data.txt": `{ "word": "quiet" }`,
    "a.ts": files["a.ts"],
  };
  const printedWithTypes = `echo quiet\nexport const word = "quiet";\nquiet\nquiet a\n${files["a.ts"]}\n`;
  const forEveryFile = (symbol: string) => [
    `${napiModule} build.onBeforeParse({ filter: /.*/ }, { napiModule, symbol: "${symbol}" });`,
  ];

  buildBothWays("compile/aot/native plugins of Bun.build", {
    "onBeforeParse changes the text of the files that match": {
      files,
      plugins: [`${napiModule} build.onBeforeParse({ filter: /a\\.ts$/ }, { napiModule, symbol: "shout" });`],
      prints: "quiet main LOUD! a quiet text\n",
    },
    "onBeforeParse for every file": {
      files,
      plugins: [`${napiModule} build.onBeforeParse({ filter: /.*/ }, { napiModule, symbol: "shout" });`],
    },
    // https://github.com/oven-sh/bun/issues/51780
    "the type of an import holds for a file that onBeforeParse only reads": {
      files: importedWithTypes,
      plugins: forEveryFile("only_read"),
      prints: printedWithTypes,
    },
    "the type of an import holds for a file that onBeforeParse changes": {
      files: importedWithTypes,
      plugins: forEveryFile("shout"),
      prints: printedWithTypes.replaceAll("quiet", "LOUD!"),
    },
    "the type of an import holds for a file that is read in the background": {
      files: importedWithTypes,
      options: `naming: { asset: "[name].[ext]" }`,
      plugins: forEveryFile("shout"),
      prints: printedWithTypes.replaceAll("quiet", "LOUD!"),
    },
    "the type of an import holds for a file that onLoad defers and declines": {
      files: importedWithTypes,
      plugins: [
        ...forEveryFile("shout"),
        `build.onLoad({ filter: /(run\\.sh|a\\.ts)$/ }, async (args: any) => { await args.defer(); });`,
      ],
      prints: printedWithTypes.replaceAll("quiet", "LOUD!"),
    },
    "onBeforeParse is told the loader that each import asks for": {
      files: {
        "main.ts": `// @ts-nocheck
import { a } from "./a.ts";
import source from "./a.ts" with { type: "text" };
const chosen = await import(process.argv.length ? "./b.ts" : "./a.ts", { with: { type: "text" } });
console.log(a, source, chosen.default);`,
        "a.ts": files["a.ts"],
        "b.ts": `"quiet b"`,
      },
      plugins: forEveryFile("shout_in_typescript"),
      prints: `LOUD! a ${files["a.ts"]} "quiet b"\n`,
    },
    "an embedded file that onBeforeParse changes keeps its byte order mark, and a Worker starts from one": {
      files: {
        "main.ts": `// @ts-nocheck
import note from "./note.txt" with { type: "file" };
import worker from "./worker.js" with { type: "file" };
console.log((await Bun.file(note).bytes()).toHex());
new Worker(worker).onmessage = event => console.log(event.data);`,
        "note.txt": "\uFEFFquiet",
        "worker.js": `postMessage("quiet worker");`,
      },
      plugins: forEveryFile("shout"),
      prints: `${Buffer.from("\uFEFFLOUD!").toHex()}\nLOUD! worker\n`,
    },
    "a file that onLoad defers and declines, imported with a query and without": {
      files: {
        "main.ts": `// @ts-nocheck\nimport { a as b } from "./a.ts?b"; import { a } from "./a.ts"; console.log(a, b);`,
        "a.ts": files["a.ts"],
      },
      plugins: [
        ...forEveryFile("shout"),
        `build.onLoad({ filter: /a\\.ts$/ }, async (args: any) => { await args.defer(); });`,
      ],
      prints: "LOUD! a LOUD! a\n",
    },
    "a file that onBeforeParse reads keeps the type of its package.json": {
      files: {
        "main.ts": `// @ts-nocheck\nimport * as exported from "./setup.js"; console.log(Object.keys(exported), globalThis.word);`,
        "package.json": `{ "type": "module" }`,
        "setup.js": `"use strict"; globalThis.word = "quiet";`,
      },
      plugins: forEveryFile("only_read"),
      prints: "[] quiet\n",
    },
    "types are checked in the text that onBeforeParse answers": {
      files: {
        "main.ts": `import { a } from "./a"; const word: "quiet" = a; console.log(word);`,
        "a.ts": `export const a = "quiet";`,
      },
      plugins: [`${napiModule} build.onBeforeParse({ filter: /a\\.ts$/ }, { napiModule, symbol: "shout" });`],
      prints: "LOUD!\n",
      refused: `Type '"LOUD!"' is not assignable to type '"quiet"'`,
    },
    // Without `aot` the bundler drops the loader that a native plugin sets: https://github.com/oven-sh/bun/pull/38172
    "onBeforeParse chooses another loader": {
      files: {
        "main.ts": `// @ts-nocheck\nimport imported from "./code.txt"; import script from "./run.sh" with { type: "text" }; import text from "./code.txt" with { type: "text" }; console.log(imported, script, text);`,
        "run.sh": "echo quiet",
        "code.txt": `export default "quiet";`,
      },
      plugins: forEveryFile("shout_as_typescript"),
      prints: `export default "LOUD!"; echo LOUD! export default "LOUD!";\n`,
      differs: { stdout: `LOUD! echo LOUD! export default "LOUD!";\n` },
    },
    "onBeforeParse chooses another loader for a file that is read in the background: a plain import": {
      files: {
        "main.ts": `// @ts-nocheck\nimport app from "./App.vue"; console.log(typeof app);`,
        "App.vue": `export default 1;`,
      },
      options: `naming: { asset: "[name].[ext]" }`,
      plugins: forEveryFile("shout_as_typescript"),
      refused: `with the loader "ts" when the build treats the file as an asset`,
    },
    "onBeforeParse chooses another loader for a file that is read in the background: a typed import": {
      files: {
        "main.ts": `// @ts-nocheck\nimport path from "./code.txt" with { type: "file" }; console.log(typeof path);`,
        "code.txt": `export default 1;`,
      },
      options: `naming: { asset: "[name].[ext]" }`,
      plugins: forEveryFile("shout_as_typescript"),
      refused: `with the loader "ts" when the build treats the file as an asset`,
    },
    "onBeforeParse gets the text that onLoad yields": {
      files,
      plugins: [
        `${napiModule} build.onBeforeParse({ filter: /a\\.ts$/ }, { napiModule, symbol: "shout" });
build.onLoad({ filter: /a\\.ts$/ }, () => ({ contents: 'export const a: string = "quiet from onLoad";', loader: "ts" }));`,
      ],
    },
    "onBeforeParse in a namespace": {
      files: { "main.ts": `// @ts-ignore\nimport { a } from "virtual:a"; console.log(a);` },
      plugins: [
        `${napiModule} build.onBeforeParse({ filter: /.*/, namespace: "virtual" }, { napiModule, symbol: "shout" });
build.onResolve({ filter: /^virtual:/ }, (args: any) => ({ path: args.path.slice(8), namespace: "virtual" }));
build.onLoad({ filter: /.*/, namespace: "virtual" }, () => ({ contents: 'export const a = "quiet virtual";', loader: "js" }));`,
      ],
    },
    "the external value, and how many files the plugin sees": {
      files,
      plugins: [
        `${napiModule} const external = napiModule.createCounter();
build.onBeforeParse({ filter: /\\.ts$/ }, { napiModule, symbol: "count", external });
build.onEnd(() => tell("onEnd", { seen: napiModule.readCounter(external) }));`,
      ],
      prints: "LOUD! main LOUD! a quiet text\n",
    },
    "the loader napi: an addon whose bytes onLoad yields": {
      files: {
        "main.ts": `// @ts-nocheck\nimport addon from "virtual:addon.node"; const required = require("./empty.node"); const counter = addon.createCounter(); console.log(typeof addon.createCounter, addon.readCounter(counter), typeof required.readCounter);`,
        "empty.node": "",
      },
      plugins: [
        `const bytes = () => ({ contents: require("fs").readFileSync(${JSON.stringify(addon)}), loader: "napi" });
build.onResolve({ filter: /^virtual:/ }, (args: any) => ({ path: args.path.slice(8), namespace: "virtual" }));
build.onLoad({ filter: /.*/, namespace: "virtual" }, bytes);
build.onLoad({ filter: /empty\\.node$/ }, (args: any) => { tell("onLoad", args); return bytes(); });`,
      ],
      prints: "function 0 function\n",
    },
    "an error that the native plugin logs": {
      files,
      plugins: [`${napiModule} build.onBeforeParse({ filter: /a\\.ts$/ }, { napiModule, symbol: "refuse" });`],
      fails: "the native plugin refuses this file",
    },
    "an error that the native plugin logs for a file that is read in the background": {
      files: importedWithTypes,
      options: `naming: { asset: "[name].[ext]" }`,
      plugins: [`${napiModule} build.onBeforeParse({ filter: /worker\\.js$/ }, { napiModule, symbol: "refuse" });`],
      fails: "the native plugin refuses this file",
    },
    "a symbol that the addon does not have": {
      files,
      plugins: [`${napiModule} build.onBeforeParse({ filter: /a\\.ts$/ }, { napiModule, symbol: "missing" });`],
      fails: "missing",
    },
  });
}
