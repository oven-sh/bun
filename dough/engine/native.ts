"use dough";
import { forgetBirthsOfLists, noteCopies, noteFirstUse, takeBack, throughGate } from "./index.ts";
import { isForAll, Kept, reserveFor, Reservation, isLookedInto } from "./index.ts";
import { areAllGivenUp, callInPlait, firstRealm, hasNoSole, IN_PLAIT, inPieces, PIECE } from "./index.ts";
import { isMainThread } from "node:worker_threads";
import { addedText, check, excused, firstAddedText, fixed, getenv, isPreserved, isSpecialized, loadAddition, takesAdditions, withUtf8 } from "dough";
import { wyhash } from "../bun/hash/wyhash.ts";
import { Args, attempt, Closure, Code, compile, countedCall, askLessOften, giveUpCopies, countedResumption, findCopiesOfPatterns, forgetLayouts, generations, HANDED_OVER } from "./index.ts";
import { interpret, isGlance, isReady, madeWhatWasMissing, placeOfNative, isTiered, JSObject, needsOf, observing, profilePath, realm, relyOnBuiltins, renumberPromises, Resumable } from "./index.ts";
import { announceFile, announceFunction, isMadeUp, breakPromise, CALLS_EACH, callsDelivered, catchUp, fitsLine, ScopeInfo } from "./index.ts";
import { allOf, Born, discard, moveOut, takeOff, INDIRECTLY, expectAgain, fitByFinal, countGivenUp, isGivenUp, countCopiesTo, discardAll, giveUpAllStages, loseAllCopies, loseCopy, setCopiesAside, isLostCopy, lostCopies, NO_COLUMN, numberIn, leaveUncounted, numberBirths, startsOf, trial, waysBack, Op, opAt, placeOfBirth, setTop, Source, startObserving, vm } from "./index.ts";
import { dropPlaitsBy, countOfLines, Embedded, numberOfDigest, imaging, lineOf, numbersFor, Pending, noteMade, Page, spelled, watch, writing } from "./index.ts";
import type { Entry, JS, Key } from "./index.ts";
import { loadOwnAddition } from "./own-addition.ts";

/** The compiler replaces these two when it specializes the interpreter for a program. */
export function nativeEntry(i: int): Entry | null {
  "use replaceable";
  return null;
}

function textInProgram(i: int): string | null {
  "use replaceable";
  return null;
}

/** `first` tells the addition. */
export function embeddedText(i: int, from: int = 0, to: int = 0x7fffffff, first: int = firstAddedText()): string | null {
  "use standstill";
  return first >= 0 ? addedText(first + i, from, to) : (textInProgram(i)?.slice(from, to) ?? null);
}

function placeOf(code: Code, role: int): string {
  return code.source.path + ":" + code.start + ":" + role;
}

export function digest(text: string): string {
  return withUtf8(text, digestOfUtf8);
}

export function digestOfUtf8(bytes: Uint8Array): string {
  return wyhash(0n, bytes).toString(36);
}

export function digestOf(source: Source): string {
  return (source.digest ||= digest(source.site + source.text));
}

/** What copies know of it they have from the text of another file. */
export function originOfImport(code: Code, hops: int): string {
  const i = code.imports[-1 - hops], from = i.from;
  return from === null ? "" : digestOf(from) + " " + i.index;
}

export const GLOBALLY = "globally";

/** Of a direct eval. */
export function siteOf(caller: Code, pc: int): string {
  return placeOf(caller, caller.ops.length) + ":" + pc + ":" + digestOf(caller.source);
}

function hashOf(code: Code): i32 {
  let hash = 0;
  for (const unit of code.ops) hash = (Math.imul(hash, 31) + unit) | 0;
  if (!code.source.folds) return hash;
  const plain = [...code.constants].map(k => (typeof k === "string" ? k.length + k : typeof k === "number" ? String(k) + Number(Object.is(k, -0)) : ""));
  return (hash + numberOfDigest(digest(plain.join()))) | 0;
}

