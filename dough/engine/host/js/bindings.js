"use strict";
// What Bun declares in `*.bind.ts`: arguments are checked here, as tools/from-rust/bindings.ts describes them, and handed to the translated Rust.
const types = require("internal/types");
const native = require("internal/native");
const natives = () => require("internal/node-natives");
const isBlob = v => natives().$inheritsBlob(v);
const { assign, defineProperty, fromEntries, getPrototypeOf, keys: keysOf, setPrototypeOf, values: valuesOf } = Object;
const put = (on, key, descriptor) => defineProperty(on, key, { __proto__: null, ...descriptor });
const { none, Bun__createErrorWithCode: coded } = native;
const rust = binding.translated();
const { parse } = JSON;
const read = { __proto__: null };
/** What a description leaves out is not looked for elsewhere. */
function bare(v) {
  if (typeof v !== "object" || v === null) return v;
  for (const each of valuesOf(v)) bare(each);
  return Array.isArray(v) ? v : setPrototypeOf(v, null);
}
const described = key => (read[key] ??= bare(parse(rust.described(key))));
// To the code of the host, a `call` that is missing is that of functions.
const callable = it => ("call" in it || (it.call = null), it);
const schema = {
  named: name => described(`named ${name}`),
  classAt: index => callable(described(`classes ${index}`)),
  exported: key => callable(described(`exports ${key}`)),
  namesOfClasses: () => described("namesOfClasses"),
};

// -- where a value comes from --

class Source {
  constructor(name, { expected, validatorExpects } = { __proto__: null }) {
    this.name = name;
    this.expected = expected;
    this.validatorExpects = validatorExpects;
  }

  wrong(v, predicate, index) {
    const { name, expected, validatorExpects } = this;
    if (Array.isArray(expected)) return natives().$ERR_INVALID_ARG_TYPE(name, expected, v);
    if (expected !== undefined) return coded("ERR_INVALID_ARG_TYPE", expected);
    if (!validatorExpects) return coded("ERR_INVALID_ARG_TYPE", `${name} ${predicate}`);
    const at = index === undefined ? "" : `[${index}]`;
    return coded(
      "ERR_INVALID_ARG_TYPE",
      `The "${name}${at}" property must be of type ${validatorExpects}, got ${isArray(v) ? "array" : typeof v}`,
    );
  }

  outside(predicate) {
    return coded("ERR_OUT_OF_RANGE", `${this.name} ${predicate}`);
  }
}

// -- kinds of values --

const isObject = v => Object(v) === v;
const isArray = v => Array.isArray(v) && !types.isProxy(v);
const isBuffer = v => ArrayBuffer.isView(v) || types.isAnyArrayBuffer(v);
const isShared = v => types.isSharedArrayBuffer(ArrayBuffer.isView(v) ? v.buffer : v);
const unwrapped = v => (types.isStringObject(v) ? `${v}` : v);
const classNamed = (name, all = schema.namesOfClasses(), index = keysOf(all).find(i => all[i] === name)) => index && schema.classAt(index);
const isOf = name => (family => v => (family ? family.includes(rust.classOf(v)) : v instanceof globalThis[name]))(classNamed(name)?.family);
const KINDS = {
  __proto__: null,
  null: v => v === null,
  stringObject: types.isStringObject,
  array: isArray,
  arrayBuffer: types.isAnyArrayBuffer,
  arrayBufferView: ArrayBuffer.isView,
  callable: v => typeof v === "function",
  DateInstance: types.isDate,
  RegExpObject: types.isRegExp,
  JSPromise: types.isPromise,
  JSBlob: isBlob,
  JSDOMURL: v => v instanceof URL,
};
const kind = name => KINDS[name] ?? (/^JS/.test(name) ? isOf(name.slice(2)) : v => typeof v === name);

function chooser(byKind) {
  const tests = byKind.slice(0, -1).map(([name]) => kind(name));
  const outcomes = byKind.map(([, outcome]) => outcome);
  return v => {
    let i = 0;
    while (i < tests.length && !tests[i](v)) i++;
    return outcomes[i];
  };
}

// -- conversions. What a type does not take gives `REFUSED`, unless `refusal` makes an error of it. --

