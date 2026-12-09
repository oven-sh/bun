"use dough";
import { Block, Fn, Ins, Op, PK, Place, VK, Var, isForked, successors } from "./ir.ts";
import { Layout } from "./layout.ts";
import { Program } from "./program.ts";
import { Reach } from "./reach.ts";
import { eachOperand } from "./template.ts";
import { ClassInfo, TK, Type } from "./types.ts";

const OTHER = 1, PAIRS = 7, LARGEST = 1024, ROOM = 2048, ROOM_FOR_LARGER = 8192, ROUNDS = 4, MANY = 1 << 31;
const BY_ADDRESS = 1, BY_SLICE = 2;
/** They remember nothing of what they are given, and return none of it. */
const LOOK = new Set<string>(
  ("isZero addressHash hashOfKey originOf originOfClass sameWord mayBeNumber toFloat orNaN moveHere elementsOf fixedLoad willWrite " +
    "vecPop vecReserve vecTruncate vecSwap vecRemove vecDrain vecInsertAll vecAppendCopies vecMove vecClaim " +
    "typedLoadNow typedPeekNow typedAddress addressAsName offBy isShared classOfCell isMarkKnown typedCopy typedWider typedMoved typedNear typedOffset typedApart typedSame load16 load32 load64 store16 store32 store64 willWrite v_load v_loadBlock v_loadPart v_loadSplat32 v_prefetch v_store v_storePart").split(" "),
);
/** These only remember the last. */
const PUT = ["vecPush", "vecInsert", "vecPut", "typedLarger", ...["Store", "Exchange", "Replace", "Add", "Sub", "And", "Or", "Xor"].map(how => "typed" + how + "Now")];
/** These return a part of the first. */
const PASS = ["typedSub", "atLeast"];

function itself(param: int): i32 {
  return 2 << (2 * Math.min(param, PAIRS - 1));
}

function placeOf(bit: i32): int {
  return 31 - Math.clz32(bit);
}

/** It makes an object, or calls what makes some in the room that it is given. */
function inLoops(fn: Fn): Set<Block> {
  const found = new Set<Block>();
  let least: i32 = 0x7fffffff;
  for (const b of fn.blocks.slice().sort((x, y) => y.order - x.order)) {
    successors(b.last(), to => void (least = Math.min(least, to.order)));
    if (least <= b.order) found.add(b);
  }
  return found;
}

class Site {
  constructor(
    readonly ins: Ins,
    readonly home: Block,
    readonly size: int,
    readonly addresses: Gc<Type[]>,
  ) {}
}

/** The sites of a function that have got no bit, and the room that the others have left */
class Waiting {
  constructor(
    readonly sites: Gc<Site[]>,
    readonly first: int,
    readonly room: int,
  ) {}
}

/**
 * The address of an object on the stack, or of a part of it, only ever gets into variables and such objects, of calls that end no later.
 * A set has a bit for all that is not followed, two for each parameter (where it leads, and on from there), and one for each site.
 * A view of a variable counts as what is in the variable. What is put among elements is lost, and so is what is put by way of the address of one.
 */
export class Confined {
  /** The size, if the room is in the frame. Otherwise -1 less the place in the room that the caller may give. */
  readonly rooms: Gc<Map<Ins, int>> = new Map<Ins, int>();
  /** How many elements the arrays have that become `Lasting` there. */
  readonly counts: Gc<Map<Ins, int>> = new Map<Ins, int>();
  private readonly gone = new Set<Ins>();
  private readonly waiting = new Map<Fn, Waiting>();
  private readonly roomless = new Set<Fn>();
  private readonly shrunk = new Set<Fn>();
  private readonly made = new Map<Fn, Gc<Type[]>>();
  private readonly leading = new Map<Type, int>();
  private readonly holding = new Map<number, boolean>();
  private readonly mentions = new Map<Var, int>();
  private leads = new Int32Array(0);
  private fits = new Int32Array(0);
  private readonly masks = new Map<Type, i32>();
  /** Those that have bits to themselves. */
  private params: Var[] = [];
  private sites: Site[] = [];
  /** By bit: what the fields lead to, in any number of steps. */
  private readonly inside = new Int32Array(32);
  /** The same for parameters, as far as it takes a slice to get there. */
  private readonly sliced = new Int32Array(32);
  private readonly bits = new Map<Ins, i32>();
  private readonly lent = new Set<Var | null>();
  /** The parameters that are one address. What comes from there can be put back: what is lent counts as leading to all that it leads to. */
  private single: i32 = 0;
  private views: i32 = 0;
  private vague: i32 = 0;
  private lost: i32 = 0;
  private lostSlices: i32 = 0;
  /** The bits of the parameters, and of the sites into which a slice can lead. */
  private ofParams: i32 = 0;
  private roomy: i32 = 0;
  private returned: i32 = 0;
  private isMore = false;

