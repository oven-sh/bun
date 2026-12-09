"use dough";
import type { ClassInfo } from "./types.ts";
import { againstLanding, isTypedTouch, touchesFar } from "./landing.ts";
import { instruction } from "./dump.ts";
import { canTell, hasOperands, hasShape, isConversion, isPlace } from "./forms.ts";
import { B, Block, Diag, Fn, Ins, MOST_STEPS, Op, PK, Place, VK, Var, successors } from "./ir.ts";
import { Bits } from "./moves.ts";
import { Program } from "./program.ts";
import { Reach } from "./reach.ts";
import { eachOperand } from "./template.ts";
import { LIMIT, Rep, TK, Type, Types } from "./types.ts";

export function isAnyBits(t: Type): boolean {
  return t.isWord64() || (t.kind === TK.Int && [8, 16, 32].some(bits => t.hi - t.lo + 1 === 2 ** bits) && (t.lo === 0 || t.lo === -t.hi - 1));
}

/** One instruction does it, and makes a value of the type. */
export function isAtomic(ins: Ins): boolean {
  const t = ins.ty!, isRaw = isAnyBits(t);
  if (t.open !== null || ["typedAddNow", "typedSubNow", "typedAndNow", "typedOrNow", "typedXorNow"].includes(ins.name)) return isRaw && t.open === null;
  const isOneWord = (m: Type): boolean => m.isSingleton() || (m.kind !== TK.Str && m.kind !== TK.Any && m.kind !== TK.F64);
  if (ins.name === "typedReplaceNow" && ![t, ...t.members].every(isOneWord)) return false;
  return isRaw || t.kind === TK.Bool || t.kind === TK.Int || t.isCell() || t.isPinned() || t.isBoxed() || (t.kind === TK.Union && t.rep === Rep.Ptr);
}

/** So many lists of numbers, with so many in all. */
class Lists {
  private readonly last: Int32Array;
  private readonly before: Int32Array;
  private readonly all: Int32Array;
  private size: i32 = 0;

  constructor(count: int, room: int) {
    this.last = new Int32Array(count);
    this.before = new Int32Array(room + 1);
    this.all = new Int32Array(room + 1);
  }

  add(list: int, n: i32): void {
    this.all[++this.size] = n;
    this.before[this.size] = this.last[list];
    this.last[list] = this.size;
  }

  each(list: int, visit: (n: i32) => void): void {
    for (let at = this.last[list]; at !== 0; at = this.before[at]) visit(this.all[at]);
  }
}

let orders: i32 = 0;

/** The blocks, cut after each instruction that can go to a handler. */
class Stretches {
  /** By stretch: its block, where it ends there, and where those begin in `next` that can follow it. */
  readonly blocks: Block[] = [];
  readonly ends: int[] = [];
  readonly firstNext: int[] = [0];
  readonly next: int[] = [];
  private readonly serial: i32 = ++orders;

  constructor(fn: Fn) {
    const isCut = (ins: Ins): boolean => ins.throws && ins.handler !== null;
    let count = 0;
    for (const b of fn.blocks) {
      b.stretch = count++;
      b.stretchIn = this.serial;
      for (const ins of b.ins) if (isCut(ins)) count++;
    }
    for (const b of fn.blocks) {
      for (let i = 0; i < b.ins.length; i++) {
        const ins = b.ins[i];
        if (!isCut(ins)) continue;
        this.next.push(this.first(ins.handler!));
        if (ins.op !== Op.Throw) this.next.push(this.blocks.length + 1);
        this.end(b, i + 1);
      }
      successors(b.last(), to => void this.next.push(this.first(to)));
      this.end(b, b.ins.length);
    }
  }

  /** Where in its block it begins. */
  start(s: int): int {
    return s > 0 && this.blocks[s - 1] === this.blocks[s] ? this.ends[s - 1] : 0;
  }

  protected first(b: Block): int {
    if (b.stretchIn !== this.serial) throw new Error("A block of another function");
    return b.stretch;
  }

  private end(b: Block, at: int): void {
    this.blocks.push(b);
    this.ends.push(at);
    this.firstNext.push(this.next.length);
  }
}

