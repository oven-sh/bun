"use dough";
import { getenv } from "dough";
import { instruction } from "./dump.ts";
import { Guest, isHosted } from "./guest.ts";
import { countDefinitions, Inliner } from "./inline.ts";
import { B, Block, Fn, Ins, Op, PK, Place, Proj, VK, Var, whereIs } from "./ir.ts";
import { Reach } from "./reach.ts";
import { shapeOf, Sights } from "./sights.ts";
import { eachOperand } from "./template.ts";
import { TK, Type, Types } from "./types.ts";

const MOST = 3000, SMALL = 60;
const READS = [Op.Load, Op.Borrow, Op.MoveOut];

export function givesAway(fn: Fn): boolean {
  return fn.module.isLib && !fn.name.startsWith("$given") && ["$give", "$copy", "$outList"].some(name => fn.name.startsWith(name));
}

function isCopying(ins: Ins): boolean {
  return ins.op === Op.Mov || ins.op === Op.Conv;
}

function indicesIn(place: Place): int {
  return place.projs.filter(step => step.kind === PK.Index).length;
}

class Impossible extends Error {}

/** A copy of a function, in which some variables have what JavaScript has given, and not a copy of it. */
class Version {
  /** With the types that they had. */
  private readonly marked = new Map<Var, Type>();
  private readonly defs = new Map<Var, Gc<Ins[]>>();
  private readonly ts: Types;
  private readonly sights: Sights;
  private out: Ins[] = [];
  private at: Ins;
  /** It goes through the same again and again. */
  repeats = false;

  constructor(
    private readonly all: Seeing,
    readonly copy: Fn,
    private readonly given: int[],
  ) {
    this.ts = all.g.p.types;
    this.sights = all.g.border.sights;
    this.at = copy.blocks[0].last();
  }

  stop(): string {
    return this.copy.name + instruction(this.at);
  }

  has(v: Var | null): boolean {
    return v !== null && this.marked.has(v);
  }

  private each(visit: (ins: Ins, b: Block) => void): void {
    for (const b of this.copy.blocks) for (const ins of b.ins) visit(ins, b);
  }

  /** So far it has nothing but null and the like. */
  private isBlank(v: Var, within: Var[]): boolean {
    const isFrom = (a: Var): boolean => !this.sights.isTree(a.type) || this.has(a) || within.includes(a) || this.isBlank(a, [...within, v]);
    return v.kind !== VK.Param && v.kind !== VK.Global && (this.defs.get(v) ?? []).every(def => (isCopying(def) ? isFrom(def.a!) : def.op === Op.Zero && v.zeroed));
  }

  private listBehind(v: Var): Var | null {
    const def = v.defs === 1 ? v.def : null;
    return def?.op === Op.Mov ? this.listBehind(def.a!) : def?.op === Op.Borrow && def.place!.isVar() ? def.place!.base : null;
  }

  private markedBy(ins: Ins): Var | null {
    const from = ins.a, givesView = this.sights.isSight(this.copy.ret!);
    if (isCopying(ins)) return this.has(from) ? ins.dst : this.has(ins.dst) && this.isBlank(from!, []) ? from : null;
    if (READS.includes(ins.op)) return this.has(ins.place!.base) ? ins.dst : null;
    if (ins.op === Op.Store || ins.op === Op.MoveIn) return ins.place!.isVar() && this.has(from) ? ins.place!.base : null;
    if (ins.op === Op.Ret) return givesView && this.isBlank(from!, []) ? from : null;
    if (ins.op === Op.Call) return ins.dst?.type.isView() === true && ins.args.some(a => this.has(a)) ? ins.dst : null;
    if (ins.op !== Op.Prim) return null;
    if (ins.name === "vecPush") return this.has(ins.args[1]) ? this.listBehind(ins.args[0]) : null;
    return ins.name === "asTree" || (ins.name === "vecPop" && this.has(ins.args[0])) ? ins.dst : null;
  }

  mark(): void {
    countDefinitions(this.copy);
    this.marked.clear();
    this.defs.clear();
    for (const i of this.given) this.marked.set(this.copy.params[i], this.copy.params[i].type);
    this.each(ins => {
      const v = ins.dst ?? (ins.place?.deref === false && (ins.op === Op.Store || ins.op === Op.MoveIn) ? ins.place.base : null);
      if (v !== null && !this.defs.has(v)) this.defs.set(v, []);
      if (v !== null) this.defs.get(v)!.push(ins);
    });
    for (let size = -1; size < this.marked.size; ) {
      size = this.marked.size;
      this.each(ins => {
        const v = this.markedBy(ins);
        if (v !== null && v.kind < VK.Param && this.sights.isTree(v.type)) this.marked.set(v, v.type);
      });
    }
  }

