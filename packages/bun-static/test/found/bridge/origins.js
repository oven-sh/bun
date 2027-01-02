// What is made for a function of another realm belongs to that realm.
import vm from "node:vm";

const context = vm.createContext({});
const inside = code => vm.runInContext(code, context);
const isInside = inside("x => x instanceof Object");

const { bind } = Function.prototype;
const then = bind.call(inside("(x, f, g) => f([x, f instanceof Function, g instanceof Function].join())"), null, 1);
const Bound = bind.call(inside("(class A { constructor(x) { this.x = x; } })"), null, 2);
console.log("bound", [then, Bound, bind.call(then), bind.call(() => {})].map(isInside), then.name, then.length);
console.log(Bound, bind.call(inside("(function named() {})")));
console.log(new Bound().x, inside("C => [new C().x, C.name, C.length, Reflect.ownKeys(C)].join()")(Bound));
console.log(inside("f => f")(then) === then, inside("f => Object.isFrozen(Object.freeze(f))")(Bound));
console.log(inside("f => { try { new f(); } catch (error) { return error.name; } }")(then));
for (const f of [then, bind.call(then), Object.setPrototypeOf(bind.call(then), null)])
  inside("async then => await { then }")(f).then(text => console.log("awaited", text));

class Base {
  x = 1;
}
const construct = inside("(C, target) => Reflect.construct(C, [], target)");
for (const code of [
  "(function () {}).bind()",
  "Object.assign(function () {}, { prototype: 1 })",
  "new Proxy(Object.bind(), {})",
])
  for (const C of [function () {}, Base, class extends Base {}]) {
    const made = [construct(C, inside(code)), Reflect.construct(C, [], inside(code))];
    console.log("instance", made.map(isInside), made[1].x);
  }
const ofMainRealm = vm.runInThisContext("(function () {}).bind()");
console.log(Object.getPrototypeOf(Reflect.construct(Base, [], ofMainRealm)) === Object.prototype);

// Bound functions and proxies of either realm may lie in between.
const layers = [f => bind.call(f), f => new Proxy(f, {}), inside("f => f.bind()"), inside("f => new Proxy(f, {})")];
const awaiters = [inside, vm.runInThisContext].map(run => run("async then => await { then }"));
const tests = inside("(x, C) => { try { return x instanceof C; } catch (error) { return error.name; } }");
const realms = [];
for (const layer of layers) {
  const F = inside("(function (f) { f?.(f instanceof Function); })");
  const C = bind.call(layer(F));
  console.log("layered", isInside(construct(inside("Array"), C)), tests(new F(), C));
  realms.push(...awaiters.map(wait => wait(C)));
}
realms.push(awaiters[0](bind.call(layers[3](f => f(isInside(f))))));
Promise.all(realms).then(list => process.on("exit", () => console.log(list.join())));
for (const f of [() => {}, vm.runInThisContext("() => {}")]) {
  Object.setPrototypeOf(f, null);
  console.log([f, inside("f => new Proxy(f, {})")(f)].map(target => Object.getPrototypeOf(bind.call(target)) === null));
}

// Each call sees the bound values as they are then.
const [date, pattern, url] = [new Date(1), /a/g, new URL("http://a/")];
const calls = [
  bind.call(inside("(function () { this.setTime(this.getTime() + 1); })"), date),
  bind.call(inside("(n, x) => x.lastIndex += n"), null, 1, pattern),
  bind.call(inside("x => x.pathname += 'c'"), null, url),
];
(date.setTime(5), (pattern.lastIndex = 3), (url.pathname = "/b"));
for (const call of calls) call();
console.log("current", +date, pattern.lastIndex, url.href, calls.map(isInside));
console.log(isInside(construct(inside("Array"), calls[0])));

const listener = inside(
  "var seen = []; () => ({ then: (f, g) => seen.push(typeof f, g instanceof Function, g.name, g.length) })",
);
const target = new EventTarget();
for (const x of [listener, inside("handleEvent => ({ handleEvent })")(listener)]) target.addEventListener("a", x);
for (const code of [
  "f => { const { proxy, revoke } = Proxy.revocable(() => (revoke(), f()), {}); return proxy; }",
  "f => () => ({ get then() { return (seen.push('get'), f().then); } })",
])
  target.addEventListener("a", inside(code)(listener));
target.addEventListener("a", inside("async () => { throw 'rejected'; }"));
process.on("uncaughtException", error => setTimeout(() => console.log(error)));
target.dispatchEvent(new Event("a"));
console.log("listener", inside("seen.join()"));
