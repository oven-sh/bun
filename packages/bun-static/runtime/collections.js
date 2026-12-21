// The newer methods of iterators and collections.

const stepsOf = iterator =>
  iterator instanceof Steps && !$hasOwn(iterator, "next") && !$hasOwn(iterator, "return")
    ? iterator
    : new ProtocolSteps(objectOnly(iterator));
/** Closes the source if `f` throws. */
function guarded(steps, f, ...args) {
  try {
    return f(...args);
  } catch (error) {
    steps.$$abandon();
    throw error;
  }
}
/** `advance` is false at the end. Otherwise `read` has the next value. */
class HelperSteps extends Steps {
  constructor(source, advance, read) {
    super();
    this.$$upstream = source;
    this.$$advance = advance;
    this.$$reader = read;
    this.$$done = this.$$running = this.$$hasBegun = false;
  }
  $$step() {
    if (this.$$running) throwTypeError("Generator is executing");
    if (this.$$done) return false;
    this.$$done = this.$$running = this.$$hasBegun = true;
    try {
      return !(this.$$done = !this.$$advance());
    } finally {
      this.$$running = false;
    }
  }
  $$current() {
    return this.$$reader();
  }
  $$close() {
    if (this.$$running) throwTypeError("Generator is executing");
    if (this.$$done) return;
    [this.$$done, this.$$running] = [true, this.$$hasBegun];
    try {
      closeUpstream(this);
    } finally {
      this.$$running = false;
    }
  }
  $$abandon() {
    closeQuietly(this);
  }
  return() {
    if (!(this instanceof HelperSteps) || !$hasOwn(this, "$$upstream"))
      throwTypeError("|this| should be an iterator helper");
    return (this.$$close(), { value: undefined, done: true });
  }
}
tagged(HelperSteps, "Iterator Helper");
function refuseArgument(iterator, error) {
  returnQuietly(iterator);
  throw error;
}
const stepsFor = (iterator, f, name, rule = "callback must be a function") =>
  typeof f === "function"
    ? stepsOf(iterator)
    : refuseArgument(iterator, new TypeError(`Iterator.prototype.${name} ${rule}.`));
