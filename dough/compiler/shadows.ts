"use dough";
import { isSame } from "./owners.ts";
import { Facts, Writes } from "./facts.ts";
import { countDefinitions } from "./inline.ts";
import { B, Block, Fn, Ins, MOST_STEPS, Op, PK, Place, Proj, VK, Var } from "./ir.ts";
import { eachNext, layOut } from "./order.ts";
import { Memory, Reads } from "./reads.ts";
import { waysOut } from "./sums.ts";
import { eachOperand } from "./template.ts";
import { TK, Type } from "./types.ts";

const LARGEST = 400, CALLS = 3, REGISTERS = 8;

/** `of + more` */
class Index implements Value {
  constructor(
    readonly of: Var,
    readonly more: int,
  ) {}
}

class Kept {
  /** And where they go from there. */
  readonly uses = new Map<Ins, Place>();
  readonly changes = new Set<Ins>();
  weight = 0;
  constructor(
    readonly name: string,
    readonly place: Place,
    /** Of the last step, if that is into an array. */
    readonly index: Index | null,
  ) {}

  isMovedBy(ins: Ins, op: Op): boolean {
    return ins.op === op && isSame(ins.place!, this.place);
  }

  isHeader(): boolean {
    return this.place.type.kind > TK.U64;
  }
}

function made(op: Op, dst: Var | null, a: Var | null, place: Place | null, like: Ins): Ins {
  const ins = new Ins(op, like.pos);
  ins.dst = dst;
  ins.a = a;
  ins.place = place;
  ins.module = like.module;
  ins.site = like.site;
  return ins;
}

/** Whoever gets to the loop gets to `ins`. */
function isSure(ins: Ins, head: Block): boolean {
  const at = head.ins.indexOf(ins);
  return at >= 0 && head.ins.slice(0, at).every(each => each.op < Op.New && each.op !== Op.Drop && !each.throws);
}

/**
 * A loop keeps the fields that it uses in variables too, and gets them again after what may change them. No C compiler knows what that is.
 * That a number is still there is for the prover to find. Where the elements of an array lie is taken from the variable at once.
 */
export class Shadows {
  private readonly set = new Set<Var>();
  private isReshaped = false;

  constructor(
    private readonly facts: Facts,
    private readonly memory: Memory,
  ) {}

  private hasElements(t: Type): boolean {
    return t.kind === TK.Array ? !this.facts.p.types.holdsSecret(t) : (t.kind === TK.Typed || t.kind === TK.Slice) && t.room === 0;
  }

  private indexOf(v: Var): Index | null {
    if (!this.set.has(v)) return v.addressed ? null : new Index(v, 0);
    const def = v.defs === 1 ? v.def! : null, isStep = def?.op === Op.Bin && def!.sub <= B.Sub && def!.b!.kind === VK.Const && Math.abs(def!.b!.num) < 65536;
    const from = def?.op === Op.Mov || isStep ? this.indexOf(def!.a!) : null;
    return from === null || !isStep ? from : new Index(from.of, from.more + ((def!.sub === B.Add ? def!.b!.num : -def!.b!.num) | 0));
  }

  /** In terms of what has been there before the loop, as far as possible. */
  private spelledOut(given: Place): Place {
    let place = given;
    for (let def = place.base.def; def !== null && this.set.has(place.base) && place.base.defs === 1; def = place.base.def) {
      if (def!.op === Op.Mov && def!.a!.type === place.base.type) place = new Place(def!.a!, place.deref, place.projs.slice(), place.type);
      else if (def!.op !== Op.Borrow || !place.deref || def!.place!.type.kind !== TK.Array || def!.dst!.type.kind !== TK.Ref) break;
      else if (def!.place!.projs.length + place.projs.length > MOST_STEPS) break;
      else place = new Place(def!.place!.base, def!.place!.deref, def!.place!.projs.concat(place.projs), place.type);
    }
    return place;
  }

