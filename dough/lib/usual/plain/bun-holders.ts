"use dough";
// What Bun keeps functions in, as values
export const native = (name, length, run) => $$function("Function", name, length, false, (on, args) => run(...args), "", 0, 0);

export const format = (parse, writes) => (writes ? { parse: native("parse", 1, parse), stringify: native("stringify", 3, () => $$lacking()) } : { parse: native("parse", 1, parse) });

export function maker(name, length, make, test, statics) {
  const made = $$library(name, length, make, undefined, test, statics);
  $$unordered(made);
  return made;
}
