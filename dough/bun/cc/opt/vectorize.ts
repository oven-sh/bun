// Turns of a loop, side by side in the lanes of vectors.
import { i64, int, wrapI64 } from "dough";
import { FN_256 } from "../all.ts";
import { across, SUM_OF_TWO, U } from "./arm64/neon.ts";
import { extremeIn, extremeOf, idiomOf, Kind } from "./idioms.ts";
import { exitOf } from "./induction.ts";
import { branchAt } from "./flow.ts";
import { waitsForStores } from "./fresh.ts";
import { Block, Cc, eachOperand, Fn, Ins, Loop, Op, sizeOf, Ty } from "./ir.ts";
import { logOf, P, P3A, Shape } from "./lanes.ts";
import { counterOf, stepOf, turnsOf } from "./loops.ts";
import { bitsAt, lanesFor, widthOf } from "./rows.ts";
import { Carried, Carry, Survey } from "./survey.ts";
import type { Repair } from "./thread.ts";
import { lastToRepeat, Version } from "./version.ts";
import { answerTo } from "./wide.ts";
import { priceOfQuotient } from "./widen.ts";
import { Feature } from "./world.ts";

const FEW_RISKS = 8;
const MOST_RISKS = 24;
const PRICE_OF_RISK = 8;
/** If nothing is known. */
const USUAL_TURNS = 200;
const PRICE_OF_GUESS = 3;
const PRICE_OF_SPILL = 2;
const REGISTERS = 15;
const MOST_IN_ROUND = 160;
/** On arm64, where nothing of it is fused */
const PRICE_OF_ROUND = 4;
const PRICE_OF_WAITING = 80;
const MOST_KEPT = 4;
const WIDTHS = [8, 16, 32, 64];

/** Two accesses whose distance has to be looked at when the program runs. */
class Risk {
  constructor(
    readonly first: Ins,
    readonly later: Ins,
    /** It is enough if the later one does not get ahead of the first one of a turn to come. */
    readonly mayTouch: boolean,
  ) {}
}

export class Vectorizer extends Survey {
  readonly risks: Risk[] = [];
  /** Of all turns, as `howMany` has found it. */
  least: number = 0.0;
  /** All that is counted from one address is taken for one access. */
  private isCoarse = false;
  /** No more at once. */
  private most = 64;
  /** Fewer turns do not pay for the checks. */
  private worthFrom = 0;
  /** Nor do fewer for the wait. */
  private worthWaiting = 0;
  readonly next = new Map<Ins, Ins[]>();
  /** Where a round begins, and where it goes if it cannot be made. */
  private first: Block = this.fn.nowhere;
  private away: Block = this.fn.nowhere;

  private findRisks(): boolean {
    const all = this.accesses;
    for (let k = 0; k < all.length; k++) {
      for (let n = k + 1; n < all.length; n++) {
        const [x, y] = [all[k], all[n]];
        if ((x.op === Op.Load && y.op === Op.Load) || !this.mayMeet(x, y)) continue;
        const [stride, isLate] = [this.strideAt(x), x.op === Op.Store && (this.groups.has(x) || this.hurried.has(y))];
        if (this.spans(x, y)) continue;
        const keepsPace = stride === this.strideAt(y) && stride !== 0n && !isLate && stride < 0n === this.isMirrored;
        const isInOrder = !this.isTangled || !(this.turned.has(x) || this.turned.has(y));
        const isPlain = keepsPace && isInOrder && (y.op === Op.Load || x.op === Op.Load || !this.groups.has(y));
        if (isPlain && x.op === Op.Load) this.early.add(x);
        if (isPlain && y.op === Op.Load) this.behind.set(y, x);
        if (x.a !== y.a) this.risks.push(new Risk(x, y, isPlain));
        else if (!isPlain) return false;
        else {
          const [ahead, by] = [this.leadOf(x, y, this.firstOf(y) - this.firstOf(x)), stride < 0n ? -stride : stride];
          if (ahead > 0n && ahead < by * 64n) this.most = Math.min(this.most, int((ahead - 1n) / by));
        }
      }
    }
    const isAlike = (a: Risk, b: Risk): boolean =>
      !a.mayTouch && !b.mayTouch && this.spans(a.first, b.first) && this.spans(a.later, b.later);
    for (const it of this.risks.splice(0)) if (!this.risks.some(other => isAlike(other, it))) this.risks.push(it);
    this.isCoarse = this.risks.length > FEW_RISKS;
    const goTogether = (a: Risk, b: Risk): boolean =>
      (a.first.a === b.first.a && a.later.a === b.later.a) || (a.first.a === b.later.a && a.later.a === b.first.a);
    for (const it of this.isCoarse ? this.risks.splice(0) : [])
      if (!this.risks.some(other => goTogether(other, it))) this.risks.push(new Risk(it.first, it.later, false));
    return this.risks.length <= MOST_RISKS && this.most > 1;
  }

  private spans(a: Ins, b: Ins): boolean {
    return a === b || (this.groups.has(a) && this.groups.get(a) === this.groups.get(b));
  }

