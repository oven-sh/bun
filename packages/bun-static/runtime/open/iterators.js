// The prototypes of the built-in iterators. Steps.prototype is above each, but has no visible members, and prototypeOf skips it.

class SetSteps extends EntrySteps {}
Object.defineProperties(SetSteps.prototype, Object.getOwnPropertyDescriptors(EntrySteps.prototype));
Object.setPrototypeOf(SetSteps.prototype, Steps.prototype);
const hasSlot = (o, key) => $is(o, "object") && $hasOwn(o, key);
const isOverSet = steps => $hasOwn(steps.$$map, "$$keys") && !$hasOwn(steps.$$map, "$$values");
/** Whether it is a map or a set that has lost its prototype. If so, it gets the internal methods from there. */
function isStrayTable(o, wantsMap) {
  "use shared";
  "use rare";
  if ($hasOwn(o, "$$values") !== wantsMap || !(wantsMap || $hasOwn(o, "$$keys"))) return false;
  const { $$find, $$insert, $$rehash } = $any(Map.prototype);
  return ((o.$$find = $$find), (o.$$insert = $$insert), (o.$$rehash = $$rehash), true);
}
const needsIterator = (kind, article) =>
  `%${kind}IteratorPrototype%.next requires that |this| be ${article} ${kind} Iterator instance`;
for (const [{ prototype }, example, fits, refusal] of [
  [IndexSteps, [].values(), o => hasSlot(o, "$$list"), needsIterator("Array", "an")],
  [TextSteps, ""[Symbol.iterator](), o => hasSlot(o, "$$to"), needsIterator("String", "a")],
  [EntrySteps, new Map().keys(), o => hasSlot(o, "$$map") && !isOverSet(o), needsIterator("Map", "a")],
  [SetSteps, new Set().keys(), o => hasSlot(o, "$$map") && isOverSet(o), needsIterator("Set", "a")],
  [
    MatchSteps,
    "".matchAll(""),
    o => hasSlot(o, "$$searched"),
    "%RegExpStringIteratorPrototype%.next requires |this| to be a RegExp String Iterator instance",
  ],
  [HelperSteps, [].values().take(0), o => hasSlot(o, "$$upstream"), "|this| should be an iterator helper"],
]) {
  const { $$step, $$current } = prototype;
  const { next } = {
    next() {
      if (prototype === MatchSteps.prototype && !$is(this, "object"))
        throwTypeError("%RegExpStringIteratorPrototype%.next requires |this| to be an Object");
      if (!fits(this)) return throwTypeError(refusal);
      if (!$call($$step, this)) return { value: undefined, done: true };
      return { value: prototype === IndexSteps.prototype ? this.$$current() : $call($$current, this), done: false };
    },
  };
  // The build has the engine's iterators, and may keep this.
  __native(example.next, function () {
    return $call(next, this);
  });
  delete prototype.constructor;
  Object.defineProperties(prototype, {
    next: { value: next, writable: true, configurable: true },
    $$ownNext: { value: next },
    [Symbol.toStringTag]: { value: example[Symbol.toStringTag], configurable: true },
  });
}
const { next: NEXT_SEGMENT } = {
  next() {
    if (!hasSlot(this, "$$more"))
      return throwTypeError("%SegmentIteratorPrototype%.next called on value that's not a Segment Iterator");
    return this.$$step() ? { value: this.$$current(), done: false } : { value: undefined, done: true };
  },
};
Object.defineProperties(SegmentSteps.prototype, {
  next: { value: NEXT_SEGMENT, writable: true, configurable: true },
  $$ownNext: { value: NEXT_SEGMENT },
});
delete Steps.prototype.next;
// It comes behind `next`.
const { return: HELPER_RETURN } = HelperSteps.prototype;
delete HelperSteps.prototype.return;
Object.defineProperty(HelperSteps.prototype, "return", { value: HELPER_RETURN, writable: true, configurable: true });
UNNAMED_PROTOTYPES.push(SetSteps.prototype);
/** Only a dynamic one can have been changed. */
const isPlainSteps = (iterator, next) =>
  !$isDynamic(iterator) ||
  (next === iterator.$$ownNext &&
    ($hasOwn(iterator, "$$map") ||
      $hasOwn(iterator, "$$list") ||
      $hasOwn(iterator, "$$subject") ||
      ($hasOwn(iterator, "$$upstream") && iterator.return === HELPER_RETURN)));