  constructor(
    private readonly p: Program,
    private readonly reach: Reach,
    private readonly layout: Layout,
  ) {}

  private isElsewhere(c: ClassInfo): boolean {
    return c.tail !== null || c.lodges || c.extendsClass(this.p.types.str.cls!) || (this.p.staged !== null && c.extendsClass(this.p.staged));
  }

  private waysIn(t: Type): int {
    const known = this.leading.get(t);
    if (known !== undefined) return known;
    let ways = 0;
    if (t.kind === TK.Struct) this.p.types.resolve(t.cls!);
    if (t.kind === TK.Union) for (const m of t.members) ways |= this.waysIn(m);
    else if (t.kind === TK.Struct) for (const f of t.cls!.fields) ways |= this.waysIn(f.type);
    else if (t.kind === TK.Class) ways = this.isElsewhere(t.cls!) ? 0 : BY_ADDRESS;
    else if (t.kind === TK.Slice) ways = t.room > 0 ? 0 : BY_SLICE;
    else if (t.kind === TK.Ref) ways = BY_ADDRESS | BY_SLICE;
    else if (t.kind === TK.Fn || t.kind === TK.Iface || t.kind === TK.Any) ways = BY_ADDRESS;
    this.leading.set(t, ways);
    return ways;
  }

  private canLead(t: Type): boolean {
    return this.waysIn(t) !== 0;
  }

  private readonly parts = new Map<number, boolean>();

  private hasPart(whole: Type, part: Type): boolean {
    if (whole.room > 0 && this.hasPart(whole.elem!, part)) return true;
    if (whole.kind !== TK.Union && whole.kind !== TK.Struct) return this.p.types.sameShape(whole, part);
    const key = whole.id * 2 ** 26 + part.id;
    let has = this.parts.get(key);
    if (has === undefined) {
      has = (whole.kind === TK.Union ? whole.members.some(m => this.hasPart(m, part)) : whole.cls!.fields.some(f => this.hasPart(f.type, part))) || this.p.types.sameShape(whole, part);
      this.parts.set(key, has);
    }
    return has;
  }

  /** A `t` can have the address of what an `address` refers to, or of a part of it. */
  private canHold(t: Type, address: Type, isExact: boolean, views: int = 0): boolean {
    if (!this.canLead(t) || !this.canLead(address)) return false;
    if (t.kind === TK.Union) return t.members.some(m => this.canHold(m, address, isExact, views));
    if (t.kind === TK.Struct) return t.cls!.fields.some(f => this.canHold(f.type, address, isExact, views));
    if (address.kind === TK.Union) return address.members.some(m => this.canHold(t, m, false, views));
    if (t.kind === TK.Slice) return address.kind === TK.Ref ? this.hasRoom(address.elem!) : address.kind !== TK.Class || !isExact || address.cls!.fields.some(f => this.hasRoom(f.type));
    if (t.isView() && (views === 4 || this.canHold(t.elem!, address, isExact, views + 1))) return true;
    if (address.kind === TK.Ref || address.kind === TK.Slice) return t.kind === TK.Ref && this.hasPart(address.elem!, t.elem!);
    if (address.kind !== TK.Class) return true;
    const c = address.cls!;
    if (t.kind === TK.Ref) return !isExact || c.fields.some(f => this.hasPart(f.type, t.elem!));
    if (t.kind === TK.Class) return c.extendsClass(t.cls!) || (!isExact && t.cls!.extendsClass(c));
    return t.kind !== TK.Fn || c.isClosure;
  }

  /** A slice can lead into it. */
  private hasRoom(t: Type): boolean {
    if (t.kind === TK.Union) return t.members.some(m => this.hasRoom(m));
    return t.kind === TK.Struct ? t.cls!.fields.some(f => this.hasRoom(f.type)) : t.room > 0;
  }

