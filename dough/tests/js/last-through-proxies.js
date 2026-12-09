"use strict";
// A call in last place goes through a proxy that has nothing to say to it.
const over = handler => () => {
  const f = new Proxy(n => (n ? f(n - 1) : "end"), handler);
  return f;
};
const by = call => () => {
  const f = new Proxy(n => (n ? call(f, n - 1) : "end"), {});
  return f;
};
let gets = 0;
const ways = {
  bare: over({}),
  frozen: over(Object.freeze({})),
  other: over({ get() {}, construct() {} }),
  unset: over({ apply: undefined }),
  trap: over({ apply: (target, self, list) => target(...list) }),
  reflect: over(Reflect),
  getter: over({ get apply() { gets++; } }),
  inherited: over(Object.create({ get apply() { gets++; } })),
  instance: over(new (class {})()),
  proxy: over(new Proxy({}, {})),
  call: by((f, n) => f.call(null, n)),
  apply: by((f, n) => f.apply(null, [n])),
  reflected: by((f, n) => Reflect.apply(f, null, [n])),
  spread: by((f, n) => f(...[n])),
  nested() {
    let f = n => (n ? g(n - 1) : "end");
    for (let i = 0; i < 20; i++) f = new Proxy(f, {});
    const g = f;
    return f;
  },
  bound() {
    const f = new Proxy(n => (n ? f(n - 1) : "end"), {}).bind(null);
    return f;
  },
  ofBound() {
    const f = new Proxy((n => (n ? f(n - 1) : "end")).bind(null), {});
    return f;
  },
  method() {
    const o = { f: new Proxy(function (n) { return n ? this.f(n - 1) : "end"; }, {}) };
    return n => o.f(n);
  },
};
for (const name in ways) {
  try {
    console.log(name, ways[name]()(200000));
  } catch (e) {
    console.log(name, e.name);
  }
}
const deep = (n, f) => (n ? [deep(n - 1, f)][0] : f());
function tell(f) {
  try {
    console.log(deep(3000, f));
  } catch (e) {
    console.log(e.name, e.message);
  }
}
gets = 0;
const counted = new Proxy(() => gets, { get apply() { gets++; } });
tell(() => counted());
const revocable = Proxy.revocable(() => 1, {});
tell(() => revocable.proxy());
revocable.revoke();
tell(() => revocable.proxy());
const ofClass = new Proxy(class {}, {}), ofObject = new Proxy({}, {}), plain = new Proxy(() => "own", {});
tell(() => ofClass());
tell(() => ofObject());
Object.prototype.apply = () => "inherited";
tell(() => plain());
delete Object.prototype.apply;
tell(() => plain());
const sloppy = new Proxy((0, eval)("(function () { return typeof this + arguments.length; })"), {});
tell(() => sloppy(1, 2));
tell(() => sloppy.call(1));