function fingerprint(code: Code, role: int, hash: i32): string {
  return placeOf(code, role) + "#" + code.ops.length + ":" + hash + ":" + digestOf(code.source);
}

const addition = isMainThread ? getenv("DOUGH_LOAD") : undefined;
if (addition !== undefined && !excused(() => loadAddition(addition))) console.error(addition + " was not made for this program");
if (addition !== undefined || (isMainThread && takesAdditions() && !isPreserved() && profilePath === undefined && loadOwnAddition())) generations.current = 1;
if (embeddedText(Embedded.Last) !== null) renumberPromises();

/** There are no copies for the others. */
export function isOfFirstRealm(fn: Closure): boolean {
  return fn.realm === firstRealm && realm === firstRealm;
}

/** How many functions the addition knows, or -1 if that has not been asked. */
let known = -1;

/** Twice its place in the tables, and one more if it will be called, to go by the profile. Or -1. */
function entryFor(fingerprint: string): int {
  return numbersFor(Embedded.Names, fingerprint).at(0) ?? -1;
}

function isHot(inner: Code, pending: Pending): boolean {
  return pending instanceof Page && pending.isCurrent() ? pending.entry % 2 === 1 : numbersFor(Embedded.Names, placeOf(inner, inner.role)).length > 0;
}

/** Each generation goes on counting where the last one has stopped. */
let firstNumber = 0;
let firstCall = 0;
/** By function: where the copy of its first piece is, and where they all start. */
const cuts = new Map<int, Gc<u32[]>>();

function index(): int {
  const text = embeddedText(Embedded.Cuts);
  if (text === null) return 0;
  const [firsts, ...pieces] = text.split("\n").map<Gc<u32[]>>(line => line.split(",").map<u32>(n => Number(n) >>> 0));
  [firstNumber, firstCall] = firsts;
  cuts.clear();
  for (const line of pieces) cuts.set(line[0], line.slice(1));
  return countOfLines(Embedded.Needs);
}

export class Compiled {
  constructor(
    readonly code: Code,
    readonly role: int,
    private readonly hash: i32,
  ) {}

  private spelled = "";

  get fingerprint(): string {
    return (this.spelled ||= fingerprint(this.code, this.role, this.hash));
  }

  /** It tells most functions apart. */
  get brief(): string {
    return ((this.hash ^ Math.imul(this.code.start, 40503)) >>> 0).toString(36);
  }

  /** See `entryFor`. */
  entry = -1;
}

/** For those who want to know: all the code that there is. */
export const compiled: Compiled[] = [];
const bySerial = new Map<int, Compiled>();
let lastSerial = 0;
/** What an addition knows that a session can go on from has the number that it has there. */
let isNumberedByCopies = false;

export function compiledAs(serial: int): Compiled | undefined {
  return bySerial.get(serial);
}

function giveSerial(c: Compiled): void {
  const i = isNumberedByCopies ? c.entry >> 1 : -1;
  const given = i >= 0 ? i + 1 : isFollowing || named.size > 0 ? numberGivenTo(c) : 0;
  c.code.serial = given !== 0 && !bySerial.has(given) ? given : isFollowing ? 0 : ++lastSerial;
  if (c.code.serial !== 0) bySerial.set(c.code.serial, c);
  else if (!unnamed.has(withoutCode(c.fingerprint))) unnamed.set(withoutCode(c.fingerprint), c);
}

/** While a shadow talks to the compiler, the numbers are those that it gives. */
let isFollowing = false;
const named = new Map<string, string>();
const unnamed = new Map<string, Compiled>();
/** By path: where they start. Copies take for granted that they have been compiled, if what is around them has. */
const wanted = new Map<string, Gc<Set<int>>>();

function withoutCode(fingerprint: string): string {
  return fingerprint.slice(0, fingerprint.lastIndexOf("#")) + fingerprint.slice(fingerprint.lastIndexOf(":"));
}

function numberGivenTo(c: Compiled): int {
  const line = named.get(withoutCode(c.fingerprint));
  if (line === undefined) return 0;
  if (!line.endsWith(" " + c.fingerprint)) giveUpCopies();
  return parseInt(line) | 0;
}

