"use dough";
import { Block, Ins, Op, Var, successors } from "./ir.ts";

export const OUTSIDE = 0;
export const DISPATCH = 1;
const SEVERAL = -1;
// Of what is outside: what lies ahead of the `switch` in loops around it, and what lies behind.
const AROUND = -2;
const BEHIND = -3;
const REGISTERS = 7;

function calls(ins: Ins): boolean {
  return ins.op === Op.Call || ins.op === Op.CallSlot || ins.op === Op.CallValue || ins.op === Op.New;
}

/** The code for one case of the `switch`. */
export class Piece {
  readonly lines: string[] = [];
  /** Without the blocks that call, if it has such a form. */
  readonly quick: string[] = [];
  hasQuickForm = false;
  /** The labels in other pieces that it goes to. */
  readonly exits = new Map<string, Block | null>();
  readonly vars: Var[] = [];
  constructor(readonly head: Block) {}
}

/** Cuts the loop of an interpreter into functions that end by calling the next one. */
export class Threading {
  readonly pieces: Piece[] = [];
  private readonly pieceOf = new Map<Block, int>();
  /** Passed from function to function. */
  readonly passed: Var[] = [];
  /** Kept in a structure that all can reach. */
  readonly shared: Var[] = [];
  readonly changing = new Set<Var>();
  /** Something may have changed by their end. */
  readonly tooLate = new Set<Block>();
  possible = true;
  private readonly deadEnds = new Set<Block>();

  constructor(
    readonly blocks: Gc<Block[]>,
    readonly head: Block,
    readonly decoder: Ins,
    /** What neither goes round nor returns belongs to the case that leads to it. */
    keepsDeadEnds: boolean,
  ) {
    for (const b of keepsDeadEnds ? blocks.toReversed() : []) {
      let ends = b.order >= head.loopEnd && b.last().op !== Op.Ret;
      successors(b.last(), to => void (ends &&= to.refs === 0 || this.deadEnds.has(to)));
      if (ends && b.ins.every(ins => ins.handler === null)) this.deadEnds.add(b);
    }
  }

  of(b: Block): int {
    return this.pieceOf.get(b) ?? OUTSIDE;
  }

  private isInside(b: Block): boolean {
    return b.order > this.head.order && (b.order < this.head.loopEnd || this.deadEnds.has(b)) && b.refs > 0;
  }

  /** A block that two pieces lead to becomes a piece. */
  private spread(heads: Block[]): Block | null {
    this.pieceOf.clear();
    for (const b of this.blocks) {
      if (b.order < this.head.order) continue;
      this.pieceOf.set(b, DISPATCH);
      if (b.last() === this.decoder) break;
    }
    for (let i = 0; i < heads.length; i++) this.pieceOf.set(heads[i], i + 2);
    let common: Block | null = null;
    for (let i = 0; i < heads.length; i++) {
      const work = [heads[i]];
      const visit = (b: Block): void => {
        if (!this.isInside(b) || heads.includes(b)) return;
        const known = this.pieceOf.get(b);
        if (known !== undefined && known !== i + 2) common = b;
        if (known !== undefined) return;
        this.pieceOf.set(b, i + 2);
        work.push(b);
      };
      while (work.length > 0) {
        const b = work.pop()!;
        for (const ins of b.ins) if (ins.throws && ins.handler !== null) visit(ins.handler);
        successors(b.last(), visit);
      }
    }
    return common;
  }

  cut(): void {
    const heads = [...new Set<Block>([...this.decoder.targets, this.decoder.other!])];
    for (let more = this.spread(heads); more !== null; more = this.spread(heads)) heads.push(more);
    this.pieces.push(new Piece(this.blocks[0]), new Piece(this.head));
    for (const h of heads) this.pieces.push(new Piece(h));
    this.possible = heads.every(h => this.isInside(h) && !h.isLoop);
    for (const b of this.blocks) this.possible &&= this.of(b) === OUTSIDE || b.last().op !== Op.Ret;
  }

  calls(p: Piece): boolean {
    return this.blocks.some(b => this.pieces[this.of(b)] === p && b.ins.some(calls));
  }

