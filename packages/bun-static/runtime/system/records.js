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

/** The state of an iteration. "listOf" gives the names and values of an object in turn, or undefined once the engine has it. */
class Walk {
  #at = 0;
  #real;
  /** That of the last step. */
  #list;
  constructor({ name, listOf, shown }, owner, kind) {
    [this.name, this.listOf, this.shown, this.owner, this.kind] = [name, listOf, shown, owner, kind];
  }
  #moveTo(list) {
    if (this.#list && (list ? list.beforeWithdrawal === this.#list : this.#list.isOutdated)) {
      const seen = new Set(this.#list.filter((_, n) => !(n & 1) && n < this.#at));
      const names = list ? list.filter((_, n) => !(n & 1)) : [...callInEngine(this.name, "keys", this.owner, [])];
      this.#at = Math.min(this.#at, 2 * (names.findLastIndex(key => seen.has(key)) + 1));
    }
    this.#list = list;
  }
  next() {
    const { owner, kind } = this;
    const list = owner && this.listOf(owner);
    if (owner && list !== this.#list) this.#moveTo(list);
    if (owner && !list) {
      this.#real ??= callInEngine(this.name, kind, owner, []);
      for (; this.#at; this.#at -= 2) this.#real.next();
      return this.#real.next();
    }
    const at = this.#at;
    if (!list || at >= list.length) return ((this.owner = undefined), { value: undefined, done: true });
    this.#at += 2;
    if (kind === "keys") return { value: list[at], done: false };
    const value = typeof list[at + 1] === "string" ? list[at + 1] : this.shown(list[at + 1]);
    return { value: kind === "entries" ? [list[at], value] : value, done: false };
  }
}
/** The class of the iterators of an interface. It takes the first argument of a Walk. */
function iteratorClass(traits) {
  const { name } = traits;
  class Cursor {
    #walk;
    constructor(owner, kind) {
      this.#walk = new Walk(traits, owner, kind);
    }
    next() {
      return $isObject(this) && #walk in this ? this.#walk.next() : newInEngine(name).entries().next.call(this);
    }
    static {
      addInterfaceTest(o => #walk in o);
    }
  }
  const { prototype } = Cursor;
  listStatics(Object.setPrototypeOf(tag(prototype, `${name} Iterator`), Iterator.prototype), "next");
  return (delete prototype.constructor, Cursor);
}
const { apply } = Reflect;
/** The method "forEach". The callback may be a built-in, which reads for the program. */
function forEachForCaller(traits, owner, f, self) {
  checkCallback(f);
  const walk = new Walk(traits, owner, "entries");
  for (let step; !(step = walk.next()).done;) {
    const { 0: name, 1: value } = step.value;
    self === undefined ? f(value, name, owner) : apply(f, self, [value, name, owner]);
  }
}

module.exports = { flatPairs, usvString, iteratorClass, forEachEntry: forEachForCaller };
