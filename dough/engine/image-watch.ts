"use dough";
"use on demand";
// What code goes by, and what it changes, of all that was there before. See image-ahead.ts.
import { EMPTY, isInt32, originOfClass } from "dough";
import { ProxyObject } from "./builtins/proxy.ts";
import { JSWeakMap, JSWeakSet } from "./builtins/weak.ts";
import { registersRead } from "./foresee-forms.ts";
import { ahead, Answered, BoundFunction, Closure, Collection, CollectionIterator, Deferred, deletes, ErrorObject, keyInMessage } from "./index.ts";
import { goodForAll, ignored, isForAll, leaveOut, patient, permitted } from "./index.ts";
import { GlobalObject, goesBy, imaging, Import, isOld, isOrdinary, JSArray, JSObject, JSSymbol, Namespace, NativeFunction } from "./index.ts";
import { framePositions, frames, framesMaking, isEnumerable, Iter, Making, opAt, P, vm } from "./index.ts";
import { newArray, NOBODY, O, Op, PrimitiveObject, protoOfPrimitive, realm, refuse, RegExpObject, sameValue, Scope, stack, StringObject, toKey, UnknownNames } from "./index.ts";
import { canHide, copyHidden, hiddenFor, hiddenIn, symToStringTag, hides, hidesAny, keyToValue, mustNotScatter, pinAllIn, reveal, Unknown } from "./index.ts";
import { Change, factsOf, hasChanged, usesAll, isRunning, usesProperty, usesVariable, want } from "./index.ts";
import type { Code, JS, Key } from "./index.ts";

/** All that it has is in its properties, elements and entries. */
function isOpen(o: JSObject): boolean {
  if (isOrdinary(o) || o instanceof Closure || o instanceof NativeFunction || o instanceof BoundFunction || o instanceof JSArray || o instanceof Collection) return true;
  if (o instanceof RegExpObject || o instanceof StringObject || o instanceof PrimitiveObject || o instanceof GlobalObject || o === realm.objectProto) return true;
  return o instanceof ErrorObject ? (o.flags & O.Virtual) === 0 : originOfClass(o) === originOfClass(NOBODY);
}

function mustBeKnown(o: JSObject): void {
  if (o === ahead.now!.asker) refuse("it looks at its parent");
  if (ahead.tainted.has(o)) refuse("it looks into an error");
  if (o instanceof UnknownNames || (o instanceof JSArray && o.isUnknown)) refuse("it goes through the arguments or the environment");
}

function whole(o: JSObject): boolean {
  if (!isOpen(o) || hides(o)) refuse("it uses an old " + o.className());
  mustNotScatter(o);
  return usesAll(o);
}

function inherited(from: JSObject | null): void {
  for (let o = from; o !== null; o = o.shape.proto) {
    mustBeKnown(o);
    if (isOld(o) && !whole(o)) return;
  }
}

class Origin {
  constructor(
    readonly exports: JSObject,
    readonly isUpToDate: () => boolean,
  ) {}
}

/** Of modules of the host that have yet to be imported */
const origins = new Map<Fixed<JS>, Origin>();

export function comesFrom(vars: Fixed<JS>, exports: JSObject, isUpToDate: Own<() => boolean>): void {
  origins.set(vars, new Origin(exports, isUpToDate));
}

export function usesImport(i: Import): void {
  "use gate";
  const origin = origins.get(i.vars), value = i.vars[i.index];
  if (origin === undefined) return isOld(i) ? usesVariable(i.vars, i.index, false) : undefined;
  if (i.name !== "default") reads(origin.exports, toKey(i.name));
  goesBy("an import", () => !origin.isUpToDate() || sameValue(i.vars[i.index], value));
}

function usesNamespace(n: Namespace, key: Key | null): void {
  if (n.isDeferred()) refuse("it uses a deferred module");
  const origin = origins.get(n.exports.get("default")?.vars ?? n.slots), isMarked = n.isMarked;
  if ((key === null || key === "__esModule") && !ahead.required.has(n)) goesBy("a module", () => n.isMarked === isMarked);
  if (key === null || !n.exports.has(key)) inherited(n.shape.proto);
  if (key === null) for (const each of [...n.exports.keys()]) n.peek(each);
  if (key === null) for (const i of n.exports.values()) usesImport(i);
  if (key === null) return origin === undefined ? undefined : shallow(origin.exports);
  n.peek(key);
  const i = n.exports.get(key);
  if (i !== undefined) usesImport(i);
  else if (origin !== undefined) reads(origin.exports, key);
}

class Marking extends Change {
  private was: boolean;

  constructor(private readonly n: Namespace) {
    super();
    this.was = n.isMarked;
  }

  redo(): void {
    this.was = this.n.isMarked;
    this.n.isMarked = true;
  }

  undo(): void {
    this.n.isMarked = this.was;
  }
}