  // ── values that have views inside ──

  private isPack(v: Var | null): boolean {
    return v !== null && v.kind < VK.Param && v.type.kind === TK.Struct && this.ts.holdsView(v.type) && this.ts.isCopy(v.type);
  }

  carries(v: Var): boolean {
    return this.isPack(v) && (this.defs.get(v) ?? []).some(def => this.has(def.a) || (def.op === Op.Mov && def.a!.id < v.id && this.carries(def.a!)));
  }

  /** Each field becomes a variable. False if there are none. */
  unpack(): boolean {
    const kept = new Set<Var>(), parts = new Map<Var, Gc<Var[]>>();
    const isField = (ins: Ins): boolean => (ins.op === Op.Load || ins.op === Op.Store) && !ins.place!.deref && ins.place!.projs.length === 1;
    for (let size = -1; size < kept.size; ) {
      size = kept.size;
      this.each(ins => {
        const isMove = ins.op === Op.Mov && [ins.a!, ins.dst!].every(v => this.isPack(v) && !kept.has(v));
        if (isMove || ins.op === Op.Zero || ins.op === Op.FactDef) return;
        eachOperand(ins, v => void (!(isField(ins) && v === ins.place!.base) && kept.add(v)));
        if (ins.dst !== null) kept.add(ins.dst);
      });
    }
    for (const v of this.copy.vars.filter(each => this.isPack(each) && !kept.has(each) && this.defs.has(each))) parts.set(v, v.type.cls!.fields.map(f => this.temp(this.ts.fieldType(v.type, f))));
    for (const b of this.copy.blocks) {
      this.out = [];
      for (const ins of b.ins) {
        const to = ins.dst === null ? undefined : parts.get(ins.dst), inside = ins.place === null ? undefined : parts.get(ins.place.base);
        this.at = ins;
        if (to !== undefined) for (let i = 0; i < to.length; i++) if (ins.op === Op.Mov || !this.ts.holdsAddress(to[i].type)) this.emit(ins.op, to[i], ins.a === null ? null : parts.get(ins.a)![i]);
        if (inside !== undefined && isField(ins)) this.set(ins.dst ?? inside[ins.place!.projs[0].field!.index], ins.a ?? inside[ins.place!.projs[0].field!.index]);
        if (to === undefined && inside === undefined) this.out.push(ins);
      }
      b.ins = this.out.slice();
    }
    return parts.size > 0;
  }

  // ── whether it pays ──

  private findRepeats(): void {
    const loops = this.copy.blocks.filter(b => b.isLoop), depth = (b: Block): int => loops.filter(loop => loop.order <= b.order && b.order < loop.loopEnd).length;
    const since = new Map<Var, int>(), isLarge = [...this.marked.values()].some(t => this.sights.isLarge(t));
    for (let round = 0; round < 4; round++) {
      this.each((ins, b) => {
        const from = ins.place?.base ?? ins.a, isNew = from === null || indicesIn(ins.place ?? new Place(from, false, [], from.type)) > 0;
        if (this.has(ins.dst)) since.set(ins.dst!, Math.max(since.get(ins.dst!) ?? 0, isNew ? depth(b) : (since.get(from!) ?? 0)));
      });
    }
    this.each((ins, b) => {
      if (ins.place !== null && this.has(ins.place.base) && (indicesIn(ins.place) > 0 || !isLarge)) this.repeats ||= depth(b) - (since.get(ins.place.base) ?? 0) > indicesIn(ins.place);
      if (ins.op === Op.Call && !givesAway(ins.fn!)) this.repeats ||= ins.args.some(a => this.has(a) && depth(b) > (since.get(a) ?? 0) && this.sights.isList(shapeOf(a.type)));
    });
  }

  // ── what takes the place of the instructions ──

  private emit(op: Op, dst: Var | null, a: Var | null): Ins {
    const ins = new Ins(op, this.at.pos);
    ins.module = this.at.module;
    ins.site = this.at.site;
    ins.dst = dst;
    ins.a = a;
    this.out.push(ins);
    return ins;
  }

  private temp(t: Type): Var {
    return this.copy.vars[this.copy.vars.push(new Var(this.copy.vars.length, VK.Temp, t)) - 1];
  }

  private fit(v: Var, t: Type): Var {
    if (v.type === t) return v;
    const ins = this.emit(Op.Conv, this.temp(t), v);
    ins.checked = !this.ts.isSubtype(v.type, t);
    return ins.dst!;
  }