function isWanted(inner: Code): boolean {
  return wanted.get(inner.source.path)?.has(inner.start) === true;
}

export function followNumbers(): void {
  isFollowing = true;
}

/** A number and a fingerprint on each line */
export function learnNumbers(lines: string[]): void {
  const before = named.size;
  for (const line of lines) {
    const serial = parseInt(line) >>> 0, fingerprint = line.slice(line.indexOf(" ") + 1), key = withoutCode(fingerprint), c = unnamed.get(key);
    if (bySerial.has(serial) || named.has(key)) continue;
    if (c !== undefined) {
      unnamed.delete(key);
      if (c.fingerprint !== fingerprint) return giveUpCopies();
      bySerial.set((c.code.serial = serial), c);
      continue;
    }
    named.set(key, line);
    const end = fingerprint.lastIndexOf(":", fingerprint.lastIndexOf("#")), start = fingerprint.lastIndexOf(":", end - 1), path = fingerprint.slice(0, start);
    if (!wanted.has(path)) wanted.set(path, new Set<int>());
    wanted.get(path)!.add(Number(fingerprint.slice(start + 1, end)) | 0);
  }
  if (named.size > before) for (const c of compiled.slice()) compileAll(c.code, isWanted);
}

export function lastNumber(): int {
  return lastSerial;
}

export function goOnNumbering(from: int): void {
  isFollowing = false;
  lastSerial = Math.max(lastSerial, from);
  unnamed.clear();
  for (const c of compiled) if (c.code.serial === 0) giveSerial(c);
}

/** All from that place in `compiled` on */
export function takeCompiled(from: int): Compiled[] {
  const all = compiled.splice(from);
  for (const c of all) bySerial.delete(c.code.serial);
  return all;
}

/** Of the addition, if a session can go on from it. */
export function nameOfPlan(): string {
  const text = embeddedText(Embedded.Cuts) ?? "";
  return text.slice(0, (text + "\n").indexOf("\n")).split(",").at(2) ?? "";
}

/** Nothing has been observed yet. */
export function numberByCopies(): void {
  known = index();
  isNumberedByCopies = true;
  lastSerial = known;
  bySerial.clear();
  for (const c of compiled) c.entry = entryFor(c.fingerprint);
  for (const c of compiled) giveSerial(c);
}

let kept: (Entry | null)[] | null = null;

/** The table is about to be replaced. */
export function keepEntries(): void {
  "use standstill";
  const count = [...cuts.values()].reduce<int>((most, cut) => Math.max(most, cut[0] + cut.length), 4 * Math.max(known, 0));
  const all: (Entry | null)[] = [];
  for (let i = 0; i < count; i++) all.push(nativeEntry(i));
  kept = all;
}

function entryAt(i: int): Entry | null {
  return imaging.isOn ? null : copyAt(i);
}

function copyAt(i: int): Entry | null {
  return kept === null ? nativeEntry(i) : kept[i];
}
export const watching = { isOn: profilePath !== undefined || isTiered, takesNotes: profilePath !== undefined || isTiered, hasMissed: false, isLazy: isTiered || isGlance, notesReads: false };
const adopted = new Set<int>();

export const MODULES_USED = "modules of WebAssembly";
/** What engine/wasm has to say: for a profile that is written there, and when there is a new addition. */
export const modules: { used: (path: string) => string[]; findCopies: () => void; look: () => void; end: () => void; pause: number; census: i32; areTiered: boolean; reserved: number } =
  { used: path => [], findCopies: () => {}, look: () => {}, end: () => {}, pause: Infinity, census: 0, areTiered: false, reserved: 0 };

let hasCopies: boolean | null = null;

export function marksLoops(): boolean {
  return watching.isOn || (hasCopies ??= embeddedText(Embedded.Last) !== null);
}

let tokens: i32 = 0;

function nextToken(): u8 {
  const once = Math.imul((tokens = (tokens + 1) | 0), 0x2c1b3c6d);
  return (Math.imul(once ^ (once >>> 13), 0x297a2d39) >>> 16) & 255;
}