/** What comes before what on every way through a function. A block is cut into stretches where an exception can leave it. */
export class Order extends Stretches {
  private readonly setIn: Int32Array;
  private readonly setAt: Int32Array;
  private readonly entered: Int32Array;
  private readonly left: Int32Array;
  private readonly repeated: Uint8Array;
  private readonly ways: Int32Array;

  constructor(fn: Fn) {
    super(fn);
    const count = this.blocks.length;
    this.setIn = new Int32Array(fn.vars.length);
    this.setAt = new Int32Array(fn.vars.length);
    this.entered = new Int32Array(count);
    this.left = new Int32Array(count);
    this.repeated = new Uint8Array(count);
    this.ways = new Int32Array(count);
    this.setIn.fill(-1);
    this.setAt.fill(-1);
    this.entered.fill(-1);
    this.left.fill(-1);
    for (let s = 0, at = 0; s < count; s++) {
      const b = this.blocks[s];
      for (let i = this.start(s); i < this.ends[s]; i++) {
        const ins = b.ins[i], isLater = ins.throws && ins.handler !== null;
        if (ins.dst !== null) this.setIn[ins.dst.id] = isLater ? s + 1 : s;
        if (ins.dst !== null) this.setAt[ins.dst.id] = at++;
      }
    }
    this.ways[0] = 2;
    for (const to of this.next) this.ways[to]++;
    this.numberTree(this.dominators());
  }

  /** After Cooper, Harvey and Kennedy. */
  private dominators(): Int32Array {
    const count = this.blocks.length, rank = new Int32Array(count), done = new Int32Array(count);
    const before = new Lists(count, this.next.length);
    const finished: int[] = [];
    const stack: int[] = [0];
    rank.fill(-1);
    for (rank[0] = 0; stack.length > 0;) {
      const s = stack[stack.length - 1], at = this.firstNext[s] + done[s]++;
      if (at === this.firstNext[s + 1]) {
        rank[s] = finished.push(stack.pop()!);
        continue;
      }
      const to = this.next[at];
      before.add(to, s);
      if (rank[to] < 0) stack.push(to);
      rank[to] = Math.max(rank[to], 0);
    }
    this.findCycles(finished, before);
    const above = new Int32Array(count);
    above.fill(-1);
    above[0] = 0;
    for (let changed = true; changed;) {
      changed = false;
      for (let i = finished.length - 2; i >= 0; i--) {
        let common = -1;
        before.each(finished[i], from => {
          if (above[from] < 0) return;
          let other = from;
          while (common >= 0 && common !== other) {
            if (rank[common] < rank[other]) common = above[common];
            else other = above[other];
          }
          common = other;
        });
        changed ||= above[finished[i]] !== common;
        above[finished[i]] = common;
      }
    }
    return above;
  }

  /** After Kosaraju. */
  private findCycles(finished: int[], before: Lists): void {
    const group = new Int32Array(this.blocks.length), stack: int[] = [];
    group.fill(-1);
    for (let i = finished.length - 1; i >= 0; i--) {
      const first = finished[i];
      if (group[first] >= 0) continue;
      group[first] = first;
      for (stack.push(first); stack.length > 0;) {
        before.each(stack.pop()!, from => {
          if (group[from] < 0) stack.push(from);
          if (group[from] < 0) group[from] = first;
          if (group[from] === first) this.repeated[from] = 1;
        });
      }
    }
  }

  private numberTree(above: Int32Array): void {
    const below = new Lists(above.length, above.length);
    for (let s = 1; s < above.length; s++) if (above[s] >= 0) below.add(above[s], s);
    const stack: int[] = [0];
    for (let clock = 0; stack.length > 0; clock++) {
      const s = stack.pop()!;
      if (s < 0) {
        this.left[~s] = clock;
        continue;
      }
      this.entered[s] = clock;
      stack.push(~s);
      below.each(s, under => void stack.push(under));
    }
  }

  private dominates(a: int, b: int): boolean {
    return a >= 0 && b >= 0 && this.entered[a] >= 0 && this.entered[a] < this.entered[b] && this.left[b] < this.left[a];
  }

