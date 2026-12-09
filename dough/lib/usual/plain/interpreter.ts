"use dough";
// Code that is only known when the program runs. Each node becomes a function of the variables around it: a list, whose first item is the list further out.
import { F, K, T } from "../../../compiler/ast.ts";

const root = globalThis, UNSET = Symbol(), SKIPPED = Symbol(), CLOSING = Symbol(), SILENT = Symbol(), RETURN = { label: null, goesOn: false };
const VAR = 0, LET = 1, CONST = 2, OWN_NAME = 3;
const BLOCK = 0, FUNCTION = 1, WITH = 2, COMPILED = 3;
const AWAITS = 0, YIELDS = 1, DELEGATES = 2;
const TEMP = -1, CALL_ON = -2;
/** What scripts have declared with `let`, `const` and `class` is in `lexical`. Other realms are made in vm-realms.ts. */
const HOME = { root, lexical: new Map(), variables: root, evaluate: undefined };
let carried, receiver, mustBeOver = Infinity, ticks = 0, isCutShort = false;

void [
  Object, Function, Array, String, Number, Boolean, Symbol, BigInt, Math, JSON, Date, RegExp, Map, Set, WeakMap, WeakSet, Promise, Reflect, Error, TypeError, RangeError, SyntaxError, ReferenceError, EvalError, URIError,
  parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent, console, setTimeout, clearTimeout, NaN, Infinity,
];
void (
  "at charAt charCodeAt codePointAt concat endsWith includes indexOf lastIndexOf match matchAll padEnd padStart repeat replace replaceAll search slice split startsWith substr substring toLowerCase toUpperCase trim trimEnd " +
  "trimStart trimLeft trimRight toString valueOf fromCharCode fromCodePoint raw copyWithin entries every fill filter find findIndex findLast findLastIndex flat flatMap forEach join keys map pop push reduce reduceRight reverse " +
  "shift some sort splice toReversed toSorted toSpliced unshift values with from of isArray assign create defineProperties defineProperty freeze fromEntries getOwnPropertyDescriptor getOwnPropertyDescriptors " +
  "getOwnPropertyNames getOwnPropertySymbols getPrototypeOf groupBy hasOwn hasOwnProperty is isExtensible isFrozen isPrototypeOf isSealed preventExtensions propertyIsEnumerable seal setPrototypeOf apply bind call " +
  "toExponential toFixed toPrecision isInteger isSafeInteger EPSILON MAX_SAFE_INTEGER MAX_VALUE MIN_SAFE_INTEGER MIN_VALUE NEGATIVE_INFINITY POSITIVE_INFINITY asIntN asUintN abs acos acosh asin asinh atan atan2 atanh cbrt " +
  "ceil clz32 cos cosh exp expm1 floor fround hypot imul log log10 log1p log2 max min pow random round sign sin sinh sqrt tan tanh trunc E LN10 LN2 LOG10E LOG2E PI SQRT1_2 SQRT2 parse stringify now UTC getDate getDay " +
  "getFullYear getHours getMilliseconds getMinutes getMonth getSeconds getTime getTimezoneOffset getUTCDate getUTCDay getUTCFullYear getUTCHours getUTCMilliseconds getUTCMinutes getUTCMonth getUTCSeconds setDate setFullYear " +
  "setHours setMilliseconds setMinutes setMonth setSeconds setTime setUTCDate setUTCFullYear setUTCHours setUTCMilliseconds setUTCMinutes setUTCMonth setUTCSeconds toISOString toJSON toUTCString toDateString exec test source " +
  "flags global ignoreCase multiline sticky unicode lastIndex add clear delete get has set size all allSettled any race reject resolve then catch finally withResolvers construct deleteProperty ownKeys next return throw " +
  "for keyFor description iterator asyncIterator hasInstance toPrimitive toStringTag species captureStackTrace error warn info debug length name message stack cause constructor prototype"
).split(" ");

const has = (n, flags) => (n.flags & flags) !== 0;
const isObject = it => (typeof it === "object" && it !== null) || typeof it === "function";
const partsOf = n => [n.a, n.b, n.c, n.d, ...n.list].filter(it => it !== null);
const any = (n, fits, enters) => fits(n) || (enters(n) && partsOf(n).some(part => any(part, fits, enters)));
const isEval = n => n.kind === K.Call && n.a.kind === K.Ident && n.a.str === "eval" && !has(n, F.Optional);

function nodeOf(it, src) {
  if (it === null) return null;
  const n = { kind: it[0], op: it[1], flags: it[2], str: it[3], raw: it[4], num: it[5], pos: it[6], end: it[7], a: nodeOf(it[8], src), b: nodeOf(it[9], src), c: nodeOf(it[10], src), d: nodeOf(it[11], src), list: it[12].map(part => nodeOf(part, src)), src, waits: false };
  n.waits = n.kind === K.Yield || n.kind === K.Await || ((n.kind === K.ForOf || n.kind === K.Var) && has(n, F.Async)) || (n.kind !== K.Func && partsOf(n).some(part => part.waits));
  if (n.kind === K.For && isUsing(n.a)) return { ...n, kind: K.Block, a: null, b: null, c: null, d: null, list: [n.a, { ...n, a: null }] };
  if (n.kind !== K.ForOf || !isUsing(n.a)) return n;
  const [d] = n.a.list, used = { ...d.a, str: "%used" };
  return { ...n, a: like(n.a, { op: T.Const, flags: 0, list: [{ ...d, a: used }] }), d: { ...n, kind: K.Block, flags: 0, a: null, b: null, d: null, list: [{ ...n.a, list: [{ ...d, b: used }] }, n.d], waits: n.a.waits || n.d.waits } };
}

function isUsing(n) {
  return n?.kind === K.Var && n.op === T.Using;
}

function like(n, changes) {
  return { ...n, waits: false, ...changes };
}

/** For a message. Long ones are cut in ways that are not known here. */
function textOf(n) {
  const text = n.end - n.pos > 100 ? "" : n.src.slice(n.pos, n.end);
  return text.includes("\n") || (n.isPrinted && !/^[\w$.]+(\(([\w$.]+(, [\w$.]+)*)?\))?$/.test(text)) ? "" : text;
}

function refuse(n) {
  return () => $$gaveUp(n.src.slice(n.pos, n.pos + 60));
}

// ── names ──

function scopeIn(up, role) {
  return { up, role, names: new Map(), first: [null], isStrict: up?.isStrict === true, code: up?.code ?? null, outer: null, added: 0, last: up?.last ?? null, realm: up?.realm ?? null, isUnderCompiled: role === COMPILED || up?.isUnderCompiled === true };
}

function declare(s, name, kind) {
  if (!s.names.has(name)) s.names.set(name, { at: s.first.push(kind === LET || kind === CONST ? UNSET : undefined) - 1, kind });
  return s.names.get(name).at;
}

function enter(s, up) {
  const env = s.first.slice();
  env[0] = up;
  return env;
}

function outwards(env, depth) {
  while (depth-- > 0) env = env[0];
  return env;
}

function namesIn(n, into) {
  if (n.kind === K.Ident) into.push(n.str);
  else if (n.kind === K.FuncDecl || n.kind === K.ClassDecl) into.push(n.a.str);
  else if (n.kind === K.Enum || n.kind === K.Namespace) into.push(n.str);
  else if (n.kind === K.Prop) namesIn(n.b, into);
  else if (n.kind === K.Var || n.kind === K.ArrayPat || n.kind === K.ObjectPat) for (const part of n.list) namesIn(part, into);
  else if (n.kind === K.Decl || n.kind === K.Param || n.kind === K.AssignPat || n.kind === K.Rest) namesIn(n.a, into);
  return into;
}

function unlabeled(n) {
  return n.kind === K.Labeled ? unlabeled(n.a) : n;
}

function lexicalIn(list) {
  return list.map(unlabeled).filter(it => it.kind === K.ClassDecl || it.kind === K.FuncDecl || it.kind === K.Enum || it.kind === K.Namespace || (it.kind === K.Var && it.op !== T.Var));
}

/** The names that belong to the function. `taken`: what a function in a block does not get out past, or null if none does */
function hoisted(list, taken) {
  const names = [];
  const visit = (n, around) => {
    if (n.kind < K.Program) return;
    if (n.kind === K.Var && n.op === T.Var) namesIn(n, names);
    if (n.kind === K.FuncDecl && around !== null && !has(n.a, F.Async | F.Star) && !around.slice(0, -1).some(each => each.includes(n.a.str))) names.push(n.a.str), (n.getsOut = true);
    const own = n.kind === K.Block ? n.list : n.kind === K.Switch ? n.list.flatMap(c => c.list) : n.kind >= K.For && n.kind <= K.ForOf && n.a !== null ? [n.a] : n.kind === K.If ? [] : null;
    const caught = n.kind === K.Try && n.b !== null && n.b.kind !== K.Ident ? namesIn(n.b, []) : null;
    const inside = around === null ? null : own !== null ? [...around, lexicalIn(own).flatMap(it => namesIn(it, []))] : around;
    for (const part of partsOf(n)) visit(part, caught !== null && part === n.c && inside !== null ? [...inside, caught] : inside);
  };
  const lexical = lexicalIn(list).filter(it => it.kind !== K.FuncDecl).flatMap(it => namesIn(it, []));
  for (const it of list) unlabeled(it).kind === K.FuncDecl ? names.push(unlabeled(it).a.str) : visit(it, taken === null ? null : [[...taken, ...lexical]]);
  return names;
}

function declareLexical(list, s, withFunctions) {
  for (const it of lexicalIn(list)) {
    if (it.kind !== K.FuncDecl || withFunctions) for (const name of namesIn(it, [])) declare(s, name, it.kind === K.FuncDecl || it.kind >= K.Enum ? VAR : it.kind === K.Var && it.op !== T.Let ? CONST : LET);
  }
}

/** `holders`: where the objects are that are asked first, those of `with` and those with what `eval` has declared */
function resolve(name, from) {
  const holders = [];
  let depth = 0;
  for (let s = from; s !== null; s = s.up, depth++) {
    if (s.names.has(name)) return { holders, depth, ...s.names.get(name), outer: null };
    if (s.role === COMPILED && name in s.outer) return { holders, depth, at: 0, kind: VAR, outer: s.outer };
    if ((s.role === WITH || s.added > 0) && !"%#".includes(name[0])) holders.push([depth, s.added || 1]);
  }
  return { holders, depth: -1, at: 0, kind: VAR, outer: null, realm: realmOf(from) };
}

function realmOf(s) {
  return s?.realm ?? HOME;
}

/** For what makes an object */
function owned(run, s) {
  return s.realm === null ? run : env => s.realm.own(run(env));
}

/** What fails in there has failed in the realm. */
function guarded(run, s) {
  return s.realm === null ? run : (...args) => s.realm.within(run, args);
}

function tick() {
  if (isCutShort || ((++ticks & 255) === 0 && (isCutShort = performance.now() > mustBeOver))) throw UNSET;
}

const added = new WeakSet();

function holderOf(name, holders, env) {
  for (const [depth, at] of holders) {
    const it = outwards(env, depth)[at];
    if (!(name in it)) continue;
    const hidden = it[Symbol.unscopables];
    if (!isObject(hidden) || !hidden[name]) return it;
  }
}

function tooEarly(name) {
  throw new ReferenceError("Cannot access '" + name + "' before initialization.");
}

function notDefined(name) {
  throw new ReferenceError(name + " is not defined");
}

function readonly() {
  throw new TypeError("Attempted to assign to readonly property.");
}

function plainReader(name, { depth, at, kind, outer, realm }, mayLack) {
  if (outer !== null) return env => outwards(env, depth)[1][name];
  if (depth < 0 && name === "undefined") return () => undefined;
  if (depth < 0) {
    const { root, lexical } = realm, find = realm.find ?? (() => (mayLack || name in root ? root[name] : notDefined(name)));
    return () => (lexical.has(name) ? lexical.get(name)[0]() : find(name, mayLack ? () => {} : notDefined));
  }
  if (kind === LET || kind === CONST) {
    return env => {
      const it = outwards(env, depth)[at];
      return it === UNSET ? tooEarly(name) : it;
    };
  }
  return depth === 0 ? env => env[at] : depth === 1 ? env => env[0][at] : env => outwards(env, depth)[at];
}

