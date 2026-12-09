// What a block does to neighbors in memory, one after the other, is done to all at once.
import { i64, int, u64, wrapI64, wrapU64 } from "dough";
import { Aliases, findEscapes, rootOf } from "./alias.ts";
import { eachRun, rollUp } from "./alike.ts";
import { Block, Cc, drop, eachOperand, fits32, Fl, Fn, Ins, insertBefore, Op, sizeOf, Ty, unsignedOf, valueOf } from "./ir.ts";
import { isPlain, joinLoads, lastOf, MOST_STEPS, wholeOf } from "./joins.ts";
import { knownOf, lowBits, signed } from "./known.ts";
import { Lanes } from "./lanes.ts";
import { Code } from "./machine.ts";
import { sweep } from "./order.ts";
import { Feature, World } from "./world.ts";

const enum Kind {
  Constant,
  Same,
  Loaded,
  Computed,
  Collected,
}

class Pack {
  readonly operands: Pack[] = [];
  vector: Ins | null = null;

  constructor(
    readonly kind: Kind,
    readonly members: Ins[],
  ) {}
}

const placeOf = (a: Ins, offset: i64): number => a.id * 65536 + int(offset & 65535n);
const isConstant = (v: Ins): boolean => v.isConst || v.op === Op.FConst;
const commutes = (i: Ins): boolean =>
  i.op === Op.Add || i.op === Op.Mul || (i.op >= Op.And && i.op <= Op.Xor) || (i.op === Op.Cmp && i.x <= Cc.Ne);

class Packer extends Lanes {
  private bits = 0;
  private cursor: Ins;
  private readonly packs = new Map<Ins, Pack>();
  /** By the first member. */
  private readonly made = new Map<Ins, Pack>();
  /** By member: how often other members use it. */
  private readonly taken = new Map<Ins, int>();
  private seeds: Ins[] = [];
  private saved = 0;
  private did = false;

  constructor(
    fn: Fn,
    private readonly aliases: Aliases,
    private readonly block: Block,
  ) {
    super(fn);
    this.cursor = block.end;
  }

  put(i: Ins): Ins {
    i.mark = this.cursor.mark;
    return insertBefore(this.cursor, i);
  }

  /** Each of them can wait for the last. */
  private canWait(all: Ins[]): boolean {
    const last = lastOf(all);
    return all.every(it => {
      let steps = 0;
      for (let k = it; k !== last;) {
        k = k.next!;
        let isUsed = ++steps > MOST_STEPS;
        if (!this.packs.has(k) && !this.seeds.includes(k)) eachOperand(k, v => void (isUsed ||= v === it));
        if (isUsed) return false;
        // Those that are being joined wait for what they store.
        if (it.isPure || all.includes(k) || this.seeds.includes(k)) continue;
        if (k.writes && this.aliases.mayChange(k, it.a, it.imm, sizeOf(it.x), it.y)) return false;
        if (it.op === Op.Store && (k.fl & (Fl.Reads | Fl.Volatile)) !== 0 && this.aliases.maySee(k, it.a, it.imm, sizeOf(it.x), it.y))
          return false;
      }
      return true;
    });
  }

  private hasLanes(i: Ins): boolean {
    const isWhole = sizeOf(i.ty) * 8 === this.bits;
    if (!i.isInt)
      return isWhole && (i.op <= Op.Div || i.op === Op.Neg || i.op === Op.FAbs || i.op === Op.Sqrt || i.op === Op.FMin || i.op === Op.FMax);
    if (i.op === Op.Add || i.op === Op.Sub || (i.op >= Op.And && i.op <= Op.Xor) || i.op === Op.Not) return true;
    if (i.op === Op.Mul) return this.bits === 16 || this.bits === 32;
    if (i.op === Op.Trunc) return true;
    return i.b.isConst && (i.op === Op.Shl || (isWhole && (i.op === Op.Shr || (i.op === Op.Sar && this.bits < 64))));
  }

