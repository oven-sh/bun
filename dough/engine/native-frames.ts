"use dough";
// Native functions have no frames. Traces show them all the same.
import { atom, brief, texts3 } from "dough";
import { ProxyObject } from "./builtins/proxy.ts";
import { Accessor, Anonymous, asCache, BoundFunction, Builtin, Closure, Code, JSObject, Kind, NativeFunction } from "./index.ts";
import { isCallable, isConstructor, isPart, O, Op, opAt, P, quoteAt, realm, Role, Source, stack, TDZ, vm } from "./index.ts";
import { isMaker, nameOfTwinned, ofLanguage } from "./index.ts";
import type { JS, Key } from "./index.ts";

const enum Is {
  Known = 1,
  /** It is a script in Bun. */
  Script = 2,
  /** It leaves before it calls. */
  Passing = 4,
  Unseen = 8,
  /** It calls what comes first, */
  Calling = 16,
  /** or second. */
  AlsoCalling = 32,
  OfGenerators = 64,
  OfHelpers = 128,
}

/** A line says where they are found, and their names. */
const SCRIPTS = [
  "Array.prototype every forEach some filter flatMap reduce reduceRight map find findLast findIndex findLastIndex at ",
  "Array from fromAsync ",
  "TypedArray from ",
  "Object fromEntries groupBy ",
  "Promise try ",
  "Map.prototype forEach ",
  "Map groupBy ",
  "Set.prototype forEach ",
  "Reflect apply get has ",
  "Iterator.prototype some every find reduce map filter take drop flatMap chunks windows ",
  "Iterator from concat zip zipKeyed ",
  "DisposableStack.prototype adopt defer dispose use move ",
  "AsyncDisposableStack.prototype adopt defer use move ",
];
const PASSING = ["Function.prototype call apply ", "Reflect apply ", "Array.prototype flatMap ", "IteratorWrapper.prototype next return "];
const UNSEEN = ["Iterator.prototype forEach toArray "];
const CALLING = [
  "Array.prototype every forEach some filter flatMap reduce reduceRight map find findLast findIndex findLastIndex sort toSorted ",
  "Map.prototype forEach ",
  "Set.prototype forEach ",
  "Reflect construct ",
];
const ALSO_CALLING = ["Array from ", "TypedArray from ", "String.prototype replace replaceAll ", "Object groupBy ", "Map groupBy ", "JSON parse "];
const USUAL = "native:1:11";
export const WASM = "[wasm code]";

/** By place and name */
const codes = new Map<string, Map<string, Code>>();
asCache(() => codes.clear());

/** `place`: what a trace says in parentheses */
export function nativeFrame(name: string, place: string): Closure {
  let code = codes.get(place)?.get(name);
  if (code === undefined) {
    const source = new Source(place, "");
    source.isInternal = source.isNative = source.isPlace = true;
    code = new Code(name, Kind.Normal, source);
    code.isPlain = true;
    code.isClass = place === USUAL && name === "Promise";
    if ((codes.get(place)?.size ?? 1024) >= 1024) codes.set(place, new Map<string, Code>());
    if (codes.size > 64) codes.clear();
    codes.get(place)?.set(name, code);
  }
  const fn = new Closure(realm.functionShape, code, realm.globalScope);
  fn.isStandIn = true;
  return fn;
}

function isIn(f: NativeFunction, holder: JSObject | undefined): boolean {
  const slot = holder?.shape.find(atom(f.name)) ?? -1;
  return slot >= 0 && holder!.slot(slot) === f;
}

function isListed(f: NativeFunction, lines: string[]): boolean {
  return lines.some(line => line.includes(texts3(" ", f.name.slice(0, 64), " ")) && isIn(f, f.ownRealm().intrinsics.get(line.slice(0, line.indexOf(" ")))));
}

function findOut(f: NativeFunction): u8 {
  const { asyncFromSyncProto, generatorProto, intrinsics } = f.ownRealm(), ofGenerators = isIn(f, generatorProto);
  const isScript = intrinsics.get(f.name) === f ? f.name === "Promise" : f.name === "nextTick" || isListed(f, SCRIPTS) || ofGenerators;
  const calls = (isListed(f, CALLING) ? Is.Calling : 0) | (isListed(f, ALSO_CALLING) ? Is.AlsoCalling : 0) | (isListed(f, PASSING) ? Is.Passing : 0);
  const belongs = (ofGenerators ? Is.OfGenerators : 0) | (isIn(f, intrinsics.get("IteratorHelper.prototype")) ? Is.OfHelpers : 0);
  return (f.inTraces = Is.Known | calls | belongs | (isScript ? Is.Script : 0) | (isListed(f, UNSEEN) || isIn(f, asyncFromSyncProto) ? Is.Unseen : 0));
}

function is(f: NativeFunction, what: u8): boolean {
  return ((f.inTraces || findOut(f)) & what) !== 0;
}