function plainWriter(name, { depth, at, kind, outer, realm }, isStrict) {
  if (outer !== null) return Object.getOwnPropertyDescriptor(outer, name).set ? (env, it) => void (outwards(env, depth)[1][name] = it) : env => (outwards(env, depth)[1][name], readonly());
  if (depth < 0) {
    const { root, lexical } = realm;
    return (env, it) => void (lexical.has(name) ? lexical.get(name)[1](it) : !isStrict ? $$putLaxly(root, name, it) : name in root ? (root[name] = it) : notDefined(name));
  }
  if (kind === OWN_NAME) return isStrict ? readonly : () => {};
  if (kind === VAR) return depth === 0 ? (env, it) => void (env[at] = it) : (env, it) => void (outwards(env, depth)[at] = it);
  return (env, it) => {
    const all = outwards(env, depth);
    if (all[at] === UNSET) tooEarly(name);
    if (kind === CONST) readonly();
    all[at] = it;
  };
}

function reader(name, s, mayLack) {
  const found = resolve(name, s), read = plainReader(name, found, mayLack), { holders } = found;
  if (holders.length === 0) return read;
  return env => {
    const it = holderOf(name, holders, env);
    return it === undefined ? read(env) : it[name];
  };
}

function getter(s) {
  return s.realm?.read ?? ((o, key) => o[key]);
}

function itemsBy(s) {
  return s.realm?.items ?? (all => all);
}

function putter(s) {
  if (s.realm !== null) return (o, key, it) => s.realm.write(o, key, it, s.isStrict);
  return s.isStrict ? (o, key, it) => void (o[key] = it) : (o, key, it) => $$putLaxly(o, key, it);
}

/** The nearest that is no arrow */
function functionOf(s) {
  while (s !== null && !(s.role === FUNCTION && !s.code.isArrow)) s = s.up;
  return s;
}

function ofFunction(name, from) {
  const s = functionOf(from);
  if (s !== null) s.code[name] = declare(s, name, VAR);
  return resolve(name, from);
}

function self(s) {
  const found = ofFunction("%this", s), read = plainReader("%this", found, false);
  if (found.depth < 0) return () => found.realm.root;
  return env => mustBeMade(read(env));
}

function mustBeMade(it) {
  if (it === UNSET) throw new ReferenceError("'super()' must be called in derived constructor before accessing |this| or returning non-object.");
  return it;
}

function hidden(name, s) {
  const found = ofFunction(name, s);
  const { code } = functionOf(s);
  return code.n === null && !(code.hasTarget && name === "%target") ? () => $$gaveUp(name + " in eval") : plainReader(name, found, false);
}

function variable(name, s, mayLack) {
  if (name === "arguments") {
    let f = s;
    while (f !== null && !f.names.has(name) && !(f.role === FUNCTION && !f.code.isArrow)) f = f.up;
    if (f !== null && !f.names.has(name) && f.code.n !== null) f.code.given = declare(f, name, VAR);
  }
  return reader(name, s, mayLack);
}

// ── members ──

function notObject(it, n) {
  $$notObject(it === null, textOf(n));
}

function keyOf(n, s) {
  if (has(n, F.Computed)) {
    const key = value(n.a, s);
    return env => $$keyFor(key(env));
  }
  const name = nameOf(n.a);
  return () => name;
}

function nameOf(key) {
  return key.kind === K.Num ? String(key.num) : key.kind === K.BigInt ? String(BigInt(key.str)) : key.str;
}

function secretOf(name, s) {
  const found = resolve(name, s);
  if (found.depth < 0 && s.isUnderCompiled) $$gaveUp(name + " in eval");
  if (found.depth < 0) throw new SyntaxError('Cannot reference undeclared private names: "' + name + '"');
  return plainReader(name, found, false);
}

function privateReader(n, s) {
  const secret = secretOf(n.str, s), text = textOf(n);
  return (env, o) => {
    const it = secret(env);
    if (!isObject(o) || !it.of.has(o)) $$lacksPrivate(it.isField && text !== "" && isObject(o) ? "Cannot access invalid private field (evaluating '" + text + "')" : "");
    if (it.isField) return it.of.get(o);
    return it.method ?? (it.get === undefined ? $$lacksPrivate("") : $$calledOn(it.get, o));
  };
}

function privateWriter(n, s) {
  const secret = secretOf(n.str, s);
  return (env, o, next) => {
    const it = secret(env);
    if (!isObject(o) || !it.of.has(o) || (!it.isField && it.set === undefined)) $$lacksPrivate("");
    it.isField ? it.of.set(o, next) : $$calledOn(it.set, o, next);
  };
}

/** A function that finds the place, and gives what reads it and what writes it */
function placeOf(n, s) {
  const put = putter(s);
  if (n.kind === K.Ident) {
    variable(n.str, s, false);
    const found = resolve(n.str, s), read = plainReader(n.str, found, false), write = plainWriter(n.str, found, s.isStrict);
    return env => {
      const it = holderOf(n.str, found.holders, env);
      return it === undefined ? [() => read(env), next => write(env, next)] : [() => it[n.str], next => (n.str in it || !s.isStrict ? put(it, n.str, next) : notDefined(n.str))];
    };
  }
  if (n.kind !== K.Dot && n.kind !== K.Index) {
    const run = value(n, s);
    return env => {
      run(env);
      throw new ReferenceError("Left side of assignment is not a reference.");
    };
  }
  const key = n.kind === K.Dot ? () => n.str : value(n.b, s);
  if (n.a.kind === K.Super) {
    const home = hidden("%home", s), on = self(s);
    return env => {
      const it = on(env), given = key(env), above = Object.getPrototypeOf(home(env)), name = $$keyFor(given);
      return [() => Reflect.get(above, name, it), next => void (Reflect.set(above, name, next, it) || !s.isStrict || readonly())];
    };
  }
  const object = value(n.a, s);
  if (has(n, F.Private)) {
    const read = privateReader(n, s), write = privateWriter(n, s);
    return env => {
      const o = object(env);
      return [() => read(env, o), next => write(env, o, next)];
    };
  }
  const get = getter(s);
  return env => {
    const o = object(env);
    let name = key(env);
    return [() => (o == null ? notObject(o, n) : get(o, (name = $$keyFor(name)))), next => (o == null ? $$notObject(o === null, "") : put(o, name, next))];
  };
}

/** It leaves the object in `receiver`. */
function member(n, s, inChain) {
  const isOptional = has(n, F.Optional), name = n.str, told = n.a.kind === K.ImportMeta && n.kind === K.Dot ? compiled("%meta " + name, s) : null;
  if (told !== null) return env => ((receiver = undefined), told(env)());
  if (n.a.kind === K.Super) {
    const place = placeOf(n, s), on = self(s);
    return env => {
      const it = place(env)[0]();
      receiver = on(env);
      return it;
    };
  }
  const object = value(n.a, s, inChain), key = n.kind === K.Index ? value(n.b, s) : null, secret = has(n, F.Private) ? privateReader(n, s) : null, { realm } = s;
  return env => {
    const o = object(env);
    if (inChain && (o === SKIPPED || (isOptional && o == null))) return SKIPPED;
    const by = key === null ? name : key(env), it = o == null ? notObject(o, n) : secret !== null ? secret(env, o) : realm === null ? o[by] : realm.read(o, by);
    receiver = o;
    return it;
  };
}

function listOf(list, s) {
  const parts = list.map(e => (e.kind === K.Omitted ? null : value(e.kind === K.Spread ? e.a : e, s))), spreads = list.map(e => e.kind === K.Spread), items = itemsBy(s);
  return env => {
    const all = [];
    for (let i = 0; i < parts.length; i++) {
      if (parts[i] === null) all.length++;
      else if (!spreads[i]) all.push(parts[i](env));
      else {
        const more = items(parts[i](env));
        if (more == null) throw new TypeError("Spread syntax requires ...iterable not be null or undefined");
        if (typeof more[Symbol.iterator] !== "function") throw new TypeError("Spread syntax requires ...iterable[Symbol.iterator] to be a function");
        for (const it of more) all.push(it);
      }
    }
    return all;
  };
}

/** Likewise */
function callee(n, s, inChain) {
  if (n.kind === K.Dot || n.kind === K.Index) return member(n, s, inChain);
  if (n.kind === K.OptChain && n.a.kind !== K.Call) return value(n, s);
  const holders = n.kind === K.Ident ? resolve(n.str, s).holders : [], run = holders.length > 0 ? (variable(n.str, s, false), plainReader(n.str, resolve(n.str, s), false)) : value(n, s, inChain);
  return env => {
    const on = holders.length > 0 ? holderOf(n.str, holders, env) : undefined, f = on === undefined ? run(env) : on[n.str];
    receiver = added.has(on) ? undefined : on;
    return f;
  };
}

/** What reads a function that has been compiled for the purpose, if there is one */
function compiled(name, s) {
  const found = resolve(name, s);
  return found.outer === null ? null : plainReader(name, found, false);
}

function notFunction(f, n) {
  const text = n.list.some(e => e.kind === K.Spread) || /\.(call|apply)$/.test(textOf(n.a)) ? "" : textOf(n);
  $$notToCall(f, text.slice(0, n.a.end - n.pos), text.slice(n.a.end - n.pos).startsWith("(") ? text : "");
}

function call(n, s, inChain) {
  const required = n.a.kind === K.Ident && n.a.str === "require" && n.list[0]?.kind === K.Str ? compiled("%require " + n.list[0].str, s) : null;
  if (required !== null) return env => required(env)();
  const args = listOf(n.list, s), isOptional = has(n, F.Optional), { apply, construct } = s.realm ?? Reflect;
  if (n.a.kind === K.Super) {
    const active = hidden("%active", s), target = hidden("%target", s), found = ofFunction("%this", s);
    return env => {
      const c = active(env), above = Object.getPrototypeOf(c), made = construct(above, args(env), target(env)), all = outwards(env, found.depth);
      if (all[found.at] !== UNSET) throw new ReferenceError("'super()' can't be called more than once in a constructor.");
      equip(c, (all[found.at] = made));
      return made;
    };
  }
  const find = callee(n.a, s, inChain), isDirect = isEval(n);
  if (isDirect) for (const name of ["%this", "%target", "%home", "%active"]) ofFunction(name, s), variable("arguments", s, true);
  if (!inChain && !isDirect && s.realm === null && n.list.length < 3 && !n.list.some(e => e.kind === K.Spread)) {
    const [a, b] = n.list.map(e => value(e, s)), count = n.list.length;
    return env => {
      const f = find(env), on = receiver, first = count > 0 ? a(env) : undefined, second = count > 1 ? b(env) : undefined;
      if (typeof f !== "function") notFunction(f, n);
      return count === 0 ? $$calledOn(f, on) : count === 1 ? $$calledOn(f, on, first) : $$calledOn(f, on, first, second);
    };
  }
  return env => {
    const f = find(env), on = receiver;
    if (inChain && (f === SKIPPED || (isOptional && f == null))) return SKIPPED;
    const all = args(env);
    if (isDirect && f === realmOf(s).evaluate) return typeof all[0] === "string" ? evaluateIn(all[0], s, env) : all[0];
    if (typeof f !== "function") notFunction(f, n);
    return apply(f, on, all);
  };
}

// ── patterns ──

function isNameless(n) {
  return (n.kind === K.Func || n.kind === K.Class) && n.str === "";
}

function called(n, s, name) {
  return isNameless(n) && n.title === undefined ? (n.kind === K.Func ? closure(n, s, name) : classOf(n, s, name)) : value(n, s);
}

