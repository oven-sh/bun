"use dough";
import { copyOf, countDefinitions } from "./inline.ts";
import { B, Block, Fn, Ins, Op, PK, VK, Var } from "./ir.ts";
import { eachNext, replace } from "./order.ts";
import { Paths, Step, VALUE } from "./paths.ts";
import { Program } from "./program.ts";
import { Maker } from "./spans.ts";
import { eachOperand } from "./template.ts";
import { TK } from "./types.ts";
import { Order } from "./verify.ts";

function isSetOnce(v: Var): boolean {
  return v.kind >= VK.Global || (v.defs === 1 && !v.addressed && !v.zeroed);
}

/** Its result follows from its operands. */
function isTimeless(ins: Ins): boolean {
  if (ins.dst === null || !isSetOnce(ins.dst)) return false;
  let lasts = true;
  eachOperand(ins, v => void (lasts &&= isSetOnce(v)));
  if (!lasts || (ins.isStable && ins.op !== Op.Prim)) return lasts;
  if (ins.op === Op.Len) return ins.place!.isVar() && ins.place!.type.kind !== TK.Array && ins.place!.base.kind !== VK.Global;
  if (ins.op === Op.Prim || ins.op === Op.Mov) return ins.op === Op.Mov || ins.name === "typedSub";
  if (ins.op === Op.Bin && ins.sub === B.Mul && ins.b!.kind === VK.Const) return false;
  return (ins.op === Op.Bin || ins.op === Op.Un || ins.op === Op.Conv) && ins.dst.type.kind === TK.Int && (ins.a!.type.kind === TK.Int || ins.sub === B.ToInt32);
}

/** Nothing has to be found out before it is done. */
function isHarmless(ins: Ins): boolean {
  if (ins.op === Op.Bin) return ins.sub === B.Min || ins.sub === B.Max || (ins.sub === B.IDiv && ins.b!.type.lo > 0);
  if (ins.op === Op.Len || ins.op === Op.Mov) return ins.op === Op.Len || ins.a!.type === ins.dst!.type;
  const place = ins.place;
  if (place === null || place.projs.length > 1) return false;
  if (place.base.kind === VK.Global) return place.projs.length === 0 && place.base.name === "knownBlocks";
  if (place.projs.at(0)?.kind === PK.Field) return place.base.type.kind === TK.Class && (ins.op === Op.Borrow || ins.dst!.type.kind === TK.Class);
  return place.base.def?.place?.base.name === "knownBlocks";
}

/** It ends by asking whether to go to the copy of a loop that is to do without tests. */
export function isChoiceOfLoop(b: Block): boolean {
  return b.last().op === Op.Br && b.last().a!.def?.name.startsWith("stays") === true;
}

/** For so many blocks, the proof has not forgotten that an index is inside. */
const REMEMBERED = 8;

/** The interpreter takes the place of the other copy. */
export function handsOver(choice: Block): boolean {
  return choice.last().a!.def!.name === "staysTheSame";
}

export function nameOf(v: Var | null): string {
  return v?.spelled() ?? "";
}

function sameNumber(v: Var): Var {
  const def = v.kind < VK.Global ? v.def : null;
  const isCopy = def !== null && (def.op === Op.Mov || (def.op === Op.Conv && !def.wraps)) && def.a!.type.kind === TK.Int && isSetOnce(def.a!);
  return isCopy ? sameNumber(def!.a!) : v;
}

