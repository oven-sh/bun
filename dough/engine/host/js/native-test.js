"use strict";
// What the Rust of `bun test` has C++ do for it. What a function writes to its parameters follows the result, in an array.
const types = require("internal/types");
const bindings = require("internal/bindings");
const { none } = require("internal/native");
const rust = { ...binding.translated(), ...binding.translatedForTests() };
const help = binding.forTests();
const { apply, getPrototypeOf } = Reflect;
const { RegExp } = globalThis;
const { stringify } = JSON;

// -- values --

exports.JSC__JSValue__coerceToInt64 = v => (typeof v === "bigint" || typeof v === "number" ? v : v | 0);
exports.JSBuffer__isBuffer = v => types.isUint8Array(v) && getPrototypeOf(v) === Buffer.prototype;
exports.JSC__JSValue__jsonStringify = (v, indent) => [undefined, stringify(v, undefined, indent) ?? ""];
exports.Bun__JSArray__nextPresentIndex = (list, from) => help.nextIndex(list, from) ?? -1n;
exports.JSC__JSValue__asBigIntCompare = (a, b) => (a == b ? 0 : a > b ? 2 : a < b ? 3 : 1);
exports.JSC__JSFunction__getSourceCode = f => (text => [text !== undefined, text ?? ""])(help.sourceOf(f));
const controllers = new WeakMap();
exports.WebCore__AbortSignal__create = () => (it => (controllers.set(it.signal, it), it.signal))(new AbortController());
const REASONS = [
  ["The operation timed out.", "TimeoutError"],
  ["The operation was aborted.", "AbortError"],
  ["The connection was closed.", "AbortError"],
  ["Request body exceeded maxRequestBodySize", "AbortError"],
];
exports.WebCore__AbortSignal__signal = (signal, reason) => void controllers.get(signal)?.abort(new DOMException(...REASONS[reason - 1]));

// -- functions --

exports.Bun__JSBoundFunction__boundThis = help.boundThis;
const wrapped = new WeakMap();
exports.wrapping = (key, name, f) => (it => (wrapped.set(it, f), it))(rust.wrapperFor(key, name));
exports.Bun__JSWrappingFunction__getWrappedFunction = f => wrapped.get(f) ?? none;
exports.Bun__JSFunction__sourceFromParameters = () => [none, false];

// -- `expect` --

exports.printMatcher = function (hasColors, isOnOneLine, quotesStrings, indent, depth, deepest) {
  return rust.printMatcher(this, hasColors, isOnOneLine, quotesStrings, indent, depth, deepest);
};

let utilities;
exports.ExpectMatcherUtils__getSingleton = () => (utilities ??= rust.newMatcherUtilities());
exports.Expect__getPrototype = () => bindings.bound("expect.Expect").prototype;
exports.ExpectStatic__getPrototype = () => bindings.bound("expect.ExpectStatic").prototype;
exports.ExpectStringMatching__compile = text => new RegExp(`${text}`);

// -- snapshots --

exports.SnapshotFormat__toRegExp = v => {
  try {
    return typeof v === "string" ? new RegExp(v) : v;
  } catch {
    return v;
  }
};
const [entriesOfMap, valuesOfSet] = [Map.prototype.entries, Set.prototype.values];
exports.eachOfCollection = (v, method, most, each) => {
  const isMap = method === entriesOfMap && types.isMap(v);
  if (!isMap && !(method === valuesOfSet && types.isSet(v))) return false;
  let count = 0;
  for (const it of apply(method, v, [])) {
    each(count === most ? none : isMap ? it[0] : it, isMap ? it[1] : undefined);
    if (count++ === most) break;
  }
  return true;
};

// -- the module, and the files --

exports.Bun__TestEnvironment__setupFunction = () => require("internal/bun/test/environment");
exports.partsOfLogMessage = (v, errors = require("internal/errors")) => errors.partsOfResolveMessage(v) ?? errors.partsOfBuildMessage(v) ?? [];
exports.forgetModule = binding.forgetModule;
function isTaken(offer) {
  try {
    return +offer();
  } catch (thrown) {
    binding.reportError(thrown);
    return 1;
  }
}
exports.Bun__handleUncaughtException = (thrown, isRejection) =>
  isTaken(() => (require("process"), binding.onUncaught(thrown, isRejection ? "unhandledRejection" : "uncaughtException")));
exports.Bun__handleUnhandledRejection = (reason, promise) => isTaken(() => process.emit("unhandledRejection", reason, promise));
exports.handleRejectionByMode = (reason, promise) => isTaken(() => (require("process"), binding.onUnhandled(reason, promise)));
/** Not for the process that has only handed out files */
exports.writeProfiles = () => void (binding.mainPath() && binding.writeProfiles());
exports.unloadAddons = binding.unloadAddons;
exports.codeSoFar = () => (require("process"), binding.codeSoFar());
exports.dispatchOnExit = (code, drains) => {
  require("process");
  binding.sayGoodbye(code);
  binding.whenAllIsOver?.();
  if (drains) binding.drainTicksAndJobs();
  return binding.codeSoFar();
};
exports.dispatchOnBeforeExit = isWatching => binding.onBeforeExit(isWatching);

if (binding.awaitsCommand) bindings.prepare(/^(Expect|ScopeFunctions|DoneCallback)/);