  /** How far the last byte of `y` lies ahead of `x` in the next turn, plus a stride and one: from one on, but for whole turns. */
  private leadOf(x: Ins, y: Ins, distance: i64): i64 {
    const stride = this.strideAt(x);
    const reach = stride < 0n ? i64(sizeOf(x.x)) - distance : distance + i64(sizeOf(y.x));
    const by = stride < 0n ? -stride : stride;
    return reach > by ? reach - i64(sizeOf(stride < 0n ? x.x : y.x)) + 1n : 0n;
  }

  private avoid(it: Version, risk: Risk): void {
    const [fn, x, y] = [this.fn, risk.first, risk.later];
    const wide = (v: i64): Ins => fn.const(Ty.I64, v);
    const at = (i: Ins, offset: i64): Ins => it.bin(Op.Add, it.atFirst(i.a), wide(offset));
    if (risk.mayTouch) {
      const [stride, isBack] = [this.strideAt(x), this.isMirrored];
      const by = isBack ? -stride : stride;
      const harmless = by - i64(sizeOf(isBack ? x.x : y.x)) + 1n;
      const distance = isBack ? it.bin(Op.Sub, at(x, x.imm), at(y, y.imm)) : it.bin(Op.Sub, at(y, this.firstOf(y)), at(x, this.firstOf(x)));
      if (this.many > 1) {
        // In which order the members of a turn are treated is not kept.
        const [back, ahead] = [by * i64(this.many) - 1n, by * i64(Math.max(this.turns, this.many))];
        const isFar = it.add(fn.compare(Cc.Ae, it.bin(Op.Add, distance, wide(back)), wide(ahead + back)));
        return it.require(fn.make2(Op.Or, Ty.I32, isFar, it.add(fn.compare(Cc.Eq, distance, wide(0n)))), 0.99);
      }
      return it.require(fn.compare(Cc.Ae, it.bin(Op.Add, distance, wide(-harmless)), wide(by * i64(this.turns) - harmless)), 0.99);
    }
    const edge = (i: Ins, isEnd: boolean): Ins => {
      const stride = this.strideAt(i) * i64(this.many);
      const lowOf = (v: Ins): i64 => this.groups.get(v)?.low ?? (stride < 0n ? v.imm + stride + i64(sizeOf(v.x)) : this.firstOf(v));
      const highOf = (v: Ins): i64 => (stride > 0n ? lowOf(v) + stride : v.imm + i64(sizeOf(v.x)));
      let [low, high] = [lowOf(i), highOf(i)];
      for (const v of this.isCoarse ? this.accesses.filter(other => other.a === i.a) : [])
        [low, high] = [lowOf(v) < low ? lowOf(v) : low, highOf(v) > high ? highOf(v) : high];
      if (stride === 0n || isEnd === stride < 0n) return at(i, isEnd ? high : low);
      return it.bin(Op.Add, at(i, (isEnd ? high : low) - stride), it.bin(Op.Mul, it.turns, wide(stride)));
    };
    const isBelow = (a: Ins, b: Ins): Ins => it.add(fn.compare(Cc.Be, edge(a, true), edge(b, false)));
    it.require(fn.make2(Op.Or, Ty.I32, isBelow(x, y), isBelow(y, x)), 0.99);
  }