  private kindOf(all: Ins[], depth: int): Kind {
    const first = all[0];
    if (all.every(isConstant)) return Kind.Constant;
    if (all.every(v => v === first)) return Kind.Same;
    if (
      depth === 0 ||
      !all.every(
        (v, k) =>
          v.op === first.op && v.ty === first.ty && v.block === this.block && all.indexOf(v) === k && !this.packs.has(v) && v.to === v,
      )
    )
      return Kind.Collected;
    if (first.op === Op.Load) {
      const size = this.bits >> 3;
      return all.every((v, k) => isPlain(v) && sizeOf(v.x) === size && v.a === first.a && v.imm === first.imm + i64(k * size)) &&
        this.canWait(all)
        ? Kind.Loaded
        : Kind.Collected;
    }
    const isShift = first.op >= Op.Shl && first.op <= Op.Sar;
    return first.isPure && this.hasLanes(first) && (!isShift || all.every(v => v.b === first.b)) && this.canWait(all)
      ? Kind.Computed
      : Kind.Collected;
  }

  private likeness(x: Ins, y: Ins): int {
    if (x === y) return 3;
    if (x.op === Op.Load && y.op === Op.Load) return x.a === y.a ? 4 : 1;
    return x.op === y.op ? 2 : 0;
  }

  private packOperands(it: Pack, depth: int): void {
    const first = it.members[0];
    const swaps = it.members.map(
      v =>
        commutes(v) &&
        this.likeness(first.a, v.b) + this.likeness(first.b, v.a) > this.likeness(first.a, v.a) + this.likeness(first.b, v.b),
    );
    const [one, other] = [it.members.map((v, k) => (swaps[k] ? v.b : v.a)), it.members.map((v, k) => (swaps[k] ? v.a : v.b))];
    if (first.n === 1 || (first.op >= Op.Shl && first.op <= Op.Sar)) return void it.operands.push(this.pack(one, depth - 1));
    // The other may be what keeps it from waiting.
    const early = this.kindOf(one, depth - 1) === Kind.Collected ? this.pack(other, depth - 1) : null;
    it.operands.push(this.pack(one, depth - 1));
    it.operands.push(early ?? this.pack(other, depth - 1));
  }

  private pack(all: Ins[], depth: int): Pack {
    const known = this.made.get(all[0]) ?? this.packs.get(all[0]);
    const isKnown = known?.members.length === all.length && all.every((v, k) => v === known!.members[k]);
    const it: Pack = isKnown ? known! : new Pack(this.kindOf(all, depth), all.slice());
    if (it.kind === Kind.Loaded || it.kind === Kind.Computed) for (const v of all) this.taken.set(v, (this.taken.get(v) ?? 0) + 1);
    if (isKnown) return it;
    if (it.kind === Kind.Collected) this.price += all[0].isInt ? all.length + 1 : all.length - 0.5;
    else if (it.kind === Kind.Constant || it.kind === Kind.Same)
      this.price += it.kind === Kind.Same && all[0].isInt && !this.isFromOutside(all[0]) ? 2 : 1;
    else {
      this.price++;
      this.saved += all[0].op === Op.Trunc ? 1 : all.length;
      for (const v of all) this.packs.set(v, it);
      if (it.kind === Kind.Computed) this.packOperands(it, depth);
    }
    return it;
  }

  private isFromOutside(v: Ins): boolean {
    return v.block.depth < this.block.depth;
  }

  private isWorth(): boolean {
    const isLate = (v: Ins, user: Pack): boolean =>
      this.packs.has(v) && lastOf(this.packs.get(v)!.members).mark >= lastOf(user.members).mark;
    for (const [v, pack] of this.packs) {
      if (pack.operands.some(it => it.members.some(member => isLate(member, pack)))) return false;
      if (v.uses <= this.taken.get(v)!) continue;
      // Nothing is loaded twice.
      if (sizeOf(v.ty) * 8 !== this.bits) return false;
      this.price += v.op === Op.Load && v.isInt ? 2 : v.isInt || pack.members[0] !== v ? 1 : 0;
    }
    return this.price < this.saved;
  }