/** Bun has a script for it. */
export function isUnnamed(f: JSObject): boolean {
  const slot = f instanceof NativeFunction && !f.isOfLanguage && f.name !== "" ? f.shape.find("name") : -1;
  return slot >= 0 && f.slot(slot) === "";
}

function mayBeCallback(code: Code): boolean {
  return !isPart(code.name) && !code.isClass && (code.nameByKey ?? code.name) !== "[Symbol.species]";
}

/** `inner`: what it has called. `isAsking`: the trace has been asked for by what was called. `hasPassed`: to what has no frame either. */
export function frameOfNative(f: JSObject, inner: Code | null, isAsking: boolean, hasPassed = false): Closure | null {
  if (f instanceof ProxyObject) return nativeFrame("", "unknown");
  if (!(f instanceof NativeFunction)) return f instanceof Builtin ? f.frame() : null;
  if (f === f.ownRealm().drivenNext || is(f, Is.Unseen)) return null;
  if (isAsking && (f.name.endsWith("StackTrace") || (f.name.endsWith("Error") && (f.flags & O.Constructor) !== 0))) return null;
  const hasLeft = isAsking || hasPassed || (inner !== null && (f.name !== "flatMap" || mayBeCallback(inner)));
  if (hasLeft && is(f, Is.Passing | Is.OfGenerators)) return null;
  if (is(f, Is.OfHelpers)) return inner?.source.isPlace === true ? null : nativeFrame(f.name, USUAL);
  if (f instanceof Anonymous) return nativeFrame(inner?.role === Role.Module ? "" : "anonymous", "unknown");
  if (isUnnamed(f)) return nativeFrame("", USUAL);
  return nativeFrame(f.name, is(f, Is.Script) ? USUAL : "unknown");
}

export function frameOfTwin(twin: Code, pc: u32, inner: Code | null): Closure | null {
  if (twin.name === "forEachOf" && !twin.starts.some(at => at < pc && opAt(twin, at) === Op.ReturnUndefined)) return null;
  if (twin.name === "spread" || twin.name === "each" || isMaker(twin) || (twin.name === "flatMap" && inner !== null && mayBeCallback(inner))) return null;
  return nativeFrame(nameOfTwinned(twin.name), twin.name === "sort" ? "unknown" : USUAL);
}

function register(base: int, i: u16): JS {
  return base + i < vm.top ? stack[base + i] : undefined;
}

function getterOf(from: JS, key: Key): NativeFunction | null {
  for (let o = from instanceof JSObject ? from : null; o !== null && !(o instanceof ProxyObject); o = o.shape.proto) {
    const slot = o.shape.find(key);
    if (slot < 0) continue;
    const getter = (o.shape.flagsAt(slot) & P.Accessor) === 0 ? undefined : (o.slot(slot) as Accessor).getter;
    return getter instanceof NativeFunction && getter.isOfLanguage ? getter : null;
  }
  return null;
}

const isCall = (f: JS): boolean => f instanceof NativeFunction && f === f.ownRealm().call;
const isApply = (f: JS): boolean => f instanceof NativeFunction && f === f.ownRealm().apply;
const isReflectApply = (f: JS): boolean => f instanceof NativeFunction && f === f.ownRealm().reflectApply;
const listsArguments = (op: Op): boolean => op === Op.Call || op === Op.CallMethod || op === Op.CallTwin;
const handedTo = (f: NativeFunction): int => (is(f, Is.Calling) ? 0 : is(f, Is.AlsoCalling) ? 1 : 0xffff);

/** Which of its arguments a trace asks for */
export function argumentCalledBy(f: NativeFunction): int {
  return isReflectApply(f) ? 0 : handedTo(f);
}

/** A call whose arguments are on the stack, seen through `call`. `self`: `TDZ` if there is none. */
class Made {
  constructor(
    private called: JS,
    private self: JS,
    private first: int,
    private count: int,
  ) {
    for (; isCall(this.called) && isCallable(this.self) && this.count > 0 && (!isCall(this.self) || isCallable(this.given(0))); this.count--) {
      [this.called, this.self] = [this.self, this.given(0)];
      this.first++;
    }
  }

  private given(i: int): JS {
    return i < this.count && this.first + i < vm.top ? stack[this.first + i] : undefined;
  }

  get native(): JSObject | null {
    const applies = isReflectApply(this.called) && isCallable(this.given(0)) && this.given(2) instanceof JSObject;
    return applies ? withoutFrame(this.given(0), TDZ) : withoutFrame(this.called, this.self);
  }

  /** What `native` has been handed to call, if that has no frame either */
  handed(f: JSObject, op: Op): JSObject | null {
    if (f instanceof ProxyObject) return f.passesOnTo(op === Op.New || op === Op.NewSpread || op === Op.SuperCall ? "construct" : "apply");
    const given = f instanceof NativeFunction && f === this.called ? this.given(handedTo(f)) : undefined;
    return isCallable(given) && (!isCalled(f, "construct") || isConstructor(given)) ? withoutFrame(given, TDZ) : null;
  }
}

