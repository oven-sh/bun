// Instances of native classes in a startup snapshot: what one is made from, and how.
// `describe` runs after the builder, so it calls what was read before. `create` runs before the changes of the builder
// are applied, and an object that it is given has no properties yet. `finish` runs last.
type Description = [kind: string, create: unknown[], finish?: unknown[]];

const { getOwnPropertyDescriptor, getOwnPropertyNames, getPrototypeOf } = Object;
const { stringify, parse, isRawJSON, rawJSON } = JSON as any;
const global = globalThis as any;

function createReader(prototype: object, ...names: PropertyKey[]) {
  const functions = names.map(name => {
    let descriptor, holder;
    for (holder = prototype; !(descriptor = getOwnPropertyDescriptor(holder, name));) holder = getPrototypeOf(holder);
    return descriptor.get ?? descriptor.value;
  });
  return (object: unknown) => {
    const values: any[] = [];
    for (let i = 0; i < functions.length; i++) $arrayPush(values, functions[i].$call(object));
    return values;
  };
}

function classNamesWithMethod(namespace: object | undefined, method: string) {
  return (namespace ? getOwnPropertyNames(namespace) : []).filter(
    name => typeof namespace![name]?.prototype?.[method] === "function" && $isCallable(namespace![name]),
  );
}

const globalChannel = $bindgen("dns_internals.bind.ts", "globalChannel");
const firstTimerId = $bindgen("Timer.bind.ts", "firstTimerId");
const markAsFired = $bindgen("Timer.bind.ts", "markAsFired");
const replaceNextTimerId = $bindgen("Timer.bind.ts", "replaceNextTimerId");
const timerDelay = $bindgen("Timer.bind.ts", "timerDelay");
const timerRepeats = $bindgen("Timer.bind.ts", "timerRepeats");
const timerWasCleared = $bindgen("Timer.bind.ts", "timerWasCleared");
const createUnbufferedMeasure = $bindgen("Performance.bind.ts", "createUnbufferedMeasure");
let observe: Function;
let restoredTimerIds: Set<number> | undefined;
const eventFields = ["type", "bubbles", "cancelable", "composed", "defaultPrevented"];
const durationFields = [
  "years",
  "months",
  "weeks",
  "days",
  "hours",
  "minutes",
  "seconds",
  "milliseconds",
  "microseconds",
  "nanoseconds",
];
const moduleFields = ["id", "filename", "path", "paths", "loaded", "children", "parent", "_compile"];
const deserializeDetail = (bytes: string) => require("node:v8").deserialize(Buffer.from(bytes, "latin1"));

let describers: Record<string, (object: any, inner: any[]) => Description | undefined>;
// What an object hands out and keeps, like the signal of an AbortController.
const parts = new Map<object, Description>();

function describeWithPart(kind: string, object: object, name: string, part: object, create: unknown[]) {
  parts.$set(part, ["part", [object, name]]);
  return [kind, create, [part]] as Description;
}

// Copies a chain of the `Frame`s of node:async_hooks without the stores that disable() hides.
function withoutDisabledStores(frame, masked = frame?.masked) {
  if (!frame || !masked) return frame;
  const prev = withoutDisabledStores(frame.prev, masked);
  for (let i = 0; i < masked.length; i++) if (masked[i] === frame.storage) return prev;
  return { __proto__: null, storage: frame.storage, value: frame.value, prev, masked: undefined };
}

