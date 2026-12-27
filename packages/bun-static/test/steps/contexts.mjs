// The context that a `for await` or a `yield*` goes on in after a step.

import { AsyncLocalStorage } from "node:async_hooks";

const storage = new AsyncLocalStorage();
const seen = [];
const note = () => seen.push(storage.getStore());
async function* entering() {
  try {
    for (const store of ["first", "second"]) (await 0, storage.enterWith(store), yield, note());
  } catch {
    for (const store of ["caught", "later"]) (await 0, storage.enterWith(store), yield, note());
  } finally {
    (await 0, storage.enterWith("last"));
  }
}
const { next } = entering.prototype;
function traced() {
  return storage.run("wrapper", () => next.call(this));
}
const inheriting = members =>
  Object.setPrototypeOf(entering(), { __proto__: entering.prototype.__proto__, ...members });
const watched = target => new Proxy(target, new Proxy({}, { get: (_, trap) => void seen.push(trap) }));
const sources = {
  entering,
  *rejecting() {
    try {
      (yield, yield Promise.reject());
    } finally {
      storage.enterWith("closed");
    }
  },
  iterable: () => ({ [Symbol.asyncIterator]: entering }),
  tagged: () => Object.assign(entering(), { tag: 1 }),
  ownNext: () => Object.assign(entering(), { next: traced }),
  inheritedNext: () => inheriting({ next: traced }),
  inheritedIterator: () => inheriting({ [Symbol.asyncIterator]: entering }),
  proxy: () => watched({ [Symbol.iterator]: sources.rejecting }),
  heirOfProxy: () => Object.create(sources.proxy()),
  proxyAsIterator: () => ({ [Symbol.asyncIterator]: () => watched({ next: () => ({ done: true }) }) }),
};
const evaluate = text => new Function("note", `return ${text}` + " ".repeat(process.argv.length))(note);
async function* relay(source) {
  try {
    yield* source;
  } finally {
    note();
  }
}
const relays = {
  none: source => source,
  relay,
  twice: source => relay(relay(source)),
  evaluated: evaluate("async function* (source) { try { yield* source; } finally { note(); } }"),
};
const consumers = {
  async all(source) {
    for await (const _ of source) note();
  },
  evaluated: evaluate("async source => { for await (const _ of source) note(); }"),
  collected: source => Array.fromAsync(relay(source), note),
  async first(source) {
    for await (const _ of source) return note();
  },
  async throwing(source) {
    (await source.next(), await source.throw(), await consumers.all(source));
  },
};
setTimeout(async () => {
  for (const source in sources)
    for (const through in relays)
      for (const consumer in consumers) {
        await storage.run("outer", () => consumers[consumer](relays[through](sources[source]()))).catch(note);
        console.log(source, through, consumer, seen.splice(0).join());
      }
});
