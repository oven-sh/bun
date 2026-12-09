"use dough";
// See "use on demand" in LANGUAGE.md. A gate is a call of `allPieces`, with its number.
import { getenv } from "dough";
import { Ids } from "./effects.ts";
import { Facts, Writes } from "./facts.ts";
import { Block, Fn, Ins, Module, Op, successors, Var, VK } from "./ir.ts";
import { Program } from "./program.ts";
import { Reach } from "./reach.ts";
import { eachOperand } from "./template.ts";
import { ClassInfo, Slot } from "./types.ts";

export function isTool(fn: Fn): boolean {
  return fn.directives.includes("use tool");
}

export function isGate(fn: Fn): boolean {
  return isTool(fn) || fn.directives.includes("use gate") || fn.directives.includes("use all gates") || fn.directives.includes("use gates like this");
}

export function hasGates(fn: Fn): boolean {
  return fn.directives.includes("use gates");
}

/** With the gate that has been passed on the way to it, or -1. Loads may yet be moved within the function. */
function eachInstruction(fn: Fn, all: Fn, visit: (ins: Ins, gate: int) => void): void {
  if (!hasGates(fn) || fn.blocks.length === 0) return fn.blocks.forEach(b => b.ins.forEach(ins => visit(ins, -1)));
  const work: [Block, int][] = [[fn.blocks[0], -1]], seen = new Set<string>();
  while (work.length > 0) {
    const [b, from] = work.pop()!;
    let gate = from;
    if (seen.has(b.id + " " + gate)) continue;
    seen.add(b.id + " " + gate);
    for (const ins of b.ins) {
      if (ins.fn === all) gate = ins.args[0].num | 0;
      if (ins.handler !== null) work.push([ins.handler!, gate]);
      visit(ins, ins.op >= Op.Call && ins.op <= Op.CallValue ? gate : -1);
      const passed = gate;
      successors(ins, to => void work.push([to, passed]));
    }
  }
}

abstract class Walk {
  constructor(private readonly setters: Gc<Map<Var, Fn>>) {}

  abstract needs(fn: Fn): void;
  abstract makes(c: ClassInfo): void;
  abstract calls(slot: Slot): void;

  private make(c: ClassInfo): void {
    if (c.isStage) this.make(c.base!);
    else if (c.isClosure) this.needs(c.code!);
    else this.makes(c);
  }

  look(ins: Ins): void {
    if (ins.op === Op.Touch || ins.op === Op.FactDef) return;
    eachOperand(ins, v => {
      if (v.kind === VK.Const && v.cell !== null) this.make(v.cell!);
      if (v.kind === VK.Global && this.setters.has(v)) this.needs(this.setters.get(v)!);
    });
    if (ins.op === Op.New) this.make(ins.dst!.type.cls!);
    else if (ins.op === Op.CallSlot) this.calls(ins.slot!);
    else if (ins.op === Op.Call || (ins.op === Op.Prim && ins.fn !== null)) this.needs(ins.fn!);
  }
}

/** What can run in a thread that has passed no gate */
class Outside extends Walk {
  readonly fns = new Map<Fn, Fn | null>();
  readonly made = new Set<ClassInfo>();
  readonly called = new Set<Slot>();
  private at: Fn | null = null;

  needs(fn: Fn | undefined): void {
    if (fn !== undefined && !this.fns.has(fn)) this.fns.set(fn, this.at);
  }

  makes(c: ClassInfo): void {
    if (!this.made.has(c)) for (const slot of this.called) this.needs(slot.impls.get(c));
    this.made.add(c);
  }

  calls(slot: Slot): void {
    if (!this.called.has(slot)) for (const c of this.made) this.needs(slot.impls.get(c));
    this.called.add(slot);
  }

  start(roots: Fn[], all: Fn): void {
    for (const fn of roots) this.needs(fn);
    for (const fn of this.fns.keys()) {
      this.at = fn;
      if (fn !== all && !isGate(fn)) eachInstruction(fn, all, (ins, gate) => (gate < 0 ? this.look(ins) : undefined));
    }
  }

  /** Only tools are in the way, if anything. */
  goOn(roots: Fn[], all: Fn, isThroughTools: boolean = false): void {
    for (const fn of roots) this.needs(fn);
    for (const fn of this.fns.keys()) {
      this.at = fn;
      if (fn !== all && (isThroughTools || !isTool(fn))) for (const b of fn.blocks) for (const ins of b.ins) this.look(ins);
    }
  }