  /** The address that the box becomes, if that is all that happens to it. */
  private pinOf(fn: Fn, b: Block, ins: Ins): Type | null {
    const box = ins.dst!, next = b.ins.find(other => other.op === Op.Conv && other.a === box)?.dst!.type ?? null;
    if (box.type.kind !== TK.Box || ins.a!.type !== box.type.elem || box.kind === VK.Param || next?.isPinned() !== true) return null;
    if (this.mentions.size === 0) {
      const count = (v: Var | null): void => void (v?.type.kind === TK.Box && this.mentions.set(v, (this.mentions.get(v) ?? 0) + 1));
      for (const each of fn.blocks) for (const other of each.ins) count(other.dst), eachOperand(other, count);
    }
    return this.mentions.get(box) === 2 ? next : null;
  }

  /** A guess at the length of what is left to the collector, or 0. The emitter makes sure. */
  private countOf(b: Block, ins: Ins): int {
    const maker = (v: Var): Ins | undefined => b.ins.findLast(other => other.dst === v);
    let from = ins.a;
    for (let left = 6; left > 0 && from !== null && maker(from)?.op === Op.Mov; left--) from = maker(from)!.a;
    const isAbout = (other: Ins): boolean => (other.name === "typedNew" ? other.dst === from : other.name === "vecReserve" && maker(other.args[0])?.place?.base === ins.a);
    let count = ins.op === Op.Prim ? ins.args[ins.name === "typedNear" ? 0 : 1] : (b.ins.find(other => other.op === Op.Prim && isAbout(other))?.args.at(-1) ?? null);
    for (let left = 4; count !== null && count.kind !== VK.Const && left > 0; left--) count = maker(count)?.a ?? null;
    return count?.kind === VK.Const && count.num >= 1 && count.num <= LARGEST ? count.num | 0 : 0;
  }

  private siteAt(fn: Fn, b: Block, ins: Ins): Site | null {
    const to = ins.fn;
    if (ins.op === Op.Call) return ins.dst === null || to!.makes === 0 ? null : new Site(ins, b, to!.makes, this.made.get(to!)!);
    const isFit = (t: Type): boolean => !this.p.types.holdsSecret(t);
    if (ins.op === Op.Prim || (ins.op === Op.Conv && ins.dst!.type.kind === TK.Slice)) {
      const count = this.countOf(b, ins), elem = ins.dst!.type.elem!;
      if (count > 0) this.counts.set(ins, count);
      if (ins.name === "typedNear" && (b.cold || count < this.layout.sizeOf(elem))) return null;
      return count === 0 || !isFit(elem) ? null : new Site(ins, b, ((count * (ins.name === "typedNear" ? 1 : this.layout.sizeOf(elem)) - 1) | 15) + 1, [ins.dst!.type]);
    }
    if (ins.op === Op.Conv) {
      const pin = this.pinOf(fn, b, ins);
      return pin === null || !isFit(pin.elem!) ? null : new Site(ins, b, ((this.layout.sizeOf(pin.elem!) - 1) | 15) + 1 || 16, [pin]);
    }
    const c = ins.dst!.type.cls!;
    if (this.isElsewhere(c) || c.isStage || c.isPassing || c.isShared || c.isResource || c.isDeclared || c.needsFace) return null;
    return c.fields.every(f => isFit(f.type)) ? new Site(ins, b, this.layout.sizeOfCell(c), [ins.dst!.type]) : null;
  }

  private of(v: Var | null): i32 {
    return v === null ? 0 : v.kind < VK.Global ? this.leads[v.id] : v.type.isSingleton() ? 0 : OTHER;
  }

  private add(v: Var, set: i32): void {
    const more = set & this.fits[v.id] & ~this.leads[v.id];
    if (more === 0) return;
    this.leads[v.id] |= more;
    this.isMore = true;
  }

  private within(set: i32): i32 {
    let found: i32 = 0;
    for (let left = set & ~OTHER; left !== 0; left &= left - 1) found |= this.inside[placeOf(left & -left)];
    return found;
  }

  private slicedWithin(set: i32): i32 {
    let found: i32 = 0;
    for (let left = set & ~OTHER; left !== 0; left &= left - 1) found |= this.sliced[placeOf(left & -left)];
    return found;
  }

  private lose(set: i32, ways: int): void {
    if (ways !== BY_SLICE) return void (this.lost |= set);
    this.lost |= set & this.roomy;
    this.lostSlices |= set & this.ofParams;
  }

