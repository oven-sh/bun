// The members of Node's `primordials` that the ported test runner, bench runner, watch mode, debugger and vfs use,
// and the helpers on top of them that several of these need.
const {
  SafeMap,
  SafeSet,
  SafePromiseAllReturnArrayLike,
  SafePromiseAllReturnVoid,
  uncurryThis,
  SafeArrayIterator,
  TypedArrayPrototypeGetLength,
} = require("internal/primordials");

const ArrayPrototypeMap = Array.prototype.map;
const ArrayPrototypePush = Array.prototype.push;
const ArrayPrototypeUnshift = Array.prototype.unshift;
const { defineProperties, defineProperty, getOwnPropertyDescriptors, setPrototypeOf, values } = Object;
const PromisePrototypeThen = $Promise.prototype.$then;
const PromiseAll = Promise.all;
const PromiseRace = Promise.race;

class SafePromise extends Promise {
  constructor(executor) {
    super(executor);
  }
  static resolve = Promise.resolve;
}
Object.defineProperty(SafePromise.prototype, "then", { __proto__: null, value: PromisePrototypeThen });
Object.defineProperty(SafePromise, Symbol.species, { __proto__: null, value: SafePromise });

const arrayToSafePromiseIterable = (promises, mapFn) =>
  new SafeArrayIterator(
    ArrayPrototypeMap.$call(
      promises,
      (promise, i) =>
        new SafePromise((a, b) => PromisePrototypeThen.$call(mapFn == null ? promise : mapFn(promise, i), a, b)),
    ),
  );

function SafePromiseAllSettledReturnVoid(promises, mapFn) {
  return new Promise(resolve => {
    let pending = promises.length;
    if (pending === 0) resolve();
    const onSettle = () => {
      if (--pending === 0) resolve();
    };
    for (let i = 0; i < promises.length; i++) {
      const promise = mapFn != null ? mapFn(promises[i], i) : promises[i];
      PromisePrototypeThen.$call(Promise.$resolve(promise), onSettle, onSettle);
    }
  });
}

