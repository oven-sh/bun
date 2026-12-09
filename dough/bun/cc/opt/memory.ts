// Loads whose value is known already, and stores that nothing reads.
import { i64, int, wrapI64 } from "dough";
import { Aliases, rootOf } from "./alias.ts";
import { splitEdge } from "./edges.ts";
import {
  Block,
  drop,
  fits32,
  Fl,
  Fn,
  Ins,
  insertBefore,
  Loop,
  Op,
  replace,
  resolved,
  resolveOperands,
  sizeOf,
  Ty,
  inEachByte,
} from "./ir.ts";
import { infer } from "./known.ts";
import { extracting, Shape } from "./lanes.ts";
import { chanceOf } from "./order.ts";
import { Pass, Walk } from "./pass.ts";
import { Feature } from "./world.ts";

/** How often addresses occur, roughly: never less than they do. */
class Counts {
  private readonly counts: Uint8Array;

  constructor(values: int) {
    this.counts = new Uint8Array(256 << (32 - Math.clz32(values >>> 5)));
  }

  private at(a: Ins, offset: i64): u32 {
    const h = Math.imul(a.id, 0x9e3779b1) ^ Math.imul(int((offset >> 3n) & 0xffffffn), 0x85ebca6b);
    return ((h ^ (h >>> 14)) & (this.counts.length - 1)) >>> 0;
  }

  add(a: Ins, offset: i64): void {
    const at = this.at(a, offset);
    if (this.counts[at] < 2) this.counts[at]++;
  }

  of(a: Ins, offset: i64): u8 {
    return this.counts[this.at(a, offset)];
  }
}
const ANYWHERE: i64 = -8n;

const enum State {
  /** Nothing in the block matters. */
  Open,
  Found,
  Lost,
}

/** What a search has found in a block, going back from its end. */
class Visit {
  state = State.Open;
  isWhole = true;
  isPartly = false;
  /** The load is sure to follow the start of the block. */
  isSure = false;
  isNeeded = false;
  asked = 0;
  atStart: Ins | null = null;
  offset: i64 = 0n;
  /** What it takes to compute the address, if nothing does yet. */
  readonly missing: Ins[] = [];
  /** If `source` chooses the index: what has been found for each. */
  sides: Visit[] | null = null;

  constructor(
    public block: Block,
    public address: Ins,
    /** What has the value. */
    public source: Ins,
  ) {}
}

const MOST_STEPS = 500;
const MOST_BLOCKS = 60;
const MOST_ABOVE = 40;
/** So many steps back a store is still on its way. */
const NEAR = 40;
const MOST_PIECES = 8;

export class Memory {
  private readonly counts: Counts;
  private readonly aliases: Aliases;
  private steps = 0;
  private isForLoad = false;
  /** The value that has been found last is out of a store in the same block. */
  private isStored = false;
  private source: Ins;
  private readonly visits: Visit[] = [];
  private readonly spare: Visit[] = [];
  private readonly visitOf: Int32Array;

  constructor(private readonly p: Pass) {
    const fn = p.fn;
    this.aliases = new Aliases(p.world, fn);
    this.counts = new Counts(fn.values);
    this.source = p.cursor;
    this.visitOf = new Int32Array(fn.blockIds * 2 + 16);
    for (const b of fn.blocks) {
      for (let i = b.first; i !== null; i = i.next) {
        if (i.op < Op.Load || i.op > Op.Fill) continue;
        this.note(i);
        if (fn.isRenewed) i.fl &= ~Fl.GivenUp;
      }
    }
    fn.isRenewed = false;
  }

  note(i: Ins): void {
    if (i.op <= Op.Store) {
      this.counts.add(resolved(i.a), i.imm);
      if (i.x >= Ty.V128) this.counts.add(resolved(i.a), ANYWHERE);
      return;
    }
    let a = resolved(i.a);
    while (a.op === Op.Add && a.b.isConst) a = resolved(a.a);
    this.counts.add(a.op === Op.Global ? this.p.fn.float(Op.Global, Ty.I64, a.x, 0n) : a, ANYWHERE);
  }

