"use strict";
// How values are described to the client of the inspector
const { kindOf, promiseDetails, proxyDetails } = binding;
const { apply, getOwnPropertyDescriptor, getPrototypeOf, ownKeys } = Reflect;
const { parse, stringify } = JSON;
const SUBTYPES = { __proto__: null, Date: "date", Error: "error", RegExp: "regexp", Proxy: "proxy", Class: "class", Arguments: "array" };
for (const kind of ["Array", "Map", "Set", "WeakMap", "WeakSet", "WeakRef"]) SUBTYPES[kind] = kind.toLowerCase();
for (const kind of ["Map Iterator", "Set Iterator"]) SUBTYPES[kind] = "iterator";
const TEXTS = { __proto__: null, date: Date.prototype.toString, error: Error.prototype.toString, regexp: RegExp.prototype.toString };
const sourceOf = Function.prototype.toString;
const entriesOf = { __proto__: null, map: Map.prototype.entries, set: Set.prototype.values };
const sizeOf = { __proto__: null, map: getOwnPropertyDescriptor(Map.prototype, "size").get, set: getOwnPropertyDescriptor(Set.prototype, "size").get };

const SNAPSHOTS = [Headers, FormData, URLSearchParams, Bun.Cookie, Bun.CookieMap].map(c => [c, c.prototype.toJSON]);

const held = new Map();
const groups = new Map();
const saved = [];
let lastId = 0;
let natives;

class Refusal {
  constructor(message, code = -32000, more = []) {
    Object.assign(this, { message, code, more });
  }
}

const isObject = v => Object(v) === v;
const isPrimitive = v => !isObject(v) && typeof v !== "symbol";
const isNative = f => typeof f === "function" && apply(sourceOf, f, []).endsWith("[native code] }");

function subtypeOf(v) {
  if (v === null) return "null";
  const kind = kindOf(v);
  return SUBTYPES[kind] ?? (kind.endsWith("Array") ? "array" : undefined);
}

function classOf(v) {
  const kind = kindOf(v);
  if (typeof v === "symbol") return "Symbol";
  if (kind === "Proxy") return "ProxyObject";
  if (kind === "Class") return `${getOwnPropertyDescriptor(v, "name")?.value ?? ""}`;
  if (kind === "Arguments" || kind === "DebuggerScope" || kind === "Generator") return kind;
  if (v === globalThis) return "JSGlobalProxy";
  for (let o = v; o !== null && kindOf(o) !== "Proxy"; o = getPrototypeOf(o)) {
    const made = getOwnPropertyDescriptor(o, "constructor")?.value;
    const name = typeof made === "function" && kindOf(made) !== "Proxy" ? getOwnPropertyDescriptor(made, "name")?.value : undefined;
    if (typeof name === "string" && name !== "") return name;
  }
  return "Object";
}

function textOf(v, subtype = subtypeOf(v)) {
  if (typeof v === "number") return Object.is(v, -0) ? "-0" : `${v}`;
  if (typeof v === "bigint") return v + "n";
  if (!isObject(v)) return String(v);
  if (subtype === "proxy") return "Proxy";
  if (typeof v === "function") return apply(sourceOf, v, []);
  try {
    if (subtype in TEXTS) return apply(TEXTS[subtype], v, []);
  } catch {}
  return classOf(v);
}

function countOf(v, subtype) {
  if (subtype === "array") return v.length;
  return subtype in sizeOf ? apply(sizeOf[subtype], v, []) : subtype === "weakmap" || subtype === "weakset" ? 0 : undefined;
}

function hold(v, group) {
  held.set(++lastId, { value: v, group });
  if (group !== undefined) groups.getOrInsertComputed(group, () => []).push(lastId);
  return `{"injectedScriptId":1,"id":${lastId}}`;
}

function numberIn(objectId) {
  try {
    const { injectedScriptId, id } = parse(objectId);
    if (injectedScriptId === 1) return id;
  } catch {}
  throw new Refusal("Missing injected script for given objectId");
}

function find(objectId, complaint = "Internal error") {
  const found = held.get(numberIn(objectId));
  if (found === undefined) throw new Refusal(complaint);
  return found;
}

function internalsOf(v) {
  const promise = promiseDetails(v), proxy = proxyDetails(v), bound = natives.boundTo(v);
  if (promise) return [["status", ["pending", "fulfilled", "rejected"][promise[0]]], ...(promise[0] ? [["result", promise[1]]] : [])];
  if (proxy) return [["target", proxy[0]], ["handler", proxy[1]]];
  if (bound) return [["targetFunction", bound[0]], ["boundThis", bound[1]], ...(bound[2].length ? [["boundArgs", bound[2]]] : [])];
  try {
    return Object.entries(apply(SNAPSHOTS.find(([c]) => v instanceof c)?.[1] ?? Object, v, []));
  } catch {
    return [];
  }
}

