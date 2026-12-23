const machineCode = [
  ["elf-x64", "so", "\x7fELF..............\x3e\0"],
  ["elf-arm64", "so", "\x7fELF..............\xb7\0"],
  ["mach-o-x64", "dylib", "\xcf\xfa\xed\xfe\x07\0\0\x01............"],
  ["mach-o-arm64", "dylib", "\xcf\xfa\xed\xfe\x0c\0\0\x01............"],
  ["pe", "dll", "MZ.................."],
];

/** The addon and the library, of those in the package `prebuilt`. */
export function machineCodeFor(platform: string, arch: string) {
  if (platform === "win32") return ["pe.node", "pe.dll"];
  if (platform === "darwin") return [`mach-o-${arch}.node`, `mach-o-${arch}.dylib`];
  return [`elf-${arch}.node`, `elf-${arch}.so`];
}

// A project that names its files in every way that the executable has to write down, for cross-compile*.test.ts.
export const project = {
  "app/package.json": JSON.stringify({
    name: "app",
    type: "module",
    // The executable finds these by what the build wrote down alone.
    imports: { "#resolved": "./imports/resolved.ts", "#loaded": "./imports/loaded.ts" },
  }),
  "app/tsconfig.json": JSON.stringify({
    compilerOptions: {
      strict: true,
      module: "preserve",
      moduleResolution: "bundler",
      target: "esnext",
      allowImportingTsExtensions: true,
      noEmit: true,
      types: ["bun"],
      paths: { "@lib/*": ["./src/lib/*"] },
    },
  }),
  "app/src/main.ts": `import { dlopen, JSCallback, ptr } from "bun:ffi";
import { type ChildProcess, fork } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { Worker as NodeWorker } from "node:worker_threads";
import { above } from "../../shared/above.ts";
import note from "../../shared/note.txt" with { type: "file" };
import { startWorkersOfTexts } from "../texts/start.cjs";
import entry from "./folder/lib/entry.cjs";
import { startWorkersBySourcePaths } from "./itself.cjs";

const require = createRequire(import.meta.url);
const hidden = (text: string) => [...text].reverse().reverse().join("");
const answerOf = (other: NodeWorker | ChildProcess) => new Promise(resolve => other.once("message", resolve));
const messageOf = (worker: Worker) =>
  new Promise((resolve, reject) => {
    worker.onmessage = event => (worker.terminate(), resolve(event.data));
    worker.onerror = reject;
  });

console.log("platform", process.platform, os.platform(), process.arch, os.arch());
console.log("separators", path.sep, path.delimiter, JSON.stringify(os.EOL));
console.log("own path", import.meta.path, import.meta.dir, import.meta.url);
console.log("above", above(), readFileSync(note, "utf8"));
console.log("worker by URL", await answerOf(new NodeWorker(new URL("./a/worker.ts", import.meta.url))));
console.log("worker by path", await answerOf(new NodeWorker(path.join(import.meta.dir, "aB.ts"))));
console.log("worker by a hidden name", await answerOf(new NodeWorker(path.join(import.meta.dir, hidden("a"), hidden("worker.ts")))));
console.log("worker above", await answerOf(new NodeWorker(new URL("../../shared/job.ts", import.meta.url))));
console.log("worker by a sum", await messageOf(new Worker(import.meta.dir + "/a/summed.ts")));
console.log("workers by source paths", ...(await Promise.all(startWorkersBySourcePaths().map(messageOf))));
console.log("loaded by texts", ...(await Promise.all(startWorkersOfTexts().map(answerOf))));
console.log("package by a hidden name", require(hidden("tool/plugin")).name);
console.log("alias by a hidden name", (await import(hidden("@lib/answer.ts"))).answer);
const folder = path.join(import.meta.dir, hidden("folder"));
console.log("folder by a hidden name", entry.name, require(folder) === entry, Bun.resolveSync(folder, import.meta.dir));
const requireBeside = createRequire(new URL("../imports/loaded.ts", import.meta.url));
const lastParts = (file: string) => file.split(path.sep).slice(-2).join();
console.log("resolved", lastParts(require.resolve("#resolved")), lastParts(requireBeside.resolve("#resolved")));
const load = (name: string) => import(name);
console.log("by default", (await load(process.env.NO_SUCH_VARIABLE ?? "#loaded")).name);
const tool = require("tool");
console.log("package", tool.data(), tool.isAbsolute(), tool.lastFolders(), await answerOf(tool.startWorkerOfText()));
console.log("addons", require("prebuilt"));
console.log("fork", await answerOf(fork(path.join(import.meta.dir, "kid.ts"))), await answerOf(tool.fork()));

const names = {
  darwin: ["libSystem.B.dylib"],
  win32: ["ucrtbase.dll"],
}[process.platform as string] ?? ["libc.so.6", \`libc.musl-\${process.arch === "arm64" ? "aarch64" : "x86_64"}.so.1\`];
function open() {
  for (const name of names) {
    try {
      return dlopen(name, {
        qsort: { args: ["ptr", "u64", "u64", "ptr"], returns: "void" },
        bsearch: { args: ["ptr", "ptr", "u64", "u64", "ptr"], returns: "ptr" },
        ldexp: { args: ["f64", "i32"], returns: "f64" },
      });
    } catch {}
  }
  throw new Error("no C library");
}
const { qsort, bsearch, ldexp } = open().symbols;
const numbers = new Int32Array([5, 3, 9, 1, 7]);
const { read } = require("bun:ffi");
const compare = new JSCallback((a, b) => read.i32(a) - read.i32(b), { args: ["ptr", "ptr"], returns: "i32" });
qsort(ptr(numbers), numbers.length, 4, compare.ptr);
const found = bsearch(ptr(new Int32Array([7])), ptr(numbers), numbers.length, 4, compare.ptr);
console.log("C", numbers.join(), (Number(found) - Number(ptr(numbers))) / 4, ldexp(1.5, 4));
compare.close();

// Where compiled code leaves the C library out, its NaN has the sign that the library of the target gives it.
const signOf = (value: number) => new Uint8Array(new Float64Array([value]).buffer)[7] >> 7;
const numberOf = (text: string) => Number(hidden(text));
const signs = [
  [numberOf("Infinity") % 8, numberOf("Infinity") % numberOf("8.5")],
  [numberOf("-Infinity") % 8, numberOf("-Infinity") % numberOf("8.5")],
  [numberOf("Infinity") % 1, numberOf("Infinity") % numberOf("1.5")],
  [numberOf("-Infinity") % 1, numberOf("-Infinity") % numberOf("1.5")],
  [numberOf("Infinity") % -1, numberOf("Infinity") % numberOf("-1.5")],
  [numberOf("-Infinity") % -1, numberOf("-Infinity") % numberOf("-1.5")],
  [(numberOf("3") | 0) % 0, numberOf("3.5") % numberOf("0")],
  [(numberOf("-3") | 0) % 0, numberOf("-3.5") % numberOf("0")],
  [(numberOf("3") | 0) % (numberOf("0") | 0), numberOf("3.5") % numberOf("0")],
  [(numberOf("-3") | 0) % (numberOf("0") | 0), numberOf("-3.5") % numberOf("0")],
  [numberOf("-1") ** 0.5, numberOf("-1") ** numberOf("0.5")],
  [numberOf("-1") ** -0.5, numberOf("-1") ** numberOf("-0.5")],
];
console.log("NaN", signs.map(([compiled, called]) => signOf(compiled) - signOf(called)).join());

let kept = 0;
for (const length of [1, 100, 990, 1003, 1004, 1005, 4020, 4027, 4028, 4029, 9000]) {
  const lists = Array.from({ length: 50 }, (_, at) => Array.from({ length }, () => ({ at })).slice());
  Bun.gc(true);
  for (const list of lists) kept += list.length + list.at(-1)!.at;
}
console.log("heap", kept);

const deeper = (depth: number): number => deeper(depth + 1) + 1;
try {
  deeper(0);
} catch (error) {
  console.log("stack", (error as Error).name);
}
try {
  (JSON.parse("null") as { field: number }).field;
} catch (error) {
  console.log("null", (error as Error).name);
}
const spins = new NodeWorker(new URL("./spins.ts", import.meta.url));
await answerOf(spins);
console.log("ended", await spins.terminate());
`,
  "app/src/a/worker.ts": `import { parentPort } from "node:worker_threads";\nparentPort!.postMessage("a/worker");\n`,
  // In front of a/worker.ts by the bytes of a path of Windows, behind it by those of the others.
  "app/src/aB.ts": `import { parentPort } from "node:worker_threads";\nparentPort!.postMessage("aB");\n`,
  "app/src/spins.ts": `import { parentPort } from "node:worker_threads";
parentPort!.postMessage("spins");
let turns = 0;
for (;;) turns = (turns + 1) | 0;
`,
  "app/src/a/summed.ts": `postMessage("summed");\nexport {};\n`,
  "app/src/itself.cjs": `exports.startWorkersBySourcePaths = () => [new Worker(__filename), new Worker(require.resolve("./beside.cjs"))];
if (!Bun.isMainThread) postMessage("itself");
`,
  "app/src/beside.cjs": `postMessage("beside");\n`,
  // Not in src: main.ts hides the name of a Worker there, so the build takes in every file that may be one.
  "app/texts/start.cjs": `const { pathToFileURL } = require("node:url");
const { Worker } = require("node:worker_threads");
exports.startWorkersOfTexts = () => {
  const workers = [new Worker('const folder = "' + pathToFileURL(__dirname).href + '"; import(folder + "/url.cjs");', { eval: true })];
  // Between quotes, a path of Windows is full of escapes.
  if (process.platform !== "win32") {
    workers.push(
      new Worker('const folder = "' + __dirname + '"; require(folder + "/path.cjs");', { eval: true }),
      new Worker('const folder = "' + __dirname + '"; const name = [..."nrettap"].reverse().join(""); require(name ? folder + "/many/" + name + ".cjs" : folder + "/many/pattern.cjs");', { eval: true }),
      new Worker('const folder = "' + __dirname + '", { Worker, parentPort } = require("node:worker_threads"); new Worker(folder + "/nested.cjs").once("message", it => parentPort.postMessage(it));', { eval: true }),
    );
  }
  return workers;
};
`,
  ...Object.fromEntries(
    ["url", "path", "many/pattern", "nested"].map(name => [
      `app/texts/${name}.cjs`,
      `require("node:worker_threads").parentPort.postMessage("${name}");\n`,
    ]),
  ),
  "app/src/kid.ts": `process.send!("kid", () => process.disconnect!());\n`,
  "app/src/folder/package.json": `{ "main": "./lib/entry.cjs" }`,
  "app/src/folder/lib/entry.cjs": `exports.name = "entry";\n`,
  "app/src/lib/answer.ts": `export const answer = 42;\n`,
  "app/imports/resolved.ts": `export const name = "resolved";\n`,
  "app/imports/loaded.ts": `export const name = "loaded";\n`,
  "app/node_modules/tool/package.json": JSON.stringify({
    name: "tool",
    version: "1.0.0",
    exports: { ".": "./lib/index.cjs", "./plugin": "./lib/plugin.cjs" },
  }),
  "app/node_modules/tool/lib/index.cjs": `const fs = require("node:fs"), path = require("node:path");
const { fork } = require("node:child_process");
const { Worker } = require("node:worker_threads");
exports.fork = () => fork(path.join(__dirname, "joined.cjs"));
exports.data = () => fs.readFileSync(path.join(__dirname, "data.txt"), "utf8");
exports.isAbsolute = () => path.isAbsolute(__filename) && path.normalize(__filename) === __filename;
exports.lastFolders = () => __dirname.split(path.sep).slice(-3).join();
exports.startWorkerOfText = () =>
  new Worker("require('node:worker_threads').parentPort.postMessage(require('node:path').basename(String.raw\`" + __filename + "\`));", { eval: true });
`,
  "app/node_modules/tool/lib/plugin.cjs": `exports.name = "plugin";\n`,
  "app/node_modules/tool/lib/joined.cjs": `process.send("joined", () => process.disconnect());\n`,
  "app/node_modules/tool/lib/data.txt": "data",
  "app/node_modules/lists/package.json": `{ "name": "lists" }`,
  "app/node_modules/lists/index.js": `const fs = require("node:fs"), path = require("node:path");
module.exports = folder => fs.readdirSync(path.join(folder, "prebuilds")).sort().join();
`,
  "app/node_modules/prebuilt/package.json": `{ "name": "prebuilt" }`,
  "app/node_modules/prebuilt/index.js": `module.exports = require("lists")(__dirname);\n`,
  ...Object.fromEntries(
    machineCode.flatMap(([name, library, start]) =>
      ["node", library].map(extension => [
        `app/node_modules/prebuilt/prebuilds/${name}.${extension}`,
        Buffer.from(start, "latin1"),
      ]),
    ),
  ),
  "shared/above.ts": `export const above = () => import.meta.path;\n`,
  "shared/job.ts": `import { parentPort } from "node:worker_threads";\nparentPort!.postMessage("job");\n`,
  "shared/note.txt": "note",
};