  private constant(all: Ins[], from: int, until: int): i64 {
    let bits: i64 = 0n;
    for (let k = from; k < until; k++)
      bits |= wrapI64((all[k].imm & (this.bits === 64 ? -1n : (i64(1) << i64(this.bits)) - 1n)) << i64((k - from) * this.bits));
    return bits;
  }

  private collect(all: Ins[]): Ins {
    const inLane = (v: Ins): Ins => this.as(Ty.V128, v.isInt ? this.as(v.ty + 2, v) : v);
    const weave = (bits: int, from: int, count: int): Ins => {
      if (count === 1) return inLane(all[from]);
      const half = count >> 1;
      const width = bits * half;
      return this.two(
        Code.Sse | Code.X0f | Code.P66 | (width === 64 ? 0x6c : width === 32 ? 0x62 : width === 16 ? 0x61 : 0x60),
        weave(bits, from, half),
        weave(bits, from + half, half),
      );
    };
    return weave(this.bits, 0, all.length);
  }

  /** `at`: what needs it. */
  private vectorOf(it: Pack, at: Ins): Ins {
    const known = it.vector;
    if (known !== null) return known;
    const all = it.members;
    const first = all[0];
    const here = it.kind === Kind.Loaded || it.kind === Kind.Computed ? lastOf(all) : at;
    const operands = it.operands.map(o => this.vectorOf(o, here));
    this.cursor = here;
    let v: Ins;
    if (it.kind === Kind.Constant)
      return this.fn.vector(this.constant(all, 0, all.length >> 1), this.constant(all, all.length >> 1, all.length));
    if (it.kind === Kind.Same) return this.spread(this.bits, first);
    if (it.kind === Kind.Collected) return this.collect(all);
    if (it.kind === Kind.Loaded) v = this.put(this.fn.load(Ty.V128, first.a, first.imm, 0));
    else if (!first.isInt) v = this.numbers(first.op, first.ty, operands[0], operands[operands.length - 1]);
    else if (first.op === Op.Trunc) v = operands[0];
    else if (first.op === Op.Not) v = this.not(operands[0]);
    else if (first.op === Op.Mul) v = this.product(this.bits, operands[0], operands[1], -1);
    else if (first.op >= Op.Shl && first.op <= Op.Sar) v = this.shift(first.op, this.bits, operands[0], int(first.b.imm & 63n));
    else v = this.integers(first.op, this.bits, operands[0], operands[1]);
    it.vector = v;
    this.made.set(first, it);
    all.forEach((member, k) => void (member.uses > this.taken.get(member)! && (member.to = this.lane(member.ty, v, k))));
    return v;
  }

  private begin(bits: int, seeds: Ins[]): void {
    this.bits = bits;
    this.seeds = seeds.slice();
    this.packs.clear();
    this.taken.clear();
    this.price = this.saved = 0;
  }

  /** Probably just now, and part by part. */
  private isFilledElsewhere(load: Ins): boolean {
    const root = rootOf(load.a);
    return root.op === Op.Slot && this.fn.slots[root.x].escapes;
  }

  /** In one register for integers. */
  private join(stores: Ins[]): boolean {
    const [values, size] = [stores.map(it => it.b), Math.imul(stores.length, this.bits) >> 3];
    const kind = this.kindOf(values, 1);
    let whole: Ins;
    if (kind === Kind.Constant) {
      whole = this.fn.const(size === 8 ? Ty.I64 : Ty.I32, this.constant(values, 0, values.length));
      if (!fits32(whole.imm) && stores.length === 2 && !this.isFromOutside(whole)) return false;
    } else if (kind === Kind.Loaded && values.every(v => v.uses === 1) && !this.isFilledElsewhere(values[0])) {
      this.cursor = lastOf(values);
      whole = this.put(this.fn.load(unsignedOf(size), values[0].a, values[0].imm, 0));
    } else {
      this.cursor = lastOf(stores);
      const all = wholeOf(this.fn, values, this.bits, i => this.put(i));
      if (all === null) return false;
      whole = all;
    }
    this.cursor = lastOf(stores);
    this.put(this.fn.store(unsignedOf(size), stores[0].a, stores[0].imm, whole, 0));
    return true;
  }