  private put(holders: i32, set: i32, ways: int): void {
    if ((set & ~OTHER) === 0) return;
    if ((holders & this.vague) !== 0) this.lose(set, ways);
    const objects = ways === BY_SLICE ? set & this.roomy : set, all = (objects | this.within(objects)) & ~OTHER;
    const slices = this.slicedWithin(all) | (ways === BY_SLICE ? set & this.ofParams : 0);
    for (let left = holders & ~this.vague; left !== 0; left &= left - 1) {
      const at = placeOf(left & -left);
      this.isMore ||= (all & ~this.inside[at]) !== 0 || (slices & ~this.sliced[at]) !== 0;
      this.inside[at] |= all;
      this.sliced[at] |= slices;
    }
  }

  private isInBuffer(place: Place): boolean {
    return place.projs.some(s => s.kind !== PK.Field);
  }

  private content(place: Place): i32 {
    const base = this.of(place.base);
    if (this.isInBuffer(place)) return OTHER;
    if (!place.deref) return base;
    const shown = !place.base.type.isView() ? 0 : this.p.types.holdsView(place.type) ? base : base & ~this.views;
    const slices = (this.waysIn(place.type) & BY_SLICE) === 0 ? 0 : this.slicedWithin(base);
    return OTHER | this.within(base) | shown | slices;
  }

  private address(place: Place): i32 {
    const step = place.projs.findIndex(s => s.kind !== PK.Field), base = this.of(place.base);
    if (step >= 0) {
      const from = place.projs[step].from;
      if ((from.room === 0 && from.kind !== TK.Slice) || place.projs.some((s, i) => i > step && s.kind !== PK.Field && s.from.room === 0)) return OTHER;
      if (from.room === 0 && place.deref) return OTHER | this.within(base) | this.slicedWithin(base) | (place.base.type.isView() ? base : 0);
      if (from.room === 0 || place.deref) return OTHER | base;
    }
    if (place.deref || place.base.kind >= VK.Global) return base;
    this.lent.add(place.base);
    this.add(place.base, OTHER | this.within(base) | this.slicedWithin(base));
    return this.of(place.base);
  }

  private store(place: Place, v: Var): void {
    const base = this.of(place.base), isBack = (base & ~this.single) === 0 && (base & (base - 1)) === 0, set = this.of(v), ways = this.waysIn(v.type);
    if (this.isInBuffer(place) || place.base.kind >= VK.Global) this.lose(set, ways);
    else if (!place.deref) this.add(place.base, set);
    else this.put(base, isBack ? set & ~(base * 2) : set, ways);
  }

  private primitive(ins: Ins): void {
    if (PASS.includes(ins.name)) return this.add(ins.dst!, this.of(ins.args[0]));
    const harmless = LOOK.has(ins.name) || ins.name.startsWith("SYS(") ? ins.args.length : PUT.includes(ins.name) ? ins.args.length - 1 : 0;
    for (let i = harmless; i < ins.args.length; i++) this.lose(this.of(ins.args[i]), this.waysIn(ins.args[i].type));
    if (ins.dst !== null) this.add(ins.dst, OTHER | (this.bits.get(ins) ?? 0));
  }

  /** What a set of the function that is called stands for, in the arguments that are nothing but slices or in the others. */
  private given(ins: Ins, set: i32, ofSlices: boolean): i32 {
    let all: i32 = 0;
    for (let i = 0; i < ins.args.length && set !== 0; i++) {
      const a = ins.args[i], there = this.of(a);
      if ((this.waysIn(a.type) === BY_SLICE) !== ofSlices) continue;
      if ((set & itself(i)) !== 0) all |= there;
      if ((set & (itself(i) << 1)) === 0 || ofSlices) continue;
      all |= this.within(there) | (!a.type.isView() ? 0 : a.type.kind === TK.Ref ? there & this.maskOf(a.type.elem!) : there);
    }
    return all;
  }

  private givenSlices(ins: Ins, objects: i32, slices: i32): i32 {
    let all = this.given(ins, slices, false) | this.given(ins, slices, true);
    for (let i = 0; i < ins.args.length; i++) if (((objects | slices) & (itself(i) << 1)) !== 0) all |= this.slicedWithin(this.of(ins.args[i]));
    return all;
  }

  private putGiven(holders: i32, ins: Ins, objects: i32, slices: i32): void {
    if ((objects | slices) === 0) return;
    this.put(holders, this.given(ins, objects, false), BY_ADDRESS);
    this.put(holders, this.givenSlices(ins, objects, slices), BY_SLICE);
    this.put(holders & this.vague, this.given(ins, objects, true), BY_SLICE);
    this.put(holders & ~this.vague, this.given(ins, objects, true), BY_ADDRESS);
  }

