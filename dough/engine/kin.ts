"use dough";
// Lists that are made in one place are a family. If plaits compute with what is in them, all are packed, until something cannot deal with that.
import { EMPTY, heldAsInt32, isProfiled, weak } from "dough";
import { Born, Code, DoubleArray, eachFrame, epochs, holes, isEager, JSArray, mayPack, newArrayOfLength, noteUnpacked, O, observing, realm, tellPacked } from "./index.ts";
import type { JS } from "./index.ts";

const enum Kin {
  Loose,
  Packs,
  Left,
}

const FAMILIES = 1024;
export const SHORTEST_KIN = 4;
const LONGEST = 1 << 22;
const FEW = 256;
const MOST_BORN = 4096;
const MOST_ALIVE = 16384;
const MOST_LEFT = 4;
const MOST_STRAYS = 8;
/** In a millisecond */
const STRAYS = 2;
const states = new Uint8Array(FAMILIES);
const counts = new Uint16Array(FAMILIES);
const lastBorn = new Int32Array(FAMILIES);
const detours = new Uint16Array(FAMILIES);
/** Where the function begins that makes them */
const makers = new Int32Array(FAMILIES);

/** By the serial numbers of plaits. `packedIn`: those before do not know of the last family. */
export const kin = { era: 0, packedIn: 0, hasPacked: false };

let alive = weak<DoubleArray>(1);
let [room, used, swept, refused, left] = [1, 0, 0, 0, 0];
let strays: number = MOST_STRAYS;
let strayAt: number = 0;

export function familyAt(code: Code, pc: u32): u16 {
  if (code.source.isInternal || !mayPack()) return 0;
  const family = 1 + ((code.start * 31 + code.source.length * 7 + pc) % (FAMILIES - 1));
  makers[family] = code.start;
  return family & 0xffff;
}

const familyOf = (it: DoubleArray): int => (it.birth - Born.Doubles) & (FAMILIES - 1);
export const markOfKin = (it: DoubleArray): i32 => 1 << (it.birth & 31);
export const isLoose = (it: DoubleArray): boolean => states[familyOf(it)] === Kin.Loose;
export const hasLeft = (it: DoubleArray): boolean => states[familyOf(it)] === Kin.Left;

export function mayGrow(family: u16): boolean {
  "use inline";
  return states[family & (FAMILIES - 1)] !== Kin.Left;
}

export function isKin(v: JS | Empty): v is DoubleArray {
  return v instanceof DoubleArray && v.birth > Born.Doubles;
}

function makeRoomForMore(): void {
  let kept = 0;
  for (let i = 0; i < used; i++) {
    const it = alive[i];
    alive[i] = null;
    if (it != null && (it.hasDoubles || !hasLeft(it))) alive[kept++] = it;
  }
  [used, swept] = [kept, 0];
  let wanted = 64;
  while (wanted < 2 * used && wanted < MOST_ALIVE) wanted *= 4;
  if (wanted === room) return;
  const more = weak<DoubleArray>((room = wanted));
  for (let i = 0; i < used; i++) more[i] = alive[i] ?? null;
  alive = more;
}

export function newKin(length: u32, family: u16): JSArray {
  "use noinline";
  const at = family & (FAMILIES - 1);
  if (at === 0 || states[at] === Kin.Left || length > LONGEST) return holes(length, realm.arrayShape);
  const it = new DoubleArray((Born.Doubles + at) & 0xffff, 0, []);
  it.holdDoubles(false);
  it.elems = new Array<JS | Empty>(length).fill(EMPTY);
  lastBorn[at] = kin.era;
  if (++counts[at] > MOST_BORN) return leaveKin(it), makeRoomForMore(), it;
  if (used === room && (room < MOST_ALIVE || (++refused & 4095) === 0)) makeRoomForMore();
  if (used < room) alive[used++] = it;
  return it;
}

/** For the script that has called */
export function familyOfCaller(): u16 {
  let family: u16 = 0;
  if (mayPack()) eachFrame((fn, pc) => ((family = familyAt(fn.code, pc)), false));
  return family;
}

export const newKinOfCaller = (length: u32): JSArray => newKin(length, familyOfCaller());

/** For what goes through another list */
export function newListForCaller(length: number): JSArray {
  "use inline";
  return !isProfiled() && length >= 2 * SHORTEST_KIN && length <= LONGEST ? newKinOfCaller(length >>> 0) : newArrayOfLength(length, realm.arrayShape);
}

const LOOKED_AT = 64;
const isNumber = (v: JS | Empty | undefined): boolean => typeof v === "number";

