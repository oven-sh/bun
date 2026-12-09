"use strict";
// User Timing and the Performance Timeline
const errors = require("internal/errors");
const { EventTarget, handlerProperty } = binding.events();
const now = binding.performanceNow;
let origin;
const permit = Symbol();
const TYPES = ["mark", "measure", "resource"];
const custom = Symbol.for("nodejs.util.inspect.custom");

function allow(key) {
  if (key !== permit) throw errors.ERR_ILLEGAL_CONSTRUCTOR();
}

function need(count, given) {
  if (given < count) throw errors.ERR_MISSING_ARGS.plain();
}

function dictionary(v) {
  if (v != null && Object(v) !== v) throw new TypeError("Type error");
  return v ?? { __proto__: null };
}

function finite(v) {
  if (!Number.isFinite((v = +v))) throw new TypeError("The provided value is non-finite");
  return v;
}

function notNegative(time) {
  if (time < 0) throw new TypeError("Type error");
  return time;
}

function nameOfEntry(v) {
  if (typeof v === "symbol") throw new TypeError("Cannot convert a Symbol value to a string");
  return `${v}`;
}

const copyOf = detail => (detail == null ? null : structuredClone(detail));
let partsOf;

class PerformanceEntry {
  #parts;

  static {
    partsOf = entry => entry.#parts;
  }

  constructor(key = undefined, parts = undefined) {
    allow(key);
    this.#parts = parts;
  }

  get name() {
    return this.#parts.name;
  }

  get entryType() {
    return this.#parts.entryType;
  }

  get startTime() {
    return this.#parts.startTime;
  }

  get duration() {
    return this.#parts.duration;
  }

  toJSON() {
    const { name, entryType, startTime, duration } = this.#parts;
    return { name, entryType, startTime, duration };
  }

  [custom](depth, options) {
    if (+depth < 0 || Object(this) !== this || this.constructor?.prototype === this) return this;
    if (typeof this.toJSON !== "function") throw new TypeError("this.toJSON is not a function");
    const further = { ...options, depth: options?.depth == null ? null : options.depth - 1 };
    return `${this.constructor.name} ${require("internal/bun/util/inspect").inspect(this.toJSON(), further)}`;
  }
}

class PerformanceMark extends PerformanceEntry {
  constructor(name, options = undefined) {
    need(1, arguments.length);
    name = `${name}`;
    let detail, startTime;
    if (options !== undefined) ({ detail, startTime } = dictionary(options));
    const time = startTime === undefined ? now() : notNegative(finite(startTime));
    super(permit, { name, entryType: "mark", startTime: time, duration: 0, detail: copyOf(detail) });
  }

  get detail() {
    return partsOf(this).detail;
  }

  toJSON() {
    return { ...partsOf(this) };
  }
}

class PerformanceMeasure extends PerformanceEntry {
  constructor(key = undefined, parts = undefined) {
    super(key, parts);
  }

  get detail() {
    return partsOf(this).detail;
  }

  toJSON() {
    return { ...partsOf(this) };
  }
}

/** Nothing is ever measured for it. */
function withZeros(c, names) {
  for (const name of names.split(" ")) Object.defineProperty(c.prototype, name, { __proto__: null, ...Object.getOwnPropertyDescriptor({ get [name]() { return 0; } }, name) });
  c.prototype.toJSON = { toJSON: () => Object.fromEntries(names.split(" ").map(name => [name, 0])) }.toJSON;
}

class PerformanceResourceTiming extends PerformanceEntry {
  constructor() {
    super();
  }
}

class PerformanceServerTiming {
  constructor() {
    allow();
  }
}

class PerformanceTiming {
  constructor(key = undefined) {
    allow(key);
  }
}

const OF_FETCHING = "redirectStart redirectEnd fetchStart domainLookupStart domainLookupEnd connectStart connectEnd secureConnectionStart requestStart responseStart responseEnd";
withZeros(PerformanceResourceTiming, `initiatorType nextHopProtocol workerStart ${OF_FETCHING} transferSize encodedBodySize decodedBodySize serverTiming`);
withZeros(PerformanceServerTiming, "name duration description");
withZeros(
  PerformanceTiming,
  `navigationStart unloadEventStart unloadEventEnd ${OF_FETCHING} domLoading domInteractive domContentLoadedEventStart ` +
    "domContentLoadedEventEnd domComplete loadEventStart loadEventEnd",
);

