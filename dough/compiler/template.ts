"use dough";
import { seatOf, sitTogether } from "./env.ts";
import { Ask, Effect, Flow } from "./flow.ts";
import { Habits } from "./habits.ts";
import { countDefinitions } from "./inline.ts";
import { Block, Fn, Ins, Op, VK, Var, successors } from "./ir.ts";
import { ClassInfo, Field, TK, Type, Types } from "./types.ts";

export function eachOperand(ins: Ins, visit: (v: Var) => void): void {
  if (ins.a !== null) visit(ins.a);
  if (ins.b !== null) visit(ins.b);
  for (const a of ins.args) visit(a);
  const place = ins.place;
  if (place === null) return;
  visit(place.base);
  for (const s of place.projs) if (s.index !== null) visit(s.index);
}

export const enum Role {
  None,
  Code,
  Ops,
  Constants,
  Caches,
  Registers,
  Memory,
  Gists,
  Stack,
  Cache,
}

/** It lends a variable that holds a single value, or sees to the realm or the frames itself. A copy has its own ideas about these. */
export function isAwkward(fn: Fn, ts: Types): boolean {
  const is = (ins: Ins): boolean => {
    const base = ins.place?.base;
    if (base?.kind === VK.Global) return base.name === "vm" || (base.name === "realm" && ins.op === Op.Store);
    return ins.op === Op.Addr && !ins.place!.deref && base!.type.kind !== TK.Struct && ts.isCopy(base!.type);
  };
  return fn.blocks.some(b => b.ins.some(is));
}

export function findUses(fn: Fn): void {
  countDefinitions(fn);
  for (const v of fn.vars) v.isUsed = v.isPinned = false;
  for (const b of fn.blocks) for (const ins of b.ins) eachOperand(ins, v => void (v.isUsed = true));
  for (const b of fn.blocks) {
    for (const ins of b.ins) if ((ins.op === Op.Addr || ins.op === Op.Borrow) && ins.dst!.isUsed && !ins.place!.deref) ins.place!.base.isPinned = true;
  }
}

/** What has to be known of a function to run it on values that are partly known. */
export class Outline {
  /** By the order of a block. */
  private readonly ways: Int32Array;
  readonly live = new Map<Block, Gc<Var[]>>();

  constructor(readonly fn: Fn) {
    if (fn.blocks.some((b, i) => b.order !== i)) throw new Error("The blocks of " + fn.name + " are not in order");
    this.ways = new Int32Array(fn.blocks.length);
    findUses(fn);
    this.findLive();
  }

  /** What is only another name for a value is not followed by itself. */
  dropCopies(ts: Types, canBe: (v: Var) => boolean): void {
    for (const v of this.fn.vars) v.isSolid = v.isPinned || v.zeroed || !ts.isCopy(v.type);
    const isPlain = (v: Var): boolean => v.kind < VK.Global && v.defs === 1 && !v.lasts && !v.isSolid && canBe(v);
    const isCopy = (v: Var): boolean => v.def?.op === Op.Mov && isPlain(v) && isPlain(v.def.a!);
    for (const v of this.fn.vars) {
      let first = v;
      while (isCopy(first)) first = first.def!.a!;
      if (first !== v) sitTogether(v, first);
    }
    for (const v of this.fn.vars) seatOf(v);
    this.setLive(b => [...new Set<Var>(this.live.get(b)!.map(v => v.original ?? v))]);
  }

  isJoin(b: Block): boolean {
    return this.ways[b.order] > 1;
  }

  private findLive(): void {
    const before = new Map<Block, Gc<Block[]>>();
    const sets = new Map<Block, Gc<Set<Var>>>();
    const kills = new Map<Block, Gc<Set<Var>>>();
    for (const b of this.fn.blocks) before.set(b, []);
    for (const b of this.fn.blocks) {
      const uses = new Set<Var>();
      const defs = new Set<Var>();
      const link = (next: Block): void => {
        before.get(next)!.push(b);
        this.ways[next.order]++;
      };
      for (const ins of b.ins) {
        eachOperand(ins, v => {
          if (v.kind !== VK.Const && v.kind !== VK.Global && !defs.has(v)) uses.add(v);
        });
        if (ins.throws && ins.handler !== null) link(ins.handler);
        if (ins.dst !== null) defs.add(ins.dst);
      }
      successors(b.last(), link);
      sets.set(b, uses);
      kills.set(b, defs);
    }
    const work = this.fn.blocks.slice();
    while (work.length > 0) {
      const b = work.pop()!;
      for (const p of before.get(b)!) {
        const into = sets.get(p)!;
        const size = into.size;
        const isThrownTo = p.ins.some(ins => ins.throws && ins.handler === b);
        for (const v of [...sets.get(b)!]) if (!kills.get(p)!.has(v) || (isThrownTo && v.defs > 1)) into.add(v);
        if (into.size > size) work.push(p);
      }
    }
    this.setLive(b => [...sets.get(b)!]);
  }