/** By the look of it */
function canBePacked(it: DoubleArray): boolean {
  const flags = it.flags & (O.Extensible | O.Relied | O.Promised | O.Asked | O.Guarded | O.Marked);
  return !it.sparse && flags === O.Extensible && it.ownShape === realm.arrayShape && !epochs.indexedProtos && isNumber(it.elems.at(-1)) && it.elems.slice(0, LOOKED_AT).every(isNumber);
}

/** How many it has packed. No native code may be in the middle of something, but for a call of a script. */
function sweep(from: int): int {
  let packed = 0;
  for (let i = from; i < used; i++) {
    const it = alive[i];
    if (it == null) continue;
    const state = states[familyOf(it)];
    if (state === Kin.Left && it.hasDoubles) it.unpackQuietly();
    else if (state === Kin.Packs && canBePacked(it) && it.pack()) packed++;
  }
  swept = used;
  return packed;
}

/** As the others of its family are */
export const isToBePacked = (it: DoubleArray): boolean => states[familyOf(it)] === Kin.Packs && canBePacked(it);

const hasRested = (it: DoubleArray): boolean => isEager || kin.era - lastBorn[familyOf(it)] >= 2;

/** `by`: what may be called again */
export function mayBeWorthPacking(it: DoubleArray, by: Code | null): boolean {
  const isOwn = by !== null && makers[familyOf(it)] >= by.start && makers[familyOf(it)] < by.end;
  return isEager || (!isOwn && (hasRested(it) || counts[familyOf(it)] <= FEW));
}

/** None has been made for a while, and there are fractions. */
export function isWorthPacking(v: DoubleArray): boolean {
  if (!hasRested(v) || !mayPack() || !canBePacked(v)) return false;
  const hasFractions = (it: DoubleArray): boolean => it.elems.slice(0, LOOKED_AT).some(x => isNumber(x) && !heldAsInt32(x) && x !== 0);
  for (let [i, more] = [0, LOOKED_AT]; i < used && more > 0; i++) {
    const it = alive[i];
    if (it != null && it.birth === v.birth && more-- > 0 && hasFractions(it)) return true;
  }
  return hasFractions(v);
}

/** `since`: the first plait to know */
export function packFamily(it: DoubleArray, since: int): void {
  const at = familyOf(it), isNew = states[at] === Kin.Loose;
  if (states[at] === Kin.Left) return;
  if (canBePacked(it) && !it.pack()) return releaseKin(it);
  [states[at], counts[at], kin.hasPacked] = [Kin.Packs, 0, true];
  if (isNew) kin.packedIn = since;
  if (isNew) tellPacked(at, "packed");
  sweep(isNew ? 0 : swept);
}

function mayStray(): boolean {
  const now = performance.now();
  strays = Math.min(strays + (now - strayAt) * STRAYS, MOST_STRAYS) - 1;
  strayAt = now;
  return strays >= 0;
}

/** It has come where packed lists are expected. Whether it is one now. */
export function takeStray(it: DoubleArray): boolean {
  if (hasLeft(it) || !canBePacked(it) || !mayStray()) return false;
  packFamily(it, kin.era + 1);
  return it.hasDoubles;
}

export const isLastBorn = (it: DoubleArray): boolean => used > 0 && alive[used - 1] === it;

export const takeStrays = (): boolean => swept < used && mayStray() && sweep(swept) > 0;

export function leaveKin(it: DoubleArray): void {
  const was = states[familyOf(it)];
  states[familyOf(it)] = Kin.Left;
  if (was !== Kin.Packs) return;
  tellPacked(familyOf(it), "unpacked");
  const isOver = ++left >= MOST_LEFT && !isEager;
  if (isOver) states.fill(Kin.Left);
  noteUnpacked(isOver ? -1 : markOfKin(it));
}

/** With all its family */
export function releaseKin(it: DoubleArray): void {
  leaveKin(it);
  if (it.hasDoubles) it.unpackQuietly();
  sweep(0);
}

/** Who watches is not to take them for lists that are born that way. */
export function unpackKin(isForGood: boolean): void {
  if (isForGood) states.fill(Kin.Left);
  for (let i = 0; kin.hasPacked && i < used; i++) if (alive[i]?.hasDoubles === true) alive[i]!.unpackQuietly();
  swept = 0;
}

/** It is used by code that takes its time. True if that has been its end. */
export function noteDetourOfKin(it: DoubleArray): boolean {
  if (++detours[familyOf(it)] === 0xffff) leaveKin(it);
  return unpackIfUnwanted(it);
}

export function noteSlowStep(over: JS): void {
  if (isKin(over) && over.hasDoubles) noteDetourOfKin(over);
}

export function unpackIfUnwanted(v: JS): boolean {
  return isKin(v) && v.hasDoubles && (observing.isOn || hasLeft(v)) && v.unpackQuietly();
}
