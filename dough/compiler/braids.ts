"use dough";
// This comes after the proof, so it is trusted. See "Braids" in nucleus/README.md.
import type { Emitter } from "./emit.ts";
import { B, Block, Ins, Op, PK, Var, VK, successors } from "./ir.ts";
import { redefined, Stencils } from "./stencils.ts";
import { DISPATCH, Piece } from "./threaded.ts";
import { TK, Type } from "./types.ts";
import { canWrite } from "./vocabulary.ts";

/** Where the register is that a unit names. */
const enum In {
  Window,
  Word,
  Double,
  Single,
  /** Where that of the first unit is. */
  First,
  /** Nowhere: it is 0. */
  Zero,
  /** In the last two units, with its sign. */
  Number,
  /** It, and the next. */
  Vector,
}
const ANY = (1 << In.Word) | (1 << In.Double) | (1 << In.Single);
const UNITS = [1, 2, 3, 4];
const KINDS = ["f64", "f32", "u64x2"];
const GRASPING = ["grasped", "grasp"];
const DESCENDING = ["descend", "descendAside"];
const ONLY_IN_CASES = [...DESCENDING, "passOn", "ascend", "byRow", "isNested", "stay", "numberFrom", ...GRASPING];
const OF_WINDOWS = ["fitsAbove", "windowAbove", "windowBelow", "windowBeside"];
const TOUCHING = ["store16", "store32", "store64", "v_store", "setWide"];
const WIDE = ["wideAt", "setWide"];
export const ONLY_IN_BRAIDS = [...ONLY_IN_CASES, ...OF_WINDOWS, ...WIDE, "selectAmong", "distance"];
/** From here on all operands are in registers of the processor. */
const SELDOM = 320;
/** After all cases. */
const enum Case {
  Step = 1021,
  StepOrJump,
  Leave,
}
const enum Shift {
  Case = 12,
  Reads = 22,
  Writes = 26,
  IsFar = 30,
}
/** Of a stencil. In the lowest bits otherwise: the unit whose register has to be small, that is to have 32 bits at most. */
const enum Width {
  LosesAll = 7,
  /** That of the first unit is small afterwards, if those of the units in the bits above have been. */
  Small = 8,
  /** And on: the units whose registers have to have objects */
  Needs = 256,
  /** That of the first unit has one afterwards. */
  Grasps = 4096,
}
// In the name of a stencil.
const IS_BRAIDED = 64;
const MAY_FAULT = 32;

/** Which unit of the instruction it seems to be, or 0. */
export function unitNamedBy(e: Emitter, index: Var): int {
  const def = e.origin(index).def;
  if (def?.op !== Op.Load || def.place!.projs.length !== 1 || def.place!.projs[0].kind !== PK.Index) return 0;
  const sum = e.origin(def.place!.projs[0].index!).def;
  const isUnit = e.l.stored(def.place!.type) === "u16" && sum?.op === Op.Bin && sum.sub === B.Add && sum.b!.kind === VK.Const;
  return isUnit && e.origin(sum!.a!).defs > 1 && sum!.b!.num >= 1 && sum!.b!.num <= 7 ? sum!.b!.num | 0 : 0;
}

export function asInBraids(e: Emitter, ins: Ins, text: string, parts: string[]): string {
  if (ins.name === "windowAt") return text.replace("P_windowAt", "P_roomyWindowAt");
  const unit = WIDE.includes(ins.name) || GRASPING.includes(ins.name) ? unitNamedBy(e, ins.args[1]) : 0;
  if (ins.name === "grasp") return unit === 1 ? `GRASP(${parts[6]},${text})` : text;
  if (ins.name === "grasped") return unit === 0 || unit > 4 ? text : `(${parts[0]})GRASPED${unit}(${text})`;
  return unit === 0 || unit > 4 ? text : `WIDE${unit}(P_wideAt(${parts[0]},${parts[1]}))` + (ins.name === "setWide" ? "=" + parts[2] : "");
}

/** The cases of an interpreter once more, for each way to have their operands in registers of the processor. */
export class Braids extends Stencils {
  private get bytes(): Var {
    return this.h.t.passed.find(v => v.type.kind === TK.Slice)!;
  }

  private all(): Ins[] {
    return this.h.t.blocks.flatMap(b => b.ins.filter(ins => ins.op !== Op.Nop));
  }

