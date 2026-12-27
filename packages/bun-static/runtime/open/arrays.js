// Arrays and typed arrays, step by step as specified. The methods of the directory above leave to these whatever is not regular.

/** The members that regular arrays count on. A change to one, or an element of its holder, makes all arrays irregular. */
const GUARDS = new Map([
  [Object.prototype, ["return", Symbol.isConcatSpreadable]],
  [Array.prototype, ["constructor", Symbol.iterator, Symbol.isConcatSpreadable]],
  [Array, [Symbol.species]],
  [IndexSteps.prototype, ["next", "return"]],
  [Steps.prototype, ["return"]],
  [Iterator.prototype, ["return"]],
  [TypedArray, [Symbol.species]],
  [TypedArray.prototype, [Symbol.iterator]],
]);
function throwRestricted() {
  throwTypeError("'arguments', 'callee', and 'caller' cannot be accessed in this context.");
}
/** A dynamic one starts with the shape, the prototype and the slots of this. */
const ARGUMENTS = Object.create(Object.prototype, {
  callee: { get: throwRestricted, set: throwRestricted },
  [Symbol.iterator]: { value: Array.prototype.values, writable: true, configurable: true },
});
const VIEWS = { __proto__: null };
for (const name of FORMATS) {
  const C = (VIEWS[`${name}Array`] = globalThis[`${name}Array`]);
  GUARDS.set(C, [Symbol.species]).set(C.prototype, ["constructor", Symbol.iterator]);
}

function lengthOfAny(o) {
  "use shared";
  // An iterator asks at each step.
  stopIfLate();
  const length = $is(o, "indexed") ? $c_dyn_get_for(o, "length", o) : o.length;
  return $min($max(toInteger(length), 0), Number.MAX_SAFE_INTEGER);
}
const lengthOfList = o => ($is(o, "indexed") && $isRegular(o) ? o.length : lengthOfAny(o));
function listOf(x) {
  if ($is(x, "typed") && $isRegular(x) && x.length <= 2 ** 27) return tail(x, 0);
  const [out, length] = [[], lengthOfList(objectOnly(x))];
  if (length > 2 ** 27) throw newStackOverflow();
  for (let i = 0; i < length; i++) $push(out, x[i]);
  return out;
}
function numbersInView(handle) {
  "use shared";
  "use rare";
  if ($c_host_view_size(idOf(handle) | 0, 0) <= 64 || !engine("iteratesElements", handle)) return false;
  const out = [];
  return $c_dyn_append_view(out, handle) && out;
}
function spreadInto(out, source) {
  "use room";
  if ($isSparse(source) && SPARSE.length(source) > 2 ** 28) throwTooLong();
  if (
    $state(source) & IRREGULAR &&
    $c_dyn_length(source) > 2 ** 28 &&
    source[Symbol.iterator] === Array.prototype.values
  )
    throw new RangeError("Out of memory");
  if ($is(source, "indexed")) needList(out.length + source.length);
  if ($is(source, "indexed") && areDynamic(out, source) && $isUntouched(source) && source.length)
    return ($reserve(out, out.length + source.length), $c_dyn_append(out, source, 0, source.length, 0), out);
  const numbers = $is(source, "host") && numbersInView(source);
  if (numbers) return append(out, numbers);
  if ($is(source, "indexed")) $reserve(out, out.length + source.length);
  for (const item of source) {
    if (
      (out.length & 16383) === 16383 &&
      $is(source, "object") &&
      !$is(source, "host") &&
      $hasOwn(source, "$$searched")
    )
      needRoomForNext(out.length);
    if (!$is(source, "indexed")) (needList(out.length + 1), $reserve(out, out.length + 1));
    $push(out, item);
  }
  return out;
}
class IndexSteps extends Steps {
  constructor(list, kind) {
    super();
    this.$$list = list;
    this.$$kind = kind;
    this.$$index = -1;
  }
  $$step() {
    const list = this.$$list;
    const next = this.$$index + 1;
    if (!(next < 2147483647))
      return $isSparse(list) && next === 2147483647 && SPARSE.length(list) > next && throwTooLong();
    const more =
      next <
      ($is(list, "typed")
        ? (checkAttached(list), list.length)
        : $isSparse(list)
          ? (stopIfLate(), SPARSE.length(list))
          : lengthOfList(list));
    // If a getter of the length has finished this, only the present item is left.
    if (more && this.$$index === 2147483647)
      this.$$list = { length: 0, [next]: this.$$kind !== "keys" && $item(list, next) };
    if (__mentions.transfer && !more && !$is(list, "indexed") && hasWords(list)) checkAttached(viewOnly(list.$$words));
    this.$$index = more ? next : 2147483647;
    return more;
  }
  $$current() {
    if (this.$$kind === "keys") return this.$$index;
    const value = $item(this.$$list, this.$$index);
    return this.$$kind === "values" ? value : [this.$$index, value];
  }
}
function filled(count, value) {
  "use room";
  const length = typeof count === "number" ? arrayLength(count) : 1;
  const out = [];
  if (!$isRegular(out)) return ((out.length = length), ANY_LIST.fill(out, $any([value])), out);
  $reserve(out, length);
  for (let i = 0; i < length; i++) $push(out, value);
  return out;
}

