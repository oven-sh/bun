// What a loop is made of, and what goes from one turn to the next.
import { i64, int } from "dough";
import { FN_VEX } from "../all.ts";
import { Aliases, ANY_SIZE } from "./alias.ts";
import { commutes } from "./fold.ts";
import { isQuiet } from "./compare.ts";
import type { Detour } from "./detours.ts";
import { extremeOf } from "./idioms.ts";
import { Exit, exitOf, IRREGULAR } from "./induction.ts";
import { Block, Cc, eachOperand, Fl, Fn, Ins, Loop, Op, sizeOf, Ty } from "./ir.ts";
import { either, infer, knownOf } from "./known.ts";
import { stepOf } from "./loops.ts";
import { Group, lanesFor, widthOf } from "./rows.ts";
import { Mask, Widener } from "./widen.ts";
import { Feature } from "./world.ts";

export const MOST_BLOCKS = 12;
const MOST_EXITS = 40;
const MOST_STEPS = 300;
const FARTHEST = 32;

export const enum Carried {
  /** All turns contribute `term` by `op`. `Select` stands for the least or the greatest. */
  Total,
  /** A sum of numbers, which keeps its order. */
  InOrder,
  /** What `term` has been in the turn before. */
  Former,
}

export class Carry {
  /** The lanes in which it is kept. */
  bits = 0;
  isSigned = false;
  /** What the lanes get more than they should for each two turns. */
  tooMuch: i64 = 0n;
  /** They get the opposite. */
  isOpposite = false;
  /** They are all ones for a test that holds. */
  areMasks = false;
  /** Of the greatest or the least floating point number: it is found both ways round, or else what goes round is the first operand. */
  isBothWays = false;
  isFirst = false;
  readonly kept: Ins[] = [];

  constructor(
    readonly how: Carried,
    readonly op: Op,
    readonly term: Ins,
    /** How many bits of it count. */
    readonly counted: int,
  ) {}
}

export abstract class Survey extends Widener {
  readonly body: Ins[] = [];
  readonly accesses: Ins[] = [];
  readonly carried = new Map<Ins, Carry>();
  private readonly alone = new Map<Ins, Ins>();
  /** Stores to a place that stays the same. */
  readonly lastly: Ins[] = [];
  /** Loads that are made ahead of the stores that they follow. */
  readonly hurried = new Set<Ins>();
  leavesOne = false;
  /** What lies between each other can be taken apart and put together in registers. */
  canWeave = true;
  /** More would be read than a turn does. */
  hasGaps = false;
  private readonly usesInside = new Map<Ins, int>();
  private readonly sure = new Map<Block, boolean>();

  constructor(
    fn: Fn,
    loop: Loop,
    readonly exits: Gc<Exit[]>,
    readonly aliases: Aliases,
    readonly used: Gc<Uint8Array>,
    /** What tells whether the processor has wide vectors, if that is to be asked. */
    readonly answer: u32 = 0,
    /** A round in which one would be taken is left to the loop as it has been, with all that follows. */
    readonly detours: Gc<Detour[]> = [],
  ) {
    super(fn, loop);
  }

  effectsOf(pattern: Ins): u32 {
    return this.aliases.world.link.patterns.words[pattern.x + 2];
  }

  /** Something is stored before all has been loaded that changes places. */
  isTangled = false;

  get latch(): Block {
    return this.loop.head.pred[1];
  }

  mayMeet(x: Ins, y: Ins): boolean {
    const standsForOthers = this.many > 1;
    return this.aliases.mayMeet(x.a, 0n, ANY_SIZE, standsForOthers ? 0 : x.y, y.a, 0n, ANY_SIZE, standsForOthers ? 0 : y.y);
  }

  /** On all ways from `b` to the end of the turn. */
  private isOnAllWays(b: Block, holds: (b: Block) => boolean): boolean {
    return holds(b) || (b !== this.latch && b.succ.every(s => !this.loop.has(s) || this.isOnAllWays(s, holds)));
  }

  isInAllTurns(b: Block): boolean {
    return b.dominates(this.latch) || (this.detours.length > 0 && this.isOnAllWays(this.loop.head, it => it === b));
  }

