/**
 *
 * This file attempts to run practically every function in Bun with no
 * arguments. This is sort of like a fuzzer.
 *
 * If you have a test failure pointing to this file, or if this file suddenly
 * started becoming flaky, that usually means a JS bindings issue or a memory bug.
 *
 * What this does:
 *
 * Go through most of the methods & constructors in Bun:
 * - Try to call them with no arguments - Foo()
 * - Try to construct them with no arguments - new Foo()
 *
 * If your code panics or crashes with an uncatchable exception when no
 * arguments are passed, that's a bug you should fix.
 *
 */

const ENABLE_LOGGING = process.env.FUZZY_WUZZY_LOGGING === "1";

import { afterAll, describe, expect, test } from "bun:test";
import { EventEmitter } from "events";
import { isWindows, tempDir } from "harness";
var calls = 0,
  constructs = 0,
  subclasses = 0;
afterAll(() => {
  process.stdout.write(`\nStats: ${calls} calls, ${constructs} constructs, ${subclasses} subclasses\n`);
});

function log(from, ...message: any[]) {
  if (!ENABLE_LOGGING) return;
  console.log(`[ ${from} ] ${message.join(" ")}`);
}

const Promise = globalThis.Promise;
(globalThis as any).Promise = function (...args) {
  if (args.length === 0) {
    return Promise.resolve();
  }

  const { resolve, reject, promise } = Promise.withResolvers();
  args[0](resolve, reject);

  return promise?.catch?.(e => {
    if (ENABLE_LOGGING) {
      log("unknown", "Uncaught error:");
      console.log(e);
    }
  });
};
(globalThis.Promise as any).prototype = Promise.prototype;
Object.assign(globalThis.Promise, Promise);

function wrap(input, from) {
  if (typeof input?.catch === "function") {
    return input?.catch?.(e => {
      if (ENABLE_LOGGING) {
        log(from, "Threw error:");
        console.error(e);
      }
    });
  }

  return input;
}

const reports = tempDir("fuzzy-wuzzy-reports", {});
process.report.directory = String(reports);
afterAll(() => reports[Symbol.dispose]());

// Don't allow these to be called
delete (process as any).exit;
delete (process as any)._reallyExit;
delete (process as any).reallyExit;
delete (process as any).abort;
delete (process as any).kill;
delete (process as any)._kill;
delete (process as any)._destroy;
delete (process as any)._events;
delete (process as any).openStdin;
// It warns while it loads.
require("punycode");
delete (process as any).emitWarning;
require("stream").Readable.prototype.destroy = () => {};
delete (globalThis as any).Loader;
// ** Uncatchable errors in tests **
delete (ReadableStreamDefaultReader.prototype as any)["closed"];
delete (ReadableStreamBYOBReader.prototype as any)["closed"];
delete (WritableStreamDefaultWriter.prototype as any)["ready"];
delete (WritableStreamDefaultWriter.prototype as any)["closed"];
Object.defineProperty(ReadableStreamDefaultReader.prototype, "closed", { value: false });
Object.defineProperty(ReadableStreamBYOBReader.prototype, "closed", { value: false });
Object.defineProperty(WritableStreamDefaultWriter.prototype, "ready", { value: Promise.resolve() });
Object.defineProperty(WritableStreamDefaultWriter.prototype, "closed", { value: false });
(WebAssembly as any).compile = () => {};
(WebAssembly as any).instantiate = () => {};
// ** Uncatchable errors in tests **

const banned = [
  "alert",
  "prompt",
  "confirm",
  "open",
  "close",
  "connect",
  "listen",
  // Readable#pipe() with no destination throws, but first registers an 'end'
  // listener that later throws an uncatchable TypeError (dest.end() with dest
  // undefined) once process.stdin ends. Node leaves the same listener behind.
  "pipe",
  "_start",
  "wait",
  "sleep",
  "exit",
  "kill",
  // "_read",
  // "read",
  // "_write",
  // "resume",
];
const drainMicrotasks = require("bun:jsc").drainMicrotasks;

import.meta.require.cache["bun:jsc"] = {} as any;
delete (console as any).takeHeapSnapshot;
delete (console as any).clear;
delete (console as any).warn;
delete (console as any).time;
delete (console as any).timeEnd;
delete (console as any).trace;
delete (console as any).timeLog;
delete (console as any).assert;
(Bun as any).generateHeapSnapshot = () => {};