/** Where several ways have to choose between the same two copies of a loop, they meet first. */
export function chooseOnce(fn: Fn, p: Program): void {
  const by = new Map<Block | null, Gc<Block[]>>();
  for (const b of fn.blocks.filter(isChoiceOfLoop)) if (!handsOver(b)) by.set(b.last().to!.last().to, [...(by.get(b.last().to!.last().to) ?? []), b]);
  const moves = (b: Block): string => b.ins.map(ins => (ins.op === Op.Mov ? nameOf(ins.dst) + "=" + nameOf(ins.a) : ins.op === Op.Jmp ? "" : "?" + b.id)).join();
  for (const all of by.values()) {
    const like = all[0].last(), sure = like.to!, unsure = like.other!;
    const isPlain = (end: Ins): boolean => moves(end.to!) === moves(end.other!) && end.other!.last().to === unsure.last().to;
    if (all.length < 2 || !all.every(b => isPlain(b.last()) && b.last().to!.ins.every((ins, i) => ins.dst === sure.ins.at(i)?.dst))) continue;
    const gate = new Block(fn.blocks.length), asks = like.a!.def!, homes = sure.ins.slice(0, -1);
    const way = new Ins(Op.Jmp, like.pos);
    way.to = gate;
    for (const b of all) {
      const end = b.last();
      b.ins = [...b.ins.filter(ins => ins !== end && ins !== end.a!.def), ...end.to!.ins.slice(0, -1).map(ins => copyOf(ins, v => v, to => to)), way.clone()];
      b.last().to = gate;
    }
    const maker = new Maker(fn, p);
    for (const ins of homes) {
      gate.ins.push(maker.made(Op.Mov, B.Add, ins.dst!.type, ins.dst!, null, ins));
      ins.a = gate.last().dst;
    }
    unsure.ins = [unsure.last()];
    gate.ins.push(asks, like);
    fn.blocks.push(gate);
  }
}

export function become(ins: Ins, same: Var): void {
  ins.op = Op.Mov;
  ins.a = same;
  ins.b = ins.place = ins.signature = ins.ty = null;
  ins.args = [];
  ins.cases = new Array<number>();
  ins.name = "";
  ins.sub = B.Add;
  ins.checked = ins.wraps = ins.isStable = false;
  ins.proven = 0;
}

/** The head of the copy of the loop that `choice` may go to. */
export function loopAfter(choice: Block, tree: Tree): Block | null {
  const first = choice.last().to!, head = first.last().op === Op.Jmp ? first.last().to! : first;
  return head.isLoop && head !== first && tree.before[head.order].filter(from => !tree.isIn(from, head.order)).length === 1 ? head : null;
}

/** Of blocks that have been laid out, by their order. */
export class Tree {
  /** The last block that all ways to it go through. */
  readonly above: int[];
  readonly before: int[][];
  readonly setIn = new Map<Var, int>();
  /** By block: the head of the innermost loop around it, and by head: that of the next one. -1 for none. */
  readonly loop: int[] = [];
  readonly outer: int[] = [];
  readonly hasOneDoor: boolean[] = [];

  constructor(readonly fn: Fn) {
    this.before = fn.blocks.map<int[]>(() => []);
    const heads: Block[] = [];
    for (const b of fn.blocks) {
      eachNext(b, n => void this.before[n.order].push(b.order));
      while (heads.length > 0 && heads[heads.length - 1].loopEnd <= b.order) heads.pop();
      this.outer.push(heads.at(-1)?.order ?? -1);
      if (b.isLoop) heads.push(b);
      this.loop.push(heads.at(-1)?.order ?? -1);
      this.hasOneDoor.push(b.order > 0);
      for (const ins of b.ins) if (ins.dst !== null) this.setIn.set(ins.dst, b.order);
    }
    for (const b of fn.blocks) {
      for (const ins of b.ins) if (ins.handler !== null) this.hasOneDoor[ins.handler.order] = false;
      eachNext(b, n => {
        for (let l = this.loop[n.order]; l >= 0 && !this.isIn(b.order, l); l = this.outer[l]) this.hasOneDoor[l] &&= l === n.order;
      });
    }
    this.above = fn.blocks.map<int>(b => (b.order === 0 ? 0 : -1));
    for (let changed = true; changed; ) {
      changed = false;
      for (let i = 1; i < this.above.length; i++) {
        const common = this.before[i].reduce<int>((found, from) => (this.above[from] < 0 ? found : found < 0 ? from : this.meet(found, from)), -1);
        changed ||= common !== this.above[i];
        this.above[i] = common;
      }
    }
  }

  isIn(b: int, head: int): boolean {
    return b >= head && b < this.fn.blocks[head].loopEnd;
  }

  meet(a: int, b: int): int {
    let x = a;
    let y = b;
    while (x !== y) {
      if (x > y) x = this.above[x];
      else y = this.above[y];
    }
    return x;
  }

