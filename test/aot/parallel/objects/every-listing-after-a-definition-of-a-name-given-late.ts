// What a name stands for after a definition, by every way there is to list an object: names that some objects of one literal are given late, each literal with one form of its own that some definition gives the name, and one kind of definition behind, whose fields lie out of line and hold undefined without storage.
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
function hash(sum: number, line: string): number {
  for (let at = 0; at < line.length; at++) sum = (sum * 31 + line.charCodeAt(at)) | 0;
  return sum;
}
type Entry = { kind: string; id: number };
type States = {
  make(id: number): Entry;
  give(entry: Entry, value: unknown): void;
  giveOthers(entry: Entry): void;
  take(entry: Entry): void;
  form(entry: Entry): void;
  define(entry: Entry, value: unknown): void;
};
const prepared: [string, (states: States, entry: Entry, value: unknown) => void][] = [
  ["never given", () => {}],
  ["given", ({ give }, entry, value) => give(entry, value)],
  [
    "given, others behind",
    ({ give, giveOthers }, entry, value) => {
      give(entry, value);
      giveOthers(entry);
    },
  ],
  [
    "given, others in front",
    ({ give, giveOthers }, entry, value) => {
      giveOthers(entry);
      give(entry, value);
    },
  ],
  [
    "given twice",
    ({ give }, entry, value) => {
      give(entry, "text");
      give(entry, value);
    },
  ],
  [
    "given and taken",
    ({ give, take }, entry, value) => {
      give(entry, value);
      take(entry);
    },
  ],
  ["formed", ({ form }, entry) => form(entry)],
  [
    "formed and given",
    ({ form, give }, entry, value) => {
      form(entry);
      try {
        give(entry, value);
      } catch {}
    },
  ],
  [
    "given and formed",
    ({ form, give }, entry, value) => {
      give(entry, value);
      form(entry);
    },
  ],
  [
    "given, sealed",
    ({ give }, entry, value) => {
      give(entry, value);
      Object.seal(entry);
    },
  ],
  [
    "given, frozen",
    ({ give }, entry, value) => {
      give(entry, value);
      Object.freeze(entry);
    },
  ],
];
const kinds: [string, States][] = [];
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", {});
  }
  kinds.push(["hidden / " + "", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { enumerable: true });
  }
  kinds.push(["hidden / " + "enumerable: true", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { enumerable: false, configurable: false });
  }
  kinds.push(["hidden / " + "enumerable: false, configurable: false", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { writable: true, enumerable: true });
  }
  kinds.push(["hidden / " + "writable: true, enumerable: true", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { writable: false });
  }
  kinds.push(["hidden / " + "writable: false", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { writable: false, enumerable: true });
  }
  kinds.push(["hidden / " + "writable: false, enumerable: true", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { writable: false, enumerable: false, configurable: false });
  }
  kinds.push([
    "hidden / " + "writable: false, enumerable: false, configurable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, configurable: false });
  }
  kinds.push(["hidden / " + "value, configurable: false", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, enumerable: true, configurable: false });
  }
  kinds.push([
    "hidden / " + "value, enumerable: true, configurable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, enumerable: false, configurable: false });
  }
  kinds.push([
    "hidden / " + "value, enumerable: false, configurable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, writable: true, enumerable: true, configurable: false });
  }
  kinds.push([
    "hidden / " + "value, writable: true, enumerable: true, configurable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, writable: true, enumerable: false, configurable: false });
  }
  kinds.push([
    "hidden / " + "value, writable: true, enumerable: false, configurable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, writable: false, configurable: false });
  }
  kinds.push([
    "hidden / " + "value, writable: false, configurable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, writable: false, enumerable: true, configurable: false });
  }
  kinds.push([
    "hidden / " + "value, writable: false, enumerable: true, configurable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, writable: false, enumerable: false, configurable: false });
  }
  kinds.push([
    "hidden / " + "value, writable: false, enumerable: false, configurable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false });
  }
  kinds.push(["hidden / " + "value: undefined, enumerable: false", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value: undefined, writable: false, enumerable: false });
  }
  kinds.push([
    "hidden / " + "value: undefined, writable: false, enumerable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", {
      get() {
        return "got";
      },
    });
  }
  kinds.push(["hidden / " + "get() { return got }", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", {
      get() {
        return "got";
      },
      enumerable: false,
    });
  }
  kinds.push(["hidden / " + "get() { return got }, enumerable: false", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", {
      get() {
        return (this as Entry).kind;
      },
      set(given) {
        (this as Entry).kind = given;
      },
      configurable: true,
    });
  }
  kinds.push([
    "hidden / " + "get() { return this.kind }, set(given) { this.kind = given }, configurable: true",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { get: undefined });
  }
  kinds.push(["hidden / " + "get: undefined", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { set(given) {} });
  }
  kinds.push(["hidden / " + "set(given) { }", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, writable: true, enumerable: true, configurable: true });
  }
  kinds.push([
    "hidden / " + "value, writable: true, enumerable: true, configurable: true",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value: 1, configurable: true });
    Object.defineProperty(entry, "owner", { value, writable: true, enumerable: true, configurable: true });
  }
  kinds.push(["hidden / " + "twice", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { enumerable: false });
    Object.defineProperty(entry, "owner", { enumerable: true });
  }
  kinds.push(["hidden / " + "hidden and shown", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { writable: false });
    Object.defineProperty(entry, "owner", { writable: true });
  }
  kinds.push(["hidden / " + "fixed and loosened", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false, configurable: true, writable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "kind", { enumerable: false });
    Object.defineProperty(entry, "place", { writable: false });
  }
  kinds.push(["hidden / " + "of its neighbors", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", {});
  }
  kinds.push(["read-only / " + "", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { enumerable: true });
  }
  kinds.push(["read-only / " + "enumerable: true", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { enumerable: false, configurable: false });
  }
  kinds.push([
    "read-only / " + "enumerable: false, configurable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { writable: true, enumerable: true });
  }
  kinds.push(["read-only / " + "writable: true, enumerable: true", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { writable: false });
  }
  kinds.push(["read-only / " + "writable: false", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { writable: false, enumerable: true });
  }
  kinds.push(["read-only / " + "writable: false, enumerable: true", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { writable: false, enumerable: false, configurable: false });
  }
  kinds.push([
    "read-only / " + "writable: false, enumerable: false, configurable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, configurable: false });
  }
  kinds.push(["read-only / " + "value, configurable: false", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, enumerable: true, configurable: false });
  }
  kinds.push([
    "read-only / " + "value, enumerable: true, configurable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, enumerable: false, configurable: false });
  }
  kinds.push([
    "read-only / " + "value, enumerable: false, configurable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, writable: true, enumerable: true, configurable: false });
  }
  kinds.push([
    "read-only / " + "value, writable: true, enumerable: true, configurable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, writable: true, enumerable: false, configurable: false });
  }
  kinds.push([
    "read-only / " + "value, writable: true, enumerable: false, configurable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, writable: false, configurable: false });
  }
  kinds.push([
    "read-only / " + "value, writable: false, configurable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, writable: false, enumerable: true, configurable: false });
  }
  kinds.push([
    "read-only / " + "value, writable: false, enumerable: true, configurable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, writable: false, enumerable: false, configurable: false });
  }
  kinds.push([
    "read-only / " + "value, writable: false, enumerable: false, configurable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false });
  }
  kinds.push(["read-only / " + "value: undefined, enumerable: false", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value: undefined, writable: false, enumerable: false });
  }
  kinds.push([
    "read-only / " + "value: undefined, writable: false, enumerable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", {
      get() {
        return "got";
      },
    });
  }
  kinds.push(["read-only / " + "get() { return got }", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", {
      get() {
        return "got";
      },
      enumerable: false,
    });
  }
  kinds.push([
    "read-only / " + "get() { return got }, enumerable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", {
      get() {
        return (this as Entry).kind;
      },
      set(given) {
        (this as Entry).kind = given;
      },
      configurable: true,
    });
  }
  kinds.push([
    "read-only / " + "get() { return this.kind }, set(given) { this.kind = given }, configurable: true",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { get: undefined });
  }
  kinds.push(["read-only / " + "get: undefined", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { set(given) {} });
  }
  kinds.push(["read-only / " + "set(given) { }", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, writable: true, enumerable: true, configurable: true });
  }
  kinds.push([
    "read-only / " + "value, writable: true, enumerable: true, configurable: true",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value: 1, configurable: true });
    Object.defineProperty(entry, "owner", { value, writable: true, enumerable: true, configurable: true });
  }
  kinds.push(["read-only / " + "twice", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { enumerable: false });
    Object.defineProperty(entry, "owner", { enumerable: true });
  }
  kinds.push(["read-only / " + "hidden and shown", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { writable: false });
    Object.defineProperty(entry, "owner", { writable: true });
  }
  kinds.push(["read-only / " + "fixed and loosened", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: true, configurable: true });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "kind", { enumerable: false });
    Object.defineProperty(entry, "place", { writable: false });
  }
  kinds.push(["read-only / " + "of its neighbors", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", {});
  }
  kinds.push(["bare / " + "", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { enumerable: true });
  }
  kinds.push(["bare / " + "enumerable: true", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { enumerable: false, configurable: false });
  }
  kinds.push(["bare / " + "enumerable: false, configurable: false", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { writable: true, enumerable: true });
  }
  kinds.push(["bare / " + "writable: true, enumerable: true", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { writable: false });
  }
  kinds.push(["bare / " + "writable: false", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { writable: false, enumerable: true });
  }
  kinds.push(["bare / " + "writable: false, enumerable: true", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { writable: false, enumerable: false, configurable: false });
  }
  kinds.push([
    "bare / " + "writable: false, enumerable: false, configurable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, configurable: false });
  }
  kinds.push(["bare / " + "value, configurable: false", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, enumerable: true, configurable: false });
  }
  kinds.push([
    "bare / " + "value, enumerable: true, configurable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, enumerable: false, configurable: false });
  }
  kinds.push([
    "bare / " + "value, enumerable: false, configurable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, writable: true, enumerable: true, configurable: false });
  }
  kinds.push([
    "bare / " + "value, writable: true, enumerable: true, configurable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, writable: true, enumerable: false, configurable: false });
  }
  kinds.push([
    "bare / " + "value, writable: true, enumerable: false, configurable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, writable: false, configurable: false });
  }
  kinds.push([
    "bare / " + "value, writable: false, configurable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, writable: false, enumerable: true, configurable: false });
  }
  kinds.push([
    "bare / " + "value, writable: false, enumerable: true, configurable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, writable: false, enumerable: false, configurable: false });
  }
  kinds.push([
    "bare / " + "value, writable: false, enumerable: false, configurable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value: undefined, enumerable: false });
  }
  kinds.push(["bare / " + "value: undefined, enumerable: false", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value: undefined, writable: false, enumerable: false });
  }
  kinds.push([
    "bare / " + "value: undefined, writable: false, enumerable: false",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", {
      get() {
        return "got";
      },
    });
  }
  kinds.push(["bare / " + "get() { return got }", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", {
      get() {
        return "got";
      },
      enumerable: false,
    });
  }
  kinds.push(["bare / " + "get() { return got }, enumerable: false", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", {
      get() {
        return (this as Entry).kind;
      },
      set(given) {
        (this as Entry).kind = given;
      },
      configurable: true,
    });
  }
  kinds.push([
    "bare / " + "get() { return this.kind }, set(given) { this.kind = given }, configurable: true",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { get: undefined });
  }
  kinds.push(["bare / " + "get: undefined", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { set(given) {} });
  }
  kinds.push(["bare / " + "set(given) { }", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value, writable: true, enumerable: true, configurable: true });
  }
  kinds.push([
    "bare / " + "value, writable: true, enumerable: true, configurable: true",
    { make, give, giveOthers, take, form, define },
  ]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { value: 1, configurable: true });
    Object.defineProperty(entry, "owner", { value, writable: true, enumerable: true, configurable: true });
  }
  kinds.push(["bare / " + "twice", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { enumerable: false });
    Object.defineProperty(entry, "owner", { enumerable: true });
  }
  kinds.push(["bare / " + "hidden and shown", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "owner", { writable: false });
    Object.defineProperty(entry, "owner", { writable: true });
  }
  kinds.push(["bare / " + "fixed and loosened", { make, give, giveOthers, take, form, define }]);
}
{
  type Noted = Entry & { note?: unknown; owner?: unknown; place?: unknown; state?: unknown; mark?: unknown };
  function make(id: number): Entry {
    return { kind: "one", id };
  }
  function give(entry: Entry, value: unknown) {
    (entry as Noted).owner = value;
  }
  function giveOthers(entry: Entry) {
    const noted = entry as Noted;
    noted.note = 1;
    noted.place = undefined;
    noted.state = "s";
    noted.mark = undefined;
  }
  function take(entry: Entry) {
    delete (entry as Noted).owner;
  }
  function form(entry: Entry) {
    Object.defineProperty(entry, "owner", { value: undefined });
  }
  function define(entry: Entry, value: unknown) {
    Object.defineProperty(entry, "kind", { enumerable: false });
    Object.defineProperty(entry, "place", { writable: false });
  }
  kinds.push(["bare / " + "of its neighbors", { make, give, giveOthers, take, form, define }]);
}
for (const [defined, states] of kinds) {
  let sum = 0,
    shown = "";
  for (const [given, prepare] of prepared) {
    for (let turn = 0; turn < 2; turn++) {
      for (let at = 0; at < 3; at++) {
        const entry = states.make(turn * 10 + at);
        prepare(states, entry, values[at]);
        let line = given + (turn ? list(entry) : "");
        for (let again = 0; again < 2; again++) {
          try {
            states.define(entry, values[(at + again) % values.length]);
          } catch (error) {
            line += (error as Error).constructor.name;
          }
          line += " | " + list(entry);
          if (!turn) {
            try {
              states.give(entry, values[at]);
            } catch (error) {
              line += (error as Error).constructor.name;
            }
          }
        }
        sum = hash(sum, line);
      }
    }
    shown += " " + (sum >>> 0).toString(36);
  }
  console.log(defined, shown);
}
