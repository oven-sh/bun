// Describes the sealed built-ins to static_tier/solver/builtins.h, with a line of words for each fact.

import { runInNewContext } from "node:vm";
import { allModels, isModeled, parseModels, prefixOf, type Source } from "./models";
import { unsealed } from "./sealed";

const NAMESPACES =
  "Object Array String Number Boolean Symbol BigInt Math JSON Reflect Map Set WeakMap WeakSet RegExp Date Promise Error TypeError RangeError".split(
    " ",
  );
const TYPED = "Uint8 Uint16 Uint32 Int8 Int16 Int32 Float32 Float64".split(" ").map(name => name + "Array");
const FUNCTIONS = "parseInt parseFloat isNaN isFinite encodeURI encodeURIComponent decodeURI decodeURIComponent".split(
  " ",
);
/** The solver knows these by itself. */
const SPECIAL =
  `%resolve %bound newPromise resolvePromise newGenerator newAsyncGenerator METHODS.yield METHODS.finish METHODS.sent
  METHODS.given iterateAsync delegateStep runtime:listed runtime:argument_at runtime:prototype runtime:get_for prototypeToExtend
  linkClass setLiteralPrototype staticKey disposerOf markNamespace`.split(/\s+/);
/** Each model is a risk, so these are left out. Their operands escape. */
const IGNORED = new Set(
  Object.entries({
    "Array.prototype": "toSpliced with fill copyWithin toSorted findLastIndex reduceRight",
    "Map.prototype": "getOrInsert getOrInsertComputed",
    "Set.prototype": "entries union intersection difference symmetricDifference isSubsetOf isSupersetOf isDisjointFrom",
    "%iterator": "toArray forEach some every find",
    "String.prototype": "search matchAll",
    "RegExp.prototype": "toString get:flags",
    "Object.prototype": "isPrototypeOf",
    "Object": "getOwnPropertyNames seal preventExtensions groupBy",
    "Array": "of",
    "Map": "groupBy",
    "Reflect": "getPrototypeOf",
    "Buffer": "isBuffer",
  }).flatMap(([holder, names]) => names.split(" ").map(name => `${holder}.${name}`)),
);
/** These only say where values go, and not for how long. */
const FLOWS = `
global
  %reject(_)                       keep a; r = undefined
  rejectPromise METHODS.fail(_, _) keep b; r = unknown
  METHODS.adopt METHODS.mode stepsDirectly takeNothing nameFunction preparePrivate sealBuiltins leadsOf nextLead swapContext()  r = unknown
  iteratorResult(_)                r = a
  __later(_)                       a(undefined); r = k
  template(_, _)                   reshape a b; a.raw = b; r = a
  String.raw(_, ...S)              convert a.raw.length a.raw[]; r = string
  Function.prototype()             r = undefined
  Function.prototype.toString Symbol.prototype.toString BigInt.prototype.toString(n)  r = string
  %steps.@iterator %asyncSteps.@asyncIterator()  r = this
  %typed.get:length %typed.get:byteLength %typed.get:byteOffset()  r = number
Object.prototype. reference
  valueOf()                        r = this
%typed. typed
  fill(n, n, n)                    r = this
  subarray(n, n)                   r = this
`;

