"use dough";
import { countDefinitions } from "./inline.ts";
import { B, Block, Fn, Ins, Op, VK, Var } from "./ir.ts";
import { eachNext } from "./order.ts";
import { Program } from "./program.ts";
import { Maker } from "./spans.ts";
import { eachOperand } from "./template.ts";
import { TK, Type, Types } from "./types.ts";

function shiftOf(v: Var, sub: B): Ins | null {
  const def = v.defs === 1 ? v.def : null;
  return def?.op === Op.Bin && def!.sub === sub && def!.b!.kind === VK.Const && def!.a!.defs === 1 ? def : null;
}

function areHalves(left: Var, right: Var): boolean {
  const [up, down] = [shiftOf(left, B.Shl), shiftOf(right, B.UShr)];
  return up !== null && down !== null && up.a === down.a && up.b!.num + down.b!.num === 32;
}

/** `root` is the last of the operations `inner`, which combine the `leaves` in any order. */
function pair(b: Block, root: Ins, inner: Ins[], leaves: Var[], ts: Types): void {
  const pairs = leaves.flatMap<Var>(left => (leaves.some(right => areHalves(left, right)) ? [left, leaves.find(right => areHalves(left, right))!] : []));
  if (pairs.length === 0 || new Set<Var>(leaves).size < leaves.length || new Set<Var>(pairs).size < pairs.length) return;
  const waiting = [...pairs, ...leaves.filter(v => !pairs.includes(v))];
  for (const ins of inner) {
    ins.a = waiting.shift()!;
    ins.b = waiting.shift()!;
    if (ins !== root) ins.dst!.type = ts.i32;
    waiting.push(ins.dst!);
  }
  b.ins = b.ins.flatMap(ins => (ins === root ? inner.slice() : inner.includes(ins) ? [] : [ins]));
}

/** There is a rotation in `x >>> 7 ^ y ^ x << 25`, which the C compiler sees if the halves are next to each other. */
export function pairShifts(fn: Fn, ts: Types): void {
  if (![B.Shl, B.UShr].every(sub => fn.blocks.some(b => b.ins.some(ins => ins.op === Op.Bin && ins.sub === sub)))) return;
  countDefinitions(fn);
  const uses = new Map<Var, int>();
  for (const b of fn.blocks) for (const ins of b.ins) eachOperand(ins, v => void uses.set(v, (uses.get(v) ?? 0) + 1));
  for (const b of fn.blocks) {
    const done = new Set<Ins>();
    for (const root of b.cold ? [] : b.ins.toReversed()) {
      if (root.op !== Op.Bin || (root.sub !== B.Xor && root.sub !== B.Or) || done.has(root)) continue;
      const inner: Ins[] = [root];
      const leaves: Var[] = [];
      for (let i = 0; i < inner.length; i++) {
        for (const v of [inner[i].a!, inner[i].b!]) {
          const def = v.defs === 1 && uses.get(v) === 1 ? v.def : null;
          if (def?.op === Op.Bin && def!.sub === root.sub && b.ins.includes(def!)) inner.push(def!);
          else leaves.push(v);
        }
      }
      for (const ins of inner) done.add(ins);
      if (inner.length > 1 && leaves.every(v => v.defs === 1 || v.kind === VK.Const)) pair(b, root, inner.reverse(), leaves, ts);
    }
  }
}

