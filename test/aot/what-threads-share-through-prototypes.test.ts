// Ways from one thread to another through prototypes. harness/sharing.ts says how the programs are checked.
import { expect } from "bun:test";
import { analyze, inBothModes, lose, passed, withLog, type HeadsAndBodies } from "./harness/sharing";
import { test } from "./supported";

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
