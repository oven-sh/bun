// What the helpers of Dough mean as JavaScript.
import { heapSize } from "bun:jsc";
import { readlinkSync, writeFileSync } from "node:fs";
import { ring } from "./dough-isolate.ts";
import { lane, store, u64x2 } from "./simd.ts";
import type { Cpu } from "./simd.ts";
export * from "./simd.ts";
export { drainMicrotasks } from "bun:jsc";
export const EMPTY = Symbol("empty");
export function check(condition: boolean): void {
  if (!condition) throw new Error("check failed");
}
export const requires = check;
export function fixedOf<T>(list: T[], from?: int, to?: int): Fixed<T> {
  return list.slice(from, to);
}

export function fixed<T>(length: int, v: T): Fixed<T> {
  return new Array(length).fill(v);
}
export function swap<T>(a: T[], i: int, j: int): void {
  [a[i], a[j]] = [a[j], a[i]];
}
export function ch(literal: string): u16 {
  return literal.charCodeAt(0);
}
const spelled = new Map<string, Uint8Array>();
export function letters(literal: string): Lasting<Uint8Array> {
  if (!spelled.has(literal)) spelled.set(literal, Uint8Array.from(literal, unit => unit.charCodeAt(0)));
  return spelled.get(literal)!;
}
export function int(x: number | bigint): int {
  return Number(x);
}
export function u64(x: number | bigint): u64 {
  return BigInt(x);
}
export const i64 = u64;
export function wrapU64(x: bigint): u64 {
  return BigInt.asUintN(64, x);
}
export function wrapI64(x: bigint): i64 {
  return BigInt.asIntN(64, x);
}
/** For a shortcut: where a specializer keeps `x` as a double, it says no whatever the value. */
export function heldAsInt32(x: unknown): x is i32 {
  return isInt32(x);
}
/** It may be false all the same for what is held in different ways. */
export function isSameWord(a: unknown, b: unknown): boolean {
  return Object.is(a, b);
}
/** True in a copy of an interpreter that is made for one program. */
export function isSpecialized(): boolean {
  return false;
}
/** True in a copy of an interpreter that is part of another one. */
export function isInlined(): boolean {
  return false;
}
/** True where a specializer knows what usually happens. */
export function isProfiled(): boolean {
  return false;
}
/** What is called next reads these registers from memory. */
export function expose<T>(registers: Window<T>, first: u16, count: u32): void {}
/** The function stops here, and goes on at `pc` with the registers that are in memory, and two new values from `into`. */
export function exposeFor<T>(registers: Window<T>, pc: u32, into: u16): void {}
/** For a specializer: false if `x` is known to be something else. */
export function mayBeNumber(x: unknown): boolean {
  return true;
}
/** For a specializer: a program hardly ever gets here. */
export function rarely(): void {}
/** `i`, which a specializer tells apart case by case. */
export function oneOf(i: u16, count: u16): u16 {
  return i;
}
/** True in a copy of an interpreter that gets its arguments as values. */
export function isGiven(): boolean {
  return false;
}
/** True in a copy of an interpreter that takes nothing for granted. */
export function isGeneral(): boolean {
  return false;
}
/** Likewise, where it matters more that the copy is small. */
export function isCool(): boolean {
  return false;
}
/** True in a copy of an interpreter, in an instruction that has never got to `unusual()`. */
export function isUneventful(): boolean {
  return false;
}
/** True in a copy of an interpreter, in an instruction that the profile has not seen and that can still be left to another form of the code. */
export function isNew(): boolean {
  return false;
}
/** True in a copy of an interpreter that knows which code the function has. */
export function isCodeKnown(f: unknown): boolean {
  return false;
}
/** Like `unexpected`, where a copy of an interpreter may as well go on for a while. */
export function astray(): void {}
/** True from there on, until it is back on the usual way. */
export function isAstray(): boolean {
  return false;
}
/** A copy of an interpreter stops before the instruction, and another form of the code goes on. */
export function giveWay(pc: number): void {}
/** True in a copy of an interpreter that takes the arguments out of memory and passes them on. */
export function isWrapper(): boolean {
  return false;
}
/** Machine code that does what `like` does with these units, or null. See "Woven code" in LANGUAGE.md. */
export const weave = <F>(like: F, plan: Uint32Array, units: Fixed<u16>): F | null => null;
export const traitsOf = <F>(like: F, stencil: u32): u32 => 0;
export function weaveAhead<F>(like: F, plan: Uint32Array, units: Fixed<u16>, ticket: u32): void {}
export const takeCloth = <F>(like: F, ticket: u32, isWanted: boolean, units: Fixed<u16>): F | null => null;
export function unweave<F>(cloth: F): void {}
export function yarn<T>(i: u8, list: Fixed<T>): void {}
export function wear<F>(cloth: F | null): void {}
export function sewn<T>(list: Fixed<T>, i: u32): T {
  if (i >= list.length) throw new RangeError("index out of bounds");
  return list[i];
}
export function hold<T>(list: Fixed<T>, x: T): void {}
export const held = <T>(list: Fixed<T>): T => sewn(list, 0);
export function atLength(): void {}
export function aside(): void {}
export function farAside(): void {}
export const anywhere = (place: u32): u32 => place;
export function takeStep(): void {}
export const unitsIn = (all: Fixed<u16>): Fixed<u16> => all;
export const early = (unit: Int<1, 7>, x: u32): u32 => x;
export const usually = <T>(x: T, usual: T): T => x;
/** See "Braids" in LANGUAGE.md. */
export const caseAmong = (unit: u16): Int<0, 2047> => unit & 255;
export const among = (first: number, count: number): number => -1;
export const chosen = (): u32 => 0;
export function numberFrom(unit: u16): void {}
export const anyLength = (bytes: Uint8Array): View<Uint8Array> => bytes;
export const braid = <F>(like: F, plan: Uint32Array): u32 => 0;
export const formOf = <F>(like: F, stencil: u32): u32 => 0;
export function shut<F>(like: F, gate: u32): void {}
export function leadLike(gate: u32, other: u32): void {}
export function unbraid(braid: u32): void {}
export const isMade = (gate: u32): boolean => false;
export const isOpen = (gate: u32): boolean => false;
export function descend(gate: u32, inner: Window<u64>): void {}
export function descendAside(inner: Window<u64>): void {}
export function passOn(gate: u32): void {}
export function ascend(result: u64): void {}
export function byRow(row: u32): void {}
export const isNested = (): boolean => false;
export const stay = (): boolean => false;
export const isBraided = (): boolean => false;
/** See "Plaits" in LANGUAGE.md. */
export const plait = <F>(like: F, plan: Uint32Array, declared: Uint8Array): u32 => 0;
export const plaitAhead = <F>(like: F, plan: Uint32Array, declared: Uint8Array, ticket: u32): boolean => false;
export const braidAhead = <F>(like: F, plan: Uint32Array, ticket: u32): boolean => false;
export const takePlait = (ticket: u32, isWanted: boolean): u32 => 0;
export const needsOf = <F>(like: F, stencil: u32, word: u8): u32 => 0;
export function bar<F>(like: F, gate: u32): void {}
function notPlaited(): never {
  throw new Error("nothing has been plaited");
}
export const spools = <T>(): Window<T> => notPlaited();
export const sewnAs = <T>(unit: u16): T => notPlaited();
export const spread = (all: Uint8Array): void => notPlaited();
export const spreadList = <T>(all: T[]): void => notPlaited();
export const regroup = (size: u8): void => notPlaited();
export const takeFraction = (x: unknown): boolean => notPlaited();
export const takeNumber = (x: unknown): boolean => notPlaited();
export const takeTwo = <T>(all: Fixed<T>, i: u16, it: T): boolean => notPlaited();
export const takeTwoNumbers = <T>(all: Fixed<T>, i: u16, it: T): boolean => notPlaited();
export const takeTwoOf = <T>(all: T[], i: u16): boolean => notPlaited();
export const takeTwoNumbersOf = takeTwoOf;
export const putTwo = (all: Fixed<unknown>, i: u16, it: unknown, a: number, b: number): boolean => notPlaited();
export const putTwoNumbers = putTwo;
export const settle = (i: u8, all: Uint8Array): boolean => false;
export const settled = (): void => notPlaited();
export const spreadAs = <A>(unit: u16): A => notPlaited();
export function award<T extends Badged>(x: T, badge: u16): void {}
export const badgeOf = <T extends Badged>(x: T): u16 => 0;
export const isShowing = <V>(x: V, number: u16, badge: u16): boolean => notPlaited();
export const seemsShowing = isShowing;
export const showing = <T extends Badged, V>(x: V, number: u16, badge: u16): T => notPlaited();
export const tellOf = <T>(x: T): void => notPlaited();
export const told = <T>(x: T): T => notPlaited();
export const pinOn = <T extends Badged>(x: T, number: u16, badge: u16): void => notPlaited();
export const valueInField = (x: unknown, second: u16, third: u16, stage: u16, which: u16, nothing: u16, isRare = false): unknown => notPlaited();
export const intInField = (x: unknown, second: u16, third: u16, stage: u16, which: u16): i32 => notPlaited();
export const truthInField = (x: unknown, second: u16, third: u16, stage: u16, which: u16): boolean => notPlaited();
export const numberInField = (x: unknown, second: u16, third: u16, stage: u16, which: u16): number => notPlaited();
export const putIntInField = (x: unknown, second: u16, third: u16, stage: u16, which: u16, value: i32): void => notPlaited();
export const putTruthInField = (x: unknown, second: u16, third: u16, stage: u16, which: u16, value: boolean): void => notPlaited();
export const putNumberInField = (x: unknown, second: u16, third: u16, stage: u16, which: u16, value: number): void => notPlaited();
export const putCellInField = (x: unknown, low: u16, more: u16, stage: u16, which: u16, other: u16, value: unknown, isOne = false): void => notPlaited();
export const putOtherInField = (x: unknown, second: u16, third: u16, stage: u16, which: u16, other: u16): void => notPlaited();
export const boxIntInField = (x: unknown, second: u16, third: u16, stage: u16, which: u16, value: i32): void => notPlaited();
export const boxedInField = (x: unknown, second: u16, third: u16, stage: u16, which: u16, other: u16, value: unknown): void => notPlaited();
export const wholeInField = (x: unknown, second: u16, third: u16, stage: u16, which: u16, other: u16, value: unknown): void => notPlaited();
export const putAnyInField = (x: unknown, second: u16, third: u16, stage: u16, which: u16, value: unknown): void => notPlaited();
export const goToStage = (x: unknown, low: u16, more: u16, stage: u16, to: u16): void => notPlaited();
export const bornAtStage = <T>(kind: u16, size: u16, stage: u16, final: u16): T => notPlaited();
export const beAtStage = (x: unknown, second: u16, third: u16, stage: u16): void => notPlaited();
export function giveUp(): void {}
export function branch(): void {}
export const handed = (): u32 => 0;
export function callThrough(gate: u32, count: u32): void {}
export function jumpThrough(gate: u32, count: u32): void {}
export function goBack(result: unknown): void {}
export const valueIn = (place: u8): unknown => notPlaited();
export const wordIn = (place: u8): u64 => notPlaited();
export const floatIn = (spool: u8): number => notPlaited();
export const anyLevel = (depth: u16): u16 => depth;
export const takeThrown = (): unknown => notPlaited();
export const stackPlace = (): u64 => 0n;
export const stackPlaceHere = (): u64 => 0n;
export const caseOf = (unit: u16): Int<0, 511> => unit & 255;
/** `a`, which has to be that long. */
export function atLeast<T>(a: Fixed<T>, count: u32): Fixed<T> {
  if (a.length < count) throw new RangeError("too short");
  return a;
}
/** `mark` is read from `x`. A specializer remembers the answer until something may have changed that. */
export function isMarked(x: unknown, mark: u32, low: u32, high: u32): boolean {
  return (mark - low) >>> 0 <= (high - low) >>> 0;
}
/** For a specializer: what `isMarked` would find. */
export function promiseMark(x: unknown, mark: u32): void {}
/** For a specializer: the function that `f` is. */
export function promiseCode(f: unknown, id: int): void {}
/** For a specializer: the class of `x`, and what it has in `whole`, unless that is null. */
export function promiseKind(x: unknown, kind: int, whole: unknown): void {}
/** For a specializer: the bytes that `owner` has are never replaced. */
export function staysPut(owner: unknown): void {}
export function lasts(value: unknown, scope: unknown, index: int, isOwnFunction: boolean): void {}
/** For a specializer: what follows from where `x` comes from is not made use of before there is a copy. */
export function forLater(x: u32): u32 {
  return x;
}
/** For a specializer: false if `x` is expected to have all bytes of its block. */
export function meetsParts(x: unknown): boolean {
  return true;
}
/** For a specializer that knows what usually happens: not this. */
export function unexpected(): void {}
/** None of the bits is set. A specializer remembers that for as long as it remembers marks. */
export function isClear(word: u32, bits: u32): boolean {
  return (word & bits) === 0;
}
/** For a specializer: `isMarked` has nothing left to find out. */
export function isMarkKnown(x: unknown): boolean {
  return false;
}
/** For a specializer: a good place to find out which function `f` is. */
export function guessCode(f: unknown, code: unknown, name: string = ""): void {}
/** For a specializer: `x` is of the one type that the instruction has been seen to produce. */
export function isUsual(x: unknown | Empty): boolean {
  return false;
}
/** For a specializer: it makes no difference whether 0 or -0 goes in the register. */
export function ignoresSign(register: u16): boolean {
  return false;
}
/** Tells where in the source a function is, whatever program it is part of. */
export function originOf<T extends Function>(f: T): u32 {
  return 0;
}
/** Likewise for the class of an object. */
export function originOfClass(x: unknown): u32 {
  return 0;
}
/** For a specializer: what follows can be left out if the instruction has never needed it. */
export function unusual(): void {}
let hasHappened = false;
/** What follows is left out of a copy if the instruction has hardly ever needed it. */
export function noteUnusual(): void {
  hasHappened = true;
}
/** Whether that has been called since the last time. The library calls it too. */
export function takeUnusual(): boolean {
  const had = hasHappened;
  hasHappened = false;
  return had;
}
/** For a specializer: keeps what the code from `pc` on needs of the registers. */
export function saveFor<T>(registers: Window<T>, to: Fixed<T>, pc: u32, into: u16): void {}
/** For a specializer: undoes `saveFor`. */
export function restoreFrom<T>(registers: Window<T>, from: Fixed<T>, sent: T, mode: u8): void {}
/** The hash of the text, or 0. */
export function hashIfKnown(s: string): u32 {
  return 0;
}
/** The same, also if it is soon found. */
export const hashIfFew = hashIfKnown;
/** The program has been compiled so that `loadAddition` can succeed. */
export function takesAdditions(): boolean {
  return false;
}
/** What only functions that say `"use tool"` get to has not been cut off. */
export const hasTools = (): boolean => true;
export function isArm64(): boolean {
  return process.arch === "arm64";
}
/** An image may be started where it is another number. */
export const bytesInPage = (): u32 => 4096;
/** `current`, or for a copy, what it was when the copy was made. */
export function generation(current: u8): u8 {
  return current;
}
/** The class that the compiler has made for what it holds now. 0: none. */
export function stageOf(x: Staged): u16 {
  return 0;
}
/** The last stage that it has room for. */
export function finalOf(x: Staged): u16 {
  return 0;
}
/** Of the fields that it has been given, the one that came after `i` others. */
export function fieldInOrder(x: Staged, i: int): unknown {
  throw new RangeError("It has none");
}
/** What a plait may put there: 1 undefined, 2 null, 4 a boolean, 8 an i32, 16 any number. */
export function takenBy(entry: u32): u32 {
  return 0;
}
/** The same for a string or an instance */
export function isTakenBy(entry: u32, cell: unknown): boolean {
  return false;
}
/** The same for the same field, or 0 if there is none. The lowest four bits say 11 for an i32, 12 for a boolean, 13 for a number, and less for a value. The next 13 have its place. */
export function entryInOrder(stage: u32, i: u32): u32 {
  return 0;
}
/** The first `classOfCell`, and 65536 times the last */
export function classesTakenBy(entry: u32): u32 {
  return 0xffffffff;
}
/** 0 if it is no instance, or if nothing has stages */
export function classOfCell(x: unknown): u32 {
  return 0;
}
export function takesAll(entry: u32): boolean {
  return false;
}
/** A specializer that knows the name answers for the fields of the result. */
export function planFor<T>(name: unknown, writes: boolean, blank: T): T {
  return blank;
}
/** From now on `stageOf` says 0. */
export function leaveStage(x: Staged): void {}
/** Whether `stageOf(x)` is in that range. Only a specializer asks. */
export function isAtStage(x: unknown, low: u32, high: u32): boolean {
  return false;
}
/** A field that `x` has room for. Until it is set, it is `undefined` or else `null`, if it can be. */
export function fieldAt(x: unknown, field: u32): unknown {
  return undefined;
}
/** A new object at `first`, with room for all up to `final`. */
export function staged(first: u32, final: u32): unknown {
  return undefined;
}
/** Whether `setField` can take the value. */
export function fitsField(field: u32, value: unknown): boolean {
  return false;
}
/** See `fieldAt`. */
export function setField(x: unknown, field: u32, value: unknown): void {}
/** Whether `x` has room for all that an object needs which gets to `stage`. */
export function canAdvance(x: unknown, stage: u32): boolean {
  return false;
}
/** `x` is at the stage before, and the field that this one adds is set. */
export function advance(x: unknown, stage: u32): void {}
/** From here on `numberKnown(x)` is `n`. */
export function promiseNumber(x: unknown, n: int): void {}
/** What `promiseNumber` has been told, or 0. */
export function numberKnown(x: unknown): u32 {
  return 0;
}
/** A specializer that does not know it for an integer asks whether it is one of 32 bits, and leaves if it is not. */
export function isIndex(x: unknown): x is int {
  return Number.isSafeInteger(x) && !Object.is(x, -0);
}
export function isInside(i: int, count: int): boolean {
  return i >= 0 && i < count;
}
/** 1 or 0, without a branch. */
export function bitOf(x: boolean): Int<0, 1> {
  return x ? 1 : 0;
}
export function isInt32(x: unknown): x is i32 {
  return typeof x === "number" && (x | 0) === x && !Object.is(x, -0);
}
export function stackGuard(): void {}

