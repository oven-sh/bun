"use dough";
import { Block, Diag, Fn, Ins, Op, VK, Var, lineOf, successors } from "./ir.ts";
import { isHosted } from "./guest.ts";
import { Program } from "./program.ts";
import { Reach } from "./reach.ts";
import { TK } from "./types.ts";

const ALLOCATE = "vecPush vecReserve vecInsert vecInsertAll vecDrain vecAppendCopies typedNew typedStale typedLarger typedWider typedMoved fixedNew textNew longerTextNew weakNew pairsNew stackNew frame bornAtStage".split(" ");

/** What the policy of the heap may call. None of them depends on being called with care. */
const MECHANISM = "reserve grant usedIn heapEnd memory goesOnWith expectIn threads stopAll goOn run showMarks expect next reset dropSpares spare erase release offer take letGo setSeen isTask isOut recall worksBeside shown setShown flag hold letBe crewSize setMarking summon dismiss fetch fetchAdd setsBit pause written isWritten cards clean cardsOf cleanSmall cardAt setCard showOwners setAloof isAloof restAt noteOf borrowCell rest useUp passOver dropRuns prefetch scanStack scanGlobals trace form offsetIn unitsAt dirAt backAt isAway isSewn isFilled fill beginLarge peek refAt"
  .concat(" mayMove want copy putRight pointTo forsake hashed noteHashed stays blank bring blankSpares isPreserved popcount ctz64 trunc tail clock busy environment abort reserveBytes typedSub SYS(1,@,UINT8ARRAY(@))")
  .split(" ");

const WITHOUT_CONTEXT = "foreignPlace foreignView callQuickly load32 load64 store32 store64 atomicLoad exchange atomicAdd compareExchange".split(" ");

export function allocates(ins: Ins): boolean {
  return ins.op === Op.New || (ins.op === Op.Prim && ALLOCATE.includes(ins.name)) || (ins.op === Op.Conv && ins.dst!.type.kind === TK.Box && ins.a!.type.kind !== TK.Box);
}

/** What a function promises with a directive, for itself and for everything that it calls. */
export class Contracts {
  constructor(
    readonly p: Program,
    readonly reach: Reach,
  ) {}

  private report(code: string, message: string, root: Fn, fn: Fn, ins: Ins): void {
    const site = ins.site ?? ins;
    const notes = ["'" + root.name + "' promises it: " + lineOf(root.module, root.pos)];
    if (site !== ins) notes.push("in " + lineOf(ins.module!, ins.pos));
    const d = new Diag(code, message, site === ins ? fn.module : (site.module ?? fn.module), site.pos, notes);
    d.fn = fn;
    this.p.diags.push(d);
  }

  private eachInstruction(fn: Fn, visit: (ins: Ins) => void): void {
    const seen = new Set<Block>([fn.blocks[0]]);
    for (const b of seen) {
      for (const ins of b.ins) {
        visit(ins);
        if (ins.throws && ins.handler !== null) seen.add(ins.handler);
      }
      successors(b.last(), to => void seen.add(to));
    }
  }

  doubt(ins: Ins): string {
    if (ins.op === Op.Trap) return ins.impossible || ins.guards ? "" : "Cannot prove: " + ins.name;
    if (ins.op === Op.Prim) return ins.isSatisfied ? "" : "Cannot prove that this stays within bounds";
    if (this.reach.targets(ins).some(t => t.resumable)) return "Cannot prove that this is not running already";
    if (ins.place?.base.checkedInit === true && !ins.init) return "Cannot prove that '" + ins.place.base.name + "' has a value by now";
    if (ins.place !== null && !ins.isProven()) return "Cannot prove that this index is within bounds";
    if (!ins.checked || ins.guards) return "";
    return ins.op === Op.Conv ? "Cannot prove that this is a " + ins.dst!.type.toString() : "Cannot prove that this neither overflows nor divides by zero";
  }

