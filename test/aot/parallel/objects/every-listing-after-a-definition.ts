// What a name stands for after a definition, by every way there is to list an object: fields in the cell and out of it, given and not, undefined and null among their values.
type Any = any;
const values: unknown[] = [undefined, null, 1, 1.5, "text", true, { deep: 1 }];
function text(value: unknown): string {
  return typeof value === "function"
    ? "function"
    : typeof value === "object" && value
      ? JSON.stringify(value)
      : String(value);
}
function list(object: Any): string {
  let looped = "";
  for (const name in object) looped += name + ";";
  const entries = Object.entries(object)
    .map(([name, value]) => name + "=" + text(value))
    .join();
  const described = Object.entries(Object.getOwnPropertyDescriptors(object))
    .map(
      ([name, held]: Any) =>
        name +
        ":" +
        ("value" in held ? text(held.value) : (held.get ? "get" : "") + (held.set ? "set" : "")) +
        (held.writable ? "w" : "") +
        (held.enumerable ? "e" : "") +
        (held.configurable ? "c" : ""),
    )
    .join();
  const copy = { ...object };
  return [
    Object.keys(object).join(),
    Object.values(object).map(text).join(),
    entries,
    described,
    JSON.stringify(object),
    looped,
    Object.keys(copy).join() + text(copy.owner),
    Object.keys(Object.assign({}, object)).join(),
    Object.getOwnPropertyNames(object).join(),
    "owner" in object,
    Object.hasOwn(object, "owner"),
    Object.prototype.propertyIsEnumerable.call(object, "owner"),
    text(object.owner),
  ].join(" ");
}
type Entry = { kind: string; id: number };
function makeEntry(id: number): Entry {
  return { kind: "one", id };
}
function makeHeld(id: number, value: unknown) {
  return { kind: "held", owner: value, id };
}
type Late = { tag: string; id: number };
type Noted = Late & {
  note?: unknown;
  owner?: unknown;
  place?: unknown;
  state?: unknown;
  mark?: unknown;
  kind?: unknown;
};
function makeLate(id: number): Late {
  return { tag: "late", id };
}
function give(entry: Late, value: unknown) {
  (entry as Noted).owner = value;
}
function giveOthers(entry: Late) {
  const noted = entry as Noted;
  noted.note = 1;
  noted.place = undefined;
  noted.state = "s";
  noted.mark = undefined;
}
function take(entry: Late) {
  delete (entry as Noted).owner;
}
function fix(entry: Late) {
  Object.defineProperty(entry, "owner", { writable: false });
}
class Plain {
  kind = "plain";
  constructor(public id: number) {}
}
class Given {
  kind = "given";
  owner: unknown;
  constructor(
    public id: number,
    value: unknown,
  ) {
    this.owner = value;
  }
}
class Above {
  kind = "above";
  constructor(public id: number) {}
  get owner() {
    return "above" + this.id;
  }
  set owner(given: unknown) {
    this.kind = "set " + given;
  }
}
class Below extends Given {
  more = 1;
}
const makers: [string, (id: number, value: unknown) => Any][] = [
  ["in the literal", (id, value) => makeHeld(id, value)],
  [
    "added",
    (id, value) => {
      const made: Any = makeEntry(id);
      made.owner = value;
      return made;
    },
  ],
  [
    "added among others",
    (id, value) => {
      const made: Any = makeEntry(id);
      made.note = undefined;
      made.place = 2;
      made.owner = value;
      made.mark = "m";
      made.state = undefined;
      return made;
    },
  ],
  [
    "added and taken",
    (id, value) => {
      const made: Any = makeEntry(id);
      made.owner = value;
      delete made.owner;
      return made;
    },
  ],
  ["never given", id => makeEntry(id)],
  [
    "given late",
    (id, value) => {
      const made = makeLate(id);
      give(made, value);
      return made;
    },
  ],
  [
    "given late and others behind",
    (id, value) => {
      const made = makeLate(id);
      give(made, value);
      giveOthers(made);
      return made;
    },
  ],
  [
    "given late and others in front",
    (id, value) => {
      const made = makeLate(id);
      giveOthers(made);
      give(made, value);
      return made;
    },
  ],
  [
    "given late, then undefined",
    id => {
      const made = makeLate(id);
      give(made, id);
      give(made, undefined);
      return made;
    },
  ],
  [
    "given undefined and fixed",
    (id, value) => {
      const made = makeLate(id);
      give(made, undefined);
      if (id % 2) fix(made);
      return made;
    },
  ],
  [
    "given late and taken",
    (id, value) => {
      const made = makeLate(id);
      give(made, value);
      take(made);
      return made;
    },
  ],
  [
    "never given, others are",
    id => {
      const made = makeLate(id);
      giveOthers(made);
      return made;
    },
  ],
  ["of a class", (id, value) => new Given(id, value)],
  ["of a class below", (id, value) => new Below(id, value)],
  [
    "added to a class",
    (id, value) => {
      const made: Any = new Plain(id);
      made.owner = value;
      return made;
    },
  ],
  ["below an accessor", id => new Above(id)],
  [
    "hidden before",
    (id, value) => {
      const made: Any = makeEntry(id);
      Object.defineProperty(made, "owner", { value, configurable: true });
      return made;
    },
  ],
  [
    "an accessor before",
    id => {
      const made: Any = makeEntry(id);
      Object.defineProperty(made, "owner", {
        get() {
          return "first" + id;
        },
        configurable: true,
        enumerable: true,
      });
      return made;
    },
  ],
  [
    "a getter of the literal",
    id => ({
      kind: "lit",
      get owner() {
        return "lit" + id;
      },
      id,
    }),
  ],
  [
    "hidden and given again",
    (id, value) => {
      const made: Any = makeEntry(id);
      made.owner = value;
      Object.defineProperty(made, "owner", { enumerable: false });
      made.owner = id;
      made.owner = value;
      return made;
    },
  ],
  ["closed", (id, value) => Object.preventExtensions(makeHeld(id, value))],
  ["sealed", (id, value) => Object.seal(makeHeld(id, value))],
  ["frozen", (id, value) => Object.freeze(new Given(id, value))],
];
const definitions: [string, (object: Any, value: unknown) => void][] = [
  ["", (object, value) => Object.defineProperty(object, "owner", {})],
  ["configurable: false", (object, value) => Object.defineProperty(object, "owner", { configurable: false })],
  ["enumerable: true", (object, value) => Object.defineProperty(object, "owner", { enumerable: true })],
  ["enumerable: false", (object, value) => Object.defineProperty(object, "owner", { enumerable: false })],
  [
    "enumerable: false, configurable: false",
    (object, value) => Object.defineProperty(object, "owner", { enumerable: false, configurable: false }),
  ],
  ["writable: true", (object, value) => Object.defineProperty(object, "owner", { writable: true })],
  [
    "writable: true, enumerable: true",
    (object, value) => Object.defineProperty(object, "owner", { writable: true, enumerable: true }),
  ],
  [
    "writable: true, enumerable: false",
    (object, value) => Object.defineProperty(object, "owner", { writable: true, enumerable: false }),
  ],
  ["writable: false", (object, value) => Object.defineProperty(object, "owner", { writable: false })],
  [
    "writable: false, configurable: false",
    (object, value) => Object.defineProperty(object, "owner", { writable: false, configurable: false }),
  ],
  [
    "writable: false, enumerable: true",
    (object, value) => Object.defineProperty(object, "owner", { writable: false, enumerable: true }),
  ],
  [
    "writable: false, enumerable: false",
    (object, value) => Object.defineProperty(object, "owner", { writable: false, enumerable: false }),
  ],
  [
    "writable: false, enumerable: false, configurable: false",
    (object, value) =>
      Object.defineProperty(object, "owner", { writable: false, enumerable: false, configurable: false }),
  ],
  ["value", (object, value) => Object.defineProperty(object, "owner", { value })],
  [
    "value, configurable: false",
    (object, value) => Object.defineProperty(object, "owner", { value, configurable: false }),
  ],
  ["value, enumerable: true", (object, value) => Object.defineProperty(object, "owner", { value, enumerable: true })],
  [
    "value, enumerable: true, configurable: false",
    (object, value) => Object.defineProperty(object, "owner", { value, enumerable: true, configurable: false }),
  ],
  ["value, enumerable: false", (object, value) => Object.defineProperty(object, "owner", { value, enumerable: false })],
  [
    "value, enumerable: false, configurable: false",
    (object, value) => Object.defineProperty(object, "owner", { value, enumerable: false, configurable: false }),
  ],
  [
    "value, writable: true, enumerable: true",
    (object, value) => Object.defineProperty(object, "owner", { value, writable: true, enumerable: true }),
  ],
  [
    "value, writable: true, enumerable: true, configurable: false",
    (object, value) =>
      Object.defineProperty(object, "owner", { value, writable: true, enumerable: true, configurable: false }),
  ],
  [
    "value, writable: true, enumerable: false",
    (object, value) => Object.defineProperty(object, "owner", { value, writable: true, enumerable: false }),
  ],
  [
    "value, writable: true, enumerable: false, configurable: false",
    (object, value) =>
      Object.defineProperty(object, "owner", { value, writable: true, enumerable: false, configurable: false }),
  ],
  ["value, writable: false", (object, value) => Object.defineProperty(object, "owner", { value, writable: false })],
  [
    "value, writable: false, configurable: false",
    (object, value) => Object.defineProperty(object, "owner", { value, writable: false, configurable: false }),
  ],
  [
    "value, writable: false, enumerable: true",
    (object, value) => Object.defineProperty(object, "owner", { value, writable: false, enumerable: true }),
  ],
  [
    "value, writable: false, enumerable: true, configurable: false",
    (object, value) =>
      Object.defineProperty(object, "owner", { value, writable: false, enumerable: true, configurable: false }),
  ],
  [
    "value, writable: false, enumerable: false",
    (object, value) => Object.defineProperty(object, "owner", { value, writable: false, enumerable: false }),
  ],
  [
    "value, writable: false, enumerable: false, configurable: false",
    (object, value) =>
      Object.defineProperty(object, "owner", { value, writable: false, enumerable: false, configurable: false }),
  ],
  ["value: undefined", (object, value) => Object.defineProperty(object, "owner", { value: undefined })],
  [
    "value: undefined, enumerable: false",
    (object, value) => Object.defineProperty(object, "owner", { value: undefined, enumerable: false }),
  ],
  [
    "value: undefined, writable: false",
    (object, value) => Object.defineProperty(object, "owner", { value: undefined, writable: false }),
  ],
  [
    "value: undefined, writable: false, enumerable: false",
    (object, value) => Object.defineProperty(object, "owner", { value: undefined, writable: false, enumerable: false }),
  ],
  [
    "get() { return got }",
    (object, value) =>
      Object.defineProperty(object, "owner", {
        get() {
          return "got";
        },
      }),
  ],
  [
    "get() { return got }, enumerable: false",
    (object, value) =>
      Object.defineProperty(object, "owner", {
        get() {
          return "got";
        },
        enumerable: false,
      }),
  ],
  [
    "get() { return this.kind }, set(given) { this.kind = given }, configurable: true",
    (object, value) =>
      Object.defineProperty(object, "owner", {
        get() {
          return this.kind;
        },
        set(given) {
          this.kind = given;
        },
        configurable: true,
      }),
  ],
  ["get: undefined", (object, value) => Object.defineProperty(object, "owner", { get: undefined })],
  ["set(given) { }", (object, value) => Object.defineProperty(object, "owner", { set(given) {} })],
  [
    "value, writable: true, enumerable: true, configurable: true",
    (object, value) =>
      Object.defineProperty(object, "owner", { value, writable: true, enumerable: true, configurable: true }),
  ],
  [
    "descriptor in a variable",
    (object, value) => {
      const held: Any = {};
      held.value = value;
      held.enumerable = true;
      Object.defineProperty(object, "owner", held);
    },
  ],
  [
    "by a map",
    (object, value) =>
      Object.defineProperties(object, { owner: { value, configurable: true }, other: { value: 1, enumerable: true } }),
  ],
  [
    "by Reflect",
    (object, value) => {
      Reflect.defineProperty(object, "owner", { value, enumerable: true });
    },
  ],
  ["by a handed name", (object, value) => handed(object, "owner", value)],
  [
    "twice",
    (object, value) => {
      Object.defineProperty(object, "owner", { value: 1, configurable: true });
      Object.defineProperty(object, "owner", { value, writable: true, enumerable: true, configurable: true });
    },
  ],
  [
    "hidden and shown",
    object => {
      Object.defineProperty(object, "owner", { enumerable: false });
      Object.defineProperty(object, "owner", { enumerable: true });
    },
  ],
  [
    "fixed and loosened",
    object => {
      Object.defineProperty(object, "owner", { writable: false });
      Object.defineProperty(object, "owner", { writable: true });
    },
  ],
  [
    "an accessor and back",
    (object, value) => {
      Object.defineProperty(object, "owner", {
        get() {
          return 1;
        },
        configurable: true,
      });
      Object.defineProperty(object, "owner", { value });
    },
  ],
  [
    "of its neighbors",
    (object, value) => {
      Object.defineProperty(object, "kind", { enumerable: false });
      Object.defineProperty(object, "id", { value, writable: false });
    },
  ],
];
function handed(object: Any, name: string, value: unknown) {
  Object.defineProperty(object, name, { value, writable: true, enumerable: true, configurable: true });
}
function hash(sum: number, line: string): number {
  for (let at = 0; at < line.length; at++) sum = (sum * 31 + line.charCodeAt(at)) | 0;
  return sum;
}
for (const [made, make] of makers) {
  for (const [defined, define] of definitions) {
    let sum = 0,
      shown = "";
    for (let turn = 0; turn < 3; turn++) {
      for (let at = 0; at < values.length; at++) {
        const object = make(turn * 10 + at, values[at]);
        let line = "";
        if (turn === 1) line += list(object);
        for (const step of [
          () => define(object, values[at]),
          () => {
            object.owner = "stored";
          },
          () => define(object, values[(at + 1) % values.length]),
          () => {
            delete object.owner;
          },
        ]) {
          try {
            step();
          } catch (error) {
            line += (error as Error).constructor.name;
          }
          line += " | " + list(object);
        }
        sum = hash(sum, line);
        if (turn === 2 && at === 0) shown = line.slice(0, 160);
      }
    }
    console.log(made, "/", defined, sum, shown);
  }
}