/** `next` gives the value, once the place has been found. */
function binder(n, s, declares) {
  if (n.waits) return refuse(n);
  if (n.kind === K.Ident && declares) {
    const { depth, at } = resolve(n.str, s);
    return (env, next) => void (outwards(env, depth)[at] = next());
  }
  if (n.kind === K.AssignPat) {
    const bind = binder(n.a, s, declares), otherwise = n.a.kind === K.Ident ? called(n.b, s, n.a.str) : value(n.b, s);
    return (env, next) =>
      bind(env, () => {
        const it = next();
        return it === undefined ? otherwise(env) : it;
      });
  }
  if (n.kind === K.ObjectPat) {
    const parts = n.list.map(p => (p.kind === K.Rest ? [null, binder(p.a, s, declares)] : [keyOf(p, s), binder(p.b, s, declares)])), first = n.list[0], get = getter(s), fresh = owned(() => ({}), s);
    return (env, next) => {
      const o = next(), seen = [];
      if (o == null) first?.kind === K.Prop && !has(first, F.Computed) && first.a.kind === K.Ident ? $$notToTakeApart(first.a.str) : $$notObject(o === null, "");
      for (const [key, bind] of parts) {
        const name = key === null ? null : key(env);
        seen.push(typeof name === "number" ? String(name) : name);
        bind(env, () => (key !== null ? get(o, name) : restOf(o, seen, fresh(), get)));
      }
    };
  }
  if (n.kind === K.ArrayPat) {
    const parts = n.list.map(e => (e.kind === K.Omitted ? null : binder(e.kind === K.Rest ? e.a : e, s, declares))), items = itemsBy(s), own = owned(all => all, s);
    return (env, next) => {
      const all = next(), { item, others, close } = taking(all == null ? notObject(all, n) : iteratorOf(items(all), Symbol.iterator), own);
      try {
        for (let i = 0; i < parts.length; i++) parts[i] === null ? item() : parts[i](env, n.list[i].kind === K.Rest ? others : item);
      } catch (e) {
        close(closeQuietly);
        throw e;
      }
      close(it => mustBeResult(closed(it)));
    };
  }
  const place = placeOf(n, s);
  return (env, next) => place(env)[1](next());
}

function restOf(o, seen, rest, get) {
  const from = Object(o);
  for (const each of Reflect.ownKeys(from)) if (!seen.includes(each) && Object.prototype.propertyIsEnumerable.call(from, each)) $$defineBy(rest, each, get(from, each));
  return rest;
}

function taking(it, own) {
  const step = it.next;
  let isDone = false;
  const item = () => {
    if (isDone) return undefined;
    isDone = true;
    const result = mustBeResult($$calledOn(step, it));
    if (result.done) return undefined;
    const found = result.value;
    isDone = false;
    return found;
  };
  const others = () => {
    const all = [];
    for (let each = item(); !isDone; each = item()) all.push(each);
    return own(all);
  };
  return { item, others, close: how => void (isDone || how(it)) };
}

function iteratorOf(all, how) {
  const way = all == null ? $$notObject(false, "") : all[how];
  if (way == null) throw new TypeError((isObject(all) ? "{}" : typeof all === "number" ? "number" : typeof all === "boolean" ? all : "value") + " is not iterable");
  const it = typeof way === "function" ? $$calledOn(way, all) : undefined;
  return isObject(it) ? it : $$notObject(false, "");
}

function laterIteratorOf(all) {
  if (all?.[Symbol.asyncIterator] != null) return iteratorOf(all, Symbol.asyncIterator);
  const it = iteratorOf(all, Symbol.iterator), next = it.next, later = step => Promise.resolve(mustBeResult(step).value).then(value => ({ value, done: step.done }));
  return { next: () => later($$calledOn(next, it)), return: it.return == null ? undefined : () => later(it.return()) };
}

function mustBeResult(it) {
  if (!isObject(it)) throw new TypeError("Iterator result interface is not an object.");
  return it;
}

function closed(it) {
  const close = it.return;
  return close == null ? it : $$calledOn(close, it);
}

function closeQuietly(it) {
  try {
    return closed(it);
  } catch {}
}

/** For a value that is there already */
function setter(n, s, declares) {
  const found = n.kind === K.Ident ? (variable(n.str, s, false), resolve(n.str, s)) : null;
  if (found !== null && found.holders.length === 0) return declares ? (env, it) => void (outwards(env, found.depth)[found.at] = it) : plainWriter(n.str, found, s.isStrict);
  const bind = binder(n, s, declares);
  return (env, it) => bind(env, () => it);
}

// ── functions ──

function codeOf(n, up) {
  const s = scopeIn(up, FUNCTION), isSimple = has(n, F.SimpleParams), names = n.list.flatMap(p => namesIn(p, []));
  const code = (s.code = { n, s, isArrow: has(n, F.Arrow), tags: has(n, F.Async) && has(n, F.Star), "%this": 0, "%target": 0, "%home": 0, "%active": 0, given: 0, begin: null, body: null, ties: [] });
  s.isStrict ||= has(n, F.Strict);
  s.last = null;
  const places = names.map(name => declare(s, name, isSimple ? VAR : LET)), inner = isSimple ? s : scopeIn(s, BLOCK), list = has(n, F.ExprBody) ? [] : n.a.list;
  const binds = isSimple ? [] : n.list.map(p => setter(p.b === null ? p.a : like(p, { kind: K.AssignPat }), s, true));
  const vars = hoisted(list, s.isStrict ? null : names), functions = list.map(unlabeled).filter(it => it.kind === K.FuncDecl);
  if (vars.includes("arguments") && !code.isArrow && !names.includes("arguments")) code.given = declare(s, "arguments", VAR);
  for (const name of vars) declare(inner, name, VAR);
  declareLexical(list, inner, false);
  if (!s.isStrict && any(n.a, isEval, part => part.kind !== K.Func)) inner.added = declare(inner, "%added", VAR);
  const kept = isSimple ? [] : vars.filter(name => s.names.has(name)).map(name => [inner.names.get(name).at, s.names.get(name).at]);
  const made = functions.map(it => [inner.names.get(it.a.str).at, closure(like(it.a, { isDeclared: true }), inner, it.a.str)]);
  if (code.tags) awaitResults(n.a, false);
  const whole = has(n, F.ExprBody) ? like(n.a, { kind: K.Return, a: n.a, b: null, c: null, d: null, list: [], waits: n.a.waits }) : like(n.a, { waits: n.a.waits, isBare: true });
  code.body = has(n, F.Async | F.Star) ? slow(whole, inner) : statement(whole, inner);
  if (isSimple && !s.isStrict) code.ties = places.map((at, i) => (places.lastIndexOf(at) === i ? at : 0));
  const rest = owned(all => all, s);
  code.begin = (env, args) => {
    if (isSimple) for (let i = 0; i < places.length; i++) env[places[i]] = args[i];
    else for (let i = 0; i < binds.length; i++) binds[i](env, has(n.list[i], F.Rest) ? rest(args.slice(i)) : args[i]);
    const own = isSimple ? env : enter(inner, env);
    if (inner.added > 0) added.add((own[inner.added] = Object.create(null)));
    for (const [to, from] of kept) own[to] = env[from];
    for (const [at, make] of made) own[at] = make(own);
    return own;
  };
  return code;
}

function awaitResults(n, isTried) {
  if (n.kind === K.Return && n.a !== null && isTried && !n.isAwaited) (n.a = like(n.a, { kind: K.Await, a: n.a, b: null, c: null, d: null, list: [], waits: true })), (n.waits = n.isAwaited = true);
  else if (n.kind >= K.Program) for (const part of partsOf(n)) n.waits = awaitResults(part, isTried || n.kind === K.Try) || n.waits;
  return n.waits;
}

function begin(code, up, on, args, target, active, home) {
  const env = enter(code.s, up), { realm } = code.s;
  if (mustBeOver !== Infinity) tick();
  if (code["%this"] > 0) env[code["%this"]] = code.s.isStrict || isObject(on) ? on : on == null ? (realm ?? HOME).root : realm === null ? Object(on) : realm.own(Object(on));
  if (code["%target"] > 0) env[code["%target"]] = target;
  if (code["%home"] > 0) env[code["%home"]] = home;
  if (code["%active"] > 0) env[code["%active"]] = active;
  if (code.given > 0) {
    const given = (env[code.given] = $$argumentsFor(args, code.s.isStrict || !has(code.n, F.SimpleParams) ? undefined : active));
    realm?.own(given);
    code.ties.forEach((at, i) => void (at > 0 && $$tie(given, i, () => env[at], it => void (env[at] = it))));
  }
  return code.begin(env, args);
}

function invoke(code, up, on, args, target, active, home) {
  return code.body(begin(code, up, on, args, target, active, home)) === RETURN ? carried : undefined;
}

function* resumable(code, env) {
  try {
    return (yield* code.body(env)) === RETURN ? carried : code.tags ? SILENT : undefined;
  } catch (e) {
    throw code.s.realm === null ? e : code.s.realm.settle(e);
  }
}

function* generating(code, env) {
  return yield* resumable(code, env);
}

async function* generatingLater(code, env) {
  const it = resumable(code, env), due = code.s.realm?.awaited ?? (it => it);
  let step = it.next();
  while (!step.done) {
    const [how, what] = step.value;
    let sent, isThrown = false, isBack = false;
    try {
      sent = how === AWAITS ? await due(what) : how === YIELDS ? yield what : yield* what;
      isBack = true;
    } catch (e) {
      sent = e;
      isThrown = isBack = true;
    } finally {
      if (!isBack) {
        for (step = it.return(CLOSING); !step.done; step = isThrown ? it.throw(sent) : it.next(sent)) {
          try {
            isThrown = false;
            sent = step.value[0] === AWAITS ? await due(step.value[1]) : step.value[0] === YIELDS ? yield step.value[1] : yield* step.value[1];
          } catch (e) {
            sent = e;
            isThrown = true;
          }
        }
        if (step.value === SILENT) return;
        if (step.value !== CLOSING) return step.value;
      }
    }
    step = isThrown ? it.throw(sent) : it.next(sent);
  }
  if (step.value !== SILENT) return step.value;
}

async function settling(code, up, on, args, active, home) {
  const it = resumable(code, guarded(begin, code.s)(code, up, on, args, undefined, active, home)), due = code.s.realm?.awaited ?? (it => it);
  let step = it.next();
  while (!step.done) {
    let sent, isThrown = false;
    try {
      sent = await due(step.value);
    } catch (e) {
      sent = e;
      isThrown = true;
    }
    step = isThrown ? it.throw(sent) : it.next(sent);
  }
  return step.value;
}

function functionFor(code, env, home, name, length) {
  const { n, s } = code, promised = owned(it => it, s), started = has(n, F.Async) ? generatingLater : generating, sort = (has(n, F.Async) ? "Async" : "") + (has(n, F.Star) ? "Generator" : "") + "Function";
  const run = has(n, F.Star) ? (on, args) => promised(started(code, begin(code, env, on, args, undefined, made, home))) : has(n, F.Async) ? (on, args) => promised(settling(code, env, on, args, made, home)) : (on, args, target) => invoke(code, env, on, args, target, made, home);
  const made = $$function(sort, name, length, !has(n, F.Arrow | F.Method | F.Async | F.Star), guarded(run, s), ...(n.shown ?? [n.src, n.pos, n.end]));
  s.realm?.ownFunction(made, !has(n, F.Star));
  return made;
}

function lengthOf(f) {
  const optional = f.list.findIndex(p => p.b !== null || has(p, F.Rest));
  return optional < 0 ? f.list.length : optional;
}

function closure(n, s, name) {
  const knowsItself = n.str !== "" && !n.isDeclared && !has(n, F.Method | F.Arrow), around = knowsItself ? scopeIn(s, BLOCK) : s, length = lengthOf(n);
  if (knowsItself) declare(around, n.str, OWN_NAME);
  const code = codeOf(n, around);
  return (env, home) => {
    const up = knowsItself ? enter(around, env) : env, made = functionFor(code, up, home, name, length);
    if (knowsItself) up[1] = made;
    return made;
  };
}

