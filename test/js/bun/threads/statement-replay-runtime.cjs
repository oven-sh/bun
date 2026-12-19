// The first part of each program that statement-replay.mjs writes. The tests and a call of replay() follow it.
// Their expressions have become $value(site, run, operands) or $statement(...), and their loops call $checkTime().
const { writeSync } = require("node:fs");
const { ownKeys, getOwnPropertyDescriptor, defineProperty, getPrototypeOf, setPrototypeOf } = Reflect;
const mode = process.argv[2];
const comparesOutcomes = mode === "move" || mode === "restrict";
const outOfTime = Symbol("out of time");
const isObject = value => Object(value) === value;
const ignore = () => {};

function attempt(run) {
  try {
    return run();
  } catch {}
}

function randomFrom(seed) {
  const below = limit => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % limit;
  return { below, pick: list => list[below(list.length)] };
}

// What this file needs itself is neither changed nor restricted.
const builtins = new Set([globalThis]);
function addBuiltin(object) {
  if (!isObject(object) || builtins.has(object)) return;
  builtins.add(object);
  addBuiltin(getPrototypeOf(object));
  for (const key of ownKeys(object)) Object.values(getOwnPropertyDescriptor(object, key)).forEach(addBuiltin);
}
// prettier-ignore
[
  Object, Array, String, Number, Boolean, Symbol, BigInt, RegExp, Date, Map, Set, WeakMap, WeakSet, WeakRef, Promise,
  Proxy, Reflect, JSON, Math, Atomics, Iterator, TypeError, RangeError, ArrayBuffer, SharedArrayBuffer, Int32Array,
  [].keys(), new Map().keys(), new Set().keys(), ""[Symbol.iterator](), (function* () {})(), async () => {},
].forEach(addBuiltin);

function objectsAmong(operands) {
  const objects = [];
  for (let i = 0; i < operands.length; i++) objects.push(attempt(operands[i]));
  return objects.filter(value => isObject(value) && !builtins.has(value));
}

// prettier-ignore
const keysOfFastPaths = [
  "constructor", "prototype", "then", "return", "next", "length", "0", "1", "toJSON", "get", "value", "exec", "flags",
  "toString", "valueOf", "lastIndex", "name", "size", "has", "keys", "stack", Symbol.species, Symbol.iterator,
  Symbol.toPrimitive, Symbol.isConcatSpreadable, Symbol.toStringTag, Symbol.hasInstance,
];

function fail() {
  throw 1;
}

function changeOfContents(object, value, { pick }) {
  if (Array.isArray(object) && object.length < 500) {
    const { slice, push, shift, unshift } = Array.prototype;
    const elements = slice.call(object);
    return pick([
      [() => (object.length = 0), () => push.apply(object, elements)],
      [() => unshift.call(object, value), () => shift.call(object)],
    ]);
  }
  const buffer = object.buffer ?? object;
  const { byteLength } = buffer;
  if (buffer.resizable) return [() => buffer.resize(0), () => buffer.resize(byteLength)];
  if (buffer.growable) return [() => buffer.grow(buffer.byteLength + 1)];
  if (buffer.transfer) return [() => buffer.transfer()];
  if (object.compile) {
    const { source, flags } = object;
    return [() => object.compile("(a)|(?<b>.)", "yd"), () => object.compile(source, flags)];
  }
  if (object.clear) {
    const entries = [...object.entries()];
    return [() => object.clear(), () => entries.forEach(entry => (object.set ?? object.add).apply(object, entry))];
  }
  if (object.setTime) {
    const time = object.getTime();
    return [() => object.setTime(NaN), () => object.setTime(time)];
  }
}