const REFUSED = {};
const list = (all, last = " or ") => (all.length < 3 ? all.join(last) : `${all.slice(0, -1).join(", ")},${last}${all.at(-1)}`);
const only = (test, noun, convert = v => v) => ({ noun, attempt: v => (test(v) ? convert(v) : REFUSED) });
const always = convert => ({ attempt: convert });
const text = v => `${v}`;

function limits(name) {
  const bits = BigInt(/\d+/.exec(name)?.[0] ?? 64);
  return /^(u|size)/.test(name) ? [0n, 2n ** bits - 1n] : [-(2n ** (bits - 1n)), 2n ** (bits - 1n) - 1n];
}

function integer(more) {
  const [least, most] = limits(more);
  const takesBigInt = more.endsWith("Yes");
  const range = `must be in the range [${least}, ${most}]`;
  return (v, source) => {
    if (typeof v === "bigint" && takesBigInt) {
      if (v >= least && v <= most) return most < 2n ** 53n ? Number(v) : v;
      throw source.outside(
        most < 2n ** 32n && v < 2n ** (least < 0n ? 63n : 64n) && v >= (least < 0n ? -(2n ** 63n) : 0n)
          ? `${range} (received ${v})`
          : range,
      );
    }
    if (typeof v !== "number") return REFUSED;
    if (!Number.isSafeInteger(v)) throw source.outside(`must be an integer (received ${v})`);
    if (v < least || v > most) throw source.outside(`${range} (received ${v})`);
    return v + 0;
  };
}

function bytes(more) {
  const has = option => more.includes(`.${option} `);
  const [fromString, fromBuffer, fromBlob, otherwise] = ["fromString", "fromBuffer", "fromBlob", "toStringOtherwise"].map(has);
  const [noUndefined, noNull, noObject] = ["refuseUndefined", "refuseNull", "refuseStringObject"].map(has);
  const nouns = [fromString && "string", fromBuffer && "ArrayBuffer", fromBuffer && "ArrayBufferView", fromBlob && "Blob"].filter(x => x);
  const last = nouns.length > 1 ? ` or ${nouns.pop()}` : "";
  const ofBuffer = more.startsWith("JSBlobOrStringOrBuffer") ? () => none : v => v;
  return {
    noun: `${nouns[0][0] === "A" ? "an" : "a"} ${nouns.join(", ")}${last}`,
    attempt(v) {
      if (fromString && typeof v === "string") return v;
      if (fromBuffer && isBuffer(v)) return ofBuffer(v);
      if (fromBlob && isBlob(v)) return ofBuffer(native.asBytes(v, true));
      const isRefused = otherwise
        ? (noUndefined && v === undefined) || (noNull && v === null)
        : !fromString || noObject || !types.isStringObject(v);
      return isRefused ? REFUSED : `${v}`;
    },
  };
}

function enforced(least, most) {
  return always(v => {
    const n = Math.trunc(+v);
    if (!(n >= least && n <= most)) throw new TypeError(`Value ${+v} is outside the range [${least}, ${most}]`);
    return n + 0;
  });
}

const bounds = more =>
  more
    .split(", ")
    .slice(1)
    .map(s => Number.parseFloat(s));
