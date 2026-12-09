"use strict";
// `jest.useFakeTimers()`
const errors = require("internal/errors");
const { isDate } = require("internal/types");
const { setClock, isInPreload, isRestoredSpy, putDirect } = binding.mocking();
const real = { setTimeout, setInterval, setImmediate, queueMicrotask, nextTick: binding.nextTick };
const { performance } = require("internal/performance");
const [Date, nowOfDate] = binding.mocking().dateAtFirst;
const clocks = { Date: nowOfDate, performance: binding.performanceNow };
const realNow = binding.now;
const NAMES = "setTimeout clearTimeout setInterval clearInterval setImmediate clearImmediate nextTick queueMicrotask requestAnimationFrame cancelAnimationFrame Date performance hrtime";
const IGNORED = ["requestIdleCallback", "cancelIdleCallback", "Intl", "Temporal"];
const USUAL = "setTimeout clearTimeout setInterval clearInterval requestAnimationFrame cancelAnimationFrame Date performance hrtime";
const invalid = message => binding.coded(new TypeError(message), "ERR_INVALID_ARG_TYPE");
let native, isActive = false, faked = new Set(), replaced = [], ticks = [], drives = new Set();
let now = 0, offset = 0, fixed = NaN, limit = 0, installs = 0, isOfPreload = false, mode = "manual", ticker, isStepPosted = false;

function namesIn(option, list) {
  if (!Array.isArray(list) || list.some(name => typeof name !== "string")) throw invalid(`'${option}' must be an array of strings`);
  const unknown = list.find(name => !NAMES.split(" ").includes(name) && !IGNORED.includes(name));
  if (unknown !== undefined) throw invalid(`'${option}' contains "${unknown}", which can't be faked`);
  return list;
}

function inRange(what, n, most) {
  if (n >= 0 && n <= most) return n;
  throw invalid(`${what} is out of range. It must be >= 0 and <= ${most}. Received ${n}`);
}

function intervalOf(what, ms) {
  if (typeof ms !== "number") throw invalid(`${what} must be a number of milliseconds`);
  return Math.trunc(inRange(what, ms, 2147483647)) || 20;
}

function optionsOf(given, flavor) {
  const usual = USUAL + (flavor === "vitest" ? " setImmediate clearImmediate" : "");
  const o = { __proto__: null, names: new Set(usual.split(" ")), mode: "manual", limit: flavor === "jest" ? 100000 : 10000 };
  if (given === undefined || typeof given === "string") return o;
  if (Object(given) !== given) throw invalid("useFakeTimers() expects an options object");
  given = binding.unpolluted(given);
  if (given.now !== undefined && typeof given.now !== "number" && !(given.now instanceof Date)) throw invalid("'now' must be a number or Date");
  if (given.now !== undefined && !Number.isFinite((o.now = +given.now))) throw invalid("'now' must be a finite number or a valid Date");
  if (given.toFake != null && namesIn("toFake", given.toFake).length > 0) o.names = new Set(given.toFake);
  for (const option of ["toNotFake", "doNotFake"]) if (given[option] != null) namesIn(option, given[option]).forEach(name => o.names.delete(name));
  const { shouldAdvanceTime, advanceTimeDelta = 20, advanceTimers } = given;
  if (shouldAdvanceTime !== undefined && typeof shouldAdvanceTime !== "boolean") throw invalid("'shouldAdvanceTime' must be a boolean");
  const delta = intervalOf("'advanceTimeDelta'", advanceTimeDelta);
  if (shouldAdvanceTime) o.mode = delta;
  if (advanceTimers === true) o.mode = 20;
  else if (typeof advanceTimers === "number") o.mode = advanceTimers === 0 ? o.mode : intervalOf("'advanceTimers'", advanceTimers);
  else if (advanceTimers !== undefined && advanceTimers !== false) throw invalid("'advanceTimers' must be a boolean or a number of milliseconds");
  for (const option of ["loopLimit", "timerLimit"]) {
    if (given[option] === undefined) continue;
    if (typeof given[option] !== "number") throw invalid(`'${option}' must be a number of timers`);
    o.limit = Math.trunc(inRange(`'${option}'`, given[option], 4294967295)) || o.limit;
  }
  return o;
}