function prepare() {
  const createDescriber = (kind: string, prototype: object, ...names: string[]) => {
    const read = createReader(prototype, ...names);
    return (object: unknown) => [kind, read(object)] as Description;
  };
  const { StringDecoder } = require("node:string_decoder");
  const { MIMEType } = require("node:util");
  const timeout = setTimeout(() => {});
  const immediate = setImmediate(() => {});
  clearTimeout(timeout);
  clearImmediate(immediate);

  const readURL = createReader(URL.prototype, "href", "searchParams");
  const readMIME = createReader(MIMEType.prototype, "toString", "params");
  const readController = createReader(AbortController.prototype, "signal");
  const readSignal = createReader(AbortSignal.prototype, "aborted", "reason");
  const readDecoder = createReader(StringDecoder.prototype, "encoding", "lastChar", "lastNeed", "lastTotal");
  const readTimeout = createReader(
    getPrototypeOf(timeout),
    Symbol.toPrimitive,
    "_destroyed",
    "_onTimeout",
    "_idleTimeout",
    "_repeat",
    "hasRef",
  );
  const readImmediate = createReader(getPrototypeOf(immediate), "_destroyed");
  const readTextDecoder = createReader(TextDecoder.prototype, "encoding", "fatal", "ignoreBOM");
  const { decode } = TextDecoder.prototype;
  const byteOrderMarks = {
    __proto__: null,
    "utf-8": new Uint8Array([0xef, 0xbb, 0xbf]),
    "utf-16le": new Uint8Array([0xff, 0xfe]),
    "utf-16be": new Uint8Array([0xfe, 0xff]),
  };
  const readModule = createReader(new (require("node:module"))(""), ...moduleFields);
  const readEntry = createReader(PerformanceEntry.prototype, "name", "startTime", "duration");
  const readDetail = {
    PerformanceMark: createReader(PerformanceMark.prototype, "detail"),
    PerformanceMeasure: createReader(PerformanceMeasure.prototype, "detail"),
  };
  const { getEntriesByName } = performance;
  const { includes } = Array.prototype;
  const { serialize } = require("node:v8");
  const { latin1Slice } = Buffer.prototype as any;
  function describeEntry(kind: keyof typeof readDetail, entry: object): Description {
    const create = readEntry(entry);
    $arrayPush(create, latin1Slice.$call(serialize(readDetail[kind](entry)[0])));
    $arrayPush(create, includes.$call(getEntriesByName.$call(performance, create[0]), entry));
    return [kind, create];
  }
  const readHeaders = createReader(Headers.prototype, "entries");
  function createTextDescriber(namespace: string, name: string, method: string) {
    const read = createReader(global[namespace][name].prototype, method);
    return (object: unknown) => [namespace, [name, stringify(read(object)[0])]] as Description;
  }
  // toJSON() leaves out the units below seconds, the seconds of an offset, and the reference day or year.
  function createTemporalDescriber(name: string) {
    const { prototype } = global.Temporal[name];
    if (name === "Duration") return createDescriber(name, prototype, ...durationFields);
    if (name === "ZonedDateTime")
      return createDescriber(name, prototype, "epochNanoseconds", "timeZoneId", "calendarId");
    if (name !== "PlainYearMonth" && name !== "PlainMonthDay") return createTextDescriber("Temporal", name, "toJSON");
    const { toString } = prototype;
    return (object: unknown) =>
      ["partialDate", [name, toString.$call(object, { calendarName: "always" })]] as Description;
  }
  const brandedClasses = [
    ...classNamesWithMethod(Intl, "resolvedOptions").map(name => createTextDescriber("Intl", name, "resolvedOptions")),
    createTextDescriber("Intl", "Locale", "toString"),
    ...classNamesWithMethod(global.Temporal, "toJSON").map(createTemporalDescriber),
  ];

  describers = {
    __proto__: null!,
    URL(url) {
      const { 0: href, 1: searchParams } = readURL(url);
      return describeWithPart("URL", url, "searchParams", searchParams, [href]);
    },
    URLSearchParams: createDescriber("URLSearchParams", URLSearchParams.prototype, "toString"),
    MIMEType(type) {
      const { 0: text, 1: params } = readMIME(type);
      return describeWithPart("MIMEType", type, "params", params, [text]);
    },
    TextEncoder: () => ["TextEncoder", []],
    TextDecoder(decoder) {
      const options = readTextDecoder(decoder);
      // One that is in the middle of a stream answers something else than a new one.
      const mark = byteOrderMarks[options[0]];
      if (decode.$call(decoder, mark) === (mark && options[2] ? "\ufeff" : "")) return ["TextDecoder", options];
    },
    EventTarget: () => ["EventTarget", []],
    Event: createDescriber("Event", Event.prototype, ...eventFields),
    CustomEvent: createDescriber("Event", CustomEvent.prototype, ...eventFields, "detail"),
    DOMException: createDescriber("DOMException", DOMException.prototype, "message", "name"),
    AbortController(controller) {
      const { 0: signal } = readController(controller);
      return describeWithPart("AbortController", controller, "signal", signal, readSignal(signal));
    },
    AbortSignal(signal, { 0: sources }) {
      const { 0: aborted, 1: reason } = readSignal(signal);
      if (aborted) return ["AbortSignal", [reason]];
      if (sources) return ["AbortSignal.any", sources];
    },
    ChannelWrap: (_, { 0: isGlobal }) => (isGlobal ? ["globalChannel", []] : undefined),
    Module: module => ["Module", [], readModule(module)],
    PerformanceMark: mark => describeEntry("PerformanceMark", mark),
    PerformanceMeasure: measure => describeEntry("PerformanceMeasure", measure),
    Headers(headers) {
      const flatEntries: string[] = [];
      for (const { 0: name, 1: value } of readHeaders(headers)[0]) {
        $arrayPush(flatEntries, name);
        $arrayPush(flatEntries, value);
      }
      return ["Headers", flatEntries];
    },
    StringDecoder(decoder) {
      const { 0: encoding, 1: lastChar, 2: lastNeed, 3: lastTotal } = readDecoder(decoder);
      const description: Description = ["StringDecoder", [encoding]];
      for (let i = 0; lastNeed && i < lastTotal - lastNeed; i++) $arrayPush(description[1], lastChar[i]);
      return description;
    },
    Timeout(timer, contextAndArgs) {
      const { 0: id, 1: destroyed, 2: callback, 3: idleTimeout, 4: repeat, 5: hasRef } = readTimeout(timer);
      // What a timer holds may have been made from the timer. StartupSnapshotReader.cpp puts these back.
      const finish = [callback, idleTimeout, repeat, destroyed ? undefined : withoutDisabledStores(contextAndArgs[0])];
      for (let i = 1; i < contextAndArgs.length; i++) $arrayPush(finish, contextAndArgs[i]);
      const create = [id, destroyed, timerWasCleared(timer), timerDelay(timer), timerRepeats(timer), hasRef];
      return ["Timeout", create, finish];
    },
    Immediate: timer => (readImmediate(timer)[0] ? ["Immediate", []] : undefined),
    PerformanceObserver: (_, inner) => ["PerformanceObserver", [inner[0]], [inner[1], inner[2]]],
    Object(object) {
      if (isRawJSON(object)) return ["rawJSON", [object.rawJSON]];
      for (let i = 0; i < brandedClasses.length; i++) {
        try {
          return brandedClasses[i](object);
        } catch {}
      }
    },
  };
}

