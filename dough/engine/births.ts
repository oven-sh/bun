"use dough";
import { fixed, isInherited, weak } from "dough";
import { unlessTooLong } from "./index.ts";
import { givesBirth, rootOf, fittedIfPossible, foresight, isLongAgo, isServed, JSArray, originOfValue, realm, windowOpenedAt } from "./index.ts";
import { remember } from "./foresee-samples.ts";
import { discard, ancestryOf, Code, fickle, Fitted, JSObject, kindOf, Loose, NO_SHAPE, observing, Op, opAt, PlainObject, Shape } from "./index.ts";
import type { JS, Key } from "./index.ts";

/** What `Loose.born` says, and the last operand of an instruction that makes an object. */
export const enum Born {
  Elsewhere,
  Somewhere,
  First,
  /** In the operand: it is to be a `DoubleArray`. */
  Doubles = 0x7fff,
  /** In the operand: the object is to be fitted. The other bits are its last stage, unless that depends on the constructor. */
  Fits = 0x8000,
}

const MOST_REACHED = 512;
const MOST_HELD = 16;
const MOST_IN_FUNCTION = 1000;

const NONE: Gc<Set<Shape>> = new Set<Shape>();

export class Birth {
  reached: Gc<Set<Shape>> = NONE;
  hasLeft = false;
  /** If it stands for several instructions: the shapes of those that have left. */
  left: Gc<Set<Shape>> = NONE;
  told: number = 0;
  /** At how many different times it has been seen to make an object, and the last of them. */
  occasions = 0;
  private lastAt: number = 0;
  /** Of arrays. */
  hasFraction = false;
  uses: number = 0;
  detours: number = 0;
  /** If it stands for several instructions: how often the busiest has run. */
  most: number = 0;
  countedAt: number = -1;
  /** The same for the objects from before it was watched */
  former: Birth | null = null;

  constructor(
    readonly code: Code,
    /** Or `allOf` an operation. */
    readonly pc: int,
  ) {}

  noteOccasion(): void {
    if (windowOpenedAt - this.lastAt >= 2) this.occasions++;
    this.lastAt = windowOpenedAt;
  }

  leave(shape: Shape): void {
    if (foresight.isUnsure) return;
    if (this.pc >= 0) return void (this.hasLeft = true);
    if (this.left === NONE) this.left = new Set<Shape>();
    this.left.add(shape);
  }

  reach(shape: Shape): void {
    if (this.reached === NONE) this.reached = new Set<Shape>();
    this.reached.add(shape);
  }
}

export const births: Birth[] = [];

export function placeOfBirth(code: Code, pc: u32): u32 {
  return pc + (opAt(code, pc) === Op.New || opAt(code, pc) === Op.Inner ? 5 : opAt(code, pc) === Op.NewArray ? 4 : 3);
}

export function noteOccasion(code: Code, pc: u32): void {
  const born = code.ops[placeOfBirth(code, pc)];
  if (born >= Born.First && born < Born.Doubles) births[born - Born.First].noteOccasion();
}

export function makesDoubles(code: Code, pc: u32): boolean {
  const op = opAt(code, pc);
  return (op === Op.New || op === Op.NewArray || op === Op.CopyArray || (op === Op.Inner && givesBirth(code.ops[pc + 2]))) && code.ops[placeOfBirth(code, pc)] === Born.Doubles;
}

/** Stands for all these instructions in a function that has very many. */
export function allOf(op: Op): int {
  return -1 - op;
}

const UNNUMBERED = 0xffff;

export function madeIndirectly(target: Code, root: Shape): JSObject {
  if (target.born === UNNUMBERED) target.born = numbered(target, INDIRECTLY);
  if (target.born >= Born.Fits) return fittedIfPossible(root, target.born, target.room);
  const made = new PlainObject(root, Math.max(target.room, root.room));
  made.born = target.born;
  made.takeBadge();
  root.begun = (root.begun + 1) >>> 0;
  return made;
}

function numbered(code: Code, pc: int): u16 {
  if (births.length + Born.First >= Born.Doubles) return Born.Somewhere;
  return (births.push(new Birth(code, pc)) - 1 + Born.First) & 0xffff;
}

const birthsIn = new Map<Code, Gc<Birth[]>>();
let filed = 0;

export function forgetBirthsFrom(count: int): void {
  for (const b of births.splice(count)) birthsIn.delete(b.code);
  filed = Math.min(filed, count);
}

