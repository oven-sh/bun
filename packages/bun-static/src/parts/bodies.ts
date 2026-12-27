// What borrows.ts asks of one function: where a register is set, used and live.

import type { Reg } from "../lower";
import { annotations } from "./annotations";
import { FunctionFacts, MAY } from "./facts";
import { isIdle } from "./idle";
import { IS_GENERATOR, type IrBlock, type IrFunction, type IrInstr } from "./ir";

const NONE: IrInstr[] = [];
/** Tests in a function with more blocks rule out nothing. */
const MAX_PRUNED = 400;

/** A declared struct does nothing with a value that an ordinary object would not, but throw. */
function undeclare(i: IrInstr) {
  // Rare fields are in a cell of the heap, so their object has to be there too.
  if (/^(packed|init|construct)$/.test(i.op) && annotations!.structs[i.x.room ?? i.x].rare) return;
  if (i.op === "packed") i.op = "object";
  else if (i.op === "init") i.op = "set";
  else if (i.op === "construct") [i.op, i.x] = ["runtime", "instance"];
  else if (i.op === "cast" && i.x & (MAY.object | MAY.function)) i.op = "mov";
}
/** A record holds what a cell would, and a row what its array would. Captures are taken not to change, so those are left unknown. */
function asCellOrArray(i: IrInstr, { self, constants }: IrFunction, rows: Map<Reg, Reg>) {
  const { op, args } = i;
  if (op === "elements") rows.set(i.dst, args[0]);
  if (op === "elements" || op === "extent") [i.op, args.length] = ["nonnull", 1];
  else if (op === "add_row") i.op = "push";
  if ((op !== "field" && op !== "put") || args[0] === self) return;
  i.x = constants[args.pop()!]!.x;
  if (rows.has(args[0])) [i.op, i.x, args[0]] = [op === "put" ? "push" : "element", 0, rows.get(args[0])!];
  else i.op = op === "put" ? "poke" : "load";
}

export class Body {
  facts: FunctionFacts;
  /** By the index of an instruction. */
  blockOf: IrBlock[] = [];
  /** The instructions that read operands of the call. */
  inputs: IrInstr[] = [];
  /** The blocks at which it goes on after its caller has. */
  resumptions: IrBlock[] = [];
  /** How many of its sites have the home "coroutine". */
  boxes = 0;
  /** The steps that its sites may still take. */
  credit = 60_000;
  #users: IrInstr[][];
  #setters: IrInstr[][];
  #live = new Map<Reg, Set<IrBlock>>();
  #reached = new Map<string, Set<IrBlock> | undefined>();
  #heads?: (IrBlock | undefined)[];