const echoes = { one: 0 as u8, two: 0 as u8, four: 0 as u8 };

/** No. A copy writes what follows once for all the ways that lead here. */
function staysApart(token: u32): boolean {
  "use noinline";
  return token > 0x7fffffff;
}

/** Where a call goes, the processor guesses from how the tests ahead of it have come out. */
export function spell(code: Code): void {
  "use inline";
  const token = code.token;
  if ((token & 1) !== 0) echoes.one = token;
  if (isSpecialized() && staysApart(token)) echoes.one = 0;
  if ((token & 2) !== 0) echoes.two = token;
  if (isSpecialized() && staysApart(token)) echoes.one = 0;
  if ((token & 4) !== 0) echoes.four = token;
  if (isSpecialized() && staysApart(token)) echoes.one = 0;
}

export function setEntry(code: Code, entry: Entry): void {
  code.token ||= nextToken();
  code.entry = entry;
  if (code.isPlain) code.call = entry;
  // The next call puts what has been woven in its place.
  if (code.entry === interpret && code.cloth !== null) code.chill = Math.max(code.chill, 1) | 0;
  if (code.hosts !== null && code.entry !== interpret && code.entry !== countedCall && code.entry !== code.cloth && code.entry !== throughGate) moveOut(code);
}

function onceReady(fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined, co: Resumable | null): JS {
  do if (isReady(fn)) return fn.code.entry(fn, self, args, newTarget, co);
  while (madeWhatWasMissing());
  if (!isTiered) return fn.code.general(fn, self, args, newTarget, co);
  askLessOften(fn.code);
  return countedCall(fn, self, args, newTarget, co);
}

function againOnceReady(fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined, co: Resumable | null): JS {
  const top = vm.top;
  setTop(top + fn.code.registers);
  isReady(fn);
  setTop(top);
  return HANDED_OVER;
}

const codes = new Map<int, Code>();

export class CallInCopy implements Value {
  constructor(
    readonly code: Code,
    readonly pc: u32,
    /** Where its closure is found, or 0. */
    readonly only: u32,
    /** The call that it stands in the place of, or 0. */
    readonly around: u32,
    readonly fn: Closure | null = null,
    /** The `place` of the native function that runs there, or 0 */
    readonly native: u16 = 0,
  ) {}
}

const NUMBERS = 5;
/** One more than the number of each, and what `CallInCopy` has. */
const recentCalls = new Uint32Array(256 * NUMBERS);
const codeOfCalls = fixed<Code | null>(256, null);

const DIGITS = 6;
const EACH_CALL = NUMBERS * DIGITS;

export function spellCall(numbers: number[]): string {
  return numbers.map(n => spelled(n, DIGITS)).join("");
}

/** Of the additions before the last one. */
let formerCalls = "";

/** There is going to be another one. */
export function keepCalls(): void {
  formerCalls = formerCalls.slice(0, EACH_CALL * firstCall) + (embeddedText(Embedded.Calls) ?? "");
}

function numbersOfCall(i: u32): number[] {
  if (i >= CALLS_EACH) return callsDelivered(i).slice(NUMBERS * (i % CALLS_EACH), NUMBERS * ((i % CALLS_EACH) + 1));
  const from = EACH_CALL * (i - firstCall);
  const text = from < 0 ? formerCalls.slice(EACH_CALL * i, EACH_CALL * (i + 1)) : embeddedText(Embedded.Calls, from, from + EACH_CALL)!;
  const all: number[] = [0, 0, 0, 0, 0];
  for (let k = 0; k < EACH_CALL; k++) all[Math.trunc(k / DIGITS)] = all[Math.trunc(k / DIGITS)] * 64 + text.charCodeAt(k) - 48;
  return all;
}

function readCall(i: u32): Code {
  "use noinline";
  const [id, pc, only, around, serial] = numbersOfCall(i);
  recentCalls.set([i + 1, pc, only, around, serial === 0 ? 0 : Math.max(placeOfNative(serial >>> 0), 0)], (i & 255) * NUMBERS);
  return (codeOfCalls[i & 255] = codes.get(id as int) ?? compiledAs(id as int)!.code);
}