  /** Calls `visit` for what `fn` may do before it has looked at the stack. */
  private untilGuarded(fn: Fn, visit: (ins: Ins) => void): void {
    const seen = new Set<Block>([fn.blocks[0]]);
    for (const b of seen) {
      const guard = b.ins.findIndex(ins => ins.name === "stackIsLow");
      for (const ins of guard < 0 ? b.ins.slice() : b.ins.slice(0, guard)) {
        visit(ins);
        if (ins.throws && ins.handler !== null) seen.add(ins.handler);
      }
      const end = b.last();
      if (guard < 0) successors(end, to => void seen.add(to));
      else if (end.op === Op.Br && end.a === b.ins[guard].dst) seen.add(end.to!);
      else successors(end, to => void seen.add(to));
    }
  }

  private bounded(root: Fn, fn: Fn, active: Set<Fn>, done: Set<Fn>): void {
    done.add(fn);
    active.add(fn);
    this.untilGuarded(fn, ins => {
      for (const t of this.reach.targets(ins)) {
        if (isHosted(t)) continue;
        if (active.has(t)) this.report("total", "This recursion has no bound. Call stackGuard() first", root, fn, ins);
        else if (!done.has(t)) this.bounded(root, t, active, done);
      }
    });
    active.delete(fn);
  }

  private total(root: Fn): void {
    const all = new Set<Fn>();
    const done = new Set<Fn>();
    this.never(root, root, "total", all, ins => this.doubt(ins));
    for (const fn of all) if (!done.has(fn)) this.bounded(root, fn, new Set<Fn>(), done);
  }

  private never(root: Fn, fn: Fn, code: string, done: Set<Fn>, breaks: (ins: Ins) => string): void {
    done.add(fn);
    this.eachInstruction(fn, ins => {
      const why = breaks(ins);
      if (why !== "") this.report(code, why, root, fn, ins);
      for (const t of this.reach.targets(ins)) if (!done.has(t) && !isHosted(t)) this.never(root, t, code, done, breaks);
    });
  }

  /** The policy of the heap runs in the middle of any allocation, where nothing expects a call. */
  confine(): void {
    const assigned = new Set<Var>();
    const done = new Set<Fn>();
    const breaks = (ins: Ins): string => {
      if (allocates(ins) || ins.op === Op.Throw) return "This allocates or throws";
      if (ins.op === Op.MoveIn || ins.op === Op.MoveOut || ins.op === Op.Drop || (ins.op === Op.Prim && ins.cases.includes(2))) return "This moves a value";
      if (ins.op !== Op.Store || ins.init) return "";
      const place = ins.place!;
      if (place.base.kind === VK.Global && !place.deref) assigned.add(place.base);
      return place.type.isNumber() || place.type.isWord64() || place.type.kind === TK.Bool ? "" : "This stores more than a number";
    };
    for (const fn of this.reach.fns) {
      this.eachInstruction(fn, ins => {
        const isOwn = this.p.isPolicy(ins.module ?? fn.module);
        if (!isOwn && !this.p.isPolicy(fn.module)) return;
        const why = isOwn && ins.op === Op.Prim && !MECHANISM.includes(ins.name) ? "This is not for the policy: " + ins.name : breaks(ins);
        if (why !== "") this.report("policy", why, fn, fn, ins);
        for (const t of this.reach.targets(ins)) if (!done.has(t)) this.never(fn, t, "policy", done, breaks);
      });
    }
    for (const fn of this.reach.fns) {
      this.eachInstruction(fn, ins => {
        const isShared = ins.place !== null && assigned.has(ins.place.base) && !(this.p.isPolicy(ins.module ?? fn.module) && this.p.isPolicy(fn.module));
        if (isShared) this.report("policy", "The policy of the heap assigns this", fn, fn, ins);
      });
    }
  }

