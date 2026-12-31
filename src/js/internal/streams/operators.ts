"use strict";

const { validateAbortSignal, validateFunction, validateInteger, validateObject } = require("internal/validators");
const { kWeakHandler, resistStopPropagation } = require("internal/shared");
const { finished } = require("internal/streams/end-of-stream");

const MathFloor = Math.floor;
const PromiseResolve = Promise.$resolve.bind(Promise);
const PromiseReject = Promise.$reject.bind(Promise);
const PromisePrototypeThen = $Promise.prototype.$then;
const ArrayPrototypePush = Array.prototype.push;
const NumberIsNaN = Number.isNaN;
const ObjectDefineProperty = Object.defineProperty;

const kEmpty = Symbol("kEmpty");
const kEof = Symbol("kEof");

type Operator = $Node.OperatorCallback<unknown>;
type Options = $Node.OperatorOptions | null | undefined;

function map(this: $Node.Readable, fn: Operator, options?: Options) {
  validateFunction(fn, "fn");
  if (options != null) {
    validateObject(options, "options");
  }
  if (options?.signal != null) {
    validateAbortSignal(options.signal, "options.signal");
  }

  let concurrency = 1;
  if (options?.concurrency != null) {
    concurrency = MathFloor(options.concurrency);
  }

  let highWaterMark = concurrency - 1;
  if (options?.highWaterMark != null) {
    highWaterMark = MathFloor(options.highWaterMark);
  }

  validateInteger(concurrency, "options.concurrency", 1);
  validateInteger(highWaterMark, "options.highWaterMark", 0);

  highWaterMark += concurrency;

  return async function* map(this: $Node.Readable) {
    const givenSignal = options?.signal;
    // It only hears of another thread's abort from the event loop.
    const signal = AbortSignal.any([givenSignal].filter(Boolean) as AbortSignal[]);
    const stream = this;
    const queue: (Promise<any> | typeof kEof)[] = [];
    const signalOpt = { signal };
    // Only the pump returns to this thread. Whoever begins to wait looks again, and a stale `next` or `resume` does nothing.
    if (USES_THREADS) require("internal/threads").markAsOfThisThread(signalOpt);

    let next: ((value?: unknown) => void) | null | undefined;
    let resume: ((value?: unknown) => void) | null | undefined;
    let done = false;
    let cnt = 0;

    function onCatch() {
      done = true;
      afterItemProcessed();
    }

    function afterItemProcessed() {
      if (USES_THREADS) require("internal/threads").lock(queue);
      cnt -= 1;
      if (USES_THREADS) require("internal/threads").unlock(queue);
      maybeResume();
    }

    function maybeResume() {
      if (resume && !done && cnt < concurrency && queue.length < highWaterMark) {
        resume();
        if (!USES_THREADS) resume = null;
      }
    }

    async function pump() {
      try {
        for await (let val of stream) {
          if (done) {
            return;
          }

          if (signal.aborted || (USES_THREADS && givenSignal?.aborted)) {
            if (USES_THREADS && require("internal/threads").isAbortDue(signal))
              await require("internal/threads").waitForDueAbort(signal);
            throw $makeAbortError();
          }

          try {
            val = fn(val, signalOpt);

            if (val === kEmpty) {
              continue;
            }

            val = PromiseResolve(val);
          } catch (err) {
            val = PromiseReject(err);
          }

          if (USES_THREADS) require("internal/threads").lock(queue);
          cnt += 1;
          if (USES_THREADS) require("internal/threads").unlock(queue);

          PromisePrototypeThen.$call(val, afterItemProcessed, onCatch);

          queue.push(val as Promise<unknown>);
          if (USES_THREADS) require("internal/threads").synchronize(queue);
          if (next) {
            next();
            if (!USES_THREADS) next = null;
          }

          if (USES_THREADS) {
            const isFull = () => !done && (queue.length >= highWaterMark || cnt >= concurrency);
            while (isFull()) {
              await new Promise(resolve => {
                resume = resolve;
                require("internal/threads").synchronize(queue);
                if (!isFull()) resume();
              });
            }
            if (
              require("internal/threads").cannotIterate(stream) &&
              require("internal/threads").isOfAnotherThread(signalOpt)
            )
              await require("internal/threads").returnToThreadOf(signalOpt);
            else if (require("internal/threads").refusesThisThread(stream) && stream.readableEnded && !stream.errored)
              break;
          } else if (!done && (queue.length >= highWaterMark || cnt >= concurrency)) {
            await new Promise(resolve => {
              resume = resolve;
            });
          }
        }
        queue.push(kEof);
      } catch (err) {
        const val = PromiseReject(err);
        PromisePrototypeThen.$call(val, afterItemProcessed, onCatch);
        queue.push(val);
      } finally {
        done = true;
        if (USES_THREADS) require("internal/threads").synchronize(queue);
        if (next) {
          next();
          if (!USES_THREADS) next = null;
        }
      }
    }

    pump();

    try {
      while (true) {
        while (queue.length > 0) {
          const val = await queue[0];

          if (val === kEof) {
            return;
          }

          if (signal.aborted || (USES_THREADS && givenSignal?.aborted)) {
            if (USES_THREADS && require("internal/threads").isAbortDue(signal))
              await require("internal/threads").waitForDueAbort(signal);
            throw $makeAbortError();
          }

          if (val !== kEmpty) {
            yield val;
          }

          queue.shift();
          if (USES_THREADS) require("internal/threads").synchronize(queue);
          maybeResume();
        }

        await new Promise(resolve => {
          next = resolve;
          if (USES_THREADS) {
            require("internal/threads").synchronize(queue);
            if (queue.length > 0) next();
          }
        });
      }
    } finally {
      done = true;
      if (USES_THREADS) require("internal/threads").synchronize(queue);
      if (resume) {
        resume();
        if (!USES_THREADS) resume = null;
      }
    }
  }.$call(this);
}