  /** Many blocks have the same list. */
  private setLive(at: (b: Block) => Gc<Var[]>): void {
    const numbers = new Map<Var, int>(), lists = new Map<string, Gc<Var[]>>();
    for (const b of this.fn.blocks) {
      const vars = at(b), key = vars.map(v => numbers.get(v) ?? numbers.set(v, numbers.size).size - 1).join();
      if (!lists.has(key)) lists.set(key, vars);
      this.live.set(b, lists.get(key)!);
    }
  }
}

/** Samples of what lets a list begin inside its owner */
export class Lodger {
  constructor(
    readonly room: Field,
    readonly fills: Ins,
    readonly views: Ins,
    readonly lodges: Ins,
  ) {}
}

/** An interpreter, as what copies are made of. */
export class Template extends Outline {
  readonly head: Block;
  readonly pc: Var;
  readonly self: Var;
  /** The copies treat it as their last register. */
  readonly scope: Var;
  /** Samples of what reads the stack, and of what reads and sets its top. */
  readonly stack: Ins;
  readonly handed: Ins;
  readonly realm: Ins;
  readonly closures: Ins;
  /** Of what notes where a function is, and of what reads the number of functions that are running. */
  readonly setsPosition: Ins;
  readonly getsDepth: Ins;
  readonly setsDepth: Ins;
  readonly setsFrame: Ins;
  readonly setsNative: Ins;
  readonly getsTop: Ins;
  readonly asks: Ins;
  readonly setsTop: Ins;
  /** Of what makes room in a list of values, and of what appends to it. */
  readonly reserves: Ins;
  readonly pushes: Ins;
  /** The least room first */
  readonly lodgers: Lodger[] = [];
  /** The fields that lead from an object to its mark. */
  readonly path: Field[] = [];
  /** The field that the tables of variables come from. */
  readonly variables: Field;
  readonly scopeOfFunction: Field;
  /** What `isClear` looks at in a copy, and what is written when that changes. */
  readonly getsSpoiled: Ins;
  readonly bits: Field;
  readonly habits = new Habits();
  readonly library = new Map<string, Fn>();
  private readonly decoder: Ins;
  private readonly outlines = new Map<Fn, Outline>();