  private isMadeAnyway(load: Ins, by: Ins[]): boolean {
    const isSame = (a: Ins, b: Ins): boolean =>
      a === b || (a.op === b.op && a.n === 2 && a.op >= Op.Add && a.op <= Op.Sar && isSame(a.a, b.a) && isSame(a.b, b.b));
    const all = by.filter(it => it.imm === load.imm && sizeOf(it.x) >= sizeOf(load.x) && isSame(it.a, load.a));
    return this.isOnAllWays(this.loop.head, b => all.some(it => it.block === b));
  }

  /** No way leads back but the last, and all ways out are counted. */
  gather(): boolean {
    const { blocks, head } = this.loop;
    const count = (v: Ins): void => void this.usesInside.set(v, (this.usesInside.get(v) ?? 0) + 1);
    if (blocks.length > MOST_BLOCKS + Math.min(this.exits.length, MOST_EXITS)) return false;
    for (const b of blocks) {
      const leaves = b.succ.some(s => !this.loop.has(s));
      if (leaves ? !this.exits.some(it => it.block === b) : b.end.op !== Op.Jump && b.end.op !== Op.Branch) return false;
      if (!leaves && b.end.op === Op.Branch) count(b.end.a);
      for (const phi of b === head ? [] : b.phis) {
        this.body.push(phi);
        phi.args.forEach(count);
      }
      for (let i = b.first!; i !== b.end; i = i.next!) {
        if (i.op === Op.Set) continue;
        if (i.op === Op.Load || i.op === Op.Store) {
          const stride = this.strideAt(i);
          if ((i.fl & (Fl.Volatile | Fl.Once)) !== 0 || i.x > Ty.F64 || stride === IRREGULAR) return false;
          if (this.stepAt(i) > i64(FARTHEST) || (stride !== 0n && this.stepAt(i) < i64(sizeOf(i.x)))) return false;
          this.canWeave &&= stride >= i64(-sizeOf(i.x));
          this.accesses.push(i);
        } else if (!i.isPure) return false;
        this.body.push(i);
        eachOperand(i, count);
      }
    }
    for (const it of this.detours) count(it.test);
    if (this.body.length > MOST_STEPS) return false;
    const stores = this.accesses.filter(i => i.op === Op.Store);
    for (const i of this.accesses) {
      if (this.isInAllTurns(i.block)) continue;
      if (i.op === Op.Load && ((i.fl & Fl.Safe) !== 0 || this.isMadeAnyway(i, this.accesses))) continue;
      if (i.op === Op.Store && this.isMadeAnyway(i, stores)) this.blended.add(i);
      else if (!this.hasAvx2 || sizeOf(i.x) < 4) this.oneByOne.add(i);
      if ((i.op === Op.Load && this.oneByOne.has(i)) || this.stepAt(i) !== i64(sizeOf(i.x))) return false;
      this.guarded.add(i);
    }
    return true;
  }

  /** The stride, up or down. */
  stepAt(access: Ins): i64 {
    const stride = this.strideAt(access);
    return stride < 0n ? -stride : stride;
  }

  get hasAvx2(): boolean {
    return this.answer !== 0 || ((this.fn.flags & FN_VEX) !== 0 && (this.fn.features & Feature.Avx2) !== 0);
  }

  findGroups(): void {
    const all: Group[] = [];
    for (const i of this.accesses) {
      const stride = this.strideAt(i);
      if (stride === 0n && i.op === Op.Store) this.lastly.push(i);
      if (stride <= i64(sizeOf(i.x))) continue;
      const isNear = (it: Ins): boolean => it.imm - i.imm < stride && i.imm - it.imm < stride;
      let group = all.find(it => it.members[0].a === i.a && it.members[0].op === i.op && it.members.every(isNear));
      if (group === undefined) all.push((group = new Group(int(stride))));
      group.members.push(i);
      this.groups.set(i, group);
    }
    for (const it of all) {
      it.members.sort((x, y) => int(x.imm - y.imm));
      const [first, many] = [it.members[0], it.members.length];
      it.low = first.imm;
      const end = it.members.reduce((most: i64, v) => (v.imm + i64(sizeOf(v.x)) > most ? v.imm + i64(sizeOf(v.x)) : most), it.low);
      this.canWeave &&= end <= it.low + i64(it.stride);
      if (first.op === Op.Load) this.hasGaps ||= end < it.low + i64(it.stride);
      if (first.op === Op.Load) this.canWeave &&= it.members.every(v => this.isInAllTurns(v.block));
      const isNext = (v: Ins, k: int): boolean => sizeOf(v.x) === sizeOf(first.x) && v.imm === it.low + i64(k * sizeOf(v.x));
      if (first.op === Op.Store) this.canWeave &&= many <= 4 && many * sizeOf(first.x) === it.stride && it.members.every(isNext);
    }
    const moving = this.accesses.filter(i => this.strideAt(i) !== 0n);
    this.isMirrored = moving.length > 0 && moving.every(i => this.strideAt(i) < 0n);
  }

