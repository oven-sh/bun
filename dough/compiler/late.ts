"use dough";
import { Shared } from "./calls.ts";
import { Inliner } from "./inline.ts";
import { Block, Fn, Ins, Module, Op, lineOf, successors } from "./ir.ts";
import { drain, entryFor } from "./lower.ts";
import { checkMoves } from "./moves.ts";
import { Program } from "./program.ts";
import { forgetWritten } from "./prune.ts";

/** Source that is written after the program has been checked. What comes of it is for `Copies` to examine. */
export class Late {
  private prepared = 0;
  private readonly own = new Set<Fn>();

  constructor(
    private readonly p: Program,
    private readonly shared: Shared,
    private readonly inliner: Inliner,
  ) {}

  /** What `opens` picks is lowered once more, so that it has all its checks, and takes the place of its calls. */
  begin(opens: (fn: Fn) => boolean): void {
    for (const [key, fn] of [...this.p.fnByKey]) if (!fn.indirect && !fn.isCtor && fn.anchor === null && opens(fn)) this.p.fnByKey.delete(key);
  }

  load(path: string, text: string): Module {
    this.prepared = this.p.fns.length;
    return this.p.loadText(path, path, text);
  }

  /** The function of that name with all in the place of the calls that can be, or why not. That is the end of the module. */
  opened(m: Module, name: string): Fn | string {
    const written = entryFor(this.p, this.shared, m.scope.get(name)!);
    const before = this.p.diags.length;
    written.isEntry = false;
    drain(this.p);
    const fresh = this.p.fns.slice(this.prepared);
    this.prepared = this.p.fns.length;
    for (const fn of fresh) if (fn.diag !== null) this.p.diags.push(fn.diag);
    if (this.p.diags.length === before) for (const fn of fresh) this.prepare(fn);
    for (const fn of fresh) this.own.add(fn);
    const wrong = this.p.diags.splice(before).at(0);
    forgetWritten(this.p, this.shared, m, fresh);
    return wrong !== undefined ? lineOf(wrong.module, wrong.pos) + ": " + wrong.message : this.inliner.opened(written, call => this.own.has(call.fn!), 16);
  }

  private prepare(fn: Fn): void {
    const mayThrow = (ins: Ins): boolean => ins.op === Op.Throw || (ins.op >= Op.Call && ins.op <= Op.CallValue);
    const reached = new Set<Block>([fn.blocks[0]]);
    for (const b of reached) {
      for (const ins of b.ins) if ((ins.throws = mayThrow(ins)) && ins.handler !== null) reached.add(ins.handler);
      successors(b.last(), to => void reached.add(to));
    }
    for (const b of fn.blocks) b.reachable = reached.has(b);
    checkMoves(this.p, fn);
    this.inliner.makeReady(fn);
  }
}