  hasOneWayIn(b: Block): boolean {
    return this.ways[this.first(b)] === 1;
  }

  /** These are for variables that are set in one place. */
  isSetAt(v: Var, b: Block): boolean {
    return !v.isGhost && this.dominates(this.setIn[v.id], this.first(b));
  }

  isSetOnce(v: Var): boolean {
    return this.setIn[v.id] < 0 || this.repeated[this.setIn[v.id]] === 0;
  }

  isSetBefore(v: Var, other: Var): boolean {
    if (v.kind === VK.Param) return true;
    return this.setIn[v.id] === this.setIn[other.id]
      ? this.setAt[v.id] < this.setAt[other.id]
      : this.dominates(this.setIn[v.id], this.setIn[other.id]);
  }
}

const NOT_OF_INTEGERS = (1 << B.Div) | (1 << B.Pow) | (1 << B.Neg);
const NOT_OF_WORDS =
  (1 << B.Div) | (1 << B.Pow) | (1 << B.UShr) | (1 << B.FloorDiv) | (1 << B.IMul) | (1 << B.Min) | (1 << B.Max) | (1 << B.Abs);
const NOT_OF_THE_REST = ((1 << B.Lt) - (1 << B.Mod)) | (1 << B.BitNot);

/** How many numbers and addresses the first `count` fields have. */
function leaves(t: Type, count: number): int {
  return t.kind !== TK.Struct ? 1 : t.cls!.fields.reduce<int>((n, f) => (f.index < count ? n + leaves(f.type, Infinity) : n), 0);
}

/** Looks at what is about to be written as C: every instruction is given what it takes, and every variable is set before it is used. */
export class Verifier {
  private readonly ts: Types;

  constructor(
    private readonly p: Program,
    private readonly reach: Reach,
  ) {
    this.ts = p.types;
  }

  /** `a` can be put where a `b` is expected, as it is. */
  private passes(a: Type, b: Type): boolean {
    if (a === b || a.kind === TK.Never || b.isSingleton()) return this.ts.isSubtype(a, b);
    return a.kind === b.kind && a.kind !== TK.Union && this.ts.isSubtype(this.ts.plain(a), this.ts.plain(b));
  }

  private place(place: Place): string {
    const base = place.base.type;
    if (place.projs.length > MOST_STEPS) return "fewer steps";
    if (place.deref && base.kind !== TK.Ref && !base.isCell()) return "an address";
    let at = base.kind === TK.Ref && place.deref ? base.elem! : base;
    for (const s of place.projs) {
      if (!this.passes(at, s.from)) return "a step from " + at.toString();
      if (s.kind === PK.Field) {
        const c = s.from.cls;
        if (c === null || c.fields.at(s.field!.index) !== s.field || this.ts.fieldType(s.from, s.field!) !== s.type)
          return "a field of " + at.toString();
      } else if (
        s.from.elem !== s.type ||
        (s.kind === PK.Unbox) !== (s.from.kind === TK.Box) ||
        (s.index !== null && s.index.type.kind !== TK.Int)
      ) {
        return "an element of " + at.toString();
      }
      at = s.type;
    }
    return this.passes(at, place.type) ? "" : "the type of the place";
  }