function advanceTo(time) {
  now = Math.max(now, time);
  native.set(true, now);
  if (faked.has("Date")) setClock((fixed = offset + Math.trunc(now)));
  if (faked.has("performance")) binding.faked.timeOrigin = offset;
  if (faked.has("hrtime")) binding.faked.hrtime = now;
  binding.fakeClocks(faked.has("performance") ? now : NaN, binding.faked?.hrtime);
}

/** What can be replaced: the name in the options, the object and its property */
const PLACES = [
  ...NAMES.split(" ", 10).map(name => [name, name === "nextTick" ? process : globalThis, name]),
  ["Date", Date, "now"],
  ["performance", performance, "now"],
  ["performanceObject", globalThis, "performance"],
];
/** For when a spy that is restored late puts a fake back */
const originals = new WeakMap();
const isInstalled = f => replaced.some(r => r.fake === f);
let isReading = false;

function reading(read) {
  isReading = true;
  try {
    return read();
  } finally {
    isReading = false;
  }
}

function expectNotReading() {
  if (isReading) throw new Error("useFakeTimers() and useRealTimers() can't be called from the getter of a global they replace.");
}

function isStillThere({ owner, key, fake }) {
  try {
    return owner[key] === fake;
  } catch (e) {
    binding.reportError(e);
  }
}

function uninstall(onlyIfInstalled) {
  native?.clear();
  native?.set(false, 0);
  setClock((fixed = NaN));
  clearInterval(ticker);
  binding.faked = undefined;
  binding.fakeClocks();
  isActive = isOfPreload = false;
  faked = new Set();
  ticks = [];
  mode = "manual";
  installs++;
  const all = replaced.splice(0);
  const ended = [...drives];
  drives.clear();
  for (const end of ended) end.inTick(false);
  for (const { key, fake } of all) if (key === "setTimeout") delete fake.clock;
  for (const { owner, key, original } of onlyIfInstalled ? reading(() => all.filter(isStillThere)) : all) {
    if (key !== "now" || !isRestoredSpy(original)) putDirect(owner, key, original);
  }
  return ended;
}

const performanceNow = { now: () => (faked.has("performance") || faked.has("performanceObject") ? now : realNow()) }.now;

function fakePerformance(original, timeOrigin) {
  const fake = { __proto__: null };
  for (const name of Object.getOwnPropertyNames(Object.getPrototypeOf(original) ?? {})) fake[name] = name.startsWith("getEntries") ? () => [] : () => {};
  fake.mark = name => ({ name, entryType: "mark", startTime: 0, duration: 0 });
  fake.measure = name => ({ name, entryType: "measure", startTime: 0, duration: 100 });
  return Object.assign(fake, { now: { now: () => performanceNow() }.now, timeOrigin });
}

/** One that is no longer installed does what the real one does. */
function fakeOf(name) {
  if (name === "Date") return { now: () => clocks.Date.call(Date) }.now;
  if (name === "performance") return { now: () => performanceNow() }.now;
  if (/^c/.test(name)) return { [name]: id => native[name === "cancelAnimationFrame" ? "clearTimeout" : name](id) }[name];
  const act = {
    nextTick: (f, ...args) => void ticks.push(bound(f, args)),
    queueMicrotask: f => void ticks.push(bound(f, [])),
    requestAnimationFrame: f => +native.setTimeout(() => f(performanceNow()), 16 - (now % 16)),
  }[name];
  const otherwise = real[name] ?? (f => +setTimeout(() => f(realNow()), 16));
  const { [name]: fake } = {
    [name](f) {
      if (act) errors.expectFunction(f, "callback");
      if (!isInstalled(fake)) return Reflect.apply(otherwise, this, arguments);
      const made = arguments.length === 2 && name !== "setImmediate" && !act ? native[name](f, arguments[1]) : Reflect.apply(act ?? native[name], this, arguments);
      postAutoStep();
      return made;
    },
  };
  const promisified = {
    setTimeout: delayAndValue => new Promise(resolve => fake(resolve, ...delayAndValue)),
    setImmediate: ([value]) => new Promise(resolve => fake(resolve, value)),
  }[name];
  if (promisified) fake[Symbol.for("nodejs.util.promisify.custom")] = (...args) => promisified(args.slice(0, 2));
  if (name === "setTimeout") fake.clock = true;
  return fake;
}