/** It has been run since the last window. What it has mostly made so far, it has probably made again. */
export function noteOccasionsIn(code: Code): void {
  const counts = code.observed!.counts;
  for (; filed < births.length; filed++) {
    const b = births[filed];
    if (!birthsIn.has(b.code)) birthsIn.set(b.code, []);
    if (b.pc >= 0) birthsIn.get(b.code)!.push(b);
  }
  birthsIn.get(code)?.forEach(b => void (b.occasions < 3 && counts[0] > 0 && 2 * counts[b.pc] >= counts[0] && b.noteOccasion()));
}

/** Stands for what is made with a constructor by other means. */
export const INDIRECTLY = allOf(Op.NewSpread);

export function numberBirths(code: Code, ops: Op[] = [Op.New, Op.NewObject, Op.NewArray, Op.CopyArray, Op.Inner]): void {
  if (code.cloth !== null || code.hosts !== null) discard(code);
  if (code.isConstructor && code.born === 0) code.born = UNNUMBERED;
  const some = code.starts.filter(pc => ops.includes(opAt(code, pc)));
  for (const op of some.length === 0 ? [] : ops) {
    const isDue = (born: u16): boolean => born === Born.Somewhere || (born === Born.Elsewhere && op !== Op.NewArray && op !== Op.CopyArray);
    const all = some.filter(pc => opAt(code, pc) === op && (op !== Op.Inner || givesBirth(code.ops[pc + 2])) && isDue(code.ops[placeOfBirth(code, pc)]));
    const one = all.length > MOST_IN_FUNCTION && op !== Op.Inner ? numbered(code, allOf(op)) : Born.Elsewhere;
    for (const pc of all) code.ops[placeOfBirth(code, pc)] = one !== Born.Elsewhere ? one : numbered(code, pc);
  }
}

/** Plaits leave out lists of which nobody wants to know. */
export function forgetBirthsOfLists(code: Code): void {
  for (const pc of code.starts) {
    const op = opAt(code, pc), isInner = op === Op.Inner && givesBirth(code.ops[pc + 2]);
    if (op !== Op.NewArray && op !== Op.CopyArray && !isInner) continue;
    const at = placeOfBirth(code, pc);
    if (code.ops[at] >= Born.First && code.ops[at] < Born.Doubles) code.ops[at] = isInner ? Born.Elsewhere : Born.Somewhere;
  }
}

/** What the last property of a shape has held. */
export class FieldSeen {
  kinds: int = 0;
  /** What `originOfClass` says of the objects that have no kind of their own. */
  readonly classes: u32[] = [];
  /** Of the ordinary objects. `NO_SHAPE` stands for all others. */
  readonly shapes: Shape[] = [];
  told: number = 0;
}

export const held = new Map<Shape, FieldSeen>();
/** The shapes of objects that could not have been fitted. */
export const unfitting = new Set<Shape>();
export const formerlyUnfitting = new Set<Shape>();
/** The last stages of objects that did not get along with their class. */
export const lost = new Set<Shape>();

/** By the last stage: where an object could not go. */
export const missed = new Map<Shape, Gc<Set<Shape>>>();

export function noteMissed(last: Shape, next: Shape, value: JS): void {
  if (!missed.has(last)) missed.set(last, new Set<Shape>());
  missed.get(last)!.add(next);
  noteHeld(next, next.count - 1, value);
}

const byAncestry = new Map<string, Shape>();
/** The roots that there are others like. */
/** How often. */
export const imitated = new Map<Shape, int>();

/** A class that is evaluated again gets shapes of its own, which a profile cannot tell from those of the first time. */
export function firstLike(shape: Shape): Shape {
  const known = shape.rare.like;
  if (known !== null) return known;
  const parent = shape.parent;
  if (shape.isDict || shape.isSpecial || (parent === null && (shape.proto === null || rootOf(shape) === null))) return (shape.more().like = shape);
  if (parent !== null) {
    const like = firstLike(parent);
    return (shape.more().like = like === parent ? shape : like.with(shape.table.keys[parent.count] as Key, shape.flagsAt(parent.count)));
  }
  const ancestry = unlessTooLong(() => ancestryOf(shape, fickle));
  const first = ancestry.includes("@") ? byAncestry.get(ancestry) : shape;
  if (first === undefined) byAncestry.set(ancestry, shape);
  const isSame = first !== undefined && first !== shape && unlessTooLong(() => ancestryOf(first, fickle)) === ancestry;
  if (isSame) imitated.set(first!, (imitated.get(first!) ?? 0) + 1);
  return (shape.more().like = isSame ? first! : shape);
}

