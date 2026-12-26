// Bun__deepEquals of src/jsc/bindings/bindings.cpp. An object that only the engine knows leaves the whole comparison to it.

const { ACCESSOR, MAX_NESTING, NEEDS_ENGINE, UNLISTED } = require("./printedMembers");
const { classNameOf, interfaceOf, namedKeys, ownData } = require("./printedMembers");

const KINDS = new Set(["Object", "Array", "Error", "Map", "Set", "Date", "RegExp", "Wrapper", "Class", "Function"]);
const ERRORS = [
  TypeError,
  RangeError,
  SyntaxError,
  ReferenceError,
  EvalError,
  URIError,
  AggregateError,
  SuppressedError,
];

const isBoxedText = o => typeof $prelude.primitiveIn(o) === "string";
function kindOf(o) {
  const kind = $prelude.kindToPrint(o);
  if (kind === "Builtin") return "Function";
  if (kind === "View") return $prelude.isTypedArray(o) ? "Typed" : undefined;
  if (kind === "ArrayBuffer") return o.detached ? undefined : kind;
  // The classes of the library have tags.
  if (kind === "Object" && Symbol.toStringTag in o) return;
  if (kind === "Wrapper" && isBoxedText(o)) return;
  if (kind === "Array" && hasAccessor(o, $prelude.addedKeys(o))) return;
  if (KINDS.has(kind)) return kind;
}
/** The engine cannot see the name of the class on its copies. */
const areTextsOfTwoClasses = (a, b) =>
  [a, b].every(o => $prelude.kindToPrint(o) === "Wrapper" && isBoxedText(o)) &&
  classNameOf(a, "String") !== classNameOf(b, "String");
const isNative = o => $prelude.kindToPrint(o) === "Native";
const firstInterfaceOf = o => (isNative(o) ? interfaceOf($prelude.firstPrototype(o) ?? o) : undefined);
/** The engine would take it for an ordinary object. Events are compared by what they inherit. */
const hasLostInterface = o =>
  isNative(o) && !!$prelude.firstPrototype(o) && !interfaceOf(o) && firstInterfaceOf(o)?.endsWith("Event") === false;
const COMPARED_BY_CONTENTS = ["URL", "Headers"];
const DOM_WRAPPERS = [...COMPARED_BY_CONTENTS, "Blob", "File", "Request", "Response", "FormData", "TextDecoder"];
/** Of two interfaces. Bun only tells them apart if their objects have the same JSType. */
const isToldFrom = (name, other) =>
  name === "URLSearchParams"
    ? !!$printedAsJSON?.has($prelude.firstPrototype(other))
    : COMPARED_BY_CONTENTS.includes(name) && DOM_WRAPPERS.includes(firstInterfaceOf(other));
/** What Bun compares apart from the properties. */
function stateOf(o, name) {
  if (name !== "Headers") return $prelude.textOfURL(o);
  return Array.from(($prelude.firstPrototype(o) ?? o).entries.call(o)).join("\n");
}
const hasAccessor = (o, keys) => keys.some(key => $prelude.flagsOf(o, key) & ACCESSOR);
const listedAmong = (o, keys) => keys.filter(key => !($prelude.flagsOf(o, key) & UNLISTED));
const ownKeys = o => $prelude.listedKeys(o);
const addedKeys = (o, kind) => (kind === "Array" || kind === "Typed" ? listedAmong(o, namedKeys(o)) : ownKeys(o));
function withInherited(o) {
  const keys = [];
  for (const key in o) keys.push(key);
  return keys.concat(listedAmong(o, Object.getOwnPropertySymbols(o)));
}
const inheritsKeys = (o, keys) =>
  ($prelude.isPolluted() || $prelude.prototypeOf(o) !== Object.prototype) && withInherited(o).length > keys.length;
const ofView = (view, key) => Reflect.get(Int8Array.prototype, key, view);
const hasSameBytes = (a, b) => $sys.bytesOrder(a, 0, ofView(a, "byteLength"), b, 0, ofView(b, "byteLength")) === 0;
const ofPattern = (pattern, key) => Reflect.get(RegExp.prototype, key, pattern);
function messageOf(error) {
  const [flags, message] = [$prelude.flagsOf(error, "message"), ownData(error, "message")];
  return flags < 0 || flags & ACCESSOR || $isObject(message) ? undefined : `${message}`;
}

class Comparison {
  /** The pairs that are being compared, as a linked list. */
  open = undefined;
  depth = 0;

  /** That of Node is strict, and looks at constructors and at the properties of every kind of object. */
  constructor(isStrict, isOfNode, inEngine, comparesNames = false) {
    [this.isStrict, this.isOfNode, this.inEngine, this.comparesNames] = [isStrict, isOfNode, inEngine, comparesNames];
  }