  /** How far into what `i` reads or writes the access starts, or -1 if it is not all in there. */
  private placeIn(i: Ins, address: Ins, offset: i64, size: int): int {
    let [base, start, length] = [i.a, i.imm, i64(sizeOf(i.op > Op.Store ? 0 : i.x))];
    if (i.op > Op.Store) {
      [start, length] = [0n, i.imm];
      for (; base.op === Op.Add && base.b.isConst; base = base.a) start = wrapI64(start + base.b.imm);
      if (base.op === Op.Global && address.op === Op.Global && base.x === address.x) [base, start] = [address, wrapI64(start + base.imm)];
    }
    return base === address && start <= offset && offset + i64(size) <= start + length ? int(offset - start) : -1;
  }

  private isOfUse(i: Ins, load: Ins, at: int): boolean {
    if (i.op === Op.Fill) return load.x <= Ty.F64 || i.x === 0;
    if ((load.fl & ~i.fl & Fl.Once) !== 0 && i.op !== Op.Store) return false;
    if ((i.fl & Fl.Once) !== 0 && i.x === Ty.V128 && sizeOf(load.x) === 8)
      return (at & 7) === 0 && (this.p.fn.features & Feature.Sse4) !== 0;
    if (i.op === Op.Copy) return rootOf(i.a).op === Op.Slot && rootOf(i.b).op === Op.Slot && rootOf(i.a) !== rootOf(i.b);
    if (i.x === load.x) return true;
    if (i.x > Ty.F64 || load.x > Ty.F64) return false;
    return i.op === Op.Store || (at === 0 && (i.x <= Ty.I64 || sizeOf(i.x) === sizeOf(load.x)));
  }

  /** The variable of its block of which the address is made there, as its index, or null. */
  private indexIn(address: Ins): Ins | null {
    const b = address.block;
    if (address.op !== Op.Add || !this.isForLoad || b.phis.length === 0 || (b.headsLoop && this.p.walk !== Walk.Last)) return null;
    const [base, scaled] = [resolved(address.a), resolved(address.b)];
    const index = scaled.op === Op.Shl && scaled.b.isConst ? resolved(scaled.a) : scaled;
    return index.op === Op.Phi && index.block === b && (base.floats || base.block !== b) ? index : null;
  }

  /** The same operation, at the end of the block. */
  private findAbove(b: Block, op: Op, x: Ins, y: Ins, missing: Ins[]): Ins {
    let steps = missing.length > 0 ? 0 : MOST_ABOVE;
    for (let at = b; steps > 0 && at.order > 0; at = at.idom)
      for (let i = at.last; i !== null && steps-- > 0; i = i.prev)
        if (i.op === op && i.to === i && resolved(i.a) === x && resolved(i.b) === y) return i;
    missing.push(this.p.fn.make2(op, Ty.I64, x, y));
    x.uses--;
    y.uses--;
    return missing[missing.length - 1];
  }

  /** What the address comes to with what is brought from there. */
  private translate(it: Visit, address: Ins, index: Ins): void {
    const scaled = resolved(address.b);
    const shift: i64 = scaled.op === Op.Shl ? scaled.b.imm : 0n;
    const more = index.isConst ? index : index.op === Op.Add && index.b.isConst ? index.b : null;
    if (more !== null) it.offset = wrapI64(it.offset + wrapI64(more.imm << shift));
    it.address = resolved(address.a);
    if (more === index) return;
    const rest = more === null ? index : resolved(index.a);
    it.address = this.findAbove(
      it.block,
      Op.Add,
      it.address,
      shift === 0n ? rest : this.findAbove(it.block, Op.Shl, rest, scaled.b, it.missing),
      it.missing,
    );
  }