/** For a property of an object or a member of a class. The function defines it and gives its key. */
function method(p, s, isListed) {
  const key = keyOf(p, s), before = has(p, F.Getter) ? "get " : has(p, F.Setter) ? "set " : "", make = closure(like(p.b, { str: "" }), s, has(p, F.Computed) ? "" : before + nameOf(p.a));
  return (env, on) => {
    const name = key(env), f = make(env, on);
    if (has(p, F.Computed)) $$calledBy(f, name, before);
    Object.defineProperty(on, name, before === "" ? { value: f, writable: true, enumerable: isListed, configurable: true } : { [before.trim()]: f, enumerable: isListed, configurable: true });
  };
}

const equipment = new WeakMap();

function equip(c, it) {
  for (const give of equipment.get(c)) give(it);
}

function addPrivate(secret, o, it) {
  if (secret.of.has(o)) $$lacksPrivate("");
  secret.of.set(o, it);
}

function classOf(n, up, name) {
  if (n.waits || n.c !== null || n.list.some(m => m.list.length > 0 || has(m, F.Accessor))) return refuse(n);
  const s = scopeIn(up, BLOCK), isShared = m => has(m, F.Method | F.Getter | F.Setter), own = n.str === "" ? 0 : declare(s, n.str, CONST);
  s.isStrict = true;
  const secrets = n.list.filter(m => has(m, F.Private)).map(m => [declare(s, m.a.str, VAR), m]), base = n.a === null ? null : value(n.a, s);
  const ctor = n.list.find(m => has(m, F.Ctor))?.b, code = ctor === undefined ? null : codeOf(ctor, s);
  if (code !== null) code["%this"] = declare(code.s, "%this", VAR);
  const steps = n.list.filter(m => !has(m, F.Ctor)).map(m => {
    const isStatic = m.kind === K.StaticBlock || has(m, F.Static), at = has(m, F.Private) ? s.names.get(m.a.str).at : 0;
    if (isShared(m) && at === 0) {
      const define = method(m, s, false);
      return (env, c) => define(env, isStatic ? c : c.prototype);
    }
    if (isShared(m)) {
      const way = has(m, F.Getter) ? "get" : has(m, F.Setter) ? "set" : "method", make = closure(like(m.b, { str: "" }), s, (way === "method" ? "" : way + " ") + m.a.str);
      return (env, c, first) => {
        const secret = env[at], isNew = secret.get === undefined && secret.set === undefined;
        secret[way] = make(env, isStatic ? c : c.prototype);
        if (isNew) isStatic ? addPrivate(secret, c, true) : first.push(it => addPrivate(secret, it, true));
      };
    }
    const isBlock = m.kind === K.StaticBlock, key = isBlock || at > 0 ? () => "" : keyOf(m, s), isNamed = !isBlock && m.b !== null && isNameless(m.b);
    const body = isNamed && !has(m, F.Computed) ? like(m.b, { title: nameOf(m.a) }) : m.b, init = m.b === null ? null : codeOf(isBlock ? m.b : like(m, { kind: K.Func, flags: F.Method | F.SimpleParams | F.ExprBody, a: body, b: null, list: [] }), s);
    return (env, c, first, fields, statics) => {
      const by = key(env), home = isStatic ? c : c.prototype;
      (isStatic ? statics : fields).push(it => {
        const found = init === null ? undefined : invoke(init, env, it, [], undefined, c, home);
        if (isNamed && has(m, F.Computed)) $$calledBy(found, by, "");
        if (!isBlock) at > 0 ? addPrivate(env[at], it, found) : Object.defineProperty(it, by, { value: found, writable: true, enumerable: true, configurable: true });
      });
    };
  });
  return outside => {
    const env = enter(s, outside), first = [], fields = [], statics = [];
    for (const [at, m] of secrets) env[at] = { of: new WeakMap(), isField: !isShared(m), method: undefined, get: undefined, set: undefined };
    const above = base === null ? undefined : base(env);
    const fill = guarded((it, args, target) => {
      equip(c, it);
      if (code !== null) return invoke(code, env, it, args, target, c, c.prototype);
    }, s);
    const derive = guarded((args, target) => {
      if (code === null) {
        const made = (s.realm ?? Reflect).construct(Object.getPrototypeOf(c), args, target);
        return equip(c, made), made;
      }
      const inside = begin(code, env, UNSET, args, target, c, c.prototype), result = code.body(inside) === RETURN ? carried : undefined;
      if (isObject(result)) return result;
      if (result !== undefined) throw new TypeError("Cannot return a non-object type in the constructor of a derived class" + (name === "" ? "" : " " + name) + ".");
      return mustBeMade((has(ctor, F.SimpleParams) ? inside : inside[0])[code["%this"]]);
    }, s);
    const c =
      base === null
        ? class {
            constructor(...args) {
              return fill(this, args, new.target);
            }
          }
        : class extends above {
            constructor(...args) {
              return derive(args, new.target);
            }
          };
    $$withFace(c, name, ctor === undefined ? 0 : lengthOf(ctor), ...(n.shown ?? [n.src, n.pos, n.end]));
    s.realm?.ownFunction(c, base === null, above == null);
    for (const step of steps) step(env, c, first, fields, statics);
    equipment.set(c, [...first, ...fields]);
    if (own > 0) env[own] = c;
    for (const give of statics) give(c);
    return c;
  };
}

// ── expressions ──

function binary(op, a, b) {
  switch (op) {
    case T.Plus: return env => a(env) + b(env);
    case T.Minus: return env => a(env) - b(env);
    case T.Star: return env => a(env) * b(env);
    case T.Slash: return env => a(env) / b(env);
    case T.Percent: return env => a(env) % b(env);
    case T.StarStar: return env => a(env) ** b(env);
    case T.Shl: return env => a(env) << b(env);
    case T.Shr: return env => a(env) >> b(env);
    case T.UShr: return env => a(env) >>> b(env);
    case T.Amp: return env => a(env) & b(env);
    case T.Bar: return env => a(env) | b(env);
    case T.Caret: return env => a(env) ^ b(env);
    case T.Lt: return env => a(env) < b(env);
    case T.Gt: return env => a(env) > b(env);
    case T.Le: return env => a(env) <= b(env);
    case T.Ge: return env => a(env) >= b(env);
    case T.EqEq: return env => a(env) == b(env);
    case T.NotEq: return env => a(env) != b(env);
    case T.EqEqEq: return env => a(env) === b(env);
    case T.NotEqEq: return env => a(env) !== b(env);
    case T.In: return env => a(env) in b(env);
    case T.Instanceof: return env => a(env) instanceof b(env);
    case T.AndAnd: return env => a(env) && b(env);
    case T.OrOr: return env => a(env) || b(env);
    default: return env => a(env) ?? b(env);
  }
}

function settles(op, it) {
  return op === T.AndAndEq || op === T.AndAnd ? !it : op === T.OrOrEq || op === T.OrOr ? !!it : it != null;
}

function combining(op) {
  return binary(op - T.PlusEq + T.Plus, pair => pair[0], pair => pair[1]);
}

function assignment(n, s) {
  const { a, op } = n, isName = a.kind === K.Ident, right = isName && (op === T.Assign || op >= T.AndAndEq) ? called(n.b, s, a.str) : value(n.b, s);
  const isDirect = isName ? resolve(a.str, s).holders.length === 0 : a.kind >= K.ArrayPat;
  if (isDirect && op < T.AndAndEq) {
    const set = setter(a, s, false), next = op === T.Assign ? right : binary(op - T.PlusEq + T.Plus, value(a, s), right);
    return env => {
      const it = next(env);
      set(env, it);
      return it;
    };
  }
  if (op === T.Assign && !isName && (a.kind === K.Dot || a.kind === K.Index) && a.a.kind !== K.Super && !has(a, F.Private)) {
    const object = value(a.a, s), key = a.kind === K.Dot ? () => a.str : value(a.b, s), put = putter(s);
    return env => {
      const o = object(env), name = key(env), it = right(env);
      if (o == null) notObject(o, n);
      put(o, name, it);
      return it;
    };
  }
  const place = placeOf(a, s), combine = op === T.Assign || op >= T.AndAndEq ? null : combining(op);
  return env => {
    const [read, write] = place(env), old = op === T.Assign ? undefined : read();
    if (op >= T.AndAndEq && settles(op, old)) return old;
    const it = combine === null ? right(env) : combine([old, right(env)]);
    write(it);
    return it;
  };
}

function update(n, s) {
  const isUp = n.op === T.Inc, isBefore = has(n, F.Prefix);
  if (n.a.kind === K.Ident && resolve(n.a.str, s).holders.length === 0) {
    const read = value(n.a, s), write = setter(n.a, s, false);
    return env => {
      let it = read(env);
      const old = isUp ? it++ : it--;
      write(env, it);
      return isBefore ? it : old;
    };
  }
  const place = placeOf(n.a, s);
  return env => {
    const [read, write] = place(env);
    let it = read();
    const old = isUp ? it++ : it--;
    write(it);
    return isBefore ? it : old;
  };
}

function deletion(n, s) {
  const of = n.a.kind === K.OptChain ? n.a.a : n.a, inChain = of !== n.a;
  if (of.kind === K.Ident) {
    const { holders, depth, realm } = resolve(of.str, s);
    return env => {
      const it = holderOf(of.str, holders, env);
      return it === undefined && (depth >= 0 || realm.lexical.has(of.str)) ? false : Reflect.deleteProperty(it ?? realm.root, of.str);
    };
  }
  if (of.kind !== K.Dot && of.kind !== K.Index) {
    const run = value(n.a, s);
    return env => (run(env), true);
  }
  if (of.a.kind === K.Super) return refuse(n);
  const object = value(of.a, s, inChain), key = of.kind === K.Dot ? () => of.str : value(of.b, s);
  return env => {
    const o = object(env);
    if (inChain && (o === SKIPPED || (has(of, F.Optional) && o == null))) return true;
    const name = key(env);
    if (o == null) $$notObject(o === null, "");
    return s.isStrict ? delete o[name] : Reflect.deleteProperty(Object(o), name);
  };
}

function unary(n, s) {
  if (n.op === T.Delete) return deletion(n, s);
  const a = n.op === T.Typeof && n.a.kind === K.Ident ? variable(n.a.str, s, true) : value(n.a, s);
  switch (n.op) {
    case T.Bang: return env => !a(env);
    case T.Tilde: return env => ~a(env);
    case T.Plus: return env => +a(env);
    case T.Minus: return env => -a(env);
    case T.Typeof: return env => typeof a(env);
    default: return env => void a(env);
  }
}

function object(n, s) {
  const steps = n.list.map(p => {
    if (p.kind === K.Spread) {
      const from = value(p.a, s);
      return (env, o) => {
        const more = s.realm === null ? { ...from(env) } : s.realm.apply(it => ({ ...it }), undefined, [from(env)]);
        for (const key of Reflect.ownKeys(more)) $$defineBy(o, key, more[key]);
      };
    }
    if (has(p, F.Method | F.Getter | F.Setter)) return method(p, s, true);
    const isComputed = has(p, F.Computed), isAbove = !isComputed && !has(p, F.Shorthand) && p.a.str === "__proto__", key = keyOf(p, s), make = isComputed || isAbove ? value(p.b, s) : called(p.b, s, nameOf(p.a));
    return (env, o) => {
      const name = key(env), it = make(env);
      if (isComputed && isNameless(p.b)) $$calledBy(it, name, "");
      if (!isAbove) $$defineBy(o, name, it);
      else if (it === null || isObject(it)) Object.setPrototypeOf(o, it);
    };
  });
  const { realm } = s;
  return env => {
    const o = realm === null ? {} : realm.own({});
    for (let i = 0; i < steps.length; i++) steps[i](env, o);
    return o;
  };
}

