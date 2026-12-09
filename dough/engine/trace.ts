"use dough";
import { couldNotCall, isUnnamed, NativeFunction, TDZ, withoutFrame } from "./index.ts";
import { copyFixed, EMPTY, fixed, flat, weak } from "dough";
import { isIdContinue, isIdStart } from "../compiler/unicode.ts";
import { About, asCache, callInCopy, concat, conventions, firstRealm, keyOfString, MAX_STRING_LENGTH, toStr } from "./index.ts";
import { framesMaking, IN_PLAIT, Making, isDoneInPlace, isWrittenInPlace, nativeCalledBy } from "./index.ts";
import { foresight, frameBases, frameOfNative, frameOfTwin, handedAt, handedInCopy, knownClosures, nativeCalledAt, nativeFrame, nativeInCopy, nativeOfCopy, nativesCalled, nativesHanded, NO_SLOTS, isGoBetween, referToCode, rescue, WASM } from "./index.ts";
import { Accessor, Args, Closure, Code, copyOfArguments, ErrorObject, framePositions, frames, JSObject, O, Op, opAt, P, realm } from "./index.ts";
import { ahead, host, JSPromise, Kind, Location, Resumable, Role, runningJob, Source, vm, wentOnAt, wentOnIn } from "./index.ts";
import type { JS } from "./index.ts";

export function findLines(text: string, starts: u32[]): void {
  starts.push(0);
  if (!text.includes("\r") && !text.includes("\u2028") && !text.includes("\u2029")) {
    for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
    return;
  }
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c > 13 ? (c | 1) === 0x2029 : c === 10 || (c === 13 && !text.startsWith("\n", i + 1))) starts.push(i + 1);
  }
}

function findLinesOf(source: Source): void {
  const starts: u32[] = [];
  source.findLines(starts);
  if (starts.length === 0) findLines(source.text, starts);
  source.lineStarts = starts.slice();
}

export function lineAndColumn(source: Source, pos: int): string {
  if (source.lineStarts.length === 0) findLinesOf(source);
  const starts = source.lineStarts;
  let low = 1;
  let high = starts.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (starts[middle] <= pos) low = middle + 1;
    else high = middle;
  }
  return low + source.linesBefore + ":" + (pos - starts[low - 1] + 1 + (low === 1 ? source.columnsBefore : 0));
}

function shownPath(path: string): string {
  return path.startsWith("node:internal/bun/") ? "internal:" + path.slice(18) : path.indexOf(":", 5) > 0 && path.startsWith("node:") ? path.slice(5) : path;
}

/** As scripts are told */
export function placeOf(source: Source, pos: int): Location {
  const both = lineAndColumn(source, pos).split(":");
  const line = 0 + (Number(both[0]) as int);
  const column = 0 + (Number(both[1]) as int);
  if (source.original === undefined) source.original = source.isInternal ? null : host.originalOf(source);
  return source.original?.placeFor(line, column) ?? new Location(source.isInternal ? shownPath(source.path) : source.alias || source.path, line, column);
}

/** Of a path that `placeOf` has given */
export function textAt(source: Source, path: string): string | null {
  return source.original?.textOf(path) ?? (path === (source.alias || source.path) ? source.text : null);
}

/** Where in `code.positions` the entry after the one for `pc` is. */
function entryAfter(code: Code, pc: u32): int {
  code.unplaced?.place(code);
  let low = 0;
  let high = Math.trunc(code.positions.length / 3);
  while (low < high) {
    const middle = (low + high) >> 1;
    if (code.positions[3 * middle] <= pc) low = middle + 1;
    else high = middle;
  }
  return 3 * low;
}

/** After the word, and the blanks that follow */
function after(word: string, text: string, from: int): int {
  let at = from + word.length;
  while (at < text.length && text.charCodeAt(at) <= 32) at++;
  return at;
}

/** Of a class, in its own text */
export function writtenName(code: Code): string {
  const text = code.source.slice(code.start, Math.min(code.end, code.start + 1000));
  const from = after("class", text, text.indexOf("class"));
  let end = from;
  while (end < text.length && isIdContinue(text.charCodeAt(end))) end++;
  if (starred(code, code.name) !== code.name) return "starDefault";
  return ["extends", "implements"].includes(text.slice(from, end)) ? "" : text.slice(from, end);
}

/** Where the parameters of the constructor begin */
function openingOf(code: Code): u32 {
  const text = code.source.slice(code.start, code.end);
  for (let at = text.indexOf("constructor"); at > 0; at = text.indexOf("constructor", at + 1)) {
    const isQuoted = "'\"".includes(text[at - 1]), next = after(isQuoted ? "constructor'" : "constructor", text, at);
    const before = text.slice(0, at);
    if (text.startsWith("(", next) && before.split("{").length - before.split("}").length === 1 && !before.trimEnd().endsWith(".")) return (code.start + next) as u32;
  }
  return code.start;
}

/** What is known about a frame goes with its position. */
const MADE = 1 << 30;
const CALLED = 1 << 29;
const OPENING = CALLED - 1;
const FIRST = CALLED - 2;

export function sourcePosition(code: Code, pc: u32): u32 {
  if (pc === OPENING) return openingOf(code);
  if (pc === FIRST) return code.positions.length > 0 ? code.positions[1] : code.isClass ? openingOf(code) : code.start;
  const i = entryAfter(code, pc);
  return i === 0 ? code.start : code.positions[i - 2];
}

export function quoteStart(code: Code, pc: u32): int {
  const i = entryAfter(code, pc);
  return i === 0 ? 0 : code.positions[i - 2] - (code.positions[i - 1] >> 16);
}

/** The text that the instruction comes from, or "". */
export function quoteAt(code: Code, pc: u32): string {
  const i = entryAfter(code, pc);
  if (i === 0) return "";
  const start = quoteStart(code, pc);
  return code.source.slice(start, start + (code.positions[i - 1] & 0xffff));
}