export const isFarTooDeep = (): boolean => false;
export const isBeyondGuard = (): boolean => false;
export const isAsked = (): boolean => false;
export const askAfter = (ms: number): void => {};
export const askedIn = (): number => 2;
let allowedStack = 8 << 20;
export const allowStack = (bytes: number): void => void (allowedStack = Math.min(bytes, 384 << 20));
export const leaveTerminal = (fd: number, settings: Uint8Array): void => {};
export const readCarried = (from: number, out: Uint8Array): number => 0;
export const roomOnStack = (): number => allowedStack;
export const confine = (files: string[], trees: string[], reports: string[], seconds: u32, bytes: int, kept: i32[] = []): boolean => false;

export const discard = (bytes: Uint8Array): void => void bytes.fill(0);
/** False if an allocation of this size may trap for want of addresses. */
export function hasRoomFor(bytes: number): boolean {
  return true;
}
/** Runs `body` in a copy of the process. Its exit code, or 256 and the signal. As JavaScript it does not return. */
export function isolated(seconds: u8, body: () => void): i32 {
  body();
  process.exit(0);
}
/** The process has been started so that an image is made of it. */
export const isPreserved = (): boolean => false;
/** In that case it ends, and tells this number, as soon as it is about to hear of what is outside of it. At first that is 1, and 0 lifts it. */
export const forbidContact = (step: u32): void => {};
/** What follows is as good as that. */
export const contact = (): void => {};
/** `ask` may. */
export const excused = <T>(ask: () => T): T => ask();
/** From before the program has begun, it is noted whether it does more than to look, to read its input and to print. Whether it has begun again. */
export const watchCalls = (isOn: boolean): boolean => false;
/** If it has not. What it has printed is expected again, or else it ends like that. */
export const beginAgain = (lastWords: string, code: number): void => {};
/** Before `preserve` returns there */
export const whenResumed = (todo: Own<() => void>): void => {};
/** Writes an image of the process and ends it. 1 in one that has started from the image, 2 if that is another user's. The argument with that number tells which ones may. */
export const preserve = (word: u32): Int<-1, 2> => -1;
/** Before that. Such isolates then begin with a copy of what their modules make. */
export const makePattern = (entry: (parent: never) => void): boolean => false;
/** It changes with each collection. */
export const roundOfCollector = (): int => arbitrary<int>();
/** The instance of a class has been alive at the last one. */
export const wasThere = (x: object): boolean => arbitrary<boolean>();
/** It has been there when this copy of the process was made. */
export const isInherited = (x: object): boolean => arbitrary<boolean>();
/** After that: `getenv` would have found the same. */
export const hasSameVariables = (): boolean => true;
/** Unless it returns true, `Math.random` gives the same numbers once more. */
export const tentatively = (run: () => boolean): boolean => run();
/** Without the image, and with the same numbers from `Math.random`. */
export function startAfresh(): never {
  throw new Error("There is no image");
}
/** Loads what the compiler has made for this program to put in the place of functions that say `"use replaceable"`. */
export function loadAddition(path: string): boolean {
  return false;
}
export const loadForAll = (path: string): int => -1;
export const takeUpAddition = (i: u32): string | null => null;
export function freeForGuests(guest: int, what: int): int {
  return -1;
}
export function welcome<T extends Function>(path: string): T | null {
  return null;
}
export const welcomeAt = <T extends Function>(address: number): T | null => null;
declare class ToldSpot {
  isIn(behind: unknown): boolean;
  read(behind: unknown): number;
  write(behind: unknown, value: number): void;
}
export type Spot = ToldSpot;
export const spotOfGuest = (word: int): Spot => arbitrary<Spot>();
export const askBun = (what: i32): i32 => arbitrary<i32>();
export const bytesAt = (address: number, length: usize): Uint8Array => arbitrary<Uint8Array>();
export const addressOf = (bytes: Uint8Array): number => arbitrary<number>();
export function arbitrary<T>(): T {
  return check(false) as T;
}
/** Likewise, in `count` copies at the same time. True if all end well. As JavaScript it does nothing. */
export function together(count: int, body: (i: int) => void): boolean {
  return false;
}
/** Likewise in one, whose number it returns at once. */
export function apart(seconds: u8, body: () => void): i32 {
  return -1;
}
/** Like `isolated`, without waiting. */
export function detached(seconds: u16, body: () => void): void {
  body();
  process.exit(0);
}
/** The process is ended if it is still there. */
export function endAfterWork(seconds: u8): void {}
export function beginSession(): void {}
export const inTurns = (count: int, atATime: () => int, body: (i: int) => void): boolean => false;
export function firstAddedText(): number {
  return -1;
}
export function addedText(i: number, from: number, to: number): string | null {
  return null;
}
/** A narrow text of which only copies get out. */
export class Sealed {
  constructor(private readonly units: Narrow) {}
  unit(i: int): u8 {
    return this.units.unit(i);
  }
  half(i: int): u16 {
    return this.units.half(i);
  }
  text(from: u32, count: u32): string {
    return this.units.text(from, from + count);
  }
  atom(from: u32, count: u32): Atom {
    return atom(this.text(from, count));
  }
}
export function sealed(narrow: string): Sealed {
  return new Sealed(new Narrow(narrow, 0));
}
export function sealedAddedText(i: number): Sealed {
  check(false);
  return sealed("");
}
/** Like `apart`, and what is open is not to be used, except for `kept`. */
export function afterwards(seconds: u8, body: () => void, ...kept: i32[]): void {
  body();
}
/** The same for a process that is about to end with `code`. It may do so at once. */
export function afterTheEnd(code: u8, seconds: u8, body: () => void, ...kept: i32[]): void {
  body();
}
/** See nucleus/README.md, "Shadows". As JavaScript there are none. */
export const awaitShadows = (): void => {};
export const castShadow = (kept: i32[], own: string, seconds: u32, isIdle: boolean, hasTime: boolean): int => -1;
export const processorsAtHand = (): int => 1;
export const ration = (): number => Infinity;
export const memoryAtHand = (): number => Infinity;
export const yieldMemory = (): boolean => false;
export const atomsInUse = (): string[] => [];
export const isLiteral = (s: string): boolean => false;
export function reapShadows(): void {}
export const meanwhile = afterwards;
export const writeNewFile = <T extends string | Uint8Array>(path: string, data: T): void => writeFileSync(path, data);
/** What is meant for the standard error goes there from now on. As JavaScript it does nothing. */
export function complainTo(fd: i32): void {}
/** What one copy of a process has written to, for another. These only save time. */
export const pagesWritten = (): int[] => [];
export function prepareToWrite(first: int, count: int): void {}
export function prepareToBeCopied(): void {}
export function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
/** By a clock that never goes back */
export function cycles(): number {
  return performance.now() * 3e6;
}

