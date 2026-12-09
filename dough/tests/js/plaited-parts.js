// Long texts that are parts or sums of others, kept in fields and variables, and read unit by unit.
const narrow = Array.from({ length: 900 }, (_, k) => `line ${k} of many;`).join("\n"), wide = narrow.replace("many", "mä ny") + "\u{1f600}";
const kinds = [s => s, s => s.slice(1), s => s.slice(300, -300), s => s + "\0", s => "a" + s + s.slice(5000), s => (s + s).slice(s.length >> 1), s => s.slice(7).slice(9), s => s.slice(0, 200), s => ""];
const all = [narrow, wide].flatMap(s => kinds.map(kind => () => kind(s)));
class Reader {
  constructor(input) { this.input = input; this.pos = 0; }
  next() { return this.pos < this.input.length ? this.input.charCodeAt(this.pos++) : -1; }
  peek() { return this.input[this.pos]; }
  point() { return this.input.codePointAt(this.pos); }
  cut() { const c = this.input.charCodeAt(0); this.input = this.input.slice(97); return c; }
  grow(c) { this.input += c; return this.input.length; }
}
class Large extends Reader { constructor(input) { super(input); for (let k = 0; k < 40; k++) this["f" + k] = k; this.other = input; } last() { return this.other.charCodeAt(this.other.length - 1); } }
const closed = input => { let pos = 0; return { next: () => (pos < input.length ? input.charCodeAt(pos++) : -1), swap: s => { input = s; pos = 0; }, text: () => input }; };
const sum = next => { let h = 0; for (let c = next(); c >= 0; c = next()) h = (h * 31 + c) | 0; return h; };
for (let round = 0; round < 2; round++) {
  console.log(all.map(make => { const it = new Reader(make()); return sum(() => it.next()) + (it.input === make() ? "" : "changed"); }).join());
  console.log(all.map(make => { const it = new Large(make()); return sum(() => it.next()) + it.last() + (it.other === it.input ? "" : "changed"); }).join());
  console.log(all.map(make => { const it = closed(make()); const a = sum(it.next); it.swap(make().slice(11)); return a + sum(it.next) + (it.text() === make().slice(11) ? "" : "changed"); }).join());
  console.log(all.map(make => { const it = new Reader(make()); let h = 0; while (it.input.length > 0) h = (h * 31 + it.cut()) | 0; return h; }).join());
  console.log(all.map(make => { const it = new Reader(make()); let h = 0; for (let k = 0; k < 3000; k++) h += it.grow(k & 7); return h + it.input.slice(-9); }).join());
  console.log(all.map(make => { const it = new Reader(make()); let s = ""; for (; it.pos < 3000; it.pos += 3) s += it.peek() + it.point(); return s.length + s.slice(-12); }).join());
  console.log(all.map(make => { const it = Object.freeze({ input: make(), at(i) { return this.input.charCodeAt(i); } }); let h = 0; for (let k = 0; k < 4000; k++) h = (h * 31 + (it.at(k) | 0)) | 0; return h; }).join());
  console.log([5, null, undefined, {}, [narrow], new String(narrow), Symbol.iterator].map(odd => { try { return new Reader(odd).next() + new Reader(odd).peek(); } catch (e) { return e.name; } }).join());
  const keyed = new Map(all.map((make, k) => [make(), k]));
  console.log(all.map(make => { const it = new Reader(make()); sum(() => it.next()); return keyed.get(it.input); }).join());
}
