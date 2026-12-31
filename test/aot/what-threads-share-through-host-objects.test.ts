// Ways from one thread to another through host objects. harness/sharing.ts says how the programs are checked.
import { expect } from "bun:test";
import {
  analyze,
  analyzeAsIs,
  expectAsListed,
  inBothModes,
  isExact,
  lose,
  nothingAdded,
  passed,
  withLog,
  type HeadsAndBodies,
} from "./harness/sharing";
import { test } from "./supported";

inBothModes("the library on a thread", flags => {
  const wide: HeadsAndBodies = {
    "a function that the library takes for an object": [
      `import { ServerResponse } from "node:http"; const socket = () => {};
      new Thread(() => { try { new ServerResponse({}).assignSocket(socket); } catch {} }).join();
      socket._httpMessage.on("note", note);`,
      `socket._httpMessage.emit("note");`,
    ],
    "the list of arguments": [`process.argv[0] = log;`, `process.argv[0].push(1); // shared`],
    "a listener on the process as an untracked value": [
      `${lose} lose(process).on("unhandledRejection", note);`,
      `Promise.reject(1); await Bun.sleep(1);`,
    ],
    "a listener of standard output": [`process.stdout.on("note", note);`, `process.stdout.emit("note");`],
    "the agent of a request": [
      `import http from "node:http";
      const agent = () => http.get({ socketPath: "none" }).on("error", () => {}).agent;
      agent().on("note", note);`,
      `agent().emit("note");`,
    ],
    "an asynchronous hook": [
      `import { createHook } from "node:async_hooks"; createHook({ init: note }).enable();`,
      `process.nextTick(() => {});`,
    ],
    "the store that a thread starts with": [
      `import { AsyncLocalStorage } from "node:async_hooks"; const storage = new AsyncLocalStorage(); storage.enterWith(log);`,
      `storage.getStore().push(1); // shared`,
    ],
    "an emitter that a thread makes for all": [
      `let common;`,
      `(common ??= new EventEmitter()).on("note", () =>
        note(own.push(1))).emit("note"); // shared`,
    ],
    "an object of the main thread that a thread emits": [
      ``,
      `new EventEmitter().on("note", list =>
        list.push(1)).emit("note", log); // shared`,
    ],
    "an object that a thread emits and then publishes": [
      ``,
      `const mine = new EventEmitter().on("note", list =>
        list.push(1)); // shared
      log.push(own); mine.emit("note", own);`,
    ],
    "what an object of the host hands to every thread": [
      `const controller = new AbortController(); controller.signal.addEventListener("abort", () => {}); controller.abort(log);`,
      `controller.signal.reason.push(1); // shared`,
    ],
    "the parameters of a URL": [
      `const url = new URL("http://a/");`,
      `note(url.searchParams.append("a", "b")); // shared`,
    ],
    "a function that is an emitter": [
      `function bus() {} Object.setPrototypeOf(bus, EventEmitter.prototype);`,
      `note(); bus.on("note", () =>
        own.push(1)).emit("note"); // shared`,
    ],
    "a function that a listener changes": [
      `function table() {} table.size = 1;`,
      `note(); new EventEmitter().on("note", it => delete it.size).emit("note", table);
      own.push(table.size); // shared`,
    ],
    "an error that the library throws back": [
      ``,
      `note(); const error = new Error();
      setImmediate(() =>
        error.count = 1); // shared
      if (own.length) new EventEmitter().emit("error", error);`,
    ],
    "what a traced function returns": [
      `import { tracingChannel } from "node:diagnostics_channel";
      const state = { done: false }, same = tracingChannel("a").traceSync(() => state);
      setImmediate(() =>
        state.done = true); // shared`,
      `note(); while (!same.done);`,
    ],
    "the agent in a copy of a request": [
      `import http from "node:http";
      const agent = () => ({ ...http.get({ socketPath: "none" }).on("error", () => {}) }).agent;
      agent().on("note", note);`,
      `agent().emit("note");`,
    ],
    "the options that a custom inspect function finds": [
      `import { inspect } from "node:util";
      Bun.inspect({ [Symbol.for("nodejs.util.inspect.custom")]: (depth, options, it) => void (it.defaultOptions.sorted = note) });`,
      `inspect({ a: 1, b: 2 });`,
    ],
    "another list of arguments": [`process.argv = [log];`, `Bun.argv[0].push(1); // shared`],
    "the reason that the main thread gives to a promise of another": [
      `const rejecters = [];
      process.on("unhandledRejection", reason =>
        note(reason.list.push(1))); // shared
      const timer = setInterval(() => {
        if (!rejecters.length) return;
        const list = [];
        rejecters[0]({ list });
        clearInterval(timer);
        list.push(2); // shared
      }, 1);`,
      `rejecters.push(Promise.withResolvers().reject); while (!log.length) await Bun.sleep(1);`,
    ],
  };
  for (const [way, left, use] of [
    ["a call", `controller`, `abort()`],
    ["a generator", `(function* () { controller.abort(); })()`, `next()`],
    [
      "a promise",
      `(it => (Array.fromAsync([it.promise], () => controller.abort()), it))(Promise.withResolvers())`,
      `resolve()`,
    ],
    ["a proxy", `new Proxy({}, { get() { controller.abort(); } })`, `name`],
  ]) {
    wide[`a listener that a joined thread has left behind, and ${way}`] = [
      `const { list, left } = new Thread(() => {
        const list = [], controller = new AbortController();
        controller.signal.addEventListener("abort", () =>
          list.push(1)); // shared
        return { list, left: ${left} };
      }).join();
      left.${use};
      list.push(2); // shared`,
      `note();`,
    ];
  }
  test.each(Object.keys(wide))("shares what goes through %s", async name => {
    expect(await analyze(withLog(wide[name]), ...flags)).toMatchObject({ missed: [], run: passed });
  });
});