export function nanoseconds(): u64 {
  return BigInt(Math.round(performance.now() * 1e6));
}
export function setenv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
export function getenv(name: string): string | undefined {
  return process.env[name];
}
/** Each as `name=value`. */
export function allowManyDescriptors(): void {}
export function environment(): string[] {
  return Object.keys(process.env).map(name => name + "=" + process.env[name]);
}
/** Of these, all that have that name, and maybe others. */
export function variablesLike(name: string): string[] {
  return environment().filter(entry => entry.startsWith(name + "="));
}
export * from "./dough-system.ts";
export * from "./dough-isolate.ts";

export function findInSet(s: Narrow, from: u32, to: u32, code: Fixed<u32>, tables: u32): u32 {
  for (let i = from; i < to; i++) {
    const c = s.unit(i);
    if (((code[tables + (c >> 7) * 4 + ((c & 15) >> 2)] >>> ((c & 3) * 8 + ((c >> 4) & 7))) & 1) !== 0) return i;
  }
  return to;
}

const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
export const load16 = (bytes: Uint8Array, at: int): u16 => viewOf(bytes).getUint16(at, true);
export const load32 = (bytes: Uint8Array, at: int): u32 => viewOf(bytes).getUint32(at, true);
export const load64 = (bytes: Uint8Array, at: int): u64 => viewOf(bytes).getBigUint64(at, true);
export const store16 = (bytes: Uint8Array, at: int, v: u16): void => viewOf(bytes).setUint16(at, v, true);
export const store32 = (bytes: Uint8Array, at: int, v: u32): void => viewOf(bytes).setUint32(at, v, true);
export const store64 = (bytes: Uint8Array, at: int, v: u64): void => viewOf(bytes).setBigUint64(at, v, true);
const scratch = new DataView(new ArrayBuffer(8));
class OddNaN<T> {
  constructor(readonly bits: T) {}
  valueOf(): number {
    return NaN;
  }
}
export const bitsOf = (x: raw64): u64 => (typeof x === "number" ? (scratch.setFloat64(0, x), scratch.getBigUint64(0)) : (x as OddNaN<u64>).bits);
export const floatOf = (x: u64): number => (scratch.setBigUint64(0, x), scratch.getFloat64(0));
export const bitsOf32 = (x: raw32): u32 => (typeof x === "number" ? (scratch.setFloat32(0, x), scratch.getUint32(0)) : (x as OddNaN<u32>).bits);
export const floatOf32 = (x: u32): f32 => (scratch.setUint32(0, x), scratch.getFloat32(0));
export const rawOf = (x: u64): raw64 => (floatOf(x) === floatOf(x) ? floatOf(x) : (new OddNaN(x) as never));
export const rawOf32 = (x: u32): raw32 => (floatOf32(x) === floatOf32(x) ? floatOf32(x) : (new OddNaN(x) as never));
export const numberOf = (x: raw64): number => +x;
export const rawEquals = (a: raw64, b: raw64): boolean => +a === +b;
export const truncated = (x: raw64): i64 => (Math.abs(x) < 2 ** 63 ? BigInt(Math.trunc(x)) : -(2n ** 63n));
export const rawSqrt = (x: raw64): raw64 => Math.sqrt(x);
export const mulHigh = (a: u64, b: u64): u64 => (a * b) >> 64n;
export const clz64 = (x: u64): Int<0, 64> => (x === 0n ? 64 : 64 - x.toString(2).length);
export const ctz64 = (x: u64): Int<0, 64> => (x === 0n ? 64 : 63 - clz64(x & -x));
/** It has to be there. */
export function partOf(bytes: Uint8Array, from: int, count: int): View<Uint8Array> {
  check(from >= 0 && count >= 0 && from + count <= bytes.length);
  return bytes.subarray(from, from + count);
}
export function willWrite(bytes: Uint8Array): void {}
export function copyFixed<T>(to: Fixed<T>, at: int, from: Fixed<T>, start: int, count: int): void {
  if (to === from) to.copyWithin(at, start, start + count);
  else for (let i = 0; i < count; i++) to[at + i] = from[start + i];
}
export const declassify = <T>(x: T): T => x;
/** All ones if it holds. */
export const mask64 = (holds: boolean): u64 => (holds ? 0xffffffffffffffffn : 0n);
export const mask32 = (holds: boolean): i32 => (holds ? -1 : 0);
/** `x`, of which the C compiler knows nothing afterwards. */
export const opaque = (x: u64): u64 => x;
export const conceal = (bytes: Uint8Array): Secret<Uint8Array> => bytes.slice();
export function fillRandomly(bytes: Uint8Array): void {
  for (let i = 0; i < bytes.length; i += 65536) crypto.getRandomValues(bytes.subarray(i, i + 65536));
}
export const parallel = <T, R>(items: T[], task: (item: T, i: u32) => R): R[] => items.map((item, i) => task(item, i));
export const parallelFor = <R>(count: u32, task: (i: u32) => R): R[] => Array.from({ length: count }, (_, i) => task(i));
export const parallelOrAlone = parallelFor;
export const inThreads = (count: u16, run: (i: u32) => void): void => void parallelFor(count, run);
export class Threads {
  start(work: (all: Threads) => void): boolean {
    return false;
  }
  alone(run: () => void): void {
    run();
  }
}
export const makeConstants = (): void => {};
export const withThreads = (run: (all: Threads) => void): void => run(new Threads());
export const isWithThreads = (): boolean => false;
export const mostThreads = (): u16 => 1;
export const spin = (): void => {};
export const catchUp = spin;
type Cells<T> = { [i: number]: T; length: number };
const changed = <T>(how: (old: T, value: T) => T) => (a: Cells<T>, i: int, value: T): T => {
  const old = Ordered.load(a, i);
  a[i] = how(old, value);
  return old;
};
const bitwise = (how: (a: any, b: any) => any) => changed<any>((a, b) => (typeof a === "number" && a >= 0 && b >= 0 ? how(a, b) >>> 0 : how(a, b)));
type Changes = <T>(a: Cells<T>, i: int, value: T) => T;
export const Ordered = {
  load: <T>(a: Cells<T>, i: int): T => (check(i >= 0 && i < a.length), a[i]),
  store: <T>(a: Cells<T>, i: int, value: T): void => void Ordered.exchange(a, i, value),
  exchange: changed<any>((_, value) => value) as Changes,
  compareExchange: <T>(a: Cells<T>, i: int, expected: T, value: T): T => (Ordered.load(a, i) === expected ? Ordered.exchange(a, i, value) : a[i]),
  add: changed<any>((a, b) => a + b) as Changes,
  sub: changed<any>((a, b) => a - b) as Changes,
  and: bitwise((a, b) => a & b) as Changes,
  or: bitwise((a, b) => a | b) as Changes,
  xor: bitwise((a, b) => a ^ b) as Changes,
};
export const Relaxed = Ordered;
const lists = new WeakMap<object, u64>();
let lastList = 0n;
export function addressOfElement<T>(a: Cells<T>, i: int): u64 {
  if (!lists.has(a)) lists.set(a, (lastList += 1n << 32n));
  return lists.get(a)! + BigInt(i);
}
export function waitWhile(words: Cells<u32>, i: int, value: u32, ns: i64 = -1n): boolean {
  if (words[i] !== value) return true;
  check(ns >= 0n);
  sleep(Number(ns) / 1e6);
  return false;
}
export const wakeUp = (words: Cells<u32>, i: int, count: i32): void => {};
export class Crew<T, R> {
  private readonly waiting: T[] = [];
  private head = 0;
  constructor(private readonly task: (item: T) => R) {}
  get size(): int {
    return this.waiting.length - this.head;
  }
  give(item: T): void {
    this.waiting.push(item);
  }
  take(): R {
    check(this.size > 0);
    return this.task(this.waiting[this.head++]);
  }
  get isReady(): boolean {
    return this.size > 0;
  }
  expect(): void {
    if (this.size > 0) ring();
  }
  takeAny(): R {
    return this.take();
  }
  during<V>(run: () => V): V {
    return run();
  }
}
export const beside = <T, R>(task: Own<(item: T) => R>): Crew<T, R> => new Crew(task);
export const eager = beside;
export class Atomic {
  constructor(private value: u64) {}
  load(): u64 {
    return this.value;
  }
  add(more: u64): u64 {
    return this.exchange(wrapU64(this.value + more));
  }
  exchange(value: u64): u64 {
    const old = this.value;
    this.value = value;
    return old;
  }
  compareExchange(old: u64, value: u64): u64 {
    return this.value === old ? this.exchange(value) : this.value;
  }
}
export const standstill = <V>(run: () => V): V => run();
export const parallelOwn = <T, R>(items: Own<T[]>, task: (item: Own<T>, i: u32) => R): R[] => parallel(items, task);
export function parallelParts<A extends { length: number; subarray(from: number, to: number): A }>(a: Own<A>, size: u32, task: (part: A, from: usize) => void): A {
  check(size > 0);
  for (let from = 0; from < a.length; from += size) task(a.subarray(from, from + size), from);
  return a;
}
export const atom = (s: string): Atom => s;
export const weak = <T>(length: u32): Weak<T> => fixed(length, undefined);
export const watch = <T>(table: Weak<T>, tag: u32): void => {};
export const gone = (): u32 => 0;
export const soft = weak;
export const guard = <T>(table: Weak<T>, tag: Int<1, 1073741823>): void => {};
export const lonely = (): u32 => 0;
export const weakPairs = (length: u32): WeakPairs => fixed(length, EMPTY);
export const stack = (length: u32): Stack => fixed(length, undefined);
const used = new WeakMap<object, { count: u32 }>();
let lastStack: object | undefined, lastUsed = { count: 0 };
function usedOf(stack: object) {
  if (stack === lastStack) return lastUsed;
  if (!used.has(stack)) used.set(stack, { count: 0 });
  return (lastUsed = used.get((lastStack = stack))!);
}
export function stackInUse(stack: Fixed<unknown>, count: u32): void {
  usedOf(stack).count = count;
}
export const stackUsed = (stack: Fixed<unknown>): u32 => usedOf(stack).count;
export function collectGarbage(givesAllBack: boolean = false): void {}
export function collectYoung(): void {}
export function priceMemory(microsecondsForMB: u16): void {}
export function expectToLast(): void {}
export function expectTables(isSo: boolean): void {}
export function economize(factor: u8, room: u32 = 0): void {}
export function collectFirstAfter(bytes: u32): void {}
export function reserveSparsely(yes: boolean): void {}
export function tuneCollector(announces: boolean, quiet: number): void {}
export function abandoned(bytes: int): void {}
export const heapLeft = heapSize;
export const untilIdle = (patience: number): number => -1;
export const tidyUp = (): void => {};
export const heapInBuffers = heapSize;
export const heapInUse = heapSize;
export const noteEndOfHeap = (): void => {};
export const heapLeftBeyond = (): int => -1;
export const heapMade = (): number => 0;
export const heapReleased = (): number => 0;
export const heapReleases = (): u32 => 0;
export const listSpans = (): Fixed<int> => [];
export const listCells = (): Fixed<int> => [];
/** What `run` makes, up to so many bytes, is needed until it returns. */
export const inOneGo = <R>(bytes: u32, run: () => R): R => run();
export const beginOneGo = (bytes: u32): i32 => 0;
export const endOneGo = (bytes: u32, since: i32): void => {};
/** Little is going to be left of what the next threads make. */
export const expectJobs = (): void => {};
export const inAHurry = <R>(isSure: boolean, run: () => R): R => run();
/** What functions that have returned have left there would keep their garbage alive. */
export const wipeNativeStack = (): void => {};
export const bringInPages = (name: string): void => {};
export const expectIsolates = (): void => {};
export const sparePages = (afterMs: u8): void => {};
export const pathOfProgram = (): string => readlinkSync("/proc/self/exe");
class Offset<T> {
  constructor(
    readonly a: Fixed<T>,
    readonly at: u32,
  ) {}
  get(i: u16): T {
    return this.a[this.at + i];
  }
  set(i: u16, v: T): void {
    this.a[this.at + i] = v;
  }
}
export const stackSeen = (): u32 => 0;
export const stackClear = (stack: Stack, base: u32, from: u32, to: u32): void => {};
export const stackReady = (stack: Stack, from: u32, to: u32): void => {};
export const windowAt = (a: Stack, at: u32): Window<unknown> => new Offset(a, at);
export const placeOfWindow = (a: Stack, w: Window<unknown>): u32 => (w as Offset<unknown>).at;
export const fraction = <T,>(x: T): T => x;
/** Without a branch on how it is held. It has to be a number. */
export const evenly = (x: unknown): number => x as number;
/** As `truncated` makes it, likewise. What is no number does not fit. */
export const cutEvenly = (x: unknown): i64 => truncated(typeof x === "number" ? x : NaN);
export const windowOf = (a: Fixed<u64>, at: u32): Window<u64> => new Offset(a, at);
function notInABraid(): never {
  throw new Error("nothing has been braided");
}
export const grasped = <T>(window: Window<u64>, i: u16): T => notInABraid();
export const grasp = <T>(window: Window<u64>, i: u16, x: T): void => notInABraid();
export const wideAt = (window: Window<u64>, i: u16): u64x2 => u64x2(window.get(i), window.get(i + 1));
export function setWide(window: Window<u64>, i: u16, x: u64x2): void {
  window.set(i, lane(x, 0));
  window.set(i + 1, lane(x, 1));
}
export const startIn = (window: Window<u64>, all: Fixed<u64>): u32 => (window as Offset<u64>).at;
export const fitsAbove = (from: Window<u64>, by: u16, last: Window<u64>): boolean => (from as Offset<u64>).at + by <= (last as Offset<u64>).at;
export function windowAbove(from: Window<u64>, by: u16, last: Window<u64>): Window<u64> {
  if (!fitsAbove(from, by, last)) throw new RangeError("index out of bounds");
  return new Offset((from as Offset<u64>).a, (from as Offset<u64>).at + by);
}
export function windowBelow(from: Window<u64>, by: u16, first: Window<u64>): Window<u64> {
  if ((from as Offset<u64>).at - by < (first as Offset<u64>).at) throw new RangeError("index out of bounds");
  return new Offset((from as Offset<u64>).a, (from as Offset<u64>).at - by);
}
const measured: Stack[] = [];
export function directionOf(angle: number): { readonly sin: number; readonly cos: number } {
  return { sin: Math.sin(angle), cos: Math.cos(angle) };
}

