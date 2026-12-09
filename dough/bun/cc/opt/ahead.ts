// Of what is ready the processor begins with what comes first. So what the next turn waits for comes ahead of what merely uses it.
import { int } from "dough";
import { Aliases } from "./alias.ts";
import { forgetPromises } from "./flow.ts";
import { Block, eachOperand, Fl, Fn, Ins, insertBefore, Loop, mapOperands, Op, sizeOf, Ty, unlink } from "./ir.ts";
import { Shape } from "./lanes.ts";
import { Code } from "./machine.ts";
import { sweep } from "./order.ts";
import { seemsShort } from "./vectorize.ts";
import type { World } from "./world.ts";

const MOST_STEPS = 32;
const MOST_SHARED = 8;
const MOST_PASSED = 100;
const IN_A_CYCLE = 7;
const LONG = 3;
const LATE = 1000;
const LONGEST = 200;
const FRACTIONS = Code.X0f | 0x58;
const PLAIN = Shape.Commutes | Shape.Imm8 | Shape.Shift | Shape.InRegister;

const onlyLoads = (v: Ins): boolean => v.op === Op.Load && (v.fl & (Fl.Volatile | Fl.Once | Fl.Writes | Fl.Stays)) === 0;
const computes = (v: Ins): boolean =>
  v.op <= Op.Bitcast || v.op === Op.Select || v.op === Op.FMin || v.op === Op.FMax || (v.op === Op.Lanes && (v.y & ~PLAIN) === 0);
const isStep = (v: Ins): boolean => (v.ty <= Ty.F64 || v.ty === Ty.V128) && (onlyLoads(v) || (v.isPure && !v.mayTrap && computes(v)));
const multiplies = (v: Ins): boolean => v.op === Op.Mul || v.op === Op.MulHi || v.op === Op.UMulHi;
const mixes = (v: Ins): boolean => v.op === Op.Xor || v.op === Op.Rol || v.op === Op.Ror;

function cyclesOf(v: Ins): int {
  if (v.op === Op.Sqrt || (v.op >= Op.Div && v.op <= Op.UMod)) return 12;
  if (v.op === Op.Load) return 4;
  if (v.op === Op.Trunc || (v.op === Op.Bitcast && v.isInt === v.a.isInt)) return 0;
  if (v.op === Op.Lanes) return (v.x & 0x3f8) === FRACTIONS ? LONG : 1;
  return multiplies(v) || (v.op !== Op.Select && v.op !== Op.Neg && v.op !== Op.FAbs && !(v.isInt && v.a.isInt)) ? LONG : 1;
}

function isUsedBy(i: Ins, v: Ins): boolean {
  let found = false;
  eachOperand(i, it => void (found ||= it === v));
  return found;
}

class Survey {
  /** Instructions in a turn, on the usual way */
  readonly lengths = new Map<Loop, number>();
  readonly blocks = new Map<Loop, Block[]>();
  private readonly byOperand = new Map<Ins, Ins[]>();

  constructor(fn: Fn) {
    for (const b of fn.blocks) {
      if (b.loop === null || b.loop.inner.length > 0) continue;
      if (!this.blocks.has(b.loop)) this.blocks.set(b.loop, []);
      this.blocks.get(b.loop)!.push(b);
      let count = 0;
      for (let i = b.first; i !== null; i = i.next) {
        count += i.op === Op.Call ? 50 : 1;
        if (multiplies(i) || i.op === Op.Overflows) this.byOperand.set(i.a, [i, ...(this.byOperand.get(i.a) ?? [])]);
      }
      if (!b.isCold) this.lengths.set(b.loop, (this.lengths.get(b.loop) ?? 0) + (count * b.frequency) / b.loop.head.frequency);
    }
  }

  /** The instruction that makes it makes something else as well. */
  hasTwin(v: Ins): boolean {
    return this.byOperand.get(v.a)?.some(it => it !== v && it.b === v.b && (multiplies(v) || it.op === Op.Overflows)) ?? false;
  }
}

/** Variables of a loop that are made of each other */
class Round {
  private readonly phis = new Set<Ins>();
  /** What lies between them and their next values. What is wanted first comes first. */
  private steps: Ins[] = [];
  private readonly moved: Ins[] = [];
  private left = 0;