  private tryStores(stores: Ins[]): boolean {
    this.begin(sizeOf(stores[0].x) * 8, stores);
    if (!this.canWait(stores)) return false;
    if (stores.length * this.bits < 128) return this.join(stores);
    const root = this.pack(
      stores.map(it => it.b),
      8,
    );
    this.price += root.kind === Kind.Constant && root.members.every(v => v.imm === 0n) ? 0.5 : 1;
    this.saved += stores.length;
    if (!this.isWorth()) return false;
    const last = lastOf(stores);
    const v = this.vectorOf(root, last);
    this.cursor = last;
    this.put(this.fn.store(Ty.V128, stores[0].a, stores[0].imm, v, 0));
    return true;
  }

  private packStores(all: Ins[]): void {
    for (let k = 0; k + 1 < all.length; k++) {
      let count = 1 << (31 - Math.clz32(Math.min(all.length - k, (16 / sizeOf(all[0].x)) | 0)));
      while (count > 1 && !this.tryStores(all.slice(k, k + count))) count >>= 1;
      if (count === 1) continue;
      for (const it of all.slice(k, k + count)) drop(it);
      k += count - 1;
      this.did = true;
    }
  }

  /** Numbers of whatever sizes that fill a word between them */
  private fillWords(): void {
    const words = new Map<number, Ins[]>();
    for (let i = this.block.first; i !== null; i = i.next) {
      if (i.op !== Op.Store || !i.b.isConst || !i.b.isInt || !isPlain(i) || sizeOf(i.x) === 8 || i.imm < 0n || i.imm > 0xffffn) continue;
      const key = i.a.id * 0x2000 + int(i.imm >> 3n);
      if (!words.has(key)) words.set(key, []);
      words.get(key)!.push(i);
    }
    for (const all of words.values()) {
      let [number, filled, size]: [u64, int, int] = [0n, 0, 0];
      for (const it of all) {
        const at = int(it.imm & 7n);
        number |= wrapU64((wrapU64(it.b.imm) & lowBits(sizeOf(it.x) * 8)) << u64(at * 8));
        filled |= ((1 << sizeOf(it.x)) - 1) << at;
        size += sizeOf(it.x);
      }
      const whole = this.fn.const(Ty.I64, wrapI64(number));
      if (filled !== 255 || size !== 8 || (!fits32(whole.imm) && all.length === 2 && !this.fn.isStencil)) continue;
      this.begin(64, all);
      if (!this.canWait(all)) continue;
      this.cursor = lastOf(all);
      this.put(this.fn.store(unsignedOf(8), all[0].a, all[0].imm & -8n, whole, 0));
      all.forEach(drop);
      this.did = true;
    }
  }

  /** A number and what is stored over parts of it go in one piece. Who loads what has just been stored in several has to wait. */
  private overlay(under: Ins): void {
    const [fn, size, all] = [this.fn, sizeOf(under.x), [under]];
    let [number, varies]: [u64, Ins | null] = [wrapU64(under.b.imm), null];
    for (let k = under.next, steps = 0; k !== null && steps < MOST_STEPS; k = k.next, steps++) {
      if (k.op !== Op.Store || k.a !== under.a || k.imm < under.imm || k.imm + i64(sizeOf(k.x)) > under.imm + i64(size)) continue;
      const overlaps = varies !== null && k.imm < varies.imm + i64(sizeOf(varies.x)) && varies.imm < k.imm + i64(sizeOf(k.x));
      if (overlaps || (varies !== null && !k.b.isConst)) return;
      if (!isPlain(k) || !k.b.isInt || (!k.b.isConst && rootOf(k.a).op !== Op.Slot)) break;
      const [by, mask] = [u64(k.imm - under.imm) * 8n, lowBits(sizeOf(k.x) * 8)];
      number = (number & wrapU64(~(mask << by))) | (k.b.isConst ? wrapU64((wrapU64(k.b.imm) & mask) << by) : 0n);
      if (!k.b.isConst) varies = k;
      all.push(k);
    }
    this.begin(size * 8, all);
    if (all.length === 1 || !this.canWait(all)) return;
    this.cursor = lastOf(all);
    const ty = valueOf(under.x);
    let whole = fn.const(ty, signed(ty, number));
    if (varies !== null) {
      const bits = sizeOf(varies.x) * 8;
      let part = varies.b;
      if (part.ty === Ty.I64 && bits < 64) part = this.put(fn.make1(Op.Trunc, Ty.I32, part));
      if (knownOf(part, this.block).highU > lowBits(bits)) part = this.put(fn.make2(Op.And, Ty.I32, part, fn.int(int(lowBits(bits)))));
      if (part.ty !== ty) part = this.put(fn.make1(Op.Zext, ty, part));
      if (varies.imm > under.imm) part = this.put(fn.make2(Op.Shl, ty, part, fn.int(int(varies.imm - under.imm) * 8)));
      whole = whole.imm === 0n ? part : this.put(fn.make2(Op.Or, ty, part, whole));
    }
    this.put(fn.store(under.x, under.a, under.imm, whole, 0));
    for (const it of all) drop(it);
    this.did = true;
  }

