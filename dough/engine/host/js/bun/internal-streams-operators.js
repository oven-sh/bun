// From Bun's src/js/internal/streams/operators by tools/port-node.ts
"use strict";
const { $ERR_OUT_OF_RANGE, $OwnPromise, $makeAbortError } = require("internal/node-natives");
var { validateAbortSignal, validateFunction, validateInteger, validateObject } = require("internal/bun/validators"), { kWeakHandler, resistStopPropagation } = require("internal/bun/shared"), { finished } = require("internal/bun/streams/end-of-stream"), MathFloor = Math.floor, PromiseResolve = $OwnPromise.resolve.bind($OwnPromise), PromiseReject = $OwnPromise.reject.bind($OwnPromise), PromisePrototypeThen = Promise.prototype.then, ArrayPrototypePush = Array.prototype.push, NumberIsNaN = Number.isNaN, ObjectDefineProperty = Object.defineProperty, kEmpty = Symbol("kEmpty"), kEof = Symbol("kEof");
function map(fn, options) {
  if (validateFunction(fn, "fn"), options != null)
    validateObject(options, "options");
  if (options?.signal != null)
    validateAbortSignal(options.signal, "options.signal");
  let concurrency = 1;
  if (options?.concurrency != null)
    concurrency = MathFloor(options.concurrency);
  let highWaterMark = concurrency - 1;
  if (options?.highWaterMark != null)
    highWaterMark = MathFloor(options.highWaterMark);
  return validateInteger(concurrency, "options.concurrency", 1), validateInteger(highWaterMark, "options.highWaterMark", 0), highWaterMark += concurrency, async function* map() {
    let signal = AbortSignal.any([options?.signal].filter(Boolean)), stream = this, queue = [], signalOpt = { signal }, next, resume, done = !1, cnt = 0;
    function onCatch() {
      done = !0, afterItemProcessed();
    }
    function afterItemProcessed() {
      cnt -= 1, maybeResume();
    }
    function maybeResume() {
      if (resume && !done && cnt < concurrency && queue.length < highWaterMark)
        resume(), resume = null;
    }
    async function pump() {
      try {
        for await (let val of stream) {
          if (done)
            return;
          if (signal.aborted)
            throw $makeAbortError();
          try {
            if (val = fn(val, signalOpt), val === kEmpty)
              continue;
            val = PromiseResolve(val);
          } catch (err) {
            val = PromiseReject(err);
          }
          if (cnt += 1, PromisePrototypeThen.call(val, afterItemProcessed, onCatch), queue.push(val), next)
            next(), next = null;
          if (!done && (queue.length >= highWaterMark || cnt >= concurrency))
            await new Promise((resolve) => {
              resume = resolve;
            });
        }
        queue.push(kEof);
      } catch (err) {
        let val = PromiseReject(err);
        PromisePrototypeThen.call(val, afterItemProcessed, onCatch), queue.push(val);
      } finally {
        if (done = !0, next)
          next(), next = null;
      }
    }
    pump();
    try {
      while (!0) {
        while (queue.length > 0) {
          let val = await queue[0];
          if (val === kEof)
            return;
          if (signal.aborted)
            throw $makeAbortError();
          if (val !== kEmpty)
            yield val;
          queue.shift(), maybeResume();
        }
        await new Promise((resolve) => {
          next = resolve;
        });
      }
    } finally {
      if (done = !0, resume)
        resume(), resume = null;
    }
  }.call(this);
}
async function some(fn, options = void 0) {
  for await (let unused of filter.call(this, fn, options))
    return !0;
  return !1;
}
async function every(fn, options = void 0) {
  return validateFunction(fn, "fn"), !await some.call(this, async (...args) => !await fn(...args), options);
}
async function find(fn, options) {
  for await (let result of filter.call(this, fn, options))
    return result;
  return;
}
async function forEach(fn, options) {
  validateFunction(fn, "fn");
  async function forEachFn(value, options) {
    return await fn(value, options), kEmpty;
  }
  for await (let unused of map.call(this, forEachFn, options))
    ;
}
function filter(fn, options) {
  validateFunction(fn, "fn");
  async function filterFn(value, options) {
    if (await fn(value, options))
      return value;
    return kEmpty;
  }
  return map.call(this, filterFn, options);
}

