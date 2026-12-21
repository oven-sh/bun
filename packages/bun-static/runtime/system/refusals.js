// The errors for arguments that the prelude and the validators do not take. Undefined leaves a case to the engine.

const { codedError } = require("./errors");
const { valueText } = require("./wording");

const MAX_BYTES = 2 ** 32;
const ENCODINGS = /^(utf-?8|utf-?16-?le|ucs-?2|latin1|binary|ascii|hex|base64(url)?|buffer|)$/i;
const OPERATIONS = {
  __proto__: null,
  "+": "addition",
  "-": "subtraction",
  "*": "multiplication",
  "/": "division",
  "%": "remainder",
  "**": "exponentiation",
  "&": "bitwise 'and' operation",
  "|": "bitwise 'or' operation",
  "^": "bitwise 'xor' operation",
  "<<": "left shift operation",
  ">>": "signed right shift operation",
};

const typeError = message => codedError(TypeError, "ERR_INVALID_ARG_TYPE", message);
const unlessOfType = (x, name, type) => (typeof x === type ? undefined : $ERR_INVALID_ARG_TYPE(name, type, x));
const unlessBytes = (x, name) =>
  ArrayBuffer.isView(x) || $typedArrayOf(x) ? undefined : $ERR_INVALID_ARG_TYPE(name, ["Buffer", "Uint8Array"], x);
function unlessInteger(x, name, least = Number.MIN_SAFE_INTEGER, most = Number.MAX_SAFE_INTEGER, and = "&&") {
  if (typeof x !== "number") return $ERR_INVALID_ARG_TYPE(name, "number", x);
  if (!Number.isInteger(x)) return $ERR_OUT_OF_RANGE(name, "an integer", x);
  if (x < least || x > most) return $ERR_OUT_OF_RANGE(name, `>= ${+least} ${and} <= ${+most}`, x);
}
function unlessNumber(x, name, least, most) {
  if (typeof x !== "number") return $ERR_INVALID_ARG_TYPE(name, "number", x);
  if ((least == null || x >= least) && (most == null || x <= most)) return;
  const bounds = [least != null && `>= ${least}`, most != null && `<= ${most}`];
  return $ERR_OUT_OF_RANGE(name, bounds.filter(Boolean).join(" && "), x);
}
const unlessFinite = (x, name) =>
  unlessNumber(x, name) ?? (Math.abs(x) === Infinity ? $ERR_OUT_OF_RANGE(name, "a finite number", x) : undefined);

/** For a value that has failed the test of core.js. */
function ofValidator(validator, x, name, a, b) {
  if (typeof name !== "string" && validator !== "validatePort" && validator !== "validateBuffer") return;
  switch (validator) {
    case "validateObject":
      return $ERR_INVALID_ARG_TYPE(name, "object", x);
    case "validateInteger":
      return unlessInteger(x, name, a, b);
    case "validateInt32":
      return unlessInteger(x, name, a === undefined ? -(2 ** 31) : a, b === undefined ? 2 ** 31 - 1 : b);
    case "validateUint32":
      return unlessInteger(x, name, a ? 1 : 0, 2 ** 32 - 1);
    case "validateNumber":
      return unlessNumber(x, name, a, b);
    case "validateFiniteNumber":
      return unlessFinite(x, name);
    case "checkRangesOrGetDefault":
      return unlessFinite(x, name) ?? $ERR_OUT_OF_RANGE(name, `>= ${a} and <= ${b}`, x);
    case "validatePort": {
      if ($isObject(x) || typeof x === "symbol" || typeof x === "bigint" || Object.is(x, -0)) return;
      const range = `${a === undefined || a ? ">=" : ">"} 0 and < 65536`;
      const message = `${name ?? "Port"} should be ${range}. Received ${x}`;
      return codedError(RangeError, "ERR_SOCKET_BAD_PORT", message);
    }
    case "validateAbortSignal":
      return $ERR_INVALID_ARG_TYPE(name, "AbortSignal", x);
    case "validateArray":
      return Array.isArray(x)
        ? $ERR_INVALID_ARG_VALUE(name, x, `must be longer than ${a}`)
        : $ERR_INVALID_ARG_TYPE(name, ["Array"], x);
    case "validateBuffer":
      return x === undefined ? x : $ERR_INVALID_ARG_TYPE(name ?? "buffer", ["Buffer", "TypedArray", "DataView"], x);
    case "validateOneOf": {
      const choices = a.map(choice => (typeof choice === "string" ? `'${choice}'` : valueText(choice)));
      return $ERR_INVALID_ARG_VALUE(name, x, `must be one of: ${choices.join(", ")}`);
    }
  }
}

