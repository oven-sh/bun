"use dough";
import { leastProduct, leastSum, mostProduct, mostSum } from "./exprs.ts";
import { B, Ins, Op } from "./ir.ts";
import { Type } from "./types.ts";

const FAR = 2 ** 49;
const STEPS = 5;
/** How many edges a search looks at: of one datum, the latest, and in all. What it does not find keeps its check. */
const LATEST = 48;
const LOOKS = 400;

class Edge implements Value {
  constructor(
    readonly to: Datum,
    readonly c: number,
  ) {}
}

/** Something that the program has computed. It never changes, so what is known of it holds for good. */
export class Datum {
  /** `this - to <= c`, and `to - this <= c`. */
  readonly up: Edge[] = [];
  readonly down: Edge[] = [];
  /** What has made it, and of what. */
  def: Ins | null = null;
  a: Term | null = null;
  b: Term | null = null;
  /** What cannot change in what it refers to. */
  parts: Gc<Map<int, Term>> | null = null;
  /** Of a tail: the key of the field of `a` that says how long it is. */
  lengthIn = -1;
  /** It is no less, unless it comes from a cell that has been cleared. */
  usual: number = -Infinity;
  /** By the caller. */
  isGiven = false;
  name = 0;
  namedIn = -1;
  saved = -1;
  seen = -1;
  far: number = 0;
  constructor(
    public type: Type,
    public lo: number,
    public hi: number,
  ) {}

  isSum(): boolean {
    return this.b !== null && this.def!.op === Op.Bin && this.def!.sub === B.Add;
  }

  isBelow(other: Datum, c: number): boolean {
    for (let i = this.up.length - 1; i >= 0 && i >= this.up.length - LATEST; i--) if (this.up[i].to === other && this.up[i].c <= c) return true;
    return false;
  }
}

export class Term {
  constructor(
    readonly d: Datum,
    readonly off: number,
  ) {}
}

class Saved {
  private readonly lo: number;
  private readonly hi: number;
  private readonly type: Type;
  private readonly up: int;
  private readonly down: int;
  constructor(private readonly d: Datum) {
    this.lo = d.lo;
    this.hi = d.hi;
    this.type = d.type;
    this.up = d.up.length;
    this.down = d.down.length;
  }

  restore(): void {
    this.d.lo = this.lo;
    this.d.hi = this.hi;
    this.d.type = this.type;
    this.d.up.length = this.up;
    this.d.down.length = this.down;
  }
}

/** Bounds of integers and of their differences. */
export class Terms {
  /** What has been learned cannot all be true. */
  isAbsurd = false;
  private readonly trail: Saved[] = [];
  private epoch = 0;
  private supposes = false;
  private search = 0;
  private readonly found: Datum[] = [];

  /** What is learned from here on is taken back by `retract`. */
  suppose(): void {
    this.epoch++;
    this.supposes = true;
    this.trail.length = 0;
  }

  retract(): void {
    for (const s of this.trail) s.restore();
    this.isAbsurd = this.supposes = false;
  }

  save(d: Datum): void {
    if (!this.supposes || d.saved === this.epoch) return;
    d.saved = this.epoch;
    this.trail.push(new Saved(d));
  }

  /** `found` gets what is a few edges away from `from`, and `far` says how far. */
  private spread(from: Datum, isUp: boolean): void {
    const search = ++this.search;
    this.found.length = 0;
    this.found.push(from);
    from.seen = search;
    from.far = 0;
    for (let step = 0, start = 0, left = LOOKS; step < STEPS && start < this.found.length; step++) {
      const end = this.found.length;
      for (; start < end; start++) {
        const d = this.found[start];
        const edges = isUp ? d.up : d.down;
        for (let i = edges.length - 1; i >= 0 && i >= edges.length - LATEST && left-- > 0; i--) {
          const to = edges[i].to;
          if (to.seen === search && to.far <= d.far + edges[i].c) continue;
          to.seen = search;
          to.far = d.far + edges[i].c;
          this.found.push(to);
        }
      }
    }
  }

  hi(x: Term): number {
    let hi = x.d.hi;
    if (x.d.up.length > 0) this.spread(x.d, true);
    if (x.d.up.length > 0) for (const d of this.found) hi = Math.min(hi, mostSum(d.hi, d.far));
    return mostSum(hi, x.off);
  }

