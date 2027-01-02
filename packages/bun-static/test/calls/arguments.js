// Lists that become arguments, with callees that may change those lists meanwhile.

import { check, log, runWith } from "./harness.js";

let list;
const clears = { valueOf: () => log("valueOf", (list.fill(100), (list.length = 0))) };
const lists = [
  () => [],
  () => [1, , 3],
  () => [1, 2, 3, 4],
  () => [1, 2, 3, 4, 5],
  () => [1, 2, 3, 4, , 6],
  () => [1, -0, 0, NaN, 5, 6],
  () => [1, 2, clears, 4, 5, 6, "7"],
  () => Object.freeze([1, 2, 3, 4, 5, 6]),
  () => Array.from({ length: 1500 }, (_, n) => n),
];
class Base {
  constructor(...args) {
    this.args = [args, new.target.name];
  }
}
class Derived extends Base {}
function Plain(a, b, c, d, e) {
  this.args = [a, e, arguments.length];
}
class FromPlain extends Plain {}
const callees = {
  rest: (...args) => (list.fill(0), args),
  some: (a, b, ...args) => (list.fill(0), args),
  defaults: (a, { x = (list.length = 0) } = {}, c, d, e, f) => [a, c, d, e, f],
  arguments() {
    list.fill(0);
    return [arguments[5], arguments.length];
  },
  forwards() {
    list.fill(0);
    return Array.of.apply(null, arguments);
  },
  *generator(...args) {
    yield args;
  },
  bound: Array.of.bind(null, 0),
  proxy: new Proxy(() => {}, { apply: (f, self, args) => (list.fill(0), args) }),
  max: Math.max,
  min: Math.min,
  push: Array.prototype.push,
  unshift: Array.prototype.unshift,
  Array,
  Derived,
  Plain,
  FromPlain,
  nothing: undefined,
  object: {},
};
const receivers = [
  () => [0],
  () => list,
  () => Object.freeze([]),
  () => Object.defineProperty({}, 0, { set: () => log("set", (list.length = 0)) }),
];
const calls = [
  f => f(...list),
  f => f(0, ...list),
  f => new f(...list),
  (f, self) => f.call(self, ...list),
  (f, self) => f.apply(self, list),
  (f, self) => Reflect.apply(f, self, list),
];
/** Long lists would only fill the output. */
const shortly = x => (JSON.stringify(x?.next?.() ?? x) ?? "").replace(/(?<=.{40}).+(?=.{40})/, s => `<${s.length}>`);

runWith(
  {
    nothing() {},
    elements: () => Object.defineProperty(Array.prototype, 4, { value: "inherited", writable: true }),
    iterator() {
      Array.prototype[Symbol.iterator] = function* () {
        for (let n = this.length; n--;) yield this[n];
      };
    },
  },
  () => {
    for (const make of lists) {
      for (const receiver of receivers)
        check("push", () => {
          list = make();
          const self = receiver();
          return shortly([self.push(...list), self, list]);
        });
      for (const name in callees)
        for (const receiver of name === "push" ? receivers : [receivers[0]])
          for (const call of calls)
            check(name + calls.indexOf(call), () => {
              list = make();
              const self = receiver();
              return shortly(call(callees[name], self)) + shortly(self);
            });
    }
  },
);