const ROOMS: int[] = [0, 4, 8, 16, 32];

/** What has become of the arrays that start with `[]`. For these, `born` is one more than the place among the `growths`. */
class Growth {
  made: int = 0;
  /** How many have needed more than each of the `ROOMS`. */
  readonly beyond: int[] = [0, 0, 0, 0, 0];
  /** The same of those that have been looked at again later on */
  looked: int = 0;
  readonly longer: int[] = [0, 0, 0, 0, 0];

  constructor(
    readonly code: Code,
    readonly pc: u32,
  ) {}

  /** A loop is going to fill them with numbers. */
  areFilled = false;

  room(): int {
    if (this.areFilled) return 32;
    noteLengths();
    return ROOMS.find((_, i) => this.beyond[i] * 2 < this.made && this.longer[i] * 2 <= this.looked) ?? 32;
  }
}

const young: JSArray[] = [];

export function noteLengths(): void {
  for (const a of young.splice(0)) {
    const it = growths[a.born - 1];
    it.looked++;
    for (const [i, room] of ROOMS.entries()) if (a.length > room) it.longer[i]++;
  }
}

export const growths: Growth[] = [];
const growthsAt = new Map<Code, Gc<Map<int, u16>>>();

export function growthsIn(code: Code): Growth[] {
  const all: Growth[] = [];
  growthsAt.get(code)?.forEach(born => void (born !== 0 && all.push(growths[born - 1])));
  return all;
}

export function noteEmptyArray(code: Code, pc: u32, made: JSArray): void {
  if (!growthsAt.has(code)) growthsAt.set(code, new Map<int, u16>());
  const all = growthsAt.get(code)!;
  if (!all.has(pc) && growths.length < 0xffff) all.set(pc, growths.push(new Growth(code, pc)) & 0xffff);
  made.born = all.get(pc) ?? 0;
  if (made.born === 0) return;
  growths[made.born - 1].made++;
  if (young.length < 256) young.push(made);
}

export function noteAppending(a: JSArray): void {
  const i = ROOMS.indexOf(a.length);
  if (a.born !== 0 && i >= 0) growths[a.born - 1].beyond[i]++;
}

let madeFrom: Map<Shape, number> | null = null;

function timesOf(b: Birth): number {
  const o = b.code.observed;
  if (o === null || b.pc === INDIRECTLY) return b.pc < 0 ? Infinity : 0;
  if (b.pc >= 0) return o.counts[b.pc];
  if (b.countedAt !== o.looks) b.most = b.code.starts.reduce<number>((most, pc) => (allOf(opAt(b.code, pc)) === b.pc ? Math.max(most, o.counts[pc]) : most), 0);
  b.countedAt = o.looks;
  return b.most;
}

/** Tiers count no further at first. */
const MANY = 8;

/** Even if nobody has been watching */
export function isProbablyOneOfMany(o: JSObject): boolean {
  return isOneOfMany(o) || (o instanceof PlainObject && o.born >= Born.First && births[o.born - Born.First].code.ran >= MANY);
}

/** To watch it would be to set it apart from the others. */
export function isOneOfMany(o: JSObject): boolean {
  if (!(o instanceof PlainObject)) return o instanceof Fitted;
  if (o.born < Born.First || births[o.born - Born.First].code.source.isInternal) return false;
  if (o.ownShape.proto === realm.objectProto) return !births[o.born - Born.First].hasLeft && timesOf(births[o.born - Born.First]) >= MANY;
  if (madeFrom === null) {
    madeFrom = new Map<Shape, number>();
    for (const b of births) for (const shape of b.reached) if (b.pc >= 0) madeFrom.set(shape, (madeFrom.get(shape) ?? 0) + timesOf(b));
  }
  return (madeFrom.get(firstLike(o.ownShape)) ?? 0) >= MANY;
}

export function noteLeft(o: Loose): void {
  if (!(o instanceof JSArray) && o.born >= Born.First) births[o.born - Born.First].leave(o.ownShape);
}