export default {
  prepare,
  globalChannel,
  describe(className: string, object: object, inner: unknown[]) {
    return parts.$get(object) ?? describers[className]?.(object, inner);
  },
  create: {
    __proto__: null,
    part: (object, name) => object[name],
    URL: href => new URL(href),
    URLSearchParams: text => new URLSearchParams(text),
    MIMEType: text => new (require("node:util").MIMEType)(text),
    TextEncoder: () => new TextEncoder(),
    TextDecoder: (encoding, fatal, ignoreBOM) => new TextDecoder(encoding, { fatal, ignoreBOM }),
    EventTarget: () => new EventTarget(),
    Event(type, bubbles, cancelable, composed, defaultPrevented, ...detail) {
      const event = detail.length
        ? new CustomEvent(type, { bubbles, cancelable, composed, detail: detail[0] })
        : new Event(type, { bubbles, cancelable, composed });
      if (defaultPrevented) event.preventDefault();
      return event;
    },
    DOMException: (message, name) => new DOMException(message, name),
    AbortController(aborted, reason) {
      const controller = new AbortController();
      if (aborted) controller.abort(reason);
      return controller;
    },
    AbortSignal: reason => AbortSignal.abort(reason),
    "AbortSignal.any": (...sources) => AbortSignal.any(sources),
    globalChannel,
    Module: () => new (require("node:module"))(""),
    PerformanceMark(name, startTime, _, detail, isBuffered) {
      const options = { startTime, detail: deserializeDetail(detail) };
      return isBuffered ? performance.mark(name, options) : new PerformanceMark(name, options);
    },
    PerformanceMeasure(name, start, duration, detail, isBuffered) {
      if (!isBuffered) return createUnbufferedMeasure(name, +start, +start + +duration, deserializeDetail(detail));
      // measure() takes no negative number, but works out one from the other two.
      const times =
        duration < 0
          ? { start, end: start + duration }
          : start < 0
            ? { end: start + duration, duration }
            : { start, duration };
      return performance.measure(name, { ...times, detail: deserializeDetail(detail) });
    },
    Headers(...flatEntries) {
      const headers = new Headers();
      for (let i = 0; i < flatEntries.length; i += 2) headers.append(flatEntries[i], flatEntries[i + 1]);
      return headers;
    },
    StringDecoder(encoding, ...pending) {
      const decoder = new (require("node:string_decoder").StringDecoder)(encoding);
      // One write of three UTF-16 bytes would give up the lead surrogate.
      decoder.write(new Uint8Array(pending.length > 2 ? [pending[0], pending[1]] : pending));
      if (pending.length > 2) decoder.write(new Uint8Array([pending[2]]));
      return decoder;
    },
    Timeout(id, isDestroyed, isCleared, delay, repeats, hasRef) {
      // No two timers may have one id. Those of this process have the ids from `firstTimerId()` on.
      restoredTimerIds ??= new Set();
      if (typeof id !== "number" || id % 1 !== 0 || id < 1 || id >= firstTimerId() || restoredTimerIds.$has(id)) return;
      restoredTimerIds.$add(id);
      const nextId = replaceNextTimerId(id);
      const timer = (repeats ? setInterval : setTimeout)(() => {}, delay);
      replaceNextTimerId(nextId);
      // clearTimeout() only knows the numbers that were read.
      void +timer;
      if (isCleared) clearTimeout(timer);
      else if (isDestroyed) markAsFired(timer as unknown as $Bindgen.Timeout);
      return hasRef ? timer : timer.unref();
    },
    Immediate() {
      const immediate = setImmediate(() => {});
      clearImmediate(immediate);
      return immediate;
    },
    PerformanceObserver(callback) {
      const NativeObserver = getPrototypeOf(require("node:perf_hooks").PerformanceObserver);
      observe = NativeObserver.prototype.observe;
      return new NativeObserver(callback);
    },
    rawJSON,
    Intl(name, options) {
      options = parse(options);
      if (name === "Locale") return new Intl.Locale(options);
      // It would override `hourCycle`.
      delete options.hour12;
      return new Intl[name](options.locale, options);
    },
    Duration: (...fields) => Reflect.construct(global.Temporal.Duration, fields),
    ZonedDateTime: (time, timeZone, calendar) => new global.Temporal.ZonedDateTime(time, timeZone, calendar),
    partialDate(name, text) {
      const { 1: year, 2: month, 3: day, 4: calendar } = /^(.+)-(\d\d)-(\d\d)\[u-ca=(.+)\]$/.exec(text)!;
      return name === "PlainYearMonth"
        ? new global.Temporal.PlainYearMonth(year, month, calendar, day)
        : new global.Temporal.PlainMonthDay(month, day, calendar, year);
    },
    Temporal: (name, text) => global.Temporal[name].from(parse(text)),
  },
  finish: {
    __proto__: null,
    // It has seen the entries that `create` makes again.
    PerformanceObserver(observer, types, isTypeObserver) {
      const entryTypes = ["mark", "measure", "resource", "navigation"].filter((_, bit) => types & (1 << bit));
      if (isTypeObserver) for (const type of entryTypes) observe.$call(observer, { type });
      else if (types) observe.$call(observer, { entryTypes });
    },
    Module(module, ...values) {
      for (let i = 0; i < moduleFields.length; i++) {
        if (module[moduleFields[i]] !== values[i]) module[moduleFields[i]] = values[i];
      }
    },
  },
};