const isText = v => typeof v === "string" || types.isStringObject(v);
const NOT_SHARED = "an ArrayBuffer or ArrayBufferView that is not shared";
const BASIC = {
  __proto__: null,
  RawAny: () => always(v => v),
  VariadicArguments: () => always(v => v),
  PromisePtr: () => always(v => v),
  NativePromiseContext: () => always(v => v),
  Boolean: () => always(v => !!v),
  StrictBoolean: () => only(v => typeof v === "boolean", "a boolean"),
  StrictDouble: () => only(v => typeof v === "number", "a number"),
  StrictDoubleOrDate: () =>
    only(
      v => typeof v === "number" || types.isDate(v),
      "a number or Date",
      v => (typeof v === "number" ? v : Date.prototype.getTime.call(v)),
    ),
  UnrestrictedDouble: () => always(v => +v),
  LooseDoubleOrBigInt: () => always(v => Number(v)),
  StrictInteger: more => ({ noun: "a number", attempt: integer(more) }),
  LooseInteger: more => (strict => always((v, source) => strict(more.endsWith("Yes") ? -(-v) : +v, source)))(integer(more)),
  ValidateInteger: more => always((v, source) => (require("internal/errors").expectInteger(v, source.name, ...bounds(more)), v + 0)),
  EnforceRange: more => enforced(...bounds(more)),
  Long: () => always(v => +v | 0),
  UnsignedLong: () => always(v => +v >>> 0),
  Octet: () => always(v => +v & 255),
  UnsignedShort: () => always(v => +v & 65535),
  UnsignedLongLong: () => always(v => (n => (Number.isFinite(n) ? BigInt.asUintN(64, BigInt(Math.trunc(n))) : 0))(+v)),
  StrictNull: () => always(() => 0),
  StrictUndefined: () => always(() => 0),
  DOMString: () => always(text),
  USVString: () =>
    always(v => {
      if (typeof v === "symbol") throw new TypeError("Cannot convert a Symbol value to a string");
      return `${v}`.toWellFormed();
    }),
  StrictString: () => only(v => typeof v === "string", "a string"),
  RawString: () => only(v => typeof v === "string", "a string"),
  StrictStringOrStringObject: () => only(isText, "a string", text),
  StringView: more => only(more === "true" ? isText : v => typeof v === "string", "a string", text),
  StrictUTF8String: () => only(isText, "a string", text),
  LooseUTF8String: () => always(text),
  Bytes: bytes,
  RawBufferSource: more =>
    more === "true" ? only(isBuffer, "an ArrayBuffer or ArrayBufferView") : only(v => isBuffer(v) && !isShared(v), NOT_SHARED),
  ArrayBufferRef: () =>
    only(
      v => isBuffer(v) && !isShared(v),
      NOT_SHARED,
      v => (ArrayBuffer.isView(v) ? native.asBytes(v).slice().buffer : v),
    ),
  BlobRef: () => only(isBlob, "a Blob"),
  RawCallable: () => only(v => typeof v === "function", "a function"),
  RawObject: () => only(isObject, "an object"),
  RawArray: () => only(isArray, "an array"),
  RawURL: () => only(v => v instanceof URL, "an instance of URL"),
  RawInterface: more => only(kind(more), `an instance of ${more.replace(/^JS(DOM)?/, "")}`),
};
const ABSENT = {
  __proto__: null,
  optional: v => v === undefined,
  nullable: v => v == null,
  falsyAsNull: v => !v,
  emptyStringAsNull: v => v == null || v === "",
  ifPassed: v => v === none,
};
const READABLE = [
  [/Boolean/, "boolean"],
  [/Integer|Long|Octet|Short|Range/, "integer"],
  [/OrDate/, "number or Date"],
  [/Double/, "number"],
  [/String/, "string"],
  [/BufferSource/, "ArrayBuffer or ArrayBufferView"],
  [/Any/, "any value"],
  [/Callable/, "function"],
];

function readable(type) {
  const nested = inner => (name => (/ or /.test(name) && !BASIC[inner.is] ? `<${name}>` : name))(readable(inner));
  if (type.is === "Array") return `array of ${nested(type.of)}`;
  if (type.is in ABSENT && type.is !== "ifPassed") return `${nested(type.of)} or ${type.is === "optional" ? "undefined" : "null"}`;
  if (type.of) return readable(type.of);
  if (type.is !== "named")
    return (
      READABLE.find(row => row[0].test(type.is))?.[1] ??
      type.is
        .replace(/^(Raw|Strict)\w+/, s => s.replace(/Raw|Strict/, "").toLowerCase())
        .replace(/Ref$/, "")
        .replace("url", "URL")
    );
  const { is, spellings, alternatives } = schema.named(type.name);
  if (is === "enumeration") return list(spellings.map(all => `"${all[0]}"`));
  if (is !== "union") return type.name;
  const isUnit = a => /^Strict(Null|Undefined)$/.test(a.is);
  return list([...alternatives.filter(a => !isUnit(a)), ...alternatives.filter(isUnit)].map(nested));
}

function dictionary(name, { reportedAs, webIDL, nonObjectAsEmpty, allowArray, members }) {
  const own = new Source(reportedAs || name);
  const step = (m, i) => {
    const convert = converter(m.type);
    const required = (value, source) => {
      if (value === undefined) throw source.wrong(value, "is required");
      return convert(value, source);
    };
    const source = new Source(reportedAs ? `${reportedAs}.${m.name}` : m.name, m);
    return [m.names, shortcuts(m.type), m.type.takesUndefined ? convert : required, source];
  };
  const read = rust.quickMembers(members.map(step), !!webIDL);
  return always((v, source) => {
    if (!isObject(v) && source.expected !== undefined) throw source.wrong(v, "must be an object");
    if (nonObjectAsEmpty && (!isObject(v) || (nonObjectAsEmpty === "typeof" && typeof v === "function"))) v = { __proto__: null };
    if (!isObject(v)) throw webIDL ? new TypeError("Type error") : own.wrong(v, "must be an object");
    if (!allowArray && Array.isArray(v)) throw own.wrong(v, "must be an object");
    return read(v);
  });
}

