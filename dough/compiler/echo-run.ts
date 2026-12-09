"use dough";
// Runs a function for `echo.ts`. What is open turns out so that it gets far.
import { bitsOf, bitsOf32, floatOf, floatOf32, getenv, i64, int, mulHigh, u64, wrapI64, wrapU64 } from "dough";
import { instruction } from "./dump.ts";
import { MORE, Store } from "./echo-memory.ts";
import { Cell, Kind, Thing, Trapped, Undecided, Val, World } from "./echo-world.ts";
import { Facts, Writes } from "./facts.ts";
import { B, Block, Fn, Ins, Op, VK, Var } from "./ir.ts";
import { isOfValues, Memory } from "./reads.ts";
import { STAGED } from "./stages.ts";
import { TK, Type } from "./types.ts";

const STEPS = 4000, STEPS_INSIDE = 1500, DEEPEST = 30;
const OF_NUMBERS = "typedApart truncated single ctz64 popcount clz64 addressHash holdsAddress".split(" ");


export const enum End {
  Done,
  Trapped,
  Undecided,
}

export class Run extends Store {
  end = End.Done;
  why = "";
  steps = 0;
  /** How many events there had been at each choice between two ways that come to the same. */
  readonly chosen: int[] = [];
  private readonly strayed = new Set<string>();
  private throws = 0;

  constructor(
    w: World,
    facts: Facts,
    private readonly reads: Memory,
    private here: Block,
    /** False: not the first. */
    private readonly choices: Own<boolean[]>,
    private readonly other: Run | null,
    /** How often all runs have come by. */
    private readonly visits: Gc<Map<Block, int>>,
  ) {
    super(w, facts);
  }

  protected number(v: Var): number {
    const open = this.get(v);
    if (open.kind === Kind.Open && open.type.kind === TK.Int) this.aim(v, open);
    return this.w.numberWithin(this.get(v), -Infinity, Infinity);
  }

  /** What the end of the block goes by if `v` is `n`, as far as that only takes arithmetic. */
  private endsWith(v: Var, n: number): number | null {
    const found = new Map<Var, number>().set(v, n), all = this.here.ins;
    const of = (x: Var | null): number => (x === null ? NaN : (found.get(x) ?? (x.kind === VK.Const ? x.num : this.values.get(x)?.itself().kind === Kind.Number ? this.values.get(x)!.itself().num : NaN)));
    for (const ins of all.slice(all.indexOf(this.last!) >>> 0)) {
      if (ins.dst === null || !((ins.a !== null && found.has(ins.a)) || (ins.b !== null && found.has(ins.b)))) continue;
      const x = of(ins.a), y = of(ins.b), isWhole = Number.isSafeInteger(x) && Number.isSafeInteger(y) && ins.sub !== B.Div && ins.sub !== B.Pow && (y !== 0 || ins.sub <= B.Mul || ins.sub >= B.And);
      if (ins.op === Op.Mov || (ins.op === Op.Conv && !ins.wraps)) found.set(ins.dst, x);
      else if (ins.op === Op.Un && (ins.sub === B.Not || ins.sub === B.ToInt32)) found.set(ins.dst, ins.sub === B.Not ? 1 - x : x | 0);
      else if (ins.op === Op.Bin && isWhole && ins.sub <= B.UShr) found.set(ins.dst, ofIntegers(ins.sub, x, y));
      else if (ins.op === Op.Bin && isWhole && ins.sub >= B.Lt) found.set(ins.dst, Number(holds(ins.sub, x, y)));
    }
    const end = this.here.last();
    return end.op === Op.Br || end.op === Op.Switch ? (found.get(end.a!) ?? null) : null;
  }

  private aim(v: Var, open: Val): void {
    const w = this.w, numbers = this.here.ins.flatMap(ins => (ins.b?.kind === VK.Const ? [ins.b!.num, ins.b!.num - 1, ins.b!.num + 1] : []));
    if (this.endsWith(v, open.type.lo) === null) return;
    const end = this.here.last(), wanted = end.op === Op.Br ? Number(this.prefersYes(end)) : this.someCase(end);
    if (end.op === Op.Switch) numbers.push(wanted, wanted + 1, wanted - 1);
    for (let tries = 0; tries < 20 && open.kind === Kind.Open; tries++) {
      const n = numbers.length > 0 && w.chance(0.5) ? numbers[w.below(numbers.length) as int] : w.between(open.type.lo, open.type.hi);
      if (Number.isInteger(n) && n >= open.type.lo && n <= open.type.hi && this.endsWith(v, n) === wanted && w.narrow(open, n, n)) w.decide(open);
    }
  }

