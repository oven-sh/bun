// The built-ins that differ in an open program, where they can be extended and given any object.

/** The program can get at these, but must not call their constructors. */
const UNNAMED_PROTOTYPES = [
  Steps,
  ProtocolSteps,
  IndexSteps,
  TextSteps,
  SegmentSteps,
  MatchSteps,
  EntrySteps,
  PairSteps,
  HelperSteps,
  Taker,
  Generator,
  AsyncGenerator,
].map(C => C.prototype);
for (const proto of UNNAMED_PROTOTYPES) delete proto.constructor;
UNNAMED_PROTOTYPES.push(ARGUMENTS);
Object.setPrototypeOf(AsyncGenerator.prototype, Object.getPrototypeOf(FUNCTION_PROTOTYPES[3].prototype));

/** Called by the compiler. */
const isNativeIterator = o =>
  /Iterator\b/.test(Object.getOwnPropertyDescriptor(Object.getPrototypeOf(o) ?? o, Symbol.toStringTag)?.value) &&
  (!Reflect.ownKeys(o).length || NATIVE_ITERATORS.includes(Object.getPrototypeOf(o)));
const NATIVE_ITERATORS = [
  [].keys(),
  ""[Symbol.iterator](),
  new Map().keys(),
  new Set().keys(),
  "".matchAll(""),
  [].keys().take(0),
].map(Object.getPrototypeOf);

// Errors

function newError(prototype, message, options) {
  "use shared";
  const error = $create(prototype);
  error.$$error = true;
  noteFrames(error, traceLimit(), undefined);
  if (message !== undefined) $c_dyn_put(error, "message", `${message}`, UNLISTED);
  if ($is(options, "object") && "cause" in options) $c_dyn_put(error, "cause", options.cause, UNLISTED);
  return error;
}
for (const E of [Error, TypeError, RangeError, SyntaxError, ReferenceError, EvalError, URIError])
  __native(E, function (message, options) {
    "use factory";
    return newError(E.prototype, message, options);
  });
__native(AggregateError, function (errors, message, options) {
  "use factory";
  const error = newError(AggregateError.prototype, message, options);
  return ($c_dyn_put(error, "errors", spreadInto([], errors), UNLISTED), error);
});
__native(SuppressedError, function (error, suppressed, message) {
  "use factory";
  const both = newError(SuppressedError.prototype, message, undefined);
  $c_dyn_put(both, "error", error, UNLISTED);
  return ($c_dyn_put(both, "suppressed", suppressed, UNLISTED), both);
});
implement(Error, {
  isError: x => ($is(x, "host") ? !!forward(Error.isError, undefined, x) : $is(x, "object") && $hasOwn(x, "$$error")),
});
/** "await using" has looked by itself, and has found no function. */
function disposerOf(resource, found, isAsync) {
  "use shared";
  if (resource == null) return Function.prototype;
  if (!$is(resource, "object")) return throwTypeError("Disposable value must be an object, null, or undefined");
  const method = isAsync ? found : resource[Symbol.dispose];
  return typeof method === "function"
    ? method
    : throwTypeError(`@@dispose must ${method == null ? "not be undefined or null" : "be callable"}`);
}
const suppress = (error, suppressed) => new SuppressedError(error, suppressed);

// Iteration and arrays

const iteratesPlainly = list =>
  $is(list, "typed")
    ? $isRegular($any(Array.prototype)) && list[Symbol.iterator] === TypedArray.prototype.values
    : $isRegular(list) && list[Symbol.iterator] === Array.prototype.values;
const spreadsByIndex = list => $isUntouched(list);
/** For a pattern whose defaults may have made the list sparse. */
const lateTail = (list, from) =>
  !$is(list, "array") || $isRegular(list) ? tail(list, from) : tail(listOf(list), from);