/** As "$$find", or ~MAX_CHAIN if that has to do it. See static_tier/chained_tables.h. No key may escape for this. */
function findInRuntime(map, key) {
  if ($isDynamic(key)) return $c_dyn_find_key(map, key);
  if (typeof key === "string") return $c_dyn_find_key(map, key);
  return typeof key === "number" ? $c_dyn_find_key(map, key) : ~MAX_CHAIN;
}
function findKey(map, key) {
  "use inline";
  if ($isDynamic(map)) {
    const known = findInRuntime(map, key);
    if (known > ~MAX_CHAIN) return known;
  }
  return map.$$find(key, hashOf(key));
}
const stepsOver = (map, Cursor, kind) =>
  ($isDynamic(map) && $c_dyn_entry_steps(Cursor.prototype, map, kind)) || new Cursor(map, kind);
/** The shape of those that "stepsOver" gets from the runtime. */
const ENTRY_STEPS = {
  $$map: undefined,
  $$kind: undefined,
  $$index: undefined,
  $$serial: undefined,
  $$removed: undefined,
};
const stepsInRuntime = steps => $isDynamic(steps) && $c_dyn_is_like(steps, ENTRY_STEPS);
const [END_OF_ENTRIES, UNKNOWN_ENTRY] = [{}, {}];
const nextEntry = steps => $c_dyn_next_entry(steps, END_OF_ENTRIES, UNKNOWN_ENTRY);
const endsEntries = item => item === END_OF_ENTRIES;
const isKnownEntry = item => item !== UNKNOWN_ENTRY;
function closeSteps(steps) {
  const close = $isDynamic(steps) ? steps.return : undefined;
  if (close != null) iteratorResult($call(close, steps));
}
const isPlainForLibrary = iterator => false;
function stepsOf(iterator) {
  if (isGenerator(iterator)) return generatorSteps(iterator);
  const { next } = iteratorResult(iterator);
  return iterator instanceof Steps && (isPlainSteps(iterator, next) || isPlainForLibrary(iterator))
    ? iterator
    : new ProtocolSteps(iterator, next);
}

__native(Iterator, function () {
  "use factory";
  if (!new.target) throwTypeError("calling Iterator constructor without new is invalid");
  if (new.target === Iterator) throwTypeError("Iterator cannot be constructed directly");
  const { prototype } = new.target;
  return $create($is(prototype, "object") ? prototype : Iterator.prototype);
});
const wrappedIn = (o, name) =>
  hasSlot(o, "$$wrapped")
    ? o.$$wrapped
    : throwTypeError(
        `%WrapForValidIteratorPrototype%.${name} requires that |this| be a WrapForValidIteratorPrototype object`,
      );
class WrappedIterator {
  next() {
    const iterator = wrappedIn(this, "next");
    return $call(this.$$next, iterator);
  }
  return() {
    const iterator = wrappedIn(this, "next");
    const close = iterator.return;
    return close == null ? { value: undefined, done: true } : $call(close, iterator);
  }
}
delete Object.setPrototypeOf(WrappedIterator.prototype, Iterator.prototype).constructor;
implement(Iterator, {
  from(source) {
    const iterator = $any(flattenable(source, true));
    const { next } = iterator;
    if (isInstance(iterator, Iterator)) return iterator;
    const wrapper = $create(WrappedIterator.prototype);
    return ((wrapper.$$wrapped = iterator), (wrapper.$$next = next), wrapper);
  },
});
implement(Iterator.prototype, {
  [Symbol.dispose]() {
    closeIfPossible(this);
  },
});
for (const [key, value] of [
  ["constructor", Iterator],
  [Symbol.toStringTag, "Iterator"],
]) {
  const { get, set } = Object.getOwnPropertyDescriptor(Iterator.prototype, key);
  __native(get, () => value);
  __native(set, function (given) {
    if (objectOnly(this) === Iterator.prototype) throwReadOnly();
    hasOwn(this, key) ? (this[key] = given) : orThrow(defineOwn(this, key, plainly(given)));
  });
}
