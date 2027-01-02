// Only the list of a call's arguments, or only a closure on the stack, has an object while the callee allocates.
const make = n => ({ text: "item " + n, list: [n] });
const show = all => all.map(item => item?.text + item?.list).join();
const rest = (...all) => show(all);
function listed() {
  return show([...arguments]);
}
function named(a, b, c, d, e, f = make(-1), g = make(-2)) {
  return show([make(0), a, b, c, d, e, f, g]);
}
function* yielding(...all) {
  yield show(all);
}
class Base {
  constructor(...all) {
    this.text = show(all);
  }
}
class Derived extends Base {
  constructor(n) {
    super(0, 1, 2, 3, make(n), make(n + 1));
  }
}
const callees = [rest, listed, named, rest.bind(0, make(1)), new Proxy(rest, {}), (...all) => [...yielding(...all)][0]];
const classes = [Base, class extends Base {}, Base.bind(0, 1), new Proxy(Base, {})];
function twice(f) {
  let text = "";
  for (let n = 0; n < 2; n++)
    try {
      text += show([make(n)]) + f(n);
    } catch (e) {
      text += e.text;
    }
  return text;
}

const cases = [
  n => rest(0, 1, 2, 3, make(n), make(n + 1)),
  n => named(0, 1, 2, 3, make(n), undefined, make(n + 1)),
  n => callees[n % callees.length](0, 1, 2, 3, make(n), make(n + 1)) + 1,
  n => callees[n % callees.length].call(0, 1, 2, 3, 4, make(n), make(n + 1)) + 1,
  n => new Base(0, 1, 2, 3, make(n), make(n + 1)).text,
  n => new classes[n % classes.length](0, 1, 2, 3, make(n), make(n + 1)).text,
  n => new Derived(n).text,
  n => yielding(0, 1, 2, 3, make(n), make(n + 1)).next().value,
  n => show(Array.of(0, 1, 2, 3, make(n), make(n + 1))),
  n => show([].concat(0, 1, 2, 3, make(n), [make(n + 1)])),
  n => rest(0, 1, 2, 3, make(n), make(rest(0, 1, 2, 3, make(n + 1)))),
  n => {
    const item = make(n);
    return twice(k => show([make(k), item])) + 1;
  },
  n => {
    const item = make(n);
    const f = k => {
      if (k) throw make(show([item]));
      return show([make(k), item]);
    };
    let text = show([make(0)]);
    for (let k = 0; k < 3; k++) text += show([make(k)]) + (k === n % 3 ? "" : twice(f));
    try {
      return text + f(n & 1);
    } catch {
      return text + show([make(1)]) + twice(f);
    }
  },
  n => {
    const item = make(n);
    return [1, 2, 3].map(k => show([make(k), item])).join();
  },
];
for (const run of cases) {
  let hash = 0;
  for (let n = process.argv.length & 0; n < 300; n++) for (const c of run(n)) hash = (hash * 31 + c.charCodeAt(0)) | 0;
  console.log(hash);
}