const MAX_INDEX = Number.MAX_SAFE_INTEGER;
const LIST_TOO_LONG = "Length exceeded the maximum array length";
const listReceiver = (x, name) =>
  x == null ? throwTypeError(`Array.prototype.${name} requires that |this| not be null or undefined`) : toObject(x);
const listCallback = (f, name) =>
  typeof f === "function" ? f : throwTypeError(`Array.prototype.${name} callback must be a function`);
/** Reading past the end could find an element of a prototype. */
const nth = (args, n) => (n < args.length ? args[n] : undefined);
const listPosition = (x, length, fallback) => (x === undefined ? fallback : startIn(length, toInteger(x)));
/** An array that has found no room for its length grows as it is filled. */
function needRoomToFill(o, i) {
  "use shared";
  "use rare";
  if ($is(o, "array") && !isProxy(o) && !$hasOwn(o, i)) needRoomForNext(i);
}
/** A loop over an array ends by itself, and must not leave its elements half moved. */
function stopUnlessArray(o) {
  "use inline";
  if (__mentions.vm && (!$is(o, "array") || isProxy(o))) stopIfLate();
}
/** The first position from this one on that may have an element. */
function pastHoles(o, i, step) {
  stopUnlessArray(o);
  return $state(o) & IRREGULAR && i >= 0 && i < 4294967295 ? $c_dyn_skip_holes(o, i >>> 0, step) : i;
}
const setListLength = (o, length) =>
  $is(o, "array") && $state(o) & FIXED_LENGTH ? throwReadOnly() : (o.length = length);
