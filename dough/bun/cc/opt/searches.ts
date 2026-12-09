// A search chooses where to look next by what it has loaded. Both places are asked for meanwhile, so that it waits less for memory.
import { int } from "dough";
import { Cc, Fl, Fn, Ins, insertBefore, Loop, Op, Ty } from "./ir.ts";
import { sweep } from "./order.ts";
import { seemsShort } from "./vectorize.ts";

const MOST_STEPS = 10;

const isSimple = (v: Ins): boolean =>
  v.isInt &&
  (v.op === Op.Add ||
    v.op === Op.Sub ||
    (v.op >= Op.And && v.op <= Op.Sar) ||
    (v.op === Op.Mul && v.b.isConst) ||
    v.op === Op.Zext ||
    v.op === Op.Sext ||
    v.op === Op.Trunc);

/** It does not wait for a load. */
function isEarly(loop: Loop, v: Ins, depth: int = MOST_STEPS): boolean {
  if (!loop.has(v.block) || (v.op === Op.Phi && v.block === loop.head)) return true;
  return depth > 0 && isSimple(v) && isEarly(loop, v.a, depth - 1) && (v.n === 1 || isEarly(loop, v.b, depth - 1));
}

function loadBehind(v: Ins): Ins | null {
  for (let left = 3; left > 0 && v.isPure && v.n > 0 && (v.n === 1 || (v.n === 2 && v.b.floats)); left--) v = v.a;
  return v.op === Op.Load && !v.writes ? v : null;
}

const withoutNumber = (v: Ins): Ins => (v.op === Op.Add && v.b.isConst ? v.a : v);

const enum Turn {
  First,
  IfSo,
  IfNot,
}

const NEAREST = 0;

class Search {
  private steps = 0;
  private jumps = false;
  private readonly made: Ins[] = [];

  constructor(
    private readonly fn: Fn,
    private readonly loop: Loop,
    private readonly test: Ins,
  ) {}

  private isChosen(v: Ins): boolean {
    return v.op === Op.Select && v.a === this.test;
  }

  private canTell(v: Ins): boolean {
    if (!this.loop.has(v.block)) return true;
    if (v.op !== Op.Phi || v.block !== this.loop.head)
      return isSimple(v) && ++this.steps <= MOST_STEPS && this.canTell(v.a) && (v.n === 1 || this.canTell(v.b));
    const it = v.args[1];
    if (!this.isChosen(it)) return isEarly(this.loop, it);
    this.jumps ||= withoutNumber(it.b) !== withoutNumber(it.c);
    return isEarly(this.loop, it.b) && isEarly(this.loop, it.c);
  }

  private valueIn(turn: Turn, v: Ins): Ins {
    if (!this.loop.has(v.block)) return v;
    if (v.op === Op.Phi && turn === Turn.First) return v.args[0];
    if (v.op === Op.Phi) return !this.isChosen(v.args[1]) ? v.args[1] : turn === Turn.IfSo ? v.args[1].b : v.args[1].c;
    const a = this.valueIn(turn, v.a);
    const b = v.n === 1 ? a : this.valueIn(turn, v.b);
    const made = this.made.find(it => it.op === v.op && it.ty === v.ty && it.x === v.x && it.a === a && (v.n === 1 || it.b === b));
    if (made !== undefined) return made;
    const it = v.n === 1 ? this.fn.make1(v.op, v.ty, a) : this.fn.make2(v.op, v.ty, a, b);
    it.x = v.x;
    this.made.push(it);
    return insertBefore(this.loop.head.pred[turn === Turn.First ? 0 : 1].end, it);
  }

  /** What an access cannot compute by itself */
  private indexIn(v: Ins): Ins {
    for (;;) {
      if (v.op === Op.Zext || v.op === Op.Sext || (v.op === Op.Shl && v.b.isConst && v.b.imm <= 3n)) v = v.a;
      else if (v.op === Op.Add && this.loop.has(v.a.block) !== this.loop.has(v.b.block)) v = this.loop.has(v.a.block) ? v.a : v.b;
      else return v;
    }
  }

  ask(load: Ins): boolean {
    if (!this.canTell(load.a) || !this.jumps) return false;
    const [fn, head, index] = [this.fn, this.loop.head, this.indexIn(load.a)];
    const both = [Turn.IfSo, Turn.IfNot].map(turn => {
      const it = insertBefore(head.pred[1].end, fn.make1(Op.Prefetch, Ty.Void, this.valueIn(turn, load.a)));
      [it.fl, it.x, it.imm] = [Fl.Stays, NEAREST, load.imm];
      return this.valueIn(turn, index);
    });
    if (index.op === Op.Phi) return true;
    // Both are there, so it is chosen and not computed once more.
    this.made.length = 0;
    const phi = fn.phi(head, index.ty);
    const chosen = insertBefore(head.pred[1].end, fn.make3(Op.Select, index.ty, this.test, both[0], both[1]));
    phi.args.push(this.valueIn(Turn.First, index), chosen);
    if (index.block === head) phi.known = index.known;
    index.to = phi;
    return true;
  }
}

/** Needs the loops. */
export function askForBoth(fn: Fn): void {
  let did = false;
  for (const loop of fn.loops) {
    if (loop.isIrregular || loop.head.isCold || loop.head.pred.length !== 2 || loop.has(loop.head.pred[0]) || seemsShort(loop)) continue;
    const chosen = loop.head.phis.map(it => it.args[1]).filter(it => it.op === Op.Select && it.a.op === Op.Cmp && it.a.x > Cc.Ne);
    for (const test of new Set(chosen.map(it => it.a))) {
      const load = loadBehind(test.a) ?? loadBehind(test.b);
      if (load !== null && load.block.loop === loop && new Search(fn, loop, test).ask(load)) did = true;
    }
  }
  if (did) sweep(fn);
}