  private callOf(fn: Fn | null | undefined, args: Var[]): Var | null {
    if (fn == null || this.at.isInHole) throw new Impossible();
    const given = args.map((v, i) => this.fit(v, fn.params[i].type)), ins = this.emit(Op.Call, fn.ret!.isUnit() ? null : this.temp(fn.ret!), null);
    ins.fn = fn;
    ins.args = given;
    ins.throws = fn.throws;
    ins.handler = this.at.handler;
    return ins.dst;
  }

  private call(name: string, args: Var[]): Var | null {
    return this.callOf(this.sights.fns.get(name), args);
  }

  private where(): Var {
    const text = whereIs(this.at.askedIn ?? this.at.module ?? this.copy.module, this.at.askedIn === null ? this.at.pos : this.at.askedAt) + ": index out of bounds";
    return this.all.g.p.constant(this.ts.strLit(text), 0, text);
  }

  private set(dst: Var | null, v: Var | null): void {
    if (dst !== null) this.emit(Op.Mov, dst, this.fit(v!, dst.type));
  }

  private reach(place: Place, steps: int): Var {
    let at = place.base;
    for (const s of place.projs.slice(0, steps)) {
      if (s.kind === PK.Field) at = this.call("$get" + s.from.id + "_" + s.field!.index, [at])!;
      if (s.kind === PK.Index) at = this.call("$at" + s.from.elem!.id, [at, s.index!, this.where()])!;
    }
    return at;
  }

  /** For JavaScript. */
  private seen(v: Var): Var {
    if (this.has(v) || !this.sights.isTree(v.type)) return v;
    if (v.type.isView()) throw new Impossible();
    return this.call((this.all.isDraft ? "$made" : "$given") + v.type.id, [v])!;
  }

  /** For native code. */
  private own(v: Var): Var {
    const was = this.marked.get(v);
    if (was?.isView() === true || was?.kind === TK.Slice) throw new Impossible();
    return was === undefined ? v : this.call("$taken" + was.id, [v])!;
  }

  private store(place: Place, v: Var): void {
    const last = place.projs.at(-1);
    if (place.isVar()) return this.set(place.base, this.seen(v));
    if (last === undefined || last.kind === PK.Unbox) throw new Impossible();
    const o = this.reach(place, place.projs.length - 1);
    if (last.kind === PK.Field) this.call("$set" + last.from.id + "_" + last.field!.index, [o, this.seen(v)]);
    else this.call("$put" + last.from.elem!.id, [o, last.index!, this.where(), this.seen(v)]);
  }

  private access(ins: Ins, place: Place): void {
    if (ins.op === Op.Addr || (ins.op === Op.Borrow && !this.has(ins.dst))) throw new Impossible();
    if (READS.includes(ins.op)) this.set(ins.dst, this.reach(place, place.projs.length));
    else if (ins.op === Op.Len) this.set(ins.dst, this.call(shapeOf(place.type).elem!.isNumber() ? "$countNumbers" : "$count", [this.reach(place, place.projs.length)]));
    else if (ins.op === Op.Store || ins.op === Op.MoveIn) this.store(place, ins.a!);
  }

  private test(ins: Ins): void {
    const treesIn = (t: Type): Type[] => (t.kind === TK.Union ? t.members.slice() : [t]).filter(m => this.sights.isTree(m));
    const was = shapeOf(this.marked.get(ins.a!)!), asked = treesIn(ins.ty!);
    if (asked.length > 0 && asked.length < treesIn(was).length) {
      if (ins.ty!.kind === TK.Union) throw new Impossible();
      return this.set(ins.dst, this.callOf(this.sights.testOf(was, ins.ty!), [ins.a!]));
    }
    ins.ty = this.sights.seenAs(ins.ty!);
    this.out.push(ins);
  }

  private onList(ins: Ins): void {
    const [list, ...rest] = ins.args, items = shapeOf(this.marked.get(list)!).elem!.id;
    if (ins.name === "vecPush") this.call("$push" + items, [list, this.seen(rest[0])]);
    else if (ins.name === "vecPop") this.set(ins.dst, this.call("$pop" + items, [list, this.where()]));
    else if (ins.name === "vecSwap") this.call("$swapIn", [list, rest[0], rest[1], this.where()]);
    else if (ins.name === "vecTruncate") this.call("$cutTo", [list, rest[0]]);
    else if (ins.name !== "vecReserve") throw new Impossible();
  }