async function some(this: $Node.Readable, fn: Operator, options: Options = undefined) {
  for await (const unused of filter.$call(this, fn, options)) {
    return true;
  }
  return false;
}

async function every(this: $Node.Readable, fn: Operator, options: Options = undefined) {
  validateFunction(fn, "fn");
  // https://en.wikipedia.org/wiki/De_Morgan's_laws
  return !(await some.$call(
    this,
    async (...args: Parameters<Operator>) => {
      return !(await fn(...args));
    },
    options,
  ));
}

async function find(this: $Node.Readable, fn: Operator, options?: Options) {
  for await (const result of filter.$call(this, fn, options)) {
    return result;
  }
  return undefined;
}

async function forEach(this: $Node.Readable, fn: Operator, options?: Options) {
  validateFunction(fn, "fn");
  async function forEachFn(value: unknown, options: { signal: AbortSignal }) {
    await fn(value, options);
    return kEmpty;
  }
  // eslint-disable-next-line no-unused-vars
  for await (const unused of map.$call(this, forEachFn, options));
}

function filter(this: $Node.Readable, fn: Operator, options?: Options) {
  validateFunction(fn, "fn");
  async function filterFn(value: unknown, options: { signal: AbortSignal }) {
    if (await fn(value, options)) {
      return value;
    }
    return kEmpty;
  }
  return map.$call(this, filterFn, options);
}

// Specific to provide better error to reduce since the argument is only
// missing if the stream has no items in it - but the code is still appropriate
class ReduceAwareErrMissingArgs extends TypeError {
  constructor() {
    super("reduce");
    this.code = "ERR_MISSING_ARGS";
    this.message = "Reduce of an empty stream requires an initial value";
  }
}

