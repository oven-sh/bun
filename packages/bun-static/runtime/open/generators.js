// Generators in an open program, where each inherits from the `prototype` of its function.

const isGenerator = x => $is(x, "object") && $hasOwn(x, "$$ended");
function runGenerator(generator, mode, value) {
  "use shared";
  if (generator.$$running) throwTypeError("Generator is executing");
  // A program in parts drops the frame at its end.
  if (!generator.$$frame && mode === 2) throw value;
  if (!generator.$$frame) return false;
  generator.$$running = true;
  try {
    return $call(generator.$$frame, undefined, mode, value);
  } finally {
    generator.$$running = false;
  }
}
function resumeGenerator(generator, mode, value) {
  "use shared";
  if (!isGenerator(generator)) return throwTypeError("|this| should be a generator");
  const frame = generator.$$frame;
  if (runGenerator(generator, mode, value)) {
    const result = { value: $fromFrame(frame, "value"), done: false };
    if (__mentions.weak) $toFrame(frame, "value", undefined);
    return result;
  }
  const fresh = !generator.$$ended || mode === 1;
  generator.$$ended = true;
  return { value: !fresh ? undefined : frame ? $fromFrame(frame, "result") : value, done: true };
}
class Generator {
  next(value) {
    return resumeGenerator(this, 0, value);
  }
  return(value) {
    return resumeGenerator(this, 1, value);
  }
  throw(error) {
    return resumeGenerator(this, 2, error);
  }
  $$step() {
    return runGenerator(this, 0) || !(this.$$ended = true);
  }
  $$current() {
    return $fromFrame(this.$$frame, "value");
  }
  $$close() {
    const close = this.return;
    if (close === GENERATOR_RETURN) runGenerator(this, 1) || (this.$$ended = true);
    else if (close != null) iteratorResult($call(close, this));
  }
  $$abandon() {
    closeQuietly(this);
  }
}
Object.setPrototypeOf(Generator.prototype, Iterator.prototype);
const { next: GENERATOR_NEXT, return: GENERATOR_RETURN } = Generator.prototype;
function newGenerator(frame, prototype) {
  "use shared";
  if (typeof frame !== "function" || $is(frame, "host")) return badReceiver();
  const generator = $c_dyn_like($is(prototype, "object") ? prototype : Generator.prototype, NEW_GENERATOR);
  generator.$$frame = frame;
  return generator;
}
/** These spare a loop two dynamic calls for each value. */
const stepOf = steps => ($isDynamic(steps) ? dynamicStep(steps) : steps.$$step());
function dynamicStep(steps) {
  "use shared";
  return $c_dyn_is_like(steps, NEW_GENERATOR) ? !!runGenerator(steps, 0) || !(steps.$$ended = true) : !!steps.$$step();
}
const currentOf = steps => ($isDynamic(steps) ? dynamicCurrent(steps) : steps.$$current());
function dynamicCurrent(steps) {
  "use shared";
  return $c_dyn_is_like(steps, NEW_GENERATOR) ? $fromFrame(steps.$$frame, "value") : steps.$$current();
}
function generatorSteps(generator) {
  const { next } = generator;
  return next === GENERATOR_NEXT && generator.$$step ? generator : new ProtocolSteps(generator, next);
}
/** A loop may be under way when an iterator gets another prototype. */
function keepSteps(o) {
  if (o.$$step) [o.$$step, o.$$current, o.$$close, o.$$abandon] = [o.$$step, o.$$current, o.$$close, o.$$abandon];
  keepRequests(o);
}
// Async generators, with their slots where steps.h expects them.
const [IS_NEW, IS_WAITING, IS_BUSY, IS_DONE] = [0, 1, 2, 3];
/** The current request is in the last three slots, and only later ones are in the list. */
const NEW_ASYNC_GENERATOR = {
  $$frame: undefined,
  $$requests: undefined,
  $$phase: IS_NEW,
  $$promise: undefined,
  $$mode: 0,
  $$given: undefined,
};
if (hasWaiters()) NEW_ASYNC_GENERATOR.$$waiter = undefined;
MODELS.push(NEW_ASYNC_GENERATOR);
class AsyncGenerator {
  next(value) {
    "use frame";
    return requestOf(this, 0, value);
  }
  return(value) {
    "use frame";
    return requestOf(this, 1, value);
  }
  throw(error) {
    "use frame";
    return requestOf(this, 2, error);
  }
  [Symbol.asyncIterator]() {
    return this;
  }
  $$request(mode, value) {
    "use shared";
    $needStack();
    const promise = newPromise();
    if (this.$$promise) $push((this.$$requests ??= []), { mode, value, promise });
    else [this.$$promise, this.$$mode, this.$$given] = [promise, mode, value];
    if (this.$$phase === IS_DONE || (this.$$phase === IS_NEW && mode)) this.$$drain();
    else if (this.$$phase !== IS_BUSY) ((this.$$phase = IS_BUSY), $call(this.$$frame, undefined));
    // On a borrowed job, the frame would get to this request before anything awaits the first.
    else if (!__inParts) $push(jobs, () => {});
    return promise;
  }
  /** Goes on to the next request, and returns the promise of this one. */
  $$advance() {
    "use shared";
    const promise = __inParts ? $c_dyn_promise_for(this.$$promise) : this.$$promise;
    const requests = this.$$requests;
    if (!requests) return ((this.$$promise = this.$$given = undefined), promise);
    const next = $shift(requests);
    if (!requests.length) this.$$requests = undefined;
    [this.$$promise, this.$$mode, this.$$given] = [next.promise, next.mode, next.value];
    return promise;
  }
  $$yield(value) {
    fulfill(this.$$advance(), { value, done: false });
    return !!this.$$promise || ((this.$$phase = IS_WAITING), false);
  }
  $$sent() {
    if (this.$$mode === 2) throw this.$$given;
    return this.$$given;
  }
  $$returns() {
    return this.$$mode === 1;
  }
  $$finish(value) {
    "use shared";
    fulfill(this.$$advance(), { value, done: true });
    this.$$drain();
  }
  $$fail(error) {
    "use shared";
    rejectPromise(this.$$advance(), error);
    this.$$drain();
  }
  $$drain() {
    "use shared";
    this.$$frame = undefined;
    while (this.$$promise && !this.$$returns()) {
      const value = this.$$given;
      this.$$mode
        ? rejectPromise(this.$$advance(), value)
        : fulfill(this.$$advance(), { value: undefined, done: true });
    }
    this.$$phase = this.$$promise ? IS_BUSY : IS_DONE;
    if (!this.$$promise) return;
    let given;
    try {
      given = toAwaited(this.$$given);
    } catch (error) {
      return this.$$fail(error);
    }
    const promise = given;
    subscribe(promise, () =>
      promise.$$state === FULFILLED ? this.$$finish(promise.$$value) : this.$$fail(rejectionOf(promise)),
    );
  }
}
const keepRequests = o => {};
function newAsyncGenerator(prototype) {
  "use shared";
  return $c_dyn_like($is(prototype, "object") ? prototype : AsyncGenerator.prototype, NEW_ASYNC_GENERATOR);
}
/** For the generators of functions that nothing else can see. */
const PASSING_PROTOTYPES = [Generator, AsyncGenerator].map(C => Object.create(C.prototype));
/** Called by the compiler, for the kinds that the program has. */
function replaceGenerators(isAsync) {
  const [{ prototype }, owner] = [isAsync ? AsyncGenerator : Generator, FUNCTION_PROTOTYPES[2 + isAsync]];
  if (!isAsync) __alias(prototype, owner.prototype);
  Object.defineProperty(owner, "prototype", { value: prototype });
  Object.defineProperty(prototype, "constructor", { value: owner, configurable: true });
}
