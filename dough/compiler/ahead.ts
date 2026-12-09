"use dough";
import { Facts, Writes } from "./facts.ts";
import { copyOf, countDefinitions } from "./inline.ts";
import { B, Block, Fn, Ins, Op, PK, Place, VK, Var } from "./ir.ts";
import { become, handsOver, isChoiceOfLoop, loopAfter, nameOf, Tree } from "./numbering.ts";
import { Program } from "./program.ts";
import { Maker } from "./spans.ts";
import { eachOperand } from "./template.ts";
import { TK } from "./types.ts";

const FEWEST_TESTS = 2;
/** Of the rounds */
const SOME = 0.05;
const CALM = new Set<string>(
  (
    "tail atLeast typedSub bytesOf bytesOfUnits load16 load32 load64 store16 store32 store64 bitOf bitsOf bitsOf32 floatOf " +
    "floatOf32 rawOf rawOf32 fround sqrt floor ceil trunc abs clz32 truncated sameWord stackUsed stackIsLow staysInside staysTheSame " +
    "round clz64 ctz64 popcount mulHigh toFloat orNaN evenly cutEvenly stageOf finalOf originOf mayBeNumber unitsOf windowAt stackInUse"
  ).split(" "),
);

function viewed(v: Var): Place | null {
  return v.defs === 1 && v.def?.op === Op.Borrow ? v.def!.place : null;
}

/**
 * What a loop finds out about what it does not change is asked before it. If there is another copy of the loop to fall back on, it is
 * enough that some rounds would ask.
 */
class Ahead extends Maker {
  private readonly body: Block[];
  private readonly writes = new Writes();
  /** The elements that are assigned. */
  private readonly assigned: Place[] = [];
  /** The types of the arrays that get longer. */
  private readonly longer = new Set<int>();
  private readonly changing: Set<Var | null>;
  private readonly names = new Map<Var, Var>();
  /** The prover forgets these, and has to see them again. */
  private readonly passing = new Set<Var>();
  private readonly general = new Set<Var | null>();
  private readonly done = new Map<string, Var>();
  private readonly asked = new Set<string>();
  private readonly blocks: Block[];
  private readonly changes: (() => void)[] = [];
  private readonly hoped: Place[] = [];
  private tests = 0;
  private loads = 0;
  private lengths = 0;

  constructor(
    p: Program,
    private readonly facts: Facts,
    private readonly tree: Tree,
    private readonly choice: Block,
    private readonly head: Block,
    /** That what is assigned to turns out to be the same in all rounds. It is, as long as nothing that has been loaded is assigned. */
    private hopes: boolean,
  ) {
    super(tree.fn, p);
    this.body = this.fn.blocks.slice(head.order, head.loopEnd);
    this.blocks = [new Block(this.fn.blocks.length)];
    this.like = choice.last();
    const getsBack = (ins: Ins): boolean =>
      ins.op === Op.Mov && ins.a!.defs === 1 && ins.a!.def?.op === Op.Mov && ins.a!.def!.a === ins.dst && this.isInside(ins.a!);
    this.changing = new Set<Var | null>(
      [this.like.to!, ...this.body].flatMap(b => b.ins.filter(ins => !getsBack(ins)).map(ins => ins.dst)),
    );
  }

  private isInside(v: Var): boolean {
    return this.tree.isIn(this.tree.setIn.get(v) ?? -1, this.head.order);
  }

  /** False if that cannot be told. */
  private noteEffects(ins: Ins): boolean {
    const place = ins.place,
      last = place?.projs.at(-1);
    if (ins.op >= Op.Call && ins.op <= Op.CallValue) this.writes.addAll(this.facts.writesBehind(ins));
    if (ins.op === Op.Prim && ins.name === "vecPush" && viewed(ins.args[0]) !== null)
      this.longer.add(this.facts.idOf(viewed(ins.args[0])!.type));
    else if (ins.op === Op.Prim && ins.name === "vecPop" && viewed(ins.args[0]) !== null)
      this.writes.arrays.add(this.facts.idOf(viewed(ins.args[0])!.type) * 2);
    else if (ins.op === Op.Prim) return CALM.has(ins.name);
    if (ins.op !== Op.Store)
      return ins.op <= Op.Load || ins.op === Op.Borrow || (ins.op >= Op.Len && ins.op <= Op.Prim) || ins.op >= Op.Jmp;
    if (place!.base.def?.op === Op.New && place!.base.defs === 1 && this.isInside(place!.base)) return true;
    if (last?.kind === PK.Index) this.assigned.push(place!);
    else if (last?.kind === PK.Field) this.writes.keys.add(last!.field!.key);
    else if (place!.base.kind === VK.Global) this.writes.keys.add(place!.base.index);
    return last !== undefined || !place!.deref;
  }

