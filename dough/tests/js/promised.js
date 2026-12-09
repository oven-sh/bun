// What is promised, or remembered by key, and then changes.
module.exports = {};
const isLate = process.env.DOUGH_PROFILE === undefined;
function show(name, f) {
  try {
    console.log(name, String(f()));
  } catch (e) {
    console.log(name, "threw", e.name);
  }
}
function sum(f) {
  let n = 0;
  for (let i = 0; i < 300; i++) n += f(i);
  return n;
}

function compacted(descriptor, read) {
  const proto = {};
  for (let i = 0; i < 20; i++) proto["k" + i] = i;
  Object.defineProperty(proto, "kept", descriptor);
  const o = Object.create(proto);
  read(o, "kept");
  read(o, "kept");
  for (let i = 0; i < 20; i++) delete proto["k" + i];
  for (let i = 0; i < 30; i++) proto["z" + i] = i;
  return read(o, "kept");
}
show("compacted", () => [compacted({ value: "a" }, o => o.kept), compacted({ get: () => "b" }, o => o.kept), compacted({ value: "c" }, (o, k) => o[k])]);

function emptyPrototype(above) {
  const proto = {};
  Object.setPrototypeOf({ x: 1 }, proto);
  return Object.setPrototypeOf(proto, above);
}
show("twins", () => {
  const above = {};
  const [a, b] = [emptyPrototype(above), emptyPrototype(above)];
  for (const proto of [a, a, b]) Object.create(proto);
  return Object.getPrototypeOf(Object.create(b)) === b;
});

show("moved", () => {
  function F() {}
  const before = Object.getPrototypeOf(new F());
  delete F.name;
  F.other = before;
  F.prototype = { q: 1 };
  return new F().q;
});

const one = () => 1;
let ticks = 0;
const side = { get tick() { return ++ticks; } };
const plain = { v: 1 };
const deep = { a: { b: 1 } };
const ns = { get a() { side.tick; return one; }, get b() { plain.v; return one; }, get c() { deep.a.b; return one; } };
const [viaA, viaB, viaC] = [() => ns.a(), () => ns.b(), () => ns.c()];
show("getter", () => [sum(viaA), ticks]);
show("getter later", () => {
  sum(viaB);
  if (isLate) Object.defineProperty(plain, "v", { get: () => ++ticks });
  return [sum(viaB), ticks];
});
show("getter throws", () => {
  sum(viaC);
  if (isLate) deep.a = null;
  return sum(viaC);
});

function mapped(v) {
  return { read: () => v, all: arguments };
}
show("arguments", () => {
  const m = mapped(1);
  sum(m.read);
  if (isLate) m.all[0] = 7;
  return sum(m.read);
});

function wrapper(seed) {
  const fixed = seed;
  var changing = seed;
  function itself() { return itself; }
  return { read: () => fixed + changing, itself, set(v) { changing = v; } };
}
show("second scope", () => {
  const first = wrapper(1);
  const before = sum(() => first.read() + Number(first.itself() === first.itself));
  const second = isLate ? wrapper(10) : first;
  second.set(20);
  return [before, sum(second.read), sum(first.read), second.itself() === second.itself];
});

const pattern = /a(b)/;
const matches = s => (pattern.test(s) ? 1 : 0);
show("compile", () => {
  const before = sum(() => matches("ab"));
  if (isLate) pattern.compile("z");
  return [before, sum(() => matches("ab"))];
});

function wide(count) {
  const names = Array.from({ length: count }, (_, i) => "f" + i);
  return new Function("v", names.map(n => `this.${n} = { v };`).join(""));
}
for (const count of [70, 300]) {
  const Wide = wide(count);
  show("wide " + count, () => {
    const all = [];
    sum(i => all.push(new Wide(i)));
    Bun.gc(true);
    sum(i => [{ v: -1 }, { v: i }].length);
    return sum(i => Object.values(all[i]).reduce((n, each) => n + each.v, 0));
  });
}

// Somebody remembers that a property can be written, and then it is watched.
{
  const dictionary = proto => {
    const o = Object.create(proto);
    o.gone = 1;
    for (const name of ["a", "m", "z"]) o[name] = () => 1;
    delete o.gone;
    return o;
  };
  const crowd = Array.from({ length: 12 }, (_, i) => ({ ["k" + i]: i, m: 0 }));
  const name = ["m"].join("");
  const writers = {
    named: (o, v) => void (o.m = v),
    computed: (o, v, k) => void (o[k] = v),
    crowded: (o, v) => void (o.m = v),
    assigned: (o, v) => void Object.assign(o, { m: v }),
    reflected: (o, v) => void Reflect.set(o, "m", v),
    defined: (o, v) => void Object.defineProperty(o, "m", { value: v }),
    scoped: new Function("o", "v", "with (o) m = v"),
  };
  for (const [how, write] of Object.entries(writers)) {
    for (const isKnown of [false, true]) {
      const holder = dictionary(null), heir = Object.create(holder), one = holder.m;
      const inherited = new Function("o", "return o.m() // " + how + isKnown), own = new Function("o", "return o.m() * 10 // " + how + isKnown);
      if (how === "crowded") sum(i => write(crowd[i % 12], i));
      if (isKnown) sum(() => write(holder, one, name));
      const seen = [sum(() => inherited(heir) + own(holder))];
      for (const n of isLate ? [2, 3] : []) {
        write(holder, () => n, name);
        seen.push(sum(() => inherited(heir) + own(holder)));
      }
      if (seen.some((n, i) => n !== 3300 * (i + 1))) throw new Error(how + isKnown + seen);
      show("written " + how + " " + isKnown, () => seen);
    }
  }
  const global = (0, eval)("function steady() { return 1; } var set = v => { steady = v; }; set(steady), set(steady), [() => steady(), set]");
  show("written global", () => [sum(global[0]), isLate && (global[1](() => 2), sum(global[0])), isLate && (global[1](() => 3), sum(global[0]))]);
}