  constructor(
    fn: Fn,
    private readonly ts: Types,
  ) {
    super(fn);
    let decoder = fn.blocks[0];
    for (const b of fn.blocks) if (b.last().cases.length > decoder.last().cases.length && b.last().op === Op.Switch) decoder = b;
    this.head = fn.blocks.findLast(b => b.isLoop && b.order <= decoder.order && decoder.order < b.loopEnd)!;
    const all = fn.blocks.flatMap(b => b.ins.slice());
    this.stack = all.find(ins => ins.place?.base.name === "stack")!;
    this.handed = all.find(ins => ins.place?.base.name === "handed")!;
    this.realm = all.find(ins => ins.place?.base.name === "realm")!;
    this.setsPosition = all.find(ins => this.notesPosition(ins))!;
    this.getsDepth = all.find(ins => ins.op === Op.Load && ins.place!.base.name === "vm")!;
    this.closures = all.find(ins => ins.place?.base.name === "knownClosures")!;
    this.setsDepth = all.find(ins => ins.op === Op.Store && ins.place!.base.name === "vm")!;
    this.setsFrame = all.find(ins => ins.op === Op.Store && ins.place!.base.def?.place?.base.name === "frames")!;
    this.setsNative = all.find(ins => ins.op === Op.Store && ins.place!.base.name === "nativesCalled")!;
    this.getsTop = all.find(ins => ins.name === "stackUsed")!;
    this.asks = all.find(ins => ins.name === "stackIsLow" && ins.args[0].num === 1)!;
    this.setsTop = all.find(ins => ins.name === "stackInUse")!;
    this.reserves = all.find(ins => ins.name === "vecReserve")!;
    this.pushes = all.find(ins => ins.name === "vecPush" && ins.ty === this.reserves.ty)!;
    for (const lodges of all.filter(ins => ins.name === "lodge")) {
      let views = lodges.args[1].def!;
      while (views.op !== Op.Borrow) views = views.a!.def!;
      const room = views.place!.projs[0].field!;
      this.lodgers.push(new Lodger(room, all.find(ins => ins.a !== null && ins.place?.projs.at(0)?.field === room)!, views, lodges));
    }
    this.lodgers.sort((a, b) => a.room.type.room - b.room.type.room);
    for (let v = all.find(ins => ins.name === "isMarked")!.args[1]; this.path.length < 2; v = v.def!.a ?? v.def!.place!.base) {
      if (v.def!.op === Op.Load) this.path.unshift(v.def!.place!.projs[0].field!);
    }
    this.scope = fn.vars.find(v => v.name === "scope")!;
    this.variables = this.scope.type.cls!.tail!;
    this.scopeOfFunction = fn.params.find(v => v.name === "fn")!.type.cls!.field("scope")!;
    const words = all.filter(ins => ins.name === "isClear").map(ins => ins.args[0].def!);
    for (let i = 0; i < words.length; i++) while (words[i].op !== Op.Load) words[i] = words[i].a!.def!;
    this.getsSpoiled = words.find(word => word.place!.base.name === "spoiled")!;
    this.bits = words.find(word => word !== this.getsSpoiled && word.place!.projs[0].field !== null)!.place!.projs[0].field!;
    this.self = fn.params.findLast(v => v.name === "self")!;
    this.decoder = decoder.last();
    this.pc = fn.vars.find(v => v.name === "pc")!;
    const [setsUnits, ...forWovenCode] = all.filter(ins => ins.dst?.name === "ops");
    for (const ins of forWovenCode) [ins.op, ins.dst, ins.a] = [Op.Nop, null, null];
    setsUnits.dst!.defs = 1;
    setsUnits.dst!.def = setsUnits;
    for (const v of fn.vars) v.role = ["code", "ops", "K", "caches", "R", "memory", "gists"].indexOf(v.name) + 1;
    for (const v of this.live.get(this.head)!) v.lasts = v !== this.scope;
    for (const v of fn.vars) v.isPeculiar = v.lasts || v.name !== "";
    this.dropCopies(ts, v => v.name === "" && v.kind !== VK.Param);
  }

  /** Whether the direct copy of `callee` has this parameter of the interpreter. */
  isPassed(callee: Subject, v: Var): boolean {
    return (v === this.self && callee.field("usesThis") !== 0) || (v.name === "fn" && callee.field("only") === 0) || (v.name === "newTarget" && callee.field("usesNewTarget") !== 0);
  }

  /** Of the parameters of a copy. */
  typesFor(subject: Subject, isDirect: boolean): Type[] {
    const types = this.fn.params.filter(v => !isDirect || this.isPassed(subject, v)).map(v => (isDirect && v === this.self ? subject.signature[0] : v.type));
    if (isDirect) types.push(this.setsPosition.place!.projs[0].index!.type, ...subject.signature.slice(1));
    return types.map(type => (type.kind === TK.Class ? type.cls!.type! : type));
  }

  notesPosition(ins: Ins): boolean {
    return ins.op === Op.Store && ins.place!.base.name === "framePositions";
  }

  isInside(b: Block): boolean {
    return b.order >= this.head.order && b.order < this.head.loopEnd;
  }

  bail(op: int): Block {
    return this.decoder.targets[this.decoder.cases.indexOf(op)];
  }

  outlineOf(fn: Fn): Outline {
    let known = this.outlines.get(fn);
    if (known === undefined) {
      known = new Outline(fn);
      known.dropCopies(this.ts, () => true);
      this.outlines.set(fn, known);
    }
    return known;
  }
}