  whole(a, b) {
    try {
      return this.values(a, b);
    } catch (error) {
      if (error !== NEEDS_ENGINE) throw error;
      return this.inEngine(a, b);
    }
  }
  values(a, b, isEntry) {
    if (Object.is(a, b)) return true;
    if (!$isObject(a) || !$isObject(b)) return false;
    const outer = this.open;
    for (let pair = outer; pair; pair = pair.outer)
      if (pair.a === a || pair.b === b) return pair.a === a && pair.b === b;
    if (++this.depth > MAX_NESTING) throw NEEDS_ENGINE;
    if (!isEntry) this.open = { a, b, outer };
    const isEqual = this.objects(a, b);
    // Given only this pair, the engine would not know which are open, and might walk the whole graph for each.
    if (isEqual === undefined) throw NEEDS_ENGINE;
    (this.depth--, (this.open = outer));
    return isEqual;
  }

  /** This and the methods below return undefined to leave the pair to the engine. */
  objects(a, b) {
    let [kind, other] = [kindOf(a), kindOf(b)];
    if ((!kind || !other) && (hasLostInterface(a) || hasLostInterface(b))) {
      [kind, other] = [isNative(a) ? "Object" : kind, isNative(b) ? "Object" : other];
      const [name, otherName] = [firstInterfaceOf(a), firstInterfaceOf(b)];
      const comparesNames = kind && other && this.isStrict && this.comparesNames;
      if (
        comparesNames &&
        (kind !== other || classNameOf(a, name ?? "Object") !== classNameOf(b, otherName ?? "Object"))
      )
        return false;
      if (name !== otherName) {
        if (this.isStrict && (isToldFrom(name, b) || isToldFrom(otherName, a))) return false;
        if (comparesNames) return this.properties(a, ownKeys(a), b, ownKeys(b));
      } else if (stateOf(a, name) !== stateOf(b, name)) return false;
      else if (!this.isOfNode) return this.properties(a, ownKeys(a), b, ownKeys(b));
    }
    if (!kind || !other) return this.comparesNames && areTextsOfTwoClasses(a, b) ? false : undefined;
    const areFunctions = typeof a === "function" && typeof b === "function";
    if (kind !== other && !areFunctions) return false;
    if (this.isOfNode) {
      const isOwn = $prelude.flagsOf(a, "constructor") >= 0;
      // It may be a getter, which the engine would call again.
      if (isOwn && $isObject($prelude.ownValue(a, "constructor"))) return;
      const C = a.constructor;
      if (isOwn || C === undefined ? $prelude.prototypeOf(a) !== $prelude.prototypeOf(b) : C !== b.constructor)
        return false;
      if (Object.prototype.toString.call(a) !== Object.prototype.toString.call(b)) return false;
    }
    if (areFunctions) return false;
    if (kind === "Error") return this.errors(a, b);
    if (kind === "Wrapper" && !Object.is($prelude.primitiveIn(a), $prelude.primitiveIn(b))) return false;
    if (kind === "Object" || kind === "Wrapper") return this.records(a, b);
    if (!this.contents(a, b, kind)) return false;
    // With any other property, Bun goes on to the names of the classes.
    if (kind === "Typed" && this.isStrict && this.comparesNames)
      return namedKeys(a).length + namedKeys(b).length ? undefined : true;
    const [keys, others] = [addedKeys(a, kind), addedKeys(b, kind)];
    if (!keys.length && !others.length) return true;
    if (this.isOfNode) return this.properties(a, keys, b, others);
    const isSymbol = key => typeof key === "symbol";
    if (kind === "Array") return this.properties(a, keys.filter(isSymbol), b, others.filter(isSymbol));
    if (kind !== "Typed" || !this.isStrict) return true;
  }

  contents(a, b, kind) {
    switch (kind) {
      case "Array":
        return this.arrays(a, b);
      case "Map":
        return this.maps(a, b);
      case "Set":
        return this.sets(a, b);
      case "Date": {
        const time = Date.prototype.getTime.call(a);
        return Object.is(time, Date.prototype.getTime.call(b)) && (this.isOfNode || !Number.isNaN(time));
      }
      case "RegExp":
        return (
          ["source", "flags"].every(key => ofPattern(a, key) === ofPattern(b, key)) &&
          (!this.isOfNode || Object.is(a.lastIndex, b.lastIndex))
        );
      case "ArrayBuffer":
        return hasSameBytes(new Uint8Array(a), new Uint8Array(b));
    }
    const [type, length] = [ofView(a, Symbol.toStringTag), ofView(a, "length")];
    if (type !== ofView(b, Symbol.toStringTag) || length !== ofView(b, "length")) return false;
    if (this.isStrict || !type.startsWith("Float")) return hasSameBytes(a, b);
    if (type !== "Float16Array") return $sys.floatsAreEqual(a, b, type === "Float64Array");
  }
  arrays(a, b) {
    if (this.isStrict && a.length !== b.length) return false;
    for (let i = 0, length = Math.max(a.length, b.length); i < length; i++) {
      if (!this.values(a[i], b[i])) return false;
      if (this.isStrict && a[i] === undefined && Object.hasOwn(a, i) !== Object.hasOwn(b, i)) return false;
    }
    return true;
  }
  sets(a, b, isReversed) {
    const { has, values } = Set.prototype;
    if (Reflect.get(Set.prototype, "size", a) !== Reflect.get(Set.prototype, "size", b)) return false;
    const matches = [];
    for (const value of values.call(a)) {
      if (has.call(b, value)) continue;
      const found = this.find(value, values.call(b));
      if (!found) return false;
      matches.push(found[0]);
    }
    return isReversed || !this.needsReverse(a, has, matches) || this.sets(b, a, true);
  }
  maps(a, b, isReversed) {
    const { entries, get, has, keys } = Map.prototype;
    if (Reflect.get(Map.prototype, "size", a) !== Reflect.get(Map.prototype, "size", b)) return false;
    const matches = [];
    let common;
    for (const [key, value] of entries.call(a)) {
      let other = get.call(b, key);
      if (other === undefined) {
        const found = $isObject(key) ? this.find(key, keys.call(b)) : has.call(b, key) && [key];
        if (!found) return false;
        if ($isObject(key)) matches.push(found[0]);
        other = get.call(b, found[0]);
      } else if ($isObject(key)) common = key;
      if (!this.values(value, other, true)) return false;
    }
    // A search in the other direction may find that one first.
    if (common && matches.length) matches.push(common);
    return isReversed || !this.needsReverse(a, has, matches) || this.maps(b, a, true);
  }
  /** That of Node goes both ways, which matters if a key of the second collection has served for two of the first. */
  needsReverse(first, has, matches) {
    return this.isOfNode && matches.some((key, n) => matches.indexOf(key) < n || has.call(first, key));
  }
  /** The first that is equal to it, in a list. */
  find(key, others) {
    for (const other of others) if (this.values(key, other, true)) return [other];
  }