  private passOn(ins: Ins): void {
    const fn = ins.fn!, given = ins.args.map((_, i) => i).filter(i => this.has(ins.args[i]));
    if (givesAway(fn)) return this.set(ins.dst, ins.args[0]);
    if (this.all.canCopy(fn)) ins.fn = this.all.versionOf(fn, given);
    else ins.args = ins.args.map(a => this.own(a));
    this.out.push(ins);
  }

  private rewrite(ins: Ins): void {
    const a = ins.a, place = ins.place;
    let uses = this.has(ins.dst);
    eachOperand(ins, v => void (uses ||= this.has(v)));
    if (ins.op === Op.Prim && ins.name === "original" && !uses) throw new Impossible();
    if (!uses) return void this.out.push(ins);
    if (place !== null && this.has(place.base)) return this.access(ins, place);
    if (ins.op === Op.Drop) return;
    if (isCopying(ins) && (this.has(ins.dst) || !this.sights.isTree(ins.dst!.type))) return this.set(ins.dst, this.seen(a!));
    if (ins.op === Op.Is) return this.test(ins);
    if (ins.op === Op.Prim && (ins.name === "asTree" || ins.name === "original")) return this.set(ins.dst, ins.args[0]);
    if (ins.op === Op.Prim && this.has(ins.args[0]) && ins.name.startsWith("vec")) return this.onList(ins);
    if (ins.op === Op.Call && ins.args.some(v => this.has(v))) return this.passOn(ins);
    if (ins.op === Op.Zero && this.marked.get(ins.dst!)!.kind === TK.Array) return this.set(ins.dst, this.call("$noItems", []));
    if (ins.op === Op.Zero && ins.dst!.zeroed) return;
    if (ins.op === Op.Bin && (ins.sub === B.Eq || ins.sub === B.Ne) && ![a!, ins.b!].some(v => this.sights.isTree(v.type))) {
      const both = this.ts.union2(a!.type, ins.b!.type);
      [ins.a, ins.b] = [this.fit(a!, both), this.fit(ins.b!, both)];
      return void this.out.push(ins);
    }
    if (ins.op === Op.Ret && this.marked.get(a!)!.isView()) return void (this.emit(Op.Ret, null, this.fit(a!, this.copy.ret!)));
    const dst = ins.dst;
    if (dst !== null && this.has(dst)) ins.dst = this.temp(this.marked.get(dst)!);
    if (a !== null) ins.a = this.own(a);
    if (ins.b !== null) ins.b = this.own(ins.b);
    ins.args = ins.args.map(v => this.own(v));
    this.out.push(ins);
    if (ins.dst !== dst) this.set(dst, this.seen(ins.dst!));
  }

  /** What has been found out about a place may be over. */
  private doubt(ins: Ins): void {
    let from = ins.op === Op.Conv && !ins.wraps ? ins.a! : null;
    while (from?.def?.op === Op.Mov && from.defs === 1) from = from.def.a;
    if (from?.def == null || !READS.includes(from.def.op)) return;
    ins.checked ||= !this.ts.isSubtype(ins.a!.type, ins.dst!.type);
    ins.guards = false;
  }

  make(): void {
    this.findRepeats();
    this.each(ins => this.doubt(ins));
    if (this.copy.ret!.isView() && this.sights.isTree(this.copy.ret!)) this.copy.ret = this.sights.seenAs(this.copy.ret!);
    for (const v of this.marked.keys()) {
      const seen = this.sights.seenAs(v.type);
      if (seen === null || this.copy.ret === null) throw new Impossible();
      v.type = seen;
      v.own = false;
    }
    for (const b of this.copy.blocks.slice()) {
      this.out = [];
      for (const ins of b.ins.slice()) this.rewrite((this.at = ins));
      b.ins = this.out.slice();
      if (b.last().op === Op.Ret && b.last().a !== null && b.last().a!.type !== this.copy.ret) throw new Impossible();
    }
    for (const v of this.marked.keys()) v.zeroed = false;
    countDefinitions(this.copy);
  }
}

/**
 * `$asTree<T>(v)` takes an array or an object of JavaScript for a `T`. What gets that is inlined or copied, and asks the original for what it needs, which is tested then.
 * `$original(x)` is the value of JavaScript that a view stands for.
 */
export class Seeing {
  private readonly versions = new Map<string, Fn>();
  /** With what they are copies of. */
  readonly made = new Map<Fn, Fn>();
  private readonly repeating = new Set<Fn>();
  private waiting: [Fn, Fn, Version][] = [];
  /** It is only there to be drawn. */
  isDraft = false;
  private repeats = false;
  private hasVersions = false;
  /** What calls versions of other functions, and those that are only there to be drawn. */
  readonly inPieces = new Set<Fn>();
  readonly pieces: Fn[] = [];

