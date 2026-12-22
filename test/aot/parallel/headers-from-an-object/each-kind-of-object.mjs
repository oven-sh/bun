// Headers, Response, Response.json(), Request and URLSearchParams take an object for a list of pairs. What they read of it, and in which order, is as without compilation.
const notes = [];

function list(headers) {
  return JSON.stringify([...headers]);
}

function attempt(label, make) {
  let answer;
  try {
    answer = list(make());
  } catch (error) {
    answer = `${error.name}: ${error.message}`;
  }
  console.log(label, answer, notes.splice(0).join(" "));
}

const roads = {
  Headers: init => new Headers(init),
  Response: init => new Response("body", { status: 201, headers: init }).headers,
  "Response.json": init => Response.json({ a: 1 }, { headers: init }).headers,
  URLSearchParams: init => new URLSearchParams(init),
  Request: init => new Request("http://localhost/", { headers: init }).headers,
};

function noting(name, text) {
  return {
    toString() {
      notes.push(name);
      return text;
    },
  };
}

class Plain {
  constructor(value) {
    this["x-of-class"] = value;
  }
}

class WithIterator {
  constructor() {
    this["x-unread"] = "v";
  }
  *[Symbol.iterator]() {
    yield ["x-from-iterator", "i"];
  }
}

const kinds = {
  one: () => ({ "Content-Type": "text/plain" }),
  several: () => ({ "x-b": "2", "Content-Type": "text/html", "x-a": "1", "Cache-Control": "no-store" }),
  none: () => ({}),
  "empty value": () => ({ "x-a": "" }),
  "spaces around": () => ({ "x-a": "  padded\t" }),
  joined: () => {
    let text = "";
    for (let i = 0; i < 40; i++) text += i;
    return { "x-a": text };
  },
  "two cases": () => ({ "X-A": "1", "x-a": "2", "Content-type": "a/b", "content-Type": "c/d" }),
  cookies: () => ({ "Set-Cookie": "a=1", "set-cookie": "b=2" }),
  "bad name": () => ({ "x-a": "1", "bad name": "2" }),
  "empty name": () => ({ "": "1" }),
  "wide name": () => ({ "x-Ā": "1" }),
  "Latin-1 name": () => ({ "x-é": "1" }),
  "bad value": () => ({ "x-a": "1\n2" }),
  "wide value": () => ({ "x-a": "Ā" }),
  "Latin-1 value": () => ({ "x-a": "é" }),
  number: () => ({ "x-a": 1, "x-b": "2", "x-c": -0.5 }),
  "other primitives": () => ({ "x-a": null, "x-b": undefined, "x-c": true, "x-d": 12n }),
  "symbol value": () => ({ "x-a": "1", "x-b": Symbol("s") }),
  objects: () => ({ "x-a": noting("a", "1"), "x-b": "2", "x-c": noting("c", "3") }),
  "object before bad name": () => ({
    "x-a": noting("a", "1"),
    "bad name": noting("bad", "2"),
    "x-c": noting("c", "3"),
  }),
  "bad value before object": () => ({ "x-a": "Ā", "x-b": noting("b", "1") }),
  "toString adds one": () => {
    const init = { "x-a": { toString: () => ((init["x-late"] = "l"), "1") }, "x-b": "2" };
    return init;
  },
  "toString removes one": () => {
    const init = { "x-a": { toString: () => (delete init["x-b"], "1") }, "x-b": "2", "x-c": "3" };
    return init;
  },
  getter: () => ({
    "x-a": "1",
    get "x-b"() {
      notes.push("get b");
      return "2";
    },
    "x-c": "3",
  }),
  "getter defined later": () => {
    const init = { "x-a": "1", "x-b": "2" };
    Object.defineProperty(init, "x-a", { get: () => (notes.push("get a"), "g"), enumerable: true });
    return init;
  },
  hidden: () => Object.defineProperty({ "x-a": "1", "x-b": "2" }, "x-a", { enumerable: false }),
  "hidden bad name": () => Object.defineProperty({ "x-a": "1" }, "bad name", { value: "2", enumerable: false }),
  "symbol key": () => ({ "x-a": "1", [Symbol("key")]: "2" }),
  "hidden symbol key": () => Object.defineProperty({ "x-a": "1" }, Symbol("key"), { value: "2" }),
  "own iterator": () => ({
    "x-unread": "1",
    *[Symbol.iterator]() {
      yield ["x-a", "2"];
    },
  }),
  "iterator that cannot be called": () => ({ "x-a": "1", [Symbol.iterator]: 1 }),
  "iterator undefined": () => ({ "x-a": "1", [Symbol.iterator]: undefined }),
  "computed key": () => ({ ["x-" + notes.length]: "1", "x-b": "2" }),
  elements: () => ({ 7: "seven", "x-a": "1", 3: "three" }),
  added: () => {
    const init = { "x-b": "1" };
    init["x-a"] = "2";
    init["x-" + "c"] = "3";
    return init;
  },
  "removed and added": () => {
    const init = { "x-a": "1", "x-b": "2", "x-c": "3" };
    delete init["x-a"];
    init["x-a"] = "4";
    return init;
  },
  frozen: () => Object.freeze({ "x-a": "1", "x-b": "2" }),
  "spread over": () => ({ "x-a": "1", ...{ "X-A": "2", "x-b": "3" } }),
  many: () => Object.fromEntries(Array.from({ length: 40 }, (_, i) => ["x-" + i, "v" + i])),
  seventeen: () => ({
    a: "1",
    b: "2",
    c: "3",
    d: "4",
    e: "5",
    f: "6",
    g: "7",
    h: "8",
    i: "9",
    j: "10",
    k: "11",
    l: "12",
    m: "13",
    n: "14",
    o: "15",
    p: "16",
    q: "17",
  }),
  "class instance": () => new Plain("1"),
  "class with an iterator": () => new WithIterator(),
  "null prototype": () => ({ __proto__: null, "x-a": "1" }),
  "prototype with a header": () => ({ __proto__: { "x-inherited": "1" }, "x-a": "2" }),
  "prototype with an iterator": () => ({ __proto__: new WithIterator(), "x-a": "2" }),
  "prototype replaced": () => Object.setPrototypeOf({ "x-a": "2" }, new WithIterator()),
  proxy: () =>
    new Proxy(
      { "x-a": "1" },
      {
        ownKeys: target => (notes.push("ownKeys"), Reflect.ownKeys(target)),
        get: (target, key) => (notes.push("get " + String(key)), target[key]),
      },
    ),
};

for (const [road, make] of Object.entries(roads)) {
  for (const [kind, init] of Object.entries(kinds)) attempt(`${road}, ${kind}:`, () => make(init()));
}

// Built-in objects are read-only in a compiled executable, so the iterator may be refused. If it is there, it is asked.
function readsIterator() {
  return Object.values(roads).map(make => new Map([...make({ "x-a": "1" })]).has("x-from-prototype"));
}

for (let i = 0; i < 50; i++) readsIterator();
console.log(readsIterator().join());
try {
  Object.defineProperty(Object.prototype, Symbol.iterator, {
    configurable: true,
    value: function* () {
      yield ["x-from-prototype", "p"];
    },
  });
} catch {}
const isThere = Symbol.iterator in {};
console.log(readsIterator().every(reads => reads === isThere));
if (isThere) delete Object.prototype[Symbol.iterator];
console.log(readsIterator().join());
