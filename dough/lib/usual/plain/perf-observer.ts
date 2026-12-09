"use dough";
const TYPES = Object.freeze(["dns", "function", "http", "http2", "mark", "measure", "net", "quic", "resource"]), errors = require("internal/errors"), observers = new Map();

export class PerformanceObserverEntryList {
  #all;

  constructor(all) {
    this.#all = all.sort((a, b) => a.startTime - b.startTime);
  }

  getEntries() {
    return [...this.#all];
  }

  getEntriesByType(type) {
    return this.#all.filter(it => it.entryType === type);
  }

  getEntriesByName(name, type) {
    return this.#all.filter(it => it.name === name && (type === undefined || it.entryType === type));
  }
}

function hand(observer, entries) {
  const it = observers.get(observer), wasEmpty = it.held.length === 0;
  it.held.push(...entries);
  if (wasEmpty && entries.length > 0) $$asTask(() => it.held.length > 0 && it.tell(new PerformanceObserverEntryList(it.held.splice(0)), observer));
}

function note(entry) {
  for (const [observer, { types }] of observers) if (types.has(entry.entryType)) hand(observer, [entry]);
}

$$observeEntries(note);

export class PerformanceObserver {
  static supportedEntryTypes = TYPES;
  #tell;

  constructor(tell) {
    if (typeof tell !== "function") throw $$coded("TypeError", "ERR_INVALID_ARG_TYPE", "Argument 1 ('callback') to the PerformanceObserver constructor must be a function");
    this.#tell = tell;
  }

  observe({ entryTypes, type, buffered } = {}) {
    if (entryTypes === undefined && type === undefined) throw new TypeError("no type or entryTypes were provided");
    const all = entryTypes ?? [...(observers.get(this)?.types ?? []), type];
    $$check((entryTypes === undefined || type === undefined) && all.every(it => ["function", "mark", "measure"].includes(it) || !TYPES.includes(it)));
    observers.set(this, { held: [], ...observers.get(this), types: new Set(all), tell: this.#tell });
    if (buffered && type !== undefined) hand(this, performance.getEntriesByType(type));
  }

  takeRecords() {
    return observers.get(this)?.held.splice(0) ?? [];
  }

  disconnect() {
    this.takeRecords();
    observers.delete(this);
  }
}

export function timerify(f, options = {}) {
  errors.expectFunction(f, "fn");
  errors.expectObject(options, "options");
  const done = (startTime, detail) => {
    const duration = performance.now() - startTime, about = { name: f.name, entryType: "function", startTime, duration, detail };
    options.histogram?.record(Math.ceil(duration * 1e6));
    note(Object.defineProperty({ ...about, ...detail }, "toJSON", { value: () => ({ ...about }) }));
  };
  function timerified(...args) {
    const start = performance.now(), result = new.target ? new f(...args) : f.apply(this, args);
    if (!new.target && typeof result?.finally === "function") return result.finally(() => done(start, args));
    done(start, args);
    return result;
  }
  return Object.defineProperties(timerified, { length: { value: f.length, enumerable: true }, name: { value: "timerified " + f.name, enumerable: true } });
}

export function eventLoopUtilization() {
  return performance.eventLoopUtilization();
}