  private arithmetic(ins: Ins): boolean {
    const a = ins.a!.type;
    const b = ins.b?.type ?? a;
    const made = ins.dst!.type;
    if (ins.sub >= B.Neg !== (ins.op === Op.Un) || (made.kind === TK.Bool && made.lit)) return false;
    const lacks = a.kind === TK.Int ? NOT_OF_INTEGERS : a.isWord64() ? NOT_OF_WORDS : a.kind === TK.Bool ? 0 : NOT_OF_THE_REST;
    if (((lacks >> ins.sub) & 1) !== 0 || a.kind === TK.Simd || (a.kind >= TK.Struct && a.kind <= TK.Slice) || a.rep === Rep.Tagged)
      return false;
    if ((ins.sub === B.Shl || ins.sub === B.Shr) && ins.b!.str.startsWith("-")) return false;
    if (ins.sub === B.Eq || ins.sub === B.Ne)
      return made.kind === TK.Bool && (a.kind === b.kind || (a.isCell() && b.isCell())) && (a.kind !== TK.Union || a === b);
    if (ins.sub === B.Inside) return made.kind === TK.Bool && a.kind === TK.Int && b.kind === TK.Int && b.lo >= 0;
    if (ins.sub === B.Not) return a.kind === TK.Bool && made.kind === TK.Bool;
    if (a.kind === TK.Bool) return b.kind === TK.Bool && made.kind === TK.Bool && ins.sub >= B.And && ins.sub <= B.Xor;
    if (ins.sub === B.ToInt32) return (a.isNumber() || a.isRaw) && made.kind === TK.Int;
    if (!a.isNumber() && !a.isWord64() && !a.isRaw) return false;
    if ((a.isRaw || b.isRaw) && made.kind !== TK.Bool && !made.isRaw) return false;
    const isShift = ins.sub >= B.Shl && ins.sub <= B.UShr;
    if (isShift && a.isWord64() ? !b.isWord64() : a.kind !== b.kind) return false;
    const isBitwise = a.kind === TK.Int && ((ins.sub >= B.And && ins.sub <= B.Xor) || ins.sub === B.BitNot);
    const isMasked = ins.sub === B.And && [a, b].some(t => t.lo >= 0 && t.hi <= 2147483647);
    if (isBitwise && !isMasked && Math.max(-a.lo, -b.lo, a.hi + 1, b.hi + 1) > 2147483648) return false;
    if (a.kind === TK.Int && (ins.sub === B.Mod || ins.sub === B.IDiv || ins.sub === B.FloorDiv) && a.lo <= -LIMIT) return false;
    return made.kind === (ins.sub >= B.Lt && ins.sub <= B.Ge ? TK.Bool : a.kind);
  }

  private readonly users = new Map<Fn, boolean>();

  private usesFirst(fn: Fn): boolean {
    let uses = this.users.get(fn) ?? false;
    if (this.users.has(fn)) return uses;
    for (const b of fn.blocks) for (const ins of b.ins) eachOperand(ins, v => void (uses ||= v === fn.params[0]));
    this.users.set(fn, uses);
    return uses;
  }

  /** What an object or a closure leads to takes that object or closure. */
  private dispatch(c: ClassInfo, fn: Fn): void {
    if ((!fn.resumable && c.type !== fn.params[0].type && this.usesFirst(fn)) || (fn.isLanded && !c.fnType!.lands)) this.report(fn, new Ins(Op.Nop, fn.pos), "its closure");
  }

  private call(ins: Ins): boolean {
    const self = ins.args.at(0)?.type;
    if (ins.op === Op.CallValue && self !== ins.ty) return false;
    if (ins.op === Op.CallSlot && !this.passes(self!.kind === TK.Str ? self!.cls!.type! : self!, ins.slot!.owner.type!)) return false;
    if (ins.op === Op.CallSlot) for (const [c, t] of ins.slot!.impls) if (!c.extendsClass(t.params[0].type.cls!)) return false;
    return this.reach.targets(ins).every(t => {
      const params = t.resumable ? t.params.slice(0, 1) : t.params.slice();
      const isSelf = (i: int): boolean => i === 0 && (ins.op !== Op.Call || (self!.kind === TK.Fn && !this.usesFirst(t)));
      if (params.length !== ins.args.length || !params.every((v, i) => isSelf(i) || this.passes(ins.args[i].type, v.type))) return false;
      if (t.isCtor && ins.op !== Op.Call) return false;
      return ins.dst === null || this.passes(t.ret!, ins.dst.type);
    });
  }

  private hasRoom(t: Type, stage: int): boolean {
    const goal = stage >= 1 ? this.p.stages?.goals.at(stage) : undefined;
    return goal?.isStage === true && this.p.stages!.isSealed && this.passes(t, goal.type!);
  }