function listOfLength(length) {
  const out = $any([]);
  return ((out.length = arrayLength(length)), out);
}
function newOfSpecies(o, length) {
  "use shared";
  let C = isArray(o) ? o.constructor : undefined;
  if ($is(C, "object")) C = C[Symbol.species] ?? undefined;
  if (C === undefined || C === Array) return listOfLength(length);
  return $c_dyn_is_constructor(C)
    ? new C(length)
    : throwTypeError("Species construction did not get a valid constructor");
}
function copyElements(to, at, o, from, count) {
  "use shared";
  for (let i = from; (i = pastHoles(o, i, 1)) < from + count; i++) if (i in o) $define(to, at + (i - from), o[i]);
}
function moveElements(o, to, from, count, step) {
  "use shared";
  for (let n = step > 0 ? 0 : count - 1; ; n += step) {
    n +=
      step * $min((pastHoles(o, from + n, step) - (from + n)) * step, (pastHoles(o, to + n, step) - (to + n)) * step);
    if (n < 0 || n >= count) return;
    from + n in o ? (o[to + n] = o[from + n]) : delete o[to + n];
  }
}
function replaceElements(o, length, start, count, items) {
  "use shared";
  const growth = items.length - count;
  if (growth) moveElements(o, start + items.length, start + count, length - start - count, growth < 0 ? 1 : -1);
  for (let i = length - 1; (i = pastHoles(o, i, -1)) >= length + growth; i--) delete o[i];
  for (let n = 0; n < items.length; n++) o[start + n] = items[n];
  return setListLength(o, length + growth);
}
/** Of a receiver and its object, below the length. That of a string would make a property for each of its characters. */
const hasItem = (x, o, i) => typeof x === "string" || i in o;
const itemIn = (x, o, i) => (typeof x === "string" ? x[i] : o[i]);
function walkList(x, args, name) {
  "use shared";
  const o = listReceiver(x, name);
  const [length, f, self] = [lengthOfAny(o), listCallback(nth(args, 0), name), nth(args, 1)];
  const out = name === "map" || name === "filter" ? newOfSpecies(o, name === "map" ? length : 0) : undefined;
  for (let i = 0, count = 0; (i = pastHoles(o, i, 1)) < length; i++) {
    if (!hasItem(x, o, i)) continue;
    const item = itemIn(x, o, i);
    const result = $call(f, self, item, i, o);
    if (out) name === "map" ? $define(out, i, result) : result && $define(out, count++, item);
    else if (result ? name === "some" : name === "every") return true;
  }
  return out;
}
function findInList(x, args, name, step, wantsIndex) {
  "use shared";
  const o = listReceiver(x, name);
  const [length, f] = [lengthOfAny(o), listCallback(nth(args, 0), name)];
  for (let i = step > 0 ? 0 : length - 1; i >= 0 && i < length; i += step) {
    stopIfLate();
    const item = itemIn(x, o, i);
    if ($call(f, nth(args, 1), item, i, o)) return wantsIndex ? i : item;
  }
  if (wantsIndex) return -1;
}
function reduceList(x, args, name, step) {
  "use shared";
  const o = listReceiver(x, name);
  const [length, f] = [lengthOfAny(o), listCallback(nth(args, 0), name)];
  let [sum, hasSum] = [nth(args, 1), args.length > 1];
  for (let i = step > 0 ? 0 : length - 1; (i = pastHoles(o, i, step)) >= 0 && i < length; i += step)
    if (hasItem(x, o, i)) ((sum = hasSum ? f(sum, itemIn(x, o, i), i, o) : itemIn(x, o, i)), (hasSum = true));
  return hasSum ? sum : throwTypeError(`${name} of empty array with no initial value`);
}
function searchList(o, length, args, step) {
  "use shared";
  if (!length) return -1;
  const from = args.length > 1 ? toInteger(args[1]) : step > 0 ? 0 : -1;
  let i = step > 0 ? startIn(length, from) : from < 0 ? length + from : $min(from, length - 1);
  for (; (i = pastHoles(o, i, step)) >= 0 && i < length; i += step) if (i in o && o[i] === nth(args, 0)) return i;
  return -1;
}
function includesItem(o, length, args) {
  "use shared";
  const item = nth(args, 0);
  for (
    let i = length && listPosition(nth(args, 1), length, 0);
    (item === undefined ? i : (i = pastHoles(o, i, 1))) < length;
    i++
  )
    if (sameValueZero(o[i], item)) return true;
  return false;
}
function flattenAny(out, at, o, length, depth, f, self) {
  "use shared";
  for (let i = 0; (i = pastHoles(o, i, 1)) < length; i++) {
    if (!(i in o)) continue;
    const item = f ? $call(f, self, o[i], i, o) : o[i];
    if (depth > 0 && isArray(item)) at = flattenAny(out, at, item, lengthOfAny(item), depth - 1, undefined, undefined);
    else $define(out, at++, item);
  }
  return at;
}
/** An array of any kind as a dense one, without its holes. */
function flattened(x) {
  "use shared";
  "use rare";
  if (!isArray(x)) return x;
  const out = $any([]);
  return (flattenAny(out, 0, x, lengthOfAny(x), 0, undefined, undefined), out);
}
const spreadable = (x, wanted) => ((isExotic(x) || !$isRegular(x)) && wanted ? flattened($any(x)) : x);
function listComparator(compare, name) {
  if (compare === undefined || typeof compare === "function") return compare;
  return throwTypeError(`Array.prototype.${name} requires the comparator argument to be a function or undefined`);
}
function joinList(o, length, separator, locale) {
  "use shared";
  const between = separator === undefined ? "," : `${separator}`;
  if (isJoining($c_address_of(o))) return "";
  if ((length - 1) * between.length >= TOO_LONG) throw new RangeError("Out of memory");
  let [text, last] = ["", 0];
  // A getter may come back here too.
  $push(joining, $c_address_of(o));
  try {
    for (let i = 0; (i = pastHoles(o, i, 1)) < length; i++) {
      const item = o[i];
      if (item == null) continue;
      text += i === last + 1 ? between : between.repeat(i - last);
      text += locale ? `${item.toLocaleString(nth(locale, 0), nth(locale, 1))}` : `${item}`;
      last = i;
    }
  } finally {
    $pop(joining);
  }
  return length ? text + between.repeat(length - 1 - last) : "";
}
function denseCopy(length, itemAt) {
  const out = (arrayLength(length), []);
  if (length > 2 ** 28) throw new RangeError("Out of memory");
  for (let i = 0; i < length; i++) $push(out, itemAt(i));
  return $any(out);
}
const countToRemove = (args, rest) => (args.length === 1 ? rest : $min($max(toInteger(nth(args, 1)), 0), rest));