  constructor(
    public fn: IrFunction,
    public spend: (steps: number) => void,
  ) {
    this.facts = new FunctionFacts(fn.id);
    [this.#users, this.#setters] = [new Array(fn.registers), new Array(fn.registers)];
    const last = fn.blocks.at(-1)!;
    const points = last.instrs[0].op === "resume" ? last.succs.splice(0).slice(1) : [];
    this.resumptions = points.slice(fn.flags & IS_GENERATOR ? 0 : 1);
    const rows = new Map<Reg, Reg>();
    for (const b of fn.blocks)
      for (const i of b.instrs) {
        this.blockOf.push(b);
        if (annotations) undeclare(i);
        asCellOrArray(i, fn, rows);
        for (const r of i.args) if (!fn.constants[r] && (this.#users[r] ??= []).at(-1) !== i) this.#users[r].push(i);
        if (i.dst >= 0) (this.#setters[i.dst] ??= []).push(i);
        const { op } = i;
        if (op === "param" || op === "argument" || op === "rest" || op === "many") this.inputs.push(i);
        else if (op === "suspend" || op === "frame") {
          const to = points[op === "frame" ? 0 : i.x];
          (b.succs.push(to), to.preds.push(b));
        }
      }
  }
  usersOf = (r: Reg) => this.#users[r] ?? NONE;
  settersOf = (r: Reg) => this.#setters[r] ?? NONE;
  setterOf = (r: Reg) => (this.#setters[r]?.length === 1 ? this.#setters[r][0] : undefined);
  isFrame = (r: Reg) => !r && !!(this.fn.flags & IS_GENERATOR);
  constant = (r: Reg) => this.fn.constants[r]?.x;
  /** The code of the built-in that a register always has. */
  builtinIn(r: Reg): string | undefined {
    const name = this.constant(r)?.name;
    return name?.[0] === "p" ? name.slice(1) : undefined;
  }
  /** The id of the function that a register always has, or 0. */
  functionIn(r: Reg): number {
    const [name, made] = [this.constant(r)?.name, this.setterOf(r)];
    return name?.[0] === "f" ? +name.slice(1) : made?.op === "closure" ? made.x : 0;
  }
  /** The key under which a call has found its callee in its receiver. */
  methodOf({ op, args }: IrInstr): string | undefined {
    const read = this.setterOf(args[0]);
    if (op !== "call" || read?.op !== "get" || read.args[0] !== args[1]) return;
    const key = this.constant(read.args[1]);
    return typeof key === "string" ? key : undefined;
  }

  /** The blocks at whose start a register is live. */
  liveAt(r: Reg) {
    return this.#live.getOrInsertComputed(r, () => {
      const [live, first] = [new Set<IrBlock>(), new Map<IrBlock, number>()];
      for (const { index } of this.settersOf(r)) first.getOrInsert(this.blockOf[index], index);
      for (const i of this.usersOf(r))
        if (!(first.get(this.blockOf[i.index])! < i.index) && !isIdle(i)) live.add(this.blockOf[i.index]);
      for (const b of live) for (const p of b.preds) if (!first.has(p) || p.handler === b) live.add(p);
      return (this.spend(live.size >> 2), live);
    });
  }
  /** The indices of the instructions during which what this one has made may be in a register that is live, of those that can hold it. */
  rangesWith(holders: Reg[], maker: IrInstr) {
    const first = this.blockOf[maker.index];
    const [live, ends] = [new Set<IrBlock>(), new Map([[first, maker.index + 1]])];
    for (const r of holders) {
      for (const b of this.liveAt(r)) live.add(b);
      for (const { index } of this.usersOf(r))
        ends.set(this.blockOf[index], Math.max(ends.get(this.blockOf[index]) ?? 0, index + 1));
    }
    const [starts, ranges] = [new Map([[first, maker.index]]), [] as [number, number][]];
    for (const b of starts.keys())
      for (const to of b.handler ? [...b.succs, b.handler] : b.succs)
        if (live.has(to)) (starts.set(to, to.instrs[0].index), ends.set(b, b.instrs.at(-1)!.index + 1));
    for (const [b, start] of [...starts].sort((a, b) => a[1] - b[1])) {
      const [last, end] = [ranges.at(-1), ends.get(b) ?? b.instrs.at(-1)!.index + 1];
      last?.[1] === start ? (last[1] = end) : ranges.push([start, end]);
    }
    return ranges;
  }
  isLiveInSuspension(r: Reg) {
    if (this.resumptions.length && this.credit < 0) return true;
    const live = this.resumptions.length ? this.liveAt(r) : undefined;
    return !!live?.size && !live.isDisjointFrom((this.#resumed ??= new Set(this.resumptions)));
  }
  #resumed?: Set<IrBlock>;
  /** Whether a loop carries a register from one turn to the next, and changes it. */
  isCursor(r: Reg) {
    const setters = this.settersOf(r);
    this.spend(setters.length >> 3);
    const heads = setters.length > 1 ? setters.map(i => this.headOf(this.blockOf[i.index])) : [];
    return heads.some(head => head && this.liveAt(r).has(head));
  }
  /** The last block up to this one to which a block from this one on jumps. Without one, it is on no cycle. */
  headOf(block: IrBlock) {
    if (!this.#heads) {
      const open: [head: IrBlock, end: number][] = [];
      this.#heads = this.fn.blocks.map(b => {
        const isBack = ({ instrs }: IrBlock) => instrs[0].op !== "resume" && instrs[0].op !== "frame";
        open.push([b, b.preds.reduce((end, p) => (p.id > end && isBack(p) ? p.id : end), -1)]);
        while (open.length && open.at(-1)![1] < b.id) open.pop();
        return open.at(-1)?.[0];
      });
    }
    return this.#heads[block.id];
  }

  /** The blocks that can run while a register has a string or an object of this kind, unless that may be any. */
  reachedWith(r: Reg, kind: string) {
    if (this.usersOf(r).length < 2 || this.fn.blocks.length > MAX_PRUNED) return;
    return this.#reached.getOrInsertComputed(kind + r, () => {
      const ways = new Map<IrBlock, IrBlock>();
      for (const test of this.usersOf(r)) {
        let [answer, at] = [this.#answer(test, r, kind), test];
        if (answer === undefined) continue;
        const b = this.blockOf[test.index];
        for (let next; (next = b.instrs[at.index + 1 - b.instrs[0].index])?.args[0] === at.dst; at = next)
          if (next.op === "not") answer = !answer;
          else if (next.op !== "br") break;
        if (at.op === "br") ways.set(b, b.succs[+!answer]);
      }
      if (!ways.size) return;
      const reached = new Set(this.settersOf(r).map(i => this.blockOf[i.index]));
      for (const b of reached) {
        if (b.handler) reached.add(b.handler);
        for (const to of b.succs) reached.add(ways.get(b) ?? to);
      }
      return reached;
    });
  }
  #answer({ op, x, args }: IrInstr, r: Reg, kind: string) {
    const isText = kind === "string";
    if (op === "br" || op === "not") return isText ? undefined : op === "br";
    if (op === "seq") return !isText && args.some(r => this.fn.constants[r]) ? false : undefined;
    if (op === "call" && this.builtinIn(args[0]) === "Array.isArray" && args[2] === r && !x.spread)
      return kind === "array";
    if (op !== "is") return;
    if (x[0] !== "%") return x === (isText ? kind : kind === "function" ? kind : "object");
    return x === "%nullish" ? false : x === "%object" ? !isText : undefined;
  }
}