  /** Both places have been found in the block. */
  private findSides(it: Visit, load: Ins, address: Ins, choice: Ins): boolean {
    if (choice.op !== Op.Select || choice.block !== it.block || !load.isInt) return false;
    const sides = [choice.b, choice.c].map(index => {
      const side = new Visit(it.block, address, load);
      side.offset = it.offset;
      this.translate(side, address, resolved(index));
      side.state = side.missing.length > 0 ? State.Lost : this.scan(it.block.last, load, side.address, side.offset);
      side.source = this.source;
      return side;
    });
    if (!sides.every(side => side.state === State.Found && side.source !== load)) return false;
    [it.sides, it.source, it.state] = [sides, choice, State.Found];
    return true;
  }

  private scan(from: Ins | null, load: Ins, address: Ins, offset: i64 = load.imm): State {
    const size = sizeOf(load.x);
    for (let i = from; i !== null; i = i.prev) {
      if ((i === address && this.indexIn(i) === null) || --this.steps < 0) return State.Lost;
      if (!i.touchesMemory) continue;
      this.source = i;
      resolveOperands(i);
      if (i.op >= Op.Load && i.op <= Op.Fill && (i.fl & Fl.Volatile) === 0) {
        const at = this.placeIn(i, address, offset, size);
        if (at >= 0 && this.isOfUse(i, load, at)) return State.Found;
      }
      if (i.writes && (load.fl & Fl.Fixed) === 0 && this.aliases.mayChange(i, address, offset, size, load.y)) return State.Lost;
    }
    return State.Open;
  }

  /** The value of the load, out of what has it. */
  private extract(source: Ins, load: Ins, address: Ins, offset: i64): Ins {
    const [fn, size] = [this.p.fn, sizeOf(load.x)];
    const at = this.placeIn(source, address, offset, size);
    const behind = source.next!;
    const add = (i: Ins): Ins => {
      insertBefore(behind, i);
      if (i.isInt) i.known = infer(i, i.block);
      return i;
    };
    if (source.op === Op.Copy) {
      const i = fn.load(load.x, source.b, i64(at), 0);
      i.fl = load.fl & (Fl.Reads | Fl.Bool);
      return insertBefore(source, i);
    }
    let v = source.op === Op.Store ? source.b : source;
    if (source.op === Op.Fill)
      v = load.x > Ty.F64 ? fn.float(Op.FConst, load.ty, 0, 0n) : fn.const(size === 8 ? Ty.I64 : Ty.I32, inEachByte(source.x));
    if (load.x > Ty.F64 || (load.x === source.x && (source.op === Op.Load || load.x >= Ty.I32) && source.op !== Op.Fill)) return v;
    if (v.ty === Ty.V128 && at > 0) {
      v = fn.make1(Op.Lanes, Ty.I64, v);
      v.x = extracting(8);
      v.y = Shape.Extracts | Shape.Imm8;
      v.imm = 1n;
      return load.isInt ? add(v) : add(fn.make1(Op.Bitcast, load.ty, add(v)));
    }
    if (v.ty === Ty.V128) v = add(fn.make1(Op.Bitcast, Ty.F64, v));
    if (!v.isInt) v = add(fn.make1(Op.Bitcast, v.ty - 2, v));
    if (at > 0 && source.op !== Op.Fill) v = add(fn.make2(Op.Shr, v.ty, v, fn.int(at * 8)));
    if (size < 8 && v.ty === Ty.I64) v = add(fn.make1(Op.Trunc, Ty.I32, v));
    if (size < 4) (v = add(fn.make1(Op.Ext, Ty.I32, v))).x = load.x;
    if (size < 4) v.known = infer(v, v.block);
    return load.isInt ? v : add(fn.make1(Op.Bitcast, load.ty, v));
  }

  private visit(b: Block): Visit | null {
    const at = this.visitOf[b.id];
    return at < this.visits.length && this.visits[at].block === b ? this.visits[at] : null;
  }