/** Each gets the receiver and a list of the arguments. */
const ANY_LIST = {
  at(x, args) {
    const o = listReceiver(x, "at");
    const [length, n] = [lengthOfAny(o), toInteger(nth(args, 0))];
    if (n >= -length && n < length) return o[n < 0 ? n + length : n];
  },
  forEach: (x, args) => void walkList(x, args, "forEach"),
  some: (x, args) => !!walkList(x, args, "some"),
  every: (x, args) => !walkList(x, args, "every"),
  map: (x, args) => walkList(x, args, "map"),
  filter: (x, args) => walkList(x, args, "filter"),
  find: (x, args) => findInList(x, args, "find", 1, false),
  findIndex: (x, args) => +findInList(x, args, "findIndex", 1, true),
  findLast: (x, args) => findInList(x, args, "findLast", -1, false),
  findLastIndex: (x, args) => +findInList(x, args, "findLastIndex", -1, true),
  reduce: (x, args) => reduceList(x, args, "reduce", 1),
  reduceRight: (x, args) => reduceList(x, args, "reduceRight", -1),
  indexOf: (x, args) => searchList((x = toObject(x)), lengthOfAny(x), args, 1),
  lastIndexOf: (x, args) => searchList((x = toObject(x)), lengthOfAny(x), args, -1),
  includes: (x, args) => includesItem((x = listReceiver(x, "includes")), lengthOfAny(x), args),
  join: (x, args) => joinList((x = toObject(x)), lengthOfAny(x), nth(args, 0), undefined),
  keys: x => new IndexSteps(toObject(x), "keys"),
  values: x => new IndexSteps(toObject(x), "values"),
  entries: x => new IndexSteps(toObject(x), "entries"),
  push(x, args) {
    const pushed = args.length === 1 && $c_dyn_push_far(x, args[0]);
    if (pushed) return pushed;
    const o = toObject(x);
    let length = lengthOfAny(o);
    if (length + args.length > MAX_INDEX)
      throwTypeError("push cannot produce an array of length larger than (2 ** 53) - 1");
    for (let n = 0; n < args.length; n++) o[length++] = args[n];
    if (length > 4294967295 && args.length === 1 && $is(o, "array")) throw new RangeError(LIST_TOO_LONG);
    return setListLength(o, length);
  },
  pop(x) {
    const o = toObject(x);
    const length = lengthOfAny(o);
    const last = length ? o[length - 1] : undefined;
    if (length) delete o[length - 1];
    return (setListLength(o, length && length - 1), last);
  },
  shift(x) {
    const o = toObject(x);
    const length = lengthOfAny(o);
    const first = length ? o[0] : undefined;
    return (replaceElements(o, length, 0, length && 1, $any([])), first);
  },
  unshift(x, args) {
    const o = toObject(x);
    const length = lengthOfAny(o);
    if (length + args.length > MAX_INDEX)
      throwTypeError("unshift cannot produce an array of length larger than (2 ** 53) - 1");
    return +replaceElements(o, length, 0, 0, args);
  },
  splice(x, args) {
    const o = toObject(x);
    const length = lengthOfAny(o);
    const start = listPosition(nth(args, 0), length, 0);
    const [count, items] = [countToRemove(args, length - start), tail(listOnly(args), 2)];
    if (length - count + items.length > MAX_INDEX)
      throwTypeError("Splice cannot produce an array of length larger than (2 ** 53) - 1");
    const removed = newOfSpecies(o, count);
    copyElements(removed, 0, o, start, count);
    removed.length = count;
    return (replaceElements(o, length, start, count, $any(items)), removed);
  },
  slice(x, args) {
    const o = toObject(x);
    const length = lengthOfAny(o);
    const from = listPosition(nth(args, 0), length, 0);
    const count = $max(listPosition(nth(args, 1), length, length) - from, 0);
    const out = newOfSpecies(o, count);
    return (copyElements(out, 0, o, from, count), (out.length = count), out);
  },
  concat(x, args) {
    const o = toObject(x);
    const out = newOfSpecies(o, 0);
    let at = 0;
    for (let n = -1; n < args.length; n++) {
      const item = n < 0 ? o : args[n];
      const said = $is(item, "object") && item[Symbol.isConcatSpreadable];
      const spreads = said === undefined ? isArray(item) : said;
      const count = spreads ? lengthOfAny(item) : 1;
      if (at + count > MAX_INDEX) throwTypeError(LIST_TOO_LONG);
      spreads ? copyElements(out, at, item, 0, count) : $define(out, at, item);
      at += count;
    }
    return ((out.length = at), out);
  },
  flat(x, args) {
    const o = toObject(x);
    const [length, depth] = [lengthOfAny(o), nth(args, 0) === undefined ? 1 : toInteger(args[0])];
    const out = newOfSpecies(o, 0);
    return (flattenAny(out, 0, o, length, depth, undefined, undefined), out);
  },
  flatMap(x, args) {
    const o = listReceiver(x, "flatMap");
    const [length, f, out] = [lengthOfAny(o), listCallback(nth(args, 0), "flatMap"), newOfSpecies(o, 0)];
    return (flattenAny(out, 0, o, length, 1, f, nth(args, 1)), out);
  },
  fill(x, args) {
    const o = toObject(x);
    const length = lengthOfAny(o);
    const [start, end] = [listPosition(nth(args, 1), length, 0), listPosition(nth(args, 2), length, length)];
    const value = nth(args, 0);
    for (let i = start; i < end; i++) {
      // A sparse array turns dense on the way.
      if (
        (i & 0xffff) === 0xffff &&
        $is(o, "array") &&
        !isProxy(o) &&
        $isRegular(o, "prototype changes") &&
        end <= o.length
      ) {
        for (let n = i & 0x3fffffff, stop = end & 0x3fffffff; n < stop; n++) $put(o, n, value);
        break;
      }
      if ((i & 16383) === 16383) needRoomToFill(o, i);
      (length > 2 ** 28 ? stopIfLate() : stopUnlessArray(o), (o[i] = value));
    }
    return o;
  },
  copyWithin(x, args) {
    const o = toObject(x);
    const length = lengthOfAny(o);
    const [to, from] = [listPosition(nth(args, 0), length, 0), listPosition(nth(args, 1), length, 0)];
    const count = $min(listPosition(nth(args, 2), length, length) - from, length - to);
    return (moveElements(o, to, from, count, from < to && to < from + count ? -1 : 1), o);
  },
  reverse(x) {
    const o = toObject(x);
    const last = lengthOfAny(o) - 1;
    for (let low = 0; (low = $min(pastHoles(o, low, 1), last - pastHoles(o, last - low, -1))) < last - low; low++) {
      const high = last - low;
      const hasLow = low in o;
      const [lower, hasHigh] = [hasLow && o[low], high in o];
      hasHigh ? (o[low] = o[high]) : hasLow && delete o[low];
      hasLow ? (o[high] = lower) : hasHigh && delete o[high];
    }
    return o;
  },
  sort(x, args) {
    const [compare, o] = [listComparator(nth(args, 0), "sort"), toObject(x)];
    const [length, items] = [lengthOfAny(o), listOnly($any([]))];
    if (length < 2) return o;
    for (let i = 0; (i = pastHoles(o, i, 1)) < length; i++) if (i in o) $push(items, o[i]);
    sortList(items, compare);
    for (let i = 0; i < items.length; i++) o[i] = items[i];
    for (let i = items.length; (i = pastHoles(o, i, 1)) < length; i++) delete o[i];
    return o;
  },
  toSorted(x, args) {
    const [compare, o] = [listComparator(nth(args, 0), "toSorted"), toObject(x)];
    return sortList(listOnly(denseCopy(lengthOfAny(o), i => o[i])), compare);
  },
  toReversed(x) {
    const o = toObject(x);
    const length = lengthOfAny(o);
    return denseCopy(length, i => o[length - 1 - i]);
  },
  with(x, args) {
    const o = toObject(x);
    const [length, n] = [lengthOfAny(o), toInteger(nth(args, 0))];
    if (n >= length || n < -length) throw new RangeError("Array index out of range");
    return denseCopy(length, i => (i === (n < 0 ? n + length : n) ? nth(args, 1) : o[i]));
  },
  toSpliced(x, args) {
    const o = toObject(x);
    const length = lengthOfAny(o);
    const start = listPosition(nth(args, 0), length, 0);
    const [count, added] = [countToRemove(args, length - start), $max(args.length - 2, 0)];
    if (length - count + added > MAX_INDEX) throwTypeError("Array length exceeds 2**53 - 1");
    return denseCopy(length - count + added, i =>
      i < start ? o[i] : i < start + added ? args[i - start + 2] : o[i - added + count],
    );
  },
};
const isPlainItem = x =>
  !isExotic(x) && $isRegular(x) && !(__mentions.spreadable && $is(x, "object") && Symbol.isConcatSpreadable in x);