function flattenable(x, takesText) {
  "use visible";
  if (!$is(x, "object") && !(takesText && typeof x === "string"))
    return throwTypeError(
      `GetIteratorFlattenable expects its first argument to be an object${takesText ? " or a string" : ""}`,
    );
  const method = x[Symbol.iterator];
  const iterator = method == null ? x : $call(method, x);
  return $is(iterator, "object") ? iterator : throwTypeError("Iterator is not an object");
}
function limitFor(iterator, given, name) {
  let limit = (objectOnly(iterator), NaN);
  try {
    limit = Math.trunc(given);
  } catch (error) {
    refuseArgument(iterator, error);
  }
  if (limit >= 0 && (limit < 2 ** 53 || limit === Infinity)) return limit;
  const rule = limit === limit ? "be non-negative safe integer or +Infinity" : "not be NaN.";
  return refuseArgument(iterator, new RangeError(`Iterator.prototype.${name} argument must ${rule}`));
}
/** The first value for which `f` is `wanted`, in an array. */
function firstWhere(steps, f, wanted) {
  for (let n = 0; hasStep(steps); n++) {
    const value = valueOfStep(steps);
    if (!!guarded(steps, f, value, n) === wanted) return (steps.$$close(), [value]);
  }
}
/** For a step whose value is read at once. */
const hasStep = steps => steps.$$step();
const valueOfStep = steps => steps.$$current();
function mappedSteps(steps, change) {
  let [value, n] = [undefined, 0];
  return new HelperSteps(
    steps,
    () => steps.$$step() && ((value = guarded(steps, change, steps.$$current(), n++)), true),
    () => value,
  );
}
function filteredSteps(steps, test) {
  let [value, n] = [undefined, 0];
  const advance = () => {
    while (steps.$$step()) if (guarded(steps, test, (value = steps.$$current()), n++)) return true;
    return false;
  };
  return new HelperSteps(steps, advance, () => value);
}
function flattenedSteps(steps, change) {
  let [inner, value, n] = [undefined, undefined, 0];
  const stepInside = () => inner.$$step() && ((value = inner.$$current()), true);
  const open = item => stepsOf(flattenable(change(item, n++), false));
  const advance = () => {
    for (; !inner || !guarded(steps, stepInside); inner = guarded(steps, open, steps.$$current()))
      if (!steps.$$step()) return false;
    return true;
  };
  const both = { $$close: () => (guarded(steps, () => inner?.$$close()), steps.$$close()) };
  return new HelperSteps(both, advance, () => value);
}
function firstSteps(left, steps) {
  let value;
  return new HelperSteps(
    steps,
    () => (left-- > 0 ? steps.$$step() && ((value = steps.$$current()), true) : (steps.$$close(), false)),
    () => value,
  );
}
function laterSteps(left, steps) {
  let value;
  const advance = () => {
    while (steps.$$step()) if (left-- <= 0) return ((value = steps.$$current()), true);
    return false;
  };
  return new HelperSteps(steps, advance, () => value);
}
const closeUpstream = helper => helper.$$upstream.$$close();
implement(Iterator.prototype, {
  map(change) {
    return mappedSteps(stepsFor(this, change, "map"), change);
  },
  filter(test) {
    return filteredSteps(stepsFor(this, test, "filter"), test);
  },
  flatMap(change) {
    return flattenedSteps(stepsFor(this, change, "flatMap"), change);
  },
  take(count) {
    return firstSteps(limitFor(this, count, "take"), stepsOf(this));
  },
  drop(count) {
    return laterSteps(limitFor(this, count, "drop"), stepsOf(this));
  },
  toArray() {
    const out = [];
    for (const steps = stepsOf(this); hasStep(steps);) $push(out, valueOfStep(steps));
    return out;
  },
  forEach(visit) {
    firstWhere(stepsFor(this, visit, "forEach", "requires the callback argument to be callable"), visit, undefined);
  },
  some(test) {
    return !!firstWhere(stepsFor(this, test, "some"), test, true);
  },
  every(test) {
    return !firstWhere(stepsFor(this, test, "every"), test, false);
  },
  find(test) {
    return firstWhere(stepsFor(this, test, "find"), test, true)?.[0];
  },
  reduce(combine, ...initial) {
    const steps = stepsFor(this, combine, "reduce", "reducer argument must be a function");
    let sum = initial.length
      ? initial[0]
      : hasStep(steps)
        ? valueOfStep(steps)
        : throwTypeError("Iterator.prototype.reduce requires an initial value or an iterator that is not done.");
    for (let n = +!initial.length; hasStep(steps); n++) sum = guarded(steps, combine, sum, valueOfStep(steps), n);
    return sum;
  },
});

const { forEach: MAP_EACH, getOrInsertComputed: MAP_ENSURE } = Map.prototype;
function grouped(items, f, keyOf, name) {
  if (items == null) throwTypeError(`${name}.groupBy requires that the first argument not be null or undefined`);
  if (typeof f !== "function") throwTypeError(`${name}.groupBy requires that the second argument must be a function`);
  const groups = new Map();
  const refusal = `${name}.groupBy requires that the property of the first argument, items[Symbol.iterator] be a function`;
  for (let steps = iterate(items, refusal), n = 0; steps.$$step(); n++) {
    const item = steps.$$current();
    const list = $call(MAP_ENSURE, groups, guarded(steps, keyOf, item, n), () => []);
    if ($is(list, "array")) $push(list, item);
  }
  return groups;
}
function nameOfGroup(x) {
  const key = toKey(x, "string");
  return typeof key === "symbol" ? key : `${key}`;
}
implement(Map, { groupBy: (items, f) => grouped(items, f, f, "Map") });
implement(Object, {
  groupBy(items, f) {
    const out = Object.create(null);
    const groups = grouped(items, f, (item, n) => nameOfGroup(f(item, n)), "Object");
    $call(MAP_EACH, groups, (list, key) => $define(out, key, list));
    return out;
  },
});
implement(Map.prototype, {
  getOrInsert(key, value) {
    const i = this.$$find(key, hashOf(key));
    return i >= 0 ? $at(this.$$values, i) : ($call(Map.prototype.set, this, key, value), value);
  },
  getOrInsertComputed(key, make) {
    const i =
      ($callable(make, "Map.prototype.getOrInsertComputed requires the callback argument to be callable."),
      this.$$find(key, hashOf(key)));
    if (i >= 0) return $at(this.$$values, i);
    const value = make(typeof key === "number" ? key + 0 : key);
    return ($call(Map.prototype.set, this, key, value), value);
  },
});

