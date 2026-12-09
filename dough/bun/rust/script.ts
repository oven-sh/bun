// Values of JavaScript. For what tools/from-rust/exact makes.
import { contact, EMPTY, isWithThreads, lastingOf, latin1, pathOfProgram, standstill, wrapU64 } from "dough";
import { parseDate } from "../../engine/builtins/date-parse.ts";
import { offsetAt, startInZone } from "../../engine/builtins/date-zone.ts";
import { keyFor } from "../../engine/builtins/json-parse.ts";
import { builtin, hasHost, installHost, runIfC } from "../../engine/host/builtins.ts";
import { compiledForBundle, putAhead } from "../../engine/host/c-files.ts";
import { Carried, carried } from "../../engine/host/carried.ts";
import { codeFor } from "../../engine/host/loader.ts";
import { afterYield, glance, later as afterwards, runUntil, whenFree } from "../../engine/host/loop.ts";
import { option as unlessOfAll } from "../../engine/host/net/shared.ts";
import { runShellScript } from "../../engine/host/shell.ts";
import { whenCollected } from "../../engine/host/system.ts";
import { none, Program, translated, Untranslated } from "../../engine/host/translated.ts";
import * as E from "../../engine/index.ts";
import { JSObject } from "../../engine/index.ts";
import { withRoom } from "../sys/depth.ts";
import type { JS } from "../../engine/index.ts";
import { AsymmetricMatcher } from "../equal/deep-equals.ts";
import { claim, currentOwner, loop, openFor, Owner, Possession, soon, Task } from "../net/poller.ts";
import { Variables } from "../shell/run/env.ts";
import { typeOfObject } from "./kinds.ts";
import { Buf } from "./buf.ts";
import { kept, NOTHING } from "./bytes.ts";
import type { Bytes } from "./bytes.ts";
import { i64OfFloat } from "./integers.ts";
import { utf8 } from "./system.ts";
import { textOfUtf8 } from "./texts.ts";
import type { Pieces } from "./texts.ts";
import { isInstalling } from "./threads.ts";
import { withTimers } from "./turning.ts";
import { eachGlobal, former } from "../../engine/host/renewal.ts";

export type Any = JS | Empty;
export { JSObject };

export const isVerySame = (a: Any, b: Any): boolean => (typeof a === "number" && typeof b === "number" ? Object.is(a, b) : a === b);
export const joined = (a: string, b: string): Any => a + b;
export const isEmpty = (it: Any): boolean => it === EMPTY;
export const isUndefined = (it: Any): boolean => it === undefined;
export const isNull = (it: Any): boolean => it === null;
export const isBoolean = (it: Any): boolean => typeof it === "boolean";
export const isNumber = (it: Any): boolean => typeof it === "number";
export const isInt32 = (it: Any): boolean => typeof it === "number" && (it | 0) === it && !Object.is(it, -0);
export const isTrue = (it: Any): boolean => it === true;
export const isCell = (it: Any): boolean =>
  typeof it === "string" || it instanceof JSObject || it instanceof E.JSSymbol || it instanceof E.JSBigInt;
export const numberOf = (it: Any): number => (typeof it === "number" ? it : NaN);
export const value = (it: Any): JS => (it === EMPTY ? undefined : it);

export function typeOf(it: Any): u8 {
  if (typeof it === "string") return 2;
  if (it instanceof JSObject) return holderOf(it) !== null ? 238 : typeOfObject(it);
  return it instanceof E.JSBigInt ? 3 : it instanceof E.JSSymbol ? 4 : it instanceof E.Accessor ? 5 : 0;
}

let pending: Any = EMPTY;
export const hasException = (): boolean => pending !== EMPTY;

export function setException(it: Any): void {
  pending = value(it);
}

export function takeException(): Any {
  const it = pending;
  pending = EMPTY;
  return it;
}

export function catching<R>(otherwise: R, run: () => R): R {
  return E.attempt<R>(run, thrown => (setException(thrown), otherwise));
}

export const attempt = (run: () => void): void => E.attempt(run, setException);
export const isHostStarted = (): boolean => hasHost();
export function startHost(): void {
  startHostWith([]);
}
export function startHostWith(words: Lasting<string[]>): void {
  if (!hasHost()) standstill(() => installHost([pathOfProgram(), ...words], [], false));
}
export const JSC__JSValue__isCallable = (it: Any): boolean => E.isCallable(value(it));
export const JSC__JSValue__isSymbol = (it: Any): boolean => it instanceof E.JSSymbol;
export const JSC__JSValue__isBigInt = (it: Any): boolean => it instanceof E.JSBigInt;
export const JSC__JSValue__isStrictEqual = (a: Any, b: Any): boolean => E.strictEquals(value(a), value(b));
export const JSC__JSValue__isSameValue = (a: Any, b: Any): boolean => E.sameValue(value(a), value(b));