  /** The usual way most of the time, or else the one that has been taken less. */
  private prefersYes(end: Ins): boolean {
    const yes = end.to!, no = end.other!, [x, y] = [this.visits.get(yes) ?? 0, this.visits.get(no) ?? 0];
    if (yes.cold !== no.cold) return no.cold === this.w.chance(this.w.usually);
    return this.w.chance(x === y ? 0.5 : x < y ? 0.8 : 0.2);
  }

  private someCase(end: Ins): number {
    const [i, k] = [this.w.below(end.cases.length) as int, this.w.below(end.cases.length) as int];
    return end.cases[(this.visits.get(end.targets[i]) ?? 0) < (this.visits.get(end.targets[k]) ?? 0) ? i : k];
  }

  private wanted(ins: Ins): boolean {
    const end = this.here.last();
    let at: Ins | undefined = ins, isDenied = false;
    for (let left = 5; at !== undefined && at.dst !== end.a; left--) {
      const v: Var | null = at.dst;
      at = this.here.ins.find(each => left > 0 && (each.a === v || each.b === v) && each.dst?.type.kind === TK.Bool);
      if (at?.op === Op.Un) isDenied = !isDenied;
    }
    return end.op !== Op.Br || at === undefined ? this.w.chance(0.6) : this.prefersYes(end) !== isDenied;
  }

  private compare(ins: Ins): boolean {
    const w = this.w, wanted = this.wanted(ins), x = this.get(ins.a!), y = this.get(ins.b!), op = ins.sub;
    if (ins.a!.type.isWord64()) return ins.a!.type.kind === TK.U64 ? holds(op, Number(w.decide(x).word > w.decide(y).word), Number(w.decide(x).word < w.decide(y).word)) : holds(op, Number(wrapI64(w.decide(x).word) > wrapI64(w.decide(y).word)), Number(wrapI64(w.decide(x).word) < wrapI64(w.decide(y).word)));
    if (!ins.a!.type.isNumber() && !ins.a!.type.isRaw) return w.areSame(x, y, wanted === (op === B.Eq)) === (op === B.Eq);
    if (op === B.Inside && wanted) w.numberWithin(y, w.numberWithin(x, 0, y.kind === Kind.Open ? 9 : y.num - 1) + 1, Infinity);
    const open = x.kind === Kind.Open ? x : y, given = open === x ? this.number(ins.b!) : x.num;
    const isLess = ((op === B.Lt || op === B.Le) === wanted) === (open === x), isSame = op >= B.Eq ? wanted === (op === B.Eq) : (op === B.Le || op === B.Ge) === wanted && w.chance(0.3);
    const apart = (op === B.Le || op === B.Ge) === wanted ? 0 : 1;
    if (op < B.Eq && Number.isInteger(given) && Math.abs(given) < 2 ** 52 && w.narrow(open, isLess ? -Infinity : given + apart, isLess ? given - apart : Infinity)) return wanted;
    if (isSame) w.numberWithin(open, given, given);
    else if (op < B.Eq) w.numberWithin(open, isLess ? given - 7 : given + 1, isLess ? given - 1 : given + 7);
    return holds(op, this.number(ins.a!), this.number(ins.b!));
  }

  private lowOf(v: Var): i32 {
    const n = this.number(v);
    return Math.abs(n) > 2 ** 53 && v.type.kind === TK.Int ? this.get(v).low : n | 0;
  }