/** To who has called `require` */
export function handsOver(n: Namespace): void {
  ahead.required.add(n);
  usesNamespace(n, "__esModule");
  usesNamespace(n, "module.exports");
  if (!n.exports.has("__esModule")) hasChanged(new Marking(n));
}

/** Its properties and those that it inherits, but not what they hold */
export function shallow(v: JS): void {
  if (!(v instanceof JSObject)) return inherited(protoOfPrimitive(v));
  if (v instanceof Namespace) return usesNamespace(v, null);
  inherited(v);
  const maker = v.shape.proto?.shape.find("constructor") ?? -1;
  const made = maker < 0 ? null : v.shape.proto!.slot(maker);
  if (made instanceof JSObject) inherited(made);
}

function deep(v: JS): void {
  const seen = new Set<JS>(), todo: JS[] = [v];
  while (todo.length > 0) {
    const each = todo.pop();
    if (seen.has(each)) continue;
    if (seen.add(each).size > 50000) refuse("it goes through too much");
    shallow(each);
    if (each instanceof ProxyObject) todo.push(each.target);
    if (each instanceof Namespace) for (const i of each.exports.values()) todo.push(i.vars[i.index]);
    if (each instanceof JSObject && (each.flags & O.Callable) === 0) for (const inner of factsOf(each, false).slice(2)) todo.push(inner);
  }
}

const HARMLESS_IN_ERRORS = ["code", "name", "constructor", "errno"];
const MADE_LATE = ["length", "name", "prototype"];

export function reads(v: JS, key: Key): void {
  "use gate";
  if (!(v instanceof JSObject)) return inherited(protoOfPrimitive(v));
  if (v instanceof Namespace) return usesNamespace(v, key);
  if ((key === "caller" || key === "arguments") && isRunning(v)) refuse("it asks for the caller");
  if (ahead.tainted.has(v) && HARMLESS_IN_ERRORS.some(name => name === key)) return inherited(v.shape.proto);
  if (ahead.tainted.has(v) && key instanceof JSSymbol && key.isPrivate) {
    const slot = v.shape.find(key), own = slot < 0 ? undefined : v.slot(slot);
    if (own instanceof JSObject && isOrdinary(own) && !isOld(own)) return void ahead.tainted.add(own);
    if (slot < 0) return;
  }
  if (ahead.tainted.has(v) && v instanceof JSArray && typeof key === "number" && key < v.elems.length && v.elems[key] !== EMPTY) return;
  if (v instanceof UnknownNames) {
    if (v.isJustStored(key)) return inherited(v.shape.proto);
    const value = v.laterValue(key) === null ? v.getOwn(key).value : null, proto = v.shape.proto;
    goesBy("a variable of the environment", () => v.shape.proto === proto && (value === null || v.getOwn(key).value === value));
    return inherited(proto);
  }
  if (!(v instanceof JSArray) || key === "length" || typeof key === "number") mustBeKnown(v);
  if (!isOld(v)) return inherited(v.shape.proto);
  if ((v.flags & O.Lazy) !== 0 && MADE_LATE.some(name => name === key)) v.getOwn(key);
  if (v instanceof JSArray && (key === "length" || typeof key === "number")) return inherited(v);
  if ((v.flags & (O.Exotic | O.Virtual)) !== 0 && !isOpen(v)) refuse("it uses an old " + v.className());
  const slot = v.shape.find(key), own = slot < 0 ? undefined : v.slot(slot);
  if (own instanceof Deferred) return readsDeferred(v as GlobalObject, key, own);
  usesProperty(v, key, false);
  if (slot < 0) inherited(v.shape.proto);
}

function readsDeferred(o: GlobalObject, key: Key, own: Deferred): void {
  if (own instanceof Answered) refuse("it asks the host");
  if (own.find !== null) goesBy("the property " + keyInMessage(key), () => o.peekOwn(key).value === own || o.peekOwn(key).value === own.find!());
  else if (own.ready === null) want((o === realm.global ? "global " : o.peekOwn(symToStringTag).value === "Bun" ? "Bun " : "process ") + keyInMessage(key));
}

function writes(v: JS, key: Key, value: JS): void {
  if (!(v instanceof JSObject)) return inherited(protoOfPrimitive(v));
  if (v instanceof UnknownNames && !(value instanceof JSObject)) return;
  if (!ahead.tainted.has(v) || v instanceof JSArray) mustBeKnown(v);
  if (!isOrdinary(v) && (v.flags & O.Callable) === 0 && value instanceof JSObject && (key === "length" || !(v instanceof JSArray))) shallow(value);
  if (!isOld(v)) return inherited(v.shape.proto);
  if (v instanceof JSArray || !isOpen(v)) return inherited(v);
  if ((v.flags & O.Lazy) !== 0) v.getOwn("prototype");
  usesProperty(v, key, true);
  if (v.shape.find(key) < 0) inherited(v.shape.proto);
}

function accesses(v: JS, key: JS, value: JS | Empty): void {
  if (key instanceof JSObject) {
    deep(key);
    shallow(v);
  } else if (value === EMPTY) {
    reads(v, toKey(key));
  } else {
    writes(v, toKey(key), value);
  }
}

