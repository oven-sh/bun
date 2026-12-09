"use strict";

const { setPrototypeOf } = Object;
const ESCAPES = { __proto__: null, "\b": "\\b", "\t": "\\t", "\n": "\\n", "\f": "\\f", "\r": "\\r", "\\": "\\\\", "'": "'", '"': '"' };
const nameOf = f => (typeof f.name === "string" ? f.name : "");

function quoted(text) {
  const quote = text.includes("'") ? '"' : "'";
  const escape = c => (c === quote ? "\\" + c : (ESCAPES[c] ?? "\\x" + c.charCodeAt(0).toString(16).padStart(2, "0")));
  return quote + text.replace(/[\0-\x1f\x7f-\x9f\\'"]/g, escape) + quote;
}

/** `JSValueToStringSafe` */
function shown(v, quotes) {
  if (typeof v === "string") return quotes ? quoted(v) : v;
  if (typeof v === "symbol") return v.description ? String(v) : "symbol";
  if (typeof v === "function" && binding.kindOf(v) !== "Proxy") return nameOf(v) ? `[Function: ${nameOf(v)}]` : "[Function (anonymous)]";
  return (typeof v === "object" && v !== null) || typeof v === "function" || typeof v === "bigint" ? binding.inspectOnOneLine(v) : `${v}`;
}

/** `determineSpecificType` */
function describe(v) {
  if (v == null) return `${v}`;
  if (typeof v === "function") return `function ${nameOf(v)}`;
  if (typeof v === "object") {
    const { constructor } = v;
    return constructor ? `an instance of ${constructor.name}` : shown(v);
  }
  if (typeof v !== "string") return `type ${typeof v} (${String(v)}${typeof v === "bigint" ? "n" : ""})`;
  const text = v.length > 28 ? v.slice(0, 25) + "..." : v;
  return `type string (${v.includes("'") ? `"${text.replaceAll('"', '\\"')}"` : `'${text}'`})`;
}

function maker(code, { name, prototype }, message) {
  return function make(...args) {
    return binding.newCoded(prototype, name, code, typeof message === "string" ? message : message(...args), undefined, make);
  };
}

function define(code, Base, message) {
  exports[code] = maker(code, Base, message);
}

/** `key` is a code, or a code with the name of another class than the usual one after it. */
exports.withCode = function withCode(key, message, options) {
  const row = require("internal/bun/error-codes")[key];
  const code = key.endsWith("Error") ? key.replace(/_[A-Z][a-z]+Error$/, "") : key;
  return binding.newCoded((row?.[0] ?? Error).prototype, row?.[1] ?? "Error", code, message, options, withCode);
};
exports.maker = maker;
exports.describe = describe;
exports.shown = shown;

const received = v => ` Received ${describe(v)}`;
const kind = name => (name.includes(".") ? "property" : "argument");
const subject = name => (name.endsWith(" argument") ? name : `"${name}" ${kind(name)}`);

function grouped(digits) {
  let [rest, end] = ["", digits.length];
  for (; end >= (digits[0] === "-" ? 5 : 4); end -= 3) rest = "_" + digits.slice(end - 3, end) + rest;
  return digits.slice(0, end) + rest;
}

function amount(v) {
  if (typeof v === "bigint") return (v > 2n ** 32n || v < -(2n ** 32n) ? grouped(`${v}`) : v) + "n";
  return Number.isInteger(v) && Math.abs(v) > 2 ** 32 ? grouped(`${v}`) : v === 0 && 1 / v < 0 ? "-0" : shown(v);
}

function defineAll() {
  define("ERR_INVALID_ARG_TYPE", TypeError, (name, expected, v) => `The ${subject(`${name}`)} must be ${expected}.${received(v)}`);
  define(
    "ERR_INVALID_ARG_VALUE",
    TypeError,
    (name, v, why = "is invalid") => `The ${kind(`${name}`)} '${name}' ${why}. Received ${shown(v, true)}`,
  );
  define(
    "ERR_OUT_OF_RANGE",
    RangeError,
    (name, range, v) => `The value of "${name}" is out of range. It must be ${range}. Received ${amount(v)}`,
  );
  define("ERR_BUFFER_OUT_OF_BOUNDS", RangeError, name =>
    name !== undefined ? `"${name}" is outside of buffer bounds` : "Attempt to access memory outside buffer bounds",
  );
  define("ERR_UNKNOWN_ENCODING", TypeError, name => `Unknown encoding: ${shown(name)}`);
  define("ERR_STREAM_UNSHIFT_AFTER_END_EVENT", Error, "stream.unshift() after end event");
  define("ERR_STRING_TOO_LONG", Error, "Cannot create a string longer than 2147483647 characters");
  define("ERR_INVALID_BUFFER_SIZE", RangeError, size => `Buffer size must be a multiple of ${size}`);
  define(
    "ERR_INVALID_MIME_SYNTAX",
    TypeError,
    (part, text, at) => `The MIME syntax for a ${part} in "${text}" is invalid${at < 0 ? "" : ` at ${at}`}`,
  );
  define("ERR_UNKNOWN_SIGNAL", TypeError, name => `Unknown signal: ${shown(name)}`);
  define("ERR_ARG_NOT_ITERABLE", TypeError, v => `${require("internal/bun/util/inspect").inspect(v)} must be iterable`);
  define("ERR_ASSERTION", Error, message => message);
  define("ERR_BUFFER_TOO_LARGE", RangeError, most => `Cannot create a Buffer larger than ${most} bytes`);
  define("ERR_INCOMPATIBLE_OPTION_PAIR", TypeError, (a, b) => `Option "${a}" cannot be used in combination with option "${b}"`);
  define("ERR_INVALID_OBJECT_DEFINE_PROPERTY", TypeError, message => message);
  define(
    "ERR_UNCAUGHT_EXCEPTION_CAPTURE_ALREADY_SET",
    Error,
    "`process.setupUncaughtExceptionCapture()` was called while a capture callback was already active",
  );
  define("ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING", TypeError, "A dynamic import callback was not specified.");
  define("ERR_VM_MODULE_ALREADY_LINKED", Error, "Module has already been linked");
  define("ERR_VM_MODULE_CACHED_DATA_REJECTED", Error, "cachedData buffer was rejected");
  define("ERR_VM_MODULE_CANNOT_CREATE_CACHED_DATA", Error, "Cached data cannot be created for a module which has been evaluated");
  define("ERR_VM_MODULE_DIFFERENT_CONTEXT", Error, "Linked modules must use the same context");
  define("ERR_VM_MODULE_LINK_FAILURE", Error, message => message);
  define("ERR_VM_MODULE_NOT_MODULE", Error, "Provided module is not an instance of Module");
  define("ERR_VM_MODULE_STATUS", Error, why => `Module status ${why}`);
  define("ERR_INVALID_URI", URIError, "URI malformed");
  define("ERR_INVALID_TUPLE", TypeError, (name, form) => `${name} must be an iterable ${form} tuple`);
  define("ERR_INVALID_STATE", Error, why => `Invalid state: ${why}`);
  define(
    "ERR_INVALID_RETURN_VALUE",
    TypeError,
    (what, name, v) => `Expected ${what} to be returned from the "${name}" function but got ${describe(v)}.`,
  );
  define("ERR_AMBIGUOUS_ARGUMENT", TypeError, (name, why) => `The "${name}" argument is ambiguous. ${why}`);
  define("ERR_ILLEGAL_CONSTRUCTOR", TypeError, "Illegal constructor");
  define("ERR_EVENT_RECURSION", Error, type => `The event "${type}" is already being dispatched`);
  define("ERR_USE_AFTER_CLOSE", Error, name => `${name} was closed`);
  define("ERR_BODY_ALREADY_USED", TypeError, "Body already used");
  define("ERR_FORMDATA_PARSE_ERROR", TypeError, "Can't decode form data from body because of incorrect MIME type/boundary");
  define("ERR_CRYPTO_HASH_FINALIZED", Error, "Digest already called");
  define("ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH", RangeError, "Input buffers must have the same byte length");
  define("ERR_CONSOLE_WRITABLE_STREAM", TypeError, name => `Console expects a writable stream instance for ${name}`);
  define("ERR_INVALID_URL", TypeError, "Invalid URL");
  define("ERR_INVALID_URL_SCHEME", TypeError, scheme => `The URL must be of scheme ${scheme}`);
  define("ERR_INVALID_FILE_URL_HOST", TypeError, 'File URL host must be "localhost" or empty on linux');
  define("ERR_INVALID_FILE_URL_PATH", TypeError, "File URL path must not include encoded / characters");
  define("ERR_INVALID_THIS", TypeError, name => `Value of "this" must be of type ${name}`);
  define("ERR_MISSING_ARGS", TypeError, name => `The ${name} must be specified`);
  define("ERR_UNHANDLED_ERROR", Error, what => `Unhandled error. (${what})`);
  define("ERR_METHOD_NOT_IMPLEMENTED", Error, name => `The ${name} method is not implemented`);
  define("ERR_NOT_IMPLEMENTED", Error, name => `${name} is not implemented`);
  define("ERR_MULTIPLE_CALLBACK", Error, "Callback called multiple times");
  define("ERR_STREAM_ALREADY_FINISHED", Error, name => `Cannot call ${name} after a stream was finished`);
  define("ERR_STREAM_DESTROYED", Error, name => `Cannot call ${name} after a stream was destroyed`);
  define("ERR_STREAM_NULL_VALUES", TypeError, "May not write null values to stream");
  define("ERR_STREAM_PREMATURE_CLOSE", Error, "Premature close");
  define("ERR_STREAM_PUSH_AFTER_EOF", Error, "stream.push() after EOF");
  define("ERR_STREAM_WRITE_AFTER_END", Error, "write after end");
  define("ERR_FALSY_VALUE_REJECTION", Error, "Promise was rejected with falsy value");
  define("ERR_ENCODING_INVALID_ENCODED_DATA", TypeError, name => `The encoded data was not valid for encoding ${name}`);
  define("ERR_ENCODING_NOT_SUPPORTED", RangeError, name => `The "${name}" encoding is not supported`);
  define("ERR_FS_EISDIR", Error, path => `Path is a directory: rm returned EISDIR (is a directory) ${path}`);
  define("ERR_DIR_CLOSED", Error, "Directory handle was closed");
  define("ERR_PARSE_ARGS_UNKNOWN_OPTION", TypeError, name => `Unknown option '${name}'`);
  define("ERR_PARSE_ARGS_INVALID_OPTION_VALUE", TypeError, message => message);
  define(
    "ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL",
    TypeError,
    name => `Unexpected argument '${name}'. This command does not take positional arguments`,
  );
  define("ERR_INVALID_THIS", TypeError, name => `Value of "this" must be of type ${name}`);
  exports.ERR_MISSING_ARGS.plain = () => Object.assign(new TypeError("Not enough arguments"), { code: "ERR_MISSING_ARGS" });
}

/** A text has to fit into a buffer as UTF-8. */
exports.fitting = function fitting(v) {
  if (typeof v === "string" && v.length > 2 ** 29 && Buffer.byteLength(v) >= 2 ** 31) throw new RangeError("Out of memory");
  return v;
};

exports.abortError = (message = "The operation was aborted", options) => exports.withCode("ABORT_ERR", message, options);

const textOf = m => (binding.option(m, "what") ? `Cannot find ${m.what} from '${m.referrer}'` : m.text);

const print = (m, hasColors) =>
  [binding.formatMessage(textOf(m), m.level, m.position, hasColors), ...(m.notes.length > 0 ? [""] : [])]
    .concat(m.notes.map(note => binding.formatMessage(note.message, "note", note.position, hasColors)))
    .join("\n");

/** What a WeakMap does, for objects that get their value once, when they are made */
exports.hiddenField = () => {
  const field = class extends function Same(made) { return made; } {
    #value;
    constructor(made, value) {
      super(made);
      this.#value = value;
    }
    static has = v => typeof v === "object" && v !== null && #value in v;
    static get = v => (typeof v === "object" && v !== null && #value in v ? v.#value : undefined);
    static set = (made, value) => void new field(made, value);
  };
  return field;
};

function messageClass(name, inJSON, others) {
  const fields = [...inJSON, ...others];
  function Illegal() {
    if (new.target) throw exports.ERR_ILLEGAL_CONSTRUCTOR();
    throw binding.coded(new TypeError(`${name} constructor cannot be invoked without 'new'`), "ERR_ILLEGAL_CONSTRUCTOR");
  }
  const c = Object.defineProperty(Illegal, "name", { __proto__: null, value: name });
  const all = exports.hiddenField();
  const own = (v, field, accessor) => {
    if (!all.has(v)) throw accessor ? wrongReceiver(c, field, accessor) : exports.expectedThis(name, v);
    return all.get(v);
  };
  function toJSON() {
    const shown = { ...own(this), message: own(this).said };
    return { name, ...Object.fromEntries(inJSON.filter(f => shown[f] !== undefined).map(f => [f, shown[f]])) };
  }
  function toString() { return `${name}: ${own(this).said}`; }
  const primitive = { [Symbol.toPrimitive](hint) { return hint === "default" || hint === "string" ? toString.call(this) : (own(this), null); } };
  Object.defineProperty(c, "prototype", { __proto__: null, value: Object.create(Error.prototype), writable: false, configurable: false });
  for (const field of fields.toSorted()) {
    const set = field === "message" || field === "stack" ? function (v) { own(this, field, "setter")[field] = v; } : undefined;
    Object.defineProperty(c.prototype, field, { __proto__: null, get() { return own(this, field, "getter")[field]; }, set, enumerable: true });
  }
  Object.defineProperties(c.prototype, {
    toJSON: { __proto__: null, value: toJSON, writable: true, enumerable: true },
    toString: { __proto__: null, value: toString, writable: true, enumerable: true },
    name: { __proto__: null, value: name, enumerable: true, configurable: true },
    constructor: { __proto__: null, value: c, writable: true, configurable: true },
    [Symbol.toPrimitive]: { __proto__: null, value: primitive[Symbol.toPrimitive], writable: true, configurable: true },
    [Symbol.toStringTag]: { __proto__: null, value: name, configurable: true },
  });
  Object.defineProperty(c.prototype, binding.cloneAs, { __proto__: null, value() {} });
  c.prototype[binding.printAs] = function (hasColors) { return all.has(this) ? print(all.get(this), hasColors) : undefined; };
  exports[name] = c;
  exports["is" + name] = v => all.has(v);
  exports["partsOf" + name] = v => (all.has(v) ? [name, textOf(all.get(v)), print(all.get(v), false)] : undefined);
  return (values, stack) => {
    const whole = { level: "error", position: null, notes: [], line: 0, column: 0, text: values.message, said: values.message, stack, ...values };
    return new all(binding.newMessage(c.prototype), whole);
  };
}

const built = messageClass("BuildMessage", ["position", "message", "level"], ["line", "column", "notes"]);
exports.buildMessage = (message, position = null, level = "error", notes = []) =>
  built({ message, position, level, notes, line: (position?.line ?? 1) - 1, column: (position?.column ?? 1) - 1 });

const unresolved = messageClass(
  "ResolveMessage",
  ["position", "message", "level", "specifier", "importKind", "referrer"],
  ["code", "requireStack", "stack", "line", "column"],
);
exports.resolveMessage = values => unresolved(values, `ResolveMessage: ${values.message}`);

Object.assign(exports, { BuildError: exports.BuildMessage, ResolveError: exports.ResolveMessage });

exports.expectFunction = (v, name) => {
  if (typeof v !== "function") throw exports.ERR_INVALID_ARG_TYPE(name, "of type function", v);
};

exports.expectString = (v, name) => {
  if (typeof v !== "string") throw exports.ERR_INVALID_ARG_TYPE(name, "of type string", v);
};

exports.expectNumber = (v, name, least = -Infinity, most = Infinity) => {
  if (typeof v !== "number") throw exports.ERR_INVALID_ARG_TYPE(name, "of type number", v);
  if (v >= least && v <= most) return v;
  const bounds = [least > -Infinity && `>= ${least}`, most < Infinity && `<= ${most}`].filter(Boolean);
  if (bounds.length > 0) throw exports.ERR_OUT_OF_RANGE(name, bounds.join(" && "), v);
  return v;
};

exports.expectInteger = (v, name, least = Number.MIN_SAFE_INTEGER, most = Number.MAX_SAFE_INTEGER) => {
  if (typeof v !== "number") throw exports.ERR_INVALID_ARG_TYPE(name, "of type number", v);
  if (!Number.isInteger(v)) throw exports.ERR_OUT_OF_RANGE(name, "an integer", v);
  if (v < least || v > most) throw exports.ERR_OUT_OF_RANGE(name, `>= ${least} && <= ${most}`, v);
  return v + 0;
};

exports.expectBoolean = (v, name) => {
  if (typeof v !== "boolean") throw exports.ERR_INVALID_ARG_TYPE(name, "of type boolean", v);
};

exports.expectObject = (v, name) => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw exports.ERR_INVALID_ARG_TYPE(name, "of type object", v);
};

exports.expectArray = (v, name) => {
  if (!Array.isArray(v)) throw exports.ERR_INVALID_ARG_TYPE(name, "an instance of Array", v);
};

exports.expectSignal = (v, name) => {
  if (v !== undefined && (Object(v) !== v || !("aborted" in v)))
    throw exports.ERR_INVALID_ARG_TYPE(name, "of type AbortSignal", v);
};

exports.expectOneOf = (v, name, all) => {
  if (!all.includes(v))
    throw exports.ERR_INVALID_ARG_VALUE(
      name,
      v,
      "must be one of: " + all.map(x => (typeof x === "string" ? `'${x}'` : shown(x))).join(", "),
    );
};

exports.unsupported = name =>
  function () {
    throw exports.ERR_NOT_IMPLEMENTED(name);
  };

/** Makes classes look like those that Web IDL describes. */
const invalidThis = message => binding.coded(new TypeError(message), "ERR_INVALID_THIS");

function wrongReceiver(c, name, accessor, self) {
  if (/Stream(?<!coderStream)|Strategy/.test(c.name)) return exports.ERR_INVALID_THIS(c.name);
  if (c.name === "Crypto" && !accessor) return exports.expectedThis(c.name, self);
  if (accessor) return new TypeError(`The ${c.name}.${name} ${accessor} can only be used on instances of ${c.name}`);
  return invalidThis(`Can only call ${c.name}.${name} on instances of ${c.name}`);
}

const { isPrototypeOf } = Object.prototype;

function guarded(c, name, f, accessor) {
  if (typeof f !== "function" || c.name === "EventTarget" || name === "markResourceTiming" || f[Symbol.toStringTag]) return f;
  const { prototype } = c;
  const { [f.name]: checked } = {
    [f.name]() {
      if (!isPrototypeOf.call(prototype, this)) throw wrongReceiver(c, name, accessor, this);
      return accessor === "getter" ? f.call(this) : f.apply(this, arguments);
    },
  };
  return Object.defineProperty(checked, "length", { __proto__: null, value: f.length });
}

/** What is thrown if the class is called without `new`. The name takes the place of `@`. */
exports.withoutNew = (c, message, code = "ERR_ILLEGAL_CONSTRUCTOR") => {
  const value = () => {
    const e = new TypeError(message.replaceAll("@", c.name));
    throw code ? binding.coded(e, code) : e;
  };
  Object.defineProperty(c, binding.withoutNew, { __proto__: null, value, configurable: true });
};

/** `refuse` gets the name of the method that has found no private name in what it was given for `this`. */
exports.wary = [];
exports.waryOfStrangers = (c, refuse) => void exports.wary.push(c, refuse);

exports.canOnlyCall = (of, name) => invalidThis(`Can only call ${of}.${name} on instances of ${of}`);
exports.invalidThis = invalidThis;
exports.expectedThis = (name, v) => invalidThis(`Expected this to be instanceof ${name}${v === undefined ? "" : ", but received " + describe(v)}`);

/** Puts the members of a prototype into the order that they have in Bun. */
exports.arrange = (proto, names) => {
  for (const name of names) {
    const d = Object.getOwnPropertyDescriptor(proto, name);
    delete proto[name];
    Object.defineProperty(proto, name, { __proto__: null, ...d });
  }
};

exports.webInterface = (...classes) => {
  for (const c of classes) {
    exports.withoutNew(c, "Use `new @(...)` instead of `@(...)`");
    for (const name of Object.getOwnPropertyNames(c))
      if (!["length", "name", "prototype"].includes(name)) Object.defineProperty(c, name, { __proto__: null, enumerable: true });
    for (const [name, d] of Object.entries(Object.getOwnPropertyDescriptors(c.prototype))) {
      const parts =
        Object.hasOwn(d, "value")
          ? { value: guarded(c, name, d.value) }
          : { get: guarded(c, name, d.get, "getter"), set: guarded(c, name, d.set, "setter") };
      if (name !== "constructor") Object.defineProperty(c.prototype, name, { __proto__: null, ...parts, enumerable: true });
      for (const alias of [Symbol.iterator, Symbol.asyncIterator])
        if (Object.hasOwn(d, "value") && c.prototype[alias] === d.value) c.prototype[alias] = parts.value;
    }
    Object.defineProperty(c.prototype, Symbol.toStringTag, { __proto__: null, value: c.name, configurable: true });
    if (!(binding.cloneAs in c.prototype)) Object.defineProperty(c.prototype, binding.cloneAs, { __proto__: null, value() {} });
    binding.showValues(c.prototype);
  }
};

const iteratorPrototypes = new Map();
const steps = exports.hiddenField();

function stepOf(it) {
  if (!steps.has(it)) throw invalidThis("Cannot call next() on a non-Iterator object");
  return steps.get(it);
}

exports.iterator = (tag, step) => {
  if (!iteratorPrototypes.has(tag)) {
    const proto = { __proto__: Iterator.prototype, next() { return stepOf(this)(); } };
    iteratorPrototypes.set(tag, Object.defineProperty(proto, Symbol.toStringTag, { __proto__: null, value: tag, configurable: true }));
  }
  const it = Object.create(iteratorPrototypes.get(tag));
  steps.set(it, step);
  return it;
};

/** The makers are defined when the first one is asked for. */
setPrototypeOf(exports, new Proxy({}, { __proto__: null, get: (_, name) => (defineAll(), setPrototypeOf(exports, null), exports[name]) }));
