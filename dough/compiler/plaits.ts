"use dough";
// This comes after the proof, so it is trusted. See "Plaits" in nucleus/README.md.
import { unitNamedBy } from "./braids.ts";
import { allocates } from "./contracts.ts";
import type { Emitter } from "./emit.ts";
import { Handlers } from "./handlers.ts";
import { B, Block, Fn, Ins, Op, PK, successors, VK, Var } from "./ir.ts";
import { forgetting, redefined } from "./stencils.ts";
import { DISPATCH, OUTSIDE, Piece } from "./threaded.ts";
import { Rep, TK, Type } from "./types.ts";

export const plaits = (fn: Fn): boolean => fn.directives.includes("use plaited");

const TURNS = ["callThrough", "jumpThrough", "goBack", "byRow"];
const LOOKS = ["valueIn", "wordIn", "floatIn"];
const SPREADS = ["spread", "spreadList", "regroup", "spreadAs", "settled"];
const TAKES = ["takeFraction", "takeNumber", "takeTwo", "takeTwoNumbers", "takeTwoOf", "takeTwoNumbersOf"];
const PUTS = ["putTwo", "putTwoNumbers"];
const BADGES = ["isShowing", "seemsShowing", "showing", "pinOn"];
const TELLING = ["tellOf", "told"];
/** In the order of the forms in `find_field`. The last three have those of the second to the fourth. */
const FIELDS = ["valueInField", "intInField", "truthInField", "numberInField", "putCellInField", "boxIntInField", "boxedInField", "wholeInField", "putAnyInField", "putOtherInField", "beAtStage", "goToStage", "putIntInField", "putTruthInField", "putNumberInField"];
/** Besides what is pure. They leave all arrays where they are, and as long. */
const CALM = ["store16", "store32", "store64", "sewnAs", "giveUp", "branch", "byRow", "atLength", "rarely", "usually", "fraction", "handed", "award", "badgeOf", "classOfCell", ...FIELDS, ...SPREADS, ...BADGES, ...TELLING, ...TAKES, ...PUTS];
export const ONLY_IN_PLAITS = ["spools", "sewnAs", "giveUp", "branch", "handed", "callThrough", "jumpThrough", "goBack", "stackPlace", "bornAtStage", ...FIELDS, ...LOOKS, ...SPREADS, ...BADGES, ...TELLING, ...TAKES, ...PUTS];
export const ALSO_IN_PLAITS = ["byRow", "selectAmong"];
const BEGINS = "begins each round with `anywhere` and `anyLevel`";
const UNITS = [1, 2, 3, 4];
const EIGHT = [1, 2, 3, 4, 5, 6, 7, 8];
const AT_A_GATE = 6;
/** See nucleus/README.md, "Names". */
const TAG = "BY_MACHINE(TAG_I32,NO)";
const VALUE = 1;
const SAME = 255;
/** A value that has been seen at a stage */
const AT_STAGE = 56;
const enum InField {
  Cell = 5,
  Number = 7,
  Whole,
  Any,
  Other,
  Nothing,
  GoesOn,
  IsBorn,
}
/** The last types: how many elements of 1, 2, 4, 8 bytes there are, and where values, doubles and mere bits begin. */
const enum Spread {
  Count = 57,
  Values = 61,
  Doubles,
  Bits,
}
/** After all cases. */
const enum Case {
  Move = 1008,
  MoveFloat,
  Keep,
  KeepFloat,
  Fetch,
  FetchFloat,
  Swap,
  SwapFloats,
  Open,
  Close,
  Jump,
  Never,
  Copy,
}
// As in nucleus/runtime.c and bun/cc/opt/spools.ts.
const enum Where {
  Word,
  Float,
  Frame,
  Tied,
}
const enum Does {
  Call = 1,
  LoseFloats = 2,
  LoseWords = 4,
  PassSix = 8,
  Leave = 16,
  Open = 32,
  Close = 64,
  IsCalm = 128,
}
const enum Strand {
  Onward = 9,
  Again,
  Back,
  Aside,
  Deeper,
  Shallower,
}
const enum Form {
  IsLong = 1 << 10,
  Tie = 1 << 11,
  IsBare = IsLong | (7 * Tie),
  Number = 1 << 14,
  GivesUp = 1 << 17,
  Branches = 1 << 18,
  IsSure = 1 << 19,
  Kept = 1 << 20,
  IsProven = 1 << 23,
  IsLate = 1 << 24,
}
const formOf = (i: int): int => (i < 1024 ? i : (i - 1024) | Form.IsLate);
/** Beside the unit that names what has the room. */
const enum Room {
  IsSettled = 4,
  IsShown = 8,
  IsNeeded = 16,
  Spreads = 32,
  Regroups = 64,
  UsesSpread = 128,
}

const enum Badge {
  None,
  IsFound,
  IsPinned,
}
/** Beside that */
const enum Told {
  Becomes = 4,
  IsNeeded = 8,
  IsAtFive = 16,
  /** Of the place in unit 5 */
  IsNotFirst = 32,
}

const isPlain = (op: Op): boolean => op <= Op.Borrow || (op >= Op.Len && op <= Op.Is) || op === Op.FactDef || op === Op.FactUse || op === Op.Assume || op === Op.Require || (op >= Op.Jmp && op !== Op.Throw);
const isAbout = (ins: Ins, v: Var): boolean => (ins.op === Op.Len && ins.place === null) || ((ins.op === Op.Len || ins.op === Op.Load || ins.op === Op.Store) && ins.place!.base === v && ins.a !== v && (ins.op === Op.Len || ins.place!.projs.length === 1));
const canBeSewn = (t: Type): boolean => t.kind === TK.Any || t.kind === TK.Class || t.kind === TK.Str;
const isBank = (e: Emitter, v: Var): boolean => v.type.name === "Window" && e.origin(v).def?.name === "spools";

/** What stands for an element of a bank, or nothing if it is none. */
export function spoolOf(e: Emitter, ins: Ins): string {
  if (!isBank(e, ins.place!.base)) return "";
  const index = e.origin(ins.place!.projs[0].index!);
  return index.kind === VK.Const ? `W[${index.num}]` : (ins.op === Op.Load ? "h" : "g") + unitNamedBy(e, index);
}

/** The unit that names what has, or is, the array of which it takes the element that the fifth unit says. Or 0. */
export function ownerOf(e: Emitter, ins: Ins): int {
  const only = (v: Var): Ins | null => (e.origin(v).defs === 1 ? e.origin(v).def : null);
  const place = ins.place!, it = only(place.base);
  if (place.projs.length !== 1 || place.base.type.kind !== TK.Fixed) return 0;
  if (only(place.projs[0].index!) === null || unitNamedBy(e, place.projs[0].index!) !== 5) return 0;
  const of = it?.name === "tail" ? only(it.args[0]) : it, from = of?.name === "told" ? only(of.args[0]) : of;
  return from?.op === Op.Load && isBank(e, from.place!.base) ? unitNamedBy(e, from.place!.projs[0].index!) : 0;
}

export function leadsToTold(e: Emitter, base: Var): boolean {
  const o = e.origin(base), of = o.defs === 1 && o.def?.name === "tail" ? e.origin(o.def.args[0]) : o;
  return of.defs === 1 && of.def?.name === "told";
}

function lengthAtBirth(e: Emitter, v: Var): int {
  const made = e.origin(v).defs === 1 ? e.origin(v).def : null;
  const length = made?.op === Op.New && made!.dst!.type.cls?.tail != null ? e.origin(made!.a!) : null;
  return length?.kind === VK.Const ? Math.min(length!.num, 64) & 255 : 0;
}

export function asInPlaits(e: Emitter, ins: Ins, text: string): string {
  if (ins.name === "sewnAs") return `(${e.l.stored(ins.dst!.type)})SEWN${unitNamedBy(e, ins.args[0])}`;
  if (ins.name === "spreadAs") return `((Sl){(ptr)h${unitNamedBy(e, ins.args[0])},h4})`;
  if (ins.name === "settled") return "g1=(u64)SEWN5";
  if (ins.name === "showing") return `(ptr)${e.atom(ins.args[0])};if(UNLIKELY(!${text.replace("P_showing", "P_isShowing")}))goto again_`;
  if (FIELDS.includes(ins.name)) return text.replace("(", e.origin(ins.args[1]).kind !== VK.Const ? "(AT_ANY," : e.origin(ins.args[1]).num === 0 ? "(AT_ONE," : "(AT_ONLY,");
  return ins.name === "atLength" ? "AT_LENGTH" : ins.name === "giveUp" ? "goto again_" : text;
}