  private primitive(ins: Ins): boolean {
    const given = ins.args.map(v => v.type);
    const made = ins.dst?.type;
    const wanted = ins.signature;
    if ((ins.fn !== null) !== (ins.name === "frame")) return false;
    if (touchesFar(ins)) return wanted === null && isTypedTouch(this.ts, ins);
    if (ins.name === "hasValue") return given.length === 0 && made === this.ts.bool;
    if (ins.name === "enterStage") return given.length === 1 && made === undefined && !ins.impossible && this.hasRoom(given[0], ins.stage);
    if (wanted === null && (made === undefined || ins.impossible || ins.immediates !== 0 || ins.cases.some(c => c !== 0))) return false;
    if (wanted === null && (ins.ty === null) !== (ins.name === "frame")) return false;
    if (ins.name === "tail") return given.length === 1 && this.passes(given[0], ins.ty!) && ins.ty!.cls?.tail?.type === made;
    if (ins.name === "atLeast" && wanted === null)
      return given.length === 2 && given[0] === this.ts.fixed(ins.ty!) && given[0] === made && this.passes(given[1], this.ts.u32);
    if (ins.name === "frame") {
      const params = ins.fn!.params.slice(1);
      return (
        ins.fn!.resumable && made!.kind === TK.Fn && given.length === params.length && given.every((t, i) => this.passes(t, params[i].type))
      );
    }
    if (wanted === null || !wanted.isOf(ins) || !given.every((t, i) => this.passes(t, wanted.takes[i]))) return false;
    if (ins.name === "lastingAs" || ins.name === "lastingBytes") {
      const other = ins.name === "lastingAs" ? wanted.gives : wanted.takes[0];
      if (other.kind !== TK.Slice || !other.lasts || other.lit || !other.name.endsWith("Array") || other.elem !== ins.ty || other.elem!.open !== null || !this.p.sharesBuffers) return false;
    }
    const isOfElements = ins.name.startsWith("typed") || ins.name === "lendPart";
    if (isOfElements && !this.ts.isCopy(ins.ty!) && !["typedSub", "typedOffset", "typedMoved", "typedNear", "typedOne"].includes(ins.name)) return false;
    if (["typedWider", "typedMoved", "typedNear"].includes(ins.name) && this.ts.holdsCpu(ins.ty!)) return false;
    if (ins.name.endsWith("Now")) return given[0].kind === TK.Slice && given[0].elem === ins.ty && isAtomic(ins) && (made === undefined || this.passes(ins.ty!, made));
    if (isOfElements && this.ts.plain(made?.elem ?? given[0].elem ?? this.ts.never) !== this.ts.plain(ins.ty!)) return false;
    return made === undefined ? wanted.gives.isUnit() || this.ts.isCopy(wanted.gives) : this.passes(wanted.gives, made);
  }

