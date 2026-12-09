"use on demand";
import { fixedOf } from "dough";
import { bytesOf } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";

const BYTES_ARRAY = bytesOf("Array");
const BYTES_FROM = bytesOf("from");
const BYTES_ISARRAY = bytesOf("isArray");
const BYTES_OF = bytesOf("of");
const BYTES_JSON = bytesOf("JSON");
const BYTES_PARSE = bytesOf("parse");
const BYTES_STRINGIFY = bytesOf("stringify");
const BYTES_MATH = bytesOf("Math");
const BYTES_E = bytesOf("E");
const BYTES_LN10 = bytesOf("LN10");
const BYTES_LN2 = bytesOf("LN2");
const BYTES_LOG10E = bytesOf("LOG10E");
const BYTES_LOG2E = bytesOf("LOG2E");
const BYTES_PI = bytesOf("PI");
const BYTES_SQRT1_2 = bytesOf("SQRT1_2");
const BYTES_SQRT2 = bytesOf("SQRT2");
const BYTES_ABS = bytesOf("abs");
const BYTES_ACOS = bytesOf("acos");
const BYTES_ACOSH = bytesOf("acosh");
const BYTES_ASIN = bytesOf("asin");
const BYTES_ASINH = bytesOf("asinh");
const BYTES_ATAN = bytesOf("atan");
const BYTES_ATAN2 = bytesOf("atan2");
const BYTES_ATANH = bytesOf("atanh");
const BYTES_CBRT = bytesOf("cbrt");
const BYTES_CEIL = bytesOf("ceil");
const BYTES_CLZ32 = bytesOf("clz32");
const BYTES_COS = bytesOf("cos");
const BYTES_COSH = bytesOf("cosh");
const BYTES_EXP = bytesOf("exp");
const BYTES_EXPM1 = bytesOf("expm1");
const BYTES_FLOOR = bytesOf("floor");
const BYTES_FROUND = bytesOf("fround");
const BYTES_HYPOT = bytesOf("hypot");
const BYTES_IMUL = bytesOf("imul");
const BYTES_LOG = bytesOf("log");
const BYTES_LOG10 = bytesOf("log10");
const BYTES_LOG1P = bytesOf("log1p");
const BYTES_LOG2 = bytesOf("log2");
const BYTES_MAX = bytesOf("max");
const BYTES_MIN = bytesOf("min");
const BYTES_POW = bytesOf("pow");
const BYTES_RANDOM = bytesOf("random");
const BYTES_ROUND = bytesOf("round");
const BYTES_SIGN = bytesOf("sign");
const BYTES_SIN = bytesOf("sin");
const BYTES_SINH = bytesOf("sinh");
const BYTES_SQRT = bytesOf("sqrt");
const BYTES_TAN = bytesOf("tan");
const BYTES_TANH = bytesOf("tanh");
const BYTES_TRUNC = bytesOf("trunc");
const BYTES_NUMBER_ = bytesOf("Number");
const BYTES_ISFINITE = bytesOf("isFinite");
const BYTES_ISINTEGER = bytesOf("isInteger");
const BYTES_ISNAN = bytesOf("isNaN");
const BYTES_ISSAFEINTEGER = bytesOf("isSafeInteger");
const BYTES_PARSEFLOAT = bytesOf("parseFloat");
const BYTES_PARSEINT = bytesOf("parseInt");
const BYTES_OBJECT = bytesOf("Object");
const BYTES_ASSIGN = bytesOf("assign");
const BYTES_CREATE = bytesOf("create");
const BYTES_DEFINEPROPERTIES = bytesOf("defineProperties");
const BYTES_DEFINEPROPERTY = bytesOf("defineProperty");
const BYTES_ENTRIES = bytesOf("entries");
const BYTES_FREEZE = bytesOf("freeze");
const BYTES_FROMENTRIES = bytesOf("fromEntries");
const BYTES_GETOWNPROPERTYDESCRIPTOR = bytesOf("getOwnPropertyDescriptor");
const BYTES_GETOWNPROPERTYDESCRIPTORS = bytesOf("getOwnPropertyDescriptors");
const BYTES_GETOWNPROPERTYNAMES = bytesOf("getOwnPropertyNames");
const BYTES_GETOWNPROPERTYSYMBOLS = bytesOf("getOwnPropertySymbols");
const BYTES_GETPROTOTYPEOF = bytesOf("getPrototypeOf");
const BYTES_GROUPBY = bytesOf("groupBy");
const BYTES_HASOWN = bytesOf("hasOwn");
const BYTES_IS = bytesOf("is");
const BYTES_ISEXTENSIBLE = bytesOf("isExtensible");
const BYTES_ISFROZEN = bytesOf("isFrozen");
const BYTES_ISSEALED = bytesOf("isSealed");
const BYTES_KEYS = bytesOf("keys");
const BYTES_PREVENTEXTENSIONS = bytesOf("preventExtensions");
const BYTES_SEAL = bytesOf("seal");
const BYTES_SETPROTOTYPEOF = bytesOf("setPrototypeOf");
const BYTES_VALUES = bytesOf("values");
const BYTES_PROTOTYPE = bytesOf("prototype");
const BYTES___DEFINEGETTER__ = bytesOf("__defineGetter__");
const BYTES___DEFINESETTER__ = bytesOf("__defineSetter__");
const BYTES___LOOKUPGETTER__ = bytesOf("__lookupGetter__");
const BYTES___LOOKUPSETTER__ = bytesOf("__lookupSetter__");
const BYTES_HASOWNPROPERTY = bytesOf("hasOwnProperty");
const BYTES_ISPROTOTYPEOF = bytesOf("isPrototypeOf");
const BYTES_PROPERTYISENUMERABLE = bytesOf("propertyIsEnumerable");
const BYTES_TOLOCALESTRING = bytesOf("toLocaleString");
const BYTES_TOSTRING = bytesOf("toString");
const BYTES_UNWATCH = bytesOf("unwatch");
const BYTES_VALUEOF = bytesOf("valueOf");
const BYTES_WATCH = bytesOf("watch");
const BYTES_REFLECT = bytesOf("Reflect");
const BYTES_APPLY = bytesOf("apply");
const BYTES_CONSTRUCT = bytesOf("construct");
const BYTES_DELETEPROPERTY = bytesOf("deleteProperty");
const BYTES_GET = bytesOf("get");
const BYTES_HAS = bytesOf("has");
const BYTES_OWNKEYS = bytesOf("ownKeys");
const BYTES_SET = bytesOf("set");
const BYTES_SYMBOL_ = bytesOf("Symbol");
const BYTES_ASYNCDISPOSE = bytesOf("asyncDispose");
const BYTES_ASYNCITERATOR = bytesOf("asyncIterator");
const BYTES_DISPOSE = bytesOf("dispose");
const BYTES_HASINSTANCE = bytesOf("hasInstance");
const BYTES_ISCONCATSPREADABLE = bytesOf("isConcatSpreadable");
const BYTES_ITERATOR = bytesOf("iterator");
const BYTES_MATCH = bytesOf("match");
const BYTES_MATCHALL = bytesOf("matchAll");
const BYTES_REPLACE = bytesOf("replace");
const BYTES_SEARCH = bytesOf("search");
const BYTES_SPECIES = bytesOf("species");
const BYTES_SPLIT = bytesOf("split");
const BYTES_TOPRIMITIVE = bytesOf("toPrimitive");
const BYTES_TOSTRINGTAG = bytesOf("toStringTag");
const BYTES_UNSCOPABLES = bytesOf("unscopables");
const BYTES_KEYFOR = bytesOf("keyFor");
const BYTES_CONSOLE = bytesOf("console");
const BYTES_ASSERT = bytesOf("assert");
const BYTES_CLEAR = bytesOf("clear");
const BYTES_COUNT = bytesOf("count");
const BYTES_COUNTRESET = bytesOf("countReset");
const BYTES_DEBUG = bytesOf("debug");
const BYTES_DIR = bytesOf("dir");
const BYTES_DIRXML = bytesOf("dirxml");
const BYTES_ERROR = bytesOf("error");
const BYTES_GROUP = bytesOf("group");
const BYTES_GROUPCOLLAPSED = bytesOf("groupCollapsed");
const BYTES_GROUPEND = bytesOf("groupEnd");
const BYTES_INFO = bytesOf("info");
const BYTES_TABLE = bytesOf("table");
const BYTES_TIME = bytesOf("time");
const BYTES_TIMEEND = bytesOf("timeEnd");
const BYTES_TIMELOG = bytesOf("timeLog");
const BYTES_TRACE = bytesOf("trace");
const BYTES_WARN = bytesOf("warn");
const BYTES_PROMISE = bytesOf("Promise");
const BYTES_RESOLVE = bytesOf("resolve");
const BYTES_REJECT = bytesOf("reject");
const BYTES_ALL = bytesOf("all");
const BYTES_CRYPTO = bytesOf("crypto");
const BYTES_RANDOMUUID = bytesOf("randomUUID");
const BYTES_FOR = bytesOf("for");