export function JSC__JSValue__getLengthIfPropertyExistsInternal(it: Any): Any {
  return !isWithThreads() && it instanceof E.JSArray && !it.sparse ? it.elems.length : callInternal("lengthIfAny", [it]);
}

export function JSC__JSObject__getIndex(it: Any, at: Any): Any {
  const i = numberOf(at) >>> 0;
  if (!isWithThreads() && it instanceof E.JSArray && !it.sparse && i < it.elems.length && it.elems[i] !== EMPTY) return it.elems[i];
  return callInternal("elementAt", [it, at]);
}

export const isTruthy = (it: Any): boolean => E.toBoolean(value(it));
/** What is longer does not fit into a buffer, with what belongs to it */
const LONGEST = 2 ** 31 - 16;
const fitting = (text: string): string => (text.length > LONGEST ? E.throwRange("Out of memory") : text);
export const stringified = (it: Any): string => (typeof it === "string" && it.length <= LONGEST ? it : catching("", () => fitting(E.toStr(value(it)))));
export const newObject = (): Any => E.newObject();
export const hasProperty = (it: Any, name: string): boolean => it instanceof JSObject && catching(false, () => it.has(E.toKey(name)));
export const property = (it: Any, name: string): Any =>
  it instanceof JSObject ? catching<Any>(EMPTY, () => it.getProp(E.toKey(name))) : undefined;

export const option = (it: Any, name: string): Any =>
  it instanceof JSObject ? catching<Any>(EMPTY, () => unlessOfAll(it, E.toKey(name))) : undefined;

/** Of a property */
export function nameOf(bytes: Uint8Array): string {
  const key = bytes.length > 0 && bytes[0] > 57 ? keyFor(bytes, 0, bytes.length) : 0;
  return typeof key === "string" ? key : latin1(bytes);
}

/** By the number of the first member: the shape of what has them all */
export const wholes = new Map<u32, E.Shape>();
E.asCache(() => wholes.clear());

/** Empty if there has been none yet */
export function newWhole(first: u32, count: usize): Any {
  const whole = wholes.get(first);
  return whole?.proto === E.realm.objectProto && whole.count === count ? new E.PlainObject(whole, count) : EMPTY;
}

export function fillWhole(it: Any, at: usize, to: Any): void {
  if (it instanceof E.PlainObject && at < it.slots.length) it.slots[at] = value(to);
}

/** By the number of the class */
export let shapesOfClasses: Gc<E.Shape[]> = [];
eachGlobal<Gc<E.Shape[]>>(it => former(shapesOfClasses, (shapesOfClasses = it)), () => []);

export function prototypeAt(number: u32): Any {
  return (number < shapesOfClasses.length ? shapesOfClasses[number].proto : null) ?? callInternal("prototypeAt", [number]);
}

export function defineProperty(it: Any, name: string, to: Any): void {
  if (it instanceof JSObject) catching(false, () => it.define(E.toKey(name), E.dataDesc(value(to), E.P.All)));
}

export const fromScript = (it: JS): Any => (it === none ? EMPTY : it);

/** What takes no script */
export const direct = new Map<string, (given: Lasting<Any[]>) => Any>();

export function callInternal(name: string, given: Lasting<Any[]>): Any {
  const call = (): JS => E.callWith(E.getV(builtin("internal/native"), E.toKey(name)), undefined, given.map(value));
  return standstill(() => {
    const run = direct.get(name);
    return catching<Any>(EMPTY, () => (run !== undefined ? run(given) : fromScript(call())));
  });
}

/** What translated code throws among itself is nothing that a script may see. */
export function guarded(run: () => Any): Any {
  try {
    return run();
  } catch (e) {
    throw typeof e !== "object" || e === null || e instanceof Error || isCell(e) ? e : new Error("Internal error");
  }
}

export const first = { call: null as (() => void) | null };

export function begin(): void {
  "use cold";
  contact();
  const call = first.call;
  first.call = null;
  call?.();
  const owed = translated.owed;
  translated.owed = undefined;
  if (owed !== undefined) E.call0(owed, undefined);
}

/** What is made of a long text would be in an arena, which nobody looks through. */
export function roomFor(given: Lasting<Any[]>): u32 {
  let size: int = 0;
  for (const it of given) size += typeof it === "string" ? it.length : it instanceof E.TypedArray ? it.bytes().length : 0;
  return size < 1 << 12 ? 0 : Math.min(size, 1 << 25) * 32;
}