export function distance(from: Fixed<u64>, to: Stack): u64 {
  if (to.length < from.length) throw new RangeError("index out of bounds");
  return BigInt(measured.includes(to) ? measured.indexOf(to) : measured.push(to) - 1);
}
export const windowBeside = (window: Window<u64>, by: u64): Window<unknown> => new Offset(measured[Number(by)], (window as Offset<u64>).at);
const hashes = new WeakMap<object, u32>();
let nextHash = 1;
export function identityHash(x: unknown): u32 {
  if (typeof x === "string") {
    let h = 0x811c9dc5 | 0;
    for (let i = 0; i < x.length; i++) h = Math.imul(h ^ x.charCodeAt(i), 0x01000193);
    return h >>> 1;
  }
  if (typeof x === "number") return Math.imul(x | 0, 0x9e3779b1) >>> 1;
  if (typeof x !== "object" || x === null) return 1;
  if (!hashes.has(x)) hashes.set(x, Math.imul(nextHash++, 0x9e3779b1) >>> 1);
  return hashes.get(x)!;
}
const places = new WeakMap<object, u32>();
let nextPlace = 1;
/** A hash of the identity of an instance of a class that is not mixed: what was made in a row tends to have numbers in a row. */
export function placeOf(x: unknown): u32 {
  if (typeof x !== "object" || x === null) return identityHash(x);
  if (!places.has(x)) places.set(x, (nextPlace += 3) >>> 0);
  return places.get(x)!;
}
const parts = new WeakMap<object, [unknown[], int]>();
/** What is written to either is seen in both. */
export function subarray<T>(a: Lasting<T[]>, from: int, to: int = a.length): Lasting<T[]> {
  check(from >= 0 && from <= to && to <= a.length);
  const [all, first] = parts.get(a) ?? [a, 0];
  const at = (key: string | symbol): int => (typeof key === "string" && /^\d+$/.test(key) && +key < to - from ? first + from + +key : -1);
  const part = new Proxy<T[]>([], {
    get: (none, key) => (key === "length" ? to - from : at(key) < 0 ? Reflect.get(none, key) : all[at(key)]),
    set: (_, key, v) => at(key) >= 0 && ((all[at(key)] = v), true),
    has: (none, key) => at(key) >= 0 || key in none,
  });
  parts.set(part, [all, first + from]);
  return part;
}
export const lastingOf: <T>(length: u32, v: T) => Lasting<T[]> = fixed;
export const staleU16 = (length: u32): Lasting<u16[]> => lastingOf<u16>(length, 0);
export const staleU32 = (length: u32): Lasting<u32[]> => lastingOf<u32>(length, 0);
export const staleU64 = (length: u32): Lasting<u64[]> => lastingOf<u64>(length, 0n);
/** A copy with at least so many elements, of which the new ones are `v`. How many is left open. */
export function enlarged<T>(a: Lasting<T[]>, least: u32, v: T): Lasting<T[]> {
  return a.concat(fixed(Math.max(least - a.length, 0), v));
}
/** The same, but the new ones have to be written before they are read. */
export function widened<T>(a: Lasting<T[]>, least: u32): Lasting<T[]> {
  return widenedWith(a, least, () => undefined as T);
}
export function widenedBytes(a: Lasting<Uint8Array>, least: usize): Lasting<Uint8Array> {
  const wide = new Uint8Array(Math.max(a.length, least));
  wide.set(a);
  return wide;
}
/** For elements that stay: what refers to those of `a` must not be used any more. */
export function widenedWith<T>(a: Lasting<T[]>, least: u32, blank: () => T): Lasting<T[]> {
  return a.concat(Array.from({ length: Math.max(least - a.length, 0) }, blank));
}
/** Nobody is going to look at any part of what `a` is the beginning of. */
export function oneAt<T>(one: Pinned<T>): Lasting<T[]> {
  return [one as T];
}
/** Room of that kind if it can be had on the stack, or else none. */
export function nearby<T>(bytes: u16): Lasting<T[]> {
  return [];
}
export function nearbyBytes(bytes: u16): Lasting<Uint8Array> {
  return new Uint8Array(0);
}
export function copyOver<T>(to: Lasting<T[]>, at: int, from: T[]): void {
  check(at >= 0 && at + from.length <= to.length);
  from.slice().forEach((x, i) => void (to[at + i] = x));
}
type Parted = Lasting<unknown[]> | (ArrayBufferView & { length: number; BYTES_PER_ELEMENT: number });
/** Where `part` starts in `whole`, or -1 if it does not, or is empty. */
export function offsetWithin<A extends Parted>(whole: A, part: A): int {
  const [[all, first], [other, start]] = [whole, part].map(a => (Array.isArray(a) ? (parts.get(a) ?? [a, 0]) : [a.buffer, a.byteOffset / a.BYTES_PER_ELEMENT])) as [object, int][];
  return part.length > 0 && all === other && start >= first && start - first < whole.length ? start - first : -1;
}
/** All that are empty are in the same place. */
export function isSamePlace<A extends Parted>(a: A, b: A): boolean {
  return a.length === b.length && (a.length === 0 || offsetWithin(a, b) === 0);
}
export const hashOfPlace = (bytes: Uint8Array): u32 => 0;
const addresses = new WeakMap<ArrayBufferLike, number>();
let nextAddress = 4096;
export function addressOfBytes(bytes: Lasting<Uint8Array> | null): usize {
  if (bytes === null) return 0;
  if (!addresses.has(bytes.buffer)) addresses.set(bytes.buffer, nextAddress), (nextAddress += bytes.buffer.byteLength + 16);
  return addresses.get(bytes.buffer)! + bytes.byteOffset;
}
export function extend<T>(a: T[], length: int, v: T): void {
  while (a.length < length) a.push(v);
}
export const sortStepByStep = <T>(a: T[], order: (x: T, y: T) => number): void => void a.sort(order);
/** Four bits for each of the doubles, which are not -0 and get lost: its place in their order. All are set if one is not finite. */
export function ranksOf(keys: Uint8Array, count: Int<1, 16>): u64 {
  const all = Array.from({ length: count }, (_, i) => floatOf(load64(keys, i * 8)));
  if (!all.every(Number.isFinite)) return 0xffffffffffffffffn;
  return all.reduce((ranks, key, i) => ranks | (BigInt(all.filter((other, k) => other < key || (other === key && k < i)).length) << BigInt(i * 4)), 0n);
}
const hidden = new WeakMap<unknown[], unknown[]>();
/** Its length is 0. Nothing but the next three is to be done with it until it is revealed. */
export function hide(a: (unknown | Empty)[]): void {
  hidden.set(a, a.splice(0));
}
export function reveal(a: (unknown | Empty)[], count: u32): void {
  for (const v of hidden.get(a)!.slice(0, count)) a.push(v);
}
export function hiddenAt(a: (unknown | Empty)[], i: u32, takes: boolean): unknown | Empty {
  const v = hidden.get(a)![i];
  if (takes) hidden.get(a)![i] = EMPTY;
  return v;
}
/** After the `count` that there are. */
export function pushHidden(a: (unknown | Empty)[], count: u32, v: unknown): void {
  hidden.get(a)![count] = v;
}
/** So that `a` does not have to move while that many are pushed. */
export function appendStretch<T>(a: T[], from: T[], start: u32, count: u32): void {
  for (let i = start; i < start + count; i++) a.push(from[i]);
}
export function lodge<T>(a: T[], room: Lasting<T[]>, length: u32): void {
  check(a.length === 0 && length <= room.length);
  a.push(...room.slice(0, length));
}
export function makeRoom<T>(a: T[], more: u32): void {}
/** One character for each byte. */
export function latin1(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return s;
}
/** Of the bytes that `fill` writes. They start as zeros. */
export function makeLatin1(length: int, fill: (bytes: Uint8Array) => void): string {
  const bytes = new Uint8Array(length);
  fill(bytes);
  return latin1(bytes);
}
/** Of each vector the first `step` bytes, while there is room for a whole one. `rest` gets what follows. */
export function latin1InBlocks<W extends Width>(
  d: Cpu<W>,
  length: int,
  step: u8,
  hasMore: () => boolean,
  next: () => U8<W>,
  rest: (bytes: Uint8Array) => void,
): string {
  check(step <= d.bytes);
  return makeLatin1(length, bytes => {
    let at = 0;
    for (; at + d.bytes <= length && hasMore(); at += step) store(bytes, at, next());
    rest(bytes.fill(0, at).subarray(at));
  });
}
/** One code unit for each two bytes, the low one first. */
export const wideUtf16 = (bytes: Uint8Array): string => utf16(bytes);
export function utf16(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i + 2 <= bytes.length; i += 2) s += String.fromCharCode(bytes[i] | (bytes[i + 1] << 8));
  return s;
}
export const utf8Length = (s: string): int => new TextEncoder().encode(s).length;
export function hasLatin1(bytes: Uint8Array, at: usize, s: string): boolean {
  if (at + s.length > bytes.length) return false;
  for (let i = 0; i < s.length; i++) if (bytes[at + i] !== s.charCodeAt(i)) return false;
  return true;
}
/** The low bytes of eight code units, the first one lowest. What is behind the end is zero. */
export function latin1Word(s: string, at: usize): u64 {
  let word = 0n;
  for (let i = Math.min(s.length - at, 8) - 1; i >= 0; i--) word = (word << 8n) | BigInt(s.charCodeAt(at + i) & 255);
  return word;
}
/** The low byte of each code unit. It says where they end. */
export function storeLatin1(to: Uint8Array, at: usize, s: string): usize {
  check(at + s.length <= to.length);
  for (let i = 0; i < s.length; i++) to[at + i] = s.charCodeAt(i);
  return at + s.length;
}
/** Two bytes for each code unit, the low one first. */
export function storeUtf16(to: Uint8Array, at: usize, s: string): usize {
  check(at + s.length * 2 <= to.length);
  for (let i = 0; i < s.length; i++) store16(to, at + 2 * i, s.charCodeAt(i));
  return at + s.length * 2;
}
export const withLatin1 = <R,>(s: string, use: (bytes: Uint8Array) => R): R | null => (/[^\0-\xff]/.test(s) ? null : use(Uint8Array.from(s, c => c.charCodeAt(0))));
export function withUnits<R>(s: string, narrow: (bytes: Uint8Array) => R, wide: (units: Uint16Array) => R): R {
  return /[^\0-\xff]/.test(s) ? wide(Uint16Array.from({ length: s.length }, (_, i) => s.charCodeAt(i))) : narrow(Uint8Array.from(s, c => c.charCodeAt(0)));
}
/** A text with a byte for each unit, which can be read as bytes. Nothing may write to them. */
export class Latin1 {
  private constructor(
    readonly text: string,
    readonly bytes: Uint8Array,
  ) {}
  /** Of the bytes that `fill` writes. They start as zeros. */
  static of(length: int, fill: (bytes: Uint8Array) => void): Latin1 {
    const bytes = new Uint8Array(length);
    fill(bytes);
    return new Latin1(latin1(bytes), bytes);
  }
  /** Of the low byte of each unit */
  static from(text: string): Latin1 {
    return Latin1.of(text.length, bytes => bytes.forEach((_, i) => (bytes[i] = text.charCodeAt(i))));
  }
  /** A part, in which each 255 gives way to what is next in `above`. */
  widened(from: int, to: int, above: u16[], next: int): string {
    return this.text.slice(from, to).replaceAll("\xff", () => String.fromCharCode(above[next++]));
  }
}
export function withKeptUnits<R>(s: string, narrow: (bytes: Uint8Array) => R, wide: (units: Uint16Array) => R): R {
  return s.length % 3 !== 0 ? withUnits(s, narrow, wide) : wide(Uint16Array.from({ length: s.length }, (_, i) => s.charCodeAt(i)));
}
export function makeUtf16(length: int, fill: (units: Uint16Array) => void): string {
  const units = new Uint16Array(length);
  fill(units);
  return Array.from(units, c => String.fromCharCode(c)).join("");
}
export const withUtf8 = <R,>(s: string, use: (bytes: Uint8Array) => R): R => use(new TextEncoder().encode(s));
/** Null if the bytes are not UTF-8. */
export function validUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}
/** A byte for each code unit, 255 for those that are larger, and zeros after them. */
export function narrowBytes(s: string, zeros: u8): Uint8Array {
  const bytes = new Uint8Array(s.length + zeros);
  for (let i = 0; i < s.length; i++) bytes[i] = Math.min(s.charCodeAt(i), 255);
  return bytes;
}
/** `finish` throws a `RangeError` if the text has become longer than 2^30 - 1. */
export class TextBuilder {
  private text = "";
  get length(): int {
    return this.text.length;
  }
  expect(length: int): void {}
  release(): void {}
  addCode(c: u16): void {
    this.text += String.fromCharCode(c);
  }
  addCodePoint(c: Int<0, 0x10ffff>): void {
    this.text += String.fromCodePoint(c);
  }
  addPart(s: string, from: int, to: int): void {
    this.text += s.slice(from, to);
  }
  addUnits(s: Units, from: int, to: int): void {
    this.text += s.text(from, to);
  }
  add(s: string): void {
    this.text += s;
  }
  addInt(x: i32): void {
    this.text += x;
  }
  addNumber(x: number): void {
    this.text += x;
  }
  addQuoted(s: string): void {
    this.text += JSON.stringify(s);
  }
  /** `use` gets room for at least `least` narrow units, with anything in it, and says how many it has put there. False if the text is too long for that. */
  write(least: u32, use: (room: Uint8Array) => int): boolean {
    const room = new Uint8Array(least + (this.text.length % 100));
    this.text += latin1(room.subarray(0, use(room)));
    return this.text.length <= 1073741823;
  }
  finish(): string {
    const text = this.text;
    if (text.length > 2147483647) throw new RangeError("Out of memory");
    this.text = "";
    return text;
  }
}
function put(to: Uint8Array, at: int, text: string): int {
  for (let i = 0; i < text.length; i++) to[at + i] = text.charCodeAt(i);
  return at + text.length;
}
/** These return where it ends. What follows may be overwritten, up to 48 bytes from `at`. */
export const putInt = (to: Uint8Array, at: int, x: i32): int => put(to, at, String(x));
export const putSmallInt = (to: Uint8Array, at: int, x: Int<0, 999999>): int => put(to, at, String(x));
export const putNumber = <W extends Width>(d: Cpu<W>, to: Uint8Array, at: int, x: number): int => put(to, at, JSON.stringify(x));
/** As JSON has it. -1 if it is wide, and perhaps if it is long. All that follows may be overwritten. */
export function putQuoted(to: Uint8Array, at: int, s: string): int {
  const text = JSON.stringify(s);
  return /[^\0-\xff]/.test(s) || at + text.length > to.length ? -1 : put(to, at, text);
}
type Rest = () => Uint8Array;
/** The same, where the first quote is already, and a comma, with which the result begins. It can leave any string to `otherwise`. */
export function putLongText<W extends Width>(d: Cpu<W>, to: Uint8Array, at: int, v: unknown, otherwise: Rest): Uint8Array {
  check(typeof v !== "string" || to[at] === 34);
  const end = typeof v === "string" && v.length % 7 !== 0 ? putQuoted(to, at, v) : -1;
  return end < 0 || end >= to.length ? otherwise() : to.subarray(put(to, end, ",") - 1);
}
/** Likewise. There is room for 67 bytes. What is not a string goes to `noText`, and a string can go to either. */
export function putShortText<W extends Width>(d: Cpu<W>, to: Uint8Array, at: int, v: unknown, otherText: Rest, noText: Rest): Uint8Array {
  return putLongText(d, to, at, v, typeof v === "string" && v.length % 2 === 0 ? otherText : noText);
}
type Found<R> = (s: string, after: int) => R;
type Other<R> = (isControl: boolean) => R;
/** From `from` to the next quote. `found` is also told what follows that. Escapes and control characters are left to `otherwise`, and anything can be. */
export function newText<W extends Width, R>(d: Cpu<W>, bytes: Uint8Array, from: int, found: Found<R>, otherwise: Other<R>): R {
  const end = from + bytes.subarray(from).findIndex(c => c < 32 || c === 92 || c === 34);
  if (end < from || end > from + 200 || bytes[end] !== 34) return otherwise(end >= from && bytes[end] < 32);
  return found(latin1(bytes.subarray(from, end)), end + 1);
}
/** Likewise. Eight bytes are before it, and 72 from it on. */
export function keptText<W extends Width, R>(d: Cpu<W>, bytes: Uint8Array, from: int, isMember: boolean, found: Found<R>, otherwise: Other<R>): R {
  check(8 <= from && from + 72 <= bytes.length);
  return newText(d, bytes, from, found, otherwise);
}
export function recentText<W extends Width, R>(d: Cpu<W>, bytes: Uint8Array, from: int, isMember: boolean, found: Found<R>, otherwise: () => R): R {
  return from % 2 === 0 ? otherwise() : keptText(d, bytes, from, isMember, found, otherwise);
}
export function recentLongText<W extends Width>(d: Cpu<W>, bytes: Uint8Array, from: int): string | null {
  check(8 <= from);
  return from % 3 === 0 ? newText<W, string | null>(d, bytes, from, s => s, () => null) : null;
}
/** The same string, in the form that is fastest to read. */
export const flat = (s: string): string => s;
class Units {
  readonly length: Int<0, 2147483647>;
  constructor(
    private readonly s: string,
    private readonly offset: int = offsetOf(s),
  ) {
    this.length = offset + s.length + 1;
  }
  unit(i: int): u16 {
    const c = this.s.charCodeAt(i - this.offset);
    check(c === c);
    return c;
  }
  has(at: int, s: string): boolean {
    return this.text(at, at + s.length) === s;
  }
  text(from: int, to: int): string {
    check(this.offset <= from && from <= to && to < this.length);
    return this.s.slice(from - this.offset, to - this.offset);
  }
}
/** None of its code units is above 255. */
export class Narrow extends Units {
  private readonly isNarrow = true;
  /** The number that eight digits spell, or -1. */
  eightDigits(i: int): i32 {
    return /^\d{8}$/.test(this.text(i, i + 8)) ? Number(this.text(i, i + 8)) : -1;
  }
  /** Two units, the first in the lowest byte. */
  half(i: int): u16 {
    return this.unit(i) | (this.unit(i + 1) << 8);
  }
  /** Four. */
  word(i: int): u32 {
    return this.half(i) + this.half(i + 2) * 65536;
  }
  /** Eight units, the first in the lowest byte. */
  eight(i: int): u64 {
    let word = 0n;
    for (let k = 7; k >= 0; k--) word = (word << 8n) | BigInt(this.unit(i + k));
    return word;
  }
}
export class Wide extends Units {
  private readonly isWide = true;
  /** Two units, the first in the lower half. */
  word(i: int): u32 {
    return this.unit(i) + this.unit(i + 1) * 65536;
  }
}
let lastUnits: [string, Narrow | Wide] = ["", new Narrow("")];
/** Has the code units of `s` from `offsetOf(s)` on. What is before and after them is not to be read. */
export function unitsOf(s: string): Narrow | Wide {
  if (lastUnits[0] !== s) lastUnits = [s, /[^\0-\xff]/.test(s) ? new Wide(s) : new Narrow(s)];
  return lastUnits[1];
}
/** With `unitsOf(s)` and `offsetOf(s)`, if they are narrow and at hand. */
export function ifNarrow<R>(s: string, use: (units: Narrow, offset: Int<0, 2147483647>) => R, otherwise: () => R): R {
  const units = unitsOf(s);
  return units instanceof Narrow && s.length % 5 !== 0 ? use(units, offsetOf(s)) : otherwise();
}
export function ifNarrowOnce<R>(s: string, use: (units: Narrow, offset: Int<0, 2147483647>) => R, otherwise: () => R): R {
  const units = unitsOf(s);
  return units instanceof Narrow ? use(units, offsetOf(s)) : otherwise();
}
export function ifWideOnce<R>(s: string, use: (units: Wide, offset: Int<0, 2147483647>) => R, otherwise: () => R): R {
  const units = unitsOf(s);
  return units instanceof Wide ? use(units, offsetOf(s)) : otherwise();
}
export function offsetOf(s: string): Int<0, 2147483647> {
  return s.length % 3;
}
/** With so many of them after the point. */
export const fractionOf = (digits: u64, places: Int<1, 19>): number => Number(digits + "e-" + places);
export const decimalOf = (digits: u64, exponent: int): number => Number(digits + "e" + exponent);
/** The decimal literal without a sign that `from..to` consists of. */
export const decimalAt = (s: string, from: int, to: int): number => Number(s.slice(from, to));
function finds(s: Narrow | Wide, probe: u32, at: u32): boolean {
  return (s.unit(at) & probe & 0xffff) === ((probe >>> 16) & (s instanceof Narrow ? 255 : 0xffff));
}
/** The first place in `from..to` that one of two probes finds, or `to`. A probe is `mask + value * 65536`, and finds where `(unit & mask) === value`. */
export function findEither(s: Narrow | Wide, from: u32, to: u32, one: u32, other: u32): u32 {
  let i = from;
  while (i < to && !finds(s, one, i) && !finds(s, other, i)) i++;
  return i;
}
/** Likewise, but the second one has to find it, and the first one what is `back` places before. */
export function findBoth(s: Narrow | Wide, from: u32, to: u32, back: u32, one: u32, other: u32): u32 {
  let i = from;
  while (i < to && !(finds(s, one, i - back) && finds(s, other, i))) i++;
  return i;
}
/** The first unit in `from..to` that is `a`, `b`, or less than `least`, which is at least 1. Else `to`. */
export function findStop(s: Narrow | Wide, from: u32, to: u32, a: u8, b: u8, least: u8): u32 {
  let i = from;
  while (i < to && s.unit(i) !== a && s.unit(i) !== b && s.unit(i) >= least) i++;
  return Math.min(i, to);
}
export function findStopByte(bytes: Uint8Array, from: int, a: u8, b: u8, least: u8): int {
  let i = from;
  while (i < bytes.length && bytes[i] !== a && bytes[i] !== b && bytes[i] >= least) i++;
  return Math.min(i, bytes.length);
}
/**
 * The first place in `from..to` where `count` units in a row have a bit in common, or `to`, which is at least 16. There are five words for
 * each: a shift, and a byte of bits for each value of the four bits that are lowest then. A shift of 0, unlike 8, leaves no bits above 127.
 */
