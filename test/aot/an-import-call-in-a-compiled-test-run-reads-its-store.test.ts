import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A compiled test run reads the text of what an import() names in a later turn, and makes the call again then. What the import()
// loads still reads the store of AsyncLocalStorage that the call was made under, as under `bun test`.
const files = {
  "stores.test.js": `import { expect, test } from "bun:test";
import { AsyncLocalStorage } from "node:async_hooks";
const store = new AsyncLocalStorage();
const seen = [];
globalThis.see = label => seen.push(label + " " + store.getStore());
test("what an import() loads reads the store of the call", async () => {
  await store.run("first", () => import("./graph.mjs"));
  await store.run("second", () => import("./other.mjs"));
  expect(seen).toEqual(["file first", "below first", "graph first", "other second"]);
});
`,
  "graph.mjs": `import "./below.mjs";
import "./file.cjs";
see("graph");
`,
  "below.mjs": `see("below");
export {};
`,
  "file.cjs": `see("file");
module.exports = {};
`,
  "other.mjs": `see("other");
export {};
`,
};

async function passes(command: string) {
  using dir = tempDir("aot-store-of-an-import-call-in-a-test-run", files);
  const tested = await run([bunExe(), ...command.split(" "), "./stores.test.js"], String(dir), bunEnv);
  expect(tested.stderr).toContain("1 pass");
  expect(tested.exitCode).toBe(0);
}

test.each(["test", "test --isolate", "test --aot"])("bun %s", passes);

// The cases below run a project under bun test and under bun test --aot, and each project expects what bun test prints.
// A row that is `todo` is a known wrong answer of the compiled run: its reason stands beside it.
const ofCompiledRun = (command: string) => (command.includes("--aot") ? { IS_COMPILED_TEST_RUN: "1" } : {});
async function passesIn(files: Record<string, string>, command: string, testFile: string, passed: number) {
  using dir = tempDir("aot-import-call-made-again-in-a-test-run", files);
  const tested = await run([bunExe(), ...command.split(" "), testFile], String(dir), {
    ...bunEnv,
    ...ofCompiledRun(command),
    // A compiled run reads the text of what an import() names on another thread, as users run it: whoever runs this
    // file may have switched that thread off.
    BUN_FEATURE_FLAG_DISABLE_ASYNC_TRANSPILER: "0",
  });
  expect(tested.stderr).toContain(`${passed} pass`);
  expect(tested.exitCode).toBe(0);
  return tested;
}

const storeAndLines = `const { AsyncLocalStorage } = require("node:async_hooks");
globalThis.store = new AsyncLocalStorage();
const read = [];
globalThis.see = label => read.push(label + " " + store.getStore());
`;