/** Of a sum of which no more is asked, the lowest 32 bits are taken at once. */
export function cutSums(fn: Fn, ts: Types): void {
  countDefinitions(fn);
  const users = new Map<Var, Gc<Ins[]>>();
  const sums = new Set<Ins>();
  const fits = (t: Type): boolean => t.lo >= -2147483648 && t.hi <= 2147483647;
  for (const b of fn.blocks) {
    for (const ins of b.ins) {
      if (ins.op === Op.Bin && ins.sub <= B.Sub && !ins.checked && ins.dst!.defs === 1 && ins.dst!.type.kind === TK.Int && !fits(ins.dst!.type)) sums.add(ins);
    }
  }
  const note = (v: Var, ins: Ins): void => void (users.has(v) ? users.get(v)!.push(ins) : users.set(v, [ins]));
  for (const b of sums.size === 0 ? [] : fn.blocks) for (const ins of b.ins) eachOperand(ins, v => (v.def?.op === Op.Bin && sums.has(v.def) ? note(v, ins) : undefined));
  const cuts = (ins: Ins): boolean => ins.op === Op.Un && ins.sub === B.ToInt32;
  for (let size = -1; size !== sums.size; ) {
    size = sums.size;
    for (const sum of [...sums]) if (users.get(sum.dst!)?.every(ins => cuts(ins) || sums.has(ins)) !== true) sums.delete(sum);
  }
  for (const b of sums.size === 0 ? [] : fn.blocks) {
    b.ins = b.ins.flatMap(ins => {
      if (cuts(ins) && ins.a!.type === ts.i32) ins.op = Op.Mov;
      if (!sums.has(ins)) return [ins];
      const cut = new Ins(Op.Un, ins.pos);
      const [x, y] = [ins.a!.type, ins.b!.type];
      cut.module = ins.module;
      cut.sub = B.ToInt32;
      cut.dst = ins.dst;
      cut.dst!.type = ts.i32;
      cut.a = ins.dst = new Var(fn.vars.length, VK.Temp, ins.sub === B.Add ? ts.range(x.lo + y.lo, x.hi + y.hi) : ts.range(x.lo - y.hi, x.hi - y.lo));
      fn.vars.push(ins.dst);
      return [ins, cut];
    });
  }
}

/** As far as the lowest 32 bits go. */
function bare(v: Var): Var {
  const def = v.defs === 1 ? v.def : null;
  const passes = def?.op === Op.Mov || (def?.op === Op.Conv && !def!.checked && !def!.wraps) || (def?.op === Op.Un && def!.sub === B.ToInt32);
  return passes && def!.a!.type.kind === TK.Int && (def!.a!.defs === 1 || def!.a!.kind === VK.Const) ? bare(def!.a!) : v;
}

function termsOf(v: Var, into: Var[]): void {
  const def = bare(v).defs === 1 ? bare(v).def : null;
  if (def?.op !== Op.Bin || def!.sub !== B.Add || into.length > 8) return void into.push(bare(v));
  termsOf(def!.a!, into);
  termsOf(def!.b!, into);
}

/** What the operation with that constant is applied to. */
function operandOf(v: Var, subs: B[], by: number, b: Block): Var | null {
  const def = v.defs === 1 ? v.def : null;
  if (def?.op !== Op.Bin || !subs.includes(def!.sub) || def!.b!.kind !== VK.Const || def!.b!.num !== by) return null;
  const a = def!.a!, isLeftAlone = (): boolean => a.kind < VK.Global && !a.addressed && b.ins.includes(def!) && b.ins.every(ins => ins.dst !== a);
  return a.defs === 1 || isLeftAlone() ? bare(a) : null;
}

