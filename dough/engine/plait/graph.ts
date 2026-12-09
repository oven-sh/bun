"use dough";
"use on demand";
// What a plait is made from: values that are assigned once, in blocks that only loops lead back to.
import { needsOf, traitsOf } from "dough";
import { K, Type } from "./cases.ts";
import { plaited } from "./forms.ts";
import type { Plaited } from "./forms.ts";
import { N, SETTLED, TOLD, withMark } from "./nodes.ts";

export * as g from "./nodes.ts";
export { ANYTHING, At, IS_AHEAD, kindsOfType, MAY_PAIR, N, Outlook, Pool, Recipe, Rep, SETTLED, TOLD, Unfit, withMark, withRoom } from "./nodes.ts";

/** What a node may change, and what one depends on. From `Field` on: properties and variables, by their names. */
export const enum Heap {
  Nothing = -1,
  Shapes,
  Slots,
  Lengths,
  Elements,
  /** Of arrays to which nothing else refers. */
  OwnElements,
  /** Those that are objects. To write over another leaves them alone. */
  Rows,
  /** See tables.ts. They change with all elements and lengths, unless it has been shown that the list is another. */
  Tables,
  Bytes,
  /** Of maps and sets */
  Entries,
  /** Shapes that objects leave. */
  Left,
  Field = Left + 4,
  Count = Field + 18,
}
export const ALL_OF_HEAP = -1 >>> (32 - Heap.Count);

// ── stencils ──

const enum Form {
  IsLong = 1 << 10,
  Tie = 1 << 11,
  Number = 1 << 14,
  GivesUp = 1 << 17,
  Branches = 1 << 18,
  IsSure = 1 << 19,
  Kept = 1 << 20,
  IsProven = 1 << 23,
}
export const CASES = N.Constant;
export const caseOfForm = (form: u32): int => (form & 1023) | ((form >>> 14) & 1024);
/** By case: one more than the number of the stencil. Quick ones by the unit that is tied, and by whether a number stands for the last one. */
const quick = new Uint16Array(CASES * 16);
const sure = new Uint16Array(CASES * 16);
/** Those with an operand in the frame. */
const kept = new Uint16Array(CASES * 80);
const lacking = new Uint8Array(CASES);
const placeOfKept = (which: int, tie: int, hasNumber: boolean, isSure: boolean, unit: int): int => which * 80 + tie * 16 + (hasNumber ? 8 : 0) + (isSure ? 4 : 0) + unit - 1;
/** For places that are known to be among the elements */
const proven = new Map<int, int>();
/** In place of a tie */
export const AT_LENGTH = 7;
const keyOfProven = (which: int, tie: int, hasNumber: boolean, unit: int): int => which * 128 + tie * 16 + (hasNumber ? 8 : 0) + unit;
/** By case: the unit that has the place, if it shows that */
export const placeIn = new Uint8Array(CASES);
export const long = new Uint16Array(CASES);
/** After which all registers are lost. */
export const bare = new Uint16Array(CASES);
/** By case and unit: types. */
export const reads = new Uint8Array(CASES * 4);
export const writes = new Uint8Array(CASES);
export const roomAtBirth = new Uint8Array(CASES);
export const numberFor = new Uint8Array(CASES);
export const givesUp = new Uint8Array(CASES);
export const branches = new Uint8Array(CASES);
export const losesFloats = new Uint8Array(CASES);
/** The unit that names what has to have room, and whether the case shows that it has. */
export const owners = new Uint8Array(CASES);
export const showsRoom = new Uint8Array(CASES);
/** By stencil: it has a way to try again. */
export const triesAgain: u8[] = [];
/** By case, and by stencil: what is spread is not good any more. */
export const disturbs = new Uint8Array(CASES);
/** A bit for each register that a quick form changes, if only for a while */
export const alters = new Uint8Array(CASES);
export const isCalm: u8[] = [];

for (let i = 0; needsOf<Plaited>(plaited, i, 5) !== 0; i++) {
  const [form, traits] = [needsOf<Plaited>(plaited, i, 5), traitsOf<Plaited>(plaited, i)];
  const [which, tie, number] = [caseOfForm(form), (form >> 11) & 7, (form >> 14) & 7];
  triesAgain.push((traits >>> 26) & 1);
  isCalm.push((needsOf<Plaited>(plaited, i, 4) >>> 23) & 1);
  if (traits !== 0) disturbs[which] |= isCalm[i] ^ 1;
  if (tie !== 1) alters[which] |= (traits >>> 12) & 14;
  if ((form & Form.IsProven) !== 0) {
    if (traits !== 0) proven.set(keyOfProven(which, (form & Form.IsLong) !== 0 ? AT_LENGTH : tie, number !== 0, (form >> 20) & 7), i + 1);
    else lacking[which] |= 1 << ((form >> 20) & 7);
    continue;
  }
  if (((form >> 20) & 7) !== 0) {
    kept[placeOfKept(which, tie, number !== 0, (form & Form.IsSure) !== 0, (form >> 20) & 7)] = i + 1;
    if (traits === 0) lacking[which] |= 1 << ((form >> 20) & 7);
    continue;
  }
  if (tie + number === 0 && (form & Form.IsSure) === 0) {
    for (let k = 0; k < 4; k++) reads[which * 4 + k] = needsOf<Plaited>(plaited, i, 0) >>> (8 * k);
    writes[which] = needsOf<Plaited>(plaited, i, 1);
    if (needsOf<Plaited>(plaited, i, 4) >>> 31 === 0) roomAtBirth[which] = needsOf<Plaited>(plaited, i, 2);
    givesUp[which] = Number((form & Form.GivesUp) !== 0);
    branches[which] = Number((form & Form.Branches) !== 0);
  }
  if (traits === 0) continue;
  if (tie === 7) bare[which] = i + 1;
  else if ((form & Form.IsLong) !== 0) {
    long[which] = i + 1;
    losesFloats[which] = (needsOf<Plaited>(plaited, i, 4) >>> 17) & 1;
  } else ((form & Form.IsSure) !== 0 ? sure : quick)[which * 16 + tie * 2 + (number !== 0 ? 1 : 0)] = i + 1;
  const room = needsOf<Plaited>(plaited, i, 4) >>> 24;
  if ((room & 136) === 136) placeIn[which] = 2 + (room & 3);
  else if ((room & 24) !== 0) owners[which] = 1 + (room & 3);
  if (room < 128) showsRoom[which] |= (room >> 3) & 1;
  if (number !== 0) numberFor[which] = number;
}