  private binary(ins: Ins): Val {
    const w = this.w, op = ins.sub, t = ins.a!.type;
    if (op >= B.Lt) return w.truth(this.compare(ins));
    if (t.isWord64()) return w.word(ofWords(ins, w.decide(this.get(ins.a!)).word, w.decide(this.get(ins.b!)).word), t);
    if (op === B.And && ins.b!.kind === VK.Const && w.chance(0.4)) w.numberWithin(this.get(ins.a!), ins.b!.num, ins.b!.num + 3);
    const x = this.number(ins.a!), y = this.number(ins.b!);
    if (t.kind === TK.Bool) return w.truth(op === B.And ? x + y === 2 : op === B.Or ? x + y > 0 : x !== y);
    if (t.kind !== TK.Int) return w.number(op === B.Add ? x + y : op === B.Sub ? x - y : op === B.Mul ? x * y : op === B.Div ? x / y : undecided("of fractions"));
    if (Math.abs(x) > 2 ** 53 || Math.abs(y) > 2 ** 53) throw new Undecided("too large");
    if (y === 0 && (op === B.IDiv || op === B.Mod || op === B.FloorDiv)) throw new Trapped("division by zero");
    const made = w.number(0 + ofIntegers(op, x, y));
    made.low = op === B.Mul ? Math.imul(x, y) : op === B.Add ? ((x | 0) + (y | 0)) | 0 : ((x | 0) - (y | 0)) | 0;
    return made;
  }

  private unary(ins: Ins): Val {
    const w = this.w, t = ins.a!.type;
    if (t.isWord64()) return w.word(ins.sub === B.Neg ? wrapU64(0n - w.decide(this.get(ins.a!)).word) : ins.sub === B.BitNot ? wrapU64(~w.decide(this.get(ins.a!)).word) : u64(undecided("of a word") | 0), t);
    if (ins.sub === B.Not && this.get(ins.a!).kind === Kind.Open) w.test(this.get(ins.a!), w.ts.no, this.wanted(ins));
    const x = this.number(ins.a!);
    return ins.sub === B.Not ? w.truth(x === 0) : w.number(ins.sub === B.BitNot ? -x - 1 : ins.sub === B.Neg ? (t.kind === TK.Int ? 0 - x : -x) : ins.sub === B.Abs ? Math.abs(x) : this.lowOf(ins.a!));
  }

  private stageOf(thing: Thing, isFinal: boolean = false): Cell {
    const key = this.facts.p.stages?.changes().key ?? -1;
    return new Cell(thing, isFinal ? "final" : "stage", this.w.ts.range(0, 65535), w => !isFinal && w.keys.has(key));
  }

  private is(ins: Ins): boolean {
    const w = this.w, v = this.get(ins.a!), wanted = this.wanted(ins), staged = [ins.ty!, ...ins.ty!.members].find(m => m.cls?.isStage === true)?.cls ?? null;
    if (ins.name === "exact") return w.answer("exact " + ins.ty!.id + w.decide(v).describe(), true, Number(wanted));
    if (staged === null) return w.test(v, ins.ty!, wanted);
    if (!w.test(v, this.facts.p.staged!.type!, wanted)) return w.is(v, ins.ty!) === true && v.itself().thing === null;
    return w.test(this.read(this.stageOf(this.thingIn(v).thing!, !staged.isPassing), false), w.ts.range(staged.cid, staged.lastCid), wanted);
  }

  private converted(ins: Ins): Val {
    const w = this.w, from = ins.a!.type, to = ins.dst!.type, v = this.get(ins.a!);
    if (to.isWord64() && !from.isWord64() && !Number.isSafeInteger(this.number(ins.a!))) throw new Undecided("too large");
    if (to.isWord64()) return from.isWord64() ? w.word(w.decide(v).word, to) : w.word(wrapU64(i64(this.number(ins.a!) as int)), to);
    if (from.isWord64()) {
      const word = w.decide(v).word, whole = from.kind === TK.U64 ? Number(word) : Number(wrapI64(word));
      if (to.kind === TK.Int && !ins.wraps && !(whole >= to.lo && whole <= to.hi)) throw new Trapped("out of range");
      return w.number(to.kind === TK.Int && ins.wraps ? wrapped(int(word & 0xffffffffn) | 0, to) : whole);
    }
    if (to.kind === TK.F32 || (to.isRaw && to !== w.ts.raw64)) return w.number(Math.fround(this.number(ins.a!)));
    if (ins.wraps && to.kind === TK.Int) return w.is(w.decide(v), to) === true ? v.itself() : w.number(wrapped(this.lowOf(ins.a!), to));
    if (to.kind === TK.Ref || to.kind === TK.Slice || to.kind === TK.Fn || to.kind === TK.Iface || to.isRaw || w.test(v, to.cls?.isStage === true ? this.facts.p.staged!.type! : to, true)) return v.itself();
    if (from.kind === TK.F64 && to.kind === TK.Int && Object.is(v.itself().num, -0)) return w.number(0);
    throw new Trapped("not a " + to.toString());
  }