  /** How many steps of `place` lead to what is worth keeping for `ins`, or -1. */
  private stepsOf(ins: Ins, place: Place, head: Block): int {
    const base = place.base, count = place.projs.length, typeAt = (i: int): Type => place.projs.at(i)?.from ?? place.type;
    const isView = !place.deref && base.type.kind === TK.Slice;
    let fields = place.projs.findIndex(s => s.kind !== PK.Field);
    if (fields < 0) fields = count;
    const t = typeAt(fields), next = place.projs.at(fields), isHere = !place.deref && base.addressed && t.kind === TK.Array;
    if (place.projs.some(s => s.field?.isGhost === true)) return -1;
    if (this.set.has(base) || base.kind === VK.Const || (base.kind === VK.Global ? base.checkedInit : base.zeroed || (base.defs === 0 && !isHere) || (!isHere && (base.addressed || !(place.deref || isView))))) return -1;
    if (fields === count && (t.isNumber() || t.isWord64() || t === this.facts.p.types.bool)) return ins.op === Op.Borrow || (count === 0 && place.deref) ? -1 : count;
    const goesOn = (i: int): boolean => this.hasElements(typeAt(i)) && (i < count || ins.op === Op.Len || (ins.op !== Op.Store && typeAt(i).kind !== TK.Array));
    if (isView) return count > 0 && goesOn(1) && this.indexOf(next!.index!) !== null && (count > 1 || isSure(ins, head)) ? 1 : -1;
    return goesOn(fields) && (fields > 0 || !place.deref || t.kind === TK.Array || t.kind === TK.Typed) ? fields : -1;
  }

  private readsOf(place: Place): Reads {
    const r = new Reads(), isList = place.type.kind === TK.Array, last = place.projs.at(-1);
    if (place.base.kind === VK.Global && !place.base.own) r.keys.add(place.base.index);
    r.isNothing = !isList && !(place.deref && place.projs.length === 0) && (place.base.kind !== VK.Global || place.base.own);
    for (const s of place.projs) {
      const f = s.field;
      if (f !== null && f.readonly && !f.owner.isValue) continue;
      if (f === null) r.arrays.add(this.facts.idOf(s.from) * 2 + 1);
      if (f !== null) r.keys.add(f.key);
      if (f !== null && f.shadow >= 0) r.keys.add(f.shadow);
      r.structs ||= f === null || f.owner.isValue;
      r.isNothing = false;
    }
    if (isList) r.arrays.add(this.facts.idOf(place.type) * 2);
    if ((last?.field ?? null) === null && place.base.kind !== VK.Global) r.owners.add(this.facts.idOf(place.type));
    r.variables = place.base.type.kind === TK.Ref || place.base.addressed;
    return r;
  }

  /** What a field or a variable has, no other has. */
  private isAboutAnother(ins: Ins, place: Place): boolean {
    const lists = ins.op !== Op.Prim ? [] : ins.args.filter((_, i) => ins.cases.at(i) === 2), mine = place.projs.at(-1)?.field ?? null;
    const isOther = (v: Var): boolean => v.defs === 1 && v.def?.op === Op.Borrow && (v.def!.place!.isVar() ? v.def!.place!.base !== place.base : ![mine, null].includes(v.def!.place!.projs.at(-1)?.field ?? null));
    if (place.type.kind !== TK.Array || lists.length === 0) return false;
    if (place.isVar()) return lists.every(v => v.defs === 1 && v.def?.op === Op.Borrow && !v.def!.place!.deref && v.def!.place!.base !== place.base);
    return mine !== null && lists.every(isOther) && place.projs.length === 1 && place.base.type.kind === TK.Class;
  }