const isCall = (code: Code, pc: u32): boolean => pc < code.ops.length && (opAt(code, pc) === Op.Call || opAt(code, pc) === Op.CallMethod);
const mayBeNew = (code: Code, pc: u32): boolean => pc >= code.ops.length || opAt(code, pc) === Op.New || opAt(code, pc) === Op.NewSpread;

/** The caller is at `new f`, or at `new` of another name that is not one of a built-in and is not handed `f`. */
function isConstructing(caller: Closure, pc: u32, f: Closure): boolean {
  if (f.code.isClass) return true;
  if (!f.code.isConstructor || f.name === "") return false;
  if (!mayBeNew(caller.code, pc)) return false;
  const start = quoteStart(caller.code, pc);
  if (caller.code.source.slice(start, start + 4) !== "new ") return false;
  const text = quoteAt(caller.code, pc);
  const open = text.indexOf("(");
  const named = (open < 0 ? text : text.slice(0, open)).slice(4).trim();
  if (named.endsWith(f.name)) return true;
  const isWithin = f.code.source === caller.code.source && f.code.start >= start && f.code.start < start + text.length;
  if (isWithin) return named === "" && text.slice(open + 1, f.code.start - start).trim() === "";
  return !text.includes(f.name) && firstRealm.global.shape.find(keyOfString(named.slice(named.lastIndexOf(".") + 1))) < 0;
}

function hasBodyOfItsOwn(code: Code): boolean {
  return code.kind === Kind.Async ? code.lastCalls.length > 0 : code.kind !== Kind.Normal;
}

export function isNamedAfterPlace(code: Code): boolean {
  const head = code.source.slice(code.start, code.start + 40).replaceAll(" ", "").replace("async", "").replace("*", "");
  return !code.source.isNative && (code.isArrow || ["function(", "function<", "class{", "class<", "classextends", "classimplements"].some(start => head.startsWith(start)));
}

/** Where `name` does not count, what `export default` has named is called otherwise. */
export function starred(code: Code, name: string): string {
  if (name !== "default" || !isNamedAfterPlace(code)) return name;
  const before = code.source.slice(Math.max(code.start - 200, 0), code.start).replaceAll("(", "").trimEnd();
  return (before.endsWith("*/") ? before.slice(0, before.lastIndexOf("/*")).trimEnd() : before).endsWith("default") ? "starDefault" : name;
}

export class Site implements Value {
  constructor(
    readonly fn: Closure,
    readonly position: u32,
    readonly isConstruction: boolean,
    private readonly pc: u32,
    readonly isAsync: boolean,
  ) {}

  /** Like `position`, but at `new` if that is what it is about */
  get start(): u32 {
    const code = this.fn.code;
    const from = quoteStart(code, this.pc);
    return from < this.position && code.source.slice(from, from + 4) === "new " && mayBeNew(code, this.pc) ? from : this.position;
  }

  /** Runs no code. */
  get name(): string {
    const fn = this.fn;
    if (fn.code.source.isPlace) return fn.name;
    if (!hasBodyOfItsOwn(fn.code) || fn.code.source.isNative) return fn.shownName;
    return isNamedAfterPlace(fn.code) ? "" : fn.code.name;
  }

  /** A constructor that nobody has written */
  get isImplied(): boolean {
    return this.fn.code.isClass && this.fn.code.role < 0 && !this.fn.code.source.isPlace;
  }

  /** In the first line of a text of Bun's, or 0 */
  columnInBun(ifDerived: int): int {
    if (this.isImplied) return this.fn.code.needsArguments && this.isConstruction ? ifDerived : 11;
    return this.fn.code.source.isPlace && this.fn.code.source.path === "native:1:11" ? 11 : 0;
  }

  toString(): string {
    const code = this.fn.code;
    if (this.isImplied && !code.source.isNative) return (this.name === "" ? "<anonymous>" : (this.isConstruction ? "new " : "") + this.name) + " (unknown:1:" + this.columnInBun(28) + ")";
    if (code.source.isPlace && code.source.path === WASM) return "unknown";
    if (code.source.isPlace && this.name !== "") return (this.isConstruction ? "new " : "") + this.name + " (" + code.source.path + ")";
    if (code.source.isPlace && this.columnInBun(28) > 0) return "<anonymous> (" + code.source.path + ")";
    if (code.source.isNative) return this.name === "" || code.isProgram ? "unknown" : this.name + " (unknown)";
    const { path, line, column } = placeOf(code.source, this.position);
    const place = path + ":" + line + ":" + column;
    if (code.isProgram) return place;
    const name = this.name === "" ? "<anonymous>" : this.isConstruction ? "new " + this.name : this.name;
    return (this.isAsync ? "async " : "") + name + " (" + place + ")";
  }

  /** As it is written for what is no error */
  bare(): string {
    const code = this.fn.code;
    if (code.source.isPlace || code.source.isNative) return this.name + (this.columnInBun(11) > 0 ? "@" : "@[native code]");
    if (this.isImplied) return this.name + "@";
    const isScript = code.role === Role.Script && code.source.isAsWritten;
    const name = code.isEval ? "eval code" : code.isProgram ? (isScript ? "global code" : "module code") : hasBodyOfItsOwn(code) ? this.name : this.fn.nameInText;
    const head = (this.isAsync ? "async " : "") + name + "@";
    if (isNameless(code.source)) return head;
    const { path, line, column } = placeOf(code.source, this.position);
    return head + path + ":" + line + ":" + column;
  }
}

/** By `eval`, `new Function` and their like */
export function isNameless(source: Source): boolean {
  return source.isAsWritten && source.path.startsWith("file:") && (source.path !== source.base || source.path === "file:///");
}