  private call(ins: Ins): void {
    const bit = ins.op === Op.Call && ins.fn!.makes > 0 ? (this.bits.get(ins) ?? 0) : 0;
    if (bit === 0 && ins.args.every(a => (this.of(a) & ~OTHER) === 0)) return;
    let keeps: i32 = ins.op === Op.CallValue && this.reach.open.has(ins.ty!) ? -1 : 0, holds: i32 = 0, passes: i32 = 0, wraps: i32 = 0;
    let keepsSlices: i32 = 0, holdsSlices: i32 = 0, wrapsSlices: i32 = 0;
    for (const t of this.reach.targets(ins)) {
      keeps |= t.keeps;
      holds |= t.holds;
      passes |= t.passes;
      wraps |= t.wraps;
      keepsSlices |= t.keepsSlices;
      holdsSlices |= t.holdsSlices;
      wrapsSlices |= t.wrapsSlices;
    }
    this.putGiven(OTHER, ins, keeps, keepsSlices);
    this.putGiven(this.of(ins.args.at(0) ?? null), ins, holds, holdsSlices);
    this.putGiven(bit === 0 ? OTHER : bit, ins, wraps & ~OTHER, wrapsSlices);
    if ((wraps & OTHER) !== 0) this.put(bit, bit, BY_ADDRESS);
    if (ins.dst === null) return;
    const slices = (this.waysIn(ins.dst.type) & BY_SLICE) === 0 ? 0 : this.givenSlices(ins, passes, 0);
    this.add(ins.dst, bit | this.given(ins, passes, false) | this.given(ins, passes, true) | slices);
  }

  private step(ins: Ins): void {
    const dst = ins.dst;
    switch (ins.op) {
      case Op.Conv:
      case Op.Mov:
        if (dst!.type.has(TK.Box) && dst!.type !== ins.a!.type) this.put(this.bits.get(ins) ?? OTHER, this.of(ins.a), this.waysIn(ins.a!.type));
        return this.add(dst!, dst!.type.kind === TK.Slice && ins.a!.type.kind !== TK.Slice && this.waysIn(ins.a!.type) === 0 ? (this.bits.get(ins) ?? OTHER) : this.of(ins.a));
      case Op.Load:
      case Op.MoveOut:
        return this.add(dst!, this.content(ins.place!));
      case Op.Addr:
        return this.add(dst!, this.address(ins.place!));
      case Op.Borrow:
        if (this.p.types.isCopy(ins.place!.type)) return this.add(dst!, this.content(ins.place!));
        if (ins.place!.type.kind === TK.Box || (dst!.type.kind === TK.Slice && ins.place!.type.room === 0 && ins.place!.type.kind !== TK.Slice)) break;
        return this.add(dst!, this.address(ins.place!) | (ins.place!.type.kind === TK.Union ? this.content(ins.place!) : 0));
      case Op.Store:
      case Op.MoveIn:
        return this.store(ins.place!, ins.a!);
      case Op.New:
        return this.add(dst!, this.bits.get(ins) ?? OTHER);
      case Op.Ret:
        this.returned |= this.of(ins.a);
        return;
      case Op.Prim:
        return this.primitive(ins);
      case Op.Call:
      case Op.CallSlot:
      case Op.CallValue:
        this.call(ins);
        break;
      case Op.Throw:
      case Op.Suspend:
      case Op.Trap:
        eachOperand(ins, v => this.lose(this.of(v), this.waysIn(v.type)));
        break;
      default:
    }
    if (dst !== null) this.add(dst, OTHER);
  }

  private mayHold(t: Type, address: Type, isExact: boolean): boolean {
    const key = (t.id * 2 + Number(isExact)) * 2 ** 26 + address.id;
    if (!this.holding.has(key)) this.holding.set(key, this.canHold(t, address, isExact));
    return this.holding.get(key)!;
  }

  private maskOf(t: Type): i32 {
    let mask = this.masks.get(t);
    if (mask !== undefined) return mask;
    mask = this.canLead(t) ? -1 : 0;
    for (const s of mask === 0 ? [] : this.sites) if (!s.addresses.some(a => this.mayHold(t, a, true))) mask &= ~this.bits.get(s.ins)!;
    for (let i = 0; i < this.params.length && mask !== 0; i++) if (!this.mayHold(t, this.params[i].type, false)) mask &= ~itself(i);
    this.masks.set(t, mask);
    return mask;
  }

