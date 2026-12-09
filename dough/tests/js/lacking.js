// Names that numbers, texts and truths do not have, until they do
let serial = 0;
const values = { truth: [true, false], whole: [1, 0], fraction: [0.5, NaN], text: ["a", ""], mixed: [true, 2, "x", 0.5], objects: [3, { then: 1 }, false, { then: 2, more: 3 }], big: [1, 2n, Symbol.iterator] };
const spoil = [
  () => {},
  n => (Boolean.prototype[n] = 5),
  n => (Number.prototype[n] = 6),
  n => (String.prototype[n] = 7),
  n => (Object.prototype[n] = 8),
  n => Object.defineProperty(Object.prototype, n, { get() { "use strict"; return typeof this; }, configurable: true }),
  n => Object.setPrototypeOf(Number.prototype, { [n]: 9 }),
  n => Object.setPrototypeOf(Boolean.prototype, new Proxy({}, { get: (_, k) => String(k) })),
];
const mend = n => {
  for (const it of [Boolean, Number, String, Object]) delete it.prototype[n];
  for (const it of [Boolean, Number]) Object.setPrototypeOf(it.prototype, Object.prototype);
};
for (const [name, all] of Object.entries(values)) {
  for (const body of ["return v.K;", "return v && v.K !== undefined ? 1 : 2;", "let s = 0; for (let i = 0; i < 3; i++) { if (i === 1) act(); s += v.K === undefined ? 1 : 10; } return s;", "return (v > 0).K;", "return (v + '').K;", "v = v.K; return v;", "let r; for (let i = 0; i < 3; i++) { r = i & 1 ? i > 0 : v; if (r && r.K !== undefined) return r.K; } return -1;"]) {
    const seen = [];
    for (const it of spoil) {
      const key = name === "objects" ? "then" : "k" + ++serial, f = new Function("v", "act", `/* ${++serial} */` + body.replaceAll("K", key));
      const call = (v, act) => { try { return String(f(v, act)); } catch (e) { return e.name; } };
      for (let r = 0; r < 60; r++) call(all[r % all.length], () => {});
      seen.push(call(all[0], () => it(key)));
      it(key);
      for (const v of [...all, null, undefined, {}, [], 7, "t", true]) seen.push(call(v, () => {}));
      mend(key);
    }
    console.log(name, seen.join().split("").reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 0));
  }
}
const names = ["length", "toString", "constructor", "valueOf", "__proto__", "at"];
for (const n of names) { const f = new Function("v", `return typeof v.${n}`); let s = ""; for (let r = 0; r < 60; r++) s = [true, 1, "abc", 0.5].map(f).join(); console.log(n, s); }
