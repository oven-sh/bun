// The shortcuts for emitters, ticks, setters and instanceof only apply to what has been looked up before. So each case is repeated.

import { AsyncLocalStorage } from "node:async_hooks";
import EventEmitter from "node:events";
import net from "node:net";
import { Duplex, PassThrough, Readable, Stream, Writable } from "node:stream";

async function repeat(name, run) {
  const results = new Set();
  for (let n = 0; n < 40; n++) {
    const log = [];
    try {
      log.push(await run(log));
    } catch (error) {
      log.push(error.code ?? error.name);
    }
    results.add(JSON.stringify(log));
  }
  console.log(name, ...results);
}
const fail = () => {
  throw new RangeError();
};
const LISTS = [[], [1], [1, 2], [1, 2, 3], [1, 2, 3, 4], [1, 2, 3, 4, 5], [undefined]];

for (const make of [() => new EventEmitter(), () => new Writable(), () => Object.create(EventEmitter.prototype)])
  for (const type of ["close", "other", "error", "length", "0", 0, Symbol.iterator, Symbol(), undefined]) {
    const each = (name, run) => repeat(name, log => run(make(), log));
    await each("arguments", (e, log) => {
      function listener(...args) {
        log.push(this === e && args.length + args.join(""));
      }
      for (let count = 0; count < 3; count++) (e.on(type, listener), LISTS.forEach(args => e.emit(type, ...args)));
      for (let count = 0; count < 4; count++) log.push(e.off(type, listener).listenerCount(type), e._eventsCount);
      return [Reflect.ownKeys(e._events).length, e.emit(type, new SyntaxError())];
    });
    await each("changes", (e, log) => {
      const [a, b] = [() => (log.push("a"), e.off(type, b)), () => (log.push("b"), e.once(type, () => log.push("c")))];
      e.on(type, b)
        .prependListener(type, a)
        .prependOnceListener(type, () => log.push(e.listenerCount(type, a)));
      return [e.emit(type), e.emit(type), e.emit(type), e.once(type, fail).off(type, fail).listenerCount(type)];
    });
    await each("throws", e => e.on(type, fail).emit(type));
    await each("throws first", (e, log) =>
      e
        .on(type, fail)
        .on(type, () => log.push("late"))
        .emit(type),
    );
    await each("no listener", e => e.on(type, 1));
    await each("none to remove", e => e.off(type));
    await each("watched", (e, log) => {
      e.on("removeListener", () => log.push("removed")).on("newListener", () => log.push("added"));
      return e.on(type, fail).off(type, fail)._eventsCount;
    });
    await each("frozen", e => (e.on("x", fail), Object.freeze(e._events), e.on(type, fail)._eventsCount));
    await each("accessor", (e, log) => {
      Object.defineProperty(e.on("x", fail)._events, type, { get: () => () => log.push("called") });
      return [e.emit(type), e.listenerCount(type)];
    });
  }

const storage = new AsyncLocalStorage();
await repeat("ticks", log => {
  function tick(...args) {
    log.push([this, args, storage.getStore()]);
  }
  for (const args of LISTS)
    (storage.run(args.length, process.nextTick, tick, ...args), process.nextTick(tick, ...args));
  process.nextTick(log.push.bind(log), "bound");
  return new Promise(resolve => process.nextTick(resolve, "last"));
});
await repeat("no tick", () => process.nextTick());
await repeat("tick that throws", log => {
  process.once("uncaughtException", error => log.push(error.name));
  process.nextTick(fail);
  return new Promise(setImmediate);
});

class Parent {
  set x(value) {
    this.seen = value ? arguments.length : fail();
  }
  get y() {
    return 1;
  }
}
await repeat("setters", log => {
  const o = new Parent();
  log.push(
    o.x,
    (o.x = 2),
    o.seen,
    o.y,
    o.__lookupGetter__("x"),
    o.__lookupGetter__("y").name,
    o.__lookupGetter__("seen"),
  );
  o.x = 0;
});
await repeat("no setter", () => new Parent().y++);
const key = Symbol();
await repeat("own symbols", () =>
  [{}, { [key]: 1 }, { __proto__: { [key]: 1 } }, new Proxy({ [key]: 1 }, {})].map(o => Object.hasOwn(o, key)),
);

class Echo {
  static [Symbol.hasInstance](o) {
    return o.fails ? fail() : o.answer;
  }
}
await repeat("own test", log => {
  for (const answer of [undefined, null, 0, NaN, "", false, 0n, 1, "a", {}, true]) log.push({ answer } instanceof Echo);
  return { fails: true } instanceof Echo;
});
const Bound = Object.assign(Parent.bind(), { prototype: {} });
const classes = [Stream, Readable, Writable, Duplex, net.Socket, EventEmitter, Parent, Bound, Object];
const values = [
  new Readable(),
  new PassThrough(),
  new net.Socket(),
  new EventEmitter(),
  new Parent(),
  Duplex.prototype,
];
values.push(...values.map(o => new Proxy(o, {})), Object.setPrototypeOf([], Duplex.prototype), Object.create(null));
values.push(Object.create(new Proxy(new Readable(), {})), fail, "a", 1, null, key);
for (const C of classes)
  await repeat(C.name, () =>
    values.map(o => 2 * (o instanceof C) + Function.prototype[Symbol.hasInstance].call(C, o)).join(""),
  );

// The compiler takes the symbols of the library for constants. A program can still list and use them.
await repeat("symbols", () => {
  const socket = new net.Socket();
  const state = socket._readableState;
  const flags = Object.getOwnPropertySymbols(state).find(key => key.description === "kState");
  state[flags] |= 1;
  const own = Object.getOwnPropertySymbols(socket);
  return [socket.readableObjectMode, flags in socket._writableState, own.map(String), own.map(Symbol.keyFor)];
});

await repeat("frames", log =>
  new EventEmitter().on("x", () => void log.push(/at emit \(node:events/.test(new Error().stack))).emit("x"),
);
for (const [usual, own] of [[10], [2], [0], [1, 3], [1, 0], [10, 1.5]])
  await repeat("limits", log => {
    process.removeAllListeners("warning");
    EventEmitter.defaultMaxListeners = usual;
    const e = own === undefined ? new EventEmitter() : new EventEmitter().setMaxListeners(own);
    for (let n = 0; n < 12; n++) log.push(+!!e.on("x", fail)._events.x.warned);
    for (let n = 0; n < 11; n++) log.push(+!!e.off("x", fail)._events.x.warned);
  });
await repeat("frames of several", log => {
  const listener = () => void log.push(new Error().stack.match(/at emit \(node:events/g)?.length);
  return new EventEmitter().on("x", listener).on("x", listener).emit("x");
});
for (const change of [list => (list[1] = 5), list => delete list[1], list => (list[1] = fail)])
  await repeat("a list changes", () => {
    const e = new EventEmitter().on("x", () => change(e._events.x));
    return e.on("x", () => {}).emit("x");
  });
for (const types of [["x"], ["x", "y"], ["y", "x"], [..."abcdefghijklmnopqrstuvwxyz"]])
  await repeat("a type goes", () => {
    const e = new EventEmitter();
    for (const type of types) e.on(type, fail);
    const before = e._events;
    e.off("x", fail);
    return [e._events === before, Object.keys(before), Object.keys(e._events), e._eventsCount, e.emit("x")];
  });
