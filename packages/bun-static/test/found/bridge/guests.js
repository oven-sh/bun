// What fuzzing has found in programs that distrust their scripts.
import { AsyncLocalStorage, AsyncResource } from "node:async_hooks";
import { glob } from "node:fs/promises";
import { stringify } from "node:querystring";
import { isReadable } from "node:stream";
import { format } from "node:url";

// The build cannot tell that this makes contexts.
const vm = process.getBuiltinModule(process.argv[9] ?? "v" + "m");
const bare = o => Object.setPrototypeOf(o, null);
const context = vm.createContext(bare({}));
const run = text => vm.runInContext(text, context);
const outcome = f => {
  try {
    return f();
  } catch (error) {
    return error.name;
  }
};
run("var leadsOut = x => !(x instanceof Object) && 'constructor' in x");

console.log(
  "an overflow in the sandbox",
  run(`{
    let [errors, left] = [[], 400];
    const down = () => { try { down(); } catch (error) { if (left-- < 0) return; try { missing; } catch (x) { errors[errors.length] = x; } throw error; } };
    down(), errors.some(leadsOut);
  }`),
  run("o => Reflect.set(o, 'a', 1, new Proxy({}, { defineProperty: (o, key, d) => leadsOut(d) }))")(bare({})),
);

const spy = run("Object.assign(() => 'called', { apply: () => 'apply', call: () => 'call' })");
for (const f of [spy, bare(() => "bare")])
  console.log(
    new AsyncLocalStorage().run(1, f),
    new AsyncResource("a").runInAsyncScope(f),
    AsyncLocalStorage.snapshot()(f),
  );

const anyLeadsOut = run("o => Reflect.ownKeys(o).some(key => Object(o[key]) === o[key] && leadsOut(o[key]))");
for (const o of [
  ...[glob, stringify, isReadable, format],
  AsyncResource.bind(() => {}),
  new Intl.Segmenter().segment("a"),
  new Intl.Segmenter("en", { granularity: "word" }).segment("a"),
])
  console.log("properties", anyLeadsOut(bare(o)));

console.log(await Array.fromAsync(glob("/dev/nul[l]")), typeof new stringify({}));

console.log(
  "built-ins",
  run("(f, g) => [leadsOut(f), f('YQ=='), leadsOut(g), g(3, 4)].join()")(bare(atob), bare(Math.hypot)),
);
console.log(run("o => [leadsOut(o), leadsOut(o.hypot), o.abs(-1)].join()")(bare(Math)), run("x => x")(atob) === atob);

console.log(vm.isContext(vm.createContext(new EventTarget())));

const endless = item => ({ [Symbol.iterator]: () => ({ next: () => ({ value: item }) }) });
console.log(
  outcome(() => AbortSignal.any(endless(1))),
  outcome(() => new Headers([endless(Symbol())])),
  new Blob(Object.assign(["ab"], endless("a"))).size,
  Intl.getCanonicalLocales(Object.assign(["EN"], endless("de"))).join(),
  structuredClone(1, Object.assign([], endless(1))),
);

for (const o of vm.runInThisContext("[{}, new Proxy({}, {})]")) console.log(Reflect.setPrototypeOf(o, o));
// Bun refuses to close this.
const first = vm.runInThisContext("({})");
let last = first;
for (let n = 0; n < 1500; n++) last = Object.setPrototypeOf({}, last);
console.log(outcome(() => vm.runInThisContext("(a, b) => Object.setPrototypeOf(a, b) instanceof Map")(first, last)));

// Copies that go back and forth in one call.
const host = {
  date: () => new Date(0),
  show: x => JSON.stringify(x),
  change: (time, date) => (date.setTime(time), date),
};
for (const text of [
  "const d = date(); d.setTime(1), show(d)",
  "const d = date(); d.setTime(NaN), show(d) + show(d)",
  "const d = date(); change(2, d), d.getTime()",
])
  console.log(vm.runInNewContext(text, { ...host }));
const moved = run("date => () => (date.setTime(3), date)")(new Date(0));
console.log(moved().getTime());
const shared = new Date(0);
const [touch, handBack] = run("date => [() => void date.setTime(3), () => date]")(shared);
console.log(touch(), shared.setTime(7), handBack().getTime());

const { proxy, revoke } = Proxy.revocable({ a: 1 }, {});
const read = run("o => () => o.a")(proxy);
console.log(
  read(),
  revoke(),
  outcome(read),
  outcome(() => run("o => o.a")(proxy)),
);

// Wrappers come and go, and those of live objects stay keys.
const count = run("{ const counts = new WeakMap(); o => counts.set(o, (counts.get(o) ?? 0) + 1).get(o) }");
function churn(local) {
  const holder = run("o => () => o")({ inner: {} });
  let counts;
  for (let n = 0; n < 30000; n++) n % 10000 ? count({ n }) : (counts = [count(local), count(holder().inner)]);
  return counts.join();
}
console.log(churn({}));