/** The instruction refuses it by itself. */
const isRefused = (op: Op, called: JS): boolean => (op === Op.New || op === Op.NewSpread) && !(called instanceof NativeFunction) && !isConstructor(called);

function madeAt(code: Code, pc: u32, op: Op, base: int): Made {
  const hasThis = op === Op.CallMethod || op === Op.CallTwin || op === Op.CallSpread || op === Op.CallApply, at = op === Op.Call ? pc + 3 : pc + 4;
  const self = hasThis ? register(base, code.ops[pc + 3]) : TDZ;
  return new Made(register(base, code.ops[pc + 2]), self, base + code.ops[at], listsArguments(op) ? code.ops[at + 1] : 0);
}

/** A plait has left what it calls at `at`, then the receiver and the arguments. With `by`, what that has been handed. */
export function nativeNotedAt(code: Code, pc: u32, at: int, count: int, by: JSObject | null): JSObject | null {
  const op = opAt(code, pc);
  if (stack[at] instanceof Closure || isRefused(op, stack[at])) return null;
  const made = new Made(stack[at], op === Op.Call ? TDZ : stack[at + 1], at + 2, listsArguments(op) ? count : 0);
  return by === null ? made.native : made.handed(by, op);
}

/** What the interpreter is calling there, unless that has a frame */
function isCalling(op: Op): boolean {
  if (op === Op.CallMethod || op === Op.CallTwin || op === Op.CallSpread || op === Op.CallApply) return true;
  return op === Op.Call || op === Op.CallEval || op === Op.New || op === Op.NewSpread || op === Op.SuperCall;
}

export function nativeCalledAt(code: Code, pc: u32, base: int): JSObject | null {
  if (pc + 8 > code.ops.length) return null;
  const op = opAt(code, pc);
  if (op === Op.GetProp) return getterOf(register(base, code.ops[pc + 2]), code.caches[code.ops[pc + 3]].key);
  if (op === Op.DefineProp) return realm.defineProperty;
  if (!isCalling(op)) return null;
  const called = register(base, code.ops[pc + 2]);
  return called instanceof Closure || isRefused(op, called) ? null : madeAt(code, pc, op, base).native;
}

/** `place`: see `NativeFunction`. */
export function nativeOfCopy(code: Code, pc: u32, place: u16): JSObject | null {
  const op = pc < code.ops.length ? opAt(code, pc) : Op.Return;
  if (op === Op.DefineProp) return realm.defineProperty;
  return place !== 0 && (op === Op.GetProp || isCalling(op)) ? ofLanguage[place - 1] : null;
}

export const isGoBetween = (f: JSObject | null): boolean => isCall(f) || isApply(f) || isReflectApply(f);

export function handedInCopy(by: JSObject, place: u16): JSObject | null {
  return place !== 0 && by instanceof NativeFunction && handedTo(by) !== 0xffff ? ofLanguage[place - 1] : null;
}

/** Bun does not call these where they are written out. */
export function isWrittenInPlace(code: Code, pc: u32): boolean {
  const op = opAt(code, pc), start = quoteAt(code, pc).slice(0, 24), text = brief(() => start.replace("?.(", "(").replace("?.", "."));
  const begins = op === Op.New ? ["new Array(", "new Array<"] : ["Array(", "Array<"];
  if (op !== Op.CallMethod) return (op === Op.Call || op === Op.New) && code.ops[pc + 4] === 1 && begins.some(it => text.startsWith(it));
  return (code.ops[pc + 5] | 1) === 3 && (text.startsWith("Reflect.construct(") || text.startsWith('Reflect["construct"]('));
}

function isCalled(f: JSObject, name: string): boolean {
  return f instanceof NativeFunction && f.name === name;
}

/** `base`: negative if the registers are not to be seen. `hasCalled`: something further in is running. */
export function isDoneInPlace(f: JSObject, code: Code, pc: u32, base: int, hasCalled: boolean): boolean {
  if ((!isCalled(f, "Array") && !isCalled(f, "construct")) || !isWrittenInPlace(code, pc)) return false;
  if (hasCalled || base < 0 || isCalled(f, "Array")) return true;
  const first = code.ops[pc + 4];
  return isConstructor(register(base, first)) && register(base, first + 1) instanceof JSObject && isConstructor(register(base, code.ops[pc + 5] === 3 ? first + 2 : first));
}

/** What it has been handed to call, if that has no frame either */
export function nativeCalledBy(f: JSObject, code: Code, pc: u32, base: int): JSObject | null {
  const op = opAt(code, pc);
  return (listsArguments(op) ? madeAt(code, pc, op, base) : new Made(undefined, TDZ, 0, 0)).handed(f, op);
}

/** `self`: `TDZ` if there is none. */
export function withoutFrame(called: JS, self: JS): JSObject | null {
  let f = self !== TDZ && (isCall(called) || isApply(called)) ? self : called;
  while (f instanceof BoundFunction) f = f.isUncurried() ? f.self : f.target;
  return f instanceof JSObject && !(f instanceof Closure) ? f : null;
}