/** `low = (x & 0xffff) + (y & 0xffff), high = (x >> 16) + (y >> 16) + (low >> 16), high << 16 | low & 0xffff` */
export function joinHalves(fn: Fn, p: Program): void {
  countDefinitions(fn);
  const make = new Maker(fn, p);
  for (const b of fn.blocks) {
    b.ins = b.ins.flatMap(ins => {
      const isOr = ins.op === Op.Bin && ins.sub === B.Or && ins.dst!.type === p.types.i32;
      const [high, low] = isOr ? [operandOf(bare(ins.a!), [B.Shl], 16, b), operandOf(bare(ins.b!), [B.And], 65535, b)] : [null, null];
      if (high === null || low === null) return [ins];
      const [highs, lows]: Var[][] = [[], []];
      termsOf(high, highs);
      termsOf(low, lows);
      const fixed = (all: Var[]): number => all.reduce<number>((sum, v) => sum + (v.kind === VK.Const ? v.num : 0), 0);
      const above = highs.filter(v => v.kind !== VK.Const).map(v => operandOf(v, [B.Shr, B.UShr], 16, b));
      const words = lows.filter(v => v.kind !== VK.Const).map(v => operandOf(v, [B.And], 65535, b));
      const left = [...words, low];
      for (const v of above) if (left.includes(v)) left.splice(left.indexOf(v), 1);
      if (left.length > 0 || above.length !== words.length + 1 || words.length === 0 || words.some(v => v === null || v.type.lo < -(2 ** 40) || v.type.hi > 2 ** 40)) return [ins];
      const made: Ins[] = [];
      let sum = make.number((Math.imul(fixed(highs), 65536) + fixed(lows)) | 0);
      for (const v of words) {
        made.push(make.made(Op.Bin, B.Add, p.types.range(v!.type.lo + sum.type.lo, v!.type.hi + sum.type.hi), v!, sum, ins));
        sum = made[made.length - 1].dst!;
      }
      ins.op = Op.Un;
      ins.sub = B.ToInt32;
      ins.a = sum;
      ins.b = null;
      return [...made, ins];
    });
  }
}

/** To cut a double takes a branch. Those that are computed alike come first, so that the C compiler can do it in lanes. */
export function cutLast(fn: Fn): void {
  const cuts = (ins: Ins): boolean => ins.op === Op.Un && ins.sub === B.ToInt32 && ins.a!.type.kind === TK.F64;
  if (fn.blocks.filter(b => !b.cold).flatMap(b => b.ins.filter(cuts)).length < 2) return;
  countDefinitions(fn);
  const ways = new Map<Block, int>();
  for (const b of fn.blocks) eachNext(b, next => void ways.set(next, (ways.get(next) ?? 0) + 1));
  const after = (b: Block): Block | null => {
    const end = b.last();
    const next = end.op === Op.Jmp || (end.op === Op.Br && end.other!.cold) ? end.to! : end.op === Op.Br && end.to!.cold ? end.other! : null;
    return next === null || next.cold || ways.get(next) !== 1 || next === fn.blocks[0] ? null : next;
  };
  const lineOf = new Map<Block, Block>();
  for (const first of fn.blocks) for (let b: Block | null = first; b !== null && !lineOf.has(b); b = after(b)) lineOf.set(b, first);
  const madeIn = new Map<Var | null, Block>();
  for (const b of fn.blocks) for (const ins of b.ins) madeIn.set(ins.dst, lineOf.get(b)!);
  const leaving = new Set<Var>();
  for (const b of fn.blocks) for (const ins of b.ins) eachOperand(ins, v => void (madeIn.get(v) !== lineOf.get(b) && leaving.add(v)));
  for (const first of fn.blocks.filter(b => !b.cold && lineOf.get(b) === b)) {
    const line = fn.blocks.filter(b => lineOf.get(b) === first);
    const last = line.flatMap(b => b.ins.filter(cuts)).at(-1);
    const late: Ins[] = [];
    for (const b of last === undefined ? [] : line) {
      b.ins = b.ins.flatMap(ins => {
        let isLate = cuts(ins);
        let isFixed = (ins.op === Op.Bin || ins.op === Op.Un || ins.op === Op.Conv) && !ins.checked && ins.dst!.defs === 1 && !leaving.has(ins.dst!);
        eachOperand(ins, v => {
          isLate ||= late.some(each => each.dst === v);
          isFixed &&= v.kind === VK.Const || (v.kind < VK.Global && v.defs === 1 && !v.addressed);
        });
        if (ins.op === Op.Call || (isLate && (!isFixed || ins === last || late.length === 16))) return [...late.splice(0), ins];
        if (isLate) late.push(ins);
        return isLate ? [] : [ins];
      });
    }
  }
}