  /** A value and the zeros that are stored behind it go in one piece. */
  private fillUp(first: Ins, zeros: Map<number, Ins>): void {
    const [fn, all, bits] = [this.fn, [first], sizeOf(first.x) * 8];
    let size = sizeOf(first.x);
    for (;;) {
      const next = zeros.get(placeOf(first.a, first.imm + i64(size)));
      if (next?.op !== Op.Store || next.a !== first.a || next.imm !== first.imm + i64(size) || size + sizeOf(next.x) > 8) break;
      size += sizeOf(next.x);
      all.push(next);
    }
    while ((size & (size - 1)) !== 0) size -= sizeOf(all.pop()!.x);
    const isClean = knownOf(first.b, this.block).highU <= lowBits(bits);
    this.begin(size * 8, all);
    if (all.length < (isClean || bits === 32 ? 2 : 3) || !this.canWait(all)) return;
    this.cursor = lastOf(all);
    let whole = first.b;
    if (whole.ty === Ty.I64 && (size < 8 || !isClean)) whole = this.put(fn.make1(Op.Trunc, Ty.I32, whole));
    if (!isClean && bits < 32) whole = this.put(fn.make2(Op.And, Ty.I32, whole, fn.int(int(lowBits(bits)))));
    if (whole.ty === Ty.I32 && size === 8) whole = this.put(fn.make1(Op.Zext, Ty.I64, whole));
    this.put(fn.store(unsignedOf(size), first.a, first.imm, whole, 0));
    for (const it of all) drop(it);
    this.did = true;
  }

  private leavesOf(v: Ins, op: Op, all: Ins[]): void {
    if (v.op !== op || v.block !== this.block || (v.uses > 1 && all.length > 0)) return void all.push(v);
    all.push(v);
    const at = all.length - 1;
    this.leavesOf(v.a, op, all);
    this.leavesOf(v.b, op, all);
    all.splice(at, 1);
  }