  private isTyped(fn: Fn, ins: Ins): boolean {
    const a = ins.a?.type;
    const made = ins.dst?.type;
    const there = ins.place?.type;
    switch (ins.op) {
      case Op.Mov:
        return this.passes(a!, made!) || (a!.kind === TK.Int && made!.kind === TK.Int);
      case Op.Load:
        return this.passes(there!, made!) && this.ts.isCopy(made!);
      case Op.MoveOut:
        return this.passes(there!, made!) && !ins.place!.mayBePut(this.ts);
      case Op.Store:
        return this.passes(a!, there!) && this.ts.isCopy(there!);
      case Op.MoveIn:
        return this.passes(a!, there!) && (!ins.place!.mayBePut(this.ts) || (ins.init && !ins.place!.base.type.lasts && ins.place!.projs.every(s => s.kind === PK.Field)));
      case Op.Borrow:
        if (made!.lasts && !this.ts.isCopy(there!)) return ins.place!.staysPut(this.ts) && made === this.ts.lent(there!) && (there!.room > 0 ? this.ts.canLast(there!.elem!) : this.ts.canPin(there!));
        if (this.ts.isShelf(there!)) return false;
        return this.passes(this.ts.borrowed(there!), made!) || (there!.kind === TK.Array && made === this.ts.elementsOf(there!));
      case Op.Addr:
        return made === this.ts.ref(there!) && !this.ts.isShelf(there!);
      case Op.Len: {
        const most = there!.kind === TK.Fixed ? this.ts.vecLen : there!.name === "" ? this.ts.arrayLen : this.ts.len;
        return (
          there!.kind >= TK.Fixed && there!.kind <= TK.Slice && there!.elem !== null && there!.kind !== TK.Box && this.passes(most, made!)
        );
      }
      case Op.Bin:
      case Op.Un:
        return this.arithmetic(ins);
      case Op.Conv:
        return isConversion(this.ts, ins);
      case Op.Drop:
        return ins.a!.kind !== VK.Const && !this.ts.isCopy(a!);
      case Op.Is:
        if (made !== this.ts.bool) return false;
        if (ins.name === "exact") return a!.kind === TK.Fn ? ins.ty!.cls?.fnType === a : a!.kind === TK.Class && ins.ty!.kind === TK.Class;
        return canTell(this.ts, a!, ins.ty!, true);
      case Op.New:
        if (made!.cls?.isStage === true)
          return this.hasRoom(made!, ins.stage) && this.p.stages!.finals.has(ins.final) && this.p.stages!.nodes[ins.final] === made!.cls;
        if (a !== undefined && !this.passes(a, this.ts.u32)) return false;
        return made!.kind === TK.Class && !made!.cls!.isAbstract && (ins.a !== null) === (made!.cls!.tail !== null);
      case Op.Zero:
        if (made!.kind === TK.Int ? made!.lo <= 0 && made!.hi >= 0 : made!.kind >= TK.Bool && made!.kind <= TK.Simd) return true;
        return made!.kind >= TK.Struct || ins.dst!.zeroed;
      case Op.Call:
      case Op.CallSlot:
      case Op.CallValue:
        return this.call(ins);
      case Op.Prim:
        return this.primitive(ins);
      case Op.Catch:
        return made!.kind === TK.Any;
      case Op.Throw:
        return a!.kind === TK.Any;
      case Op.Br:
        return a!.kind === TK.Bool;
      case Op.Switch:
        return a!.kind === TK.Int && ins.cases.length === ins.targets.length && ins.cases.every(c => c === (c | 0));
      case Op.Ret:
        return fn.ret!.kind !== TK.Never && (a === undefined ? fn.ret!.isUnit() : this.passes(a, fn.ret!));
      default:
        return true;
    }
  }

  private report(fn: Fn, ins: Ins, text: string): void {
    const d = new Diag("verify", "The compiler has gone wrong in " + fn.name + ": " + text, ins.module ?? fn.module, ins.pos, []);
    d.fn = fn;
    this.p.diags.push(d);
  }

