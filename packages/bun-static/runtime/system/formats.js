// What Bun.YAML, Bun.TOML, Bun.JSON5, Bun.JSONC and Bun.XML have in common. The parsers are Bun's own.

/** As in static_tier_formats.rs. */
const KINDS = ["YAML", "TOML", "JSON5", "JSONC", "XML"];
const [ERROR, AS_JSON] = [0, 1];
const [CONSTANT, ALIAS, SEQUENCE] = [0, 1, 2];

const define = (o, key, value) =>
  Object.defineProperty(o, key, { __proto__: null, value, writable: true, enumerable: true, configurable: true });
function fromTokens(tokens, aside) {
  const [made, pending] = [[], []];
  let [at, taken] = [0, 0];
  function next() {
    const scalar = tokens[at++];
    if (scalar !== null) return scalar;
    const [token, operand] = [tokens[at] & 3, tokens[at++] >>> 2];
    if (token === CONSTANT) return operand > 1 ? aside[taken++] : operand ? NaN : null;
    if (token === ALIAS) return made[operand];
    const o = made[made.push(token === SEQUENCE ? [] : {}) - 1];
    // A key that is a collection may not be complete yet.
    for (let n = 0, waits; n < operand; n++) {
      const key = next();
      if (token === SEQUENCE) o.push(key);
      else (waits ||= $isObject(key)) ? pending.push([o, key, next()]) : define(o, key, next());
    }
    return o;
  }
  const root = next();
  for (const [o, key, value] of pending) define(o, `${key}`, value);
  return root;
}
/** Undefined leaves it to the engine. */
function parse(name, input) {
  const source = typeof input === "string" ? input : name === "JSONC" ? undefined : $typedArrayOf(input);
  if (source === undefined) return;
  if (name === "JSONC" && !source.length) throw new SyntaxError("JSONC Parse error: Unexpected end of input");
  const aside = $sys.dataTokens(KINDS.indexOf(name), source);
  if (!aside) return;
  const reply = aside[aside.length - 1];
  const kind = reply[0];
  let value = kind === ERROR ? undefined : $prelude.parseBytes(reply, 1, reply.length, true);
  const text = value === undefined && reply.toString("utf8", 1);
  $sys.freeBytes(reply);
  if (kind === ERROR) throw new SyntaxError(`${name} Parse error: ${text}`);
  if (text) value = $prelude.parseJSON(text);
  return kind === AS_JSON ? value : fromTokens(value, aside);
}

// The writers cannot share Bun's code, which works on the engine's values. They read the same properties in the same order.

const types = () => require("node:util/types");
const isProxy = o => ($prelude.isHost(o) ? types().isProxy(o) : !!$prelude.partsOfProxy(o));
const isList = x => Array.isArray(x) && !isProxy(x);
const isSkipped = x => x === undefined || typeof x === "symbol" || (typeof x === "function" && !isProxy(x));
function unboxed(x) {
  if (typeof x !== "object" || x === null || !types().isBoxedPrimitive(x)) return x;
  if (types().isNumberObject(x)) return +x;
  if (types().isStringObject(x)) return `${x}`;
  if (types().isSymbolObject(x)) return x;
  return (types().isBooleanObject(x) ? Boolean : BigInt).prototype.valueOf.call(x);
}
/** Whether there is anything to write. */
function isWritten(name, value, replacer) {
  if (isSkipped(value)) return false;
  if (replacer != null) throw new Error(`${name}.stringify does not support the replacer argument`);
  return true;
}
/** One level of indentation, which may be empty. */
function stepOf(given) {
  const space = unboxed(given);
  if (typeof space === "number") return space >= 1 ? " ".repeat(Math.min(space, 10)) : "";
  return typeof space === "string" ? space.slice(0, 10) : "";
}
/** Returns a function that quotes a text. "letters" has each short escape behind its character, and the others are numbers. */
function quoter(mark, escaped, letters, prefix) {
  const escapes = { __proto__: null, [mark]: `\\${mark}`, "\\": "\\\\" };
  for (let n = 0; n < letters.length; n += 2) escapes[letters[n]] = `\\${letters[n + 1]}`;
  const escape = c => escapes[c] ?? prefix + c.charCodeAt(0).toString(16).padStart(2, "0");
  return text => mark + text.replace(escaped, escape) + mark;
}
/** The collections that are being written. */
class Ancestors extends Set {
  enter(name, o) {
    if (this.has(o)) throw new Error(`Converting circular structure to ${name}`);
    this.add(o);
  }
}
const bigIntError = name => new Error(`${name}.stringify cannot serialize BigInt`);

module.exports = { Ancestors, bigIntError, isList, isSkipped, isWritten, parse, quoter, stepOf, unboxed };
