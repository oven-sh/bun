// Bun.TOML. The writer follows TOMLObject.rs. A document with a date needs the engine's Temporal.
// Spelled: \bTOML\b

const { isDate } = require("node:util/types");
const { Ancestors, bigIntError, isList, isSkipped, isWritten, parse, quoter, unboxed } = require("./formats");

const quoteControls = quoter('"', /[\0-\x1f"\\\x7f]/g, "\bb\tt\nn\ff\rr", "\\u00");
const quote = text => quoteControls(text.toWellFormed());
const nameOf = key => (/^[\w-]+$/.test(key) ? key : quote(key));
function numberOf(x) {
  if (!Number.isFinite(x)) return x > 0 ? "inf" : x < 0 ? "-inf" : "nan";
  const size = Math.abs(x);
  return Object.is(x, -0) ? "-0.0" : size > Number.MAX_SAFE_INTEGER && size < 1e21 ? `${x}.0` : `${x}`;
}
function dateOf(date) {
  const time = Date.prototype.getTime.call(date);
  if (Number.isNaN(time)) throw new Error("TOML.stringify cannot serialize an invalid Date");
  const text = new Date(time).toISOString();
  if (!/^\d/.test(text)) throw new Error("TOML.stringify cannot serialize a Date outside years 0000-9999");
  return text.slice(0, 19) + text.slice(19).replace(/\.?0*Z/, "Z");
}

const isTemporal = o => $prelude.isHost(o) && Object.prototype.toString.call(o).startsWith("[object Temporal.");
const isTable = x => $isObject(x) && !isSkipped(x) && !isList(x) && !isDate(x) && !isTemporal(x);
function isListOfTables(x) {
  if (!isList(x) || !x.length) return false;
  for (let n = 0, { length } = x; n < length; n++) if (!isTable(unboxed(x[n]))) return false;
  return true;
}

function toTOML(root) {
  const ancestors = new Ancestors([root]);
  let text = "";
  function pairOf(key, value) {
    if (value !== null) return `${nameOf(key)} = ${inline(value)}`;
    throw new Error(`TOML cannot represent null (key '${key.toWellFormed()}'); remove the key or use a sentinel value`);
  }
  function itemOf(x) {
    if (x !== null && !isSkipped(x)) return inline(x);
    throw new Error(`TOML cannot represent ${x == null ? x : `a ${typeof x}`} in an array`);
  }
  function inline(x) {
    if (typeof x === "bigint") throw bigIntError("TOML");
    if (!$isObject(x)) return typeof x === "string" ? quote(x) : typeof x === "number" ? numberOf(x) : `${x}`;
    if (isDate(x)) return dateOf(x);
    if (isTemporal(x)) return $leaveToEngine("Bun.TOML.stringify", { a: [[x]] }).slice("a = [[".length, -"]]\n".length);
    const items = [];
    ancestors.enter("TOML", x);
    if (isList(x)) for (let n = 0, { length } = x; n < length; n++) items.push(itemOf(unboxed(x[n])));
    else
      for (const key of Object.keys(x)) {
        const value = unboxed(x[key]);
        if (!isSkipped(value)) items.push(pairOf(key, value));
      }
    ancestors.delete(x);
    return isList(x) ? `[${items.join(", ")}]` : items.length ? `{ ${items.join(", ")} }` : "{}";
  }
  const addHeader = path => void (text += `${text && "\n"}[${path}]\n`);
  /** A table that only has other tables gets no header. */
  function addTable(table, path, needsHeader) {
    for (const key of Object.keys(table)) {
      const value = unboxed(table[key]);
      if (isSkipped(value) || isTable(value) || isListOfTables(value)) continue;
      needsHeader &&= addHeader(path);
      text += `${pairOf(key, value)}\n`;
    }
    for (const key of Object.keys(table)) {
      const value = unboxed(table[key]);
      if (!isTable(value) && !isListOfTables(value)) continue;
      const inner = `${path}${path && "."}${nameOf(key)}`;
      needsHeader = false;
      ancestors.enter("TOML", value);
      isList(value) ? addTables(value, inner) : addTable(value, inner, true);
      ancestors.delete(value);
    }
    if (needsHeader) addHeader(path);
  }
  function addTables(list, path) {
    for (let n = 0, { length } = list; n < length; n++) {
      const table = unboxed(list[n]);
      if (!isTable(table)) throw new Error("TOML.stringify cannot serialize a value that changed during serialization");
      ancestors.enter("TOML", table);
      addHeader(`[${path}]`);
      addTable(table, path, false);
      ancestors.delete(table);
    }
  }
  if (!isTable(root)) throw new Error("TOML.stringify expects an object at the top level (a TOML document is a table)");
  return (addTable(root, "", false), text);
}

$provide("Bun.TOML", {
  parse: input => parse("TOML", input) ?? $leaveToEngine("Bun.TOML.parse", input),
  stringify: (value, replacer, space) => (isWritten("TOML", value, replacer) ? toTOML(unboxed(value)) : undefined),
});
