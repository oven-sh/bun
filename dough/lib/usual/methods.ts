// The methods of the library as values, which can be called on anything
import { remove } from "./dynamic.ts";

type List = Gc<unknown[]>;

function lengthOf(o: unknown): int {
  return Math.min(Math.max($integerOf($numberOf(o.length)), 0), Number.MAX_SAFE_INTEGER);
}

function placeIn(given: unknown, length: int, otherwise: int): int {
  return given === undefined ? otherwise : $relative($integerOf($numberOf(given)), length);
}

function move(o: unknown, from: int, to: int): void {
  if (from in o) o[to] = o[from];
  else drop(o, to);
}

function drop(o: unknown, at: int): void {
  remove(o, $str(at));
}

function mustMakeLists(o: unknown): void {
  const maker = $isAnyList(o) ? o.constructor : undefined;
  check(maker === undefined || maker === $constructorOf($vague<List>([])));
}

function present(o: unknown, from: int, to: int): List {
  const all: List = [];
  for (let i = from; i < to; i++) all.push(i in o ? o[i] : $$hole());
  return all;
}

function items(o: unknown, from: int, to: int): List {
  const all: List = [];
  for (let i = from; i < to; i++) all.push(o[i]);
  return all;
}

function flatten(into: List, o: unknown, length: int, depth: number, make: unknown, self: unknown): List {
  for (let i = 0; i < length; i++) {
    if (!(i in o)) continue;
    const item = make === undefined ? o[i] : $call3(make, self, o[i], i, o);
    if (depth > 0 && $isAnyList(item)) flatten(into, item, lengthOf(item), depth - 1, undefined, undefined);
    else into.push(item);
  }
  return into;
}

function splice(o: unknown, length: int, args: unknown[]): List {
  const start = placeIn(args.at(0), length, 0), more = args.slice(2), gone = args.length === 0 ? 0 : args.length === 1 ? length - start : Math.min(Math.max($integerOf($numberOf(args[1])), 0), length - start);
  mustMakeLists(o);
  const taken = present(o, start, start + gone);
  if (more.length < gone) {
    for (let k = start; k < length - gone; k++) move(o, k + gone, k + more.length);
    for (let k = length; k > length - gone + more.length; k--) drop(o, k - 1);
  } else if (more.length > gone) {
    for (let k = length - gone; k > start; k--) move(o, k + gone - 1, k + more.length - 1);
  }
  for (let i = 0; i < more.length; i++) o[start + i] = more[i];
  o.length = length - gone + more.length;
  return taken;
}

function change(name: string, o: unknown, length: int, args: unknown[]): unknown {
  check(length + args.length <= Number.MAX_SAFE_INTEGER);
  if (name === "splice") return splice(o, length, args);
  if (name === "push" || name === "unshift") {
    for (let k = length; name === "unshift" && args.length > 0 && k > 0; k--) move(o, k - 1, k + args.length - 1);
    for (let i = 0; i < args.length; i++) o[name === "push" ? length + i : i] = args[i];
    return (o.length = length + args.length);
  }
  if (name === "pop" || name === "shift") {
    const taken = length === 0 ? undefined : o[name === "pop" ? length - 1 : 0];
    for (let k = 1; name === "shift" && k < length; k++) move(o, k, k - 1);
    if (length > 0) drop(o, length - 1);
    o.length = Math.max(length - 1, 0);
    return taken;
  }
  if (name === "sort") {
    const sorted = $vague(present(o, 0, length)).sort(args.at(0));
    for (let i = 0; i < length && length > 1; i++) i in sorted ? (o[i] = sorted[i]) : drop(o, i);
  } else if (name === "reverse") {
    for (let low = 0, high = length - 1; low < high; low++, high--) {
      const a = $vague(present(o, low, low + 1)), b = $vague(present(o, high, high + 1));
      0 in b ? (o[low] = b[0]) : 0 in a && drop(o, low);
      0 in a ? (o[high] = a[0]) : 0 in b && drop(o, high);
    }
  } else if (name === "fill") {
    for (let i = placeIn(args.at(1), length, 0), end = placeIn(args.at(2), length, length); i < end; i++) o[i] = args.at(0);
  } else {
    const to = placeIn(args.at(0), length, 0), from = placeIn(args.at(1), length, 0), count = Math.min(placeIn(args.at(2), length, length) - from, length - to), isBackwards = from < to && to < from + count;
    for (let i = 0; i < count; i++) move(o, from + (isBackwards ? count - 1 - i : i), to + (isBackwards ? count - 1 - i : i));
  }
  return o;
}

export function $changeLike(name: string, o: unknown, args: Gc<unknown[]>): unknown {
  return change(name, o, lengthOf(o), args);
}