  constructor(
    private readonly fn: Fn,
    private readonly aliases: Aliases,
    private readonly loop: Loop,
    private readonly back: int,
  ) {}

  private collect(v: Ins, all: Ins[]): void {
    if (!isStep(v) || v.block.loop !== this.loop || all.includes(v) || --this.left < 0) return;
    eachOperand(v, it => this.collect(it, all));
    all.push(v);
  }

  /** How long after `from` what comes of it is there */
  private timesOf(from: Ins[], all: Ins[]): Map<Ins, int> {
    const times = new Map<Ins, int>();
    for (const it of from) times.set(it, 0);
    for (const v of all) {
      let ready = -1;
      eachOperand(v, it => void (ready = Math.max(ready, times.get(it) ?? -1)));
      if (ready >= 0) times.set(v, ready + cyclesOf(v));
    }
    return times;
  }

  /** The one that takes longest, with those that it is made of and makes. The result is how long it takes. */
  find(): int {
    const madeOf = new Map<Ins, Ins[]>();
    let [longest, cycles] = [this.loop.head.phis[0], 0];
    for (const phi of this.loop.head.phis) {
      const all: Ins[] = [];
      this.left = 2 * MOST_STEPS;
      this.collect(phi.args[this.back], all);
      if (this.left < 0) return 0;
      const takes = this.timesOf([phi], all).get(phi.args[this.back]) ?? 0;
      madeOf.set(phi, all);
      if (takes > cycles) [longest, cycles] = [phi, takes];
    }
    if (cycles <= LONG) return 0;
    const reads = (reader: Ins, phi: Ins): boolean => reader.args[this.back] === phi || madeOf.get(reader)!.some(it => isUsedBy(it, phi));
    const [ahead, behind] = [new Set<Ins>([longest]), new Set<Ins>([longest])];
    for (const it of ahead) for (const phi of madeOf.keys()) if (reads(it, phi)) ahead.add(phi);
    for (const it of behind) for (const phi of madeOf.keys()) if (reads(phi, it)) behind.add(phi);
    for (const it of ahead) if (behind.has(it)) this.phis.add(it);
    const all = [...new Set<Ins>([...this.phis].flatMap(it => madeOf.get(it)!.slice()))];
    const times = this.timesOf([...this.phis], all);
    this.steps = all.filter(it => times.has(it));
    this.sort(longest, cycles);
    return cycles;
  }

  /** By the time at which each has to begin, if the turn is not to take longer */
  private sort(longest: Ins, cycles: int): void {
    const due = new Map<Ins, int>();
    for (let turn = 0; turn < 3; turn++) {
      const wanted = new Map<Ins, int>();
      const want = (v: Ins, at: int): void => void wanted.set(v, Math.min(at, wanted.get(v) ?? at));
      for (const phi of this.phis) want(phi.args[this.back], (phi === longest ? 0 : (due.get(phi) ?? LATE)) + cycles);
      for (const v of this.steps.toReversed()) {
        due.set(v, wanted.get(v)! - cyclesOf(v));
        eachOperand(v, it => want(it, due.get(v)!));
      }
      for (const phi of this.phis) due.set(phi, wanted.get(phi) ?? LATE);
    }
    this.steps.sort((x, y) => due.get(x)! - due.get(y)!);
  }

  /** The parts of it that something else in the loop waits for */
  private shared(blocks: Block[]): Set<Ins> {
    const found = new Set<Ins>();
    for (const b of blocks)
      for (let i = b.isCold ? null : b.first; i !== null; i = i.next)
        if (!this.steps.includes(i) && i.op !== Op.Store)
          eachOperand(i, v => void ((this.phis.has(v) || this.steps.includes(v)) && found.add(v)));
    return found;
  }

  private letsPass(i: Ins, load: Ins): boolean {
    if (i.op !== Op.Store) return i.isPure || onlyLoads(i);
    return (i.fl & Fl.Volatile) === 0 && !this.aliases.mayChange(i, load.a, load.imm, sizeOf(load.x), load.y);
  }