function usesGlobal(key: Key, value: JS | Empty): void {
  usesProperty(realm.lexicals, key, value !== EMPTY);
  if (realm.lexicals.shape.find(key) >= 0) return;
  if (value === EMPTY) reads(realm.global, key);
  else writes(realm.global, key, value);
}

function usesScope(scope: Scope, hops: int, i: int, isSet: boolean): void {
  let s = scope;
  for (let left = hops; left > 0; left--) s = s.parent!;
  if (isOld(s)) usesVariable(s.vars, i, isSet);
}

function calls(f: JS, newTarget: JS): void {
  if (f instanceof JSObject && isOld(f) && !(f instanceof Closure || f instanceof NativeFunction || f instanceof BoundFunction)) refuse("it calls an old " + f.className());
  if (!(newTarget instanceof JSObject)) return;
  reads(newTarget, "prototype");
  const slot = newTarget.shape.find("prototype"), proto = slot < 0 ? null : newTarget.slot(slot);
  if (proto instanceof JSObject) inherited(proto);
}

const enum Way {
  Deep,
  None,
  Shallow,
  Refused,
  Test,
  Get,
  Call,
}

const ways = new Uint8Array(256);

function say(way: Way, all: Op[], from: Op = Op.Profile, to: Op = Op.Mov): void {
  for (const op of all) ways[op] = way;
  for (let op: int = from; op <= to; op++) ways[op & 255] = way;
}

say(Way.None, [Op.Mov, Op.CheckTDZ, Op.SaveScope, Op.RestoreScope, Op.TypeOf, Op.JTypeOf, Op.JNotTypeOf, Op.Return, Op.Throw, Op.Changes, Op.NewArray, Op.LiteralArray, Op.Here]);
say(Way.None, [Op.ArrayPush, Op.SetHome, Op.SetFields, Op.InitFields, Op.BindThis, Op.DerivedResult, Op.RequireObject, Op.Tail, Op.Suppress, Op.Awaits, Op.Delegates]);
say(Way.None, [Op.StrictEq, Op.StrictNe, Op.StrictEqI, Op.StrictNeI, Op.JStrictEq, Op.JStrictNe, Op.JStrictEqI, Op.JStrictNeI, Op.JStrictEqK, Op.JStrictNeK, Op.Pick]);
say(Way.Test, [Op.Not, Op.RequireCoercible], Op.JTrue, Op.JNeNull);
say(Way.Shallow, [Op.ToObject, Op.ArraySpread, Op.CopyProps, Op.SetProtoOf, Op.SetName, Op.Inner, Op.GetMethod, Op.DisposeMethod, Op.SliceArguments], Op.RestArray, Op.JNotCount);
say(Way.Shallow, [Op.ArgumentCount, Op.ArgumentAt, Op.YieldResult, Op.StepInner], Op.ForIn, Op.IterSetDone);
say(Way.None, [Op.LiteralIter, Op.Yield]);
say(Way.Get, [Op.GetProp, Op.GetLength, Op.GetElem, Op.GetKeyed]);
say(Way.Call, [Op.Call, Op.CallMethod, Op.CallTwin, Op.New, Op.SuperCall, Op.SetScoped0, Op.SetScoped, Op.SetScopedWide, Op.SetGlobal, Op.SuperBase]);
say(Way.Call, [Op.GetPrivate, Op.SetPrivate, Op.AddPrivate, Op.PrivateIn, Op.InstanceOf, Op.JInstanceOf, Op.JNotInstanceOf]);
say(Way.Shallow, [Op.CallSpread, Op.NewSpread, Op.CallApply, Op.CallForward, Op.ForwardRest, Op.GetSuper]);
const SEE_NO_VALUES = [Op.ForIn, Op.ForInNext, Op.SetProtoOf, Op.NewClass, Op.ToObject, Op.SetName, Op.InitGlobalLexical, Op.SetVar];
say(Way.Refused, [Op.PushWith, Op.InitGlobalLexical, Op.CallEval, Op.ImportCall, Op.Debugger, Op.Await, Op.Wait], Op.Resolve, Op.SetVar);

function byOperands(code: Code, op: Op, pc: u32, base: u32): void {
  const way = ways[op];
  if (way === Way.Refused) refuse("an instruction in " + code.name);
  for (const r of registersRead(code, pc)) {
    const v = stack[base + r];
    if (way === Way.Shallow) shallow(v);
    else if (!(v instanceof JSObject)) continue;
    else if (way === Way.Deep) deep(v);
    else if (v !== ahead.now!.asker) continue;
    else if (way === Way.Test) ahead.now!.needsAsker = true;
    else if (op >= Op.TypeOf && op <= Op.JNotTypeOf) refuse("it looks at its parent");
  }
}