  lo(x: Term): number {
    let lo = x.d.lo;
    if (x.d.down.length > 0) this.spread(x.d, false);
    if (x.d.down.length > 0) for (const d of this.found) lo = Math.max(lo, leastSum(d.lo, -d.far));
    return leastSum(lo, x.off);
  }

  /** `x - y` is at most this. */
  gap(x: Term, y: Term): number {
    if (x.d === y.d) return x.off - y.off;
    const lo = this.lo(y);
    return this.nearer(x, y, mostSum(this.hi(x), -lo));
  }

  /** Right after `hi(x)`. */
  private nearer(x: Term, y: Term, apart: number): number {
    return x.d.up.length > 0 && y.d.seen === this.search ? Math.min(apart, y.d.far + x.off - y.off) : apart;
  }

  isBetween(a: Term, x: Term, b: Term): boolean {
    return this.gap(a, x) <= 0 && this.gap(x, b) <= 0;
  }

  isSame(a: Term, b: Term): boolean {
    return this.isBetween(a, b, a);
  }

  bound(x: Term, lo: number, hi: number): void {
    this.save(x.d);
    x.d.lo = Math.max(x.d.lo, leastSum(lo, -x.off));
    x.d.hi = Math.min(x.d.hi, mostSum(hi, -x.off));
    if (x.d.lo > x.d.hi) this.isAbsurd = true;
    if (x.d.lo > 0 && x.d.lo <= FAR && this.divisorOf(x.d) > 0) this.bound(x.d.a!, x.d.lo * this.divisorOf(x.d), Infinity);
  }

  /** 0 if it is no quotient of something that is not negative by a small constant. */
  private divisorOf(q: Datum): number {
    if (q.def?.sub !== B.IDiv || q.b === null || q.b.d.lo !== q.b.d.hi || q.a!.d.lo + q.a!.off < 0) return 0;
    const k = q.b.d.lo + q.b.off;
    return k > 0 && k <= 8 ? k : 0;
  }

  /** `x - y <= c` */
  learn(x: Term, y: Term, c: number): void {
    const lo = this.lo(x);
    const hi = this.hi(y);
    if ((x.d === y.d ? y.off - x.off : this.nearer(y, x, mostSum(hi, -lo))) < -c) this.isAbsurd = true;
    this.link(x, y, c, lo, hi);
  }

  /** The same, without a look around. */
  grant(x: Term, y: Term, c: number): void {
    this.link(x, y, c, leastSum(x.d.lo, x.off), mostSum(y.d.hi, y.off));
  }

  private link(x: Term, y: Term, c: number, lo: number, hi: number): void {
    this.bound(x, -Infinity, mostSum(hi, c));
    this.bound(y, leastSum(lo, -c), Infinity);
    const k = c - x.off + y.off;
    if (x.d === y.d || !(Math.abs(c) <= FAR) || Math.abs(k) > FAR || mostSum(x.d.hi, -y.d.lo) <= k) return;
    if (x.d.lo === x.d.hi || y.d.lo === y.d.hi || x.d.isBelow(y.d, k)) return;
    x.d.up.push(new Edge(y.d, k));
    y.d.down.push(new Edge(x.d, k));
  }

  plus(x: Term, c: number, type: Type): Term {
    if (Math.abs(c) <= FAR && Math.abs(x.off + c) <= FAR) return new Term(x.d, x.off + c);
    return new Term(new Datum(type, leastSum(this.lo(x), c), mostSum(this.hi(x), c)), 0);
  }

  private above(x: Term): Term[] {
    this.spread(x.d, true);
    return this.found.map(d => new Term(d, 0));
  }

  /** `sum` is `a + b`. If `b` is at most `n - a`, it is at most `n`. It is at most the sum of two that are no less. */
  private sumOf(sum: Term, a: Term, b: Term): void {
    this.learn(a, sum, -this.lo(b));
    this.learn(sum, a, this.hi(b));
    for (const c of this.above(b)) {
      if (c.d.def?.sub === B.Sub) this.learn(sum, c.d.a!, mostSum(this.gap(b, c), this.gap(a, c.d.b!)));
      if (!c.d.isSum() || c.d === sum.d) continue;
      this.learn(sum, c, Math.min(mostSum(this.gap(a, c.d.a!), this.gap(b, c.d.b!)), mostSum(this.gap(a, c.d.b!), this.gap(b, c.d.a!))));
    }
  }