  check(): void {
    const { t, e } = this.h;
    this.must(t.passed.filter(v => v.type.kind === TK.Slice).length === 1, "has one part of a buffer at hand");
    this.must(this.window.type.elem!.kind === TK.U64 && this.lists.length === 0, "has a window on words, and no lists");
    const lists = new Set<Var>(this.all().filter(ins => ins.name === "windowAt").map(ins => e.origin(ins.args[0])));
    this.must(lists.size === 1 && [...lists][0].defs === 1, "has windows on one list");
    const isSetOnce = (v: Var): boolean => v.defs === 1 && !v.addressed && !t.changing.has(v);
    for (const ins of this.all().filter(it => it.name === "windowBeside")) {
      const by = e.origin(ins.args[1]), from = by.def?.name === "distance" ? e.origin(by.def!.args[0]) : null;
      this.must(from !== null && lists.has(from) && isSetOnce(from) && isSetOnce(by), "has measured the distance from its list");
      const to = e.origin(by.def!.args[1]), place = to.def?.op === Op.Load ? to.def!.place! : null;
      const isConstant = place !== null && place.isVar() && place.base.kind === VK.Global && place.base.own;
      this.must(to.defs <= 1 && !to.addressed && !t.changing.has(to) && (isConstant || this.lasts(to)), "keeps the stack to which it has measured");
    }
    for (const ins of this.all().filter(it => it.name !== "windowBeside" && !(it.op === Op.Mov && e.origin(it.dst!) === e.origin(it.a!)))) {
      e.eachUse(ins, v => this.must(e.origin(v).def?.name !== "distance", "does nothing else with a distance"));
    }
    const classes = new Set<Type>(this.all().filter(ins => GRASPING.includes(ins.name)).map(ins => ins.ty!));
    const isForGood = (it: Type): boolean => it.kind === TK.Class && e.l.stored(it) === "ptr" && !it.cls!.isPassing && !it.cls!.isStage;
    this.must(classes.size < 2 && [...classes].every(isForGood), "grasps objects of one class, which they do not leave");
    this.must(!this.h.fn.params.some(v => v.type.name === "Window"), "makes its windows");
    this.must(this.h.result === "void" && this.h.fn.ret!.kind !== TK.Never, "returns nothing");
    this.must(e.l.stored(this.bytes.type.elem!) === "u8", "has bytes at hand");
    const isIdle = (ins: Ins): boolean => ins.op === Op.Nop || ins.op === Op.Jmp || (ins.op === Op.Mov && ins.a!.kind === VK.Const && !ins.dst!.addressed);
    const onlyReturns = (b: Block): boolean => b.last().op === Op.Ret || (b.ins.every(isIdle) && b.last().to!.order > b.order && onlyReturns(b.last().to!));
    this.must(t.decoder.targets.some(onlyReturns), "has a case that only returns");
    for (const ins of this.all()) {
      const isMade = ins.op === Op.Prim ? ["windowAt", ...OF_WINDOWS].includes(ins.name) : ins.op === Op.Mov && ins.a!.type === ins.dst!.type;
      this.must(ins.dst?.type.name !== "Window" || (isMade && !ins.dst.addressed), "makes its windows");
    }
    for (const b of t.blocks) {
      for (const ins of b.ins) {
        this.must(t.of(b) > DISPATCH || ins.op !== Op.Prim || !ONLY_IN_CASES.includes(ins.name), "only turns in its cases");
        this.must(t.of(b) !== DISPATCH || ins.op !== Op.Len, "has units for all places");
        this.must(t.of(b) <= DISPATCH || ins.handler !== null || !(ins.throws || ins.op === Op.Throw), "catches what its cases throw");
      }
    }
    for (const b of this.h.fn.blocks) {
      const isBare = b.ins.every(ins => ins.op === Op.Nop || ins.op === Op.Ret);
      this.must(b.last().op !== Op.Ret || isBare, "has nothing to do when it is over");
      successors(b.last(), to => this.must(to.last().op !== Op.Ret || t.of(b) > DISPATCH, "has nothing to do when it is over"));
    }
  }

  /** They are in registers while the interpreter runs, and in the structure while braids do. */
  private get away(): Var[] {
    return this.h.t.passed.filter(v => ![this.pc, this.first, this.window].includes(v));
  }

  private typeOf(v: Var): string {
    return v.type.kind === TK.Int ? "i64" : this.h.e.l.local(v.type);
  }

  get fields(): string {
    return "ptr end,BACK far;" + this.away.map(v => `${this.typeOf(v)} s${v.id};`).join("");
  }

  private put(): string {
    return this.away.map(v => `S->s${v.id}=v${v.id};`).join("") + `S->far=v${this.bytes.id}.len&&(S->far==v${this.bytes.id}.p||P_isFar(v${this.bytes.id}))?v${this.bytes.id}.p:0;`;
  }