function nativeGetters(v, seen) {
  const all = [];
  for (let o = getPrototypeOf(v); o !== null && o !== Object.prototype && kindOf(o) !== "Proxy"; o = getPrototypeOf(o)) {
    for (const key of ownKeys(o)) {
      const { get } = getOwnPropertyDescriptor(o, key);
      if (seen.has(key)) continue;
      seen.add(key);
      if (!isNative(get)) continue;
      try {
        all.push({ name: String(key), value: apply(get, v, []), configurable: true, nativeGetter: true, ...(typeof key === "symbol" && { symbol: key }) });
      } catch {}
    }
  }
  return all;
}

/** Descriptors with names. What is inherited is left out (0), or all but the getters of the host (1), or not (2). */
function descriptorsOf(v, inherits) {
  const variables = natives.variablesOf(v);
  if (variables) return variables.map(([name, value, writable]) => ({ value, writable, enumerable: true, configurable: false, name, isOwn: true }));
  if (kindOf(v) === "Proxy") return [];
  const all = natives.privatesOf(v).map(([name, value]) => ({ value, writable: true, enumerable: true, configurable: true, name, isOwn: true, isPrivate: true }));
  const seen = new Set(), hidden = subtypeOf(v) !== "array" ? [] : kindOf(v) === "Arguments" ? ["length", "callee"] : ["length"];
  for (let o = v; o !== null && kindOf(o) !== "Proxy"; o = inherits === 2 ? getPrototypeOf(o) : null) {
    for (const key of ownKeys(o)) {
      if (seen.has(key) || key === "__proto__" || hidden.includes(key)) continue;
      seen.add(key);
      const d = { ...getOwnPropertyDescriptor(o, key), name: String(key) };
      if (o === v) d.isOwn = true;
      if (typeof key === "symbol") d.symbol = key;
      all.push(d);
    }
  }
  return inherits === 1 ? all.concat(nativeGetters(v, seen)) : all;
}

function entriesIn(v, subtype, from, most) {
  const all = [];
  if (!(subtype in entriesOf)) return all;
  for (const each of apply(entriesOf[subtype], v, [])) {
    if (from-- > 0) continue;
    if (all.length === most) break;
    all.push(subtype === "map" ? { key: each[0], value: each[1] } : { value: each });
  }
  return all;
}

function isSimple(v, subtype) {
  if (subtype === "array") return kindOf(v) === "Array" && v.length <= 5 && v.every(isPrimitive);
  if (subtype !== undefined || kindOf(v) !== "Object" || (getPrototypeOf(v) ?? Object.prototype) !== Object.prototype) return false;
  const keys = ownKeys(v);
  return keys.length <= 3 && keys.every(key => "value" in getOwnPropertyDescriptor(v, key) && isPrimitive(v[key]));
}

const shortened = text => (text.length > 100 ? text.slice(0, 100) + "…" : text);

/** Whether nothing is lost */
function previewProperty(d, into, isInner) {
  const { name, value } = d, type = typeof value, subtype = subtypeOf(value);
  const made = "value" in d ? { name, type } : { name, type: "accessor" };
  if (subtype !== undefined) made.subtype = subtype;
  const goesOn = type === "object" && value !== null && !isInner && isSimple(value, subtype);
  if (goesOn) made.valuePreview = preview(value, true);
  else if ("value" in d) made.value = type === "function" && subtype !== "class" ? "" : shortened(subtype === "class" ? classOf(value) : textOf(value));
  if (d.isPrivate) made.isPrivate = true;
  if (d.internal) made.internal = true;
  into.push(made);
  return goesOn ? made.valuePreview.lossless : "value" in d && isPrimitive(value) && made.value.length <= 100;
}

function preview(v, isInner = false) {
  const subtype = subtypeOf(v);
  const made = { type: typeof v, description: textOf(v, subtype), lossless: true };
  if (typeof v !== "object" || v === null) return subtype ? { ...made, subtype } : made;
  if (subtype !== undefined) Object.assign(made, { subtype, overflow: false });
  const shown = proxyDetails(v)?.[0] ?? v, most = subtype === "array" ? 10 : 5, size = countOf(v, subtype);
  const internals = subtype === "proxy" ? [] : internalsOf(v).map(([name, value]) => ({ name, value, internal: true }));
  const all = [...internals, ...descriptorsOf(shown, subtype === undefined ? 1 : 0)].filter(d => d.name !== "constructor");
  const proto = getPrototypeOf(shown);
  made.lossless = subtype === undefined ? proto === null || proto === Object.prototype : /^(Array|Map|Set|Weak[MS]..|RegExp)$/.test(classOf(v));
  made.properties = [];
  for (const d of all.slice(0, most)) made.lossless = previewProperty(d, made.properties, isInner) && made.lossless;
  if (all.length > most) Object.assign(made, { lossless: false, overflow: true });
  if (size !== undefined) made.size = size;
  if (size === undefined || subtype === "array") return made;
  const shorter = ({ key, value }) => (subtype === "map" ? { key: preview(key, true), value: preview(value, true) } : { value: preview(value, true) });
  made.entries = isInner ? [] : entriesIn(v, subtype, 0, 5).map(shorter);
  if (size > made.entries.length) Object.assign(made, { lossless: false, overflow: true });
  return made;
}