function noteCaught(code: Code, pc: u32, base: u32): void {
  for (let h = 0; h < code.handlers.length; h += 4) {
    const v = code.handlers[h + 2] === pc ? stack[base + (code.handlers[h + 3] & 0xffff)] : undefined;
    if (v instanceof JSObject && !isOld(v)) ahead.tainted.add(v);
  }
}

function noteWalk(v: JS): void {
  const it = v instanceof Iter ? v.iterator : v;
  if (it instanceof CollectionIterator && isOld(it.over)) ahead.walks.push(it);
}

/** Before the instruction. */
export function noteUse(code: Code, op: Op, pc: u32, base: u32, scope: Scope): void {
  const ops = code.ops, a = ops[pc + 1], b = ops[pc + 2], c = ops[pc + 3], d = ops[pc + 4];
  noteCaught(code, pc, base);
  if (op === Op.Yield || op === Op.YieldResult) for (let r = 0; r < code.registers; r++) noteWalk(stack[base + r]);
  switch (op) {
    case Op.GetProp:
    case Op.GetLength:
      return reads(stack[base + b], code.caches[c].key);
    case Op.SetProp:
    case Op.InitProp:
    case Op.DefineProp:
      return writes(stack[base + a], code.caches[b].key, stack[base + c]);
    case Op.GetElem:
      return accesses(stack[base + b], stack[base + c], EMPTY);
    case Op.In:
      return accesses(stack[base + c], stack[base + b], EMPTY);
    case Op.GetKeyed:
    case Op.GetPrivate:
    case Op.PrivateIn:
    case Op.GetSuper:
      return accesses(stack[base + b], stack[base + d], EMPTY);
    case Op.SetElem:
    case Op.InitElem:
    case Op.DefineMethod:
      return accesses(stack[base + a], stack[base + b], stack[base + c]);
    case Op.SetKeyed:
    case Op.InitKeyed:
    case Op.SetPrivate:
    case Op.AddPrivate:
      return accesses(stack[base + a], stack[base + d], stack[base + c]);
    case Op.Delete:
      return accesses(stack[base + b], stack[base + c], undefined);
    case Op.SuperHome:
    case Op.GetSuperProp:
      return inherited((stack[base + b] as Closure).home);
    case Op.SuperBase:
      return reads(stack[base + b], "prototype");
    case Op.NewClass:
      if (c !== 0xffff) shallow(stack[base + c]);
      shallow(stack[base + a + 1]);
      return d === 0 ? undefined : reads(stack[base + b], "prototype");
    case Op.InstanceOf:
    case Op.JInstanceOf:
    case Op.JNotInstanceOf: {
      const v = stack[base + (op === Op.InstanceOf ? b : a)];
      if (v instanceof JSObject) inherited(ahead.tainted.has(v) ? v.shape.proto : v);
      return shallow(stack[base + (op === Op.InstanceOf ? c : b)]);
    }
    case Op.GetScoped0:
    case Op.GetScoped1:
      return usesScope(scope, op - Op.GetScoped0, b, false);
    case Op.GetScoped:
      return usesScope(scope, b, c, false);
    case Op.GetScopedWide:
    case Op.SetScopedWide:
      return usesScope(scope, b, c + d * 65536, op === Op.SetScopedWide);
    case Op.SetScoped0:
      return usesScope(scope, 0, a, true);
    case Op.SetScoped:
      return usesScope(scope, a, b, true);
    case Op.GetGlobal:
    case Op.HasGlobal:
      return usesGlobal(code.caches[b].key, EMPTY);
    case Op.SetGlobal:
      return usesGlobal(code.caches[a].key, stack[base + b]);
    case Op.GetImport:
      return usesImport(code.imports[b]);
    case Op.DerefImport:
      return usesImport(stack[base + a] as Import);
    case Op.Call:
    case Op.CallMethod:
    case Op.CallTwin:
      return calls(stack[base + b], undefined);
    case Op.New:
      return calls(stack[base + b], stack[base + b]);
    case Op.SuperCall:
      return calls(stack[base + b], stack[base + c]);
    case Op.NewSpread:
    case Op.CallSpread:
      shallow(stack[base + d]);
      return calls(stack[base + b], op === Op.NewSpread ? stack[base + c] : undefined);
    case Op.CallApply:
    case Op.CallForward:
    case Op.ForwardRest:
      shallow(stack[base + (op === Op.CallApply ? d + 1 : ops[pc + 5])]);
      calls(stack[base + b], undefined);
      return calls(stack[base + c], undefined);
    default:
      byOperands(code, op, pc, base);
  }
}

// ── native functions ──

