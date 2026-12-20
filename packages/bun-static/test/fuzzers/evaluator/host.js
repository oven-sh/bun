// Runs the cases in a file of JSON, and prints a line for each.

import { readFileSync, writeSync } from "node:fs";

let [trace, fuel, isQuiet] = ["", 0, false];
const [proxies, postponed] = [new WeakSet(), []];
const KEYS = ["a", "b", "m", "value", "next", "get", "async", "static", "if", 0, 1];

function show(x, depth) {
  if (typeof x === "string")
    return JSON.stringify(/Error\b/.test(x) && !process.env.MESSAGES ? "an error" : x.slice(0, 200));
  if (typeof x === "bigint") return `${BigInt.asIntN(64, x)}n`;
  if (Object(x) !== x) return Object.is(x, -0) ? "-0" : String(x);
  if (x === globalThis || proxies.has(x)) return x === globalThis ? "global" : "proxy";
  if (Error.isError(x)) return process.env.MESSAGES ? JSON.stringify(x.message) : x.constructor.name;
  if (depth > 1) return typeof x;
  const keys = Reflect.ownKeys(x).filter(key => key !== "callee" && key !== Symbol.iterator);
  if (typeof x === "function") keys.sort();
  const members = keys.slice(0, 20).map(key => {
    const d = Object.getOwnPropertyDescriptor(x, key);
    return `${String(key)}/${+d.enumerable}${+d.configurable}${+d.writable}:${show(d.get ?? d.set ?? d.value, depth + 1)}`;
  });
  return `${Array.isArray(x) ? "array" : typeof x}{${members}}`;
}
function note(text, x) {
  if (!isQuiet && trace.length < 20000) trace += `${text} `;
  return x;
}
function noteAll(...values) {
  isQuiet = true;
  const text = values.map(x => show(x, 0)).join();
  isQuiet = false;
  return note(text, values[0]);
}
function attempt(f) {
  try {
    settle(noteAll(f()));
  } catch (error) {
    noteAll("threw", error);
  }
}
function settle(x) {
  if (x && Object.getPrototypeOf(x) === Promise.prototype)
    x.then(
      value => void noteAll("fulfilled", value),
      error => void noteAll("rejected", error),
    );
}
/** `fault` is 1 if a step throws, 2 if closing does, and 3 if it cannot be closed. */
function iterator(count, fault, wrap) {
  const next = (...sent) => {
    noteAll("next", ...sent);
    if (fault === 1 && count === 1) throw "step";
    return wrap({ value: count, done: !(count-- > 0 && count < 10) });
  };
  const close = (...sent) => {
    noteAll("close", ...sent);
    if (fault === 2) throw "close";
    return wrap({ value: "closed", done: true });
  };
  return fault === 3 ? { next } : { next, return: close, throw: fault ? undefined : next };
}
/** Each case has its own, since it may change them. */
const newTools = () => ({
  log: (...values) => noteAll(...values),
  goesOn: () => (fuel -= 5) > 0,
  tick() {
    if (fuel-- < 0) throw "tired";
    return true;
  },
  record: () => ({
    a: 1,
    b: { a: 2 },
    m(...values) {
      return noteAll(this, ...values);
    },
  }),
  converted: x => ({ valueOf: () => note("valueOf", x), toString: () => note("toString", x) }),
  watched() {
    const traps = {};
    for (const name of ["get", "set", "deleteProperty"])
      traps[name] = (o, key, ...rest) => (
        key === "then" || key === Symbol.unscopables || note(`${name} ${show(key)}`),
        Reflect[name](o, key, ...rest)
      );
    const proxy = new Proxy({ a: 1, b: 2 }, traps);
    return (proxies.add(proxy), proxy);
  },
  steps: (count, fault) => ({ [Symbol.iterator]: () => iterator(count, fault, step => step) }),
  asyncSteps: (count, fault) => ({ [Symbol.asyncIterator]: () => iterator(count, fault, async step => step) }),
  thenable: x => ({ then: resolve => resolve(note("then", x)) }),
  settle: x => settle(x),
  later: f => void postponed.push(f),
  drive(generator, modes) {
    for (const mode of modes) attempt(() => generator[{ n: "next", r: "return", t: "throw" }[mode]](mode));
  },
  probe(o) {
    for (const key of KEYS)
      if (key in o)
        (attempt(() => (typeof o[key] === "function" ? o[key](1, [2]) : o[key])), attempt(() => (o[key] = 3)));
    return noteAll(o);
  },
  Base: class {
    constructor(...values) {
      noteAll(new.target.name, ...values);
    }
    m(...values) {
      return noteAll(this, ...values);
    }
    get b() {
      return noteAll(this);
    }
    set b(x) {
      noteAll(this, x);
    }
  },
  Returner: class {
    constructor(x) {
      return x;
    }
  },
});
/** The bundler prints a function in its own way. */
function hideText(f) {
  Object.setPrototypeOf(f, { __proto__: Function.prototype, toString: () => "tool" });
}

process.on("unhandledRejection", () => {});
for (const [how, text] of JSON.parse(readFileSync(process.argv[2], "utf8"))) {
  [trace, fuel] = ["", 60];
  const tools = newTools();
  Object.values(tools).forEach(hideText);
  Object.assign(globalThis, tools);
  attempt(() => (how === "eval" ? (0, eval)(text) : how === "call" ? Function(text).call({}) : typeof Function(text)));
  postponed.splice(0).forEach(attempt);
  for (let turn = 0; turn < 12; turn++) await note("|");
  await new Promise(setImmediate);
  for (const key of [...KEYS, ..."cdefxyz", "length", "name", Symbol.iterator])
    if (key in globalThis) delete globalThis[key];
  postponed.length = 0;
  writeSync(1, `${JSON.stringify(trace)}\n`);
}
