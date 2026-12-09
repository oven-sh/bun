"use dough";
import { isHosted } from "./guest.ts";
import { Block, Diag, Fn, Ins, Op, successors } from "./ir.ts";
import { Program } from "./program.ts";
import { Reach } from "./reach.ts";

/** Of the stack, between two tests. */
const STRETCH = 1 << 16;

class Tight {
  constructor(
    readonly fn: Fn,
    readonly ins: Ins,
    readonly why: string,
    /** It depends on these, if there are any. */
    readonly targets: Fn[],
  ) {}
}

/** What has been made since the holes were found is in one if it was put there. */
export function spreadHoles(fn: Fn): void {
  const open = new Set<Block>(), work = fn.blocks.slice();
  for (let b = work.pop(); b !== undefined; b = work.pop()) {
    let isOpen = open.has(b);
    for (const ins of b.ins) {
      const stays = ins.op >= Op.Jmp || (ins.op >= Op.Call && ins.op <= Op.CallValue) || ins.op === Op.Store || ins.op === Op.MoveOut || ins.op === Op.MoveIn || ins.opensHole;
      if (!ins.isPlaced) ins.isInHole ||= isOpen;
      else if (stays) isOpen = ins.isInHole || ins.opensHole;
    }
    if (isOpen) successors(b.last(), to => void (open.size < open.add(to).size && work.push(to)));
  }
}

/** In a guest a trap leaves all functions up to the door by which JavaScript has come in. */
export class Unwinding {
  private readonly risky = new Set<string>(["REQUIRE", "FITS", "trap"]);
  private readonly trapping = new Set<Fn>();
  private readonly tight: Tight[] = [];
  /** They test how much is left of the stack. */
  readonly guarded = new Set<Fn>();

  constructor(
    private readonly p: Program,
    private readonly reach: Reach,
    runtime: string,
  ) {
    const macros = runtime.replaceAll("\\\n", " ").split("\n").filter(line => line.startsWith("#define ") && line.includes("("));
    for (let before = 0; before < this.risky.size; ) {
      before = this.risky.size;
      for (const line of macros) {
        const name = line.slice(8, line.indexOf("("));
        if (!name.includes(" ") && [...this.risky].some(other => this.mentions(line, other))) this.risky.add(name);
      }
    }
    this.findGuarded();
  }

  private mentions(line: string, name: string): boolean {
    for (let at = line.indexOf(name + "(", 9); at >= 0; at = line.indexOf(name + "(", at + 1)) if (line[at - 1] !== "_" && line[at - 1].toLowerCase() === line[at - 1].toUpperCase()) return true;
    return false;
  }

  private findGuarded(): void {
    const below = new Map<Fn, number>();
    for (const root of this.reach.fns) {
      if (below.has(root)) continue;
      const path = [root], next: int[] = [0];
      below.set(root, -1);
      while (path.length > 0) {
        const fn = path[path.length - 1], callees = this.reach.callees.get(fn)!;
        const t = callees.at(next[next.length - 1]++);
        if (t === undefined) {
          const most = 64 + 16 * fn.vars.length + Math.max(0, ...callees.map(c => (this.guarded.has(c) ? 0 : below.get(c)!)));
          if (most > STRETCH) this.guarded.add(fn);
          below.set(fn, most);
          path.pop();
          next.pop();
        } else if (below.get(t) === -1) {
          this.guarded.add(t);
        } else if (!below.has(t)) {
          below.set(t, -1);
          path.push(t);
          next.push(0);
        }
      }
    }
  }

  isRisky(macro: string): boolean {
    return this.risky.has(macro);
  }

  traps(fn: Fn): void {
    this.trapping.add(fn);
  }

  /** After `constants`. */
  canTrap(fn: Fn): boolean {
    return this.trapping.has(fn);
  }

  /** `why` a trap must not happen at `ins`. */
  mustNot(fn: Fn, ins: Ins, why: string, targets: Fn[]): void {
    this.tight.push(new Tight(fn, ins, why, targets.slice()));
  }

  /** A constant of C. */
  mayLeave(targets: Fn[]): string {
    return "(" + targets.map(t => "T" + t.id).join("||") + ")";
  }

  /** When all functions have been written. */
  constants(): string {
    for (const fn of this.trapping) for (const c of this.reach.callers.get(fn)!) this.trapping.add(c);
    for (const t of this.tight) {
      if (t.targets.length > 0 && !t.targets.some(each => this.trapping.has(each))) continue;
      const m = t.ins.module ?? t.fn.module, asked = m.isLib ? t.ins.askedIn : null;
      this.p.diags.push(new Diag("hole", "This can trap, and " + t.why, asked ?? m, asked === null ? t.ins.pos : t.ins.askedAt, []));
    }
    return "enum{" + this.reach.fns.filter(fn => !isHosted(fn)).map(fn => "T" + fn.id + "=" + (this.trapping.has(fn) ? 1 : 0)).join() + "};";
  }
}