/** What a case does with its units. By unit, the number of a type or 0. */
class Uses {
  readonly reads: Gc<int[]> = [0, 0, 0, 0, 0];
  readonly writes: Gc<int[]> = [0, 0, 0, 0, 0];
  readonly sewn: Gc<int[]> = [0, 0, 0, 0, 0, 0, 0, 0];
  readonly names = new Set<string>();
  /** A bit for each unit that is taken as it is. */
  numbers = 0;
  /** See `ownerOf`: of what is tested for its length, and whether it is on all ways. */
  owner = 0;
  showsRoom = false;
  /** What the first unit gets has just been made with so long a tail. */
  fresh = 255;
  readsSix = false;
  needsTime = false;
  /** See `Room`. */
  spread = 0;
  /** See `placeShown`. */
  place = 0;
  badge: Badge = Badge.None;
  told: int = 0;
  putsWhereTold = false;
  /** The form of the field, the unit that names what has it, and whether one stage is looked for */
  field: int = 0;
  holder = 0;
  isAtOne = false;
  shifts = false;
  storesValue = false;
  throws = false;

  has(some: string[]): boolean {
    return some.some(it => this.names.has(it));
  }

  named(k: int): int {
    return this.reads[k] | this.writes[k];
  }
}

/** The cases of an interpreter whose registers have types. It is never run as it stands. */
export class Plaits {
  private readonly types: Type[] = [];
  private readonly pc: Var;
  private readonly units: Var;
  private readonly depth: Var;
  private readonly window: Var;
  private readonly lasting: Gc<Var[]>;
  private readonly text: string[] = [];
  private readonly names: string[] = [];
  private readonly forms: int[] = [];
  private readonly needs: string[] = [];

  constructor(private readonly h: Handlers) {
    const { e, fn, t } = h;
    const ahead = t.blocks.filter(b => t.of(b) === DISPATCH).flatMap(b => b.ins.filter(ins => ins.op !== Op.Nop));
    const hidden = (prim: string): Var => {
      const it = ahead.find(ins => ins.name === prim);
      this.must(it !== undefined, BEGINS);
      return e.origin(it!.args[0]);
    };
    this.pc = hidden("anywhere");
    this.depth = hidden("anyLevel");
    this.must(forgetting(h, this.pc, "anywhere").length > 0 && forgetting(h, this.depth, "anyLevel").length > 0, BEGINS);
    this.must(!ahead.some(ins => ins.op === Op.Len || ins.op === Op.Store || (ins.op >= Op.Call && ins.op <= Op.CallValue)), "does nothing ahead of the `switch`");
    this.units = ahead.find(ins => ins.op === Op.Load)!.place!.base;
    for (const ins of ahead) this.must(ins.op !== Op.Load || ins === this.chooser(ahead) || this.takesUnit(ins), "only looks at its units ahead of the `switch`");
    this.checkTests(ahead);
    this.checkBeginning();
    this.must(fn.params[0].type.cls?.fnType != null && fn.params[0].uses === 0, "captures nothing, and is only called as a value");
    const kinds = fn.params.slice(1).map(v => (v.type.name === "Window" ? "w" + v.type.elem!.toString() : v.type.toString())).join();
    this.must(kinds === "u32,wunknown,u16,u32" + ",unknown".repeat(AT_A_GATE), "takes a gate, a window, a depth, a number and six values");
    this.must(fn.ret!.kind === TK.Any && fn.throws && this.depth.type === fn.params[3].type, "returns a value, or throws");
    this.window = fn.params[2];
    for (const ins of fn.blocks.flatMap(b => b.ins.filter(it => it.name === "spools"))) this.numberOf(ins.dst!.type.elem!);
    this.must(this.types.at(0)?.kind === TK.Any, "has a bank of values first");
    this.must(!t.changing.has(this.window) && !t.changing.has(this.units), "keeps its window");
    this.lasting = this.findLasting();
    for (const v of this.lasting) this.must(!v.addressed && (isBank(e, v) || !h.isKept(v)), "keeps nothing else from one case to the next: " + v.name);
  }

  /** They are made beforehand. */
  private checkTests(ahead: Ins[]): void {
    const { e, t } = this.h;
    const known = new Set<Var>([this.pc]), links = [...forgetting(this.h, this.pc, "anywhere"), ...forgetting(this.h, this.depth, "anyLevel")];
    for (const ins of ahead.filter(it => !links.includes(it) && it !== t.decoder)) {
      let isKnown = true;
      e.eachUse(ins, v => void (isKnown &&= v.kind === VK.Const || known.has(v)));
      const isQuiet = [Op.Jmp, Op.Trap, Op.FactDef, Op.FactUse].includes(ins.op) || e.isPure(ins);
      this.must(ins.dst !== this.pc && ins.dst !== this.depth && (isQuiet || (isKnown && ins.op !== Op.Prim)), "only tests the place ahead of the `switch`");
      if (isKnown && ins.dst !== null) known.add(ins.dst);
    }
  }

  /** It does not run, so nothing may be learned there about what the cases can get at. */
  private checkBeginning(): void {
    const { e, t } = this.h;
    const isFetched = (v: Var): boolean => e.origin(v).def?.place?.base.kind === VK.Global;
    for (const ins of t.blocks.filter(b => t.of(b) === OUTSIDE && b.order < t.head.order).flatMap(b => b.ins.filter(it => it.op !== Op.Nop))) {
      this.must(ins.place?.base.kind !== VK.Global || (ins.op === Op.Load && ins.place!.isVar() && ins.dst!.defs === 1), "does not look at globals ahead of its loop");
      e.eachUse(ins, v => this.must(!isFetched(v) || ins.name === "units" || (ins.op === Op.Mov && ins.dst!.defs === 1), "does not look at globals ahead of its loop"));
    }
  }

  private chooser(ahead: Ins[]): Ins | null {
    return this.h.e.origin(ahead.find(ins => ins.name === "selectAmong")?.args[0] ?? this.pc).def;
  }

  private must(holds: boolean, what: string): void {
    if (!holds) this.h.e.p.fail("weave", "What can be plaited " + what, this.h.fn.module, this.h.fn.pos);
  }

  private get first(): Var[] {
    return [...this.h.t.passed, ...this.h.t.shared].filter(v => unitNamedBy(this.h.e, v) > 0 && v.defs === 1);
  }

  /** What comes before the loop and after it is left out. */
  private findLasting(): Var[] {
    const { e, t } = this.h;
    const used = new Set<Var | null>();
    for (const ins of t.blocks.filter(b => t.of(b) >= DISPATCH).flatMap(b => b.ins.filter(it => it.op !== Op.Nop))) {
      used.add(ins.dst);
      e.eachUse(ins, v => void used.add(v));
    }
    return [...t.passed, ...t.shared].filter(v => used.has(v) && ![this.pc, this.units, this.depth, this.window, ...this.first].includes(v));
  }

  private numberOf(t: Type): int {
    const isWhole = t === this.h.e.p.types.i32 || t === this.h.e.p.types.u32 || (t.isWord64() && t.open === null);
    this.must(isWhole || t.kind === TK.Any || t.kind === TK.Class || t.kind === TK.Fixed || t === this.h.e.p.types.str || t === this.h.e.p.types.f64 || t === this.h.e.p.types.raw64, "has numbers, values and instances in its banks");
    if (!this.types.includes(t)) this.types.push(t);
    this.must(this.types.length < AT_STAGE, "has at most 55 types");
    return this.types.indexOf(t) + 1;
  }

  private isFloat(type: int): boolean {
    return type > 0 && type < Spread.Count && this.types[type - 1].kind === TK.F64;
  }

  private isShort(type: int): boolean {
    return type > 0 && type < Spread.Count && this.types[type - 1].kind === TK.Int && this.h.e.l.sizeOf(this.types[type - 1]) <= 4;
  }

  /** Only then it is taken for granted that the upper half of the word is 0. */
  private isBare(type: int): boolean {
    return this.isShort(type) && this.types[type - 1] === this.h.e.p.types.u32;
  }

  private stored(type: int): string {
    return type < Spread.Count ? this.h.e.l.stored(this.types[type - 1]) : "u64";
  }

  private takesUnit(ins: Ins): boolean {
    const e = this.h.e, at = ins.op === Op.Load ? e.origin(ins.place!.projs.at(0)?.index ?? this.pc) : this.pc, sum = at.defs === 1 ? at.def : null;
    return sum?.op === Op.Bin && sum.sub === B.Add && e.origin(sum.a!) === this.pc && sum.b!.kind === VK.Const && sum.b!.num >= 1 && sum.b!.num <= 7;
  }

