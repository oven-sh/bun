// for (x of it) in evaluated text where next() of the program or of the text makes its results: done and value in every order, of every kind, absent, more than them, the same object again, frozen, changed while it runs, of one layout and of several at one loop, loops that end at once, behind collections.
const hidden = t => [t, "0"][process.argv.length > 90 ? 1 : 0];
class Result {
  constructor(done, value) {
    this.done = done;
    this.value = value;
  }
}
class Turned {
  constructor(done, value) {
    this.value = value;
    this.done = done;
  }
}
class Wide {
  constructor(done, value) {
    this.a = 1;
    this.b = 2.5;
    this.c = "c";
    this.done = done;
    this.d = null;
    this.value = value;
  }
}
class Getter {
  constructor(d, v) {
    this.d = d;
    this.v = v;
  }
  get done() {
    return this.d;
  }
  get value() {
    return this.v;
  }
}
class Heir extends Result {
  constructor(d, v) {
    super(d, v);
    this.more = 1;
  }
}
const kept = { done: false, value: 0 };
const make = {
  literal: (d, v) => ({ done: d, value: v }),
  turned: (d, v) => ({ value: v, done: d }),
  only: (d, v) => (d ? { done: true } : { done: false, value: v }),
  noDone: (d, v) => (d ? { done: d } : { value: v }),
  klass: (d, v) => new Result(d, v),
  klassTurned: (d, v) => new Turned(d, v),
  wide: (d, v) => new Wide(d, v),
  getter: (d, v) => new Getter(d, v),
  heir: (d, v) => new Heir(d, v),
  again: (d, v) => {
    kept.done = d;
    kept.value = v;
    return kept;
  },
  frozen: (d, v) => Object.freeze({ done: d, value: v }),
  numbers: (d, v) => ({ done: d ? 1 : 0, value: typeof v === "number" ? v : 0.5 }),
  texts: (d, v) => ({ done: d ? "yes" : "", value: String(v) }),
  undef: (d, v) => ({ done: d ? true : undefined, value: v }),
  nulls: (d, v) => ({ done: d ? {} : null, value: v }),
  more: (d, v) => ({ done: d, value: v, index: 1, extra: "x" }),
  inherited: (d, v) => Object.create({ done: d, value: v }),
  bare: (d, v) => Object.assign(Object.create(null), { done: d, value: v }),
  proxied: (d, v) => new Proxy({ done: d, value: v }, {}),
  spread: (d, v) => ({ ...{ done: d }, value: v }),
  parsed: (d, v) => JSON.parse(d ? '{"done":true}' : '{"done":false,"value":7}'),
  big: (d, v) => ({ done: d, value: 2 ** 40 + (typeof v === "number" ? v : 0) }),
  ints: (d, v) => ({ done: d, value: typeof v === "number" ? v | 0 : 1 }),
  flags: (d, v) => ({ done: d, value: d }),
  deleted: (d, v) => {
    const o = { done: d, value: v, z: 1 };
    delete o.z;
    return o;
  },
};
class Iterator2 {
  constructor(kind, n) {
    this.kind = kind;
    this.n = n;
    this.i = 0;
  }
  [Symbol.iterator]() {
    return this;
  }
  next() {
    const i = this.i++;
    return make[this.kind](i >= this.n, i);
  }
  return() {
    this.ended = true;
    return {};
  }
}
const program = {
  collect: () => globalThis.Bun?.gc?.(true),
  make,
  kinds: Object.keys(make),
  over: (kind, n) => new Iterator2(kind, n),
  mixed: (kinds, n) => {
    let i = 0;
    return {
      [Symbol.iterator]() {
        return this;
      },
      next() {
        const k = i++;
        return make[kinds[k % kinds.length]](k >= n, k);
      },
    };
  },
  generator: function* (n) {
    for (let i = 0; i < n; i++) yield i;
  },
  change: o => {
    kept.value = o;
  },
};
const text = `
const lines = [], show = v => typeof v === "object" && v ? "o" : String(v) + typeof v;
let hash = 5381; const put = s => { for (let i = 0; i < s.length; i++) hash = hash * 33 + s.charCodeAt(i) | 0; };
const loops = () => [it => { let s = ""; for (const x of it) s += show(x) + ","; return s; }, it => { let s = ""; for (const x of it) { s += show(x); if (s.length > 12) break; } return s + (it.ended ? "ended" : ""); }, it => [...it].map(show).join(), it => { const [a, b, ...c] = it; return show(a) + show(b) + c.length; }, it => { let s = 0; for (let x of it) { if (typeof x === "number") s = s * 7 + x | 0; else s++; } return s + ""; }, it => Math.max(...[...it].map(Number).filter(x => x === x), -1) + "", it => { let s = ""; try { for (const x of it) { if (x === 3) throw new Error("three"); s += show(x); } } catch (e) { s += e.message; } return s; }];
const own = { literal: (d, v) => ({ done: d, value: v }), turned: (d, v) => ({ value: v, done: d }), noValue: (d, v) => ({ done: d }), both: (d, v) => d ? { value: undefined, done: true } : { value: v, done: false }, more: (d, v) => ({ done: d, value: v, zz: 1 }), klass: (() => { class R { constructor(d, v) { this.done = d; this.value = v; } } return (d, v) => new R(d, v); })(), kept: (o => (d, v) => { o.done = d; o.value = v; return o; })({ done: false, value: 1 }) };
const overOwn = (kind, n) => { let i = 0; return { [Symbol.iterator]() { return this; }, next() { const k = i++; return own[kind](k >= n, k); } }; };
// Each kind at loops of its own, then all of them at the same ones.
for (const kind of program.kinds) { const l = loops(); let last = ""; for (let turn = 0; turn < 10; turn++) for (const n of [0, 1, 4, 0, 7]) for (const f of l) { let r; try { r = f(program.over(kind, n)); } catch (e) { r = e.name; } put(r); last = n === 4 && f === l[0] ? r : last; } lines.push(kind + " " + hash + " " + last); }
for (const kind in own) { const l = loops(); let last = ""; for (let turn = 0; turn < 10; turn++) for (const n of [0, 2, 5]) for (const f of l) { let r; try { r = f(overOwn(kind, n)); } catch (e) { r = e.name; } put(r); last = r; } lines.push("own " + kind + " " + hash + " " + last); }
{ const l = loops(); for (let turn = 0; turn < 8; turn++) { for (const kind of program.kinds) for (const f of l) { let r; try { r = f(program.over(kind, 3)); } catch (e) { r = e.name; } put(r); } for (const kind in own) for (const f of l) { let r; try { r = f(overOwn(kind, 3)); } catch (e) { r = e.name; } put(r); } for (const f of l) { put(f(program.generator(4))); put(f([1, 2, 3])); put(f(new Set([1, 2]))); put(f("ab")); } if (turn === 3) program.collect(); lines.push("shared " + turn + " " + hash); } }
{ const f = it => { let s = ""; for (const x of it) s += show(x); return s; }; for (const pair of [["literal", "turned"], ["klass", "heir"], ["wide", "literal"], ["literal", "getter"], ["literal", "noDone"], ["only", "literal"], ["flags", "numbers"], ["texts", "undef"], ["literal", "proxied"], ["frozen", "again"]]) { for (let i = 0; i < 30; i++) put(f(program.over(pair[0], 4))); for (let i = 0; i < 10; i++) put(f(program.mixed(pair, 5))); for (let i = 0; i < 10; i++) put(f(program.over(pair[1], 4))); lines.push(pair.join("+") + " " + hash); if (pair[0] === "wide") program.collect(); } }
{ let s = ""; const it = program.over("again", 5); for (const x of it) { s += x; program.change(99); } lines.push("changed " + s); for (let i = 0; i < 60; i++) { const f = new Function("it", "let s = ''; for (const x of it) s += x; return s;"); s = f(program.over("literal", 3)) + f(program.over("wide", 2)); if (i % 20 === 19) program.collect(); } lines.push("fresh " + s); }
return lines.length + "\\n" + lines.join("\\n");`;
for (let turn = 0; turn < 2; turn++) console.log(new Function("program", hidden(text))(program));