function find(name: string, o: unknown, length: int, test: unknown, self: unknown): unknown {
  const isLast = name.startsWith("findLast");
  for (let n = 0; n < length; n++) {
    const i = isLast ? length - 1 - n : n, item = o[i];
    if ($call3(test, self, item, i, o)) return name.endsWith("Index") ? i : item;
  }
  return name.endsWith("Index") ? -1 : undefined;
}

function reduce(o: unknown, length: int, args: unknown[], isRight: boolean): unknown {
  let sum = args.at(1), hasBegun = args.length > 1;
  for (let n = 0; n < length; n++) {
    const i = isRight ? length - 1 - n : n;
    if (!(i in o)) continue;
    sum = hasBegun ? $call4(args[0], undefined, sum, o[i], i, o) : o[i];
    hasBegun = true;
  }
  if (!hasBegun) throw new TypeError((isRight ? "reduceRight" : "reduce") + " of empty array with no initial value");
  return sum;
}

function visit(name: string, o: unknown, length: int, f: unknown, self: unknown): unknown {
  const made: List = [];
  if (name === "map" || name === "filter") mustMakeLists(o);
  for (let i = 0; i < length; i++) {
    if (!(i in o)) {
      if (name === "map") made.push($$hole());
      continue;
    }
    const item = o[i], said = $call3(f, self, item, i, o);
    if (name === "map") made.push(said);
    else if (name === "filter" && said) made.push(item);
    else if (name === "some" ? said : name === "every" && !said) return name === "some";
  }
  return name === "forEach" ? undefined : name === "map" || name === "filter" ? made : name === "every";
}

function seek(name: string, o: unknown, length: int, args: unknown[]): unknown {
  const what = args.at(0);
  if (name === "lastIndexOf") {
    const from = args.length > 1 ? $integerOf($numberOf(args[1])) : length - 1;
    for (let i = from < 0 ? length + from : Math.min(from, length - 1); i >= 0; i--) if (i in o && o[i] === what) return i;
    return -1;
  }
  for (let i = placeIn(args.at(1), length, 0); i < length; i++) {
    if (name === "indexOf" && !(i in o)) continue;
    const item = o[i];
    if (item === what || (name === "includes" && item !== item && what !== what)) return name === "includes" ? true : i;
  }
  return name === "includes" ? false : -1;
}

export function $concatOf(o: unknown, args: unknown[]): List {
  const all: List = [];
  for (const part of [o, ...args]) {
    const spreads = part !== null && (typeof part === "object" || typeof part === "function") ? part[$$wellKnown("@@isConcatSpreadable")] : undefined;
    if (spreads === undefined ? $isAnyList(part) : spreads) for (let i = 0, count = lengthOf(part); i < count; i++) all.push(i in part ? part[i] : $$hole());
    else all.push(part);
  }
  return all;
}

function* over(o: unknown, name: string): Generator<unknown> {
  for (let i = 0; i < lengthOf(o); i++) yield name === "keys" ? i : name === "values" ? o[i] : $vague<List>([i, o[i]]);
}

function copy(name: string, o: unknown, length: int, args: unknown[]): unknown {
  if (name === "toSorted") return $vague(items(o, 0, length)).sort(args.at(0));
  const all: List = [];
  if (name === "toReversed") {
    for (let i = length - 1; i >= 0; i--) all.push(o[i]);
    return all;
  }
  if (name === "with") {
    const given = $integerOf($numberOf(args.at(0))), at = given < 0 ? length + given : given;
    if (at < 0 || at >= length) throw new RangeError("Array index out of range");
    for (let i = 0; i < length; i++) all.push(i === at ? args.at(1) : o[i]);
    return all;
  }
  const start = placeIn(args.at(0), length, 0), gone = args.length === 0 ? 0 : args.length === 1 ? length - start : Math.min(Math.max($integerOf($numberOf(args[1])), 0), length - start);
  all.push(...items(o, 0, start), ...args.slice(2));
  all.push(...items(o, start + gone, length));
  return all;
}

function join(o: unknown, length: int, separator: unknown): string {
  const out = new TextBuilder(), between = separator === undefined ? "," : $textOf(separator);
  stackGuard();
  return $onceInside($knownBy(o), () => {
    for (let i = 0; i < length; i++) {
      const item = o[i];
      if (i > 0) out.add(between);
      if (item != null) out.add($textOf(item));
    }
    return out.finish();
  });
}

