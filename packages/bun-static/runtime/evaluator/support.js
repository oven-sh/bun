// What the instructions call for all but the simplest cases. Each operand comes as any value.

const [TOO_DEEP, NOT_AN_OBJECT, NOT_A_FUNCTION, NOT_A_CONSTRUCTOR, UNINITIALIZED] = Array(5).keys();
const NEEDS_SUPER = "'super()' must be called in derived constructor before accessing |this| or returning non-object.";
function throwComplaint(why, value) {
  if (why === TOO_DEEP) throw newStackOverflow(false);
  if (why === NOT_AN_OBJECT) throwAbout("\0 is not an object" + QUOTES_ACCESS, value);
  if (why === NOT_A_FUNCTION) throwAbout("\0 is not a function" + QUOTES_CALLEE, value);
  if (why === NOT_A_CONSTRUCTOR) throwAbout("\0 is not a constructor" + QUOTES_CALLER, value);
  if (why !== UNINITIALIZED) throwReferenceError("'super()' can't be called more than once in a constructor.");
  const name = $c_quoted_text();
  throwReferenceError(name ? `Cannot access '${name}' before initialization.` : NEEDS_SUPER);
}
function needIn(o, name) {
  if (!(name in o)) throwReferenceError(`${textOnly(name)} is not defined`);
}
const throwConstant = () => throwReadOnly();
const throwCalledClass = name => throwNeedsNewFor(textOnly(name));
const throwMessage = message => throwAbout(message, undefined);

function operate(op, a, b) {
  // prettier-ignore
  switch (op) {
    case GLOBAL: return needIn(globalThis, a);
    case ITERATE: return stepsToTake(a);
    case LOOSE_THIS: return sloppyThis(a);
    case TO_KEY: return propertyKey(a);
    case TO_TEXT: return `${a}`;
    case TO_NUMERIC: return a++;
    case INCREASE: return ++a;
    case DECREASE: return --a;
    case NEGATE: return -a;
    case TO_NUMBER: return +a;
    case INVERT: return ~a;
  }
  // prettier-ignore
  switch (numberOnly(op) - SAME) {
    case 1: return a == b;
    case 2: return a < b;
    case 3: return a <= b;
    case 4: return a > b;
    case 5: return a >= b;
    case 6: return a + b;
    case 7: return a - b;
    case 8: return a * b;
    case 9: return a / b;
    case 10: return a % b;
    case 11: return a & b;
    case 12: return a | b;
    case 13: return a ^ b;
    case 14: return a << b;
    case 15: return a >> b;
    case 16: return a >>> b;
    case 17: return a ** b;
    case 18: return a in b;
  }
  return a instanceof b;
}

// Objects

function removeKey(o, key, isStrict) {
  if (key === "stack") ownStack(o);
  return isStrict ? delete o[key] : deleteQuietly(o, key);
}
const needObjectAfterIn = x => $is(x, "object") || "" in x;
const objectFor = x => toObject(x);
const addSpread = (list, items) => void spreadInto(listOnly(list), items);
const addHole = list => appendHole(listOnly(list));
const addProperties = (o, from) => spread(objectOnly(o), from);
const addOthers = (o, from, keys) => copyExcept(objectOnly(o), from, listOnly(keys));
const setPrototypeInLiteral = (o, prototype) => setLiteralPrototype(objectOnly(o), prototype);
/** A literal has its text, its flags, and an object that keeps the pattern once that is compiled. */
function newRegExp(literal) {
  const parts = listOnly(literal);
  const model = (parts[2] ??= new RegExp(textOnly(parts[0]), textOnly(parts[1])));
  if (!__inParts) return regExpLiteral(model.$$pattern);
  // A copy compiles the pattern.
  if (model.$$program !== model.$$pattern.code || model.$$traits === 32) preparePattern(model);
  return $c_dyn_copy_pattern(model) ?? regExpLiteral(model.$$pattern);
}
function templateObject(cooked, raw) {
  $c_dyn_put(cooked, "raw", Object.freeze(raw), UNLISTED);
  return Object.freeze(cooked);
}

// Functions and classes

const argumentsOf = function () {
  return arguments;
};
function newArguments(given, callee) {
  const list = argumentsOf(...listOnly(given));
  if (callee) addCallee(list, callee);
  return list;
}
function followParameter(list, n, value) {
  if (n < list.length) list[n] = value;
}
const nameByKey = (f, key, prefix) => nameFunction(objectOnly(f), propertyKey(key), textOnly(prefix));
/** `how` is 0 for a method, 1 for a getter or 2 for a setter, plus IN_CLASS. */
const IN_CLASS = 4;
function addMethod(o, key, f, how) {
  if (typeof o === "function") staticKey(key);
  $c_dyn_member(o, propertyKey(key), f, numberOnly(how) & 3, numberOnly(how) & IN_CLASS ? UNLISTED : 0);
}
const prototypeBelow = parent => $c_dyn_create(prototypeToExtend(parent));
const joinClass = (C, prototype, parent) => linkClass(C, prototype, parent);
const privateKey = () => newPrivateName();
const beforePrivate = (o, isPresent, isBrand) => preparePrivate(o, isPresent, isBrand);
const parentOf = home => $c_dyn_prototype(home);
const getInherited = (parent, key, self) => $c_dyn_get_for(parent, key, self);
const setInherited = (parent, key, value, self) => storeFor(parent, key, value, self);
const setInheritedLoosely = (parent, key, value, self) => storeQuietlyFor(parent, key, value, self);
const checkedInstance = result =>
  $is(result, "object")
    ? result
    : throwTypeError("Cannot return a non-object type in the constructor of a derived class.");