  /** `v` is made like `model`, out of what lies `by` places further on, or anywhere if that is zero. Notes in `found` which loads go together. */
  private isLike(model: Ins, v: Ins, by: int, found: Map<Ins, Ins>): boolean {
    const isAtRest = (it: Ins): boolean => it.op === Op.Load && !this.changes(it);
    if (model === v) return !this.changes(v);
    if (isAtRest(model) && isAtRest(v)) return model.a === v.a && model.imm === v.imm && model.x === v.x;
    if (found.has(model)) return found.get(model) === v;
    if (model.op !== v.op || model.ty !== v.ty || model.x !== v.x || !this.isInside(model) || !this.isInside(v)) return false;
    const [k, own] = [knownOf(model, model.block), knownOf(v, v.block)];
    if (model.isInt && (k.low > own.low || k.high < own.high || k.lowU > own.lowU || k.highU < own.highU)) return false;
    if (model.isInt && ((k.zeros & own.zeros) !== k.zeros || (k.ones & own.ones) !== k.ones || (model.fl & ~v.fl & Fl.Fits) !== 0))
      return false;
    const are = (a: Ins, b: Ins): boolean => this.isLike(a, b, by, found);
    if (model.op === Op.Load) {
      if (model.a !== v.a || (by !== 0 && v.imm !== model.imm + i64(by * sizeOf(v.x)))) return false;
    } else if (model.op === Op.Phi || model.imm !== v.imm || model.y !== v.y || model.n !== v.n) return false;
    else if (model.list !== null) {
      if (model.args.length !== v.args.length || !model.args.every((it, n) => are(it, v.args[n]))) return false;
    } else {
      const before = [...found.keys()].length;
      if (!((model.n < 1 || are(model.a, v.a)) && (model.n < 2 || are(model.b, v.b)) && (model.n < 3 || are(model.c, v.c)))) {
        for (const it of [...found.keys()].slice(before)) found.delete(it);
        if (!v.isInt || !commutes(v.op) || !are(model.a, v.b) || !are(model.b, v.a)) return false;
      }
    }
    found.set(model, v);
    return true;
  }

  /** Each is in its own place, or they have changed places among each other. */
  private findPlaces(all: Ins[], many: int, way: int): boolean {
    const size = i64(sizeOf(all[0].x));
    if (all.length !== many) return false;
    if (all.every((it, m) => it.imm === all[0].imm + i64(m * way) * size)) return true;
    const low = all.reduce((least: i64, it) => (it.imm < least ? it.imm : least), all[0].imm);
    if (way < 0 || 16n % (i64(many) * size) !== 0n || !all.every((_, m) => all.some(it => it.imm === low + i64(m) * size))) return false;
    this.turned.set(
      all[0],
      all.map(it => int((it.imm - low) / size)),
    );
    return true;
  }