export function describeWorld() {
  const lines: unknown[][] = [];
  const realm = runInNewContext("globalThis");
  const above = (code: string, steps: number): object =>
    steps ? Object.getPrototypeOf(above(code, steps - 1)) : realm.eval(code);
  const codes = new Map<unknown, string>();
  const builtins = new Set<string>();
  function declare(code: string, type = "function", how = "closed") {
    if (builtins.size === builtins.add(code).size) return;
    // As COMMON_METHODS of runtime/open/parts.js.
    lines.push(["builtin", code, type, /^Object\.prototype\.\w+$/.test(code) ? "open" : how]);
    if (how === "closed") lines.push(["inherits", code, "Function.prototype"]);
  }
  for (const name of Object.getOwnPropertyNames(Symbol))
    if (typeof realm.Symbol[name] === "symbol")
      (lines.push(["symbol", name]), codes.set(realm.Symbol[name], `Symbol.${name}`));

  const globals = [...NAMESPACES, ...TYPED];
  const prototypes: Record<string, object> = {
    ...Object.fromEntries(
      ["Function", ...globals].flatMap(name =>
        realm[name].prototype && !/Error/.test(name) ? [[`${name}.prototype`, realm[name].prototype]] : [],
      ),
    ),
    "%typed": above("new Uint8Array", 2),
    "%Typed": above("Uint8Array", 1),
    "%steps": above("[].keys()", 2),
    "%iterator": above("[].keys()", 1),
    "%generator": above("(function* () {})()", 2),
    "%asyncSteps": above("(async function* () {})()", 3),
    "%asyncGenerator": above("(async function* () {})()", 2),
    "%odd": above("(async function* () {})", 1),
  };
  const holders = Object.entries({ ...prototypes, ...Object.fromEntries(globals.map(name => [name, realm[name]])) });
  for (const [code, o] of holders)
    (codes.set(o, code), declare(code, typeof o, code in prototypes && code !== "%Typed" ? "prototype" : "open"));
  for (const name of FUNCTIONS) (codes.set(realm[name], name), declare(name));
  declare("globalThis", "object", "open");
  codes.set(realm, "globalThis");
  for (const name of [...globals, ...FUNCTIONS, "globalThis"]) lines.push(["value", "globalThis", "." + name, name]);

  const models = new Map([...parseModels(FLOWS), ...allModels()]);
  for (const [holder, o] of holders) {
    const parent = Object.getPrototypeOf(o);
    if (parent) lines.push(["inherits", holder, codes.get(parent) ?? "Function.prototype"]);
    for (const key of /Error/.test(holder) ? [] : Reflect.ownKeys(o))
      for (const [how, value] of Object.entries(Object.getOwnPropertyDescriptor(o, key)!)) {
        if (!/^(value|get|set)$/.test(how) || (how !== "value" && !value)) continue;
        const name = typeof key === "string" ? key : "@" + key.description!.slice("Symbol.".length);
        const code = `${holder === "%steps" && models.has("%iterator." + name) ? "%iterator" : holder}.${how === "value" ? "" : how + ":"}${name}`;
        if (typeof value === "function" && name !== "constructor")
          codes.has(value) ? lines.push(["alias", code, codes.get(value)]) : (codes.set(value, code), declare(code));
        const what =
          holder === "%odd" ? "unknown" : (codes.get(value) ?? (Object(value) === value ? "unknown" : typeof value));
        lines.push([how, holder, typeof key === "string" ? "." + key : name, what]);
      }
  }
  declare("%tamed");
  for (const holder of ["Function.prototype", "%odd"])
    lines.push(["get", holder, ".constructor", "%tamed"], ["value", holder, ".constructor", "unknown"]);
  for (const code of unsealed) lines.push(["value", ...code.split(/(?=\.\w+$)/), "unknown"]);
  for (const kind of "object array function map set weakMap weakSet date promise string number boolean symbol".split(
    " ",
  ))
    lines.push(["prototype", kind, prefixOf(kind as any).slice(0, -1)]);
  lines.push(["prototype", "regexp", "RegExp.prototype"], ["prototype", "bigint", "BigInt.prototype"]);
  for (const kind of ["iterator", "generator", "asyncGenerator", "odd"]) lines.push(["prototype", kind, "%" + kind]);
  for (const name of TYPED) lines.push(["prototype", "typed", `${name}.prototype`]);
  lines.push(["alias", "PASSING_PROTOTYPES[0]", "%generator"], ["alias", "PASSING_PROTOTYPES[1]", "%asyncGenerator"]);

  for (const code of SPECIAL) declare(code);
  const aliases = new Set(lines.flatMap(([what, code]) => (what === "alias" ? [code] : [])));
  const term = (source: Source) => ("root" in source ? [source.root, ...source.path].join("/") : source.kind);
  for (const [name, overloads] of models) {
    const code = name.replace(/^new /, "");
    if (aliases.has(code) || !isModeled(code)) continue;
    // The seal leaves out what a module exports, which may get any member or prototype.
    const isExport = code.startsWith("PATH.");
    declare(code, "function", isExport ? "open" : "closed");
    if (isExport) lines.push(["alias", code.replace("PATH", "path"), code], ["inherits", code, "unknown"]);
    for (const { params, needs, flows, uses, call } of IGNORED.has(name) ? [] : overloads) {
      lines.push([code === name ? "call" : "new", code, params]);
      needs.forEach((kinds, root) => lines.push(["need", root, ...kinds!]));
      for (const [to, from] of flows.toSorted(([a], [b]) => a.path.length - b.path.length))
        lines.push(["flow", term(to), term(from)]);
      for (const [place, use] of uses) lines.push(["use", term(place), use]);
      for (const sources of call ? [[call.callee], ...call.args] : []) lines.push(["operand", ...sources.map(term)]);
      if (call?.repeats) lines.push(["repeats"]);
    }
  }
  return { lines: lines.map(words => words.join("\t")), builtins: [...builtins] };
}
