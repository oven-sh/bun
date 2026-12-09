// What plaits remember of objects that they have seen at a stage.
class Cell {
  constructor(n, x, on, next, any, id) {
    this.n = n;
    this.x = x;
    this.on = on;
    this.next = next;
    this.any = any;
    this.id = id;
  }
  sum() {
    return this.n + this.x + (this.on ? 1 : 0);
  }
}
class Wide extends Cell {
  constructor(n) {
    super(n, 0.5, true, null, "w", null);
    this.more = n * 2;
  }
}
class Tall extends Cell {
  constructor(n) {
    super(n, 1.5, false, null, 3, 7);
    this.height = n + 0.25;
  }
  sum() {
    return this.height + super.sum();
  }
}
const anything = [1, "a", null, 2.5, undefined, true, {}, [], 10n, Symbol.iterator];
const cell = i => new Cell(i, i + 0.5, i % 2 === 0, null, anything[i % anything.length], i % 3 === 0 ? null : i);
const mishaps = [
  o => {},
  o => void delete o.n,
  o => void delete o.x,
  o => void Object.freeze(o),
  o => void Object.defineProperty(o, "n", { get: () => 1000, set() {} }),
  o => void Object.defineProperty(o, "x", { value: 3, writable: false }),
  o => void (o.n = "7"),
  o => void (o.x = null),
  o => void (o.on = 5),
  o => void (o.id = 0.5),
  o => void (o.extra = 1),
  o => void (o.sum = () => -1),
  o => void Object.setPrototypeOf(o, { sum: () => -2 }),
];
let digest = 0;
const note = v => {
  for (const c of String(v)) digest = (digest * 33 + c.charCodeAt(0)) % 1000000007;
};
const attempt = f => {
  try {
    return f();
  } catch (e) {
    return e.name;
  }
};

const makers = () => ({
  across(o, f) {
    const before = o.n + o.x;
    f(o);
    o.n = 5;
    return before + o.n + o.x + o.sum();
  },
  seldom(o, f, at, count) {
    let s = o.n;
    for (let i = 0; i < count; i++) {
      s += o.n + o.x;
      if (i === at) f(o);
      o.n = (o.n + 1) & 255;
      s += o.sum();
    }
    return s;
  },
  alias(o, p, f, at, count) {
    let s = o.n + p.n;
    for (let i = 0; i < count; i++) {
      o.id = i % 5 === 0 ? null : i;
      if (i === at) delete p.id;
      if (i === at + 2) f(p);
      s += (o.id ?? 3) + p.n;
      p.any = anything[i % anything.length];
      s += typeof o.any === "number" ? o.any : 1;
    }
    return s;
  },
  either(o, p, count) {
    let s = o.n;
    for (let i = 0; i < count; i++) {
      if (i & 1) s += o.n + p.x;
      else s += p.n + o.x;
      const q = i & 2 ? o : p;
      q.n = (q.n + 3) & 63;
      s += q.n + (q instanceof Tall ? q.height : q instanceof Wide ? q.more : q instanceof Cell ? 1 : 2);
    }
    return s;
  },
  crowd(all, count) {
    const [a, b, c, d, e, f, g, h, i, j, k, l] = all;
    let s = a.n + b.n + c.n + d.n + e.n + f.n + g.n + h.n + i.n + j.n + k.n + l.n;
    for (let r = 0; r < count; r++) {
      a.n = (b.n + l.n) & 255;
      c.x += d.x * 1e-3;
      e.on = !f.on;
      g.next = h;
      i.id = j.id;
      k.any = l.any;
      s += a.n + c.x + (e.on ? 1 : 0) + g.next.n + (i.id ?? 0) + k.sum() + b.sum() + j.sum();
    }
    return s;
  },
  walk(first, f, at) {
    let s = 0, i = 0;
    for (let o = first; o; o = o.next) {
      s += o.n;
      if (i++ === at) f(o);
      s += o.n + o.x;
    }
    return s;
  },
  caught(o, f) {
    let s = o.n;
    try {
      f(o);
      if (s % 7 === 0) throw new Error("seven");
      s += o.x;
    } catch {
      s -= o.n;
    } finally {
      s += o.n;
    }
    return s;
  },
  *steps(o, count) {
    for (let i = 0; i < count; i++) {
      const before = o.n;
      yield o;
      note(before + o.n + o.x);
    }
  },
});
const chain = (count, make) => Array.from({ length: count }, (_, i) => make(i)).reduceRight((next, o) => ((o.next = next), o), null);
const kinds = [cell, i => new Wide(i), i => new Tall(i), i => ({ n: i, x: 0.75, on: true, next: null, any: 0, id: 1, sum: () => 4 })];
const strangers = [null, undefined, 0, 1, 15, 2.5, -0, NaN, true, false, "", "text", 1n, Symbol("s"), [], () => 1, new Proxy(cell(1), {})];