const ignoreList = [
  Object.prototype,
  Function.prototype,
  Array.prototype,
  async function () {}.prototype,
  function* () {}.prototype,
  async function* () {}.prototype,
  function* () {}.prototype,
  Uint8Array.prototype,
  Uint16Array.prototype,
  Uint32Array.prototype,
  Int8Array.prototype,
  Int16Array.prototype,
  Int32Array.prototype,
  Float16Array.prototype,
  Float32Array.prototype,
  Float64Array.prototype,
  BigInt64Array.prototype,
  BigUint64Array.prototype,
  ArrayBuffer.prototype,
  DataView.prototype,
  Promise.prototype,
  SharedArrayBuffer.prototype,
  Error.prototype,
  EvalError.prototype,
  RangeError.prototype,
  ReferenceError.prototype,
  SyntaxError.prototype,
  TypeError.prototype,
  URIError.prototype,
  RegExp.prototype,
  Date.prototype,
  String.prototype,
];

const constructBanned = banned;
const callBanned = [...banned];

function allThePropertyNames(object, banned) {
  if (!object) {
    return [];
  }
  const names = Object.getOwnPropertyNames(object);
  var pro = Object.getPrototypeOf(object);

  while (pro) {
    if (ignoreList.includes(pro)) {
      break;
    }

    names.push(...Object.getOwnPropertyNames(pro));
    pro = Object.getPrototypeOf(pro);
  }

  // A name can appear once per prototype that defines it (process.stdin sees
  // "pipe" from ReadStream, Readable and Stream), so drop every occurrence.
  return names.filter(name => !banned.includes(name));
}

if (ENABLE_LOGGING) {
  {
    const original: (...args: any[]) => any = Reflect.construct;
    Reflect.construct = function (...args) {
      try {
        console.log(args?.[0]?.name || args?.[1]?.name || args?.[0]?.name || args?.[0]?.[Symbol.toStringTag]);
      } catch (e) {}
      return original(...args);
    };
  }
  {
    const original: (...args: any[]) => any = Reflect.apply;
    Reflect.apply = function (...args) {
      try {
        console.log(args?.[0]?.name || args?.[1]?.name || args?.[0]?.name || args?.[0]?.[Symbol.toStringTag]);
      } catch (e) {}
      return original(...args);
    };
  }
}

const seenValues = new WeakSet();
var callAllMethodsCount = 0;
function callAllMethods(object, rootName) {
  callAllMethodsCount++;
  const queue: { value: unknown; from: string }[] = [];
  const seen = new Set([object, object?.subarray]);
  for (const methodName of allThePropertyNames(object, callBanned)) {
    const fullName = rootName + "." + methodName;
    try {
      try {
        if (object instanceof EventEmitter) {
          object?.on?.("error", () => {});
        }
        log(fullName, "Calling...");
        const returnValue = wrap(Reflect.apply(object?.[methodName], object, []), fullName + "()");
        (Bun.inspect?.(returnValue), queue.push({ value: returnValue, from: fullName + "()" }));
        calls++;
      } catch (e) {
        const returnValue = wrap(
          Reflect.apply(object.constructor?.[methodName], object?.constructor, []),
          "(new " + fullName + "())",
        );
        (Bun.inspect?.(returnValue), queue.push({ value: returnValue, from: "(new " + fullName + "())" }));
        calls++;
      }
    } catch (e) {
      const val = object?.[methodName];
      if (val && (typeof val === "object" || typeof val === "function") && !seenValues.has(val)) {
        seenValues.add(val);
        queue.push({ value: val, from: fullName });
      }
    } finally {
    }
  }

  while (queue.length) {
    const { value, from } = queue.shift()!;
    if (value) {
      for (const methodName of allThePropertyNames(value, callBanned)) {
        const fullName = from + "." + methodName;
        try {
          const method = value?.[methodName];
          if (method && seen.has(method)) {
            continue;
          }
          seen.add(method);
          if (value instanceof EventEmitter) {
            value?.on?.("error", () => {});
          }
          log(fullName, "Calling...");
          const returnValue = wrap(Reflect?.apply?.(method, value, []), fullName + "()");
          if (returnValue?.then) {
            continue;
          }
          (Bun.inspect?.(returnValue), queue.push({ value: returnValue, from: fullName + "()" }));
          calls++;
        } catch (e) {}
      }
    }
  }
}