implement(Array.prototype, {
  concat(...items) {
    "use sparse";
    let isPlain = $is(this, "array") && isPlainItem(this);
    for (const item of items) isPlain &&= isPlainItem(item);
    if (!isPlain) return ANY_LIST.concat($any(this), $any(items));
    const out = copyRange([], this, 0, this.length);
    for (const item of items) addListOrItem(out, item);
    return out;
  },
  toString() {
    "use shared";
    const o = toObject(this);
    const { join } = o;
    return typeof join === "function" ? $call(join, o) : taggedText(o);
  },
});
__native(Array.prototype.toLocaleString, function (...args) {
  const o = $any(toObject(this));
  return joinList(o, lengthOfAny(o), undefined, $any(args));
});

function listFrom(C, source, f, self) {
  "use shared";
  "use rare";
  const method = source[Symbol.iterator];
  if (method != null && typeof method !== "function") throwTypeError(`Array${NOT_A_METHOD}`);
  const length = method ? 0 : lengthOfAny(source);
  const out = C === Array || !$c_dyn_is_constructor(C) ? listOfLength(length) : method ? new C() : new C(length);
  let n = 0;
  if (method)
    for (const item of { [Symbol.iterator]: () => $call(method, source) })
      ($define(out, n, f ? $call(f, self, item, n) : item), n++);
  else for (; n < length; n++) $define(out, n, f ? $call(f, self, source[n], n) : source[n]);
  return ((out.length = n), out);
}
implement(Array, {
  of(...items) {
    if (this === Array || !this || !$c_dyn_is_constructor(this)) return items;
    const out = new this(items.length);
    for (let i = 0; i < items.length; i++) $define(out, i, items[i]);
    return ((out.length = items.length), out);
  },
  from(source, f, self) {
    checkFrom("Array", source, f);
    // The function may part the length of `arguments` from its elements.
    if (
      (this && this !== Array) ||
      !$isRegular(source) ||
      (f !== undefined && $is(source, "list") && !$is(source, "array"))
    )
      return listFrom($any(this), $any(source), $any(f), $any(self));
    return arrayFrom(source, self === undefined ? f : withReceiver(f, self));
  },
});