export const GLOBAL_NO_SIDE_EFFECT_PROPERTY_ACCESSES: Fixed<Fixed<Bytes>> = fixedOf<Fixed<Bytes>>([
  fixedOf<Bytes>([BYTES_ARRAY, BYTES_FROM]),
  fixedOf<Bytes>([BYTES_ARRAY, BYTES_ISARRAY]),
  fixedOf<Bytes>([BYTES_ARRAY, BYTES_OF]),
  fixedOf<Bytes>([BYTES_JSON, BYTES_PARSE]),
  fixedOf<Bytes>([BYTES_JSON, BYTES_STRINGIFY]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_E]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_LN10]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_LN2]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_LOG10E]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_LOG2E]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_PI]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_SQRT1_2]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_SQRT2]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_ABS]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_ACOS]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_ACOSH]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_ASIN]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_ASINH]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_ATAN]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_ATAN2]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_ATANH]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_CBRT]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_CEIL]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_CLZ32]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_COS]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_COSH]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_EXP]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_EXPM1]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_FLOOR]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_FROUND]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_HYPOT]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_IMUL]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_LOG]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_LOG10]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_LOG1P]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_LOG2]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_MAX]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_MIN]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_POW]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_RANDOM]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_ROUND]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_SIGN]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_SIN]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_SINH]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_SQRT]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_TAN]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_TANH]),
  fixedOf<Bytes>([BYTES_MATH, BYTES_TRUNC]),
  fixedOf<Bytes>([BYTES_NUMBER_, BYTES_ISFINITE]),
  fixedOf<Bytes>([BYTES_NUMBER_, BYTES_ISINTEGER]),
  fixedOf<Bytes>([BYTES_NUMBER_, BYTES_ISNAN]),
  fixedOf<Bytes>([BYTES_NUMBER_, BYTES_ISSAFEINTEGER]),
  fixedOf<Bytes>([BYTES_NUMBER_, BYTES_PARSEFLOAT]),
  fixedOf<Bytes>([BYTES_NUMBER_, BYTES_PARSEINT]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_ASSIGN]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_CREATE]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_DEFINEPROPERTIES]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_DEFINEPROPERTY]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_ENTRIES]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_FREEZE]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_FROMENTRIES]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_GETOWNPROPERTYDESCRIPTOR]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_GETOWNPROPERTYDESCRIPTORS]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_GETOWNPROPERTYNAMES]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_GETOWNPROPERTYSYMBOLS]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_GETPROTOTYPEOF]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_GROUPBY]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_HASOWN]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_IS]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_ISEXTENSIBLE]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_ISFROZEN]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_ISSEALED]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_KEYS]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_PREVENTEXTENSIONS]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_SEAL]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_SETPROTOTYPEOF]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_VALUES]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_PROTOTYPE, BYTES___DEFINEGETTER__]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_PROTOTYPE, BYTES___DEFINESETTER__]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_PROTOTYPE, BYTES___LOOKUPGETTER__]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_PROTOTYPE, BYTES___LOOKUPSETTER__]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_PROTOTYPE, BYTES_HASOWNPROPERTY]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_PROTOTYPE, BYTES_ISPROTOTYPEOF]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_PROTOTYPE, BYTES_PROPERTYISENUMERABLE]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_PROTOTYPE, BYTES_TOLOCALESTRING]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_PROTOTYPE, BYTES_TOSTRING]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_PROTOTYPE, BYTES_UNWATCH]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_PROTOTYPE, BYTES_VALUEOF]),
  fixedOf<Bytes>([BYTES_OBJECT, BYTES_PROTOTYPE, BYTES_WATCH]),
  fixedOf<Bytes>([BYTES_REFLECT, BYTES_APPLY]),
  fixedOf<Bytes>([BYTES_REFLECT, BYTES_CONSTRUCT]),
  fixedOf<Bytes>([BYTES_REFLECT, BYTES_DEFINEPROPERTY]),
  fixedOf<Bytes>([BYTES_REFLECT, BYTES_DELETEPROPERTY]),
  fixedOf<Bytes>([BYTES_REFLECT, BYTES_GET]),
  fixedOf<Bytes>([BYTES_REFLECT, BYTES_GETOWNPROPERTYDESCRIPTOR]),
  fixedOf<Bytes>([BYTES_REFLECT, BYTES_GETPROTOTYPEOF]),
  fixedOf<Bytes>([BYTES_REFLECT, BYTES_HAS]),
  fixedOf<Bytes>([BYTES_REFLECT, BYTES_ISEXTENSIBLE]),
  fixedOf<Bytes>([BYTES_REFLECT, BYTES_OWNKEYS]),
  fixedOf<Bytes>([BYTES_REFLECT, BYTES_PREVENTEXTENSIONS]),
  fixedOf<Bytes>([BYTES_REFLECT, BYTES_SET]),
  fixedOf<Bytes>([BYTES_REFLECT, BYTES_SETPROTOTYPEOF]),
  fixedOf<Bytes>([BYTES_SYMBOL_, BYTES_ASYNCDISPOSE]),
  fixedOf<Bytes>([BYTES_SYMBOL_, BYTES_ASYNCITERATOR]),
  fixedOf<Bytes>([BYTES_SYMBOL_, BYTES_DISPOSE]),
  fixedOf<Bytes>([BYTES_SYMBOL_, BYTES_HASINSTANCE]),
  fixedOf<Bytes>([BYTES_SYMBOL_, BYTES_ISCONCATSPREADABLE]),
  fixedOf<Bytes>([BYTES_SYMBOL_, BYTES_ITERATOR]),
  fixedOf<Bytes>([BYTES_SYMBOL_, BYTES_MATCH]),
  fixedOf<Bytes>([BYTES_SYMBOL_, BYTES_MATCHALL]),
  fixedOf<Bytes>([BYTES_SYMBOL_, BYTES_REPLACE]),
  fixedOf<Bytes>([BYTES_SYMBOL_, BYTES_SEARCH]),
  fixedOf<Bytes>([BYTES_SYMBOL_, BYTES_SPECIES]),
  fixedOf<Bytes>([BYTES_SYMBOL_, BYTES_SPLIT]),
  fixedOf<Bytes>([BYTES_SYMBOL_, BYTES_TOPRIMITIVE]),
  fixedOf<Bytes>([BYTES_SYMBOL_, BYTES_TOSTRINGTAG]),
  fixedOf<Bytes>([BYTES_SYMBOL_, BYTES_UNSCOPABLES]),
  fixedOf<Bytes>([BYTES_SYMBOL_, BYTES_KEYFOR]),
  fixedOf<Bytes>([BYTES_CONSOLE, BYTES_ASSERT]),
  fixedOf<Bytes>([BYTES_CONSOLE, BYTES_CLEAR]),
  fixedOf<Bytes>([BYTES_CONSOLE, BYTES_COUNT]),
  fixedOf<Bytes>([BYTES_CONSOLE, BYTES_COUNTRESET]),
  fixedOf<Bytes>([BYTES_CONSOLE, BYTES_DEBUG]),
  fixedOf<Bytes>([BYTES_CONSOLE, BYTES_DIR]),
  fixedOf<Bytes>([BYTES_CONSOLE, BYTES_DIRXML]),
  fixedOf<Bytes>([BYTES_CONSOLE, BYTES_ERROR]),
  fixedOf<Bytes>([BYTES_CONSOLE, BYTES_GROUP]),
  fixedOf<Bytes>([BYTES_CONSOLE, BYTES_GROUPCOLLAPSED]),
  fixedOf<Bytes>([BYTES_CONSOLE, BYTES_GROUPEND]),
  fixedOf<Bytes>([BYTES_CONSOLE, BYTES_INFO]),
  fixedOf<Bytes>([BYTES_CONSOLE, BYTES_LOG]),
  fixedOf<Bytes>([BYTES_CONSOLE, BYTES_TABLE]),
  fixedOf<Bytes>([BYTES_CONSOLE, BYTES_TIME]),
  fixedOf<Bytes>([BYTES_CONSOLE, BYTES_TIMEEND]),
  fixedOf<Bytes>([BYTES_CONSOLE, BYTES_TIMELOG]),
  fixedOf<Bytes>([BYTES_CONSOLE, BYTES_TRACE]),
  fixedOf<Bytes>([BYTES_CONSOLE, BYTES_WARN]),
  fixedOf<Bytes>([BYTES_PROMISE, BYTES_RESOLVE]),
  fixedOf<Bytes>([BYTES_PROMISE, BYTES_REJECT]),
  fixedOf<Bytes>([BYTES_PROMISE, BYTES_ALL]),
  fixedOf<Bytes>([BYTES_CRYPTO, BYTES_RANDOMUUID]),
]);

export const GLOBAL_NO_SIDE_EFFECT_FUNCTION_CALLS_SAFE_FOR_TO_STRING: Fixed<Fixed<Bytes>> = fixedOf<Fixed<Bytes>>([
  fixedOf<Bytes>([BYTES_SYMBOL_, BYTES_FOR]),
]);
