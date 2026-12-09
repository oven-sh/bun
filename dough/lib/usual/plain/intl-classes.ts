"use dough";
// The classes of Intl as values
import { supportedLocalesOf } from "./intl-locale.ts";

const hidden = value => ({ value, writable: true, configurable: true });

/** `methods` get what `make` has made first. `bound` is the name of a getter that gives a function which is bound to it. */
export function classFor(name, length, isCallable, make, methods, bound) {
  const inside = new WeakMap(), fixed = new WeakMap();
  const of = (it, method) => {
    if (!inside.has(it)) throw new TypeError(`Intl.${name}.prototype.${method} called on value that's not a${/^[AEIOU]/.test(name) ? "n" : ""} ${name}`);
    return inside.get(it);
  };
  const made = $$function("Function", name, length, true, (on, args, target) => {
    if (target === undefined && !isCallable) throw new TypeError(`calling ${name} constructor without new is invalid`);
    const it = target === undefined ? Object.create(made.prototype) : on;
    inside.set(it, make(args[0], args[1]));
    return it;
  }, "", 0, 0);
  const { prototype } = made;
  delete prototype.constructor;
  for (const [key, run] of Object.entries(methods)) {
    const boundTo = it => fixed.get(it) ?? fixed.set(it, $$function("Function", "", run.length - 1, false, (on, args) => run(of(it, key), ...args), "", 0, 0)).get(it);
    if (key === bound) Object.defineProperty(prototype, key, { get: $$function("Function", "get " + key, 0, false, on => (of(on, key), boundTo(on)), "", 0, 0), configurable: true });
    else Object.defineProperty(prototype, key, hidden($$function("Function", key, run.length - 1, false, (on, args) => run(of(on, key), ...args), "", 0, 0)));
  }
  Object.defineProperties(prototype, { constructor: hidden(made), [Symbol.toStringTag]: { value: "Intl." + name, configurable: true }, [Symbol.for("nodejs.util.inspect.custom")]: hidden(() => $$lacking()) });
  Object.defineProperties(made, { prototype: { writable: false }, supportedLocalesOf: hidden($$function("Function", "supportedLocalesOf", 1, false, (on, args) => supportedLocalesOf(...args), "", 0, 0)) });
  return $$shownAsClass(made);
}