  private bytes(ins: Ins, size: int): Val | null {
    const w = this.w, view = this.thingIn(this.get(ins.args[0])), at = this.inside(view, this.get(ins.args[1]), size);
    let all: u64 = ins.dst !== null ? 0n : size === 8 ? w.decide(this.get(ins.args[2])).word : u64(this.number(ins.args[2]) >>> 0);
    for (let i = 0; i < size; i++) {
      const cell = this.elementOf(view.thing!, at + i, ins.args[0].type);
      if (ins.dst === null) this.write(cell, w.number(int((all >> u64(i * 8)) & 255n)));
      else all |= wrapU64(u64(w.numberWithin(this.read(cell, false), 0, 255) >>> 0) << u64(i * 8));
    }
    return ins.dst === null ? null : size === 8 ? w.word(all, ins.dst.type) : w.number(int(all));
  }

  /** Vectors go by how they have been computed. */
  private lanes(ins: Ins, given: Val[]): Val | null {
    const count = ins.name === "v_loadBlock" ? 16 : given[2].num, at = this.inside(this.thingIn(given[0]), given[1], count);
    let all = ins.name;
    for (let i = 0; i < count && i < 64; i++) {
      const cell = this.elementOf(given[0].thing!, at + i, ins.args[0].type);
      if (ins.dst === null) this.write(cell, this.w.at("lane " + i + given[3].describe(), cell.type));
      else all += " " + this.w.decide(this.read(cell, false)).describe();
    }
    return ins.dst === null ? null : this.w.at(all, ins.dst.type);
  }

  private primitive(ins: Ins): Val | null {
    const w = this.w, name = ins.name, arg = (i: int): Val => this.get(ins.args[i]), n = (i: int): number => this.number(ins.args[i]), word = (i: int): u64 => w.decide(arg(i)).word;
    const used = (): Cell => new Cell(this.thingIn(arg(0)).thing!, "used" + this.throws, w.ts.range(0, 4000), () => false);
    if (name.startsWith("stays")) return w.truth(this.choose(true));
    if (["load16", "load32", "load64", "store16", "store32", "store64"].includes(name)) return this.bytes(ins, name.endsWith("16") ? 2 : name.endsWith("32") ? 4 : 8);
    switch (name) {
      case "tail": {
        if (w.decide(arg(0)).kind === Kind.Text) {
          const units = w.decide(w.at("units of " + arg(0).text + ins.dst!.type.id, ins.dst!.type));
          units.thing!.isFrozen = true;
          return units;
        }
        const owner = this.thingIn(arg(0)).thing!;
        const cell = new Cell(owner, "tail", ins.dst!.type, () => false);
        return owner.isNew ? this.read(cell, true) : w.decide(this.read(cell, true));
      }
      case "atLeast":
        if (n(1) > 0) this.inside(this.thingIn(arg(0)), w.number(0), n(1));
        return arg(0);
      case "bytesOf":
      case "unitsOf":
        return w.refer(Kind.View, this.thingIn(arg(0)).thing!, arg(0).num, this.lengthOf(arg(0)));
      case "typedSub": {
        const whole = this.thingIn(arg(0));
        return w.refer(Kind.View, whole.thing!, this.inside(whole, arg(1), w.numberWithin(arg(2), 0, 24)), arg(2));
      }
      case "windowAt":
        return w.refer(Kind.View, this.thingIn(arg(0)).thing!, n(1));
      case "stackUsed":
        return this.read(used(), false);
      case "stackInUse":
        return this.write(used(), arg(1));
      case "stackIsLow":
        return w.truth(w.answer("low", true, (1 - w.usually) / 4));
      case "enterStage":
        return this.write(this.stageOf(this.thingIn(arg(0)).thing!), w.number(STAGED + ins.stage));
      case "vecReserve":
        return null;
      case "vecPush": {
        const list = this.thingIn(arg(0)).thing!, length = w.numberWithin(this.lengthOf(arg(0)), 0, 9);
        this.write(this.elementOf(list, length, list.type), arg(1));
        return this.write(new Cell(list, "#", w.ts.len, () => false), w.number(length + 1));
      }
      case "orNaN":
        return w.decide(this.get(ins.args[0])).kind === Kind.Unit ? w.number(NaN) : arg(0);
      case "bitOf":
      case "toFloat":
      case "rawOf32":
      case "floatOf32":
        return w.number(name.endsWith("32") ? floatOf32(n(0) >>> 0) : n(0));
      case "bitsOf32":
        return w.number(bitsOf32(Math.fround(n(0))));
      case "bitsOf":
        return w.word(bitsOf(n(0)), ins.dst!.type);
      case "rawOf":
      case "floatOf":
        return w.number(floatOf(word(0)));
      case "mulHigh":
        return w.word(mulHigh(word(0), word(1)), ins.dst!.type);
      case "sameWord":
        return w.truth(w.areSame(arg(0), arg(1), this.wanted(ins)));
      case "sqrt":
      case "floor":
      case "ceil":
      case "trunc":
      case "round":
      case "clz32":
        return w.number(name === "sqrt" ? Math.sqrt(n(0)) : name === "floor" ? Math.floor(n(0)) : name === "ceil" ? Math.ceil(n(0)) : name === "trunc" ? Math.trunc(n(0)) : name === "round" ? Math.round(n(0)) : Math.clz32(n(0)));
    }
    const given = ins.args.map(v => w.decide(this.get(v)));
    if (w.hasNewLanes && name.startsWith("v_") && name !== "v_has") throw new Undecided("lanes");
    if (OF_NUMBERS.includes(name) || (name.startsWith("v_") && ins.dst !== null && !name.startsWith("v_load"))) return w.at(name + given.map(v => v.describe()).join(), ins.dst!.type);
    if (name.startsWith("v_load") || name.startsWith("v_store")) return this.lanes(ins, given);
    if (name.startsWith("v_")) throw new Undecided(name);
    const writes = new Writes();
    this.reads.noteWrites(ins, writes);
    this.happens(name, given, writes);
    return ins.dst === null ? null : this.copied(w.at("result" + this.events.length, ins.dst.type));
  }

