// What packages do while they load: they look at their host, and use the helpers of transpilers.

import { inherits } from "node:util";
import { pick, record, repeat, text } from "../common.js";

const { hasOwnProperty, toString } = Object.prototype;
const uncurried = f => Function.prototype.call.bind(f);
const [slice, tagOf] = [Array.prototype.slice, toString].map(uncurried);

function look(root, n) {
  const names = ["window", "document", "define", "Symbol", "Map", "Promise", "Buffer", "process", "BigInt"];
  const found = names.filter(name => name in root && typeof root[name] !== "undefined");
  root[Symbol.for("state")] ??= { version: n };
  return [found, root.window, root.Object === Object, typeof document, /native code/.test(Object.keys.toString())];
}
function exportAll(from, to) {
  Object.defineProperty(to, "__esModule", { value: true });
  Object.defineProperty(to, Symbol.toStringTag, { value: "Module" });
  for (const key in from) {
    if (key === "default" || hasOwnProperty.call(to, key)) continue;
    const { enumerable } = Object.getOwnPropertyDescriptor(from, key);
    Object.defineProperty(to, key, { enumerable, get: () => from[key] });
  }
  return to;
}
function assign(to) {
  for (let n = 1; n < arguments.length; n++)
    for (const key in arguments[n]) if (hasOwnProperty.call(arguments[n], key)) to[key] = arguments[n][key];
  return to;
}
function extend(Parent, members) {
  function Child() {
    if (!(this instanceof Child)) throw new TypeError("Cannot call a class as a function");
    const self = (Parent !== null && Parent.apply(this, arguments)) || this;
    self.rest = slice(arguments, 1).concat([].slice.call(arguments));
    return self;
  }
  Object.setPrototypeOf(Child, Parent);
  Child.prototype = Object.create(Parent.prototype, { constructor: { value: Child, writable: true } });
  assign(Child.prototype, members);
  return Child;
}
function load(n) {
  function Base(options) {
    this.options = assign({}, record(n), options);
  }
  function Failure(message) {
    Error.call(this, message);
    Error.captureStackTrace(this, this.constructor);
    ((this.name = this.constructor.name), (this.message = message));
  }
  inherits(Failure, Error);
  const exports = { Base, Failure, Kind: {} };
  for (let k = 0; k < 120; k++) exports.Kind[(exports.Kind["kind" + k] = k)] = "kind" + k;
  for (const name of Object.keys(exports.Kind))
    exports[name] = Base.prototype[name] = function () {
      return this.options;
    };
  exports.Child = extend(Base, { toString: () => text(n), valueOf: () => n });
  Object.defineProperty(exports.Child, "name", { value: text(n), configurable: true });
  return exportAll(Object.freeze(exports), {});
}

await repeat(30, n => {
  const { Child, Failure } = load(n);
  const child = Reflect.construct(Child, [record(n + 1), look(pick([globalThis, global], n), n)]);
  for (const value of [child, new Failure(text(n)), [n], /a/, new Date(n), null, n, text(n), load, new Map()])
    (tagOf(value), Object(value) === value, Object.isExtensible(value), Object.isFrozen(value), "" + value);
  const copy = { ...child, ...child.kind1(), [Symbol("id")]: n };
  const { rest, ...others } = copy;
  (delete copy.options, Reflect.has(others, "n"), Reflect.set(others, "n", rest), Reflect.getPrototypeOf(others));
});
