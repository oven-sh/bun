// Stencils: functions whose code is copied while the program runs, with numbers filled in that are known then.
import { i64, int } from "dough";
import { CONVENTION, PRESERVES_NONE, SHIFT_IN_FUNCTION } from "../all.ts";
import { Aliases, findEscapes, Parts, rootOf } from "./alias.ts";
import { Refused } from "./variables.ts";
import { forgetEdge, goOnly, retarget } from "./edges.ts";
import { commutes } from "./fold.ts";
import { Block, drop, eachOperand, fits32, Fl, Fn, Ins, insertBefore, Op, Site, sizeOf, Ty, unlink } from "./ir.ts";
import { between, betweenU, Known, SWAPPED } from "./known.ts";
import { chanceOf, findLoops, order, sweep } from "./order.ts";
import type { World } from "./world.ts";

/** What fills it. From one to seven: that unit of the instruction. */
export const enum Hole {
  /** Less than 2^25. */
  Place = 8,
  /** The address of all units, and of what describes the copy. */
  Units,
  Cloth,
  /** The number of the last row of the table that follows, and its address. */
  LastRow,
  Rows,
  /** A bit for each register and each word of the frame that has a value. The last byte is the size of the frame. */
  Values,
  MoreValues,
  // Plus the unit.
  Signed = 16,
  Byte = 24,
  Pair = 32,
  /** Its low 30 bits. */
  Near = 40,
  SignedPair = 48,
  /** A multiple of 8 below 2^21. */
  Gate = 56,
  Which = 63,
  /** So often: how far it is shifted. */
  Shifted = 64,
  /** So often: one more than the number of the list whose element it is, at the place that the rest says, plus imm. */
  Listed = 256,
}

/** What has to be done to a copy, times 4096, plus the hole. */
export const enum Mend {
  Number,
  Word,
  /** A distance to what stays where it is, and to another place of the copy, in four bytes or in one. */
  Fixed,
  Part,
  Near,
  // Where it goes: to the instruction that follows, to the one that it names, to what does the same at length.
  Next,
  Target,
  Again,
  /** A number of one byte. */
  Byte,
  /** See spools.ts. */
  Spool,
}
export const SHIFT_OF_MEND = 12;
/** Of a number for which one byte may do, so often: how far ahead of it the byte is that says so, and eight more if that is the opcode. */
export const NARROWS = 256;

export const enum Trait {
  Gives = 1,
  /** The first part ends in a jump of five bytes to the next instruction. */
  Falls = 2,
  GivesUp = 4,
}

/** What a name means. The number that follows it is added. */
export const enum Stands {
  ForHole = 0x100,
  /** (n): so many bytes lie above the return address of the first of the functions that jump to each other. */
  ForAbove = 0x200,
  /** (n): this is the first. */
  ForOpens = 0x300,
  /** (f): it is such a one, which only keeps the context. With four, (f, tag, mask): see tags.ts. */
  ForBare = 0x400,
  /** (place, value): it is there. */
  ForHolds = 0x500,
  /** (n): the element of a list. */
  ForListed = 0x600,
  /** What follows is seldom needed. With one: but it is done all the same. */
  ForSeldom = 0x700,
  /** Goes to the instruction at any place. */
  ForOnward = 0x800,
  /** It does not hold. What would follow is what does the same at length. With one: it shows how to get there. */
  ForNever = 0x900,
  /** (): the address above that to which it returns. See `LOOSE`, and with one `CUTS`. */
  ForLoose = 0xa00,
  /** See `Strand`. */
  ForStrand = 0xb00,
  /** See `noteWidth`. With two, (word, number): whether it is not below. See `Fl.Tells`. */
  ForSmall = 0xc00,
  /** (place), (place, value): so many bytes at once. */
  ForTake = 0xd00,
  ForGive = 0xe00,
  IsStencil = 0xf00,
}
const NAMES = "hole above opens bare holds listed seldom onward never loose strand small take give stencil".split(" ").map(it => "__" + it);

export function standingOf(name: string): u16 {
  const at = name.startsWith("__") ? NAMES.findIndex(it => name.startsWith(it)) : -1;
  return at < 0 ? 0 : ((at + 1) << 8) | (parseInt("0" + name.slice(NAMES[at].length)) & 255);
}