  /** `a + b` is at most `most`. */
  leavesRoom(a: Term, b: Term, most: Term): boolean {
    const sum = new Term(new Datum(most.d.type, leastSum(this.lo(a), this.lo(b)), mostSum(this.hi(a), this.hi(b))), 0);
    this.sumOf(sum, a, b);
    this.sumOf(sum, b, a);
    if (this.gap(sum, most) <= 0) return true;
    this.spread(most.d, false);
    const sums = this.found.filter(d => d.isSum());
    return sums.some(d => this.gap(a, d.a!) <= 0 && this.gap(b, d.b!) <= 0 && this.gap(new Term(d, 0), most) <= 0);
  }

  /** The result of `ins` as mathematics has it, whether or not it fits its type. */
  arithmetic(ins: Ins, a: Term, b: Term): Term {
    const type = ins.dst!.type;
    const al = this.lo(a);
    const ah = this.hi(a);
    const bl = this.lo(b);
    const bh = this.hi(b);
    if (ins.sub <= B.Sub && bl === bh) return this.plus(a, ins.sub === B.Add ? bl : -bl, type);
    if (ins.sub === B.Add && al === ah) return this.plus(b, al, type);
    const isBitwise = (ins.sub >= B.And && ins.sub <= B.UShr) || ins.sub === B.IMul;
    const r = new Term(new Datum(type, isBitwise ? -2147483648 : -Infinity, isBitwise ? 2147483647 : Infinity), 0);
    r.d.def = ins;
    r.d.a = a;
    r.d.b = b;
    const most = Math.max(-al, ah);
    const isShift = bl >= 0 && bh <= 31;
    switch (ins.sub) {
      case B.Add:
        this.bound(r, leastSum(al, bl), mostSum(ah, bh));
        this.sumOf(r, a, b);
        this.sumOf(r, b, a);
        break;
      case B.Sub:
        this.bound(r, -this.gap(b, a), this.gap(a, b));
        this.learn(r, a, -bl);
        for (const c of this.above(a)) if (c.d.isSum()) this.learn(r, c.d.a!, mostSum(this.gap(a, c), this.gap(c.d.b!, b)));
        break;
      case B.Mul:
        this.bound(r, leastProduct(al, ah, bl, bh), mostProduct(al, ah, bl, bh));
        if (bl === bh && bl > 0) this.scaled(r, a, bl);
        break;
      case B.Mod:
        this.bound(r, Math.max(Math.min(al, 0), 1 - Math.max(-bl, bh, 1)), Math.min(Math.max(ah, 0), Math.max(-bl, bh, 1) - 1));
        if (bl > 0) this.learn(r, b, -1);
        if (al === ah && bl === bh && al >= 0 && bl > 0) this.bound(r, al % bl, al % bl);
        break;
      case B.IDiv:
      case B.FloorDiv:
        this.bound(r, bl >= 0 ? Math.min(al, 0) : -most, bl >= 0 ? Math.max(ah, 0) : most);
        if (bl > 0 && most < FAR) this.bound(r, Math.floor(Math.min(al / bl, al / bh)), Math.ceil(Math.max(ah / bl, ah / bh)));
        if (bl > 0 && al >= 0 && al < FAR) this.bound(r, Math.floor(al / bh), Infinity);
        if (bl > 0 && al >= 0) this.smaller(r, a, Math.floor(ah / bl), bl, bh);
        break;
      case B.And:
        if (al >= 0 || bl >= 0) this.bound(r, 0, Infinity);
        if (al >= 0) this.learn(r, a, 0);
        if (bl >= 0) this.learn(r, b, 0);
        else this.isMasked(r, b);
        break;
      case B.Or:
      case B.Xor:
        if (al >= 0 && bl >= 0) this.bound(r, 0, 2 ** (32 - Math.clz32(Math.max(ah, bh))) - 1);
        break;
      case B.Shl:
        if (isShift && most * 2 ** bh <= 2147483647)
          this.bound(r, Math.min(al * 2 ** bl, al * 2 ** bh), Math.max(ah * 2 ** bl, ah * 2 ** bh));
        break;
      case B.UShr:
      case B.Shr:
        if (ins.sub === B.UShr) r.d.hi = 4294967295;
        if (ins.sub === B.UShr) this.bound(r, 0, isShift ? 2 ** (32 - bl) - 1 : Infinity);
        if (ins.sub === B.UShr && a.off === 0 && a.d.def?.sub === B.And && a.d.b !== null) this.isMasked(r, a.d.b);
        if (ins.sub === B.UShr && isShift && a.off === 0 && a.d.def?.op === Op.Un && a.d.def!.sub === B.ToInt32 && a.d.a !== null) {
          if (this.lo(a.d.a) >= 0 && this.hi(a.d.a) <= 4294967295) this.smaller(r, a.d.a!, Infinity, 2 ** bl, 2 ** bh);
        }
        if (ins.sub === B.UShr ? al < 0 || ah > 4294967295 : most > 2147483648 || ah > 2147483647) break;
        if (!isShift) this.bound(r, Math.min(al, 0), Math.max(ah, -1));
        if (!isShift) break;
        this.bound(r, Math.floor(Math.min(al / 2 ** bl, al / 2 ** bh)), Math.floor(Math.max(ah / 2 ** bl, ah / 2 ** bh)));
        if (al >= 0) this.smaller(r, a, Infinity, 2 ** bl, 2 ** bh);
        break;
      case B.Min:
        this.bound(r, Math.min(al, bl), Infinity);
        this.learn(r, a, 0);
        this.learn(r, b, 0);
        break;
      case B.Max:
        this.bound(r, -Infinity, Math.max(ah, bh));
        for (const c of this.above(a)) if (this.gap(a, c) <= 0 && this.gap(b, c) <= 0) this.learn(r, c, 0);
        this.learn(a, r, 0);
        this.learn(b, r, 0);
        break;
      default:
    }
    return r;
  }