function value(n, s, inChain) {
  switch (n.kind) {
    case K.Num: {
      const it = n.num;
      return () => it;
    }
    case K.BigInt: {
      const it = BigInt(n.str);
      return () => it;
    }
    case K.Str:
    case K.Quasi: {
      const it = n.str;
      return () => it;
    }
    case K.Template: {
      const parts = n.list.map(part => value(part, s));
      return env => {
        let all = "";
        for (let i = 0; i < parts.length; i++) all += `${parts[i](env)}`;
        return all;
      };
    }
    case K.Tagged: {
      const texts = n.b.list.filter(part => part.kind === K.Quasi), own = owned(all => all, s), strings = own(texts.map(q => (has(q, F.Invalid) ? undefined : q.str)));
      Object.freeze(Object.defineProperty(strings, "raw", { value: Object.freeze(own(texts.map(q => q.raw))) }));
      return call(like(n, { kind: K.Call, b: null, end: n.pos, list: [like(n, { kind: TEMP, read: () => strings }), ...n.b.list.filter(part => part.kind !== K.Quasi)] }), s, false);
    }
    case K.Regex:
      new RegExp(n.str, n.raw);
      return owned(() => new RegExp(n.str, n.raw), s);
    case K.Ident: return variable(n.str, s, false);
    case K.This: return self(s);
    case K.Null: return () => null;
    case K.True: return () => true;
    case K.False: return () => false;
    case K.Array: return owned(listOf(n.list, s), s);
    case K.Object: return object(n, s);
    case K.Func: return closure(n, s, n.title ?? n.str);
    case K.Class: return classOf(n, s, n.title ?? n.str);
    case K.Unary: return unary(n, s);
    case K.Update: return update(n, s);
    case K.Binary: {
      if (n.a.kind !== K.PrivateName) return binary(n.op, value(n.a, s), value(n.b, s));
      const secret = secretOf(n.a.str, s), o = value(n.b, s);
      return env => {
        const it = o(env);
        return isObject(it) ? secret(env).of.has(it) : $$lacksPrivate("");
      };
    }
    case K.Logical: return binary(n.op, value(n.a, s), value(n.b, s));
    case K.Assign: return assignment(n, s);
    case K.Cond: {
      const a = value(n.a, s), b = value(n.b, s), c = value(n.c, s);
      return env => (a(env) ? b(env) : c(env));
    }
    case K.Call: return call(n, s, inChain === true);
    case K.New: {
      const f = value(n.a, s), args = listOf(n.list, s), text = n.list.some(e => e.kind === K.Spread) ? "" : textOf(n), { construct } = s.realm ?? Reflect;
      return env => {
        const maker = f(env), all = args(env);
        $$mustMake(maker, text);
        return construct(maker, all, maker);
      };
    }
    case K.Dot:
    case K.Index: return member(n, s, inChain === true);
    case K.OptChain: {
      const a = value(n.a, s, true);
      return env => {
        const it = a(env);
        return it === SKIPPED ? undefined : it;
      };
    }
    case K.Seq: {
      const parts = n.list.map(part => value(part, s));
      return env => {
        let last;
        for (let i = 0; i < parts.length; i++) last = parts[i](env);
        return last;
      };
    }
    case K.NewTarget: return hidden("%target", s);
    case K.ImportMeta: {
      const told = compiled("%meta", s);
      return told === null ? refuse(n) : env => told(env)();
    }
    case K.ImportCall: {
      const load = (n.a.kind === K.Str ? compiled("%import " + n.a.str, s) : null) ?? compiled("%import", s), spec = value(n.a, s);
      return load === null || n.b !== null || n.str !== "" ? refuse(n) : env => load(env)(spec(env));
    }
    case TEMP: return n.read;
    case CALL_ON: {
      const args = listOf(n.list, s), { apply } = s.realm ?? Reflect;
      return env => {
        const f = n.a.read(env);
        if (typeof f !== "function") $$notToCall(f, "", "");
        return apply(f, n.b.read(env), args(env));
      };
    }
    default: return refuse(n);
  }
}

// ── statements: nothing if the next one is due, or else where to go ──

function noting(s, run) {
  if (s.last === null) return run;
  const note = setter({ kind: K.Ident, str: s.last }, s, false);
  return env => (note(env, undefined), run(env));
}

/** The scope for what the statements declare, and what makes the variables for it */
function opened(list, s) {
  if (lexicalIn(list).length === 0) return [s, env => env];
  const inner = scopeIn(s, BLOCK);
  declareLexical(list, inner, true);
  const made = lexicalIn(list).filter(it => it.kind === K.FuncDecl).map(it => [inner.names.get(it.a.str).at, closure(like(it.a, { isDeclared: true }), inner, it.a.str)]);
  return [
    inner,
    env => {
      const own = enter(inner, env);
      for (const [at, make] of made) own[at] = make(own);
      return own;
    },
  ];
}

function asBlock(n) {
  return n.kind === K.FuncDecl ? like(n, { kind: K.Block, a: null, list: [n] }) : n;
}

/** For the body of a loop */
function watched(body) {
  return env => (mustBeOver === Infinity || tick(), body(env));
}

function ends(signal, labels) {
  return !signal.goesOn || !(signal.label === "" || labels.includes(signal.label));
}

function afterLoop(signal) {
  return signal.label === "" ? undefined : signal;
}

function* keysIn(o) {
  for (const key in o) yield key;
}

function objectFor(it, n, s) {
  return it == null ? notObject(it, n) : isObject(it) ? it : owned(Object, s)(it);
}

/** What is common to both ways of running a loop over items */
function headOf(n, s) {
  const isOwn = n.a.kind === K.Var && n.a.op !== T.Var, [inner, open] = opened(isOwn ? [n.a] : [], s);
  return { inner, open, set: (n.waits ? slowSetter : setter)(n.a.kind === K.Var ? n.a.list[0].a : n.a, inner, isOwn) };
}

function statement(n, s, labels = []) {
  switch (n.kind) {
    case K.Expr: {
      const run = value(n.a, s), note = s.last === null ? null : setter({ kind: K.Ident, str: s.last }, s, false);
      return note === null ? env => void run(env) : env => note(env, run(env));
    }
    case K.Var: {
      const steps = n.list.filter(d => d.b !== null || n.op !== T.Var).map(d => {
        if (n.op === T.Var) return assignment(like(d, { kind: K.Assign, op: T.Assign }), s);
        const set = setter(d.a, s, true), init = d.b === null ? () => undefined : d.a.kind === K.Ident ? called(d.b, s, d.a.str) : value(d.b, s);
        return n.op === T.Using ? env => set(env, $$use(env[s.names.get("%using").at], init(env), has(n, F.Async))) : env => set(env, init(env));
      });
      return env => {
        for (let i = 0; i < steps.length; i++) steps[i](env);
      };
    }
    case K.FuncDecl: {
      if (!n.getsOut) return () => {};
      let f = s, depth = 0;
      for (; f !== null && !((f.role === FUNCTION || f.up?.role === FUNCTION) && f !== s && (f.names.get(n.a.str)?.kind === VAR || f.added > 0)); f = f.up) depth++;
      const read = variable(n.a.str, s, false);
      if (f !== null && !f.names.has(n.a.str)) return env => void (outwards(env, depth)[f.added][n.a.str] = read(env));
      return f === null ? env => $$putLaxly(realmOf(s).root, n.a.str, read(env)) : env => void (outwards(env, depth)[f.names.get(n.a.str).at] = read(env));
    }
    case K.ClassDecl: {
      const make = classOf(n.a, s, n.a.str), set = setter({ kind: K.Ident, str: n.a.str }, s, true);
      return env => set(env, make(env));
    }
    case K.Return: {
      const run = n.a !== null ? value(n.a, s) : s.code.tags ? () => SILENT : () => undefined;
      return env => ((carried = run(env)), RETURN);
    }
    case K.If: {
      const test = value(n.a, s), yes = statement(asBlock(n.b), s), no = n.c === null ? () => {} : statement(asBlock(n.c), s);
      return noting(s, env => (test(env) ? yes(env) : no(env)));
    }
    case K.For: {
      const isOwn = n.a?.kind === K.Var && n.a.op !== T.Var, [inner, open] = opened(isOwn ? [n.a] : [], s), copies = isOwn && any(n, part => part.kind === K.Func || part.kind === K.Class || isEval(part), () => true);
      const first = n.a === null ? () => {} : n.a.kind === K.Var ? statement(n.a, inner) : value(n.a, inner), test = n.b === null ? () => true : value(n.b, inner), step = n.c === null ? () => {} : value(n.c, inner), body = watched(statement(n.d, inner));
      return noting(s, outside => {
        let env = open(outside);
        first(env);
        for (env = copies ? env.slice() : env; test(env); env = copies ? env.slice() : env, step(env)) {
          const signal = body(env);
          if (signal !== undefined && ends(signal, labels)) return afterLoop(signal);
        }
      });
    }
    case K.ForIn:
    case K.ForOf: {
      const { inner, open, set } = headOf(n, s), all = value(n.b, inner), body = watched(statement(n.d, inner)), items = n.kind === K.ForIn ? keysIn : itemsBy(s);
      return noting(s, outside => {
        const from = all(open(outside));
        let left, kept;
        for (const it of items(from)) {
          const env = open(outside);
          set(env, it);
          const signal = body(env);
          if (signal === undefined || !ends(signal, labels)) continue;
          left = afterLoop(signal);
          kept = carried;
          break;
        }
        carried = kept;
        return left;
      });
    }
    case K.While:
    case K.DoWhile: {
      const test = value(n.a, s), body = watched(statement(n.d, s));
      return noting(s, env => {
        for (let isFirst = n.kind === K.DoWhile; isFirst || test(env); isFirst = false) {
          const signal = body(env);
          if (signal !== undefined && ends(signal, labels)) return afterLoop(signal);
        }
      });
    }
    case K.Break:
    case K.Continue: {
      const signal = { label: n.str, goesOn: n.kind === K.Continue };
      return () => signal;
    }
    case K.Throw: {
      const run = value(n.a, s);
      return env => {
        throw s.realm === null ? run(env) : s.realm.pass(run(env));
      };
    }
    case K.Try: {
      const block = statement(n.a, s), [inner, take] = catching(n, s), handler = n.c === null ? null : noting(inner, statement(n.c, inner)), last = n.d === null ? null : statement(n.d, s);
      const noted = s.last === null ? () => {} : reader(s.last, s, false), note = s.last === null ? () => {} : setter({ kind: K.Ident, str: s.last }, s, false);
      const tried = handler === null ? block : env => {
        try {
          return block(env);
        } catch (e) {
          return handler(take(env, e));
        }
      };
      return noting(s, last === null ? tried : env => {
        try {
          return tried(env);
        } finally {
          if (isCutShort) throw UNSET;
          const kept = carried, said = noted(env), signal = (note(env, undefined), last(env));
          if (signal !== undefined) return signal;
          carried = kept;
          note(env, said);
        }
      });
    }
    case K.Switch: {
      const subject = value(n.a, s), [inner, open] = opened(n.list.flatMap(c => c.list), s), tests = n.list.map(c => (c.a === null ? null : value(c.a, inner))), bodies = n.list.map(c => statement(like(c, { kind: K.Block, isBare: true }), inner));
      return noting(s, outside => {
        const it = subject(outside), env = open(outside), found = tests.findIndex(test => test !== null && test(env) === it);
        for (let i = found < 0 ? tests.indexOf(null) : found; i >= 0 && i < bodies.length; i++) {
          const signal = bodies[i](env);
          if (signal !== undefined) return signal.label === "" && !signal.goesOn ? undefined : signal;
        }
      });
    }
    case K.Labeled: {
      const body = statement(n.a, s, [...labels, n.str]);
      return env => {
        const signal = body(env);
        return signal?.label === n.str ? undefined : signal;
      };
    }
    case K.Block: {
      const [inner, open] = opened(n.isBare ? [] : n.list, s), steps = n.list.map(part => statement(part, inner));
      const run = env => {
        for (let i = 0; i < steps.length; i++) {
          const signal = steps[i](env);
          if (signal !== undefined) return signal;
        }
      };
      if (n.isPart || !n.list.some(isUsing)) return inner === s ? run : outside => run(open(outside));
      const whole = disposing(function* (env) {
        return run(env);
      }, inner);
      return outside => whole(open(outside)).next().value;
    }
    case K.With: {
      const subject = value(n.a, s), body = statement(n.d, scopeIn(s, WITH));
      return noting(s, env => body([env, objectFor(subject(env), n.a, s)]));
    }
    case K.Enum:
    case K.Namespace: {
      const read = reader(n.str, s, false), write = setter({ kind: K.Ident, str: n.str }, s, false), above = n.raw === "" ? null : reader(n.raw, s, false), inner = scopeIn(s, WITH);
      const fill = n.kind === K.Enum ? members(n, inner) : exported(n, inner);
      return env => {
        const it = read(env) || (above === null ? {} : (above(env)[n.str] ||= {}));
        write(env, it);
        fill([env, it], it);
      };
    }
    case K.Empty:
    case K.Debugger: return () => {};
    default: return refuse(n);
  }
}