  private isFixed(v: Var): boolean {
    if (v.kind >= VK.Global || this.names.has(v)) return true;
    return !v.addressed && (v.defs === 1 ? this.tree.leadsTo(this.tree.setIn.get(v) ?? 0, this.choice.order) : !this.changing.has(v));
  }

  private last(): Block {
    return this.blocks[this.blocks.length - 1];
  }

  private provided(test: Var, holds: boolean): void {
    if (this.asked.has(test.id + " " + holds)) return;
    this.asked.add(test.id + " " + holds);
    const branch = new Ins(Op.Br, this.like.pos),
      next = new Block(this.fn.blocks.length + this.blocks.length);
    branch.module = this.like.module;
    branch.a = test;
    branch.to = holds ? next : this.like.other;
    branch.other = holds ? this.like.other : next;
    this.last().ins.push(branch);
    this.blocks.push(next);
  }

  private once(ins: Ins): Var {
    const steps = ins.place?.projs.map(s => (s.field?.key ?? "") + nameOf(s.index)).join() ?? "";
    const key = [
      ins.op,
      ins.sub,
      ins.dst!.type.id,
      ins.ty?.id,
      ins.wraps,
      ins.name,
      ...[ins.a, ins.b, ...ins.args, ins.place?.base ?? null].map(nameOf),
      steps,
    ].join();
    if (!this.done.has(key)) this.last().ins.push(ins);
    if (!this.done.has(key)) this.done.set(key, ins.dst!);
    return this.done.get(key)!;
  }

  /** The array that `read` is in is a field of another object, which is tested. */
  private isApart(read: Place, written: Place): boolean {
    const isInField = (p: Place): boolean =>
      p.deref && p.projs.length === 2 && p.projs[0].kind === PK.Field && p.base.type.kind === TK.Class;
    const [at, other] = [read.projs[read.projs.length - 1], written.projs[written.projs.length - 1]];
    if (at.from !== other.from || (at.index!.kind === VK.Const && other.index!.kind === VK.Const && at.index!.num !== other.index!.num))
      return true;
    if (at.from.kind !== TK.Array || !isInField(read) || !isInField(written)) return false;
    if (!this.isFixed(written.base)) return this.hopes && this.hoped.push(read, written) > 0;
    const [a, b] = [read.base, written.base].map(v => this.names.get(v) ?? v);
    if (a === b || read.projs[0].field !== written.projs[0].field) return a !== b;
    const [x, y] = [a, b].map(v => this.once(this.made(Op.Conv, B.Add, this.p.types.any, v, null, this.like)));
    this.provided(this.once(this.made(Op.Bin, B.Ne, this.p.types.bool, x, y, this.like)), true);
    return true;
  }

  private staysTheSame(ins: Ins): boolean {
    const place = ins.place!,
      w = this.writes,
      steps = place.projs;
    if (ins.isStable) return true;
    if (place.base.kind === VK.Global ? w.keys.has(place.base.index) : !place.deref) return false;
    if (steps.some(s => s.kind === PK.Field && (w.keys.has(s.field!.key) || w.keys.has(s.field!.shadow) || s.field!.owner.isValue)))
      return false;
    if (ins.op === Op.Len) return steps.every(s => s.kind === PK.Field) && !w.arrays.has(this.facts.idOf(place.type) * 2);
    const at = steps.findIndex(s => s.kind !== PK.Field);
    if (at < 0) return steps.length > 0 || place.base.kind === VK.Global;
    if (
      at !== steps.length - 1 ||
      steps[at].kind !== PK.Index ||
      (place.deref && steps[at].from.kind !== TK.Array && steps[at].from.kind !== TK.Fixed)
    )
      return false;
    const id = this.facts.idOf(steps[at].from) * 2;
    return !w.arrays.has(id) && !w.arrays.has(id + 1) && this.assigned.every(written => this.isApart(place, written));
  }