  constructor(
    readonly g: Guest,
    private readonly reach: Reach,
    private readonly inliner: Inliner,
  ) {}

  canCopy(fn: Fn): boolean {
    return !isHosted(fn) && !fn.isCtor && !fn.isInit && !fn.resumable && !fn.isTable;
  }

  private callsItself(fn: Fn): boolean {
    const below = new Set<Fn>(this.reach.callees.get(fn)!.slice());
    for (const each of below) if (!isHosted(each)) for (const t of this.reach.callees.get(each)!) below.add(t);
    return below.has(fn);
  }

  private begin(fn: Fn, given: int[]): Version {
    const v = new Version(this, this.inliner.opened(fn, () => false), given.slice());
    for (let i = 0; i < fn.params.length; i++) v.copy.params[i].own = fn.params[i].own;
    const isWanted = (t: Fn): boolean => this.canCopy(t) && !givesAway(t) && (t.cpu & ~fn.cpu) === 0 && !t.cold && !this.callsItself(t);
    const pays = (call: Ins): boolean => call.fn!.size <= SMALL || this.g.border.sights.isTree(call.fn!.ret!) || call.args.some(a => v.carries(a));
    do v.mark();
    while (v.copy.vars.length <= MOST && (this.inliner.inlineInto(v.copy, call => call.args.some(a => v.has(a) || v.carries(a)) && pays(call) && isWanted(call.fn!)) || v.unpack()));
    if (v.copy.vars.length > MOST) throw new Impossible();
    return v;
  }

  versionOf(fn: Fn, given: int[]): Fn {
    const key = fn.id + ":" + given.join() + this.isDraft, known = this.versions.get(key);
    this.hasVersions = true;
    if (known !== undefined) return (this.repeats ||= this.repeating.has(known)), known;
    const made = new Fn(this.g.p.fns.length, fn.name, fn.module, fn.pos);
    this.g.p.fns.push(made);
    this.versions.set(key, made);
    this.waiting.push([fn, made, this.begin(fn, given)]);
    return made;
  }

  private finish(into: Fn, v: Version): void {
    const sights = this.g.border.sights;
    this.inliner.inlineInto(v.copy, call => call.fn!.inline && sights.fns.get(call.fn!.name) === call.fn && !(this.isDraft && sights.glanceOf(call.fn!) !== null));
    into.throws ||= this.isDraft;
    countDefinitions(v.copy);
    into.params = v.copy.params.slice();
    into.vars = v.copy.vars.slice();
    into.blocks = v.copy.blocks.slice();
    into.ret = v.copy.ret;
  }

  private enlist(fn: Fn, like: Fn): void {
    fn.checked = true;
    fn.throws = like.throws;
    fn.cpu = like.cpu;
    fn.cold = like.cold;
    fn.size = like.size;
    this.reach.fns.push(fn);
    this.reach.callees.set(fn, this.reach.callees.get(like)!.slice());
    this.made.set(fn, like);
  }

  /** 0: it cannot be done. 1: a copy is likely to pay. 2: it is not. */
  run(fn: Fn, isDraft: boolean): int {
    if (!fn.blocks.some(b => b.ins.some(ins => ins.op === Op.Prim && ins.name === "asTree"))) return 0;
    const known = new Set<string>(this.versions.keys());
    this.isDraft = isDraft;
    this.repeats = this.hasVersions = false;
    this.waiting = [];
    try {
      this.waiting.push([fn, fn, this.begin(fn, [])]);
      for (let i = 0; i < this.waiting.length; i++) this.waiting[i][2].make();
    } catch (e) {
      if (!(e instanceof Impossible)) throw e;
      if (getenv("DOUGH_DUMP") === "seeing") console.error(fn.name + ": " + this.waiting.map(w => w[2].stop()).join(";"));
      for (const key of [...this.versions.keys()]) if (!known.has(key)) this.versions.delete(key);
      return 0;
    }
    this.repeats ||= this.waiting.some(w => w[2].repeats);
    for (const [like, made, v] of this.waiting) {
      this.finish(made, v);
      if (made !== like) this.enlist(made, like);
      if (this.repeats) this.repeating.add(made);
      if (made !== like && isDraft) (made.noinline = true), this.pieces.push(made);
    }
    if (this.hasVersions) this.inPieces.add(fn);
    return this.repeats ? 1 : 2;
  }
}
