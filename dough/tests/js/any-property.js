// Properties by names in all forms, of objects of all kinds, in no order
let seed = 7, sum = 0;
const random = n => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0, (seed >>> 8) % n);
const mix = v => { const t = typeof v === "symbol" ? "sym" : typeof v === "function" ? "fn" : typeof v === "object" && v !== null ? "obj" : String(v); for (let i = 0; i < t.length; i++) sum = (Math.imul(sum, 31) + t.charCodeAt(i)) | 0; };
const texts = ["a", "bb", "type", "toString", "length", "x y", "constructor", "name", "k1", "k2", "k3", "k4", "k5", "k6", "value", "on", "12", "0", "-0", "é", "中文"];
const symbols = [Symbol("s"), Symbol.iterator, Symbol.toStringTag];
const forms = [s => s, s => ("_" + s).slice(1), s => s.length < 2 ? s : s.slice(0, 1) + s.slice(1), s => [...s].join(""), s => JSON.parse(JSON.stringify(s))];
const kept = texts.map(s => ("_" + s).slice(1));
const name = () => { const r = random(40); return r === 0 ? symbols[random(3)] : r < 6 ? kept[random(kept.length)] : forms[random(forms.length)](texts[random(texts.length)]); };
class A { constructor() { this.a = 1; } get k1() { return "gA"; } set k2(v) { this.two = v; } k3() {} }
class B extends A { constructor() { super(); this.bb = 2; } }
const protos = () => [null, Object.prototype, { type: "k4", value: "type", on: "a", k4: 4 }, Object.create(null, { bb: { value: "fixed" }, a: { set(v) { this.got = v; } } }),
  new Proxy({}, { get: (_, k) => "p" + String(k), has: () => true }), A.prototype, Object.create({ k5: "up", name: "k6" })];
let above = protos();
function make() {
  switch (random(9)) {
    case 0: return {};
    case 1: return new A();
    case 2: return new B();
    case 3: return [1, 2];
    case 4: return function () {};
    case 5: return { [name()]: 1, [name()]: 2 };
    case 6: { const o = Object.create(above[random(above.length)]); for (let i = random(3) * 70; i > 0; i--) o["m" + i] = i; return o; }
    default: return Object.create(above[random(above.length)]);
  }
}
const get = (o, k) => o[k], set = (o, k, v) => { o[k] = v; }, has = (o, k) => k in o, own = (o, k) => Object.hasOwn(o, k), lose = (o, k) => delete o[k];
const fixed = [o => o.type, o => o.value, o => o.on, o => o.k4, o => o.name, o => o.k1, o => o.a, o => o.k5];
const puts = [(o, v) => { o.type = v; }, (o, v) => { o.k2 = v; }, (o, v) => { o.k6 = v; }, (o, v) => { o.a = v; }];
const all = Array.from({ length: 48 }, make);
for (let i = 0; i < 160000; i++) {
  const at = random(all.length), o = all[at], k = name(), op = random(16);
  try {
    switch (op) {
      case 0: all[at] = make(); break;
      case 1: case 2: mix(get(o, k)); break;
      case 3: case 4: if (k !== "length") set(o, k, texts[random(texts.length)]); break;
      case 5: mix(has(o, k)); break;
      case 6: mix(own(o, k)); break;
      case 7: if (typeof o !== "function" || (k !== "name" && k !== "length")) mix(lose(o, k)); break;
      case 8: if (k !== "length") Object.defineProperty(o, k, random(2) ? { value: i & 7, writable: !!random(2), enumerable: true, configurable: true } : { get() { return "g"; }, configurable: true }); break;
      case 9: case 10: mix(fixed[random(fixed.length)](o)); break;
      case 11: puts[random(puts.length)](o, i & 15); break;
      case 12: mix(Object.keys(o).length); break;
      case 13: if (random(200) === 0) above = protos(); else if (random(100) === 0) Object.setPrototypeOf(o, above[random(above.length)]); break;
      case 14: if (random(50) === 0) { const p = above[2 + 4 * random(2)]; random(2) ? p[k] = texts[random(texts.length)] : delete p[k]; } break;
      case 15: { let n = 0; for (const each in o) if (n++ < 3) mix(each), mix(o[each]); } break;
    }
  } catch (e) { mix("E"); }
  if (i % 20000 === 0) console.log(i, sum);
}
console.log(sum);