  private fetch(): string {
    return this.away.map(v => `v${v.id}=S->s${v.id};`).join("");
  }

  /** Two bits for each unit: what it has in a register for floats. */
  private formal(kinds: int): string {
    const floats = UNITS.map(k => `,${KINDS[(kinds >> (2 * k)) & 3]} x${k}`).join("");
    return `(struct ${this.h.name}_state*given,Cx*cx,ptr v${this.window.id},ptr start,u64 w1,u64 w2,u64 w3,u64 w4,i64 v${this.pc.id}${floats})`;
  }

  private actual(window: string, start: string, place: string, words: string = ",NO,NO,NO,NO", floats: string = ",nil,nil,nil,nil"): string {
    return `(given,cx,${window},${start}${words},${place}${floats})`;
  }

  private strand(which: int, what: string | int): string {
    return `__strand${which}_${this.h.name}_${what}`;
  }

  private get through(): string {
    return `((${this.h.name}_strand)__bare1(GATE(by)))`;
  }

  ahead(decoding: string, selector: string): string {
    const { name, result, begin } = this.h;
    const pc = "v" + this.pc.id;
    const descend = `${this.put()}${this.through}${this.actual("inner", "S->far", "by&GATES")};${this.fetch()}`;
    const text = ["#ifdef __BRAIDS__", "#define NO (u64)none", `typedef CASE i64(*${name}_strand)${this.formal(0)};`];
    text.push(`typedef CASE ${result}(*${name}_row)${this.formal(0)};`);
    text.push(`CASE ${result} ${this.strand(3, 0)}${this.formal(0)};`);
    text.push(`static CASE ${result} ${name}_leave${begin}${this.put()}JUMP return ${this.strand(3, 0)}${this.actual("none", "none", pc)};}`);
    text.push(`static const ${name}_case ${name}_leaves[]={[0 ... 255]=${name}_leave};`);
    const first = `NOTE_BACK S->far=0;S->end=(char*)__loose0()-BELOW;${this.h.localsOf()}${decoding}JUMP return ${name}_cases[${selector}]ALONG;`;
    text.push(`static NOINLINE CASE ${result} ${name}_begin${begin}${first}}`);
    const all = this.h.params.split(",").map(it => it.slice(Math.max(it.lastIndexOf(" "), it.lastIndexOf("*")) + 1));
    text.push(`static NOINLINE CASE ${result} ${name}_first${this.h.params}{return((${name}_case)__bare(${name}_begin))(${all.join()};}`);
    const passOn = `${this.put()}JUMP return((${name}_row)${this.through})${this.actual("v" + this.window.id, "S->far", "by&GATES")};`;
    const ascend = `${this.put()}JUMP return ${this.strand(3, 0)}${this.actual("none", "none", pc, ",by,NO,NO,NO", ",P_rawOf(by),nil,nil,nil")};`;
    text.push(`#define TURNS if(how==DESCENDS){${descend}}if(how==PASSES_ON){${passOn}}if(how==ASCENDS){${ascend}}`);
    text.push(redefined("NESTED", "((char*)__loose0()-BELOW!=S->end)"), redefined("STAY", `({bool was_=cases!=${name}_cases;cases=${name}_cases;was_;})`));
    text.push(redefined("TURN(way,n,w)", "(how=way==ASCENDS&&!NESTED?0:way,by=(n),inner=(w))"), "#endif");
    return text.join("\n");
  }

  /** What is left of it if it starts over wherever it would call. None if it goes to another piece when it is too late for that. */
  private quickBlocks(p: Piece): Block[] {
    const { t, restarts } = this.h;
    const seen = new Set<Block>([p.head]);
    let fits = true;
    for (const b of seen) {
      if (restarts.has(b)) continue;
      fits &&= !b.ins.some(ins => ins.op !== Op.Nop && (ins.throws || ins.dst === this.bytes || ins.op === Op.New || (ins.op === Op.Call && ins.fn!.usesCx)));
      successors(b.last(), to => {
        if (t.pieces[t.of(to)] === p) seen.add(to);
        else fits &&= to === t.head || to.last().op === Op.Trap || !t.tooLate.has(b);
      });
    }
    return fits ? [...seen].filter(b => !restarts.has(b)) : [];
  }

  private unitOf(ins: Ins): int {
    if (ins.op === Op.Prim && (WIDE.includes(ins.name) || GRASPING.includes(ins.name))) return unitNamedBy(this.h.e, ins.args[1]);
    const isAccess = (ins.op === Op.Load || ins.op === Op.Store) && ins.place!.base.type === this.window.type;
    return isAccess ? unitNamedBy(this.h.e, ins.place!.projs[0].index!) : 0;
  }