/** For the statements of a block that has `using` */
function disposing(run, s) {
  const at = declare(s, "%using", VAR);
  return function* (env) {
    const all = (env[at] = $$resources());
    try {
      return yield* run(env);
    } catch (e) {
      $$failed(all, e);
    } finally {
      const kept = carried;
      for (let it = $$nextResource(all); it !== undefined; it = $$nextResource(all)) {
        try {
          const result = $$disposeOf(it);
          if ($$isWaitedFor(it)) yield s.code.tags ? [AWAITS, result] : result;
        } catch (e) {
          $$failed(all, e);
        }
      }
      carried = kept;
    }
  };
}

function members(n, s) {
  const values = n.list.map(m => (m.a === null ? null : value(m.a, s)));
  return (env, it) => {
    let next = 0;
    n.list.forEach((m, i) => {
      const found = (it[m.str] = values[i] === null ? next : values[i](env));
      if (typeof found !== "string") (it[found] = m.str), (next = found + 1);
    });
  };
}

function exported(n, s) {
  const viewOf = it => Object.create(null, Object.fromEntries(n.list.map(({ str }) => [str, { get: () => it[str], set: given => void (it[str] = given) }]))), far = scopeIn(s, COMPILED);
  far.outer = viewOf({});
  const make = closure(n.a, far, "");
  return (env, it) => void make([env, viewOf(it)])(it);
}

function catching(n, s) {
  if (n.b === null) return [s, env => (isCutShort && tick(), env)];
  const inner = scopeIn(s, BLOCK);
  inner.isCaught = n.b.kind === K.Ident;
  for (const name of namesIn(n.b, [])) declare(inner, name, LET);
  const set = setter(n.b, inner, true);
  return [
    inner,
    (env, e) => {
      const own = enter(inner, env);
      if (isCutShort) throw UNSET;
      set(own, s.realm === null ? e : s.realm.settle(e));
      return own;
    },
  ];
}

// ── what may stop half way: each node becomes a generator ──

function slow(n, s, labels = []) {
  if (n.waits) return slowly(n, s, labels);
  const run = n.kind >= K.Program ? statement(n, s, labels) : value(n, s);
  return function* (env) {
    return run(env);
  };
}

let temps = 0;

/** What reads the variable into which a step puts the value of `part` */
function kept(part, s, steps) {
  const name = "%" + ++temps, isSpread = part.kind === K.Spread;
  declare(s.code.s, name, VAR);
  const found = resolve(name, s), run = slow(isSpread ? like(part, { kind: K.Array, a: null, list: [part], waits: part.waits }) : part, s), temp = like(part, { kind: TEMP, read: plainReader(name, found, false) });
  steps.push([run, plainWriter(name, found, false)]);
  return isSpread ? like(part, { a: temp }) : temp;
}

/** The parts are evaluated first, in order, and then what `build` makes of them */
function inSteps(n, s, build) {
  const steps = [], stays = part => part === null || part.kind === K.Omitted || part.kind === K.Quasi || part.kind === K.Super || part.kind === K.PrivateName || isNameless(part);
  const made = build(part => (stays(part) ? part : kept(part, s, steps))), last = made.kind >= K.Program ? statement(made, s) : value(made, s);
  return function* (env) {
    for (const [run, keep] of steps) keep(env, yield* run(env));
    return last(env);
  };
}

function isMember(n) {
  return n.kind === K.Dot || n.kind === K.Index;
}

/** Like `binder`. `next` may stop half way too. */
function slowBinder(n, s, declares) {
  if (n.kind === K.AssignPat) {
    const bind = slowBinder(n.a, s, declares), otherwise = n.a.kind === K.Ident && isNameless(n.b) ? slow(like(n.b, { kind: TEMP, read: called(n.b, s, n.a.str) }), s) : slow(n.b, s);
    return (env, next) =>
      bind(env, function* () {
        const it = yield* next();
        return it === undefined ? yield* otherwise(env) : it;
      });
  }
  if (n.kind === K.ObjectPat) {
    const parts = n.list.map(p => (p.kind === K.Rest ? [null, slowBinder(p.a, s, declares)] : [has(p, F.Computed) ? slow(p.a, s) : slow(like(p, { kind: K.Str, str: nameOf(p.a) }), s), slowBinder(p.b, s, declares)]));
    const get = getter(s), fresh = owned(() => ({}), s), first = n.list[0];
    return function* (env, next) {
      const o = yield* next(), seen = [];
      if (o == null) first.kind === K.Prop && !has(first, F.Computed) && first.a.kind === K.Ident ? $$notToTakeApart(first.a.str) : $$notObject(o === null, "");
      for (const [key, bind] of parts) {
        const name = key === null ? null : $$keyFor(yield* key(env));
        seen.push(typeof name === "number" ? String(name) : name);
        yield* bind(env, function* () {
          return key !== null ? get(o, name) : restOf(o, seen, fresh(), get);
        });
      }
    };
  }
  if (n.kind === K.ArrayPat) {
    const parts = n.list.map(e => (e.kind === K.Omitted ? null : slowBinder(e.kind === K.Rest ? e.a : e, s, declares))), items = itemsBy(s), own = owned(all => all, s);
    return function* (env, next) {
      const all = yield* next(), from = taking(all == null ? notObject(all, n) : iteratorOf(items(all), Symbol.iterator), own);
      let isLeft = true;
      try {
        for (let i = 0; i < parts.length; i++) {
          if (parts[i] === null) from.item();
          else
            yield* parts[i](env, function* () {
              return n.list[i].kind === K.Rest ? from.others() : from.item();
            });
        }
      } catch (e) {
        isLeft = false;
        from.close(closeQuietly);
        throw e;
      } finally {
        if (isLeft) from.close(it => mustBeResult(closed(it)));
      }
    };
  }
  if (declares) {
    const set = setter(n, s, true);
    return function* (env, next) {
      set(env, yield* next());
    };
  }
  const place = n.waits ? inSteps(n, s, keep => like(n, { kind: TEMP, read: placeOf(like(n, { a: keep(n.a), b: keep(n.b) }), s) })) : slow(like(n, { kind: TEMP, read: placeOf(n, s) }), s);
  return function* (env, next) {
    (yield* place(env))[1](yield* next());
  };
}

function slowSetter(n, s, declares) {
  if (!n.waits) {
    const set = setter(n, s, declares);
    return function* (env, it) {
      set(env, it);
    };
  }
  const bind = slowBinder(n, s, declares);
  return (env, it) =>
    bind(env, function* () {
      return it;
    });
}

