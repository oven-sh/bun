// Runs a file of ./jstests as a script, with the functions of JavaScriptCore's shell that those use.
const { describe, drainMicrotasks, edenGC, fullGC } = require("bun:jsc");
const { readFileSync } = require("node:fs");
const { dirname, join } = require("node:path");
const vm = require("node:vm");

const folders = [join(__dirname, "jstests")];
function load(path) {
  const filename = join(folders.at(-1), path);
  folders.push(dirname(filename));
  vm.runInThisContext(readFileSync(filename, "utf8"), { filename });
  folders.pop();
}

// The shell does not report them either.
process.on("unhandledRejection", () => {});

let unfinished = 0;
const finish = () => --unfinished || console.log("passed");

Object.assign(globalThis, {
  load,
  drainMicrotasks,
  edenGC,
  fullGC,
  gc: () => Bun.gc(true),
  loadString: source => vm.runInThisContext(source),
  createGlobalObject: () => vm.createContext(vm.constants.DONT_CONTEXTIFY),
  sleepSeconds: seconds => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000),
  is8BitString: string => describe(string).includes("8Bit:(1)"),
  asyncTestStart: count => (unfinished += count),
  asyncTestPassed: finish,
  testLoopCount: 100,
  ensureArrayStorage(array) {
    // Without a name it would become contiguous again.
    Object.assign(array, { name: 0, length: 2 ** 31 }, { length: array.length });
    delete array.name;
    if (!describe(array).includes("ArrayWithArrayStorage")) throw new Error(describe(array));
  },
});

unfinished++;
load(process.argv[2]);
finish();