  /** A bit for each unit that does more than name a register. The proof could know that it is the same as another. */
  private numbers(code: Ins[]): int {
    const e = this.h.e;
    let all = 0;
    for (const ins of code) {
      if (this.unitOf(ins) > 4) all |= 1 << this.unitOf(ins);
      if (this.unitOf(ins) > 0 || (ins.op === Op.Mov && e.origin(ins.dst!) === e.origin(ins.a!))) continue;
      e.eachUse(ins, v => void (all |= 1 << unitNamedBy(e, v)));
    }
    return all;
  }

  private lasts(v: Var | null): boolean {
    return v !== this.pc && v !== null && (this.h.t.passed.includes(v) || this.h.t.shared.includes(v));
  }

  /** The unit, or 0. */
  private numberFrom(blocks: Block[], code: Ins[]): int {
    const asked = code.filter(ins => ins.name === "numberFrom");
    if (asked.length === 0) return 0;
    const isPlain = (ins: Ins): boolean => !this.lasts(ins.dst) && (ins === asked[0] || ins.op === Op.Jmp || this.unitOf(ins) > 0 || this.h.e.isPure(ins));
    const touches = (ins: Ins): boolean => ins.place !== null && ins.place.base !== this.units && this.unitOf(ins) === 0;
    const isSimple = blocks.every(b => b.last().op === Op.Jmp) && code.every(ins => isPlain(ins) && !touches(ins) && ins.args.every(v => v.type.kind !== TK.Slice));
    this.must(isSimple && unitNamedBy(this.h.e, asked[0].args[0]) > 0, "only computes where it takes a number from a unit");
    return unitNamedBy(this.h.e, asked[0].args[0]);
  }

  private addresses(code: Ins[]): boolean {
    return code.some(ins => ins.op === Op.Len && ins.place!.base === this.bytes);
  }

  /** It changes nothing but numbers that can be anything. */
  private canBeLeft(code: Ins[]): boolean {
    const isPlain = (ins: Ins): boolean => ins.op === Op.Store && (this.unitOf(ins) > 0 || ins.place!.base.type === this.bytes.type);
    return code.every(ins => !this.lasts(ins.dst) && (ins.op === Op.Prim ? TOUCHING.includes(ins.name) || this.h.e.isPure(ins) : ins.op !== Op.Call && (!canWrite(ins) || isPlain(ins))));
  }

  private isOfSign(ins: Ins): int {
    const mask = ins.op === Op.Bin && ins.b!.kind === VK.Const && (ins.sub === B.And || ins.sub === B.Xor) ? ins.b!.str : "";
    const at = (ins.sub === B.And ? ["0x7fffffffffffffff", "0x7fffffff"] : ["0x8000000000000000", "0x80000000"]).indexOf(mask);
    return at < 0 ? 0 : (1 << In.Word) | (1 << (In.Double + at));
  }

  private isLow(ins: Ins): boolean {
    return ins.op === Op.Bin && ins.sub === B.And && ins.b!.kind === VK.Const && ins.b!.str === "0xffffffff";
  }

  /** Where all who use it would like it to be. */
  private wanted(v: Var, code: Ins[], isLow: boolean, moved: int = ~(1 << In.Single)): int {
    let places = ANY;
    for (const ins of code) {
      let uses = false;
      this.h.e.eachUse(ins, it => void (uses ||= it === v));
      if (!uses) continue;
      if (ins.dst === this.pc) places &= 1 << In.Word;
      else if (ins.op === Op.Mov || ins.op === Op.Conv || this.isLow(ins)) places &= this.wanted(ins.dst!, code, isLow || this.isLow(ins), moved);
      else if (this.isOfSign(ins) !== 0) places &= this.isOfSign(ins) & this.wanted(ins.dst!, code, isLow, ANY);
      else if (ins.name === "rawOf" || ins.name === "floatOf") places &= 1 << In.Double;
      else if (ins.name === "rawOf32" || ins.name === "floatOf32") places &= 1 << In.Single;
      else if (ins.name === "store32" && ins.args[2] === v) places &= ~(1 << In.Double);
      else if (!isLow && (ins.op === Op.Store ? ins.a === v : ins.name === "store64" && ins.args[2] === v)) places &= moved;
      else places &= 1 << In.Word;
    }
    return places;
  }