export const BARE = 5;
// Of the arguments with which a stencil is entered: those that last, what has been computed last, the place.
const LASTING = 4;
const LATEST = 4;
const PLACE = 5;
/** In the name of a stencil, beside the unit that names what it takes to be computed last: it hands on whatever that costs. */
const FETCHES = 8;
/** And sixteen times: how much of what is not usual it does itself. */
const enum Cut {
  WhatNeedsNoCall,
  Nothing,
  All,
}
/** Beside how far it is to the next instruction. */
export const GIVES = 256;
/** And that is what it has been given. */
const KEEPS = 512;

export const isWord = (hole: int): boolean =>
  hole >= Hole.Listed || hole === Hole.Units || hole === Hole.Cloth || (hole >= Hole.Rows && hole <= Hole.MoreValues);
const isUnit = (v: Ins): boolean => v.op === Op.Hole && v.x < Hole.Place;

export function knownOfHole(i: Ins): Known | null {
  const which = i.x & Hole.Which;
  if (isWord(i.x) || i.x > Hole.Which || i.ty !== Ty.I64) return null;
  if (which >> 3 === Hole.Signed >> 3) return between(Ty.I64, -0x8000n, 0x7fffn);
  if (which >> 3 === Hole.SignedPair >> 3) return between(Ty.I64, -0x80000000n, 0x7fffffffn);
  return betweenU(Ty.I64, 0n, MOST[which >> 3]);
}

/** By eight. */
const MOST: u64[] = [0xffffn, 0x1ffffffn, 0n, 0xffn, 0xffffffffn, 0x1fffffffn, 0n, 0x1ffff8n];

/** Four bytes with a sign have room for the sum. */
export function fitsWith(hole: int, more: i64): boolean {
  const [kind, times] = [(hole & Hole.Which) >> 3, 1n << i64((hole / Hole.Shifted) & 3)];
  if (kind === Hole.Signed >> 3) return fits32(more - 0x8000n * times) && fits32(more + 0x7fffn * times);
  return kind === Hole.SignedPair >> 3 ? more === 0n : fits32(more + i64(MOST[kind]) * times);
}

/** It can stand where the processor takes four bytes, with their sign if that is for eight. */
export const isNumber = (v: Ins): boolean =>
  v.op === Op.Hole &&
  !isWord(v.x) &&
  v.imm === 0n &&
  v.y === 0 &&
  (v.ty === Ty.I32 || ((v.x & Hole.Which) >> 3 !== Hole.Pair >> 3 && v.fl === 0));

/** So can its sum with a constant. */
export const isNumberAndMore = (v: Ins): boolean =>
  v.op === Op.Add && isNumber(v.a) && v.b.isConst && fits32(v.b.imm) && fitsWith(v.a.x, v.b.imm);

/** Which unit of the instruction it reads, or zero. */
export function unitReadBy(load: Ins): int {
  if (load.x !== Ty.U16 || load.a.op !== Op.Add) return 0;
  const it = new Parts(load.a);
  const at = it.offset + load.imm;
  if (it.base.op !== Op.Hole || it.base.x !== Hole.Units || it.index?.op !== Op.Hole || it.index.x !== Hole.Place || it.shift !== 1)
    return 0;
  return at > 0n && at < 16n && (at & 1n) === 0n ? int(at >> 1n) : 0;
}

export const withoutWidth = (v: Ins): Ins => (v.op === Op.Trunc || v.op === Op.Zext ? withoutWidth(v.a) : v);

/** So that equal addresses are found to be equal everywhere. */
export function hoistAddresses(fn: Fn): void {
  for (const b of fn.blocks) {
    for (let i = b === fn.entry ? null : b.first; i !== null;) {
      const next: Ins | null = i.next;
      let isEarly = i.op === Op.Hole || i.op === Op.Add || i.op === Op.Shl || i.op === Op.Trunc || i.op === Op.Zext;
      const isUp = (v: Ins): boolean => v.isConst || (v.block === fn.entry && v.isPure) || v.op === Op.Param;
      eachOperand(i, v => void (isEarly &&= isUp(v)));
      if (isEarly) {
        unlink(i);
        insertBefore(fn.entry.end, i).fl &= ~Fl.Fits;
      }
      i = next;
    }
  }
  fn.isRenewed = true;
}