  /** A bit of what a stretch starts with: that variable may not be set. The last bit: something gets there. */
  private setBeforeUse(fn: Fn): void {
    const order = new Stretches(fn), count = order.blocks.length;
    const bitOf = new Int32Array(fn.vars.length), setIn = new Int32Array(fn.vars.length);
    bitOf.fill(-1);
    setIn.fill(-1);
    /** By stretch: what it uses before it sets it, what it sets, and what a call has not set yet when it throws. */
    const used: Var[] = [], users: Ins[] = [], set: Var[] = [], open: (Var | null)[] = [], firstUsed: int[] = [0], firstSet: int[] = [0];
    let size = 0;
    for (let i = 0; i < count; i++) {
      const b = order.blocks[i], first = order.start(i);
      const sets = (v: Var): void => {
        setIn[v.id] = i;
        set.push(v);
      };
      const cut = first > 0 ? b.ins[first - 1] : null;
      if (cut !== null && cut.op < Op.Jmp && cut.dst !== null) sets(cut.dst);
      let filled = 0;
      let last: Var | null = null;
      open.push(null);
      for (let at = first; at < order.ends[i]; at++) {
        const ins = b.ins[at];
        const use = (v: Var | null): void => {
          if (v === null || v.kind >= VK.Global || setIn[v.id] === i) return;
          if (bitOf[v.id] < 0) bitOf[v.id] = size++;
          used.push(v);
          users.push(ins);
        };
        const place = ins.place;
        const isPart = ins.op === Op.Store && place!.isInVariable(place!.projs.length);
        const from = isPart ? place!.projs.reduce<int>((n, f) => n + leaves(f.from, f.field!.index), 0) : -1;
        const goesOn = from === 0 || (from === filled && place!.base === last);
        filled = goesOn ? from + leaves(place!.type, Infinity) : 0;
        last = place?.base ?? null;
        const fills = goesOn ? filled === leaves(last!.type, Infinity) : place?.isVar() === true && ins.op === Op.MoveIn && ins.init;
        use(ins.a);
        use(ins.b);
        ins.args.forEach(use);
        if (place !== null) for (const step of place.projs) use(step.index);
        if (!fills && !goesOn) use(last);
        if (fills && last!.kind < VK.Global) sets(last!);
        if (ins.dst !== null && ins.throws && ins.handler !== null) open[i] = ins.dst;
        else if (ins.dst !== null) sets(ins.dst);
      }
      firstUsed.push(used.length);
      firstSet.push(set.length);
    }
    const starts = order.blocks.map(() => new Bits(size + 1)), s = new Bits(size + 1);
    for (const v of fn.vars) if (bitOf[v.id] >= 0 && v.kind !== VK.Param && !v.zeroed && !v.type.isSingleton()) starts[0].add(bitOf[v.id]);
    starts[0].add(size);
    for (let again = true; again;) {
      again = false;
      for (let i = 0; i < count; i++) {
        if (!starts[i].has(size)) continue;
        s.assign(starts[i]);
        for (let at = firstSet[i]; at < firstSet[i + 1]; at++) if (bitOf[set[at].id] >= 0) s.delete(bitOf[set[at].id]);
        const unset = open[i];
        if (unset !== null && bitOf[unset.id] >= 0) s.add(bitOf[unset.id]);
        for (let at = order.firstNext[i]; at < order.firstNext[i + 1]; at++) {
          if (starts[order.next[at]].addAll(s) && order.next[at] <= i) again = true;
        }
      }
    }
    for (let i = 0; i < count; i++) {
      for (let at = firstUsed[i]; at < firstUsed[i + 1]; at++) {
        if (starts[i].has(bitOf[used[at].id])) this.report(fn, users[at], "v" + used[at].id + " may not be set");
      }
    }
  }

  run(fns: Fn[]): void {
    for (const fn of fns) {
      if (fn.isElsewhere) continue;
      fn.blocks = fn.blocks.filter(b => b.reachable);
      for (const b of fn.blocks) {
        for (const ins of b.ins) {
          const isFormed = hasShape(ins) && hasOperands(fn, ins) && (ins.place === null || isPlace(ins, ins.place));
          const why = !isFormed ? "the form of " + instruction(ins).trim() : ins.place === null ? "" : this.place(ins.place);
          if (why !== "") this.report(fn, ins, why);
          else if (!this.isTyped(fn, ins)) this.report(fn, ins, instruction(ins).trim());
          if ((ins === b.last()) !== ins.op >= Op.Jmp) this.report(fn, ins, "the end of a block");
          if (ins.throws && ins.wasQuiet && ins.handler !== null) this.report(fn, ins, "it throws after all");
        }
      }
      if (fn.vars.some(v => this.ts.remaining(v.type) !== v.type)) this.report(fn, fn.blocks[0].last(), "a type that does not last");
      for (const v of fn.vars) if (v.zeroed && this.ts.isCopy(v.type)) this.report(fn, fn.blocks[0].last(), "what is copied is not cleared: v" + v.id + " " + v.type.toString());
      const against = againstLanding(this.ts, fn);
      if (against !== null) this.report(fn, against, "the rules for far memory");
      this.setBeforeUse(fn);
    }
    for (const slot of this.reach.gaps) this.report(this.reach.fns[0], new Ins(Op.Nop, 0), "a class lacks " + slot.owner.name + "." + slot.name);
    const some = fns.filter(fn => fn.indirect && !fn.isElsewhere), indirect = new Set<Fn | null>(some);
    if (some.length > 0) for (const c of this.p.classes) if (some.length === 1 ? c.code === some[0] : indirect.has(c.code)) this.dispatch(c, c.code!);
  }
}