  private survey(p: Piece): Uses {
    const { e, t } = this.h;
    const it = new Uses();
    for (const ins of t.blocks.filter(b => t.pieces[t.of(b)] === p).flatMap(b => b.ins.filter(each => each.op !== Op.Nop))) {
      const isAccess = (ins.op === Op.Load || ins.op === Op.Store) && isBank(e, ins.place!.base);
      const index = isAccess ? e.origin(ins.place!.projs[0].index!) : ins.name === "sewnAs" || ins.name === "spreadAs" ? e.origin(ins.args[0]) : null;
      const unit = index === null ? 0 : unitNamedBy(e, index);
      const isCopy = ins.op === Op.Mov && e.origin(ins.dst!) === e.origin(ins.a!);
      e.eachUse(ins, v => {
        this.must(isCopy || !isBank(e, v) || (isAccess && v === ins.place!.base), "only reads and writes its banks");
        this.must(isCopy || e.origin(v) !== e.origin(this.units) || this.takesUnit(ins), "has seven units, which it counts from the place");
        this.must(ins.op !== Op.Load || unitNamedBy(e, ins.dst!) === 0 || e.origin(ins.place!.base) === e.origin(this.units), "has one list of units");
        this.must(isCopy || e.origin(v).def?.name !== "spreadAs" || isAbout(ins, v), "only reads and writes the elements of what is spread");
        if (!isCopy && e.origin(v) !== index) it.numbers |= 1 << unitNamedBy(e, v);
      });
      this.must(ins.dst !== this.pc, "leaves the place alone in its cases");
      const owner = ins.place === null || ins.isProven() ? 0 : ownerOf(e, ins);
      this.must(owner === 0 || it.owner === 0 || owner === it.owner, "takes the fifth unit for a place in one thing");
      it.owner ||= owner;
      it.showsRoom ||= owner !== 0 && this.beginning(p).some(b => b.ins.includes(ins));
      if (ins.op === Op.Prim) it.names.add(ins.name);
      it.shifts ||= ins.op === Op.Bin && (ins.sub === B.Shl || ins.sub === B.Shr || ins.sub === B.UShr) && ins.b!.kind !== VK.Const;
      it.throws ||= ins.handler === null && (ins.throws || ins.op === Op.Throw);
      const isTold = ins.place !== null && leadsToTold(e, ins.place.base);
      const stores = ins.op === Op.Store && !isAccess && e.p.types.holdsAddress(ins.place!.type) && ins.place!.base.type.name !== "Window";
      const holds = stores && !isTold;
      it.storesValue ||= stores;
      const cuts = ins.op === Op.Un && ins.sub === B.ToInt32 && e.origin(ins.a!).type.kind !== TK.Int;
      it.needsTime ||= holds || cuts || ins.op === Op.New || ins.op === Op.Throw || (ins.op >= Op.Call && ins.op <= Op.CallValue);
      if (ins.name === "sewnAs") {
        this.must(unit > 0 && (it.sewn[unit] === 0 || it.sewn[unit] === this.numberOf(ins.dst!.type)) && canBeSewn(ins.dst!.type), "finds what is sewn in by a unit");
        it.sewn[unit] = this.numberOf(ins.dst!.type);
      }
      if (ins.op === Op.Prim && SPREADS.includes(ins.name)) this.noteSpread(ins, it, unit);
      if (ins.op === Op.Prim && TAKES.includes(ins.name)) this.noteTaken(ins, it);
      if (ins.op === Op.Prim && PUTS.includes(ins.name)) this.notePut(ins, it);
      if (ins.op === Op.Prim && BADGES.includes(ins.name)) this.noteBadge(ins, it, p);
      if (ins.op === Op.Prim && TELLING.includes(ins.name)) this.noteTelling(ins, it, p);
      if (ins.op === Op.Prim && FIELDS.includes(ins.name)) this.noteField(ins, it, p);
      if (ins.name === "bornAtStage") this.noteBirth(ins, it, p);
      this.must(!isTold || ins.op !== Op.Store || ownerOf(e, ins) === 1 || e.isField(ins.place!), "only writes fields of what is told, and the element at unit 5");
      if (isTold && ownerOf(e, ins) === 1) it.told |= Told.IsAtFive;
      if (!isAccess) continue;
      const type = this.numberOf(ins.place!.type);
      const isPassed = index!.kind === VK.Const && index!.num < AT_A_GATE && ins.op === Op.Load && type === VALUE;
      it.readsSix ||= isPassed;
      if (isPassed) continue;
      this.must(ins.place!.projs.length === 1 && unit > 0 && unit < 5, "names its spools by the first four units");
      const [same, other] = ins.op === Op.Load ? [it.reads, it.writes] : [it.writes, it.reads];
      this.must((same[unit] === 0 || same[unit] === type) && other[unit] === 0, "reads or writes one spool by a unit");
      same[unit] = type;
      if (ins.op === Op.Store && unit === 1) it.fresh = Math.min(it.fresh, lengthAtBirth(e, ins.a!));
    }
    this.must(it.spread === 0 || (it.owner === 0 && this.isCalm(p, true) && !it.has(["atLength", "branch", "byRow"])), "does nothing else where it has to do with what is spread");
    it.place = this.placeShown(p, it);
    if (it.writes[1] !== 0 && it.writes[1] < Spread.Count) it.sewn[0] = it.fresh === 255 ? 0 : it.fresh;
    if (it.sewn[0] !== 0) it.told |= Told.Becomes;
    this.must(it.spread === 0 || (it.badge | it.told) === 0, "does nothing else where it has to do with what is spread");
    const isFree = it.named(3) + it.named(4) + it.badge + it.spread + it.owner === 0 && it.sewn.slice(1).every(type => type === 0);
    this.must(it.field === 0 || (isFree && (it.told & Told.IsNotFirst) === 0), "leaves the units from 3 on to a field");
    const goesOn = it.reads[it.holder] === VALUE && (it.writes[1] !== 0) === (it.holder === 2) && (this.waysOf(it) & Form.Branches) === 0 && !it.has(TURNS);
    this.must(it.holder === 0 || goesOn, "touches in any event a field of the first value that it reads");
    this.must(!it.throws || !it.names.has("tellOf"), "tells in any event, and does not let the collector in");
    if (it.names.has("callThrough")) {
      this.must(it.named(1) === 0 && UNITS.every(k => it.writes[k] === 0), "gets the result of a call by the first unit, and writes nothing else");
      it.writes[1] = VALUE;
    }
    this.must(UNITS.every(k => it.named(k) === 0 || (((it.numbers >> k) & 1) === 0 && it.sewn[k] === 0)), "does nothing else with the name of a spool");
    it.needsTime ||= it.has(["atLength", "fixedNew", "textNew", "vecPush", "vecPop", "vecReserve", ...LOOKS]) || it.readsSix;
    return it;
  }

  /** It is found on all that the first unit gets, or pinned on what that has, or on the one thing that it gets. */
  private noteBadge(ins: Ins, it: Uses, p: Piece): void {
    const { e, t } = this.h, all = t.blocks.filter(b => t.pieces[t.of(b)] === p).flatMap(b => b.ins.slice());
    const isFirst = (each: Ins | null, op: Op): boolean => each?.op === op && spoolOf(e, each).endsWith("1");
    const isUnit = (v: Var, k: int): boolean => e.origin(v).defs === 1 && unitNamedBy(e, v) === k;
    const [o, gets] = [e.origin(ins.name === "showing" ? ins.dst! : ins.args[0]), all.filter(each => isFirst(each, Op.Store))];
    const isGot = gets.length > 0 && gets.every(each => e.origin(each.a!) === o), isHad = ins.name === "pinOn" && isFirst(o.def, Op.Load);
    const how = ins.name === "pinOn" ? Badge.IsPinned : Badge.IsFound;
    this.must(isUnit(ins.args[1], 6) && isUnit(ins.args[2], 7) && (it.badge === Badge.None || it.badge === how), "has one badge, in the last two units");
    this.must(ins.dst?.type.kind === TK.Bool || (o.defs === 1 && (isGot || isHad)), "finds or pins a badge on what the first unit names");
    this.must(how === Badge.IsPinned || all.some(each => each.name === "showing"), "finds or pins a badge on what the first unit names");
    const seen = e.origin(ins.args[0]);
    this.must(how === Badge.IsPinned || (seen.defs === 1 && seen.def?.op === Op.Load && spoolOf(e, seen.def).endsWith("2")), "looks for a badge on what the second unit has");
    it.badge = how;
    if (how === Badge.IsFound) it.names.add("giveUp");
  }