export function callInCopy(i: u32): CallInCopy | null {
  if (i >= IN_PLAIT) return callInPlait(i);
  const at = (i & 255) * NUMBERS;
  const code = (recentCalls[at] === i + 1 ? codeOfCalls[i & 255] : null) ?? readCall(i);
  return new CallInCopy(code, recentCalls[at + 1], recentCalls[at + 2], recentCalls[at + 3], null, recentCalls[at + 4] & 0xffff);
}

export function useCopies(code: Code, number: int): void {
  if ((codes.get(number) ?? code) !== code) {
    hasNoSole(code);
    recentCalls.fill(0);
  }
  codes.set(number, code);
  code.id = number;
  if (areWithheld || number % DENIED === 0) return withhold(code);
  if (code.isPlannedAnew) return code.arrival?.use(code);
  code.observed?.leave();
  const i = number - 1 - firstNumber;
  code.entryInUse = isTiered && entryAt(i) === entryAt(i + known) ? null : entryAt(i);
  code.general = entryAt(i + known) ?? interpret;
  code.isNative = entryAt(i) !== null;
  code.beginsAnew = false;
  setEntry(code, code.entryInUse ?? (isTiered && entryAt(i + known) !== null ? countedCall : interpret));
  if (entryAt(i + known) !== null) lookAtNext(code);
  code.reentry = entryAt(i + 2 * known) ?? (isTiered ? countedCall : null);
  code.isOutgrown ||= code.cloth !== null && code.ops.length > PIECE;
  code.resumed = entryAt(i + 3 * known) ?? (isTiered && entryAt(i + known) !== null ? countedResumption : interpret);
  const cut = cuts.get(i);
  if (cut === undefined || imaging.isOn) return;
  code.more().cuts = cut.slice(1);
  code.more().pieces = code.cuts.map((_, k) => entryAt(cut[0] + k));
  code.reentry = inPieces;
}

function compileAll(code: Code, isWanted: (inner: Code, pending: Pending) => boolean): void {
  for (let i = 0; i < code.functions.length; i++) {
    const inner = code.functions[i], pending = inner.pending;
    if (pending === null || !isWanted(inner, pending)) continue;
    attempt(
      () => compile(inner, pending),
      () => void (watching.hasMissed = true),
    );
  }
}

export function compileWhatIsIn(code: Code): void {
  compileAll(code, () => true);
}

let hasStarted = false;
let relies = false;
let evalsToWatch = 4096;

function isWorthWatching(evaluated: Code): boolean {
  return (evaluated.functions.length + evaluated.at.evals.size > 0 || evaluated.starts.some(pc => opAt(evaluated, pc) === Op.Loop)) && --evalsToWatch > 0;
}

/** `entry`: what `entryFor` would say, or less than -1. */
export function adoptNative(code: Code, role: int, entry: int = -2): void {
  const starts = imaging.isOn ? code.starts.splice(0) : null;
  if (!relies && marksLoops()) {
    relies = true;
    relyOnBuiltins();
  }
  if (starts === null || !isForAll) adoptOrObserve(code, role, entry);
  else if (watching.isOn) unadopted.set(code, new Unadopted(role, hashOf(code), starts.slice()));
  if (starts !== null) watch(code, starts);
}

class Unadopted extends Kept {
  constructor(
    private readonly role: int,
    private readonly hash: i32,
    private readonly starts: Gc<u32[]>,
  ) {
    super();
  }

  fill(code: Code): void {
    code.pending = null;
    if (code.untold === null) code.starts.push(...this.starts);
    adoptOrObserve(code, this.role, -2, this.hash);
  }

  place(code: Code): void {}
}

class Unnumbered extends Kept {
  fill(code: Code): void {}

  place(code: Code): void {}

  tell(code: Code): void {
    code.untold = null;
    shut.get(code)?.forEach(pc => void (code.ops[pc] = Op.Loop));
    shut.delete(code);
    code.starts = startsOf(code);
    numberBirths(code);
  }
}