function bound(f, args) {
  const context = binding.asyncContext();
  return () => {
    const before = binding.asyncContext();
    binding.setAsyncContext(context);
    try {
      f(...args);
    } finally {
      binding.setAsyncContext(before);
    }
  };
}

function replacementsFor(names, timeOrigin) {
  return PLACES.filter(([name]) => names.has(name)).flatMap(([name, owner, key]) => {
    const before = replaced.find(r => r.name === name);
    const installed = before ? before.original : owner[key];
    const original = originals.has(installed) ? originals.get(installed) : installed;
    if (name.endsWith("Frame") ? typeof original !== "function" : key === "performance" && Object(original) !== original) return [];
    if (key === "now" && original === clocks[name]) return [{ name, owner, key, original, fake: original }];
    const fake = key === "performance" ? fakePerformance(original, timeOrigin) : fakeOf(name);
    originals.set(fake, original);
    return [{ name, owner, key, original, fake }];
  });
}

function install(o, date, flavor) {
  native ??= binding.fakeTimers();
  require("timers"), require("timers/promises");
  const next = reading(() => replacementsFor(o.names, Math.floor(date)));
  const ended = uninstall(false);
  isActive = true;
  isOfPreload = isInPreload();
  faked = o.names;
  native.includeTimeouts(faked.has("setTimeout"));
  limit = o.limit;
  now = 0;
  offset = Math.floor(date);
  const start = faked.has("setTimeout") ? (f, delay) => [native.setTimeout(f, delay), postAutoStep()][0] : undefined;
  const sleep = start && (ms => [native.sleep(ms), postAutoStep()][0]);
  binding.faked = { sleep, abortTimeout: flavor === "vitest" ? undefined : start };
  advanceTo(0);
  for (const { owner, key, fake } of (replaced = next)) putDirect(owner, key, fake);
  setMode(o.mode);
  ended.forEach(end => end());
}

function dateOfScript() {
  const f = isActive || fixed !== fixed ? Date.now : undefined;
  if (typeof f !== "function" || f === clocks.Date) return clocks.Date.call(Date);
  const given = f.call(Date);
  const ms = isDate(given) ? +given : typeof given === "number" ? Math.floor(given) : 0;
  return Number.isFinite(ms) ? ms : 0;
}

class InTicks {
  constructor(thrown) {
    this.thrown = thrown;
  }
}

const tooMany = () => new Error(`Aborting after running ${limit} timers, assuming an infinite loop!`);
const isEmpty = () => ticks.length === 0 && native.count() === 0;

function runTicks() {
  for (let ran = 0; ticks.length > 0; ran++) {
    if (ran === limit) throw new InTicks(tooMany());
    try {
      ticks.shift()();
    } catch (e) {
      throw new InTicks(e);
    }
  }
}

/** False if there is none, else a list with what it has thrown. */
function fire(until) {
  const first = native.firstDue();
  if (first > until || first === Infinity) return false;
  if (first > now) advanceTo(first);
  return native.fire(until, false);
}

function firing(body) {
  native.countFiring(1);
  try {
    return body();
  } finally {
    native.countFiring(-1);
  }
}

function runNext() {
  runTicks();
  return firing(() => {
    const thrown = fire(Infinity);
    if (thrown && thrown.length === 0) runTicks();
    return thrown;
  });
}

function runUntil(until) {
  const mine = installs;
  let first = [];
  firing(() => {
    while (installs === mine) {
      runTicks();
      if (installs !== mine) break;
      const thrown = fire(until);
      if (!thrown) return advanceTo(until);
      if (first.length === 0) first = thrown;
    }
  });
  return first;
}

function repeat(step, isDone) {
  for (let i = 0; i < limit; i++) {
    const thrown = step();
    if (!thrown || thrown.length > 0) return thrown || [];
  }
  return isDone() ? [] : [tooMany()];
}

function runToNextTimer(steps) {
  for (let i = 0; i < steps; i++) {
    let thrown = runNext();
    if (!thrown) break;
    if (thrown.length > 0 || (thrown = runUntil(now)).length > 0) return thrown;
  }
  return [];
}