  /** `r` is `a * k`. If `a` is at most `n / k + c`, it is at most `n + c * k`. */
  private scaled(r: Term, a: Term, k: number): void {
    for (const q of this.above(a)) {
      const more = this.divisorOf(q.d) === k ? this.gap(a, q) * k : Infinity;
      if (Math.abs(more) <= FAR) this.learn(r, q.d.a!, more);
    }
  }

  /** `r` has no bits but the lowest of what `mask` was made of. */
  private isMasked(r: Term, mask: Term): void {
    if (mask.off === 0 && mask.d.def?.sub === B.ToInt32 && mask.d.a !== null && this.lo(mask.d.a) >= 0) this.learn(r, mask.d.a!, 0);
  }

  /** `r` is `a`, which is not negative, divided by something from `least` to `most`. Half of `x + y` lies between them. */
  private smaller(r: Term, a: Term, hi: number, least: number, most: number): void {
    this.bound(r, 0, hi);
    this.learn(r, a, least >= 2 && this.lo(a) >= 1 ? -1 : 0);
    if (least !== 2 || most !== 2 || a.off !== 0 || !a.d.isSum()) return;
    const gap = this.gap(a.d.a!, a.d.b!);
    if (gap > 0) return;
    this.learn(a.d.a!, r, 0);
    this.learn(r, a.d.b!, gap < 0 ? -1 : 0);
  }

  /** The comparison `op` of `a` and `b` has come out as `holds`. */
  compared(op: B, a: Term, b: Term, holds: boolean): void {
    if (op === B.Gt || op === B.Ge) return this.compared(op === B.Gt ? B.Lt : B.Le, b, a, holds);
    if (op === B.Lt || op === B.Le) return holds ? this.learn(a, b, op === B.Lt ? -1 : 0) : this.learn(b, a, op === B.Lt ? 0 : -1);
    if (op === B.Inside && holds) this.bound(a, 0, Infinity);
    if (op === B.Inside) return holds || this.lo(a) >= 0 ? this.compared(B.Lt, a, b, holds) : undefined;
    const up = this.gap(a, b);
    const down = this.gap(b, a);
    if (holds === (op === B.Eq)) {
      this.learn(a, b, 0);
      this.learn(b, a, 0);
    } else {
      if (up === 0) this.learn(a, b, -1);
      if (down === 0) this.learn(b, a, -1);
    }
  }
}