  /** Registers whose lanes come to what all turns contribute. */
  contributions(it: Carry, next: Ins): Ins[] {
    const [term, at] = [it.term, next.block];
    const rows = (bits: int, make: (k: int) => Ins): Ins[] => {
      const all: Ins[] = [];
      for (let k = 0; k < this.count(bits); k++) all.push(make(k));
      return all;
    };
    const plainly = (bits: int): Ins[] => rows((it.bits = bits), k => this.part(term, bits, k));
    const arrives = this.arrives(term);
    it.tooMuch = 0n;
    if (it.op === Op.Select) {
      const how = extremeIn(Kind.Least, extremeOf(next) < 4, term, term, at, arrives);
      it.isSigned = how.isSigned;
      return plainly(how.bits);
    }
    if (it.op === Op.FMin || it.op === Op.FMax) return plainly(it.counted);
    const test = term.op === Op.Select && term.b.is(1n) && term.c.is(0n) ? term.a : term;
    const isTest = test.op === Op.Cmp && this.changes(test);
    const width = isTest ? Math.max(this.arrives(test.a), this.arrives(test.b)) : arrives;
    const masks = (bits: int): Ins[] =>
      rows((it.bits = bits), k => {
        const mask = this.mask(test, at, bits, k);
        return mask.isInverted ? this.not(mask.v) : mask.v;
      });
    it.areMasks = isTest && width > 0 && (it.op === Op.Or || it.op === Op.And);
    if (it.areMasks) return masks(width);
    if (it.op > Op.Sub) return plainly(it.op === Op.Mul ? it.counted : Math.min(it.counted, Math.max(lanesFor(term, at, false), arrives)));
    const apart = this.changes(term) ? idiomOf(term, 8, v => this.arrives(v)) : null;
    const isDistance = apart !== null && apart.kind === Kind.Distance && apart.bits === 8 && !apart.isSigned;
    it.isOpposite = isTest && width >= it.counted;
    if (it.isOpposite) return masks(it.counted);
    const isByte = lanesFor(term, at, false) === 8;
    if (it.counted > 8 && width <= 8 && (isDistance || isByte || lanesFor(term, at, true) === 8) && this.bytesIn(8) >= 16) {
      it.bits = 64;
      it.tooMuch = isDistance || isByte ? 0n : 256n;
      return rows(8, k => {
        if (isDistance) return this.two(P | 0xf6, this.part(apart!.a, 8, k), this.part(apart!.b, 8, k));
        const v = this.part(term, 8, k);
        return this.two(P | 0xf6, isByte ? v : this.logic(Op.Xor, v, this.all(8, 128n)), this.all(8, 0n));
      });
    }
    const product = term.op === Op.Sext || term.op === Op.Zext ? term.a : term;
    const whole = product.op === Op.Popcnt && this.changes(product) ? lanesFor(product.a, at, false) : 0;
    if (whole > 0 && this.bytesIn(whole) >= 16) {
      it.bits = 64;
      return rows(whole, k => {
        const v = this.onesInBytes(this.part(product.a, whole, k));
        return this.two(P | 0xf6, v, this.same(8, 0n, v.ty));
      });
    }
    if (it.counted < 32 || this.bytesIn(16) < 16) return plainly(it.counted);
    const isShort = (v: Ins): boolean => lanesFor(v, at, true) <= 16 && this.arrives(v) <= 16;
    const isProduct =
      product.op === Op.Mul && this.changes(product) && isShort(product.a) && isShort(product.b) && lanesFor(term, at, true) <= 32;
    const isPlain = !isProduct && !isShort(term);
    if (isPlain && (lanesFor(term, at, false) > 16 || arrives > 16)) return plainly(it.counted);
    const pairs = rows(16, k => {
      const v = this.part(isProduct ? product.a : term, 16, k);
      const other = isProduct ? this.part(product.b, 16, k) : this.all(16, 1n);
      return this.two(P | 0xf5, isPlain ? this.logic(Op.Xor, v, this.all(16, 0x8000n)) : v, other, Shape.Commutes);
    });
    it.bits = it.counted;
    it.tooMuch = isPlain ? -0x10000n : 0n;
    if (it.counted === 32) return pairs;
    const sums = isProduct ? pairs : [pairs.slice(1).reduce((a, b) => this.integers(Op.Add, 32, a, b), pairs[0])];
    it.tooMuch += isProduct ? 0x7fffffffn : 0x1000000n;
    return sums.flatMap(v => {
      const plain = this.integers(Op.Add, 32, v, this.same(32, isProduct ? 0x7fffffffn : i64(pairs.length) << 24n, v.ty));
      return [this.logic(Op.And, plain, this.same(64, 0xffffffffn, v.ty)), this.shift(Op.Shr, 64, plain, 32)];
    });
  }

  private join(it: Carry, next: Ins, a: Ins, b: Ins): Ins {
    if (it.isBothWays)
      return this.logic(it.op === Op.FMax ? Op.And : Op.Or, this.numbers(it.op, next.ty, a, b), this.numbers(it.op, next.ty, b, a));
    if (!next.isInt) return this.numbers(it.op, next.ty, b, a);
    if (it.op === Op.Select) return this.anyExtreme((extremeOf(next) & 1) !== 0, it.isSigned, it.bits, a, b);
    return it.op === Op.Mul ? this.anyProduct(it.bits, a, b) : this.integers(it.op === Op.Sub ? Op.Add : it.op, it.bits, a, b);
  }

  private joinedAtOnce(it: Carry, next: Ins, v: Ins): Ins | null {
    if (!this.isArm64 || (it.op > Op.Sub && (it.op !== Op.Select || it.bits === 64))) return null;
    if (it.op !== Op.Select) return this.native(it.bits === 64 ? SUM_OF_TWO : across(27, logOf(it.bits)), v);
    return this.native((it.isSigned ? 0 : U) | across((extremeOf(next) & 1) !== 0 ? 26 : 10, logOf(it.bits)), v);
  }

  /** What changes nothing. */
  private neutral(it: Carry, next: Ins): i64 {
    if (it.op === Op.FMin) return it.bits === 64 ? 0x7ff0000000000000n : 0x7f800000n;
    if (it.op === Op.FMax) return it.bits === 64 ? -0x10000000000000n : 0xff800000n;
    if (it.op !== Op.Select) return it.op === Op.And ? -1n : it.op === Op.Mul ? 1n : 0n;
    const least: i64 = it.isSigned ? wrapI64(i64(-1) << i64(it.bits - 1)) : 0n;
    return (extremeOf(next) & 1) !== 0 ? ~least : least;
  }

  /** A register that goes round. */
  private keep(ty: Ty, start: Ins): Ins {
    if (this.ahead === null) return this.put(this.fn.make1(Op.Opaque, ty, start));
    const it = this.fn.phi(this.first, ty);
    it.args.push(start);
    return it;
  }