// Steps that change one of the operands and, where that is possible, change it back.
function chooseChange(operands, random) {
  const { below, pick } = random;
  const keysOf = it => (ArrayBuffer.isView(it) || (Array.isArray(it) && it.length > 500) ? ["0"] : ownKeys(it));
  let object = pick(objectsAmong(operands).flatMap(it => (typeof it === "function" ? [it] : [it, it, it, it])));
  while (object && !below(3)) {
    const next = below(2) ? getPrototypeOf(object) : getOwnPropertyDescriptor(object, pick(keysOf(object)))?.value;
    if (isObject(next) && !builtins.has(next)) object = next;
  }
  if (!object) return;
  const key = (below(3) ? pick(keysOf(object)) : undefined) ?? pick(keysOfFastPaths);
  if (String(key).startsWith("$")) return;

  const value = pick([1, 1.5, "abc", undefined, 0, 40, Symbol(), 5n, { __proto__: null }, { valueOf: fail }]);
  const contents = below(4) ? undefined : changeOfContents(object, value, random);
  if (contents) return contents;

  const before = getOwnPropertyDescriptor(object, key);
  const prototype = getPrototypeOf(object);
  const configurable = before?.configurable ?? true;
  const restore = () => (before ? defineProperty(object, key, before) : delete object[key]);
  const define = descriptor => [() => defineProperty(object, key, { configurable, ...descriptor }), restore];
  const reparent = other => [() => setPrototypeOf(object, other), () => setPrototypeOf(object, prototype)];
  const names = Array.from({ length: 9 }, (_, i) => `added${i}`);
  return pick([
    () => [() => delete object[key], restore],
    () => [() => (object[key] = value), restore],
    () => define({ get: () => before?.value }),
    () => define({ get: fail, set: fail }),
    () => define({ value }),
    () => define({ writable: false, enumerable: false }),
    () => reparent(null),
    () => reparent(new Proxy(Object.create(prototype), pick([{}, { get: fail, has: fail, getPrototypeOf: fail }]))),
    () => reparent(Object.create(prototype, { [key]: { get: fail } })),
    () => [() => names.forEach(name => (object[name] = 1)), () => names.forEach(name => delete object[name])],
    () => [() => pick([Object.freeze, Object.seal, Object.preventExtensions, it => Thread.restrict(it)])(object)],
  ])();
}

const counter = () => new Int32Array(new SharedArrayBuffer(128));

function increment(word) {
  Atomics.add(word, 0, 1);
  Atomics.notify(word, 0);
}

// It sleeps in the end, so that a program that is deadlocked uses no processor time.
function waitUntil(word, least) {
  for (let seen, spins = 0; (seen = Atomics.load(word, 0)) < least;) {
    if (++spins > 20_000) Atomics.wait(word, 0, seen);
  }
}

const helpers = [0, 1].map(() => ({ asked: counter(), done: counter(), job: ignore }));
const arrivals = counter();

async function help(helper) {
  for (let jobs = 1; ; jobs++) {
    waitUntil(helper.asked, jobs);
    attempt(helper.job);
    // Jobs of promises that ran between two statements would change the outcome.
    if (!comparesOutcomes || helper.job === ignore) await 0;
    increment(helper.done);
  }
}

function start(helper, job) {
  helper.job = job;
  increment(helper.asked);
}

const finish = helper => waitUntil(helper.done, helper.asked[0]);

function meet({ below }) {
  increment(arrivals);
  waitUntil(arrivals, 3);
  for (let delay = below(1 << below(11)); delay > 0; delay--);
}

// Compiled tests are in this scope. A name that starts with $ is never taken for one of their operands.
let $round;

function move(run) {
  const helper = helpers[$round.moves++ % 2];
  let result;
  let threw = false;
  start(helper, () => {
    try {
      result = run();
    } catch (error) {
      result = error;
      threw = true;
    }
  });
  finish(helper);
  if (threw) throw result;
  return result;
}

function race(run, operands) {
  const { recent, random } = $round;
  const state = { isOver: false };
  if (recent.push(run) > 6) recent.shift();
  arrivals[0] = 0;
  helpers.forEach((helper, index) => {
    const own = randomFrom(random.below(1 << 24));
    start(helper, () => {
      const steps = mode === "mutate" && (!index || own.below(2)) && attempt(() => chooseChange(operands, own));
      const first = own.below(2) ? run : own.pick(recent);
      meet(own);
      if (!steps) return [first, own.pick(recent)].forEach(attempt);
      for (let i = 0; i < 300 && !(i && Atomics.load(state, "isOver")); i++) steps.forEach(step => step());
    });
  });
  $round.isRacing = true;
  try {
    const repeats = mode === "mutate" && random.below(3) ? 25 : 0;
    const end = Date.now() + 2;
    meet(random);
    for (let i = 0; i < repeats && Date.now() < end; i++) attempt(run);
    return run();
  } finally {
    Atomics.store(state, "isOver", true);
    helpers.forEach(finish);
    $round.isRacing = false;
  }
}

function hasStack(depth) {
  return !depth || [hasStack(depth - 1)][0];
}

