// Definitions by a descriptor object that is kept and filled anew, and getters and setters of literals whose name is given a value as well: one object after the other, so that what one did is repeated on the next.
const describe = object =>
  Object.entries(Object.getOwnPropertyDescriptors(object))
    .map(
      ([name, held]) =>
        `${name}:${"value" in held ? String(held.value) : (held.get ? "get" : "") + (held.set ? "set" : "")}${held.writable ? "w" : ""}${held.enumerable ? "e" : ""}${held.configurable ? "c" : ""}`,
    )
    .join() +
  " " +
  Object.keys(object) +
  " " +
  JSON.stringify(object);
let sum = 0;
const note = (label, at, object) => {
  const line = describe(object);
  for (let i = 0; i < line.length; i++) sum = (sum * 31 + line.charCodeAt(i)) | 0;
  if (at > 37) console.log(label, at, line);
};
const shared = [
  { value: undefined, enumerable: false },
  { value: undefined, writable: true },
  { value: undefined, configurable: true },
  { value: undefined, writable: true, enumerable: true, configurable: true },
  { value: undefined, enumerable: false, configurable: true, writable: true },
  { value: undefined, configurable: false },
  { enumerable: false },
  { writable: false },
  {},
];
const makers = {
  absent: at => ({ a: at }),
  given: at => ({ a: at, b: at }),
  late: at => {
    const made = { a: at };
    made.b = "x";
    return made;
  },
  hidden: at => Object.defineProperty({ a: at, b: 1 }, "b", { enumerable: false }),
  fixed: at => Object.defineProperty({ a: at, b: 1 }, "b", { writable: false }),
  closed: at => Object.preventExtensions({ a: at }),
  sealed: at => Object.seal({ a: at, b: 2 }),
  taken: at => {
    const made = { a: at, b: 1 };
    delete made.b;
    return made;
  },
  getter: at => ({
    a: at,
    get b() {
      return 1;
    },
  }),
  spread: at => ({ ...{ a: at, b: 4 } }),
  overSpread: at => ({ ...{ a: at, b: 4 }, b: 5, c: 1 }),
  extra: at => {
    const made = { a: at };
    made["n" + (at & 3)] = 1;
    return made;
  },
  below: at => Object.create({ b: 9 }, { a: { value: at, enumerable: true } }),
};
for (const [made, make] of Object.entries(makers))
  for (const [which, descriptor] of shared.entries())
    for (let at = 0; at < 40; at++) {
      const object = make(at);
      if ("value" in descriptor) descriptor.value = at & 4 ? "text" + at : at & 8 ? undefined : at;
      for (const turn of [0, 1]) {
        try {
          Object.defineProperty(object, "b", descriptor);
        } catch (error) {
          sum = (sum * 31 + error.constructor.name.length) | 0;
        }
        if (!turn && at & 1) {
          try {
            object.b = "stored";
          } catch {
            sum++;
          }
        }
      }
      note(made + " " + which, at, object);
    }
const literals = {
  getter: at => ({
    a: at,
    get b() {
      return this.a;
    },
  }),
  setter: at => ({
    a: at,
    set b(value) {
      this.a = value;
    },
  }),
  both: at => ({
    a: at,
    get b() {
      return this.a;
    },
    set b(value) {
      this.a = value;
    },
  }),
  setFirst: at => ({
    set b(value) {
      this.a = value;
    },
    a: at,
    get b() {
      return this.a;
    },
  }),
  overValue: at => ({
    a: at,
    b: 1,
    get b() {
      return this.a;
    },
  }),
  underValue: at => ({
    a: at,
    get b() {
      return this.a;
    },
    b: 2,
  }),
  overSetter: at => ({
    a: at,
    set b(value) {},
    c: 1,
    get b() {
      return 3;
    },
  }),
  overSpread: at => ({
    ...{ a: at, b: 1 },
    get b() {
      return this.a;
    },
  }),
  overSpreadGetter: at => ({
    ...{
      a: at,
      get b() {
        return 7;
      },
    },
    set b(value) {
      this.c = value;
    },
  }),
  getterTwice: at => ({
    a: at,
    get b() {
      return 1;
    },
    get b() {
      return this.a + 1;
    },
  }),
  between: at => ({
    a: at,
    get b() {
      return 1;
    },
    b: 2,
    set b(value) {
      this.a = value;
    },
  }),
};
for (const [made, make] of Object.entries(literals))
  for (let at = 0; at < 40; at++) {
    const object = make(at);
    note(made, at, object);
    try {
      object.b = at;
    } catch {
      sum++;
    }
    if (at & 1) Object.defineProperty(object, "b", { value: at, writable: true, enumerable: true, configurable: true });
    note(made + " after", at, object);
    if (at & 2) {
      try {
        object.b = "given";
      } catch {
        sum++;
      }
    }
    note(made + " last", at, object);
  }
console.log(sum);