const disposes = (method: string) => `(async function* () {})()[Symbol.asyncDispose].call({ ${method} })`;
test.concurrent.each([
  ["its argument throws", `Bun.resolve({ toString() { throw map; } }, ".")`],
  ["its receiver throws", disposes(`return() { throw map; }`)],
  ["its receiver rejects with", disposes(`async return() { throw map; }`)],
  ["a thenable of its receiver rejects with", disposes(`return: () => ({ then: (_, reject) => reject(map) })`)],
])("the promise of a built-in is rejected with what %s", async (_, call) => {
  const result = await analyze(`const map = new Map();
    const same = await ${call}.catch(error => error);
    const thread = new Thread(() => void same.set(1, 1)); // shared
    map.set(0, 0); // shared
    thread.join();
    console.log(map.size === 2);`);
  expect(result).toMatchObject({ missed: [], run: passed });
});

test.concurrent.each([
  ["what is stored on a built-in", `{ math: Object.assign(Math, { failure: new Failure() }) }`],
  ["what a built-in inherits", `{ intl: Object.setPrototypeOf(Intl, { [Symbol()]: new Failure() }) }`],
  [
    "what it inherits from a built-in",
    `(new CustomEvent("", { detail: Math }).detail.failure = new Failure(), { a: { __proto__: Math } })`,
  ],
  ["what it inherits", `{ __proto__: { failure: new Failure() } }`],
  [
    "what the props of an element inherit",
    `{ $$typeof: Symbol.for("react.element"), type: "a", props: new (class extends Error { a = 1; static { this.prototype.children = [new Failure()]; } })() }`,
  ],
  [
    "the iterator of a WeakMap with a size",
    `new (class extends WeakMap { get size() { return 1; } *[Symbol.iterator]() { note(); } })()`,
  ],
  [
    "what toJSON() of a Date returns",
    `{ date: new (class extends Date { toJSON() { return { a: { toJSON: note } }; } })() }`,
  ],
  ["the length of an arguments object", `(function () { arguments.length = { valueOf: note }; return arguments; })(1)`],
])("a thread that prints an unhandled reason reads %s", async (_, reason) => {
  const result = await analyze(`const list = [];
    const note = () => (console.log("noted"), list.push(1), 1); // shared
    class Failure extends Error { get message() { return "at " + note(); } }
    const reason = ${reason};
    const thread = new Thread(() => void Promise.reject(reason));
    list.push(0); // shared
    thread.join();`);
  expect(result).toMatchObject({ missed: [], run: { stdout: expect.stringContaining("noted"), exitCode: 1 } });
});

test.concurrent("a thread that may print an instance does not read the statics of its class", async () => {
  const program = `class Job { static cache = new Map(); run() {} }
    const thread = new Thread(() => { if (Date.now() < 0) throw new Error("failed", { cause: new Job() }); });
    Job.cache.set(0, 0);
    thread.join();
    console.log(Job.cache.size === 1);`;
  await expectAsListed("the statics of a printed instance", program);
});

test.concurrent.each([
  "Bun.$",
  "[Bun][0].$",
  "Bun.sql",
  "Bun.SQL",
  "console.Console",
  "process.allowedNodeEnvironmentFlags",
  "process.finalization",
])("a thread that may be the first to read %s runs the library", async member => {
  const program = `const read = () => typeof ${member};
    console.log(new Thread(read).join() !== "undefined");`;
  expect(await analyzeAsIs(program, nothingAdded)).toMatchObject({
    untracked: expect.arrayContaining([expect.stringContaining("may run untracked code")]),
    run: passed,
  });
});

test.concurrent("the shell on the main thread shares nothing with a thread", async () => {
  const program = `const thread = new Thread(() => [1, 2].length);
    const text = await Bun.$\`echo a\`.text();
    console.log(text.length === thread.join());`;
  expect(await analyze(program)).toMatchObject(isExact);
});
