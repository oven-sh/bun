// Built-in functions that copies run in place.
const vm = require("vm");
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

const keysOf = vm.runInNewContext("Object.keys");
const holder = Object.create({ concat: vm.runInNewContext("[].concat"), keyFor: vm.runInNewContext("Symbol.keyFor") });
function keys(i) {
  return keysOf({ i }) instanceof Array;
}
function concat(i) {
  return holder.concat(i) instanceof Array;
}
function keyFor(i) {
  try {
    return holder.keyFor(i);
  } catch (e) {
    return e instanceof TypeError;
  }
}
show("of another realm", () => [sum(keys), sum(concat), sum(keyFor)]);

function who() {
  return who.caller.name.length;
}
function asks() {
  return who();
}
show("caller", () => sum(asks));

let outcomes = "";
function tries(i) {
  Promise.try(() => {
    if (isLate && i > 297) throw i;
  }).then(
    () => (outcomes += i > 295 ? "+" : ""),
    () => (outcomes += "-"),
  );
  return new Error().stack.split("\n").length;
}
show("try", () => sum(tries));
setTimeout(() => console.log(outcomes));

let limit = 1;
function check(i) {
  if (i >= limit) throw new RangeError();
}
function viaTwin() {
  try {
    [0].forEach(check);
  } catch (e) {
    return e.stack.includes(".js#");
  }
  return 0;
}
show("frames", () => sum(viaTwin) + (isLate ? ((limit = 0), viaTwin()) : 0));

// prettier-ignore
const crowd = [
  class { get s() { return 0; } }, class { get s() { return 1; } }, class { get s() { return 2; } }, class { get s() { return 3; } },
  class { get s() { return 4; } }, class { get s() { return 5; } }, class { get s() { return 6; } }, class { get s() { return 7; } },
  class { get s() { return 8; } }, class { get s() { return 9; } }, class { get s() { return 10; } }, class { get s() { return 11; } },
].map(c => new c());
function amongMany(i) {
  return crowd[i % 12].s;
}
show("crowd", () => sum(amongMany));

show("revoked", () => sum(i => { const r = Proxy.revocable([], {}); r.revoke(); try { return Array.isArray(r.proxy); } catch { return 1; } }));
show("order", () => sum(i => { const f = () => {}; f.a = i; return Reflect.ownKeys(f).indexOf("a"); }));

const first = Symbol("first"), other = Symbol("other");
let key = first;
function store(o, v) {
  o[key] = v;
}
class Keyed {
  set [other](v) {
    console.log("setter", v);
  }
}
function keyed() {
  return Object.defineProperty(new Keyed(), first, { set: changesKey, configurable: true });
}
function changesKey(v) {
  key = other;
  store({}, v);
  Object.defineProperty(this, other, { value: v, writable: true, enumerable: true, configurable: true });
}
store(keyed(), 1);
store(keyed(), 2);

function second(a) {
  return a[1] + ":" + a.length;
}
function transferred(length) {
  const buffer = new ArrayBuffer(4);
  new DataView(buffer).setInt8(1, 66);
  return structuredClone(new Uint8Array(buffer, 0, length), { transfer: [buffer] });
}
show("whole", () => sum(() => second(new Uint8Array(4)).length) + (isLate ? second(transferred(0)) : ""));

const buffer = new ArrayBuffer(64);
const part = Buffer.from(buffer, 8, 16);
const many = Array.from({ length: 12 }, (_, i) => new Function("return 1 // " + i));
const kept = [];
function readsAfter(b, f) {
  const x = b[0];
  return x + b.readUInt8(f());
}
function detaches() {
  kept.push(buffer.transfer(8));
  for (let i = 0; i < 9; i++) kept.push(new Uint8Array(64).fill(99));
  return 1;
}
show("stays", () => sum(i => readsAfter(part, many[i % 12])) + (isLate ? readsAfter(part, detaches) : 0));
show("bytes", () => (isLate ? [second(transferred(2)), transferred(2).indexOf(66), transferred(4).slice(1).join(), transferred(3).fill(7).join()] : 0));
const patterns = { m([[x]]) {}, n([x = unresolvable]) {} };
function thrownBy(f) {
  try {
    f();
  } catch (e) {
    return typeof e === "object" ? 1 : 1000;
  }
}
show("rethrown", () => sum(i => thrownBy(() => patterns.m([null])) + thrownBy(() => patterns.n([]))));

{
  const named = items => Object.assign(items.slice(), { pos: 1, end: 2 });
  const own = Object.assign([1, 2], { [Symbol.iterator]: function* () { yield "own"; } });
  const made = Object.assign([1, 2], { constructor: { [Symbol.species]: function (n) { return { length: n, mine: true }; } } });
  const flat = Object.assign([1, 2], { [Symbol.isConcatSpreadable]: false });
  function sum(list) {
    let text = "";
    for (const x of list) text += x;
    const [a, b] = list;
    return text + a + b + [...list].length + JSON.stringify(list.slice(1)) + [0].concat(list).length + JSON.stringify(list.map(x => x));
  }
  let last = "";
  for (let i = 0; i < 300; i++) last = sum(named([i, 7])) + sum(/(a)(b)/.exec("ab")) + sum([i]);
  console.log(last, sum(own), sum(made), sum(flat));
  const later = named([1, 2]);
  sum(later);
  later[Symbol.iterator] = own[Symbol.iterator];
  console.log(sum(later));
  delete later[Symbol.iterator];
  Object.setPrototypeOf(later, Object.create(Array.prototype, { [Symbol.iterator]: { value: own[Symbol.iterator] } }));
  console.log(sum(later));
}