  leadsTo(a: int, b: int): boolean {
    return this.meet(a, b) === a;
  }
}

class Numbering extends Tree {
  private readonly same = new Map<Var, Var>();

  private readonly paths = new Paths();

  private after(key: int, operand: Var | null): int {
    if (operand === null) return this.paths.after(key, Step.Tail, 0);
    const v = this.same.get(operand) ?? operand;
    if (v.kind !== VK.Const) return this.paths.after(key, v.kind === VK.Global ? Step.Global : Step.Variable, v.id);
    const number = this.paths.after(this.paths.after(key, Step.Type, v.type.id), Step.Number, v.num);
    return v.str === "" ? number : this.paths.afterText(number, v.str);
  }

  private keyOf(ins: Ins): int {
    let key = this.paths.after(this.paths.after(VALUE, Step.Datum, (ins.op * 64 + ins.sub) * 2 + +ins.wraps), Step.Type, ins.dst!.type.id);
    if (ins.name !== "") key = this.paths.afterText(key, ins.name);
    key = this.after(this.after(key, ins.a), ins.b);
    for (const a of ins.args) key = this.after(key, a);
    if (ins.place === null) return key;
    key = this.after(key, ins.place.base);
    for (const s of ins.place.projs) key = this.after(this.paths.after(key, Step.Field, s.field?.key ?? -1), s.index);
    return key;
  }

  /** What depends on no variable is done once, where all ways to its uses go through. */
  gather(): void {
    const first = new Map<int, Ins>();
    const where = new Map<Ins, int>();
    for (const b of this.fn.blocks) {
      for (let i = 0; i < b.ins.length; i++) {
        const ins = b.ins[i];
        let isFixed = ins.op !== Op.Mov && isTimeless(ins) && isHarmless(ins);
        eachOperand(ins, v => void (isFixed &&= v.kind >= VK.Global || this.same.has(v)));
        if (!isFixed) continue;
        const key = this.keyOf(ins);
        let one = first.get(key);
        if (one === undefined) {
          first.set(key, (one = ins));
          for (const v of [ins.a, ins.place?.base ?? null]) if (v !== null && this.same.has(v)) replace(ins, v, this.same.get(v)!);
          b.ins[i] = new Ins(Op.Nop, ins.pos);
        } else {
          become(ins, one.dst!);
        }
        this.same.set(ins.dst!, one.dst!);
        where.set(one, this.meet(where.get(one) ?? b.order, b.order));
      }
    }
    for (const ins of [...first.values()].reverse()) {
      let at = where.get(ins)!;
      while (at > 0 && (this.loop[at] >= 0 || !this.hasOneDoor[at])) at = this.above[at];
      eachOperand(ins, v => void (v.kind < VK.Global && where.set(v.def!, this.meet(where.get(v.def!)!, at))));
      this.fn.blocks[at].ins.unshift(ins);
      this.setIn.set(ins.dst!, at);
    }
  }

  /** What is the same in all rounds of a loop is done before it. */
  hoist(): void {
    for (const b of this.fn.blocks) {
      if (b.cold || this.loop[b.order] < 0 || this.above[b.order] < 0) continue;
      for (let i = 0; i < b.ins.length; i++) {
        const ins = b.ins[i];
        if (!isTimeless(ins) || !isHarmless(ins)) continue;
        let out = -1;
        for (let l = this.loop[b.order]; l >= 0 && this.hasOneDoor[l]; l = this.outer[l]) {
          let isInside = false;
          eachOperand(ins, v => void (isInside ||= this.isIn(this.setIn.get(v) ?? -1, l)));
          if (isInside) break;
          out = l;
        }
        if (out < 0) continue;
        let to = this.fn.blocks[this.above[out]];
        let isLate = !isChoiceOfLoop(this.fn.blocks[this.above[to.order]]);
        eachOperand(ins, v => void (isLate ||= this.setIn.get(v) === to.order));
        if (!isLate) to = this.fn.blocks[this.above[to.order]];
        to.ins.splice(this.lastPlace(to, out), 0, ins);
        this.setIn.set(ins.dst!, to.order);
        b.ins[i] = new Ins(Op.Nop, ins.pos);
      }
    }
  }