  wayTo(fn: Fn | null): string {
    return fn === null ? "" : this.wayTo(this.fns.get(fn) ?? null) + " > " + fn.name;
  }
}

class Stop {
  readonly next = new Set<Stop>();
  /** From which one gets here */
  readonly gates = new Ids();
}

/** What is made behind a gate can be called from anywhere. What is called there may have been made in front of it. */
class Behind extends Walk {
  private readonly stops = new Map<Fn | ClassInfo | Slot, Stop>();
  at = new Stop();

  constructor(
    setters: Gc<Map<Var, Fn>>,
    private readonly methods: Gc<Map<ClassInfo, Gc<Fn[]>>>,
    private readonly before: Gc<Set<ClassInfo>>,
  ) {
    super(setters);
  }

  stopAt(what: Fn | ClassInfo | Slot): Stop {
    if (!this.stops.has(what)) this.stops.set(what, new Stop());
    return this.stops.get(what)!;
  }

  needs(fn: Fn): void {
    if (!isGate(fn)) this.at.next.add(this.stopAt(fn));
  }

  private leadsOn(from: ClassInfo | Slot, to: () => Fn[]): void {
    const isNew = !this.stops.has(from), stop = this.stopAt(from);
    this.at.next.add(stop);
    if (isNew) for (const fn of to()) if (!isGate(fn)) stop.next.add(this.stopAt(fn));
  }

  makes(c: ClassInfo): void {
    this.leadsOn(c, () => this.methods.get(c)?.slice() ?? []);
  }

  calls(slot: Slot): void {
    this.leadsOn(slot, () => [...slot.impls].filter(([c]) => this.before.has(c)).map(([, fn]) => fn));
  }
}

function spread(from: Stop[]): void {
  const seen = new Set<Stop>(), left: Stop[] = [], work = from.map((at): [Stop, boolean] => [at, false]);
  while (work.length > 0) {
    const [at, isDone] = work.pop()!;
    if (isDone) left.push(at);
    if (isDone || seen.has(at)) continue;
    seen.add(at);
    work.push([at, true]);
    for (const next of at.next) work.push([next, false]);
  }
  for (let isChanged = true; isChanged; ) {
    isChanged = false;
    for (let i = left.length - 1; i >= 0; i--) for (const next of left[i].next) if (next.gates.addAll(left[i].gates)) isChanged = true;
  }
}

const OF_GATES = ["use gate", "use among threads", "use standstill", "use alone"];

/** Functions that are only called as values. Who calls them cannot tell them from the one that has been a gate all along. */
function makeGates(p: Program, reach: Reach, facts: Facts): Map<Fn, Writes> {
  const called = new Set<Fn | null>();
  for (const fn of p.fns.left) for (const b of fn.blocks) for (const ins of b.ins) called.add(ins.fn);
  const alike = [...reach.closures.values()].filter(list => list.some(fn => fn.directives.includes("use gates like this"))).flatMap(list => list.slice());
  const wrote = new Map<Fn, Writes>(), all = new Writes();
  for (const fn of alike) all.addAll(facts.writesOf(fn));
  // Views have been examined without these gates.
  const isLent = (fn: Fn): boolean => fn.params.some(v => p.types.holdsView(v.type));
  for (const fn of alike.filter(each => each.directives.length === 0 && !each.resumable && !called.has(each) && !isLent(each))) {
    const ins = new Ins(Op.Call, fn.pos);
    ins.fn = p.allPieces;
    ins.args = [p.constant(p.types.i32, p.gates++, "")];
    fn.blocks[0].ins.unshift(ins);
    wrote.set(fn, facts.nowWrites(fn, all));
    fn.directives.push(...OF_GATES);
  }
  return wrote;
}

/** Constants that the same threads and gates need, and the same threads cannot get at */
export class Group {
  readonly pieces: Fn[] = [];

  constructor(
    readonly threads: int[],
    readonly strangers: int[],
    readonly gates: int[],
  ) {}
}

export class Demand {
  /** What others count on comes first, as all who need them need it too. */
  readonly groups: Group[];
  /** By gate: the groups that may be missing */
  readonly needs = new Map<int, Gc<int[]>>();
  private readonly late: Map<Fn, Writes>;
  private readonly withoutTools: Outside;