  /** The blocks that call, and that are reached before anything has changed. There the piece can start over, in a function of its own. */
  restarts(isPure: (ins: Ins) => boolean, goesInPlace: (p: Piece, ins: Ins) => boolean): Set<Block> {
    const found = new Set<Block>();
    const late = new Set<Block>();
    const outlives = new Set<Var>([...this.passed, ...this.shared]);
    const changes = (ins: Ins): boolean => {
      if (ins.dst !== null && ins.op !== Op.Nop && outlives.has(ins.dst)) return true;
      return ins.op === Op.Prim ? !isPure(ins) : calls(ins) || (ins.op >= Op.Store && ins.op <= Op.Zero && ins.op !== Op.Borrow);
    };
    for (const b of this.blocks) {
      const piece = this.pieces[this.of(b)];
      if (this.of(b) <= DISPATCH) continue;
      if (b.isLoop) late.add(b);
      const first = b.ins.findIndex(changes);
      if (!late.has(b) && b !== piece.head && first >= 0 && calls(b.ins[first]) && !goesInPlace(piece, b.ins[first])) {
        found.add(b);
        piece.hasQuickForm = true;
      } else if (late.has(b) || first >= 0) {
        this.tooLate.add(b);
        for (const ins of b.ins) if (ins.handler !== null) late.add(ins.handler);
        successors(b.last(), s => void late.add(s));
      }
    }
    return found;
  }

  /** Where the outermost loop around the `switch` begins. */
  get firstAround(): int {
    return this.blocks.find(b => b.isLoop && this.head.order < b.loopEnd)!.order;
  }

  /** Whether what it has at the start of the loop can matter. */
  isLive(v: Var, eachUse: (ins: Ins, visit: (v: Var) => void) => void): boolean {
    const seen = new Set<Block>([this.head]);
    for (const b of seen) {
      let [isUsed, isSet] = [false, false];
      for (const ins of b.ins) {
        eachUse(ins, it => void (isUsed ||= it === v));
        if (isUsed) return true;
        if (ins.throws && ins.handler !== null) seen.add(ins.handler);
        isSet = ins.dst === v && ins.op !== Op.Nop;
        if (isSet) break;
      }
      if (!isSet) successors(b.last(), next => void seen.add(next));
    }
    return false;
  }

  /** `registersFor` is 0 for what cannot be passed. */
  place(eachUse: (ins: Ins, visit: (v: Var) => void) => void, params: Var[], registersFor: (v: Var) => int): void {
    const home = new Map<Var, int>();
    const last = new Map<Var, int>();
    const weight = new Map<Var, int>();
    const around = this.firstAround;
    let at = OUTSIDE;
    const see = (v: Var): void => {
      if (!v.named || last.get(v) === at) return;
      last.set(v, at);
      home.set(v, (home.has(v) && home.get(v) !== at) || (at <= OUTSIDE && v.addressed) ? SEVERAL : at);
      weight.set(v, (weight.get(v) ?? 0) + (at === DISPATCH ? 10000 : at <= OUTSIDE || this.pieces[at].head.ins.some(calls) ? 1 : 20));
    };
    for (const v of params) see(v);
    for (const b of this.blocks) {
      at = this.of(b) !== OUTSIDE || b.order < around ? this.of(b) : b.order < this.head.order ? AROUND : BEHIND;
      for (const ins of b.ins) {
        eachUse(ins, see);
        if (ins.dst === null || ins.op === Op.Nop) continue;
        see(ins.dst);
        if (at !== OUTSIDE) this.changing.add(ins.dst);
      }
    }
    const several: Var[] = [];
    for (const [v, where] of home) {
      if (where === SEVERAL || (where < OUTSIDE && this.isLive(v, eachUse))) several.push(v);
      else this.pieces[Math.max(where, OUTSIDE)].vars.push(v);
    }
    several.sort((a, b) => weight.get(b)! - weight.get(a)!);
    let free = REGISTERS;
    for (const v of several) {
      const needs = registersFor(v);
      const fits = needs > 0 && needs <= free;
      if (fits) free -= needs;
      (fits ? this.passed : this.shared).push(v);
    }
  }
}