export const sureForm = (which: int, tie: int, hasNumber: boolean): int => sure[which * 16 + tie * 2 + (hasNumber ? 1 : 0)];

export const provenForm = (which: int, tie: int, hasNumber: boolean, unit: int): int => proven.get(keyOfProven(which, tie, hasNumber, unit)) ?? 0;

export function keptForm(which: int, tie: int, hasNumber: boolean, isSure: boolean, unit: int): int {
  return ((lacking[which] >> unit) & 1) === 0 ? kept[placeOfKept(which, tie, hasNumber, isSure, unit)] : 0;
}

for (let op = K.JLt; op <= K.JNotShapeOf3; op++) disturbs[op] |= disturbs[K.JLt + ((op - K.JLt) ^ 1)];

export const quickForm = (which: int, tie: int, hasNumber: boolean): int => quick[which * 16 + tie * 2 + (hasNumber ? 1 : 0)];

const above = new Uint8Array(64);
for (const it of [Type.Loose, Type.Text, Type.Scope, Type.Stepper, Type.Block, Type.Shape, Type.Resumable, Type.Walker, Type.Reader, Type.Listing]) above[it] = Type.Value;
for (const it of [Type.Array, Type.Closure, Type.Typed, Type.Plain, Type.Generator, Type.Keyed]) above[it] = Type.Loose;
above[Type.Doubles] = Type.Array;
above[Type.Real] = Type.Odd;
above[Type.Ordinary] = Type.Plain;
above[Type.Staged] = Type.Value;

/** For `heap`: it has given up ahead of a loop. */
export const STAYS = 255;

/** What a place is known to have: a type, and the number of elements for which it has shown room. */
export const MOST_ROOM = 568;
export const MOST_MARKS = 126;
export const isTold = (known: int): boolean => (known & TOLD) !== 0 && (known & 63) < Type.Count;
export function roomIn(known: int): int {
  const [type, mark] = [known & 63, (known >> 6) & 127];
  return type >= Type.Count ? known >> 6 : mark > 64 && type !== Type.Int && type !== Type.Staged ? mark * 8 - 448 : Math.max(mark, type === Type.Plain || type === Type.Ordinary ? 2 : 0);
}
/** As the nucleus is told */
export const markIn = (known: int): int => ((known & 63) < Type.Count && roomIn(known) > 64 ? (known >> 6) & 127 : roomIn(known));
export const roomOfBadge = (badge: int): int => badge & 31;
/** How many numbers there are for bytes that stay where they are */
export const MOST_SETTLED = 16;
/** What a place among such elements has for room, or 0. */
export const MARKED = 24;
export const markFor = (number: int, size: int): int => (number < MARKED ? number * 4 + size : number >= SETTLED && number < SETTLED + 32 - MARKED ? (number - SETTLED + MARKED) * 4 + size : 0);
export const isClean = (known: int): boolean => (known & 63) === Type.Int;
export const unmarked = (known: int): int => (isClean(known) ? Type.Int : isStaged(known) ? known & ~TOLD : known);
export const isSpread = (known: int): boolean => (known & 63) >= Type.Count && roomIn(known) < SETTLED;
/** What is spread has its number there. */
export const withoutRoom = (known: int): int => ((known & 63) >= Type.Count ? known : unstaged(known) & 63);
/** What a node that has to do with stages says ahead of its units */
export const enum Staged {
  IsShown = 1,
  Lasts = 2,
  IsObject = 4,
}
/** It has the number of the stages there. */
export const isStaged = (known: int): boolean => (known & 63) === Type.Staged;
export const unstaged = (known: int): int => (isStaged(known) ? Type.Value : known);

export function fits(from: int, to: int): boolean {
  if (isStaged(from) || isStaged(to)) return from === to || (from & ~TOLD) === to || to === Type.Value || (to & 63) === Type.Raw;
  let at = from & 63;
  while (at !== (to & 63) && at !== Type.Raw) at = above[at];
  return at === (to & 63) && roomIn(from) >= roomIn(to) && (isTold(from) || !isTold(to));
}

export function join(a: int, b: int): int {
  if (isStaged(a) || isStaged(b)) return ((a ^ b) & ~TOLD) === 0 ? a & ~TOLD : join(unstaged(a), unstaged(b));
  let at = a & 63;
  while (!fits(b, at)) at = above[at];
  return at >= Type.Count ? withMark(at, Math.min(a >> 6, b >> 6)) : withMark(at, Math.min((a >> 6) & 127, (b >> 6) & 127)) | (isTold(a) && isTold(b) ? TOLD : 0);
}