class Line {
  readonly text: string;
  constructor(
    readonly code: Code,
    readonly position: u32,
    readonly isConstruction: boolean,
    readonly name: string,
    readonly isAsync: boolean,
    site: Site,
  ) {
    this.text = flat("\n    at " + site.toString());
  }
}

const lines = fixed<Line | null>(2048, null);
asCache(() => void lines.fill(null));

function lineFor(site: Site): string {
  const code = site.fn.code;
  const name = site.name;
  const place = Math.imul(site.position, 0x9e3779b1) >>> 21;
  const known = lines[place];
  if (known?.code === code && known.position === site.position && known.isConstruction === site.isConstruction && known.name === name) {
    if (known.isAsync === site.isAsync) return known.text;
  }
  return (lines[place] = new Line(code, site.position, site.isConstruction, name, site.isAsync, site)).text;
}

/** Where something was made. It is put into words when it is asked for. */
/** It has been the last to do so. */
function hasRunAt(depth: int, code: Code): boolean {
  if (frames[depth & 0xffff]?.code === code) return true;
  for (let at = framePositions[depth & 0xffff]; at >= IN_COPY; ) {
    const call = callInCopy(at - IN_COPY);
    if (call === null || call.code === code) return call !== null;
    at = call.around;
  }
  return false;
}

export class Trace {
  /** Where the first place is. */
  source: Source | null = null;
  position: u32 = 0;
  /** Of the first place, if that is not in a file */
  columnInBun = 0;
  /** `Error.stackTraceLimit` was 0. */
  isDisabled = false;
  /** The function to begin below has not been found. */
  hasMissed = false;
  /** Nothing was running. */
  isOfLoop = false;
  /** From there on they are waiting. */
  firstAsync: u32 = 0xffffffff;
  /** Some of the functions are gone. */
  isFinal = false;
  private isWritten = false;
  private heldAt = -1;

  constructor(
    private text: string,
    /** A function, then a position in its code. There is one more: the caller of the last, or that again. */
    private readonly sites: Fixed<JS>,
    public length: u32,
  ) {}

  /** The frame of `fn` has not told that it had gone on from `was` to `pc`, where code has been run. */
  standsAt(fn: Closure, was: u32, pc: u32, depth: u32): void {
    if (this.isWritten || this.isFinal) return;
    const told = (i: int): u32 => this.sites[2 * i + 1] as u32;
    let at = 1;
    while (at <= this.length && (this.sites[2 * at] !== fn || (told(at) & OPENING) !== was)) at++;
    if (at > this.length) return;
    let inner = at - 1;
    while (inner >= 0 && (this.sites[2 * inner] as Closure).code.source.isPlace) inner--;
    if (inner < 0 || ![1, 2, 3, 4].some(k => hasRunAt(depth + k, (this.sites[2 * inner] as Closure).code))) return;
    this.sites[2 * at + 1] = (told(at) - was + pc) >>> 0;
    const extra = at - inner - 1;
    for (let i = 2 * at; i < 2 * this.length + 2; i++) this.sites[i - 2 * extra] = this.sites[i];
    this.length -= extra;
    if (this.firstAsync !== 0xffffffff) this.firstAsync -= extra;
  }

  get isEmpty(): boolean {
    return this.length === 0 && this.text === "" && this.source === null && !this.isDisabled;
  }

  at(i: int): Site {
    const fn = this.sites[2 * i] as Closure;
    const told = this.sites[2 * i + 1] as u32, pc = told & OPENING;
    const isConstruction = told >= MADE || (told < CALLED && isConstructing(this.sites[2 * i + 2] as Closure, (this.sites[2 * i + 3] as u32) & OPENING, fn));
    return new Site(fn, sourcePosition(fn.code, pc), isConstruction, pc, i >= this.firstAsync);
  }

  /** What was running, as if it had been called at `rest` */
  followedBy(rest: Trace): Trace {
    let own = 0;
    for (let i = 0; i < this.length && i < this.firstAsync; i++) if (!this.at(i).fn.code.source.isNative) own = i + 1;
    if (rest.length === 0) return own === 0 ? rest : this;
    const sites = fixed<JS>(2 * (own + rest.length) + 2, undefined);
    copyFixed(sites, 0, this.sites, 0, 2 * own);
    copyFixed(sites, 2 * own, rest.sites, 0, 2 * rest.length + 2);
    const all = new Trace("", sites, Math.min(own + rest.length, traceLimit()) as u32);
    if (rest.firstAsync < rest.length) all.firstAsync = (own + rest.firstAsync) as u32;
    return all;
  }

  /** Gives the number of places taken. */
  letGo(held: Weak<Closure>, at: int): int {
    if (this.isFinal || at + this.length >= held.length) return 0;
    this.heldAt = at;
    for (let i = 0; i <= this.length; i++) {
      const fn = (held[at + i] = this.sites[2 * i] as Closure);
      if (fn.isStandIn) continue;
      const other = standIn(fn.code);
      other.name = new Site(fn, 0, false, 0, false).name;
      this.sites[2 * i] = other;
    }
    return this.length + 1;
  }

  takeBack(held: Weak<Closure>): void {
    if (this.heldAt < 0) return;
    for (let i = 0; i < this.length; i++) this.isFinal ||= held[this.heldAt + i] === null;
    for (let i = 0; i <= this.length && !this.isFinal; i++) this.sites[2 * i] = held[this.heldAt + i] ?? this.sites[2 * i];
    this.heldAt = -1;
  }

  /** The first that is a script in Bun */
  firstScript(): Site | null {
    for (let i = 0; i < this.length; i++) if (!this.at(i).fn.code.source.isNative || this.at(i).columnInBun(11) > 0) return this.at(i);
    return null;
  }

  /** What is left to know once it has been put into words */
  bare(): string {
    const all: string[] = [];
    for (let i = 0; i < this.length; i++) all.push(this.at(i).bare());
    return all.join("\n");
  }