function union(name, { alternatives, byKind }) {
  const candidates = chooser(byKind);
  const all = alternatives.map(a => ({
    needsObject: a.refuses === "what is not an object",
    ...conversion(a),
    convert: converter(a),
    refuses: a.refuses,
  }));
  return always((v, source) => {
    if (name === "Routable" && (v instanceof Request || v instanceof Response)) v = v.url;
    const some = candidates(v);
    for (let k = 0; k < some.length; k++) {
      const i = some[k];
      const { needsObject, refuses, attempt, convert } = all[i];
      if (needsObject && !isObject(v) && k + 1 < some.length) continue;
      const it = refuses && !needsObject ? attempt(v, source) : convert(v, source);
      if (it !== REFUSED) return [i, it];
    }
    throw source.wrong(v, `must be of type ${readable({ __proto__: null, is: "named", name })}`);
  });
}

function enumeration(name, { spellings }) {
  const numbers = new Map(spellings.flatMap((all, i) => all.map(spelling => [spelling, i])));
  return { noun: readable({ __proto__: null, is: "named", name }), attempt: v => numbers.get(`${v}`) ?? REFUSED };
}

const NAMED = { __proto__: null, dictionary, union, enumeration, instance: name => only(isOf(name), `an instance of ${name}`) };
const made = new Map();
function namedConversion(name) {
  if (!made.has(name)) {
    made.set(name, { attempt: (v, source) => made.get(name).attempt(v, source) });
    made.set(name, NAMED[schema.named(name).is](name, schema.named(name)));
  }
  return made.get(name);
}

function conversion(type) {
  if (type.is === "named") return namedConversion(type.name);
  if (!type.of) return BASIC[type.is](type.more);
  const inner = converter(type.of, true);
  if (type.is === "same") return always(inner);
  if (type.is === "Array") {
    const each = converter(type.of);
    const attempt = (v, source) =>
      isArray(v) ? (of => Array.from(v, x => each(x, of)))(new Source(`element of ${source.name}`, source)) : REFUSED;
    return { noun: `an array of ${readable(type.of)}`, attempt };
  }
  if (type.is === "default") {
    const { value, onNull } = type;
    const given = !isObject(value) ? value : value.bigint ? BigInt(value.bigint) : value.number ? Number(value.number) : value;
    return always((v, source) => inner(v === undefined || (onNull && v === null) ? given : v, source));
  }
  if (type.is !== "otherAsNull") return (isAbsent => always((v, source) => (isAbsent(v) ? none : inner(v, source))))(ABSENT[type.is]);
  const { attempt } = conversion(type.of);
  const tests = type.of.kinds?.map(kind) ?? [isObject];
  return always((v, source) => (it => (it === REFUSED ? none : it))(tests.some(test => test(v)) ? attempt(v, source) : REFUSED));
}

function converter(type, isInner = false) {
  const { attempt, noun } = conversion(type);
  const convert = (v, source) => {
    const it = attempt(v, source);
    if (it === REFUSED) throw source.wrong(v, `must be ${noun}`);
    return it;
  };
  return type.passesValue && !isInner ? (v, source) => [convert(v, source), v] : convert;
}

// -- functions --

function argument({ type, unwraps }, i) {
  if (type.is === "VariadicArguments") return given => given.slice(i);
  if (type.is === "rest") return type.unwraps ? given => given.slice(i).map(unwrapped) : given => given.slice(i);
  const otherwise = type.is === "ifPassed" ? none : undefined;
  if (unwraps) return given => (i < given.length ? unwrapped(given[i]) : undefined);
  return given => (i < given.length ? given[i] : otherwise);
}

function ofRest({ isOfStrings }) {
  return (all, source) => {
    const at = isOfStrings ? all.findIndex(v => typeof v !== "string") : -1;
    if (at >= 0) throw source.wrong(all[at], "must be a string", at);
    return all;
  };
}