  errors(a, b) {
    const { nameOf } = require("./printedErrors");
    if (ERRORS.some(C => a instanceof C !== b instanceof C)) return false;
    if (nameOf(a) !== nameOf(b) || messageOf(a) !== messageOf(b)) return false;
    if ((this.isStrict && "cause" in a !== "cause" in b) || !this.values(a.cause, b.cause)) return false;
    return this.properties(a, withInherited(a), b, withInherited(b), true);
  }
  records(a, b) {
    const [keys, others] = [ownKeys(a), ownKeys(b)];
    if (!this.isOfNode) {
      // Bun then compares the names of their classes.
      const mayDiffer =
        $prelude.prototypeOf(a) !== $prelude.prototypeOf(b) ||
        $isObject(ownData(a, "constructor")) ||
        $isObject(ownData(b, "constructor"));
      if (this.isStrict && mayDiffer) return;
      // Whether it looks at these depends on how JavaScriptCore has laid out the objects.
      if (inheritsKeys(a, keys) || inheritsKeys(b, others)) return;
    }
    return this.properties(a, keys, b, others);
  }
  properties(a, keys, b, others, areErrors) {
    if (this.isStrict && keys.length !== others.length) return false;
    let i = 0;
    for (; i < keys.length && keys[i] === others[i]; i++)
      if (!(areErrors && keys[i] === "stack") && !this.values(a[keys[i]], b[keys[i]])) return false;
    if (i === keys.length && i === others.length) return true;
    const unpaired = new Set(others.slice(i));
    for (; i < keys.length; i++) {
      const key = keys[i];
      if (!unpaired.delete(key)) {
        if (!this.unpaired(a, b, key, areErrors)) return false;
      } else if (!(areErrors && key === "stack") && !this.values(a[key], b[key])) return false;
    }
    return [...unpaired].every(key => this.unpaired(a, b, key, areErrors, true));
  }
  /** For a key that only one of them lists. */
  unpaired(a, b, key, areErrors, isOfSecond) {
    if (this.isStrict) return false;
    const value = areErrors && key === "stack" ? undefined : (isOfSecond ? b : a)[key];
    if (value === undefined) return true;
    if (!areErrors || key === "__proto__" || !(key in (isOfSecond ? a : b))) return false;
    return isOfSecond ? this.values(a[key], value) : this.values(value, b[key]);
  }
}

const inEngine = (key, ...args) => $prelude.engine("read", $inEngine(key), undefined, ...args);
$provide("Bun.deepEquals", function deepEquals(...args) {
  const [a, b, isStrict = false] = args;
  if (args.length < 2 || typeof isStrict !== "boolean") return inEngine("Bun.deepEquals", ...args);
  const found = $prelude.compareData(a, b);
  if (found) return found > 0;
  const leave = (a, b) => inEngine("Bun.deepEquals", a, b, isStrict, args[3]);
  return new Comparison(isStrict, false, leave, !(isStrict && args[3])).whole(a, b);
});

const isEqualInEngine = $engineFunction("NodeUtilTypesModule.cpp:jsFunctionIsDeepStrictEqual");
function isDeepStrictEqual(a, b, skipsPrototypes) {
  if (skipsPrototypes) return isEqualInEngine(a, b, true);
  const found = $prelude.compareData(a, b);
  return found ? found > 0 : new Comparison(true, true, isEqualInEngine).whole(a, b);
}
$provide("NodeUtilTypesModule.cpp:jsFunctionIsDeepStrictEqual", isDeepStrictEqual);

module.exports = { isDeepStrictEqual };
