// The conversions of Web IDL for lists of names and values, as src/jsc/webcore/webidl.rs.

const { codedTypeError, addInterfaceTest, tag, listStatics, newInEngine, callInEngine } = require("./interfaces");

const { propertyIsEnumerable } = Object.prototype;
const arrayValues = Array.prototype[Symbol.iterator];
function notAString() {
  throw new TypeError("Cannot convert a symbol to a string");
}
/** Names and values in turn, as "convert" gives them. An item that is no pair has undefined for both. */
function flatPairs(init, iterate, convert) {
  const out = [];
  if (iterate == null) {
    const keys = Reflect.ownKeys(init);
    for (let n = 0; n < keys.length; n++) {
      const key = keys[n];
      if (propertyIsEnumerable.call(init, key))
        out.push(typeof key === "string" ? convert(key) : notAString(), convert(init[key]));
    }
    return out;
  }
  if (typeof iterate !== "function") throw new TypeError("Symbol.iterator property should be callable");
  const isArray = iterate === arrayValues && Array.isArray(init);
  for (const item of isArray ? arrayValues.call(init) : { [Symbol.iterator]: () => Reflect.apply(iterate, init, []) }) {
    if (!$isObject(item)) throw codedTypeError("ERR_INVALID_ARG_TYPE", "Value is not a sequence");
    if (!Array.isArray(item) && !(Symbol.iterator in item)) throw new TypeError("Type error");
    let [name, value, count] = [undefined, undefined, 0];
    for (const x of item) count++ ? (value = convert(x)) : (name = convert(x));
    count === 2 ? out.push(name, value) : out.push(undefined, undefined);
  }
  return out;
}
function usvString(x) {
  if (typeof x === "symbol") throw new TypeError("Cannot convert a Symbol value to a string");
  return `${x}`.toWellFormed();
}
function checkCallback(f) {
  if (typeof f !== "function") throw codedTypeError("ERR_INVALID_ARG_TYPE", "Cannot call callback on a non-function");
}

/** The class of the iterators of an interface. "listOf" gives the names and values of an object in turn, or undefined once the engine has it. */
function iteratorClass(name, listOf, shown = value => value) {
  class Cursor {
    #owner;
    #kind;
    #at = 0;
    #real;
    /** That of the last step. */
    #list;
    constructor(owner, kind) {
      this.#owner = owner;
      this.#kind = kind;
    }
    next() {
      if (!($isObject(this) && #kind in this)) return newInEngine(name).entries().next.call(this);
      const list = this.#owner && listOf(this.#owner);
      if (this.#owner && list !== this.#list) {
        if (this.#list?.isOutdated) {
          const seen = new Set(this.#list.filter((_, n) => !(n & 1) && n < this.#at));
          const names = list ? list.filter((_, n) => !(n & 1)) : [...callInEngine(name, "keys", this.#owner, [])];
          this.#at = Math.min(this.#at, 2 * (names.findLastIndex(key => seen.has(key)) + 1));
        }
        this.#list = list;
      }
      if (this.#owner && !list) {
        this.#real ??= callInEngine(name, this.#kind, this.#owner, []);
        for (; this.#at; this.#at -= 2) this.#real.next();
        return this.#real.next();
      }
      const at = this.#at;
      if (!(at < list?.length)) return ((this.#owner = undefined), { value: undefined, done: true });
      this.#at += 2;
      const kind = this.#kind;
      return {
        value: kind === "entries" ? [list[at], shown(list[at + 1])] : kind === "keys" ? list[at] : shown(list[at + 1]),
        done: false,
      };
    }
    static {
      addInterfaceTest(o => #kind in o);
    }
  }
  const { prototype } = Cursor;
  listStatics(Object.setPrototypeOf(tag(prototype, `${name} Iterator`), Iterator.prototype), "next");
  return (delete prototype.constructor, Cursor);
}
/** The method "forEach", by the iterator of entries. */
function forEachEntry(cursor, next, owner, f, self) {
  checkCallback(f);
  for (let step; !(step = next.call(cursor)).done;) Reflect.apply(f, self, [step.value[1], step.value[0], owner]);
}

module.exports = { flatPairs, usvString, iteratorClass, forEachEntry };