/** `(ahead, given, behind) => result` */
function caller({ call, args, order }) {
  const run = rust.bound(call);
  const all = args.map((a, i) => ({
    read: argument(a, i),
    source: new Source(a.name, a),
    convert: a.type.is === "rest" ? ofRest(a.type) : converter(a.type),
  }));
  return (ahead, given, behind = []) => {
    const values = all.map(a => a.read(given));
    for (const i of order) values[i] = all[i].convert(values[i], all[i].source);
    return run(...ahead, ...values, ...behind);
  };
}

function overload(choice) {
  if (typeof choice === "number") return () => choice;
  const { argument } = choice;
  if (choice.byKind)
    return (
      next => given =>
        next(given[argument])(given)
    )(chooser(choice.byKind.map(([name, x]) => [name, overload(x)])));
  const [passed, notPassed] = [overload(choice.passed), overload(choice.notPassed)];
  return given => (given.length <= argument ? notPassed : passed)(given);
}

function invoker({ signatures, choice }) {
  const [{ args, required }] = signatures;
  const names = args.slice(0, required).map(a => `"${a.name}"`);
  const choose = overload(choice);
  const callers = { __proto__: null };
  return (ahead, given, behind) => {
    if (given.length < required)
      throw coded("ERR_MISSING_ARGS", `The ${list(names, " and ")} argument${required > 1 ? "s" : ""} must be specified`);
    const i = choose(given);
    return (callers[i] ??= caller(signatures[i]))(ahead, given, behind);
  };
}

function method(fn, ahead) {
  const invoke = invoker(fn);
  const { throwing, rejecting } = {
    throwing(...given) {
      const first = ahead(this);
      return first && invoke(first, given);
    },
    rejecting(...given) {
      try {
        return throwing.apply(this, given);
      } catch (error) {
        return Promise.reject(error);
      }
    },
  };
  return fn.signatures[0].rejects ? rejecting : throwing;
}

/** The bits of `Short` in quick.ts */
function shortcuts(type, isInner = false) {
  if (type.passesValue && !isInner) return (bits => (bits & 65 ? 0 : bits && bits | 512))(shortcuts(type, true));
  if (type.is === "same") return shortcuts(type.of, true);
  if (type.is === "optional" || type.is === "nullable") return 1 | shortcuts(type.of, true);
  if (type.is === "default") return 64 | (shortcuts(type.of, true) & ~65);
  if (type.is === "USVString") return 4;
  if (type.is === "Boolean" || type.is === "StrictBoolean") return 16;
  if (type.is === "UnrestrictedDouble" || type.is === "StrictDouble") return 32;
  if (type.is === "RawCallable") return 128;
  if (type.is === "StrictNull" || type.is === "StrictUndefined") return 256;
  if (type.is === "Bytes") return type.more.includes(".fromString ") ? 2 : 0;
  if (/^((DOM|Strict|Raw|StrictUTF8|LooseUTF8)String|StrictStringOrStringObject|StringView)$/.test(type.is)) return 2;
  const { is, alternatives, byKind } = (type.is === "named" && schema.named(type.name)) || { __proto__: null };
  if (is !== "union") return 0;
  return [6, 32, 16, 128, 256].reduce((all, bits, place) => {
    const at = byKind.findIndex(([name]) => name === ["string", "number", "boolean", "callable", "undefined"][place]);
    if (bits === 128 && (at < 0 || byKind.slice(0, at).some(([name]) => /^JS/.test(name)))) return all;
    const first = byKind.at(at)[1].find(i => alternatives[i].refuses !== "what is not an object");
    const found = first < 16 ? shortcuts(alternatives[first]) : 0;
    return found & bits && !(found & 520) ? all | (found & bits) | 8 | (first << (10 + 4 * place)) : all;
  }, 0);
}

const [NONE, ANY] = [-1, -2];
const [CALL, GETTER, SLOT, THROUGH, SLOW] = [0, 1, 2, 3, 4];
const [CONSTRUCTS, OF_BOUND, REST, CALLEE] = [1, 2, 4, 8];
const isRest = type => type.is === "VariadicArguments";
const isRaw = type => isRest(type) || (type.is === "RawAny" && !type.passesValue);
const isInPlace = ({ type, unwraps }, i, all) => !unwraps && !["rest", "ifPassed"].includes(type.is) && (!isRest(type) || i === all.length - 1);

