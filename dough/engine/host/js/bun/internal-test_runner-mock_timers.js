// From Bun's src/js/internal/test_runner/mock_timers by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_VALUE, $ERR_INVALID_STATE, $makeAbortError } = require("internal/node-natives");
var {
  validateAbortSignal,
  validateNumber,
  validateString,
  validateArray,
  validateUint32
} = require("internal/bun/validators"), { addAbortListener } = require("internal/bun/abort_listener"), nodeTimers = require("timers"), nodeTimersPromises = require("timers/promises"), EventEmitter = require("events"), DatePrototypeGetTime = Date.prototype.getTime, FunctionPrototypeToString = Function.prototype.toString;
class PriorityQueue {
  #compare = (a, b) => a - b;
  #heap = [void 0, void 0];
  #setPosition;
  #size = 0;
  constructor(comparator, setPosition) {
    if (comparator !== void 0)
      this.#compare = comparator;
    if (setPosition !== void 0)
      this.#setPosition = setPosition;
  }
  insert(value) {
    let heap = this.#heap, pos = ++this.#size;
    heap[pos] = value, this.percolateUp(pos);
  }
  peek() {
    return this.#heap[1];
  }
  peekBottom() {
    return this.#heap[this.#size];
  }
  percolateDown(pos) {
    let compare = this.#compare, setPosition = this.#setPosition, hasSetPosition = setPosition !== void 0, heap = this.#heap, size = this.#size, hsize = size >> 1, item = heap[pos];
    while (pos <= hsize) {
      let child = pos << 1, nextChild = child + 1, childItem = heap[child];
      if (nextChild <= size && compare(heap[nextChild], childItem) < 0)
        child = nextChild, childItem = heap[nextChild];
      if (compare(item, childItem) <= 0)
        break;
      if (hasSetPosition)
        setPosition(childItem, pos);
      heap[pos] = childItem, pos = child;
    }
    if (heap[pos] = item, hasSetPosition)
      setPosition(item, pos);
  }
  percolateUp(pos) {
    let heap = this.#heap, compare = this.#compare, setPosition = this.#setPosition, hasSetPosition = setPosition !== void 0, item = heap[pos];
    while (pos > 1) {
      let parent = pos >> 1, parentItem = heap[parent];
      if (compare(parentItem, item) <= 0)
        break;
      if (heap[pos] = parentItem, hasSetPosition)
        setPosition(parentItem, pos);
      pos = parent;
    }
    if (heap[pos] = item, hasSetPosition)
      setPosition(item, pos);
  }
  removeAt(pos) {
    let heap = this.#heap, size = this.#size;
    if (heap[pos] = heap[size], heap[size] = void 0, size = --this.#size, size > 0 && pos <= size)
      if (pos > 1 && this.#compare(heap[pos >> 1], heap[pos]) > 0)
        this.percolateUp(pos);
      else
        this.percolateDown(pos);
  }
  shift() {
    let value = this.#heap[1];
    if (value === void 0)
      return;
    return this.removeAt(1), value;
  }
}
function validateStringArray(value, name) {
  validateArray(value, name);
  for (let i = 0;i < value.length; i++)
    validateString(value[i], `${name}[${i}]`);
}
var kMock, kInitialEpoch = 0;
function compareTimersLists(a, b) {
  return a.runAt - b.runAt || a.id - b.id;
}
function setPosition(node, pos) {
  node.priorityQueuePosition = pos;
}
function abortIt(signal) {
  return $makeAbortError(void 0, { cause: signal.reason });
}
var SUPPORTED_APIS = ["setTimeout", "setInterval", "setImmediate", "Date", "scheduler.wait", "AbortSignal.timeout"], TIMERS_DEFAULT_INTERVAL = {
  __proto__: null,
  setImmediate: -1
};

class Timeout {
  #clear;
  id;
  callback;
  runAt;
  interval;
  args;
  priorityQueuePosition;
  constructor(opts) {
    this.id = opts.id, this.callback = opts.callback, this.runAt = opts.runAt, this.interval = opts.interval, this.args = opts.args, this.#clear = opts.clear;
  }
  hasRef() {
    return !0;
  }
  ref() {
    return this;
  }
  unref() {
    return this;
  }
  refresh() {
    return this;
  }
  close() {
    return this.#clear(this), this;
  }
  [Symbol.dispose]() {
    this.#clear(this);
  }
}

class MockTimers {
  #realSetTimeout;
  #realClearTimeout;
  #realSetInterval;
  #realClearInterval;
  #realSetImmediate;
  #realClearImmediate;
  #realPromisifiedSetTimeout;
  #realPromisifiedSetInterval;
  #realTimersPromisifiedSchedulerWait;
  #realTimersSetTimeout;
  #realTimersClearTimeout;
  #realTimersSetInterval;
  #realTimersClearInterval;
  #realTimersSetImmediate;
  #realTimersClearImmediate;
  #realPromisifiedSetImmediate;
  #nativeDateDescriptor;
  #realAbortSignalTimeout;
  #timersInContext = [];
  #isEnabled = !1;
  #currentTimer = 1;
  #now = kInitialEpoch;
  #executionQueue = new PriorityQueue(compareTimersLists, setPosition);
  #setTimeout = this.#createTimer.bind(this, !1);
  #clearTimeout = this.#clearTimer.bind(this);
  #setInterval = this.#createTimer.bind(this, !0);
  #clearInterval = this.#clearTimer.bind(this);
  #clearImmediate = this.#clearTimer.bind(this);
  #restoreSetImmediate() {
    Object.defineProperty(globalThis, "setImmediate", this.#realSetImmediate), Object.defineProperty(globalThis, "clearImmediate", this.#realClearImmediate), Object.defineProperty(nodeTimers, "setImmediate", this.#realTimersSetImmediate), Object.defineProperty(nodeTimers, "clearImmediate", this.#realTimersClearImmediate), Object.defineProperty(nodeTimersPromises, "setImmediate", this.#realPromisifiedSetImmediate);
  }
  #restoreOriginalSetInterval() {
    Object.defineProperty(globalThis, "setInterval", this.#realSetInterval), Object.defineProperty(globalThis, "clearInterval", this.#realClearInterval), Object.defineProperty(nodeTimers, "setInterval", this.#realTimersSetInterval), Object.defineProperty(nodeTimers, "clearInterval", this.#realTimersClearInterval), Object.defineProperty(nodeTimersPromises, "setInterval", this.#realPromisifiedSetInterval);
  }
  #restoreOriginalSchedulerWait() {
    nodeTimersPromises.scheduler.wait = this.#realTimersPromisifiedSchedulerWait.bind(this);
  }
  #restoreOriginalSetTimeout() {
    Object.defineProperty(globalThis, "setTimeout", this.#realSetTimeout), Object.defineProperty(globalThis, "clearTimeout", this.#realClearTimeout), Object.defineProperty(nodeTimers, "setTimeout", this.#realTimersSetTimeout), Object.defineProperty(nodeTimers, "clearTimeout", this.#realTimersClearTimeout), Object.defineProperty(nodeTimersPromises, "setTimeout", this.#realPromisifiedSetTimeout);
  }
  #storeOriginalSetImmediate() {
    this.#realSetImmediate = Object.getOwnPropertyDescriptor(globalThis, "setImmediate"), this.#realClearImmediate = Object.getOwnPropertyDescriptor(globalThis, "clearImmediate"), this.#realTimersSetImmediate = Object.getOwnPropertyDescriptor(nodeTimers, "setImmediate"), this.#realTimersClearImmediate = Object.getOwnPropertyDescriptor(nodeTimers, "clearImmediate"), this.#realPromisifiedSetImmediate = Object.getOwnPropertyDescriptor(nodeTimersPromises, "setImmediate");
  }
  #storeOriginalSetInterval() {
    this.#realSetInterval = Object.getOwnPropertyDescriptor(globalThis, "setInterval"), this.#realClearInterval = Object.getOwnPropertyDescriptor(globalThis, "clearInterval"), this.#realTimersSetInterval = Object.getOwnPropertyDescriptor(nodeTimers, "setInterval"), this.#realTimersClearInterval = Object.getOwnPropertyDescriptor(nodeTimers, "clearInterval"), this.#realPromisifiedSetInterval = Object.getOwnPropertyDescriptor(nodeTimersPromises, "setInterval");
  }
  #storeOriginalSchedulerWait() {
    this.#realTimersPromisifiedSchedulerWait = nodeTimersPromises.scheduler.wait.bind(this);
  }
  #storeOriginalSetTimeout() {
    this.#realSetTimeout = Object.getOwnPropertyDescriptor(globalThis, "setTimeout"), this.#realClearTimeout = Object.getOwnPropertyDescriptor(globalThis, "clearTimeout"), this.#realTimersSetTimeout = Object.getOwnPropertyDescriptor(nodeTimers, "setTimeout"), this.#realTimersClearTimeout = Object.getOwnPropertyDescriptor(nodeTimers, "clearTimeout"), this.#realPromisifiedSetTimeout = Object.getOwnPropertyDescriptor(nodeTimersPromises, "setTimeout");
  }
  #storeOriginalAbortSignalTimeout() {
    this.#realAbortSignalTimeout = Object.getOwnPropertyDescriptor(AbortSignal, "timeout");
  }
  #restoreOriginalAbortSignalTimeout() {
    Object.defineProperty(AbortSignal, "timeout", this.#realAbortSignalTimeout);
  }
  #createTimer(isInterval, callback, delay, ...args) {
    if (delay > 2147483647)
      delay = 1;
    let opts = {
      __proto__: null,
      id: this.#currentTimer++,
      callback,
      runAt: this.#now + delay,
      interval: isInterval ? delay : void 0,
      args,
      clear: this.#clearTimeout
    }, timer = new Timeout(opts);
    return this.#executionQueue.insert(timer), timer;
  }
  #clearTimer(timer) {
    if (timer?.priorityQueuePosition !== void 0)
      this.#executionQueue.removeAt(timer.priorityQueuePosition), timer.priorityQueuePosition = void 0, timer.interval = void 0;
  }
  #createDate() {
    kMock ??= Symbol("MockTimers");
    let NativeDateConstructor = this.#nativeDateDescriptor.value;
    if (NativeDateConstructor.isMock)
      throw $ERR_INVALID_STATE("Date is already being mocked!");
    function MockDate(year, month, date, hours, minutes, seconds, ms) {
      let mockTimersSource = MockDate[kMock], nativeDate = mockTimersSource.#nativeDateDescriptor.value;
      if (!new.target)
        return new nativeDate(mockTimersSource.#now).toString();
      switch (arguments.length) {
        case 0:
          return new nativeDate(MockDate[kMock].#now);
        case 1:
          return new nativeDate(year);
        case 2:
          return new nativeDate(year, month);
        case 3:
          return new nativeDate(year, month, date);
        case 4:
          return new nativeDate(year, month, date, hours);
        case 5:
          return new nativeDate(year, month, date, hours, minutes);
        case 6:
          return new nativeDate(year, month, date, hours, minutes, seconds);
        default:
          return new nativeDate(year, month, date, hours, minutes, seconds, ms);
      }
    }
    let { prototype, ...dateProps } = Object.getOwnPropertyDescriptors(NativeDateConstructor);
    return Object.defineProperties(MockDate, dateProps), MockDate.now = function now() {
      return MockDate[kMock].#now;
    }, MockDate.toString = function toString() {
      return FunctionPrototypeToString.call(MockDate[kMock].#nativeDateDescriptor.value);
    }, Object.defineProperties(MockDate, {
      __proto__: null,
      [kMock]: {
        __proto__: null,
        enumerable: !1,
        configurable: !1,
        writable: !1,
        value: this
      },
      isMock: {
        __proto__: null,
        enumerable: !0,
        configurable: !1,
        writable: !1,
        value: !0
      }
    }), MockDate.prototype = NativeDateConstructor.prototype, MockDate.parse = NativeDateConstructor.parse, MockDate.UTC = NativeDateConstructor.UTC, MockDate.prototype.toUTCString = NativeDateConstructor.prototype.toUTCString, MockDate;
  }
  async* #setIntervalPromisified(interval, result, options) {
    let emitter = new EventEmitter, abortListener;
    if (options?.signal) {
      if (validateAbortSignal(options.signal, "options.signal"), options.signal.aborted)
        throw abortIt(options.signal);
      abortListener = addAbortListener(options.signal, () => {
        emitter.emit("error", abortIt(options.signal));
      });
    }
    let eventIt = EventEmitter.on(emitter, "data"), timer = this.#createTimer(!0, () => emitter.emit("data"), interval, options);
    try {
      for await (let event of eventIt)
        yield result;
    } finally {
      abortListener?.[Symbol.dispose](), this.#clearInterval(timer);
    }
  }
  #setImmediate(callback, ...args) {
    return this.#createTimer(!1, callback, TIMERS_DEFAULT_INTERVAL.setImmediate, ...args);
  }
  async#promisifyTimer({
    timerFn,
    clearFn,
    ms,
    result,
    options
  }) {
    let { promise, resolve, reject } = Promise.withResolvers(), abortListener;
    if (options?.signal) {
      if (validateAbortSignal(options.signal, "options.signal"), options.signal.aborted)
        throw abortIt(options.signal);
      abortListener = addAbortListener(options.signal, () => {
        reject(abortIt(options.signal));
      });
    }
    let timer = timerFn(resolve, ms);
    try {
      return await promise, result;
    } finally {
      abortListener?.[Symbol.dispose](), clearFn(timer);
    }
  }
  #setImmediatePromisified(result, options) {
    return this.#promisifyTimer({
      __proto__: null,
      timerFn: this.#setImmediate.bind(this),
      clearFn: this.#clearImmediate.bind(this),
      ms: TIMERS_DEFAULT_INTERVAL.setImmediate,
      result,
      options
    });
  }
  #setTimeoutPromisified(ms, result, options) {
    return this.#promisifyTimer({
      __proto__: null,
      timerFn: this.#setTimeout.bind(this),
      clearFn: this.#clearTimeout.bind(this),
      ms,
      result,
      options
    });
  }
  #assertTimersAreEnabled() {
    if (!this.#isEnabled)
      throw $ERR_INVALID_STATE("You should enable MockTimers first by calling the .enable function");
  }
  #assertTimeArg(time) {
    if (time < 0)
      throw $ERR_INVALID_ARG_VALUE("time", "positive integer", `${time}`);
  }
  #isValidDateWithGetTime(maybeDate) {
    try {
      return DatePrototypeGetTime.call(maybeDate), !0;
    } catch {
      return !1;
    }
  }
  #toggleEnableTimers(activate) {
    let options = {
      __proto__: null,
      toFake: {
        __proto__: null,
        "scheduler.wait": () => {
          this.#storeOriginalSchedulerWait(), nodeTimersPromises.scheduler.wait = (delay, options) => this.#setTimeoutPromisified(delay, void 0, options);
        },
        setTimeout: () => {
          this.#storeOriginalSetTimeout(), globalThis.setTimeout = this.#setTimeout, globalThis.clearTimeout = this.#clearTimeout, nodeTimers.setTimeout = this.#setTimeout, nodeTimers.clearTimeout = this.#clearTimeout, nodeTimersPromises.setTimeout = this.#setTimeoutPromisified.bind(this);
        },
        setInterval: () => {
          this.#storeOriginalSetInterval(), globalThis.setInterval = this.#setInterval, globalThis.clearInterval = this.#clearInterval, nodeTimers.setInterval = this.#setInterval, nodeTimers.clearInterval = this.#clearInterval, nodeTimersPromises.setInterval = this.#setIntervalPromisified.bind(this);
        },
        setImmediate: () => {
          this.#storeOriginalSetImmediate(), globalThis.setImmediate = this.#setImmediate.bind(this), globalThis.clearImmediate = this.#clearImmediate, nodeTimers.setImmediate = this.#setImmediate.bind(this), nodeTimers.clearImmediate = this.#clearImmediate, nodeTimersPromises.setImmediate = this.#setImmediatePromisified.bind(this);
        },
        Date: () => {
          this.#nativeDateDescriptor = Object.getOwnPropertyDescriptor(globalThis, "Date"), globalThis.Date = this.#createDate();
        },
        "AbortSignal.timeout": () => {
          this.#storeOriginalAbortSignalTimeout();
          let mock = this;
          Object.defineProperty(AbortSignal, "timeout", {
            __proto__: null,
            configurable: !0,
            writable: !0,
            value: function value(delay) {
              validateUint32(delay, "delay", !1);
              let controller = new AbortController;
              return mock.#setTimeout(() => {
                controller.abort();
              }, delay), controller.signal;
            }
          });
        }
      },
      toReal: {
        __proto__: null,
        "scheduler.wait": () => {
          this.#restoreOriginalSchedulerWait();
        },
        setTimeout: () => {
          this.#restoreOriginalSetTimeout();
        },
        setInterval: () => {
          this.#restoreOriginalSetInterval();
        },
        setImmediate: () => {
          this.#restoreSetImmediate();
        },
        Date: () => {
          Object.defineProperty(globalThis, "Date", this.#nativeDateDescriptor);
        },
        "AbortSignal.timeout": () => {
          this.#restoreOriginalAbortSignalTimeout();
        }
      }
    }, target = activate ? options.toFake : options.toReal;
    for (let timer of this.#timersInContext)
      target[timer]();
    this.#isEnabled = activate;
  }
  tick(time = 1) {
    this.#assertTimersAreEnabled(), this.#assertTimeArg(time), this.#now += time;
    let timer = this.#executionQueue.peek();
    while (timer) {
      if (timer.runAt > this.#now)
        break;
      if (timer.callback.apply(void 0, timer.args), this.#executionQueue.peek()?.id === timer.id)
        this.#executionQueue.shift(), timer.priorityQueuePosition = void 0;
      let { interval } = timer;
      if (interval !== void 0)
        timer.runAt += interval, this.#executionQueue.insert(timer);
      timer = this.#executionQueue.peek();
    }
  }
  enable(options = {
    __proto__: null,
    apis: SUPPORTED_APIS,
    now: 0
  }) {
    let internalOptions = { __proto__: null, ...options };
    if (this.#isEnabled)
      throw $ERR_INVALID_STATE("MockTimers is already enabled!");
    let { now } = internalOptions;
    if (Number.isNaN(now))
      throw $ERR_INVALID_ARG_VALUE("now", now, `epoch must be a positive integer received ${now}`);
    internalOptions.now ||= 0, internalOptions.apis ||= SUPPORTED_APIS, validateStringArray(internalOptions.apis, "options.apis");
    for (let timer of internalOptions.apis)
      if (!SUPPORTED_APIS.includes(timer))
        throw $ERR_INVALID_ARG_VALUE("options.apis", timer, `option ${timer} is not supported`);
    this.#timersInContext = internalOptions.apis;
    let initialTime = internalOptions.now;
    if (this.#isValidDateWithGetTime(initialTime))
      this.#now = DatePrototypeGetTime.call(initialTime);
    else if (validateNumber(initialTime, "initialTime") === void 0)
      this.#assertTimeArg(initialTime), this.#now = initialTime;
    this.#toggleEnableTimers(!0);
  }
  setTime(time = kInitialEpoch) {
    validateNumber(time, "time"), this.#assertTimeArg(time), this.#assertTimersAreEnabled(), this.#now = time;
  }
  [Symbol.dispose]() {
    this.reset();
  }
  reset() {
    if (!this.#isEnabled)
      return;
    this.#toggleEnableTimers(!1), this.#timersInContext = [], this.#now = kInitialEpoch;
    let timer = this.#executionQueue.peek();
    while (timer)
      this.#executionQueue.shift(), timer = this.#executionQueue.peek();
  }
  runAll() {
    this.#assertTimersAreEnabled();
    let longestTimer = this.#executionQueue.peekBottom();
    if (!longestTimer)
      return;
    this.tick(longestTimer.runAt - this.#now);
  }
}
var in_default = { MockTimers };
module.exports = in_default;

// From src/js/internal/test_runner/mock_timers.ts:
// Port of Node.js lib/internal/test_runner/mock/mock_timers.js (v26.3.0)
// and its dependency lib/internal/priority_queue.js.
// API reference: https://nodejs.org/api/test.html#class-mocktimers
//
// As of the fake-timers implementation for Sinon
// ref https://github.com/sinonjs/fake-timers/blob/a4c757f80840829e45e0852ea1b17d87a998388e/src/fake-timers-src.js#L456
// This covers the Date constructor called as a function ref.
// ECMA-262 Edition 5.1 section 15.9.2.
// and ECMA-262 Edition 14 Section 21.4.2.1
// replaces 'this instanceof MockDate' with a more reliable check
// from ECMA-262 Edition 14 Section 13.3.12.1 NewTarget
//
// Validation inspired on https://github.com/inspect-js/is-date-object/blob/main/index.js#L3-L11
