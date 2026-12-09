"use dough";
// For tests: runs a function as it was and as some passes have left it, in the same made-up world, and compares what others can see of that. See DESIGN.md.
import { getenv, isolated } from "dough";
import { breathe } from "./breath.ts";
import { dump, instruction } from "./dump.ts";
import { End, Run } from "./echo-run.ts";
import { World } from "./echo-world.ts";
import { Facts } from "./facts.ts";
import { copyOf } from "./inline.ts";
import { B, Block, Fn, Ins, Op, VK, Var } from "./ir.ts";
import { Program } from "./program.ts";
import { Memory } from "./reads.ts";
import { TK } from "./types.ts";

const USUALLY = [1, 0.995, 0.97, 0.9];

/** The first event in which they differ, or -1. A check may have been dropped with what it was for, but none may have come to fail. */
function firstDifference(before: Run, after: Run): int {
  const both = Math.min(before.events.length, after.events.length);
  for (let i = 0; i < both; i++) if (before.tells(i) !== after.tells(i)) return i;
  return after.end === End.Trapped && before.end !== End.Trapped && (before.end === End.Done || before.events.length > both) ? both : -1;
}

/** How many runs there are for each function, and how many mistakes are made in it to see whether they show. */
export const echoes = { ofPrograms: Number(getenv("DOUGH_ECHO") ?? 0) as int, ofCopies: 0 as int, spoils: Number(getenv("DOUGH_ECHO_SPOILS") ?? 0) as int };

/** A function as it is now. */
class Body {
  readonly blocks: Block[];
  readonly params: Var[];

  constructor(fn: Fn) {
    const blocks = new Map<Block, Block>(), vars = new Map<Var, Var>();
    const variable = (v: Var): Var => {
      if (v.kind >= VK.Global) return v;
      if (!vars.has(v)) vars.set(v, new Var(v.id, v.kind, v.type)).get(v)!.zeroed = v.zeroed;
      return vars.get(v)!;
    };
    for (const b of fn.blocks) blocks.set(b, new Block(b.id)).get(b)!.cold = b.cold;
    for (const b of fn.blocks) blocks.get(b)!.ins = b.ins.map(ins => copyOf(ins, variable, to => blocks.get(to)!));
    this.blocks = fn.blocks.map(b => blocks.get(b)!);
    this.params = fn.params.map(variable);
  }

  warm(): Block[] {
    return this.blocks.filter(b => !b.cold && b.last().op !== Op.Trap);
  }

  lanes(): int {
    return this.blocks.reduce<int>((n, b) => n + b.ins.filter(ins => ins.name.startsWith("v_")).length, 0);
  }

  /** Makes a mistake in that instruction, if one of that kind can be made there. */
  spoil(b: Block, i: int, how: string, p: Program): boolean {
    const ins = b.ins[i], earlier = b.ins.slice(0, i), isCall = (each: Ins): boolean => each.op >= Op.Call && each.op <= Op.CallValue;
    const isInMemory = ins.place !== null && (ins.place.projs.length > 0 || ins.place.base.kind === VK.Global);
    const twin = [B.Sub, B.Add, B.Le, B.Lt, B.Ge, B.Gt, B.Or, B.And, B.Shr, B.Shl].at([B.Add, B.Sub, B.Lt, B.Le, B.Gt, B.Ge, B.And, B.Or, B.Shl, B.Shr].indexOf(ins.sub) >>> 0);
    const alike = [...earlier.map(each => each.dst), ...this.params].findLast(v => v !== null && v !== ins.a && v.type === ins.a?.type && !v.type.isSingleton()) ?? null;
    const call = earlier.findLastIndex(isCall);
    if (how === "store" && ins.op === Op.Store && isInMemory) ins.op = Op.Nop;
    else if (how === "operator" && ins.op === Op.Bin && twin !== undefined) ins.sub = twin;
    else if (how === "operand" && alike !== null && ins.op !== Op.Br) ins.a = alike;
    else if (how === "number" && ins.b?.kind === VK.Const && ins.b!.type.kind === TK.Int) ins.b = p.constant(p.types.range(ins.b!.num + 1, ins.b!.num + 1), ins.b!.num + 1, "");
    else if (how === "branch" && ins.op === Op.Br) [ins.to, ins.other] = [ins.other, ins.to];
    else if (how === "early" && (ins.op === Op.Load || ins.op === Op.Store) && isInMemory && !ins.isStable && call >= 0) b.ins.splice(call, 0, b.ins.splice(i, 1)[0]);
    else return false;
    return true;
  }
}

