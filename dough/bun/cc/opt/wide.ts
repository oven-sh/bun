// A loop that gains by wider vectors is there twice. The blocks behind the question whether the processor has them are wide.
import { FN_256, FN_512, FN_VEX } from "../all.ts";
import { splitEdge } from "./edges.ts";
import { Block, Cc, eachOperand, Fl, Fn, Ins, Op, Ty } from "./ir.ts";

export const NAME_OF_ANSWER = "__has_wide_vectors";
export const NAME_OF_QUESTION = "__ask_for_wide_vectors";

/** What is to be compared with one. */
export function answerTo(fn: Fn, answer: u32): Ins {
  const it = fn.load(Ty.U8, fn.float(Op.Global, Ty.I64, answer, 0n), 0n, 0);
  it.fl |= Fl.Volatile;
  fn.answer = answer;
  return it;
}

const isAnswer = (fn: Fn, v: Ins): boolean => v.op === Op.Load && v.a.op === Op.Global && v.a.x === fn.answer;

function saysYes(fn: Fn, from: Block, to: Block): boolean {
  const c = from.end.a;
  if (from.end.op !== Op.Branch || c.op !== Op.Cmp || c.x > Cc.Ne || !c.b.is(1n) || !isAnswer(fn, c.a)) return false;
  return from.succ[c.x === Cc.Eq ? 1 : 0] !== to;
}

/** Needs the order. */
export function findWide(fn: Fn): void {
  if (fn.answer === 0) return;
  for (const b of fn.blocks) b.wideFrom = b === fn.entry ? null : b;
  for (let again = true; again;) {
    again = false;
    for (const b of fn.blocks) {
      if (b.wideFrom === null || b.pred.every(from => from.wideFrom !== null || saysYes(fn, from, b))) continue;
      b.wideFrom = null;
      again = true;
    }
  }
  for (const b of fn.blocks) if (b.wideFrom !== null) b.wideFrom = b.idom.wideFrom ?? b;
}

/** There is to be a block in which wide constants are made, and one in which the upper halves are cleared. Returns whether any is new. */
export function separateWide(fn: Fn): boolean {
  findWide(fn);
  let did = false;
  for (const b of fn.answer === 0 ? [] : fn.blocks.slice()) {
    for (let i = b.first; i !== null; i = i.next) if (isAnswer(fn, i)) i.fl &= ~Fl.Volatile;
    const wide = b.succ.filter(s => s.wideFrom !== null);
    if (wide.length === 0) continue;
    for (const s of new Set(b.wideFrom === null ? wide.filter(s => s.pred.length > 1) : b.succ.filter(s => s.wideFrom === null))) {
      splitEdge(fn, b, s);
      did = true;
    }
  }
  return did;
}

const isWide = (v: Ins): boolean => v.ty === Ty.V256 || v.ty === Ty.V512;

/** Where the upper halves of the registers may be in use. */
export function findUnclean(fn: Fn): void {
  const isEverywhere = (fn.flags & FN_VEX) !== 0;
  if (isEverywhere ? (fn.flags & (FN_256 | FN_512)) === 0 : fn.answer === 0) return;
  const work: Block[] = [];
  for (const b of fn.blocks) {
    let uses = b.phis.some(isWide);
    for (let i = b.first; i !== null && !uses; i = i.next) {
      uses = isWide(i) || i.op === Op.Insn;
      eachOperand(i, v => void (uses ||= isWide(v)));
    }
    if (uses && (isEverywhere || b.wideFrom !== null)) work.push(b);
  }
  while (work.length > 0) {
    const b = work.pop()!;
    if (b.isUnclean) continue;
    b.isUnclean = true;
    for (const s of b.succ) if (isEverywhere || s.wideFrom !== null) work.push(s);
  }
}

export const leavesWide = (b: Block): boolean => b.isUnclean && b.wideFrom !== null && b.succ.some(s => s.wideFrom === null);

/** No wide instruction has such a form. */
const ONLY_VEX = [
  0x20c, 0x20f, 0x213, 0x213, 0x216, 0x216, 0x218, 0x21a, 0x22c, 0x22f, 0x236, 0x236, 0x245, 0x247, 0x258, 0x25a, 0x278, 0x279, 0x28c,
  0x2bf, 0x300, 0x306, 0x318, 0x319, 0x31d, 0x31d, 0x338, 0x339, 0x346, 0x34c,
];
export const needsVex = (code: int): boolean =>
  ONLY_VEX.some((it, k) => (k & 1) === 0 && (code & 0x3ff) >= it && (code & 0x3ff) <= ONLY_VEX[k + 1]);
