// A script reads the same objects before and after they change.
import { createContext, Script } from "node:vm";

const read = new Script(`[o, o.inner, list, list[1]].map(x => x && [
  x.a, x.b, x.length, x[0], x[2], x["1"] === list[1], x["01"], x.inner === o.inner, "a" in x, Object.hasOwn(x, "b"),
  Object.keys(x), JSON.stringify(Object.getOwnPropertyDescriptor(x, "a")), typeof x.toString,
].map(String).join()).join(" | ")`);
const o = { a: 1, b: "é€", inner: { a: -0.5, b: null } };
const list = [true, { a: "" }, undefined];
const context = createContext({ o, list });
for (const change of [
  () => {},
  () => (o.a = "text"),
  () => (o.b = Symbol("b")),
  () => (o.b = 2n ** 70n),
  () => delete o.b,
  () => Object.setPrototypeOf(o, { b: "above" }),
  () => Object.defineProperty(o, "a", { enumerable: false }),
  () => Object.defineProperty(o, "a", { get: () => "getter" }),
  () => (o.inner = list),
  () => list.push(4),
  () => delete list[0],
  () => Object.defineProperty(list, 2, { get: () => "element", configurable: true }),
  () => (list.a = 3),
  () => (list.length = 2),
  () => Object.freeze(list[1]),
  () => (o.inner = new Proxy({}, { get: (_, key) => String(key) })),
]) {
  change();
  for (let n = 0; n < 3; n++) (console.log(read.runInContext(context)), Bun.gc(n === 1));
}