for (const some of [[0], [0, 1], [0, 1, 2], [2, 3], [0, 1, 2, 3]]) {
  const one = i => kinds[some[i % some.length]](i);
  for (const mishap of mishaps) {
    const it = makers(), nothing = mishaps[0];
    for (let i = 0; i < 150; i++) {
      note(it.across(one(i), nothing) + it.seldom(one(i), nothing, 3, 12) + it.alias(one(i), one(i + 1), nothing, 99, 12) + it.either(one(i), one(i + 1), 12));
      note(it.caught(one(i), nothing) + it.walk(chain(6, one), nothing, 2));
      if (i % 10 === 0) note(it.crowd(Array.from({ length: 12 }, (_, k) => one(i + k)), 30));
      if (i % 10 === 0) for (const o of it.steps(one(i), 20)) o.n++;
    }
    for (let i = 0; i < some.length; i++) {
      const same = one(i);
      note(attempt(() => it.across(one(i), mishap)));
      note(attempt(() => it.seldom(one(i), mishap, 700, 900)));
      note(attempt(() => it.alias(same, same, mishap, 600, 800)));
      note(attempt(() => it.walk(chain(400, one), mishap, 300)));
      note(attempt(() => it.caught(one(7 * i), mishap)));
      let k = 0;
      for (const o of it.steps(one(i), 300)) if (k++ === 250) mishap(o);
      const all = Array.from({ length: 12 }, (_, n) => one(i + n));
      mishap(all[(5 * i + 1) % 12]);
      note(attempt(() => it.crowd(all, 200)));
    }
  }
  for (const v of strangers) {
    const it = makers(), nothing = mishaps[0];
    for (let i = 0; i < 150; i++) note(it.across(one(i), nothing) + it.either(one(i), one(i + 1), 8) + it.alias(one(i), one(i), nothing, 99, 6) + it.walk(chain(4, one), nothing, 9));
    const last = chain(5, one), all = Array.from({ length: 12 }, (_, n) => one(n));
    last.next.next = v;
    note(attempt(() => it.across(v, nothing)) + attempt(() => it.either(one(1), v, 8)) + attempt(() => it.alias(v, one(0), nothing, 99, 6)) + attempt(() => it.walk(last, nothing, 9)));
    for (let i = 0; i < 30; i++) it.crowd(all, 20);
    for (let k = 0; k < 12; k++) note(attempt(() => it.crowd(all.with(k, v), 5)));
  }
  console.log(some.join(), digest);
}

// More kinds than there are numbers for.
const many = Array.from({ length: 150 }, (_, k) => new Function(`return class K${k} { constructor(v) { this.a${k} = v; this.b = v + 1; } }`)());
const all = new Function("many", "v", `let s = 0; ${many.map((_, k) => `{ const o = many[${k}]; s += o.a${k} + o.b; o.b = (o.b + v) & 255; s += o.b; }`).join("\n")} return s;`);
const made = many.map((K, k) => new K(k));
let total = 0;
for (let i = 0; i < 3000; i++) total += all(made, i);
console.log(total);