/** What `Way` in quick.ts is made of */
function wayToCall(address, { signatures: [{ call, args, order, required, rejects }, more], passCallee }, kind, name, length, also) {
  if (more || rejects || !args.every(isInPlace)) return [address, SLOW, name, length, also];
  also |= (passCallee ? CALLEE : 0) | (args.some(a => isRest(a.type)) ? REST : 0);
  return [address, CALL, name, length, also, call, kind, args.length, required, order.flatMap(i => (isRaw(args[i].type) ? [] : [i, shortcuts(args[i].type)]))];
}

// -- classes --

function receiver(c, key, invalidThis) {
  return self => {
    if (c.forBind) self = native.Bun__JSBoundFunction__boundThis(self);
    if (c.family.includes(rust.classOf(self))) return [self];
    if (invalidThis === "undefined") return;
    if (c.webIDL) throw coded("ERR_INVALID_THIS", `Can only call ${c.name}.${key} on instances of ${c.name}`);
    const received = self === undefined ? "" : `, but received ${native.Bun__ErrorCode__determineSpecificType(self)}`;
    throw coded("ERR_INVALID_THIS", `Expected this to be instanceof ${c.name}${received}`);
  };
}

function accessor(c, { key, slot, get, set }, isStatic, part) {
  const ahead = (self, what) => {
    if (isStatic) return what === "getter" ? [self, none] : [];
    if (c.forBind) self = native.Bun__JSBoundFunction__boundThis(self);
    if (c.family.includes(rust.classOf(self))) return [self];
    throw new TypeError(`The ${c.name}.${key} ${what} can only be used on instances of ${c.name}`);
  };
  if (part === "set") {
    const [write, convert, source] = set ? [rust.bound(set.call), converter(set.type), new Source(`${c.name}.${key}`)] : [];
    return function (v) {
      const first = ahead(this, "setter");
      if (set) write(...first, convert(v, source));
      else rust.fill(this, slot, v);
    };
  }
  const read = get !== undefined && rust.bound(get);
  return function () {
    const first = ahead(this, "getter");
    if (slot < 0) return read(...first);
    if (read && !rust.isFilled(first[0], slot)) rust.fill(first[0], slot, read(first[0]));
    return rust.slot(first[0], slot);
  };
}

function throughCaller(c, { key, invalidThis, through }, callee) {
  const [ahead, run] = [receiver(c, key, invalidThis), rust.bound(through)];
  return function (...given) {
    return run(ahead(this)[0], callee, given);
  };
}

function constructorOf(c) {
  const [construct, call] = [c.construct && invoker(c.construct), c.call && invoker(c.call)];
  return function Slow(...given) {
    if (!new.target && call) return call([], given);
    if (!new.target && c.webIDL) throw coded("ERR_ILLEGAL_CONSTRUCTOR", `Use \`new ${c.name}(...)\` instead of \`${c.name}(...)\``);
    if (!new.target) throw coded("ERR_ILLEGAL_CONSTRUCTOR", `${c.name} constructor cannot be invoked without 'new'`);
    if (!construct) throw coded("ERR_ILLEGAL_CONSTRUCTOR", "Illegal constructor");
    const structure = getPrototypeOf(this);
    return c.isMadeHere ? construct([], given, [structure]) : construct([structure], given);
  };
}

/** What `Member` in quick.ts is made of */
function member(c, index, side, m, i) {
  const { configurable, enumerable } = m.constant === undefined ? c : m;
  const isSymbol = m.key.startsWith("@@");
  const key = m.key === "@@inspectCustom" ? Symbol.for("nodejs.util.inspect.custom") : isSymbol ? Symbol[m.key.slice(2)] : m.key;
  const name = isSymbol ? (m.functionName ?? `[${key.description}]`) : key;
  const at = part => `${index} ${side} ${i} ${part}`;
  const [isStatic, also] = [side === "statics", c.forBind ? OF_BOUND : 0];
  const quick = way => (isStatic || c.family.length === 1 ? way : [way[0], SLOW, way[2], way[3], 0]);
  const flags = isWritable => [!!isWritable, enumerable && !isSymbol && !m.privateSymbol, configurable];
  const row = (...rest) => [m.privateSymbol ? `$${m.privateSymbol}` : key, ...rest];
  if (m.method) return row(flags(c.writable), quick(wayToCall(at("value"), m.method, isStatic ? NONE : index, name, m.method.length, also)));
  if (m.through !== undefined) return row(flags(c.writable), quick([at("value"), THROUGH, key, m.length, also, m.through, index]));
  if (m.builtin || m.constant !== undefined) return row(flags(m.builtin), at("value"));
  const get = [at("get"), m.slot < 0 ? GETTER : SLOT, `get ${key}`, 0, also, m.get ?? -1, isStatic ? ANY : index, m.slot];
  return row(flags(false), undefined, quick(get), m.set || m.writable ? [at("set"), SLOW, `set ${key}`, 1, 0] : undefined);
}