  private follow(fn: Fn, sites: Site[], first: int): void {
    this.params = fn.params.slice(0, Math.min(first >> 1, PAIRS - 1));
    this.sites = sites.slice();
    this.masks.clear();
    this.leads = new Int32Array(fn.vars.length);
    this.fits = new Int32Array(fn.vars.length);
    this.inside.fill(0);
    this.sliced.fill(0);
    this.bits.clear();
    this.lent.clear();
    this.lost = this.lostSlices = this.returned = this.views = this.single = this.roomy = 0;
    this.ofParams = ((1 << first) - 1) & ~OTHER;
    for (const [i, v] of this.params.entries()) {
      if (v.type.isView() && v.type.kind !== TK.Slice) this.views |= itself(i);
      if (!v.type.has(TK.Struct)) this.single |= itself(i);
    }
    this.vague = ((1 << first) - 1) & ~(itself(0) & this.single);
    for (let i = 0; i < sites.length; i++) this.bits.set(sites[i].ins, 1 << (first + i));
    for (let i = 0; i < sites.length; i++) if (sites[i].addresses.some(a => a.kind === TK.Slice || (a.kind === TK.Ref ? this.hasRoom(a.elem!) : a.cls!.fields.some(f => this.hasRoom(f.type))))) this.roomy |= 1 << (first + i);
    for (const v of fn.vars) {
      this.fits[v.id] = this.maskOf(v.type);
      if (this.fits[v.id] === 0 && !v.type.isSingleton()) this.leads[v.id] = OTHER;
    }
    for (const [ins, bit] of this.bits) if (ins.op === Op.Conv && ins.dst!.type.kind === TK.Box) this.leads[ins.dst!.id] = bit;
    for (let i = 0; 2 * i + 1 < first; i++) this.inside[2 * i + 1] = this.inside[2 * i + 2] = 4 << (2 * i);
    for (let i = 0; i < fn.params.length; i++) this.add(fn.params[i], itself(i));
    do {
      this.isMore = false;
      for (const b of fn.blocks) for (const ins of b.ins) this.step(ins);
    } while (this.isMore);
  }

  /** To get back to a block, some jump has to pass it. */
  private mayComeBack(fn: Fn, home: Block): boolean {
    let may = false;
    for (const b of fn.blocks) {
      if (b.order < home.order) continue;
      successors(b.last(), to => void (may ||= to.order <= home.order));
      for (const ins of b.ins) may ||= ins.handler !== null && ins.handler.order <= home.order;
    }
    return may;
  }

  /** When it is made again, nothing is used any more that leads to what it has made before. */
  private isForgotten(fn: Fn, site: Site, bit: i32): boolean {
    if (!this.mayComeBack(fn, site.home)) return true;
    let ways = bit;
    for (let i = 1; i < 32; i++) if ((this.inside[i] & bit) !== 0) ways |= 1 << i;
    const names = fn.vars.filter(v => (this.leads[v.id] & ways) !== 0), at = site.home.ins.indexOf(site.ins);
    const mask = (v: Var | null): i32 => (v === null || (this.of(v) & ways) === 0 ? 0 : 1 << Math.min(names.indexOf(v), 31));
    let old: i32 = 0, isUsed = false;
    for (const isLooking of [true, false]) {
      const known = new Map<Block, i32>(), work: Block[] = [];
      const walk = (b: Block, first: int, before: i32): void => {
        let left = before;
        const go = (to: Block): void => {
          const had = known.get(to);
          if (had !== undefined && (left & ~had) === 0) return;
          known.set(to, left | (had ?? 0));
          work.push(to);
        };
        for (let i = first; i < b.ins.length && left !== 0; i++) {
          const ins = b.ins[i], whole = ins.op === Op.Store && ins.place!.isVar() ? ins.place!.base : null;
          if (isLooking && ins === site.ins) return void (old |= left);
          let uses = whole !== null && (mask(ins.a) & left) !== 0;
          if (whole === null) eachOperand(ins, v => void (uses ||= (mask(v) & left) !== 0));
          isUsed ||= uses && !isLooking;
          const spreads = ins.op === Op.Store || ins.op === Op.MoveIn || (ins.op >= Op.Call && ins.op <= Op.CallValue);
          if (uses && (spreads || this.lent.has(ins.dst))) left = -1;
          if (ins.handler !== null) go(ins.handler);
          left = uses ? left | mask(ins.dst) : left & (~mask(whole ?? ins.dst) | MANY);
        }
        if (left !== 0) successors(b.last(), go);
      };
      walk(site.home, isLooking ? at + 1 : at, isLooking ? -1 : old);
      for (let b = work.pop(); b !== undefined && !isUsed; b = work.pop()) walk(b, 0, known.get(b)!);
    }
    return !isUsed;
  }