// One constructor for many kinds.
class Base {
  constructor(v) {
    this.p = v;
    this.q = v + 0.5;
    this.reset();
    this.r = null;
  }
  reset() {
    this.s = 0;
  }
}
const heirs = [class A extends Base {}, class B extends Base {}, class C extends Base {}, class D extends Base {}, class E extends Base {}, class F extends Base {}, class G extends Base {}];
const born = count => {
  let s = 0;
  for (let i = 0; i < count; i++) {
    const o = new heirs[i % heirs.length](i);
    s += o.p + o.q + o.s + (o.r === null ? 1 : 2) + Object.keys(o).length;
  }
  return s;
};
console.log(born(20000));
Object.defineProperty(heirs[3].prototype, "q", { set() {}, get: () => 2 });
Object.defineProperty(heirs[5].prototype, "s", { value: 9, writable: false });
console.log(attempt(() => born(5)), attempt(() => born(2000)));

// More fields than are filled in at once, and values that do not fit.
function Long(v) {
  this.a = v;
  this.b = v + 1;
  this.c = v + 0.5;
  this.d = "d";
  this.e = null;
  this.f = true;
  this.g = v;
  this.h = v;
  this.i = v;
  this.j = v + 0.25;
}
const kept = [];
const lengthy = (count, odd) => {
  for (let i = 0; i < count; i++) kept[i & 15] = new Long(i === count - 3 ? odd : i);
  return JSON.stringify(kept.slice(11, 14));
};
console.log(lengthy(8000, 1), lengthy(8000, "x"), lengthy(8000, 0.5), lengthy(8000, null));

// Arrays that have doubles, beside those that have not.
const rowOf = (n, f) => {
  const row = new Array(n);
  for (let i = 0; i < n; i++) row[i] = f(i);
  return row;
};
const dot = (a, b) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};
const put = (row, i, v) => void (row[i] = v);
let dots = 0;
for (let r = 0; r < 3000; r++) {
  const [a, b] = [rowOf(8, i => i + 0.5), r % 2 ? [1, 2, 3, 4, 5, 6, 7, 8] : rowOf(8, i => i / 4 + 0.1)];
  put(r % 3 ? a : b, r % 8, r / 8);
  dots += dot(a, b) + dot(b, a);
}
const half = new Array(6), odd = rowOf(4, i => i + 0.5), frozen = Object.freeze(rowOf(3, i => i + 0.5));
for (const [row, i, v] of [[half, 0, 0.5], [half, 3, 1.5], [odd, 4, 2.5], [odd, 9, 3.5], [odd, -1, 1.5], [odd, 1, "x"], [odd, 2, 7.5], [frozen, 1, 9.5], [frozen, 3, 9.5]]) attempt(() => put(row, i, v));
console.log(dots.toFixed(3), JSON.stringify([half, odd, frozen, odd[-1]]), dot(half, half), dot(odd, frozen));

// A store is the first that is done to it.
class Kept {
  constructor(i, next) {
    this.n = i;
    this.x = i + 0.5;
    this.on = i > 3;
    this.next = next;
    this.list = i & 1 ? [i] : null;
    this.any = anything[i % anything.length];
    this.id = i % 3 === 0 ? null : i;
    this.either = i % 3 === 0 ? undefined : i / 2;
  }
}
class KeptToo extends Kept {}
class KeptAlso extends Kept {}
const grown = (o, i) => (i % 7 === 0 && (o.later = o), o);
const keepers = [i => new Kept(i, i & 1 ? null : new Kept(1, null)), i => new KeptToo(i, null), i => new KeptAlso(i, null)];
const stores = ["n = i", "x = i + 0.5", "on = i > 3", "on = true", "next = p", "next = null", "list = all", "any = p", "any = q", "id = i", "id = null", "id = q", "either = q ?? undefined", "later = p"];
for (const store of stores) {
  for (const count of [1, 2, 3]) {
    const fresh = () => Array.from({ length: 40 }, (_, i) => keepers[i % count](i));
    grown(keepers[count - 1](0), 0);
    for (const [k, v] of strangers.entries()) {
      const put = new Function("all", "p", "q", `${k & 1 ? '"use strict";' : ""} let s = 0; for (let i = 0; i < all.length; i++) { all[i].${store}; s++; } return s;`);
      for (let i = 0; i < 12; i++) put(fresh(), keepers[0](i), i % 2 ? i : null);
      note(attempt(() => put(fresh().with(30, v), keepers[0](1), 2)));
    }
  }
}
console.log(digest);
