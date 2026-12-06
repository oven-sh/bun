// The members of Node's `primordials` that the ported test runner, bench runner and watch mode use.
const {
  SafeMap,
  SafeSet,
  SafeWeakMap,
  SafePromiseAllReturnArrayLike,
  SafePromiseAllReturnVoid,
  uncurryThis,
  SafeArrayIterator,
  TypedArrayPrototypeGetBuffer,
  TypedArrayPrototypeGetByteLength,
  TypedArrayPrototypeGetByteOffset,
  TypedArrayPrototypeGetLength,
} = require("internal/primordials");

const ArrayPrototypeMap = Array.prototype.map;
const ArrayPrototypePush = Array.prototype.push;
const ArrayPrototypeUnshift = Array.prototype.unshift;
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
  ArrayFrom: Array.from.bind(Array),
  ArrayIsArray: Array.isArray,
  ArrayPrototypeEvery: uncurryThis(Array.prototype.every),
  ArrayPrototypeFilter: uncurryThis(Array.prototype.filter),
  ArrayPrototypeFind: uncurryThis(Array.prototype.find),
  ArrayPrototypeFlatMap: uncurryThis(Array.prototype.flatMap),
  ArrayPrototypeForEach: uncurryThis(Array.prototype.forEach),
  ArrayPrototypeIncludes: uncurryThis(Array.prototype.includes),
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
  Boolean,
  Date,
  DateNow: Date.now,
  DatePrototypeToISOString: uncurryThis(Date.prototype.toISOString),
  DatePrototypeToLocaleString: uncurryThis(Date.prototype.toLocaleString),
  Error,
  EvalError,
  FunctionPrototype: Function.prototype,
  FunctionPrototypeBind: uncurryThis(Function.prototype.bind),
  FunctionPrototypeCall: (fn, thisArg, ...args) => fn.$apply(thisArg, args),
  JSONParse: JSON.parse,
  JSONStringify: JSON.stringify,
  MapPrototypeClear: uncurryThis(Map.prototype.clear),
  MapPrototypeEntries: uncurryThis(Map.prototype.entries),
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
  NumberIsSafeInteger: Number.isSafeInteger,
  NumberMAX_SAFE_INTEGER: Number.MAX_SAFE_INTEGER,
  NumberParseInt: Number.parseInt,
  NumberPrototypeToFixed: uncurryThis(Number.prototype.toFixed),
  NumberPrototypeToPrecision: uncurryThis(Number.prototype.toPrecision),
  ObjectAssign: Object.assign,
  ObjectCreate: Object.create,
  ObjectDefineProperties: Object.defineProperties,
  ObjectDefineProperty: Object.defineProperty,
  ObjectEntries: Object.entries,
  ObjectFreeze: Object.freeze,
  ObjectGetOwnPropertyDescriptor: Object.getOwnPropertyDescriptor,
  ObjectGetOwnPropertyDescriptors: Object.getOwnPropertyDescriptors,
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
  SafeWeakMap,
  SafeWeakSet: WeakSet,
  SetPrototypeAdd: uncurryThis(Set.prototype.add),
  SetPrototypeClear: uncurryThis(Set.prototype.clear),
  SetPrototypeUnion: uncurryThis(Set.prototype.union),
  SetPrototypeValues: uncurryThis(Set.prototype.values),
  String,
  StringFromCharCode: String.fromCharCode,
  StringPrototypeCharAt: uncurryThis(String.prototype.charAt),
  StringPrototypeCharCodeAt: uncurryThis(String.prototype.charCodeAt),
  StringPrototypeEndsWith: uncurryThis(String.prototype.endsWith),
  StringPrototypeIncludes: uncurryThis(String.prototype.includes),
  StringPrototypeIndexOf: uncurryThis(String.prototype.indexOf),
  StringPrototypeLocaleCompare: uncurryThis(String.prototype.localeCompare),
  StringPrototypePadEnd: uncurryThis(String.prototype.padEnd),
  StringPrototypePadStart: uncurryThis(String.prototype.padStart),
  StringPrototypeRepeat: uncurryThis(String.prototype.repeat),
  StringPrototypeReplaceAll: uncurryThis(String.prototype.replaceAll),
  StringPrototypeSlice: uncurryThis(String.prototype.slice),
  StringPrototypeSplit: uncurryThis(String.prototype.split),
  StringPrototypeStartsWith: uncurryThis(String.prototype.startsWith),
  StringPrototypeSubstring: uncurryThis(String.prototype.substring),
  StringPrototypeToLowerCase: uncurryThis(String.prototype.toLowerCase),
  StringPrototypeToUpperCase: uncurryThis(String.prototype.toUpperCase),
  StringPrototypeTrim: uncurryThis(String.prototype.trim),
  Symbol,
  SymbolDispose: Symbol.dispose,
  SymbolFor: Symbol.for,
  SymbolToStringTag: Symbol.toStringTag,
  SyntaxError,
  TypeError,
  TypedArrayPrototypeGetBuffer,
  TypedArrayPrototypeGetByteLength,
  TypedArrayPrototypeGetByteOffset,
  TypedArrayPrototypeGetLength,
  TypedArrayPrototypeSubarray: uncurryThis(Uint8Array.prototype.subarray),
  URIError,
  hardenRegExp: pattern => pattern,
  uncurryThis,
};