/** In milliseconds. */
export const LONG_LIFE = 500;
/** The shapes of objects that are not fitted, though it is a while since others are, or that would still be there if others were. */
export const leftOver = new Set<Shape>();

/** It has been seen a while ago. */
function endures(o: JSObject, shape: Shape): boolean {
  if (windowOpenedAt === 0) return false;
  const witness = (shape.more().witness ??= weak<JSObject>(1));
  const age = windowOpenedAt - shape.rare.witnessedAt;
  if (witness[0] === o) return age > LONG_LIFE;
  if (witness[0] != null && age < 2 * LONG_LIFE) return false;
  witness[0] = o;
  shape.more().witnessedAt = windowOpenedAt;
  return false;
}

export function noteObject(o: JS): void {
  if (!(o instanceof Loose) || o instanceof JSArray) return;
  const shape = o.ownShape;
  if (isServed && !shape.rare.isLeftOver && (shape.stage !== 0 ? isLongAgo(shape.stage) : endures(o, shape))) {
    shape.more().isLeftOver = true;
    leftOver.add(shape);
  }
  const isFormer = isOlder(o), mark = isFormer ? 0xffff - o.born : o.born + 1;
  if (shape.rare.lastBorn === mark || o.born === Born.Somewhere) return;
  shape.more().lastBorn = mark & 0xffff;
  if (o.born === Born.Elsewhere) {
    if (!shape.isDict && !shape.isSpecial) (isFormer ? formerlyUnfitting : unfitting).add(shape);
    return;
  }
  const place = births[o.born - Born.First], birth = isFormer ? (place.former ??= new Birth(place.code, place.pc)) : place;
  if (shape.isDict || birth.reached.size >= (birth.pc < 0 ? 16 * MOST_REACHED : MOST_REACHED)) birth.leave(shape);
  else birth.reach(firstLike(shape));
}

/** The steps that add properties under which newer objects hold older ones */
export const holdingOlder = new Set<Shape>();

/** From before it was watched */
export function isOlder(v: JS): boolean {
  return observing.tellsAge && v instanceof PlainObject && isInherited(v);
}

export function isOrdinary(v: JS): v is PlainObject | Fitted {
  "use inline";
  return v instanceof PlainObject || v instanceof Fitted;
}

const askedOf = weak<Shape>(4096);
const steps = weak<Shape>(4096);

export function forgetSteps(): void {
  for (let i = 0; i < 4096; i++) askedOf[i] = steps[i] = undefined;
}

function stepThatAdds(shape: Shape, slot: int): Shape {
  const at = (shape.hash + slot * 61) & 4095;
  const known = steps[at];
  if (askedOf[at] === shape && known?.count === slot + 1) return known;
  askedOf[at] = shape;
  return (steps[at] = shape.upTo(slot + 1));
}

export function noteHeld(shape: Shape, slot: int, value: JS, isInOlder: boolean = false): void {
  if (shape.isDict || shape.isSpecial || slot < 0) return;
  const step = firstLike(stepThatAdds(shape, slot));
  if (foresight.isWanted && !foresight.isOn) remember(step, value);
  let h = step.rare.held;
  if (h === null) held.set(step, (h = step.more().held = new FieldSeen()));
  const kind = kindOf(value);
  if (kind === 11 && h.classes.length < 4 && !h.classes.includes(originOfValue(value))) h.classes.push(originOfValue(value));
  if (kind !== 11 || !h.classes.includes(originOfValue(value))) h.kinds |= 1 << kind;
  if (!isOrdinary(value)) return;
  noteObject(value);
  if (!isInOlder && isOlder(value)) holdingOlder.add(step);
  const seen = firstLike((value as JSObject).shape);
  const one = h.shapes.length >= MOST_HELD || seen.isDict ? NO_SHAPE : seen;
  if (!h.shapes.includes(seen) && !h.shapes.includes(one)) h.shapes.push(one);
}

export function noteProperty(o: JSObject, slot: int): void {
  if (!observing.isClose) return;
  noteObject(o);
  if (slot >= 0) noteHeld(o.shape, slot, o.slot(slot), isOlder(o));
  const before = slot >= 0 && slot === o.shape.count - 1 && o.slot(slot) === o ? o.shape.parent : null;
  const shapes = before === null ? undefined : firstLike(o.shape).rare.held?.shapes;
  if (shapes?.includes(firstLike(before!)) === false) shapes.push(firstLike(before!));
}