export function functionOf(run: Own<(given: Lasting<Any[]>) => Any>): Any {
  return E.newNative("", 0, (self, args) => {
    const given = lastingOf<Any>(Math.max(args.length, 4), undefined);
    for (let i = 0; i < args.length; i++) given[i] = fromScript(args.at(i));
    const room = roomFor(given);
    const result = guarded(() => (room === 0 ? run(given) : withRoom<Any>(room, () => run(given))));
    if (hasException()) throw value(takeException());
    return value(result);
  });
}

/** It may be made long before it is called. */
export function exportOf(run: Own<(given: Lasting<Any[]>) => Any>): Any {
  return functionOf(given => (first.call !== null && begin(), run(given)));
}

/** What it throws is nobody's to catch. */
function withoutScripts(task: () => void): void {
  try {
    task();
  } catch (e) {
    setException(E.asThrown(e));
  }
}

/** An image brings the host along. */
export const hasScripts = (): boolean => hasHost() && !isInstalling();

export function reporting(task: () => void): void {
  if (hasScripts()) attempt(task);
  else withoutScripts(task);
  if (!hasException()) return;
  const isCommand = !hasScripts();
  E.attempt(
    () => (startHost(), E.host.report(value(takeException()))),
    () => {},
  );
  if (isCommand) process.exit(1);
}

export class Later extends Task {
  constructor(private readonly task: () => void) {
    super();
  }

  run(): void {
    reporting(this.task);
  }
}

export const setTimeZone = (name: string): void => startInZone(name);
export const offsetOfLocalTime = (ms: number): number => offsetAt(ms as int) / 1000;
export const timeOfDate = (bytes: Uint8Array): number => parseDate(latin1(bytes));

export const later = (task: Own<() => void>): void => soon(new Later(task));
export const laterForAll = (task: Own<() => void>): void => soon(new Later(task), null);
export const atLeisure = (task: Own<() => void>): void => whenFree(new Later(task));
export const glanceAtLoop = (ifKept: Own<() => void>): void => glance(new Later(ifKept));
export const afterImmediates = (task: Own<() => void>): void => afterYield(new Later(task), null);

export function onceCollected(it: Any, task: Own<() => void>): void {
  const then = new Later(task);
  if (it instanceof JSObject) whenCollected(it, () => then.run());
}

/** Those that have not stopped */
const owners = new Map<u32, Owner>();
const numbers = new Map<Owner, u32>();
let lastOwner: u32 = 0;

export function ownerNow(): u32 {
  const owner = currentOwner();
  if (owner === null) return 0;
  const known = numbers.get(owner);
  if (known !== undefined) return known;
  const number = ++lastOwner;
  owners.set(number, owner);
  numbers.set(owner, number);
  claim(() => void (owners.delete(number), numbers.delete(owner)));
  return number;
}

export function enterOwner(number: u32): boolean {
  const owner = owners.get(number);
  return number === 0 || (owner !== undefined && loop.owners?.enter(owner) === true);
}

export class Claim extends Possession {
  private isHeld = true;

  constructor(private readonly then: Later) {
    super();
  }

  abandon(): void {
    if (this.isHeld) this.then.run();
  }

  giveUp(): void {
    this.isHeld = false;
    this.delist();
  }
}

export function claimFor(number: u32, giveUp: Own<() => void>): Claim {
  const owner = owners.get(number) ?? null;
  const then = new Later(giveUp);
  const it = openFor(owner, () => new Claim(then));
  if (owner === null) laterForAll(() => it.abandon());
  it.enlist();
  return it;
}

export const giveUpClaim = (it: Claim): void => it.giveUp();

export function after(ms: number, task: Own<() => void>): void {
  const it = new Later(task);
  withTimers(() => {
    startHost();
    openFor(null, () => afterwards(ms, () => it.run()));
  });
}

class Holder extends E.Loose {
  first: Any = EMPTY;
  second: Any = EMPTY;

  constructor(
    shape: E.Shape,
    public it: unknown,
    readonly number: i32,
    /** The slots after these two */
    readonly more: Lasting<Any[]>,
  ) {
    super(shape);
  }
}

export const matching = { holds: (it: Any, other: Any): boolean => false };

class HoldingMatcher extends AsymmetricMatcher {
  constructor(
    shape: E.Shape,
    readonly holder: Holder,
  ) {
    super(shape);
  }

  matches(other: JS): boolean {
    const holds = matching.holds(this, other);
    if (hasException()) throw value(takeException());
    return holds;
  }
}

