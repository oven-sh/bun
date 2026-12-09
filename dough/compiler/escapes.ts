"use dough";
import { Diag, Fn, Ins, Op, PK, Place, VK, Var } from "./ir.ts";
import { Program } from "./program.ts";
import { Reach } from "./reach.ts";
import { TK } from "./types.ts";

// A set says where views lead: bit 0 to a variable of the function, bit `2 * i + 1` where argument `i` does, bit `2 * i + 2` where the views do that lie there.
const HERE = 1;
const ODD = 0x2aaaaaaa;
const LAST = 14;

class Summary {
  result: i32 = 0;
  /** By bit: what is stored there. */
  readonly stored = new Int32Array(31);
}

/** No view of a variable outlives the call that the variable belongs to. All other memory keeps its type for ever. */
export class Escapes {
  private readonly summaries = new Map<Fn, Summary>();
  private leads = new Int32Array(0);
  /** What the variables hold that have been lent. */
  private lent: i32 = 0;
  private mine = new Summary();
  private isMore = false;
  private isTold = false;
  private readonly wrong: Ins[] = [];

  constructor(
    private readonly p: Program,
    private readonly reach: Reach,
  ) {}

  private of(v: Var | null): i32 {
    return v === null || v.kind >= VK.Global ? 0 : this.leads[v.id];
  }

  private add(v: Var, set: i32): void {
    if ((set & ~this.leads[v.id]) === 0 || !this.p.types.holdsView(v.type)) return;
    this.leads[v.id] |= set;
    this.isMore = true;
  }

  private inner(set: i32): i32 {
    return ((set & ODD) << 1) | (set & ~ODD & ~HERE) | ((set & HERE) !== 0 ? this.lent : 0);
  }

  private lend(set: i32): void {
    this.isMore ||= (set & ~this.lent) !== 0;
    this.lent |= set;
  }

  private storeAt(ins: Ins, target: i32, set: i32): void {
    if ((target & HERE) !== 0) this.lend(set);
    if ((target & ~HERE) !== 0 && (set & HERE) !== 0) this.wrong.push(ins);
    for (let bit = 1; bit < 31; bit++) {
      if (((target >> bit) & 1) === 0 || (set & ~this.mine.stored[bit]) === 0) continue;
      this.mine.stored[bit] |= set;
      this.isTold = true;
    }
  }

  private isIndirect(place: Place): boolean {
    return place.deref || (place.base.type.kind === TK.Slice && place.projs.length > 0);
  }

  private address(place: Place): i32 {
    if (place.projs.some((s, i) => s.kind !== PK.Field && s.from.room === 0 && s.from.kind !== TK.Slice)) return 0;
    if (place.projs.some((s, i) => i > 0 && s.from.kind === TK.Slice)) return this.content(place);
    return this.isIndirect(place) ? this.of(place.base) : place.base.kind === VK.Global ? 0 : HERE;
  }

  private content(place: Place): i32 {
    return this.isIndirect(place) ? this.inner(this.of(place.base)) : this.of(place.base);
  }

  /** What the callee calls `set`. */
  private translated(ins: Ins, set: i32): i32 {
    let mine: i32 = 0;
    for (let i = 0; i < ins.args.length; i++) {
      const bits = set >> (2 * Math.min(i, LAST) + 1);
      mine |= ((bits & 1) !== 0 ? this.of(ins.args[i]) : 0) | ((bits & 2) !== 0 ? this.inner(this.of(ins.args[i])) : 0);
    }
    return mine;
  }

  private call(ins: Ins): void {
    if (ins.args.every(a => this.of(a) === 0)) return;
    for (const t of this.reach.targets(ins)) {
      const s = this.summaries.get(t);
      if (ins.dst !== null) this.add(ins.dst, this.translated(ins, s?.result ?? -1));
      if (s === undefined) continue;
      for (let bit = 1; bit < 31; bit++)
        if (s.stored[bit] !== 0) this.storeAt(ins, this.translated(ins, 1 << bit), this.translated(ins, s.stored[bit]));
    }
  }