// A CommonJS file of an import() without a store
// evaluates a module of node:vm under a store, in a context with a queue of its own, and runs that queue. A module of
// node:vm calls import() there, inside a job that entered the store, and the load of the file goes on inside that call.
const filesOfLoadThatGoesOnInsideJobOfVM = {
  "root.mjs": `import { name as file } from "./file.cjs";
import outside from "./outside.cjs?left-to-run-time";
import { name as second } from "./second.cjs";
see("root over " + file + ", " + outside.label + ", " + second);
`,
  "file.cjs": `const vm = require("node:vm");
see("file begins");
sandbox.calls = () => {
  see("the module of node:vm calls import()");
  globalThis.inner = import("./inner.mjs");
  see("behind that call of import()");
};
store.run("V", () => vmParent.evaluate());
see("file behind evaluate()");
sandbox.open();
vm.runInContext("0", vmContext);
see("file behind the queue of the context");
exports.name = "file";
`,
  "inner.mjs": `see("inner");
export {};
`,
  "outside.cjs": `globalThis.see("outside");
module.exports = { label: "outside" };
`,
  "second.cjs": `see("second");
exports.name = "second";
`,
  "vm.test.mjs": `import { expect, test } from "bun:test";
import { plugin } from "bun";
import vm from "node:vm";
import { AsyncLocalStorage } from "node:async_hooks";
globalThis.store = new AsyncLocalStorage();
const read = [];
globalThis.see = label => read.push(label + " " + store.getStore());
const isBefore = (one, other) => read.indexOf(one) !== -1 && read.indexOf(one) < read.indexOf(other);
plugin({
  name: "reads the store",
  setup(build) {
    build.onLoad({ filter: /outside/ }, () => {
      see("onLoad of outside");
      return undefined;
    });
  },
});
test("the load of a file goes on where a module of node:vm under a store calls import()", async () => {
  // The first call of run() loads a part of Bun's library, and a load hands the graph of a file that runs to the loader.
  store.run("a store before the file", () => see("test inside run()"));
  globalThis.sandbox = { see: label => see(label), calls: () => {} };
  const context = vm.createContext(globalThis.sandbox, { microtaskMode: "afterEvaluate" });
  vm.runInContext("globalThis.gate = new Promise(resolve => { globalThis.open = resolve; });", context);
  const child = new vm.SourceTextModule('see("child of the vm graph"); await gate; see("child behind its await");', { context, identifier: "vm:child" });
  const parent = new vm.SourceTextModule('import "vm:child"; see("parent of the vm graph"); calls(); see("parent behind the call");', { context, identifier: "vm:parent" });
  await parent.link(() => child);
  globalThis.vmParent = parent;
  globalThis.vmContext = context;
  await import("./root.mjs");
  await globalThis.inner;
  see("test ends");
  // The module of node:vm ran inside the file, where the file runs the queue of the context.
  expect(isBefore("file behind evaluate() undefined", "the module of node:vm calls import() V")).toBe(true);
  expect(isBefore("behind that call of import() V", "file behind the queue of the context undefined")).toBe(true);
  if (process.env.IS_COMPILED_TEST_RUN) {
    const inTheCall = read.slice(read.indexOf("the module of node:vm calls import() V") + 1, read.indexOf("behind that call of import() V"));
    expect(inTheCall.map(line => line.replace(/ \\S+$/, ""))).toEqual(["onLoad of outside"]);
  }
  expect(read.sort()).toEqual([
    "behind that call of import() V",
    "child behind its await V",
    "child of the vm graph V",
    "file begins undefined",
    "file behind evaluate() undefined",
    "file behind the queue of the context undefined",
    "inner V",
    "onLoad of outside undefined",
    "outside undefined",
    "parent behind the call V",
    "parent of the vm graph V",
    "root over file, outside, second undefined",
    "second undefined",
    "test ends undefined",
    "test inside run() a store before the file",
    "the module of node:vm calls import() V",
  ]);
});
`,
};

test.each(["test", "test --aot"])(
  "bun %s, where the load of a file goes on inside a job of node:vm under a store",
  command => passesIn(filesOfLoadThatGoesOnInsideJobOfVM, command, "./vm.test.mjs", 1),
);

// An import() that is called in the context of a Bun.ModuleGraph keeps no async context: neither the graph nor a store. Where
// the call waits for the text of its module, the factory of a mock below it runs where the call is made again, and reads
// none of the two, as under bun test.
const filesOfCallInContextOfModuleGraph = {
  ...Object.fromEntries(
    ["a", "b"].flatMap(letter => [
      [`${letter}-dep.mjs`, `see("${letter}: the original of dep");\nexport const name = "dep";\n`],
      [`${letter}-uses.mjs`, `import { name } from "./${letter}-dep.mjs";\nsee("${letter}: uses " + name);\n`],
    ]),
  ),
  "graph.test.mjs": `import { expect, mock, test } from "bun:test";
import { AsyncLocalStorage } from "node:async_hooks";
const store = new AsyncLocalStorage();
const graph = new Bun.ModuleGraph();
const read = [];
const where = () => (Bun.ModuleGraph.current === graph ? "in the graph" : "in no graph");
globalThis.see = label => read.push(label + ", store " + store.getStore() + ", " + where());
test("the factory of a mock below an import() that the context of a module graph calls", async () => {
  for (const letter of ["a", "b"])
    mock.module("./" + letter + "-dep.mjs", () => {
      see(letter + ": factory of dep");
      return { name: "the mock of dep" };
    });
  await graph.run(() => {
    see("a: the call");
    return import("./a-uses.mjs");
  });
  await store.run("S", () =>
    graph.run(() => {
      see("b: the call");
      return import("./b-uses.mjs");
    }),
  );
  expect(read).toEqual([
    "a: the call, store undefined, in the graph",
    "a: factory of dep, store undefined, in no graph",
    "a: uses the mock of dep, store undefined, in no graph",
    "b: the call, store S, in the graph",
    "b: factory of dep, store undefined, in no graph",
    "b: uses the mock of dep, store undefined, in no graph",
  ]);
});
`,
};

test.each(["test", "test --aot"])("bun %s, where the context of a module graph calls import()", command =>
  passesIn(filesOfCallInContextOfModuleGraph, command, "./graph.test.mjs", 1),
);