  /** False if it throws. */
  private call(ins: Ins): boolean {
    const given = ins.args.map(v => this.copied(this.get(v)));
    if (ins.a !== null) given.push(this.get(ins.a));
    const isRemainder = ins.fn?.name === "$modulo" || ins.fn?.name === "$remainder";
    const known = ins.op !== Op.Call ? null : isRemainder ? this.w.number(this.number(ins.args[0]) % this.number(ins.args[1])) : isOfValues(ins.fn!) ? this.w.at(ins.fn!.name + given.map(v => this.spelled(v)).join(), ins.fn!.ret!) : this.entered(ins.fn!, given);
    if (known !== null && ins.dst !== null) this.set(ins.dst, known);
    if (known !== null) return true;
    this.happens("call " + (ins.fn?.name ?? ins.slot?.name ?? ""), given, this.facts.writesBehind(ins));
    if (ins.throws && this.w.answer("throws" + this.events.length, true, 1 - this.w.usually)) return ++this.throws < 0;
    if (ins.dst?.type.kind === TK.Never) throw new Trapped("does not return");
    if (ins.dst !== null) this.set(ins.dst, this.copied(this.w.at("result" + this.events.length, ins.dst.type)));
    return true;
  }

  /** What a function returns, if that is all that it does this time. */
  private entered(fn: Fn, given: Val[]): Val | null {
    const onlyReads = this.reads.readsOf(fn) !== null;
    if (fn.blocks.length === 0 || fn.resumable) return null;
    if (this.depth === DEEPEST) throw new Undecided("long");
    const { here, values, homes, steps, limit, depth } = this;
    this.values = new Map<Var, Val>();
    this.homes = new Map<Var, Cell>();
    if (depth === 0) this.limit = steps + STEPS_INSIDE;
    this.depth++;
    try {
      for (let i = 0; i < given.length; i++) this.set(fn.params[i], given[i]);
      this.from(fn.blocks[0]);
      return this.result;
    } catch (e) {
      if (onlyReads || !(e instanceof Undecided) || e.message !== MORE) throw e;
      return null;
    } finally {
      if (depth === 0) this.steps = steps;
      this.here = here;
      this.values = values;
      this.homes = homes;
      this.limit = limit;
      this.depth = depth;
    }
  }