  private enter(b: Block, address: Ins, offset: i64, source: Ins): Visit {
    const it = this.spare.pop() ?? new Visit(b, address, source);
    [it.block, it.address, it.offset, it.source, it.state] = [b, address, offset, source, State.Open];
    it.missing.length = 0;
    it.sides = null;
    it.isSure = it.isNeeded = false;
    it.asked = 0;
    it.atStart = null;
    this.visits.push(it);
    return it;
  }

  private isGivenUp(i: Ins): boolean {
    if ((i.fl & Fl.GivenUp) !== 0) return true;
    i.fl |= (i.fl & Fl.Missed) !== 0 ? Fl.GivenUp : Fl.Missed;
    return false;
  }

  /** False if it has gone too far. The first visit stands for the start of the block of the load. */
  private search(load: Ins, needsAll: boolean, within: Loop | null): boolean {
    while (this.visits.length > 0) this.spare.push(this.visits.pop()!);
    this.enter(this.p.fn.nowhere, load.a, load.imm, load);
    for (let k = 0; k < this.visits.length; k++) {
      const it = this.visits[k];
      if (it.state !== State.Open) continue;
      const b = k === 0 ? load.block : it.block;
      const isPhi = it.address.op === Op.Phi && it.address.block === b;
      const index = it.address.block === b ? this.indexIn(it.address) : null;
      if (b.pred.length === 0 && k === 0) return false;
      if (b.pred.length === 0) it.state = State.Lost;
      for (let n = 0; n < b.pred.length; n++) {
        const [from, address] = [b.pred[n], isPhi ? resolved(it.address.args[n]) : it.address];
        const known = this.visit(from);
        if (known !== null && (index !== null || known.address !== address || known.offset !== it.offset)) return false;
        if (known !== null) continue;
        if (this.visits.length > MOST_BLOCKS || from.id >= this.visitOf.length) return false;
        this.visitOf[from.id] = this.visits.length;
        const above = this.enter(from, address, it.offset, load);
        if (index !== null && this.findSides(above, load, address, resolved(index.args[n]))) continue;
        if (index !== null) this.translate(above, address, resolved(index.args[n]));
        if (!fits32(above.offset)) return false;
        const isBeyond = load.ty > Ty.V128 && from.wideFrom !== load.block.wideFrom;
        above.state = isBeyond || above.missing.length > 0 ? State.Lost : this.scan(from.last, load, above.address, above.offset);
        above.source = this.source;
        if (above.state === State.Open && within !== null && !within.has(from)) above.state = State.Lost;
        if (needsAll && above.state === State.Lost) return false;
      }
    }
    return this.steps >= 0;
  }

  /** What lies ahead of them is not looked at. */
  private searchInLoops(load: Ins, isCarried: boolean): boolean {
    const inner = load.block.loop;
    const fits = (loop: Loop | null): boolean =>
      loop !== null &&
      loop.blocks.length < MOST_BLOCKS &&
      (isCarried ? loop === inner : !loop.has(load.a.block)) &&
      !loop.blocks.some(b => b.calls && !b.isCold);
    if (load.block.isCold || !fits(inner)) return false;
    let outer = inner!;
    while (fits(outer.outer)) outer = outer.outer!;
    this.steps = MOST_STEPS;
    if (this.search(load, false, outer)) return true;
    this.steps = MOST_STEPS;
    return outer !== inner && this.search(load, false, inner);
  }

  private spread(load: Ins): void {
    for (const it of this.visits) {
      it.isWhole = it.state !== State.Lost;
      it.isPartly = it.state === State.Found;
    }
    for (let changed = true; changed;) {
      changed = false;
      for (let k = this.visits.length - 1; k >= 0; k--) {
        const it = this.visits[k];
        if (it.state !== State.Open) continue;
        for (const from of (k === 0 ? load.block : it.block).pred) {
          const above = this.visit(from)!;
          if ((!it.isWhole || above.isWhole) && (it.isPartly || !above.isPartly)) continue;
          it.isWhole &&= above.isWhole;
          it.isPartly ||= above.isPartly;
          changed = true;
        }
      }
    }
  }