function $value(site, run, operands) {
  if (Thread.current.id || $round.isRacing) return run();
  // What is passed over here gives the expressions inside it their turn.
  if (($round.visits[site] = ($round.visits[site] ?? 0) + 1) > 6 || $round.random.below(5) < 2) return run();
  if (mode === "restrict") {
    // Reading an operand can call a getter, so the control reads them too.
    const objects = objectsAmong(operands);
    if (!$round.isControl) objects.forEach(object => attempt(() => Thread.restrict(object)));
    return run();
  }
  // An overflow between start() and meet() would leave the helpers waiting.
  if ($round.isControl || !hasStack(100)) return run();
  return mode === "move" ? move(run) : race(run, operands);
}

function $checkTime() {
  if (Date.now() > $round.deadline) throw outOfTime;
}

// A test goes on after an assertion that a race has broken.
function $statement(site, run, operands) {
  if (comparesOutcomes) return $value(site, run, operands);
  $checkTime();
  return attempt(() => $value(site, run, operands));
}

function collect() {
  if ($round.collections++ < 2) Bun.gc(true);
}

// Stands in for the globals of the jsc shell.
// prettier-ignore
const shell = {
  noInline: ignore, noDFG: ignore, noFTL: ignore, noOSRExitFuzzing: ignore, neverInlineFunction: ignore, print: ignore,
  debug: ignore, OSRExit: ignore, optimizeNextInvocation: ignore, drainMicrotasks: ignore, describe: ignore,
  ensureArrayStorage: ignore, $DONE: ignore, asyncTestStart: ignore, asyncTestPassed: ignore, releaseWeakRefs: ignore,
  setTimeout: ignore, gc: collect, fullGC: collect, edenGC: collect, testLoopCount: 8, wasmTestLoopCount: 8,
  numberOfDFGCompiles: () => 1e6, isFinalTier: () => true, fiatInt52: value => value,
  transferArrayBuffer: buffer => void ArrayBuffer.prototype.transfer.call(buffer),
};
addBuiltin(shell);

function createRealm(vm) {
  const global = vm.createContext(vm.constants.DONT_CONTEXTIFY);
  const evalScript = source => vm.runInContext(source, global);
  const createGlobalObject = () => createRealm(vm);
  const detachArrayBuffer = shell.transferArrayBuffer;
  const $262 = { global, evalScript, detachArrayBuffer, gc: collect, createRealm: () => createRealm(vm).$262 };
  const $vm = new Proxy({ createGlobalObject }, { get: (known, name) => known[name] ?? shell.fiatInt52 });
  const more = { $value, $statement, $checkTime, $262, $: $262, $vm, createGlobalObject, loadString: evalScript };
  return Object.assign(global, shell, more);
}

async function outcomeOf(test, seed, isControl) {
  const deadline = Date.now() + 400;
  const random = randomFrom(seed);
  $round = { deadline, random, isControl, isRacing: false, visits: [], recent: [], moves: 0, collections: 0 };
  let outcome = "passed";
  try {
    test();
  } catch (error) {
    outcome = attempt(() => `threw ${error}`.slice(0, 200).replaceAll("\n", " ")) ?? "threw";
  }
  await new Promise(setImmediate);
  $round.isControl = true;
  for (const helper of helpers) {
    start(helper, ignore);
    finish(helper);
  }
  return Date.now() > deadline ? outOfTime : outcome;
}

// Arguments: mode, seed, first test, end of the tests, rounds, and optionally "control".
async function replay(tests) {
  const [seed, first, end, rounds] = process.argv.slice(3).map(Number);
  process.on("unhandledRejection", ignore).on("uncaughtException", ignore);
  for (const helper of helpers) new Thread(help, helper);
  for (let index = first; index < end; index++) {
    for (let i = 0; i < rounds; i++) {
      writeSync(1, `@start ${index}\n`);
      const run = isControl => outcomeOf(tests[index], Math.imul(seed + index, 0x9e3779b1) + i * 7919, isControl);
      const outcome = await run(process.argv[7] === "control");
      if (outcome === outOfTime) break;
      if (!comparesOutcomes || outcome === "passed") continue;
      if ((await run(true)) === "passed" && (await run(false)) === outcome && (await run(true)) === "passed")
        writeSync(1, `@differs ${index} ${outcome}\n`);
      break;
    }
  }
  writeSync(1, "@done\n");
  process.reallyExit(0);
}
