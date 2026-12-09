// From Bun's src/js/internal/util/inspect by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_TYPE, $getProxyInternalField, $isJSArray, $isMap, $isProxyObject, $isSet, $min, $natives, $peekPromiseSettledValue, $peekPromiseStatus, $proxyFieldHandler, $proxyFieldTarget } = require("internal/node-natives");
var primordials = require("internal/bun/primordials"), {
  MapPrototypeGetSize,
  SafeMap,
  SafeSet,
  SetPrototypeGetSize,
  TypedArrayPrototypeGetLength,
  TypedArrayPrototypeGetSymbolToStringTag
} = primordials, ArrayFrom = Array.from, ArrayPrototypeFilter = Array.prototype.filter, ArrayPrototypeFlat = Array.prototype.flat, ArrayPrototypeForEach = Array.prototype.forEach, ArrayPrototypeIncludes = Array.prototype.includes, ArrayPrototypeIndexOf = Array.prototype.indexOf, ArrayPrototypeJoin = Array.prototype.join, ArrayPrototypeMap = Array.prototype.map, ArrayPrototypePop = Array.prototype.pop, ArrayPrototypePush = Array.prototype.push, ArrayPrototypeSlice = Array.prototype.slice, ArrayPrototypeSplice = Array.prototype.splice, ArrayPrototypeSort = Array.prototype.sort, BigIntPrototypeValueOf = BigInt.prototype.valueOf, BooleanPrototypeValueOf = Boolean.prototype.valueOf, DatePrototypeGetTime = Date.prototype.getTime, DatePrototypeToISOString = Date.prototype.toISOString, DatePrototypeToString = Date.prototype.toString, ErrorPrototypeToString = Error.prototype.toString, FunctionPrototypeToString = Function.prototype.toString, JSONStringify = JSON.stringify, MapPrototypeEntries = Map.prototype.entries, MapPrototypeValues = Map.prototype.values, MapPrototypeKeys = Map.prototype.keys, { floor: MathFloor, max: MathMax, round: MathRound, sqrt: MathSqrt, trunc: MathTrunc } = Math, { isFinite: NumberIsFinite, isNaN: NumberIsNaN, parseFloat: NumberParseFloat, parseInt: NumberParseInt } = Number, NumberPrototypeToString = Number.prototype.toString, NumberPrototypeValueOf = Number.prototype.valueOf, { assign: ObjectAssign, defineProperty: ObjectDefineProperty, getOwnPropertyDescriptor: ObjectGetOwnPropertyDescriptor, getOwnPropertyNames: ObjectGetOwnPropertyNames, getOwnPropertySymbols: ObjectGetOwnPropertySymbols, getPrototypeOf: ObjectGetPrototypeOf, is: ObjectIs, keys: ObjectKeys } = Object, ObjectPrototypeHasOwnProperty = Object.prototype.hasOwnProperty, ObjectPrototypePropertyIsEnumerable = Object.prototype.propertyIsEnumerable, ObjectPrototypeToString = Object.prototype.toString, { seal: ObjectSeal, setPrototypeOf: ObjectSetPrototypeOf } = Object, ReflectOwnKeys = Reflect.ownKeys, RegExpPrototypeExec = RegExp.prototype.exec, RegExpPrototypeSymbolReplace = RegExp.prototype[Symbol.replace], RegExpPrototypeSymbolSplit = RegExp.prototype[Symbol.split], RegExpPrototypeToString = RegExp.prototype.toString, SetPrototypeEntries = Set.prototype.entries, SetPrototypeValues = Set.prototype.values, StringPrototypeCharCodeAt = String.prototype.charCodeAt, StringPrototypeIncludes = String.prototype.includes, StringPrototypeIndexOf = String.prototype.indexOf, StringPrototypeLastIndexOf = String.prototype.lastIndexOf, StringPrototypeMatch = String.prototype.match, StringPrototypePadEnd = String.prototype.padEnd, StringPrototypePadStart = String.prototype.padStart, StringPrototypeRepeat = String.prototype.repeat, StringPrototypeReplaceAll = String.prototype.replaceAll, StringPrototypeSlice = String.prototype.slice, StringPrototypeSplit = String.prototype.split, StringPrototypeEndsWith = String.prototype.endsWith, StringPrototypeStartsWith = String.prototype.startsWith, StringPrototypeToLowerCase = String.prototype.toLowerCase, StringPrototypeTrim = String.prototype.trim, StringPrototypeValueOf = String.prototype.valueOf, SymbolPrototypeToString = Symbol.prototype.toString, SymbolPrototypeValueOf = Symbol.prototype.valueOf, { iterator: SymbolIterator, toStringTag: SymbolToStringTag } = Symbol, customInspectSymbol = Symbol.for("nodejs.util.inspect.custom"), kPending = Symbol("kPending"), kFulfilled = Symbol("kFulfilled"), kRejected = Symbol("kRejected");
var extractedSplitNewLinesFastPathStringsOnly = $natives.extractedSplitNewLinesFastPathStringsOnly, isAsyncFunction = (v) => typeof v === "function" && StringPrototypeStartsWith.call(FunctionPrototypeToString.call(v), "async"), isGeneratorFunction = (v) => typeof v === "function" && StringPrototypeMatch.call(FunctionPrototypeToString.call(v), /^(async\s+)?function *\*/), {
  isAnyArrayBuffer,
  isArrayBuffer,
  isArgumentsObject,
  isBigIntObject,
  isBooleanObject,
  isBoxedPrimitive,
  isDataView,
  isExternal,
  isMap,
  isModuleNamespaceObject,
  isNativeError,
  isNumberObject,
  isPromise,
  isSet,
  isStringObject,
  isWeakMap,
  isWeakSet,
  isRegExp,
  isDate,
  isTypedArray
} = require("util/types");
var isMapIterator = $natives.jsFunctionIsMapIterator, isSetIterator = $natives.jsFunctionIsSetIterator;