export function findByNibbles(s: Narrow, from: u32, to: u32, code: Fixed<u32>, tables: u32, count: u32): u32 {
  for (let i = from; i < to; i++) {
    let all = 255;
    for (let k = 0, at = tables; k < count; k++, at += 5) {
      const nibble = (s.unit(i + k) >> (code[at] & 7)) & 15;
      all &= code[at] === 0 && s.unit(i + k) > 127 ? 0 : code[at + 1 + (nibble >> 2)] >>> ((nibble & 3) * 8);
    }
    if (all !== 0) return i;
  }
  return to;
}
/**
 * Notes where each match begins and ends. At `at`: the length less 1, two probes, and 16 bytes each of masks and values. The probes are
 * for the first unit and the last, or else either will do. Gives how much of `spans` is used, or 0xffffffff.
 */
export function noteTexts(s: Narrow, from: u32, to: u32, code: Fixed<u32>, at: u32, spans: Uint32Array): u32 {
  const back = code[at] & 15;
  const finds = (probe: u32, i: int) => (s.unit(i) & probe & 255) === probe >>> 16;
  const fits = (i: int, k: int) => (s.unit(i + k) & (code[at + 3 + (k >> 2)] >>> ((k & 3) * 8)) & 255) === ((code[at + 7 + (k >> 2)] >>> ((k & 3) * 8)) & 255);
  let count = 0;
  for (let i = from; i + back < to; i++) {
    let has = back === 0 ? finds(code[at + 1], i) || finds(code[at + 2], i) : finds(code[at + 1], i) && finds(code[at + 2], i + back);
    for (let k = 0; back > 1 && k <= back; k++) has &&= fits(i, k);
    if (!has) continue;
    if (count + 2 > spans.length) return 0xffffffff;
    spans[count++] = i;
    spans[count++] = i + back + 1;
    i += back;
  }
  return count;
}
/** The lowest bit that is set is in the first byte that is a quote, a backslash or a control character. */
export function specialBytes(x: u64): u64 {
  for (let at = 0n; at < 64n; at += 8n) if ([34n, 92n].includes((x >> at) & 255n) || ((x >> at) & 255n) < 32n) return 128n << at;
  return 0n;
}
/** Null if `s` has anything but ASCII. */
export const asciiLower = (s: string): string | null => (/[^\0-\x7f]/.test(s) ? null : s.toLowerCase());
/** How many of `count` units are the same before the first difference. */
export function commonPrefix(x: Narrow, i: int, y: Narrow, j: int, count: int): int {
  let k = 0;
  while (k < count && x.unit(i + k) === y.unit(j + k)) k++;
  return k;
}
/** Null unless all are strings. It can be null all the same. */
export const joinTexts = <T>(parts: T[], separator: string): string | null => (parts.every(p => typeof p === "string") ? parts.join(separator) : null);
/** -1, 0 or 1 if they are the same or begin to differ with spaces, digits or letters of one case. It can be 2 all the same. */
export function orderIfPlain(a: string, b: string): Int<-1, 2> {
  let k = 0;
  while (k < a.length && a[k] === b[k]) k++;
  return a === b ? 0 : !/^([ 0-9a-z]{2}|[ 0-9A-Z]{2})$/.test(a.charAt(k) + b.charAt(k)) ? 2 : a < b ? -1 : 1;
}
export const textBetween = (units: Narrow | Wide, from: u32, to: u32): string => units.text(from, to);
export const isConstant = (n: u32): boolean => n > 0x7fffffff;
export const textWith = (d: Cpu<256>, units: Narrow, from: u32, to: u32): string => units.text(from, to);
/** `spans` has where each begins and ends, every `step` places up to `count`. It can be null. */
export function withSpansReplaced(units: Narrow, begin: u32, end: u32, spans: Uint32Array, count: u32, step: Int<2, 65536>, by: string): string | null {
  let sum = "";
  let done = begin;
  for (let i = 0; i < count; done = spans[i + 1], i += step) sum += units.text(done, spans[i]) + by;
  return sum + units.text(done, end);
}
export const indexByHash = <T,>(items: T[], s: string, from: u32): int => items.indexOf(s as T, from);
export const isSameText = (a: string, b: string): boolean => a === b;
export const textOfUnit = (c: u16): string => String.fromCharCode(c);
export const narrowUnit = (s: string, i: int): u16 => s.charCodeAt(i);
export const wideUnit = narrowUnit;
export const eitherUnit = narrowUnit;
export const orderOfTexts = (a: string, b: string): int => (a < b ? -1 : a > b ? 1 : 0);
type Piece = string | number;
export const sum2 = (a: Piece, b: Piece): string => `${a}${b}`;
export const brief = <T>(make: () => T): T => make();
export const ifShort = brief;
export const tooLong = (): never => {
  throw new RangeError("Out of memory");
};
export const textPlus = (a: string, b: string): string => a + b;
export const sum3 = (a: Piece, b: Piece, c: Piece): string => `${a}${b}${c}`;
export const texts3 = (a: string, b: string, c: string): string => a + b + c;
export const texts3Again = texts3;
/** These may be null at any time. */
export const sumIfGrowing = (a: string, b: string): string | null => null;
export const sumIfFew = (a: string, b: string): string | null => (a.length + b.length <= 16 ? a + b : null);
export const knownPartIfFew = (s: Narrow, from: int, to: int, known: (hash: u32) => string): string | null => null;
export const partIfFew = (s: Narrow, from: int, to: int): string | null => (from >= 0 && to <= s.length && from < to && to - from <= 16 ? s.text(from, to) : null);
export const widePartIfFew = (s: Wide, from: int, to: int): string | null => (from >= 0 && to <= s.length && from < to && to - from <= 16 ? s.text(from, to) : null);
export const sum3IfFew = (a: string, b: string, c: string): string | null => (a.length + b.length + c.length <= 16 ? a + b + c : null);
export const sumOf = (count: int, part: (i: int) => unknown): string | null => Array.from({ length: count }, (_, i) => part(i)).join("");
export const textOfPair = (first: u16, second: u16): string => String.fromCharCode(first, second);
export const isGrowing = (s: string): boolean => false;
export const isBetween = (s: string): boolean => false;
export const isSameAsPart = (part: string, what: string): boolean => part === what;
export const appended = (s: string, more: string): string => s + more;
export const sum5 = (a: Piece, b: Piece, c: Piece, d: Piece, e: Piece): string => `${a}${b}${c}${d}${e}`;
export const asciiUpper = (s: string): string | null => (/[^\0-\x7f]/.test(s) ? null : s.toUpperCase());
export class Survey {
  readonly values: Fixed<unknown> = [];
  readonly sizes: Fixed<int> = [];
  readonly starts: Fixed<u32> = [0, 0];
  readonly referents: Fixed<u32> = [];
  readonly stack: int = -1;
}
export const enum Way {
  LeadsOn,
  Ends,
  Matters,
  Counts,
}
export const census = (isThorough: boolean, first: () => void, many: (first: unknown, count: int, size: int) => Way, one: (value: unknown, filled: u8, isHeld: boolean) => void): boolean =>
  (first(), true);
export const sizeWithParts = (value: unknown): int => 0;
export const bitFor = (holder: unknown, held: unknown): u8 => 0;
/** All that is alive, and what refers to what. */
export const survey = <R>(first: () => void, use: (all: Survey) => R): R => (first(), use(new Survey()));
/** `start` comes first, and then what can be got to from it by way of what `leadsOn` accepts. Null if that is a lot. */
export const surveyFrom = (start: unknown, leadsOn: (value: unknown, depth: int) => boolean): Survey | null => null;
export const isAtom = (s: string): boolean => false;
export const isFlat = (v: unknown): boolean => typeof v === "string";
export const isInParts = (s: string): boolean => false;
export const asWide = (s: string): string => s;