class Echo {
  private readonly before: Body;
  private readonly text: string;

  constructor(
    private readonly fn: Fn,
    private readonly facts: Facts,
    private readonly what: string,
    private readonly runs: int,
  ) {
    this.before = new Body(fn);
    this.text = dump(fn);
  }

  compare(): void {
    if (dump(this.fn) === this.text) return;
    if (this.what !== "") this.tell();
    else if (isolated(60, () => this.tell()) !== 0) console.error("ECHO BROKE", this.fn.name);
  }

  private tell(): void {
    const after = new Body(this.fn), found = this.difference(after);
    console.error(found === "" ? "ECHO same" : "ECHO DIFFERS", this.what, this.fn.name, found || this.ends + this.coverage(after), found === "" ? "" : "\n" + this.text + dump(this.fn));
    const w = new World(this.facts.p.types, this.fn.id, 1);
    for (let left = found === "" ? echoes.spoils : 0, tries = 0; left > 0 && tries < 200; tries++) {
      const spoiled = new Body(this.fn), warm = spoiled.warm(), b = warm[w.below(warm.length) as int], i = w.below(b.ins.length) as int;
      const how = ["store", "operator", "operand", "number", "branch", "early"][w.below(6) as int], was = instruction(b.ins[i]);
      if (!spoiled.spoil(b, i, how, this.facts.p)) continue;
      left--;
      console.error("SPOILED", how, this.difference(spoiled) !== "" ? "shows" : this.visits.has(b) ? "hidden" : "unseen", this.fn.name, was);
    }
  }

  private ends = "";
  private readonly visits: Gc<Map<Block, int>> = new Map<Block, int>();

  /** How much of the usual ways has been seen, and what has stood in the way. */
  private coverage(after: Body): string {
    const warm = after.warm(), missed = (b: Block | null): boolean => b !== null && !this.visits.has(b) && warm.includes(b);
    const stuck = warm.find(b => this.visits.has(b) && b.last().op === Op.Br && (missed(b.last().to) || missed(b.last().other)));
    return ` COVERS ${warm.filter(b => this.visits.has(b)).length} ${warm.length}` + (stuck === undefined ? "" : " STUCK " + stuck.ins.slice(-5).map(instruction).join(" ;; "));
  }

  private difference(now: Body): string {
    const reads = new Memory(this.facts);
    for (let seed = 1; seed <= this.runs * Math.min(1 + (now.blocks.length >> 6), 12); seed++) {
      const world = new World(this.facts.p.types, seed * 7919 + this.fn.id, USUALLY[seed % 4]);
      world.hasNewLanes = now.lanes() > this.before.lanes();
      const after = new Run(world, this.facts, reads, now.blocks[0], [], null, this.visits).go(now.params);
      let choices: boolean[] = [], first = "";
      for (let tries = 0; ; tries++) {
        const before = new Run(world, this.facts, reads, this.before.blocks[0], choices.slice(), after, this.visits).go(this.before.params), at = firstDifference(before, after);
        if (at < 0) break;
        first ||= `run ${seed}, event ${at}: ${before.tells(at).slice(0, 600)} HAS BECOME ${after.tells(at).slice(0, 600)} ${after.why}`;
        const other = before.chosen.findLastIndex((time, i) => time <= at && choices.at(i) !== false);
        if (other < 0) return first + (after.trace === null ? "" : "\n BEFORE\n" + before.trace!.slice(-150).join("\n") + "\n AFTER\n" + after.trace.slice(-150).join("\n"));
        if (tries === 30) break;
        choices = [...before.chosen.slice(0, other).map((_, i) => choices.at(i) ?? true), false];
      }
      if (seed <= this.runs) this.ends += "|" + after.events.length + " " + after.steps + " " + after.why;
    }
    return "";
  }
}

/** `what` is the name of a pass for programs, or "" for copies. */
export function echoed(fn: Fn, facts: Facts, what: string, pass: () => void): void {
  const runs = what === "" ? echoes.ofCopies : echoes.ofPrograms;
  const echo = runs === 0 || fn.blocks.length === 0 || fn.resumable ? null : new Echo(fn, facts, what, runs);
  pass();
  echo?.compare();
  breathe(1 / 16);
}