  /** All ways from `b` do, and nothing happens on them. */
  private leadsTo(to: Block, b: Block, from: Block, depth: int): boolean {
    if (b.first!.op === Op.Unreachable) return true;
    if (b.order <= from.order || b === to) return b.order > from.order;
    return depth > 0 && this.visit(b)?.state === State.Open && b.succ.length > 0 && b.succ.every(s => this.leadsTo(to, s, b, depth - 1));
  }

  /** How often the loads would run that make up for where the value is missing, or -1 if they cannot be added. */
  private priceAbove(it: Visit, b: Block, load: Ins): number {
    it.isNeeded = true;
    let price: number = 0.0;
    for (const from of b.pred) {
      const above = this.visit(from)!;
      if (above.isWhole || above.isNeeded) continue;
      if (above.state === State.Open && above.isPartly) {
        above.isSure = it.isSure && from.succ.every(s => s === b || this.leadsTo(load.block, s, from, 4));
        const more = this.priceAbove(above, from, load);
        if (more < 0) return -1;
        price += more;
      } else if (it.isSure || ((load.fl & Fl.Safe) !== 0 && (load.ty <= Ty.V128 || from.wideFrom === b.wideFrom)))
        price += from.frequency * chanceOf(this.p.fn, from, from.succ.indexOf(b));
      else return -1;
    }
    return price;
  }

  private atEnd(from: Block, to: Block, load: Ins): Ins {
    const it = this.visit(from)!;
    if (it.sides !== null) {
      const [yes, no] = it.sides.map(side => this.extract(side.source, load, side.address, side.offset));
      it.sides = null;
      it.atStart = insertBefore(from.end, this.p.fn.make3(Op.Select, load.ty, resolved(it.source.a), yes, no));
      it.atStart.known = infer(it.atStart, from);
    }
    if (it.state === State.Found) return it.source === load ? load : (it.atStart ??= this.extract(it.source, load, it.address, it.offset));
    if (it.isWhole || it.isNeeded) return this.atStart(it, from, load);
    let place = from;
    if (from.succ.length > 1) {
      place = splitEdge(this.p.fn, from, to);
      place.from = from.from;
      place.order = from.order;
      place.idom = from;
      place.loop = to.loop !== null && to.loop!.has(from) ? to.loop : from.depth < to.depth ? from.loop : to.loop;
      place.frequency = from.frequency * chanceOf(this.p.fn, from, from.succ.indexOf(place));
      this.p.added.push(place);
    }
    for (const step of it.missing) {
      insertBefore(place.end, step).a.uses++;
      step.b.uses++;
    }
    it.missing.length = 0;
    const i = this.p.fn.load(load.x, it.address, it.offset, load.y);
    i.fl = load.fl;
    i.known = load.isInt ? infer(i, place) : null;
    return insertBefore(place.end, i);
  }

  private atStart(it: Visit, b: Block, load: Ins): Ins {
    const known = it.atStart;
    if (known !== null) return known;
    // Where nothing leads any more, it can go in circles.
    if (++it.asked > 2) return this.p.fn.undef(load.ty);
    if (b.pred.length === 1) return (it.atStart = this.atEnd(b.pred[0], b, load));
    const phi = this.p.fn.phi(b, load.ty);
    it.atStart = phi;
    for (let k = 0; k < b.pred.length; k++) phi.args.push(this.atEnd(b.pred[k], b, load));
    const first = resolved(phi.args.find(v => resolved(v) !== phi && v !== load) ?? this.p.fn.undef(load.ty));
    if (phi.args.every(v => resolved(v) === first || resolved(v) === phi || (v === load && b === load.block))) {
      phi.to = first;
      phi.op = Op.Nop;
      phi.list = null;
      return (it.atStart = first);
    }
    for (const v of phi.args) v.uses++;
    phi.known = load.isInt ? infer(load, b) : null;
    return phi;
  }