// Typed arrays

const DETACHED = "Underlying ArrayBuffer has been detached from the view or out-of-bounds";
const checkAttached = view =>
  void (__mentions.transfer && !view.length && view.$$buffer?.$$detached && throwTypeError(DETACHED));
const NO_VIEW = "Receiver should be a typed array view";
const NO_VIEW_AT_ALL = `${NO_VIEW} but was not an object`;
const viewOnly = x => ($is(x, "typed") ? x : throwTypeError($is(x, "object") ? NO_VIEW : NO_VIEW_AT_ALL));
/** Whether it is one of the proxies of system/views.js. */
const hasWords = x => __inParts && $is(x, "object") && $hasOwn(x, "$$words");
const hasBigInts = x => hasWords(x) && x.$$handler.name !== "Float16Array";
function callOnWords(f, name, view, ...args) {
  // If a list of arguments became dynamic, the prelude's others would too, and inherit the elements of Array.prototype.
  const list = [];
  for (let n = 0; n < args.length; n++) $push(list, $any($at(args, n)));
  return view.$$handler.callMember(f, name, view, list);
}
const attachedView = x => (checkAttached(viewOnly(x)), viewOnly(x));
const copyOfView = view => new VIEWS[view.$$kindOfArray](view);
function binarySpecies(o, otherwise) {
  "use shared";
  const { constructor } = o;
  if (constructor !== undefined && !$is(constructor, "object"))
    throwTypeError("constructor Property should not be null");
  const C = constructor?.[Symbol.species] ?? otherwise;
  return $c_dyn_is_constructor(C) ? C : throwTypeError("species is not a constructor");
}
function checkedView(made, length, name = "prototype.slice") {
  "use shared";
  if (!$is(made, "typed") && !hasWords(made) && !($is(made, "host") && ArrayBuffer.isView(made)))
    throwTypeError(
      name === "from"
        ? "Receiver should be a typed array view"
        : name === "of"
          ? "Argument needs to be a typed array."
          : "species constructor did not return a TypedArray View",
    );
  if (name === "prototype.slice" && hasBigInts(made))
    throwTypeError("Content types of source and created typed arrays are different");
  checkAttached(made);
  return made.length < length
    ? throwTypeError(`TypedArray.${name} constructed typed array of insufficient length`)
    : made;
}
const speciesOfView = view => binarySpecies(view, VIEWS[view.$$kindOfArray]);
const viewOfSpecies = (view, length) => checkedView(new (speciesOfView(view))(length), length);
function partOfSpecies(x, from, count) {
  const view = viewOnly(x);
  const buffer = bufferOf(view);
  const start = __mentions.transfer && buffer.$$detached ? 0 : $c_bytes_offset(view, buffer.$$bytes);
  const offset = start + from * view.$$size;
  return checkedView(new (speciesOfView(view))(buffer, offset, count), 0);
}
const viewCallback = (f, name) =>
  typeof f === "function" ? f : throwTypeError(`TypedArray.prototype.${name} callback must be a function`);
