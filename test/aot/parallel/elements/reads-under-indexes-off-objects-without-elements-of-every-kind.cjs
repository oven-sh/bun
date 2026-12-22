"use strict";
const hide = v => [v][JSON.parse("0")];
const out = [];
function read(o, keys) {
  const row = [];
  for (let k = 0; k < keys.length; k++) {
    let v;
    try {
      v = o[keys[k]];
    } catch (e) {
      v = "throws " + e.constructor.name;
    }
    row.push(typeof v === "function" ? "function" : String(v));
  }
  return row.join();
}
function sweep(name, o) {
  const keys = hide([0, 1, 2, 7, 300, -1, 2147483647, 4294967294, 4294967295, 1.5, -0]);
  for (let r = 0; r < 3; r++) out.push(name + ":" + read(hide(o), keys));
}
const withElements = JSON.parse('{"0":"zero","2":"two","7":"seven"}');
const withGetter = Object.defineProperty(JSON.parse("{}"), "1", {
  get() {
    return "got " + (this instanceof Map ? "a map" : typeof this);
  },
  configurable: true,
});
const sparse = JSON.parse("{}");
sparse[300] = "far";
sparse[4294967294] = "last index";
sparse[4294967295] = "a name";
const names = JSON.parse('{"-1":"minus one","1.5":"a fraction","a":1}');
sweep("map", new Map());
sweep("set", new Set());
sweep("parsed", JSON.parse("{}"));
sweep("null prototype", Object.create(null));
sweep("names alone", names);
sweep("below names", Object.create(names));
sweep("below elements", Object.create(withElements));
sweep("two below elements", Object.create(Object.create(withElements)));
sweep("map below elements", Object.setPrototypeOf(new Map(), withElements));
sweep("map below a getter", Object.setPrototypeOf(new Map(), withGetter));
sweep("below a getter", Object.create(withGetter));
sweep("below sparse", Object.create(sparse));
sweep("below a list", Object.create(["a", , "c"]));
sweep("below a text object", Object.create(new String("xyz")));
sweep("below a view", Object.create(new Uint8Array([9, 8, 7])));
sweep(
  "below a proxy",
  Object.create(
    new Proxy(
      {},
      {
        get(t, k) {
          return typeof k === "string" ? "trap " + k : undefined;
        },
      },
    ),
  ),
);
sweep(
  "a proxy",
  new Proxy(new Map(), {
    get(t, k) {
      return typeof k === "string" ? "trap " + k : undefined;
    },
  }),
);
sweep("a proxy without traps", new Proxy(Object.create(withElements), {}));
sweep(
  "below arguments",
  Object.create(
    (function () {
      return arguments;
    })("p", "q"),
  ),
);
sweep(
  "arguments",
  (function () {
    return arguments;
  })("p", "q"),
);
sweep("sloppy arguments", new Function("a", "b", "return arguments")("p", "q"));
sweep("a text object", new String("xyz"));
sweep("a number object", new Number(5));
sweep("a date", new Date(0));
sweep("a pattern", /x/);
sweep("an error", new Error("e"));
sweep("a promise", Promise.resolve(1));
sweep("a bound function", function () {}.bind(null));
sweep("a function", function () {});
sweep("a class", class {});
sweep(
  "an instance",
  new (class {
    constructor() {
      this.a = 1;
    }
  })(),
);
sweep("an heir of map", new (class extends Map {})());
sweep("an heir of map below elements", Object.setPrototypeOf(new (class extends Map {})(), withElements));
sweep("a symbol", Symbol("s"));
sweep("a big integer", 10n);
sweep("a number", 5);
sweep("a boolean", true);
sweep("a text", "xyz");
sweep("frozen", Object.freeze(new Map()));
sweep("undefined", undefined);
sweep("null", null);
const changing = new Map(),
  above = JSON.parse("{}");
Object.setPrototypeOf(changing, above);
sweep("before", changing);
above[2] = "laid above";
sweep("an element laid above", changing);
changing[0] = "laid on it";
sweep("an element laid on it", changing);
delete above[2];
delete changing[0];
sweep("both deleted", changing);
Object.defineProperty(above, "7", {
  get() {
    return "a getter above";
  },
  configurable: true,
});
sweep("a getter laid above", changing);
Object.setPrototypeOf(changing, null);
sweep("cut off", changing);
Object.setPrototypeOf(changing, withElements);
sweep("put below elements", changing);
function Made() {}
Made.prototype = withElements;
sweep("made by a function", new Made());
const many = [];
for (let i = 0; i < 40; i++) {
  function F() {
    this.x = i;
  }
  F.prototype = i & 1 ? withElements : JSON.parse("{}");
  many.push(new F());
}
for (let i = 0; i < 40; i += 13) sweep("made by many " + (i & 1), many[i]);
let h = 7;
for (const line of out) for (let i = 0; i < line.length; i++) h = (h * 31 + line.charCodeAt(i)) % 1000003;
console.log(out.length, h);
console.log(out.filter((l, i) => i % 3 === 0).join("\n"));