  /** It strikes from `threads` what they do not need to begin with, and from `inits` what nobody needs. `reach` does not know what extensions have written. */
  constructor(private readonly p: Program, reach: Reach, private readonly facts: Facts, threads: Fn[][], inits: Fn[], entries: Fn[], asked: Fn[]) {
    const all = p.allPieces!, pieces = all.blocks.flatMap(b => b.ins.filter(ins => ins.op === Op.Call).map(ins => ins.fn!));
    const setters: Gc<Map<Var, Fn>> = new Map<Var, Fn>(), before: Gc<Set<ClassInfo>> = new Set<ClassInfo>(), methods: Gc<Map<ClassInfo, Gc<Fn[]>>> = new Map<ClassInfo, Gc<Fn[]>>();
    for (const fn of pieces) for (const b of fn.blocks) for (const ins of b.ins) if (ins.init && ins.place?.base.kind === VK.Global) setters.set(ins.place!.base, fn);
    // One that never gets as far as that ends the thread where it stands.
    const isPiece = new Set<Fn>(setters.values());
    pieces.push(...pieces.splice(0).filter(fn => isPiece.has(fn)));
    for (const slot of reach.liveSlots) for (const [c, fn] of slot.impls) (methods.get(c) ?? methods.set(c, []).get(c)!).push(fn);
    this.late = makeGates(p, reach, facts);
    this.withoutTools = new Outside(setters);
    const known = threads.map(fns => new Set<Fn>(fns)), tells = getenv("DOUGH_DUMP") === ":demand";
    const rootsOf = (i: int): Fn[] => [...threads[i].filter(fn => !isPiece.has(fn)), ...entries.filter(fn => p.isolates.every((m, k) => m.enter !== fn || k + 1 === i))];
    const outside = threads.map((_, i) => {
      const walk = new Outside(setters);
      walk.start(rootsOf(i), all);
      for (const c of walk.made) before.add(c);
      if (tells) for (const fn of pieces) if (walk.fns.has(fn)) console.log(i + walk.wayTo(fn));
      return walk;
    });
    const behind = new Behind(setters, methods, before), gates = new Map<int, Stop>(), widest: Stop[] = [];
    const gate = (number: int): Stop => gates.get(number) ?? gates.set(number, new Stop()).get(number)!;
    for (const fn of p.fns.left.filter(each => each !== all)) {
      eachInstruction(fn, all, (ins, passed) => {
        behind.at = passed < 0 ? behind.stopAt(fn) : gate(passed);
        if (ins.fn !== all) behind.look(ins);
        else if (ins.args[0].kind !== VK.Const) p.fail("gate", "Two gates have become one", fn.module, fn.pos);
        else if (fn.directives.includes("use all gates")) widest.push(gate(ins.args[0].num | 0));
        else if (isGate(fn)) gate(ins.args[0].num | 0).next.add(behind.at);
      });
    }
    for (const stop of widest) for (const other of gates.values()) stop.next.add(other);
    for (const [number, stop] of gates) stop.gates.add(number);
    spread([...gates.values()]);
    const takers = new Set<Module>(p.fns.left.filter(fn => fn.directives.includes("use additions")).map(fn => fn.module));
    for (let i = 0; p.isHost && i < threads.length && i < 16; i++) {
      if (i > 0 && !takers.has(p.isolates[i - 1])) continue;
      const isMade = (fn: Fn): boolean => known[i].has(fn) && (!isPiece.has(fn) || outside[i].fns.has(fn) || behind.stopAt(fn).gates.changes > 0);
      this.noteWhoHas((1 << i) & 0xffff, new Outside(setters), [...rootsOf(i), ...asked.filter(fn => i === 0 && known[0].has(fn.module.init!))], inits, isMade);
    }
    if (tells || getenv("DOUGH_TIMES") !== undefined) console.error("looked at before use:", this.doubted.size, [...this.doubted].slice(0, 200).map(g => g.name).join());
    const byUsers = new Map<string, Group>(), used = new Set<Fn>(), those = (are: (thread: int) => boolean): int[] => threads.map<int>((_, i) => i).filter(are);
    for (const fn of pieces) {
      const users = those(i => outside[i].fns.has(fn)), strangers = those(i => !known[i].has(fn)), from = behind.stopAt(fn).gates, key = [users.join(), strangers.join(), from.spelled()].join(";");
      const numbers: int[] = [];
      if (!byUsers.has(key)) from.each(number => void numbers.push(number));
      if (!byUsers.has(key) && users.length + numbers.length > 0) byUsers.set(key, new Group(users, strangers, numbers));
      byUsers.get(key)?.pieces.push(fn);
      if (byUsers.has(key)) used.add(fn);
    }
    this.groups = [...byUsers.values()];
    this.groups.sort((a, b) => b.threads.length + b.gates.length - a.threads.length - a.gates.length || a.strangers.length - b.strangers.length);
    this.groups.forEach((g, i) => {
      if (those(t => !g.threads.includes(t) && !g.strangers.includes(t)).length > 0) for (const number of g.gates) (this.needs.get(number) ?? this.needs.set(number, []).get(number)!).push(i);
    });
    this.takeOut([...this.late.keys()].filter(fn => !this.needs.has(fn.blocks[0].ins[0].args[0].num | 0)));
    for (let i = 0; i < threads.length; i++) threads[i].push(...threads[i].splice(0).filter(fn => !isPiece.has(fn) || outside[i].fns.has(fn)));
    inits.push(...inits.splice(0).filter(fn => !isPiece.has(fn) || used.has(fn)));
    for (const b of all.blocks) b.ins = b.ins.filter(ins => ins.op !== Op.Call || used.has(ins.fn!));
    if (getenv("DOUGH_DOUBT_GATES") !== undefined) for (const g of setters.keys()) g.checkedInit = true;
    if (tells) console.error(pieces.length, "pieces,", used.size, "used,", this.groups.length, "groups,", this.needs.size, "gates, at first", outside.map(walk => pieces.filter(fn => walk.fns.has(fn)).length).join());
  }