const END_OF_STEPS = Symbol();
/** For an iterator of the engine, with one request a step, or for its array, whose `next` is an index. */
class HostSteps extends ProtocolSteps {
  $$step() {
    const [source, next] = [this.$$hostList ?? this.$$iterator, this.$$next];
    if (isStepOfForm(next) && $is(source, "host")) return stepInForm(this, source);
    if (!this.$$hostList || typeof next !== "number")
      return (this.$$last = engine("step", source, next, END_OF_STEPS)) !== END_OF_STEPS;
    this.$$next = next < source.length ? next + 1 : Infinity;
    return this.$$next !== Infinity && ((this.$$last = source[next]), true);
  }
  $$current() {
    return this.$$last;
  }
}
UNNAMED_PROTOTYPES.push(HostSteps.prototype);
function hostSteps(iterator, list) {
  "use shared";
  "use rare";
  const steps = new HostSteps($any(iterator ?? { next: 0 }));
  return ((steps.$$hostList = list), steps);
}
function iterate(source, refusal) {
  "use visible";
  const method = $is(source, "host") ? engine("iteratorOf", source) : source[Symbol.iterator];
  if ($is(source, "host") && method === source) return hostSteps(undefined, source);
  if (typeof method !== "function") return throwNotIterable(source, refusal);
  const iterator = $call(method, source);
  return $is(iterator, "host") ? hostSteps(iterator, undefined) : stepsOf(iterator);
}
const stepsFrom = iterator => ($is(iterator, "host") ? hostSteps(iterator, undefined) : stepsOf(iterator));
function delegateStep(iterator, next, mode, sent) {
  const method = !mode ? next : mode === 1 ? iterator.return : iterator.throw;
  if (!mode || method != null) return iteratorResult($call(method, iterator, sent));
  if (mode === 1) return { value: sent, done: true };
  closeIfPossible(iterator);
  return throwTypeError(LACKS_THROW);
}
const LACKS_THROW = "The iterator, to which yield* delegated iteration, does not have a 'throw' method.";
function isArray(x) {
  return $is(x, "array") || (isExotic(x) && isExoticArray(x));
}
function isExoticArray(x) {
  "use shared";
  return $is(x, "host")
    ? !!forward(Array.isArray, undefined, x)
    : isArray(
        x.$$handler ? x.$$target : throwTypeError("Array.isArray cannot be called on a Proxy that has been revoked"),
      );
}
const local = (x, wanted) => ((isExotic(x) || !$isRegular(x)) && wanted && isArray(x) ? listOf(x) : x);
for (const C of [Array, Map, Set, RegExp, ArrayBuffer, TypedArray])
  implement(C, {
    get [Symbol.species]() {
      return this;
    },
  });
implement(TypedArray.prototype, {
  get [Symbol.toStringTag]() {
    if ($is(this, "typed")) return this.$$kindOfArray;
    // A view of BigInts that the system library has made is a proxy.
    if ($is(this, "object") && $hasOwn(this, "$$words")) return this[Symbol.toStringTag];
  },
});
for (const name of "Int8 Uint8 Uint8Clamped Int16 Uint16 Int32 Uint32 Float32 Float64".split(" "))
  Object.defineProperty(globalThis[`${name}Array`].prototype, "$$kindOfArray", { value: `${name}Array` });
__native(ArrayBuffer, function (length, options) {
  "use factory";
  "use new";
  if (options?.maxByteLength !== undefined) return engine("new", ArrayBuffer, length, options);
  const size = Math.trunc(length) || 0;
  if ($fold(isTooLarge, size, MAX_BYTES)) return engine("new", ArrayBuffer, size);
  return size >= 0 && size <= (__inParts ? MAX_BYTES : MAX_BUFFER)
    ? ownBuffer(size >>> 0)
    : unusualView(ArrayBuffer, size);
});
function ownBuffer(size) {
  "use inline";
  const buffer = $create(ArrayBuffer.prototype);
  buffer.$$bytes = newBytes(size);
  if (__mentions.detaches && $c_dyn_view_epoch()) buffer.$$epoch = $c_dyn_view_epoch();
  return buffer;
}
const DECODING = { ArrayBuffer, Uint8Array, setFromHex: Uint8Array.prototype.setFromHex };
const isAsForDecoding = (o, key) => $c_dyn_own(objectOnly(o), key) === DECODING[key];
/** See src/open/probes.ts. */
const optionsIfSeen = options =>
  !engineLeads &&
  isAsForDecoding(globalThis, "ArrayBuffer") &&
  isAsForDecoding(globalThis, "Uint8Array") &&
  isAsForDecoding(Uint8Array.prototype, "setFromHex")
    ? undefined
    : options;