  /** As far as its operands let it, but not past what has been moved before. */
  private moveUp(i: Ins): void {
    if (this.moved.includes(i)) return;
    eachOperand(i, v => void (this.steps.includes(v) && this.moveUp(v)));
    let at = i;
    for (let left = MOST_PASSED; left > 0; left--) {
      const [b, ahead] = [at.block, at.prev ?? at.block.idom.end];
      if (at.prev === null && (b === this.loop.head || b.phis.some(it => isUsedBy(i, it)))) break;
      if (isUsedBy(i, ahead) || this.moved.includes(ahead) || (i.op === Op.Load && !this.letsPass(ahead, i))) break;
      at = ahead;
    }
    while (at.op === Op.Result) at = at.next!;
    this.moved.push(i);
    if (at === i) return;
    if (at.block !== i.block) forgetPromises(i);
    unlink(i);
    insertBefore(at, i);
  }

  private partsOf(last: Ins): Ins[] {
    const parts = new Set<Ins>([last]);
    for (const it of parts) eachOperand(it, v => void (this.steps.includes(v) && parts.add(v)));
    return this.steps.filter(it => parts.has(it));
  }

  /** They are computed for the next turn, if they are made of nothing but the variables and what stays the same. */
  private bringForward(parts: Ins[]): boolean {
    const [fn, head, inside] = [this.fn, this.loop.head, new Map<Ins, int>()];
    let isAlone = true;
    for (const it of parts)
      eachOperand(it, v => {
        inside.set(v, (inside.get(v) ?? 0) + 1);
        isAlone &&= it.isPure && (parts.includes(v) || this.phis.has(v) || !this.loop.has(v.block));
      });
    const results = parts.filter(it => it.uses > (inside.get(it) ?? 0));
    if (!isAlone || results.length > this.phis.size + (this.phis.size > 1 ? 2 : 0) || results.some(it => it.op === Op.Cmp)) return false;
    const carried = new Map<Ins, Ins>(results.map(it => [it, fn.phi(head, it.ty)]));
    for (let k = 0; k < 2; k++) {
      const made = new Map<Ins, Ins>();
      let ahead = k === this.back ? head.first! : head.pred[k].end;
      for (const phi of this.phis) {
        const v = phi.args[k];
        made.set(phi, carried.get(v) ?? v);
        if (k === this.back && this.steps.includes(v) && !carried.has(v)) ahead = v.next!;
      }
      for (const it of parts) {
        const copy = insertBefore(ahead, fn.clone(it));
        mapOperands(copy, v => made.get(v) ?? v);
        forgetPromises(copy);
        made.set(it, copy);
        carried.get(it)?.args.push(copy);
      }
    }
    for (const [v, phi] of carried) v.to = phi;
    return true;
  }

  rearrange(survey: Survey): boolean {
    const shared = this.shared(survey.blocks.get(this.loop)!);
    if (shared.size === 0 || shared.size > MOST_SHARED || this.phis.size > MOST_SHARED || this.steps.some(it => survey.hasTwin(it)))
      return false;
    const slow = this.steps.filter(it => cyclesOf(it) >= LONG);
    if (slow.length === 0 && !this.steps.some(mixes)) return false;
    for (const it of slow.length > 0 ? slow : this.steps) this.moveUp(it);
    if (![...this.phis].some(it => shared.has(it.args[this.back]))) return false;
    if (this.phis.size > 1) return this.bringForward(this.steps);
    return this.bringForward(this.partsOf(slow.at(0) ?? this.steps.find(it => shared.has(it))!));
  }
}

export function runAhead(world: World, fn: Fn): void {
  const [survey, aliases] = [new Survey(fn), new Aliases(world, fn)];
  let did = false;
  for (const [loop, length] of survey.lengths) {
    const head = loop.head;
    if (loop.isIrregular || head.isCold || head.pred.length !== 2 || head.phis.length === 0 || length > LONGEST) continue;
    const back = head.pred.findIndex(it => loop.has(it));
    if (back < 0 || loop.has(head.pred[1 - back]) || seemsShort(loop)) continue;
    const round = new Round(fn, aliases, loop, back);
    if (length <= round.find() * IN_A_CYCLE && round.rearrange(survey)) did = true;
  }
  if (did) sweep(fn);
}