// The same call where it reads no text: its mock takes the original, and the original is loaded. It is made again some jobs
// later, from a reaction of a promise, and here inside a CommonJS file of a required graph that drains the jobs. The steps of
// the required graph in front of that file run the factory of another mock: it reads neither the graph nor the store.
const filesOfCallInContextOfModuleGraphMadeAgainInsideRequire = {
  "package.json": `{ "name": "made-up-held", "type": "module" }
`,
  "mocked.js": `see("mocked.js itself");
export const value = "real";
`,
  "root.js": `import { name as first } from "./first.cjs";
import outside from "@made-up/outside";
import { name as drains } from "./drains.cjs";
see("root");
export const name = "root over " + first + ", " + outside.label + ", " + drains;
`,
  "first.cjs": `see("first");
exports.name = "first";
`,
  "drains.cjs": `see("drains begins");
require("bun:jsc").drainMicrotasks();
see("drains ends");
exports.name = "drains";
`,
  "graph.test.cjs": `const { test, expect, vi } = require("bun:test");
const { AsyncLocalStorage } = require("node:async_hooks");
const store = new AsyncLocalStorage();
const graph = new Bun.ModuleGraph();
const read = [];
const where = () => (Bun.ModuleGraph.current === graph ? "in the graph" : "in no graph");
globalThis.see = label => read.push(label + ", store " + store.getStore() + ", " + where());
vi.doMock("@made-up/outside", () => {
  see("the factory of outside");
  return { default: { label: "outside" } };
});
test("a call in the context of a module graph is made again inside a file of a required graph", async () => {
  vi.doMock("./mocked.js", original => {
    see("the factory of mocked.js");
    return { value: "mocked", takes: typeof original };
  });
  await vi.importActual("./mocked.js");
  const call = store.run("S", () =>
    graph.run(() => {
      see("the call");
      return import("./mocked.js");
    }),
  );
  const root = require("./root.js");
  see("test goes on with " + root.name);
  see("test ends with " + (await call).value);
  expect(read.sort()).toEqual([
    "drains begins, store undefined, in no graph",
    "drains ends, store undefined, in no graph",
    "first, store undefined, in no graph",
    "mocked.js itself, store undefined, in no graph",
    "root, store undefined, in no graph",
    "test ends with mocked, store undefined, in no graph",
    "test goes on with root over first, outside, drains, store undefined, in no graph",
    "the call, store S, in the graph",
    "the factory of mocked.js, store undefined, in no graph",
    "the factory of outside, store undefined, in no graph",
  ]);
});
`,
};

test.each(["test", "test --aot"])(
  "bun %s, where a call in the context of a module graph is made again inside a file of a required graph",
  command => passesIn(filesOfCallInContextOfModuleGraphMadeAgainInsideRequire, command, "./graph.test.cjs", 1),
);

// What follows passes under bun test and does not yet in a compiled run. Each row says why.
function knownWrongAnswerOfCompiledRun(where: string, files: Record<string, string>, testFile: string) {
  test(`bun test, ${where}`, () => passesIn(files, "test", testFile, 1));
  test.todo(`bun test --aot, ${where}`, () => passesIn(files, "test --aot", testFile, 1));
}

// A module of a load without a store imports a module that has run,
// enters a store, and lays the mock of a module below it anew. The call is made again in the same turn, in a job of the
// loader, and the new factory runs inside it. The compiled run prints "the second factory undefined".
const filesOfMockLaidAnewBehindEnterWith = {
  "mocked.mjs": `export const value = "real";
`,
  "uses-mock.mjs": `import { value } from "./mocked.mjs";
export const early = value;
`,
  "enters.mjs": `import { mock, vi } from "bun:test";
globalThis.again = import("./uses-mock.mjs");
store.enterWith("T");
vi.doUnmock("./mocked.mjs");
mock.module("./mocked.mjs", () => {
  see("the second factory");
  return { value: "mocked anew" };
});
export {};
`,
  "enters.test.mjs": `import { expect, mock, test } from "bun:test";
import { AsyncLocalStorage } from "node:async_hooks";
globalThis.store = new AsyncLocalStorage();
const read = [];
globalThis.see = label => read.push(label + " " + store.getStore());
test("a module lays a mock anew behind enterWith()", async () => {
  store.run("a store before the calls", () => {});
  mock.module("./mocked.mjs", () => {
    see("the first factory");
    return { value: "mocked" };
  });
  await import("./uses-mock.mjs");
  await import("./enters.mjs");
  expect((await globalThis.again).early).toBe("mocked anew");
  expect(read).toEqual(["the first factory undefined", "the second factory T"]);
});
`,
};
knownWrongAnswerOfCompiledRun(
  "where the factory of a mock runs in a call without a store that is made again in the turn in which a module entered a store",
  filesOfMockLaidAnewBehindEnterWith,
  "./enters.test.mjs",
);