  meet(phi: Ins, bits: int, k: int): Ins {
    if (phi.block !== this.loop.head) return super.meet(phi, bits, k);
    const it = this.carried.get(phi)!;
    const now = this.part(it.term, bits, k);
    const before = k === 0 ? it.kept[0] : this.part(it.term, bits, k - 1);
    const lower = now.ty === Ty.V256 ? this.two(P3A | 0x46, before, now, Shape.Imm8, 0x21) : before;
    return this.two(P3A | 0x0f, now, lower, Shape.Imm8, 16 - (bits >> 3));
  }

  /** What counts, in each width that is asked for. */
  private eachCount(visit: (v: Ins, bits: int, step: i64) => void): void {
    for (const [v, asked] of this.asked)
      for (const bits of this.stepOf(v) === 0n ? [] : WIDTHS) if ((asked & bits) !== 0) visit(v, bits, this.stepOf(v));
  }

  begin(): void {
    for (const phi of this.many > 1 ? [] : this.loop.head.phis) {
      const [it, start] = [this.carried.get(phi), this.fixed(phi)];
      if (it === undefined || it.how === Carried.InOrder) this.scalars.set(phi, this.ahead === null ? phi : this.keep(phi.ty, start));
      if (it === undefined) continue;
      it.kept.length = 0;
      const ty = this.typeOf(it.bits);
      if (it.how === Carried.Former)
        it.kept.push(
          this.keep(
            ty,
            this.aheadOfLoop(() => this.spread(it.bits, start, ty)),
          ),
        );
    }
    this.eachCount((v, bits, step) => {
      const [from, by] = this.isMirrored ? [wrapI64(step * i64(this.turns - 1)), wrapI64(-step)] : [i64(0), step];
      const ty = this.typeOf(bits);
      const first = this.aheadOfLoop(() =>
        this.integers(Op.Add, bits, this.spread(bits, this.fixed(v), ty), this.ramp(bits, from, by, ty)),
      );
      this.note(v, bits, 0, this.keep(ty, first));
    });
  }

  private storeInTurn(i: Ins): void {
    const [group, bits] = [this.groups.get(i), this.storedFrom(i)];
    const place = this.accesses.indexOf(i);
    if (this.lastly.includes(i) || group?.members.some(it => this.accesses.indexOf(it) > place)) return;
    const ahead = this.accesses.slice(0, place).filter(it => this.early.has(it) && this.needed.has(it));
    for (let k = 0; k < this.count(bits); k++) {
      for (const load of ahead.filter(it => this.isLoadedInTime(it))) {
        const all = this.count(bitsAt(load));
        for (let n = 0; n < (this.isMirrored ? all : Math.ceil(((k + 1) * all) / this.count(bits))); n++) this.part(load, bitsAt(load), n);
      }
      if (group === undefined && this.isArm64 && !this.guarded.has(i))
        for (const n of [k, k | 1]) if (n < this.count(bits)) this.part(i.b, bits, n);
      if (group === undefined) this.store(i, k);
      else this.storeAll(group, k);
      for (const load of ahead)
        this.overtaken.set(load, Math.max(this.overtaken.get(load) ?? 0, (((k + 1) * this.turns) / this.count(bits)) | 0));
    }
  }

  goOn(phi: Ins, it: Carry): void {
    const next = phi.args[1];
    if (it.how === Carried.Former) return void this.next.set(phi, [this.part(next, it.bits, this.count(it.bits) - 1)]);
    if (it.how === Carried.InOrder) {
      const [bits, size] = [widthOf(phi), sizeOf(phi.ty)];
      let sum = this.scalar(phi);
      for (let turn = 0; turn < this.turns; turn++) {
        const at = (this.isMirrored ? this.turns - 1 - turn : turn) * size;
        const some = this.half(this.part(it.term, bits, (at / this.room) | 0), (at % this.room) >> 4);
        sum = this.put(this.fn.make2(Op.Add, phi.ty, sum, this.lane(phi.ty, some, ((at & 15) / size) | 0)));
        this.price++;
      }
      return void this.next.set(phi, [sum]);
    }
    const all = this.contributions(it, next);
    const sums: Ins[] = [];
    all.forEach((v, k) => {
      if (k < 2) it.kept.push(this.keep(v.ty, this.same(it.bits, this.neutral(it, next), v.ty)));
      if (k < 2) sums.push(it.kept[k]);
      sums[k & 1] = this.join(it, next, sums[k & 1], v);
    });
    this.next.set(phi, sums);
  }

  private unusualIn(it: Carry): Ins[] {
    const [bits, found] = [it.counted, new Array<Ins>()];
    for (let k = 0; k < this.count(bits) && !it.isBothWays; k++) {
      const v = this.part(it.term, bits, k);
      found.push(this.compare(Cc.Eq, bits, v, this.all(bits, bits === 64 ? -0x8000000000000000n : 0x80000000n)));
      if (it.isFirst) found.push(this.compareNumbers(it.term.ty, Cc.Unord, v, v));
    }
    return found;
  }