  private noteField(ins: Ins, it: Uses, p: Piece): void {
    const e = this.h.e, o = e.origin(ins.args[0]), isUnit = (n: int, k: int): boolean => e.origin(ins.args[n]).defs === 1 && unitNamedBy(e, ins.args[n]) === k;
    const which = FIELDS.indexOf(ins.name), form = which < InField.GoesOn ? which + 1 : which - InField.Other, isAlone = form !== InField.Cell && form !== InField.GoesOn && e.origin(ins.args[1]).kind === VK.Const;
    const hasFifth = which === 0 || form === InField.Cell || form === InField.Number || form === InField.Whole || form === InField.Other;
    this.must((isAlone || (isUnit(1, 3) && isUnit(2, 4))) && isUnit(3, 6) && (form === InField.Nothing || isUnit(4, 7)) && (!hasFifth || isUnit(5, 5)), "names a field by the units from 3 on");
    this.must(it.field === 0, "names a field by the units from 3 on");
    [it.field, it.holder, it.isAtOne] = [form, which < 4 ? 2 : 1, isAlone || form === InField.Cell];
    const isFirst = o.defs === 1 && o.def?.op === Op.Load && spoolOf(e, o.def) === "h" + it.holder;
    this.must(isFirst && this.beginning(p).some(b => b.ins.includes(ins)), "touches in any event a field of the first value that it reads");
    it.needsTime ||= form >= InField.Cell && form < InField.Nothing;
    it.names.add("giveUp");
  }

  private noteBirth(ins: Ins, it: Uses, p: Piece): void {
    const { e, t } = this.h, isUnit = (n: int, k: int): boolean => e.origin(ins.args[n]).defs === 1 && unitNamedBy(e, ins.args[n]) === k;
    const all = t.blocks.filter(b => t.pieces[t.of(b)] === p).flatMap(b => b.ins.slice()), gets = all.filter(each => each.op === Op.Store && spoolOf(e, each) === "g1");
    const isGot = (v: Var): boolean => e.origin(v) === e.origin(ins.dst!) || (e.origin(v).defs === 1 && e.origin(v).def?.op === Op.Conv && e.origin(e.origin(v).def!.a!) === e.origin(ins.dst!));
    this.must(it.field === 0 && isUnit(0, 3) && isUnit(1, 4) && isUnit(2, 6) && isUnit(3, 7), "names a field by the units from 3 on");
    const isAll = ins.dst!.type.cls === e.p.staged && ins.dst!.defs === 1 && gets.length > 0 && gets.every(each => isGot(each.a!) && this.numberOf(each.place!.type) === VALUE);
    const isLast = all.every(each => each === ins || (each.op === Op.Prim ? e.pure.has(each.name) : isPlain(each.op) && !allocates(each)));
    this.must(isAll && isLast && this.beginning(p).length === t.blocks.filter(b => t.pieces[t.of(b)] === p).length, "gives what is born at a stage to the first unit, and does nothing else");
    const hasNought = (type: Type): boolean => (type.kind === TK.Int ? type.lo <= 0 && type.hi >= 0 : type.kind === TK.Union && type.rep === Rep.Ptr && type.members.some(m => m.isNullish()));
    this.must(e.p.staged!.ghosts.length === 0 && e.p.staged!.fields.every(f => hasNought(f.type)), "has 0 for a value in all fields of what is born at a stage");
    it.field = InField.IsBorn;
    it.needsTime = true;
  }

  /** It is about the first 512 bytes of what the first unit has. */
  private noteTelling(ins: Ins, it: Uses, p: Piece): void {
    const e = this.h.e, o = e.origin(ins.args[0]), c = o.type.cls;
    const isFirst = o.defs === 1 && o.def?.op === Op.Load && spoolOf(e, o.def).endsWith("1");
    this.must(isFirst && c?.tail != null && e.l.sizeOf(c.tail.type.elem!) <= 8 && e.l.shapeOf(c).size <= 256, "tells of what the first unit has, which has a Tail of words at most");
    this.must(this.isCalm(p, true) && (ins.name === "told" || this.beginning(p).some(b => b.ins.includes(ins))), "tells in any event, and does not let the collector in");
    it.told |= ins.name === "tellOf" ? Told.Becomes : Told.IsNeeded;
    it.needsTime ||= ins.name === "tellOf";
  }

  private noteSpread(ins: Ins, it: Uses, unit: int): void {
    if (ins.name === "settled") {
      this.must(it.spread === 0 && it.named(1) === 0 && it.sewn[5] === 0, "has to do with one thing that is spread, of bits, doubles or values");
      [it.writes[1], it.sewn[5], it.spread] = [Spread.Bits, Spread.Bits, Room.Spreads | Room.IsSettled];
      it.numbers |= 3 << 6;
      return;
    }
    const { l, p } = this.h.e, size = this.h.e.origin(ins.args[0]);
    const list = ins.name === "spreadAs" ? ins.dst!.type : size.type.kind === TK.Ref ? size.type.elem! : size.type;
    const each = list.elem ?? list, countOf = (bytes: int): int => Spread.Count + 31 - Math.clz32(bytes);
    const isList = list.name === "" && list.kind === (ins.name === "spreadAs" ? TK.Slice : TK.Array);
    const isBits = list.kind === TK.Slice && ["Uint8Array", "Uint16Array", "Uint32Array", "BigUint64Array"].includes(list.name) && each.open === null;
    const begin = isBits ? Spread.Bits : !isList ? 0 : each === p.types.f64 ? Spread.Doubles : l.stored(each) === "u64" && each.has(TK.Any) ? Spread.Values : 0;
    const name = (uses: Gc<int[]>, k: int, type: int): void => {
      this.must(it.spread === 0 && it.named(k) === 0 && type !== 0, "has to do with one thing that is spread, of bits, doubles or values");
      uses[k] = type;
    };
    if (ins.name === "regroup") {
      this.must(size.kind === VK.Const && [2, 4, 8].includes(size.num | 0), "groups bytes by 2, 4 or 8");
      name(it.writes, 1, countOf(size.num | 0));
      name(it.reads, 2, Spread.Count);
    } else {
      const uses = ins.name === "spreadAs" ? it.reads : it.writes;
      this.must(uses === it.writes ? this.isHeldByInstance(size) : unit > 0 && unit < 3, "spreads a field of what a spool has, and names it by one of the first two units");
      this.must(begin !== Spread.Values || this.values === null || this.values === each, "spreads one type of values");
      if (begin === Spread.Values) this.values = each;
      name(uses, unit || 1, begin);
      name(uses, unit === 0 ? 2 : 4, countOf(l.sizeOf(each)));
    }
    if (ins.name === "spread" || ins.name === "spreadList") it.numbers |= 1 << 5;
    it.spread = ins.name === "regroup" ? Room.Regroups : unit === 0 ? Room.Spreads : Room.UsesSpread | (unit - 1);
  }

  /** The third argument has been read from the first, at the second. */
  private hasReadThere(ins: Ins): boolean {
    const e = this.h.e, [all, at, last] = [0, 1, 2].map(k => e.origin(ins.args[k])), from = last.defs === 1 && last.def?.op === Op.Load ? last.def!.place! : null;
    return from?.projs.length === 1 && e.origin(from!.base) === all && e.origin(from!.projs[0].index!) === at && all.defs === 1 && at.defs === 1 && e.l.sizeOf(from!.type) === 8;
  }

  private notePut(ins: Ins, it: Uses): void {
    const e = this.h.e, read = e.origin(ins.args[2]).def, isTold = leadsToTold(e, ins.args[0]), isFirst = (it.told & Told.IsNotFirst) === 0;
    this.must(this.hasReadThere(ins) && ownerOf(e, read!) === 1 && !read!.races && (isFirst || isTold === it.putsWhereTold), "puts two where it has read the second, at unit 5 of what unit 1 has");
    this.must(!e.p.sharesBuffers && e.p.guest === null, "puts two numbers only where all are fit to be values");
    [it.told, it.putsWhereTold] = [it.told | Told.IsNotFirst, isTold];
  }

  private noteTaken(ins: Ins, it: Uses): void {
    const e = this.h.e, list = ins.args[0].type.kind === TK.Ref ? ins.args[0].type.elem! : null;
    this.must(ins.args.length < 3 || this.hasReadThere(ins), "takes two where it has read the second");
    this.must(ins.args.length !== 2 || (list?.kind === TK.Array && list.name === "" && e.l.stored(list.elem!) === "u64"), "takes two of a list of words");
    for (const k of ins.args.length === 1 ? [1] : [1, 2]) {
      this.must(it.reads[k] === 0 && (it.writes[k] === 0 || this.isFloat(it.writes[k])), "reads or writes one spool by a unit");
      it.writes[k] = this.numberOf(e.p.types.f64);
    }
  }