function ofLists(name: string, o: unknown, args: unknown[]): unknown {
  if (name === "keys" || name === "values" || name === "entries") {
    const made = over(o, name);
    made.$staysOpen = true;
    return made;
  }
  if (name === "concat") return mustMakeLists(o), $concatOf(o, args);
  if (name === "toString") return o.join();
  const length = lengthOf(o);
  if (" push pop shift unshift splice sort reverse fill copyWithin ".includes(" " + name + " ")) return change(name, o, length, args);
  if (name === "join") return join(o, length, args.at(0));
  if (name === "at") {
    const given = $integerOf($numberOf(args.at(0))), at = given < 0 ? length + given : given;
    return at < 0 || at >= length ? undefined : o[at];
  }
  if (name === "indexOf" || name === "lastIndexOf" || name === "includes") return seek(name, o, length, args);
  if (name.startsWith("to") || name === "with") return copy(name, o, length, args);
  if (name === "slice") {
    const from = placeIn(args.at(0), length, 0), to = placeIn(args.at(1), length, length);
    return mustMakeLists(o), present(o, from, to);
  }
  if (name === "flat") return mustMakeLists(o), flatten([], o, length, args.at(0) === undefined ? 1 : $numberOf(args[0]), undefined, undefined);
  if (typeof args.at(0) !== "function") throw new TypeError("Array.prototype." + name + " callback must be a function");
  if (name === "flatMap") return mustMakeLists(o), flatten([], o, length, 1, args[0], args.at(1));
  if (name.startsWith("find")) return find(name, o, length, args[0], args.at(1));
  return name.startsWith("reduce") ? reduce(o, length, args, name === "reduceRight") : visit(name, o, length, args[0], args.at(1));
}

export function $onLists(name: string, o: unknown, args: unknown[]): unknown {
  if (o == null) throw new TypeError("Array.prototype." + name + " requires that |this| not be null or undefined");
  check(typeof o !== "string" || !" concat push pop shift unshift splice sort reverse fill copyWithin ".includes(" " + name + " "));
  check(typeof o === "object" || typeof o === "function" || (typeof o === "string" && (typeof args.at(0) !== "function" || (args[0].length > 0 && args[0].length < (name.startsWith("reduce") ? 4 : 3)))));
  return ofLists(name, typeof o === "string" ? $vague<List>(o.split("").map((c): unknown => c)) : o, args);
}

function isOf(owner: string, o: unknown): boolean {
  return $asMade(o, (it): boolean => $classNameOf(it) === owner || (owner === "Promise" && $isPromise(it)));
}

function cursorOver<S>(it: S, name: string): unknown {
  if ($kindOf(it) !== $Kind.Map && $kindOf(it) !== $Kind.Set) return check(false);
  return name === "keys" ? $lastingKeys<unknown, S>(it) : name === "values" ? $lastingValues<unknown, S>(it) : $lastingEntries<unknown, S>(it);
}

function visitAll(owner: string, o: unknown, visit: unknown, self: unknown): void {
  if (typeof visit !== "function") throw new TypeError(owner + ".prototype.forEach callback must be a function");
  const tell = $tellingThree(visit, o, self);
  $asMade(o, it => {
    if ($kindOf(it) === $Kind.Map || $kindOf(it) === $Kind.Set) it.forEach((value, key) => void tell(value, key));
    else check(false);
  });
}

function ofOthers(owner: string, name: string, o: unknown, args: unknown[]): unknown {
  if (!isOf(owner, o)) throw new TypeError(owner === "Date" ? "Type error" : owner === "Promise" ? "|this| is not a Promise" : owner + " operation called on non-" + owner + " object");
  if (name === "keys" || name === "values" || name === "entries") return $asMade(o, (it): unknown => cursorOver(it, name));
  const a = args.at(0), b = args.at(1);
  if ($mentions("get") && name === "get") return o.get(a);
  if ($mentions("set") && name === "set") return o.set(a, b);
  if ($mentions("has") && name === "has") return o.has(a);
  if ($mentions("delete") && name === "delete") return o.delete(a);
  if ($mentions("clear") && name === "clear") return o.clear();
  if ($mentions("forEach") && name === "forEach") return visitAll(owner, o, a, b);
  if ($mentions("add") && name === "add") return o.add(a);
  if (name === "then") return o.then(a, b);
  if ($mentions("catch") && name === "catch") return o.catch(a);
  if ($mentions("finally") && name === "finally") return o.finally(a);
  if ($mentions("getTime") && name === "getTime") return o.getTime();
  if ($mentions("getFullYear") && name === "getFullYear") return o.getFullYear();
  if ($mentions("getMonth") && name === "getMonth") return o.getMonth();
  if ($mentions("getDate") && name === "getDate") return o.getDate();
  if ($mentions("getDay") && name === "getDay") return o.getDay();
  if ($mentions("getHours") && name === "getHours") return o.getHours();
  if ($mentions("getMinutes") && name === "getMinutes") return o.getMinutes();
  if ($mentions("getSeconds") && name === "getSeconds") return o.getSeconds();
  if ($mentions("getUTCFullYear") && name === "getUTCFullYear") return o.getUTCFullYear();
  if ($mentions("getUTCMonth") && name === "getUTCMonth") return o.getUTCMonth();
  if ($mentions("getUTCDate") && name === "getUTCDate") return o.getUTCDate();
  if ($mentions("getUTCDay") && name === "getUTCDay") return o.getUTCDay();
  if ($mentions("getUTCHours") && name === "getUTCHours") return o.getUTCHours();
  if ($mentions("toISOString") && name === "toISOString") return o.toISOString();
  if (name === "toJSON") return o.toJSON();
  if (name === "valueOf") return o.valueOf();
  if (name === "toString") return o.toString();
  if ($mentions("setTime") && name === "setTime") return o.setTime(a);
  if ($mentions("test") && name === "test") return o.test(a);
  if ($mentions("exec") && name === "exec") return o.exec(a);
  check(false);
  return undefined;
}