/** By buffer: how many calls are writing it to a file. */
const writersOfBuffers = new Map();
function keepAttached(bytes, receive, endsAtOnce) {
  if (!$is(bytes, "typed")) return receive;
  const buffer = bufferOf(bytes);
  const count = change => {
    const writers = (writersOfBuffers.get(buffer) ?? 0) + change;
    writers ? writersOfBuffers.set(buffer, writers) : writersOfBuffers.delete(buffer);
    if (engineLeads && exposedIds.has(buffer)) engine("pin", buffer, writers > 0 || isEmbeddedMemory(buffer));
  };
  return (count(1), length => void (endsAtOnce ? count(-1) : soon(() => count(-1)), receive(length)));
}
const isOnThread = buffer => writersOfBuffers.size > 0 && writersOfBuffers.has(buffer);
/** See ../wasm.js. */
const isEmbeddedMemory = buffer => __mentions.detaches && !!buffer.$$isMemory;
const staysAttached = buffer => isOnThread(buffer) || isEmbeddedMemory(buffer);
function grownMemory(buffer, length) {
  buffer.$$isMemory = false;
  if (engineLeads && exposedIds.has(buffer)) engine("pin", buffer, isOnThread(buffer));
  return buffer.transfer(length);
}
const BYTES_OF_DETACHED = new Bytes(0);
/** After this, a detached buffer's memory only stays for as long as one of its views does, or the engine uses it. */
const dropBytes = buffer => void (buffer.$$bytes = BYTES_OF_DETACHED);
/** It is spent after transfer(0), which is meant to free the memory even if a view stays. */
function detach(buffer, mayBeInUse, isSpent = false) {
  const size = buffer.$$bytes.length;
  const mayDrop = !mayBeInUse && size >= 256 && !isOnThread(buffer);
  if ($c_dyn_detach(buffer.$$bytes, buffer.$$epoch | 0) && mayDrop) {
    if (isSpent && size >= 1 << 16) $c_dyn_spend_bytes(buffer.$$bytes, size);
    dropBytes(buffer);
  }
  buffer.$$detached = true;
}
/** Undefined if it has to be copied. */
function movedBuffer(buffer) {
  if (buffer.$$bytes.length < 256 || (__mentions.wasm && buffer.$$latestOfMemory) || exposedIds.has(buffer)) return;
  if (staysAttached(buffer) || isOnThread(buffer)) return;
  const moved = new ArrayBuffer(0);
  if (!$c_dyn_transfer(moved.$$bytes, buffer.$$bytes, buffer.$$epoch | 0)) return;
  return (dropBytes(buffer), (buffer.$$detached = true), moved);
}
for (const name of ["transfer", "transferToFixedLength"])
  implement(ArrayBuffer.prototype, {
    [name](length) {
      const whole = (length === undefined || length === this.$$bytes.length) && movedBuffer(this);
      if (whole) return whole;
      const moved = new ArrayBuffer(length === undefined ? this.$$bytes.length : length);
      if (this.$$detached) throwTypeError("Receiver is detached");
      if ((__mentions.wasm && this.$$latestOfMemory) || isEmbeddedMemory(this))
        throwTypeError("Receiver cannot be detached because it is WebAssembly.Memory");
      if ($is(moved, "host"))
        engine("new", Uint8Array, moved).set(viewOfBuffer($typed("Uint8Array", 0), this).slice(0, moved.byteLength));
      else $c_bytes_move(moved.$$bytes, 0, this.$$bytes, 0, this.$$bytes.length);
      // Native code may be using the bytes, and then they are only copied.
      if (staysAttached(this)) return moved;
      if (!exposedIds.has(this)) detach(this, false, length === 0);
      else if (engine("detach", this)) detach(this, true);
      return moved;
    },
    get detached() {
      return !!this.$$detached;
    },
  });