const SHALLOW = new Set<string>(
  ("defineProperty keys getOwnPropertyNames getOwnPropertySymbols getOwnPropertyDescriptor getOwnPropertyDescriptors getPrototypeOf setPrototypeOf freeze seal " +
    "preventExtensions isFrozen isSealed isExtensible assign entries values hasOwn is hasOwnProperty propertyIsEnumerable isPrototypeOf isArray from of push pop shift " +
    "unshift slice splice indexOf lastIndexOf includes reverse at fill concat map forEach filter reduce reduceRight some every find findIndex findLast findLastIndex " +
    "get set has add delete clear ownKeys next Set WeakSet Array Object Proxy Promise then catch resolve __defineGetter__ __defineSetter__ __lookupGetter__ " +
    "__lookupSetter__ valueOf [Symbol.iterator] [Symbol.hasInstance]").split(" "),
);
const PASS_ON = ["call", "bind", "Boolean"];
/** The argument with that number is only stored. */
const STORE = new Map<string, int>([["push", 0], ["unshift", 0], ["of", 0], ["add", 0], ["has", 0], ["is", 0], ["reduce", 1]]);
const DRESS_ERRORS = ["defineProperty", "defineProperties", "captureStackTrace", "setPrototypeOf", "assign"];
const REFUSED = ["eval", "random", "compile", "register", "get caller", "get arguments", "toLocaleString", "toLocaleDateString", "toLocaleTimeString", "getTimezoneOffset"];
const REFUSED_WITH_ALL_THEY_HAVE = ["Date", "Atomics", "WeakRef", "Temporal", "ShadowRealm"] as Atom[];
const refused = new Set<JS>();

function refuseAllIn(v: JS, depth: int): void {
  refused.add(v);
  if (v instanceof JSObject && depth > 0) for (const each of factsOf(v, false).slice(2)) if (each instanceof JSObject) refuseAllIn(each, depth - 1);
}

/** They go by what they are given, and change nothing else. */
export function permitAllIn(v: JS, depth: int, but: string[]): void {
  if (v instanceof NativeFunction && !v.isOfLanguage && !but.includes(v.name)) permitted.set(v, false);
  if (v instanceof JSObject && depth > 0) for (const each of factsOf(v, false).slice(2)) permitAllIn(each, depth - 1, but);
}

export function beginToWatch(): void {
  for (const name of REFUSED_WITH_ALL_THEY_HAVE) {
    const slot = realm.global.shape.find(name);
    if (slot >= 0 && !refused.has(realm.global.slot(slot))) refuseAllIn(realm.global.slot(slot), 2);
  }
  for (const o of [realm.objectProto, realm.functionProto, realm.arrayProto, realm.arrayConstructor]) inherited(o);
  for (const shape of realm.iteratorShapes) inherited(shape.proto);
}

function isWeakAboutNew(self: JS, args: JS[]): boolean {
  const key = args.at(0);
  return (self instanceof JSWeakMap || self instanceof JSWeakSet) && key instanceof JSObject && (ahead.now === null || !isOld(key));
}

function isShallow(f: NativeFunction, self: JS, args: JS[]): boolean {
  if (f.name.startsWith("get ") || f.name.startsWith("set ") || (f.name === "create" && args.length === 1)) return true;
  if (!SHALLOW.has(f.name) || !f.isOfLanguage) return false;
  const target = self === realm.objectConstructor ? args.at(0) : self, converts = f.name === "assign" || f.name === "defineProperty";
  return !(target instanceof JSObject) || (isOpen(target) ? !(converts && target instanceof JSArray) : !converts && f.name !== "set" && f.name !== "from");
}

const BLIND = new Set<string>(
  ("keys getOwnPropertyNames getOwnPropertySymbols hasOwn hasOwnProperty propertyIsEnumerable isPrototypeOf freeze seal preventExtensions isFrozen isSealed isExtensible " +
    "getPrototypeOf setPrototypeOf isArray ownKeys is call bind Boolean Object captureStackTrace").split(" "),
);

export function mustNotHide(v: JS): void {
  mustNotScatter(v);
  for (let o = v instanceof JSObject ? v : null; o !== null; o = o instanceof ProxyObject ? o.target : o.shape.proto) {
    if (hides(o) && !pinAllIn(o)) refuse("it shows what is not known");
    if (o instanceof ProxyObject) mustNotHide(o.handler);
  }
}

function hold(v: JS): void {
  for (let o = v instanceof JSObject ? v : null; o !== null && !ahead.held.has(o); o = o.shape.proto) ahead.held.add(o);
}

export function mustHideNothing(v: JS, holds = false): void {
  const seen = new Set<JS>(), todo: JS[] = [v];
  while (todo.length > 0) {
    const each = todo.pop();
    if (!(each instanceof JSObject) || seen.has(each)) continue;
    if (seen.add(each).size > 20000) refuse("it goes through too much");
    mustNotHide(each);
    if (holds) hold(each);
    if (each instanceof ProxyObject) todo.push(each.target);
    if (each instanceof Namespace) for (const i of each.exports.values()) todo.push(i.vars[i.index]);
    if ((each.flags & O.Callable) === 0) for (const inner of factsOf(each, false).slice(2)) todo.push(inner);
  }
}

