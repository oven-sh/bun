// Lists, texts, views, objects and getters in a variable, a record, a static, a field and a capture, read by index where they lie, changed and replaced between.
"use strict";
// A list, a text, a view, a Map and objects lie in a variable, a field, a static, a capture and behind a getter, and loops read them by index where they lie, change them, replace them.
let seen = 0;
const z = JSON.parse("0"),
  any = x => [x][z],
  out = [],
  say = f => {
    try {
      out.push(String(f()));
    } catch (e) {
      out.push(e.name);
    }
  };
const things = () => [
  [{ v: 1 }, { v: 2.5 }],
  [{ v: "a" }, null],
  [[1, 2], [3]],
  "ab",
  [],
  null,
  { length: 2, 0: { v: 5 }, 1: { v: 6 } },
  new Uint8Array([1, 2]),
  Object.assign(new Map(), { length: 1, 0: { v: 7 } }),
  new Proxy([{ v: 8 }], {
    get(t, k) {
      seen++;
      return t[k];
    },
  }),
  Object.freeze([{ v: 9 }]),
  (function () {
    return arguments;
  })({ v: 1 }, { v: 2 }),
];
let held = any([{ v: 1 }]),
  box = {
    rows: any([{ v: 1 }]),
    get made() {
      seen++;
      return this.rows;
    },
  };
class Shelf {
  static rows = any([{ v: 1 }]);
  constructor(r) {
    this.rows = r;
  }
  total() {
    let s = 0;
    for (let i = 0; i < this.rows.length; i++) s += this.rows[i].v;
    return s;
  }
  firsts() {
    let s = "";
    for (let i = 0; i < this.rows.length; i++) s += this.rows[i][0];
    return s;
  }
}
function variable() {
  let s = 0;
  for (let i = 0; i < held.length; i++) s += held[i].v;
  return s;
}
function field() {
  let s = 0;
  for (let i = 0; i < box.rows.length; i++) s += box.rows[i].v;
  return s;
}
function getter() {
  let s = 0;
  for (let i = 0; i < box.made.length; i++) s += box.made[i].v;
  return s + ":" + seen;
}
function fixed() {
  let s = 0;
  for (let i = 0; i < Shelf.rows.length; i++) s += Shelf.rows[i].v;
  return s;
}
function closure(r) {
  return () => {
    let s = 0;
    for (let i = 0; i < r.length; i++) s += r[i].v;
    return s;
  };
}
function replaced(k, by) {
  let s = "";
  for (let i = 0; i < held.length && i < 5; i++) {
    if (i === k) held = by;
    s += held[i] && held[i].v;
  }
  return s;
}
function grown() {
  let s = 0;
  for (let i = 0; i < held.length && i < 6; i++) {
    if (i === 1) held.push({ v: 1 });
    s += held[i].v;
  }
  return s;
}
function called() {
  let s = 0;
  for (let i = 0; i < held.length; i++) s += held[i](i);
  return s;
}
for (let r = 0; r < 40; r++)
  for (const x of things()) {
    held = any(x);
    box.rows = any(x);
    Shelf.rows = any(x);
    if (r) out.length = 0;
    seen = 0;
    say(variable);
    say(field);
    say(getter);
    say(fixed);
    say(() => new Shelf(any(x)).total());
    say(() => new Shelf(any(x)).firsts());
    say(closure(any(x)));
    held = any([{ v: 1 }, { v: 2 }]);
    say(() => replaced(1, any(x)));
    held = any([{ v: 1 }, { v: 2 }]);
    say(grown);
    held = any([a => a, a => a * 2]);
    say(called);
    if (r === 39) console.log(out.join());
  }