/** A constant of the program that is an object of the interpreter's. */
export abstract class Thing {
  /** Its realm is the current one. */
  isAtHome = false;
  /** A number that does not change, or NaN. */
  abstract field(name: string): number;
  /** The function that the field has whenever it is called. */
  abstract closure(name: string): ClassInfo | null;
  /** What the field has for good. */
  abstract part(name: string): Thing | null;
}

/** A function of the program that the interpreter is specialized for. */
export abstract class Subject {
  /** The copy that can be called like the interpreter. */
  fn: Fn | null = null;
  /** It has one that cannot be called by name. */
  hasCopy = false;
  /** The copy that takes the arguments as values. */
  direct: Fn | null = null;
  /** What goes on after a stop. */
  resumed: Fn | null = null;
  /** What that one expects of `this` and of the arguments. */
  readonly signature: Type[] = [];
  flow: Flow | null = null;
  /** The copy is to hand over at once. */
  isGivenUp = false;
  /** See `Jam`. */
  jams = true;
  /** Where the general copy can be asked to take over. */
  readonly handovers = new Set<int>();
  /** The instruction that does that. */
  abstract bailsWith(): int;

  abstract name(): string;
  abstract size(): int;
  /** The size of what is expected to run. */
  abstract weight(): int;
  abstract unit(i: int): int;
  abstract registers(): int;
  /** A field of the code that has its final value: a number, 0 or 1 for a boolean, 0 for null. NaN for the others. */
  abstract field(name: string): number;
  abstract element(field: string, i: int): number;
  /** Undefined if it has to be loaded. */
  abstract constant(i: int): number | string | null | undefined;
  abstract thing(i: int): Thing | null;
  /** What the instruction gets, as long as the promises hold. */
  abstract thingAt(pc: int): Thing | null;
  /** Likewise for a cache. */
  abstract cached(cache: int, field: string, i: int): number;
  abstract numbered(id: int): Subject | null;
  abstract meetsParts(pc: int): boolean;
  /** Of the arrays that the instruction has seen. */
  abstract leastLength(pc: int): number;
  /** It only goes that way if the register counts as true. */
  abstract findsTrue(pc: int, to: int, register: int): boolean;
  /** How many of them may be written out one after the other. */
  abstract rounds(body: int[], before: int[]): int;
  /** Something is learned from a copy that gives up here. */
  abstract isLookedAt(pc: int): boolean;
  /** The interpreter goes back to a copy from here. */
  abstract isLoop(pc: int): boolean;
  /** Into a loop that begins without a test. */
  abstract fallsFrom(pc: int): boolean;
  /** A copy has handed over where the loop begins. */
  abstract wasLeftAt(pc: int): boolean;
  /** What follows this jump has been run each time before it was taken again. */
  abstract comesBackAfter(pc: int): boolean;
  /** The kinds of their elements, typed arrays apart. */
  abstract usual(pc: int): int;
  /** The instruction that gets the element which this one comes across. */
  abstract readerAt(pc: int): int;
  /** Numbers that are no integers of up to 48 bits: in the register, or else among those elements. */
  abstract sawFractions(pc: int, register: int): boolean;
  abstract madeFractions(pc: int): boolean;
  /** The caller that has had for `this` what the instruction comes up with */
  abstract leadsBackTo(pc: int): Subject | null;
  /** The instruction after `pc` if that adds `register` to another one or takes it from that, or -1. */
  abstract addsNext(pc: int, register: int): int;
  /** The parameter that it is worth a copy for each kind of, or -1. */
  abstract dependsOn(): int;
  abstract wasGiven(parameter: int): int;
  /** The instructions that often read a property of two kinds of objects, and these kinds. */
  abstract wavers(): Map<int, int>;
  abstract nameOfClass(number: int): string;
  /** The instruction has never got to `unusual()`. */
  abstract isUneventful(pc: int): boolean;
  /** The loop with this header and so many instructions goes round often enough. */
  abstract peels(pc: int, size: int, stops: boolean): boolean;
  /** The number of a cache that says where objects have that property. */
  abstract planFor(name: string | null, writes: boolean): int;
  abstract cachedText(cache: int, field: string): string;
  /** There is no use in asking whether these are clear. */
  abstract wasBroken(bits: int): boolean;
  /** The code of a function inside. */
  abstract inner(i: int): Subject | null;
  abstract isTrueOfNative(id: int, field: string): boolean;
  /** What a frame notes for the instruction, in a function that is run in place of the call `around`, if that is not 0. */
  /** `native`: the origin of the built-in function that runs, or 0 */
  abstract position(pc: int, around: number, hasFrame: boolean, native: u32): number;
  /** Positive if a trace can tell it by its origin, negative if by what it says of itself */
  abstract placeOfNative(origin: u32): int;
  /** Among the counts of broken promises. */
  abstract placeOfPromise(promise: int): int;
  abstract handlerFor(pc: int): int;
  /** The bits of `Ask`. What it leaves out of `High` and `Sign` makes no difference, whatever the operands are. */
  abstract asks(pc: int, register: int, ofResult: int): int;
  /** All that depends on which numbers it gets is its result. */
  abstract computes(pc: int): boolean;
  /** The register with a string that the instruction makes longer, or -1. */
  abstract appendsTo(pc: int): int;
  /** The register that says where the loop is in the array that it goes through, or -1. */
  abstract walks(loop: int): int;
  /** It adds something to a variable. */
  abstract increases(pc: int): boolean;
  /** The register that it compares with something to jump, or -1. */
  abstract limits(pc: int): int;
  abstract moves(pc: int): boolean;
  /** The instruction does not care what is in the register. */
  abstract putsAway(pc: int, register: int): boolean;
  /** 1: its operands may as well be strings, unless one is a number. 2: they may be anything. */
  abstract ambiguity(pc: int): int;
  /** Its first operand is hardly ever anything but an object. */
  abstract wantsObject(pc: int): boolean;
  /** What the instruction probably calls. */
  abstract callees(pc: int, name?: string): Subject[];
  /** Where a profile has seen it call a function of the program. */
  abstract callsAt(): int[];
  abstract callsInLoop(): boolean;
  /** A number for the global variable that is read or assigned there, or 0. */
  abstract globalAt(pc: int): int;
  /** With numbers, straight on. */
  abstract onlyComputes(depth: int): boolean;
  abstract constructs(pc: int): boolean;
  /** The name of the built-in function that it probably calls, or "". */
  abstract builtin(pc: int): string;
  /** The built-in functions that it has called. Null if that is not known. */
  abstract natives(pc: int): string[] | null;
  abstract inlines(pc: int, callee: Subject, isInLoop: boolean, share: number): boolean;
  /** How many of the calls of `callee` come from there, if `share` of those of this one are counted. */
  abstract shareOf(pc: int, callee: Subject, share: number): number;
  /** It is worth much code. */
  abstract isHot(pc: int, share: number): boolean;
  abstract effectOf(pc: int): Effect;
  abstract lengthAt(pc: int): int;
  /** How often it was executed. */
  abstract times(pc: int): number;
  abstract isProfiled(): boolean;
  abstract wasExecuted(pc: int): boolean;
  /** The next thing that happens to its result is a comparison, and probably the last. */
  abstract isOnlyCompared(pc: int): boolean;
  /** It runs no other code, or that is found out before it has done anything. */
  abstract isCheap(pc: int): boolean;
  /** Whatever it is given, it says yes or no. */
  abstract onlyTests(pc: int): boolean;
  abstract isCall(pc: int): boolean;
  /** For a general copy: it is worth more code, and it is hardly ever run. */
  abstract isBrisk(pc: int, isInLoop: boolean): boolean;
  abstract isOutOfTheWay(pc: int): boolean;
  /** The register whose property a general copy looks for in place, or -1. */
  abstract holderAt(pc: int, isInLoop: boolean): int;
  abstract holdsDoubles(register: int): boolean;
  /** 1 an `i32`, 2 a double, where the loop starts. */
  abstract heldIn(loop: int, register: int): int;
  /** Where the interpreter can hand over to a copy. */
  abstract reentries(): int[];
  /** The kinds of value that the register had before the instruction, as bits. `register` -1: of what it produced. */
  abstract seen(pc: int, register: int): int;
  /** By bit. From the first exact one on, a class is meant without those that extend it. */
  abstract kindsOfValues(): Type[];
  abstract firstExactKind(): int;
  /** The kinds that tell more of a string. */
  abstract forms(): int;
}