  /** Nothing has been stored yet. */
  private lookAhead(): void {
    const fn = this.fn;
    const signsOf = (bits: int): Ins[] => {
      const taken = (bits === 32 ? this.detours : []).flatMap(it =>
        Array.from({ length: this.count(32) }, (_, k) => this.taking(it, 32, k)),
      );
      const all = [...taken, ...this.watched.filter(it => it.counted === bits).flatMap(it => this.unusualIn(it))];
      if (all.length === 0) return [];
      const signs = this.signs(all.slice(1).reduce((a, b) => this.logic(Op.Or, a, b), all[0]));
      return [this.bytesIn(bits) < 16 ? this.put(fn.make2(Op.And, Ty.I32, signs, fn.int((1 << this.bytesIn(bits)) - 1))) : signs];
    };
    const found = [...signsOf(32), ...signsOf(64)];
    const isTaken = this.put(
      fn.compare(Cc.Ne, found.length > 1 ? this.put(fn.make2(Op.Or, Ty.I32, found[0], found[1])) : found[0], fn.int(0)),
    );
    this.price += 2;
    if (this.ahead === null) return;
    const on = fn.newBlock();
    branchAt(fn, this.at, isTaken, (this.away = fn.newBlock()), on, true);
    this.at = on;
  }

  /** The body of the faster loop, in `at`. */
  /** To keep that takes fewer registers than to keep what has to be loaded ahead of the first store. */
  private makeWhatIsStored(): void {
    const stores = this.accesses.filter(i => i.op === Op.Store && !this.lastly.includes(i));
    const isPlain = (i: Ins): boolean => !this.groups.has(i) && !this.guarded.has(i) && this.storedFrom(i) === bitsAt(i);
    if (this.behind.size + this.detours.length > 0 || this.breaksOff || stores.length < 2 || !stores.every(isPlain)) return;
    const kept = stores.reduce<int>((sum, i) => sum + this.count(bitsAt(i)), 0);
    if (kept > MOST_KEPT || stores.length > this.early.size) return;
    for (const i of stores) for (let k = 0; k < this.count(bitsAt(i)); k++) this.part(i.b, bitsAt(i), k);
  }

  private fill(): void {
    this.forget();
    this.forgetMasks();
    this.price = this.moves = this.loads = this.stores = 0;
    this.first = this.at;
    this.begin();
    if (this.breaksOff) this.lookAhead();
    this.makeWhatIsStored();
    for (const i of this.accesses) if (i.op === Op.Store) this.storeInTurn(i);
    for (const [phi, it] of this.carried) this.goOn(phi, it);
  }

  askForMore(): void {}

  private plan(): void {
    this.plans = true;
    this.at = new Block(-1);
    this.forgetMasks();
    for (const it of [this.needed, this.asked, this.own]) it.clear();
    for (const [phi, it] of this.carried) {
      if (it.how !== Carried.Former) continue;
      const whole = phi.isInt ? Math.min(lanesFor(phi, phi.block, true), lanesFor(phi, phi.block, false)) : widthOf(phi);
      it.bits = Math.max(whole, this.arrives(it.term));
      this.own.set(phi, it.bits);
      this.part(it.term, it.bits, 0);
      this.isImpossible ||= this.bytesIn(it.bits) < 16;
    }
    for (const [phi, it] of this.carried) {
      if (it.how === Carried.Total) this.contributions(it, phi.args[1]);
      if (it.how === Carried.InOrder) this.part(it.term, widthOf(phi), 0);
    }
    for (const i of this.accesses) if (i.op === Op.Store && !this.lastly.includes(i)) this.part(i.b, this.storedFrom(i), 0);
    for (const i of this.guarded) this.getTo(i.block, bitsAt(i), 0);
    for (const it of this.detours) this.taking(it, 32, 0);
    this.askForMore();
    for (let k = this.body.length - 1; k >= 0 && !this.isImpossible; k--) {
      const i = this.body[k];
      if (!this.needed.has(i) || this.stepOf(i) !== 0n) continue;
      if (i.op !== Op.Cmp) this.own.set(i, this.decide(i));
      for (const bits of WIDTHS)
        if (i.op === Op.Cmp ? (this.asked.get(i)! & bits) !== 0 : bits === this.own.get(i) && i.op !== Op.Load) this.widen(i, bits, 0);
    }
    this.plans = false;
  }

  /** How many registers are missing. */
  lackIn(b: Block): number {
    const live = new Set<Ins>();
    const fixed = new Set<Ins>();
    for (const all of this.next.values()) for (const v of all) live.add(v);
    let most = live.size;
    for (let i = b.last; i !== null; i = i.prev) {
      live.delete(i);
      eachOperand(i, v => void (v.ty > Ty.I64 && (v.block === b ? live : fixed).add(v)));
      most = Math.max(most, live.size);
    }
    let constants = 0;
    for (const v of fixed) if (v.op === Op.FConst) constants++;
    return Math.max(most + fixed.size - constants / 2 - (this.isArm64 ? REGISTERS + 8 : REGISTERS), 0);
  }