function slowly(n, s, labels) {
  const { tags } = s.code;
  switch (n.kind) {
    case K.Await:
    case K.Yield: {
      const run = n.a === null ? function* () {} : slow(n.a, s), how = n.kind === K.Await ? AWAITS : has(n, F.Star) ? DELEGATES : YIELDS;
      return function* (env) {
        const it = yield* run(env);
        try {
          return tags ? yield [how, it] : how === DELEGATES ? yield* it : yield it;
        } catch (e) {
          throw s.realm === null ? e : s.realm.pass(e);
        }
      };
    }
    case K.Logical:
    case K.Cond:
    case K.If: {
      const a = slow(n.a, s), b = slow(asBlock(n.b), s), c = n.c === null ? function* () {} : slow(asBlock(n.c), s);
      return function* (env) {
        const it = yield* a(env);
        return n.kind !== K.Logical ? yield* (it ? b : c)(env) : settles(n.op, it) ? it : yield* b(env);
      };
    }
    case K.Assign: {
      if (n.a.kind >= K.ArrayPat && !n.a.waits) return inSteps(n, s, keep => like(n, { b: keep(n.b) }));
      if (n.a.kind >= K.ArrayPat) {
        const set = slowSetter(n.a, s, false), from = slow(n.b, s);
        return function* (env) {
          const it = yield* from(env);
          yield* set(env, it);
          return it;
        };
      }
      const place = n.a.waits ? inSteps(n, s, keep => like(n, { kind: TEMP, read: placeOf(like(n.a, { a: keep(n.a.a), b: keep(n.a.b) }), s) })) : slow(like(n, { kind: TEMP, read: placeOf(n.a, s) }), s);
      const right = slow(n.b, s), combine = n.op === T.Assign || n.op >= T.AndAndEq ? null : combining(n.op);
      return function* (env) {
        const [read, write] = yield* place(env), old = n.op === T.Assign ? undefined : read();
        if (n.op >= T.AndAndEq && settles(n.op, old)) return old;
        const given = yield* right(env), it = combine === null ? given : combine([old, given]);
        write(it);
        return it;
      };
    }
    case K.Call:
      return inSteps(n, s, keep => {
        if (n.a.kind === K.Super || isEval(n) || (n.a.kind === K.Ident && resolve(n.a.str, s).holders.length > 0)) return like(n, { list: n.list.map(keep) });
        if (!isMember(n.a)) return like(n, { a: keep(n.a), list: n.list.map(keep) });
        const on = keep(n.a.a.kind === K.Super ? like(n.a.a, { kind: K.This }) : n.a.a), f = keep(like(n.a, { a: n.a.a.kind === K.Super ? n.a.a : on, waits: n.a.b?.waits === true }));
        return like(n, { kind: CALL_ON, a: f, b: on, list: n.list.map(keep) });
      });
    case CALL_ON: return inSteps(n, s, keep => like(n, { list: n.list.map(keep) }));
    case K.Class:
    case K.ClassDecl: {
      const c = n.kind === K.Class ? n : n.a, early = keep => like(c, { a: keep(c.a), list: c.list.map(m => (has(m, F.Computed) ? like(m, { a: keep({ ...m.a, kind: K.Object, a: null, b: null, c: null, d: null, list: [like(m, { kind: K.Prop, flags: F.Computed, b: like(m, { kind: K.Null }), list: [], waits: m.a.waits })] }) }) : m)) });
      const keyed = made => like(made, { list: made.list.map(m => (has(m, F.Computed) ? like(m, { a: like(m.a, { read: env => Reflect.ownKeys(m.a.read(env))[0] }) }) : m)) });
      return inSteps(n, s, keep => (n === c ? keyed(early(keep)) : like(n, { a: keyed(early(keep)) })));
    }
    case K.OptChain: {
      let link = null;
      for (let part = n.a; isMember(part) || part.kind === K.Call; part = part.a) if (has(part, F.Optional)) link = part;
      if (link === null) return slow(n.a, s);
      const steps = [], on = link.kind === K.Call && isMember(link.a) ? kept(link.a.a, s, steps) : null, head = kept(on === null ? link.a : like(link.a, { a: on, waits: link.a.b?.waits === true }), s, steps);
      const anew = (part, changes) => like(part, { ...changes, waits: changes.a.waits || part.b?.waits === true || part.list.some(e => e.waits) });
      const again = part => anew(part, part !== link ? { a: again(part.a) } : on === null ? { a: head, flags: part.flags & ~F.Optional } : { kind: CALL_ON, a: head, b: on }), rest = slow(anew(n, { a: again(n.a) }), s);
      return function* (env) {
        for (const [run, keep] of steps) keep(env, yield* run(env));
        return head.read(env) == null ? undefined : yield* rest(env);
      };
    }
    case K.Update:
    case K.Unary:
      return inSteps(n, s, keep => like(n, { a: isMember(n.a) && (n.kind === K.Update || n.op === T.Delete) ? like(n.a, { a: keep(n.a.a), b: keep(n.a.b) }) : keep(n.a) }));
    case K.Object:
      return inSteps(n, s, keep => like(n, { list: n.list.map(p => (p.kind === K.Spread ? like(p, { a: keep(like(p, { kind: K.Object, a: null, list: [like(p, { a: keep(p.a) })] })) }) : like(p, { a: has(p, F.Computed) ? keep(p.a) : p.a, b: has(p, F.Method | F.Getter | F.Setter) ? p.b : keep(p.b) }))) }));
    case K.Array:
      if (n.list.length === 1 && n.list[0].kind === K.Spread) return inSteps(n, s, keep => like(n, { list: [like(n.list[0], { a: keep(n.list[0].a) })] }));
    case K.Template:
    case K.ImportCall:
    case K.Binary:
    case K.New:
    case K.Dot:
    case K.Index:
    case K.Seq:
    case K.Expr:
    case K.Return:
    case K.Throw:
      return inSteps(n, s, keep => like(n, { a: keep(n.a), b: keep(n.b), list: n.list.map(keep) }));
    case K.Var: {
      if (n.list.length > 1) return slowly(like(n, { kind: K.Block, isBare: true, isPart: true, list: n.list.map(d => like(n, { list: [d], waits: d.waits })) }), s, []);
      if (!n.list[0].a.waits) return inSteps(n, s, keep => like(n, { list: [like(n.list[0], { b: keep(n.list[0].b) })] }));
      const set = slowSetter(n.list[0].a, s, n.op !== T.Var), init = slow(n.list[0].b, s);
      return function* (env) {
        yield* set(env, yield* init(env));
      };
    }
    case K.Block: {
      const [inner, open] = opened(n.isBare ? [] : n.list, s), steps = n.list.map(part => (part.waits ? slowly(part, inner, []) : statement(part, inner)));
      const run = function* (env) {
        for (let i = 0; i < steps.length; i++) {
          const signal = n.list[i].waits ? yield* steps[i](env) : steps[i](env);
          if (signal !== undefined) return signal;
        }
      };
      const whole = n.isPart || !n.list.some(isUsing) ? run : disposing(run, inner);
      return outside => whole(open(outside));
    }
    case K.Labeled: {
      const body = slow(n.a, s, [...labels, n.str]);
      return function* (env) {
        const signal = yield* body(env);
        return signal?.label === n.str ? undefined : signal;
      };
    }
    case K.With: {
      const subject = slow(n.a, s), body = slow(n.d, scopeIn(s, WITH));
      return function* (env) {
        return yield* body([env, objectFor(yield* subject(env), n.a, s)]);
      };
    }
    case K.For:
    case K.While:
    case K.DoWhile: {
      const isFor = n.kind === K.For, [inner, open] = opened(isFor && n.a !== null ? [n.a] : [], s), maybe = part => (part === null ? null : slow(part, inner));
      const first = maybe(isFor ? n.a : null), test = maybe(isFor ? n.b : n.a), step = maybe(n.c), body = watched(slow(n.d, inner)), anew = env => (inner === s ? env : env.slice());
      return function* (outside) {
        let env = open(outside);
        if (first !== null) yield* first(env);
        env = anew(env);
        for (let isFirst = n.kind === K.DoWhile; isFirst || test === null || (yield* test(env)); isFirst = false) {
          const signal = yield* body(env);
          if (signal !== undefined && ends(signal, labels)) return afterLoop(signal);
          env = anew(env);
          if (step !== null) yield* step(env);
        }
      };
    }
    case K.ForIn:
    case K.ForOf: {
      const { inner, open, set } = headOf(n, s), all = slow(n.b, inner), body = watched(slow(n.d, inner)), isAsync = has(n, F.Async), awaited = it => (tags ? [AWAITS, it] : it), items = itemsBy(s);
      const arrived = function* (it) {
        try {
          return yield awaited(it);
        } catch (e) {
          throw s.realm === null ? e : s.realm.pass(e);
        }
      };
      return function* (outside) {
        const from = yield* all(open(outside)), it = n.kind === K.ForIn ? keysIn(from) : isAsync ? laterIteratorOf(from) : iteratorOf(items(from), Symbol.iterator), next = it.next;
        for (;;) {
          const asked = $$calledOn(next, it), step = mustBeResult(isAsync ? yield* arrived(asked) : asked);
          if (step.done) return;
          const item = step.value;
          let signal, isLeft = true;
          try {
            const env = open(outside);
            yield* set(env, item);
            signal = yield* body(env);
            isLeft = signal !== undefined && ends(signal, labels);
          } catch (e) {
            isLeft = false;
            try {
              const closing = closed(it);
              if (isAsync && closing !== it) yield awaited(closing);
            } catch {}
            throw e;
          } finally {
            if (isLeft) {
              const kept = carried, closing = closed(it);
              mustBeResult(isAsync && closing !== it ? yield* arrived(closing) : closing);
              carried = kept;
            }
          }
          if (isLeft) return afterLoop(signal);
        }
      };
    }
    case K.Try: {
      const block = slow(n.a, s), [inner, take] = catching(n, s), handler = n.c === null ? null : slow(n.c, inner), last = n.d === null ? function* () {} : slow(n.d, s);
      return function* (env) {
        try {
          return yield* block(env);
        } catch (e) {
          if (handler === null) throw e;
          return yield* handler(take(env, e));
        } finally {
          if (isCutShort) throw UNSET;
          const kept = carried, signal = yield* last(env);
          if (signal !== undefined) return signal;
          carried = kept;
        }
      };
    }
    case K.Switch: {
      const subject = slow(n.a, s), [inner, open] = opened(n.list.flatMap(c => c.list), s), tests = n.list.map(c => (c.a === null ? null : slow(c.a, inner)));
      const bodies = n.list.map(c => slow(like(c, { kind: K.Block, isBare: true, a: null, waits: c.list.some(part => part.waits) }), inner));
      return function* (outside) {
        const it = yield* subject(outside), env = open(outside);
        let found = -1;
        for (let i = 0; found < 0 && i < tests.length; i++) if (tests[i] !== null && (yield* tests[i](env)) === it) found = i;
        for (let i = found < 0 ? tests.indexOf(null) : found; i >= 0 && i < bodies.length; i++) {
          const signal = yield* bodies[i](env);
          if (signal !== undefined) return signal.label === "" && !signal.goesOn ? undefined : signal;
        }
      };
    }
    default: return refuse(n);
  }
}

// ── the ways in ──

function defineGlobal(name, isFunction, { variables, lexical }, mayGo) {
  const now = Object.getOwnPropertyDescriptor(variables, name);
  if (lexical.has(name)) throw new SyntaxError("Can't create duplicate variable" + (mayGo ? " in eval" : "") + ": '" + name + "'");
  if (isFunction && now?.configurable === false && !(now.writable && now.enumerable)) throw new TypeError("Can't declare global function '" + name + "': property must be either configurable or both writable and enumerable");
  if (now === undefined || (isFunction && now.configurable)) Object.defineProperty(variables, name, { value: undefined, writable: true, enumerable: true, configurable: mayGo });
}

function evaluateIn(text, around, env) {
  around?.realm?.mustTakeTexts();
  const f = functionOf(around), flags = f === null ? 0 : (f.code.n?.flags ?? -1), program = nodeOf($$treeOf(text, around?.isStrict === true, f !== null, (flags & F.Method) !== 0, (flags & F.Derived) !== 0), text), s = scopeIn(around, BLOCK);
  s.isStrict ||= has(program, F.Strict);
  declare(s, (s.last = "%last" + ++temps), VAR);
  const vars = hoisted(program.list, s.isStrict ? null : []), functions = program.list.map(unlabeled).filter(it => it.kind === K.FuncDecl);
  for (const name of vars) {
    if (s.isStrict || around?.code?.mentioned?.includes(name) === false) declare(s, name, VAR);
    else declareAround(name, around, env, functions.some(it => it.a.str === name));
  }
  declareLexical(program.list, s, false);
  return finish(program, functions, s, env);
}

function finish(program, functions, s, env, entered) {
  const made = functions.map(it => [setter({ kind: K.Ident, str: it.a.str }, s, false), closure(like(it.a, { isDeclared: true }), s, it.a.str)]), run = statement(like(program, { kind: K.Block, isBare: true }), s), own = enter(s, env);
  entered?.(own);
  for (const [set, make] of made) set(own, make(own));
  run(own);
  return own[1];
}

function declareAround(name, s, env, isFunction) {
  const realm = realmOf(s);
  for (; s !== null && s.role !== FUNCTION && s.added === 0; s = s.up, env = env[0]) {
    if (s.names.has(name) && s.names.get(name).kind === VAR && s.up?.code?.n === null) return;
    if (s.names.has(name) && !s.isCaught) throw new SyntaxError("Can't create duplicate variable in eval: '" + name + "'");
  }
  if (s === null) return defineGlobal(name, isFunction, realm, true);
  if (s.names.has(name) && s.names.get(name).kind !== VAR) throw new SyntaxError("Can't create duplicate variable in eval: '" + name + "'");
  if (s.names.has(name) || s.code.own?.includes(name)) return;
  if (s.added === 0) $$gaveUp("var " + name + " in eval");
  if (!(name in env[s.added])) env[s.added][name] = undefined;
}

/** The scope around all others */
function topOf(realm) {
  return realm === null ? null : { ...scopeIn(null, BLOCK), realm };
}

export function evaluatorFor(realm) {
  const s = topOf(realm), run = (on, args) => (typeof args[0] === "string" ? evaluateIn(args[0], s, [null]) : args[0]);
  return $$function("Function", "eval", 1, false, s === null ? run : guarded(run, s), "", 0, 0);
}

export const evaluate = (HOME.evaluate = evaluatorFor(null));

/** It gives what runs the script, in the realm that it is handed. */
export function scriptFrom(text) {
  const tree = $$treeOf(text, false, false, false, false);
  return realm => {
    const program = nodeOf(tree, text), s = scopeIn(topOf(realm), BLOCK), { lexical, variables } = realmOf(s), functions = program.list.map(unlabeled).filter(it => it.kind === K.FuncDecl);
    s.isStrict = has(program, F.Strict);
    declare(s, (s.last = "%last" + ++temps), VAR);
    declareLexical(program.list, s, false);
    const names = [...s.names.keys()].slice(1), run = () => {
      for (const name of names) {
        if (lexical.has(name)) throw new SyntaxError("Can't create duplicate variable: '" + name + "'");
        if (Object.getOwnPropertyDescriptor(variables, name)?.configurable === false) throw new SyntaxError("Can't create duplicate variable that shadows a global property: '" + name + "'");
      }
      for (const name of hoisted(program.list, s.isStrict ? null : [])) defineGlobal(name, functions.some(it => it.a.str === name), realmOf(s), false);
      return finish(program, functions, s, [null], own => {
        for (const name of names) {
          const read = plainReader(name, resolve(name, s), false), write = plainWriter(name, resolve(name, s), true);
          lexical.set(name, [() => read(own), it => write(own, it)]);
          if (realm === null) $$check(!(name in root)), $$declaredByScript(name, Object.defineProperty({}, name, { get: lexical.get(name)[0], set: lexical.get(name)[1] }));
        }
      });
    };
    return guarded(run, s)();
  };
}

/** `over` makes what is thrown if it takes too long. */
export function runWithin(ms, run, over) {
  const before = mustBeOver;
  mustBeOver = Math.min(before, performance.now() + ms);
  try {
    return run();
  } finally {
    const isMine = isCutShort && performance.now() <= before;
    mustBeOver = before;
    if (isMine) throw ((isCutShort = false), over());
  }
}

