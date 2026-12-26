// What Bun.YAML, Bun.TOML, Bun.JSON5, Bun.JSONC and Bun.XML have in common. The parsers are Bun's own.

/** As in static_tier_formats.rs. */
const KINDS = ["YAML", "TOML", "JSON5", "JSONC", "XML"];

const define = (o, key, value) =>
  Object.defineProperty(o, key, { __proto__: null, value, writable: true, enumerable: true, configurable: true });
/** Undefined leaves it to the engine. */
function parse(name, input) {
  const source = typeof input === "string" ? input : name === "JSONC" ? undefined : $typedArrayOf(input);
  if (source === undefined) return;
  if (name === "JSONC" && !source.length) throw new SyntaxError("JSONC Parse error: Unexpected end of input");
  const result = $sys.readDocument(KINDS.indexOf(name), source);
  if (result === undefined) return;
  if (typeof result === "string") throw new SyntaxError(`${name} Parse error: ${result}`);
  const last = result.length - 1;
  for (let n = 0; n < last; n += 3) define(result[n], `${result[n + 1]}`, result[n + 2]);
  return result[last];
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