export default {
  AggregateError,
  ArrayFrom: Array.from,
  ArrayIsArray: Array.isArray,
  ArrayPrototypeEvery: uncurryThis(Array.prototype.every),
  ArrayPrototypeFilter: uncurryThis(Array.prototype.filter),
  ArrayPrototypeFind: uncurryThis(Array.prototype.find),
  ArrayPrototypeFlatMap: uncurryThis(Array.prototype.flatMap),
  ArrayPrototypeForEach: uncurryThis(Array.prototype.forEach),
  ArrayPrototypeIncludes: uncurryThis(Array.prototype.includes),
  ArrayPrototypeIndexOf: uncurryThis(Array.prototype.indexOf),
  ArrayPrototypeJoin: uncurryThis(Array.prototype.join),
  ArrayPrototypeMap: uncurryThis(Array.prototype.map),
  ArrayPrototypePop: uncurryThis(Array.prototype.pop),
  ArrayPrototypePush: uncurryThis(Array.prototype.push),
  ArrayPrototypePushApply: (array, items) => ArrayPrototypePush.$apply(array, items),
  ArrayPrototypeReduce: uncurryThis(Array.prototype.reduce),
  ArrayPrototypeReverse: uncurryThis(Array.prototype.reverse),
  ArrayPrototypeShift: uncurryThis(Array.prototype.shift),
  ArrayPrototypeSlice: uncurryThis(Array.prototype.slice),
  ArrayPrototypeSome: uncurryThis(Array.prototype.some),
  ArrayPrototypeSort: uncurryThis(Array.prototype.sort),
  ArrayPrototypeSplice: uncurryThis(Array.prototype.splice),
  ArrayPrototypeUnshift: uncurryThis(Array.prototype.unshift),
  ArrayPrototypeUnshiftApply: (array, items) => ArrayPrototypeUnshift.$apply(array, items),
  BigInt,
  Date,
  DateNow: Date.now,
  DatePrototypeToISOString: uncurryThis(Date.prototype.toISOString),
  DatePrototypeToLocaleString: uncurryThis(Date.prototype.toLocaleString),
  Error,
  ErrorCaptureStackTrace: Error.captureStackTrace,
  EvalError,
  FunctionPrototype: Function.prototype,
  FunctionPrototypeBind: uncurryThis(Function.prototype.bind),
  FunctionPrototypeCall: (fn, thisArg, ...args) => fn.$apply(thisArg, args),
  FunctionPrototypeSymbolHasInstance: uncurryThis(Function.prototype[Symbol.hasInstance]),
  JSONParse: JSON.parse,
  JSONStringify: JSON.stringify,
  MapPrototypeClear: uncurryThis(Map.prototype.clear),
  MapPrototypeEntries: uncurryThis(Map.prototype.entries),
  MapPrototypeGet: uncurryThis(Map.prototype.get),
  MapPrototypeHas: uncurryThis(Map.prototype.has),
  MapPrototypeSet: uncurryThis(Map.prototype.set),
  MathAbs: Math.abs,
  MathCeil: Math.ceil,
  MathFloor: Math.floor,
  MathImul: Math.imul,
  MathMax: Math.max,
  MathMin: Math.min,
  MathRandom: Math.random,
  MathRound: Math.round,
  MathSqrt: Math.sqrt,
  Number,
  NumberIsFinite: Number.isFinite,
  NumberIsInteger: Number.isInteger,
  NumberIsNaN: Number.isNaN,
  NumberIsSafeInteger: Number.isSafeInteger,
  NumberMAX_SAFE_INTEGER: Number.MAX_SAFE_INTEGER,
  NumberParseInt: Number.parseInt,
  NumberPrototypeToFixed: uncurryThis(Number.prototype.toFixed),
  NumberPrototypeToPrecision: uncurryThis(Number.prototype.toPrecision),
  ObjectAssign: Object.assign,
  ObjectCreate: Object.create,
  ObjectDefineProperty: Object.defineProperty,
  ObjectEntries: Object.entries,
  ObjectFreeze: Object.freeze,
  ObjectGetOwnPropertyDescriptor: Object.getOwnPropertyDescriptor,
  ObjectGetOwnPropertyNames: Object.getOwnPropertyNames,
  ObjectGetPrototypeOf: Object.getPrototypeOf,
  ObjectKeys: Object.keys,
  ObjectPrototype: Object.prototype,
  ObjectPrototypeHasOwnProperty: uncurryThis(Object.prototype.hasOwnProperty),
  ObjectPrototypeToString: uncurryThis(Object.prototype.toString),
  ObjectSeal: Object.seal,
  ObjectSetPrototypeOf: Object.setPrototypeOf,
  ObjectValues: Object.values,
  Promise,
  PromisePrototypeThen: (promise, onFulfilled, onRejected) =>
    PromisePrototypeThen.$call(promise, onFulfilled, onRejected),
  PromiseReject: Promise.reject.bind(Promise),
  PromiseResolve: Promise.resolve.bind(Promise),
  PromiseWithResolvers: Promise.withResolvers.bind(Promise),
  Proxy,
  RangeError,
  ReferenceError,
  ReflectApply: Reflect.apply,
  ReflectConstruct: Reflect.construct,
  ReflectGet: Reflect.get,
  ReflectGetOwnPropertyDescriptor: Reflect.getOwnPropertyDescriptor,
  RegExp,
  RegExpPrototypeExec: uncurryThis(RegExp.prototype.exec),
  RegExpPrototypeSymbolReplace: uncurryThis(RegExp.prototype[Symbol.replace]),
  RegExpPrototypeSymbolSplit: uncurryThis(RegExp.prototype[Symbol.split]),
  SafeMap,
  SafePromiseAll: (promises, mapFn) =>
    new Promise((a, b) => PromiseAll.$call(SafePromise, arrayToSafePromiseIterable(promises, mapFn)).then(a, b)),
  SafePromiseAllReturnArrayLike,
  SafePromiseAllReturnVoid,
  SafePromiseAllSettledReturnVoid,
  SafePromiseRace: (promises, mapFn) =>
    new Promise((a, b) => PromiseRace.$call(SafePromise, arrayToSafePromiseIterable(promises, mapFn)).then(a, b)),
  SafeSet,
  SafeWeakSet: WeakSet,
  SetPrototypeAdd: uncurryThis(Set.prototype.add),
  SetPrototypeClear: uncurryThis(Set.prototype.clear),
  SetPrototypeHas: uncurryThis(Set.prototype.has),
  SetPrototypeUnion: uncurryThis(Set.prototype.union),
  SetPrototypeValues: uncurryThis(Set.prototype.values),
  String,
  StringFromCharCode: String.fromCharCode,
  StringPrototypeCharCodeAt: uncurryThis(String.prototype.charCodeAt),
  StringPrototypeEndsWith: uncurryThis(String.prototype.endsWith),
  StringPrototypeIncludes: uncurryThis(String.prototype.includes),
  StringPrototypeIndexOf: uncurryThis(String.prototype.indexOf),
  StringPrototypeLastIndexOf: uncurryThis(String.prototype.lastIndexOf),
  StringPrototypeLocaleCompare: uncurryThis(String.prototype.localeCompare),
  StringPrototypePadEnd: uncurryThis(String.prototype.padEnd),
  StringPrototypePadStart: uncurryThis(String.prototype.padStart),
  StringPrototypeRepeat: uncurryThis(String.prototype.repeat),
  StringPrototypeReplaceAll: uncurryThis(String.prototype.replaceAll),
  StringPrototypeSlice: uncurryThis(String.prototype.slice),
  StringPrototypeSplit: uncurryThis(String.prototype.split),
  StringPrototypeStartsWith: uncurryThis(String.prototype.startsWith),
  StringPrototypeToLowerCase: uncurryThis(String.prototype.toLowerCase),
  StringPrototypeToUpperCase: uncurryThis(String.prototype.toUpperCase),
  StringPrototypeTrim: uncurryThis(String.prototype.trim),
  Symbol,
  SymbolAsyncDispose: Symbol.asyncDispose,
  SymbolAsyncIterator: Symbol.asyncIterator,
  SymbolDispose: Symbol.dispose,
  SymbolFor: Symbol.for,
  SymbolToStringTag: Symbol.toStringTag,
  SyntaxError,
  TypeError,
  TypedArrayPrototypeGetLength,
  TypedArrayPrototypeSubarray: uncurryThis(Uint8Array.prototype.subarray),
  URIError,
  copyOwnProperties(target, source) {
    const descriptors = getOwnPropertyDescriptors(source);
    const list = values(descriptors);
    for (let i = 0; i < list.length; i++) setPrototypeOf(list[i], null);
    defineProperties(target, descriptors);
  },
  setOwnProperty: (obj, key, value) =>
    defineProperty(obj, key, { __proto__: null, configurable: true, enumerable: true, value, writable: true }),
  uncurryThis,
};
