// The messages of errors with codes, as src/jsc/bindings/ErrorCode.cpp words them.

const { codedError } = require("./errors");

const TABLE = $data.errorCodes;
const CLASSES = { __proto__: null, Error, TypeError, RangeError, SyntaxError, URIError };
const PRIMITIVES = ["string", "function", "number", "object", "Function", "Object", "boolean", "bigint", "symbol"];
const ESCAPES = { __proto__: null, "\b": "b", "\t": "t", "\n": "n", "\f": "f", "\r": "r", "\\": "\\" };

const nameOf = f => ($prelude.isHost(f) ? f.name : require("./printedMembers").nameOf(f));
function quoted(text) {
  const escaped = text.replace(
    /[\0-\x1f\\\x7f-\x9f]/g,
    c => `\\${ESCAPES[c] ?? `x${c.charCodeAt(0).toString(16).padStart(2, "0")}`}`,
  );
  return text.includes("'") ? `"${escaped.replaceAll('"', '\\"')}"` : `'${escaped}'`;
}
/** JSValueToStringSafe */
function valueText(x, quotes) {
  if (typeof x === "string") return quotes ? quoted(x) : x;
  if (typeof x === "symbol") return x.description ? x.toString() : "symbol";
  if (typeof x === "bigint") return `${x}n`;
  if (typeof x === "function") return nameOf(x) ? `[Function: ${nameOf(x)}]` : "[Function (anonymous)]";
  return $isObject(x) ? $provided("Bun.inspect", require("./inspect"))(x, { compact: true, depth: 65535 }) : `${x}`;
}
/** determineSpecificType */
function typeText(x) {
  if (x == null) return `${x}`;
  if (typeof x === "function") return `function ${nameOf(x)}`;
  if (typeof x === "object") {
    const C = x.constructor;
    return C ? `an instance of ${C.name}` : valueText(x);
  }
  if (typeof x !== "string") return `type ${typeof x} (${String(x)}${typeof x === "bigint" ? "n" : ""})`;
  const text = x.length > 28 ? `${x.slice(0, 25)}...` : x;
  return `type string (${x.includes("'") ? `"${text.replaceAll('"', '\\"')}"` : `'${text}'`})`;
}
function numberText(x) {
  if (Object.is(x, -0)) return "-0";
  if (!(typeof x === "bigint" || Number.isInteger(x)) || (x >= -(2 ** 32) && x <= 2 ** 32)) return valueText(x);
  const digits = `${x}`;
  let [end, groups] = [digits.length, typeof x === "bigint" ? "n" : ""];
  for (; end >= (x < 0 ? 5 : 4); end -= 3) groups = `_${digits.slice(end - 3, end)}${groups}`;
  return digits.slice(0, end) + groups;
}

const listOf = (words, last) =>
  words.length < 3 ? words.join(` ${last} `) : `${words.slice(0, -1).join(", ")}, ${last} ${words.at(-1)}`;
const withArticle = phrase => (/[A-Z]/.test(phrase) ? `an ${phrase}` : phrase);
function expectation(expected) {
  if (!Array.isArray(expected))
    return / /.test(expected) && !/, | or /.test(expected) ? withArticle(expected) : `of type ${expected}`;
  const [types, classes, others] = [[], [], []];
  for (const name of expected)
    if (PRIMITIVES.includes(name)) types.push(name.toLowerCase());
    else (/^[A-Z][A-Za-z\d]*$/.test(name) ? classes : others).push(name);
  if (classes.length && types.includes("object")) (types.splice(types.indexOf("object"), 1), classes.push("Object"));
  const choices = [
    types.length && `${types.length > 1 ? "one " : ""}of type ${listOf(types, "or")}`,
    classes.length && `an instance of ${listOf(classes, "or")}`,
    others.length && (others.length > 1 ? `one of ${listOf(others, "or")}` : withArticle(others[0])),
  ];
  return choices.filter(Boolean).join(" or ");
}
const roleOf = name => (`${name}`.includes(".") ? "property" : "argument");

/** Those that are more than text around their arguments. */
const MESSAGES = {
  __proto__: null,
  ERR_INVALID_ARG_TYPE(name, expected, value) {
    const subject = `${name}`.endsWith(" argument") ? name : `"${name}" ${roleOf(name)}`;
    return `The ${subject} must be ${expectation(expected)}. Received ${typeText(value)}`;
  },
  ERR_INVALID_ARG_VALUE: (name, value, reason = "is invalid") =>
    `The ${roleOf(name)} '${name}' ${reason}. Received ${valueText(value, true)}`,
  ERR_OUT_OF_RANGE: (name, range, value) =>
    `The value of "${name}" is out of range. It must be ${range}. Received ${numberText(value)}`,
  ERR_INVALID_RETURN_VALUE: (expected, name, value) =>
    `Expected ${expected} to be returned from the "${name}" function but got ${typeText(value)}.`,
  ERR_MISSING_ARGS(...names) {
    const inQuotes = name => `"${name}"`;
    return names.length > 1
      ? `The ${listOf(names.map(inQuotes), "and")} arguments must be specified`
      : `The ${[names[0]].flat().map(inQuotes).join(" or ")} argument must be specified`;
  },
  ERR_BUFFER_OUT_OF_BOUNDS: name =>
    name === undefined ? "Attempt to access memory outside buffer bounds" : `"${name}" is outside of buffer bounds`,
  ERR_INVALID_ADDRESS_FAMILY: (family, host, port) => `Invalid address family: ${family} ${host}:${port}`,
  ERR_INVALID_CHAR: (place, field) => `Invalid character in ${place}${field === undefined ? "" : ` ["${field}"]`}`,
  ERR_INVALID_IP_ADDRESS: address => `Invalid IP address: ${address}`,
  ERR_INVALID_MIME_SYNTAX: (part, text, at) =>
    `The MIME syntax for a ${part} in "${text}" is invalid${(at | 0) === -1 ? "" : ` at ${at | 0}`}`,
  ERR_INVALID_URL: () => "Invalid URL",
  ERR_OPERATION_FAILED: reason => `Operation failed: ${valueText(reason)}`,
  ERR_TLS_CERT_ALTNAME_INVALID: reason => `Hostname/IP does not match certificate's altnames: ${reason}`,
  ERR_UNHANDLED_ERROR: text => (text === undefined ? "Unhandled error." : `Unhandled error. (${text})`),
  ERR_UNKNOWN_ENCODING: encoding => `Unknown encoding: ${valueText(encoding)}`,
};
const FIELDS = {
  __proto__: null,
  ERR_INVALID_ADDRESS_FAMILY: (_, host, port) => ({ host, port }),
  ERR_INVALID_URL: (input, base) => (base == null ? { input } : { input, base }),
  ERR_TLS_CERT_ALTNAME_INVALID: (reason, host, cert) => ({ reason, host, cert }),
};

/** What $ERR_CODE(...args) returns, by the number of the code. Undefined if only the engine knows. */
function makeError(number, ...args) {
  const at = TABLE.indexOf(`\n${number} `);
  if (at < 0) return;
  const [code, type, name, pieces] = $prelude.parseJSON(
    TABLE.slice(TABLE.indexOf("[", at), TABLE.indexOf("\n", at + 1)),
  );
  if (!(type in CLASSES) || !(pieces || code in MESSAGES)) return;
  const message = pieces ? pieces.reduce((text, piece, n) => `${text}${args[n - 1]}${piece}`) : MESSAGES[code](...args);
  return Object.assign(codedError(CLASSES[type], code, message, name), FIELDS[code]?.(...args));
}

module.exports = { makeError, typeText, valueText };