  /** By handler, loop, and which of the two blocks before it */
  private readonly leads = new Map<int, boolean>();

  /** That all ways to the loop go through. */
  private lastPlace(b: Block, head: int): int {
    const i = b.ins.findIndex(ins => ins.handler !== null && this.canReach(ins.handler, head, b));
    return i < 0 ? b.ins.length - 1 : i;
  }

  private canReach(handler: Block, head: int, without: Block): boolean {
    const key = (handler.order * this.fn.blocks.length + head) * 2 + +(without.order === this.above[head]);
    if (this.leads.has(key)) return this.leads.get(key)!;
    const seen = new Set<Block>([handler]);
    for (const b of seen) if (b !== without) eachNext(b, n => void seen.add(n));
    return this.leads.set(key, seen.has(this.fn.blocks[head])).get(key)!;
  }

  /** A choice that has been made by an earlier test. */
  decide(): boolean {
    let isChanged = false;
    const less = new Map<string, Gc<Block[]>>(), notLess = new Map<string, Gc<Block[]>>();
    for (const b of this.fn.blocks) {
      const end = b.last(), test = end.op === Op.Br && isSetOnce(end.a!) ? end.a!.def : null;
      const compares = test?.op === Op.Bin && ((test!.sub >= B.Lt && test!.sub <= B.Ge) || (test!.sub === B.Inside && test!.b!.def?.op === Op.Len));
      if (!compares || test!.a!.type.kind !== TK.Int || !isSetOnce(test!.a!) || !isSetOnce(test!.b!)) continue;
      const isTurned = test!.sub === B.Le || test!.sub === B.Gt, isDenied = test!.sub === B.Le || test!.sub === B.Ge;
      const [x, y] = [nameOf(sameNumber(test!.a!)), nameOf(sameNumber(test!.b!))];
      const key = test!.sub === B.Inside ? x + " in " + y : isTurned ? y + "<" + x : x + "<" + y;
      const [yes, no] = isDenied ? [end.other!, end.to!] : [end.to!, end.other!];
      const reach = test!.sub === B.Inside ? REMEMBERED : Infinity;
      const isKnown = (from: Map<string, Gc<Block[]>>): boolean => from.get(key)?.some(since => b.order - since.order <= reach && this.leadsTo(since.order, b.order)) === true;
      if (isKnown(less) || isKnown(notLess)) {
        end.to = isKnown(less) ? yes : no;
        end.op = Op.Jmp;
        end.a = end.other = null;
        isChanged = true;
        continue;
      }
      if (this.before[yes.order].length === 1) less.set(key, [...(less.get(key) ?? []), yes]);
      if (this.before[no.order].length === 1) notLess.set(key, [...(notLess.get(key) ?? []), no]);
    }
    return isChanged;
  }

  share(): void {
    const order = new Order(this.fn);
    const seen = new Map<int, Gc<Var[]>>();
    for (const b of this.fn.blocks) {
      for (const ins of b.ins) {
        if (!isTimeless(ins)) continue;
        if (ins.op === Op.Mov && ins.a!.type === ins.dst!.type) this.same.set(ins.dst!, this.same.get(ins.a!) ?? ins.a!);
        if (ins.op === Op.Mov) continue;
        const key = this.keyOf(ins);
        const found = seen.get(key)?.findLast(v => order.isSetBefore(v, ins.dst!));
        if (found !== undefined) {
          this.same.set(ins.dst!, found);
          become(ins, found);
        } else if (seen.has(key)) {
          seen.get(key)!.push(ins.dst!);
        } else {
          seen.set(key, [ins.dst!]);
        }
      }
    }
  }
}

/** The blocks have been laid out. */
export function decideOnce(fn: Fn): boolean {
  countDefinitions(fn);
  return new Numbering(fn).decide();
}

/** Likewise. */
export function computeOnce(fn: Fn): void {
  countDefinitions(fn);
  const numbering = new Numbering(fn);
  numbering.gather();
  numbering.hoist();
  numbering.share();
  for (const b of fn.blocks) b.ins = b.ins.filter(ins => ins.op !== Op.Nop);
}