function overwrites(o: JS, key: JS, defines: boolean, isUnderWay = false): void {
  if (key instanceof JSObject) mustHideNothing(key);
  if (key instanceof JSObject || (o instanceof JSObject && !isOpen(o))) mustNotHide(o);
  else if (!(key instanceof Unknown) && !isUnderWay) reveal(o, toKey(key), defines);
}

/** Properties have samples, which nothing may get to see. */
export function keepHidden(code: Code, op: Op, pc: u32, base: u32, isUnderWay: boolean): void {
  const ops = code.ops, a = stack[base + ops[pc + 1]], way = ways[op];
  if (op === Op.SetProp || op === Op.InitProp || op === Op.DefineProp) return overwrites(a, keyToValue(code.caches[ops[pc + 2]].key), op !== Op.SetProp, isUnderWay);
  if (op === Op.SetElem || op === Op.InitElem || op === Op.DefineMethod) return overwrites(a, stack[base + ops[pc + 2]], op !== Op.SetElem, isUnderWay);
  if (op === Op.SetKeyed || op === Op.InitKeyed) return overwrites(a, stack[base + ops[pc + 4]], op === Op.InitKeyed, isUnderWay);
  if (op === Op.Delete) return overwrites(stack[base + ops[pc + 2]], stack[base + ops[pc + 3]], true, isUnderWay);
  if (op === Op.In && ![stack[base + ops[pc + 2]], stack[base + ops[pc + 3]]].some((v, i) => v instanceof JSObject && (i === 0 || hasProxy(v)))) return;
  if (op === Op.CopyProps) return copyHidden(a as JSObject, stack[base + ops[pc + 2]], registersRead(code, pc).slice(2).map<JS>(r => stack[base + r]), true);
  if (op === Op.Throw) return mustHideNothing(a);
  if (op === Op.SuperHome || op === Op.GetSuperProp) return mustNotHide((stack[base + ops[pc + 2]] as Closure).home);
  if (SEE_NO_VALUES.includes(op)) return registersRead(code, pc).forEach(r => mustNotScatter(stack[base + r]));
  if (way === Way.None || way === Way.Test || way === Way.Call) return;
  for (const r of registersRead(code, pc)) {
    const there = stack[base + r], v = there instanceof Iter ? there.iterator : there;
    if (way !== Way.Get) way === Way.Shallow ? mustNotHide(v) : mustHideNothing(v);
    else if (r !== ops[pc + 2]) mustHideNothing(v);
    else if (v instanceof JSObject && (hasProxy(v) || registersRead(code, pc).some(other => other !== r && stack[base + other] instanceof JSObject))) mustNotHide(v);
  }
}

function hasProxy(v: JSObject): boolean {
  for (let o: JSObject | null = v; o !== null; o = o.shape.proto) if (o instanceof ProxyObject) return true;
  return false;
}

function defines(o: JS, key: JS, how: JS): void {
  const value = how instanceof JSObject ? hiddenIn(how, "value") : undefined;
  mustNotScatter(o);
  if (value === undefined) mustNotHide(how);
  overwrites(o, key, true);
  const isPlain = isOrdinary(how) && how.shape.proto === realm.objectProto && !how.has("get") && !how.has("set");
  if (value !== undefined && !(isPlain && canHide(o, key, value.u, true))) refuse("it defines what is not known");
  for (const flag of ["writable", "enumerable", "configurable"] as Atom[]) if (how instanceof JSObject && hiddenIn(how, flag) !== undefined) refuse("it defines what is not known");
}

function hasOnlyValues(v: JS): boolean {
  return isOrdinary(v) && v.ownKeys().every(key => (v.getOwn(key).flags & P.Accessor) === 0);
}

function definesAll(o: JS, all: JSObject): void {
  mustNotHide(all);
  for (const key of all.ownKeys()) if (isEnumerable(all, key)) defines(o, keyToValue(key), all.getOwn(key).value as JS);
}

let objectToString: JS = undefined;

export function noteObjectToString(): void {
  objectToString = realm.objectProto.getProp("toString");
}

function onlyAsksForTag(f: NativeFunction, self: JS): boolean {
  return f === objectToString && !(self instanceof JSObject && hasProxy(self));
}

/** What `apply` or `construct` passes on */
function listFor(f: NativeFunction, args: JS[]): JS {
  return args.at(f === realm.apply || f.name === "construct" ? 1 : 2);
}