  withoutSites(): Trace {
    const rest = new Trace(this.toString(), NO_SLOTS, 0);
    rest.source = this.source;
    rest.position = this.position;
    return rest;
  }

  with(more: Trace): Trace {
    const sites = fixed<JS>(2 * (this.length + more.length) + 2, undefined);
    copyFixed(sites, 0, this.sites, 0, this.length === 0 ? 0 : 2 * this.length + 2);
    copyFixed(sites, 2 * this.length, more.sites, 0, more.length === 0 ? 0 : 2 * more.length + 2);
    const all = new Trace("", sites, this.length + more.length);
    all.isDisabled = all.length === 0;
    return all;
  }

  sourceAt(path: string): Source | null {
    const source = this.source;
    return source !== null && placeOf(source, this.position).path === path ? source : null;
  }

  toString(): string {
    if (this.isWritten) return this.text;
    for (let i = 0; i < this.length; i++) this.text += lineFor(this.at(i));
    for (let i = 0; i < this.length && this.source === null; i++) {
      const site = this.at(i);
      this.columnInBun ||= site.columnInBun(28);
      if (site.fn.code.source.isNative) continue;
      this.source = site.fn.code.source;
      this.position = site.position;
    }
    this.isWritten = true;
    return this.text;
  }
}

/** `Error.stackTraceLimit` */
export function traceLimit(): number {
  if (foresight.isOn) return 0;
  const c = realm.errorConstructor;
  const slot = c.shape.find("stackTraceLimit");
  const limit = slot < 0 ? 0 : c.slot(slot);
  return typeof limit === "number" && limit > 0 ? Math.trunc(limit) : 0;
}

export function hasTraceLimit(): boolean {
  const slot = realm.errorConstructor.shape.find("stackTraceLimit");
  return foresight.isOn || (slot >= 0 && typeof realm.errorConstructor.slot(slot) === "number");
}

/** What a copy notes in place of a position has this bit. */
export const IN_COPY = 0x80000000;

const NOTED = 24;
let floor: u32 = 0;
/** The frames are gone, and so are their registers. */
let isPast = false;

/** The exception that has been thrown last, and the stack as it was then */
export const flight = {
  value: EMPTY as JS | Empty,
  hasLanded: false,
  couldNotCall: false,
  depth: 0 as u32,
  frames: fixed<Closure | null>(NOTED, null),
  positions: new Uint32Array(NOTED),
};

export function beginFlight(thrown: JS, depth: u32): void {
  const count = Math.min(Math.max(depth, flight.depth), NOTED);
  flight.value = thrown;
  flight.depth = depth;
  flight.couldNotCall = thrown instanceof ErrorObject && couldNotCall(thrown);
  for (let i = 0; i < count; i++) {
    flight.frames[i] = i < depth ? (frames[(depth - i) & 0xffff] ?? null) : null;
    flight.positions[i] = framePositions[(depth - i) & 0xffff];
  }
}

/** It counts as thrown, though no script has seen it go by. */
export function launch(thrown: JS): void {
  if (thrown === flight.value && !flight.hasLanded) return;
  beginFlight(thrown, 0);
  flight.hasLanded = false;
}

export function endFlight(): void {
  if (flight.value === EMPTY) return;
  flight.value = EMPTY;
  for (let i = 0; i < NOTED; i++) flight.frames[i] = null;
}

export const isInFlight = (): boolean => flight.value !== EMPTY && !flight.hasLanded;

asCache(() => endFlight());

const displaced = fixed<Closure | null>(NOTED, null);

function swapFrames(isBack: boolean): void {
  for (let i = 0; i < NOTED && i < flight.depth; i++) {
    const at = (flight.depth - i) & 0xffff;
    const [fn, position] = [frames[at] ?? null, framePositions[at]];
    frames[at] = isBack ? displaced[i] : flight.frames[i];
    framePositions[at] = flight.positions[i];
    displaced[i] = isBack ? null : fn;
    flight.positions[i] = position;
  }
}

/** Where it has been thrown, if no script has caught it */
export function traceOfThrow(thrown: JS): Trace | null {
  if (thrown !== flight.value || flight.hasLanded) return null;
  const depth = vm.depth;
  swapFrames(false);
  isPast = true;
  vm.depth = flight.depth;
  floor = Math.max(flight.depth - NOTED, 0) >>> 0;
  const trace = captureTrace(undefined, flight.couldNotCall);
  floor = 0;
  isPast = false;
  vm.depth = depth;
  swapFrames(true);
  return trace.length > 0 || flight.depth === 0 ? trace : null;
}

/** The functions that are running, the innermost first, until `visit` has seen enough. A copy says where it is before it calls what writes the depth. */
let isAroundWhatWentOn = false;
const isLeft = (depth: u32): boolean => depth < wentOnAt || isAroundWhatWentOn;

export function eachFrame(visit: (fn: Closure, pc: u32, depth: u32, first: u16) => boolean, withTwins = false, from: u32 = vm.depth): void {
  const show = (fn: Closure, pc: u32, depth: u32, first: u16 = 0): boolean => (fn.code.source.isTwin && !withTwins) || visit(fn, pc, depth, first);
  for (let depth = Math.min((vm.depth = vm.depth), from) as u32; depth > Math.max(floor, ahead.depth); depth--) {
    let at = framePositions[depth & 0xffff];
    const noted = frames[depth & 0xffff] ?? null;
    isAroundWhatWentOn = false;
    for (let text = noted?.code.lessons?.text, body = text?.bodyAt(at); body != null; body = text!.bodyAt(at)) {
      if (!show(body.fn, body.origin(at), depth, body.first)) return;
      at = body.site;
    }
    if (at < IN_COPY && noted !== null && !show(noted, at, depth)) return;
    while (at >= IN_COPY) {
      const call = callInCopy(at - IN_COPY);
      if (call === null) break;
      const only = call.only === 0 ? call.fn : knownClosures[call.only];
      at = call.around;
      const own = only ?? (at !== 0 || call.code.isSingle ? soles[call.code.sole] : noted);
      if (!show(own ?? standIn(call.code, call.code.nameByKey), call.pc, depth, call.native)) return;
      isAroundWhatWentOn ||= depth === wentOnAt && at !== 0 && wentOnIn !== 0 && call.fn === null && call.code.id === wentOnIn;
    }
  }
}