class ReduceAwareErrMissingArgs extends TypeError {
  constructor() {
    super("reduce");
    this.code = "ERR_MISSING_ARGS", this.message = "Reduce of an empty stream requires an initial value";
  }
}
async function reduce(reducer, initialValue, options) {
  if (validateFunction(reducer, "reducer"), options != null)
    validateObject(options, "options");
  if (options?.signal != null)
    validateAbortSignal(options.signal, "options.signal");
  let hasInitialValue = arguments.length > 1;
  if (options?.signal?.aborted) {
    let err = $makeAbortError(void 0, { cause: options.signal.reason });
    throw this.once("error", () => {}), await finished(this.destroy(err)), err;
  }
  let ac = new AbortController, signal = ac.signal;
  if (options?.signal) {
    let opts = resistStopPropagation({ once: !0, [kWeakHandler]: this });
    options.signal.addEventListener("abort", () => ac.abort(), opts);
  }
  let gotAnyItemFromStream = !1;
  try {
    for await (let value of this) {
      if (gotAnyItemFromStream = !0, options?.signal?.aborted)
        throw $makeAbortError();
      if (!hasInitialValue)
        initialValue = value, hasInitialValue = !0;
      else
        initialValue = await reducer(initialValue, value, { signal });
    }
    if (!gotAnyItemFromStream && !hasInitialValue)
      throw new ReduceAwareErrMissingArgs;
  } finally {
    ac.abort();
  }
  return initialValue;
}
async function toArray(options) {
  if (options != null)
    validateObject(options, "options");
  if (options?.signal != null)
    validateAbortSignal(options.signal, "options.signal");
  let result = [];
  for await (let val of this) {
    if (options?.signal?.aborted)
      throw $makeAbortError(void 0, { cause: options.signal.reason });
    ArrayPrototypePush.call(result, val);
  }
  return result;
}
function flatMap(fn, options) {
  let values = map.call(this, fn, options);
  async function* flatMapInner() {
    for await (let val of values)
      yield* val;
  }
  return flatMapInner.call(this);
}
function toIntegerOrInfinity(number) {
  if (number = Number(number), NumberIsNaN(number))
    return 0;
  if (number < 0)
    throw $ERR_OUT_OF_RANGE("number", ">= 0", number);
  return number;
}
function drop(number, options) {
  if (options != null)
    validateObject(options, "options");
  if (options?.signal != null)
    validateAbortSignal(options.signal, "options.signal");
  return number = toIntegerOrInfinity(number), async function* drop() {
    if (options?.signal?.aborted)
      throw $makeAbortError();
    for await (let val of this) {
      if (options?.signal?.aborted)
        throw $makeAbortError();
      if (number-- <= 0)
        yield val;
    }
  }.call(this);
}
ObjectDefineProperty(drop, "length", { value: 1 });
function take(number, options) {
  if (options != null)
    validateObject(options, "options");
  if (options?.signal != null)
    validateAbortSignal(options.signal, "options.signal");
  return number = toIntegerOrInfinity(number), async function* take() {
    if (options?.signal?.aborted)
      throw $makeAbortError();
    for await (let val of this) {
      if (options?.signal?.aborted)
        throw $makeAbortError();
      if (number-- > 0)
        yield val;
      if (number <= 0)
        return;
    }
  }.call(this);
}
ObjectDefineProperty(take, "length", { value: 1 });
var in_default = {
  streamReturningOperators: {
    drop,
    filter,
    flatMap,
    map,
    take
  },
  promiseReturningOperators: {
    every,
    forEach,
    reduce,
    toArray,
    some,
    find
  }
};
module.exports = in_default;