  /** What lies between each other is treated alike. Then one stands for all, and the lanes are as in memory. */
  findAlike(stay: boolean): boolean {
    const all = this.accesses;
    const stores = all.filter(i => i.op === Op.Store);
    if (stores.length < 2 || this.carried.size > 0 || this.lastly.length > 0 || this.guarded.size > 0) return false;
    const many = int(this.stepAt(stores[0]) / i64(sizeOf(stores[0].x)));
    if (many < 2 || this.detours.length > 0 || !all.every(i => i.block.dominates(this.latch))) return false;
    const way = this.isMirrored ? -1 : 1;
    const further = (i: Ins, by: int): Ins[] =>
      stores.filter(it => it.a === i.a && it.x === i.x && it.imm === i.imm + i64(by * sizeOf(i.x)));
    const models = stores.filter(i => further(i, -way).length === 0);
    if (models.length * many !== stores.length) return false;
    let kept: Ins[] = [];
    const mates = new Map<Ins, Ins[]>();
    for (let m = 1; m < many; m++) {
      const found = new Map<Ins, Ins>();
      for (const it of models) {
        const next = further(it, m * way);
        if (next.length !== 1 || !this.isLike(it.b, next[0].b, stay ? m * way : 0, found)) return false;
        found.set(it, next[0]);
      }
      kept = all.filter(i => found.has(i));
      for (const i of kept) mates.set(i, [...(mates.get(i) ?? [i]), found.get(i)!]);
      const order = kept.map(i => all.indexOf(found.get(i)!));
      const matters = (k: int, n: int): boolean => kept[k].op === Op.Store || kept[n].op === Op.Store;
      if (order.some((at, k) => order.slice(0, k).some((before, n) => before > at && matters(k, n)))) return false;
    }
    const fits = (x: Ins): boolean => {
      const stride = i64(many * sizeOf(x.x));
      const isInTheWay = (y: Ins): boolean => {
        const distance = this.firstOf(y) - x.imm;
        return y.a === x.a && distance !== 0n && distance < stride && -distance < stride;
      };
      return this.strideAt(x) === stride * i64(way) && !(x.op === Op.Store && kept.some(isInTheWay));
    };
    if (!kept.every(x => this.findPlaces(mates.get(x)!, many, way)) || !kept.every(fits)) {
      this.turned.clear();
      return false;
    }
    this.isTangled = [...this.turned.keys()].some(x => mates.get(x)!.some(it => all.indexOf(it) > all.indexOf(stores[0])));
    const left = all.filter(i => kept.includes(i) || this.strideAt(i) === 0n);
    all.length = 0;
    all.push(...left);
    this.groups.clear();
    [this.many, this.hasGaps] = [many, false];
    return true;
  }

  /** How `v` comes from the phi. Counts the uses on the way. */
  private leadsBack(v: Ins, phi: Ins, op: Op, seen: Map<Ins, int>): boolean {
    seen.set(v, (seen.get(v) ?? 0) + 1);
    if (v === phi || seen.get(v)! > 1) return true;
    if (!this.isInside(v)) return false;
    if (v.op === Op.Phi) return v.block !== this.loop.head && v.args.every(it => this.leadsBack(it, phi, op, seen));
    if (v.op === Op.Select) return this.leadsBack(v.b, phi, op, seen) && this.leadsBack(v.c, phi, op, seen);
    if (v.op !== op && !(op === Op.Add && v.op === Op.Sub)) return false;
    return this.leadsBack(this.dependsOn(v.a, it => it === phi) || v.op === Op.Sub ? v.a : v.b, phi, op, seen);
  }

  private dependsOn(v: Ins, isIt: (v: Ins) => boolean, seen: Set<Ins> = new Set<Ins>()): boolean {
    if (isIt(v)) return true;
    if (!this.isInside(v) || seen.has(v) || (v.op === Op.Phi && v.block === this.loop.head)) return false;
    seen.add(v);
    if (v.op === Op.Phi) {
      const decides = (b: Block): boolean => b.end.op === Op.Branch && b !== this.latch && this.dependsOn(b.end.a, isIt, seen);
      return v.args.some(it => this.dependsOn(it, isIt, seen)) || this.loop.blocks.some(decides);
    }
    let found = false;
    eachOperand(v, o => void (found ||= this.dependsOn(o, isIt, seen)));
    return found;
  }

  private isOnlyFor(v: Ins, count: int): boolean {
    return (this.usesInside.get(v) ?? 0) === count && this.used[v.id] === 0;
  }

  /** It is only there for the lanes. */
  private imagine(i: Ins, b: Block): Ins {
    i.block = b;
    i.known = i.isInt ? infer(i, b) : null;
    this.body.push(i);
    return i;
  }