class HoldingFunction extends E.Builtin {
  constructor(readonly holder: Holder) {
    super(E.realm.functionShape, E.realm);
  }

  addOwnProperties(): void {}

  call(self: JS, args: E.Args): JS {
    return E.call2(E.getV(builtin("internal/bindings"), "callInstance"), undefined, this, E.arrayOf(args.toArray()));
  }
}

const holderOf = (it: Any): Holder | null =>
  it instanceof Holder ? it : it instanceof HoldingMatcher || it instanceof HoldingFunction ? it.holder : null;

export const hold = (it: unknown): Any => new Holder(E.realm.objectShape, it, -1, []);
export const held = (it: Any): unknown => holderOf(it)?.it ?? null;
export const classOf = (it: Any): i32 => holderOf(it)?.number ?? -1;
export const addressOf = (it: Any): unknown => (typeof it === "string" || it instanceof JSObject ? it : null);
export const valueAt = (address: unknown): Any => (typeof address === "string" || address instanceof JSObject ? address : EMPTY);

export function slotOf(it: Any, at: usize): Any {
  const holder = holderOf(it);
  if (holder === null) return EMPTY;
  return at === 0 ? holder.first : at === 1 ? holder.second : at - 2 < holder.more.length ? holder.more[at - 2] : EMPTY;
}

/** 1 is for what is compared by asking it, 2 for what can be called */
export function newWrapper(prototype: Any, number: u32, slots: usize, kind: u8): Any {
  const usual = number < shapesOfClasses.length ? shapesOfClasses[number] : E.NO_SHAPE;
  const shape = usual.proto === prototype ? usual : prototype instanceof JSObject ? E.rootShape(prototype) : E.realm.objectShape;
  const holder = new Holder(shape, null, number | 0, slots > 2 ? lastingOf<Any>(slots - 2, EMPTY) : []);
  if (kind < 2) return kind === 0 ? holder : new HoldingMatcher(shape, holder);
  const it = new HoldingFunction(holder);
  if (prototype instanceof JSObject) it.setProto(prototype);
  return it;
}

/** What has no fields has no address, but it is there. */
export function setHeld(it: Any, to: unknown): void {
  const holder = holderOf(it);
  if (holder !== null) holder.it = to ?? holder;
}

export function fillSlot(it: Any, at: usize, to: Any): void {
  const holder = holderOf(it);
  if (holder === null) return;
  if (at === 0) holder.first = to;
  else if (at === 1) holder.second = to;
  else if (at - 2 < holder.more.length) holder.more[at - 2] = to;
}

export function item(list: Any, at: u32): Any {
  if (list instanceof Pair) return at === 0 ? list.first : list.second;
  if (list instanceof Items) return at < list.all.length ? list.all[at] : EMPTY;
  return list instanceof JSObject ? fromScript(list.getProp(at)) : EMPTY;
}

/** A list that no script sees */
export class Items extends E.Loose {
  constructor(readonly all: Lasting<Any[]>) {
    super(E.realm.objectShape);
  }
}

/** A number stands for arguments that are where the script has put them. */
export class Pair extends E.Loose {
  constructor(
    readonly first: Any,
    readonly second: Any,
  ) {
    super(E.realm.objectShape);
  }
}

export const onStack = (args: E.Args): Any => (args.length < 256 && args.base < 1 << 24 ? args.base * 256 + args.length : new Items(args.toArray().map(fromScript)));
export const countOnStack = (list: Any): int => (typeof list === "number" ? (list >>> 0) & 255 : -1);
export const itemOnStack = (list: Any, at: usize): Any => E.stack[(numberOf(list) >>> 8) + at];
export const itemsOf = (list: Any): Lasting<Any[]> =>
  list instanceof Items ? list.all : list instanceof JSObject ? E.listFrom(list).map(fromScript) : [];
export const listOf = (items: Lasting<Any[]>): Any => E.newArray(items.map<JS | Empty>(x => (x === EMPTY ? none : x)));

export function bitsOfAny(it: Any): u64 {
  if (!(it instanceof E.JSBigInt)) return wrapU64(i64OfFloat(numberOf(it)));
  return it.size === 0 ? 0n : it.sign === 0 ? it.digits[0] : wrapU64(-it.digits[0]);
}

export const bigIntOf = (bits: u64, isSigned: boolean): Any => (isSigned ? E.bigFromI64(bits) : E.bigFromU64(bits));

export function bytesOrTextOf(it: Any): Bytes | null {
  if (typeof it === "string") return utf8(it);
  return it === EMPTY ? null : (bytesIn(it instanceof E.TypedArray ? it : callInternal("asBytes", [it, true])) ?? NOTHING);
}