const unnumbered = new Unnumbered();
const shut = new Map<Code, Gc<int[]>>();

/** There is nothing to go back to, and cloths and plaits are better without. */
function shutWaysBack(code: Code): void {
  const all: Gc<int[]> = [...waysBack(code)].filter(pc => pc > 0);
  for (const pc of all) code.ops[pc] = Op.Here;
  code.chill = (code.chill - all.length) | 0;
  if (watching.isOn) shut.set(code, all);
}

/** As it was before it was observed */
export function conceal({ code, entry }: Compiled): void {
  if (code.untold !== null || watching.takesNotes) return;
  forgetBirthsOfLists(code);
  code.untold = unnumbered;
  if (entry < 0 && code.ops.length > PIECE) shutWaysBack(code);
}

const unadopted = new Map<Code, Unadopted>();

/** Which addition there is going to be is not known yet. */
export function adoptWhenCalled(all: Code[]): void {
  for (const code of all) code.pending = unadopted.get(code) ?? null;
  unadopted.clear();
}

function canBeNamed(source: Source): boolean {
  return (source.fitsLine ||= fitsLine(source.path + source.base)) && fitsLine(source.site);
}

let madeUpToKeep = 1000;

function isOnRecord(source: Source): boolean {
  return (source.isOnRecord ||= source.isInternal ? !source.isTwin : isMadeUp(source) && madeUpToKeep > 0 && madeUpToKeep-- > 0);
}

function adoptOrObserve(code: Code, role: int, entry: int, hash: i32 | null = null): void {
  if (writing.isOn) noteMade(code);
  if (!hasStarted && isTiered && nameOfPlan() !== "") numberByCopies();
  hasStarted = true;
  if (realm !== firstRealm || isLookedInto(code.source) || (isGlance && code.source.isInternal)) return;
  if (!watching.isOn) {
    if (known < 0) known = index();
    if (known === 0) return;
    const found = entry < -1 ? entryFor(fingerprint(code, role, hashOf(code))) : entry;
    if (code.ops.length > PIECE && !writing.isOn && (found < 0 || !canBeReentered(found >> 1))) shutWaysBack(code);
    return adopt(code, found);
  }
  if (code.isEval && !isWorthWatching(code)) code.source.site = "";
  if ((entry < -1 && !canBeNamed(code.source)) || (isTiered && !isOnRecord(code.source))) return;
  if ((isTiered || code.isEval) && code.source.head < 0 && code.source.site === "" && code.source.path.startsWith("file://") && !code.source.isTwin) return;
  for (const inner of code.functions) inner.source.isOnRecord ||= code.source.isOnRecord;
  const c = new Compiled(code, role, hash ?? hashOf(code));
  if (known < 0) known = index();
  c.entry = entry >= -1 || known === 0 ? Math.max(entry, -1) : entryFor(c.fingerprint);
  compiled.push(c);
  giveSerial(c);
  if (code.untold === null && !imaging.isOn && !isGlance && (!isTiered || (trial > 0 && watching.takesNotes))) check(startsOf(code).join() === code.starts.join());
  if (code.untold === null && !watching.takesNotes) code.untold = unnumbered;
  if (code.untold === null) numberBirths(code);
  else if (code.untold === unnumbered) numberBirths(code, [Op.New, Op.NewObject]);
  if ((observing.isOn && !isTiered) || isGlance) startObserving(code);
  if (!isTiered) return watching.isLazy ? undefined : compileAll(code, () => true);
  noteFirstUse(c);
  if (code.isProgram && code.source.printedAs === 0) announceFile(code.source);
  else if (code.end - code.start > LARGE_FUNCTION && !isMadeUp(code.source) && code.source.printedAs === 0) announceFunction(c.fingerprint);
  interpretOnly(code);
  if (c.entry < 0) leaveUncounted(code);
  if (c.entry < 0 && code.untold === unnumbered && code.ops.length > PIECE) shutWaysBack(code);
  adopt(code, c.entry);
  if (wanted.size > 0) compileAll(code, isWanted);
  catchUp(code);
}

