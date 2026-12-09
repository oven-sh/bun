"use strict";
// `bun:test`
const errors = require("internal/errors");
const t = { ...binding.testing(), ...binding.mocking() };
const timers = () => require("internal/fake-timers");

// -- waiting --

function waitFor(kind, callback, interval, timeout, isWanted) {
  const { promise, resolve, reject } = Promise.withResolvers();
  const timedOut = new Error(kind === "poll" ? "Matcher did not succeed in time." : `Timed out in ${kind}!`);
  const deadline = binding.now() + timeout;
  let isPending = false, isOver = false, last, timer;
  const end = (how, value) => void (isOver || ((isOver = true), clearTimeout(timer), how(value)));
  const onValue = value => void (kind === "waitUntil" && !value ? 0 : end(resolve, value));
  const onError = e => void (kind === "waitUntil" ? end(reject, e) : (last = e));
  const once = how => value => void (isPending && ((isPending = false), how(value)));
  function poll(isFirst) {
    const [isInTick, ...thrown] = kind !== "poll" || !(isFirst || isPending) ? timers().advanceIfFake(interval) : [];
    if (isInTick) return end(reject, thrown[0]);
    if (thrown.length > 0) throw thrown[0];
    if (isPending || isOver) return;
    try {
      const result = callback();
      if (typeof result !== "object" || typeof result?.then !== "function") return onValue(result);
      isPending = true;
      result.then(once(onValue), once(onError));
    } catch (e) {
      isPending = false;
      onError(e);
    }
  }
  function arm() {
    if (isOver) return;
    timer = setTimeout(() => {
      if (isWanted?.() === false) return void (isOver = true);
      if (binding.now() < deadline) return poll(false), arm();
      if (kind === "poll" && Error.isError(last) && last.cause === undefined) Object.defineProperty(last, "cause", { __proto__: null, value: timedOut, writable: true, configurable: true });
      end(reject, last || timedOut);
    }, Math.max(Math.min(interval, deadline - binding.now()), 1));
  }
  poll(true);
  arm();
  return promise;
}

const waiter = kind => (callback, options) => {
  if (typeof callback !== "function") throw errors.ERR_INVALID_ARG_TYPE("callback", "of type function", callback);
  const { interval = 50, timeout = 1000 } = typeof options === "number" ? { __proto__: null, timeout: options } : (options ?? { __proto__: null });
  return waitFor(kind, callback, +interval, timeout >= 1 && timeout <= 2147483647 ? +timeout : 1);
};

// -- the module --

const { restoreAllMocks, clearAllMocks, resetAllMocks, setSystemTime, mockModule } = t;
const mock = Object.assign(t.mock, { module: mockModule, restore: restoreAllMocks, clearAllMocks });
const jest = { fn: mock, mock: mockModule, spyOn: t.spyOn, restoreAllMocks, clearAllMocks, resetAllMocks, setSystemTime, now: t.now };
Object.assign(jest, { setTimeout: t.setTimeout }, timers().functionsFor("jest"));
const vi = { fn: mock, mock: mockModule, spyOn: t.spyOn, restoreAllMocks, resetAllMocks, clearAllMocks, setSystemTime };
t.putViUtilities(Object.assign(vi, timers().functionsFor("vi")));
Object.assign(vi, { waitFor: waiter("waitFor"), waitUntil: waiter("waitUntil") });
t.putModuleMockFunctions(jest, vi);
t.putMockFunctionUtilities(jest, vi);
t.onTimeSet(timers().setSystemTime);

const { test, xtest, describe, xdescribe, beforeEach, beforeAll, afterAll, afterEach, onTestFinished, setDefaultTimeout, expect, expectTypeOf, spyOn } = t;
const [aroundEach, aroundAll] = ["aroundEach", "aroundAll"].map(errors.unsupported);
exports.module = { test, it: test, xtest, xit: xtest, describe, xdescribe, beforeEach, beforeAll, afterAll, afterEach, aroundEach, aroundAll, onTestFinished };
Object.assign(exports.module, { setDefaultTimeout, expect, expectTypeOf, setSystemTime, mock, jest, spyOn, vi });
const ofVitest = { ...vi, useFakeTimers: timers().functionsFor("vitest").useFakeTimers };
exports.vitest = { ...exports.module, suite: describe, vi: ofVitest, vitest: ofVitest, assertType() {}, inject() {} };
exports.forgetModule = binding.forgetModule;
exports.poll = (f, check, interval, timeout, isWanted) => waitFor("poll", async () => check(await f()), +interval, +timeout, isWanted);
exports.offer = (event, thrown, more) => process.emit(event, thrown, more);
exports.endFile = () => timers().endFile();