  private limit = STEPS;
  private result: Val | null = null;

  private made(ins: Ins): Val {
    if (ins.dst!.type.cls === null) throw new Undecided("a new " + ins.dst!.type.toString());
    const t = ins.dst!.type, thing = this.fresh(t), tail = t.cls!.tail;
    if (ins.stage !== 0) this.write(this.stageOf(thing), this.w.number(STAGED + ins.stage));
    if (ins.final !== 0) this.write(this.stageOf(thing, true), this.w.number(STAGED + ins.final));
    if (tail === null) return this.w.refer(Kind.Thing, thing);
    const rest = this.fresh(tail.type);
    if (ins.a !== null) this.write(new Cell(rest, "#", this.w.ts.len, () => false), this.get(ins.a));
    this.write(new Cell(thing, "tail", tail.type, () => false), this.w.refer(Kind.Thing, rest));
    return this.w.refer(Kind.Thing, thing);
  }

  private computed(ins: Ins): Val | null {
    switch (ins.op) {
      case Op.Nop:
      case Op.Drop:
      case Op.Touch:
      case Op.Assume:
        return null;
      case Op.Mov:
        return this.copied(this.get(ins.a!));
      case Op.Conv:
        return this.converted(ins);
      case Op.Load:
      case Op.MoveOut:
        return this.copied(this.valueAt(ins));
      case Op.Store:
      case Op.MoveIn: {
        const cell = this.find(ins.place!, false), v = this.copied(this.get(ins.a!)), elements = ins.place!.projs.at(-1)?.from;
        if (cell === null && ins.place!.deref) throw new Undecided("through an address");
        if (cell === null) this.set(ins.place!.base, v);
        else this.write(cell, elements !== undefined && cell.type.kind === TK.Int && ins.a!.type.kind === TK.Int && !this.w.ts.isSubtype(ins.a!.type, cell.type) ? this.w.number(wrapped(this.lowOf(ins.a!), cell.type)) : v);
        return null;
      }
      case Op.Borrow: {
        const v = this.thingIn(this.valueAt(ins));
        return this.w.refer(Kind.View, v.thing!, v.num, v.count);
      }
      case Op.Addr:
        return this.addressOf(ins.place!);
      case Op.Len:
        return this.lengthOf(this.thingIn(this.valueAt(ins)));
      case Op.Zero:
        return this.zero(ins.dst!.type);
      case Op.Bin:
        return this.binary(ins);
      case Op.Un:
        return this.unary(ins);
      case Op.Is:
        return this.w.truth(this.is(ins));
      case Op.New:
        return this.made(ins);
      case Op.Prim:
        return this.primitive(ins);
      case Op.Catch:
        return ins.dst === null ? null : (this.thrown ?? this.w.at("thrown" + this.events.length, ins.dst.type));
      default:
        throw new Undecided("operation " + ins.op);
    }
  }

  /** The rare way of a test whether an index is inside is right for any index. It may be taken where the other run has taken it. */
  private goesOn(end: Ins, holds: boolean): boolean {
    if (!end.other!.cold || this.depth > 0) return holds;
    const way = this.events.length + " " + end.other!.id;
    if (!holds) this.strayed.add(way);
    const isFree = holds && this.other?.strayed.has(way) === true && this.here.ins.some(ins => ins.dst === end.a && ins.sub === B.Inside);
    return isFree ? this.choose(false) : holds;
  }

  private choose(first: boolean): boolean {
    return first !== (this.choices.at(this.chosen.push(this.events.length) - 1) === false);
  }

  /** Null at the end. */
  private after(ins: Ins): Block | null {
    const w = this.w;
    if (ins.op === Op.Jmp) return ins.to;
    if (ins.op === Op.Br) return this.goesOn(ins, w.test(this.get(ins.a!), w.ts.yes, this.prefersYes(ins))) ? ins.to : ins.other;
    if (ins.op === Op.Trap) throw new Trapped(ins.name);
    if (ins.op === Op.Switch) {
      const usual = this.someCase(ins);
      return ins.targets.at(ins.cases.indexOf(w.numberWithin(this.get(ins.a!), usual, usual)) >>> 0) ?? ins.other;
    }
    if (ins.op === Op.Throw && ins.handler !== null) {
      this.thrown = this.get(ins.a!);
      return ins.handler;
    }
    if (this.depth > 0 && ins.op === Op.Ret) this.result = ins.a === null ? this.zero(w.ts.undef) : this.get(ins.a);
    else this.happens(ins.op === Op.Ret ? "return" : "throw", ins.a === null ? [] : [this.get(ins.a)], null);
    return null;
  }