  /** Where it would be by itself. */
  private given(v: Var, code: Ins[], moved: int = ~(1 << In.Single)): int {
    let places = ANY;
    for (const ins of code.filter(it => it.dst === v)) {
      if (ins.op === Op.Mov || ins.op === Op.Conv) places &= ins.a!.kind === VK.Const ? 1 << In.Word : this.given(ins.a!, code, moved);
      else if (this.isOfSign(ins) !== 0) places &= this.isOfSign(ins) & this.given(ins.a!, code, ANY);
      else if (ins.name === "bitsOf") places &= 1 << In.Double;
      else if (ins.name === "bitsOf32") places &= 1 << In.Single;
      else if (ins.name === "load32") places &= ~(1 << In.Double);
      else if (ins.name === "load64" || (ins.op === Op.Load && ins.dst!.type.kind === TK.U64)) places &= moved;
      else places &= this.isConstant(ins, code) ? ~(1 << In.Single) : 1 << In.Word;
    }
    return places;
  }

  private isConstant(ins: Ins, code: Ins[]): boolean {
    if (ins.op === Op.Load || ins.dst === this.pc) return ins.place?.base === this.units;
    return [ins.a, ins.b, ...ins.args].every(v => v === null || v.kind === VK.Const || code.some(it => it.dst === v && this.isConstant(it, code)));
  }

  /** It is small if the registers of these units are. Or else -1. */
  private smallIf(v: Var, code: Ins[], depth: int = 0): int {
    const defs = code.filter(it => it.dst === v);
    let units = defs.length > 0 && defs.length === v.defs && !v.addressed && depth < 8 ? 0 : -1;
    for (const ins of units < 0 ? [] : defs) {
      const from = ins.op === Op.Conv ? ins.a!.type : null;
      if (ins.op === Op.Mov) units |= this.smallIf(ins.a!, code, depth + 1);
      else if (ins.op === Op.Load && UNITS.includes(this.unitOf(ins))) units |= 1 << this.unitOf(ins);
      else if (!this.isLow(ins) && !(from?.kind === TK.Int && from!.lo >= 0 && from!.hi <= 0xffffffff)) units = -1;
    }
    return units;
  }

  private widthAfter(blocks: Block[], code: Ins[], form: int[]): int {
    if (code.some(ins => DESCENDING.includes(ins.name))) return Width.LosesAll;
    const isResult = (ins: Ins): boolean => ins.op === Op.Store && this.unitOf(ins) === 1;
    let units = form[1] === In.Word && code.some(isResult) ? 0 : -1;
    for (const b of blocks) successors(b.last(), to => void (units |= to === this.h.t.head && !b.ins.some(isResult) ? -1 : 0));
    for (const ins of code.filter(isResult)) units |= this.smallIf(ins.a!, code);
    const from = UNITS.filter(k => ((units >> k) & 1) === 1 && form[k] !== In.Zero);
    if (units < 0 || from.some(k => form[k] !== In.Word && form[k] !== In.First)) return 0;
    return from.reduce<int>((all, k) => all | (Width.Small << (form[k] === In.First ? 1 : k)), Width.Small);
  }

  /** `grasped` is what the register has had at first, and where there is none it is not to be woven. */
  private objectsOf(blocks: Block[], code: Ins[], form: int[], needed: int[]): int {
    const isResult = (ins: Ins): boolean => ins.name === "grasp" && this.unitOf(ins) === 1;
    let grasps = form[1] === In.Word && code.some(isResult);
    this.must(!grasps || !code.some(ins => DESCENDING.includes(ins.name) || (ins.op === Op.Store && this.unitOf(ins) === 1)), "only grasps with that unit");
    for (const b of blocks) successors(b.last(), to => void (grasps &&= to !== this.h.t.head || b.ins.some(isResult)));
    return needed.reduce<int>((all, k) => all | (Width.Needs << (form[k] === In.First ? 0 : k - 1)), grasps ? Width.Grasps : 0);
  }

  /** The unit to whose lower half a constant is added, or 0. Any would be safe. */
  private addressIn(code: Ins[]): int {
    const madeBy = (v: Var): Ins | null => (this.h.e.origin(v).def?.op === Op.Conv ? madeBy(this.h.e.origin(v).def!.a!) : this.h.e.origin(v).def);
    const sums = code.filter(ins => ins.op === Op.Bin && ins.sub === B.Add && code.some(it => it.dst === ins.b && this.isConstant(it, code)));
    const low = sums.map(ins => madeBy(ins.a!)).find(it => it !== null && this.isLow(it)) ?? null;
    const read = low === null ? null : madeBy(low.a!);
    return read === null ? 0 : this.unitOf(read);
  }