function keepHiddenFrom(f: NativeFunction, self: JS, args: JS[]): void {
  const isBlind = f.isOfLanguage && (BLIND.has(f.name) || (f.name === "create" && args.length === 1)) && ![self, ...args].some(v => v instanceof ProxyObject);
  if (isBlind) return PASS_ON.includes(f.name) ? undefined : [self, ...args].forEach(mustNotScatter);
  if (permitted.get(f) === true || isWeakAboutNew(self, args)) return;
  if (onlyAsksForTag(f, self) && hiddenFor(self, symToStringTag) === EMPTY) return;
  if (f.isOfLanguage && (f.name === "apply" || f.name === "construct")) return mustNotHide(listFor(f, args));
  const first = args.at(0);
  if (f.isOfLanguage && f.name === "defineProperty") return defines(first, args.at(1), args.at(2));
  if (f.isOfLanguage && f.name === "defineProperties" && hasOnlyValues(args.at(1))) return definesAll(first, args[1] as JSObject);
  if (f.isOfLanguage && f.name === "assign" && first instanceof JSObject) return args.slice(1).forEach(from => (mustBePlain(first, from), copyHidden(first, from, [], false)));
  if (f.name === "__defineGetter__" || f.name === "__defineSetter__") return mustNotScatter(self), overwrites(self, first, true);
  const isEnough = isShallow(f, self, args), stored = storedFrom(f, self);
  for (const [i, v] of [selfOf(f, self), ...args].entries()) if (i <= stored) isEnough ? mustNotHide(v) : mustHideNothing(v);
}

function selfOf(f: NativeFunction, self: JS): JS {
  return !f.isOfLanguage && ignored.has(self) ? undefined : self;
}

function mustBePlain(to: JSObject, from: JS): void {
  if (!isOrdinary(from)) mustNotHide(from);
  if (!isOpen(to)) mustNotHide(to);
  if (!isOpen(to) || to instanceof JSArray) mustHideNothing(from);
}

function storedFrom(f: NativeFunction, self: JS): int {
  return self instanceof JSArray || self instanceof Collection ? (STORE.get(f.name) ?? (f.name === "set" || f.name === "get" ? 0 : 9999)) : 9999;
}

// ── native code that is under way while a script runs ──

class Active {
  constructor(
    readonly f: NativeFunction,
    readonly self: JS,
    readonly args: Gc<JS[]>,
    readonly depth: int,
    /** There is no telling what it holds on to, and will look into. */
    readonly looksFar: boolean,
    readonly isWithinOneThatDoes: boolean,
  ) {}
}

const active: Active[] = [];
let lowest = 0;
const PATIENT = [...PASS_ON, "apply", "construct", "captureStackTrace", "eval"];
const ONLY_KEEP_RESULTS = "map forEach filter reduce reduceRight some every find findIndex findLast findLastIndex".split(" ");
const LINK = [Op.SetProp, Op.InitProp, Op.SetElem, Op.InitElem, Op.SetKeyed, Op.InitKeyed, Op.SetSuper, Op.SetProtoOf, Op.SetGlobal, Op.SetResolved, Op.SetVar];

function isPatient(f: NativeFunction): boolean {
  return f.isOfLanguage ? PATIENT.includes(f.name) : permitted.get(f) === true || patient.has(f);
}

export function isBeingLookedAt(): boolean {
  const last = active.at(-1);
  return last !== undefined && (last.looksFar || last.isWithinOneThatDoes);
}

/** They go on when all is known. */
export function forgetCallers(depth: int): void {
  active.length = 0;
  ahead.held.clear();
  lowest = depth;
}

function mayBeSeen(v: JS): void {
  if (!(v instanceof JSObject)) return;
  if (hidesAny()) mustHideNothing(v);
  if (ahead.now !== null) deep(v);
}

export function noteLinks(code: Code, op: Op, pc: u32, base: u32): void {
  if (op === Op.GetAsyncIter) hold(stack[base + code.ops[pc + 2]]);
  if (!LINK.includes(op) || !isBeingLookedAt()) return;
  const all = registersRead(code, pc);
  for (const r of all.length === 1 ? all : all.slice(1)) mayBeSeen(stack[base + r]);
}

function isOnlyKept(by: Active, depth: int): boolean {
  return isPatient(by.f) || (!by.looksFar && ONLY_KEEP_RESULTS.includes(by.f.name) && by.args.at(0) === frames[depth]);
}

/** Native code has put it up for traces. */
export function isForShow(depth: int): boolean {
  return depth > lowest && (frames[depth]!.isStandIn || framesMaking[depth] === Making.Asks);
}

/** From the function at that depth, which native code has called */
export function goesBack(result: JS, isThrown: boolean, depth: int, bases: Uint32Array): void {
  let from = depth - 1;
  while (isForShow(from)) from--;
  const callers = active.filter(each => each.depth >= from && each.depth < depth), code = from > lowest ? frames[from]!.code : null;
  const pc = framePositions[from], way = code === null ? Way.Call : ways[opAt(code, pc)];
  const isSeen = from < depth - 1 || (callers.length > 0 ? !callers.every(each => isOnlyKept(each, depth)) : way !== Way.Get && way !== Way.Call);
  if (isSeen && !isThrown && result instanceof JSObject) {
    hold(result);
    if (ahead.now !== null) callers.some(each => each.looksFar) ? deep(result) : shallow(result);
  }
  if (!hidesAny()) return;
  mustHideNothing(result);
  for (const each of callers) if (!each.looksFar && !isPatient(each.f)) keepHiddenFrom(each.f, each.self, each.args);
  if (callers.length === 0 && code !== null) keepHidden(code, opAt(code, pc), pc, bases[from], true);
}

