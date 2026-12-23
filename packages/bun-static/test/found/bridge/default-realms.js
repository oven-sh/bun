// What is made for a function of another realm belongs to that realm.
import { createContext, runInContext } from "node:vm";

const context = createContext({});
const inside = text => runInContext(text, context);
const isInside = inside("x => x instanceof Object");

const bound = inside("(function () {}).bind()");
for (const target of [
  bound,
  new Proxy(bound, {}),
  new Proxy(new Proxy(bound, {}), {}),
  new Proxy(function () {}.bind(), {}),
])
  console.log(
    [Object, Array, Error, Map, class {}, function () {}].map(C => isInside(Reflect.construct(C, [], target))).join(),
  );

const { proxy, revoke } = Proxy.revocable({}, {});
const give = inside("x => ({ then: resolve => resolve(x) })");
console.log((await give(proxy)) === proxy);
revoke();
await Promise.resolve(give(proxy)).catch(error => console.log(error.name, isInside(error)));

const events = new EventTarget();
events.addEventListener("a", inside("() => ({ then: (_, report) => (globalThis.report = report) })"));
events.dispatchEvent(new Event("a"));
console.log(
  await inside("({ then: new Proxy(report, { apply: (f, self, [resolve]) => resolve(resolve instanceof Object) }) })"),
);