const hashOf = key => $hash(typeof key === "bigint" ? key.$$value : key);
/** From the build. */
const isKeptArguments = x => x.$$arguments && $hasOwn(x, "$$arguments");
/** Asking for its tag may have revoked it. */
function wasArray(x) {
  "use shared";
  while (isProxy(x) && !x.$$handler) x = x.$$target;
  return isArray(x);
}
function taggedTextOfObject(x) {
  if ($is(x, "list")) return $is(x, "array") ? "[object Array]" : "[object Arguments]";
  if (isExotic(x) && wasArray(x)) return "[object Array]";
  return x.$$error && $hasOwn(x, "$$error")
    ? "[object Error]"
    : x.$$pattern && $hasOwn(x, "$$pattern")
      ? "[object RegExp]"
      : x.$$time !== undefined && $hasOwn(x, "$$time")
        ? "[object Date]"
        : isKeptArguments(x)
          ? "[object Arguments]"
          : "[object Object]";
}

// Promises

const isPromise = x => x instanceof Promise && $hasOwn(x, "$$state");
function toPromise(given) {
  const value = ownPromise(given);
  if (isPromise(value) && value.constructor === Promise) return value;
  const promise = plainPromise();
  return (resolvePromise(promise, value), promise);
}
function toAwaited(given) {
  const value = ownPromise(given);
  if (isPromise(value) && value.constructor === Promise) return value;
  const promise = plainPromise();
  return (resolveAwaitedOfAny(promise, value), promise);
}
function resolveAwaitedOfAny(promise, value) {
  "use shared";
  resolveAwaited(promise, value);
}
const isPlainPromise = (value, then) =>
  then === Promise.prototype.then &&
  isPromise(value) &&
  $prototypeOf(value) === Promise.prototype &&
  !$hasOwn(value, "constructor");