  /** `isPlain`: what has been found out on the way to it has been asked before the loop. */
  private canGo(ins: Ins, isPlain: boolean, isCertain: boolean): boolean {
    let isReady = ins.dst?.defs === 1 && !ins.dst!.addressed && !ins.dst!.zeroed && ins.dst!.type.kind !== TK.Struct && !ins.throws;
    eachOperand(ins, v => void (isReady &&= this.isFixed(v)));
    if (!isReady || (ins.checked && !ins.guards && !isCertain) || !this.p.types.isCopy(ins.dst!.type)) return false;
    if (ins.op === Op.Borrow) return ins.isStable;
    if (ins.op === Op.Load || ins.op === Op.Len) return this.staysTheSame(ins);
    if (ins.op === Op.Prim) return ins.name === "tail" || (ins.name === "atLeast" && isPlain);
    if (ins.name === "stage") return !this.writes.keys.has(this.p.stages!.changes().key);
    return ins.op === Op.Mov || ins.op === Op.Conv || (ins.op >= Op.Bin && ins.op <= Op.Is && !ins.a!.type.isRaw);
  }

  /** It has to do with promises, and with nothing that the function has been given. */
  private isGeneral(ins: Ins): boolean {
    let is = ins.place === null || (!ins.place.deref && ins.place.projs.length === 1 && ins.dst?.type.kind === TK.Int);
    eachOperand(ins, v => void (is &&= v.kind >= VK.Global || this.general.has(v)));
    if (is) this.general.add(ins.dst);
    return is;
  }

  /** What has told that the element is there may have stayed in the loop. */
  private askForRoom(load: Ins): void {
    const place = load.place,
      last = place?.projs.at(-1);
    if (load.op !== Op.Load || last?.kind !== PK.Index || !last!.checked) return;
    const size = this.made(Op.Len, B.Add, this.p.types.len, place!.base, null, load);
    size.a = null;
    size.place = new Place(place!.base, place!.deref, place!.projs.slice(0, -1), last!.from);
    const how = last!.index!.type.lo >= 0 ? B.Lt : B.Inside;
    this.provided(this.once(this.made(Op.Bin, how, this.p.types.bool, last!.index!, this.once(size), load)), true);
  }

  private narrows(ins: Ins): boolean {
    const [from, to] = [ins.a?.type, ins.dst?.type];
    return ins.op === Op.Conv && !ins.wraps && from!.kind === TK.Int && to!.kind === TK.Int && (from!.lo < to!.lo || from!.hi > to!.hi);
  }

  private askForRange(conv: Ins): void {
    const test = this.made(Op.Is, B.Add, this.p.types.bool, conv.a!, null, conv);
    test.ty = conv.dst!.type;
    this.provided(this.once(test), true);
  }

  private take(ins: Ins): void {
    const c = copyOf(
      ins,
      v => this.names.get(v) ?? v,
      b => b,
    );
    let passes = ins.op === Op.Len && this.longer.has(this.facts.idOf(ins.place!.type));
    if (ins.op !== Op.Load) eachOperand(ins, v => void (passes ||= this.passing.has(v)));
    c.dst = this.made(Op.Mov, B.Add, ins.dst!.type, ins.dst!, null, ins).dst;
    c.dst!.isWide = ins.dst!.isWide;
    c.dst!.def = c;
    c.isEarly = !ins.checked;
    this.askForRoom(c);
    if (this.narrows(c)) this.askForRange(c);
    if ((ins.op === Op.Load && !ins.isStable) || ins.op === Op.Borrow) this.loads++;
    const early = ins.op === Op.Mov && ins.a!.type === ins.dst!.type && c.a!.defs < 2 ? c.a! : this.once(c);
    this.names.set(ins.dst!, early);
    if (ins.op === Op.Len && !passes) this.lengths++;
    if (passes) this.passing.add(ins.dst!);
    else this.changes.push(() => become(ins, early));
  }

  /** True if the test has been made before the loop. */
  private askFirst(end: Ins): boolean {
    if (end.op !== Op.Br || end.to!.cold === end.other!.cold) return false;
    const holds = end.other!.cold;
    this.provided(this.names.get(end.a!) ?? end.a!, holds);
    if (this.passing.has(end.a!)) return true;
    this.tests++;
    this.changes.push(() => {
      end.to = holds ? end.to : end.other;
      end.op = Op.Jmp;
      end.a = end.other = null;
    });
    return true;
  }