export function hasFrame(code: Code): boolean {
  let is = false;
  eachFrame(fn => !(is = fn.code === code), true);
  return is;
}

/** The closures of what has just one. General copies of that do not put it among the frames. The first place is for what has several after all. */
let soles = weak<Closure>(1024);
let soleCount: u32 = 1;

export function hasNoSole(code: Code): void {
  code.hasClosure = true;
  code.sole = 0;
}

export function noteSole(fn: Closure): void {
  "use noinline";
  const code = fn.code;
  if (code.hasClosure) return hasNoSole(code);
  code.hasClosure = true;
  if (soleCount === soles.length) {
    const more = weak<Closure>(soleCount * 2);
    for (let i = 0; i < soleCount; i++) more[i] = soles[i];
    soles = more;
  }
  soles[(code.sole = soleCount++)] = fn;
}

function standIn(code: Code, name: string | null = null): Closure {
  const fn = new Closure(realm.functionShape, code, realm.globalScope);
  if (name !== null) fn.name = name;
  fn.isStandIn = true;
  return fn;
}

function isCallOf(f: JS, fn: Closure): boolean {
  return fn === f || (fn.isStandIn && f instanceof Closure && f.code === fn.code);
}

export function isRunning(f: JS): boolean {
  let found = false;
  eachFrame(fn => !(found = isCallOf(f, fn)));
  return found;
}

/** The frames of the host's that are below all others */
export const bottom = { isTicks: false, isReaction: false, called: undefined as JS };

export function asReaction<T>(run: () => T): T {
  bottom.isReaction = true;
  try {
    return run();
  } finally {
    bottom.isReaction = false;
  }
}

/** The async functions that wait for it, one for the other */
function eachWaiting(promise: JS, visit: (fn: Closure, pc: u32) => boolean): void {
  const combined: JS[] = [];
  for (let steps = 0, next = promise; next instanceof JSPromise && steps < 4096; steps++) {
    const waiting = next.firstWaiting();
    if (waiting instanceof Resumable && waiting.fn.code.kind === Kind.AsyncGenerator) return;
    if (waiting instanceof Resumable && (waiting.fn.code.isProgram || waiting.pc < 2 || !visit(waiting.fn, waiting.pc - 2))) return;
    next = waiting?.leadsTo();
    if (waiting instanceof Resumable) continue;
    if (combined.includes(next)) return;
    combined.push(next);
  }
}

/** There is nothing to say about the frame but where it is. `isWithin`: what it calls is in place of the call. */
function callsScript(code: Code, pc: u32, depth: u32, first: u16, isWithin: boolean): boolean {
  "use inline";
  if (code.source.isNative || code.source.isTwin || code.role >= Role.Fields || framesMaking[depth & 0xffff] === Making.Asks) return false;
  if (code.notes?.makesAt != null || code.lastCalls.includes(pc)) return false;
  const at = framePositions[depth & 0xffff];
  return at < IN_COPY ? nativeCalledAt(code, pc, frameBases[depth & 0xffff] + first) === null : nativeAbove(code, pc, depth, first, isWithin) === null;
}

/** For what keeps its registers to itself */
function nativeAbove(code: Code, pc: u32, depth: u32, place: u16, isWithin: boolean): JSObject | null {
  const at = framePositions[depth & 0xffff];
  if (at < IN_COPY || at >= IN_COPY + IN_PLAIT) return isWithin ? null : nativeInCopy(at, depth, null);
  const [it, next] = [nativeOfCopy(code, pc, (isWithin ? 0 : nativesCalled[depth & 0xffff]) || place), isWithin ? 0 : handedAbove(depth) & 0xffff];
  isPassedOn = next !== 0 && isGoBetween(it);
  return isPassedOn ? nativeOfCopy(code, pc, next) : it;
}

let isPassedOn = false;
const handedAbove = (depth: u32): u32 => (handedAt[depth & 0xffff] === framePositions[depth & 0xffff] ? nativesHanded[depth & 0xffff] : 0);

/** After `nativeAbove` */
function furtherAbove(depth: u32, by: JSObject, isWithin: boolean): JSObject | null {
  const at = framePositions[depth & 0xffff];
  return at >= IN_COPY + IN_PLAIT ? nativeInCopy(at, depth, by) : isWithin ? null : handedInCopy(by, (handedAbove(depth) >>> (isPassedOn ? 16 : 0)) & 0xffff);
}

/** How the function at `depth` (-1: it is in place of the call) has been entered by the instruction at `pc`, or by `native`. 0 if there is no telling. */
function entrance(depth: int, caller: Code, pc: u32, native: JSObject | null, isSeen: boolean): u32 {
  if (!isPast && depth >= 0 && framesMaking[depth & 0xffff] !== 0) return MADE;
  const op = pc < caller.ops.length ? opAt(caller, pc) : Op.Call;
  if (op !== Op.New && op !== Op.NewSpread && op !== Op.SuperCall) return caller.notes?.makesAt?.has(pc) === true ? MADE : CALLED;
  return native !== null ? CALLED : isSeen ? MADE : 0;
}

/**
 * Without what is inside the innermost call of `above`, if that is given. Of the functions that stand for native ones, those that others have called.
 * With `rejected`, only those that wait for that. `refused`: a class that has been called, or whose constructor was at `leftAt` when it returned.
 */