  private candidates(fn: Fn, body: Block[], taken: Set<string>): Kept[] {
    const found = new Map<string, Kept>();
    this.set.clear();
    for (const b of body) for (const ins of b.ins) if (ins.dst !== null) this.set.add(ins.dst);
    for (const b of body) for (const ins of b.ins) for (const v of ins.op === Op.Mov || ins.op === Op.Conv ? [ins.a!] : ins.args) if (!this.facts.p.types.isCopy(v.type)) this.set.add(v);
    for (const b of body) for (const ins of b.ins) if ((ins.op === Op.MoveIn || ins.op === Op.Drop) && ins.a !== null) this.set.add(ins.a);
    for (const b of body) {
      const depth = body.filter(l => l.isLoop && l.order <= b.order && b.order < l.loopEnd).length;
      for (const ins of b.ins) {
        if (ins.place === null || ins.isStable || ins.init || ins.proven !== 0 || ins.op > Op.Len || (ins.op > Op.Borrow && ins.op < Op.Len)) continue;
        const place = this.spelledOut(ins.place), steps = this.stepsOf(ins, place, body[0]), base = place.base;
        if (steps < 0 || (fn.isCtor && base === fn.params[0])) continue;
        const way = place.projs.slice(0, steps), index = way.at(-1)?.kind === PK.Index ? this.indexOf(way[steps - 1].index!) : null;
        const name = (base.kind === VK.Global ? "g" : "") + base.id + (index === null ? way.map(s => "." + s.field!.key).join("") : "[" + index.of.id + ":" + index.of.num + "+" + index.more);
        if (!found.has(name)) found.set(name, new Kept(name, new Place(base, place.deref, way, place.projs.at(steps)?.from ?? place.type), index));
        const k = found.get(name)!;
        k.uses.set(ins, new Place(base, false, place.projs.slice(steps), place.type));
        if (!b.cold && (ins.op !== Op.Store || k.isHeader())) k.weight += depth * depth;
      }
    }
    const all = [...found.values()].filter(k => k.weight > 0 && !taken.has(k.name)), reads = all.map(k => this.readsOf(k.place));
    for (const b of all.length === 0 ? [] : body) {
      for (const ins of b.ins) {
        if (ins.op >= Op.Jmp || ((ins.op <= Op.Load || (ins.op >= Op.Zero && ins.op <= Op.Is)) && ins.dst?.addressed !== true)) continue;
        const w = new Writes();
        this.memory.noteWrites(ins, w);
        w.structs ||= ins.place !== null && ins.op !== Op.Borrow && ins.op !== Op.Addr && ins.place.type.kind >= TK.Struct;
        for (let i = 0; i < all.length; i++) {
          if (!reads[i].isChangedBy(w) || (all[i].uses.has(ins) && !all[i].isHeader()) || this.isAboutAnother(ins, all[i].place)) continue;
          all[i].changes.add(ins);
          if (all[i].isMovedBy(ins, Op.MoveOut) && !b.ins.slice(b.ins.indexOf(ins)).some(later => all[i].isMovedBy(later, Op.MoveIn))) all[i].weight -= 1000000;
          all[i].weight -= all[i].index !== null || (ins.throws && ins.handler !== null && body.includes(ins.handler)) ? 1000000 : b.cold ? 0 : 1;
        }
      }
    }
    const lasts = (k: Kept): boolean => k.changes.size === 0 || this.facts.leastLength(k.place.projs.at(-1)?.field!.key ?? k.place.base.index) === 0;
    const best = all.filter(k => k.weight > 0 && k.changes.size <= 2 * k.uses.size && (!k.isHeader() || lasts(k)));
    best.sort((a, b) => b.weight - a.weight);
    return best;
  }

  private newVar(fn: Fn, type: Type): Var {
    const v = new Var(fn.vars.length, VK.Temp, type);
    fn.vars.push(v);
    return v;
  }

  /** Sets `v` before the loop. If the loop may not get to an element that is not there, `v` is empty instead. Returns what leads into the loop now. */
  private fetchRow(fn: Fn, k: Kept, v: Var, before: Block, head: Block): Block {
    const p = this.facts.p, like = [...k.uses.keys()][0], enter = before.ins.pop()!, step = k.place.projs[0], { of, more } = k.index!;
    const add = (to: Block, op: Op, type: Type | null, a: Var | null, place: Place | null): Ins => {
      to.ins.push(made(op, type === null ? null : this.newVar(fn, type), a, place, like));
      return to.last();
    };
    const sum = (to: Block, a: Var, b: int): Var => {
      add(to, Op.Bin, p.types.int, a, null).b = p.constant(p.types.range(b, b), b, "");
      return to.last().dst!;
    };
    const fetch = (to: Block, into: Var): void => {
      const row = new Place(k.place.base, false, [new Proj(PK.Index, null, sum(to, of, more), step.from, step.type)], step.type);
      to.ins.push(made(step.type.kind === TK.Slice ? Op.Load : Op.Borrow, into, null, row, like));
    };
    if ([...k.uses.keys()].some(ins => isSure(ins, head))) {
      fetch(before, v);
      before.ins.push(enter);
      return before;
    }
    const [next, there, missing, after] = [0, 1, 2, 3].map(() => new Block(p.nextVar++)), either = this.newVar(fn, v.type);
    const test = (b: Block, op: B, than: Var, to: Block): void => {
      const holds = add(b, Op.Bin, p.types.bool, of, null), end = add(b, Op.Br, null, holds.dst, null);
      holds.sub = op;
      holds.b = than;
      end.to = to;
      end.other = missing;
    };
    test(before, B.Ge, p.constant(p.types.range(0 - more, 0 - more), 0 - more, ""), next);
    test(next, B.Lt, sum(next, add(next, Op.Len, p.types.len, null, new Place(k.place.base, false, [], step.from)).dst!, 0 - more), there);
    fetch(there, either);
    missing.ins.push(made(Op.Zero, either, null, null, like));
    missing.cold = this.isReshaped = true;
    for (const b of [there, missing]) add(b, Op.Jmp, null, null, null).to = after;
    after.ins.push(made(Op.Mov, v, either, null, like), enter);
    fn.blocks.push(next, there, missing, after);
    return after;
  }

