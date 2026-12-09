// What compiled code takes for granted about arrays and functions is taken back for those that it concerns.
function callIt(f, x) { return f.call(null, x); }
function applyIt(f, x) { return f.apply(null, [x]); }
function isA(v, c) { return v instanceof c; }
function hole(a) { return a[1]; }
function put(a, v) { a[a.length] = v; return a.length; }
const plain = x => x + 1;
class A {}
function warm() {
  let n = 0;
  for (let i = 0; i < 2000; i++) n += callIt(plain, i) + applyIt(plain, i) + isA(new A(), A) + (hole([1, , 3]) ?? 0) + put([1], 2);
  return n;
}
const out = [warm()];
const made = () => function (x) { return x * 2; };
for (let i = 0; i < 3; i++) {
  const f = made();
  f.call = () => "own call " + i;
  out.push(callIt(f, 1), applyIt(f, 1));
}
class Odd { static [Symbol.hasInstance](v) { return v === 5; } static apply() { return "static apply"; } }
class Odder extends Odd {}
out.push(isA(5, Odd), isA(new Odd(), Odd), isA(new Odder(), Odder), isA(5, Odder), applyIt(Odder, 1), warm());
const moved = made();
moved.tag = 1;
Object.setPrototypeOf(moved, { call: () => "moved" });
out.push(callIt(moved, 1), warm());
Object.create(new Proxy({}, {}));
Object.create("abc".constructor("abc") && new String("abc"));
function Listy() {}
Listy.prototype = [7, 8, 9];
out.push(new Listy()[1], warm());
class Base {}
class Derived extends Base {}
out.push(isA(new Derived(), Derived));
Object.defineProperty(Base, Symbol.hasInstance, { value: () => false });
out.push(isA(new Derived(), Derived), warm());
const asynchronous = async x => x;
Object.getPrototypeOf(asynchronous).call = () => "async call";
out.push(callIt(asynchronous, 1), warm());
class Sub extends Array {}
const sub = new Sub(3);
out.push(hole(sub));
Sub.prototype[1] = "inherited";
out.push(hole(sub), hole([1, , 3]), warm());
const reparented = [1, , 3];
Object.setPrototypeOf(reparented, new Proxy([], { get: (t, k) => "trap " + String(k) }));
out.push(hole(reparented), warm());
console.log(out.join("\n"));