/** A view that is too long for parts is the engine's. An element of it costs far less than a call from there. */
const isLongView = x => $is(x, "host") && !$c_host_view_size(idOf(x) | 0, 2) && $c_host_view_size(idOf(x) | 0, 0) < 0;
function walkView(name, view, args) {
  "use shared";
  const [length, f, second] = [view.length >>> 0 || 2 ** 32, nth(args, 0), nth(args, 1)];
  const step = name === "reduceRight" || name === "findLast" || name === "findLastIndex" ? -1 : 1;
  if (name[0] === "f" && name !== "forEach")
    return findInList(view, args, name, step, name === "findIndex" || name === "findLastIndex");
  if (name[0] === "r") {
    let [sum, hasSum] = [second, args.length > 1];
    for (let i = step > 0 ? 0 : length - 1; i >= 0 && i < length; i += step, hasSum = true)
      (stopIfLate(), (sum = hasSum ? f(sum, view[i], i, view) : view[i]));
    return sum;
  }
  const last = name === "forEach" ? undefined : name === "some";
  for (let i = 0; i < length; i++) if ((stopIfLate(), !!$call(f, second, view[i], i, view) === last)) return last;
  return last === undefined ? last : !last;
}
const ANY_VIEW = {
  slice(x, args) {
    if (hasWords(x)) return callOnWords(TypedArray.prototype.slice, "slice", x, ...args);
    const view = attachedView(x);
    const { length } = view;
    const from = relative(nth(args, 0), length, 0);
    const count = $max(relative(nth(args, 1), length, length) - from, 0);
    const out = viewOfSpecies(view, count);
    if (count) checkAttached(view);
    if (
      $is(out, "typed") &&
      out.$$kindOfArray === view.$$kindOfArray &&
      (!out.$$buffer || out.$$buffer !== view.$$buffer)
    )
      $c_typed_move(out, 0, view, from, count, view.$$size);
    else for (let i = 0; i < count; i++) out[i] = view[from + i];
    return out;
  },
  subarray(x, args) {
    if (hasWords(x)) return callOnWords(TypedArray.prototype.subarray, "subarray", x, ...args);
    const { length } = viewOnly(x);
    const from = relative(nth(args, 0), length, 0);
    return partOfSpecies(x, from, $max(relative(nth(args, 1), length, length) - from, 0));
  },
  map(x, args) {
    if (hasWords(x)) return callOnWords(TypedArray.prototype.map, "map", x, ...args);
    const [{ length }, f] = [attachedView(x), viewCallback(nth(args, 0), "map")];
    const out = viewOfSpecies(viewOnly(x), length);
    for (let i = 0; i < length; i++) out[i] = $call(f, nth(args, 1), x[i], i, x);
    return out;
  },
  filter(x, args) {
    if (hasWords(x)) return callOnWords(TypedArray.prototype.filter, "filter", x, ...args);
    const [{ length }, f, items] = [attachedView(x), viewCallback(nth(args, 0), "filter"), []];
    let [kept, count] = [undefined, 0];
    for (let i = 0, item; i < length; i++)
      if ($call(f, nth(args, 1), (item = x[i]), i, x) && ($push(items, item), items.length === MOST_FILTERED))
        count = moveItems(items, (kept ??= viewLike(viewOnly(x), length)), count);
    if (kept) return withFirstOf(kept, viewOfSpecies(viewOnly(x), moveItems(items, kept, count)));
    const out = viewOfSpecies(viewOnly(x), items.length);
    for (let i = 0; i < items.length; i++) out[i] = items[i];
    return out;
  },
};
function viewFrom(name, C, items, f, self) {
  "use shared";
  const length = lengthOfAny(items);
  const out = checkedView(new C(length), length, name);
  for (let i = 0; i < length; i++) out[i] = f ? $call(f, self, items[i], i) : items[i];
  return out;
}
function viewOfItems(C, items) {
  const out = new C(items.length);
  for (let i = 0; i < items.length; i++) out[i] = +items[i];
  return out;
}
/** `items` has all of the source before `f` first runs. */
function mappedView(C, items, f, self) {
  const out = new C(items.length);
  for (let i = 0; i < items.length; i++) out[i] = +$call(f, self, $at(items, i), i);
  return out;
}
function itemsBy(source, method) {
  if ($is(source, "indexed") || $is(source, "host")) return arrayFrom(source);
  if (typeof method !== "function") throwTypeError(`TypedArray${NOT_A_METHOD}`);
  const items = [];
  for (const steps = stepsFrom($call(method, source)); steps.$$step();) $push(items, steps.$$current());
  return items;
}
const isViewClass = C => Object.values(VIEWS).includes(C);
implement(TypedArray, {
  from(source, f, self) {
    if (!$c_dyn_is_constructor(this)) throwTypeError("TypedArray.from requires |this| to be a constructor");
    checkFrom("TypedArray", source, f);
    if (!f && $is(source, "typed") && $isUntouched(source) && this === VIEWS[this.prototype?.$$kindOfArray])
      return new this(source);
    if ($fold(isViewClass, this) && f && $is(source, "typed") && $isUntouched(source))
      return mappedView(this, tail(attachedView(source), 0), f, self);
    if ($fold(isViewClass, this) && f && $is(source, "dense")) return mappedView(this, arrayFrom(source), f, self);
    if ($fold(isViewClass, this) && (!f || !$is(source, "object")))
      return viewOfItems(this, Array.from(source, f, self));
    const method = source[Symbol.iterator];
    if ($fold(isViewClass, this) && method != null) return mappedView(this, itemsBy(source, method), f, self);
    const made = viewFrom(
      "from",
      $any(this),
      $any(method == null ? source : itemsBy(source, method)),
      $any(f),
      $any(self),
    );
    return $fold(isViewClass, this) ? new this(viewOnly(made)) : made;
  },
  of(...items) {
    if (!$c_dyn_is_constructor(this)) throwTypeError("TypedArray.of requires |this| to be a constructor");
    return $fold(isViewClass, this)
      ? viewOfItems(this, items)
      : viewFrom("of", $any(this), $any(items), undefined, undefined);
  },
});
implement(TypedArray.prototype, {
  set(source, offset) {
    if ($is(source, "host")) return void forward(TypedArray.prototype.set, this, source, offset);
    const at = indexOf(offset);
    if (at < 0) throw new RangeError("Offset should not be negative");
    const room = (checkAttached(this), this.length - at);
    const length = $is(source, "typed")
      ? (checkAttached(source), source.length)
      : lengthOfList(source ?? toObject(source));
    if (length > room) throw new RangeError("Range consisting of offset and length are out of bounds");
    if ($is(source, "typed")) return $c_typed_convert(this, this.$$format, at, source, source.$$format);
    if (hasBigInts(source)) throwTypeError("Content types of source and destination typed arrays are different");
    const done = isDynamicArray(source) && $isRegular(source) ? $c_dyn_copy_numbers(this, at, source) : 0;
    for (let i = done; i < length; i++) this[at + i] = +source[i];
  },
  toLocaleString(...args) {
    return joinList($any(this), this.length, undefined, $any(args));
  },
});