  private keep(fn: Fn, k: Kept, before: Block, body: Block[]): Block {
    const ts = this.facts.p.types, t = k.place.type, v = this.newVar(fn, t.kind === TK.Array ? ts.elementsOf(t) : t.kind === TK.Typed ? ts.borrowed(t) : t);
    const get = (like: Ins): Ins => made(v.type === t ? Op.Load : Op.Borrow, v, null, k.place, like);
    v.defs = 1 + k.changes.size;
    if (k.index === null) before.ins.splice(before.ins.length - 1, 0, get([...k.uses.keys()][0]));
    const way = k.index === null ? before : this.fetchRow(fn, k, v, before, body[0]);
    for (const b of body) {
      let isOut = false;
      for (const ins of b.ins.some(each => k.uses.has(each) || k.changes.has(each)) ? b.ins.splice(0) : []) {
        const rest = k.uses.get(ins);
        if (rest !== undefined && !k.isHeader() && ins.op === Op.Store) {
          b.ins.push(made(Op.Mov, v, ins.a, null, ins));
          ins.a = v;
        } else if (rest !== undefined && k.isHeader()) {
          const first = rest.projs.at(0), isWhole = first === undefined && ins.op !== Op.Len;
          const steps = first === undefined ? [] : [new Proj(PK.Index, null, first.index, v.type, first.type), ...rest.projs.slice(1)];
          if (first !== undefined) steps[0].checked = first.checked;
          ins.place = isWhole ? null : new Place(v, false, steps, first === undefined ? v.type : rest.type);
          if (isWhole) ins.op = Op.Mov;
          if (isWhole) ins.a = v;
        }
        b.ins.push(ins);
        if (!k.changes.has(ins)) continue;
        isOut = k.isMovedBy(ins, Op.MoveOut) || (isOut && !k.isMovedBy(ins, Op.MoveIn));
        if (!isOut) b.ins.push(get(ins));
      }
    }
    return way;
  }

  /** Nothing in it gets to see a field that it does not name. */
  private isQuiet(ins: Ins): boolean {
    if (ins.throws || ins.op === Op.Drop || ins.op === Op.MoveIn || ins.op === Op.Ret || ins.op === Op.Throw) return false;
    if (ins.op !== Op.Prim) return ins.op <= Op.New || ins.op >= Op.Jmp;
    return this.facts.reach.calledBack(ins).length === 0 && (this.facts.p.pure.has(ins.name) || ["vec", "typed", "store", "v_"].some(kind => ins.name.startsWith(kind) && !ins.name.endsWith("Now")));
  }

  private isPrivate(k: Kept, body: Block[]): boolean {
    const { base, projs, type } = k.place, f = projs.at(-1)?.field ?? null, stores = [...k.uses.keys()].filter(ins => ins.op === Op.Store);
    if (type.kind !== TK.Int || type.open !== null || k.index !== null || k.changes.size > 0 || stores.length === 0 || stores.some(ins => ins.module?.isLib !== false)) return false;
    if (f === null ? base.kind !== VK.Global : projs.length > 1 || (base.type.kind !== TK.Class && base.type.kind !== TK.Ref) || f.shadow >= 0 || this.facts.tailLengths.has(f)) return false;
    const isField = (s: Proj): boolean => s.field?.key === f!.key || s.field?.shadow === f!.key;
    const names = (place: Place): boolean => (place.deref && place.projs.length === 0) || (f === null ? place.base === base : place.projs.some(isField));
    const isWhole = (t: Type | undefined): boolean => base.type.kind === TK.Ref && t !== undefined && (t.has(TK.Struct) || t.elem?.has(TK.Struct) === true);
    const frees = (ins: Ins): boolean => base.type.kind === TK.Ref && ins.ty !== null && this.facts.p.types.needsDrop(ins.ty);
    const sees = (ins: Ins): boolean => (ins.place !== null && names(ins.place)) || frees(ins) || [ins.place?.type, ins.a?.type, ins.ty ?? undefined].some(isWhole);
    return body.every(b => b.ins.every(ins => k.uses.has(ins) || !sees(ins)));
  }