  private takesRoom(fn: Fn): boolean {
    return fn.keeps !== -1 && !fn.isEntry && !this.reach.isCalledBlindly(fn) && !this.roomless.has(fn);
  }

  private drop(set: i32): void {
    this.lost |= set | this.within(set);
    this.lostSlices |= this.slicedWithin(this.lost);
  }

  /** Meanwhile all other sites count as not followed, as these did for them and for those that call. */
  private examineRest(fn: Fn, rest: Waiting): void {
    let room = rest.room;
    for (let from = 0; from < Math.min(rest.sites.length, ROUNDS * (32 - rest.first)) && room > 0; from += 32 - rest.first) {
      const sites = rest.sites.slice(from, from + 32 - rest.first);
      this.follow(fn, sites, rest.first);
      this.drop(this.lost | ((this.inside[1] | this.returned | this.within(this.returned)) & ~((1 << rest.first) - 1)));
      for (const s of sites) {
        const bit = this.bits.get(s.ins)!;
        if ((this.lost & bit) === 0 && (s.home.cold || s.size > room || !this.isForgotten(fn, s, bit))) this.drop(bit);
        if ((this.lost & bit) === 0) room -= s.size;
      }
      for (const s of sites) if ((this.lost & this.bits.get(s.ins)!) === 0) this.rooms.set(s.ins, s.size);
    }
  }

  /** Whether those that call it have to think again. */
  private examine(fn: Fn): boolean {
    const last = fn.params.map(v => this.canLead(v.type)).lastIndexOf(true), first = 3 + 2 * Math.max(0, Math.min(last, PAIRS - 1));
    const params = ((1 << first) - 1) & ~OTHER;
    const hasFrame = !fn.directives.includes("use threaded") && !this.p.isPolicy(fn.module);
    const all: Site[] = [];
    this.mentions.clear();
    this.waiting.delete(fn);
    for (const b of hasFrame ? fn.blocks : []) {
      for (const ins of b.ins) {
        const lasts = ins.op === Op.Prim ? ins.name === "typedLarger" || ins.name === "typedNear" : ins.op === Op.Conv && ins.dst!.type.kind === TK.Slice && (ins.a!.type.kind === TK.Array || ins.a!.type.kind === TK.Typed) && ins.a!.type.room === 0;
        if (ins.op !== Op.New && ins.op !== Op.Call && !lasts && (ins.op !== Op.Conv || ins.dst!.type.kind !== TK.Box)) continue;
        const site = this.gone.has(ins) ? null : this.siteAt(fn, b, ins);
        if (site !== null && site.size <= ROOM_FOR_LARGER) all.push(site);
        this.rooms.delete(ins);
      }
    }
    if (last < 0 && all.length === 0 && fn.makes === 0) return false;
    const again = all.length > 32 - first || all.reduce<int>((sum, s) => sum + s.size, 0) > ROOM ? inLoops(fn) : new Set<Block>();
    const rank = (s: Site): int => (s.home.cold ? 3 : s.ins.name === "typedNear" ? 2 : again.has(s.home) || s.size > LARGEST ? 0 : 1);
    let left = [0, 1, 2, 3].flatMap(n => all.filter(s => rank(s) === n));
    for (;;) {
      const sites = left.slice(0, 32 - first);
      const drop = (set: i32): void => this.drop(set);
      const total = (set: i32): int => sites.reduce<int>((sum, s) => sum + ((set & this.bits.get(s.ins)!) !== 0 ? s.size : 0), 0);
      this.follow(fn, sites, first);
      drop(this.lost | (this.inside[1] & ~params));
      const made = (this.returned | this.within(this.returned)) & ~params & ~OTHER;
      for (const s of sites) if (s.ins.name === "typedNear") drop(made & this.bits.get(s.ins)!);
      const isLarge = sites.some(s => s.size > LARGEST && (made & ~this.lost & this.bits.get(s.ins)!) !== 0);
      if (total(made & ~this.lost) > (isLarge ? ROOM_FOR_LARGER : LARGEST)) this.roomless.add(fn);
      if (!this.takesRoom(fn)) drop(made);
      let room = ROOM, forLarger = ROOM_FOR_LARGER;
      for (const s of sites) {
        const bit = this.bits.get(s.ins)!, isIdle = s.home.cold && this.inside[placeOf(bit)] === 0;
        if ((this.lost & bit) !== 0) continue;
        const isFull = (made & bit) === 0 && (s.size > LARGEST || s.size > Math.max(room, LARGEST / 4) ? (forLarger -= s.size) : (room -= s.size)) < 0;
        if (isIdle || isFull || !this.isForgotten(fn, s, bit)) drop(bit);
      }
      for (const s of sites) if ((this.lost & this.bits.get(s.ins)!) !== 0) this.gone.add(s.ins);
      const isAll = left.length === sites.length, rest = left.filter(s => !this.gone.has(s.ins));
      if (!isAll && rest.length < left.length) {
        left = rest;
        continue;
      }
      let makes = 0;
      const addresses: Gc<Type[]> = this.made.get(fn) ?? [], known = addresses.length;
      for (const s of sites) {
        const bit = this.bits.get(s.ins)!;
        if ((this.lost & bit) !== 0) continue;
        this.rooms.set(s.ins, (made & bit) === 0 ? s.size : -1 - makes);
        if ((made & bit) === 0) continue;
        makes += s.size;
        for (const a of s.addresses.slice()) if (!addresses.includes(a)) addresses.push(a);
      }
      if (makes < fn.makes) this.shrunk.add(fn);
      else if (makes > fn.makes && this.shrunk.has(fn)) {
        this.roomless.add(fn);
        return this.examine(fn);
      }
      this.made.set(fn, addresses);
      if (!isAll) this.waiting.set(fn, new Waiting(left.slice(sites.length), first, room));
      const wrapped = this.within(made & ~this.lost);
      const before = [fn.keeps, fn.holds, fn.passes, fn.wraps, fn.makes, fn.keepsSlices, fn.holdsSlices, fn.wrapsSlices];
      fn.keeps |= this.lost & params;
      fn.holds |= this.inside[1] & params & ~(itself(0) << 1);
      fn.passes |= this.returned & params;
      fn.wraps |= (wrapped & params) | ((wrapped & ~params) !== 0 ? OTHER : 0);
      fn.makes = makes;
      fn.keepsSlices |= this.lostSlices;
      fn.holdsSlices |= this.sliced[1] & ~(itself(0) << 1);
      fn.wrapsSlices |= this.slicedWithin(made & ~this.lost);
      return [fn.keeps, fn.holds, fn.passes, fn.wraps, fn.makes, fn.keepsSlices, fn.holdsSlices, fn.wrapsSlices].some((now, i) => now !== before[i]) || addresses.length > known;
    }
  }