  /** The unit after that of the beginning, if all ways onward come by the element at the place that it has. Or 0. */
  private placeShown(p: Piece, it: Uses): int {
    const { e, t } = this.h, unit = (it.spread & 3) + 2, all = [p.head];
    const names = (v: Var, k: int): boolean => v.defs === 1 && v.def?.op === Op.Load && isBank(e, v.def!.place!.base) && unitNamedBy(e, e.origin(v.def!.place!.projs[0].index!)) === k;
    const isSpread = (v: Var): boolean => v.defs === 1 && v.def?.name === "spreadAs";
    const isIt = (ins: Ins): boolean => (ins.op === Op.Load || ins.op === Op.Store) && isSpread(e.origin(ins.place!.base)) && ins.place!.projs.length === 1 && names(e.origin(ins.place!.projs[0].index!), unit);
    let isShown = (it.spread & Room.UsesSpread) !== 0 && !it.throws && this.isBare(it.reads[unit]);
    for (let k = 0; isShown && k < all.length; k++) {
      if (all[k].ins.some(ins => ins.handler !== null)) return 0;
      if (all[k].ins.some(ins => isIt(ins) || ins.name === "giveUp")) continue;
      successors(all[k].last(), to => void (t.pieces[t.of(to)] !== p ? (isShown = false) : all.includes(to) || all.push(to)));
    }
    return isShown ? unit : 0;
  }

  private values: Type | null = null;

  private isHeldByInstance(v: Var): boolean {
    const e = this.h.e, place = v.defs === 1 && (v.def?.op === Op.Borrow || v.def?.op === Op.Load) ? v.def!.place! : null;
    if (place === null || place.projs.length !== 1 || place.projs[0].kind !== PK.Field || place.type.room !== 0) return false;
    const holder = e.origin(place.base);
    return holder.defs === 1 && holder.type.kind === TK.Class && holder.def?.op === Op.Load && isBank(e, holder.def!.place!.base);
  }

  /** What is spread stays good. */
  private isCalm(p: Piece, isLong: boolean): boolean {
    const { e, t } = this.h, all = [p.head];
    for (let k = 0; k < all.length; k++) {
      const end = isLong ? -1 : all[k].ins.findIndex(ins => ins.name === "atLength");
      for (const ins of all[k].ins.slice(0, end < 0 ? all[k].ins.length : end)) {
        if (ins.op === Op.Prim ? (!e.pure.has(ins.name) || ins.cases.includes(2)) && !CALM.includes(ins.name) : !isPlain(ins.op) || allocates(ins) || (ins.dst !== null && !e.p.types.isCopy(ins.dst.type))) return false;
      }
      if (end < 0) successors(all[k].last(), to => void (t.pieces[t.of(to)] === p && !all.includes(to) && all.push(to)));
    }
    return true;
  }

  private get formal(): string {
    return `(Cx*cx,ptr v${this.window.id},u64 d_${EIGHT.map(k => ",u64 w" + k).join("")},u64 e0,u64 e1,u64 e2,u64 e3${EIGHT.map(k => ",f64 x" + k).join("")})`;
  }

  /** What is left out is lost. */
  private actual(depth: string, words: string[], more: string[], floats: string[]): string {
    const all = (some: string[], count: int, none: string): string => EIGHT.slice(0, count).map(k => "," + (some.at(k - 1) || none)).join("");
    return `(cx,v${this.window.id},${depth}${all(words, 8, "NO")}${all(more, 4, "NO")}${all(floats, 8, "nil")})`;
  }

  private go(which: Strand, depth: string, words: string[], floats: string[], more: string[] = []): string {
    return `JUMP return __strand${which}_${this.h.name}${this.actual(depth, words, which === Strand.Onward ? ["(u64)__hole8+1", ...more] : more, floats)};`;
  }

  private head(name: string): string {
    return `NOINLINE CASE u64 ${name}${this.formal}{ptr none;f64 nil;u64 by,count;int how=0;char*frame=(char*)__loose0()-BELOW;`;
  }

  private stencil(form: int, reads: int[], writes: int[], sewn: int[], where: int[], spoils: int, does: int, room: int = 0, badge: int = 0, field: int = 0, seen: int = 0): string {
    this.names.push(`__stencil88_${this.h.name}_${this.forms.push(form)}`);
    const places = where.reduce<int>((all, it, k) => all | (it << (2 * k)), 0);
    const short = this.numberOf(this.h.e.p.types.i32), has = writes.map(type => (this.isShort(type) ? short : type));
    const asks = reads.map((type, k) => (k + 1 === seen ? AT_STAGE : this.isBare(type) ? short : this.isShort(type) ? 0 : type));
    this.needs.push(`{{${asks.join()}},{${has.join()}},{${sewn.join()}},${places},${spoils},${does},${room},${badge},${field}}`);
    return this.head(this.names.at(-1)!);
  }

  private locals(p: Piece, pc: string): string {
    const first = this.first.map(v => `${this.h.e.l.local(v.type)} v${v.id};`).join("");
    return `${first}${this.h.e.l.local(this.depth.type)} v${this.depth.id}=__small1(d_);i64 v${this.pc.id}=${pc};${this.h.localsOf(p)}`;
  }

  private word(type: int, v: string): string {
    return this.isShort(type) ? `(u64)(u32)${v}` : `(u64)${v}`;
  }

  private get now(): string {
    return `(u64)(u16)v${this.depth.id}`;
  }

  /** `how`: the unit whose spool gets the result, or 1 if the last number is used up. */
  private quick(i: int, p: Piece, it: Uses, how: int, number: int, kept: int, decode: string, isSure: boolean, isProven = false): void {
    const [tie, spent] = how === 1 ? [0, UNITS.findLast(k => this.isShort(it.reads[k]))!] : [how, 0];
    const isTold = isProven && it.field !== 0, counted = (isSure && it.spread !== 0) || (isProven && !isTold) ? 4 : 0;
    const isNamed = (k: int): boolean => it.named(k) !== 0 && k !== tie && k !== number && k !== kept && k !== counted;
    const own = (k: int): string => (this.isFloat(it.named(k)) ? "x" : "w") + k;
    let before = "";
    for (const k of UNITS) {
      const from = k === number ? "((u32)(u64)__hole6|(u32)(u64)__hole7<<16)" : k === counted ? (isProven ? `((u64)h${it.place}+1)` : "(i64)(i32)((u32)(u64)__hole4|(u32)(u64)__hole5<<16)") : own(k === tie ? 1 : k);
      if (k === kept) before += `${this.stored(it.reads[k])} h${k}=*(${this.stored(it.reads[k])}*)&((u64*)frame)[(u64)__hole${k}];`;
      else if (it.reads[k] !== 0) before += `${this.stored(it.reads[k])} h${k}=(${this.stored(it.reads[k])})${(this.isBare(it.reads[k]) || k === spent) && k !== number ? `__small0(${from})` : from};`;
      if (it.writes[k] !== 0) before += `${this.stored(it.writes[k])} g${k}=0;`;
    }
    // The count of a list is a u32.
    if (isProven && !isTold && !it.reads.includes(Spread.Bits)) before += `if(h${it.place}>=~0u)__builtin_unreachable();`;
    const of = (isFloat: boolean, what: (k: int) => string): string[] => UNITS.map(k => (isNamed(k) && this.isFloat(it.named(k)) === isFloat ? what(k) : ""));
    const old = (k: int): string => (it.reads[k] !== 0 || (k === 1 && tie !== 0) ? own(k) : "");
    const words = of(false, k => (it.writes[k] !== 0 ? this.word(it.writes[k], "g" + k) : k === spent ? "" : own(k)));
    const floats = of(true, k => (it.writes[k] !== 0 ? "g" + k : own(k)));
    const through = `((${this.h.name}_strand)__bare2(POST(by)))${this.actual(this.now, of(false, own), ["", "count"], [])}`;
    const row = `u32 last=(u64)__hole11;if(by>last)by=last;JUMP return((${this.h.name}_strand)__bare2(__hole12+((i32*)__hole12)[by]))`;
    const ways = [
      it.names.has("branch") ? `if(how==BRANCHES)${this.go(Strand.Aside, this.now, words, floats)}` : "",
      it.names.has("callThrough") ? `if(how==DESCENDS){g1=${through};if(UNLIKELY(!g1))${this.go(Strand.Aside, this.now, ["g1"], [])}${this.go(Strand.Onward, this.now, ["g1"], [])}}` : "",
      it.names.has("jumpThrough") ? `if(how==PASSES_ON)JUMP return${through};` : "",
      it.names.has("goBack") ? `if(how==ASCENDS)${this.go(Strand.Back, this.now, [], [], ["by"])}` : "",
      it.names.has("byRow") ? `if(how==GOES_BY_ROW){${row}${this.actual(this.now, words, [], floats)};}` : "",
    ];
    this.text.push(redefined("ONWARD", `{${ways.join("")}${this.go(Strand.Onward, this.now, words, floats, it.names.has("handed") ? ["e1"] : [])}}`));
    const again = this.go(Strand.Again, "d_", of(false, old), of(true, old));
    const where = UNITS.map(k => (k === tie ? Where.Tied : k === kept ? Where.Frame : this.isFloat(it.named(k)) ? Where.Float : Where.Word));
    const spoils = UNITS.reduce<int>((all, k) => all | (k === spent || (it.writes[k] !== 0 && !(k === 1 && (tie !== 0 || it.names.has("callThrough")))) ? 1 << (k - 1) : 0), 0);
    const calls = it.names.has("callThrough") ? Does.Call | Does.LoseFloats | Does.LoseWords | Does.PassSix : 0;
    const does = calls | (it.names.has("jumpThrough") ? Does.Leave | Does.PassSix : 0) | (it.names.has("goBack") ? Does.Leave : 0) | (this.isCalm(p, false) ? Does.IsCalm : 0);
    this.must(calls === 0 || (does & Does.Leave) === 0, "either calls or leaves in a case");
    const form = formOf(i) | (how * Form.Tie) | (number * Form.Number) | this.waysOf(it) | (isSure ? Form.IsSure : 0) | (kept * Form.Kept) | (isProven ? Form.IsProven : 0);
    const mark = isProven ? Room.IsNeeded : (counted !== 0 ? Room.IsSettled : 0) | (it.place !== 0 && it.place !== number && it.place !== kept ? Room.IsShown : 0);
    const room = it.spread !== 0 ? mark | it.spread : isSure && it.field === 0 ? Room.IsNeeded | (it.owner - 1) : this.shown(it);
    const bare = this.numberOf(this.h.e.p.types.u32);
    const begin = this.stencil(form, UNITS.map(k => (k === number || k === counted || (k === kept && this.isShort(it.reads[k])) ? 0 : k === spent ? bare : it.reads[k])), it.writes.slice(1), this.sewnOrSize(it), where, spoils, does, room, it.badge | it.told | (isTold ? Told.IsNeeded : 0), it.field, isSure ? it.holder : 0);
    this.text.push(redefined("IS_SURE", isSure ? "1" : "0"), redefined("IS_TOLD", isTold || it.putsWhereTold ? "1" : "0"));
    const isKept = calls !== 0 ? this.go(Strand.Again, "d_", of(false, own), []) : again;
    const unwritten = UNITS.map(k => (it.writes[k] !== 0 ? `g${k}=0;` : "")).join("");
    const ends = `${it.throws ? `thrown:${unwritten}${this.go(Strand.Aside, "d_", words, floats)}` : ""}again_:${isKept}`;
    const cell = this.cellBehindList(p, it), look = cell === "" ? "" : `if(UNLIKELY(!HAS_CELL(${cell})))goto again_;`;
    const hasNowhereToGo = this.h.e.audit === "" && !it.names.has("giveUp") && (!it.needsTime || it.has(TURNS));
    const rest = `if(__never${hasNowhereToGo ? 2 : 1}())${isKept}ptr v${this.units.id}=__hole9-8;${before}${this.locals(p, "(i64)__hole8")}${decode}${look}${p.lines.join("\n")}\n${ends}}`;
    if (cell !== "") this.text.push(redefined("NEW(...)", "sure_cell(cx,__VA_ARGS__)"), redefined("FIRST_BUFFER", "unused_buffer"));
    this.text.push(redefined("SHED(p)", it.badge === Badge.IsPinned ? "" : "(BADGE(p)=0)"), begin + rest);
    if (cell !== "") return void this.text.push(redefined("NEW(...)", "new_cell(cx,__VA_ARGS__)"), redefined("FIRST_BUFFER", "any_buffer"));
    if (calls !== 0 || !(UNITS.some(k => this.isFloat(it.named(k))) || (it.shifts && number === 0))) return;
    this.twins.add(this.names.at(-1)!);
    const take = (how: string): string => redefined("P_takeNumber", how + "_takeNumber") + "\n" + redefined("EVENLY", how + "_EVENLY");
    this.text.push("#ifndef __aarch64__", take("WIDE"), `TARGET(",avx2,bmi,bmi2,lzcnt")${this.head(this.names.at(-1)! + "t")}${rest}`, take("PLAIN"), "#endif");
  }