export function captureTrace(above: JS, couldNotCall = false, rejected: JSPromise | null = null, otherwise = 0, isAsked = false, refused: Closure | null = null, leftAt = -1): Trace {
  const limit = traceLimit() || otherwise;
  const resumed = runningJob?.inner();
  const first = rejected ?? (limit === 0 ? undefined : resumed?.leadsTo());
  const own = (0 + Math.min(vm.depth * 16 + 2 + (first === undefined ? 0 : 256), limit)) as u32;
  /** Those that wait are counted by themselves, but for `captureStackTrace`. */
  const isApart = otherwise === 0 && rejected === null && (wentOnAt > 0 || (first instanceof JSPromise && first.firstWaiting() !== null));
  const sites = fixed<JS>(own * (isApart ? 4 : 2) + 2, undefined);
  let most = own;
  let count = 0;
  let skips = above !== undefined;
  let isWaiting = false;
  let stays = couldNotCall;
  let firstAsync = -1;
  let isAwaitedByNone = false;
  const add = (fn: Closure, pc: u32, isAsync: boolean): boolean => {
    const isFirm = !fn.code.source.isNative || fn.code.source.isPlace;
    if (isWaiting && isFirm) count++;
    if (isAsync && firstAsync < 0) {
      firstAsync = count = Math.min(count, most);
      if (isApart) most = (count + own) as u32;
    }
    sites[2 * count] = fn;
    sites[2 * count + 1] = pc;
    isWaiting = !isFirm && count < most;
    return isWaiting || count++ < most;
  };
  let twin: Code | null = null;
  let inTwin: u32 = 0;
  let inner: Code | null = null;
  /** The depth of the frame before. */
  let last = -1;
  /** The frame before, if it matters how it has been entered. It is gone if it has been called. */
  let open: Closure | null = null;
  let openAt: u32 = 0;
  let isOpenGone = false;
  /** The frame before is the one to begin below, if it has been entered by `new`. */
  let mayHaveStayed = false;
  const close = (fn: Closure, pc: u32, how: u32): boolean => {
    const it = open!, isMade = how === MADE || (how === 0 && isConstructing(fn, pc, it));
    open = null;
    return (isOpenGone && !isMade) || add(it, openAt | (isMade ? MADE : CALLED), false);
  };
  const addNative = (fn: Closure, pc: u32, depth: u32, first: u16): boolean => {
    const isWithin = fn.code.source.isNative && !fn.code.source.isPlace;
    const [isSeen, at] = [!stays && !isPast && !fn.code.source.isNative, framePositions[depth & 0xffff]];
    const base = at < IN_COPY ? frameBases[depth & 0xffff] + first : -1;
    const isRescued = last < 0 && rescue.thrower !== null;
    const told = isRescued ? rescue.thrower : nativeAbove(fn.code, pc, depth, first, depth === last);
    const native = !isSeen ? null : (told ?? (base >= 0 ? nativeCalledAt(fn.code, pc, base) : null));
    if (open !== null && !close(fn, pc, entrance(depth === last ? -1 : last, fn.code, pc, native, isSeen && (base >= 0 || at >= IN_COPY + IN_PLAIT)))) return false;
    const further = native === null || twin !== null ? null : isRescued ? rescue.further : base >= 0 ? nativeCalledBy(native, fn.code, pc, base) : furtherAbove(depth, native, depth === last);
    const isUntold = native === null && base < 0 && inner !== null && fn.code.lastCalls.includes(pc);
    const isInPlace = native !== null ? isDoneInPlace(native, fn.code, pc, base, inner !== null) : isUntold && isWrittenInPlace(fn.code, pc);
    const deeper = skips || further === null ? null : frameOfNative(further, inner, isAsked && inner === null);
    const shown = skips || isInPlace ? null : native !== null ? frameOfNative(native, inner, isAsked && inner === null, deeper !== null) : twin !== null && !isWithin ? frameOfTwin(twin, inTwin, inner) : null;
    skips &&= native !== above && further !== above;
    if (isWaiting && count === 0 && shown !== null && isUnnamed(native!)) sites[2 * count++] = nativeFrame("", "unknown");
    const inmost = deeper === null ? native : further;
    isWaiting &&= shown === null || inmost === null || (inmost instanceof NativeFunction ? inmost.isOfLanguage : deeper !== null);
    stays ||= isInPlace || (inner !== null && fn.code.notes?.makesAt?.has(pc) === true);
    twin = null;
    if (!fn.code.source.isTwin) inner = fn.code;
    return (deeper === null || add(deeper, 0, false)) && (shown === null || add(shown, isCall(fn.code, pc) ? CALLED : 0, false));
  };
  const isUsual = wentOnAt === 0 && !isPast && !(resumed instanceof Resumable);
  const refusedAt = leftAt < 0 ? OPENING | CALLED : (leftAt < IN_COPY ? leftAt : FIRST) | MADE;
  if (refused !== null && add(refused, refusedAt >>> 0, false)) inner = refused.code;
  const endsWaiting = (code: Code, pc: u32): boolean =>
    code.kind === Kind.AsyncGenerator || (code.kind === Kind.Async && opAt(code, opAt(code, pc) === Op.Here ? pc + 1 : pc) === Op.Fulfil);
  for (let from = vm.depth, isFull = count > most; rejected === null && (!isFull || (isApart && firstAsync < 0)); from = wentOnAt, isFull = true) {
    eachFrame((fn, pc, depth, first) => {
      if (isAwaitedByNone && isLeft(depth)) return false;
      if (isFull && !isLeft(depth)) return (isAwaitedByNone = endsWaiting(fn.code, pc)), true;
      if (isUsual && last >= 0 && !skips && !stays && twin === null && callsScript(fn.code, pc, depth, first, depth === last)) {
        const at = framePositions[depth & 0xffff];
        if (open !== null && !close(fn, pc, entrance(depth === last ? -1 : last, fn.code, pc, null, at < IN_COPY || at >= IN_COPY + IN_PLAIT))) return false;
        inner = fn.code;
        last = depth;
        if (!fn.code.isConstructor || fn.code.isClass) return add(fn, pc, false);
        open = fn;
        openAt = pc;
        isOpenGone = false;
        return true;
      }
      skips &&= !mayHaveStayed || !mayBeNew(fn.code, pc);
      mayHaveStayed = false;
      if (!isPast && framesMaking[depth & 0xffff] === Making.Asks) {
        if (open !== null && !close(fn, 0, CALLED)) return false;
        [last, inner, stays] = [depth, fn.code, false];
        return skips || add(fn, FIRST | MADE, false);
      }
      if (!isLeft(depth) && !addNative(fn, pc, depth, first)) return false;
      const hasLeft = couldNotCall && last < 0 && fn.code.lastCalls.includes(pc);
      last = depth;
      if (fn.code.source.isTwin) return (twin = fn.code), (inTwin = pc), true;
      if (isLeft(depth) && fn.code.kind === Kind.AsyncGenerator) return !(isAwaitedByNone = true);
      if (wentOnAt !== 0) isAwaitedByNone = depth === wentOnAt && !isLeft(depth) && endsWaiting(fn.code, pc);
      else isAwaitedByNone ||= resumed instanceof Resumable && resumed.fn === fn && endsWaiting(fn.code, pc);
      const isGone = fn.code.role >= Role.Fields || (!stays && !fn.code.source.isNative && fn.code.lastCalls.includes(pc));
      stays = false;
      if (!skips && !isLeft(depth) && fn.code.isConstructor && !fn.code.isClass && !fn.code.source.isNative) {
        open = hasLeft && framesMaking[depth & 0xffff] === 0 ? standIn(fn.code) : fn;
        openAt = pc;
        isOpenGone = isGone;
        return true;
      }
      if (!skips && !isGone) return (isLeft(depth) && fn.code.isProgram) || add(hasLeft ? standIn(fn.code) : fn, pc, isLeft(depth));
      const hasBeenGivenUp = isGone && fn.code.role < Role.Fields && (!fn.code.isConstructor || (frames[depth & 0xffff] === fn && framesMaking[depth & 0xffff] === 0));
      mayHaveStayed = hasBeenGivenUp && fn.code.isConstructor && isCallOf(above, fn);
      skips &&= hasBeenGivenUp || !isCallOf(above, fn);
      return true;
    }, true, isFull ? wentOnAt : from);
    if (isFull || count <= most) break;
    open = null;
  }
  if (open !== null && count <= most) close(open, 0, framesMaking[last & 0xffff] !== 0 ? MADE : CALLED);
  isWaiting = false;
  const lowest = last < 0 && rejected === null && !skips && count < most ? withoutFrame(resumed === undefined ? bottom.called : resumed.calls(), TDZ) : null;
  const ofLowest = lowest instanceof NativeFunction && lowest.name !== "" ? frameOfNative(lowest, null, isAsked) : null;
  if (ofLowest !== null) add(ofLowest, 0, false);
  if (!skips && !isAwaitedByNone && (count <= most || (isApart && firstAsync < 0))) eachWaiting(first, (fn, pc) => fn.code.source.isNative || add(fn, pc, true));
  if (isApart && firstAsync >= 0) {
    count = Math.min(count, most);
    most = (count + own - firstAsync) as u32;
  }
  isWaiting = false;
  if (bottom.isReaction && !skips && count < most) add(nativeFrame("", "unknown"), 0, false);
  isWaiting = false;
  if (bottom.isTicks && !skips && count < most) add(nativeFrame("processTicksAndRejections", "native:7:39"), 0, false);
  if (count > 0 && count <= most) copyFixed(sites, 2 * count, sites, 2 * count - 2, 2);
  const trace = new Trace("", sites, Math.min(count, most) as u32);
  trace.isDisabled = limit === 0;
  trace.hasMissed = skips;
  trace.isOfLoop = count === 0 && runningJob === null && vm.depth === 0;
  if (firstAsync >= 0) trace.firstAsync = firstAsync;
  if (count > 0) (recent ??= weak<Trace>(RECENT))[made++ & (RECENT - 1)] = trace;
  return trace;
}