function constructAllConstructors(object, rootName) {
  const queue: { value: any; from: string }[] = [];
  const seen = new Set([object?.subarray]);
  for (const methodName of allThePropertyNames(object, constructBanned)) {
    const fullName = rootName + "." + methodName;
    const method = object?.[methodName];

    try {
      try {
        log(fullName, "Constructing...");
        const returnValue = Reflect.construct(object, [], method);
        (Bun.inspect?.(returnValue), queue.push({ value: returnValue, from: "(new " + fullName + "())" }));
        constructs++;
      } catch (e) {
        log(fullName, "Constructing...");
        const returnValue = Reflect.construct(object?.constructor, [], method);
        (Bun.inspect?.(returnValue), queue.push({ value: returnValue, from: "(new " + fullName + "())" }));
        constructs++;
      }
    } catch (e) {
      try {
        log(fullName, "Constructing...");
        const returnValue = Reflect.construct(object?.prototype?.constructor, [], method);
        (Bun.inspect?.(returnValue), queue.push({ value: returnValue, from: "(new " + fullName + "())" }));
        constructs++;
      } catch (e: any) {
        Error.captureStackTrace(e);
      }
    }
  }

  while (queue.length) {
    const { value, from } = queue.shift()!;
    for (const methodName of allThePropertyNames(value, constructBanned)) {
      const fullName = from + "." + methodName;
      try {
        const method = value?.[methodName];
        if (method && seen.has(method)) {
          continue;
        }

        log(fullName, "Constructing...");
        const returnValue = Reflect.construct(value, [], method);
        if (seen.has(returnValue)) {
          continue;
        }

        (Bun.inspect?.(returnValue), queue.push({ value: returnValue, from: "(new " + fullName + "())" }));
        seen.add(returnValue);
        constructs++;
      } catch (e) {}
    }
  }
}

function constructAllConstructorsWithSubclassing(object, rootName) {
  const queue: { value: any; from: string }[] = [];
  const seen = new Set([object?.subarray]);
  for (const methodName of allThePropertyNames(object, constructBanned)) {
    const fullName = rootName + "." + methodName;
    const method = object?.[methodName];

    try {
      try {
        // Create a subclass of the constructor
        class Subclass extends object {}
        log(fullName, "Constructing with subclass...");
        const returnValue = Reflect.construct(object, [], Subclass);
        (Bun.inspect?.(returnValue), queue.push({ value: returnValue, from: "(newSubclass " + fullName + "())" }));
        subclasses++;
      } catch (e) {
        try {
          // Try with the constructor property
          class Subclass extends object?.constructor {}
          log(fullName, "Constructing with subclass...");
          const returnValue = Reflect.construct(object?.constructor, [], Subclass);
          (Bun.inspect?.(returnValue), queue.push({ value: returnValue, from: "(newSubclass " + fullName + "())" }));
          subclasses++;
        } catch (e) {
          // Fallback to a more generic approach
          const Subclass = function () {};
          Object.setPrototypeOf(Subclass.prototype, object);
          log(fullName, "Constructing with subclass...");
          const returnValue = Reflect.construct(object, [], Subclass);
          (Bun.inspect?.(returnValue), queue.push({ value: returnValue, from: "(newSubclass " + fullName + "())" }));
          subclasses++;
        }
      }
    } catch (e) {
      try {
        // Try with prototype constructor
        class Subclass extends object?.prototype?.constructor {}
        log(fullName, "Constructing with subclass...");
        const returnValue = Reflect.construct(object?.prototype?.constructor, [], Subclass);
        (Bun.inspect?.(returnValue), queue.push({ value: returnValue, from: "(newSubclass " + fullName + "())" }));
        subclasses++;
      } catch (e: any) {
        Error.captureStackTrace(e);
      }
    }
  }

  while (queue.length) {
    const { value, from } = queue.shift()!;
    for (const methodName of allThePropertyNames(value, constructBanned)) {
      const fullName = from + "." + methodName;
      try {
        const method = value?.[methodName];
        if (method && seen.has(method)) {
          continue;
        }

        // Create a subclass of the value
        try {
          class Subclass extends value {}
          log(fullName, "Constructing with subclass...");
          const returnValue = Reflect.construct(value, [], Subclass);
          if (seen.has(returnValue)) {
            continue;
          }

          (Bun.inspect?.(returnValue), queue.push({ value: returnValue, from: "(newSubclass " + fullName + "())" }));
          seen.add(returnValue);
          subclasses++;
        } catch (e) {
          // Fallback to a more generic approach
          const Subclass = function () {};
          Object.setPrototypeOf(Subclass.prototype, value);
          log(fullName, "Constructing with subclass...");
          const returnValue = Reflect.construct(value, [], Subclass);
          if (seen.has(returnValue)) {
            continue;
          }

          (Bun.inspect?.(returnValue), queue.push({ value: returnValue, from: "(newSubclass " + fullName + "())" }));
          seen.add(returnValue);
          subclasses++;
        }
      } catch (e) {}
    }
  }
}