export function leaveListed(i: Ins, stands: u16[]): void {
  const n = withoutWidth(i.args[0]);
  const isSum = n.op === Op.Add && n.b.isConst;
  const hole = isSum ? withoutWidth(n.a) : n;
  const more = isSum ? n.b.imm : i64(0);
  if (hole.op !== Op.Hole || !(isUnit(hole) || hole.x >> 3 === Hole.Pair >> 3) || !fits32(more)) throw new Refused("not known in time");
  i.x = hole.x + ((stands[i.x] & 7) + 1) * Hole.Listed;
  i.op = Op.Hole;
  i.imm = more;
  i.list = null;
  i.y = i.fl = 0;
}

/** The ways out whose end whoever copies it can tell get that in imm. */
export function findExits(fn: Fn, stands: u16[]): void {
  let step: i64 = -1n;
  let target = 0;
  for (const b of fn.blocks.slice().sort((x, y) => y.frequency - x.frequency || x.order - y.order)) {
    for (let i = b.first; i !== null; i = i.next) {
      if (i.op !== Op.Call || (i.fl & Fl.Direct) === 0) continue;
      if (stands[i.x] >> 8 === Stands.ForListed >> 8) leaveListed(i, stands);
      else if (stands[i.x] === Stands.ForOnward) {
        const to = withoutWidth(i.args[PLACE]);
        const from = to.op === Op.Add && to.b.isConst ? withoutWidth(to.a) : to;
        if (from.op !== Op.Hole) continue;
        const by = from === to ? i64(0) : to.b.imm;
        if (from.x === Hole.Place && by > 0n && by < 256n && (step < 0n || step === by))
          i.imm = i64(Mend.Next << SHIFT_OF_MEND) | (step = by);
        else if (from.x >> 3 === Hole.Pair >> 3 && from === to && (target === 0 || target === from.x))
          i.imm = i64((Mend.Target << SHIFT_OF_MEND) | (target = from.x));
        else continue;
        i.args[PLACE] = fn.undef(Ty.I64);
      }
    }
  }
  sweep(fn);
}

const SELDOM = 0.05;
const SHORT = 4;
/** So many blocks are as bad as a call. */
const FAR = 50;
const mendOf = (i: Ins): int => int(i.imm >> i64(SHIFT_OF_MEND));

/** What it writes may have been read by then. */
function isReadAhead(store: Ins, aliases: Aliases): boolean {
  const meets = (from: Ins | null): boolean => {
    for (let i = from; i !== null; i = i.prev) {
      if (i.op === Op.Load ? aliases.mayChange(store, i.a, i.imm, sizeOf(i.x), i.y) : (i.fl & Fl.Reads) !== 0) return true;
    }
    return false;
  };
  const ahead = new Set<Block>(store.block.pred);
  for (const b of ahead) for (const from of b.pred) ahead.add(from);
  return meets(store.prev) || [...ahead].some(b => meets(b.last));
}