const MATCHERS = /^Expect(Any(thing)?|CloseTo|(Array|Object|String)Containing|StringMatching|CustomAsymmetricMatcher)$/;
/** What `Recipe` in quick.ts is made of */
exports.recipeOf = index => {
  const c = schema.classAt(index);
  const [prototype, statics] = ["prototype", "statics"].map(side => c[side].map((m, i) => member(c, index, side, m, i)));
  if (c.name === "Archive" || MATCHERS.test(c.name)) prototype.push([binding.printAs, [true, true, true], [`${index} print`, SLOW, "", 0, 0]]);
  const construct = c.call ? wayToCall(`${index}`, c.call, NONE, c.name, c.length ?? 0, CONSTRUCTS) : [`${index}`, SLOW, c.name, c.length ?? 0, CONSTRUCTS];
  const above = c.prototypeBase === "Error" ? "Error" : c.forBind || c.callInstance ? "Function" : "Object";
  return [c.base ?? -1, above, c.length !== undefined, construct, prototype, statics, !!c.webIDL];
};
exports.wayTo = key => (fn => wayToCall(key, fn, fn.passThis ? ANY : NONE, fn.name, fn.length, 0))(schema.exported(key).function);

function found(address) {
  const [index, side, i, part] = address.split(" ");
  if (!/^\d/.test(index)) return { __proto__: null, fn: schema.exported(index).function };
  const c = schema.classAt(index);
  const m = i === undefined ? undefined : c[side][i];
  return { c, m, part: part ?? side, isStatic: side === "statics", fn: m ? m.method : c.call };
}
exports.slowAt = (address, callee) => {
  const { c, m, part, isStatic, fn } = found(address);
  if (!c) return method(fn, self => [...(fn.passThis ? [self] : []), ...(fn.passCallee ? [callee] : [])]);
  if (part === "print") return c.name === "Archive" ? printArchive : native.printMatcher;
  if (!m) return constructorOf(c);
  if (fn) return method(fn, isStatic ? () => [] : receiver(c, m.key, m.invalidThis));
  if (m.through !== undefined) return throughCaller(c, m, callee);
  return m.builtin ? require(`internal/bun/builtins-${c.name}`)[m.builtin] : (m.constant ?? accessor(c, m, isStatic, part));
};
exports.converterAt = (address, i) => (a => [converter(a.type), new Source(a.name, a)])(found(address).fn.signatures[0].args[i]);

const exported = new Map();
function make(key) {
  const { function: fn, namespace, call, class: index } = schema.exported(key);
  if (fn) return rust.functionFor(key);
  if (!namespace) return rust.classAt(index);
  return assign(call ? make(call) : {}, fromEntries(namespace.map(key => [schema.exported(key).function.name, exports.bound(key)])));
}

function printArchive(hasColors, isOnOneLine, quotesStrings, indent) {
  return rust.printArchive(this, hasColors, indent);
}

/** `file.name`, for what `file.bind.ts` exports by that name */
exports.bound = key => {
  if (!exported.has(key)) exported.set(key, make(key));
  return exported.get(key);
};
put(exports, "URLPattern", { get: () => exports.bound("URLPattern.URLPattern") });
const calls = new Map();
exports.callInstance = (it, given) => {
  const index = rust.classOf(it);
  if (!calls.has(index)) calls.set(index, invoker(schema.classAt(index).callInstance));
  return calls.get(index)([it], given);
};
exports.prepare = (names, all = schema.namesOfClasses()) => keysOf(all).forEach(i => names.test(all[i]) && rust.classAt(+i));
exports.converted = (name, v) => namedConversion(name).attempt(v, new Source(name));
exports.enumerationValue = index => described("enumerationValues")[index];
exports.memberNames = () => described("memberNames");