  /**
   * What a thread may get to sooner or later, an addition can use there once all gates have been passed.
   * Where that names a constant which the thread does not make, it is looked whether it has a value.
   */
  private noteWhoHas(bit: u16, walk: Outside, roots: Fn[], inits: Fn[], isMade: (init: Fn) => boolean): void {
    const p = this.p, lacked = new Set<Var>();
    walk.goOn(roots, p.allPieces!, true);
    if (p.usableIn.length === 0) p.usableIn = new Uint16Array(p.globals.length);
    for (const fn of inits) {
      for (const b of fn.blocks) for (const ins of b.ins) if (ins.init && ins.place?.base.kind === VK.Global && !isMade(fn)) lacked.add(ins.place!.base);
    }
    for (const fn of inits) {
      for (const b of fn.blocks) for (const ins of b.ins) if (ins.init && ins.place?.base.kind === VK.Global && !lacked.has(ins.place!.base)) p.usableIn[ins.place!.base.id] |= bit;
    }
    for (const c of walk.made) c.usableIn |= bit;
    for (const slot of walk.called) slot.usableIn |= bit;
    for (const fn of walk.fns.keys()) {
      fn.usableIn |= bit;
      for (const b of fn.blocks) for (const ins of b.ins) eachOperand(ins, v => void (lacked.has(v) && (this.doubted.add(v), (v.checkedInit = true))));
    }
  }

  private readonly doubted = new Set<Var>();
  private forTools: Fn[] | null = null;

  /** What none but tools get to. It is asked again when all has its last form, and what has been added by then is kept. */
  onlyForTools(reach: Reach, roots: Fn[]): Set<Fn> {
    if (!reach.fns.some(isTool)) return new Set<Fn>();
    const kept = this.withoutTools, asked = getenv("DOUGH_WHY_KEPT");
    kept.goOn(roots, this.p.allPieces!);
    if (asked !== undefined) for (const fn of kept.fns.keys()) if (fn.module.path.includes(asked)) console.error("kept" + kept.wayTo(fn));
    this.forTools = (this.forTools ?? reach.fns).filter(fn => !kept.fns.has(fn));
    return new Set<Fn>(this.forTools);
  }

  private takeOut(fns: Fn[]): void {
    for (const fn of fns) {
      for (const b of fn.blocks) b.ins = b.ins.filter(ins => ins.fn !== this.p.allPieces);
      const wrote = this.late.get(fn);
      if (wrote === undefined) continue;
      this.facts.nowWrites(fn, wrote);
      fn.directives.push(...fn.directives.splice(0).filter(d => !OF_GATES.includes(d)));
      this.late.delete(fn);
    }
  }

  /** An addition hands out no function until all gates have been passed. */
  leaveToAdditions(opened: Fn[]): void {
    this.takeOut([...opened, ...this.late.keys()]);
  }
}