  /** A piece of what it reads has just been stored, for which the processor would wait. The rest is read ahead of that. */
  private around(load: Ins, store: Ins, pieces: int): Ins {
    if (store.op !== Op.Store || store.a !== load.a || (store.fl & Fl.Reads) !== 0 || load.x > Ty.F64 || pieces === 0) return load;
    if (((load.fl | store.fl) & (Fl.Once | Fl.Volatile)) !== 0 || this.p.walk === Walk.Last || this.steps < MOST_STEPS - NEAR) return load;
    const [fn, size, at, some] = [this.p.fn, sizeOf(load.x), wrapI64(store.imm - load.imm), sizeOf(store.x)];
    if (at < 0n || at > i64(size - some) || some === size) return load;
    const add = (i: Ins): Ins => {
      insertBefore(store, i);
      if (i.isInt) i.known = infer(i, i.block);
      return i;
    };
    const [mt, ty] = [size === 8 ? Ty.I64 : size === 4 ? Ty.I32 : Ty.U16, size === 8 ? Ty.I64 : Ty.I32];
    const ahead = fn.load(mt, load.a, load.imm, load.y);
    ahead.fl = load.fl & (Fl.Reads | Fl.Safe);
    const old = this.valueOf(add(ahead), pieces - 1);
    const [source, isStored] = [this.source, old !== ahead && this.isStored];
    if (old !== ahead) replace(ahead, old);
    const cut = (v: Ins, to: Ty): Ins => {
      const it = fn.make1(Op.Ext, Ty.I32, v);
      it.x = to;
      return add(it);
    };
    let piece = store.b.isInt ? store.b : add(fn.make1(Op.Bitcast, Ty.I32, store.b));
    if (piece.ty === Ty.I64) piece = add(fn.make1(Op.Trunc, Ty.I32, piece));
    if (some < 4) piece = cut(piece, some === 1 ? Ty.U8 : Ty.U16);
    if (size === 8) piece = add(fn.make1(Op.Zext, ty, piece));
    if (at > 0n) piece = add(fn.make2(Op.Shl, ty, piece, fn.int(int(at) * 8)));
    const rest = add(fn.make2(Op.And, ty, old, fn.const(ty, ~wrapI64(((i64(1) << i64(some * 8)) - 1n) << (at * 8n)))));
    const whole = add(fn.make2(Op.Or, ty, rest, piece));
    const found = load.x === Ty.I16 ? cut(whole, load.x) : load.isInt ? whole : add(fn.make1(Op.Bitcast, load.ty, whole));
    [this.source, this.isStored] = [store, isStored];
    if (!isStored) return found;
    // It stores once more what has just been stored, so that the first store is of no use.
    this.p.setB(store, whole);
    [store.x, store.imm, store.y] = [mt, load.imm, store.y === source.y ? store.y : 0];
    store.fl &= ~(Fl.Aligned | Fl.Bool | Fl.Missed | Fl.GivenUp);
    this.note(store);
    return found;
  }

  /** The value, or the load itself. */
  valueOf(load: Ins, pieces: int = MOST_PIECES): Ins {
    this.isStored = false;
    const a = load.a;
    if (load.writes) return load;
    this.isForLoad = true;
    if (
      this.counts.of(a, load.imm) < 2 &&
      this.counts.of(a, ANYWHERE) === 0 &&
      a.op !== Op.Phi &&
      (a.block !== load.block || this.indexIn(a) === null) &&
      (load.block.loop === null || a.block.loop === load.block.loop)
    )
      return load;
    const isCarried = load.block.headsLoop && a.block === load.block && this.indexIn(a) !== null;
    if (this.isGivenUp(load) && !isCarried) return load;
    this.steps = MOST_STEPS;
    this.source = load;
    const state = this.scan(load.prev, load, a);
    if (state === State.Lost) return this.around(load, this.source, pieces);
    this.isStored = state === State.Found && this.source.op === Op.Store && (this.source.fl & Fl.Once) === 0;
    if (state === State.Found) return this.extract(this.source, load, a, load.imm);
    if (!this.search(load, load.block.isCold, null) && !this.searchInLoops(load, isCarried)) return load;
    this.spread(load);
    const start = this.visits[0];
    if (!start.isWhole) {
      start.isSure = true;
      const price = start.isPartly ? this.priceAbove(start, load.block, load) : -1;
      if (price < 0 || price > load.block.frequency * 0.7) return load;
    }
    return resolved(this.atStart(start, load.block, load));
  }