  /** Of a round of the faster loop. */
  priceOf(turns: int, room: int): number {
    [this.turns, this.room, this.isImpossible] = [turns, room, false];
    this.plan();
    if (this.isImpossible) return Infinity;
    this.onlyWhole.clear();
    for (let known = -1; known < this.onlyWhole.size;) {
      known = this.onlyWhole.size;
      this.at = new Block(-1);
      this.next.clear();
      this.fill();
    }
    this.eachCount(() => void this.price++);
    if (this.breaksOff) for (const it of this.carried.values()) this.isImpossible ||= it.tooMuch !== 0n;
    const all = this.price + (this.exits.length > 0 ? 2 : 0) + this.lackIn(this.at) * PRICE_OF_SPILL;
    if (this.isArm64)
      return this.isImpossible ? Infinity : Math.max(all + PRICE_OF_ROUND, this.moves * 2, this.stores * 3, this.loads * 2) + all / 8;
    return this.isImpossible ? Infinity : Math.max(all, this.moves * 4, this.stores * 4, this.loads * 2) + all / 8;
  }

  private priceOfTurn(): number {
    const head = this.loop.head;
    const wanted = new Set<Ins>();
    const want = (v: Ins): void => {
      if (!this.isInside(v) || wanted.has(v)) return;
      wanted.add(v);
      if (v.op === Op.Phi) v.args.forEach(want);
      else if (v.op === Op.Store) want(v.b);
      else if (v.op !== Op.Load) eachOperand(v, want);
    };
    let [price, stores, products] = [1.0, 0.0, 0.0];
    for (const b of this.loop.blocks) {
      if (b.succ.length < 2 || !b.succ.every(s => this.loop.has(s))) continue;
      want(b.end.a);
      price += (PRICE_OF_GUESS * b.frequency) / head.frequency;
    }
    for (const it of this.detours) want(it.test);
    for (const i of this.body) if (i.op === Op.Store) want(i);
    for (const phi of this.carried.keys()) want(phi);
    for (const i of wanted) {
      const isSlow = (i.op >= Op.Div && i.op <= Op.UMod) || i.op === Op.Sqrt;
      const isFree = i.op === Op.Trunc || i.op === Op.Zext || i.op === Op.Phi || !this.changes(i);
      const usual = isFree && i.op !== Op.Store ? 0 : i.op === Op.Select || (i.op >= Op.I2F && i.op <= Op.F2F) ? 2 : 1;
      price += ((!isSlow ? usual : i.b.isConst ? 5 : priceOfQuotient(i.ty, 8)) * i.block.frequency) / head.frequency;
      if (i.op === Op.Store) stores += i.block.frequency / head.frequency;
      if (i.isInt && !isFree && (i.op === Op.Mul || i.op === Op.Popcnt)) products += i.block.frequency / head.frequency;
    }
    return Math.max(price, stores * 4, products * 4, this.carried.size > 0 ? 4 : 0) + price / 8;
  }

  totalOf(phi: Ins, it: Carry, start: Ins, turns: Ins, all: Ins[] = this.next.get(phi)!): Ins {
    const [fn, next] = [this.fn, phi.args[1]];
    const join = (a: Ins, b: Ins): Ins => this.join(it, next, a, b);
    if (it.how === Carried.InOrder) return all[0];
    if (it.how === Carried.Former) return this.last(next, all[0], it.bits);
    let whole = all.slice(1).reduce(join, all[0]);
    const size = it.how === Carried.Total && it.bits > it.counted ? 16 : this.bytesIn(it.bits);
    if (size < 16) {
      const ones = (n: int): i64 => (n >= 8 ? -1n : (i64(1) << i64(n * 8)) - 1n);
      whole = this.choose(fn.vector(ones(size), 0n), whole, this.same(it.bits, this.neutral(it, next), Ty.V128), true);
    }
    if (it.areMasks) {
      const none = fn.int(it.op === Op.Or ? 0 : whole.ty === Ty.V256 ? -1 : 0xffff);
      const holds = this.put(fn.compare(it.op === Op.Or ? Cc.Ne : Cc.Eq, this.signs(whole), none));
      return this.put(fn.make2(it.op, phi.ty, start, phi.ty === Ty.I64 ? this.put(fn.make1(Op.Zext, Ty.I64, holds)) : holds));
    }
    if (!phi.isInt) return this.withStart(it, start, this.lane(phi.ty, this.fold(it.bits, whole, join), 0));
    const lane = this.lane(
      it.bits === 64 && phi.ty === Ty.I64 ? Ty.I64 : Ty.I32,
      this.joinedAtOnce(it, next, whole) ?? this.fold(it.bits, whole, join),
      0,
    );
    const isSigned = it.op === Op.Select && this.hasSign(it.term, it.bits);
    let found = this.numberIn(phi.ty, lane, Math.min(it.bits, widthOf(phi)), isSigned);
    if (it.tooMuch !== 0n) {
      const pairs = this.put(fn.make2(Op.Shr, Ty.I64, turns, fn.int(1)));
      const all = this.put(fn.make2(Op.Mul, Ty.I64, pairs, fn.const(Ty.I64, it.tooMuch)));
      found = this.put(fn.make2(Op.Sub, phi.ty, found, phi.ty === Ty.I64 ? all : this.put(fn.make1(Op.Trunc, Ty.I32, all))));
    }
    if (it.op === Op.Select) {
      const extreme = extremeOf(next);
      const isBelow = this.put(fn.compare(extreme < 4 ? Cc.Lt : Cc.B, found, start));
      return this.put(fn.make3(Op.Select, phi.ty, isBelow, (extreme & 1) !== 0 ? found : start, (extreme & 1) !== 0 ? start : found));
    }
    const sum = this.put(fn.make2(!it.isOpposite ? it.op : it.op === Op.Add ? Op.Sub : Op.Add, phi.ty, start, found));
    return this.numberIn(phi.ty, sum, it.counted, next.op === Op.Ext && (next.x & 1) === 0);
  }