const LARGE_FUNCTION = 10000;

export function lookAtNext(code: Code): void {
  if (!observing.countsDetours) code.looksUpTo = Math.min(code.handed + 256, 0xffffffff) >>> 0;
}

export function interpretOnly(code: Code): void {
  takeOff(code);
  code.id = 0;
  code.isNative = code.beginsAnew = false;
  code.needs = code.arrival = null;
  setEntry(code, interpret);
  code.reentry = countedCall;
  code.general = code.resumed = interpret;
  if (code.cuts.length > 0) code.more().cuts = [];
  code.patience = code.wait = code.due = 0;
  lookAtNext(code);
}

let areWithheld = false;
/** For tests: one in so many goes without. */
const DENIED = Number(getenv("DOUGH_DENY") ?? Infinity);
let areAbandoned = false;
export let areSomeFitted = false;

export function areStillFitted(): boolean {
  return areSomeFitted && !areAllGivenUp;
}

function withhold(code: Code): void {
  const { id, needs } = code;
  code.entryInUse = null;
  interpretOnly(code);
  leaveUncounted(code, 8);
  code.id = id;
  code.needs = needs;
}

/** Those that are running leave as soon as they would rely on anything. */
export function withholdCopies(): void {
  areWithheld = true;
  countCopiesTo(Number(embeddedText(Embedded.Last)!.split(",")[4]) >>> 0);
  setCopiesAside(true);
  for (const code of codes.values()) withhold(code);
  discardAll();
}

export function restoreCopies(): void {
  if (areAbandoned) return;
  areWithheld = false;
  setCopiesAside(false);
  discardAll();
  offerAllCopies();
  if (lostCopies.times > 0) lostCopies.times++;
}

export function abandonCopies(): void {
  const wereInUse = !areWithheld;
  areWithheld = areAbandoned = true;
  loseAllCopies();
  forgetLayouts();
  giveUpAllStages();
  planBirthsAgain();
  for (const c of compiled) c.entry = -1;
  for (const { code } of wereInUse ? compiled : []) withhold(code);
  for (const { code } of compiled) code.needs = null;
  if (wereInUse) discardAll();
}

/** There is a new addition. */
export function adoptAll(): void {
  forgetLayouts();
  findCopiesOfPatterns();
  modules.findCopies();
  adopted.clear();
  known = index();
  const before = compiled.slice();
  for (const c of before) interpretOnly(c.code);
  for (const c of before) adopt(c.code, (c.entry = entryFor(c.fingerprint)));
  expectAgain();
}

/** In plans: less the position of an instruction that makes a scope. */
export const SCOPES = -1024;

/** The promise that there is only one, or -1 if copies do not count them. */
function expectScopes(info: ScopeInfo, once: i32): void {
  if (once < 0 && info.isRelied) dropPlaitsBy(info);
  if (once < 0) info.made = 2;
  info.once = Math.max(once, 0);
  if (info.made === 2) breakPromise(info.once);
}

function planBirths(code: Code, i: int): void {
  const line = lineOf(Embedded.Births, i);
  if (line !== "") arrangeBirths(code, line.split(",").map<int>(n => Number(n) | 0));
}

/** Of the copy for calls, or of the one for loops */
export function isLost(code: Code, forLoops: boolean): boolean {
  if (lostCopies.times === 0 || areAbandoned || code.id <= firstNumber || code.id > firstNumber + known || code.isPlannedAnew) return false;
  return isLostCopy(numberIn(Embedded.Copies, 2 * (code.id - 1 - firstNumber) + (forLoops ? 1 : 0)) - 1);
}

export function loseCopiesOf(code: Code): void {
  if (areAbandoned || code.id <= firstNumber || code.id > firstNumber + known || code.isPlannedAnew) return;
  for (const forLoops of [0, 1]) loseCopy(numberIn(Embedded.Copies, 2 * (code.id - 1 - firstNumber) + forLoops) - 1);
}

let plannedWithout = 0;