  /** What a chain adds to the phi. Null for nothing. */
  private addedBy(v: Ins, phi: Ins, op: Op): Ins | null {
    if (v === phi) return null;
    const minusZero = (): Ins => this.fn.float(Op.FConst, phi.ty, 0, phi.ty === Ty.F32 ? 0x80000000n : -0x8000000000000000n);
    const of = (it: Ins): Ins => this.addedBy(it, phi, op) ?? (phi.isInt ? this.fn.const(phi.ty, op === Op.And ? -1n : 0n) : minusZero());
    if (v.op === Op.Select) return this.imagine(this.fn.make3(Op.Select, v.ty, v.a, of(v.b), of(v.c)), v.block);
    if (v.op === Op.Phi) {
      const [it, all] = [this.fn.make(Op.Phi, v.ty), v.args.map(of)];
      it.list = all.slice();
      if (!phi.isInt) return this.imagine(it, v.block);
      let known = knownOf(all[0], v.block);
      for (const k of all) known = either(v.ty, known, knownOf(k, v.block));
      this.imagine(it, v.block).known = known;
      return it;
    }
    const isFirst = v.op === Op.Sub || this.dependsOn(v.a, it => it === phi);
    const [before, more] = [this.addedBy(isFirst ? v.a : v.b, phi, op), isFirst ? v.b : v.a];
    if (before !== null) return this.imagine(this.fn.make2(v.op, v.ty, before, more), v.block);
    return v.op === Op.Sub ? this.imagine(this.fn.make1(Op.Neg, v.ty, more), v.block) : more;
  }

  /** On each way there is at most one term, so there is no order to lose. */
  private addsOnce(v: Ins, phi: Ins): boolean {
    if (v === phi || !this.isInside(v)) return v === phi;
    if (v.op === Op.Phi) return v.block !== this.loop.head && v.args.every(it => this.addsOnce(it, phi));
    if (v.op === Op.Select) return this.addsOnce(v.b, phi) && this.addsOnce(v.c, phi);
    return (v.op === Op.Add || v.op === Op.Sub) && (v.a === phi ? v.b !== phi : v.op === Op.Add && v.b === phi);
  }

  /** The test of a detour that asks whether it is NaN */
  doubtAbout(phi: Ins): Ins | null {
    const it = this.detours.find(
      ({ test }) => test.op === Op.Cmp && test.x >= Cc.Unord && test.x <= Cc.Ord && (test.a === phi || test.b === phi),
    );
    return it !== undefined && it.isIfHolds === (it.test.x === Cc.Unord) && this.isOnlyFor(it.test, 1) ? it.test : null;
  }

  private extremeTo(phi: Ins): Carry | null {
    let v = phi.args[1];
    while (v.op === Op.Phi && v.args.length === 1 && this.isOnlyFor(v.args[0], 1)) v = v.args[0];
    const isJoined = v.op === Op.Bitcast && (v.a.op === Op.And || v.a.op === Op.Or) && v.a.a.op === Op.Bitcast && v.a.b.op === Op.Bitcast;
    const [one, other, doubt] = [isJoined ? v.a.a.a : v, isJoined ? v.a.b.a : v, this.doubtAbout(phi)];
    if ((one.op !== Op.FMin && one.op !== Op.FMax) || (one.a === phi) === (one.b === phi)) return null;
    if (isJoined && (doubt === null || other.op !== one.op || other.a !== one.b || other.b !== one.a)) return null;
    if (isJoined && (v.a.op !== (one.op === Op.FMax ? Op.And : Op.Or) || ![v.a, v.a.a, v.a.b, one, other].every(i => this.isOnlyFor(i, 1))))
      return null;
    if (this.usesInside.get(phi) !== (isJoined ? 2 : 1) + (doubt === null ? 0 : doubt.a === doubt.b ? 2 : 1)) return null;
    const it = new Carry(Carried.Total, one.op, one.a === phi ? one.b : one.a, widthOf(phi));
    [it.isBothWays, it.isFirst] = [isJoined, one.a === phi];
    return it;
  }

  /** Those whose order shows if there is -0 or NaN among them */
  get watched(): Carry[] {
    return [...this.carried.values()].filter(it => it.op === Op.FMin || it.op === Op.FMax);
  }

