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
const keepRequests = o => {};
function newAsyncGenerator(prototype) {
  "use shared";
  const generator = new AsyncGenerator();
  if ($is(prototype, "object")) $c_dyn_set_prototype(generator, prototype);
  return generator;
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