/** What is seldom needed is left to another, as long as nothing has been changed. Needs to know how often blocks run. */
export function giveUp(fn: Fn, world: World): void {
  const stands = world.stands;
  findEscapes(world, fn);
  const aliases = new Aliases(world, fn);
  const standing = (i: Ins): int => (i.op === Op.Call && (i.fl & Fl.Direct) !== 0 ? stands[i.x] : 0);
  const has = (b: Block, test: (i: Ins) => boolean): boolean => {
    for (let i = b.first; i !== null; i = i.next) if (test(i)) return true;
    return false;
  };
  const goesOn = (i: Ins): boolean => standing(i) === Stands.ForOnward;
  const jumps = (i: Ins): boolean => i === i.block.first && i.op === Op.Call && (i.fl & Fl.HasToJump) !== 0 && (goesOn(i) || fn.above < 0);
  const isSign = (i: Ins): boolean => standing(i) === Stands.ForSeldom;
  const isAside = (i: Ins): boolean => standing(i) === Stands.ForSeldom + 1;
  const calls = (i: Ins): boolean => i.op === Op.Call && (i.fl & Fl.HasToJump) === 0 && standing(i) === 0;
  const notesPlace = (i: Ins): boolean =>
    withoutWidth(i.b).op === Op.Hole && withoutWidth(i.b).x === Hole.Place && new Parts(i.a).index !== null;
  const canBeRepeated = (i: Ins): boolean =>
    i.op === Op.Store &&
    ((i.fl & Fl.Pretended) !== 0 || (rootOf(i.a).op === Op.Above ? fn.above < 0 : notesPlace(i) && !isReadAhead(i, aliases)));
  const changes = (i: Ins): boolean => i.changes && !canBeRepeated(i) && !isSign(i) && !isAside(i);
  const spread = (holds: (b: Block, above: boolean) => boolean): Uint8Array => {
    const found = new Uint8Array(fn.blocks.length);
    for (let again = true; again;) {
      again = false;
      for (const b of fn.blocks) {
        if (
          found[b.order] === 1 ||
          !holds(
            b,
            b.pred.some(from => found[from.order] === 1),
          )
        )
          continue;
        found[b.order] = 1;
        again = true;
      }
    }
    return found;
  };
  const never = fn.blocks.find(b => has(b, i => standing(i) >> 8 === Stands.ForNever >> 8));
  const isAgain = never === undefined || has(never, i => standing(i) === Stands.ForNever + 1);
  const way = never?.succ.find(b => b.first!.op === Op.Call && (b.first!.fl & Fl.HasToJump) !== 0) ?? fn.blocks.find(b => has(b, goesOn));
  const model = way === undefined ? null : fn.clone(way.end.prev!);
  if (never !== undefined)
    goOnly(
      never,
      never.succ.find(b => b !== way)!,
    );
  order(fn);
  const isQuick = spread((b, above) => (b === fn.entry || above) && !b.isCold && !has(b, calls) && !has(b, isSign));
  const hasQuickWay = fn.blocks.some(b => isQuick[b.order] === 1 && has(b, goesOn));
  const cut = (stands[fn.symbol] & 255) >> 4;
  const isLeft = (to: Block, last: Block): boolean =>
    has(last, isSign) ||
    (cut === Cut.All ? to.isCold && last.succ.length === 0 : to.isCold || (hasQuickWay && has(last, calls) && !has(to, isAside)));
  const tellChances = (): void => {
    for (const b of fn.blocks) {
      for (const from of has(b, isAside) ? b.pred : []) {
        if (from.end.op !== Op.Branch) continue;
        from.chance = from.succ[0] === b ? SELDOM : 1 - SELDOM;
        from.isChanceTold = true;
      }
    }
  };
  const isDetour = (b: Block, from: Uint8Array): boolean => {
    let size = 0;
    for (let i = b.first; i !== null; i = i.next) size++;
    return size <= SHORT && b.succ.length === 1 && from[b.succ[0].order] === 1 && !has(b, isAside) && has(b, calls);
  };
  let usual: Gc<Uint8Array> | null = null;
  for (let again = model !== null; again; order(fn)) {
    const isTouched = spread((b, above) => above || has(b, changes));
    again = false;
    for (const b of fn.blocks.slice()) {
      if (isTouched[b.order] === 1 || b.succ.length < 2) continue;
      for (const to of b.succ.slice()) {
        let last = to;
        while (last.succ.length === 1 && isTouched[last.order] === 0 && last.succ[0].order > last.order && !has(last, isSign))
          last = last.succ[0];
        if (has(to, jumps) || !(usual === null ? isLeft(to, last) : usual[to.order] === 0 && !isDetour(to, usual))) continue;
        forgetEdge(b, to);
        retarget(fn, b, to, startOver(fn, model!, b, isAgain));
        again = true;
      }
    }
    if (usual !== null) break;
    if (again || cut !== Cut.Nothing) continue;
    tellChances();
    findLoops(fn);
    usual = usualWays(fn);
    again = true;
  }
  order(fn);
  tellChances();
  for (const b of fn.blocks) for (let i = b.first; i !== null; i = i.next) if (standing(i) >> 8 === Stands.ForSeldom >> 8) drop(i);
  order(fn);
  sweep(fn);
}

function startOver(fn: Fn, like: Ins, from: Block, isAgain: boolean): Block {
  const [out, places] = [fn.newBlock(), fn.sites[like.y].places];
  const call = out.append(fn.clone(like));
  if (isAgain) call.list = like.args.map((v, k) => (k < LASTING ? paramIn(fn, places[k]) : fn.undef(v.ty)));
  if (isAgain) call.imm = i64(Mend.Again << SHIFT_OF_MEND);
  call.fl |= Fl.Cold;
  const ret = out.append(fn.make(Op.Ret, Ty.Void));
  ret.list = [call];
  ret.fl = Fl.Reads;
  out.pred.push(from);
  out.isCold = true;
  return out;
}