  /** In how many of the rounds the blocks behind it are come to. */
  private passOn(b: Block, share: Map<Block, number>): void {
    const end = b.last(),
      own = share.get(b) ?? 0;
    const chance = end.op !== Op.Br || end.other!.cold ? 1 : end.to!.cold ? 0 : end.chance < 0 ? 0.5 : end.chance;
    const loop = this.tree.loop[b.order];
    const add = (to: Block, part: number): void => {
      const leaves = loop !== this.head.order && !this.tree.isIn(to.order, loop);
      share.set(to, (share.get(to) ?? 0) + (leaves ? (share.get(this.fn.blocks[loop]) ?? 0) : part));
    };
    if (end.to !== null && end.to.order > b.order) add(end.to, own * chance);
    if (end.op === Op.Br && end.other!.order > b.order) add(end.other!, own * (1 - chance));
  }

  /** False if it has hoped in vain. */
  run(): boolean {
    if (
      !this.tree.hasOneDoor[this.head.order] ||
      this.choice.isUnsettled ||
      !this.body.every(b => b.ins.every(ins => this.noteEffects(ins)))
    )
      return true;
    /** What is known there does not depend on a choice that has been left in the loop. */
    const free = new Set<int>([this.tree.above[this.head.order]]);
    const bound = new Set<int>(),
      joined = new Set<int>();
    const ends = this.tree.before[this.head.order].filter(from => from >= this.head.order);
    const share = new Map<Block, number>([[this.head, 1]]);
    for (const b of this.body) {
      const above = this.tree.above[b.order];
      if (b.cold || b.isUnsettled) continue;
      this.passOn(b, share);
      if (free.has(above) && !(bound.has(above) && this.tree.before[b.order].length === 1)) free.add(b.order);
      if (bound.has(above) || joined.has(above)) joined.add(b.order);
      const isWanted = free.has(b.order) && (!handsOver(this.choice) || ends.every(end => this.tree.leadsTo(b.order, end)));
      const isLikely = free.has(b.order) && (share.get(b) ?? 0) >= SOME;
      for (const ins of b.ins)
        if ((isWanted || (isLikely && !this.narrows(ins)) || this.isGeneral(ins)) && this.canGo(ins, !joined.has(b.order), b === this.head)) this.take(ins);
      const end = b.last();
      const asks = isWanted || this.isGeneral(end) || (isLikely && (this.names.get(end.a ?? this.like.a!) ?? end.a)?.def?.op === Op.Is);
      if (end.a !== null && this.isFixed(end.a) && !(asks && this.askFirst(end))) bound.add(b.order);
    }
    this.hopes = false;
    for (let i = 0; i < this.hoped.length; i += 2) if (!this.isApart(this.hoped[i], this.hoped[i + 1])) return false;
    const pays = handsOver(this.choice) || (this.tests >= FEWEST_TESTS && this.loads > 0);
    if (!pays && this.lengths === 0) return true;
    for (const change of this.changes) change();
    const asks = this.like.a!.def!,
      way = new Ins(Op.Jmp, this.like.pos);
    asks.init = pays;
    way.to = this.blocks[0];
    this.choice.ins = [...this.choice.ins.filter(ins => ins !== asks && ins !== this.like), way];
    this.last().ins.push(asks, this.like);
    this.fn.blocks.push(...this.blocks);
    return true;
  }
}

/** The blocks have been laid out. */
export function askAhead(fn: Fn, p: Program, facts: Facts): void {
  countDefinitions(fn);
  const choices = fn.blocks.filter(isChoiceOfLoop);
  const tree = choices.length === 0 ? null : new Tree(fn);
  for (const b of choices) {
    const head = loopAfter(b, tree!);
    if (head !== null && !new Ahead(p, facts, tree!, b, head, true).run()) new Ahead(p, facts, tree!, b, head, false).run();
  }
}

/** After the proof. Such a check could fail through no fault of the program. */
export function checksEarly(fn: Fn): boolean {
  return fn.blocks.some(b =>
    b.ins.some(ins => ins.isEarly && (ins.place !== null ? !ins.isProven() : ins.op !== Op.Prim && ins.checked && !ins.guards)),
  );
}