implement(ArrayBuffer.prototype, {
  slice(start, end) {
    if (this.$$detached) throwTypeError("Receiver is detached");
    const { length } = this.$$bytes;
    const from = relative(start, length, 0);
    const count = $max(relative(end, length, length) - from, 0);
    const C = binarySpecies(this, ArrayBuffer);
    const out = C === ArrayBuffer ? ownBuffer(count) : new C(count);
    if (!(out instanceof ArrayBuffer) || !$hasOwn(out, "$$bytes"))
      return throwTypeError("Species construction does not create ArrayBuffer");
    if (out === this) throwTypeError("Species construction returns same ArrayBuffer to a receiver");
    if (out.$$bytes.length < count)
      throwTypeError("Species construction returns ArrayBuffer which byteLength is less than requested");
    if (this.$$detached || out.$$detached) throwTypeError("Receiver is detached");
    return ($c_typed_move(out.$$bytes, 0, this.$$bytes, from, count, 1), out);
  },
});

/** For open/lower.ts: what each method needs of its receiver, and which of its arguments it converts. */
const SPECIFIED = new Map();
for (const [proto, kind, methods] of [
  [Array.prototype, "%list", ANY_LIST],
  [TypedArray.prototype, "%typed", ANY_VIEW],
])
  for (const [name, steps] of Object.entries(methods)) {
    const makes = /^(map|filter|concat|sp?lice|flat|flatMap)$/.test(name);
    const changes = name === "push" || isMutator(proto[name]);
    SPECIFIED.set(proto[name], {
      kind,
      steps,
      positions: POSITIONS[name] ?? [],
      needs: `${makes && "prototype"} ${changes && "changes"}`,
    });
  }