function newPromise() {
  "use shared";
  return HAS_OWN_WAITERS ? $c_dyn_promise(Promise.prototype, NEW_PROMISE, true) : plainPromise();
}
/** One that no stack trace starts from or passes, since neither an async function nor native code settles it. */
function plainPromise() {
  "use shared";
  return $c_dyn_promise(Promise.prototype, NEW_PROMISE, false);
}
/** Its "$$state" and "$$handled" take no slots. See static_tier/promises.h. */
const NEW_PROMISE = { $$value: undefined };
if (HAS_LEADS) NEW_PROMISE.$$lead = undefined;
if (!__inParts && __mentions.entersContext) NEW_PROMISE.$$settledIn = undefined;
/** Whether there is room for an "$$ownWaiter". */
const HAS_OWN_WAITERS = hasWaiters() && Object.keys(NEW_PROMISE).length === 1;
if (hasWaiters() && !HAS_OWN_WAITERS) NEW_PROMISE.$$waiter = undefined;
function hasWaiters() {
  return __mentions.stack;
}
const NEW_GENERATOR = { $$frame: undefined, $$ended: false, $$running: false };
/** What is made from one of these has its shape, by which generated code knows where the slots are. */
const MODELS = [NEW_PROMISE, NEW_GENERATOR];
function resolvePromise(promise, given) {
  "use shared";
  const value = ownPromise(given);
  if (value === promise) return rejectPromise(promise, new TypeError("Cannot resolve a promise with itself"));
  let then;
  try {
    if ($is(value, "object")) then = value.then;
  } catch (error) {
    return rejectPromise(promise, error);
  }
  const method = then;
  if (typeof method !== "function") fulfill(promise, value);
  else if (isPlainPromise(value, method)) {
    if (HAS_LEADS) noteLead(value, promise);
    $c_dyn_follow_later(value, promise);
  } else
    $push(
      jobs,
      inCurrentContext(() => callThen(promise, method, value)),
    );
}
function capabilityOf(C) {
  "use shared";
  let resolve, reject;
  if (!$c_dyn_is_constructor(C)) throwTypeError("argument is not a constructor");
  const promise = new C((a, b) => {
    if (resolve !== undefined || reject !== undefined)
      throwTypeError(`${resolve === undefined ? "reject" : "resolve"} function is already set`);
    [resolve, reject] = [a, b];
  });
  $callable(resolve, "executor did not take a resolve function");
  $callable(reject, "executor did not take a reject function");
  return { promise, resolve, reject };
}
const promiseOf = (C, value) => {
  if (C === Promise) return toPromise(value);
  if (isPromise(value) && value.constructor === C) return value;
  const { promise, resolve } = capabilityOf(C);
  return (resolve(value), promise);
};
const promiseClass = C => ($is(C, "object") ? C : throwTypeError("|this| is not an object"));
// In parts, the loader and stack traces find the promise among the captures of these functions.
const resolversOf = (gathering, promise) => ({
  resolve: (0, value => promise && settleGathering(gathering, undefined, false, value)),
  reject: (0, reason => promise && settleGathering(gathering, undefined, true, reason)),
});
function combine(C, items, kind) {
  "use shared";
  "use visible";
  const other = ($runtimeOnly(), C === Promise) ? undefined : capabilityOf(promiseClass(C));
  const promise = other ? other.promise : newPromise();
  const results = kind === GATHERS_NOTHING ? undefined : [];
  const context = contextOfJob();
  const gathering = $c_dyn_gathering(promise, context, results, kind);
  let resolvers = other;
  try {
    const { resolve: wrap } = C;
    $callable(wrap, "Promise resolve is not a function");
    for (const item of items) {
      const at = results ? results.length : 0;
      if (results) $push(results, undefined);
      const next = ownPromise($call(wrap, C, item));
      if (__mentions.stack && !other) noteFollower(next, promise);
      const then = next.then;
      const species = then === PROMISE_THEN && hasSlot(next, "$$state") ? speciesOfPromise(next) : undefined;
      const leads = HAS_LEADS && kind <= GATHERS_OUTCOMES;
      // It takes no handlers if the program would not see them.
      if (species === Promise && !other && contextOfJob() === context) {
        if (leads) noteLead(next, promise);
        (noteHandler(next), noteReaction(next, $c_dyn_gather(next, gathering, at)));
        continue;
      }
      if (results) $c_dyn_count_items(gathering, 1);
      const { resolve, reject } = (resolvers ??= resolversOf(gathering, promise));
      let isDone = false;
      const keep =
        (0,
        result => {
          if (isDone || !results || !promise) return;
          return ((isDone = true), (results[at] = result), countArrival(gathering, other, results));
        });
      const onValue =
        kind === GATHERS_OUTCOMES
          ? value => promise && keep(settledResult(false, value))
          : kind === GATHERS_VALUES
            ? keep
            : resolve;
      const onError =
        kind === GATHERS_OUTCOMES
          ? reason => keep(settledResult(true, reason))
          : kind === GATHERS_ERRORS
            ? keep
            : reject;
      $callable(then, "then is not a function");
      const last = species ? addHandlers(next, species, onValue, onError) : $call(then, next, onValue, onError);
      if (leads && isPromise(last)) noteLead(last, promise);
    }
    if (results) countArrival(gathering, other, results);
  } catch (error) {
    settleGathering(gathering, other, true, error);
  }
  return promise;
}
function speciesOfPromise({ constructor }) {
  return constructor === Promise && !speciesChanged ? Promise : speciesOfClass(constructor, Promise);
}
function addHandlers(promise, C, onValue, onError) {
  if (C !== Promise) return addHandlersFor(promise, capabilityOf(C), onValue, onError);
  const next = plainPromise();
  if (HAS_LEADS) noteLead(promise, next);
  const context = contextOfJob();
  if ($c_dyn_is_rejected(promise)) handleRejection(promise);
  return (noteReaction(promise, $c_dyn_then(promise, next, onValue, onError, context)), next);
}
function addHandlersFor(promise, other, onValue, onError) {
  "use shared";
  const next = other.promise;
  if (HAS_LEADS) noteLead(promise, next);
  subscribe(promise, () => {
    try {
      const f = promise.$$state === FULFILLED ? onValue : onError;
      $call(other.resolve, undefined, typeof f !== "function" ? settledValue(promise) : f(promise.$$value));
    } catch (error) {
      $call(other.reject, undefined, error);
    }
    // In parts, the loader finds it among the captures.
    return next;
  });
  return next;
}
class Promise {
  constructor(executor) {
    $runtimeOnly();
    if (typeof executor !== "function") throwTypeError("Promise constructor takes a function argument");
    $c_dyn_make_promise(this, NEW_PROMISE);
    execute(this, executor);
  }
  then(onValue, onError) {
    "use shared";
    if (!hasSlot(this, "$$state")) return throwTypeError("|this| is not a Promise");
    return addHandlers(this, speciesOfPromise(this), onValue, onError);
  }
  catch(onError) {
    "use visible";
    return this.then(undefined, onError);
  }
  finally(f) {
    const { constructor } = promiseClass(this);
    const C = speciesOfClass(constructor, Promise);
    if (typeof f !== "function") return this.then(f, f);
    if (
      C === Promise &&
      constructor === C &&
      isPromise(this) &&
      $prototypeOf(this) === Promise.prototype &&
      !$hasOwn(this, "then") &&
      this.then === Promise.prototype.then
    )
      return afterEither(this, f);
    return this.then(
      value => promiseOf(C, f()).then(() => value),
      reason =>
        promiseOf(C, f()).then(() => {
          throw reason;
        }),
    );
  }
  static get [Symbol.species]() {
    return this;
  }
  static resolve(value) {
    if (($runtimeOnly(), this === Promise && $is(value, "host") && $c_host_is_promise(value.$$id | 0))) return value;
    return promiseOf(promiseClass(this), value);
  }
  static reject(reason) {
    const { promise, reject } = capabilityOf(promiseClass(this));
    return (reject(reason), promise);
  }
  static withResolvers() {
    return capabilityOf(this);
  }
  static try(f, ...args) {
    const C = ($runtimeOnly(), promiseClass(this));
    let value;
    try {
      value = f(...args);
    } catch (error) {
      const { promise, reject } = capabilityOf(C);
      return (reject(error), promise);
    }
    return promiseOf(C, value);
  }
  static all(items) {
    return combine(this, items, GATHERS_VALUES);
  }
  static allSettled(items) {
    return combine(this, items, GATHERS_OUTCOMES);
  }
  static any(items) {
    return combine(this, items, GATHERS_ERRORS);
  }
  static race(items) {
    return combine(this, items, GATHERS_NOTHING);
  }
  // Polyfills look at these and replace them, and only a call should start the engine.
  static allKeyed(promises) {
    return forward(engine("original", "Promise.allKeyed"), this, promises);
  }
  static allSettledKeyed(promises) {
    return forward(engine("original", "Promise.allSettledKeyed"), this, promises);
  }
}
const PROMISE_THEN = Promise.prototype.then;
globalThis.queueMicrotask = function queueMicrotask(job) {
  $runtimeOnly();
  typeof job === "function" ? $push(jobs, inCurrentContext(job)) : forward(queueMicrotask, undefined, job);
};