  private settle(first: Fn[], mine: Set<Fn>): void {
    const work = first.slice(), waiting = new Set<Fn>(work);
    for (let i = 0; i < work.length; i++) {
      waiting.delete(work[i]);
      if (!this.examine(work[i])) continue;
      for (const c of this.reach.callers.get(work[i])!) if (mine.has(c) && !waiting.has(c)) waiting.add(c), work.push(c);
    }
  }

  /** The functions that are given room too seldom. */
  private notWorthIt(fns: Fn[], calls: Ins[]): Fn[] {
    const score = new Map<Fn, int>();
    for (const ins of calls) if (ins.fn!.makes !== 0) score.set(ins.fn!, (score.get(ins.fn!) ?? 0) + (this.rooms.has(ins) ? 3 : -1));
    return fns.filter(fn => fn.makes > 0 && (score.get(fn) ?? 0) <= 0);
  }

  run(fns: Fn[]): void {
    const all = fns.filter(fn => !fn.isElsewhere && !fn.resumable && !fn.isTable && fn.blocks.length > 0), mine = new Set<Fn>(all);
    for (const fn of all) if (!isForked(fn) && !fn.directives.some(d => d === "use replaceable" || d === "use model")) fn.keeps = 0;
    this.settle(this.reach.calleesFirst(all).filter(fn => mine.has(fn)), mine);
    const calls: Ins[] = [];
    for (const fn of all) for (const b of fn.blocks) if (!b.cold) for (const ins of b.ins) if (ins.op === Op.Call) calls.push(ins);
    for (let again = this.notWorthIt(all, calls); again.length > 0; again = this.notWorthIt(all, calls)) {
      for (const fn of again) this.roomless.add(fn);
      this.settle(again.toReversed(), mine);
    }
    for (const [fn, rest] of this.waiting) this.examineRest(fn, rest);
  }
}