// A call that is made again can wait behind the factory of a mock, and then goes on in a reaction of a promise, which is no
// job of the loader. Where that reaction runs inside a file of a required graph (the file drains the jobs), the step of
// the required graph that is in front of the file reads the store of the call. The compiled run prints
// "outside held" and "uses-mock with mocked undefined".
const filesOfCallThatWaitsBehindFactory = {
  "root.mjs": `import { name as first } from "./first.cjs";
import outside from "./outside.cjs?left-to-run-time";
import { name as drains } from "./drains.cjs";
see("root");
export const name = "root over " + first + ", " + outside.label + ", " + drains;
`,
  "first.cjs": `see("first");
exports.name = "first";
`,
  "outside.cjs": `globalThis.see("outside");
module.exports = { label: "outside" };
`,
  "drains.cjs": `see("drains begins");
globalThis.letFactoryEnd();
require("bun:jsc").drainMicrotasks();
see("drains ends");
exports.name = "drains";
`,
  "mocked.mjs": `export default "real";
`,
  "uses-mock.mjs": `import mocked from "./mocked.mjs";
see("uses-mock with " + mocked);
export {};
`,
  "reaction.test.cjs": `const { test, expect, mock } = require("bun:test");
${storeAndLines}test("a call that is made again waits behind a factory and goes on inside a required graph", async () => {
  const ends = Promise.withResolvers();
  const began = Promise.withResolvers();
  globalThis.letFactoryEnd = () => ends.resolve();
  const uses = store.run("held", () => import("./uses-mock.mjs"));
  mock.module("./mocked.mjs", async () => {
    began.resolve();
    await ends.promise;
    return { default: "mocked" };
  });
  await began.promise;
  const root = require("./root.mjs");
  see("test goes on with " + root.name);
  await uses;
  expect(read.sort()).toEqual([
  "drains begins undefined",
  "drains ends undefined",
  "first undefined",
  "outside undefined",
  "root undefined",
  "test goes on with root over first, outside, drains undefined",
  "uses-mock with mocked held",
  ]);
});
`,
};
knownWrongAnswerOfCompiledRun(
  "where a call that is made again waits behind the factory of a mock and goes on inside a file of a required graph",
  filesOfCallThatWaitsBehindFactory,
  "./reaction.test.cjs",
);

// An import() in the context of a module graph whose mocks do not wait for its text: here a module that require() loads makes
// the call, so the factory of the mock runs inside the call of import() itself, in the context of the caller. Under bun test a
// job of the load runs the factory, and the load keeps nothing. The compiled run prints
// "the factory, store S, in the graph", as that of Bun's main does.
const filesOfCallInContextOfModuleGraphWhoseMocksRunAtOnce = {
  "mocked.mjs": `export const name = "real";
`,
  "uses-mock.mjs": `import { name } from "./mocked.mjs";
see("uses-mock with " + name);
`,
  "calls.mjs": `globalThis.call = store.run("S", () => graph.run(() => import("./uses-mock.mjs")));
export {};
`,
  "graph.test.cjs": `const { test, expect, mock } = require("bun:test");
const { AsyncLocalStorage } = require("node:async_hooks");
globalThis.store = new AsyncLocalStorage();
globalThis.graph = new Bun.ModuleGraph();
const read = [];
const where = () => (Bun.ModuleGraph.current === graph ? "in the graph" : "in no graph");
globalThis.see = label => read.push(label + ", store " + store.getStore() + ", " + where());
test("the factory of a mock below an import() that a required module calls in the context of a module graph", async () => {
  mock.module("./mocked.mjs", () => {
    see("the factory");
    return { name: "the mock" };
  });
  require("./calls.mjs");
  await globalThis.call;
  expect(read).toEqual([
    "the factory, store undefined, in no graph",
    "uses-mock with the mock, store undefined, in no graph",
  ]);
});
`,
};
knownWrongAnswerOfCompiledRun(
  "where the factory of a mock runs inside a call of import() in the context of a module graph",
  filesOfCallInContextOfModuleGraphWhoseMocksRunAtOnce,
  "./graph.test.cjs",
);

// There a test file is a module of a Bun.ModuleGraph, and a load that begins in the context of a graph keeps no store.
test.todo("bun test --isolate=modules", () => passes("test --isolate=modules"));
