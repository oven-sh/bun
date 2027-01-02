// The register code of one function between its lowering and its Flow, and the few ways in which this directory changes it.
// No change adds or removes a block, so a profile does not depend on what becomes a record.

import { isKeep, type Reg } from "../../lower";
import { exits, reversePostorder, type RegBlock, type RegInstr } from "../../ssa";
import { HOLE, type PartLowering } from "../lower";

/** A search through more blocks gives up, which keeps all of them linear. */
const MAX_SEARCHED = 400;

export const nameOf = ({ op, x }: RegInstr): string => (op === "runtime" ? x : op);

/** Appends instructions that stand where another one stood. */
export class Writer {
  instrs: RegInstr[] = [];
  constructor(
    public code: Code,
    public at: RegInstr,
  ) {}
  emit(op: string, args: Reg[] = [], x?: unknown, dst = this.code.newReg()) {
    const made = { op, dst, args, x, site: this.at.site, node: this.at.node };
    return (this.instrs.push(made), dst);
  }
  const(x: unknown, dst?: Reg) {
    return this.emit("const", [], x, dst);
  }
  word(n: number) {
    return this.emit("word", [], n);
  }
  as(other: RegInstr, write: () => Reg) {
    [other, this.at] = [this.at, other];
    const result = write();
    return ((this.at = other), result);
  }
  /** Spares the move if that value has just been made. */
  result(r: Reg, dst: Reg) {
    const last = this.instrs.at(-1);
    return last?.dst === r ? (last.dst = dst) : this.move(r, dst);
  }
  move(from: Reg, dst?: Reg) {
    return this.emit("mov", [from], null, dst);
  }
}

class Index {
  sets: RegInstr[][] = [];
  uses: RegInstr[][] = [];
  places = new Map<RegInstr, [RegBlock, number]>();
  preds = new Map<RegBlock, RegBlock[]>();
  constructor(blocks: RegBlock[]) {
    for (const b of blocks) {
      for (const to of exits(b)) this.preds.getOrInsert(to, []).push(b);
      b.instrs.forEach((i, n) => {
        this.places.set(i, [b, n]);
        (this.sets[i.dst] ??= []).push(i);
        for (const r of i.args) if (this.uses[r]?.at(-1) !== i) (this.uses[r] ??= []).push(i);
      });
    }
  }
}

export class Code {
  blocks: RegBlock[];
  #index?: Index;
  #suspensions?: Set<RegInstr>;
  #edits?: Map<RegInstr, Writer>;

  constructor(public lowering: PartLowering) {
    const { entry, coroutine } = lowering;
    this.blocks = coroutine
      ? [entry, coroutine.start, coroutine.finished].flatMap(reversePostorder)
      : reversePostorder(entry);
  }
  get index() {
    return (this.#index ??= new Index(this.blocks));
  }
  get instrs() {
    return this.index.places.keys();
  }
  newReg() {
    return this.lowering.nextReg++;
  }
  usesOf(r: Reg) {
    return this.index.uses[r] ?? [];
  }
  setsOf(r: Reg) {
    return this.index.sets[r] ?? [];
  }
  /** The one instruction that makes the value of a register. */
  makerOf(r: Reg): RegInstr | undefined {
    for (let steps = 0; steps < 16 && this.setsOf(r).length === 1; steps++) {
      const [i] = this.setsOf(r);
      if (i.op !== "mov") return i;
      r = i.args[0];
    }
  }
  /** Whether it only asks if there is an object. */
  isTest(i: RegInstr) {
    const isNothing = (made?: RegInstr) => made?.op === "const" && (made.x == null || made.x === HOLE);
    if (isKeep(i)) return false;
    if (i.op === "is") return i.x === "%nullish" || i.x === "undefined";
    return i.op === "seq" ? i.args.some(r => isNothing(this.makerOf(r))) : /^(nonnull|br|not)$/.test(i.op);
  }
  suspends(i: RegInstr) {
    return (this.#suspensions ??= new Set(this.lowering.suspensions.map(b => b.instrs.at(-1)!))).has(i);
  }
  /** Whether such an instruction may run between the setting of a register and one of these uses. */
  isLiveAcross(r: Reg, test: (i: RegInstr) => boolean, uses = this.usesOf(r)) {
    const { places, preds } = this.index;
    const [entered, pending] = [
      new Set<RegBlock>(),
      uses.map(i => [...places.get(i)!, false] as [RegBlock, number, boolean]),
    ];
    search: for (let steps = 0; pending.length;) {
      // A handler may be entered from anywhere in a block.
      const [b, end, throws] = pending.pop()!;
      for (let n = end - 1; n >= 0; n--, steps++) {
        if (b.instrs[n].dst === r && !throws) continue search;
        if (steps > 16 * MAX_SEARCHED || test(b.instrs[n])) return true;
      }
      if (entered.has(b)) continue;
      if (entered.add(b).size > MAX_SEARCHED) return true;
      for (const from of preds.get(b) ?? []) pending.push([from, from.instrs.length, from.handler === b]);
    }
    return false;
  }

  /** Takes effect at the next "commit". */
  replace(i: RegInstr) {
    if ((this.#edits ??= new Map()).has(i)) throw new Error(`two changes of one ${i.op} in ${this.lowering.fn.name}`);
    return this.#edits.getOrInsert(i, new Writer(this, i));
  }
  commit() {
    const edits = this.#edits;
    if (!edits) return;
    for (const b of this.blocks)
      if (b.instrs.some(i => edits.has(i))) b.instrs = b.instrs.flatMap(i => edits.get(i)?.instrs ?? i);
    this.#edits = this.#index = undefined;
  }
}