export const joinedPieces = (it: Pieces): Any => catching<Any>(EMPTY, () => it.all.finish());

export const bindings = { described: "" };

let parts: Map<string, string> | null = null;

/** Lists by their names, and the members of objects by both names */
function partsOf(text: string): Map<string, string> {
  const all = new Map<string, string>(), keys = ["", ""], starts = [0, 0], names: string[] = [];
  for (let i = 0, depth = 0; i < text.length; i++) {
    const c = text.charCodeAt(i), from = i + 1;
    if (c === 0x22) {
      for (i++; text.charCodeAt(i) !== 0x22; i++) if (text.charCodeAt(i) === 0x5c) i++;
      if (depth <= 2 && text.charCodeAt(i + 1) === 0x3a) keys[depth - 1] = text.slice(from, i);
    } else if (c === 0x7b || c === 0x5b) {
      if (depth === 1 || depth === 2) starts[depth - 1] = i;
      depth++;
    } else if ((c === 0x7d || c === 0x5d) && --depth === 2) {
      all.set(keys.join(" "), text.slice(starts[1], from));
      if (keys[0] === "classes") names.push(`"${keys[1]}"` + text.slice(text.indexOf(":", starts[1]), text.indexOf(",", starts[1])));
    } else if (c === 0x5d && depth === 1) {
      all.set(keys[0], text.slice(starts[0], from));
    }
  }
  all.set("namesOfClasses", `{${names.join()}}`);
  return all;
}

export const partOfBindings = (key: string): string => (parts ??= partsOf(bindings.described)).get(key) ?? "null";
export const arrayOver = (bytes: Bytes): Any => E.newBytes(E.blockOf(bytes.slice()));
export const bytesIn = (it: Any): Bytes | null => (it instanceof E.TypedArray ? kept(it.bytes()) : null);

const texts = (all: Lasting<Bytes[]>): string[] => all.map(textOfUtf8);

export function carryFile(path: Bytes, bytes: Bytes, isLatin1: boolean, loader: string, listedAs: Bytes | null, code: Bytes): void {
  carried.set(textOfUtf8(path), new Carried(bytes, isLatin1, loader, listedAs === null ? null : textOfUtf8(listedAs), code));
}

export function codeOfChunk(source: Bytes, isModule: boolean, depth: u32): Bytes | null {
  const made = codeFor(textOfUtf8(source), isModule, depth);
  return made === null ? null : kept(made);
}

export function leaveToHost(): never {
  throw new Untranslated();
}

export function handOver(
  path: Bytes,
  code: Bytes,
  prints: boolean,
  skipsEnvFiles: boolean,
  flags: Lasting<Bytes[]>,
  words: Lasting<Bytes[]>,
  preloads: Lasting<Bytes[]>,
  conditions: Lasting<Bytes[]>,
  envFiles: Lasting<Bytes[]>,
  variables: Lasting<Bytes[]>,
): never {
  const text = code.length > 0 ? textOfUtf8(code) : null;
  throw new Program(
    textOfUtf8(path),
    text,
    prints,
    skipsEnvFiles,
    texts(flags),
    texts(words),
    texts(preloads),
    texts(conditions),
    texts(envFiles),
    variables.map(it => latin1(it)),
  );
}

export function runShell(text: Bytes, name: Bytes, dir: Bytes | null, words: Lasting<Bytes[]>, variables: Lasting<[Bytes, Bytes][]>): u16 {
  let code = -1;
  const env = new Variables();
  for (const [key, it] of variables) env.set(latin1(key), latin1(it));
  startHost();
  runShellScript(textOfUtf8(text), textOfUtf8(name), texts(words), env, dir === null ? null : latin1(dir), it => void (code = it));
  runUntil(() => code >= 0);
  return code & 0xffff;
}

export function runC(path: Bytes, words: Lasting<Bytes[]>): void {
  "use alone";
  runIfC(textOfUtf8(path), words.map(textOfUtf8), []);
}

export function putProgramAhead(directory: i32, name: Bytes, program: Bytes): void {
  putAhead((directory < 0 ? "." : "/proc/self/fd/" + directory) + "/" + textOfUtf8(name), program);
}

export function compileC(path: Bytes, contents: Bytes, role: u8, keepsNames: boolean, about: Buf): Buf {
  "use alone";
  const made = compiledForBundle(textOfUtf8(path), contents, role, keepsNames);
  about.add(utf8(made.about));
  return made.file === null ? new Buf() : Buf.of(made.file);
}