export function planBirthsAgain(): boolean {
  if (plannedWithout === countGivenUp()) return false;
  plannedWithout = countGivenUp();
  for (const { code, entry } of compiled) {
    if (isLost(code, false) || isLost(code, true)) discard(code);
    const line = entry < 0 ? "" : lineOf(Embedded.Births, entry >> 1), all = line === "" ? [] : line.split(",").map<int>(n => Number(n) | 0);
    const some = all.flatMap<int>((at, k) => (k % 2 === 0 && at > SCOPES && isGivenUp(all[k + 1] - Born.Fits) ? [at, all[k + 1]] : []));
    if (some.length > 0) arrangeBirths(code, some);
  }
  return true;
}

export function arrangeBirths(code: Code, all: int[]): void {
  if (code.cloth !== null || code.hosts !== null) discard(code);
  for (let k = 0; k < all.length; k += 2) {
    if (all[k] > SCOPES && isGivenUp(all[k + 1] - Born.Fits)) all[k + 1] = Born.Somewhere;
    areSomeFitted ||= all[k] > SCOPES && all[k + 1] > Born.Fits;
    if (all[k] === INDIRECTLY) code.born = all[k + 1] & 0xffff;
    if (all[k] <= SCOPES) expectScopes(code.constants[code.ops[SCOPES - all[k] + 1]] as ScopeInfo, all[k + 1] | 0);
    if (all[k] === INDIRECTLY || all[k] <= SCOPES) continue;
    if (all[k] < 0) code.reveal();
    const places: u32[] = all[k] >= 0 ? [all[k] >>> 0] : code.starts.filter(at => allOf(opAt(code, at)) === all[k]);
    for (const pc of places) {
      code.ops[placeOfBirth(code, pc)] = all[k + 1];
      code.makesDoubles ||= all[k + 1] === Born.Doubles;
      if (opAt(code, pc) === Op.NewObject && all[k + 1] > Born.Fits) fitByFinal(firstRealm.objectShape, (all[k + 1] - Born.Fits) & 0xffff);
    }
  }
}

class Adoption extends Reservation {
  constructor(
    private readonly code: Code,
    private readonly i: int,
  ) {
    super();
  }

  isFree(): boolean {
    return !adopted.has(this.i);
  }

  take(): void {
    adopted.add(this.i);
    codes.set(firstNumber + this.i + 1, this.code);
  }

  release(): void {
    adopted.delete(this.i);
    codes.delete(firstNumber + this.i + 1);
  }
}

function adopt(code: Code, entry: int): void {
  const i = areAbandoned ? -1 : entry >> 1;
  if (i >= 0) planBirths(code, i);
  if (i < 0 || adopted.has(i) || (copyAt(i) === null && (entry & 1) === 0)) return;
  adopted.add(i);
  if (shut.has(code)) code.reveal();
  takeBack(code);
  if (imaging.isOn) reserveFor(code.source, new Adoption(code, i));
  if (!code.source.isInternal) noteCopies();
  code.isInProfile = (entry & 1) !== 0;
  code.needs = needsOf(i, firstNumber + i + 1);
  code.needsAreMet = code.needs?.promise ?? 0;
  offerCopies(code, firstNumber + i + 1);
  compileAll(code, isHot);
}

function canBeReentered(i: int): boolean {
  return copyAt(i + 2 * known) !== null || cuts.has(i);
}

function offerCopies(code: Code, number: int): void {
  if (code.needs === null) return useCopies(code, number);
  const i = number - 1 - firstNumber;
  if ((codes.get(number) ?? code) !== code) recentCalls.fill(0);
  codes.set(number, code);
  if (areWithheld || DENIED === 1) return withhold(code);
  code.isNative = !isTiered || copyAt(i) !== null;
  code.general = entryAt(i + known) ?? interpret;
  setEntry(code, onceReady);
  if (entryAt(i + 2 * known) !== null || (cuts.has(i) && !imaging.isOn)) code.reentry = againOnceReady;
}

/** They have been withheld. */
export function offerAllCopies(): void {
  for (const [number, code] of [...codes]) offerCopies(code, number);
}