  /** What is only moved stays among its like, unless that is all that happens. */
  private formsOf(code: Ins[], reads: int, writes: int, isSeldom: boolean): int[][] {
    const places = [0, -1, -1, -1, -1];
    for (const ins of code) {
      const k = this.unitOf(ins);
      if (k > 0 && k < 5) places[k] &= ins.op === Op.Prim ? 1 << (WIDE.includes(ins.name) ? In.Vector : In.Word) : ins.op === Op.Load ? this.wanted(ins.dst!, code, false) : this.given(ins.a!, code);
    }
    const [addresses, numbers] = [this.addresses(code), this.numbers(code)];
    const hasRoom = !addresses && !isSeldom && writes === 2 && numbers >> 5 === 0 && (reads & 28) === 12;
    const isOpen = (k: int): boolean => (places[k] & (places[k] - 1)) !== 0;
    let forms: int[][] = [[0]];
    for (const k of UNITS) {
      const named = ((((reads | writes) & ~numbers) >> k) & 1) === 1 && (k === 1 || ((writes >> k) & 1) === 0);
      const more: int[][] = [];
      for (const form of forms) {
        if ((k !== 3 || !form.includes(In.Number)) && !(isSeldom && named)) more.push([...form, In.Window]);
        if (!named) continue;
        const like = UNITS.find(j => j < k && isOpen(j) && isOpen(k) && form[j] !== In.Window && (reads >> 3) !== 0);
        for (const place of [In.Word, In.Double, In.Single, In.Vector]) {
          if (((places[k] >> place) & 1) === 0 || (like !== undefined && place !== form[like === 1 || form[like] !== In.First ? like : 1])) continue;
          more.push([...form, place]);
          if (k > 1 && (writes & 2) !== 0 && form[1] === place) more.push([...form, In.First]);
        }
        if (addresses && places[k] === 1 << In.Word && ((writes >> k) & 1) === 0 && k < 3 && !isSeldom) more.push([...form, In.Zero]);
        if (hasRoom && k > 1 && places[k] === 1 << In.Word && !form.includes(In.Number) && form.lastIndexOf(In.Window) === 0) more.push([...form, In.Number]);
      }
      forms = more;
    }
    return forms;
  }

