// Primordial-style helpers for the `node inspect` CLI port; not tamper-proof
// (the CLI never evaluates user code), just keeps the port close to upstream.
// https://github.com/nodejs/node/blob/main/lib/internal/per_context/primordials.js

const SafePromiseAllReturnArrayLike = (values, mapFn?) => {
  return Promise.all(mapFn ? Array.from(values, mapFn) : values);
};

export default {
  // Plain global constructors that upstream pulls from primordials. They must
  // be present here because the ported files destructure them — a missing key
  // would shadow the real global with `undefined`.
  Array,
  Date,
  Number,
  Promise,
  Proxy,
  String,
  Symbol,
  // The real Array.from (not a wrapper): ported code calls it with an explicit
  // `this` (e.g. FunctionPrototypeCall(ArrayFrom, Backtrace, ...)) to construct
  // Array subclasses.
  ArrayFrom: Array.from,
  ArrayIsArray: Array.isArray,
  ArrayPrototypeFilter: (arr, fn) => arr.filter(fn),
  ArrayPrototypeFind: (arr, fn) => arr.find(fn),
  ArrayPrototypeForEach: (arr, fn) => arr.forEach(fn),
  ArrayPrototypeIncludes: (arr, value) => arr.includes(value),
  ArrayPrototypeIndexOf: (arr, value) => arr.indexOf(value),
  ArrayPrototypeJoin: (arr, sep) => arr.join(sep),
  ArrayPrototypeMap: (arr, fn) => arr.map(fn),
  ArrayPrototypePop: arr => arr.pop(),
  ArrayPrototypePush: (arr, ...values) => arr.push(...values),
  ArrayPrototypePushApply: (arr, values) => arr.push(...values),
  ArrayPrototypeShift: arr => arr.shift(),
  ArrayPrototypeSlice: (arr, start?, end?) => arr.slice(start, end),
  ArrayPrototypeSome: (arr, fn) => arr.some(fn),
  ArrayPrototypeSplice: (arr, ...args) => arr.splice(...args),
  ErrorCaptureStackTrace: Error.captureStackTrace,
  FunctionPrototypeBind: (fn, thisArg, ...args) => fn.bind(thisArg, ...args),
  FunctionPrototypeCall: (fn, thisArg, ...args) => fn.$call(thisArg, ...args),
  JSONParse: JSON.parse,
  JSONStringify: JSON.stringify,
  MapPrototypeGet: (map, key) => map.get(key),
  MathMax: Math.max,
  NumberIsNaN: Number.isNaN,
  NumberParseInt: Number.parseInt,
  ObjectAssign: Object.assign,
  ObjectDefineProperties: Object.defineProperties,
  ObjectDefineProperty: Object.defineProperty,
  ObjectEntries: Object.entries,
  ObjectGetOwnPropertyDescriptors: Object.getOwnPropertyDescriptors,
  ObjectKeys: Object.keys,
  ObjectSetPrototypeOf: Object.setPrototypeOf,
  ObjectValues: Object.values,
  PromisePrototypeThen: (promise, onFulfilled, onRejected?) => promise.then(onFulfilled, onRejected),
  PromiseResolve: value => Promise.resolve(value),
  PromiseWithResolvers: () => Promise.withResolvers(),
  ReflectGetOwnPropertyDescriptor: Reflect.getOwnPropertyDescriptor,
  RegExpPrototypeExec: (re, str) => re.exec(str),
  RegExpPrototypeSymbolReplace: (re, str, replacement) => str.replace(re, replacement),
  RegExpPrototypeSymbolSplit: (re, str, limit?) => String(str).split(re, limit),
  SafeMap: Map,
  SafeSet: Set,
  SafePromiseAllReturnArrayLike,
  SafePromiseAllReturnVoid: async (values, mapFn?) => {
    await SafePromiseAllReturnArrayLike(values, mapFn);
  },
  SafePromiseRace: values => Promise.race(values),
  SideEffectFreeRegExpPrototypeSymbolReplace: (re, str, replacement) => str.replace(re, replacement),
  StringFromCharCode: String.fromCharCode,
  StringPrototypeEndsWith: (str, search, end?) => str.endsWith(search, end),
  StringPrototypeIncludes: (str, search) => str.includes(search),
  StringPrototypeIndexOf: (str, search) => str.indexOf(search),
  StringPrototypeRepeat: (str, count) => str.repeat(count),
  StringPrototypeReplaceAll: (str, search, replacement) => str.replaceAll(search, replacement),
  StringPrototypeSlice: (str, start?, end?) => str.slice(start, end),
  StringPrototypeSplit: (str, sep, limit?) => str.split(sep, limit),
  StringPrototypeStartsWith: (str, search, start?) => str.startsWith(search, start),
  StringPrototypeToUpperCase: str => str.toUpperCase(),
  StringPrototypeTrim: str => str.trim(),
};