async function reduce(
  this: $Node.Readable,
  reducer: (previous: unknown, data: unknown, options: { signal: AbortSignal }) => unknown,
  initialValue?: unknown,
  options?: Options,
) {
  validateFunction(reducer, "reducer");
  if (options != null) {
    validateObject(options, "options");
  }
  if (options?.signal != null) {
    validateAbortSignal(options.signal, "options.signal");
  }

  let hasInitialValue = arguments.length > 1;
  if (options?.signal?.aborted) {
    const err = $makeAbortError(undefined, { cause: options.signal.reason });
    this.once("error", () => {}); // The error is already propagated
    // finished() refuses process.stdin on a Thread.
    await (USES_THREADS
      ? new Promise<void>((resolve, reject) =>
          require("internal/streams/end-of-stream")(this.destroy(err), error => (error ? reject(error) : resolve())),
        )
      : finished(this.destroy(err)));
    throw err;
  }
  const ac = new AbortController();
  const signal = ac.signal;
  if (options?.signal) {
    const opts = resistStopPropagation({ once: true, [kWeakHandler]: this });
    options.signal.addEventListener("abort", () => ac.abort(), opts);
  }
  let gotAnyItemFromStream = false;
  try {
    for await (const value of this) {
      gotAnyItemFromStream = true;
      if (options?.signal?.aborted) {
        throw $makeAbortError();
      }
      if (!hasInitialValue) {
        initialValue = value;
        hasInitialValue = true;
      } else {
        initialValue = await (USES_THREADS
          ? require("internal/threads").here(reducer(initialValue, value, { signal }), () =>
              require("internal/threads").cannotIterate(this),
            )
          : reducer(initialValue, value, { signal }));
      }
    }
    if (!gotAnyItemFromStream && !hasInitialValue) {
      throw new ReduceAwareErrMissingArgs();
    }
  } finally {
    ac.abort();
  }
  return initialValue;
}

async function toArray(this: $Node.Readable, options?: Options) {
  if (options != null) {
    validateObject(options, "options");
  }
  if (options?.signal != null) {
    validateAbortSignal(options.signal, "options.signal");
  }

  const result: unknown[] = [];
  for await (const val of this) {
    if (options?.signal?.aborted) {
      throw $makeAbortError(undefined, { cause: options.signal.reason });
    }
    ArrayPrototypePush.$call(result, val);
  }
  return result;
}

function flatMap(this: $Node.Readable, fn: Operator, options?: Options) {
  const values = map.$call(this, fn, options);
  async function* flatMapInner() {
    if (USES_THREADS) require("internal/threads").markAsOfThisThread(values);
    for await (const val of values) {
      if (USES_THREADS && require("internal/threads").isOfAnotherThread(values))
        await require("internal/threads").returnToThreadOf(values);
      yield* val;
    }
  }
  return flatMapInner.$call(this);
}

function toIntegerOrInfinity(number: number) {
  // We coerce here to align with the spec
  // https://github.com/tc39/proposal-iterator-helpers/issues/169
  number = Number(number);
  if (NumberIsNaN(number)) {
    return 0;
  }
  if (number < 0) {
    throw $ERR_OUT_OF_RANGE("number", ">= 0", number);
  }
  return number;
}

function drop(this: $Node.Readable, number: number, options?: Options) {
  if (options != null) {
    validateObject(options, "options");
  }
  if (options?.signal != null) {
    validateAbortSignal(options.signal, "options.signal");
  }

  number = toIntegerOrInfinity(number);
  return async function* drop(this: $Node.Readable) {
    if (options?.signal?.aborted) {
      throw $makeAbortError();
    }
    for await (const val of this) {
      if (options?.signal?.aborted) {
        throw $makeAbortError();
      }
      if (number-- <= 0) {
        yield val;
      }
    }
  }.$call(this);
}
ObjectDefineProperty(drop, "length", { value: 1 });

function take(this: $Node.Readable, number: number, options?: Options) {
  if (options != null) {
    validateObject(options, "options");
  }
  if (options?.signal != null) {
    validateAbortSignal(options.signal, "options.signal");
  }

  number = toIntegerOrInfinity(number);
  return async function* take(this: $Node.Readable) {
    if (options?.signal?.aborted) {
      throw $makeAbortError();
    }
    for await (const val of this) {
      if (options?.signal?.aborted) {
        throw $makeAbortError();
      }
      if (number-- > 0) {
        yield val;
      }

      // Don't get another item from iterator in case we reached the end
      if (number <= 0) {
        return;
      }
    }
  }.$call(this);
}
ObjectDefineProperty(take, "length", { value: 1 });

export default {
  streamReturningOperators: {
    drop,
    filter,
    flatMap,
    map,
    take,
  },
  promiseReturningOperators: {
    every,
    forEach,
    reduce,
    toArray,
    some,
    find,
  },
};