// Iteration

const keysToVisit = o => keysOf(o, true);
const isStillToVisit = (o, key) => isStillListed(toObject(o), textOnly(key));
const [READS, SKIPS, CLOSES, ABANDONS] = Array(4).keys();
function useSteps(steps, how) {
  if (how === CLOSES) return void steps.$$close();
  if (how === ABANDONS) return void steps.$$abandon();
  if (!steps.$$step()) return stepper;
  // The iterator of an array reads even an element that is skipped.
  return how === SKIPS && !(steps instanceof IndexSteps) ? undefined : steps.$$current();
}
/** In parts, steps.h does this. Elsewhere the steps are wrapped, since their classes would otherwise become dynamic. */
function stepsToTake(iterable) {
  if (__inParts || ($is(iterable, "array") && iteratesPlainly(iterable))) return iterable;
  const steps = iterate(iterable);
  return how => useSteps(steps, how);
}
/** Returns itself at the end. */
const stepper = (steps, how) => (__inParts ? useSteps(steps, how) : steps(how));

// Coroutines

const promiseOfCall = () => newPromise();
const resolveCall = (promise, value) => void resolvePromise(promise, value);
const rejectCall = (promise, error) => void rejectPromise(promise, error);
/** In parts, there are instructions for these two. */
function resumeAfter(value, frame) {
  const promise = toAwaited(value);
  subscribe(promise, frame);
  return promise;
}
const noteAwaiter = (promise, owner) => void noteLead(promise, owner);
function outcomeOf(promise, isStep) {
  adoptContext(isStep, promise);
  return settledValue(promise);
}
/** It gets no `anything`. That tells inference what the instructions may put into a frame. */
function generatorFor(frame, f, anything) {
  // Otherwise every class would get these fields.
  if (typeof frame !== "function" || $is(frame, "host")) return badReceiver();
  $toFrame(frame, "value", anything);
  $toFrame(frame, "result", anything);
  return newGenerator(frame, f.prototype);
}
const stepOfDelegate = (iterator, method, mode, sent) => delegateStep(iterator, method, mode, sent);
const asyncIteratorOf = iterable => iterateAsync(iterable);
const followsContext = iterable => (__inParts || __mentions.entersContext) && stepsDirectly(iterable);
const checkedStep = step => iteratorResult(step);
function asyncGeneratorFor(frame, f) {
  const generator = newAsyncGenerator(f.prototype);
  generator.$$frame = frame;
  return generator;
}
/** Whether the next request is already there. */
const answerWithItem = (generator, value) => generator.$$yield(value);
const answerWithResult = (generator, value) => generator.$$finish(value);
const answerWithError = (generator, error) => generator.$$fail(error);
function requestedMode(generator) {
  if (__inParts) return generator.$$mode;
  // A loop may have offered its job to this generator, and no other may take that.
  takeStep();
  return generator.$$oldest().mode;
}
const requestedValue = generator => (__inParts ? generator.$$given : generator.$$oldest().value);

const TYPEOF_NAMES = ["undefined", "boolean", "number", "string", "symbol", "bigint", "function", "object"];
/** As a Frame of static_tier/frames.h has it. */
function namedFile(name) {
  const bytes = [];
  addNumber(bytes, name.length);
  for (let at = 0; at < name.length; at++)
    addTo(bytes, typeof name === "string" ? name.charCodeAt(at) : name[at] & 255);
  const file = new Uint8Array(bytes.length);
  for (let at = 0; at < bytes.length; at++) file[at] = bytes[at] & 255;
  return file;
}
const fileOfFrames = () => namedFile(`file://${__inParts ? textOnly(PROGRAM.encodedScript) : encodeURI(__script)}`);
/** Its index in FOR_RUNTIME. In parts, the script is not known yet while the prelude is compiled. */
const FILE_OF_FRAMES = 6;
/** For evaluator.h. It takes the shapes of functions from `stepper` and from the empty one. */
const FOR_RUNTIME = [
  throwComplaint,
  operate,
  stepper,
  Symbol.unscopables,
  globalThis,
  function () {
    "use prototype";
  },
  __inParts ? undefined : fileOfFrames(),
  ...TYPEOF_NAMES,
  ...FUNCTION_PROTOTYPES,
];