  private primitive(ins: Ins): void {
    let given: i32 = 0;
    for (const a of ins.args) given |= a.type.kind === TK.Ref && a.type !== ins.ty ? this.inner(this.of(a)) : this.of(a);
    if (ins.name === "frame" && given !== 0) this.wrong.push(ins);
    if (ins.dst !== null) this.add(ins.dst, given);
    if (ins.ty !== null && this.p.types.holdsView(ins.ty) && ins.cases.some(c => c !== 0)) this.wrong.push(ins);
  }

  private step(fn: Fn, ins: Ins): void {
    const place = ins.place;
    if (ins.op === Op.Mov || ins.op === Op.Conv) {
      if (ins.dst!.type.has(TK.Box) && this.of(ins.a) !== 0) this.wrong.push(ins);
      this.add(ins.dst!, this.of(ins.a));
    } else if (ins.op === Op.Load || ins.op === Op.MoveOut) {
      this.add(ins.dst!, this.content(place!));
    } else if (ins.op === Op.Borrow || ins.op === Op.Addr) {
      const isCopy =
        ins.op === Op.Borrow && (this.p.types.isCopy(place!.type) || (ins.dst!.type.kind === TK.Slice && place!.type.room === 0 && place!.base.nearby < 0));
      this.add(
        ins.dst!,
        isCopy ? this.content(place!) : this.address(place!) | (this.isIndirect(place!) ? 0 : HERE * +this.p.types.holdsView(place!.type)),
      );
      if (this.isIndirect(place!) || place!.base.kind === VK.Global) return;
      this.lend(this.of(place!.base));
      this.add(place!.base, this.lent);
    } else if ((ins.op === Op.Store || ins.op === Op.MoveIn) && this.p.types.holdsView(place!.type)) {
      const isInHeap = (place!.deref && place!.base.type.kind !== TK.Ref) || place!.projs.some(s => s.kind !== PK.Field);
      if (place!.base.kind === VK.Global || isInHeap) this.wrong.push(ins);
      else if (this.isIndirect(place!)) this.storeAt(ins, this.of(place!.base), this.of(ins.a));
      else this.add(place!.base, this.of(ins.a));
    } else if (ins.op === Op.Prim) {
      this.primitive(ins);
    } else if (ins.op === Op.Ret) {
      if ((this.of(ins.a) & HERE) !== 0) this.wrong.push(ins);
      this.isTold ||= (this.of(ins.a) & ~this.mine.result) !== 0;
      this.mine.result |= this.of(ins.a);
    } else {
      this.call(ins);
    }
  }

  /** True if the callers have to know more. */
  private follow(fn: Fn): boolean {
    this.leads = new Int32Array(fn.vars.length);
    this.lent = 0;
    this.mine = this.summaries.get(fn)!;
    this.isTold = false;
    this.wrong.length = 0;
    for (let i = 0; i < fn.params.length; i++) this.add(fn.params[i], 2 << (2 * Math.min(i, LAST)));
    do {
      this.isMore = false;
      for (const b of fn.blocks) for (const ins of b.ins) this.step(fn, ins);
    } while (this.isMore);
    const wrong = this.wrong.at(0);
    if (wrong === undefined) return this.isTold;
    if (fn.vars.some(v => v.nearby >= 0)) {
      for (const v of fn.vars) v.nearby = -1;
      this.follow(fn);
      return true;
    }
    const d = new Diag("verify", "A view may outlive its variable in " + fn.name, wrong.module ?? fn.module, wrong.pos, []);
    d.fn = fn;
    this.p.diags.push(d);
    return this.isTold;
  }

  /** What is not among `fns` has been looked at, or will be by another process. */
  run(fns: Fn[]): void {
    for (const fn of fns) if (!fn.isElsewhere) this.summaries.set(fn, new Summary());
    const work = fns.toReversed();
    const waiting = new Set<Fn>(work);
    for (let i = 0; i < work.length; i++) {
      waiting.delete(work[i]);
      if (work[i].isElsewhere || !this.follow(work[i])) continue;
      for (const c of this.reach.callers.get(work[i])!) if (this.summaries.has(c) && !waiting.has(c)) work.push(c);
      for (const c of this.reach.callers.get(work[i])!) waiting.add(c);
    }
  }
}