  /** The kind and the size of the one object that it makes, once, if it makes a list as well. Else nothing. */
  private cellBehindList(p: Piece, it: Uses): string {
    const [t, all, parts] = [this.h.t, [p.head], p.lines.join("\n").split("=NEW(")];
    let goesBack = false;
    for (let k = 0; k < all.length; k++) {
      successors(all[k].last(), to => {
        goesBack ||= t.pieces[t.of(to)] === p && to.order <= all[k].order;
        if (t.pieces[t.of(to)] === p && !all.includes(to)) all.push(to);
      });
    }
    const made = all.reduce<int>((sum, b) => sum + b.ins.filter(ins => ins.op === Op.New).length, 0);
    const isAlone = made === 1 && parts.length === 2 && !parts.some(part => part.includes("NEW(") || part.includes("_cell("));
    if (goesBack || !isAlone || it.has(TURNS) || !it.names.has("vecReserve")) return "";
    const [kind, size, number] = parts[1].split(",");
    return Number(number) > 1 && Number(size) <= 256 ? kind + "," + size : "";
  }

  /** The same for processors that have instructions with three operands. */
  private readonly twins = new Set<string>();

  private shown(it: Uses): int {
    return it.showsRoom && (this.waysOf(it) & Form.Branches) === 0 ? Room.IsShown | (it.owner - 1) : 0;
  }

  private sewnOrSize(it: Uses): int[] {
    return it.sewn.map((type, k) => (k === 0 && (it.spread & Room.UsesSpread) !== 0 ? it.reads[4] - Spread.Count : type));
  }

  private waysOf(it: Uses): int {
    return (it.names.has("giveUp") ? Form.GivesUp : 0) | (it.throws || it.has(["branch", "callThrough"]) ? Form.Branches : 0);
  }

  /** It is a part of the program. `isShut`: a gate leads to it. */
  private atLength(name: string, p: Piece, it: Uses, decoding: string, isShut: boolean, isProven = false): void {
    const [looks, hasFloats] = [it.has(LOOKS), UNITS.some(k => this.isFloat(it.named(k)))];
    const sewn = EIGHT.filter(k => k < 8 && it.sewn[k] !== 0);
    const hasRoom = sewn.length <= (looks || isShut ? 0 : 2) && (!looks || it.numbers >> 5 === 0) && (isShut || !it.names.has("handed"));
    this.must(hasRoom, "has room for what it takes along");
    for (const [n, k] of sewn.entries()) this.text.push(redefined("SEWN" + k, "e" + (n + 2)));
    const at = (k: int): string => `${this.isFloat(it.named(k)) ? "D" : "W"}[U[${4 + k}]&7]`;
    let before = `u64 W[8]={${EIGHT.map(k => "w" + k).join()}};f64 D[8]={${EIGHT.map(k => "x" + k).join()}};u16 U[12]={};`;
    if (!isShut) before += `*(UNALIGNED(u64)*)(U+5)=e0;` + (looks ? "frame=(ptr)e1;" : "*(UNALIGNED(u32)*)(U+9)=e1;U[11]=e1>>32;");
    let commit = "";
    for (const k of UNITS) {
      if (it.reads[k] !== 0) before += `${this.stored(it.reads[k])} h${k}=(${this.stored(it.reads[k])})${isProven && k === 4 ? `((u64)h${it.place}+1)` : at(k)};`;
      if (it.writes[k] !== 0) before += `${this.stored(it.writes[k])} g${k}=0;`;
      if (it.writes[k] !== 0) commit += `${at(k)}=${this.isFloat(it.writes[k]) ? "g" + k : this.word(it.writes[k], "g" + k)};`;
    }
    const unwritten = UNITS.map(k => (it.writes[k] !== 0 ? `g${k}=0;` : "")).join("");
    const floats = this.losesFloats(p, it) ? [] : EIGHT.map(k => (hasFloats ? `D[${k - 1}]` : "x" + k));
    const back = (depth: string, way: string): string => this.go(Strand.Back, depth, isShut ? [] : EIGHT.map(k => `W[${k - 1}]`), isShut ? [] : floats, [way, "", "", TAG]);
    this.text.push(redefined("ONWARD", isShut ? `{if(how!=ASCENDS)trap(0);${back(this.now, "by")}}` : "goto over_;"));
    const ends = isShut ? `thrown:${back("d_", "0")}again_:trap(0);` : `${it.throws ? `thrown:how=BRANCHES;${unwritten}` : ""}over_:${commit}${back(this.now, "-(u64)how")}again_:${back("d_", "1")}`;
    this.text.push(`${this.head(name)}${before}ptr v${this.units.id}=(ptr)U;${this.locals(p, "0")}${decoding}\n${p.lines.join("\n")}\n${ends}}`);
  }

  /** What is run in any event. */
  private beginning(p: Piece): Block[] {
    const all = [p.head];
    for (let b = p.head; b.last().op === Op.Jmp && b.last().to!.order > b.order; ) all.push((b = b.last().to!));
    return all;
  }