  /** What only the loop can see is written when it ends. */
  private putOff(fn: Fn, body: Block[]): void {
    const before = this.isSmall(body) && body.every(b => b.ins.every(ins => this.isQuiet(ins))) ? this.wayIn(fn, body) : null;
    const all = before === null ? [] : this.candidates(fn, body, new Set<string>()).filter(k => this.isPrivate(k, body)).slice(0, 4);
    const leaving = all.length === 0 ? [] : waysOut(this.facts.p, fn, body);
    for (const k of all) {
      const v = this.newVar(fn, k.place.type), like = [...k.uses.keys()][0];
      before!.ins.splice(before!.ins.length - 1, 0, made(Op.Load, v, null, k.place, like));
      for (const ins of k.uses.keys()) {
        if (ins.op === Op.Store) ins.dst = v;
        else ins.a = v;
        ins.op = Op.Mov;
        ins.place = null;
      }
      for (const b of leaving) b.ins.unshift(made(Op.Store, null, v, k.place, like));
      this.isReshaped = true;
    }
  }

  private reshape(fn: Fn): void {
    layOut(fn);
    for (const b of fn.blocks) b.after = b.isLoop ? (fn.blocks.at(b.loopEnd) ?? null) : null;
    countDefinitions(fn);
    this.isReshaped = false;
  }

  private isSmall(body: Block[]): boolean {
    let size = 0, calls = 0;
    for (const b of body) {
      if (b.isUnsettled || b.ins.some(ins => ins.op === Op.Suspend)) return false;
      if (!b.cold) size += b.ins.length;
      if (!b.cold) calls += b.ins.filter(ins => ins.op >= Op.Call && ins.op <= Op.CallValue).length;
    }
    return size <= LARGEST && calls <= CALLS;
  }

  /** The only way into the loop. */
  private wayIn(fn: Fn, body: Block[]): Block | null {
    const ways: Block[] = [];
    for (const b of fn.blocks) if (!body.includes(b)) eachNext(b, to => void (body.includes(to) && ways.push(b)));
    return ways.length === 1 && ways[0].last().op === Op.Jmp && ways[0].last().to === body[0] ? ways[0] : null;
  }

  private loops(fn: Fn, from: int, to: int, taken: Set<string>, room: int): void {
    for (let i = from; i < to; i++) {
      const head = fn.blocks[i];
      if (!head.isLoop) continue;
      const body = fn.blocks.slice(i, head.loopEnd), mine = new Set<string>(taken);
      let left = room, before = this.isSmall(body) ? this.wayIn(fn, body) : null;
      for (let round = 0; round < 2 && before !== null; round++) {
        for (const k of this.candidates(fn, body, mine)) {
          const cost = k.isHeader() ? 2 : 1;
          if (left < cost) continue;
          if (k.place.type.elem === null || !this.hasElements(k.place.type.elem)) left -= cost;
          mine.add(k.name);
          before = this.keep(fn, k, before!, body);
        }
      }
      this.loops(fn, i + 1, head.loopEnd, mine, left);
      i = head.loopEnd - 1;
    }
  }

  run(fn: Fn, isAlone: boolean): void {
    if (fn.isTable || fn.cold || fn.directives.includes("use threaded") || fn.blocks.length > 2000 || !fn.blocks.some(b => b.isLoop)) return;
    countDefinitions(fn);
    this.isReshaped = false;
    const innermost = fn.blocks.filter(b => b.isLoop && !fn.blocks.slice(b.order + 1, b.loopEnd).some(inner => inner.isLoop));
    for (const head of isAlone ? innermost : []) this.putOff(fn, fn.blocks.slice(head.order, head.loopEnd));
    if (this.isReshaped) this.reshape(fn);
    const size = fn.vars.length, used = new Set<Var>();
    this.loops(fn, 0, fn.blocks.length, new Set<string>(), REGISTERS);
    if (size === fn.vars.length) return;
    for (const b of fn.blocks) for (const ins of b.ins) eachOperand(ins, v => void used.add(v));
    const isIdle = (ins: Ins): boolean => ins.op === Op.Borrow && ins.dst!.type.kind === TK.Ref && !used.has(ins.dst!) && ins.place!.base.id >= size && ins.place!.type.kind === TK.Array;
    for (const b of fn.blocks) b.ins = b.ins.filter(ins => !isIdle(ins));
    if (this.isReshaped) this.reshape(fn);
  }
}