export function paramIn(fn: Fn, place: int): Ins {
  for (let i = fn.entry.first; i !== null; i = i.next) if (i.op === Op.Param && i.x === place) return i;
  const it = insertBefore(fn.entry.first!, fn.make(Op.Param, Ty.I64));
  it.x = place;
  return it;
}

/** All ways to the next instruction hand on what has been computed last if the usual one has it at hand, or else none. */
export function handOn(fn: Fn, stands: u16[]): void {
  const [ways, stored]: [Ins[], Ins[]] = [[], []];
  let writes = false;
  for (const b of fn.blocks) {
    for (let i = b.first; i !== null; i = i.next) {
      if (i.op === Op.Store && (i.fl & Fl.Pretended) === 0) stored.push(i.b);
      const isOurs = i.op === Op.Call && (i.fl & Fl.Direct) !== 0 && stands[i.x] !== 0;
      writes ||= i.changes && (i.fl & Fl.Pretended) === 0 && !isOurs;
      if (i.op === Op.Store && (i.fl & Fl.Pretended) !== 0) drop(i);
      if (i.op === Op.Call && (i.fl & Fl.Direct) !== 0 && stands[i.x] === Stands.ForOnward) ways.push(i);
    }
  }
  const usual = ways.filter(it => mendOf(it) === Mend.Next).sort((x, y) => y.block.frequency - x.block.frequency);
  const isFound = (v: Ins): boolean => v.isConst && !stored.includes(v);
  const isKept = (v: Ins): boolean => (stands[fn.symbol] & 7) === 1 && (!writes || v.op === Op.Param);
  const costs = (v: Ins): boolean =>
    (isFound(v) && !isKept(v)) || (v.op === Op.Load && v.uses === 1 && (stands[fn.symbol] & FETCHES) === 0);
  const gives = usual.length > 0 && usual.every(it => it.args[LATEST].op !== Op.Undef) && !costs(usual[0].args[LATEST]);
  for (const it of gives ? usual : []) it.imm |= i64(isKept(it.args[LATEST]) ? GIVES | KEEPS : GIVES);
  for (const it of ways) if ((it.imm & i64(GIVES | KEEPS)) !== i64(GIVES)) it.args[LATEST] = fn.undef(Ty.I64);
  sweep(fn);
}

/** The second goes into `y`. */
function joinsHalves(i: Ins): boolean {
  const isHalf = (v: Ins): boolean =>
    v.op === Op.Hole && v.ty === Ty.I64 && v.imm === 0n && v.y === 0 && (v.x <= Hole.Place || v.x >> 3 === Hole.Pair >> 3);
  if (!isHalf(i.a) || i.b.op !== Op.Shl || !i.b.b.is(32n) || !isHalf(i.b.a)) return false;
  [i.x, i.y] = [i.a.x, i.b.a.x];
  i.op = Op.Hole;
  i.imm = 0n;
  i.fl = i.n = 0;
  return true;
}

/** Brings them into the forms that instructions take. With `Bool`, four bytes with a sign have zeros ahead of them. */
export function shapeHoles(fn: Fn): void {
  for (const b of fn.blocks) {
    if (b.end.op === Op.Tail && (b.end.imm & i64(KEEPS)) !== 0n) b.end.args[LATEST] = paramIn(fn, fn.sites[b.end.y].places[LATEST]);
    for (let i = b.first; i !== null; i = i.next) {
      const a = i.a;
      if (i.n === 0 || a.op !== Op.Hole || isWord(a.x) || a.imm !== 0n || a.y !== 0) continue;
      const hasSign = (a.x & Hole.Which) >> 3 === Hole.Signed >> 3 || (a.x & Hole.Which) >> 3 === Hole.SignedPair >> 3;
      const isWidened = !hasSign || (a.fl & Fl.Bool) !== 0;
      const isShort = a.x <= Hole.Place || a.x >> 3 === Hole.Byte >> 3;
      if (i.op === Op.Or && i.ty === Ty.I64 && joinsHalves(i)) continue;
      if (i.op === Op.Shl && i.b.isConst && i.b.imm <= 3n && isShort) i.x = a.x + int(i.b.imm) * Hole.Shifted;
      else if (i.op === Op.Or && i.b.isConst && i.ty === Ty.I64 && (i.b.imm & 0xffffffffn) === 0n && isWidened) i.x = a.x;
      else if (i.op === Op.Trunc || i.op === Op.Zext || (i.op === Op.Sext && (a.x & Hole.Which) < Hole.Pair)) i.x = a.x;
      else continue;
      i.imm = i.op === Op.Or ? i.b.imm : i64(0);
      i.fl = i.op === Op.Zext && hasSign ? Fl.Bool : 0;
      i.op = Op.Hole;
      i.n = 0;
    }
  }
  for (const b of fn.blocks) {
    for (let i = b.first; i !== null; i = i.next) {
      const isEither = commutes(i.op) || i.op === Op.Cmp || (i.op === Op.Overflows && i.x !== Op.Sub);
      if (!isEither || !(isNumber(i.a) || (i.op === Op.Cmp && isNumberAndMore(i.a))) || i.b.isConst || isNumber(i.b)) continue;
      [i.a, i.b] = [i.b, i.a];
      if (i.op === Op.Cmp) i.x = SWAPPED[i.x];
    }
  }
  const next = fn.blocks.map(b => b.end).filter(it => it.op === Op.Tail && mendOf(it) === Mend.Next);
  const given = new Set<Ins>(next.some(it => (it.imm & i64(GIVES)) !== 0n) ? next.map(it => it.args[LATEST]) : []);
  for (const v of given) {
    if (v.op === Op.Undef) throw new Refused("one way does not give");
    if (v.op === Op.Phi) for (const it of v.args) given.add(it);
    if (v.op === Op.Select) given.add(v.b).add(v.c);
  }
  sweep(fn);
}