  write(decoding: string, selector: string): string {
    const { name, result, table, t } = this.h;
    const [pc, units, first, window, bytes] = [this.pc, this.units, this.first, this.window, this.bytes].map(v => "v" + v.id);
    const start = "S->far";
    const head = (it: string, kinds: int): string => `NOINLINE CASE ${result} ${it}${this.formal(kinds)}{LOOSE_AMONG;`;
    const text = ["#ifdef __BRAIDS__", `COLD CASE ${result} ${this.strand(0, "trap")}${this.formal(0)}{LOOSE_AMONG;trap(${pc});}`];
    text.push(`static bool ${name}_admits(ptr ${units},i64 ${pc}){i64 ${first};Sl ${bytes}={0};${this.h.localsOf()}`);
    text.push(redefined("trap(n)", "return 0"), `${decoding}return 1;}`);
    const trap = redefined("trap(n)", `JUMP return ${this.strand(0, "trap")}${this.actual("none", "none", "n")}`);
    text.push(trap);
    const locals = [this.first, ...this.away].map(v => `${this.typeOf(v)} v${v.id};`).join("") + this.h.localsOf();
    for (const [it, cases] of [["step", "leaves"], ["leave", "cases"]]) {
      const chosen = `const void*cases=${name}_${cases};JUMP return ${name}_cases[${selector}]ALONG;`;
      text.push(`${head(this.strand(0, it), 0)}${locals}${this.fetch()}${decoding}${chosen}}`);
    }
    const declared = new Set<int>(), aside = `((${name}_strand)${this.strand(4, 0)})`;
    text.push(`CASE ${result} ${this.strand(4, 0)}${this.formal(0)};`);
    const far = this.away.filter(v => v !== this.units && v !== this.bytes);
    for (const v of far) text.push(this.h.macroFor(v));
    text.push(redefined("BRAIDED", "1"), redefined("NESTED", "1"), redefined("STAY", "0"), redefined("USUALLY(x,c)", "c"));
    text.push(redefined("DEMAND(c)", "if(UNLIKELY(!(c)))trap(0)"), redefined("TURN(way,n,w)", "(how=way,by=(n),inner=(w))"));
    const [names, forms, widths]: [string[], int[], int[]] = [[], [], []];
    const named = (form: int, kinds: int, width: int, unit: int = 0): string => {
      widths.push(width);
      for (const which of declared.has(kinds) ? [] : [1, 2]) text.push(`CASE ${result} ${this.strand(which, kinds)}${this.formal(kinds)};`);
      declared.add(kinds);
      names.push(`__stencil${IS_BRAIDED + ((form >> Shift.IsFar) & 1) * MAY_FAULT + unit}_${name}_${forms.push(form >>> 0)}`);
      return `${head(names.at(-1)!, kinds)}ptr ${units}=__hole9-8;i64 ${first};`;
    };
    const fixed = ["0ull", "(u64)(i64)(i32)((u32)(u64)__hole6|(u32)(u64)__hole7<<16)"];
    const decode = `\n${redefined("trap(n)", "__builtin_unreachable()")}\n${pc}=(i64)__hole8;${decoding}\n${trap}\n`;
    const byRow = (words: string): string =>
      `JUMP return((${name}_row)__bare1(((ptr*)__hole12)[by]))${this.actual(window, "start", "NO", words)};`;
    for (const it of ["next_card", "__unseen_card"]) text.push(`#define ${it}(key,at,n) ({AGAIN 1;})`);
    for (const [i, p] of table.entries()) {
      const blocks = this.quickBlocks(p);
      const code = blocks.flatMap(b => b.ins.filter(ins => ins.op !== Op.Nop));
      if (code.length === 0 || blocks.some(b => b.isLoop) || !t.decoder.cases.includes(i) || i >= Case.Step) continue;
      let [reads, writes] = [0, 0];
      for (const ins of code) {
        if (ins.op === Op.Load || ins.name === "wideAt" || ins.name === "grasped") reads |= (1 << this.unitOf(ins)) & 30;
        else writes |= (1 << this.unitOf(ins)) & 30;
      }
      const needed = UNITS.filter(k => code.some(ins => ins.name === "grasped" && this.unitOf(ins) === k));
      const unit = this.numberFrom(blocks, code);
      const reaches = this.addresses(code) && this.canBeLeft(code) ? [0, 1] : [0];
      const address = reaches.length > 1 ? this.addressIn(code) : 0;
      const body = (p.hasQuickForm ? p.quick : p.lines).join("\n").replaceAll(`JUMP return ${this.h.at(p)}s ALONG;`, "AGAIN");
      const ends = [...p.exits.keys()].map(label => label + ":;AGAIN").join("\n");
      for (const form of this.formsOf(code, reads, writes, i >= SELDOM)) {
        const kinds = UNITS.reduce<int>((all, k) => all | ((form[k] === In.Single ? 1 : form[k] === In.Vector ? 2 : 0) << (2 * k)), 0);
        let [before, words, floats, oldWords, oldFloats] = ["", "", "", "", ""];
        for (const k of UNITS) {
          const place = form[k];
          const isRead = ((reads >> k) & 1) === 1 || (k === 1 && form.includes(In.First));
          const isVector = place === In.Vector, isFloat = place === In.Double || place === In.Single;
          const it = place === In.Window ? "e" : place === In.Zero || place === In.Number ? fixed[place - In.Zero] : `g${place === In.First ? 1 : k}`;
          const isWide = (place === In.First ? form[1] : place) === In.Vector;
          text.push(redefined(`SPOOL${k}(e)`, isWide ? "e" : it), redefined(`WIDE${k}(e)`, isWide ? it : "e"));
          const word = place === In.Word ? k : place === In.First && form[1] === In.Word ? 1 : 0;
          text.push(redefined(`GRASPED${k}(e)`, word === 0 || !needed.includes(k) ? "e" : `(ptr)w${word}`));
          const bits = place === In.Word ? `w${k}` : isVector ? `x${k}` : place === In.Double ? `P_bitsOf(x${k})` : `P_bitsOf32(x${k})`;
          if (place === In.Word || isFloat || isVector) before += `${isVector ? `u64x2 no${k},` : "u64 "}g${k}${isRead ? "=" + bits : ""};`;
          words += place === In.Word ? `,g${k}` : ",NO";
          oldWords += place === In.Word && isRead ? `,w${k}` : ",NO";
          oldFloats += (isFloat || isVector) && isRead ? `,x${k}` : isVector ? `,no${k}` : ",nil";
          const back = isVector ? `,g${k}` : place === In.Double ? `,P_rawOf(g${k})` : `,P_rawOf32(g${k})`;
          floats += !isFloat && !isVector ? ",nil" : ((writes >> k) & 1) === 0 ? `,x${k}` : back;
        }
        text.push(redefined("GRASP(x,e)", form[1] === In.Word ? "g1=(u64)(x)" : "e"));
        const along = this.actual(window, "start", pc, words, floats);
        const ways = [
          `if(how==DESCENDS){${this.through}${this.actual("inner", "start", "by&GATES")};JUMP return ${this.strand(1, 0)}${this.actual(window, start, pc)};}`,
          `if(how==DESCENDS_ASIDE){${aside}${this.actual("inner", "start", "NO")};JUMP return ${this.strand(1, 0)}${this.actual(window, start, pc)};}`,
          `if(how==PASSES_ON)JUMP return((${name}_row)${this.through})${this.actual(window, "start", "by&GATES")};`,
          `if(how==ASCENDS)JUMP return ${this.strand(3, 0)}${this.actual("none", "none", "NO")};`,
          `if(how==GOES_BY_ROW){if(UNLIKELY(by>(u32)(u64)__hole11)){AGAIN}${byRow(words)}}`,
        ];
        text.push(redefined("ONWARD", `{${ways.join("")}JUMP return ${this.strand(1, kinds)}${along};}`));
        text.push(redefined("AGAIN", `JUMP return ${this.strand(2, kinds)}${this.actual("was", "start", "NO", oldWords, oldFloats)};`));
        const key = UNITS.reduce<int>((all, k) => all | (form[k] << (3 * k - 3)), 0);
        const small = !UNITS.includes(address) ? 0 : form[address] === In.Word ? address : form[address] === In.First && form[1] === In.Word ? 1 : 0;
        const after = this.widthAfter(blocks, code, form);
        this.must(small === 0 || after !== Width.LosesAll, "does not call where it touches far memory");
        for (const reach of small === 0 ? reaches : [0, 1, 3]) {
          const all = key | (i << Shift.Case) | ((reads >> 1) << Shift.Reads) | ((writes >> 1) << Shift.Writes) | (reach << Shift.IsFar);
          const begin = named(all, kinds, after | (reach === 3 ? small : 0) | this.objectsOf(blocks, code, form, needed), unit);
          const given = reach === 3 ? before.replace(`=w${small};`, `=__small0(w${small});`) : before;
          const memory = reach === 0 ? "S->s" + this.bytes.id : "{start,REACH}";
          text.push(`${begin}ptr was=${window};Sl ${bytes}=${memory};${given}${this.h.localsOf(p)}${decode}${body}\n${ends}}`);
        }
      }
    }
    const step = `((${name}_strand)${this.strand(0, "step")})${this.actual(window, "start", "(i64)__hole8")}`;
    const next = (place: string): string => `JUMP return ${this.strand(1, 0)}${this.actual(window, start, place)};`;
    const pair = (k: int): string => `((i64)__hole${k}|(i64)__hole${k + 1}<<16)`;
    text.push(`${named(Case.Step << Shift.Case, 0, Width.LosesAll)}${step};${next("(i64)__hole8+1")}}`);
    text.push(`${named(Case.StepOrJump << Shift.Case, 0, Width.LosesAll)}if(${step}==${pair(1)})${next("(i64)__hole8+1")}${next(pair(3))}}`);
    text.push(`${named(Case.Leave << Shift.Case, 0, 0)}JUMP return ${this.strand(0, "leave")}${this.actual(window, "start", "(i64)__hole8")};}`);
    text.push(`static const struct Stencil*const ${name}_stencils[]={${names.map(it => "(ptr)" + it).join()}};`);
    text.push(`static const u32 ${name}_forms[]={${forms.join()}};static const struct Stencil ${name}_row_={0,8};`);
    text.push(`static const u16 ${name}_widths[]={${widths.join()}};`);
    const lists = `${name}_forms,.widths=${name}_widths`;
    text.push(`const struct Loom ${name}_loom={${names.length},${name}_stencils,&${name}_row_,${name}_admits,${this.strand(0, "leave")},{},${lists}};`);
    for (const it of ["NO", "TURNS", "AGAIN", "next_card", "__unseen_card", "trap", ...far.map(v => "v" + v.id)]) text.push("#undef " + it);
    for (const it of "TURN NESTED STAY BRAIDED DEMAND USUALLY".split(" ")) text.push(redefined(it, "PLAIN_" + it));
    for (const k of UNITS) text.push(redefined(`SPOOL${k}(e)`, "e"), redefined(`WIDE${k}(e)`, "e"), redefined(`GRASPED${k}(e)`, "e"));
    text.push(redefined("GRASP(x,e)", "e"));
    return [...text, redefined("ONWARD", "continue;"), "#endif"].join("\n");
  }
}