  /** What it stores is there already. */
  changesNothing(store: Ins): boolean {
    if ((store.fl & Fl.Volatile) !== 0 || this.counts.of(store.a, store.imm) < 2 || this.isGivenUp(store)) return false;
    this.steps = MOST_STEPS >>> 2;
    this.isForLoad = false;
    const holds = (i: Ins): boolean =>
      i.imm === store.imm && (i.op === Op.Store ? i.x === store.x && i.b === store.b : i === store.b && sizeOf(i.x) === sizeOf(store.x));
    const state = this.scan(store.prev, store, store.a);
    if (state !== State.Open) return state === State.Found && holds(this.source);
    return (
      this.search(store, true, null) &&
      this.visits.every(it => it.state === State.Open || (it.state === State.Found && (it.source === store || holds(it.source))))
    );
  }
}

/** Every way on from the store overwrites it, or ends, before anything can read it. */
function isDead(fn: Fn, aliases: Aliases, store: Ins, size: int, tag: i32): boolean {
  const [a, offset] = [store.a, store.op === Op.Store ? store.imm : i64(0)];
  const epoch = ++fn.epoch;
  const work: (Ins | null)[] = [store.next];
  for (let steps = MOST_STEPS >>> 1; work.length > 0;) {
    for (let i = work.pop() ?? null; i !== null; i = i.next) {
      if (--steps < 0) return false;
      const overwrites = i.op === Op.Store && i.a === a && i.imm <= offset && offset + i64(size) <= i.imm + i64(sizeOf(i.x));
      if (overwrites && (i.fl & Fl.Volatile) === 0) break;
      if ((i.fl & (Fl.Reads | Fl.Volatile)) !== 0 && aliases.maySee(i, a, offset, size, tag)) return false;
      if ((i.op === Op.Copy || i.op === Op.Fill) && i.a === a && offset >= 0n && offset + i64(size) <= i.imm) break;
      if (i.next !== null) continue;
      for (const s of i.block.succ) {
        if (!a.floats && s.dominates(a.block)) return false;
        if (s.mark !== epoch) work.push(s.first);
        s.mark = epoch;
      }
    }
  }
  return true;
}

export function dropDeadStores(fn: Fn, aliases: Aliases): void {
  const counts = new Counts(fn.values);
  for (const b of fn.blocks)
    for (let i = b.first; i !== null; i = i.next) if (i.op >= Op.Store && i.op <= Op.Fill) counts.add(i.a, i.op === Op.Store ? i.imm : 0n);
  for (let k = fn.blocks.length - 1; k >= 0; k--) {
    for (let i = fn.blocks[k].last; i !== null; i = i.prev) {
      if (i.op < Op.Store || i.op > Op.Fill || (i.fl & Fl.Volatile) !== 0) continue;
      if (counts.of(i.a, i.op === Op.Store ? i.imm : 0n) < 2 && rootOf(i.a).op !== Op.Slot && rootOf(i.a).op !== Op.Above) continue;
      if (isDead(fn, aliases, i, i.op === Op.Store ? sizeOf(i.x) : int(i.imm), i.op === Op.Store ? i.y : 0)) drop(i);
    }
  }
}