const NAMES = new Map<string, string>([
  ["Array", " at concat copyWithin entries every fill filter find findIndex findLast findLastIndex flat flatMap forEach includes indexOf join keys lastIndexOf map pop push reduce reduceRight reverse shift slice some sort splice toReversed toSorted toSpliced toString unshift values with "],
  ["Object", " hasOwnProperty toString valueOf "],
  ["Function", " apply bind call "],
  ["Map", " get set has delete clear forEach keys values entries "],
  ["Set", " add has delete clear forEach keys values entries "],
  ["WeakMap", " get set has delete "],
  ["WeakSet", " add has delete "],
  ["Promise", " then catch finally "],
  ["Date", " getTime getFullYear getMonth getDate getDay getHours getMinutes getSeconds getUTCFullYear getUTCMonth getUTCDate getUTCDay getUTCHours toISOString toJSON valueOf toString setTime "],
  ["RegExp", " test exec toString "],
]);

/** What an instance of `owner` inherits by that name */
export function $methodCalled(owner: string, name: string): unknown {
  const from = NAMES.get(owner)?.includes(" " + name + " ") === true ? owner : NAMES.get("Object")!.includes(" " + name + " ") ? "Object" : "";
  if (from === "") return $mustNotBeInherited(name), undefined;
  if (from === "Object" || from === "Function") return from === "Object" ? $$root().$get(name) : $ofAllFunctions(name);
  return $knownMember(from, name) ?? $memberBy(from, name, (self, all) => (from === "Array" ? $onLists(name, self, all) : ofOthers(from, name, self, all)));
}

function isPlace(key: string): boolean {
  return key === "length" || $str($toNumber(key)) === key;
}

function bySymbol<T>(it: T, name: string): unknown {
  if (name.startsWith("@@@") || name === "@@isConcatSpreadable") return undefined;
  if ($kindOf(it) === $Kind.List) return name === "@@iterator" ? $methodCalled("Array", "values") : (check(name !== "@@unscopables"), undefined);
  if (name === "@@iterator") return $methodCalled($classNameOf(it), $kindOf(it) === $Kind.Map ? "entries" : "values");
  return name === "@@toStringTag" ? $classNameOf(it) : undefined;
}

/** `it[key]`, or EMPTY if that is not inherited from the library */
export function $inheritedMember<T>(it: T, key: unknown): unknown | Empty {
  const isList = $kindOf(it) === $Kind.List && !("$items" in it), isCollection = $kindOf(it) === $Kind.Map || $kindOf(it) === $Kind.Set;
  if (typeof key === "symbol") return isList || isCollection ? bySymbol(it, $nameOfSymbol(key)) : EMPTY;
  if (typeof key !== "string") return EMPTY;
  if ($kindOf(it) === $Kind.Function) return key === "call" || key === "apply" || key === "bind" ? $methodCalled("Function", key) : EMPTY;
  const isOther = $isPromise(it) || $classNameOf(it) === "Date" || $classNameOf(it) === "WeakMap" || $classNameOf(it) === "WeakSet";
  if (isList ? isPlace(key) : !isCollection && !isOther) return EMPTY;
  if (key === "constructor") return $constructorOf(it);
  if (isCollection) return key === "size" ? it.size : $methodCalled($classNameOf(it), key);
  if (isList || $isPromise(it)) return $methodCalled(isList ? "Array" : "Promise", key);
  return $methodCalled($classNameOf(it), key) ?? check(key === "then");
}