const inOrder = entries => entries.length < 2 ? entries : entries.toSorted((a, b) => partsOf(a).startTime - partsOf(b).startTime);
const ofType = (entries, type) => entries.filter(e => partsOf(e).entryType === type);

function named(entries, name, type) {
  name = `${name}`;
  entries = entries.filter(e => partsOf(e).name === name);
  return type === undefined ? entries : ofType(entries, `${type}`);
}

class PerformanceObserverEntryList {
  #all;

  constructor(key = undefined, all = undefined) {
    allow(key);
    this.#all = inOrder(all);
  }

  getEntries() {
    return this.#all.slice();
  }

  getEntriesByType(type) {
    need(1, arguments.length);
    return ofType(this.#all, `${type}`);
  }

  getEntriesByName(name, type = undefined) {
    need(1, arguments.length);
    return named(this.#all, name, type);
  }
}

/** By type and name */
const kept = { mark: new Map(), measure: new Map() };
const keptOf = type => ((type === "mark" || type === "measure") && kept[type].size > 0 ? [...kept[type].values()].flat() : []);
const bitOf = type => (1 << (TYPES.indexOf(type) + 1)) >> 1;
const observers = new Set();
let isDue = false;
let offer, deliver;

class PerformanceObserver {
  #callback;
  #deliver = binding.forOwner(all => Reflect.apply(this.#callback, this, [all, this]));
  #types = 0;
  #records = [];
  #isByType = false;
  #letBe;

  static {
    Object.defineProperty(this, "supportedEntryTypes", { __proto__: null, value: Object.freeze(TYPES.slice()), enumerable: true, configurable: true });
    offer = (o, entry) => (o.#types & bitOf(partsOf(entry).entryType)) !== 0 && o.#records.push(entry) > 0;
    deliver = o => {
      if (o.#records.length === 0) return;
      try {
        o.#deliver(new PerformanceObserverEntryList(permit, o.#records.splice(0)));
      } catch (e) {
        binding.reportThrown(binding.letFly(e));
      }
    };
  }

  constructor(callback) {
    need(1, arguments.length);
    if (typeof callback !== "function") {
      const message = "Argument 1 ('callback') to the PerformanceObserver constructor must be a function";
      throw binding.coded(new TypeError(message), "ERR_INVALID_ARG_TYPE");
    }
    this.#callback = callback;
  }

  observe(options = undefined) {
    const { buffered, entryTypes, type } = dictionary(options);
    if (entryTypes !== undefined && (Object(entryTypes) !== entryTypes || typeof entryTypes[Symbol.iterator] !== "function"))
      throw binding.coded(new TypeError("Value is not a sequence"), "ERR_INVALID_ARG_TYPE");
    const isByType = entryTypes === undefined;
    const given = isByType ? [] : Array.from(entryTypes, each => `${each}`);
    if (isByType && type === undefined) throw new TypeError("no type or entryTypes were provided");
    if (!isByType && type !== undefined) throw new TypeError("either entryTypes or type must be provided");
    if (observers.has(this) && isByType !== this.#isByType)
      throw new DOMException("observer type can't be changed once registered", "InvalidModificationError");
    const only = isByType ? `${type}` : undefined;
    const types = isByType ? bitOf(only) : given.reduce((all, each) => all | bitOf(each), 0);
    if (types === 0) return;
    this.#isByType = isByType;
    this.#types = isByType ? this.#types | types : types;
    if (!observers.has(this)) this.#letBe = binding.claim(() => observers.delete(this));
    observers.add(this);
    if (!isByType || !buffered) return;
    this.#records.push(...keptOf(only));
    deliver(this);
  }

  disconnect() {
    observers.delete(this);
    this.#letBe?.();
    this.#records = [];
    this.#types = 0;
  }

  takeRecords() {
    return this.#records.splice(0);
  }
}

function record(entry) {
  const { name, entryType } = partsOf(entry);
  const byName = entryType === "mark" ? kept.mark : kept.measure;
  const same = byName.get(name);
  if (same === undefined) byName.set(name, [entry]);
  else same.push(entry);
  if (observers.size === 0) return entry;
  let isWanted = false;
  for (const o of observers) isWanted = offer(o, entry) || isWanted;
  if (!isWanted || isDue) return entry;
  isDue = true;
  binding.asHost(binding.soon, () => {
    isDue = false;
    [...observers].forEach(deliver);
  });
  return entry;
}

const markOrTime = v => (v === undefined ? v : typeof v === "number" ? finite(v) : `${v}`);

function timeOf(mark) {
  if (typeof mark === "number") return notNegative(mark);
  const found = kept.mark.get(mark);
  if (found === undefined) throw new SyntaxError(`No mark named '${mark}' exists`);
  return partsOf(found[found.length - 1]).startTime;
}

function forget(byName, name) {
  if (name === undefined) byName.clear();
  else byName.delete(nameOfEntry(name));
}

function measured(name, first, last, detail) {
  return record(new PerformanceMeasure(permit, { name, entryType: "measure", startTime: first, duration: last - first, detail }));
}

let timing;

class Performance extends EventTarget {
  /** They count as its memory. */
  #entries = kept;

  constructor(key = undefined) {
    allow(key);
    super();
    this.now = now;
  }

  get timeOrigin() {
    return binding.faked?.timeOrigin ?? (origin ??= binding.timeOrigin());
  }

  get timing() {
    return (timing ??= new PerformanceTiming(permit));
  }

  get onresourcetimingbufferfull() {}

  toJSON() {
    return { timeOrigin: this.timeOrigin, timing: this.timing };
  }

  getEntries() {
    return inOrder([...keptOf("mark"), ...keptOf("measure")]);
  }

  getEntriesByType(type) {
    if (arguments.length === 0) throw errors.ERR_MISSING_ARGS('"type" argument');
    return inOrder(keptOf(`${type}`));
  }

  getEntriesByName(name, type = undefined) {
    if (arguments.length === 0) throw errors.ERR_MISSING_ARGS('"name" argument');
    name = `${name}`;
    return inOrder(named([...(kept.mark.get(name) ?? []), ...(kept.measure.get(name) ?? [])], name, type));
  }

  clearResourceTimings() {}

  setResourceTimingBufferSize(maxSize) {
    need(1, arguments.length);
    +maxSize;
  }

  mark(name, options = undefined) {
    need(1, arguments.length);
    return record(new PerformanceMark(nameOfEntry(name), options));
  }

  clearMarks(name = undefined) {
    forget(kept.mark, name);
  }

  measure(name, from = undefined, to = undefined) {
    need(1, arguments.length);
    name = `${name}`;
    if ((from === undefined || typeof from === "string") && (to === undefined || typeof to === "string")) {
      const last = to === undefined ? now() : timeOf(to);
      return measured(name, from === undefined ? 0 : timeOf(from), last, null);
    }
    let { detail, duration, end, start } = from == null || Object(from) === from ? dictionary(from) : { __proto__: null, start: `${from}` };
    if (duration !== undefined) duration = finite(duration);
    [end, start] = [markOrTime(end), markOrTime(start)];
    if (Object(from) === from && (start !== undefined || end !== undefined)) {
      if (to !== undefined || ![start, end, duration].includes(undefined)) throw new TypeError("Type error");
    } else {
      [end, duration] = [to === undefined ? to : `${to}`, undefined];
    }
    const last = end !== undefined ? timeOf(end) : duration !== undefined ? timeOf(start) + timeOf(duration) : now();
    const first = start !== undefined ? timeOf(start) : duration !== undefined ? last - timeOf(duration) : 0;
    return measured(name, first, last, copyOf(detail));
  }

  clearMeasures(name = undefined) {
    forget(kept.measure, name);
  }

  markResourceTiming(timingInfo, requestedUrl, initiatorType, global, cacheMode, bodyInfo, responseStatus) {}
}

const all = {
  Performance,
  PerformanceEntry,
  PerformanceMark,
  PerformanceMeasure,
  PerformanceObserver,
  PerformanceObserverEntryList,
  PerformanceResourceTiming,
  PerformanceServerTiming,
  PerformanceTiming,
};
errors.webInterface(...Object.values(all));
for (const c of Object.values(all)) if (c !== PerformanceMark && c !== PerformanceObserver) errors.withoutNew(c, "Illegal constructor");
handlerProperty(Performance.prototype, "resourcetimingbufferfull");
for (const c of [PerformanceMark, PerformanceMeasure]) Object.defineProperty(c.prototype, "toJSON", { __proto__: null, enumerable: false });
Object.assign(exports, all, { performance: new Performance(permit) });
