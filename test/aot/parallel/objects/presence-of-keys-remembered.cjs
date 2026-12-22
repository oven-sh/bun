// o.hasOwnProperty(key), Object.hasOwn, key in o, asked again and again and beside reads: keys come and go, prototypes change, objects of one shape differ above, keys are texts made anew.
const own = (o, k) => o.hasOwnProperty(k),
  has = (o, k) => Object.hasOwn(o, k),
  within = (o, k) => k in o,
  call = Object.prototype.hasOwnProperty;
function ask(objects, keys, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const o = objects[i % objects.length],
      k = keys[(i * 7) % keys.length];
    s = (s * 31 + (Object.hasOwn(o, k) ? 1 : 2) + (k in o ? 4 : 8) + (call.call(o, k) ? 16 : 32)) | 0;
  }
  return s;
}
function askAndRead(objects, keys, n) {
  let s = "";
  for (let i = 0; i < n; i++) {
    const o = objects[i % objects.length],
      k = keys[(i * 5) % keys.length];
    if (Object.hasOwn(o, k)) s = (s + String(o[k])).slice(-60);
    else if (k in o) s = (s + "^" + String(o[k])).slice(-60);
    else s = (s + "-" + String(o[k])).slice(-60);
  }
  return s;
}
function readAndAsk(objects, keys, n) {
  let s = "";
  for (let i = 0; i < n; i++) {
    const o = objects[i % objects.length],
      k = keys[(i * 3) % keys.length];
    const v = o[k];
    s = (s + (v === undefined ? "u" : "v") + (Object.hasOwn(o, k) ? 1 : 0) + (k in o ? 1 : 0)).slice(-60);
  }
  return s;
}
const words = "a b c toString length name constructor __proto__ x y 0 1 valueOf hasOwnProperty longer-key".split(" ");
const made = () => {
  const literal = { a: 1, b: undefined },
    filled = {},
    proto = { c: 3, x: 4 },
    above = Object.create(proto),
    bare = Object.create(null);
  for (const w of words.slice(0, 3)) filled[w] = w.length;
  above.a = 1;
  bare.b = 2;
  class K {
    constructor() {
      this.a = 1;
      this.x = 2;
    }
    get y() {
      return 5;
    }
    static name2 = 1;
  }
  return {
    literal,
    filled,
    proto,
    above,
    bare,
    K,
    k: new K(),
    list: [1, , 3],
    fn: function name(a, b) {},
    map: new Map(),
    date: new Date(0),
    accessor: {
      get a() {
        return 7;
      },
      set b(v) {},
    },
    hidden: Object.defineProperty({}, "a", { value: 1 }),
    text: Object("text"),
    view: new Uint8Array(2),
    frozen: Object.freeze({ a: 1, c: 2 }),
    proxy: new Proxy({ a: 1 }, {}),
    args: (function () {
      return arguments;
    })(1, 2),
  };
};
for (let round = 0; round < 3; round++) {
  const m = made(),
    objects = [
      m.literal,
      m.filled,
      m.above,
      m.k,
      m.list,
      m.fn,
      m.map,
      m.date,
      m.accessor,
      m.hidden,
      m.text,
      m.view,
      m.frozen,
      m.proxy,
      m.args,
      m.K,
      m.proto,
    ],
    keys = [...words, Symbol.iterator, 0, 1, 2, -1, 1.5, ["a"], null, undefined];
  console.log(ask(objects, keys, 900), askAndRead(objects, words, 500), readAndAsk(objects, words, 500));
  const same = [];
  for (let i = 0; i < 8; i++) {
    const o = Object.create(m.proto);
    for (const w of ["a", "b"]) o[w] = i;
    same.push(o);
  }
  console.log(ask(same, words, 300));
  m.proto.longer = 1;
  console.log(ask(same, ["longer", "a", "c"], 100));
  delete m.proto.c;
  console.log(ask(same, ["c", "x", "b"], 100));
  m.proto.c = 9;
  console.log(askAndRead(same, ["c", "x", "y"], 60));
  Object.setPrototypeOf(m.proto, { y: 1 });
  console.log(askAndRead(same, ["c", "x", "y"], 60));
  Object.setPrototypeOf(same[0], { x: 1 });
  console.log(askAndRead(same, ["c", "x", "y"], 60));
  same[1].late = 1;
  delete same[2].a;
  Object.defineProperty(same[3], "a", {
    get() {
      return "g";
    },
    configurable: true,
  });
  Object.defineProperty(same[4], "c", { value: "own", enumerable: false });
  same[5].x = 0;
  console.log(ask(same, ["late", "a", "c", "x"], 200), askAndRead(same, ["late", "a", "c", "x"], 200));
  for (const o of same) {
    delete o.a;
    delete o.b;
  }
  console.log(ask(same, ["a", "b", "late"], 100));
  for (const o of same) o.b = 1;
  console.log(
    ask(same, ["a", "b", "late"], 100),
    same.map(o => own(o, "b") + "" + has(o, "late") + within(o, "x")).join(),
  );
  const fresh = [];
  for (let i = 0; i < 300; i++) {
    const key = "k" + (i % 40),
      o = m.filled;
    if (i % 3 === 0) o[key] = i;
    else if (i % 7 === 0) delete o[key];
    fresh.push(Object.hasOwn(o, "k" + (i % 40)) ? 1 : 0, "k" + ((i * 3) % 50) in o ? 1 : 0);
  }
  console.log(fresh.join(""));
  const dictionary = {};
  for (let i = 0; i < 200; i++) dictionary["d" + i] = i;
  for (let i = 0; i < 200; i += 3) delete dictionary["d" + i];
  let count = 0;
  for (let t = 0; t < 3; t++)
    for (let i = 0; i < 220; i++) {
      if (Object.hasOwn(dictionary, "d" + i)) count++;
      if ("d" + i in dictionary) count += 1000;
    }
  console.log(count);
  for (const bad of [null, undefined, 1, "text", true]) {
    try {
      console.log(Object.hasOwn(bad, "length"), call.call(bad, "0"));
    } catch (error) {
      console.log(error.name);
    }
    try {
      console.log("length" in bad);
    } catch (error) {
      console.log(error.name);
    }
  }
}
class Base {
  method() {}
}
class Heir extends Base {
  own = 1;
}
const heirs = [new Heir(), new Base(), Heir.prototype, Base.prototype, Heir];
console.log(ask(heirs, ["method", "own", "constructor", "prototype", "extra"], 200));
Base.prototype.extra = 1;
console.log(ask(heirs, ["method", "own", "constructor", "prototype", "extra"], 200));
delete Base.prototype.method;
console.log(ask(heirs, ["method", "own", "extra"], 200));
Heir.prototype.method = 5;
console.log(askAndRead(heirs, ["method", "own", "extra"], 60));