function rethrow(run) {
  let thrown;
  try {
    thrown = run();
  } catch (e) {
    throw e instanceof InTicks ? e.thrown : e;
  }
  if (thrown?.length > 0) throw thrown[0];
}

/** The ticks that have stopped it would stop the next one too. */
function byItself(run) {
  const mine = installs;
  rethrow(() => {
    try {
      return run();
    } catch (e) {
      if (e instanceof InTicks && installs === mine) setMode("manual");
      throw e;
    }
  });
}

function setMode(to) {
  if (mode === to) return;
  mode = to;
  clearInterval(ticker);
  if (typeof to === "number") ticker = setInterval(() => byItself(() => runUntil(now + to)), to).unref();
  postAutoStep();
}

function postAutoStep() {
  if (mode !== "nextAsync" || isStepPosted || drives.size > 0 || isEmpty()) return;
  isStepPosted = true;
  binding.afterYield(() => {
    isStepPosted = false;
    if (mode !== "nextAsync" || drives.size > 0) return;
    try {
      byItself(runNext);
    } finally {
      postAutoStep();
    }
  });
}

/** Other tasks run between the steps. `steps` yields lists with what was thrown. */
function drive(stepsOf, result) {
  const { promise, resolve, reject } = Promise.withResolvers();
  let first = [];
  let isInTick = false;
  const inTick = yes => void (yes === isInTick || native.countFiring((isInTick = yes) ? 1 : -1));
  const steps = stepsOf(inTick);
  const end = () => (first.length > 0 ? reject(first[0]) : resolve(result));
  drives.add(Object.assign(end, { inTick }));
  binding.afterYield(function step() {
    if (!drives.has(end)) return;
    let isDone = true;
    try {
      const next = steps.next(first.length > 0);
      if (!drives.has(end)) return void (next.value?.length > 0 && binding.reportError(next.value[0]));
      if (first.length === 0 && next.value) first = next.value;
      isDone = next.done;
    } catch (e) {
      first = [e instanceof InTicks ? e.thrown : e];
    }
    if (!isDone) return void binding.afterYield(step);
    if (drives.delete(end)) inTick(false), end(), postAutoStep();
  });
  return promise;
}

function* tickBy(inTick, left = Math.max(now, native.lastDue()) - now) {
  inTick(true);
  for (;;) {
    runTicks();
    const until = now + left;
    const thrown = fire(until);
    if (!thrown) return advanceTo(until);
    left = until - now;
    yield thrown;
  }
}

function* runAllSlowly() {
  for (let ran = 0; ; ran++) {
    if (ran >= limit && !isEmpty()) return [tooMany()];
    const thrown = runNext();
    if (!thrown || thrown.length > 0) return thrown;
    yield;
  }
}

function* toNextTimerSlowly(inTick, steps) {
  for (let hasThrown = false; steps > 0 && !hasThrown; steps--) {
    let thrown = fire(Infinity);
    if (!thrown || (yield thrown)) return;
    inTick(true);
    while ((runTicks(), (thrown = fire(now)))) hasThrown = yield thrown;
    if (steps === 1 || isEmpty()) return;
    inTick(false);
    hasThrown = yield;
  }
}

function expectActive() {
  if (!isActive) throw new Error("Fake timers are not active. Call useFakeTimers() first.");
}

const numberOf = (name, what, otherwise) => (n = otherwise) => {
  if (typeof n !== "number") throw invalid(`${name}() expects a number of ${what === "ms" ? "milliseconds" : what}`);
  expectActive();
  inRange(`${name}() ${what}`, n, 4294967295);
  return what === "ms" ? Math.floor(n) + Math.floor((n * 1e6) % 1e6) / 1e6 : Math.ceil(n);
};

const driver = (run, check = expectActive) =>
  function (n) {
    const checked = check(n);
    rethrow(() => run(checked));
    return this;
  };

