// Text evaluated at run time: sites whose first store meets an object and a name that another site has made known. What the objects are is changed in between: other places, read only, accessors, dictionaries, prototypes of others, dead and born again.
const hidden = t => [t, "0"][process.argv.length > 90 ? 1 : 0];
const F = (...a) => new Function(...a.slice(0, -1), hidden(a[a.length - 1]));
const lines = [],
  attempt = f => {
    try {
      return String(f());
    } catch (e) {
      return e.name + ":" + e.message.slice(0, 50);
    }
  };
const collect = () => {
  let l = [];
  for (let k = 0; k < 2000; k++) l.push({ k, t: "t" + k });
  l = null;
  if (typeof Bun !== "undefined") Bun.gc(true);
};
// One site meets every kind, so that the places are known; then sites of their own meet each kind alone.
const kinds = F(`
    class Point { constructor(i) { this.x = i; this.y = i + 1; } set both(v) { this.x = this.y = v; } }
    class Wide { constructor(i) { for (let k = 0; k < 20; k++) this["w" + k] = k; this.x = i; this.y = 2; } }
    const of = f => () => f(3);
    return { literal: i => ({ x: i, y: 2 }), swapped: i => ({ y: 2, x: i }), three: i => ({ a: 1, x: i, y: 2 }), point: i => new Point(i), sub: i => new (class extends Point { z = 5 })(i), wide: i => new Wide(i), grown: i => { const o = {}; o.y = 2; o.x = i; o.late = 1; return o; }, many: i => { const o = { x: i }; for (let k = 0; k < 30; k++) o["m" + k] = k; o.y = 2; return o; }, made: i => Object.assign(Object.create({ y: 7 }), { x: i }), nothing: i => Object.assign(Object.create(null), { x: i, y: 1 }), made2: i => JSON.parse('{"x":' + i + ',"y":2}'), dictionary: i => { const o = { x: i, d: 1, y: 2 }; delete o.d; return o; }, defined: i => Object.defineProperty({ y: 2 }, "x", { value: i, writable: true, enumerable: true, configurable: true }), hiddenOne: i => Object.defineProperty({ y: 2 }, "x", { value: i, writable: true }), readOnly: i => Object.defineProperty({ y: 2 }, "x", { value: i }), accessor: i => ({ y: i, get x() { return this.y * 10; }, set x(v) { this.y = v; } }), frozen: i => Object.freeze({ x: i, y: 2 }), sealed: i => Object.seal({ x: i, y: 2 }) };`)();
const everyKind = F("o", "v", "o.x = v; o.y = v + 1; return o.x + o.y;"),
  names = Object.keys(kinds);
for (let turn = 0; turn < 400; turn++) attempt(() => everyKind(kinds[names[(turn * 5) % names.length]](turn), turn));
const bodies = [
  "o.x = v; return o.x;",
  "o.y = v; o.x = o.y; return [o.x, o.y].join();",
  "'use strict'; o.x = v; return o.x;",
  "o.x += v; o.x++; return o.x;",
  "({ a: o.x } = { a: v }); return o.x;",
  "const set = w => { o.x = w; }; set(v); set(v + 1); return o.x;",
  "for (let i = 0; i < 4; i++) o.y = i + v; return o.y;",
  "o.x = { v }; return o.x && o.x.v;",
  "o.x = v & 1 ? v + 0.5 : 'text' + v; return o.x;",
];
for (const name of names)
  for (const body of bodies) {
    const f = F("o", "v", body),
      t = [];
    for (let turn = 0; turn < 12; turn++) {
      const o = kinds[name](turn);
      t.push(attempt(() => f(o, turn) + "/" + o.x + "/" + Object.keys(o).length));
    }
    lines.push(
      name + " " + body.slice(0, 24) + " " + t[0] + " " + t[11] + " " + [...new Set(t)].length + " " + t.join().length,
    );
  }
// A site of one kind, then another kind comes, then the first again, then both.
for (const [a, b] of [
  ["literal", "swapped"],
  ["point", "three"],
  ["literal", "readOnly"],
  ["three", "accessor"],
  ["point", "frozen"],
  ["made", "dictionary"],
  ["wide", "many"],
  ["sub", "point"],
  ["grown", "hiddenOne"],
]) {
  const f = F("o", "v", "o.x = v; return o.x;"),
    t = [];
  for (let turn = 0; turn < 60; turn++) {
    const name = turn < 10 ? a : turn < 25 ? b : turn < 35 ? a : turn & 1 ? a : b,
      o = kinds[name](turn);
    t.push(attempt(() => f(o, turn) + "/" + Object.values(o).join("")));
    if (turn % 20 === 12) collect();
  }
  let h = 0;
  for (const s of t) for (let k = 0; k < s.length; k++) h = (h * 31 + s.charCodeAt(k)) | 0;
  lines.push(a + " " + b + " " + t[30] + " " + t[59] + " " + h);
}
// Objects that are changed between two stores of one site.
for (const change of [
  o => Object.freeze(o),
  o => Object.defineProperty(o, "x", { writable: false }),
  o =>
    Object.defineProperty(o, "x", {
      get() {
        return 9;
      },
      set(v) {
        this.y = v;
      },
      configurable: true,
    }),
  o => delete o.x,
  o => {
    delete o.y;
  },
  o => Object.setPrototypeOf(o, { x: 5 }),
  o => Object.preventExtensions(o),
  o => {
    for (let k = 0; k < 100; k++) o["n" + k] = k;
  },
  o => {
    o.more = 1;
  },
]) {
  const f = F("o", "v", "o.x = v; return o.x + '|' + o.y;"),
    t = [];
  for (let turn = 0; turn < 24; turn++) {
    const o = kinds.literal(turn);
    t.push(attempt(() => f(o, turn)));
    if (turn > 6) {
      change(o);
      t.push(attempt(() => f(o, turn + 100) + Object.keys(o).length));
    }
  }
  lines.push(t.slice(-4).join() + " " + t.join().length);
}
// What others read of them: constants that were guessed, spreads, enumerations, JSON.
{
  const one = kinds.literal(1),
    read = F("o", "return o.x;"),
    f = F("o", "v", "o.x = v;");
  let h = 0;
  for (let turn = 0; turn < 300; turn++) {
    h = (h * 31 + read(one)) | 0;
    f(one, turn);
    if (turn % 90 === 40) collect();
  }
  lines.push(h + JSON.stringify({ ...one }) + Object.entries(one));
}
// Structures that die and are born again at the same sites.
{
  const make = F("k", "return i => { const o = {}; o['only' + k] = 1; o.x = i; o.y = 2; return o; };"),
    f = F("o", "v", "o.x = v; o.y = v; return o.x + o.y;");
  let h = 0;
  for (let round = 0; round < 12; round++) {
    const m = make(round);
    for (let turn = 0; turn < 30; turn++) {
      const o = m(turn);
      everyKind(o, turn);
      h = (h * 31 + f(o, turn)) | 0;
    }
    collect();
  }
  lines.push(h);
}
console.log(lines.join("\n"));
console.log(lines.length);