function byValue(v, depth = 0) {
  if (depth > 1000) throw new Refusal("Object has too long reference chain (must not be longer than 1000)");
  if (!isObject(v)) return typeof v === "symbol" || typeof v === "bigint" ? undefined : v;
  if (kindOf(v) === "Array") return Array.from(v, each => byValue(each, depth + 1));
  return Object.fromEntries(Object.keys(v).map(key => [key, byValue(v[key], depth + 1)]));
}

function describe(v, group = undefined, { returnByValue, generatePreview } = { __proto__: null }) {
  const type = typeof v;
  if (type === "undefined") return { type };
  if (type === "bigint") return { type, description: textOf(v) };
  if (type === "number") return { type, value: v, description: textOf(v) };
  if (v === null) return { type, value: v, subtype: "null" };
  if (type === "string" || type === "boolean") return { type, value: v };
  if (returnByValue && type !== "symbol") return { type, value: byValue(v) };
  const subtype = kindOf(v) === "Arguments" ? undefined : subtypeOf(v);
  const made = { type, objectId: hold(v, group), subtype, className: classOf(v), description: textOf(v, subtype), size: countOf(v, subtype) };
  if (subtype === "class") made.classPrototype = describe(v.prototype, group);
  if (generatePreview && type === "object") made.preview = preview(v);
  return made;
}

function propertiesOf(objectId, inherits, { generatePreview, fetchStart = 0, fetchCount = 0 }) {
  const { value: v, group } = find(objectId);
  if (!isObject(v)) return { properties: [] };
  const properties = descriptorsOf(v, inherits).slice(fetchStart, fetchCount ? fetchStart + fetchCount : undefined);
  const kind = kindOf(v), proto = kind === "Proxy" ? null : getPrototypeOf(v);
  if (proto !== null && fetchStart === 0) properties.push({ name: "__proto__", value: proto, writable: true, configurable: true, isOwn: true });
  for (const d of properties) for (const part of ["value", "get", "set", "symbol"]) if (part in d) d[part] = describe(d[part], group, { generatePreview });
  const internalProperties = internalsOf(v).map(([name, value]) => ({ name, value: describe(value, group, { generatePreview }) }));
  return internalProperties.length > 0 ? { properties, internalProperties } : { properties };
}

function collectionEntries({ objectId, objectGroup, fetchStart = 0, fetchCount = 0 }) {
  const { value: v, group } = find(objectId, "Could not find object with given id");
  const entries = entriesIn(v, subtypeOf(v), fetchStart, fetchCount || Infinity);
  for (const each of entries) for (const part of Object.keys(each)) each[part] = describe(each[part], objectGroup ?? group, { generatePreview: true });
  return { entries };
}

function save(v) {
  if (v == null) return;
  const known = saved.indexOf(v);
  return known >= 0 ? known + 1 : saved.length < 99 ? saved.push(v) : undefined;
}

function release(objectId) {
  held.delete(numberIn(objectId));
}

function releaseGroup(group) {
  for (const id of groups.get(group) ?? []) held.delete(id);
  groups.delete(group);
  if (group === "console") saved.length = 0;
}

function outcome(value, wasThrown, options) {
  const made = { result: describe(value, options.objectGroup, wasThrown ? {} : options), wasThrown };
  if (options.saveResult && !wasThrown) made.savedResultIndex = save(value);
  return made;
}

/** `$1` and so on are there for as long as it runs. */
function withSaved(run) {
  const names = saved.map((value, i) => "$" + (i + 1)).filter(name => !(name in globalThis));
  for (const name of names) Object.defineProperty(globalThis, name, { __proto__: null, value: saved[name.slice(1) - 1], configurable: true });
  try {
    return run();
  } finally {
    for (const name of names) delete globalThis[name];
  }
}

function evaluated(run, options) {
  const mutes = options.doNotPauseOnExceptionsAndMuteConsole === true;
  let value;
  if (mutes) exports.muted++, natives.set("muted", true);
  try {
    value = options.includeCommandLineAPI ? withSaved(run) : run();
  } catch (thrown) {
    return outcome(thrown, true, options);
  } finally {
    if (mutes) exports.muted--, natives.set("muted", false);
  }
  return outcome(value, false, options);
}

Object.assign(exports, { Refusal, collectionEntries, describe, evaluated, find, outcome, preview, propertiesOf, release, releaseGroup, save, stringify });
exports.muted = 0;
exports.use = given => (natives = given);