  private hasQuickForm(p: Piece, it: Uses): boolean {
    return !it.readsSix && !it.has(LOOKS) && !this.beginning(p).some(b => b.ins.some(ins => ins.name === "atLength"));
  }

  private losesFloats(p: Piece, it: Uses): boolean {
    return !this.hasQuickForm(p, it) && (it.has(LOOKS) || !UNITS.some(k => this.isFloat(it.named(k))));
  }

  private call(i: int, name: string, p: Piece, it: Uses, isProven = false): void {
    const used = EIGHT.reduce<int>((all, k) => all | (k < 5 && it.named(k) !== 0 ? 1 << k : 0), it.numbers);
    const pair = (k: int): string => `((u64)__hole${k}|(u64)__hole${k + 1}<<16)`;
    const sewn = EIGHT.filter(k => k < 8 && it.sewn[k] !== 0).map(k => `__listed0((u64)__hole${k})`);
    const low = (used & 24) !== 0 ? `${pair(1)}|${pair(3)}<<32` : (used & 6) !== 0 ? pair(1) : "";
    const high = (used & 128) !== 0 ? `${pair(5)}|(u64)__hole7<<32` : (used & 96) !== 0 ? pair(5) : "";
    const more = it.has(LOOKS) ? [low, "(u64)frame", "(u64)__hole13", "(u64)__hole14"] : [low, high, ...sewn];
    const where = UNITS.map(k => (this.isFloat(it.named(k)) ? Where.Float : Where.Word));
    const does = Does.Call | (this.losesFloats(p, it) ? Does.LoseFloats : 0) | (it.readsSix ? Does.PassSix : 0) | (this.isCalm(p, true) ? Does.IsCalm : 0);
    const [form, reads] = [formOf(i) | Form.IsLong | this.waysOf(it) | (isProven ? Form.IsProven : 0), UNITS.map(k => (isProven && k === 4 ? 0 : it.reads[k]))];
    const room = it.spread === 0 ? this.shown(it) : it.spread | (isProven ? Room.IsNeeded : it.place !== 0 ? Room.IsShown : 0);
    const begin = this.stencil(form, reads, it.writes.slice(1), this.sewnOrSize(it), where, 0, does, room, it.badge | it.told, it.field);
    const aside = (this.waysOf(it) & Form.Branches) !== 0 ? `if(UNLIKELY(way<0))${this.go(Strand.Aside, "d_", [], [])}` : "";
    const again = it.names.has("giveUp") ? `if(UNLIKELY(way>0))${this.go(Strand.Again, "d_", [], [])}` : "";
    this.text.push(`${begin}i64 way=${name}${this.actual("d_", [], more, [])};${aside}${again}${this.go(Strand.Onward, "d_", [], [])}}`);
  }

  /** A long form after which all spools are lost, if what it takes along fits four registers. */
  private bare(i: int, name: string, p: Piece, it: Uses, decoding: string): void {
    const givesFloat = this.isFloat(it.writes[1]);
    const isPlain = UNITS.every(k => k === 1 || it.writes[k] === 0) && !this.types[(it.writes[1] || VALUE) - 1].isWord64() && !(givesFloat && it.throws);
    if (!isPlain || this.hasQuickForm(p, it) || it.readsSix || it.has([...LOOKS, "giveUp", "branch"])) return;
    const [read, sewn, pairs] = [UNITS.filter(k => it.reads[k] !== 0), EIGHT.filter(k => k < 8 && it.sewn[k] !== 0), [] as int[]];
    for (let k = 1; k < 8; k++) if (((it.numbers >> k) & 1) !== 0) pairs.push(k++);
    const pair = (k: int): string => (k === 7 ? "(u64)__hole7" : `((u64)__hole${k}|(u64)__hole${k + 1}<<16)`);
    const packed = pairs.filter((_, n) => n % 2 === 0).map((k, n) => pair(k) + (2 * n + 1 < pairs.length ? `|${pair(pairs[2 * n + 1])}<<32` : ""));
    const more = [...read.map(k => (this.isFloat(it.reads[k]) ? `bits_of(x${k})` : "w" + k)), ...sewn.map(k => `__listed0((u64)__hole${k})`), ...packed];
    if (more.length > 4) return;
    let before = "u16 U[13]={};";
    for (const [n, k] of read.entries()) before += `${this.stored(it.reads[k])} h${k}=${this.isFloat(it.reads[k]) ? "f64_of" : `(${this.stored(it.reads[k])})`}(e${n});`;
    for (const [n, k] of sewn.entries()) this.text.push(redefined("SEWN" + k, "e" + (read.length + n)));
    for (const [n, k] of pairs.entries()) before += `*(UNALIGNED(u32)*)(U+${4 + k})=e${read.length + sewn.length + (n >> 1)}>>${32 * (n & 1)};`;
    if (it.writes[1] !== 0) before += `${this.stored(it.writes[1])} g1=0;`;
    const result = it.writes[1] === 0 ? "1" : givesFloat ? "bits_of(g1)" : this.word(it.writes[1], "g1") + (this.isShort(it.writes[1]) ? "|1ull<<32" : "");
    const back = (depth: string, what: string): string => this.go(Strand.Back, depth, [], [], [what, "", "", TAG]);
    this.text.push(redefined("ONWARD", back(this.now, result)));
    const ends = `${it.throws ? "thrown:" + back("d_", "0") : ""}again_:trap(0);`;
    this.text.push(`${this.head(name)}${before}ptr v${this.units.id}=(ptr)U;${this.locals(p, "0")}${decoding}\n${p.lines.join("\n")}\n${ends}}`);
    const does = Does.Call | Does.LoseFloats | Does.LoseWords, where = UNITS.map(k => (this.isFloat(it.named(k)) ? Where.Float : Where.Word));
    const begin = this.stencil(formOf(i) | Form.IsBare | this.waysOf(it), it.reads.slice(1), it.writes.slice(1), it.sewn, where, 0, does, 0, it.badge | it.told);
    const got = it.writes[1] === 0 || givesFloat ? [] : [this.word(it.writes[1], "r")];
    const aside = it.throws ? `if(UNLIKELY(!r))${this.go(Strand.Aside, "d_", got, [])}` : "";
    this.text.push(`${begin}u64 r=${name}${this.actual("d_", [], more, [])};${aside}${this.go(Strand.Onward, "d_", got, givesFloat ? ["f64_of(r)"] : [])}}`);
  }

  private fixed(): void {
    const none = [0, 0, 0, 0];
    const add = (which: Case, where: int[], writes: int[], does: int, body: string, words: string[], floats: string[], to: Strand = Strand.Onward): void =>
      void this.text.push(`${this.stencil(which, none, writes, [0], where, 0, does | Does.IsCalm)}${body}${this.go(to, "d_", words, floats)}}`);
    const slot = (type: string, k: int): string => `((${type}*)frame)[(u64)__hole${k}]`;
    add(Case.Move, [Where.Word, Where.Word], [SAME], 0, "", ["w2", "w2"], []);
    add(Case.MoveFloat, [Where.Float, Where.Float], [SAME], 0, "", [], ["x2", "x2"]);
    add(Case.Keep, [Where.Frame, Where.Word], [SAME], 0, slot("u64", 1) + "=w2;", ["", "w2"], []);
    add(Case.KeepFloat, [Where.Frame, Where.Float], [SAME], 0, slot("f64", 1) + "=x2;", [], ["", "x2"]);
    add(Case.Fetch, [Where.Word, Where.Frame], [SAME], 0, "", [slot("u64", 2)], []);
    add(Case.FetchFloat, [Where.Float, Where.Frame], [SAME], 0, "", [], [slot("f64", 2)]);
    add(Case.Swap, [Where.Word, Where.Word], [SAME, SAME], 0, "", ["w2", "w1"], []);
    add(Case.SwapFloats, [Where.Float, Where.Float], [SAME, SAME], 0, "", [], ["x2", "x1"]);
    add(Case.Open, [], [0], Does.Open, "", [], [], Strand.Deeper);
    add(Case.Close, [], [0], Does.Close, "", [], [], Strand.Shallower);
    add(Case.Jump, [], [0], 0, "", [], []);
    add(Case.Copy, [Where.Frame, Where.Frame], [SAME], 0, `${slot("u64", 1)}=${slot("u64", 2)};`, [], []);
    this.text.push(`${this.stencil(Case.Never, none, none, [0], [], 0, 0)}trap(0);}`);
  }

  private fits(from: Type, to: Type): boolean {
    const { l, p } = this.h.e;
    return from === to || (from === p.types.f64 && to === p.types.raw64) || (from.isCell() && p.types.isSubtype(from, to) && ["x", "(u64)x"].includes(l.convert("x", from, to)));
  }