const modules = [
  "module",
  "util",
  "url",
  "path",
  "path/posix",
  "path/win32",
  "perf_hooks",
  "os",
  "dgram",
  "domain",
  "crypto",
  "util/types",
  "http",
  "_http_agent",
  "_http_client",
  "_http_common",
  "_http_incoming",
  "_http_outgoing",
  "_http_server",
  "http2",
  "process",
  "undici",
  "timers",
  "punycode",
  "trace_events",
  "child_process",
  "diagnostics_channel",
  "http2",
  "bun:ffi",
  "string_decoder",
  "bun:sqlite",
  "fs/promises",
];

for (const mod of modules) {
  describe(mod, () => {
    test("call", () => {
      expect(async () => await callAllMethods(require(mod), `require("${mod}")`)).not.toThrow();
    });
    test("construct", () => {
      expect(async () => await constructAllConstructors(require(mod), `require("${mod}")`)).not.toThrow();
    });
    test("construct-subclass", () => {
      expect(
        async () => await constructAllConstructorsWithSubclassing(require(mod), `require("${mod}")`),
      ).not.toThrow();
    });
  });
}

for (const HardCodedClass of [
  require("fs").ReadStream,
  require("fs").WriteStream,
  require("tty").ReadStream,
  require("tty").WriteStream,
  require("fs").Stats,
  require("fs").Dirent,
  Intl,
  Intl.Collator,
  Intl.DateTimeFormat,
  Intl.ListFormat,
  Intl.NumberFormat,
  Intl.PluralRules,
  Intl.RelativeTimeFormat,
  Intl.Locale,
  Intl.DisplayNames,
  Intl.Segmenter,

  // TODO: undefined is not an object
  // require("fs").FSWatcher,

  process,
]) {
  test("call " + (HardCodedClass.name || HardCodedClass.toString()), () =>
    constructAllConstructors(HardCodedClass, HardCodedClass.name || HardCodedClass.toString() || "HardCodedClass"),
  );
  test("construct " + (HardCodedClass.name || HardCodedClass.toString()), () =>
    callAllMethods(HardCodedClass, HardCodedClass.name || HardCodedClass.toString() || "HardCodedClass"),
  );
  test("construct-subclass " + (HardCodedClass.name || HardCodedClass.toString()), () =>
    constructAllConstructorsWithSubclassing(
      HardCodedClass,
      HardCodedClass.name || HardCodedClass.toString() || "HardCodedClass",
    ),
  );
}

const globals = [
  [globalThis, "globalThis"],
  [Bun, "Bun"],
] as const;

for (const [Global, name] of globals) {
  describe(name, () => {
    // TODO: hangs in CI on Windows.
    test.skipIf(isWindows && Global === Bun)("call", async () => {
      await Bun.sleep(1);
      expect(async () => await callAllMethods(Global, Global === Bun ? "Bun" : "globalThis")).not.toThrow();
      await Bun.sleep(1);
    });
    // TODO: hangs in CI on Windows.
    test.skipIf(isWindows && Global === Bun)("construct", async () => {
      await Bun.sleep(1);
      expect(async () => await constructAllConstructors(Global, Global === Bun ? "Bun" : "globalThis")).not.toThrow();
      await Bun.sleep(1);
    });
    test.skipIf(isWindows && Global === Bun)("construct-subclass", async () => {
      await Bun.sleep(1);
      expect(
        async () => await constructAllConstructorsWithSubclassing(Global, Global === Bun ? "Bun" : "globalThis"),
      ).not.toThrow();
      await Bun.sleep(1);
    });
  });
}