  private withStart(it: Carry, start: Ins, found: Ins): Ins {
    const [fn, ty] = [this.fn, start.ty];
    const of = (a: Ins, b: Ins): Ins => this.put(fn.make2(it.op, ty, a, b));
    if (!it.isBothWays) return it.isFirst ? of(start, found) : of(found, start);
    const bitsOf = (v: Ins): Ins => this.put(fn.make1(Op.Bitcast, ty - 2, v));
    const both = fn.make2(it.op === Op.FMax ? Op.And : Op.Or, ty - 2, bitsOf(of(start, found)), bitsOf(of(found, start)));
    return this.put(fn.make1(Op.Bitcast, ty, this.put(both)));
  }

  /** With what the rounds ahead have come to */
  private breakOff(version: Version): void {
    this.at = this.away;
    const values = this.loop.head.phis.map(phi => {
      const it = this.carried.get(phi);
      if (it === undefined || it.how === Carried.InOrder) return this.scalar(phi);
      return it.how === Carried.Former
        ? this.last(phi, it.kept[0], it.bits)
        : this.totalOf(phi, it, version.atFirst(phi), version.turns, it.kept);
    });
    this.away.append(this.fn.make(Op.Jump, Ty.Void));
    version.giveUp(this.away, values);
  }

  /** `before`: the version that comes ahead of it. */
  build(repair: Repair, before: Version | null): Version {
    const [fn, atOnce, it] = [this.fn, this.wholeTurns(this.turns), new Version(this.fn, this.loop)];
    const phis = this.loop.head.phis;
    const few = Math.max(atOnce, this.worthFrom);
    const least = before === null || few >= this.worthWaiting ? null : before.byWay(few, this.worthWaiting);
    it.count(this.exits, atOnce, this.leavesOne, Math.max(few, this.worthWaiting), least);
    it.dispel(this.doubts);
    for (const phi of phis)
      if (this.carried.get(phi)?.op === Op.FMin || this.carried.get(phi)?.op === Op.FMax)
        it.require(fn.compare(Cc.Ord, it.atFirst(phi), it.atFirst(phi)), 0.99);
    for (const risk of this.risks) this.avoid(it, risk);
    if (this.answer !== 0) it.require(fn.compare(Cc.Eq, it.add(answerTo(fn, this.answer)), fn.int(1)), 0.99);
    const ends = phis.map(phi => (this.carried.has(phi) ? phi : it.endOf(phi)));
    this.ahead = it;
    const [head, way] = [(this.at = fn.newBlock()), this.isMirrored ? -1 : 1];
    const place = (this.place = this.many > 1 ? fn.phi(head, Ty.I64) : null);
    this.fill();
    place?.args.push(fn.const(Ty.I64, 0n), this.put(fn.make2(Op.Add, Ty.I64, place, fn.const(Ty.I64, i64(way * this.turns)))));
    for (const phi of place === null ? phis : []) {
      const [carry, step] = [this.carried.get(phi), wrapI64(stepOf(phi) * i64(atOnce))];
      if (carry?.how === Carried.InOrder) this.scalar(phi).args.push(this.next.get(phi)![0]);
      else if (carry !== undefined) carry.kept.forEach((v, k) => void v.args.push(this.next.get(phi)![k]));
      else this.scalar(phi).args.push(this.put(fn.make2(Op.Add, phi.ty, this.scalar(phi), fn.const(phi.ty, step))));
    }
    this.eachCount((v, bits, step) => {
      const now = this.part(v, bits, 0);
      now.args.push(this.integers(Op.Add, bits, now, this.all(bits, wrapI64(step * i64(atOnce)))));
    });
    const counter = lastToRepeat(phis);
    const farthest = place === null ? ends[counter] : it.bin(Op.Mul, it.turns, fn.const(Ty.I64, i64(way * this.many)));
    const behind = it.close(head, this.at, (place ?? this.scalar(phis[counter])).args[1], farthest);
    if (this.breaksOff) this.breakOff(it);
    const end = behind.end;
    behind.first = behind.last = null;
    this.at = behind;
    const values = phis.map((phi, k) =>
      this.carried.has(phi) ? this.totalOf(phi, this.carried.get(phi)!, it.atFirst(phi), it.turns) : ends[k],
    );
    const last = (v: Ins): Ins => (this.isInside(v) ? values[phis.findIndex(phi => phi.args[1] === v)] : v);
    for (const i of this.lastly) this.put(fn.store(i.x, it.atFirst(i.a), i.imm, last(i.b), i.y));
    behind.append(end);
    if (this.room === 32) fn.flags = (fn.flags | FN_256) >>> 0;
    fn.hasLanesOfTurns = true;
    if (before !== null) it.passBy(before);
    if (this.leavesOne) it.goOn(behind, values, null, atOnce);
    if (this.leavesOne) return it;
    const exit = exitOf(this.exits[this.exits.length - 1]);
    const n = exit.pred.indexOf(this.latch);
    for (const phi of exit.phis) phi.args.push(last(phi.args[n]));
    exit.pred.push(behind);
    for (const phi of phis) if (this.used[phi.args[1].id] === 1) repair.add(phi.args[1], last(phi.args[1]), behind);
    it.goOn(behind, values, exit, atOnce);
    return it;
  }

