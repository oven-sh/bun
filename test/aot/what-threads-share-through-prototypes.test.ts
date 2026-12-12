// Ways from one thread to another through prototypes. harness/sharing.ts says how the programs are checked.
import { expect } from "bun:test";
import { analyze, inBothModes, lose, passed, withLog, type HeadsAndBodies } from "./harness/sharing";
import { describe, test } from "./supported";

inBothModes("the library on a thread", flags => {
  const wide: HeadsAndBodies = {
    "the prototype of an instance": [
      `Object.getPrototypeOf(new EventEmitter()).eventNames = note;`,
      `new EventEmitter().eventNames();`,
    ],
    "a method that is called on a prototype": [
      `Object.getPrototypeOf(new EventEmitter()).on("note", note);`,
      `Object.getPrototypeOf(new EventEmitter()).emit("note");`,
    ],
    "a method that is called on what a computed name finds": [
      `const name = "__PROTO__".toLowerCase(); new EventEmitter()[name].on("note", note);`,
      `new EventEmitter()[name].emit("note");`,
    ],
    "an element that is pushed on a prototype of the program": [
      `${lose} class List extends Array {} lose(new List()).__proto__.push(log);`,
      `new List()[0].push(1); // shared`,
    ],
    "an object that a getter leaves on a prototype": [
      `import { ServerResponse } from "node:http"; ServerResponse.prototype.socket.on("note", note);`,
      `ServerResponse.prototype.socket.emit("note");`,
    ],
    "an object that a getter leaves on the prototype of an instance": [
      `import { ServerResponse } from "node:http"; new ServerResponse({}).__proto__.socket.on("note", note);`,
      `new ServerResponse({}).__proto__.socket.emit("note");`,
    ],
    "a list that a class of the library has": [
      `import { PerformanceObserver } from "node:perf_hooks"; const list = PerformanceObserver.supportedEntryTypes; list.push(note);`,
      `list.at(-1)();`,
    ],
    "a property of a method": [`new EventEmitter().on.kept = log;`, `new EventEmitter().on.kept.push(1); // shared`],
    "a property that threads give to a method": [
      ``,
      `note(); new EventEmitter().on.kept ??= own;
      own.push(1); // shared`,
    ],
    "a method that is added to a built-in": [`Array.prototype.note = note;`, `new EventEmitter().eventNames().note();`],
    "the prototype of the environment": [
      `Object.setPrototypeOf(process.env, { kept: log });`,
      `process.env.kept.push(1); // shared`,
    ],
    "a method that is borrowed for standard output": [
      `Reflect.apply(EventEmitter.prototype.on, process.stdout, ["note", note]);`,
      `process.stdout.emit("note");`,
    ],
    "a function that a listener asks for its prototype": [
      `function work() {} work.limit = 1;`,
      `note(); new EventEmitter().on("note", it =>
        it.prototype // shared
      ).emit("note", work);
      own.push(work.limit); // shared`,
    ],
    "a flag on a prototype": [
      `setImmediate(() => (EventEmitter.prototype.stop = true));`,
      `note(); const mine = new EventEmitter();
      while (!mine.stop); // shared`,
    ],
    "a primitive on a method": [
      `setImmediate(() =>
        new EventEmitter().on.count); // shared`,
      `note(); const { on } = new EventEmitter(); on.count = 1; delete on.count;`,
    ],
  };
  test.each(Object.keys(wide))("shares what goes through %s", async name => {
    expect(await analyze(withLog(wide[name]), ...flags)).toMatchObject({ missed: [], run: passed });
  });
});

describe.concurrent("a name that the program adds to a locked built-in", () => {
  const onTwoThreads = (head: string, body: string) => `${lose}
    const log = [];
    const note = () => log.push(1); // shared
    ${head}
    for (const thread of [0, 1].map(() => new Thread(() => {
      ${body}
    }))) thread.join();
    console.log(log.length > 0);`;
  const defines = (holder: string, name: string, descriptor: string) =>
    `Object.defineProperty(${holder}, "${name}", { ${descriptor}, configurable: true });`;

  test("shares nothing by itself", async () => {
    const program = `${defines("Function.prototype", "once", "value() { return this; }")}
      const own = [];
      const thread = new Thread(() => [].push(1));
      (() => own.push(1)).once()();
      console.log(thread.join() === own.length);`;
    expect(await analyze(program)).toEqual({ missed: [], needless: [], untracked: [], run: passed });
  });

  test.each([
    [
      "a method under a name that the host has too",
      defines("Function.prototype", "once", "value: note"),
      `(() => {}).once();`,
    ],
    ["a method under a name of its own", `Array.prototype.madeUp = note;`, `[].madeUp();`],
    ["a method of a primitive", `String.prototype.once = note;`, `"a".once();`],
    ["a method of a built-in function", `Function.prototype.once = note;`, `Math.abs.once();`],
    ["a static function", `Promise.once = note;`, `Promise.once();`],
    ["a getter", defines("Array.prototype", "once", "get: note"), `[].once;`],
    ["a setter", defines("Array.prototype", "once", "set: note"), `[].once = 1;`],
    ["a computed key", `Array.prototype.once = note;`, `[]["onc" + String.fromCharCode(101)]();`],
    ["an enumeration", `Array.prototype.once = note;`, `for (const key in []) [][key]();`],
    ["an option that the engine reads", defines("Array.prototype", "cause", "get: note"), `new Error("", []);`],
    [
      "a store to the holder as an untracked value",
      `Array.prototype.once = 1; lose(Array.prototype).once = note;`,
      `[].once();`,
    ],
    ["a store by a thread", ``, `(Array.prototype.once ??= []).push(note()); // shared`],
  ])("is followed through %s", async (_, head, body) => {
    expect(await analyze(onTwoThreads(head, body))).toMatchObject({ missed: [], run: passed });
  });
});