const RECENT = 1024;
let recent: Weak<Trace> | null = null;
let made: u32 = 0;

/** The latest traces do not keep their functions alive. */
export function besideTraces(collect: () => void): void {
  const all = recent;
  if (all === null) return collect();
  let room = 0;
  for (let i = 0; i < RECENT; i++) room += (all[i]?.length ?? -1) + 1;
  const held = weak<Closure>(room as u32);
  for (let i = 0, at = 0; i < RECENT; i++) at += all[i]?.letGo(held, at) ?? 0;
  collect();
  for (let i = 0; i < RECENT; i++) all[i]?.takeBack(held);
}

/** An error that the host has made by itself tells who has been waiting. */
export function referToWaiting(e: ErrorObject, rejected: JSPromise): void {
  if (e.trace?.isEmpty !== true || e.trace.isFinal) return;
  const trace = captureTrace(undefined, false, rejected);
  if (!trace.isEmpty) e.trace = trace;
}

/** No frame has seen it go by. */
export function placeLate(thrown: JS): void {
  if (!(thrown instanceof ErrorObject) || thrown.trace !== null) return;
  const trace = captureTrace(undefined);
  if (!trace.isEmpty) thrown.trace = trace;
}

export function leaveWithoutPlace(e: ErrorObject): void {
  const none = new Trace("", NO_SLOTS, 0);
  none.isFinal = true;
  e.trace = none;
}

/** Whether anybody has been */
export function preferWaiting(e: ErrorObject, rejected: JSPromise): boolean {
  const trace = captureTrace(undefined, false, rejected);
  if (trace.isEmpty || e.shape.find("stack") >= 0) return false;
  e.trace = trace;
  e.stack = EMPTY;
  return true;
}

