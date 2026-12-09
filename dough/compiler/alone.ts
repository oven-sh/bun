"use dough";
import { isFiller } from "./inline.ts";
import { Block, Fn, Ins, isOfCrew, Op, successors, VK } from "./ir.ts";
import { Program } from "./program.ts";
import { Reach } from "./reach.ts";
import { ClassInfo, TK, Type } from "./types.ts";

const KEEP_AWAY = "keepAway";

function isCall(ins: Ins): boolean {
  return ins.op >= Op.Call && ins.op <= Op.CallValue;
}

function canBe(t: Type): boolean {
  for (let c = t.kind === TK.Class ? t.cls : null; c !== null; c = c.base) if (c.isAlone) return true;
  return t.kind === TK.Union ? t.members.some(canBe) : t.kind === TK.Fixed && t.name === "Stack";
}

function leadsOn(fn: Fn): boolean {
  return fn.ret!.kind !== TK.Never && fn.blocks.some(b => !b.cold && (b.isLoop || b.ins.some(isCall)));
}

/** No field is got at by way of a class above it that does not say so. */
export function isAloneAltogether(c: ClassInfo): boolean {
  return c.base === null ? c.isAlone : isAloneAltogether(c.base);
}

export function allOf(fn: Fn): Ins[] {
  return fn.blocks.flatMap(b => (b.reachable ? b.ins.slice() : []));
}

/** The test that ends the block holds while there are threads, and then there are no tasks. */
export function asksForThreads(fn: Fn, b: Block, end: int): boolean {
  if (fn.resumable) return false;
  let v = b.ins[end].a;
  for (let i = end - 1; i >= 0 && !v!.addressed; i--) {
    const ins = b.ins[i];
    if (ins.dst !== v) continue;
    if (ins.op !== Op.Mov) return ins.name === "isTogether" || (ins.fn?.name === "isWithThreads" && ins.fn.module.isLib);
    v = ins.a;
  }
  return false;
}

/** Tasks that are tried do not get past the place where code uses an instance of a class that implements `Alone`, and nobody works ahead from there on. */
export class Alone {
  /** They use one before they return or call anything much, so it is for their callers to test. */
  private readonly atOnce = new Set<Fn>();

  constructor(
    private readonly p: Program,
    private readonly reach: Reach,
    private readonly isForThreads: boolean = false,
  ) {
    const left = p.hasAlone ? reach.fns.slice() : [];
    for (let fn = left.pop(); fn !== undefined; fn = left.pop()) {
      if (this.atOnce.has(fn) || (isForThreads && fn === p.allPieces) || !this.usesAtOnce(fn)) continue;
      this.atOnce.add(fn);
      left.push(...reach.callers.get(fn)!);
    }
  }

  private usesAtOnce(fn: Fn): boolean {
    let count = 0;
    const isThrough = this.walk(fn, false, (b, ins) => {
      count++;
      return ins.op !== Op.Ret && (b.cold || (ins.op !== Op.Throw && !this.reach.targets(ins).some(leadsOn)));
    });
    return isThrough && count !== fn.blocks.reduce((n, b) => (b.reachable ? n + b.ins.length : n), 0);
  }

  isGiven(fn: Fn): boolean {
    return this.p.hasAlone && fn.params.some(v => canBe(v.type));
  }

  stopsAt(ins: Ins): boolean {
    return this.p.hasAlone && this.uses(ins);
  }

  private uses(ins: Ins): boolean {
    if (isFiller(ins)) return false;
    if (ins.place !== null && (ins.place.deref || ins.place.base.kind === VK.Global) && canBe(ins.place.base.type)) return true;
    if (ins.op === Op.New) return canBe(ins.dst!.type);
    if (ins.op === Op.Conv) return canBe(ins.a!.type) && !canBe(ins.dst!.type) && ins.dst!.type.kind !== TK.Bool;
    if (ins.op === Op.Prim) return ins.args.some(a => canBe(a.type) || (a.type.has(TK.Any) && !ins.name.startsWith("vec") && !ins.name.startsWith("fixed")));
    return isCall(ins) && (ins.args.some(a => canBe(a.type)) || this.reach.targets(ins).every(t => this.atOnce.has(t)));
  }

  private put(fn: Fn, b: Block, at: int): void {
    const ins = new Ins(Op.Prim, fn.pos);
    ins.name = KEEP_AWAY;
    b.ins.splice(at, 0, ins);
  }

  /** What `fn` does before that. `says`: it is made to test there. */
  before(fn: Fn, says: boolean): Ins[] {
    const some: Ins[] = [];
    this.walk(fn, says, (_, ins) => some.push(ins) > 0);
    return some;
  }

  /** False if `visit` has said so. */
  private walk(fn: Fn, says: boolean, visit: (b: Block, ins: Ins) => boolean): boolean {
    if (fn.shunsTasks && !this.isForThreads) {
      fn.keepsAway ||= says;
      return true;
    }
    if (!this.p.hasAlone || fn.blocks.length === 0 || fn.isTable || isOfCrew(fn) || this.p.isPolicy(fn.module) || (fn.module.isLib && fn.directives.includes("use shared"))) {
      return fn.blocks.every(b => !b.reachable || b.ins.every(ins => visit(b, ins)));
    }
    const isWhole = fn.resumable || fn.directives.includes("use threaded");
    if (fn.params.some(v => canBe(v.type)) || (isWhole && allOf(fn).some(ins => this.uses(ins)))) {
      fn.keepsAway ||= says;
      return true;
    }
    const seen = new Set<Block>([fn.blocks[0]]);
    for (const b of seen) {
      for (let i = 0; i < b.ins.length; i++) {
        const ins = b.ins[i];
        if (ins.name === KEEP_AWAY) break;
        if (!this.p.isPolicy(ins.module ?? fn.module) && this.uses(ins)) {
          if (says) this.put(fn, b, i);
          break;
        }
        if (!visit(b, ins)) return false;
        if (ins.handler !== null) seen.add(ins.handler);
        if (ins.op === Op.Br && !this.isForThreads && asksForThreads(fn, b, i)) seen.add(ins.other!);
        else successors(ins, to => void seen.add(to));
      }
    }
    return true;
  }
}