const shared = {
  useRealTimers() {
    expectNotReading();
    uninstall(false).forEach(end => end());
    return this;
  },
  advanceTimersToNextTimer: driver(runToNextTimer, numberOf("advanceTimersToNextTimer", "steps", 1)),
  advanceTimersByTime: driver(ms => runUntil(now + ms), numberOf("advanceTimersByTime", "ms")),
  advanceTimersToNextFrame: driver(() => runUntil(now + 16 - (Math.trunc(now) % 16))),
  runOnlyPendingTimers: driver(() => (native.count() > 0 ? runUntil(native.lastDue()) : runTicks())),
  runAllTimers: driver(() => repeat(runNext, isEmpty)),
  runAllTicks: driver(runTicks),
  runAllImmediates: driver(() => repeat(() => native.fire(Infinity, true), () => false)),
  setTimerTickMode(to, interval) {
    if (Object(to) === to) ({ mode: to, delta: interval } = to);
    const expected = 'setTimerTickMode() expects "manual", "nextTimerAsync" or "interval"';
    if (typeof to !== "string") throw invalid(expected);
    if (!["manual", "nextTimerAsync", "nextAsync", "interval"].includes(to)) throw invalid(`${expected}. Received "${to}"`);
    const wanted = to === "interval" ? intervalOf("setTimerTickMode() interval", interval === undefined ? 20 : interval) : to.replace("Timer", "");
    expectActive();
    setMode(wanted);
    return this;
  },
  getTimerCount: () => (expectActive(), native.count() + ticks.length),
  clearAllTimers() {
    if (isActive) native.clear(), (ticks = []);
    return this;
  },
  isFakeTimers: () => isActive,
  getMockedSystemTime: () => (isActive ? new Date(offset + Math.trunc(now)) : fixed === fixed ? new Date(fixed) : null),
  getRealSystemTime: () => binding.wallClock(),
};
binding.dress(shared, "advanceTimersToNextTimer/0 advanceTimersByTime/1 advanceTimersToNextFrame/0 runOnlyPendingTimers/0 runAllTimers/0");
binding.dress(shared, "runAllTicks/0 runAllImmediates/0 setTimerTickMode/1");

exports.functionsFor = flavor => {
  const slowly = (steps, check = expectActive) =>
    function (n) {
      let checked;
      try {
        checked = check(n);
      } catch (e) {
        return Promise.reject(e);
      }
      return drive(inTick => steps(inTick, checked), flavor === "jest" ? undefined : this);
    };
  const all = {
    ...shared,
    useFakeTimers(given) {
      const o = optionsOf(given, flavor);
      if (flavor === "vitest" && o.names.delete("performance")) o.names.add("performanceObject");
      const date = flavor === "jest" ? binding.wallClock() : dateOfScript();
      expectNotReading();
      install(o, o.now ?? date, flavor);
      return this;
    },
    advanceTimersByTimeAsync: slowly(tickBy, numberOf("advanceTimersByTimeAsync", "ms")),
    advanceTimersToNextTimerAsync: slowly(toNextTimerSlowly, numberOf("advanceTimersToNextTimerAsync", "steps", 1)),
    runAllTimersAsync: slowly(runAllSlowly),
    runOnlyPendingTimersAsync: slowly(tickBy),
  };
  binding.dress(all, "useFakeTimers/0 advanceTimersByTimeAsync/1 advanceTimersToNextTimerAsync/0");
  return binding.dress(all, "runAllTimersAsync/0 runOnlyPendingTimersAsync/0");
};

exports.isActive = shared.isFakeTimers;
exports.setSystemTime = ms => {
  setClock((fixed = ms));
  if (!isActive) return void (isOfPreload = isInPreload());
  if (ms !== ms) return void (binding.faked.timeOrigin = undefined);
  offset = ms - Math.trunc(now);
  if (!faked.has("Date")) setClock((fixed = NaN));
  advanceTo(now);
};
/** What has been thrown, if anything, after whether a tick has */
exports.advanceIfFake = ms => {
  try {
    return [false, ...(isActive ? runUntil(now + ms) : [])];
  } catch (e) {
    if (e instanceof InTicks) return [true, e.thrown];
    throw e;
  }
};
exports.endFile = () => {
  if ((isActive || fixed === fixed) && !isOfPreload) uninstall(true);
  for (const [, owner, key] of native ? PLACES : []) {
    const there = Object.getOwnPropertyDescriptor(owner, key)?.value;
    if (originals.has(there) && !isInstalled(there)) putDirect(owner, key, originals.get(there));
  }
};