  /** The fewest that fill rounds of so many lanes. */
  private wholeTurns(lanes: int): int {
    return (lanes / Math.min(lanes, this.many & -this.many)) | 0;
  }

  /** How many turns to make at once, fewer than `above`, if there are about `expected`. Zero if it is not worth it. */
  howMany(above: int, expected: number): int {
    const fn = this.fn;
    if ((fn.features & Feature.Sse4) === 0 || !fn.takesLanes || !this.gather()) return 0;
    this.findGroups();
    if (!this.findCarried() || !(this.findAlike(true) || this.findAlike(false) || this.canWeave) || !this.findRisks()) return 0;
    this.leavesOne ||= this.hasGaps;
    const isIdle = (it: Carry): boolean => it.how === Carried.InOrder && it.term.op === Op.Load;
    if ([...this.carried.values()].every(isIdle) && this.accesses.every(i => i.op === Op.Load)) return 0;
    const widest = this.hasAvx2 ? 32 : 16;
    const single = this.priceOfTurn();
    let [best, room, asOne] = [0, 0, false];
    this.storesAsOne = true;
    const mayJoin = this.accesses.some(i => i.op === Op.Store && this.storedFrom(i) > bitsAt(i));
    const checks = this.risks.length > FEW_RISKS ? this.risks.length * PRICE_OF_RISK : 0;
    this.least = (single * expected) / 1.15 - 8 - checks;
    for (let size = widest; size >= 16; size -= 16) {
      for (let lanes = Math.max(size >> 3, above < 128 ? above >> 2 : 0); lanes <= this.most; lanes *= 2) {
        const turns = this.wholeTurns(lanes);
        if (turns >= above || turns > expected) break;
        const wholes = Math.floor((expected - (this.leavesOne ? 1 : 0)) / turns);
        const left = Number.isInteger(expected) ? expected - wholes * turns : turns / 2;
        this.storesAsOne = false;
        const woven = this.priceOf(lanes, size);
        this.storesAsOne = mayJoin;
        const round = mayJoin ? Math.min(woven, this.priceOf(lanes, size)) : woven;
        if (round > Math.max(MOST_IN_ROUND, single * 3) && round < Infinity) break;
        const price =
          round * ((wholes * turns * this.many) / lanes + 1) + (left >= 8 && above === 128 ? (single * left) / 3 : single * left);
        if (price < this.least * 0.97) [best, room, asOne, this.least] = [lanes, size, round < woven, price];
      }
    }
    if (best === 0) return 0;
    this.storesAsOne = asOne;
    const gain = single - (this.priceOf(best, room) * this.many) / best;
    this.worthFrom = Math.ceil(checks / Math.max(gain, 1)) | 0;
    this.loop.waits ??= waitsForStores(this.loop, this.accesses, i => this.strideAt(i));
    if (this.loop.waits) this.worthWaiting = Math.ceil((checks + PRICE_OF_WAITING) / Math.max(gain, 1)) | 0;
    if (above === 128 && Number.isInteger(expected) && expected < this.worthWaiting) return 0;
    return this.wholeTurns(best);
  }
}

/** About how many turns it takes each time. An integer if it is known. */
export function seemsShort(loop: Loop): boolean {
  const latch = loop.head.pred[1];
  return latch.isChanceTold && Math.max(latch.chance, 1 - latch.chance) < 0.9;
}

export function expectedTurns(fn: Fn, loop: Loop): number {
  const [counter, latch] = [counterOf(loop), loop.head.pred[1]];
  const known = counter === null ? 0 : turnsOf(fn, counter, 256);
  if (known > 0) return known;
  return (
    (latch.isChanceTold && !seemsShort(loop)
      ? Math.min(Math.floor(1 / (1 - Math.max(latch.chance, 1 - latch.chance) + 1e-9)), USUAL_TURNS)
      : USUAL_TURNS) + 0.5
  );
}