/** `outer` has the variables that can be seen from the call. `own`: those of the function; `mentioned`: all names in it, if nothing else is evaluated there */
export function evaluateHere(outer, on, isStrict, own, mentioned, text) {
  if (typeof text !== "string") return text;
  const far = scopeIn(null, COMPILED), s = scopeIn(far, FUNCTION);
  far.outer = outer;
  s.isStrict = isStrict;
  s.code = { n: null, s, isArrow: false, own: own.split(" "), mentioned: mentioned?.split(" ") };
  declare(s, "%this", VAR);
  return evaluateIn(text, s, [[null, outer], on]);
}

/** What Bun runs has none of this. `shown` tells the text of a function. */
function withoutTypes(n, shown) {
  if (n === null || n.kind >= K.TRef) return null;
  if (n.kind === K.As || n.kind === K.NonNull) return withoutTypes(n.a, shown);
  if (n.kind === K.TypeAlias || n.kind === K.Interface || (n.kind > K.Program && has(n, F.Declare)) || (n.kind === K.FuncDecl && n.a.a === null)) return like(n, { kind: K.Empty, a: null, b: null, c: null, d: null, list: [] });
  const isGone = part => (part.kind === K.Param && part.a.kind === K.This) || (part.kind === K.Member && (has(part, F.Declare | F.Abstract | F.IndexSig) || (part.b?.kind === K.Func && part.b.a === null)));
  for (const key of ["a", "b", "c", "d"]) n[key] = withoutTypes(n[key], shown);
  n.list = n.list.filter(part => !isGone(part)).map(part => withoutTypes(part, shown));
  n.isPrinted = true;
  if (n.kind === K.Func || n.kind === K.Class) n.shown = shown(n.pos);
  const maker = n.kind === K.Class ? n.list.find(m => has(m, F.Ctor)) : undefined, kept = maker?.b.list.filter(p => has(p, F.ParamProp)).map(p => p.a) ?? [];
  if (kept.length === 0) return n;
  const bare = { flags: 0, a: null, b: null, c: null, d: null, list: [] }, body = maker.b.a.list, after = body.findIndex(s => s.kind === K.Expr && s.a.kind === K.Call && s.a.a.kind === K.Super);
  body.splice(after + 1, 0, ...kept.map(it => like(it, { ...bare, kind: K.Expr, a: like(it, { ...bare, kind: K.Assign, op: T.Assign, a: like(it, { ...bare, kind: K.Dot, a: like(it, { ...bare, kind: K.This }) }), b: it }) })));
  n.list.unshift(...kept.map(it => like(it, { ...bare, kind: K.Member, a: it })));
  return n;
}

const STRICT = 1, TYPED = 2, STATEMENT = 4, DECLARED = 8, WAITS = 16, parts = new Map();

function partFrom(outer, text, how, name, texts, places) {
  const all = places.split(",").map(Number), far = scopeIn(null, COMPILED), s = scopeIn(far, FUNCTION);
  const shown = pos => {
    const at = all.findIndex((it, i) => i % 3 === 0 && it === pos);
    return at < 0 ? ["", 0, 1] : [texts, all[at + 1], all[at + 2]];
  };
  const [first] = withoutTypes(nodeOf($$treeOfPart(text, (how & STRICT) !== 0, (how & TYPED) !== 0), text), shown).list, given = how & WAITS ? first.a.a.list[0] : first, it = given.kind === K.Var ? { ...given, op: T.Var } : given;
  far.outer = outer;
  s.isStrict = (how & STRICT) !== 0;
  s.code = { n: null, s, isArrow: false, tags: false, hasTarget: true, own: Object.keys(outer), mentioned: undefined };
  declare(s, "%this", VAR);
  declare(s, "%target", VAR);
  const run = how & WAITS ? slow(it, s) : how & STATEMENT ? statement(it, s) : how & DECLARED ? closure(like(it.a, { isDeclared: true }), s, name) : called(it.a, s, name);
  return (outer, on, target) => {
    const env = enter(s, [null, outer]);
    env[1] = on;
    env[2] = target;
    if (!(how & WAITS)) return run(env);
    const steps = run(env);
    for (let step = steps.next(); !step.done; ) {
      let sent, isThrown = false;
      try {
        sent = $$waitFor(step.value);
      } catch (e) {
        sent = e;
        isThrown = true;
      }
      step = isThrown ? steps.throw(sent) : steps.next(sent);
    }
  };
}

const AROUND = ["exports", "require", "module", "__filename", "__dirname", "arguments"];

function mentions(n, name) {
  return any(n, part => part.kind === K.Ident && part.str === name, () => true);
}

/**
 * A file that has not been compiled. `outer` has what is around it. For CommonJS there is only `run`.
 * `spaces` is to be filled with what `needs` names, `wanted` are the names that have to be in there, `reads` and `stars` are what it exports.
 */
export function fileFrom(text, isTyped, type, outer) {
  const treeBy = isModule => withoutTypes(nodeOf($$treeOfFile(text, isTyped, isModule), text), () => ["", 0, 1]), first = treeBy(true);
  const isReal = s => s.kind >= K.Import && s.kind <= K.ExportDecl && !(s.kind === K.Import && has(s, F.TypeOnly)), atTop = (kind, n) => any(n, part => part.kind === kind, part => part.kind !== K.Class && (part.kind !== K.Func || has(part, F.Arrow)));
  const isLoose = first === null || ["module", "exports"].some(name => mentions(first, name)) || atTop(K.This, first) || (type !== "module" && (type === "commonjs" || ["require", "__dirname", "__filename"].some(name => mentions(first, name))));
  const isModule = first !== null && (first.waits || first.list.some(isReal) || !isLoose), program = isModule ? first : (treeBy(false) ?? $$gaveUp("a file with an error"));
  const far = scopeIn(null, COMPILED), s = scopeIn(far, FUNCTION), needs = [], wanted = [], stars = [], spaces = new Map(), reads = new Map(), own = [], list = [], early = [];
  const from = (spec, name) => (name === "*" ? () => spaces.get(spec) : (wanted.push([spec, name]), () => spaces.get(spec)[name]));
  for (const it of program.list) {
    const specs = it.list.filter(spec => !has(spec, F.TypeOnly));
    if (it.kind < K.Import || it.kind > K.ExportDecl) list.push(it);
    else if (has(it, F.TypeOnly)) continue;
    else if (it.kind === K.Import) {
      const isUsed = spec => !isTyped || mentions(program, spec.raw) || program.list.some(other => other.kind === K.ExportNamed && !has(other, F.From) && other.list.some(each => each.str === spec.raw)), used = specs.filter(isUsed);
      if (it.a !== null || it.raw !== "") $$gaveUp("an import with attributes");
      if (used.length > 0 || it.list.length === 0 || !isTyped) needs.push(it.str);
      for (const spec of used) Object.defineProperty(outer, spec.raw, { get: from(it.str, has(spec, F.Star) ? "*" : spec.str), enumerable: true });
    } else if (it.kind === K.ExportAll) needs.push(it.str), has(it, F.Shorthand) ? reads.set(it.raw, from(it.str, "*")) : stars.push(it.str);
    else if (it.kind === K.ExportNamed && has(it, F.From)) needs.push(it.str), specs.forEach(spec => reads.set(spec.raw, from(it.str, spec.str)));
    else if (it.kind === K.ExportNamed) own.push(...specs.map(spec => [spec.raw, spec.str]));
    else if (it.kind === K.ExportDecl) list.push(it.a), own.push(...namesIn(it.a, []).map(name => [name, name]));
    else if (it.a.kind > K.Program && it.a.a?.str) list.push(it.a), own.push(["default", it.a.a.str]);
    else if (it.a.kind !== K.Empty) {
      const made = it.a.kind > K.Program ? it.a.a : it.a, name = like(it, { kind: K.Ident, str: "%default", a: null });
      const title = it.a.kind === K.FuncDecl ? $$defaultNameIn(outer.__filename) : "default", whole = { ...it, kind: K.Var, op: T.Const, a: null, list: [{ ...it, kind: K.Decl, a: name, b: isNameless(made) ? { ...made, title } : made }] };
      it.a.kind === K.FuncDecl ? early.push(whole) : list.push(whole);
      own.push(["default", name.str]);
    }
  }
  far.outer = outer;
  s.isStrict = isModule || has(program, F.Strict);
  s.code = { n: null, s, isArrow: false, tags: false, own: [], mentioned: undefined };
  declare(s, "%this", VAR);
  for (const name of [...(isModule ? [] : AROUND), ...hoisted(list, s.isStrict ? null : [])]) declare(s, name, VAR);
  declareLexical([...early, ...list], s, false);
  const atOnce = early.map(it => statement(it, s)), made = list.map(unlabeled).filter(it => it.kind === K.FuncDecl).map(it => [setter({ kind: K.Ident, str: it.a.str }, s, false), closure(like(it.a, { isDeclared: true }), s, it.a.str)]);
  const whole = { ...program, kind: K.Block, isBare: true, list }, body = program.waits ? slowly(whole, s, []) : statement(whole, s), env = enter(s, [null, outer]);
  for (const [name, local] of own) {
    const found = resolve(local, s), read = plainReader(local, found, false);
    if (found.depth >= 0) reads.set(name, () => read(env));
  }
  const hoist = () => (made.forEach(([set, make]) => set(env, make(env))), atOnce.forEach(run => run(env)));
  const runWith = (exports, module) => {
    const given = [exports, outer.require, module, outer.__filename, outer.__dirname];
    env.splice(1, 7, exports, ...given, $$argumentsFor(given));
    hoist();
    body(env);
  };
  if (!isModule) return { isModule, run: runWith };
  hoist();
  return { isModule, needs, wanted, stars, spaces, reads, waits: program.waits, run: program.waits ? () => settling({ s, tags: false, body, begin: () => env, given: 0 }, null, undefined, []) : () => void body(env) };
}

/** For what has been written in a file, and could not be compiled: see compiler/handed-over.ts */
export function evaluatePart(place, outer, on, target, text, how, name, texts, places) {
  if (!parts.has(place)) parts.set(place, partFrom(outer, text, how, name, texts, places));
  return parts.get(place)(outer, on, target);
}

export function functionFrom(prefix, args, realm = null) {
  const parts = args.map(it => `${it}`), body = parts.pop() ?? "", head = "(" + prefix + " anonymous(" + parts.join(",") + "\n", text = head + ") {\n" + body + "\n})";
  realm?.mustTakeTexts();
  return closure(like(nodeOf($$treeOfFunction(text, head.length), text).list[0].a, { isDeclared: true }), topOf(realm), "anonymous")([null]);
}

/** `around`: objects that are asked for names first */
export function functionWith(names, body, around, realm) {
  const head = "(function (" + names.join(", "), text = head + ") {\n" + body + "\n})";
  let s = topOf(realm), env = [null], tree;
  for (const it of around) (s = scopeIn(s, WITH)), (env = [env, it]);
  try {
    tree = $$treeOfFunction(text, head.length);
  } catch {
    try {
      $$treeOf(names[0] ?? body, false, false, false, false);
    } catch (e) {
      $$check(/^(Unexpected (token|end|EOF)|Cannot declare|Invalid character|Return)/.test(e.message));
      if (!e.message.startsWith("Return")) throw e;
    }
    throw new Error("Failed to compile function");
  }
  $$check(names.length > 0 || !/new\s*\.\s*target/.test(body));
  return closure(nodeOf(tree, text).list[0].a, s, "")(env);
}

export function evaluateFunction(...args) {
  return functionFrom("function", args);
}

for (const [kind, prefix] of [["Function", "function"], ["AsyncFunction", "async function"], ["GeneratorFunction", "function*"], ["AsyncGeneratorFunction", "async function*"]]) $$takesTexts(kind, (...args) => functionFrom(prefix, args));
$$furnish(root, "eval", evaluate);