class AssertionError extends Error {
  constructor(message, isForced = !1) {
    super(message);
    this.name = "AssertionError", this.code = "ERR_ASSERTION", this.operator = "==", this.generatedMessage = !isForced, this.actual = isForced && void 0, this.expected = !isForced || void 0;
  }
}
function assert(p, message) {
  if (!p)
    throw new AssertionError(message);
}
var { validateObject, kValidateObjectAllowArray } = require("internal/bun/validators"), SymbolToPrimitive = Symbol.toPrimitive, builtInObjects = new SafeSet([
  "AggregateError",
  "Array",
  "ArrayBuffer",
  "Atomics",
  "BigInt",
  "BigInt64Array",
  "BigUint64Array",
  "Boolean",
  "DataView",
  "Date",
  "Error",
  "EvalError",
  "FinalizationRegistry",
  "Float32Array",
  "Float64Array",
  "Function",
  "Infinity",
  "Int16Array",
  "Int32Array",
  "Int8Array",
  "Intl",
  "Iterator",
  "JSON",
  "Map",
  "Math",
  "NaN",
  "Number",
  "Object",
  "Promise",
  "Proxy",
  "RangeError",
  "ReferenceError",
  "Reflect",
  "RegExp",
  "Set",
  "String",
  "Symbol",
  "SyntaxError",
  "TypeError",
  "URIError",
  "Uint16Array",
  "Uint32Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "WeakMap",
  "WeakRef",
  "WeakSet"
]), isUndetectableObject = (v) => typeof v > "u" && v !== void 0, ERROR_STACK_OVERFLOW_MSG = "Maximum call stack size exceeded.", inspectDefaultOptions = ObjectSeal({
  showHidden: !1,
  depth: 2,
  colors: !1,
  customInspect: !0,
  showProxy: !1,
  maxArrayLength: 100,
  maxStringLength: 1e4,
  breakLength: 80,
  compact: 3,
  sorted: !1,
  getters: !1,
  numericSeparator: !1
}), inspectReplDefaults = ObjectSeal({
  ...inspectDefaultOptions,
  colors: !1,
  showProxy: !0
});
binding.whenAskedFor(() => void (inspectReplDefaults.colors = Bun.enableANSIColors));
var globalsNow = () => [Symbol, Object, Date, Number, Error, BigInt, Boolean, Function, JSON, Math, Reflect], madeWith = globalsNow();
binding.whenAskedFor(() => {
  let now = globalsNow();
  for (let i = 0;i < now.length; i++)
    if (now[i] !== madeWith[i])
      return binding.loadAnew("internal/bun/util/inspect");
});
var kObjectType = 0, kArrayType = 1, kArrayExtrasType = 2, strEscapeSequencesReplacer = /[\x00-\x1f\x27\x5c\x7f-\x9f]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, { strEscape } = $natives, extractedNewLineRe = /(?<=\n)/, extractedSplitNewLinesSlow = (value) => RegExpPrototypeSymbolSplit.call(extractedNewLineRe, value), extractedSplitNewLines = (value) => {
  if (typeof value === "string")
    return extractedSplitNewLinesFastPathStringsOnly(value) || extractedSplitNewLinesSlow(value);
  return extractedSplitNewLinesSlow(value);
}, keyStrRegExp = /^[a-zA-Z_][a-zA-Z_0-9]*$/, numberRegExp = /^(0|[1-9][0-9]*)$/, coreModuleRegExp = /^ {4}at (?:[^/\\(]+ \(|)node:(.+):\d+:\d+\)?$/, nodeModulesRegExp = /[/\\]node_modules[/\\](.+?)(?=[/\\])/g, classRegExp = /^(\s+[^(]*?)\s*{/, stripCommentsRegExp = /(\/\/.*?\n)|(\/\*(.|\n)*?\*\/)/g, kMinLineLength = 16, kWeak = 0, kIterator = 1, kMapEntries = 2, meta = [
  "\\x00",
  "\\x01",
  "\\x02",
  "\\x03",
  "\\x04",
  "\\x05",
  "\\x06",
  "\\x07",
  "\\b",
  "\\t",
  "\\n",
  "\\x0B",
  "\\f",
  "\\r",
  "\\x0E",
  "\\x0F",
  "\\x10",
  "\\x11",
  "\\x12",
  "\\x13",
  "\\x14",
  "\\x15",
  "\\x16",
  "\\x17",
  "\\x18",
  "\\x19",
  "\\x1A",
  "\\x1B",
  "\\x1C",
  "\\x1D",
  "\\x1E",
  "\\x1F",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "\\'",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "\\\\",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "\\x7F",
  "\\x80",
  "\\x81",
  "\\x82",
  "\\x83",
  "\\x84",
  "\\x85",
  "\\x86",
  "\\x87",
  "\\x88",
  "\\x89",
  "\\x8A",
  "\\x8B",
  "\\x8C",
  "\\x8D",
  "\\x8E",
  "\\x8F",
  "\\x90",
  "\\x91",
  "\\x92",
  "\\x93",
  "\\x94",
  "\\x95",
  "\\x96",
  "\\x97",
  "\\x98",
  "\\x99",
  "\\x9A",
  "\\x9B",
  "\\x9C",
  "\\x9D",
  "\\x9E",
  "\\x9F"
];
function getUserOptions(ctx, isCrossContext) {
  let ret = {
    stylize: ctx.stylize,
    showHidden: ctx.showHidden,
    depth: ctx.depth,
    colors: ctx.colors,
    customInspect: ctx.customInspect,
    showProxy: ctx.showProxy,
    maxArrayLength: ctx.maxArrayLength,
    maxStringLength: ctx.maxStringLength,
    breakLength: ctx.breakLength,
    compact: ctx.compact,
    sorted: ctx.sorted,
    getters: ctx.getters,
    numericSeparator: ctx.numericSeparator,
    ...ctx.userOptions
  };
  if (isCrossContext) {
    ObjectSetPrototypeOf(ret, null);
    for (let key of ObjectKeys(ret))
      if ((typeof ret[key] === "object" || typeof ret[key] === "function") && ret[key] !== null)
        delete ret[key];
    ret.stylize = ObjectSetPrototypeOf((value, flavour) => {
      let stylized;
      try {
        stylized = `${ctx.stylize(value, flavour)}`;
      } catch {}
      if (typeof stylized !== "string")
        return value;
      return stylized;
    }, null);
  }
  return ret;
}
function inspect(value, opts) {
  let ctx = {
    budget: {},
    indentationLvl: 0,
    seen: [],
    currentDepth: 0,
    stylize: stylizeNoColor,
    showHidden: inspectDefaultOptions.showHidden,
    depth: inspectDefaultOptions.depth,
    colors: inspectDefaultOptions.colors,
    customInspect: inspectDefaultOptions.customInspect,
    showProxy: inspectDefaultOptions.showProxy,
    maxArrayLength: inspectDefaultOptions.maxArrayLength,
    maxStringLength: inspectDefaultOptions.maxStringLength,
    breakLength: inspectDefaultOptions.breakLength,
    compact: inspectDefaultOptions.compact,
    sorted: inspectDefaultOptions.sorted,
    getters: inspectDefaultOptions.getters,
    numericSeparator: inspectDefaultOptions.numericSeparator
  }, argc = arguments.length;
  if (argc > 1) {
    if (argc > 2) {
      if (arguments[2] !== void 0)
        ctx.depth = arguments[2];
      if (argc > 3 && arguments[3] !== void 0)
        ctx.colors = arguments[3];
    }
    if (typeof opts === "boolean")
      ctx.showHidden = opts;
    else if (opts) {
      let optKeys = ObjectKeys(opts);
      for (let i = 0;i < optKeys.length; ++i) {
        let key = optKeys[i];
        if (ObjectPrototypeHasOwnProperty.call(inspectDefaultOptions, key) || key === "stylize")
          ctx[key] = opts[key];
        else if (ctx.userOptions === void 0)
          ctx.userOptions = opts;
      }
    }
  }
  if (ctx.colors)
    ctx.stylize = stylizeWithColor;
  if (ctx.maxArrayLength === null)
    ctx.maxArrayLength = 1 / 0;
  if (ctx.maxStringLength === null)
    ctx.maxStringLength = 1 / 0;
  return formatValue(ctx, value, 0);
}
inspect.custom = customInspectSymbol;
ObjectDefineProperty(inspect, "defaultOptions", {
  __proto__: null,
  get() {
    return inspectDefaultOptions;
  },
  set(options) {
    return validateObject(options, "options"), ObjectAssign(inspectDefaultOptions, options);
  }
});
ObjectDefineProperty(inspect, "replDefaults", {
  __proto__: null,
  get() {
    return inspectReplDefaults;
  },
  set(options) {
    return validateObject(options, "options"), ObjectAssign(inspectReplDefaults, options);
  },
  configurable: !0
});
var defaultFG = 39, defaultBG = 49;
inspect.colors = {
  __proto__: null,
  reset: [0, 0],
  bold: [1, 22],
  dim: [2, 22],
  italic: [3, 23],
  underline: [4, 24],
  blink: [5, 25],
  inverse: [7, 27],
  hidden: [8, 28],
  strikethrough: [9, 29],
  doubleunderline: [21, 24],
  black: [30, defaultFG],
  red: [31, defaultFG],
  green: [32, defaultFG],
  yellow: [33, defaultFG],
  blue: [34, defaultFG],
  magenta: [35, defaultFG],
  cyan: [36, defaultFG],
  white: [37, defaultFG],
  bgBlack: [40, defaultBG],
  bgRed: [41, defaultBG],
  bgGreen: [42, defaultBG],
  bgYellow: [43, defaultBG],
  bgBlue: [44, defaultBG],
  bgMagenta: [45, defaultBG],
  bgCyan: [46, defaultBG],
  bgWhite: [47, defaultBG],
  framed: [51, 54],
  overlined: [53, 55],
  gray: [90, defaultFG],
  redBright: [91, defaultFG],
  greenBright: [92, defaultFG],
  yellowBright: [93, defaultFG],
  blueBright: [94, defaultFG],
  magentaBright: [95, defaultFG],
  cyanBright: [96, defaultFG],
  whiteBright: [97, defaultFG],
  bgGray: [100, defaultBG],
  bgRedBright: [101, defaultBG],
  bgGreenBright: [102, defaultBG],
  bgYellowBright: [103, defaultBG],
  bgBlueBright: [104, defaultBG],
  bgMagentaBright: [105, defaultBG],
  bgCyanBright: [106, defaultBG],
  bgWhiteBright: [107, defaultBG]
};
function defineColorAlias(target, alias) {
  ObjectDefineProperty(inspect.colors, alias, {
    __proto__: null,
    get() {
      return this[target];
    },
    set(value) {
      this[target] = value;
    },
    configurable: !0,
    enumerable: !1
  });
}
defineColorAlias("gray", "grey");
defineColorAlias("gray", "blackBright");
defineColorAlias("bgGray", "bgGrey");
defineColorAlias("bgGray", "bgBlackBright");
defineColorAlias("dim", "faint");
defineColorAlias("strikethrough", "crossedout");
defineColorAlias("strikethrough", "strikeThrough");
defineColorAlias("strikethrough", "crossedOut");
defineColorAlias("hidden", "conceal");
defineColorAlias("inverse", "swapColors");
defineColorAlias("inverse", "swapcolors");
defineColorAlias("doubleunderline", "doubleUnderline");
inspect.styles = {
  __proto__: null,
  special: "cyan",
  number: "yellow",
  bigint: "yellow",
  boolean: "yellow",
  undefined: "grey",
  null: "bold",
  string: "green",
  symbol: "green",
  date: "magenta",
  regexp: highlightRegExp,
  module: "underline"
};
inspect.styles.regexp.colors = ["green", "red", "yellow", "cyan", "magenta"];
var highlightRegExpColors = inspect.styles.regexp.colors.slice();
function escapeFn(str) {
  let charCode = StringPrototypeCharCodeAt.call(str);
  return meta.length > charCode ? meta[charCode] : `\\u${NumberPrototypeToString.call(charCode, 16)}`;
}
function highlightRegExp(regexpString) {
  let length = regexpString.length, out = "", i = 0, depth = 0, inClass = !1, paletteNames = highlightRegExp.colors?.length > 0 ? highlightRegExp.colors : highlightRegExpColors, palette = [];
  for (let name of paletteNames) {
    let color = inspect.colors[name];
    if (color)
      palette.push([`\x1B[${color[0]}m`, `\x1B[${color[1]}m`]);
  }
  function writeGroup(start, end, decreaseDepth = 1) {
    let seq = "";
    i++;
    while (i < length && regexpString[i] !== end)
      seq += regexpString[i++];
    if (i < length)
      depth -= decreaseDepth, write(start), writeDepth(seq, 1, 1), write(end), depth += decreaseDepth;
    else
      writeDepth(start, 1, -seq.length);
  }
  function write(str) {
    let idx = depth % palette.length, color = palette[idx] ?? palette[0];
    out += color[0] + str + color[1];
  }
  function writeDepth(str, incDepth, incI) {
    depth += incDepth, write(str), depth -= incDepth, i += incI;
  }
  write("/"), depth++, i = 1;
  while (i < length) {
    let ch = regexpString[i];
    if (inClass)
      if (ch === "\\") {
        let seq = "\\";
        if (i++, i < length) {
          seq += regexpString[i++];
          let next = seq[1];
          if (next === "u" && regexpString[i] === "{") {
            writeGroup(`${seq}{`, "}", 0);
            continue;
          } else if ((next === "p" || next === "P") && regexpString[i] === "{") {
            writeGroup(`${seq}{`, "}", 0);
            continue;
          } else if (seq[1] === "x")
            seq += regexpString.slice(i, i + 2), i += 2;
        }
        write(seq);
      } else if (ch === "]")
        depth--, write("]"), i++, inClass = !1;
      else if (ch === "-" && regexpString[i - 1] !== "[" && i + 1 < length && regexpString[i + 1] !== "]")
        writeDepth("-", 1, 1);
      else
        write(ch), i++;
    else if (ch === "[")
      write("["), depth++, i++, inClass = !0;
    else if (ch === "(") {
      if (write("("), depth++, i++, i < length && regexpString[i] === "?") {
        i++;
        let a = i < length ? regexpString[i] : "";
        if (a === ":" || a === "=" || a === "!")
          writeDepth(`?${a}`, -1, 1);
        else {
          let b = i + 1 < length ? regexpString[i + 1] : "";
          if (a === "<" && (b === "=" || b === "!"))
            writeDepth(`?<${b}`, -1, 2);
          else if (a === "<") {
            i++;
            let start = i;
            while (i < length && regexpString[i] !== ">")
              i++;
            let name = regexpString.slice(start, i);
            if (i < length && regexpString[i] === ">")
              depth--, write("?<"), writeDepth(name, 1, 0), write(">"), depth++, i++;
            else
              writeDepth("?<", -1, 0), write(name);
          } else
            write("?");
        }
      }
    } else if (ch === ")")
      depth--, write(")"), i++;
    else if (ch === "\\") {
      let seq = "\\";
      if (i++, i < length) {
        seq += regexpString[i++];
        let next = seq[1];
        if (i < length) {
          if (next === "u" && regexpString[i] === "{") {
            writeGroup(`${seq}{`, "}", 0);
            continue;
          } else if (next === "x")
            seq += regexpString.slice(i, i + 2), i += 2;
          else if (next >= "0" && next <= "9")
            while (i < length && regexpString[i] >= "0" && regexpString[i] <= "9")
              seq += regexpString[i++];
          else if (next === "k" && regexpString[i] === "<") {
            writeGroup(`${seq}<`, ">");
            continue;
          } else if ((next === "p" || next === "P") && regexpString[i] === "{") {
            writeGroup(`${seq}{`, "}", 0);
            continue;
          }
        }
      }
      writeDepth(seq, 1, 0);
    } else if (ch === "|" || ch === "+" || ch === "*" || ch === "?" || ch === "," || ch === "^" || ch === "$")
      writeDepth(ch, 3, 1);
    else if (ch === "{") {
      i++;
      let digits = "";
      while (i < length && regexpString[i] >= "0" && regexpString[i] <= "9")
        digits += regexpString[i++];
      if (digits)
        write("{"), depth++, writeDepth(digits, 1, 0);
      if (i < length) {
        if (regexpString[i] === ",") {
          if (!digits)
            write("{"), depth++;
          write(","), i++;
        } else if (!digits) {
          depth += 1, write("{"), depth -= 1;
          continue;
        }
      }
      let digits2 = "";
      while (i < length && regexpString[i] >= "0" && regexpString[i] <= "9")
        digits2 += regexpString[i++];
      if (digits2)
        writeDepth(digits2, 1, 0);
      if (i < length && regexpString[i] === "}")
        depth--, write("}"), i++;
      if (i < length && regexpString[i] === "?")
        writeDepth("?", 3, 1);
    } else if (ch === ".")
      writeDepth(ch, 2, 1);
    else if (ch === "/")
      break;
    else
      writeDepth(ch, 1, 1);
  }
  if (writeDepth("/", -1, 1), i < length)
    write(regexpString.slice(i));
  return out;
}
function stylizeWithColor(str, styleType) {
  let style = inspect.styles[styleType];
  if (style !== void 0) {
    if (typeof style === "function")
      return style(str);
    let color = inspect.colors[style];
    if (color !== void 0)
      return `\x1B[${color[0]}m${str}\x1B[${color[1]}m`;
  }
  return str;
}
function stylizeNoColor(str) {
  return str;
}
function getEmptyFormatArray() {
  return [];
}
function isInstanceof(object, proto) {
  try {
    return object instanceof proto;
  } catch {
    return !1;
  }
}
var wellKnownPrototypes, wellKnownFunction;
function initializeWellKnownPrototypes() {
  wellKnownPrototypes = new SafeMap, wellKnownPrototypes.set(Array.prototype, { name: "Array", constructor: Array }), wellKnownPrototypes.set(ArrayBuffer.prototype, { name: "ArrayBuffer", constructor: ArrayBuffer }), wellKnownPrototypes.set(Function.prototype, { name: "Function", constructor: void 0 }), wellKnownFunction = Function, wellKnownPrototypes.set(Map.prototype, { name: "Map", constructor: Map }), wellKnownPrototypes.set(Object.prototype, { name: "Object", constructor: Object }), wellKnownPrototypes.set(Set.prototype, { name: "Set", constructor: Set });
}
function getConstructorName(obj, ctx, recurseTimes, protoProps) {
  let firstProto, tmp = obj;
  if (!wellKnownPrototypes)
    initializeWellKnownPrototypes();
  while (obj || isUndetectableObject(obj)) {
    let wellKnownPrototypeNameAndConstructor = wellKnownPrototypes.get(obj);
    if (wellKnownPrototypeNameAndConstructor != null) {
      let { name, constructor } = wellKnownPrototypeNameAndConstructor;
      if (constructor === void 0 ? tmp instanceof wellKnownFunction : tmp instanceof constructor) {
        if (protoProps !== void 0 && firstProto !== obj)
          addPrototypeProperties(ctx, tmp, firstProto || tmp, recurseTimes, protoProps);
        return name;
      }
    }
    let descriptor = ObjectGetOwnPropertyDescriptor(obj, "constructor"), descriptorValue = descriptor !== void 0 ? descriptor.value : void 0;
    if (typeof descriptorValue === "function") {
      let descriptorValueName = descriptorValue.name;
      if (descriptorValueName !== "" && isInstanceof(tmp, descriptorValue)) {
        if (protoProps !== void 0 && (firstProto !== obj || !builtInObjects.has(descriptorValueName)))
          addPrototypeProperties(ctx, tmp, firstProto || tmp, recurseTimes, protoProps);
        return String(descriptorValueName);
      }
    }
    if (obj = ObjectGetPrototypeOf(obj), firstProto === void 0)
      firstProto = obj;
  }
  if (firstProto === null)
    return null;
  let res = internalGetConstructorName(tmp);
  if (recurseTimes > ctx.depth && ctx.depth !== null)
    return `${res} <Complex prototype>`;
  let protoConstr = getConstructorName(firstProto, ctx, recurseTimes + 1, protoProps);
  if (protoConstr === null)
    return `${res} <${inspect(firstProto, {
      ...ctx,
      customInspect: !1,
      depth: -1
    })}>`;
  return `${res} <${protoConstr}>`;
}
function addPrototypeProperties(ctx, main, obj, recurseTimes, output) {
  let depth = 0, keys, keySet;
  do {
    if (depth !== 0 || main === obj) {
      if (obj = ObjectGetPrototypeOf(obj), obj === null)
        return;
      let descriptor = ObjectGetOwnPropertyDescriptor(obj, "constructor");
      if (descriptor !== void 0 && typeof descriptor.value === "function" && builtInObjects.has(descriptor.value.name))
        return;
    }
    if (depth === 0)
      keySet = new SafeSet;
    else
      ArrayPrototypeForEach.call(keys, (key) => keySet.add(key));
    keys = ReflectOwnKeys(obj), ArrayPrototypePush.call(ctx.seen, main);
    for (let key of keys) {
      if (key === "constructor" || ObjectPrototypeHasOwnProperty.call(main, key) || depth !== 0 && keySet.has(key))
        continue;
      let desc = ObjectGetOwnPropertyDescriptor(obj, key);
      if (typeof desc.value === "function")
        continue;
      let value = formatProperty(ctx, obj, recurseTimes, key, kObjectType, desc, main);
      if (ctx.colors)
        ArrayPrototypePush.call(output, `\x1B[2m${value}\x1B[22m`);
      else
        ArrayPrototypePush.call(output, value);
    }
    ArrayPrototypePop.call(ctx.seen);
  } while (++depth !== 3);
}
function getPrefix(constructor, tag, fallback, size = "") {
  if (constructor === null) {
    if (tag !== "" && fallback !== tag)
      return `[${fallback}${size}: null prototype] [${tag}] `;
    return `[${fallback}${size}: null prototype] `;
  }
  if (tag !== "" && constructor !== tag)
    return `${constructor}${size} [${tag}] `;
  return `${constructor}${size} `;
}
function getKeys(value, showHidden) {
  let keys, symbols = ObjectGetOwnPropertySymbols(value);
  if (showHidden) {
    if (keys = ObjectGetOwnPropertyNames(value), symbols.length !== 0)
      ArrayPrototypePush.apply(keys, symbols);
  } else {
    try {
      keys = ObjectKeys(value);
    } catch (err) {
      assert(isNativeError(err) && err.name === "ReferenceError" && isModuleNamespaceObject(value)), keys = ObjectGetOwnPropertyNames(value);
    }
    if (symbols.length !== 0) {
      let filter = (key) => ObjectPrototypePropertyIsEnumerable.call(value, key);
      ArrayPrototypePush.apply(keys, ArrayPrototypeFilter.call(symbols, filter));
    }
  }
  return keys;
}
function getCtxStyle(value, constructor, tag) {
  let fallback = "";
  if (constructor === null) {
    if (fallback = internalGetConstructorName(value), fallback === tag)
      fallback = "Object";
  }
  return getPrefix(constructor, tag, fallback);
}
function formatProxy(ctx, proxy, recurseTimes) {
  if (recurseTimes > ctx.depth && ctx.depth !== null)
    return ctx.stylize("Proxy [Array]", "special");
  recurseTimes += 1, ctx.indentationLvl += 2;
  let res = [formatValue(ctx, proxy[0], recurseTimes), formatValue(ctx, proxy[1], recurseTimes)];
  return ctx.indentationLvl -= 2, reduceToSingleString(ctx, res, "", ["Proxy [", "]"], kArrayExtrasType, recurseTimes);
}
function formatValue(ctx, value, recurseTimes, typedArray) {
  if (typeof value !== "object" && typeof value !== "function" && !isUndetectableObject(value))
    return formatPrimitive(ctx.stylize, value, ctx);
  if (value === null)
    return ctx.stylize("null", "null");
  let context = value, proxy = getProxyDetails(value, !!ctx.showProxy);
  if (proxy !== void 0) {
    if (proxy === null || proxy[0] === null)
      return ctx.stylize("<Revoked Proxy>", "special");
    if (ctx.showProxy)
      return formatProxy(ctx, proxy, recurseTimes);
    value = proxy;
  }
  if (ctx.customInspect) {
    let maybeCustom = value[customInspectSymbol];
    if (typeof maybeCustom === "function" && maybeCustom !== inspect && Object.getOwnPropertyDescriptor(value, "constructor")?.value?.prototype !== value) {
      let depth = ctx.depth === null ? null : ctx.depth - recurseTimes, isCrossContext = proxy !== void 0 || !(context instanceof Object), ret = maybeCustom.call(context, depth, getUserOptions(ctx, isCrossContext), inspect);
      if (ret !== context) {
        if (typeof ret !== "string")
          return formatValue(ctx, ret, recurseTimes);
        return StringPrototypeReplaceAll.call(ret, `
`, `
${StringPrototypeRepeat.call(" ", ctx.indentationLvl)}`);
      }
    }
  }
  if (ctx.seen.includes(value)) {
    let index = 1;
    if (ctx.circular === void 0)
      ctx.circular = new SafeMap, ctx.circular.set(value, index);
    else if (index = ctx.circular.get(value), index === void 0)
      index = ctx.circular.size + 1, ctx.circular.set(value, index);
    return ctx.stylize(`[Circular *${index}]`, "special");
  }
  return formatRaw(ctx, value, recurseTimes, typedArray);
}
function formatRaw(ctx, value, recurseTimes, typedArray) {
  let keys, protoProps;
  if (ctx.showHidden && (recurseTimes <= ctx.depth || ctx.depth === null))
    protoProps = [];
  let constructor = getConstructorName(value, ctx, recurseTimes, protoProps);
  if (protoProps !== void 0 && protoProps.length === 0)
    protoProps = void 0;
  let tag = value[SymbolToStringTag];
  if (typeof tag !== "string" || tag !== "" && (ctx.showHidden ? ObjectPrototypeHasOwnProperty : ObjectPrototypePropertyIsEnumerable).call(value, SymbolToStringTag))
    tag = "";
  let base = "", formatter = getEmptyFormatArray, braces, extraKeys, noIterator = !0, i = 0, filter = ctx.showHidden ? 0 : 2, extrasType = kObjectType;
  if (SymbolIterator in value || constructor === null)
    if (noIterator = !1, $isJSArray(value)) {
      let prefix = constructor !== "Array" || tag !== "" ? getPrefix(constructor, tag, "Array", `(${value.length})`) : "";
      if (keys = getOwnNonIndexProperties(value, filter), braces = [`${prefix}[`, "]"], value.length === 0 && keys.length === 0 && protoProps === void 0)
        return `${braces[0]}]`;
      extrasType = kArrayExtrasType, formatter = formatArray;
    } else if (isSet(value)) {
      let size = SetPrototypeGetSize(value), prefix = getPrefix(constructor, tag, "Set", `(${size})`);
      keys = getKeys(value, ctx.showHidden);
      let entries = constructor !== null ? value : SetPrototypeValues.call(value);
      if (formatter = (ctx, ignored, recurseTimes) => {
        let output = formatSet(entries, ctx, ignored, recurseTimes);
        return output;
      }, size === 0 && keys.length === 0 && protoProps === void 0)
        return `${prefix}{}`;
      braces = [`${prefix}{`, "}"];
    } else if (isMap(value)) {
      let size = MapPrototypeGetSize(value), prefix = getPrefix(constructor, tag, "Map", `(${size})`);
      keys = getKeys(value, ctx.showHidden);
      let entries = constructor !== null ? value : MapPrototypeEntries.call(value);
      if (formatter = (ctx, ignored, recurseTimes) => {
        let output = formatMap(entries, ctx, ignored, recurseTimes);
        return output;
      }, size === 0 && keys.length === 0 && protoProps === void 0)
        return `${prefix}{}`;
      braces = [`${prefix}{`, "}"];
    } else if (isTypedArray(value)) {
      keys = getOwnNonIndexProperties(value, filter);
      let fallback = "";
      if (constructor === null)
        fallback = TypedArrayPrototypeGetSymbolToStringTag(value);
      let bound = constructor === null ? copyTypedArray(fallback, value) : value, size = TypedArrayPrototypeGetLength(value);
      if (braces = [`${getPrefix(constructor, tag, fallback, `(${size})`)}[`, "]"], value.length === 0 && keys.length === 0 && !ctx.showHidden)
        return `${braces[0]}]`;
      if (formatter = (ctx, ignored, recurseTimes) => {
        let output = formatTypedArray(bound, size, ctx, ignored, recurseTimes);
        return output;
      }, extrasType = kArrayExtrasType, ctx.showHidden)
        extraKeys = ["BYTES_PER_ELEMENT", "length", "byteLength", "byteOffset", "buffer"], typedArray = !0;
    } else if (isMapIterator(value)) {
      keys = getKeys(value, ctx.showHidden);
      let iteratorBraces = braces = getIteratorBraces("Map", tag);
      formatter = (ctx, value, recurseTimes) => {
        let output = formatIterator(iteratorBraces, ctx, value, recurseTimes);
        return output;
      };
    } else if (isSetIterator(value)) {
      keys = getKeys(value, ctx.showHidden);
      let iteratorBraces = braces = getIteratorBraces("Set", tag);
      formatter = (ctx, value, recurseTimes) => {
        let output = formatIterator(iteratorBraces, ctx, value, recurseTimes);
        return output;
      };
    } else
      noIterator = !0;
  if (noIterator)
    if (keys = getKeys(value, ctx.showHidden), braces = ["{", "}"], typeof value === "function") {
      if (base = getFunctionBase(ctx, value, constructor, tag), keys.length === 0 && protoProps === void 0)
        return ctx.stylize(base, "special");
    } else if (constructor === "Object") {
      if (isArgumentsObject(value))
        braces[0] = "[Arguments] {";
      else if (tag !== "")
        braces[0] = `${getPrefix(constructor, tag, "Object")}{`;
      if (keys.length === 0 && protoProps === void 0)
        return `${braces[0]}}`;
    } else if (isRegExp(value)) {
      base = RegExpPrototypeToString.call(constructor !== null ? value : new RegExp(value));
      let prefix = getPrefix(constructor, tag, "RegExp");
      if (prefix !== "RegExp ")
        base = `${prefix}${base}`;
      if (keys.length === 0 && protoProps === void 0 || recurseTimes > ctx.depth && ctx.depth !== null)
        return ctx.stylize(base, "regexp");
    } else if (isDate(value)) {
      base = NumberIsNaN(DatePrototypeGetTime.call(value)) ? DatePrototypeToString.call(value) : DatePrototypeToISOString.call(value);
      let prefix = getPrefix(constructor, tag, "Date");
      if (prefix !== "Date ")
        base = `${prefix}${base}`;
      if (keys.length === 0 && protoProps === void 0)
        return ctx.stylize(base, "date");
    } else if (isNativeError(value) || value instanceof Error) {
      if (base = formatError(value, constructor, tag, ctx, keys), keys.length === 0 && protoProps === void 0)
        return base;
    } else if (isAnyArrayBuffer(value)) {
      let arrayType = isArrayBuffer(value) ? "ArrayBuffer" : "SharedArrayBuffer", prefix = getPrefix(constructor, tag, arrayType);
      if (typedArray === void 0)
        formatter = formatArrayBuffer;
      else if (keys.length === 0 && protoProps === void 0)
        return prefix + `{ [byteLength]: ${formatNumber(ctx.stylize, value.byteLength, !1)} }`;
      braces[0] = `${prefix}{`, extraKeys = ["byteLength"];
    } else if (isDataView(value))
      braces[0] = `${getPrefix(constructor, tag, "DataView")}{`, extraKeys = ["byteLength", "byteOffset", "buffer"];
    else if (isPromise(value))
      braces[0] = `${getPrefix(constructor, tag, "Promise")}{`, formatter = formatPromise;
    else if (isWeakSet(value))
      braces[0] = `${getPrefix(constructor, tag, "WeakSet")}{`, formatter = ctx.showHidden ? formatWeakSet : formatWeakCollection;
    else if (isWeakMap(value))
      braces[0] = `${getPrefix(constructor, tag, "WeakMap")}{`, formatter = ctx.showHidden ? formatWeakMap : formatWeakCollection;
    else if (isModuleNamespaceObject(value)) {
      braces[0] = `${getPrefix(constructor, tag, "Module")}{`;
      let namespaceKeys = keys;
      formatter = (ctx, value, recurseTimes) => {
        let output = formatNamespaceObject(namespaceKeys, ctx, value, recurseTimes);
        return output;
      };
    } else if (isBoxedPrimitive(value)) {
      if (base = getBoxedBase(value, ctx, keys, constructor, tag), keys.length === 0 && protoProps === void 0)
        return base;
    } else {
      if (keys.length === 0 && protoProps === void 0) {
        if (isExternal(value))
          return ctx.stylize("[External: 0]", "special");
        return `${getCtxStyle(value, constructor, tag)}{}`;
      }
      braces[0] = `${getCtxStyle(value, constructor, tag)}{`;
    }
  if (recurseTimes > ctx.depth && ctx.depth !== null) {
    let constructorName = StringPrototypeSlice.call(getCtxStyle(value, constructor, tag), 0, -1);
    if (constructor !== null)
      constructorName = `[${constructorName}]`;
    return ctx.stylize(constructorName, "special");
  }
  recurseTimes += 1, ctx.seen.push(value), ctx.currentDepth = recurseTimes;
  let output, indentationLvl = ctx.indentationLvl;
  try {
    if (ctx.currentDepth > 1000)
      throw RangeError(ERROR_STACK_OVERFLOW_MSG);
    if (output = formatter(ctx, value, recurseTimes), extraKeys !== void 0)
      for (i = 0;i < extraKeys.length; i++) {
        let formatted;
        try {
          formatted = formatExtraProperties(ctx, value, recurseTimes, extraKeys[i], typedArray);
        } catch {
          let tempValue = { [extraKeys[i]]: value.buffer[extraKeys[i]] };
          formatted = formatExtraProperties(ctx, tempValue, recurseTimes, extraKeys[i], typedArray);
        }
        ArrayPrototypePush.call(output, formatted);
      }
    for (i = 0;i < keys.length; i++)
      ArrayPrototypePush.call(output, formatProperty(ctx, value, recurseTimes, keys[i], extrasType));
    if (protoProps !== void 0)
      ArrayPrototypePush.apply(output, protoProps);
  } catch (err) {
    if (err instanceof RangeError && err.message === ERROR_STACK_OVERFLOW_MSG) {
      let constructorName = StringPrototypeSlice.call(getCtxStyle(value, constructor, tag), 0, -1);
      return ctx.seen.pop(), ctx.indentationLvl = indentationLvl, ctx.stylize(`[${constructorName}: Inspection interrupted prematurely. Maximum call stack size exceeded.]`, "special");
    }
    throw new AssertionError("handleMaxCallStackSize assertion failed: " + String(err), !0);
  }
  let circular = ctx.circular;
  if (circular !== void 0) {
    let index = circular.get(value);
    if (index !== void 0)
      if (ctx.seenRefs ??= /* @__PURE__ */ new Set, !ctx.seenRefs.has(index)) {
        ctx.seenRefs.add(index);
        let reference = ctx.stylize(`<ref *${index}>`, "special");
        if (ctx.compact !== !0)
          base = base === "" ? reference : `${reference} ${base}`;
        else
          braces[0] = `${reference} ${braces[0]}`;
      } else {
        let reference = ctx.stylize(`[Circular *${index}]`, "special");
        return reference;
      }
  }
  ctx.seen.pop();
  let ctxSorted = ctx.sorted;
  if (ctxSorted) {
    let comparator = ctxSorted === !0 ? void 0 : ctxSorted;
    if (extrasType === kObjectType)
      ArrayPrototypeSort.call(output, comparator);
    else {
      let keysLength = keys.length;
      if (keysLength > 1) {
        let start = output.length - keysLength, sorted = ArrayPrototypeSort.call(ArrayPrototypeSlice.call(output, start), comparator);
        for (i = 0;i < keysLength; i++)
          output[start + i] = sorted[i];
      }
    }
  }
  let res = reduceToSingleString(ctx, output, base, braces, extrasType, recurseTimes, value), newLength = (ctx.budget[ctx.indentationLvl] || 0) + res.length;
  if (ctx.budget[ctx.indentationLvl] = newLength, newLength > 134217728)
    ctx.depth = -1;
  return res;
}
function copyTypedArray(name, value) {
  switch (name) {
    case "Uint8Array":
      return new Uint8Array(value);
    case "Uint8ClampedArray":
      return new Uint8ClampedArray(value);
    case "Uint16Array":
      return new Uint16Array(value);
    case "Uint32Array":
      return new Uint32Array(value);
    case "Int8Array":
      return new Int8Array(value);
    case "Int16Array":
      return new Int16Array(value);
    case "Int32Array":
      return new Int32Array(value);
    case "Float16Array":
      return new Float16Array(value);
    case "Float32Array":
      return new Float32Array(value);
    case "Float64Array":
      return new Float64Array(value);
    case "BigUint64Array":
      return new BigUint64Array(value);
    case "BigInt64Array":
      return new BigInt64Array(value);
  }
}
function getIteratorBraces(type, tag) {
  if (tag !== `${type} Iterator`) {
    if (tag !== "")
      tag += "] [";
    tag += `${type} Iterator`;
  }
  return [`[${tag}] {`, "}"];
}
function getBoxedBase(value, ctx, keys, constructor, tag) {
  let fn, type;
  if (isNumberObject(value))
    fn = NumberPrototypeValueOf, type = "Number";
  else if (isStringObject(value))
    fn = StringPrototypeValueOf, type = "String", keys.splice(0, value.length);
  else if (isBooleanObject(value))
    fn = BooleanPrototypeValueOf, type = "Boolean";
  else if (isBigIntObject(value))
    fn = BigIntPrototypeValueOf, type = "BigInt";
  else
    fn = SymbolPrototypeValueOf, type = "Symbol";
  let base = `[${type}`;
  if (type !== constructor)
    if (constructor === null)
      base += " (null prototype)";
    else
      base += ` (${constructor})`;
  if (base += `: ${formatPrimitive(stylizeNoColor, fn.call(value), ctx)}]`, tag !== "" && tag !== constructor)
    base += ` [${tag}]`;
  if (keys.length !== 0 || ctx.stylize === stylizeNoColor)
    return base;
  return ctx.stylize(base, StringPrototypeToLowerCase.call(type));
}
function getClassBase(value, constructor, tag) {
  let base = `class ${ObjectPrototypeHasOwnProperty.call(value, "name") && value.name || "(anonymous)"}`;
  if (constructor !== "Function" && constructor !== null)
    base += ` [${constructor}]`;
  if (tag !== "" && constructor !== tag)
    base += ` [${tag}]`;
  if (constructor !== null) {
    let superName = ObjectGetPrototypeOf(value).name;
    if (superName)
      base += ` extends ${superName}`;
  } else
    base += " extends [null prototype]";
  return `[${base}]`;
}
function getFunctionBase(ctx, value, constructor, tag) {
  let stringified = FunctionPrototypeToString.call(value);
  if (StringPrototypeStartsWith.call(stringified, "class") && stringified[stringified.length - 1] === "}") {
    let slice = StringPrototypeSlice.call(stringified, 5, -1), bracketIndex = StringPrototypeIndexOf.call(slice, "{");
    if (bracketIndex !== -1 && (!StringPrototypeIncludes.call(StringPrototypeSlice.call(slice, 0, bracketIndex), "(") || RegExpPrototypeExec.call(classRegExp, RegExpPrototypeSymbolReplace.call(stripCommentsRegExp, slice)) !== null))
      return getClassBase(value, constructor, tag);
  }
  let type = "Function";
  if (isGeneratorFunction(value))
    type = `Generator${type}`;
  if (isAsyncFunction(value))
    type = `Async${type}`;
  let base = `[${type}`;
  if (constructor === null)
    base += " (null prototype)";
  if (value.name === "")
    base += " (anonymous)";
  else
    base += `: ${typeof value.name === "string" ? value.name : formatValue(ctx, value.name)}`;
  if (base += "]", constructor !== type && constructor !== null)
    base += ` ${constructor}`;
  if (tag !== "" && constructor !== tag)
    base += ` [${tag}]`;
  return base;
}
function identicalSequenceRange(a, b) {
  for (let i = 0;i < a.length - 3; i++) {
    let pos = ArrayPrototypeIndexOf.call(b, a[i]);
    if (pos !== -1) {
      let rest = b.length - pos;
      if (rest > 3) {
        let len = 1, maxLen = $min(a.length - i, rest);
        while (maxLen > len && a[i + len] === b[pos + len])
          len++;
        if (len > 3)
          return { len, offset: i };
      }
    }
  }
  return { len: 0, offset: 0 };
}
function getStackString(error) {
  return error.stack ? String(error.stack) : ErrorPrototypeToString.call(error);
}
function getStackFrames(ctx, err, stack) {
  let frames = StringPrototypeSplit.call(stack, `
`), cause;
  try {
    ({ cause } = err);
  } catch {}
  if (cause != null && (isNativeError(cause) || cause instanceof Error)) {
    let causeStack = getStackString(cause), causeStackStart = StringPrototypeIndexOf.call(causeStack, `
    at`);
    if (causeStackStart !== -1) {
      let causeFrames = StringPrototypeSplit.call(StringPrototypeSlice.call(causeStack, causeStackStart + 1), `
`), { len, offset } = identicalSequenceRange(frames, causeFrames);
      if (len > 0) {
        let skipped = len - 2, msg = `    ... ${skipped} lines matching cause stack trace ...`;
        frames.splice(offset + 1, skipped, ctx.stylize(msg, "undefined"));
      }
    }
  }
  return frames;
}
function improveStack(stack, constructor, name, tag) {
  let len = name.length;
  if (constructor === null || StringPrototypeEndsWith.call(name, "Error") && StringPrototypeStartsWith.call(stack, name) && (stack.length === len || stack[len] === ":" || stack[len] === `
`)) {
    let fallback = "Error";
    if (constructor === null)
      fallback = (RegExpPrototypeExec.call(/^([A-Z][a-z_ A-Z0-9[\]()-]+)(?::|\n {4}at)/, stack) || RegExpPrototypeExec.call(/^([a-z_A-Z0-9-]*Error)$/, stack))?.[1] || "", len = fallback.length, fallback ||= "Error";
    let prefix = StringPrototypeSlice.call(getPrefix(constructor, tag, fallback), 0, -1);
    if (name !== prefix)
      if (StringPrototypeIncludes.call(prefix, name))
        if (len === 0)
          stack = `${prefix}: ${stack}`;
        else
          stack = `${prefix}${StringPrototypeSlice.call(stack, len)}`;
      else
        stack = `${prefix} [${name}]${StringPrototypeSlice.call(stack, len)}`;
  }
  return stack;
}
function removeDuplicateErrorKeys(ctx, keys, err, stack) {
  if (!ctx.showHidden && keys.length !== 0)
    for (let name of ["name", "message", "stack"]) {
      let index = ArrayPrototypeIndexOf.call(keys, name);
      if (index !== -1 && StringPrototypeIncludes.call(stack, err[name]))
        ArrayPrototypeSplice.call(keys, index, 1);
    }
}
function markNodeModules(ctx, line) {
  let tempLine = "", nodeModule, pos = 0;
  while ((nodeModule = nodeModulesRegExp.exec(line)) !== null)
    tempLine += StringPrototypeSlice.call(line, pos, nodeModule.index + 14), tempLine += ctx.stylize(nodeModule[1], "module"), pos = nodeModule.index + nodeModule[0].length;
  if (pos !== 0)
    line = tempLine + StringPrototypeSlice.call(line, pos);
  return line;
}
function markCwd(ctx, line, workingDirectory) {
  let cwdStartPos = StringPrototypeIndexOf.call(line, workingDirectory), tempLine = "", cwdLength = workingDirectory.length;
  if (cwdStartPos !== -1) {
    if (StringPrototypeSlice.call(line, cwdStartPos - 7, cwdStartPos) === "file://")
      cwdLength += 7, cwdStartPos -= 7;
    let start = line[cwdStartPos - 1] === "(" ? cwdStartPos - 1 : cwdStartPos, end = start !== cwdStartPos && StringPrototypeEndsWith.call(line, ")") ? -1 : line.length, workingDirectoryEndPos = cwdStartPos + cwdLength + 1, cwdSlice = StringPrototypeSlice.call(line, start, workingDirectoryEndPos);
    if (tempLine += StringPrototypeSlice.call(line, 0, start), tempLine += ctx.stylize(cwdSlice, "undefined"), tempLine += StringPrototypeSlice.call(line, workingDirectoryEndPos, end), end === -1)
      tempLine += ctx.stylize(")", "undefined");
  } else
    tempLine += line;
  return tempLine;
}
function safeGetCWD() {
  let workingDirectory;
  try {
    workingDirectory = process.cwd();
  } catch {
    return;
  }
  return workingDirectory;
}
function formatError(err, constructor, tag, ctx, keys) {
  let name = err.name != null ? String(err.name) : "Error", stack = getStackString(err);
  if (stack = stack.replace(/^Error: /, `${name}${err.message ? ": " : ""}`), removeDuplicateErrorKeys(ctx, keys, err, stack), "cause" in err && (keys.length === 0 || !ArrayPrototypeIncludes.call(keys, "cause")))
    ArrayPrototypePush.call(keys, "cause");
  if ($isJSArray(err.errors) && (keys.length === 0 || !ArrayPrototypeIncludes.call(keys, "errors")))
    ArrayPrototypePush.call(keys, "errors");
  stack = improveStack(stack, constructor, name, tag);
  let pos = err.message && StringPrototypeIndexOf.call(stack, err.message) || -1;
  if (pos !== -1)
    pos += err.message.length;
  let stackStart = StringPrototypeIndexOf.call(stack, `
    at`, pos);
  if (stackStart === -1)
    stack = `[${stack}]`;
  else {
    let newStack = StringPrototypeSlice.call(stack, 0, stackStart), stackFramePart = StringPrototypeSlice.call(stack, stackStart + 1), lines = getStackFrames(ctx, err, stackFramePart);
    if (ctx.colors) {
      let workingDirectory = safeGetCWD(), esmWorkingDirectory;
      for (let line of lines) {
        let core = RegExpPrototypeExec.call(coreModuleRegExp, line);
        if (core !== null && (StringPrototypeStartsWith.call(core[1], "internal/") || ArrayPrototypeIncludes.call(require("module").builtinModules, core[1])))
          newStack += `
${ctx.stylize(line, "undefined")}`;
        else {
          if (newStack += `
`, line = markNodeModules(ctx, line), workingDirectory !== void 0) {
            let newLine = markCwd(ctx, line, workingDirectory);
            if (newLine === line)
              esmWorkingDirectory ??= require("url").pathToFileURL(workingDirectory).href, newLine = markCwd(ctx, line, esmWorkingDirectory);
            line = newLine;
          }
          newStack += line;
        }
      }
    } else
      newStack += `
${ArrayPrototypeJoin.call(lines, `
`)}`;
    stack = newStack;
  }
  let indentationLvl = ctx.indentationLvl;
  if (indentationLvl !== 0) {
    let indentation = StringPrototypeRepeat.call(" ", indentationLvl);
    stack = StringPrototypeReplaceAll.call(stack, `
`, `
${indentation}`);
  }
  return stack;
}
function groupArrayElements(ctx, output, value) {
  let totalLength = 0, maxLength = 0, i = 0, outputLength = output.length;
  if (ctx.maxArrayLength < output.length)
    outputLength--;
  let separatorSpace = 2, dataLen = Array(outputLength);
  for (;i < outputLength; i++) {
    let len = getStringWidth(output[i], ctx.colors);
    if (dataLen[i] = len, totalLength += len + separatorSpace, maxLength < len)
      maxLength = len;
  }
  let actualMax = maxLength + separatorSpace, { indentationLvl, breakLength } = ctx;
  if (actualMax * 3 + indentationLvl < breakLength && (totalLength / actualMax > 5 || maxLength <= 6)) {
    let averageBias = MathSqrt(actualMax - totalLength / output.length), biasedMax = MathMax(actualMax - 3 - averageBias, 1), columns = $min(MathRound(MathSqrt(2.5 * biasedMax * outputLength) / biasedMax), MathFloor((breakLength - indentationLvl) / actualMax), ctx.compact * 4, 15);
    if (columns <= 1)
      return output;
    let tmp = [], maxLineLength = [];
    for (let i = 0;i < columns; i++) {
      let lineMaxLength = 0;
      for (let j = i;j < output.length; j += columns)
        if (dataLen[j] > lineMaxLength)
          lineMaxLength = dataLen[j];
      lineMaxLength += separatorSpace, maxLineLength[i] = lineMaxLength;
    }
    let order = StringPrototypePadStart;
    if (value !== void 0) {
      for (let i = 0;i < output.length; i++)
        if (typeof value[i] !== "number" && typeof value[i] !== "bigint") {
          order = StringPrototypePadEnd;
          break;
        }
    }
    for (let i = 0;i < outputLength; i += columns) {
      let max = $min(i + columns, outputLength), str = "", j = i;
      for (;j < max - 1; j++) {
        let padding = maxLineLength[j - i] + output[j].length - dataLen[j];
        str += order.call(`${output[j]}, `, padding, " ");
      }
      if (order === StringPrototypePadStart) {
        let padding = maxLineLength[j - i] + output[j].length - dataLen[j] - separatorSpace;
        str += StringPrototypePadStart.call(output[j], padding, " ");
      } else
        str += output[j];
      ArrayPrototypePush.call(tmp, str);
    }
    if (ctx.maxArrayLength < output.length)
      ArrayPrototypePush.call(tmp, output[outputLength]);
    output = tmp;
  }
  return output;
}
function addNumericSeparator(integerString) {
  let result = "", i = integerString.length, start = integerString[0] === "-" ? 1 : 0;
  for (;i >= start + 4; i -= 3)
    result = `_${StringPrototypeSlice.call(integerString, i - 3, i)}${result}`;
  return i === integerString.length ? integerString : `${StringPrototypeSlice.call(integerString, 0, i)}${result}`;
}
function addNumericSeparatorEnd(integerString) {
  let result = "", i = 0;
  for (;i < integerString.length - 3; i += 3)
    result += `${StringPrototypeSlice.call(integerString, i, i + 3)}_`;
  return i === 0 ? integerString : `${result}${StringPrototypeSlice.call(integerString, i)}`;
}
var remainingText = (remaining) => `... ${remaining} more item${remaining > 1 ? "s" : ""}`;
function formatNumber(fn, number, numericSeparator) {
  if (!numericSeparator) {
    if (ObjectIs(number, -0))
      return fn("-0", "number");
    return fn(`${number}`, "number");
  }
  let integer = MathTrunc(number), string = String(integer);
  if (integer === number) {
    if (!NumberIsFinite(number) || StringPrototypeIncludes.call(string, "e"))
      return fn(string, "number");
    return fn(`${addNumericSeparator(string)}`, "number");
  }
  if (NumberIsNaN(number))
    return fn(string, "number");
  return fn(`${addNumericSeparator(string)}.${addNumericSeparatorEnd(StringPrototypeSlice.call(String(number), string.length + 1))}`, "number");
}
function formatBigInt(fn, bigint, numericSeparator) {
  let string = String(bigint);
  if (!numericSeparator)
    return fn(`${string}n`, "bigint");
  return fn(`${addNumericSeparator(string)}n`, "bigint");
}
function formatPrimitive(fn, value, ctx) {
  if (typeof value === "string") {
    let trailer = "", maxStringLength = ctx.maxStringLength, valueLength = value.length;
    if (valueLength > maxStringLength) {
      let remaining = valueLength - maxStringLength;
      value = StringPrototypeSlice.call(value, 0, maxStringLength), valueLength = value.length, trailer = `... ${remaining} more character${remaining > 1 ? "s" : ""}`;
    }
    let indentationLvl = ctx.indentationLvl;
    if (ctx.compact !== !0 && valueLength > kMinLineLength && valueLength > ctx.breakLength - indentationLvl - 4)
      return ArrayPrototypeJoin.call(ArrayPrototypeMap.call(extractedSplitNewLines(value), (line) => fn(strEscape(line), "string")), ` +
${StringPrototypeRepeat.call(" ", indentationLvl + 2)}`) + trailer;
    return fn(strEscape(value), "string") + trailer;
  }
  if (typeof value === "number")
    return formatNumber(fn, value, ctx.numericSeparator);
  if (typeof value === "bigint")
    return formatBigInt(fn, value, ctx.numericSeparator);
  if (typeof value === "boolean")
    return fn(`${value}`, "boolean");
  if (typeof value > "u")
    return fn("undefined", "undefined");
  return fn(SymbolPrototypeToString.call(value), "symbol");
}
function formatNamespaceObject(keys, ctx, value, recurseTimes) {
  let output = Array(keys.length);
  for (let i = 0;i < keys.length; i++)
    try {
      output[i] = formatProperty(ctx, value, recurseTimes, keys[i], kObjectType);
    } catch (err) {
      assert(isNativeError(err) && err.name === "ReferenceError");
      let tmp = { [keys[i]]: "" };
      output[i] = formatProperty(ctx, tmp, recurseTimes, keys[i], kObjectType);
      let pos = StringPrototypeLastIndexOf.call(output[i], " ");
      output[i] = StringPrototypeSlice.call(output[i], 0, pos + 1) + ctx.stylize("<uninitialized>", "special");
    }
  return keys.length = 0, output;
}
function formatSpecialArray(ctx, value, recurseTimes, maxLength, output, i) {
  let keys = ObjectKeys(value), index = i;
  for (;i < keys.length && output.length < maxLength; i++) {
    let key = keys[i], tmp = +key;
    if (tmp > 4294967294)
      break;
    if (`${index}` !== key) {
      if (RegExpPrototypeExec.call(numberRegExp, key) === null)
        break;
      let emptyItems = tmp - index, ending = emptyItems > 1 ? "s" : "", message = `<${emptyItems} empty item${ending}>`;
      if (ArrayPrototypePush.call(output, ctx.stylize(message, "undefined")), index = tmp, output.length === maxLength)
        break;
    }
    ArrayPrototypePush.call(output, formatProperty(ctx, value, recurseTimes, key, kArrayType)), index++;
  }
  let remaining = value.length - index;
  if (output.length !== maxLength) {
    if (remaining > 0) {
      let ending = remaining > 1 ? "s" : "", message = `<${remaining} empty item${ending}>`;
      ArrayPrototypePush.call(output, ctx.stylize(message, "undefined"));
    }
  } else if (remaining > 0)
    ArrayPrototypePush.call(output, remainingText(remaining));
  return output;
}
function hexSlice(buf, start = 0, end) {
  return ArrayPrototypeJoin.call(ArrayPrototypeMap.call(buf.slice(start, end), (x) => ("00" + x.toString(16)).slice(-2)), "");
}
function formatArrayBuffer(ctx, value) {
  let buffer;
  try {
    buffer = new Uint8Array(value);
  } catch {
    return [ctx.stylize("(detached)", "special")];
  }
  let str = StringPrototypeTrim.call(RegExpPrototypeSymbolReplace.call(/(.{2})/g, hexSlice(buffer, 0, $min(ctx.maxArrayLength, buffer.length)), "$1 ")), remaining = buffer.length - ctx.maxArrayLength;
  if (remaining > 0)
    str += ` ... ${remaining} more byte${remaining > 1 ? "s" : ""}`;
  return [`${ctx.stylize("[Uint8Contents]", "special")}: <${str}>`];
}
function formatArray(ctx, value, recurseTimes) {
  let valLen = value.length, len = $min(MathMax(0, ctx.maxArrayLength), valLen), remaining = valLen - len, output = [];
  for (let i = 0;i < len; i++) {
    if (!ObjectPrototypeHasOwnProperty.call(value, i))
      return formatSpecialArray(ctx, value, recurseTimes, len, output, i);
    ArrayPrototypePush.call(output, formatProperty(ctx, value, recurseTimes, i, kArrayType));
  }
  if (remaining > 0)
    ArrayPrototypePush.call(output, remainingText(remaining));
  return output;
}
function formatTypedArray(value, length, ctx, _ignored, _recurseTimes) {
  if (Buffer.isBuffer(value)) {
    let INSPECT_MAX_BYTES = require("buffer").INSPECT_MAX_BYTES;
    ctx.maxArrayLength = $min(ctx.maxArrayLength, INSPECT_MAX_BYTES);
  }
  let maxLength = $min(MathMax(0, ctx.maxArrayLength), length), remaining = value.length - maxLength, output = Array(maxLength), elementFormatter = value.length > 0 && typeof value[0] === "number" ? formatNumber : formatBigInt;
  for (let i = 0;i < maxLength; ++i)
    output[i] = elementFormatter(ctx.stylize, value[i], ctx.numericSeparator);
  if (remaining > 0)
    output[maxLength] = remainingText(remaining);
  return output;
}
function formatSet(value, ctx, ignored, recurseTimes) {
  let length = value.size, maxLength = $min(MathMax(0, ctx.maxArrayLength), length), remaining = length - maxLength, output = [];
  ctx.indentationLvl += 2;
  let i = 0;
  for (let v of value) {
    if (i >= maxLength)
      break;
    ArrayPrototypePush.call(output, formatValue(ctx, v, recurseTimes)), i++;
  }
  if (remaining > 0)
    ArrayPrototypePush.call(output, remainingText(remaining));
  return ctx.indentationLvl -= 2, output;
}
function formatMap(value, ctx, ignored, recurseTimes) {
  let length = value.size, maxLength = $min(MathMax(0, ctx.maxArrayLength), length), remaining = length - maxLength, output = [];
  ctx.indentationLvl += 2;
  let i = 0;
  for (let { 0: k, 1: v } of value) {
    if (i >= maxLength)
      break;
    ArrayPrototypePush.call(output, `${formatValue(ctx, k, recurseTimes)} => ${formatValue(ctx, v, recurseTimes)}`), i++;
  }
  if (remaining > 0)
    ArrayPrototypePush.call(output, remainingText(remaining));
  return ctx.indentationLvl -= 2, output;
}
function formatSetIterInner(ctx, recurseTimes, entries, state) {
  let maxArrayLength = MathMax(ctx.maxArrayLength, 0), maxLength = $min(maxArrayLength, entries.length), output = Array(maxLength);
  ctx.indentationLvl += 2;
  for (let i = 0;i < maxLength; i++)
    output[i] = formatValue(ctx, entries[i], recurseTimes);
  if (ctx.indentationLvl -= 2, state === kWeak && !ctx.sorted)
    ArrayPrototypeSort.call(output);
  let remaining = entries.length - maxLength;
  if (remaining > 0)
    ArrayPrototypePush.call(output, remainingText(remaining));
  return output;
}
function formatMapIterInner(ctx, recurseTimes, entries, state) {
  let maxArrayLength = MathMax(ctx.maxArrayLength, 0), len = entries.length / 2, remaining = len - maxArrayLength, maxLength = $min(maxArrayLength, len), output = Array(maxLength), i = 0;
  if (ctx.indentationLvl += 2, state === kWeak) {
    for (;i < maxLength; i++) {
      let pos = i * 2;
      output[i] = `${formatValue(ctx, entries[pos], recurseTimes)} => ${formatValue(ctx, entries[pos + 1], recurseTimes)}`;
    }
    if (!ctx.sorted)
      ArrayPrototypeSort.call(output);
  } else
    for (;i < maxLength; i++) {
      let pos = i * 2, res = [formatValue(ctx, entries[pos], recurseTimes), formatValue(ctx, entries[pos + 1], recurseTimes)];
      output[i] = reduceToSingleString(ctx, res, "", ["[", "]"], kArrayExtrasType, recurseTimes);
    }
  if (ctx.indentationLvl -= 2, remaining > 0)
    ArrayPrototypePush.call(output, remainingText(remaining));
  return output;
}
function formatWeakCollection(ctx) {
  return [ctx.stylize("<items unknown>", "special")];
}
function formatWeakSet(ctx, value, recurseTimes) {
  let entries = previewEntries(value);
  return formatSetIterInner(ctx, recurseTimes, entries, kWeak);
}
function formatWeakMap(ctx, value, recurseTimes) {
  let entries = previewEntries(value);
  return formatMapIterInner(ctx, recurseTimes, entries, kWeak);
}
function formatIterator(braces, ctx, value, recurseTimes) {
  let { 0: entries, 1: isKeyValue } = previewEntries(value, !0);
  if (isKeyValue)
    return braces[0] = RegExpPrototypeSymbolReplace.call(/ Iterator] {$/, braces[0], " Entries] {"), formatMapIterInner(ctx, recurseTimes, entries, kMapEntries);
  return formatSetIterInner(ctx, recurseTimes, entries, kIterator);
}
function formatPromise(ctx, value, recurseTimes) {
  let output, { 0: state, 1: result } = getPromiseDetails(value);
  if (state === kPending)
    output = [ctx.stylize("<pending>", "special")];
  else {
    ctx.indentationLvl += 2;
    let str = formatValue(ctx, result, recurseTimes);
    ctx.indentationLvl -= 2, output = [state === kRejected ? `${ctx.stylize("<rejected>", "special")} ${str}` : str];
  }
  return output;
}
function formatExtraProperties(ctx, value, recurseTimes, key, typedArray) {
  ctx.indentationLvl += 2;
  let str = formatValue(ctx, value[key], recurseTimes, typedArray);
  return ctx.indentationLvl -= 2, `${ctx.stylize(`[${key}]`, "string")}: ${str}`;
}
function formatProperty(ctx, value, recurseTimes, key, type, desc, original = value) {
  let name, str, extra = " ";
  desc ||= ObjectGetOwnPropertyDescriptor(value, key) || { value: value[key], enumerable: !0 };
  let descValue = desc.value, descGet;
  if (descValue !== void 0) {
    let diff = ctx.compact !== !0 || type !== kObjectType ? 2 : 3;
    if (ctx.indentationLvl += diff, str = formatValue(ctx, descValue, recurseTimes), diff === 3 && ctx.breakLength < getStringWidth(str, ctx.colors))
      extra = `
${StringPrototypeRepeat.call(" ", ctx.indentationLvl)}`;
    ctx.indentationLvl -= diff;
  } else if ((descGet = desc.get) !== void 0) {
    let label = desc.set !== void 0 ? "Getter/Setter" : "Getter", s = ctx.stylize, sp = "special";
    if (ctx.getters && (ctx.getters === !0 || ctx.getters === "get" && desc.set === void 0 || ctx.getters === "set" && desc.set !== void 0))
      try {
        let tmp = descGet.call(original);
        if (ctx.indentationLvl += 2, tmp === null)
          str = `${s(`[${label}:`, "special")} ${s("null", "null")}${s("]", "special")}`;
        else if (typeof tmp === "object")
          str = `${s(`[${label}]`, "special")} ${formatValue(ctx, tmp, recurseTimes)}`;
        else {
          let primitive = formatPrimitive(s, tmp, ctx);
          str = `${s(`[${label}:`, "special")} ${primitive}${s("]", "special")}`;
        }
        ctx.indentationLvl -= 2;
      } catch (err) {
        let message = `<Inspection threw (${err.message})>`;
        str = `${s(`[${label}:`, "special")} ${message}${s("]", "special")}`;
      }
    else
      str = ctx.stylize(`[${label}]`, "special");
  } else if (desc.set !== void 0)
    str = ctx.stylize("[Setter]", "special");
  else
    str = ctx.stylize("undefined", "undefined");
  if (type === kArrayType)
    return str;
  if (typeof key === "symbol") {
    let tmp = RegExpPrototypeSymbolReplace.call(strEscapeSequencesReplacer, SymbolPrototypeToString.call(key), escapeFn);
    name = ctx.stylize(tmp, "symbol");
  } else if (RegExpPrototypeExec.call(keyStrRegExp, key) !== null)
    name = key === "__proto__" ? "['__proto__']" : ctx.stylize(key, "name");
  else
    name = ctx.stylize(strEscape(key), "string");
  if (desc.enumerable === !1)
    name = `[${name}]`;
  return `${name}:${extra}${str}`;
}
function isBelowBreakLength(ctx, output, start, base) {
  let totalLength = output.length + start;
  if (totalLength + output.length > ctx.breakLength)
    return !1;
  for (let i = 0;i < output.length; i++) {
    if (ctx.colors)
      totalLength += StringPrototypeReplaceAll.call(output[i], /\u001B\[\d\d?m/g, "").length;
    else
      totalLength += output[i].length;
    if (totalLength > ctx.breakLength)
      return !1;
  }
  return base === "" || !StringPrototypeIncludes.call(base, `
`);
}
function reduceToSingleString(ctx, output, base, braces, extrasType, recurseTimes, value) {
  let compact = ctx.compact;
  if (compact !== !0) {
    if (typeof compact === "number" && compact >= 1) {
      let entries = output.length;
      if (extrasType === kArrayExtrasType && entries > 6)
        output = groupArrayElements(ctx, output, value);
      let outputLength;
      if (ctx.currentDepth - recurseTimes < compact && entries === (outputLength = output.length)) {
        let start = outputLength + ctx.indentationLvl + braces[0].length + base.length + 10;
        if (isBelowBreakLength(ctx, output, start, base)) {
          let joinedOutput = ArrayPrototypeJoin.call(output, ", ");
          if (!StringPrototypeIncludes.call(joinedOutput, `
`))
            return `${base ? `${base} ` : ""}${braces[0]} ${joinedOutput} ${braces[1]}`;
        }
      }
    }
    let indentation = `
${StringPrototypeRepeat.call(" ", ctx.indentationLvl)}`;
    return `${base ? `${base} ` : ""}${braces[0]}${indentation}  ${ArrayPrototypeJoin.call(output, `,${indentation}  `)}${indentation}${braces[1]}`;
  }
  if (isBelowBreakLength(ctx, output, 0, base))
    return `${braces[0]}${base ? ` ${base}` : ""} ${ArrayPrototypeJoin.call(output, ", ")} ` + braces[1];
  let indentation = StringPrototypeRepeat.call(" ", ctx.indentationLvl), ln = base === "" && braces[0].length === 1 ? " " : `${base ? ` ${base}` : ""}
${indentation}  `;
  return `${braces[0]}${ln}${ArrayPrototypeJoin.call(output, `,
${indentation}  `)} ${braces[1]}`;
}
function returnFalse() {
  return !1;
}
function hasBuiltInToString(value) {
  let proxyTarget = getProxyDetails(value, !1);
  if (proxyTarget !== void 0) {
    if (proxyTarget === null)
      return !0;
    return hasBuiltInToString(proxyTarget);
  }
  let hasOwnToString = ObjectPrototypeHasOwnProperty, hasOwnToPrimitive = ObjectPrototypeHasOwnProperty;
  if (typeof value.toString !== "function") {
    if (typeof value[SymbolToPrimitive] !== "function")
      return !0;
    else if (ObjectPrototypeHasOwnProperty.call(value, SymbolToPrimitive))
      return !1;
    hasOwnToString = returnFalse;
  } else if (ObjectPrototypeHasOwnProperty.call(value, "toString"))
    return !1;
  else if (typeof value[SymbolToPrimitive] !== "function")
    hasOwnToPrimitive = returnFalse;
  else if (ObjectPrototypeHasOwnProperty.call(value, SymbolToPrimitive))
    return !1;
  let pointer = value;
  do
    pointer = ObjectGetPrototypeOf(pointer);
  while (!hasOwnToString.call(pointer, "toString") && !hasOwnToPrimitive.call(pointer, SymbolToPrimitive));
  let descriptor = ObjectGetOwnPropertyDescriptor(pointer, "constructor");
  return descriptor !== void 0 && typeof descriptor.value === "function" && builtInObjects.has(descriptor.value.name);
}
var firstErrorLine = (error) => StringPrototypeSplit.call(error.message, `
`, 1)[0], CIRCULAR_ERROR_MESSAGE;
function tryStringify(arg) {
  try {
    return JSONStringify(arg);
  } catch (err) {
    if (!CIRCULAR_ERROR_MESSAGE)
      try {
        let a = {};
        a.a = a, JSONStringify(a);
      } catch (circularError) {
        CIRCULAR_ERROR_MESSAGE = firstErrorLine(circularError);
      }
    if (err.name === "TypeError" && firstErrorLine(err) === CIRCULAR_ERROR_MESSAGE)
      return "[Circular]";
    throw err;
  }
}
function format(...args) {
  return formatWithOptionsInternal(void 0, args);
}
function formatWithOptions(inspectOptions, ...args) {
  return validateObject(inspectOptions, "inspectOptions", kValidateObjectAllowArray), formatWithOptionsInternal(inspectOptions, args);
}
function formatNumberNoColor(number, options) {
  return formatNumber(stylizeNoColor, number, options?.numericSeparator ?? inspectDefaultOptions.numericSeparator);
}
function formatBigIntNoColor(bigint, options) {
  return formatBigInt(stylizeNoColor, bigint, options?.numericSeparator ?? inspectDefaultOptions.numericSeparator);
}
function formatWithOptionsInternal(inspectOptions, args) {
  let first = args[0], a = 0, str = "", join = "";
  if (typeof first === "string") {
    if (args.length === 1)
      return first;
    let tempStr, lastPos = 0;
    for (let i = 0;i < first.length - 1; i++)
      if (StringPrototypeCharCodeAt.call(first, i) === 37) {
        let nextChar = StringPrototypeCharCodeAt.call(first, ++i);
        if (a + 1 !== args.length) {
          switch (nextChar) {
            case 115: {
              let tempArg = args[++a];
              if (typeof tempArg === "number")
                tempStr = formatNumberNoColor(tempArg, inspectOptions);
              else if (typeof tempArg === "bigint")
                tempStr = formatBigIntNoColor(tempArg, inspectOptions);
              else if (typeof tempArg !== "object" || tempArg === null || !hasBuiltInToString(tempArg))
                tempStr = String(tempArg);
              else
                tempStr = inspect(tempArg, {
                  ...inspectOptions,
                  compact: 3,
                  colors: !1,
                  depth: 0
                });
              break;
            }
            case 106:
              tempStr = tryStringify(args[++a]);
              break;
            case 100: {
              let tempNum = args[++a];
              if (typeof tempNum === "bigint")
                tempStr = formatBigIntNoColor(tempNum, inspectOptions);
              else if (typeof tempNum === "symbol")
                tempStr = "NaN";
              else
                tempStr = formatNumberNoColor(Number(tempNum), inspectOptions);
              break;
            }
            case 79:
              tempStr = inspect(args[++a], inspectOptions);
              break;
            case 111:
              tempStr = inspect(args[++a], {
                ...inspectOptions,
                showHidden: !0,
                showProxy: !0,
                depth: 4
              });
              break;
            case 105: {
              let tempInteger = args[++a];
              if (typeof tempInteger === "bigint")
                tempStr = formatBigIntNoColor(tempInteger, inspectOptions);
              else if (typeof tempInteger === "symbol")
                tempStr = "NaN";
              else
                tempStr = formatNumberNoColor(NumberParseInt(tempInteger), inspectOptions);
              break;
            }
            case 102: {
              let tempFloat = args[++a];
              if (typeof tempFloat === "symbol")
                tempStr = "NaN";
              else
                tempStr = formatNumberNoColor(NumberParseFloat(tempFloat), inspectOptions);
              break;
            }
            case 99:
              a += 1, tempStr = "";
              break;
            case 37:
              str += StringPrototypeSlice.call(first, lastPos, i), lastPos = i + 1;
              continue;
            default:
              continue;
          }
          if (lastPos !== i - 1)
            str += StringPrototypeSlice.call(first, lastPos, i - 1);
          str += tempStr, lastPos = i + 1;
        } else if (nextChar === 37)
          str += StringPrototypeSlice.call(first, lastPos, i), lastPos = i + 1;
      }
    if (lastPos !== 0) {
      if (a++, join = " ", lastPos < first.length)
        str += StringPrototypeSlice.call(first, lastPos);
    }
  }
  while (a < args.length) {
    let value = args[a];
    str += join, str += typeof value !== "string" ? inspect(value, inspectOptions) : value, join = " ", a++;
  }
  return str;
}
var { widthOfComposed } = binding;
function getStringWidth(str, removeControlChars = !0) {
  if (removeControlChars)
    str = stripVTControlCharacters(str);
  return widthOfComposed(str);
}
var ansi;
function getAnsiRegExp() {
  return ansi ??= new RegExp("[\\u001B\\u009B][[\\]()#;?]*(?:(?:(?:(?:;[-a-zA-Z\\d\\/\\#&.:=?%@~_]+)*|[a-zA-Z\\d]+(?:;[-a-zA-Z\\d\\/\\#&.:=?%@~_]*)*)?(?:\\u0007|\\u001B\\u005C|\\u009C))|(?:(?:\\d{1,4}(?:;\\d{0,4})*)?[\\dA-PR-TZcf-nq-uy=><~]))", "g");
}
function stripVTControlCharacters(str) {
  if (typeof str !== "string")
    throw $ERR_INVALID_ARG_TYPE("str", "string", str);
  if (StringPrototypeIndexOf.call(str, "\x1B") === -1 && StringPrototypeIndexOf.call(str, "\x9B") === -1)
    return str;
  return RegExpPrototypeSymbolReplace.call(getAnsiRegExp(), str, "");
}
var getOwnNonIndexProperties = $natives.jsFunctionGetOwnNonIndexProperties;
function getPromiseDetails(promise) {
  let state = $peekPromiseStatus(promise);
  if (state !== 0)
    return [state === 2 ? kRejected : kFulfilled, $peekPromiseSettledValue(promise)];
  return [kPending, void 0];
}
function getProxyDetails(proxy, withHandler = !0) {
  if (!$isProxyObject(proxy))
    return;
  let handler = $getProxyInternalField(proxy, $proxyFieldHandler), target = handler === null ? null : $getProxyInternalField(proxy, $proxyFieldTarget);
  if (withHandler)
    return [target, handler];
  else
    return target;
}
function previewEntries(val, isIterator = !1) {
  if (isIterator) {
    let [iteratedObject, kind] = $natives.iteratorDetails(val), isEntries = kind === 2;
    if ($isMap(iteratedObject))
      if (isEntries)
        return [ArrayPrototypeFlat.call(ArrayFrom(iteratedObject)), !0];
      else if (kind === 1)
        return [ArrayFrom(MapPrototypeValues.call(iteratedObject)), !1];
      else
        return [ArrayFrom(MapPrototypeKeys.call(iteratedObject)), !1];
    else if ($isSet(iteratedObject))
      if (isEntries)
        return [ArrayPrototypeFlat.call(ArrayFrom(SetPrototypeEntries.call(iteratedObject))), !0];
      else
        return [ArrayFrom(iteratedObject), !1];
    else
      throw Error("previewEntries(): Invalid iterator received");
  }
  if (isWeakMap(val))
    return [];
  if (isWeakSet(val))
    return [];
  else
    throw Error("previewEntries(): Invalid object received");
}
function internalGetConstructorName(val) {
  if (!val || typeof val !== "object")
    throw Error("Invalid object");
  let ctorName = val.constructor?.name;
  if (ctorName)
    return ctorName;
  let str = ObjectPrototypeToString.call(val), m = StringPrototypeMatch.call(str, /^\[object ([^\]]+)\]/);
  return m ? m[1] : "Object";
}
var in_default = {
  inspect,
  format,
  formatWithOptions,
  getStringWidth,
  stripVTControlCharacters
};
module.exports = in_default;

// From src/js/internal/util/inspect.ts:
// **TODO: delete this file**
// It is too much JavaScript. We should just fix the native implementation.
//
// This code is an adaptation of the Node.js internal implementation, mostly
// from the file lib/internal/util/inspect.js, which does not have the Joyent
// copyright header. The maintainers of this package will not assert copyright
// over this code, but will assign ownership to the Node.js contributors, with
// the same license as specified in the Node.js codebase; the portion adapted
// here should all be plain MIT license.
//
// Node.js is licensed for use as follows:
//
// Copyright Node.js contributors. All rights reserved.
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to
// deal in the Software without restriction, including without limitation the
// rights to use, copy, modify, merge, publish, distribute, sublicense, and/or
// sell copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in
// all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
// FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS
// IN THE SOFTWARE.