  private step(): Block | null {
    for (const ins of this.here.ins) {
      if (ins.op >= Op.Jmp) return this.after(ins);
      this.last = ins;
      if (ins.op < Op.Call || ins.op > Op.CallValue) {
        const v = this.computed(ins);
        if (ins.dst !== null && v !== null) this.set(ins.dst, v);
        this.trace?.push(" ".repeat(this.depth * 2) + instruction(ins) + " => " + (v === null ? "" : v.describe() + " " + v.itself().type.toString()));
      } else if (!this.call(ins)) {
        this.thrown = null;
        if (ins.handler === null) this.happens("passes on", [], null);
        return ins.handler;
      }
    }
    throw new Undecided("no end");
  }

  private thrown: Val | null = null;
  private last: Ins | null = null;
  readonly trace: Gc<string[]> | null = getenv("DOUGH_ECHO_TRACE") === undefined ? null : [];

  private from(entry: Block): void {
    for (let next: Block | null = entry; next !== null; next = this.step()) {
      this.here = next;
      this.visits.set(next, (this.visits.get(next) ?? 0) + 1);
      if ((this.steps += next.ins.length) > this.limit) throw new Undecided("long");
    }
  }

  go(params: Var[]): Run {
    for (const [i, v] of params.entries()) this.set(v, this.w.at("parameter" + i, v.type));
    try {
      this.from(this.here);
    } catch (e) {
      if (!(e instanceof Trapped || e instanceof Undecided)) throw e;
      this.end = e instanceof Trapped && this.last?.isEarly !== true ? End.Trapped : End.Undecided;
      this.why = e.message;
    }
    return this;
  }
}

function undecided(why: string): number {
  throw new Undecided(why);
}

function holds(op: B, x: number, y: number): boolean {
  return op === B.Lt ? x < y : op === B.Le ? x <= y : op === B.Gt ? x > y : op === B.Ge ? x >= y : op === B.Eq ? x === y : op === B.Ne ? x !== y : x >= 0 && x < y;
}

function wrapped(low: i32, to: Type): number {
  const bits = to.hi <= 255 && to.lo >= -128 ? 24 : to.hi <= 65535 && to.lo >= -32768 ? 16 : 0;
  return to.lo < 0 ? (low << bits) >> bits : (low << bits) >>> bits;
}

function ofIntegers(op: B, x: number, y: number): number {
  if (op >= B.And && op <= B.Xor) {
    const [a, b] = [i64(x as int), i64(y as int)];
    return Number(op === B.And ? a & b : op === B.Or ? a | b : a ^ b);
  }
  if (op <= B.Mul) return op === B.Add ? x + y : op === B.Sub ? x - y : x * y;
  if (op <= B.UShr) return op === B.Mod ? x % y : op === B.Shl ? x << y : op === B.Shr ? x >> y : op === B.UShr ? x >>> y : undecided("of integers");
  return op === B.IDiv ? (x - (x % y)) / y : op === B.FloorDiv ? (x - (((x % y) + y) % y)) / y : op === B.IMul ? Math.imul(x, y) : op === B.Min ? Math.min(x, y) : Math.max(x, y);
}

function ofWords(ins: Ins, x: u64, y: u64): u64 {
  const op = ins.sub;
  if (op === B.Shl || (op === B.Shr && ins.a!.type.kind === TK.U64)) return y > 63n ? 0n : op === B.Shl ? wrapU64(x << y) : x >> y;
  if (op > B.Mul && (op < B.And || op > B.Xor)) throw new Undecided("of words");
  return op === B.Add ? wrapU64(x + y) : op === B.Sub ? wrapU64(x - y) : op === B.Mul ? wrapU64(x * y) : op === B.And ? x & y : op === B.Or ? x | y : x ^ y;
}