/** By block: whether it is on the likeliest, or else the shortest way to the next instruction or to the target. */
function usualWays(fn: Fn): Gc<Uint8Array> {
  const isOn = new Uint8Array(fn.blocks.length);
  const wayOut = (b: Block): Ins | null => (b.end.op === Op.Tail ? b.end : b.end.op === Op.Ret ? b.end.prev : null);
  const leaves = (b: Block, mend: Mend): boolean => {
    const it = wayOut(b);
    return it !== null && (it.op === Op.Tail || (it.op === Op.Call && (it.fl & Fl.HasToJump) !== 0)) && mendOf(it) === mend;
  };
  const lengthOf = (b: Block): int => {
    for (let i = b.first; i !== null; i = i.next) if (i.op === Op.Call && (i.fl & Fl.HasToJump) === 0) return FAR;
    return 1;
  };
  const endsIn = (mend: Mend): boolean => fn.blocks.some(b => leaves(b, mend));
  for (const mend of endsIn(Mend.Next) || endsIn(Mend.Target) ? [Mend.Next, Mend.Target].filter(endsIn) : [Mend.Number]) {
    const leads = new Int32Array(fn.blocks.length);
    for (const b of fn.blocks.toReversed()) {
      const isEnd = b.succ.length === 0 && (mend === Mend.Number ? !b.isCold : leaves(b, mend));
      for (const to of b.succ)
        if (leads[to.order] > 0 && (leads[b.order] === 0 || leads[to.order] < leads[b.order]))
          leads[b.order] = leads[to.order] + lengthOf(b);
      if (isEnd) leads[b.order] = lengthOf(b);
    }
    for (let b: Block | undefined = fn.entry; b !== undefined;) {
      const from: Block = b;
      isOn[from.order] = 1;
      const chance = (to: Block): number => chanceOf(fn, from, from.succ.indexOf(to));
      const ways = from.succ.filter(to => leads[to.order] > 0 && to.order > from.order);
      const isPlain = from.isChanceTold || ways.some(to => chance(to) > 0.9);
      b = ways.sort((x, y) => (isPlain ? 0 : leads[x.order] - leads[y.order]) || chance(y) - chance(x)).at(0);
    }
  }
  for (const b of fn.blocks) if (b.loop !== null && isOn[b.loop!.head.order] === 1 && !b.isCold) isOn[b.order] = 1;
  return isOn;
}

/** All else lies apart. */
export function keepToTheUsual(fn: Fn): void {
  const isOn = usualWays(fn);
  for (const b of fn.blocks) b.isCold = isOn[b.order] === 0;
}

/** Among functions that jump to each other. */
export const conventionOf = (fn: Fn): int => (fn.above !== 0 ? BARE : (fn.flags >>> SHIFT_IN_FUNCTION) & CONVENTION);
export const conventionAt = (fn: Fn, site: Site): int => (fn.above !== 0 && site.convention === PRESERVES_NONE ? BARE : site.convention);