  get breaksOff(): boolean {
    return this.detours.length > 0 || this.watched.length > 0;
  }

  private carryOf(phi: Ins): Carry | null {
    const next = phi.args[1];
    const isOpen = (v: Ins): boolean =>
      v.op === Op.Phi && v.block === this.loop.head && stepOf(v) === 0n && this.carried.get(v)?.how !== Carried.Former;
    if (phi.ty > Ty.F64) return null;
    if (!this.dependsOn(next, isOpen)) {
      this.dependsOn(next, v => (v.op === Op.Load && this.hurried.add(v), false));
      if (phi.isInt) phi.known = either(phi.ty, knownOf(phi.args[0], phi.block), knownOf(next, next.block));
      return this.isMirrored ? null : new Carry(Carried.Former, Op.Nop, next, widthOf(phi));
    }
    const inside = this.usesInside.get(phi) ?? 0;
    if ((this.usesInside.get(next) ?? 0) !== this.lastly.filter(it => it.b === next).length) return null;
    if (extremeOf(next) !== 0 && (next.b === phi || next.c === phi) && inside === 2 && next.a.uses === 1)
      return new Carry(Carried.Total, Op.Select, next.b === phi ? next.c : next.b, widthOf(phi));
    const extreme = phi.isInt || this.isArm64 ? null : this.extremeTo(phi);
    if (extreme !== null) return extreme;
    const isCut = next.op === Op.Ext || (next.op === Op.And && (next.b.is(255n) || next.b.is(65535n)));
    const step = isCut && this.isOnlyFor(next.a, 1) ? next.a : next;
    const isSimple = inside === 1 && step.n === 2 && (step.a === phi) !== (step.b === phi);
    const term = step.a === phi ? step.b : step.a;
    if (!phi.isInt && !(this.addsOnce(next, phi) && (isSimple || isQuiet(phi.args[0])))) return null;
    if (!phi.isInt && isSimple && step.op === Op.Add) return new Carry(Carried.InOrder, Op.Add, term, 0);
    const joins = step.op === Op.Add || step.op === Op.Mul || (step.op >= Op.And && step.op <= Op.Xor);
    if (isSimple && phi.isInt && (joins || (step.op === Op.Sub && step.a === phi)))
      return new Carry(
        Carried.Total,
        step.op,
        term,
        step === next ? widthOf(phi) : next.op === Op.Ext ? sizeOf(next.x) * 8 : lanesFor(next.b, next.block, false),
      );
    let first = next;
    while (first.op === Op.Select || (first.op === Op.Phi && first !== phi))
      first = first.op === Op.Phi ? (first.args.find(it => it !== phi) ?? phi) : first.b === phi ? first.c : first.b;
    const [op, seen] = [first.op === Op.Sub ? Op.Add : first.op, new Map<Ins, int>()];
    if ((op !== Op.Add && (op < Op.And || op > Op.Xor)) || !this.leadsBack(next, phi, op, seen)) return null;
    for (const [v, count] of seen)
      if (v !== next && (this.usesInside.get(v) !== count || (v !== phi && this.used[v.id] === 1))) return null;
    return new Carry(phi.isInt ? Carried.Total : Carried.InOrder, op, this.addedBy(next, phi, op)!, widthOf(phi));
  }

  /** Whether it is read hangs on what is not known yet to be right. */
  private isReadTooSoon(i: Ins): boolean {
    if (this.detours.length === 0 || i.op !== Op.Load || (i.fl & Fl.Safe) !== 0 || i.block.dominates(this.latch)) return false;
    if (this.detours.some(it => it.at.order < i.block.order)) return this.hurried.has(i) || this.groups.has(i) || this.strideAt(i) === 0n;
    return this.hurried.has(i) && [...this.carried.values()].some(it => it.how === Carried.Former);
  }