  write(decoding: string): string {
    const { e, fn, name, t, table } = this.h;
    const text = this.text;
    text.push("#define NO (u64)none", `typedef CASE u64(*${name}_strand)${this.formal};`);
    for (let which: int = Strand.Onward; which <= Strand.Shallower; which++) text.push(`CASE u64 __strand${which}_${name}${this.formal};`);
    text.push(`COLD CASE u64 __strand8_${name}_trap${this.formal}{__loose0();trap(e0);}`);
    text.push(`static bool ${name}_admits(ptr v${this.units.id},i64 at){u64 d_=0;${this.locals(t.pieces[DISPATCH], "at").replace("__small1", "")}`);
    text.push(redefined("trap(n)", "return 0"), `${decoding}return 1;}`, "#undef trap");
    for (const v of this.lasting) text.push(isBank(e, v) ? `#define v${v.id} ((ptr)0)` : this.h.macroFor(v));
    text.push(redefined("TURN(way,n,w)", "(how=way,by=(n),count=(w))"));
    const cases = table.map((p, i) => (t.decoder.cases.includes(i) && (i < Case.Move || i >= 1024) && [...p.exits.keys()].every(it => it === "thrown") ? this.survey(p) : null));
    this.must(this.h.cases.filter(p => [...p.exits.keys()].some(it => it !== "thrown")).length === 1, "has one case that leaves the loop, and none that goes on in another");
    const long = (p: Piece): string => `__strand8_${name}_${p.head.order}`;
    const isLong = (it: Uses | null): boolean => it !== null && it.needsTime && !it.has(TURNS);
    this.must(cases[0] !== null && UNITS.every(k => cases[0]!.named(k) === 0) && !cases[0]!.has(LOOKS), "begins with the case to which a gate leads that is shut");
    this.must(!cases[0]!.has(["callThrough", "jumpThrough", "byRow"]), "only goes back from a gate that is shut");
    text.push("#define AT_LENGTH", "#define IS_SURE 0", "#define IS_TOLD 0", redefined("USUALLY(x,c)", "x"), redefined("IS_NAN(b)", "(f64_of(b)!=f64_of(b))"), redefined("IS_I32", "IS_TAGGED"));
    this.atLength(`__strand8_${name}_shut`, table[0], cases[0]!, decoding, true);
    for (const [i, it] of cases.entries()) if (i > 0 && isLong(it) && table.indexOf(table[i]) === i) this.atLength(long(table[i]), table[i], it!, decoding, false);
    for (const [i, it] of cases.entries()) if (isLong(it) && it!.place !== 0 && table.indexOf(table[i]) === i) this.atLength(long(table[i]) + "p", table[i], it!, decoding, false, true);
    for (const [i, it] of cases.entries()) if (i > 0 && isLong(it) && table.indexOf(table[i]) === i) this.bare(i, long(table[i]) + "b", table[i], it!, decoding);
    const trap = redefined("trap(n)", `JUMP return __strand8_${name}_trap${this.actual("NO", [], ["n"], [])}`);
    const decode = `\n${redefined("trap(n)", "__builtin_unreachable()")}\n${decoding}\n${trap}\n`;
    text.push(redefined("AT_LENGTH", "goto again_"), redefined("PLACE_OF_FRAME", "PLACE_OF_QUICK_FRAME"), redefined("SEEMS_CELL", "SEEMS_CELL_AT_ONCE"), trap);
    for (const k of EIGHT) text.push(redefined("SEWN" + k, `__listed0((u64)__hole${k})`));
    for (const [i, it] of cases.entries()) {
      if (i === 0 || it === null) continue;
      if (isLong(it)) this.call(i, long(table[i]), table[i], it);
      if (isLong(it) && it.place !== 0) this.call(i, long(table[i]) + "p", table[i], it, true);
      if (!this.hasQuickForm(table[i], it)) continue;
      const isAlike = (k: int): boolean => k > 1 && it.reads[k] !== 0 && it.reads[k] < Spread.Count && it.writes[1] !== 0 && it.writes[1] < Spread.Count && this.isFloat(it.reads[k]) === this.isFloat(it.writes[1]);
      const last = UNITS.findLast(k => this.isShort(it.reads[k])) ?? 0;
      const hasRoom = last > 1 && !isLong(it) && it.numbers >> 6 === 0 && it.sewn[6] + it.sewn[7] === 0;
      const canCount = it.reads.includes(Spread.Bits) && ((it.numbers >> 4) & 3) === 0 && it.sewn.every(type => type === 0) && it.writes[1] < Spread.Count;
      for (const number of hasRoom ? [0, last] : [0]) {
        const spends = it.storesValue && last > 1 && number === 0 && it.writes[1] === 0 && !this.isBare(it.reads[last]) && !it.has(TURNS);
        for (const tie of [0, ...UNITS.filter(k => (k === 1 ? spends : isAlike(k) && k !== number && !it.has(TURNS)))]) {
          for (const kept of [0, ...UNITS.filter(k => it.reads[k] !== 0 && k !== (tie === 1 ? last : tie) && k !== number && !isLong(it) && !it.has(TURNS))]) {
            for (const isSure of it.owner !== 0 || (canCount && kept !== 4) || (it.isAtOne && it.field !== InField.Nothing) ? [false, true] : [false]) this.quick(i, table[i], it, tie, number, kept, decode, isSure);
            if (it.isAtOne && it.needsTime) this.quick(i, table[i], it, tie, number, kept, decode, true, true);
            if (it.place !== 0 && ![4, it.place].includes(kept) && number !== it.place) this.quick(i, table[i], it, tie, number, kept, decode, false, true);
          }
        }
      }
    }
    this.fixed();
    const any = this.types[0];
    const tests = this.types.map((type, k) => (!canBeSewn(type) ? "" : `case ${k + 1}:return ${k === 0 ? "1" : e.l.test("v", any, type)};`));
    const fits = this.types.map(from => "1" + this.types.map((to, k) => (this.fits(from, to) ? `|2ull<<${k}` : "")).join(""));
    for (let k = fits.length + 1; k <= Spread.Bits; k++) fits.push(k < AT_STAGE ? "1" : `${k === AT_STAGE ? 1 | (1 << VALUE) : 1}|1ull<<${k}`);
    text.push(`static bool ${name}_is(u64 v,u32 type){switch(type){${tests.join("")}}return 0;}`);
    text.push(`static const struct Stencil*const ${name}_stencils[]={${this.names.map(it => "(ptr)" + it).join()}};`);
    text.push(`static const struct Stencil*const ${name}_twins[]={${this.names.map(it => "(ptr)" + (this.twins.has(it) ? `BY_MACHINE(${it}t,${it})` : it)).join()}};`);
    text.push(`static const u32 ${name}_forms[]={${this.forms.join()}};static const struct Stencil ${name}_row_={0,4};`);
    text.push(`static const struct Needs ${name}_needs[]={${this.needs.join()}};static const u64 ${name}_fits[]={1,${fits.join()}};`);
    text.push(`static const u8 ${name}_least[64]={${this.numberOf(e.p.types.i32)},${this.types.map(type => Math.min(type.cls?.tailLeast ?? 0, 64)).join()}};`);
    const lists = `{${e.l.fixedKind(any).index + 1}},${name}_forms,${name}_needs,${name}_fits,64,${name}_is,${name}_twins,${name}_least,0,${e.p.badged?.cid ?? 0}`;
    text.push(`const struct Loom ${name}_loom={${this.names.length},${name}_stencils,&${name}_row_,${name}_admits,__strand8_${name}_shut,${lists}};`);
    for (const it of ["trap", "AT_LENGTH", "IS_SURE", "IS_TOLD", ...EIGHT.map(k => "SEWN" + k), ...this.lasting.map(v => "v" + v.id)]) text.push("#undef " + it);
    text.push(redefined("PLACE_OF_FRAME", "frame"), redefined("SEEMS_CELL", "IS_CELL"));
    text.push(redefined("SHED(p)", "(BADGE(p)=0)"), redefined("TURN", "PLAIN_TURN"), redefined("USUALLY", "PLAIN_USUALLY"), redefined("IS_NAN", "PLAIN_IS_NAN"), redefined("IS_I32", "PLAIN_IS_I32"), redefined("ONWARD", "continue;"));
    const [head, all] = [`FN OURS u64 ${name}${this.h.formal}`, fn.params.slice(1).map(v => "p" + v.id)];
    const enter = `((${name}_strand)__bare2(POST(${all[0]})))${this.actual(`(u64)(u16)${all[2]}`, all.slice(4), ["", all[3], "", TAG], [])}`;
    text.push(`${head}{ptr none,v${this.window.id}=${all[1]};f64 nil;u64 r=${enter};INSIST(r||cx->exc);return r;}`, "#undef NO");
    return ["#ifdef __PLAITS__", ...text, "#else", `${head}{fatal("nothing has been plaited");}`, "#endif"].join("\n");
  }
}