  private needsContext(ins: Ins): string {
    if (allocates(ins) || ins.op === Op.Throw || ins.op === Op.Drop || ins.op === Op.CallValue) return "This needs a heap";
    if (ins.op === Op.Prim && !WITHOUT_CONTEXT.includes(ins.name)) return "This may need the context of a thread: " + ins.name;
    return ins.place?.base.kind === VK.Global ? "This is a variable of an isolate" : "";
  }

  private throwsAgain(handler: Block): boolean {
    const seen = new Set<Block>([handler]);
    for (const b of seen) {
      for (const ins of b.ins) {
        if (ins.op === Op.Throw && ins.handler === null) return true;
        if (ins.op === Op.Throw) seen.add(ins.handler!);
      }
      successors(b.last(), to => void seen.add(to));
    }
    return false;
  }

  private thrownBy(root: Fn, throws: (fn: Fn) => boolean): void {
    const ways = new Map<Fn, string>([[root, root.name]]);
    for (const [fn, way] of ways) {
      this.eachInstruction(fn, ins => {
        if (ins.handler !== null && !this.throwsAgain(ins.handler)) return;
        const leaves = ins.op === Op.Call && ins.throws && isHosted(ins.fn!);
        if (ins.op === Op.Throw || leaves) this.report("no-throw", "This throws, through " + way, root, fn, ins);
        for (const t of this.reach.targets(ins)) if (throws(t) && !leaves && !ways.has(t)) ways.set(t, way + " > " + t.name);
      });
    }
  }

  private doubtInLib(fn: Fn, done: Set<Fn>): string {
    let found = "";
    done.add(fn);
    this.eachInstruction(fn, ins => {
      const why = found === "" ? this.doubt(ins) : "";
      if (why !== "") found = why + ", in " + lineOf(ins.module ?? fn.module, ins.pos);
      for (const t of this.reach.targets(ins)) if (found === "" && t.module.isLib && !done.has(t)) found = this.doubtInLib(t, done);
    });
    return found;
  }

  /** Where the modules whose paths have one of `parts` can trap, by themselves or in lib/ */
  doubtsIn(parts: string[]): string[] {
    const all = new Set<string>();
    for (const fn of parts.length === 0 ? [] : this.reach.fns.slice()) {
      this.eachInstruction(fn, ins => {
        const site = ins.site ?? ins;
        const module = site.module ?? fn.module;
        if (!parts.some(part => module.path.includes(part))) return;
        let why = this.doubt(ins);
        if (why !== "" && site !== ins) why += ", in " + lineOf(ins.module!, ins.pos);
        for (const t of this.reach.targets(ins)) if (why === "" && t.module.isLib) why = this.doubtInLib(t, new Set<Fn>());
        if (why !== "") all.add(lineOf(module, site.pos) + ": " + why);
      });
    }
    return [...all];
  }

  run(): void {
    for (const fn of this.p.fns.left) {
      if (fn.directives.length === 0 || !fn.checked) continue;
      if (fn.directives.includes("use total")) this.total(fn);
      if (fn.directives.includes("use no alloc")) {
        this.never(fn, fn, "no-alloc", new Set<Fn>(), ins => (allocates(ins) || (ins.op === Op.Call && isHosted(ins.fn!)) ? "This allocates" : ""));
      }
      if (fn.directives.includes("use no context")) this.never(fn, fn, "no-context", new Set<Fn>(), ins => this.needsContext(ins));
      if (fn.directives.includes("use no throw") && fn.throws) this.thrownBy(fn, t => t.throws);
      if (fn.directives.includes("use no throw if short") && fn.throwsIfShort) this.thrownBy(fn, t => t.throwsIfShort);
      if (fn.directives.includes("use no js")) {
        const entersJs = (ins: Ins): boolean => this.reach.targets(ins).some(t => t.directives.includes("use js"));
        this.never(fn, fn, "no-js", new Set<Fn>(), ins => (entersJs(ins) ? "This can run JavaScript" : ""));
      }
    }
  }
}