/** With --obfuscate, the build writes the path of its machine into the text of a worker that holds __filename, and the executable interprets the worker. */
export const projectToObfuscate = {
  ...project,
  "app/node_modules/tool/lib/index.cjs": project["app/node_modules/tool/lib/index.cjs"].replace(
    `" + __filename + "`,
    "index.cjs",
  ),
  "app/texts/start.cjs": `const { Worker } = require("node:worker_threads");
exports.startWorkersOfTexts = () =>
  (process.platform === "win32" ? ["url"] : ["url", "path", "many/pattern", "nested"]).map(
    workerData => new Worker('const { parentPort, workerData } = require("node:worker_threads"); parentPort.postMessage(workerData);', { eval: true, workerData }),
  );
`,
};

/** In the folder `app`. */
export const entryPoints = ["src/main.ts", "src/lib/answer.ts", "node_modules/tool/lib/plugin.cjs"];

export function outputOn(platform: string, arch: string) {
  const isWindows = platform === "win32";
  const spelled = (path: string) => (isWindows ? `B:\\~BUN\\${path.replaceAll("/", "\\")}` : `/$bunfs/${path}`);
  return [
    `platform ${platform} ${platform} ${arch} ${arch}`,
    isWindows ? `separators \\ ; "\\r\\n"` : `separators / : "\\n"`,
    `own path ${spelled("root/src/main.ts")} ${spelled("root/src")} file:///${isWindows ? "B:/%7EBUN" : "$bunfs"}/root/src/main.ts`,
    `above ${spelled("_.._/_.._/shared/above.ts")} note`,
    "worker by URL a/worker",
    "worker by path aB",
    "worker by a hidden name a/worker",
    "worker above job",
    "worker by a sum summed",
    "workers by source paths itself beside",
    isWindows ? "loaded by texts url" : "loaded by texts url path many/pattern nested",
    "package by a hidden name plugin",
    "alias by a hidden name 42",
    `folder by a hidden name entry true ${spelled("root/src/folder/lib/entry.cjs")}`,
    "resolved imports,resolved.ts imports,resolved.ts",
    "by default loaded",
    "package data true node_modules,tool,lib index.cjs",
    `addons ${machineCodeFor(platform, arch).sort().join()}`,
    "fork kid joined",
    "C 1,3,5,7,9 3 24",
    `NaN ${Array(12).fill(0).join()}`,
    "heap 1473825",
    "stack RangeError",
    "null TypeError",
    "ended 1",
    "",
  ].join("\n");
}
