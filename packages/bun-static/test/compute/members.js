// Random reads and changes by computed key, with each kind of key, of object and of side table.
let seed = process.argv.length;
const below = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n;
const mark = Symbol("mark");
const NAMES = ["a", "b", "flag", "real", "base", "", "0", "7", "-1", "07", "1.5", "-", "4294967295", "\u0131", mark];
const ODD = [-0, 1.5, -1, 2 ** 29, 2 ** 30, 2 ** 32, undefined, null, true, "1073741823", "1073741824"];
const WORDS = Array.from({ length: 80 }, (_, n) => `word${n}`);
function anyKey(range) {
  const n = below(range);
  return [NAMES[below(NAMES.length)], ODD[below(ODD.length)], WORDS[n], `word${n}`, `made${n}`, n, `${n}`][below(7)];
}
class Base {
  constructor(a) {
    this.a = a;
  }
}
Base.prototype.base = "inherited";
const MAKERS = [
  () => ({}),
  () => ({ a: 1, b: "b", flag: seed > 9, real: seed / 3, 7: "seven" }),
  () => Object.create(null),
  () => new Base(seed & 1),
  () => Object.create({ base: seed & 1, 0: "zero" }),
  () => {
    const o = { a: 2 };
    if (below(2)) Object.defineProperty(o, "b", { value: 3, enumerable: !below(2) });
    return below(4) ? o : Object.freeze(o);
  },
];
for (let round = 0; round < 240; round++) {
  const [o, range, out] = [MAKERS[round % MAKERS.length](), [2, 8, 30, 80][below(4)], []];
  for (let step = below(6) * range; step > 0; step--) {
    const [key, whole] = [anyKey(range), below(range) - 2 + (below(9) ? 0 : 2 ** 30)];
    out.push(o[key], +(key in o), +Object.hasOwn(o, key), o[whole], +(whole in o), o.word3);
    try {
      const action = below(8);
      if (action < 4) o[key] = below(2) ? step : `value ${step}`;
      else if (action < 5) o[whole] = step;
      else if (action < 6) o.word3 = step;
      else if (action < 7) delete o[key];
    } catch (error) {
      out.push(error.name);
    }
  }
  for (const key in o) out.push(key, o[key]);
  for (const key of ["toString", "valueOf", "missing"]) out.push(key in o, Object.hasOwn(o, key), typeof o[key]);
  try {
    out.push(JSON.stringify({ ...o }), JSON.stringify(Object.assign(MAKERS[5](), o)));
  } catch (error) {
    out.push(error.name);
  }
  console.log(out.join());
}

const fixed = { flag: seed > 9, real: seed / 3, whole: seed | 0, text: "text", 7: "seven" };
for (const key of [...Object.keys(fixed), 7, "07", "none"]) console.log(key, fixed[key], key in fixed);
console.log(Object.keys({ a: seed, b: 2 }).join(), Object.keys({}).length);
const list = Array.from({ length: 12 }, (_, n) => n + (seed & 1));
for (const key of ["0", "9", "11", "", "/", ":", "01", "\u0131", "\u01317".slice(1), "length"]) console.log(list[key]);