function ofPath(name, args) {
  const unlessText = (x, label) =>
    typeof x === "string" || x instanceof String
      ? undefined
      : typeError(`The "${label}" property must be of type string, got ${Array.isArray(x) ? "array" : typeof x}`);
  const isOdd = x => typeof x !== "string";
  if (args.some(x => $isObject(x) && ($prelude.isHost(x) || $prelude.partsOfProxy(x)))) return;
  if (name === "relative") return unlessText(args[0], "from") ?? unlessText(args[1], "to");
  if (name === "basename" && args[1] !== undefined) return unlessText(args[1], "ext") ?? unlessText(args[0], "path");
  if (name !== "join" && name !== "resolve") return unlessText(args[0], "path");
  const at = name === "join" ? args.findIndex(isOdd) : args.findLastIndex(isOdd);
  return at < 0 ? undefined : unlessText(args[at], `paths[${at}]`);
}
function ofInput(module, name, ...args) {
  const [a, b] = args;
  if (module === "node:path" || module === "node:path/win32") return ofPath(name, args);
  switch (`${module}.${name}`) {
    case "Buffer.from":
      if ($isObject(a) && !["Object", "Function", "Promise", "Map", "Set"].includes($prelude.kindToPrint(a))) return;
      return $ERR_INVALID_ARG_TYPE(
        "first argument",
        ["string", "Buffer", "ArrayBuffer", "Array", "Array-like Object"],
        a,
      );
    case "Buffer.alloc":
    case "Buffer.allocUnsafe":
    case "Buffer.allocUnsafeSlow":
      return unlessNumber(a, "size", 0, MAX_BYTES);
    case "emitter.on":
      return unlessOfType(b, "listener", "function");
    case "emitter.setMaxListeners":
      return unlessNumber(a, name, 0);
    case "globalThis.setTimeout":
    case "globalThis.setInterval":
    case "globalThis.setImmediate":
      return typeError(`${name} expects a function`);
    case "URL.canParse":
    case "URL.parse":
      return Object.assign(new TypeError("Not enough arguments"), { code: "ERR_MISSING_ARGS" });
    case "node:process.nextTick":
      return unlessOfType(a, "callback", "function");
    case "node:util.inherits":
      if (a == null) return $ERR_INVALID_ARG_TYPE("ctor", "function", a);
      if (b == null) return $ERR_INVALID_ARG_TYPE("superCtor", "function", b);
      return $ERR_INVALID_ARG_TYPE("superCtor.prototype", "object", undefined);
  }
}
function ofAccess(length, name, ...args) {
  const [, verb, type, bits] = /^(read|write)(U?Int|Float|Double)(\d*)/.exec(name) ?? [];
  if (!verb || (type.endsWith("Int") && !bits)) return;
  const size = type === "Float" ? 4 : type === "Double" ? 8 : bits / 8;
  const [value, at] = verb === "write" ? args : [0, args[0]];
  const least = type === "Int" ? -(2 ** (bits - 1)) : 0;
  const most = least + 2 ** bits - 1;
  if (bits && (value < least || value > most))
    return typeof at === "number" ? $ERR_OUT_OF_RANGE("value", `>= ${least} and <= ${most}`, value) : undefined;
  if (at === Infinity || at === -Infinity) return;
  if (length < size && Number.isInteger(at)) return $ERR_BUFFER_OUT_OF_BOUNDS();
  return unlessInteger(at, "offset", 0, length - size, "and");
}
function ofArithmetic(operator, a, b) {
  const types = [typeof a, typeof b];
  if (!(operator in OPERATIONS) || !types.every(type => type === "bigint" || type === "number")) return;
  if (types[0] !== types[1]) return new TypeError(`Invalid mix of BigInt and other type in ${OPERATIONS[operator]}.`);
  if (operator === "**" && b < 0) return new RangeError("Negative exponent is not allowed");
  if ((operator === "/" || operator === "%") && !b) return new RangeError("0 is an invalid divisor value.");
}
function ofConversion(x) {
  if (x == null) return new TypeError("Invalid argument type in ToBigInt operation");
  if (typeof x === "number") return new RangeError("Not an integer");
  if (typeof x === "string" && !/^([+-]?\d+|0x[\da-f]+|0o[0-7]+|0b[01]+|[+-]|)$/i.test(x.trim()))
    return new SyntaxError("Failed to parse String to BigInt");
}

/** For one of QUESTIONS in engine.js. */
function ofQuestion(what, ...values) {
  const [a, b] = values;
  switch (what) {
    case "this input to a host API":
      return ofInput(...values);
    case "this access to a Buffer":
      return ofAccess(...values);
    case "joining buffers":
      return a < 0 ? undefined : unlessBytes(b, `list[${a}]`);
    case "encoding text": {
      const unknown = values.slice(1).find(name => typeof name === "string" && !ENCODINGS.test(name));
      return unknown && a ? $ERR_UNKNOWN_ENCODING(unknown) : undefined;
    }
    case "arithmetic on a BigInt":
      return ofArithmetic(...values);
    case "converting to a BigInt":
      return ofConversion(a);
  }
}
/** For a call of a built-in function. */
function ofCall(f, self, a, b) {
  switch (f) {
    case Buffer.concat:
      return Array.isArray(a) ? undefined : $ERR_INVALID_ARG_TYPE("list", ["Array"], a);
    case Buffer.byteLength:
      return typeof a === "string" ||
        $prelude.isHost(a) ||
        a instanceof String ||
        ArrayBuffer.isView(a) ||
        $typedArrayOf(a)
        ? undefined
        : $ERR_INVALID_ARG_TYPE("string", ["string", "Buffer", "ArrayBuffer"], a);
    case Buffer.compare:
      return unlessBytes(a, "buf1") ?? (a instanceof Uint8Array ? unlessBytes(b, "buf2") : undefined);
    case Buffer.prototype.equals:
      return self instanceof Uint8Array ? unlessBytes(a, "otherBuffer") : undefined;
    case queueMicrotask:
      return unlessOfType(a, "callback", "function");
    case btoa:
      return typeof a === "string" && /[^\0-\xff]/.test(a)
        ? require("./signals").thrownException("The string contains invalid characters.", "InvalidCharacterError")
        : undefined;
  }
}

module.exports = { ofCall, ofQuestion, ofValidator };