  /** Whether any of the neighbors is the same as, or differs from, what it is compared with. */
  private trySearch(root: Ins): void {
    const tests: Ins[] = [];
    this.leavesOf(root, root.op, tests);
    const loadIn = (c: Ins): Ins => (c.a.op === Op.Load ? c.a : c.b);
    const cc = tests[0].x;
    if (
      tests.length < 4 ||
      !tests.every(
        c =>
          c.op === Op.Cmp && c.x === cc && cc <= Cc.Ne && c.uses === 1 && c.a.isInt && loadIn(c).op === Op.Load && c.block === this.block,
      )
    )
      return;
    tests.sort((x, y) => (loadIn(x).imm < loadIn(y).imm ? -1 : 1));
    const mt = loadIn(tests[0]).x;
    const lanes = 16 >> (31 - Math.clz32(sizeOf(mt)));
    const fits = (v: Ins): boolean => mt >= Ty.I32 || ((mt & 1) === 1 && knownOf(v, this.block).highU < (mt === Ty.U8 ? 256n : 65536n));
    if (tests.length % lanes !== 0 || !tests.every(c => fits(c.a) && fits(c.b))) return;
    this.begin(sizeOf(mt) * 8, tests);
    const sides: Pack[] = [];
    for (let k = 0; k < tests.length; k += lanes) {
      const some = tests.slice(k, k + lanes);
      sides.push(
        this.pack(some.map(loadIn), 1),
        this.pack(
          some.map(c => (loadIn(c) === c.a ? c.b : c.a)),
          4,
        ),
      );
    }
    this.saved += tests.length * 2;
    this.price += sides.length + 2;
    if (!this.isWorth()) return;
    // Either one that is the same decides, or all have to be.
    const isAny = (root.op === Op.Or) === (cc === Cc.Eq);
    let mask: Ins | null = null;
    for (let k = 0; k < sides.length; k += 2) {
      const [a, b] = [this.vectorOf(sides[k], root), this.vectorOf(sides[k + 1], root)];
      this.cursor = root;
      const same = this.compare(Cc.Eq, this.bits, a, b);
      mask = mask === null ? same : this.logic(isAny ? Op.Or : Op.And, mask, same);
    }
    root.to = this.put(this.fn.compare(root.op === Op.Or ? Cc.Ne : Cc.Eq, this.signs(mask!), this.fn.int(isAny ? 0 : 0xffff)));
    this.did = true;
  }

  run(): boolean {
    let last = this.block.end;
    for (let i = last.prev; i !== null; i = i.prev) {
      let isInner = false;
      eachOperand(last, v => void (isInner ||= v === i && last.op === v.op));
      if ((i.op === Op.Or || i.op === Op.And) && i.ty === Ty.I32 && !isInner) this.trySearch(i);
      last = i;
    }
    const numbers: Ins[] = [];
    for (let i = this.block.first; i !== null; i = i.next)
      if (i.op === Op.Store && i.b.isConst && i.x > Ty.U8 && isPlain(i)) numbers.push(i);
    for (const it of numbers) if (it.op === Op.Store) this.overlay(it);
    this.fillWords();
    const [zeros, values]: [Map<number, Ins>, Ins[]] = [new Map<number, Ins>(), []];
    for (let i = this.block.first; i !== null; i = i.next) {
      if (i.op !== Op.Store || !isPlain(i) || !i.b.isInt || i.x >= Ty.I64) continue;
      if (i.b.is(0n)) zeros.set(placeOf(i.a, i.imm), i);
      else if (!i.b.isConst) values.push(i);
    }
    for (const it of values) if (zeros.size > 0 && !this.fn.isStencil) this.fillUp(it, zeros);
    eachRun(this.block, run => this.packStores(run));
    return this.did;
  }
}

/** Returns whether there may be stores that are only for loads which can do without. */
export function packNeighbors(world: World, fn: Fn): boolean {
  findEscapes(world, fn);
  const aliases = new Aliases(world, fn);
  const inEachBlock = (step: (b: Block) => boolean): boolean => {
    let did = false;
    for (const b of fn.blocks) {
      if (b.first === b.last) continue;
      let count = 0;
      for (let i = b.first; i !== null; i = i.next) i.mark = ++count;
      if (step(b)) did = true;
      for (let i = b.first; i !== null; i = i.next) i.mark = 0;
    }
    if (did) sweep(fn);
    return did;
  };
  if (!fn.isStencil) joinLoads(fn, aliases);
  if ((fn.features & Feature.Sse4) === 0) return false;
  const uses: Gc<Uint8Array> = new Uint8Array(fn.isSmall || fn.isStencil ? 0 : fn.renumber());
  for (const b of uses.length === 0 ? [] : fn.blocks) for (let i = b.first; i !== null; i = i.next) uses[i.id] = Math.min(i.uses, 255);
  const did = uses.length > 0 && inEachBlock(b => !b.isCold && rollUp(fn, aliases, b, uses));
  inEachBlock(b => new Packer(fn, aliases, b).run());
  return did && fn.slots.length > 0;
}