const HOLD = "values keys entries [Symbol.iterator] map filter take drop flatMap from concat zip zipKeyed fromAsync matchAll [Symbol.matchAll]".split(" ");

function noteWhatItHolds(f: NativeFunction, self: JS, args: JS[]): void {
  const [target, proto] = f.name === "setPrototypeOf" ? [args.at(0), args.at(1)] : [self, args.at(0)];
  if (!f.isOfLanguage && !permitted.has(f) && !patient.has(f)) for (const v of [selfOf(f, self), ...args]) mustHideNothing(v, true);
  else if (HOLD.includes(f.name) && !(self instanceof JSArray) && self !== realm.objectConstructor) [self, ...args].forEach(hold);
  else if ((f.name === "setPrototypeOf" || f.name === "set __proto__") && ahead.held.has(target)) mustNotHide(proto), hold(proto);
}

export function watchNative(f: NativeFunction, self: JS, args: Gc<JS[]>, newTarget: JS, run: () => JS): JS {
  if (ahead.isTrusted) return run();
  if (isBeingLookedAt()) args.forEach(mayBeSeen);
  beforeNative(f, self, args, newTarget);
  noteWhatItHolds(f, self, args);
  const before = active.push(new Active(f, self, args, vm.depth, !isPatient(f) && !isShallow(f, self, args), isBeingLookedAt())) - 1;
  try {
    return afterNative(args.at(0), run());
  } finally {
    active.length = Math.min(active.length, before);
  }
}

function beforeNative(f: NativeFunction, self: JS, args: JS[], newTarget: JS): void {
  if (hidesAny()) keepHiddenFrom(f, self, args);
  if (isForAll && !f.isOfLanguage && permitted.get(f) !== false && !patient.has(f) && !goodForAll.has(f.name)) leaveOut("it calls " + f.name);
  if (ahead.now === null) return;
  if (ahead.refusal !== "") refuse("");
  const isOpaque = f.isOfLanguage ? false : (permitted.get(f) ?? (!imaging.isHostOnly && refuse("it calls " + f.name)));
  if (refused.has(f) || (f.isOfLanguage && REFUSED.includes(f.name))) refuse("it calls " + f.name);
  if (isOpaque) return;
  if (onlyAsksForTag(f, self) && self != null) return reads(self, symToStringTag);
  if (self === realm.regexpProto.getProp("constructor") && f.name !== "get [Symbol.species]" && realm.regexp.lastPattern === null) refuse("it asks for the last match");
  if (newTarget !== undefined) calls(f, newTarget);
  if (f.name === "getPrototypeOf" && args.at(0) instanceof ErrorObject && !isOld(args[0] as JSObject)) return;
  if (f.name === "captureStackTrace") captures(args.at(0));
  if (f.name === "bind") shallow(self);
  if (self instanceof Collection && isOld(self) && f.name === "delete") deletes(self, args.at(0));
  if (self instanceof Collection && isOld(self) && f.name === "clear") refuse("it deletes an entry");
  if (f.name === "apply" || f.name === "construct") shallow(listFor(f, args));
  if (PASS_ON.includes(f.name) || f.name === "apply" || f.name === "construct" || isWeakAboutNew(self, args)) return;
  const isEnough = isShallow(f, self, args), stored = storedFrom(f, self);
  const dresses = DRESS_ERRORS.includes(f.name) && args.at(0) instanceof JSObject && !(args[0] instanceof JSArray) && ahead.tainted.has(args[0] as JSObject);
  for (const [i, v] of [selfOf(f, self), ...args].entries()) {
    if (v === ahead.now!.asker || (i <= stored && !(dresses && i === 1))) isEnough ? shallow(v) : deep(v);
  }
}

function captures(o: JS): void {
  for (const key of ["stackTraceLimit", "prepareStackTrace"] as Atom[]) reads(realm.errorConstructor, key);
  if (!(o instanceof JSObject)) return;
  if (isOrdinary(o) && !isOld(o) && !ahead.tainted.has(o)) ahead.capturing.add(o);
  ahead.tainted.add(o);
}

export function restOfTainted(list: JS, args: JS[]): JS | Empty {
  const from = args.at(0);
  if (!(list instanceof JSArray) || !ahead.tainted.has(list) || list.shape !== realm.arrayShape || args.length !== 1 || !isInt32(from) || from < 0 || from > list.elems.length) return EMPTY;
  const rest = newArray(list.elems.slice(from));
  ahead.tainted.add(rest);
  return rest;
}

function afterNative(first: JS, result: JS): JS {
  if (ahead.capturing.delete(first) && first instanceof JSObject && typeof first.getOwn("stack").value !== "string") ahead.tainted.delete(first);
  if (ahead.now !== null) noteWalk(result);
  if (result instanceof ErrorObject && ahead.now !== null && !ahead.isTrusted && !isOld(result)) ahead.tainted.add(result);
  return result;
}