function speaksForItself(code: Code, pc: u32): boolean {
  const op = opAt(code, pc);
  return op === Op.New || op === Op.NewSpread || op === Op.ArraySpread || quoteAt(code, pc).startsWith("{");
}

export function referToInnermost(e: ErrorObject): void {
  const isAsByNative = e.about === About.Missing || e.about === About.Evaluating || e.about === About.NotIterable;
  const isPassedOn = e.about === About.Missing || e.about === About.Evaluating || e.about === About.RightSide;
  const isAboutList = (e.slot(e.shape.find("message")) as string).startsWith("second argument to Function.prototype.apply");
  let isForField = false;
  eachFrame((fn, pc) => {
    if (isPassedOn && fn.code.role >= Role.Fields && !fn.code.source.isInternal && !speaksForItself(fn.code, pc)) return (isForField = true);
    const hasLeft = fn.code.lastCalls.includes(pc) && !isWrittenInPlace(fn.code, pc) && !(isAboutList && quoteAt(fn.code, pc).includes(".apply("));
    if (isAsByNative && !fn.code.source.isNative && hasLeft) return true;
    if (!isAsByNative || !fn.code.source.isNative) referToCode(e, fn.code, pc, traceLimit() > 0, isForField);
    else if (e.about === About.NotIterable) e.setSlot(e.shape.find("message"), "Type error");
    else return true;
    return false;
  });
  e.about = About.Nothing;
}

/** The innermost that does not belong to the host */
export function runningSource(): Source | null {
  let found: Source | null = null;
  eachFrame(fn => (found = fn.code.source.isInternal ? null : fn.code.source) === null);
  return found;
}

/** The same, with the place in it */
export function runningSite(): Site | null {
  let found: Site | null = null;
  eachFrame((fn, pc) => (found = fn.code.source.isInternal ? null : new Site(fn, sourcePosition(fn.code, pc), false, pc, false)) === null);
  return found;
}

/** What is running, if that is told without more ado */
export function codeInCopy(): Code | null {
  const depth = (vm.depth = vm.depth), at = framePositions[depth & 0xffff];
  if (at < IN_COPY || depth <= Math.max(floor, ahead.depth) || frames[depth & 0xffff]?.code.lessons != null) return null;
  const code = callInCopy(at - IN_COPY)?.code;
  return code === undefined || code.source.isTwin ? null : code;
}

export function runningFunction(): Closure | null {
  let found: Closure | null = null;
  eachFrame(fn => (found = fn) === null);
  return found;
}

/** Runs no code, and looks no further than that many objects. */
function quietly(from: ErrorObject, key: Atom, depth: int): JS | Empty {
  const internal = from.internal(key);
  if (internal !== null) return internal;
  for (let o: JSObject | null = from; o !== null && (o.flags & O.Exotic) === 0 && depth-- > 0; o = o.shape.proto) {
    const slot = o.shape.find(key);
    if (slot < 0) continue;
    const v = o.slot(slot);
    return (o.shape.flagsAt(slot) & P.Accessor) !== 0 || v instanceof JSObject ? EMPTY : v;
  }
  return EMPTY;
}

export function headline(name: string, message: string): string {
  return name === "" ? message : message === "" ? name : concat(concat(name, ": "), message);
}

/** The frames are left out if it gets too long, and then the name. */
export function stackOf(name: string, message: string, frames: string): string {
  if (name.length + message.length + 2 > MAX_STRING_LENGTH) return message;
  const head = headline(name, message);
  return head.length + frames.length > MAX_STRING_LENGTH ? head : concat(head, frames);
}

export function nameNearby(o: ErrorObject): string {
  const name = quietly(o, "name", 2);
  return name === EMPTY || name === undefined ? "Error" : toStr(name);
}

export function stackText(o: JSObject, trace: Trace | null): string {
  const frames = trace?.toString() ?? "";
  if (!(o instanceof ErrorObject)) return "Error" + frames;
  const shown = nameNearby(o);
  const message = quietly(o, "message", 1);
  const unparsed = o.unparsed === null || !conventions.errorsOwnStacks || trace?.isFinal === true ? "" : "\n    at <parse> (" + o.unparsed.path + ":" + o.unparsed.line + ")";
  return stackOf(shown, message === EMPTY ? "" : toStr(message), unparsed + frames);
}

/** By depth: where they start, and how many they are. */
const notedArguments = fixed<u32>(2 * 65536, 0);

export function noteArguments(depth: u16, args: Args): void {
  notedArguments[2 * depth] = args.base;
  notedArguments[2 * depth + 1] = args.length;
}

function argumentsOf(f: Closure): JS {
  let depth = 0;
  eachFrame((fn, pc, at) => (depth = fn === f ? at & 0xffff : 0) === 0);
  if (depth === 0 || !f.code.notesArguments) return null;
  return copyOfArguments(new Args(notedArguments[2 * depth], notedArguments[2 * depth + 1]), f);
}

/** `caller` and `arguments` of `Function.prototype`, which only throw for the functions that the old editions did not have. */
export class LegacyAccessor extends Accessor {
  constructor(
    getter: JS,
    setter: JS,
    private readonly isCaller: boolean,
  ) {
    super(getter, setter);
  }

  appliesTo(f: JS): boolean {
    return f instanceof Closure && f.code.isConstructor && !f.code.isStrict;
  }

  valueFor(f: JS): JS {
    if ((f as Closure).code.source.isCompiled) return null;
    if (!this.isCaller) return argumentsOf(f as Closure);
    let caller = null as Closure | null;
    let isPast = false;
    eachFrame(fn => {
      if (isPast && !fn.code.isEval) caller = fn;
      isPast ||= isCallOf(f, fn);
      return caller === null;
    });
    return caller !== null && caller.code.isPlain && !caller.code.isResumable && !caller.code.isStrict && !caller.code.runsOnce && !caller.isStandIn ? caller : null;
  }
}