const { add: SET_ADD, has: SET_HAS, delete: SET_DELETE, values: SET_VALUES } = Set.prototype;
const SET_SIZE = Set.prototype.__lookupGetter__("size");
/** What a method of sets knows about its argument. */
class SetRecord {
  constructor(other, name) {
    if (!$is(other, "object")) throwTypeError("Set operation expects first argument to be an object");
    this.other = other;
    this.size = Math.trunc(other.size);
    if (this.size < 0)
      throw new RangeError("Set operation expects first argument to have non-negative 'size' property");
    if (!(this.size >= 0)) throwTypeError("Set operation expects first argument to have non-NaN 'size' property");
    if (typeof (this.test = other.has) !== "function")
      throwTypeError(`Set.prototype.${name} expects other.has to be callable`);
    if (typeof (this.keys = other.keys) !== "function")
      throwTypeError(`Set.prototype.${name} expects other.keys to be callable`);
  }
  has(item) {
    return !!$call(this.test, this.other, item);
  }
  steps() {
    return stepsOf($call(this.keys, this.other));
  }
  isSmallerThan(set) {
    return this.size < $call(SET_SIZE, set);
  }
}
if (__open) Object.setPrototypeOf(SetRecord.prototype, null);
/** Stops when `visit` returns true, and says whether it has. */
function anyStep(steps, visit) {
  while (steps.$$step()) if (visit(steps.$$current()) === true) return true;
  return false;
}
const anyOwn = (set, visit) => anyStep($call(SET_VALUES, set), visit);
const anyOther = (steps, visit) => anyStep(steps, visit) && (steps.$$close(), true);
function copyOfSet(set) {
  const out = new Set();
  for (const steps = $call(SET_VALUES, set); steps.$$step();) $call(SET_ADD, out, steps.$$current());
  return out;
}
implement(Set.prototype, {
  union(given) {
    const [steps, out] = [new SetRecord(given, "union").steps(), copyOfSet(this)];
    return (anyStep(steps, item => $call(SET_ADD, out, item)), out);
  },
  intersection(given) {
    const [other, out] = [new SetRecord(given, "intersection"), new Set()];
    if (other.isSmallerThan(this))
      anyStep(other.steps(), item => $call(SET_HAS, this, item) && $call(SET_ADD, out, item));
    else anyOwn(this, item => other.has(item) && $call(SET_ADD, out, item));
    return out;
  },
  difference(given) {
    const [other, out] = [new SetRecord(given, "difference"), copyOfSet(this)];
    if (other.isSmallerThan(this)) anyStep(other.steps(), item => void $call(SET_DELETE, out, item));
    else anyOwn(out, item => void (other.has(item) && $call(SET_DELETE, out, item)));
    return out;
  },
  symmetricDifference(given) {
    const [steps, out] = [new SetRecord(given, "symmetricDifference").steps(), copyOfSet(this)];
    anyStep(
      steps,
      item => void ($call(SET_HAS, this, item) ? $call(SET_DELETE, out, item) : $call(SET_ADD, out, item)),
    );
    return out;
  },
  isSubsetOf(given) {
    const other = new SetRecord(given, "isSubsetOf");
    return !other.isSmallerThan(this) && !anyOwn(this, item => !other.has(item));
  },
  isSupersetOf(given) {
    const other = new SetRecord(given, "isSupersetOf");
    return $call(SET_SIZE, this) >= other.size && !anyOther(other.steps(), item => !$call(SET_HAS, this, item));
  },
  isDisjointFrom(given) {
    const other = new SetRecord(given, "isDisjointFrom");
    return !(other.isSmallerThan(this)
      ? anyOther(other.steps(), item => $call(SET_HAS, this, item))
      : anyOwn(this, item => other.has(item)));
  },
});