  findCarried(): boolean {
    const phis = this.loop.head.phis;
    const hurry = (c: Ins): void => void this.dependsOn(c, v => (v.op === Op.Load && this.hurried.add(v), false));
    for (const it of this.detours) hurry(it.test);
    for (const b of this.loop.blocks) if (b.end.op === Op.Branch && this.detours.some(it => b.order < it.at.order)) hurry(b.end.a);
    const isOpen = (phi: Ins): boolean => stepOf(phi) === 0n && !this.carried.has(phi);
    const goesRound = (v: Ins): boolean => phis.some(phi => phi.args[1] === v);
    this.leavesOne ||= phis.some(phi => this.used[phi.id] === 1) || this.body.some(i => this.used[i.id] === 1 && !goesRound(i));
    for (let before = -1; before < this.carried.size;) {
      before = this.carried.size;
      for (const phi of phis.filter(isOpen)) {
        const it = this.carryOf(phi);
        if (it !== null) this.carried.set(phi, it);
      }
    }
    for (const it of this.watched) hurry(it.term);
    if (phis.some(isOpen) || this.accesses.some(i => this.isReadTooSoon(i)) || (this.breaksOff && this.lastly.length > 0)) return false;
    const exit = exitOf(this.exits[this.exits.length - 1]);
    const n = exit.pred.indexOf(this.latch);
    if (exit.phis.some(phi => this.isInside(phi.args[n]) && !goesRound(phi.args[n]))) this.leavesOne = true;
    return this.lastly.every(it => !this.isInside(it.b) || goesRound(it.b));
  }

  /** Where a turn that is at `from` gets to `b`. Null if all do. */
  private reach(from: Block, b: Block, bits: int, k: int): Mask | null {
    if (b === from) return null;
    if (!this.sure.has(b))
      this.sure.set(
        b,
        this.isOnAllWays(b.idom, it => it === b),
      );
    if (this.sure.get(b)!) return this.reach(from, b.idom, bits, k);
    let found = this.edge(from, b.pred[0], b, bits, k)!;
    for (const p of b.pred.slice(1)) found = this.both(Op.Or, found, this.edge(from, p, b, bits, k)!);
    return found;
  }

  private edge(from: Block, p: Block, to: Block, bits: int, k: int): Mask | null {
    const ahead = this.reach(from, p, bits, k);
    if (!p.succ.every(s => this.loop.has(s)) || p.succ.length < 2) return ahead;
    const holds = this.mask(p.end.a, p, bits, k);
    const it = p.succ[0] === to ? holds : holds.not;
    return ahead === null ? it : this.both(Op.And, ahead, it);
  }

  /** That is asked ahead of the loop. */
  private withoutTotal(c: Ins): Ins {
    const isTotal = (v: Ins): boolean => this.carried.get(v)?.how === Carried.Total;
    if (c.op !== Op.Cmp || !(isTotal(c.a) || isTotal(c.b))) return c;
    const other = !isTotal(c.a) ? c.a : !isTotal(c.b) ? c.b : this.fn.float(Op.FConst, c.a.ty, 0, 0n);
    if (!this.alone.has(c)) this.alone.set(c, this.imagine(this.fn.compare(c.x, other, other), c.block));
    return this.alone.get(c)!;
  }

  /** The lanes that would take it, or more */
  taking(it: Detour, bits: int, k: int): Ins {
    const large = this.isTooLarge(it.test, it.isIfHolds, k);
    const holds = large ?? this.mask(this.withoutTotal(it.test), it.at, bits, k);
    // All that use the integer count on its being small.
    const [ahead, goes] = [this.reach(this.loop.head, large === null ? it.at : it.test.a.block, bits, k), it.isIfHolds ? holds : holds.not];
    const both = ahead === null ? goes : this.both(Op.And, ahead, goes);
    return both.isInverted ? this.not(both.v) : both.v;
  }

  getTo(b: Block, bits: int, k: int): Ins {
    const it = this.reach(this.loop.head, b, bits, k)!;
    return it.isInverted ? this.not(it.v) : it.v;
  }

  meet(phi: Ins, bits: int, k: int): Ins {
    const [b, last] = [phi.block, phi.args.length - 1];
    let found = this.part(phi.args[last], bits, k);
    for (let n = last - 1; n >= 0; n--) {
      const [mask, it] = [this.edge(b.idom, b.pred[n], b, bits, k), this.part(phi.args[n], bits, k)];
      found = mask === null ? it : this.select(mask, it, found, bits);
    }
    return found;
  }
}
