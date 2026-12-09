"use dough";
import { check, getenv } from "dough";
import { Demand, isGate, isTool } from "./demand.ts";
import { firstCalled, firstUsed } from "./first.ts";
import { touchesFar } from "./landing.ts";
import { Excerpt, namesIn } from "./excerpt.ts";
import { eachOperand } from "./template.ts";
import { countDefinitions } from "./inline.ts";
import { Barriers } from "./barriers.ts";
import { Choice, choiceAt } from "./choices.ts";
import { quotient } from "./quotients.ts";
import { isOnlyUsed, settle } from "./rooms.ts";
import { allocates } from "./contracts.ts";
import { isPrivate, isUnshared } from "./racing.ts";
import { Change } from "./restated.ts";
import { B, Block, FIRST_GIVEN, Fn, Ins, Module, Op, PK, Place, SLOTS, VK, Var, exposedBy, isForked, lineOf, startsAnew, successors, whereIs } from "./ir.ts";
import { CHANGED } from "./drawing.ts";
import { GUEST_CLASSES, GUEST_STAGES, HOSTED, INSIDE, LINKED, isDoor, isHosted, sourcesOf } from "./guest.ts";
import { identityOf } from "./identity.ts";
import { canChange, showing } from "./showing.ts";
import { byCalls, Datum, Kind, KindOf, Layout, cString, NOBODY, numberOf } from "./layout.ts";
import { Cpu, Program } from "./program.ts";
import { isPlain } from "./scalars.ts";
import { asInBraids, Braids, ONLY_IN_BRAIDS, unitNamedBy } from "./braids.ts";
import { aboutBadge, OF_BADGES, sheds } from "./badges.ts";
import { lodgersOf, mayLodge, mustLodgeAtHome } from "./lodging.ts";
import { ALSO_IN_PLAITS, asInPlaits, leadsToTold, ONLY_IN_PLAITS, ownerOf, Plaits, plaits, spoolOf } from "./plaits.ts";
import { braids, Stencils, suits, weaves } from "./stencils.ts";
import { STAGED } from "./stages.ts";
import { Known, only } from "./prune.ts";
import { Reach } from "./reach.ts";
import { Handlers } from "./handlers.ts";
import { DISPATCH, Piece, Threading } from "./threaded.ts";
import { onlyLooks } from "./tasks.ts";
import { ClassInfo, Field, OF_GUEST, Rep, SAFE, Slot, TK, Type } from "./types.ts";
import { spreadHoles, Unwinding } from "./unwinding.ts";

const SYMBOLS = ["+", "-", "*", "/", "%", "", "&", "|", "^", "<<", ">>", ">>", "/", "", "*", "", "", "<", "<=", ">", ">=", "==", "!="];

function inBytes(path: string): string {
  return cString(String.fromCharCode(...new TextEncoder().encode(path)));
}

/** Hands each feature to the macro `use`. */
function features(cpu: i32): string {
  let text = "";
  for (let bit = 1; bit <= cpu; bit *= 2) if ((cpu & bit) !== 0) text += " CPU_" + bit + "(NAMED)";
  return text;
}

const enum Section {
  Types,
  Prototypes,
  Functions,
  Data,
  Helpers,
  Globals,
}

function nameOfType(definition: string): string {
  if (definition.startsWith("enum{")) return definition.slice(5, definition.indexOf("="));
  const comment = definition.indexOf(";//");
  const all = comment < 0 ? definition : definition.slice(0, comment + 1);
  return all.slice(all.lastIndexOf("}") + 1, all.indexOf(";", all.lastIndexOf("}")));
}

function nameOfHelper(text: string): string {
  const head = text.slice(0, text.indexOf(text.startsWith("struct ") ? "{" : "("));
  return head.slice(Math.max(head.lastIndexOf(" "), head.lastIndexOf("*")) + 1);
}

class Deferred {
  /** A better way to say it, if it is boxed at once. */
  boxed = "";
  /** Or if only the lowest 32 bits count. */
  low = "";
  constructor(
    readonly v: Var,
    readonly text: string,
  ) {}
}

/** They have a form for elements that other threads may be writing. */
/** What is said of a whole test only reaches its last part. */
function mostlyCell(test: string): string {
  const at = test.indexOf("IS_CELL"), end = test.indexOf(")&&");
  return at < 0 || end < at || test.slice(0, at) !== "(".repeat(at) ? test : test.slice(0, at) + "LIKELY(" + test.slice(at, end + 1) + ")" + test.slice(end + 1);
}

const CAREFUL = "vecPush vecNext vecPop vecReserve vecTruncate vecSwap vecInsert vecRemove vecDrain vecInsertAll vecAppendCopies vecMove vecPut typedCopy typedLarger typedWider typedMoved fixedCopy fixedLoad".split(" ");

function isEmpty(t: Type): boolean {
  return t.kind === TK.Struct && t.cls!.fields.length === 0;
}

const INTRINSICS = "#ifdef __x86_64__\n#include <immintrin.h>\n#endif";

/** The processor is faster at dividing 32 bits. */
function shortWay(a: string, op: string, b: string): string {
  return "({u64 x_=" + a + ",y_=" + b + ";(x_|y_)>>32?x_" + op + "y_:(u32)x_" + op + "(u32)y_;})";
}

export class Emitter {
  readonly l: Layout;
  readonly bodies: string[] = [];
  /** The functions of lib/heap, which go beside what calls them. */
  private readonly policy: string[] = [];
  /** Those that are compiled for more than every processor has. They come last, so that few parts read the long header. */
  private readonly special: string[] = [];
  readonly traps: string[] = [];
  private trapByText = new Map<string, int>();
  private readonly tables = new Set<string>();
  private cells = new Set<ClassInfo>();
  private out: string[] = [];
  private pending: Deferred[] = [];
  private fn: Fn;
  /** Where the instruction that is being written is from. */
  module: Module;
  private doubted = false;
  private leaves = false;
  private leavesByValue = false;
  private passedOn: Ins | null = null;
  /** What `stackGuard` is to stop has to take up room. */
  private growsStack = false;
  private resumes: int = 0;
  private loops: Block[] = [];
  private next: Block | null = null;

  constructor(
    readonly p: Program,
    readonly reach: Reach,
    readonly pure: Gc<Set<string>>,
  ) {
    this.l = new Layout(p, reach);
    this.barriers = new Barriers(p.types, pure);
    this.fn = reach.fns[0];
    this.module = this.fn.module;
  }

  private trap(what: string, pos: i32): string {
    const asked = this.module.isLib && this.now?.askedIn?.isUsual === true ? this.now : null;
    const text = (asked === null ? whereIs(this.module, pos) : whereIs(asked.askedIn!, asked.askedAt)) + ": " + (this.doubted ? "THE PROVER WAS WRONG: " : "") + what;
    let n = this.trapByText.get(text);
    if (n === undefined) {
      n = this.traps.length;
      this.traps.push(cString(text));
      this.trapByText.set(text, n);
    }
    this.mayTrap([]);
    return this.isReader ? "fatal(" + this.traps[n] + ");" : "trap(" + n + ");";
  }

  private trapsByNumbers(): string {
    const said = new Map<string, int>();
    const numberOf = (text: string): int => said.get(text) ?? said.set(text, said.size).size - 1;
    const rows = [...this.trapByText.keys()].map(text => {
      const parts = text.split(":"), at = parts.findIndex((part, i) => i > 0 && Number(part) > 0 && Number(parts[i + 1]) > 0);
      const file = parts.slice(0, at).join(":"), line = parts[at], column = parts[at + 1];
      const what = text.slice(file.length + line.length + column.length + 4);
      return "{" + numberOf(file) + "," + numberOf(what) + "," + (Number(line) * 4096 + Math.min(Number(column), 4095)) + "}";
    });
    return [
      "SHARED const struct{u16 file,what;u32 at;}traps[] IS({" + rows.join(",\n") + "});",
      "SHARED const char*const sayings[] IS({" + [...said.keys()].map(text => cString(text)).join(",\n") + "});",
      '#define TRAP_FORM "%s:%u:%u: %s"\n#define TRAP_PARTS(n) sayings[traps[n].file],traps[n].at/4096,traps[n].at%4096,sayings[traps[n].what]',
      this.p.lessons === null || this.p.usual === null || getenv("DOUGH_HOST") === undefined ? "" : "#define NOTES_TRAPS " + inBytes(this.p.lessons.path) + "\n#define MADE_BY " + inBytes(getenv("DOUGH_HOST")!) + "\n#define GOES_OVER " + (this.p.order.every(m => m.isUsual || m.path.startsWith(this.p.libDir.slice(0, -3))) ? "MADE_BY" : '""'),
    ].join("\n");
  }

  /** In a guest */
  private unwinding: Unwinding | null = null;
  private now: Ins | null = null;
  private landing: Block | null = null;
  /** It only loads a field. */
  private isReader = false;

  /** What is being written, or else one of `targets`. */
  private mayTrap(targets: Fn[]): void {
    const u = this.unwinding;
    if (u === null || this.isReader) return;
    this.leaves = true;
    if (targets.length === 0) u.traps(this.fn);
    if (this.now?.isInHole === true) u.mustNot(this.fn, this.now, "what stays reachable lacks a value here", targets);
  }

  /** And that can have changed an original. */
  private returnsFromJs(fn: Fn): boolean {
    return this.p.guest?.watches === true && isHosted(fn) && fn.directives.includes("use js");
  }

  private afterTrap(): string {
    if (this.landing !== null) return "if(IS_TRAP(cx->exc)&&!failed){failed=1;explain(cx);goto L" + this.landing.order + ";}";
    return this.unwinding !== null && isDoor(this.fn) ? "if(IS_TRAP(cx->exc))explain(cx);" : "";
  }

  /** The text of nucleus/audit.c, if the program is to test what it takes for granted. */
  audit = "";
  /** Without the tests of types and bounds */
  private readonly isBrief: boolean = getenv("DOUGH_AUDIT") === "2";

  private audits(): boolean {
    return this.audit !== "" && this.fn.module !== this.p.lib("$refill").module;
  }

  private where(pos: i32): string {
    return this.trap(this.fn.name, pos).slice(5, -2);
  }

  private auditRange(v: Var, t: Type, pos: i32): void {
    if (!this.audits() || this.isBrief || t.kind !== TK.Int || v.type.kind !== TK.Int || v.type.isSingleton() || t.hi > SAFE || t.lo < -SAFE) return;
    const e = this.atom(v);
    this.out.push("if(" + e + "<" + this.l.integer(t.lo) + "||" + e + ">" + this.l.integer(t.hi) + ')unsafe("out of range",' + this.where(pos) + ");");
  }

  private auditNarrowing(ins: Ins): void {
    const from = ins.a!.type;
    const to = ins.dst!.type;
    if (!this.audits() || this.isBrief || !(from.kind === TK.Union || from.kind === TK.Any) || this.p.types.isSubtype(from, to) || to.has(TK.Iface) || to.kind === TK.Box) return;
    const a = this.atom(ins.a!);
    const small = from.rep === Rep.Tagged && from.kind === TK.Union ? "!({" + this.l.stored(from) + " b_=" + a + ";audit_blank(&b_,sizeof b_-" + (this.l.hasSpare(from) ? 4 : 0) + ");})&&" : "(u64)" + a + ">16&&";
    this.out.push("if(" + small + (this.l.isLax(from) ? this.l.test(a, from, from) + "&&!" : "!") + this.l.test(a, from, to) + ')unsafe("narrowed",' + this.where(ins.pos) + ");");
  }

  private unless(ok: string, what: string, pos: i32): void {
    this.out.push("if(UNLIKELY(!(" + ok + ")))" + this.trap(what, pos));
  }

  // ── operands ──

  private inFrame(v: Var): boolean {
    return this.fn.resumable && (v.stretch === -2 || v.addressed || v.kind === VK.Param) && v.index !== 0;
  }

  /** Where a variable lies is written out each time. Bun's C compiler keeps in memory what another variable points to. */
  private readonly addresses = new Map<Var, string>();

  private isAtHand(place: Place): boolean {
    return place.projs.every(s => s.kind === PK.Field && s.field!.owner.isValue) && (place.deref ? this.addresses.has(place.base) : place.base.kind < VK.Global);
  }

  /** What goes to its room in the frame once, and is not looked at afterwards, is there from the start. */
  private findRooms(blocks: Block[]): void {
    const last = new Map<Var, Ins>(), once: Ins[] = [];
    let loopEnd = -1;
    for (const b of this.audits() ? [] : blocks) {
      if (b.isLoop) loopEnd = Math.max(loopEnd, b.loopEnd);
      for (const ins of b.ins) if (b.order >= loopEnd && ins.op === Op.Conv && ins.dst!.type.kind === TK.Box && (this.rooms.get(ins) ?? 0) > 0) once.push(ins);
    }
    if (once.length === 0) return;
    const made = new Map<Var, int>();
    for (const b of blocks) {
      for (const ins of b.ins) {
        eachOperand(ins, v => void last.set(v, ins));
        if (ins.dst !== null) made.set(ins.dst, (made.get(ins.dst) ?? 0) + (ins.op === Op.Zero ? 1 : 2));
      }
    }
    for (const ins of once) {
      const v = ins.a!;
      if (v.kind > VK.Local || made.get(v) !== 1 || v.zeroed || v.type.kind !== TK.Struct || last.get(v) !== ins || this.l.sizeOf(v.type) <= 64) continue;
      const room = this.roomFor(ins);
      this.homes.set(v, "(*(" + this.l.stored(v.type) + "*)" + room + ")");
      this.madeIn.set(ins, room);
    }
  }
  private readonly madeIn = new Map<Ins, string>();
  private readonly homes = new Map<Var, string>();

  private findAddresses(blocks: Block[]): void {
    this.findRooms(blocks);
    for (const b of blocks) {
      for (const ins of b.ins) {
        const v = ins.dst;
        if (v === null || v.defs !== 1 || v.kind >= VK.Param || v.addressed || v.zeroed || v.type.kind !== TK.Ref || ins.guarded !== 0) continue;
        if (ins.op === Op.Mov && this.addresses.has(ins.a!)) this.addresses.set(v, this.name(ins.a!));
        if ((ins.op !== Op.Borrow && ins.op !== Op.Addr) || !this.isAtHand(ins.place!)) continue;
        if (ins.op === Op.Addr || this.l.borrow("", ins.place!.type) === "(ptr)&") this.addresses.set(v, "((ptr)&" + this.lvalue(ins) + ")");
      }
    }
  }

  private name(v: Var): string {
    const address = this.addresses.get(v) ?? this.homes.get(v);
    if (address !== undefined) return address;
    v.named = true;
    if (v.kind === VK.Param && this.isReadInPlace(v)) return "(*p" + v.id + ")";
    return (this.inFrame(v) ? "F->v" : "v") + v.id;
  }

  private originOf(closure: ClassInfo): u32 {
    return this.unwinding === null ? closure.code!.origin() : OF_GUEST + closure.cid;
  }

  private constant(v: Var): string {
    const t = v.type;
    if (v.cell !== null) {
      if (!this.cells.has(v.cell!)) {
        this.cells.add(v.cell!);
        const value = "{" + numberOf(v.cell!) + "," + this.originOf(v.cell!) + ",(ptr)" + this.fnName(v.cell!.code!) + "}";
        this.l.data.push(new Datum("clo" + v.cell!.id, (this.unwinding === null ? "const struct Clo clo" : "struct Faced clo") + v.cell!.id, value));
      }
      this.fnName(v.cell!.code!);
      return "(ptr)&clo" + v.cell!.id;
    }
    if (t.kind === TK.Int) return this.l.integer(v.num);
    if (t.kind === TK.F64 || t.kind === TK.F32) return this.l.float(v.num);
    if (t.kind === TK.U64) return v.str + "ull";
    if (t.kind === TK.I64) return v.str.startsWith("-") ? "(i64)(0-" + v.str.slice(1) + "ull)" : "(i64)" + v.str + "ull";
    return this.l.only(t);
  }

  /** May be written once. */
  private here: Block | null = null;
  private at = 0;

  private use(v: Var): string {
    if (v.kind === VK.Const) return this.constant(v);
    if (v.type.isSingleton()) return this.l.only(v.type);
    for (let i = this.pending.length - 1; i >= 0; i--) {
      if (this.pending[i].v === v) return this.pending.splice(i, 1)[0].text;
    }
    return this.name(v);
  }

  /** May be written many times. */
  atom(v: Var): string {
    if (v.type.isWord64() && this.origin(v).kind === VK.Const && this.origin(v).type === v.type) return this.constant(this.origin(v));
    const text = this.use(v);
    if (v.kind === VK.Const || v.named || v.type.isSingleton() || this.addresses.has(v) || this.homes.has(v)) return text;
    this.out.push(this.name(v) + "=" + text + ";");
    return this.name(v);
  }

  private flush(): void {
    for (const d of this.pending) this.out.push(this.name(d.v) + "=" + d.text + ";");
    this.pending.length = 0;
  }

  private isPutOff(v: Var): boolean {
    return v.defs === 1 && v.uses === 1 && v.stretch >= 0 && !v.addressed && !v.zeroed && !this.audits();
  }

  /** The result of a computation without effects. */
  private define(dst: Var, text: string): void {
    if (this.isPutOff(dst) && text.length < 300) return void this.pending.push(new Deferred(dst, "(" + text + ")"));
    if (this.isChoosing) return void this.chosen.push(...this.pending.splice(0), new Deferred(dst, "(" + this.l.local(dst.type) + ")(" + text + ")"));
    if (dst.defs > 1 || dst.addressed) this.flush();
    this.out.push(this.name(dst) + "=" + text + ";");
  }

  private effect(text: string): void {
    this.flush();
    this.out.push(text);
  }

  private clearMoved(ins: Ins): void {
    const clear = (v: Var | null): void => {
      if (v !== null && v.zeroed) this.out.push(this.name(v) + "=" + this.l.zero(v.type) + ";");
    };
    clear(ins.a);
    for (const a of ins.args) clear(a);
  }

  private mustOwn(e: string, t: Type, ins: Ins, bit: i32): void {
    const how = (ins.watched & bit) !== 0 ? ",WAITS)" : ",PASSES)";
    this.out.push("if(UNLIKELY(!(" + (t.kind === TK.Slice ? "MAY_PART(" + e + "," + this.l.sizeOf(t.elem!) + how : "MAY(" + e + how) + ")))" + this.refuse("a task writes what it has not made", ins.pos));
  }

  private mustBeUnseen(address: string, size: int, pos: i32): void {
    this.out.push("if(UNLIKELY(!(MAY_ALL(" + address + "," + Math.max(size, 1) + "))))" + this.refuse("a task writes what it has not made", pos));
  }

  private refuse(what: string, pos: i32): string {
    return "{give_up(cx);" + this.trap(what, pos) + "}";
  }

  /** All threads call it with the same arguments, or this one in such a way that it can be given up. */
  private fork(fn: Fn, args: string[]): void {
    const name = "fork" + fn.id;
    if (!this.forks.has(fn)) {
      this.forks.add(fn);
      this.l.protos.push("struct " + name + "{" + fn.params.map((v, i) => this.passed(v.type).replace("__attribute__((noescape)) ", "") + " a" + i + ";").join("") + "};");
      const passed = fn.params.map((v, i) => ",a->a" + i).join("");
      this.l.helpers.push("static void " + name + "(Cx*cx,ptr p){struct " + name + "*a=p;" + this.fnName(fn) + "(cx" + passed + ");}");
    }
    if (fn.directives.includes("use thread")) return this.effect("start_thread(cx," + name + ",&(struct " + name + "){" + args.join(",") + "},sizeof(struct " + name + "));");
    const sight = this.p.sights.find(s => s.work === fn), how = fn.directives.includes("use attempt") ? "attempt" : sight !== undefined ? "fork_beside" : "fork_join";
    this.effect(how + "(cx," + name + ",&(struct " + name + "){" + args.join(",") + "}" + (sight === undefined ? "" : "," + sight.index) + ");");
  }

  private readonly forks = new Set<Fn>();

  private aboutForks(): string {
    const threads = [...this.forks].filter(fn => fn.directives.includes("use thread")).length;
    return "enum{HAS_TASKS=" + Math.min(this.forks.size - threads, 1) + ",THREADS=" + Math.min(threads, 1);
  }

  private seals = false;
  private preserves = false;

  private lvalue(ins: Ins): string {
    const l = this.l;
    const place = ins.place!;
    const pos = ins.pos;
    const audits = this.audits() && !this.isBrief;
    const touch = (at: string, steps: int): void => (ins.races && !isPrivate(place, steps) ? this.auditWhose(at, isUnshared(place, steps), pos) : undefined);
    const repeats = audits || !ins.isProven() || ins.guarded !== 0;
    let e: string;
    if (place.base.kind === VK.Global) e = (place.base.isRaced || (ins.races && !place.base.isCache && !place.base.isScratch) ? "H.g" : "G.g") + place.base.id;
    else e = repeats ? this.atom(place.base) : this.use(place.base);
    if (place.base.kind === VK.Global) this.namesGlobal(place.base);
    this.doubted = false;
    if (place.base.kind === VK.Global && place.base.checkedInit) this.unless((ins.races ? "H.set" : "G.set") + place.base.id, "used before it has a value", pos);
    let pointer = place.deref;
    const exactly = ins.watched === 0 ? -1 : place.endOfCell(31 - Math.clz32(ins.watched), this.p.types);
    if (ins.guarded === 1 && exactly < 0) this.mustOwn(e, place.base.type, ins, 1);
    for (let step = 0; step < place.projs.length; step++) {
      const s = place.projs[step];
      if (step === exactly) this.mustBeUnseen(pointer ? e : "&" + e, s.kind === PK.Unbox ? 8 : l.sizeOf(s.from), pos);
      else if (ins.guarded === 2 << step && exactly < 0) this.mustOwn(pointer && s.from.kind === TK.Slice ? "(*(Sl*)" + e + ")" : e, s.from, ins, 2 << step);
      if (s.kind === PK.Field) {
        const f = s.field!;
        if (audits && pointer && f.owner.isStage) this.out.push("if((u64)" + e + ">=LOW&&FINAL(" + e + ")&&!" + l.test(e, this.p.staged!.type!, f.owner.type!) + ')unsafe("another stage",' + this.where(pos) + ");audit_size(" + e + ",sizeof(" + l.struct(f.owner) + ")," + this.where(pos) + ");");
        else if (audits && pointer && !f.owner.isValue) this.out.push("audit_class(" + e + "," + f.owner.cid + "," + f.owner.lastCid + "," + this.where(pos) + ");");
        if (pointer) e = f.owner.isValue ? "((" + l.stored(s.from) + "*)" + e + ")->" + l.fieldName(f) : l.member(f, e);
        else e += "." + l.fieldName(f);
        pointer = false;
      } else if (s.kind === PK.Unbox) {
        if (pointer) e = "(*(ptr*)" + e + ")";
        touch("&" + e, step);
        if (ins.races && !isUnshared(place, step)) e = this.bound("ptr", "__take8p(&" + e + ")");
        pointer = true;
      } else {
        const checked = ins.checksStep(step);
        this.doubted = ins.doubted && ((ins.claimed >> step) & 1) !== 0;
        const i = checked || audits || ins.guarded !== 0 ? this.atom(s.index!) : this.use(s.index!);
        const about = "," + i + ",sizeof(" + l.stored(s.type) + "),";
        if (s.from.name === "Window") {
          if (checked) this.unless("(u64)" + i + "<65536", "index out of bounds", pos);
          if (audits) this.out.push("audit_element(WINDOW(char," + e + ")" + about + "65536,-1," + this.where(pos) + ");");
          e = "WINDOW(" + l.stored(s.type) + "," + e + ")[" + i + "]";
          const unit = braids(this.fn) && s.type.kind === TK.U64 && (ins.op === Op.Load || ins.op === Op.Store) ? unitNamedBy(this, s.index!) : 0;
          if (unit > 0 && unit < 5) e = "SPOOL" + unit + "(" + e + ")";
          if (plaits(this.fn) && this.piece !== null) e = spoolOf(this, ins) || e;
          pointer = false;
          continue;
        }
        const fixed = s.from.kind === TK.Fixed;
        if (pointer && !fixed) e = "(*(" + l.stored(s.from) + "*)" + e + ")";
        if (s.from.room === 0 && !(fixed && pointer)) touch("&" + e, step);
        if (ins.races && !isUnshared(place, step) && s.from.room === 0 && !(fixed && pointer)) e = this.bound(l.local(s.from), l.atOnce.take(e, s.from));
        const isSure = checked && plaits(this.fn) && this.piece !== null && ownerOf(this, ins) > 0 ? "IS_SURE||" : "";
        if (checked) this.unless(isSure + "(u64)" + i + "<" + (fixed ? "FIXED_LEN(" + e + ")" : s.from.room > 0 ? s.from.room : "(u64)" + e + ".len"), "index out of bounds", pos);
        if (audits && s.from.room === 0) {
          const mayBeInline = s.from.isPart() && (!this.p.types.isCopy(s.type) || [...this.p.pinnedFields.values()].some(f => f.type.room > 0 && this.p.types.sameShape(f.type.elem!, s.type)));
          const kind = !fixed && s.from.name === "" && !mayBeInline ? l.bufferKind(s.type).index : -1;
          const length = fixed ? "(u64)" + e + "<LOW?0:FIXED_LEN(" + e + ")" : e + ".len";
          this.out.push("audit_element(" + (fixed ? "FIXED_DATA(" + e + ")" : e + ".p") + about + length + "," + kind + "," + this.where(pos) + ");");
        }
        const isFetched = place.base.kind === VK.Global || (step > 0 && place.base.type.kind === TK.Class);
        const mayCollect = this.fn.usesCx || !this.fn.noinline;
        const hides = !isFetched && mayCollect && s.from.room === 0 && this.p.types.holdsAddress(s.type) && this.isCounted(s.index!);
        const start = fixed ? "FIXED_DATA(" + e + ")" : step === 0 && place.base.room > 0 ? "(G.r" + place.base.id + ")" : "(" + e + ".p)";
        const at = this.unsigned(s.index!) + i;
        e = "((" + (fixed ? l.inFixed(s.type) : (this.p.sharesBuffers && s.from.name.endsWith("Array") ? "any_" : "") + l.stored(s.type)) + "*)" + start + ")[" + (hides ? "HIDDEN(" + at + ")" : at) + "]";
        pointer = false;
      }
    }
    if (exactly === place.projs.length) this.mustBeUnseen(pointer ? e : "&" + e, l.sizeOf(place.type), pos);
    if (ins.op !== Op.Addr && ins.op !== Op.Borrow && ins.op !== Op.Len) touch(pointer ? e : "&" + e, place.projs.length);
    return pointer ? "(*(" + l.stored(place.type) + "*)" + e + ")" : e;
  }

  private auditWhose(at: string, isApart: boolean, pos: i32): void {
    if (this.audits() && this.l.shared !== null) this.out.push("audit_whose(" + at + "," + +isApart + "," + this.where(pos) + ");");
  }

  private readonly bindings: string[] = [];

  private bound(c: string, text: string): string {
    const name = "b" + this.bindings.length;
    this.bindings.push(c + " " + name + ";");
    this.out.push(name + "=" + text + ";");
    return name;
  }

  private isRaced(ins: Ins): boolean {
    return ins.races && !isUnshared(ins.place!);
  }

  /** See `Restated`. */
  changes: Gc<Map<Ins, Change>> = new Map<Ins, Change>();

  /** The C compiler may want to count from the end, and keep nothing but that. */
  private isCounted(index: Var): boolean {
    const o = this.origin(index);
    if (o.defs !== 1 || o.def === null) return o.kind !== VK.Const;
    return o.def.op === Op.Bin && [B.Add, B.Sub, B.Mul, B.Shl, B.Min, B.Max].includes(o.def.sub);
  }

  private isAsPromised(g: Var): string {
    return (g.type.kind === TK.Fixed ? "FIXED_LEN(G.g" + g.id + ")" : "G.g" + g.id + ".len") + ">=" + this.p.promised.get(g)!;
  }

  private length(ins: Ins): string {
    const place = ins.place!;
    if (place.type.kind === TK.Fixed) return "(i64)FIXED_LEN(" + this.use(place.base) + ")";
    if (this.isRaced(ins) && place.type.room === 0) return "(i64)NUMBER(" + (place.type.kind === TK.Array ? "u32," : "i64,") + this.lvalue(ins) + ".len)";
    return place.type.room > 0 ? "(i64)(sizeof(" + this.lvalue(ins) + ")/" + this.l.sizeOf(place.type.elem!) + ")" : "(i64)" + this.lvalue(ins) + ".len";
  }

  // ── arithmetic ──

  private overflowing(ins: Ins, c: string): void {
    const a = this.use(ins.a!);
    const b = this.use(ins.b!);
    this.flush();
    const builtin = ins.sub === B.Add ? "add" : ins.sub === B.Sub ? "sub" : "mul";
    const call = "__builtin_" + builtin + "_overflow((" + c + ")" + a + ",(" + c + ")" + b + ",&over_" + c + ")";
    this.unless("!" + call, "overflow", ins.pos);
    this.out.push(this.name(ins.dst!) + "=over_" + c + ";");
    this.needsOver = true;
  }

  private needsOver = false;

  private word64(ins: Ins): void {
    const t = ins.a!.type;
    const c = this.l.local(t);
    const op = ins.sub;
    if (op <= B.Mul && ins.checked) return this.overflowing(ins, c);
    if (op === B.Shl || op === B.Shr) {
      const a = this.atom(ins.a!);
      const b = this.atom(ins.b!);
      const small = ins.b!.kind === VK.Const && Number(ins.b!.str) < 64;
      if (op === B.Shr) return this.define(ins.dst!, small ? a + ">>" + b : "SHR_" + c + "(" + a + "," + b + ")");
      if (ins.checked) this.unless("(u64)" + b + "<64&&(" + c + ")((u64)" + a + "<<" + b + ")>>" + b + "==" + a, "overflow", ins.pos);
      return this.define(ins.dst!, small || ins.checked ? "(" + c + ")((u64)" + a + "<<" + b + ")" : "(" + c + ")SHL_u64(" + a + "," + b + ")");
    }
    if (t.kind === TK.U64 && this.dividesBy(ins, Number(ins.b!.str), 2 ** 64)) return;
    if (op === B.IDiv || op === B.Mod) this.unless(this.atom(ins.b!), "division by zero", ins.pos);
    if ((op === B.IDiv || op === B.Mod) && t.kind === TK.I64 && (ins.b!.kind !== VK.Const || ins.b!.str.startsWith("-"))) {
      this.unless(this.atom(ins.b!) + "!=-1||" + this.atom(ins.a!) + "!=INT64_MIN", "overflow", ins.pos);
    }
    const a = this.use(ins.a!);
    const b = this.use(ins.b!);
    if (t.kind === TK.U64 && (op === B.IDiv || op === B.Mod) && ins.b!.kind !== VK.Const) return this.define(ins.dst!, shortWay(a, SYMBOLS[op], b));
    this.define(ins.dst!, op <= B.Mul ? "(" + c + ")((u64)" + a + SYMBOLS[op] + "(u64)" + b + ")" : a + SYMBOLS[op] + b);
  }

  private dividesBy(ins: Ins, d: number, most: number): boolean {
    if ((ins.sub !== B.IDiv && ins.sub !== B.Mod) || ins.b!.kind !== VK.Const || quotient("", d, most) === null) return false;
    const x = this.atom(ins.a!), q = quotient(x, d, most)!, once = `(${x}>=${d}?${x}-${d}:${x})`;
    if (ins.sub === B.Mod && most < 3 * d) {
      const rarely = `({__auto_type t_=${once};LIKELY(t_<${d})?t_:t_-${d};})`;
      this.define(ins.dst!, "(" + this.l.local(ins.dst!.type) + ")" + (most < 2 * d ? once : rarely));
      return true;
    }
    this.define(ins.dst!, "(" + this.l.local(ins.dst!.type) + ")" + (ins.sub === B.IDiv ? q : "((u64)" + x + "-" + q + "*" + d + "ull)"));
    return true;
  }

  private integer(ins: Ins): void {
    const op = ins.sub;
    const dst = ins.dst!;
    const l = this.l;
    if (op <= B.Mul && ins.checked) return this.overflowing(ins, "i64");
    const narrow = l.fitsI32(ins.a!.type) && l.fitsI32(ins.b!.type) && (op >= B.Lt ? !ins.a!.isWide : l.fitsI32(dst.type) && !dst.isWide);
    const c = narrow ? "(i32)" : "(i64)";
    if (op === B.Min || op === B.Max || op === B.FloorDiv) {
      const x = this.atom(ins.a!);
      const y = this.atom(ins.b!);
      if (op !== B.FloorDiv) return this.define(dst, x + (op === B.Min ? "<" : ">") + y + "?" + x + ":" + y);
      if (ins.checked) this.unless(y, "division by zero", ins.pos);
      return this.define(dst, "floor_div(" + x + "," + y + ")");
    }
    const divides = op === B.IDiv || op === B.Mod;
    if (ins.a!.type.lo >= 0 && this.dividesBy(ins, ins.b!.num, ins.a!.type.hi)) return;
    if (divides && ins.checked) this.unless(this.atom(ins.b!), "division by zero", ins.pos);
    if (this.tested.has(dst)) this.tested.set(dst, [this.atom(ins.a!), this.atom(ins.b!)]);
    const lowA = this.lowOf(ins.a!), lowB = this.lowOf(ins.b!);
    const a = this.use(ins.a!);
    let b = this.use(ins.b!);
    if (op >= B.Shl && op <= B.UShr) {
      if (ins.b!.type.lo < 0 || ins.b!.type.hi > 31) b = "(" + b + "&31)";
      if (op === B.Shl) return this.define(dst, "(i32)((u32)" + a + "<<" + b + ")");
      return this.define(dst, op === B.Shr ? "(i32)" + a + ">>" + b : "(" + l.local(dst.type) + ")((u32)" + a + ">>" + b + ")");
    }
    if (op === B.Inside && !narrow && ins.b!.kind === VK.Const && ins.b!.num === 2147483648) return this.define(dst, "(u64)" + a + "<=2147483647");
    const areShort = narrow || ([ins.a!, ins.b!].every(v => v.type.lo >= 0 && v.type.hi <= 0xffffffff) && l.fitsI32(ins.b!.type));
    if (op === B.Inside) return this.define(dst, areShort ? "(u32)" + a + "<(u32)" + b : "(u64)" + a + "<(u64)" + this.unsigned(ins.b!) + b);
    if (op === B.IMul) return this.define(dst, "(i32)((u32)" + a + "*(u32)" + b + ")");
    if (divides && ins.a!.type.lo >= 0 && ins.b!.type.lo >= 0) {
      const isShort = narrow || (ins.a!.type.hi <= 0xffffffff && ins.b!.type.hi <= 0xffffffff), u = isShort ? "(u32)" : "(u64)";
      if (narrow && op === B.Mod && this.isAdding && ins.b!.kind !== VK.Const) return this.define(dst, "({u32 x_=" + a + ",y_=" + b + ";(i32)(x_<y_?x_:x_%y_);})");
      if (!isShort && ins.b!.kind !== VK.Const) return this.define(dst, c + shortWay(a, SYMBOLS[op], b));
      return this.define(dst, c + "(" + u + a + SYMBOLS[op] + u + b + ")");
    }
    const d = divides && ins.b!.kind === VK.Const ? ins.b!.num : 0, q = Number.isInteger(Math.log2(d)) ? "a_/" + d : quotient("a_", d, Math.max(-ins.a!.type.lo, ins.a!.type.hi));
    if (d > 1 && q !== null) {
      const ofSize = op === B.IDiv ? q : "(a_-" + q + "*" + d + "ull)";
      return this.define(dst, "({i64 x_=" + a + ",m_=x_>>63;u64 a_=(x_^m_)-m_;" + c + "IF_CLANG(" + c + "x_" + SYMBOLS[op] + c + b + ",(" + ofSize + "^m_)-m_);})");
    }
    if (divides && ins.b!.type.lo <= -1 && ins.b!.type.hi >= -1) return this.define(dst, "(i64)" + a + SYMBOLS[op] + "(i64)" + b);
    // The C compiler would keep all parts of a chain until its end.
    const isLink = op === B.Xor && this.isAdding && narrow && dst.defs === 1 && !this.isPutOff(dst) && !this.isChoosing && ins.b!.kind !== VK.Const;
    if (isLink) return this.define(dst, "({i32 now=" + c + a + "^" + c + b + ';__asm__("":"+r"(now));now;})');
    this.define(dst, c + (narrow ? "" : this.unsigned(ins.a!)) + a + SYMBOLS[op] + c + (dst.isWide ? this.unsigned(ins.b!) : "") + b);
    if (op <= B.Mul && this.pending.at(-1)?.v === dst) this.pending.at(-1)!.low = "((u32)" + (lowA || a) + SYMBOLS[op] + "(u32)" + (lowB || b) + ")";
    const held = op <= B.Sub && !narrow && l.fitsI32(ins.a!.type) && l.fitsI32(ins.b!.type) ? this.pending.at(-1) : undefined;
    if (held?.v === dst) held.boxed = (op === B.Add ? "box_sum(" : "box_difference(") + a + "," + b + ")";
  }

  /** It takes no instruction to make 64 bits of that. */
  private unsigned(v: Var): string {
    return v.type.lo >= 0 && this.l.fitsI32(v.type) && v.kind !== VK.Const && !v.isWide ? "(u32)" : "";
  }

  /** Sums and products of variables of 32 bits that are asked whether they have more, and the names of the operands. The processor tells. */
  private readonly tested = new Map<Var, Gc<string[]>>();

  /** Doubles that are not likely to be integers, and words that are asked once on their way to being such. */
  private readonly fractions = new Set<Var>();

  private isDouble(word: string): string {
    return "OFTEN(" + word + "-TAG_F64<TAG_I32-TAG_F64,0.8)";
  }

  private findTested(blocks: Block[]): void {
    const isFit = (v: Var): boolean => v.kind <= VK.Param && v.defs === 1 && !v.addressed && !v.type.isSingleton() && this.l.fitsI32(v.type);
    this.tested.clear();
    this.fractions.clear();
    const all = blocks.flatMap(b => b.ins.slice());
    const passesOn = (ins: Ins): boolean => ins.op === Op.Mov || ins.op === Op.Conv || (ins.op === Op.Un && ins.sub !== B.ToInt32) || ["bitsOf", "floatOf", "sqrt", "abs"].includes(ins.name);
    for (const ins of all) if ((ins.op === Op.Bin && ins.isOfFractions) || ins.name === "fraction" || (passesOn(ins) && this.fractions.has(ins.a ?? ins.args[0]))) this.fractions.add(ins.dst!);
    for (const v of [...this.fractions]) if (v.type.kind !== TK.F64 && this.origin(v).def?.name !== "fraction") this.fractions.delete(v);
    for (const ins of all) if (ins.op === Op.Is && ins.isOfFractions && ins.ty!.kind === TK.F64 && ins.a!.type.isBoxed()) this.fractions.add(ins.a!);
    for (const ins of all) if (ins.op === Op.Un && ins.sub === B.ToInt32 && ins.a!.def?.op === Op.Conv) this.fractions.delete(ins.a!.def!.a!);
    for (const b of (this.threading === null || plaits(this.fn)) && !this.fn.resumable ? blocks : []) {
      for (const ins of b.ins) {
        const def = ins.op === Op.Is && ins.ty === this.p.types.i32 && ins.a!.defs === 1 && !ins.a!.zeroed && !ins.a!.addressed && ins.a!.type.kind === TK.Int ? ins.a!.def : null;
        if (def?.op !== Op.Bin || def!.sub > B.Mul || def!.checked || def!.held !== null || !isFit(def!.a!) || !isFit(def!.b!)) continue;
        this.tested.set(ins.a!, []);
        def!.a!.stretch = def!.b!.stretch = ins.a!.stretch = -2;
      }
    }
  }

  private lowOf(v: Var): string {
    return this.pending.find(d => d.v === v)?.low ?? "";
  }

  private binary(ins: Ins): void {
    const t = ins.a!.type;
    if (t.kind === TK.Int) return this.integer(ins);
    if (t.isWord64()) return this.word64(ins);
    const a = this.use(ins.a!);
    const b = this.use(ins.b!);
    this.define(ins.dst!, a + SYMBOLS[ins.sub] + b);
  }

  private unary(ins: Ins): void {
    const t = ins.a!.type;
    const dst = ins.dst!;
    switch (ins.sub) {
      case B.Not:
        return this.define(dst, "!" + this.use(ins.a!));
      case B.BitNot:
        if (ins.checked) return this.effect(this.trap("overflow", ins.pos));
        return this.define(dst, "~" + this.use(ins.a!));
      case B.Neg:
        if (ins.checked) this.unless(this.atom(ins.a!) + (t.kind === TK.U64 ? "==0" : "!=INT64_MIN"), "overflow", ins.pos);
        return this.define(dst, t.isWord64() ? "(" + this.l.local(t) + ")(0-(u64)" + this.use(ins.a!) + ")" : "-" + this.use(ins.a!));
      case B.Abs: {
        if (t.kind !== TK.Int) return this.define(dst, "__builtin_fabs(" + this.use(ins.a!) + ")");
        const a = this.atom(ins.a!);
        return this.define(dst, a + "<0?-(i64)" + a + ":" + a);
      }
      default: {
        const low = this.lowOf(ins.a!), a = this.use(ins.a!);
        if (a.startsWith("(unbox_f64(v") && a.indexOf(")") === a.length - 2) {
          const word = a.slice(11, -2), double = "f64_of(" + word + "-TAG_F64)";
          return this.define(dst, "({i64 t_=TRUNCATED(" + double + "),i_=(i32)" + word + ",r_=IS_I32(" + word + ")?i_:t_;LIKELY(r_!=INT64_MIN)?(i32)r_:to_int32_slow(" + double + ");})");
        }
        if (t.kind === TK.F64 && this.pending.some(d => d.v.type === t)) this.flush();
        return this.define(dst, (t.kind === TK.Int ? "(i32)(" : "to_int32(") + (low || a) + ")");
      }
    }
  }

  private boxedSum(ins: Ins): string | null {
    const held = this.pending.find(d => d.v === ins.a);
    if (held === undefined || held.boxed === "" || !ins.dst!.type.isBoxed()) return null;
    this.use(ins.a!);
    return held.boxed;
  }

  /** A cell that was freed too early has been cleared, or has been used for other numbers. */
  private rejectZero(ins: Ins): void {
    const t = ins.dst!.type, last = ins.place?.projs.at(-1);
    if (last?.kind === PK.Field && t.kind <= TK.Int && !t.isSingleton() && this.l.isNarrow(last!.field!.type) && this.l.isLax(last!.from)) {
      const a = this.atom(ins.dst!);
      if (t.kind === TK.Int) this.effect(this.l.mend(a, last!.field!.type));
    }
    if (t.kind !== TK.Int || t.isSingleton() || (t.lo <= 0 && t.hi >= 0)) return;
    const from = ins.op === Op.Conv ? ins.a!.type.kind === TK.Union : ins.place !== null && ins.op !== Op.Len ? !ins.place!.isVar() || ins.place!.base.kind === VK.Global : ins.op === Op.Prim && ins.ty === t;
    if (from) this.unless(this.atom(ins.dst!), "freed too early", ins.pos);
  }

  private converted(ins: Ins, from: Type, to: Type): string {
    if (ins.checked && !(from.kind === TK.F64 && to.kind === TK.F32)) {
      const a = this.atom(ins.a!);
      this.unless(this.l.test(a, from, to), "not a " + to.toString(), ins.pos);
      return this.l.convert(a, from, to);
    }
    this.auditNarrowing(ins);
    if (!ins.wraps) this.auditRange(ins.a!, to, ins.pos);
    if (!ins.wraps && from.kind === TK.Int && to.kind === TK.Int && (ins.dst!.isWide || (!this.l.fitsI32(to) && this.unsigned(ins.a!) !== ""))) return "(i64)" + this.unsigned(ins.a!) + this.use(ins.a!);
    if (!ins.wraps && to.kind === TK.Int && this.l.fitsI32(to) && this.tested.get(ins.a!)?.length === 2) return "(i32)(" + this.tested.get(ins.a!)!.map(e => "(u32)" + e).join(SYMBOLS[ins.a!.def!.sub]) + ")";
    const low = !ins.wraps && to.kind === TK.Int && this.l.fitsI32(to) ? this.lowOf(ins.a!) : "";
    if (low !== "") return this.use(ins.a!), "(i32)" + low;
    const word = to.kind === TK.F64 && !to.isSingleton() && from.isBoxed() && this.fractions.has(ins.a!) ? this.atom(ins.a!) : "";
    if (word !== "") return this.isDouble(word) + "?f64_of(" + word + "-TAG_F64):(f64)(i32)" + word;
    return this.boxedSum(ins) ?? this.boxedWhole(ins) ?? this.boxedFraction(ins) ?? this.l.convert(this.use(ins.a!), from, to);
  }

  /** The last 21 bits of an integer of 32 bits are zeros. */
  private boxedFraction(ins: Ins): string | null {
    const v = ins.a!;
    if (v.type.kind !== TK.F64 || !ins.dst!.type.isBoxed() || this.l.isRare || this.p.guest !== null || this.p.sharesBuffers || !this.fractions.has(v)) return null;
    return "({f64 d_=" + this.use(v) + ";" + (plaits(this.fn) ? "LIKELY(bits_of(d_)&0x1FFFFF)" : "OFTEN(bits_of(d_)&0x1FFFFF,0.9)") + "?bits_of(d_)+TAG_F64:box_f64(d_);})";
  }

  /** What has been rounded need not be converted back to see whether it is an integer. */
  private boxedWhole(ins: Ins): string | null {
    const defOf = (v: Var): Ins | null => (v.kind < VK.Global && v.defs === 1 && !v.addressed ? v.def : null);
    const sum = ins.a!.type.kind === TK.F64 && ins.dst!.type.isBoxed() && !this.l.isRare && this.p.guest === null && !this.p.sharesBuffers ? defOf(ins.a!) : null;
    const hasNoSign = sum?.op === Op.Bin && sum!.sub === B.Add && sum!.b!.kind === VK.Const && Object.is(sum!.b!.num, 0);
    const rounds = hasNoSign ? defOf(sum!.a!) : sum;
    if (rounds?.op !== Op.Prim || !["floor", "ceil", "trunc"].includes(rounds!.name)) return null;
    const a = this.use(ins.a!), isPlain = hasNoSign && a.endsWith("+(0.0))");
    const fits = "t_==(i32)t_" + (hasNoSign ? "" : "&&(i64)(t_^bits_of(d_))>=0");
    return "({f64 d_=" + (isPlain ? a.slice(1, -7) : a) + ";i64 t_=TRUNCATED(d_);LIKELY(" + fits + ")?BOX_I32(t_):bits_of(d_)+TAG_F64;})";
  }

  /** What `ins` makes is a box that is left to the collector at once. */
  private isForPin(ins: Ins): boolean {
    const box = ins.dst!;
    if (!allocates(ins) || ins.a!.type !== box.type.elem || box.defs > 1 || box.uses > 1 || box.zeroed || this.here!.ins[this.at] !== ins) return false;
    const next = this.here!.ins.slice(this.at + 1).find(other => !this.isFiller(other))!;
    return next.op === Op.Conv && next.a === box && next.dst!.type.isPinned();
  }

  private conversion(ins: Ins): void {
    if (ins.dst!.type.kind === TK.Slice && ins.a!.type.kind === TK.Array && this.onStack.has(ins.a!)) {
      const r = "r" + ins.a!.id, copied = (at: string): string => "(Sl){memcpy(" + at + "," + r + ",sizeof " + r + ")," + this.onStack.get(ins.a!)! + "}";
      return this.effect(this.name(ins.dst!) + "=" + this.roomOr(ins, copied, "left(" + this.name(ins.a!) + ")") + ";");
    }
    if (ins.dst!.type.kind === TK.Slice) return this.plainConversion(ins, this.converted(ins, ins.a!.type, ins.dst!.type));
    if (this.madeIn.has(ins)) return this.effect(this.name(ins.dst!) + "=(ptr)" + this.madeIn.get(ins)! + ";");
    const isOwn = this.l.shared?.ownBoxes.has(ins) === true;
    const k = (this.rooms.get(ins) ?? 0) <= 0 && (isOwn || this.isForPin(ins)) ? this.l.pinKind(ins.a!.type, isOwn) : null;
    const room = this.rooms.get(ins) ?? 0, c = room === 0 ? "" : this.l.stored(ins.a!.type), a = room === 0 ? "" : this.atom(ins.a!);
    let text = k !== null ? (isOwn ? "" : this.l.prefixFor(ins.a!.type)) + "PIN_NEW(" + this.l.stored(ins.a!.type) + ",new_cell," + k.index + "," + k.size + "," + this.use(ins.a!) + ")" : room > 0 ? "" : this.converted(ins, ins.a!.type, ins.dst!.type);
    if (room > 0) text = "({" + c + "*n_=(ptr)" + this.roomFor(ins) + ";*n_=" + a + ";(ptr)n_;})";
    if (room < 0) text = "room?({" + c + "*n_=(ptr)(room+" + (-1 - room) + ");*n_=" + a + ";(ptr)n_;}):" + text;
    this.plainConversion(ins, text);
  }

  private plainConversion(ins: Ins, text: string): void {
    if (this.p.types.isCopy(ins.dst!.type) && !ins.a!.zeroed) return this.define(ins.dst!, text);
    this.effect(this.name(ins.dst!) + "=" + text + ";");
    this.clearMoved(ins);
  }

  // ── calls ──

  /** For the linker */
  first: string[] = [];

  /** The kinds of isolates that have all that has been named, and what the others lack */
  private usableIn = 0;
  private lacking = "";
  private hostFns = 0;

  private names(usableIn: int, name: string): void {
    if ((this.usableIn & ~(usableIn | 1)) !== 0) this.lacking += " " + name;
    this.usableIn &= usableIn | 1;
  }

  private namesGlobal(g: Var): void {
    this.names(g.id >= 0 && g.id < this.p.usableIn.length ? this.p.usableIn[g.id] : 0, g.name);
  }

  fnName(fn: Fn): string {
    if (fn.slot !== 0 ? fn.slot < FIRST_GIVEN : fn.id < this.hostFns) this.names(fn.usableIn, fn.name);
    let name = fn.cName;
    if (name === "") {
      name = "f" + fn.id + "_";
      for (let i = 0; i < fn.name.length && i < 40; i++) {
        const c = fn.name.charCodeAt(i);
        const plain = (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
        name += plain ? fn.name[i] : "_";
      }
      fn.cName = name;
    }
    return name;
  }

  result(t: Type): string {
    return t.isUnit() ? "void" : this.isOdd(t) ? this.l.padded(t) : this.l.local(t);
  }

  /** With `swiftcall`, clang 23 stores past the end of a struct whose last word is not whole. It goes in one that has the room. */
  private isOdd(t: Type): boolean {
    return this.l.isAggregate(t) && this.l.sizeOf(t) % 8 !== 0 && (t.cls?.cpu ?? -1) < 0;
  }

  private handedOver(t: Type, text: string): string {
    return this.isOdd(t) ? "(" + this.l.padded(t) + "){" + text + "}" : text;
  }

  /** A function that throws returns 0, which is no value of such a type. */
  private neverZero(t: Type): boolean {
    return t.kind === TK.Any || t.isCell() || t.kind === TK.Ref;
  }

  /** The function copies it before it does anything else. What C does for a large argument is a second copy, which waits for the stores that have made the value. */
  /** The variables that places begin at. */
  private readonly bases = new Set<Var>();

  private isLarge(t: Type): boolean {
    return this.l.isAggregate(t) && this.l.sizeOf(t) > 16;
  }

  passed(t: Type): string {
    return this.isLarge(t) ? "__attribute__((noescape)) const " + this.l.local(t) + "*" : this.isOdd(t) ? this.l.padded(t) : this.l.local(t);
  }

  /** The last thing that the function does is to write it where it is told, which may be where an argument was. */
  private isWritten(t: Type): boolean {
    return t.kind === TK.Struct && isPlain(t) && this.isLarge(t);
  }

  private addressOf(v: Var): string {
    const text = this.pending.find(d => d.v === v)?.text ?? "";
    let isPlace = isPlain(v.type);
    for (let i = 0; i < text.length && v.def!.op !== Op.Load; i++) isPlace &&= "()vf.0123456789".includes(text[i]);
    if (!isPlain(v.type) && v.addressed) return "(const " + this.l.local(v.type) + "[]){" + this.use(v) + "}";
    return "&" + (isPlace ? this.use(v) : this.atom(v));
  }

  /** It is a variable of the caller's that nothing else can get at. A copy would have to wait for the stores that have made it. */
  private isReadInPlace(v: Var): boolean {
    if (v.defs > 1 || v.addressed || this.fn.resumable || this.dispatch !== null) return false;
    return this.isLarge(v.type) && !isPlain(v.type) && (this.p.types.isCopy(v.type) || (!v.zeroed && !this.bases.has(v)));
  }

  /** `swiftcall` splits vectors. */
  private needsPlainCall(fn: Fn): boolean {
    return fn.ret!.has(TK.Simd) || fn.params.some(v => v.type.has(TK.Simd));
  }

  /** Of what belongs to each parameter, what has to be passed. What can only have one value goes without saying if all calls name the function. */
  private saying<T>(fn: Fn, all: T[]): T[] {
    const isSpecial = fn.resumable || fn.isTable || fn.directives.includes("use threaded") || isForked(fn);
    return isSpecial || fn.isEntry || this.reach.isCalledBlindly(fn) ? all.slice() : all.filter((x, i) => !fn.params[i].type.isSingleton() && !isEmpty(fn.params[i].type));
  }

  private pointerTo(fn: Fn): string {
    const [how, cx] = this.needsPlainCall(fn) ? ["(", "Cx*"] : ["(OURS ", "Cx*STAYS"];
    let text = how + (this.isWritten(fn.ret!) ? "void(*)(" + this.result(fn.ret!) + "*," : this.result(fn.ret!) + "(*)(") + cx;
    for (const v of fn.resumable ? fn.params.slice(0, 1) : fn.params.slice()) text += "," + this.passed(v.type);
    return text + "))";
  }

  /** What `b` returns the result of, having given it the parameters of `fn` but for the last. */
  private passesTo(fn: Fn, b: Block): Fn {
    const all = b.ins.filter(ins => !this.isFiller(ins));
    const [call, end] = [all[0], all[all.length - 1]];
    const leave = end.op === Op.Jmp ? this.onlyEnd(end.to!) : end;
    const isPlain = all.length === 2 && call.op === Op.Call && call.handler === null && !isForked(call.fn!) && leave?.op === Op.Ret && leave.a === (fn.ret!.isUnit() ? null : call.dst);
    const isAlike = isPlain && call.fn!.ret === fn.ret && !call.fn!.isTable && !call.fn!.resumable && call.args.length + 1 === fn.params.length;
    if (isAlike && call.args.every((a, i) => a === fn.params[i] && a.type === call.fn!.params[i].type)) return call.fn!;
    this.p.fail("table", "Each case has to return what a function of the same type makes of the other parameters", fn.module, call.pos);
  }

  private throughTable(fn: Fn, args: string[]): string {
    const choice = fn.blocks[0].last();
    const isChoice = choice.op === Op.Switch && choice.a === fn.params[fn.params.length - 1] && fn.blocks[0].ins.every(ins => ins === choice || this.isFiller(ins));
    if (!isChoice || this.isWritten(fn.ret!) || choice.cases.some(c => c < 0 || c > 1000000)) {
      this.p.fail("table", "This has to be a switch on the last parameter, with small numbers for cases", fn.module, fn.pos);
    }
    const otherwise = this.passesTo(fn, choice.other!);
    const count = Math.max(0, ...choice.cases) + 1;
    const name = "table" + fn.id;
    if (!this.declarations.has(name)) {
      const entries = choice.cases.map((c, i) => ",[" + c + "]=(ptr)" + this.fnName(this.passesTo(fn, choice.targets[i])));
      this.declarations.set(name, "");
      this.l.data.push(new Datum(name, "const ptr " + name + "[]", "{[0 ... " + count + "]=(ptr)" + this.fnName(otherwise) + entries.join("") + "}"));
    }
    const at = "(u64)" + args[args.length - 1];
    return "(" + this.pointerTo(otherwise) + name + "[" + at + "<" + count + "?" + at + ":" + count + "])(" + ["cx", ...args.slice(0, -1)].join() + ")";
  }

  private throughSlot(slot: Slot, self: string, args: string): string {
    const live = [...slot.impls.keys()].filter(c => this.reach.liveClasses.has(c)).sort((a, b) => a.cid - b.cid);
    const plain = live.filter(c => !c.isDeclared);
    if (plain.length === 0 || plain.length === live.length) return this.among(live, slot, "vt", self, args);
    return "CID(" + self + ")<" + STAGED + "?(" + this.among(plain, slot, "vt", self, args) + "):" + this.among(live.slice(plain.length), slot, "vd", self, args);
  }

  private among(classes: ClassInfo[], slot: Slot, table: string, self: string, args: string): string {
    const firsts = classes.filter((c, i) => i === 0 || slot.impls.get(c) !== slot.impls.get(classes[i - 1]));
    if (firsts.length <= 3) {
      let text = "";
      for (let i = firsts.length - 1; i >= 0; i--) {
        const call = this.fnName(slot.impls.get(firsts[i])!) + args;
        text += i === 0 ? call : this.l.numberIn(self, firsts[i]) + ">=" + firsts[i].cid + "?" + call + ":";
      }
      return text;
    }
    const lo = classes[0].cid;
    const hasStages = classes[classes.length - 1] === this.p.staged;
    const last = hasStages ? this.l.beforeStaged : 2 * STAGED;
    const name = table + slot.id;
    if (!this.tables.has(name)) {
      this.tables.add(name);
      const entries = classes.map(c => "[" + (Math.min(c.cid, last) - lo) + "]=(ptr)" + this.fnName(slot.impls.get(c)!));
      this.l.data.push(new Datum(name, "const ptr " + name + "[]", "{" + entries.join(",") + "}"));
    }
    return "(" + this.pointerTo(slot.impls.get(classes[0])!) + name + "[(i64)" + (hasStages ? "AT_MOST(CID(" + self + ")," + last + ")" : this.l.numberIn(self, classes[0])) + "-" + lo + "])" + args;
  }

  private amongFew(targets: Fn[], self: string, args: string, pos: i32): string {
    const each = targets.map(t => "((struct Clo*)" + self + ")->code==(ptr)" + this.fnName(t) + "?" + this.fnName(t) + args + ":");
    return each.join("") + "(" + this.trap("freed too early", pos).slice(0, -1) + "," + this.fnName(targets[0]) + args + ")";
  }

  private slotNumbered(number: string, like: Fn): string {
    const isLike = "k_<" + SLOTS + "&&G.slotTypes[k_]==(" + identityOf(this.typeOfSlot(like)) + "|1)&&G.slots[k_]";
    return "(" + this.pointerTo(like) + "({u32 k_=(u32)(" + number + ");REQUIRE(" + isLike + ");G.slots[k_];}))";
  }

  private oneOfTwo(ins: Ins, isMost: boolean): void {
    const fixed = ins.args.map(a => this.origin(a)).findIndex(v => v.kind === VK.Const && v.num === v.num && !Object.is(v.num, -0)), [a, b] = ins.args.map(v => this.use(v));
    if (fixed < 0) return this.define(ins.dst!, (isMost ? "larger(" : "smaller(") + a + "," + b + ")");
    this.define(ins.dst!, "({f64 x_=" + (fixed === 0 ? b : a) + ",c_=" + (fixed === 0 ? a : b) + ";" + (!isMost ? "c_<x_?c_:x_" : this.origin(ins.args[fixed]).num !== 0 ? "c_>x_?c_:x_" : "UNLIKELY(x_!=x_)?x_:x_>c_?x_:c_") + ";})");
  }

  private call(ins: Ins): void {
    const targets = this.reach.targets(ins);
    if (targets.length === 0) return this.effect(this.trap("nothing of this type exists", ins.pos));
    const first = targets[0];
    if (first.name === "$mayFail") {
      if (this.fn.resumable) this.landing = ins.handler;
      return this.effect("if(0)" + this.toHandler(ins));
    }
    if (first.name === "$mayRest") return ins.races ? this.effect("MAY_REST();") : undefined;
    if (first.name === "$meanwhile") return ins.races ? this.effect("MEANWHILE();") : undefined;
    if ((first.name === "$max" || first.name === "$min") && first.module.isLib && ins.op === Op.Call && ins.dst !== null && ins.args.length === 2 && ins.args.every(a => a.type.kind === TK.F64)) return this.oneOfTwo(ins, first.name === "$max");
    const many = targets.length > 1 || (ins.op === Op.CallValue && this.reach.open.has(ins.ty!));
    const list = ins.args.map(a => (this.isLarge(a.type) ? this.addressOf(a) : this.handedOver(a.type, many || first.isTable ? this.atom(a) : this.use(a))));
    if (isForked(first)) return this.fork(first, list);
    const name = first.anyLike === null ? this.fnName(first) : this.slotNumbered(list.pop()!, first.anyLike);
    const isWritten = this.isWritten(first.ret!);
    const args = "(" + [...(isWritten ? ["&" + (ins.dst === null ? this.l.zero(first.ret!) : this.name(ins.dst))] : []), ...(first.usesCx ? ["cx"] : []), ...(first.makes > 0 ? [this.roomFor(ins)] : []), ...this.saying(first.anyLike ?? first, list)].join(",") + ")";
    let text = !many && first.isTable ? this.throughTable(first, list) : name + args;
    if (ins.op === Op.CallSlot) this.names(ins.slot!.usableIn, ins.slot!.name);
    if (many && ins.op === Op.CallSlot) text = this.throughSlot(ins.slot!, list[0], args);
    else if (many && targets.length <= 4 && !this.reach.open.has(ins.ty!)) text = this.amongFew(targets, list[0], args, ins.pos);
    else if (many && this.piece !== null && ins.ty === this.fn.params[0].type.cls?.fnType && weaves(this.fn)) text = "ALIKE(" + this.pointerTo(first).slice(1, -1) + "," + list[0] + "," + args + ")";
    else if (many) text = "(" + this.pointerTo(first) + "((struct Clo*)" + list[0] + ")->code)" + args;
    if (ins.op === Op.CallValue && ins.ty!.lands && !this.fn.isLanded) text = "LAND((" + text + ")," + [...list, "0", "0", "0", "0", "0"].slice(0, 6).join() + ")";
    if (!this.p.isPolicy(this.fn.module) && targets.some(t => t.usesCx && this.p.isPolicy(t.module))) text = (first.ret!.isUnit() || isWritten ? "KEEPING(" : "KEPT(") + text + ")";
    if (this.isOdd(first.ret!)) text = "(" + text + ").v";
    const dst = ins.dst;
    const mayTrap = this.unwinding !== null && !isHosted(first);
    if (mayTrap) this.mayTrap(targets);
    const byValue = (ins.throws || (mayTrap && dst !== null && dst.uses > 0)) && dst !== null && this.neverZero(dst.type);
    if (ins === this.passedOn && !isWritten) return this.effect((dst !== null && dst.uses > 0 ? this.name(dst) + "=" : "") + text + ";");
    this.effect((dst !== null && !isWritten && (dst.uses > 0 || byValue) ? this.name(dst) + "=" : "") + text + ";");
    this.clearMoved(ins);
    if (this.returnsFromJs(first)) this.out.push("if(UNLIKELY(!host_isAllAsLent(cx)))" + this.trap(CHANGED, ins.pos));
    this.leavesByValue ||= byValue && (ins.handler === null || !ins.throws);
    if (mayTrap && !ins.throws) this.out.push("if(" + this.unwinding!.mayLeave(targets) + "&&UNLIKELY(" + (byValue ? "!" + this.name(dst!) : "cx->exc") + "))goto thrown;");
    if (ins.throws) this.out.push("if(UNLIKELY(" + (byValue ? "!" + this.name(dst!) : "cx->exc") + "))" + this.toHandler(ins));
  }

  /** The call whose result `b` returns. Whether it has thrown is for the caller to find out, so it can be a jump. */
  private lastCall(b: Block): Ins | null {
    const all = b.ins.filter(ins => !this.isFiller(ins));
    if (all.length < 2 || this.fn.resumable || this.audits()) return null;
    const end = all[all.length - 1], leave = end.op === Op.Jmp ? this.onlyEnd(this.final(end.to!)) : end;
    if (leave === null || leave.op !== Op.Ret) return null;
    let at = all.length - 2, out = leave.a;
    for (; at > 0 && all[at].op === Op.Mov && all[at].dst === out && all[at].a!.type === this.fn.ret; at--) out = all[at].a;
    const call = all[at];
    if (call.handler !== null || call.op < Op.Call || call.op > Op.CallValue || (this.growsStack && !call.mayJump)) return null;
    if (call.op === Op.Call && this.returnsFromJs(call.fn!)) return null;
    if (this.unwinding !== null && isDoor(this.fn) && !(call.op === Op.Call && isHosted(call.fn!))) return null;
    return this.fn.ret!.isUnit() || (out === call.dst && call.dst!.type === this.fn.ret) ? call : null;
  }

  private toHandler(ins: Ins): string {
    if (ins.handler !== null) return this.jump(ins.handler);
    this.leaves = true;
    this.piece?.exits.set("thrown", null);
    return "goto thrown;";
  }

  private readonly shown = new Set<Var>();
  private shownIn: Fn | null = null;

  /** Nothing but arithmetic and comparisons is done with it or its copies. */
  private isOnlyOperand(v: Var): boolean {
    if (this.shownIn === this.fn) return !this.shown.has(v);
    const copies: Ins[] = [];
    this.shown.clear();
    this.shownIn = this.fn;
    for (const b of this.fn.blocks) {
      for (const ins of b.ins) {
        if (ins.op === Op.Mov && ins.dst!.kind <= VK.Local && !ins.dst!.addressed && ins.dst!.type.kind === TK.F64 && ins.name === "") copies.push(ins);
        else if (ins.op !== Op.Bin || (ins.sub > B.Div && (ins.sub < B.Lt || ins.sub > B.Ne))) this.eachUse(ins, o => void this.shown.add(o));
      }
    }
    for (let before = -1; before < this.shown.size; ) {
      before = this.shown.size;
      for (const ins of copies) if (this.shown.has(ins.dst!)) this.shown.add(ins.a!);
    }
    return !this.shown.has(v);
  }

  private primitive(ins: Ins): void {
    const l = this.l;
    this.preserves ||= ins.name === "preserve";
    if (touchesFar(ins)) return this.touchFar(ins);
    if (ins.name === "tail") return this.define(ins.dst!, "TAIL((" + l.struct(ins.ty!.cls!) + "*)" + this.use(ins.args[0]) + ")");
    if (ins.name === "letters" && ins.args[0].kind === VK.Const && !this.isAdding) return this.define(ins.dst!, "(Sl){(Str8*)" + this.use(ins.args[0]) + "+1," + ins.args[0].type.str.length + "}");
    if (ins.name === "orNaN") return this.define(ins.dst!, l.orNaN(this.atom(ins.args[0]), ins.args[0].type, ins.dst!.kind <= VK.Local && !ins.dst!.addressed && this.isOnlyOperand(ins.dst!)));
    if (ins.name === "hasValue") return this.namesGlobal(this.p.globals[ins.token]), this.define(ins.dst!, !this.p.globals[ins.token].checkedInit ? "1" : (ins.races ? "H.set" : "G.set") + this.p.globals[ins.token].id);
    if (ins.name === "evaluate") {
      this.mayTrap([]);
      return this.effect(this.fnName(this.p.order[ins.token].init!) + "(cx);if(cx->exc)goto thrown;");
    }
    if (ins.hasBits && this.audits()) this.effect("if(!" + this.atom(ins.args[0]) + ')unsafe("no bits",0);');
    if (ins.hasBits) return this.define(ins.dst!, "__builtin_" + ins.name.slice(0, 3) + "ll(" + this.use(ins.args[0]) + ")");
    if (ins.name === "keepAway") return this.effect("KEEP_AWAY(" + this.fn.endsRecord + ");");
    if (ins.name === "notTogether") return this.effect("if(UNLIKELY(P_isTogether()))" + this.trap("not while there are threads", ins.pos));
    if (ins.name === "enterStage") return this.effect("HEAD(" + this.use(ins.args[0]) + ")=" + (STAGED + ins.stage) + ";");
    if (ins.name === "frame") {
      const inner = ins.fn!;
      let text = "{Frame" + inner.id + "*n=NEW(frameKind" + inner.id + ",sizeof(Frame" + inner.id + "),1,1);n->state=1;((struct Clo*)n)->code=(ptr)" + this.fnName(inner) + ";";
      for (let i = 0; i < ins.args.length; i++) text += "n->v" + inner.params[i + 1].id + "=" + this.atom(ins.args[i]) + ";";
      this.effect(text + this.name(ins.dst!) + "=n;}");
      return this.clearMoved(ins);
    }
    if (ins.name === "show") {
      const how = this.p.sights.find(s => s.type === ins.ty)?.placeOf(ins.args[0].type) ?? -1;
      return this.effect(this.name(ins.dst!) + "=P_show(" + [l.stored(ins.args[0].type), how, ...ins.args.map(a => this.atom(a))].join() + ");");
    }
    if (ins.name === "hide" && ins.args[0].type.elem!.open === null) return;
    if (ins.name === "spotOf") return this.define(ins.dst!, this.spotOf(ins.ty!.cls!, ins.stage));
    if (ins.name === "v_has") return this.define(ins.dst!, "!(~cpu_has&" + ins.ty!.cls!.cpu + ")");
    if (ins.name === "early" && this.origin(ins.args[0]).kind !== VK.Const) this.p.fail("weave", "The unit has to be a constant", this.module, ins.pos);
    if (!suits(ins, this.p.types)) this.p.fail("weave", "This is not for a " + ins.ty!.toString(), ins.askedIn ?? this.module, ins.askedIn === null ? ins.pos : ins.askedAt);
    if (ins.name === "early") return this.define(ins.dst!, "EARLY(" + (this.use(ins.args[0]), this.origin(ins.args[0]).num) + "," + this.use(ins.args[1]) + ")");
    const parts: string[] = [];
    const [isForBraids, isForPlaits] = [ONLY_IN_BRAIDS.includes(ins.name), ONLY_IN_PLAITS.includes(ins.name)];
    const isInPlace = (isForBraids && braids(this.fn)) || ((isForPlaits || ALSO_IN_PLAITS.includes(ins.name)) && plaits(this.fn));
    if ((isForBraids || isForPlaits) && !isInPlace) this.p.fail("weave", "This is only for a function with \"use " + (isForBraids ? "braided" : "plaited") + "\"", ins.askedIn ?? this.module, ins.askedIn === null ? ins.pos : ins.askedAt);
    const needsBraids = ins.name === "braid" || ins.name === "forms" || ins.name === "shut";
    const needsPlaits = ins.name === "plait" || ins.name === "demands" || ins.name === "bar";
    const needsLoom = needsBraids || needsPlaits || ins.name === "weave" || ins.name === "traits";
    const like = needsLoom ? (this.origin(ins.args[0]).cell?.code ?? null) : null;
    if (needsLoom && (like === null || !(needsBraids ? braids(like) : needsPlaits ? plaits(like) : weaves(like) || (ins.name === "traits" && (braids(like) || plaits(like)))))) this.p.fail("weave", "This has to name a function with \"use " + (needsBraids ? "braided" : needsPlaits ? "plaited" : "woven") + "\"", ins.askedIn ?? this.module, ins.askedIn === null ? ins.pos : ins.askedAt);
    const t = like || ONLY_IN_PLAITS.includes(ins.name) || ins.name === "fraction" || OF_BADGES.includes(ins.name) ? null : ins.ty;
    if (like) parts.push(this.fnName(like) + "_loom");
    if (OF_BADGES.includes(ins.name)) parts.push(...aboutBadge(this, ins));
    if (ins.name === "lodge") mustLodgeAtHome(this, ins);
    if (ins.name === "tellOf") parts.push(l.struct(ins.args[0].type.cls!), String(l.sizeOf(ins.args[0].type.cls!.tail!.type.elem!)));
    if (ins.name.startsWith("v_")) {
      const bits = t === null ? 128 : t.kind === TK.Simd ? t.hi : t.lo;
      const lane = t?.kind === TK.Simd ? t.lo : 8;
      parts.push(this.result(ins.dst?.type ?? this.p.types.undef), bits === 128 ? "_mm" : "_mm" + bits, "__m" + bits + "i", String(lane), "i" + lane + "x" + bits / lane);
    } else if (t !== null) {
      parts.push(l.stored(t));
      const special = ins.name === "weakNew" || ins.name === "stackNew" || ins.name === "pairsNew";
      const isLetter = ins.name === "seal" || ins.name === "open";
      if (ins.name === "faceOf" || ins.name === "setFace") parts.push(t.kind === TK.Fn ? "16" : "8");
      else parts.push(String((special ? l.specialKind(ins.name.slice(0, -3), t, ins.dst!.type.elem!) : ins.name.startsWith("fixed") ? l.fixedKind(t) : l.bufferKind(t, isLetter)).index));
      this.seals ||= isLetter;
      if (isLetter || ins.name === "moveHere") parts.push(l.carrier(t, isLetter));
      else parts.push(this.p.types.needsDrop(t) ? l.dropper(t) : "NO_DROP");
      const isQuiet = ins.name === "fixedCopy" && this.isWatched(ins.args[0], this.fn.races);
      parts.push(this.p.types.holdsAddress(t) && !isQuiet ? "1" : "0");
    }
    for (const a of ins.args) parts.push(this.atom(a));
    if (ins.name.endsWith("Spot")) this.p.resolveClass(ins.args[1].type.cls!);
    if (ins.name.endsWith("Spot")) parts[1] = l.member(ins.args[1].type.cls!.fields[0], parts[1]);
    if (ins.name.startsWith("fixed") && t !== null) parts[0] = l.inFixed(t);
    const variable = ins.name.startsWith("vec") ? this.variableAt(ins.args[0]) : null;
    const isFirst = variable !== null && ins.name === "vecReserve" && this.origin(ins.args[1]).kind === VK.Const && this.isStillEmpty(variable);
    if (variable !== null) parts[4] = (isFirst ? "((u32*)" : "((u16*)") + parts[4] + ")";
    for (let i = 0; i < ins.args.length; i++) if ((ins.guarded & (1 << i)) !== 0) this.mustOwn(this.atom(ins.args[i]), ins.args[i].type, ins, 1 << i);
    const lists = !this.audits() || !ins.name.startsWith("vec") ? [] : ins.args.filter(a => a.type === ins.args[0].type);
    const sound = lists.map(a => "audit_vec(" + this.name(a) + ",sizeof(" + parts[0] + ")," + parts[1] + "," + this.where(ins.pos) + ");").join("");
    if (this.missing === 0) this.out.push(sound);
    const better = ["v_xor3", "v_choose", "v_rotl32s", "v_rotl64s", "v_loadPart"].includes(ins.name) ? Cpu.Avx3 : ins.name === "v_mulWide" || ins.name.startsWith("v_times") ? Cpu.Avx2 : 0;
    const name = (this.fn.cpu & better) !== 0 ? "x" + ins.name.slice(1) : this.asLiteral(ins);
    if (name === "typedNew" && this.onStack.has(ins.dst!)) return this.effect("INSIST(" + parts[4] + "==" + this.onStack.get(ins.dst!)! + ");" + this.name(ins.dst!) + "=(Sl){(ptr)HIDDEN((u64)memset(r" + ins.dst!.id + ",0,sizeof r" + ins.dst!.id + "))," + this.onStack.get(ins.dst!)! + "};");
    const size = name === "typedNew" || name === "typedLarger" ? this.origin(ins.args[name === "typedNew" ? 0 : 1]) : null, site = name === "typedNew" ? this.whereItLasts(ins) : ins;
    if (size?.kind === VK.Const && site !== null && this.hasRoomFor(site, size.num)) {
      const careful = name !== "typedNew" && ins.races && !l.isRaw(t!) ? "R_" : "";
      if (careful !== "") parts[0] = "/*move_" + l.atOnce.rowsFor(t!) + "*/" + l.atOnce.rowsFor(t!);
      const there = (at: string): string => (name === "typedNew" ? "(Sl){memset(" + at + ",0," + size.num + "*sizeof(" + parts[0] + "))," + size.num + "}" : careful + "LARGER_AT(" + at + "," + parts.join(",") + ")");
      this.mayTrap([]);
      return this.effect(this.name(ins.dst!) + "=" + this.roomOr(site, there, (careful || "P_") + name + "(" + parts.join(",") + ")") + ";");
    }
    if (name === "typedNear" && this.origin(ins.args[0]).kind === VK.Const && this.hasRoomFor(ins, this.origin(ins.args[0]).num)) {
      const bytes = this.origin(ins.args[0]).num, there = (at: string): string => "(Sl){memset(" + at + ",0," + bytes + ")," + bytes + "/sizeof(" + parts[0] + ")}";
      return this.effect(this.name(ins.dst!) + "=" + this.roomOr(ins, there, "(Sl){0,0}") + ";");
    }
    const list = name === "vecFirst" ? this.variableAt(ins.args[0])! : null;
    if (name === "vecBegun") parts.push(String(this.missing));
    if (list !== null && this.onStack.has(list)) {
      const otherwise = this.ifGiven.has(list) ? "else P_vecFirst(" + parts.join(",") + ");" : "";
      if (otherwise !== "") this.mayTrap([]);
      return this.effect((otherwise === "" ? "" : "if(room)") + this.name(list) + "=(Vec){r" + list.id + ",0," + this.missing + "};" + otherwise);
    }
    for (const a of ins.races || l.shared?.apart.has(ins) === true ? lists : []) this.auditWhose(this.name(a), !ins.races, ins.pos), this.auditWhose("V(" + this.name(a) + ")->p", !ins.races, ins.pos);
    for (const a of ins.races || l.shared?.apart.has(ins) === true ? ins.args : []) if (name === "typedCopy" && a.type.kind === TK.Slice) this.auditWhose(this.atom(a) + ".len?" + this.atom(a) + ".p:0", !ins.races, ins.pos);
    const headers = ins.args.filter(a => ins.races && a.type.kind === TK.Ref && a.type.elem!.kind === TK.Array && a.type !== t && this.variableAt(a) === null);
    for (const [i, a] of ins.args.entries()) if (headers.includes(a)) parts[parts.length - ins.args.length + i] = "((u16*)&h" + headers.indexOf(a) + "_)";
    const isCareful = ins.races && CAREFUL.includes(name) && !l.isRaw(t!);
    if (isCareful) parts[0] = "/*move_" + l.atOnce.rowsFor(t!) + "*/" + l.atOnce.rowsFor(t!);
    let text = name.startsWith("SYS(") ? name.slice(3).replace("!", "").split("@").reduce((all, piece, i) => all + piece + (parts.at(i) ?? ""), "CALL") : (isCareful ? "R_" : "P_") + (ins.isWithin && !this.audits() ? "typedPart" : name) + "(" + parts.join(",") + ")";
    for (const [i, a] of headers.entries()) {
      if (headers.indexOf(a) < i) continue;
      const isNew = ins.cases[ins.args.indexOf(a)] === 2;
      text = (!isNew ? "HEADER(" : ins.dst === null ? "NEW_HEADER(" : "NEW_HEADER_AND(") + "h" + i + "_," + this.name(a) + "," + text + ")";
    }
    if (braids(this.fn)) text = asInBraids(this, ins, text, parts);
    if (plaits(this.fn)) text = asInPlaits(this, ins, text);
    if (ins.isRecorded && !ins.alone) text = "RECORDED(" + this.exchanged(ins, parts) + "," + text.slice(5);
    if (name.endsWith("!")) text = "UNTIL_OWNED(" + text + ")";
    if (this.unwinding?.isRisky("P_" + name) === true) this.mayTrap([]);
    if (ins.dst !== null && this.isPure(ins) && headers.length === 0) return this.define(ins.dst, text);
    this.effect((ins.dst !== null ? this.name(ins.dst) + "=" : "") + text + ";" + (this.missing === 0 ? sound : ""));
    this.clearMoved(ins);
  }

  private goesFar = false;

  private touchFar(ins: Ins): void {
    if (!this.fn.isLanded || this.threading !== null) this.p.fail("type", "This cannot touch far memory", this.module, ins.pos);
    this.goesFar = true;
    const there = "*(far_" + this.l.stored(ins.ty!) + "*)(far+(u32)" + this.atom(ins.args[0]) + (ins.args[1].num === 0 ? ")" : "+" + ins.args[1].num + ")");
    this.effect(ins.dst === null ? there + "=" + this.use(ins.args[2]) + ";" : this.name(ins.dst) + "=" + there + ";");
  }

  /** What the kernel is given, and what it fills. */
  private exchanged(call: Ins, args: string[]): string {
    const before = call.name.split("@"), numbers = [String(parseInt(call.name.slice(4)))], all: string[] = [];
    for (let i = 0; i < args.length; i++) {
      const elem = call.args[i].type.elem, isCounted = before[i].endsWith("UINT8ARRAY(") || call.name.includes("(Sl[])");
      const length = before[i].endsWith("STRUCT(") ? String(parseInt(before[i + 1].slice(1))) : args[i] + ".len";
      const size = length + "*" + (elem === null ? 0 : this.l.sizeOf(elem)), how = call.cases[i] === 0 ? "GIVEN" : isCounted ? "COUNTED" : "FILLED";
      if (elem !== null) all.push("{" + args[i] + ".p," + size + "," + how + "}");
      if (elem === null) numbers.push("(u64)" + args[i]);
    }
    return "((struct Buffer[]){{(u64[]){" + numbers.join() + "}," + numbers.length * 8 + ",GIVEN}," + all.map(b => b + ",").join("") + "{0,0,LAST}})," + (onlyLooks(call) ? 1 : 0);
  }

  /** The variable of the C function of which this is the address. */
  private variableAt(address: Var): Var | null {
    const o = this.origin(address);
    const place = o.defs === 1 && (o.def?.op === Op.Borrow || o.def?.op === Op.Addr) ? o.def.place! : null;
    return place !== null && place.isInVariable(place.projs.length) && place.base.kind !== VK.Global && !this.inFrame(place.base) ? place.base : null;
  }

  private isStillEmpty(list: Var): boolean {
    const names = (ins: Ins): boolean => ins.dst === list || ins.place?.base === list || ins.args.some(a => this.variableAt(a) === list);
    const changes = (ins: Ins): boolean => names(ins) && (ins.dst === list || !(this.isPure(ins) || ins.op === Op.Borrow));
    return !this.here!.cold && this.barriers.isReachedFrom(ins => ins.op === Op.Zero && ins.dst === list, this.here!, this.at, changes);
  }

  /** How many elements the literal that is being written still gets. */
  private missing = 0;

  /** An array is made, gets room for so many elements at `all[at]`, and then gets these, and nothing else happens. Or else 0. */
  private sizeOfLiteral(all: Ins[], at: int): int {
    const found = this.firstElements(all, at);
    return found > 0 && found === this.origin(all[at].args[1]).num ? found : 0;
  }

  /** How many of them it gets before something else happens, or -1 if it does not begin so. */
  private firstElements(all: Ins[], at: int): int {
    const ins = all[at], list = ins.name === "vecReserve" ? this.variableAt(ins.args[0]) : null;
    if (list === null || list.type.kind !== TK.Array || this.origin(ins.args[1]).kind !== VK.Const) return -1;
    const isAside = (other: Ins): boolean => this.isFiller(other) || (this.isPure(other) && !allocates(other) && other.dst !== list);
    let before = at - 1;
    while (before >= 0 && isAside(all[before])) before--;
    const count = this.origin(ins.args[1]).num;
    if (before < 0 || all[before].op !== Op.Zero || all[before].dst !== list || count < 1) return -1;
    let found = 0;
    for (let i = at + 1; i < all.length && found < count; i++) {
      if ((all[i].op === Op.Mov && all[i].dst !== list) || isAside(all[i])) continue;
      if (all[i].name !== "vecPush" || this.variableAt(all[i].args[0]) !== list) break;
      found++;
    }
    return found === count || count <= 8 ? found : -1;
  }

  private asLiteral(ins: Ins): string {
    if (ins.name === "vecPush" && this.missing > 0) return this.missing--, "vecNext";
    const list = ins.races && ins.name === "vecReserve" && this.l.atOnce.isTouchy(ins.ty!) ? this.variableAt(ins.args[0]) : null;
    const count = list !== null && !this.onStack.has(list) ? -1 : this.firstElements(this.here!.ins, this.at);
    if (count >= 0) this.missing = count;
    return count < 0 ? ins.name : count === this.origin(ins.args[1]).num ? "vecFirst" : "vecBegun";
  }

  /** Literals that keep their size and their references, and that only this function looks into. Their elements are on the stack. */
  private readonly onStack = new Map<Var, int>();
  /** These only if the caller has given room for what they become. */
  private readonly ifGiven = new Set<Var>();

  private findOnStack(blocks: Block[]): void {
    const all = blocks.flatMap(b => b.ins.filter(ins => !this.isFiller(ins))), ts = this.p.types;
    for (const b of blocks) {
      for (const [at, reserve] of b.ins.entries()) {
        const count = this.sizeOfLiteral(b.ins, at), list = count === 0 ? null : this.variableAt(reserve.args[0]), elem = list?.type.elem;
        if (list === null || list.zeroed || !ts.isCopy(elem!) || ts.holdsSecret(elem!) || count * this.l.sizeOf(elem!) > 256 || this.onStack.size === 8) continue;
        const views = new Set<Var>([list]), fills = [reserve, ...b.ins.slice(at + 1).filter(ins => ins.name === "vecPush").slice(0, count)];
        let stays = true;
        for (const v of views) {
          for (const ins of all) {
            const isWhole = ins.place?.base === v && ins.place!.projs.length === 0;
            if ((isWhole && ins.op === Op.Borrow) || (ins.a === v && ins.op === Op.Mov && v !== list) || (ins.name === "elementsOf" && ins.args[0] === v)) views.add(ins.dst!);
            else if (ins.place?.base === v) stays &&= ins.op === Op.Len || (!isWhole && (ins.op === Op.Load ? !ins.place!.isWeak() : ins.op === Op.Store && !ts.holdsAddress(elem!)));
            else if (ins.a === v || ins.b === v || ins.args.includes(v)) stays &&= v === list ? ins.op === Op.Drop || (ins.op === Op.Conv && this.hasRoomFor(ins, count)) : fills.includes(ins) || (ins.name === "typedCopy" && ins.args[0] !== v);
          }
          stays &&= all.filter(ins => ins.dst === v).length === 1 && (v === list || !v.addressed);
        }
        const isIfGiven = stays && all.some(ins => ins.a === list && (this.rooms.get(ins) ?? 0) < 0);
        if (!stays || (isIfGiven && reserve.races && this.l.atOnce.isTouchy(elem!))) continue;
        this.onStack.set(list, count);
        if (isIfGiven) this.ifGiven.add(list);
      }
    }
  }

  // ── the write barrier ──

  private readonly barriers: Barriers;

  origin(v: Var): Var {
    let at = v;
    while (at.defs === 1 && at.def !== null && (at.def.op === Op.Mov || at.def.op === Op.Conv) && !at.def.wraps && !allocates(at.def) && !this.inFrame(at)) at = at.def.a!;
    return at;
  }

  private mayRefer(v: Var): boolean {
    const o = this.origin(v);
    return o.kind !== VK.Const && this.p.types.holdsAddress(o.type) && !(o === v && o.defs === 1 && !o.addressed && o.def?.op === Op.Zero);
  }

  /** The collector looks there the next time anyway: in a `Stack`, in an object that the native stack has had ever since it was made, in what is young. */
  private isWatched(base: Var, isRaced: boolean): boolean {
    let o = this.origin(base);
    if (isRaced) return this.isUntold(o.defs === 1 && o.def?.name === "tail" ? this.origin(o.def.args[0]) : o);
    if (o.type.name === "Stack" || o.type.name === "Window" || leadsToTold(this, base)) return true;
    if (o.defs === 1 && (o.def?.name === "fixedNew" || (base.type.kind === TK.Ref && o.type.kind === TK.Box && o.def?.op === Op.Conv))) return !o.addressed && this.barriers.isJustAfter(o.def, this.here!, this.at);
    if (o.defs === 1 && o.def?.name === "tail") o = this.origin(o.def.args[0]);
    return o.defs === 1 && !this.inFrame(o) && (o.def?.op === Op.New || (this.fn.isCtor && !this.fn.isInit && o === this.fn.params[0]));
  }

  private isBeingMade(base: Var): boolean {
    const o = this.origin(base);
    return o.defs === 1 && (o.def?.op === Op.New ? this.barriers.isJustAfter(o.def, this.here!, this.at) : this.fn.isCtor && !this.fn.isInit && o === this.fn.params[0]);
  }

  /** It has just been made, and no other thread can have heard of it. */
  private isUntold(o: Var): boolean {
    const made = o.def, isNew = made?.op === Op.New || made?.name === "fixedNew" || (o.type.kind === TK.Box && made?.op === Op.Conv);
    const tells = (ins: Ins): boolean => ins.name === "vecPut" || (ins.place !== null && ins.a !== null && this.isRaced(ins) && this.mayRefer(ins.a!) && this.origin(ins.place!.base) !== o);
    return o.defs === 1 && isNew && !o.addressed && !this.inFrame(o) && this.barriers.isReachedFrom(ins => ins === made, this.here!, this.at, ins => this.barriers.letsIn(ins) || tells(ins));
  }

  isField(place: Place): boolean {
    return place.deref && place.base.kind !== VK.Global && place.projs.at(0)?.field?.owner.isValue === false && place.projs.every(s => s.kind === PK.Field);
  }

  /** For the address that is stored, or for the one that is lost. */
  private needsBarrier(ins: Ins): boolean {
    const place = ins.place!;
    const isLocal = !place.deref && place.base.kind !== VK.Global && !this.inFrame(place.base) && place.projs.every(s => s.kind === PK.Field || s.from.room > 0);
    if (((isLocal || place.isInVariable(place.projs.length)) && !this.isRaced(ins)) || !this.p.types.holdsAddress(place.type) || (ins.init && ins.op === Op.Store && !this.mayRefer(ins.a!))) return false;
    const isInside = place.deref && place.projs.every(s => s.kind === PK.Field || s.from.kind === TK.Fixed);
    return !(isInside && this.isWatched(place.base, this.fn.races));
  }

  private setFirst = new Map<Fn, Gc<Set<Field>>>();

  /** The fields that a constructor begins with. An addition sees other bodies than have been written. A guest survives a trap. */
  private setBy(ctor: Fn): Gc<Set<Field>> {
    const known = this.setFirst.get(ctor);
    if (known !== undefined) return known;
    const fields: Gc<Set<Field>> = new Set<Field>(), caller = this.fn, self = ctor.params[0];
    this.setFirst.set(ctor, fields);
    if (this.isAdding || this.unwinding !== null || ctor === caller || ctor.isInit) return fields;
    if (ctor.blocks[0].isLoop || this.reach.replaceable.includes(ctor)) return fields;
    countDefinitions(ctor);
    this.fn = ctor;
    if (self.defs === 1 && !self.addressed) this.setAtOnce(self, ctor.blocks[0], 0, fields, new Set<number>());
    this.fn = caller;
    return fields;
  }

  /** The fields of a new object, and the places in its tail, that are set before anything can look at them. */
  private setAtOnce(object: Var, b: Block, first: int, fields: Set<Field>, places: Set<number>): void {
    const isTail = (o: Var): boolean => o.defs === 1 && o.def?.name === "tail" && this.origin(o.def.args[0]) === object;
    const isPart = (v: Var): boolean => this.origin(v) === object || isTail(this.origin(v));
    for (let i = first; i < b.ins.length; i++) {
      const ins = b.ins[i];
      const place = ins.place;
      const isHere = place !== null && isPart(place.base);
      if (this.isFiller(ins) || ins.op === Op.Touch) continue;
      const builds = ins.op === Op.Call && ins.fn!.isCtor && this.origin(ins.args[0]) === object && !ins.args.slice(1).some(isPart);
      if (builds) for (const f of this.setBy(ins.fn!)) fields.add(f);
      if (ins.throws || allocates(ins) || (ins.op >= Op.New && !this.pure.has(ins.name) && ins.op !== Op.Assume)) return;
      if (ins.name !== "tail" && ins.args.some(isPart)) return;
      if (ins.op !== Op.Store && ins.op !== Op.MoveIn) {
        const isAlias = ins.a !== null && isPart(ins.a) && (ins.dst === null || ins.dst.defs > 1 || ins.dst.addressed || this.inFrame(ins.dst));
        if (isHere || isAlias || ins.op === Op.Drop) return;
        continue;
      }
      if (ins.op === Op.MoveIn && !ins.init && this.p.types.needsDrop(place!.type)) return;
      if (isHere ? !place!.deref || place!.projs.length !== 1 : isPart(ins.a!)) return;
      if (!isHere) continue;
      const step = place!.projs[0];
      if (step.kind === PK.Field) fields.add(step.field!);
      else if (step.index !== null && this.origin(step.index).kind === VK.Const) places.add(this.origin(step.index).num);
    }
  }

  /** A global that has the same addresses in it from when it is set. */
  stays(v: Var): boolean {
    const types = this.p.types;
    return v.kind === VK.Global && v.own && !v.isPerThread && v.room === 0 && types.holdsAddress(v.type) && (types.isCopy(v.type) || v.type.kind === TK.Typed);
  }

  /** See `Confined`. */
  rooms: Gc<Map<Ins, int>> = new Map<Ins, int>();
  counts: Gc<Map<Ins, int>> = new Map<Ins, int>();

  /** `ins` makes an array of `count` elements lasting, and there is room for it. */
  private hasRoomFor(ins: Ins, count: number): boolean {
    return this.rooms.has(ins) && this.counts.get(ins) === count;
  }

  /** The conversion that follows at once. */
  private whereItLasts(made: Ins): Ins | null {
    let v = made.dst;
    for (const next of this.here!.ins[this.at] === made ? this.here!.ins.slice(this.at + 1) : []) {
      if (this.isFiller(next)) continue;
      if (next.a !== v || next.op !== Op.Mov) return next.a === v && next.op === Op.Conv ? next : null;
      v = next.dst;
    }
    return null;
  }

  private roomOr(ins: Ins, use: (at: string) => string, otherwise: string): string {
    const room = this.rooms.get(ins)!;
    return room > 0 ? use(this.roomFor(ins)) : "room?" + use("room+" + (-1 - room)) + ":" + otherwise;
  }
  private readonly inThisFrame: int[] = [];

  private roomFor(ins: Ins): string {
    const room = this.rooms.get(ins) ?? 0;
    if (room <= 0) return room === 0 ? "0" : "room?room+" + (-1 - room) + ":0";
    const name = "n" + this.inThisFrame.push(room);
    return this.audits() ? "audit_again(" + name + ",&t" + name + "," + room + ")" : name;
  }

  /** A cell has in it what has been there before. */
  private allocation(ins: Ins): void {
    const l = this.l;
    const c = ins.dst!.type.cls!;
    const k = l.cellKind(c);
    if (c.isClosure) this.fnName(c.code!);
    else this.names(c.usableIn, "class " + c.id);
    const dst = ins.dst!;
    const tail = c.tail;
    const fields = new Set<Field>();
    const places = new Set<number>();
    if (dst.defs === 1 && !dst.addressed) this.setAtOnce(dst, this.here!, this.at + 1, fields, places);
    const unset = l.shapeOf(c).order.filter(f => !fields.has(f));
    const isTouchy = ins.races && c.fields.some(f => l.atOnce.isTouchy(f.type)), isRare = this.here!.cold && !isTouchy;
    const clears = isRare || (unset.length > 4 && !isTouchy);
    const self = "((" + l.struct(c) + "*)" + this.name(dst) + ")";
    if (c.isDeclared) {
      this.effect(this.name(dst) + "=NEW_DECLARED(" + k.index + "," + k.size + "," + l.headerOf(c) + "," + (clears ? 1 : 0) + ");");
    } else if (tail === null) {
      const what = k.index + "," + k.size + "," + (c.isStage ? STAGED + ins.stage : numberOf(c));
      const made = isRare ? "any_cell(cx," + what + ")" : "NEW(" + what + "," + (clears ? 1 : 0) + ")", room = this.rooms.get(ins) ?? 0;
      const placed = (at: string): string => "({ptr n_=" + (clears || isTouchy ? "memset(" + at + ",0," + k.size + ")" : at) + ";HEAD(n_)=" + c.cid + ";n_;})";
      this.effect(this.name(dst) + "=" + (room === 0 ? made : room > 0 ? placed(this.roomFor(ins)) : "room?" + placed("room+" + (-1 - room)) + ":" + made) + ";");
    } else {
      const sizes = "sizeof(" + l.struct(c) + ")," + l.sizeOf(tail.type.elem!) + "," + this.atom(ins.a!);
      const count = this.origin(ins.a!);
      this.mayTrap([]);
      if (c.tailLeast > 0) this.out.push("REQUIRE(" + this.atom(ins.a!) + ">=" + c.tailLeast + ");");
      const isCounted = count.kind === VK.Const && count.num <= 32 && (places.size > 0 || c.tailIsZero);
      this.effect(this.name(dst) + "=NEW_TAIL(" + k.index + "," + sizes + "," + numberOf(c) + "," + (clears ? 1 : 0) + "," + (c.tailIsZero && !isCounted ? 1 : 0) + "," + (this.p.types.holdsAddress(tail.type.elem!) ? 1 : 0) + "," + (isRare ? 1 : 0) + ");");
      const all = "((" + l.stored(tail.type.elem!) + "*)(" + self + "+1))[";
      for (let i = 0; isCounted && i < count.num; i++) if (!places.has(i)) this.out.push(all + i + "]=" + l.zero(tail.type.elem!) + ";");
    }
    if (!clears) for (const f of unset) if (!l.isHeader(c, f)) this.out.push(ins.races ? l.atOnce.clear(l.member(f, this.name(dst)), f.type) : l.member(f, this.name(dst)) + "=" + l.zero(f.type) + ";");
    if (!clears && l.faceAt(c) > 0) this.out.push(self + "->face=0;");
    if (c.isStage) this.out.push("FINAL(" + this.name(dst) + ")=" + ins.final + ";");
    if (c.isClosure) this.out.push("((struct Clo*)" + this.name(dst) + ")->code=(ptr)" + this.fnName(c.code!) + ";((struct Clo*)" + this.name(dst) + ")->origin=" + this.originOf(c) + ";");
  }

  // ── control flow ──

  private isFiller(ins: Ins): boolean {
    return ins.op === Op.Nop || ins.op === Op.FactDef || ins.op === Op.FactUse;
  }

  /** The instruction that ends `b`, if nothing else in it does anything. */
  private onlyEnd(b: Block): Ins | null {
    for (let i = 0; i < b.ins.length - 1; i++) if (!this.isFiller(b.ins[i])) return null;
    return b.last();
  }

  private final(b: Block): Block {
    let at = b;
    for (let i = 0; i < 8 && !at.isLoop; i++) {
      const end = this.onlyEnd(at);
      if (end === null || end.op !== Op.Jmp) break;
      at = end.to!;
    }
    return at;
  }

  private trapIn(b: Block): Ins | null {
    const end = this.onlyEnd(b);
    return end !== null && end.op === Op.Trap ? end : null;
  }

  private stop(trap: Ins): string {
    if (trap.impossible) return this.audits() ? 'unsafe("impossible",' + this.where(trap.pos) + ");" : "__builtin_unreachable();";
    this.module = trap.module ?? this.fn.module;
    this.doubted = trap.doubted;
    this.now = trap;
    return this.trap(trap.name, trap.pos);
  }

  private jump(to: Block): string {
    const trap = this.trapIn(to);
    if (trap !== null) return this.stop(trap);
    if (to === this.dispatch && this.loops.includes(to)) return "ONWARD";
    if (this.loops.length > 0 && this.loops[this.loops.length - 1] === to) return "continue;";
    if (this.loops.includes(to)) {
      to.continued = true;
      if (this.isElsewhere(to)) this.piece!.exits.set("C" + to.order, null);
      return "goto C" + to.order + ";";
    }
    to.labeled = true;
    if (this.isElsewhere(to)) this.piece!.exits.set("L" + to.order, to);
    return "goto L" + to.order + ";";
  }

  private isElsewhere(to: Block): boolean {
    return this.piece !== null && this.threading!.pieces[this.threading!.of(to)] !== this.piece;
  }

  private fallsInto(to: Block): boolean {
    if (to !== this.next) return false;
    return this.loops.length === 0 || to.order < this.loops[this.loops.length - 1].loopEnd;
  }

  private readonly choices = new Map<Ins, Choice>();
  private readonly chosen: Deferred[] = [];
  private isChoosing = false;

  private withoutChoices(blocks: Block[]): Block[] {
    const gone = new Set<Block>();
    this.choices.clear();
    for (const b of this.dispatch !== null || this.audits() || this.fn.resumable ? [] : blocks) {
      const choice = choiceAt(b.last(), ins => ins.op === Op.Nop || this.isFiller(ins), v => this.isPutOff(v));
      if (choice === null) continue;
      for (const way of choice.ways) gone.add(way);
      this.choices.set(b.last(), choice);
    }
    return blocks.filter(b => !gone.has(b));
  }

  private choose(ins: Ins, choice: Choice): void {
    const test = this.use(ins.a!);
    this.flush();
    this.isChoosing = true;
    const resultsOf = (way: Block): Deferred[] => {
      for (const each of choice.ways.includes(way) ? way.ins.slice(0, -1) : []) this.instruction(each);
      return this.chosen.splice(0);
    };
    const yes = resultsOf(ins.to!), no = resultsOf(ins.other!);
    this.isChoosing = false;
    const lines: string[] = [];
    while (yes.length + no.length > 0) {
      const v = yes.length > 0 && (yes[0].v === no.at(0)?.v || !no.some(d => d.v === yes[0].v)) ? yes[0].v : no[0].v;
      const next = (way: Deferred[]): string => (way.at(0)?.v === v ? way.shift()!.text : v.defs === 1 ? "0" : this.name(v));
      lines.push(this.name(v) + "=@?" + next(yes) + ":" + next(no) + ";");
    }
    this.out.push(lines.length === 1 ? lines[0].split("@").join(test) : "{bool c_=" + test + ";" + lines.join("").split("@").join("c_") + "}");
    if (!this.fallsInto(choice.join)) this.out.push(this.jump(choice.join));
  }

  private branch(ins: Ins): void {
    if (this.choices.has(ins)) return this.choose(ins, this.choices.get(ins)!);
    const test = ins.a!.defs === 1 ? ins.a!.def : null;
    const isQuick = test !== null && test.op === Op.Is && test.a!.type.isBoxed() && test.ty === this.p.types.i32;
    const yes = ins.to!;
    const no = ins.other!;
    const rare = (b: Block): boolean => b.cold || this.trapIn(b) !== null || (plaits(this.fn) && b.ins.some(it => it.name === "rarely" || it.name === "giveUp"));
    const text = this.use(ins.a!);
    const c = isQuick && !this.p.isHost ? "LIKELY(" + text + ")" : plaits(this.fn) && rare(no) ? mostlyCell(text) : text;
    const holds: number = !isQuick ? ins.chance : this.p.isHost ? 0.85 : -1;
    this.flush();
    const often = (test: string, chance: number): string => (holds < 0 ? "if(" + test + ")" : "if(OFTEN(" + test + "," + Math.min(Math.max(chance, 0.004), 0.996).toFixed(3) + "))");
    if (this.fallsInto(yes)) {
      this.out.push((rare(no) ? "if(UNLIKELY(!" + c + "))" : rare(yes) ? "if(!UNLIKELY(" + c + "))" : often("!" + c, 1 - holds)) + this.jump(no));
      return;
    }
    this.out.push((rare(yes) ? "if(UNLIKELY(" + c + "))" : plaits(this.fn) && rare(no) ? "if(LIKELY(" + c + "))" : often(c, holds)) + this.jump(yes));
    if (!this.fallsInto(no)) this.out.push(this.jump(no));
  }

  /** The loop of an interpreter, and the `switch` that it starts with. */
  private dispatch: Block | null = null;
  private decoder: Ins | null = null;
  private dispatchStart = 0;
  private threading: Threading | null = null;
  /** The case that is being written. */
  private piece: Piece | null = null;
  private decoding = "";
  private selector = "";

  private findDispatch(blocks: Block[]): void {
    this.dispatch = null;
    this.decoder = null;
    this.threading = null;
    this.piece = null;
    if (!this.fn.directives.includes("use threaded")) return;
    for (let i = 0; i < blocks.length; i++) {
      const end = blocks[i].last();
      if (end.op !== Op.Switch || end.a!.type.lo < 0) continue;
      const by = this.origin(end.a!);
      const how = by.defs === 1 && by.def?.op === Op.Prim ? by.def.name : "";
      if (end.a!.type.hi > (how === "select" ? 511 : how === "selectAmong" ? 2047 : 255)) continue;
      let head = i;
      while (!blocks[head].isLoop && blocks[head].refs === 1) head--;
      if (!blocks[head].isLoop) continue;
      const goesOnOrTraps = (b: Block, k: int): boolean => [b.last().to, b.last().other].every(to => to === null || to === blocks[head + k + 1] || this.trapIn(to) !== null);
      const threading = new Threading(blocks.slice(), blocks[head], end, plaits(this.fn));
      threading.cut();
      if (!threading.possible || !this.fn.usesCx || this.fn.resumable || this.l.isAggregate(this.fn.ret!)) return;
      if (!blocks.slice(head, i).every(goesOnOrTraps) || blocks.slice(head, i + 1).some(b => b.ins.some(ins => ins.throws))) return;
      this.dispatch = blocks[head];
      this.decoder = end;
      this.threading = threading;
      return;
    }
  }

  private decoderOrder(blocks: Block[]): int {
    return blocks.find(b => b.last() === this.decoder)!.order;
  }

  /** Each case ends with a copy of the start of the loop. */
  private threaded(ins: Ins): void {
    const labels: string[] = [];
    for (let i = 0; i <= ins.a!.type.hi; i++) {
      const at = ins.cases.indexOf(i);
      const to = at < 0 ? ins.other! : ins.targets[at];
      to.labeled = true;
      labels.push("&&L" + to.order);
    }
    this.selector = this.use(ins.a!);
    this.flush();
    this.decoding = this.out.splice(this.dispatchStart).join("");
    const next = "{" + this.decoding + "goto *cases[" + this.selector + "];}";
    this.out.push("static const void*const cases[]={" + labels.join(",") + "};\n#undef ONWARD\n#define ONWARD " + next + "\nONWARD");
  }

  declare(vars: Var[], start: (v: Var) => string): string {
    const byType = new Map<string, string>();
    for (const v of vars) {
      const c = v.addressed ? this.l.stored(v.type) : v.isWide && v.type.kind === TK.Int ? "i64" : this.l.local(v.type);
      const before = byType.get(c);
      byType.set(c, (before === undefined ? "" : before + ",") + "v" + v.id + start(v));
    }
    let text = this.needsOver ? "i64 over_i64;u64 over_u64;" : "";
    for (const [list, count] of this.onStack) if (count > 0) text += this.l.stored(list.type.elem!) + " r" + list.id + "[" + count + "] __attribute__((aligned(16)))" + (this.l.hasTurns(list.type.elem!) ? "={0};" : ";");
    text += this.bindings.splice(0).join("");
    for (const [i, size] of this.inThisFrame.entries()) {
      text += this.audits() ? "ROOMS(n" + (i + 1) + "," + size + ")" : "char n" + (i + 1) + "[" + size + "] __attribute__((aligned(16)));";
    }
    for (const [c, names] of byType) text += c + " " + names + ";";
    return text;
  }

  initial(v: Var): string {
    if (v.kind === VK.Param && !this.saying(this.fn, this.fn.params).includes(v)) return "={0}";
    return v.kind === VK.Param ? (this.isLarge(v.type) ? "=*p" + v.id : "=p" + v.id + (this.isOdd(v.type) ? ".v" : "")) : v.zeroed || (v.addressed && this.l.hasTurns(v.type)) ? "=" + (this.l.isAggregate(v.type) ? "{0}" : "0") : "";
  }

  private withTailCalls(t: Threading, starts: int[], ends: int[]): string {
    const handlers = new Handlers(this, this.fn, t);
    handlers.divide(this.out, starts, ends, this.loopClosedAt);
    if (plaits(this.fn)) return new Plaits(handlers).write(this.decoding).replaceAll("\n\n", "\n");
    const stencils = braids(this.fn) ? new Braids(handlers) : weaves(this.fn) ? new Stencils(handlers) : null;
    if (stencils instanceof Braids) stencils.check();
    const plain = handlers.write(this.decoding, this.selector, stencils?.fields ?? "", stencils?.ahead(this.decoding, this.selector) ?? "");
    const all = [plain, stencils?.write(this.decoding, this.selector) ?? "", handlers.end];
    return all.join("\n").replaceAll("\n\n", "\n");
  }

  private loopClosedAt = 0;

  private end(ins: Ins): void {
    switch (ins.op) {
      case Op.Jmp:
        this.flush();
        if (!this.fallsInto(ins.to!)) this.out.push(this.jump(ins.to!));
        return;
      case Op.Br:
        return this.branch(ins);
      case Op.Switch: {
        if (ins === this.decoder) return this.threaded(ins);
        let text = "switch(" + this.use(ins.a!) + "){";
        for (let i = 0; i < ins.cases.length; i++) text += "case " + this.l.integer(ins.cases[i]) + ":" + this.jump(ins.targets[i]);
        return this.effect(text + "default:" + this.jump(ins.other!) + "}");
      }
      case Op.Ret: {
        if (this.isWritten(this.fn.ret!)) return this.effect("{*result=" + this.use(ins.a!) + ";return;}");
        let value = ins.a === null ? "" : " " + this.handedOver(this.fn.ret!, this.use(ins.a));
        if (this.fn.cName.startsWith("G_(d") && this.fn.ret!.kind === TK.F64) value = " PURE(" + value + ")";
        return this.effect((this.fn.resumable ? this.stops(0) : this.growsStack && this.passedOn === null ? '__asm__ volatile("");' : "") + "return" + value + ";");
      }
      case Op.Throw:
        return this.effect("cx->exc=THROWN(" + this.use(ins.a!) + ");" + this.toHandler(ins));
      default:
        return this.effect(this.stop(ins));
    }
  }

  private readonly halves = new Set<Ins>();

  /** One instruction makes both halves of a product. Bun's C compiler takes two. */
  private bothHalves(ins: Ins): boolean {
    const isLow = (each: Ins): boolean => each.op === Op.Bin && each.sub === B.Mul && !each.checked && each.dst!.type === this.p.types.u64;
    const factors = (each: Ins): Var[] => (isLow(each) ? [each.a!, each.b!] : each.args.slice());
    if (this.halves.delete(ins)) return factors(ins).every(v => this.use(v) !== "");
    if (this.isChoosing || ins.dst?.defs !== 1 || !(isLow(ins) || ins.name === "mulHigh")) return false;
    const [a, b] = factors(ins).map(v => this.origin(v)), isSteady = (v: Var): boolean => v.kind === VK.Const || (v.defs === 1 && !v.addressed);
    const isIt = (v: Var, w: Var): boolean => this.origin(v) === w || (w.kind === VK.Const && this.origin(v).kind === VK.Const && this.origin(v).str === w.str && this.origin(v).num === w.num);
    const fits = (f: Var[]): boolean => (isIt(f[0], a) && isIt(f[1], b)) || (isIt(f[0], b) && isIt(f[1], a));
    const other = this.here!.ins.slice(this.at + 1).find(each => (isLow(ins) ? each.name === "mulHigh" : isLow(each)) && each.dst!.defs === 1 && each.dst!.uses > 0 && fits(factors(each)));
    if (other === undefined || !isSteady(a) || !isSteady(b)) return false;
    const [low, high] = isLow(ins) ? [ins, other] : [other, ins], [x, y] = factors(ins).map(v => this.atom(v));
    this.halves.add(other);
    this.effect("{u128 w_=P_v_mulWide(,,,,," + x + "," + y + ");" + this.name(low.dst!) + "=(u64)w_;" + this.name(high.dst!) + "=w_>>64;}");
    return true;
  }

  private instruction(ins: Ins): void {
    if (!this.isFiller(ins) && this.bothHalves(ins)) return;
    const l = this.l, home = ins.home;
    if (ins.dst !== null && this.addresses.has(ins.dst)) return;
    this.now = ins;
    if (home !== null) this.mayTrap([]);
    if (home !== null) return this.effect(this.name(ins.dst!) + "=(Sl){G.r" + home.id + "," + this.use(ins.args[0]) + "};REQUIRE((u64)" + this.name(ins.dst!) + ".len<=" + home.room + ");");
    if (this.isAdding && ins.place !== null && ins.place.base.room > 0 && !isOnlyUsed(ins)) throw new Error(ins.place.base.name + " has to stay where it is");
    this.module = ins.module ?? this.fn.module;
    this.doubted = ins.doubted;
    if (ins.halts) this.out.push("if(UNLIKELY(cx->isOut))halt(cx);");
    if (ins.alone) this.out.push("if(UNLIKELY(cx->task))" + this.refuse("a task does what all can see", ins.pos) + (ins.isRecorded ? "P_endRecord();" : ""));
    if (ins.doubted && ins.b !== null && (ins.op === Op.Load || ins.op === Op.Len) && !l.isAggregate(ins.b.type) && ins.b.type.kind !== TK.F64 && ins.b.type.kind !== TK.Simd) {
      const held = this.atom(ins.b);
      this.effect(this.name(ins.dst!) + "=" + (ins.op === Op.Load ? this.lvalue(ins) : this.length(ins)) + ";");
      this.doubted = true;
      return this.unless(this.name(ins.dst!) + "==" + held, "changed", ins.pos);
    }
    switch (ins.op) {
      case Op.Mov:
        if (this.p.types.isCopy(ins.a!.type)) return this.define(ins.dst!, this.use(ins.a!));
        this.effect(this.name(ins.dst!) + "=" + this.use(ins.a!) + ";");
        return this.clearMoved(ins);
      case Op.Conv:
        return this.conversion(ins);
      case Op.Load:
        if (ins.place!.isWeak() && !this.barriers.isLetGo(ins)) return this.effect(this.name(ins.dst!) + "=WEAK(" + this.lvalue(ins) + ");");
        if (this.isRaced(ins)) return this.effect(this.name(ins.dst!) + "=" + l.atOnce.take(this.lvalue(ins), ins.place!.type) + ";");
        return this.define(ins.dst!, this.lvalue(ins));
      case Op.Borrow:
        if (this.isRaced(ins) && ins.place!.type.kind === TK.Array && ins.dst!.type.kind === TK.Slice) return this.effect(this.name(ins.dst!) + "=left(take_Vec16(&" + this.lvalue(ins) + "));");
        if (this.isRaced(ins) && l.borrow("", ins.place!.type) !== "(ptr)&") return this.effect(this.name(ins.dst!) + "=" + l.atOnce.borrow(this.lvalue(ins), ins.place!.type) + ";");
        if (ins.place!.base.room > 0) return this.define(ins.dst!, "(Sl){G.r" + ins.place!.base.id + "," + this.lvalue(ins) + ".len}");
        if (ins.place!.type.kind === TK.Array && ins.dst!.type.kind === TK.Slice && this.isAtHand(ins.place!)) return this.define(ins.dst!, "(Sl){" + this.lvalue(ins) + ".p," + this.lvalue(ins) + ".len}");
        if (ins.place!.type.kind === TK.Array && ins.dst!.type.kind === TK.Slice) return this.define(ins.dst!, "({Vec*a_=&" + this.lvalue(ins) + ";(Sl){a_->p,a_->len};})");
        if (this.audits() && ins.dst!.type.lasts) return this.effect(this.name(ins.dst!) + "=" + l.borrow(this.lvalue(ins), ins.place!.type) + ";audit_put(*(ptr*)&" + this.name(ins.dst!) + "," + this.where(ins.pos) + ");");
        return this.define(ins.dst!, l.borrow(this.lvalue(ins), ins.place!.type));
      case Op.Addr:
        return this.define(ins.dst!, "(ptr)&" + this.lvalue(ins));
      case Op.Store:
      case Op.MoveIn: {
        const place = ins.place!;
        const sets = ins.init && place.isVar() && place.base.checkedInit;
        if (sets) this.effect("G.set" + place.base.id + "=1;");
        if (place.isInVariable(place.projs.length) && this.stays(place.base)) this.effect("cx->news|=1ull<<" + (this.parts.get(place.base) ?? 0) + ";");
        const drops = ins.op === Op.MoveIn && !ins.init && this.p.types.needsDrop(place.type);
        if (drops) this.atom(place.base);
        if (drops) for (const s of place.projs) if (s.index !== null) this.atom(s.index);
        if (this.needsBarrier(ins)) this.barriers.look(this.here!, this.at);
        const tells = this.needsBarrier(ins) && !this.barriers.losesNumber;
        const isOver = this.fn.usesCx && this.barriers.storesNumber;
        const object = tells && !drops && this.isField(place) ? this.atom(place.base) : "";
        const loses = sheds(place) && !ins.init && !this.isBeingMade(place.base);
        if (loses) this.atom(place.base);
        const target = this.lvalue(ins);
        const isShown = this.p.guest !== null && place.type.kind === TK.F64 && place.projs.at(-1)?.field?.owner.isDeclared === true;
        const value = isShown ? "PURE(" + this.use(ins.a!) + ")" : this.use(ins.a!);
        const isKept = this.audits() && !place.isInVariable(place.projs.length) && this.p.types.holdsAddress(place.type);
        if (isKept) this.out.push("{" + l.stored(place.type) + " v_=" + value + ";ptr at=&" + target + ";int where=" + this.where(ins.pos) + ";" + l.kept("v_", place.type) + "}");
        const isTested = this.audits() && this.needsBarrier(ins) && !l.isAggregate(place.type) && this.barriers.storesNumber;
        if (isTested) this.out.push("if(IN_HEAP(" + value + ")||(" + (tells ? 0 : 1) + "&&IN_HEAP(" + target + ')))unsafe("no barrier",' + this.where(ins.pos) + ");");
        const change = this.changes.get(ins), last = place.projs.at(-1)?.field ?? null;
        const c = last !== null && l.isLoose(last) ? l.local(place.type) : l.stored(place.type);
        if (change !== undefined) {
          const whole = l.hasSpare(place.type) ? "PUT_SHORT(" + c + ",(*at),0,now);" : "*at=now;";
          this.effect("{" + c + "*at=&" + target + ",now=" + value + ";if(LIKELY(" + ["1", ...change.tests].join("&&") + ")){" + change.parts.map(part => "(*at)" + part + "=now" + part + ";").join("") + "}else{" + whole + "}}");
        } else if (this.isRaced(ins)) {
          const how = isOver ? "if(IS_MARKING)ABOUT" : "NEWS", what = isOver ? "at);" : "at,now);";
          const note = !tells ? "" : how + (object !== "" ? "_IN(" + object + "," : "(") + what;
          const old = drops ? ",old=" + l.atOnce.take("(*at)", place.type) : "";
          const isBeside = last !== null && l.carries(last);
          this.effect("{" + c + "*at=&" + target + ",now=" + value + old + ";" + note + (isBeside ? l.atOnce.giveBeside("(*at)", place.type, "now") : l.atOnce.give("(*at)", place.type, "now")) + (drops ? l.drop("old", place.type) : "") + "}");
        } else if (drops && !place.isInVariable(place.projs.length)) {
          const note = !tells ? "" : place.type.elem !== null ? "BEFORE(at,8);" : "ABOUT(at);";
          this.effect("{" + c + "*at=&" + target + ",now=" + value + ",old=*at;" + note + "*at=now;" + l.drop("old", place.type) + "}");
        } else if (l.hasSpare(place.type) && !place.isVar()) {
          const put = "PUT_SHORT(" + c + "," + target + "," + (tells ? 1 : 0) + "," + value + ");";
          this.effect(tells ? "{enum{span=" + l.spanOf(place.type) + "};" + put + "}" : put);
        } else if (tells) {
          const put = (isOver ? "PUT_OVER" : "PUT") + (object !== "" ? "_IN(" + object + "," : "(") + c + "," + target + "," + value + ");", span = l.spanOf(place.type);
          this.effect(span === "0" ? put : "{enum{span=" + span + "};" + put + "}");
        } else {
          const old = drops ? (ins.sparesOld ? "if(!cx->task&&!cx->isOut)" : "") + "{" + l.drop(target, place.type) + "}" : "";
          this.effect(old + (ins.init && place.isVar() && startsAnew(place.base, this.p.types) ? "G.first" + place.base.id + "=" : "") + target + "=" + value + ";");
        }
        if (place.isVar() && this.p.promised.has(place.base)) this.out.push("REQUIRE(" + this.isAsPromised(place.base) + ");");
        if (loses) this.out.push("SHED(" + this.atom(place.base) + ");");
        return this.clearMoved(ins);
      }
      case Op.MoveOut: {
        const place = ins.place!;
        this.atom(place.base);
        for (const s of place.projs) if (s.index !== null) this.atom(s.index);
        const source = this.lvalue(ins);
        if (mayLodge(place.projs.at(-1)?.field ?? null)) this.effect("REQUIRE(!IS_LODGED(" + source + ".p));");
        const note = ins.clears && this.needsBarrier(ins) ? (this.isRaced(ins) ? "ABOUT_OLD(&" : "ABOUT(&") + source + ");" : "";
        if (this.isRaced(ins)) return this.effect(this.name(ins.dst!) + "=" + l.atOnce.take(source, place.type) + ";" + note + (ins.clears ? l.atOnce.clear(source, place.type) : ""));
        return this.effect(this.name(ins.dst!) + "=" + source + ";" + note + (ins.clears ? source + "=" + l.zero(place.type) + ";" : ""));
      }
      case Op.Drop:
        if (this.onStack.has(ins.a!)) return;
        this.effect(l.drop(this.name(ins.a!), ins.a!.type));
        return this.clearMoved(ins);
      case Op.Zero:
        return this.effect(this.name(ins.dst!) + "=" + l.zero(ins.dst!.type) + ";");
      case Op.Len:
        if (this.isRaced(ins)) return this.effect(this.name(ins.dst!) + "=" + this.length(ins) + ";");
        return this.define(ins.dst!, this.length(ins));
      case Op.Bin:
        return this.binary(ins);
      case Op.Un:
        return this.unary(ins);
      case Op.Is:
        if (ins.name === "exact" && ins.sub !== 0) return this.define(ins.dst!, "(u32)(" + l.numberIn(this.use(ins.a!), ins.ty!.cls!) + "-" + ins.ty!.cls!.cid + ")<=" + lodgersOf(ins.ty!.cls!));
        if (ins.name === "exact") return this.define(ins.dst!, l.numberIn(this.use(ins.a!), ins.ty!.cls!) + "==" + ins.ty!.cls!.cid);
        if (ins.ty === this.p.types.i32 && this.tested.get(ins.a!)?.length === 2) {
          return this.define(ins.dst!, "!__builtin_" + ["add", "sub", "mul"][ins.a!.def!.sub] + "_overflow(" + this.tested.get(ins.a!)!.map(e => "(i32)" + e).join() + ",&(i32){0})");
        }
        if (ins.ty!.kind === TK.F64 && ins.a!.type.isBoxed() && this.fractions.has(ins.a!)) {
          const word = this.atom(ins.a!);
          return this.define(ins.dst!, this.isDouble(word) + "||IS_I32(" + word + ")");
        }
        return this.define(ins.dst!, l.test(this.atom(ins.a!), ins.a!.type, ins.ty!));
      case Op.New:
        return this.allocation(ins);
      case Op.Call:
      case Op.CallSlot:
      case Op.CallValue:
        if (ins.fn === null || ins.fn !== this.p.allPieces) return this.call(ins);
        return isGate(this.fn) ? undefined : this.effect(this.passing(ins));
      case Op.Prim:
        return this.primitive(ins);
      case Op.Catch:
        if (this.unwinding !== null) this.effect("if(IS_TRAP(cx->exc))goto thrown;");
        this.leaves ||= this.unwinding !== null;
        return this.effect((ins.dst!.uses > 0 ? this.name(ins.dst!) + "=cx->exc;" : "") + "cx->exc=0;");
      case Op.Suspend:
        this.resumes++;
        return this.effect(this.stops(this.resumes) + "return;R" + this.resumes + ":;");
      default:
        if (ins.op >= Op.Jmp) this.end(ins);
    }
  }

  // ── functions ──

  /** A frame must not reach past the four megabytes that guard the stack, whatever the C compiler keeps copies of. */
  private mustFitStack(fn: Fn): void {
    let bytes = fn.vars.filter(v => v.named || v.uses > 0).length * 16 + this.inThisFrame.reduce<int>((sum, size) => sum + size, 0);
    const add = (v: Var | null): void => void (bytes += v !== null && v.type.kind >= TK.Struct ? this.l.sizeOf(v.type) : 0);
    for (const b of fn.blocks) {
      if (!b.reachable) continue;
      for (const ins of b.ins) {
        add(ins.dst);
        add(ins.a);
        ins.args.forEach(add);
      }
    }
    if (bytes > 3600000 && !fn.checked) this.out.push("\n#ifndef __clang__\n#error this needs a compiler that probes the stack\n#endif\n");
    else if (bytes > 3600000) this.p.fail("frame", "This takes too much of the stack. Split it, or put what is large in a Box", fn.module, fn.pos);
  }

  isPure(ins: Ins): boolean {
    switch (ins.op) {
      case Op.Prim:
        return this.pure.has(ins.name) && !ins.cases.some(c => c !== 0);
      case Op.Load:
      case Op.Borrow:
      case Op.Addr:
      case Op.Len:
        return ins.isProven() && !ins.place!.base.checkedInit;
      case Op.Mov:
      case Op.Conv:
      case Op.Bin:
      case Op.Un:
      case Op.Is:
        return !ins.checked && this.p.types.isCopy(ins.dst!.type);
      default:
        return false;
    }
  }

  eachUse(ins: Ins, visit: (v: Var) => void): void {
    if (this.isFiller(ins)) return;
    if (ins.a !== null) visit(ins.a);
    if (ins.b !== null) visit(ins.b);
    for (const a of ins.args) visit(a);
    const place = ins.place;
    if (place === null) return;
    visit(place.base);
    for (const s of place.projs) if (s.index !== null) visit(s.index);
  }

  private thread(blocks: Block[]): void {
    for (const b of blocks) {
      const end = b.last();
      if (end.to !== null) end.to = this.final(end.to);
      if (end.other !== null) end.other = this.final(end.other);
      for (let i = 0; i < end.targets.length; i++) end.setTarget(i, this.final(end.targets[i]));
    }
    const work = [blocks[0]];
    blocks[0].refs = 1;
    const visit = (b: Block): void => {
      if (this.trapIn(b) === null && b.refs++ === 0) work.push(b);
    };
    while (work.length > 0) {
      const b = work.pop()!;
      for (const ins of b.ins) if (ins.throws && ins.handler !== null) visit(ins.handler);
      successors(b.last(), visit);
    }
  }

  private count(blocks: Block[]): void {
    for (const v of this.fn.vars) {
      v.defs = 0;
      v.def = null;
      v.addressed = false;
    }
    for (const b of blocks) for (const ins of b.ins) this.eachUse(ins, v => void v.uses++);
    for (let i = blocks.length - 1; i >= 0; i--) {
      const list = blocks[i].ins;
      for (let j = list.length - 1; j >= 0; j--) {
        const ins = list[j];
        if (ins.dst === null || ins.dst.uses > 0 || !this.isPure(ins)) continue;
        this.eachUse(ins, v => void v.uses--);
        ins.op = Op.Nop;
      }
    }
    let stretch = 0;
    const see = (v: Var): void => {
      v.stretch = v.stretch === -1 || v.stretch === stretch ? stretch : -2;
    };
    for (const b of blocks) {
      stretch++;
      for (const ins of b.ins) {
        if (this.isFiller(ins)) continue;
        this.eachUse(ins, see);
        if (ins.op === Op.Suspend) stretch++;
        if (ins.dst !== null) {
          ins.dst.def = ins;
          ins.dst.defs++;
          see(ins.dst);
        }
        const place = ins.place;
        if (place === null || place.deref || (place.base.type.kind === TK.Slice && place.projs.length > 0)) continue;
        if (ins.op === Op.Addr || ins.op === Op.Borrow) place.base.addressed = true;
        if (ins.op === Op.Store || ins.op === Op.MoveIn || ins.op === Op.MoveOut || exposedBy(ins) !== null) place.base.defs += 2;
      }
    }
    for (const v of this.fn.params) v.defs++;
    if (this.fn.resumable || this.fn.directives.includes("use threaded")) return;
    for (const b of blocks) {
      for (const ins of b.ins) {
        const isLong = ins.op === Op.Len ? ins.place!.type.kind === TK.Slice && ins.place!.type.room === 0 : ins.op === Op.Mov && ins.a!.isWide && ins.a!.type === this.p.types.arrayLen;
        if (isLong && ins.dst!.defs === 1 && !ins.dst!.addressed && !ins.dst!.zeroed && ins.dst!.kind <= VK.Local) ins.dst!.isWide = ins.dst!.type.kind === TK.Int;
        if (ins.op !== Op.Bin || ins.sub < B.Lt || ins.a!.type.kind !== TK.Int || this.l.fitsI32(ins.a!.type)) continue;
        const limit = this.origin(ins.b!);
        limit.isWide ||= limit.defs === 1 && limit.stretch === -2 && limit.type.kind === TK.Int && (limit.def?.op === Op.Load || limit.def?.op === Op.Len);
        for (let copy = ins.b!; limit.isWide && copy !== limit && copy.def!.op === Op.Mov; copy = copy.def!.a!) copy.isWide = true;
      }
      for (const ins of this.fn.cpu === 0 ? [] : b.ins) if (ins.op === Op.Conv && ins.dst!.type.kind === TK.Int && !this.l.fitsI32(ins.dst!.type) && !ins.wraps) this.widen(ins.a!);
      for (const ins of this.fn.cpu === 0 ? [] : b.ins) for (const s of ins.place?.projs ?? []) if (s.index !== null) this.widen(s.index);
      for (const ins of this.fn.cpu === 0 ? [] : b.ins) if (ins.op === Op.Bin && ins.sub === B.Add && ins.dst!.type.kind === TK.Int && !this.l.fitsI32(ins.dst!.type) && !ins.wraps) this.widen(ins.a!), this.widen(ins.b!);
    }
  }

  /** What is added to an index and what it is multiplied by become part of the address. */
  private widen(v: Var): void {
    const def = v.def;
    if (def === null || v.defs !== 1 || v.isWide || v.addressed || v.zeroed || v.type.kind !== TK.Int || v.type.lo < 0 || def.checked || def.wraps) return;
    const hasConstant = def.op === Op.Bin && (def.a!.kind === VK.Const || def.b!.kind === VK.Const);
    const isScaled = def.op === Op.Bin && (def.sub === B.Add || (def.sub === B.Mul && hasConstant));
    const isShort = (x: Var): boolean => !x.isWide && this.l.fitsI32(x.type);
    if (!isScaled && ((def.op !== Op.Mov && def.op !== Op.Conv) || def.a!.type.kind !== TK.Int || (def.a!.def?.op !== Op.Bin && isShort(def.a!)))) return;
    if ([def.a!, isScaled ? def.b! : def.a!].some(x => x.type.lo < 0 && isShort(x))) return;
    v.isWide = true;
    this.widen(def.a!);
    if (isScaled) this.widen(def.b!);
  }

  private signature(fn: Fn): string {
    const isWritten = this.isWritten(fn.ret!);
    const params: string[] = isWritten ? ["__attribute__((noescape)) " + this.result(fn.ret!) + "*result"] : [];
    const isOurs = !this.needsPlainCall(fn);
    if (fn.usesCx) params.push(isOurs ? "Cx*cx STAYS" : "Cx*cx");
    if (fn.makes > 0) params.push("char*room");
    for (const v of fn.resumable ? fn.params.slice(0, 1) : this.saying(fn, fn.params)) {
      params.push(this.passed(v.type) + (this.isLarge(v.type) && !this.isCopied(v) ? "__restrict p" : this.isCopied(v) ? " p" : " v") + v.id);
    }
    const how = fn.name === "$mark" ? "INLINE " : fn.cold ? "FN __attribute__((noinline,cold)) " : fn.noinline || fn === fn.module.init ? "FN __attribute__((noinline)) " : "FN ";
    const target = fn.cpu === 0 ? "" : "TARGET(" + features(fn.cpu) + ") ";
    if (fn.convention !== "" && fn.convention !== this.conventionOf(fn)) throw new Error(fn.name + " is called differently");
    const isShown = fn.cName.startsWith("bun_") || (fn.cName.startsWith("G_(") && !this.p.guest!.isInBun);
    return (isShown ? how.replace("FN", "OFFERED") : how) + target + (isOurs ? "OURS " : "") + (isWritten ? "void" : this.result(fn.ret!)) + " " + this.fnName(fn) + "(" + (params.length === 0 ? "void" : params.join(",")) + ")";
  }

  /** What a closure assigns through an address has the type of a field. */
  private isCopied(v: Var): boolean {
    return v.kind === VK.Param && (this.isLarge(v.type) ? !this.isReadInPlace(v) : this.isOdd(v.type) || (v.addressed && this.l.local(v.type) !== this.l.stored(v.type)));
  }

  private frame(fn: Fn): string {
    let fields = "u32 cid;i32 state;ptr code;";
    let marks = "";
    let isWritten = false;
    for (const v of fn.vars) {
      if (!this.inFrame(v) || !(v.named || v.kind === VK.Param)) continue;
      isWritten ||= this.p.types.holdsAddress(v.type) && (v.kind !== VK.Param || v.defs > 1 || v.addressed || this.p.types.needsDrop(v.type));
      fields += (v.addressed ? this.l.stored(v.type) : this.l.local(v.type)) + " v" + v.id + ";";
      marks += this.l.mark("x->v" + v.id, v.type);
    }
    this.l.typeDefs.push("typedef struct __attribute__((aligned(16))){" + fields + "}Frame" + fn.id + ";");
    const k = this.l.newKind("r" + fn.name + " " + fn.id, KindOf.Frame, null);
    k.cid = 1;
    k.isPrivate = fn.races;
    k.staysBehind = fn.races && this.l.shared?.frames.has(fn) === false;
    k.owes = fn.vars.some(v => this.inFrame(v) && (this.p.types.isLinear(v.type) || this.p.types.isSecret(v.type)));
    this.frameSizes.set(k.index, "sizeof(Frame" + fn.id + ")");
    this.l.setTrace(k, "Frame" + fn.id + "*x=p;" + marks);
    this.l.typeDefs.push("enum{frameKind" + fn.id + "=" + k.index + "};");
    let text = "Frame" + fn.id + "*F=v" + fn.params[0].id + ";" + (fn.testsFrame ? "if(!MINE(F))" + this.refuse("a task goes on with what it has not begun", 0) : "") + (fn.races ? "if(UNLIKELY(!IS_KEPT(F)))" + this.trap("a thread goes on with what it has not begun", fn.pos) : "") + (fn.saysThatItRuns ? "RUNS(F);" : "") + "i32 at=F->state;F->state=-1;" + (isWritten ? "before((ptr)F,sizeof*F);" : "") + "switch(at){case 1:break;";
    for (let i = 2; i <= this.resumes; i++) text += "case " + i + ":goto R" + i + ";";
    if (this.unwinding !== null) this.unwinding.traps(fn);
    const running = this.trap("this is already running", 0);
    return text + "default:" + (this.unwinding === null ? running : "F->state=at;" + (fn.saysThatItRuns ? "STOPS();" : "") + "cx->exc=TRAPPED(" + running.slice(5) + "return;") + "}";
  }

  private stops(at: int): string {
    return "F->state=" + at + ";" + (this.fn.saysThatItRuns ? "STOPS();" : "");
  }

  private readonly frameSizes = new Map<int, string>();

  private declarations = new Map<string, string>();
  /** Of 64, in which constants are marked */
  private parts = new Map<Var, int>();

  /** They belong to the thread that has loaded the addition, and are not among what tasks get a copy of. */
  private insteads = "";

  private giveWay(fn: Fn): string {
    if (!this.reach.replaceable.includes(fn)) return "";
    const name = "instead" + fn.id;
    this.insteads += this.pointerTo(fn).slice(1, -1).replace("(*)", "(*" + name + ")") + ";";
    const waits = (this.demand?.needs.size ?? 0) > 0 && fn.ret!.member(TK.Fn) !== null ? "if(G." + name + ")REQUIRE(G.passed[" + this.p.gates + "]);" : "";
    return waits + "if(G." + name + ")return G." + name + "(cx," + fn.params.map(v => (this.isLarge(v.type) || this.isOdd(v.type) ? "p" : "v") + v.id).join() + ");";
  }

  private filling(fn: Fn): string {
    if (fn.fills.length === 0) return "";
    return "switch(v0){" + fn.fills.map((f, i) => "case " + i + ":G.slots[" + f.slot.slot + "]=" + this.fnName(f.fn) + ";break;").join("") + "}";
  }

  /** The last piece sees to so many for the others. */
  private slotsInCommon = 0;

  /** The same in all processes that add to the program. */
  typeOfSlot(fn: Fn): string {
    const spelled = (t: Type): string => {
      if (t.kind === TK.Union) return "(" + t.members.map(spelled).sort().join("|") + ")";
      if (t.kind === TK.Class || t.kind === TK.Struct) return [t.cls!.name, t.cls!.cid, t.cls!.lastCid].join();
      if (t.kind > TK.Any || t.open !== null) throw new Error("A slot cannot take " + t.toString());
      return [t.toString(), t.lo, t.hi].join();
    };
    return this.pointerTo(fn) + [...fn.params.map(v => spelled(v.type)), spelled(fn.ret!), fn.isLanded].join(";");
  }

  /** What earlier additions from this process have brought is in the later ones again, apart from functions. */
  private readonly called: Fn[] = [];
  private readonly brought: Datum[] = [];
  private literals = -1;

  /** No slot that is called is empty, and all agree on what goes in it. */
  private fillsFirst(fns: Fn[]): string {
    this.called.push(...fns.filter(fn => fn.slot !== 0 && fn.slot < FIRST_GIVEN));
    const called = new Set<Fn>([...this.called, ...this.p.slotted.slice(0, this.slotsInCommon)]);
    for (const fn of fns) for (const b of fn.blocks) for (const ins of b.ins) if ((ins.fn?.slot ?? 0) >= FIRST_GIVEN) called.add(ins.fn!);
    const fills = fns.flatMap(fn => fn.fills.slice());
    const all = [...new Set<Fn>([...called, ...fills.map(f => f.slot)])];
    if (all.length === 0) return "";
    let text = "static const u64 t[][2]={" + all.map(fn => "{" + fn.slot + "," + identityOf(this.typeOfSlot(fn)) + "|1}").join() + "};";
    text += "for(u32 i=0;i<" + all.length + ";i++){u64*k=&G.slotTypes[t[i][0]];if(!*k)*k=t[i][1];REQUIRE(*k==t[i][1]);}";
    for (const f of fills) if (f.isStandIn) text += "if(!G.slots[" + f.slot.slot + "])G.slots[" + f.slot.slot + "]=" + this.fnName(f.fn) + ";";
    return text + "for(u32 i=0;i<" + called.size + ";i++)REQUIRE(G.slots[t[i][0]]);";
  }

  beforePieces(): void {
    this.slotsInCommon = this.p.slotted.length;
  }

  private function(fn: Fn): void {
    this.fn = fn;
    this.out = [];
    this.leaves = false;
    this.leavesByValue = this.goesFar = false;
    this.needsOver = false;
    this.resumes = 1;
    this.now = this.landing = null;
    this.isReader = fn.directives.includes("use reader");
    const guard = this.unwinding?.guarded.has(fn) === true ? "if(UNLIKELY(P_stackIsLow(0)))trap(TOO_DEEP);" : "";
    if (guard !== "") this.mayTrap([]);
    if (this.unwinding !== null) spreadHoles(fn);
    this.thread(fn.blocks.filter(b => b.reachable));
    const reached = fn.blocks.filter(b => b.refs > 0);
    this.growsStack = fn.resumable || guard !== "" || this.audits() || reached.some(b => b.ins.some(ins => ins.name === "stackIsLow" || ins.fn?.name === "stackGuard"));
    this.count(reached);
    this.barriers.enter(reached);
    this.findDispatch(reached);
    if ((weaves(fn) || braids(fn) || plaits(fn)) && this.threading === null) this.p.fail("weave", "What can be woven is threaded", fn.module, fn.pos);
    if (braids(fn) && (weaves(fn) || this.reach.fns.some(it => it !== fn && braids(it)))) this.p.fail("weave", "There is one set of gates", fn.module, fn.pos);
    if (plaits(fn) && (weaves(fn) || braids(fn) || this.reach.fns.some(it => it !== fn && plaits(it)))) this.p.fail("weave", "There is one set of gates", fn.module, fn.pos);
    this.findTested(reached);
    const blocks = this.withoutChoices(reached);
    const starts: int[] = [];
    const ends: int[] = [];
    const close = (): void => {
      const loop = this.loops.pop()!;
      if (loop === this.dispatch) this.loopClosedAt = this.out.length;
      this.barriers.closed(loop, this.out.length);
      this.out.push(loop.continued ? "C" + loop.order + ":;}" : "}");
    };
    const threading = this.threading;
    this.addresses.clear();
    this.madeIn.clear();
    this.homes.clear();
    this.bases.clear();
    this.onStack.clear();
    this.ifGiven.clear();
    this.inThisFrame.length = 0;
    if (threading === null && this.dispatch === null && !fn.resumable && reached.length < 400) {
      this.findOnStack(reached);
      for (const v of fn.vars) if (v.nearby >= 0) this.onStack.set(v, v.nearby);
    }
    for (const b of fn.blocks) for (const ins of b.ins) if (ins.place !== null) this.bases.add(ins.place.base);
    if (threading === null && !this.audits() && !fn.resumable) this.findAddresses(reached);
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      while (this.loops.length > 0 && b.order >= this.loops[this.loops.length - 1].loopEnd) close();
      const isInDispatch = this.dispatch !== null && b.order > this.dispatch.order && b.order <= this.decoderOrder(blocks);
      starts.push(isInDispatch ? starts[i - 1] : this.out.length);
      if (!isInDispatch) this.out.push("");
      if (b.isLoop) {
        this.out.push("for(;;){");
        this.loops.push(b);
      }
      this.l.isRare = b.cold;
      if (b === this.dispatch) this.dispatchStart = this.out.length;
      this.next = i + 1 < blocks.length ? blocks[i + 1] : null;
      this.piece = threading !== null && threading.of(b) > DISPATCH ? threading.pieces[threading.of(b)] : null;
      if (this.next !== null && this.isElsewhere(this.next)) this.next = null;
      this.passedOn = this.lastCall(b);
      this.here = b;
      for (this.at = 0; this.at < b.ins.length; this.at++) {
        const ins = b.ins[this.at];
        const door = this.loops.length > 0 && this.dispatch === null && this.barriers.letsIn(ins) ? this.out.push("") - 1 : -1;
        this.instruction(ins);
        if (door >= 0) this.effect("");
        if (door >= 0) this.barriers.letIn(door, this.out.length - 1);
        if (ins.dst !== null && ins.dst.uses > 0) this.rejectZero(ins);
        if (ins.dst !== null && ins.dst.uses > 0 && ins.op !== Op.Nop && !ins.throws) this.auditRange(ins.dst, ins.dst.type, ins.pos);
      }
      ends.push(this.out.length);
    }
    while (this.loops.length > 0) close();
    for (let i = blocks.length - 1; i >= 0; i--) if (blocks[i].labeled) this.out[starts[i]] = "L" + blocks[i].order + ":;";
    if (fn.usesCx && !fn.resumable && this.dispatch === null) this.barriers.calm(blocks, starts, ends, this.out, fn.races);
    if (this.dispatch === null) this.barriers.seal(blocks, starts, this.out);
    this.now = null;
    const before = this.afterTrap() + (this.leavesByValue && !this.neverZero(fn.ret!) ? "cx->exc=THROWN(cx->exc);" : "") + (fn.resumable ? this.stops(0) : "");
    if (this.leaves) this.out.push("thrown:" + before + "return" + (fn.ret!.isUnit() || this.isWritten(fn.ret!) ? "" : " " + this.handedOver(fn.ret!, this.l.zero(fn.ret!))) + ";");
    this.mustFitStack(fn);
    const said = this.saying(fn, fn.params);
    const locals = fn.vars.filter(v => v.named && !this.inFrame(v) && (v.kind !== VK.Param || (said.includes(v) ? this.isCopied(v) : isEmpty(v.type))));
    let alone = fn.directives.includes("use alone") ? "if(UNLIKELY(P_isTask()))" + this.refuse("a task cannot call this", fn.pos) + (fn.endsRecord ? "P_endRecord();" : "") : "";
    if (fn.directives.includes("use standstill") && this.p.sights.length > 0) alone = "if(UNLIKELY(cx->current||cx->record)){" + alone + "STAND_STILL();}";
    if (fn.keepsAway) alone += "KEEP_AWAY(" + fn.endsRecord + ");";
    if (this.l.shared?.staysHome(fn) === true) alone = "if(UNLIKELY(!IS_KEPT(v" + fn.params[0].id + ")))" + this.trap("a thread calls what another has made for itself", fn.pos) + alone;
    if (fn.shunsOthers) alone = "if(UNLIKELY(P_isTogether()&&P_isThread()))" + this.trap("only for the first thread", fn.pos) + alone;
    if (fn.shunsThreads) alone = "if(UNLIKELY(P_isTogether()))" + this.trap("not while there are threads", fn.pos) + alone;
    if (isTool(fn)) alone += 'if(!P_hasTools())fatal("this executable has no tools");';
    if (isGate(fn)) for (const b of fn.blocks) for (const ins of b.ins) if (ins.fn === this.p.allPieces) alone += this.passing(ins);
    const entry = fn.resumable ? (this.landing === null ? "" : "bool failed=0;") + this.frame(fn) : "";
    const setup = this.declare(locals, v => this.initial(v)) + (this.goesFar ? "char*const far=cx->far;" : "") + alone + entry + guard + this.giveWay(fn) + this.filling(fn);
    const head = this.signature(fn);
    this.declarations.set(this.fnName(fn), head + (!fn.cold && this.p.servesAll(fn.module) ? "__attribute__((hot));" : ";"));
    const body = [(this.isAdding && !fn.isEntry ? "REPEATED " : "") + head + "{" + setup, this.out.filter(s => s !== "").join("\n"), "}"].join("\n");
    if (this.p.isPolicy(fn.module)) return void this.policy.push(body);
    if (fn.cpu !== 0 && (fn.cpu & ~(Cpu.Avx2 | Cpu.Aes | Cpu.Sha)) === 0) return void this.special.push(body);
    if (fn.cpu !== 0) return void this.special.push("#ifdef __x86_64__\n" + body + "\n#else\n" + body.slice(0, body.indexOf(head) + head.length) + "{abort();}\n#endif");
    if (plaits(fn)) return void this.bodies.push(this.withTailCalls(threading!, starts, ends));
    this.bodies.push(threading === null ? body : "#ifdef JUMP\n" + this.withTailCalls(threading, starts, ends) + "\n#else\n" + body + "\n#endif");
  }

  whenWritten: (fn: Fn) => void = () => {};
  demand: Demand | null = null;
  forTools = new Set<Fn>();

  private passing(gate: Ins): string {
    const number = gate.args[0].num | 0;
    return this.demand?.needs.has(number) === true ? "if(UNLIKELY(!H.passed[" + number + "]))pass_gate(cx," + number + ");" : "";
  }

  /** Nothing may be left out, and no other thread has the globals as they were. */
  private gates(demand: Demand): string {
    const make = (fn: Fn): string => (this.forTools.has(fn) ? "if(P_hasTools())" : "") + this.fnName(fn) + "(cx);" + (fn.throws ? 'if(cx->exc)fatal("a constant cannot be made");' : "");
    const wanted = new Set<int>([...demand.needs.values()].flatMap(list => list.slice())), lists = new Map<string, int>();
    for (const list of demand.needs.values()) if (!lists.has(list.join())) lists.set(list.join(), lists.size);
    return [
      ...[...wanted].map(i => "static void group" + i + "(Cx*cx){" + demand.groups[i].pieces.map(make).join("") + "}"),
      "static void(*const groups[])(Cx*)={" + [...wanted].map(i => "[" + i + "]=group" + i + ",").join("") + "[" + demand.groups.length + "]=0};",
      ...[...lists].map(([list, i]) => "static const u16 needs" + i + "[]={" + list + "," + demand.groups.length + "};"),
      "static const u16*const needs[]={" + [...demand.needs].map(([gate, list]) => "[" + gate + "]=needs" + lists.get(list.join())! + ",").join("") + "[" + this.p.gates + "]=0};",
      "FN void pass_gate(Cx*cx,u32 gate){STAND_STILL();if(P_isTogether())fatal(\"not while there are threads\");if(G.isPassing)fatal(\"a constant passes a gate\");G.isPassing=1;" +
        "const u16*n=needs[gate];for(;groups[*n];n++)if(!G.made[*n])G.made[*n]=1,groups[*n](cx);G.passed[gate]=1;G.isPassing=0;" +
        "if(n-needs[gate]==" + wanted.size + ")memset(G.passed,1,sizeof G.passed);}",
    ].join("\n");
  }

  run(runtime: string, threads: Fn[][], finish: Fn, uncaught: Fn, sameText: Fn, policy: Fn[], called: Fn[]): string {
    const isVast = (g: Var): int => (g.room * this.l.sizeOf(g.type.elem!) < 131072 ? 0 : 1);
    const rooms = settle(this.p, this.reach).sort((a, b) => isVast(a) - isVast(b)).map(g => "_Alignas(" + (g.room < 1024 ? 16 : 64) + ") " + this.l.stored(g.type.elem!) + " r" + g.id + "[" + g.room + "];");
    const staying = this.p.globals.filter(g => this.stays(g));
    staying.forEach((g, i) => void this.parts.set(g, Math.trunc((i * 64) / staying.length)));
    for (let c = 0; c < 256; c++) if (this.l.literal(String.fromCharCode(c)) !== "(ptr)&str" + c) throw new Error("The strings of one unit come first");
    const isIdle = (fn: Fn): boolean => fn.blocks[0].ins.every(ins => ins.op === Op.Ret || this.isFiller(ins));
    for (const all of threads) all.push(...all.splice(0).filter(fn => fn.module.isLib || !isIdle(fn)));
    const byName = new Map<string, Fn>(this.reach.fns.map((fn): [string, Fn] => [this.fnName(fn), fn]));
    this.first = firstCalled([...byName.keys()].filter(name => name[0] === "f"));
    this.l.keepNumbersFor(firstUsed(".kinds"));
    const first = this.first.filter(name => byName.has(name)).map(name => byName.get(name)!), inOrderOfUse = new Set<Var>();
    for (const fn of [...first, ...this.p.isolates.flatMap((m, i) => (m.hasPattern ? threads[i + 1].slice() : []))]) for (const b of fn.blocks) for (const ins of b.ins) eachOperand(ins, v => void (v.kind === VK.Global && this.l.sizeOf(v.type) <= 256 && inOrderOfUse.add(v)));
    const ofTools = new Set<int>();
    for (const fn of new Set<Fn>([...first, ...this.reach.fns])) {
      const before = this.bodies.length;
      if (fn !== this.p.allPieces) this.function(fn);
      for (let i = before; i < this.bodies.length && this.forTools.has(fn); i++) ofTools.add(i);
      this.whenWritten(fn);
    }
    const l = this.l;
    const groups = this.demand?.groups ?? [];
    if (this.demand !== null) this.declarations.set("pass_gate", "FN void pass_gate(Cx*cx,u32 gate);");
    if (groups.length > 65000) throw new Error("Too many groups of constants");
    let globals = this.demand === null ? "" : "bool isPassing,passed[" + (this.p.gates + 1) + "],made[" + this.p.order.reduce((sum, m) => sum + m.pieces.length, 1) + "];";
    const made = (thread: int): string => groups.map((g, i) => (g.gates.length > 0 && (g.threads.includes(thread) || g.strangers.includes(thread)) ? "G.made[" + i + "]=1;" : "")).join("");
    let ofPolicy = "";
    let ofMarker = "";
    let ofThread = "";
    let kept = "";
    let scratch = "";
    let ofCopies = "";
    let ofCaches = "";
    let seenAhead = "";
    let forGuests = "";
    const isMarker = (m: Module): boolean => m.path === this.p.libDir + "/heap-work.ts" || m.path === this.p.libDir + "/heap-own.ts";
    let roots = "";
    let ownRoots = "";
    const constants = new Map<int, string>();
    for (const g of new Set<Var>([...inOrderOfUse, ...this.p.globals.filter(g => l.sizeOf(g.type) <= 256), ...this.p.globals])) {
      const isAligned = g.type.room > 0 && !g.isPerThread && l.sizeOf(g.type) >= 32;
      const value = (isAligned ? "_Alignas(32) " : "") + l.stored(g.type) + " g" + g.id + ";";
      const isReset = g.isPerThread || (g.isCache && this.p.types.isCopy(g.type)), isApart = g.isSeenAhead && !g.isCache && canChange(l, g);
      const isCopied = !isReset && !isApart && (g.isCache || g.isScratch) && !(g.home !== null && this.p.isPolicy(g.home!));
      const field = (isReset || isApart || isCopied ? "" : value) + (g.checkedInit ? "bool set" + g.id + ";" : "");
      if ((isReset || isApart) && g.home !== null && this.p.isPolicy(g.home!)) throw new Error("The variables of the policy lie together");
      if (startsAnew(g, this.p.types)) ofThread += value;
      else if (g.isPerThread && g.type.room === 0) kept += value;
      else if (g.isPerThread) scratch += "_Alignas(64) " + value;
      else if (isReset) ofCaches += value;
      else if (isCopied) ofCopies += value;
      else if (isApart) seenAhead += "_Alignas(" + Math.max(8, l.alignOf(g.type)) + ") " + value;
      if (this.p.isHost && g.type.name === "Stack" && g.name === "stack") forGuests = field;
      else if (g.home !== null && isMarker(g.home!)) ofMarker += field;
      else if (g.home !== null && this.p.isPolicy(g.home!)) ofPolicy += field;
      else globals += field;
      // The others are not looked at when an isolate is over.
      const outlasts = g.home !== null && (isMarker(g.home!) || this.p.isPolicy(g.home!));
      if (outlasts && (this.stays(g) || g.room === 0)) ownRoots += l.mark("G.g" + g.id, g.type);
      else if (this.stays(g)) constants.set(this.parts.get(g)!, (constants.get(this.parts.get(g)!) ?? "") + l.mark("G.g" + g.id, g.type));
      else if (g.room === 0 && (isReset || isCopied)) ownRoots += l.mark("G.g" + g.id, g.type);
      else if (g.room === 0) roots += l.mark("G.g" + g.id, g.type);
    }
    const inits = threads[0];
    const call = (fn: Fn, more: string = ""): string => this.fnName(fn) + "(cx" + more + ");if(cx->exc)goto failed;";
    const all = (fns: Fn[]): string => fns.map(fn => call(fn)).join("");
    const last = all([finish, ...called.slice(2, 3)]) + "return;failed:{u64 e=cx->exc;cx->exc=0;" + this.fnName(uncaught) + "(cx,e);}}";
    const library = this.p.first.length, hasPatterns = this.p.isolates.some(m => m.hasPattern);
    const isolates = this.p.isolates.map((m, i) => {
      const own = threads[i + 1], first = own.slice(0, library), rest = "LET(cx);" + made(i + 1) + all(own.slice(library));
      const byItself = (): string => first.map(fn => (this.p.isPolicy(fn.module) ? "if(!cx->isFurnished)" : "") + call(fn)).join("") + rest;
      const orCopied = (): string => "if(!is_copied(cx)){" + all(first.filter(fn => !this.p.isPolicy(fn.module))) + rest + "if(cx->isModel)return(void)(cx->isModel=IS_READY);}if(cx->exc)goto failed;";
      const body = m.enter === null ? "}" : (m.hasPattern ? orCopied() : byItself()) + call(m.enter, ",end") + last;
      return "static void isolate" + i + "(Cx*cx,u32 end){cx->runs=" + (i < 15 ? 2 << i : 0) + ";" + body;
    });
    const staged = this.p.staged;
    const inOrder = this.fieldsInOrder();
    const strings = this.aboutStrings();
    const forPattern = hasPatterns ? this.forPattern() : "";
    const kinds = l.kinds.map(k => this.describe(k)), shows = showing(l, this.p.sights);
    const origins = this.p.classes.filter(c => c.cid > NOBODY && !c.isClosure).map(c => "[" + c.cid + "]=" + c.origin());
    const split = runtime.indexOf("//@types");
    const split2 = runtime.indexOf("//@program"), split3 = runtime.indexOf("//@nucleus");
    this.basics = [
      "struct Globals{" + forGuests + this.insteads + "u64 ofMarker;" + ofMarker + "u64 ofPolicy;" + ofPolicy + "u64 ofProgram;" + globals +
        seenAhead + "_Alignas(16) u64 ofCopies;" + ofCopies + "_Alignas(16) u64 ofCaches;" + ofCaches + "_Alignas(64) u64 atFirst;" + ofThread.replaceAll(" g", " first") + "_Alignas(64) u64 end,before[128];" +
        "_Alignas(64) u64 ofThread;" + ofThread + "_Alignas(64) u64 kept;" + kept + "u64 scratch;" + scratch + "u64 after[128];" + rooms.join("") +
        (this.insteads === "" ? "" : "ptr slots[" + SLOTS + "];u64 slotTypes[" + SLOTS + "];") + "};",
      (hasPatterns ? "#define PATTERNS\n" : "") + "#define ISOLATES " + isolates.length + "\n#define BESIDE " + this.p.sights.length + "\n#define PRESERVES " + (this.preserves ? 1 : 0) + "\n#define HAS_BRAIDS " + (this.reach.fns.some(plaits) ? 2 : this.reach.fns.some(braids) ? 1 : 0),
      staged === null ? "" : "#define CID_STAGED " + STAGED + "\n#define FINAL(x) (((" + l.struct(staged) + "*)(x))->" + l.fieldName(staged.field("$final")!) + ")",
      this.aboutForks() + ",HAS_LETTERS=" + (this.seals ? 1 : 0) + ",KINDS=" + l.kinds.length + "};\n#define FOR_THREADS " + l.forThreads,
      this.p.badged === null ? "" : "#define CID_BADGED " + this.p.badged.cid,
      "#define GUEST_CLASSES " + GUEST_CLASSES + "\n#define GUEST_STAGES " + GUEST_STAGES,
      strings,
    ].join("\n");
    check(!this.p.sharesBuffers || (this.forks.size === 0 && !this.p.sharesBytes && this.p.isolates.length === 0));
    const ahead = [
      (this.p.sharesBuffers ? "#define SHARES_BUFFERS\n" : "") + runtime.slice(0, split),
      l.typeDefs.join("\n"),
      this.basics,
      this.trapsByNumbers(),
      runtime.slice(split, split2),
      this.audit.slice(0, this.audit.indexOf("//@definitions")),
      l.protos.join("\n"),
      [...this.declarations.values()].join("\n"),
    ];
    const between = [
      l.placesOfLiterals(),
      "SHARED const u32 origins[" + l.nextCid + "] IS({" + origins.join() + "});",
      l.helpers.join("\n"),
    ];
    const behind = [
      "#if IN_PART(0)\n#undef NOTE\n#define NOTE() 0",
      runtime.slice(split2, split3),
      this.policy.join("\n"),
      "#undef G\n#define G (cx->g)",
      policy.map(fn => "#define policy_" + fn.name.slice(1) + " " + this.fnName(fn)).join("\n"),
      "MARKERS",
      l.tracers.join("\n"),
      shows,
      "static struct Kind kinds[KINDS+MORE_KINDS]={" + kinds.join(",") + "};",
      "static " + inOrder,
      "#define same_text " + this.fnName(sameText),
      "static void mark_globals(Cx*cx){ptr p=0;u64 size=0;" + byCalls(roots) + "}",
      "static void mark_own(Cx*cx){ptr p=0;u64 size=0;" + byCalls(ownRoots) + "}",
      "static void mark_constants(Cx*cx,u64 parts){ptr p=0;u64 size=0;" + [...constants].map(([i, all]) => "if(parts>>" + i + "&1){" + byCalls(all) + "}").join("") + "}",
      called.map(fn => "#define library_" + fn.name.slice(1) + " " + this.fnName(fn)).join("\n"),
      "static void own_rooms(Cx*cx){" + this.p.globals.filter(g => g.isScratch).map(g => this.ownRoom(g)).join("") + "}",
      forPattern,
      this.demand === null ? "" : this.gates(this.demand!),
      "static void dough_main(Cx*cx){cx->runs=1;" + made(0) + all(inits.slice(0, -1)) + (this.preserves ? "clear_stack();" : "") + all(inits.slice(-1)) + last,
      isolates.join("\n"),
      "static void(*const isolates[ISOLATES+1])(Cx*,u32)={" + isolates.map((text, i) => "isolate" + i).join(",") + "};",
      "static void start_marker(Cx*cx){" + inits.map(fn => (isMarker(fn.module) ? this.fnName(fn) + "(cx);" : "")).join("") + "}",
      "static void start_policy(Cx*cx){" + inits.map(fn => (this.p.isPolicy(fn.module) ? this.fnName(fn) + "(cx);" : "")).join("") + "}",
      runtime.slice(split3),
      this.audit === "" ? "" : "static const u8 visited[]={" + l.kinds.map(k => (k.type !== null && l.shared?.isVisited(k.type) === true ? "1," : "0,")).join("") + "0};",
      this.audit.slice(this.audit.indexOf("//@definitions")),
      "#endif\nEND_OF_FUNCTIONS\n",
    ];
    const texts = ofTools.size === 0 ? new Set<string>() : l.unnamedIn([...ahead, ...between, ...behind, ...this.special, ...this.bodies.filter((_, i) => !ofTools.has(i))]);
    const data = l.dataInOrder(firstUsed(".texts"), texts).map(d => "SHARED " + d.head + " IS(" + d.value + ");").join("\n");
    return [...ahead, data, "SHARED const ptr literals[" + l.literalCount() + "] IS({" + l.allLiterals(0) + "});", ...between, this.inParts(1), ...behind].join("\n");
  }

  /** The variables that lead to their rooms, and what holds a resource: a cell of that kind, or else a variable, which may also hold a secret */
  private forPattern(): string {
    const l = this.l, mine = this.p.globals.filter(g => g.home === null || !this.p.isPolicy(g.home!));
    const owed = (g: Var, e: string): string => (this.p.types.isSecret(g.room > 0 ? g.type.elem! : g.type) ? "!is_zero(&" + e + ",sizeof " + e + ")" : g.room > 0 ? "0" : l.owes(e, g.type));
    return "static bool is_zero(ptr p,u64 n),is_copied(Cx*cx);static void mark_rooms(Cx*cx){" + mine.map(g => (g.room > 0 ? "MARK_BY_CALL(G.g" + g.id + ".p);" : "")).join("") + "}" +
      "static bool owes(Cx*cx,u32 kind,ptr p){switch(kind){" + l.kinds.map(k => l.caseOfOwing(k)).join("") +
      "case -1:return " + ["0", ...mine.map(g => owed(g, (g.room > 0 ? "G.r" : "G.g") + g.id)).filter(text => text !== "0")].join("||") + ";}return 0;}";
  }

  private ownRoom(g: Var): string {
    if (g.room === 0 && g.isSeenByTasks) this.p.fail("thread", "Tasks look at '" + g.name + "'", g.home!, g.pos);
    return g.room === 0 ? "G.g" + g.id + "=(Sl){0};" : "G.g" + g.id + ".p=G.r" + g.id + ";";
  }

  private aboutStrings(): string {
    const str8 = this.p.classOf(this.p.lib("Str8"), []).cls!;
    const str16 = this.p.classOf(this.p.lib("Str16"), []).cls!;
    return [
      "enum{KIND_STR8=" + this.l.cellKind(str8).index + ",CID_STR8=" + str8.cid + ",CID_STR16=" + str16.cid + "};\ntypedef " + this.l.struct(str8) + " Str8;",
      "#define STR_LEN(s) " + this.l.member(str8.field("length")!, "(s)"),
      "#define STR_HASH(s) " + this.l.member(str8.field("hash")!, "(s)") + "\n#define IS_ATOM(s) (STR_HASH(s)>>31)",
    ].join("\n");
  }

  /** How it is called, in words that do not depend on the program. */
  private convention(params: Type[], result: Type): string {
    return [...params, result].map(t => (t.kind === TK.Struct ? this.l.textOf(t.cls!) : t.isUnit() ? "void" : this.l.local(t) + (t.kind === TK.Int ? t.lo + ".." + t.hi : ""))).join();
  }

  private conventionOf(fn: Fn): string {
    return [...fn.params.map(v => this.passed(v.type)), this.result(fn.ret!)].join();
  }

  private doors(m: Module): string {
    const types = ["Native", "FieldReader", "FieldWriter", "CellReader", "CellHandler", "Resume"].map(name => this.p.aliased(m, name));
    return types.map(t => this.convention(t.params, t.ret!)).join(";");
  }

  private texts(): ClassInfo[] {
    return this.p.classes.filter(c => c.extendsClass(this.p.types.str.cls!));
  }

  private spotOf(behind: ClassInfo, index: int): string {
    const l = this.l, [it] = behind.fields, [all] = it.type.cls!.fields, f = all.type.cls!.fields[index], at = (c: ClassInfo, path: string): string => "__builtin_offsetof(" + l.struct(c) + "," + path + ")";
    if (f.type !== this.p.types.f64 || l.storedIn(f) !== "f64") return "0";
    return "(" + at(behind, l.fieldName(it)) + "!=8?0:" + behind.cid + "|(i64)" + at(all.owner, l.fieldName(all) + "." + l.fieldName(f)) + "<<32)";
  }

  /** What a guest has to know of the program that `run` has written. */
  description(runtime: string, offered: Fn[]): string {
    const engine = (name: string): ClassInfo => this.p.classNamed(name)!;
    const staged = this.p.staged!, flags = this.p.enumOf(engine("JSObject").module!.scope.get("O")!).values;
    if (!this.l.textOf(staged).startsWith("u32 cid;u16 u16 ptr ") || this.l.shapeOf(staged).order[1].name !== "$final") throw new Error("Guests count on the header");
    return [
      "root=" + this.p.libDir.slice(0, -4),
      "sources=" + sourcesOf(this.p, runtime),
      "kinds=" + this.l.kinds.length,
      "flags=" + (flags.get("Extensible")! + flags.get("Declared")!),
      "basics=#define ISOLATES " + this.p.isolates.length + "@#define BESIDE 0@#define HAS_BRAIDS " + (this.reach.fns.some(plaits) ? 2 : this.reach.fns.some(braids) ? 1 : 0) + "@" + this.aboutForks() + ",HAS_LETTERS=" + (this.seals ? 1 : 0) + ",KINDS=" + this.l.kinds.length + "};",
      ...[...HOSTED.map(engine), ...this.texts()].map(c => "class " + c.name + "=" + c.cid + " " + c.lastCid),
      ...this.texts().map(c => "layout " + c.name + "=" + this.l.textOf(c)),
      "inside=" + INSIDE.filter(each => this.p.classNamed("Loose") !== null).map(each => this.inside(engine(each.split(" ")[0]), each.split(" ").slice(1))).join("@"),
      "doors=" + this.doors(offered[0].module),
      ...offered.map(fn => fn.cName + "=" + this.convention(fn.params.map(v => v.type), fn.ret!)),
    ].join("\n");
  }

  private inside(c: ClassInfo, fields: string[]): string {
    const name = this.l.struct(c), text = this.l.typeDefs.find(each => each.includes("}" + name + ";"))!;
    const types = fields.map(each => '_Static_assert(__builtin_types_compatible_p(__typeof__(' + c.name + "_" + each.split(":")[0] + "(0))," + each.split(":")[1] + '),"");');
    const members = fields.map(each => "@#define " + c.name + "_" + each.split(":")[0] + "(o) " + this.l.member(c.field(each.split(":")[0])!, "(o)").replaceAll(this.l.struct(c.field(each.split(":")[0])!.owner), c.name));
    return text.slice(0, text.indexOf("}" + name + ";")) + "}" + c.name + ";@#define IS_" + c.name + "(o) (CID(o)-" + c.cid + "<=" + (c.lastCid - c.cid) + ")" + members.join("") + "@" + types.join("");
  }

  /** What a host can load while it runs. `entrance` returns the door. */
  guest(runtime: string, more: string, entrance: Fn, explain: Fn): [string, string] {
    const g = this.p.guest!, l = this.l;
    const mustAgree = (key: string, mine: string): void => {
      if (g.host.get(key) !== mine) throw new Error("The host has been made from other sources: " + key);
    };
    mustAgree("sources", sourcesOf(this.p, runtime + more));
    mustAgree("doors", this.doors(this.p.lib("$H").from!));
    for (const c of this.texts()) mustAgree("layout " + c.name, l.textOf(c));
    const rooms = settle(this.p, this.reach).map(v => "_Alignas(16) " + l.stored(v.type.elem!) + " r" + v.id + "[" + v.room + "];");
    const unwinding = (this.unwinding = new Unwinding(this.p, this.reach, runtime + more));
    l.hostLiterals = 0;
    this.traps.push('""', '"index out of bounds"', '""', '""');
    let offered = "";
    const links = g.host.get("links")?.split(",") ?? [];
    const linked = (name: string, type: string): string => "#define " + name + " (" + type + "guest_links[" + (links.indexOf(name) + 2) + "])\n";
    for (const fn of this.reach.fns) {
      if (!isHosted(fn)) {
        this.function(fn);
      } else if (fn.name !== "$mayFail") {
        mustAgree(fn.cName, this.convention(fn.params.map(v => v.type), fn.ret!));
        offered += g.isInBun ? linked(fn.cName, this.pointerTo(fn)) : this.signature(fn).replace("FN ", "") + ";\n#define HAS_" + fn.cName + "\n";
      }
    }
    let site = "OURS ptr host_site(Cx*cx STAYS,ptr key);OURS bool host_isAllAsLent(Cx*cx STAYS);";
    if (g.isInBun) site = linked("host_site", "(ptr(*)(Cx*,ptr))") + linked("host_isAllAsLent", "(bool(*)(Cx*))");
    const sites = [...g.sites].map(([v, name]) => "G.g" + v.id + "=host_site(cx," + l.literal(name) + ");");
    const globals = this.p.globals.map(v => l.stored(v.type) + " g" + v.id + ";" + (v.checkedInit ? "bool set" + v.id + ";" : ""));
    const roots = this.p.globals.map(v => (v.room === 0 ? l.mark("G.g" + v.id, v.type) : "")).concat([...this.cells].map(c => "MARK(clo" + c.id + ".face);"));
    const strings = this.aboutStrings(), laidOut = g.sketch.assertions(l), constants = unwinding.constants();
    const canLeave = (fn: Fn): boolean => fn.throws || unwinding.canTrap(fn);
    const room = this.p.globals.reduce<int>((n, v) => n + 48 + l.sizeOf(v.type) + (v.room === 0 ? 0 : v.room * l.sizeOf(v.type.elem!)), 64);
    const counts = [l.kinds.length, l.nextCid - 16 - g.from[1], g.declared.size, room - (room % 64)];
    const split = runtime.indexOf("//@types");
    const text = [
      "#define ADDITION\n#define GUEST " + g.from[3] + "\n#define SEES_FLOATS " + (g.seesFloats || g.isInBun ? 1 : 0) + "\n#define CID_STAGED " + STAGED,
      runtime.slice(0, split),
      l.typeDefs.join("\n"),
      "struct Own{u64 raised;" + globals.join("") + rooms.join("") + "};\nstruct Globals{ptr stack;};",
      g.host.get("basics")!.replaceAll("@", "\n"),
      strings,
      "static const char*const traps[]={" + this.traps.join(",\n") + "};\n" + (g.isInBun ? "#define IN_BUN " + (links.length + 2) : "extern const ptr literals[256];"),
      runtime.slice(split, runtime.indexOf("//@program")),
      more.slice(0, more.indexOf("//@offers")),
      constants,
      site + offered + "static void fill_sites(Cx*cx);static void explain(Cx*cx);",
      g.host.get("inside")!.replaceAll("@", "\n"),
      more.slice(more.indexOf("//@offers")),
      l.protos.join("\n"),
      [...this.declarations.values()].join("\n"),
      l.data.map(d => "static " + d.head + "=" + d.value + ";").join("\n"),
      "static ptr added[]={" + l.allLiterals(0) + "};",
      l.helpers.join("\n"),
      this.bodies.join("\n"),
      this.special.length === 0 ? "" : INTRINSICS + "\n" + this.special.join("\n"),
      "MARKERS",
      l.tracers.join("\n"),
      "static void fill_sites(Cx*cx){" + sites.join("") + "}\nEXPLAIN(" + this.fnName(explain) + ")",
      "static void mark(Cx*cx){ptr p=0;u64 size=0;" + byCalls("MARK(G.raised);" + roots.join("")) + "}",
      "static const struct Kind kinds[]={" + l.kinds.map(k => this.describe(k)).join() + "};",
      laidOut + "\n_Static_assert(sizeof(struct Own)<=" + counts[3] + ',"");',
      g.isInBun ? g.sketch.wrappers(l, canLeave) + LINKED.map((name, i) => "\nLINKED(" + name + "," + (i + 2) * 8 + ")").join("") : "",
    ].join("\n");
    const whole = g.host.get("host")! + ",{" + g.from.join() + "},{" + counts.join() + "},sizeof added/sizeof*added,kinds,added,mark," + this.fnName(entrance);
    const identity = identityOf(text + whole).replaceAll("(", "").replaceAll(")", "").replaceAll("ull", "").replace("<<32|", "_");
    const end = "\nOFFERED const struct Guest G_(guest)={" + whole + "};\nOFFERED const struct Guest*const dough_guest=&G_(guest);\nEND_OF_GUEST\nEND_OF_FUNCTIONS\n";
    return ["#define G_(name) g" + identity + "_##name\n" + text + end, g.sketch.text(l, identity, counts.map<int>((n, i) => n + g.from[i]), fn => this.conventionOf(fn), canLeave)];
  }

  private hostKinds = -1;

  /** All pieces of an addition have to agree on the numbers. */
  addKinds(): void {
    if (this.hostKinds < 0) this.hostKinds = this.l.kinds.length;
    for (const final of this.p.stages?.finals ?? new Set<int>()) this.l.cellKind(this.p.stages!.nodes[final]);
  }

  private readonly excerpt = new Excerpt();

  /** What additions cannot name, and what they need does not name either. What `once` guards is written again if it is asked for after all. */
  private forgetDefinitions(known: Known): void {
    const l = this.l, all = new Excerpt(), atoms = l.forgetLongAtoms();
    const fns = new Set<int>([...known.fns].map(fn => fn.id)), types = new Set<int>([...known.types].map(t => t.id)), classes = new Set<int>([...known.classes, ...known.distant].map(c => c.id));
    const stays = (name: string): boolean => {
      let at = 0;
      while (at < name.length && (name.charCodeAt(at) > 57 || name.charCodeAt(at) < 48)) at++;
      const what = name.slice(0, at), numbers = name.slice(at).split("_").map<int>(n => Number(n) | 0);
      if (["take_", "give_", "move_", "clear_", "blank_", "touchy_", "borrowAtOnce"].some(start => name.startsWith(start))) return false;
      if (["str", "tab", "Ttab"].includes(what)) return atoms.has(name);
      if (["S", "C", "clo"].includes(what)) return classes.has(numbers[0]);
      if (["Frame", "frameKind", "fork"].includes(what)) return fns.has(numbers[0]);
      return !["U", "I", "WS", "WU", "unbox", "drop", "intern", "borrow", "carry", "bring", "conv"].includes(what) || numbers.every(n => (what === "WS" ? classes : types).has(n));
    };
    this.takeStock(all);
    const names = [l.typeDefs.map(nameOfType), l.protos.map(nameOfHelper), [...this.declarations.keys()], l.data.map(d => d.name), l.helpers.map(nameOfHelper)];
    all.use(this.basics + " " + names.flatMap(list => list.filter(stays)).join(" "));
    const gone = new Set<string>();
    const keep = <T>(list: T[], section: Section): void => {
      const left = all.places(section);
      for (let i = 0; i < list.length; i++) if (!left.has(i)) gone.add(names[section][i]);
      list.push(...list.splice(0).filter((_, i) => left.has(i)));
    };
    keep(l.typeDefs, Section.Types);
    keep(l.protos, Section.Prototypes);
    keep(l.data, Section.Data);
    keep(l.helpers, Section.Helpers);
    l.forgetNames(gone);
    this.cells = new Set<ClassInfo>([...this.cells].filter(c => !gone.has("clo" + c.id)));
  }

  forgetAllBut(known: Known): void {
    const fns = known.fns;
    const names = new Set<string>([...fns].map(fn => this.fnName(fn)));
    this.declarations = only(this.declarations, name => names.has(name));
    this.setFirst = only(this.setFirst, fn => fns.has(fn));
    this.forTools = new Set<Fn>([...this.forTools].filter(fn => fns.has(fn)));
    this.parts = only(this.parts, g => known.globals.has(g));
    this.changes = new Map<Ins, Change>();
    for (const list of [this.bodies, this.policy, this.special, this.traps, this.l.tracers]) list.fill("").length = 0;
    this.trapByText = new Map<string, int>();
    this.whenWritten = fn => {};
    this.demand = null;
    for (let i = 0; i < this.l.data.length; i++) this.l.data[i] = new Datum(this.l.data[i].name, this.l.data[i].head, "");
    this.forgetDefinitions(known);
  }

  prepareAdditions(runtime: string): void {
    this.takeStock();
    this.l.data.fill(new Datum("", "", ""));
    const basics = this.inRows(this.basics);
    this.basics = "";
    this.excerpt.use(basics + runtime.slice(0, runtime.indexOf("//@program")) + this.audit);
    const split = runtime.indexOf("//@types");
    const [types, prototypes, declarations, externs, globals] = [0, 1, 2, 3, 5].map(section => this.excerpt.take(section));
    this.l.forgetLongTexts();
    this.literals = this.l.hostLiterals = this.l.literalCount();
    this.hostFns = this.p.fns.length;
    this.beginning = [
      "#define ADDITION",
      runtime.slice(0, split),
      types,
      basics,
      globals,
      "#define traps OF_PIECE(traps)\n#define added OF_PIECE(added)\nextern const char*const traps[];extern const ptr literals[" + this.l.hostLiterals + "];",
      runtime.slice(split, runtime.indexOf("//@program")),
      this.audit.slice(0, this.audit.indexOf("//@definitions")),
      prototypes,
      declarations,
      externs,
    ].join("\n");
  }

  /** Globals of one type that follow each other lie like an array. An addition only gets the names that it uses. */
  private inRows(basics: string): string {
    const all: string[] = [], said = new Set<number>(namesIn([basics.slice(basics.indexOf("\n")), this.audit, ...this.l.helpers].join()));
    for (const g of this.p.globals) said.add(namesIn("g" + g.id)[0]);
    let [type, count] = ["", 0];
    for (const member of basics.split(";")) {
      const at = member.indexOf(" "), its = member.slice(0, at), name = member.slice(at + 1);
      // Names with one digit are also those of variables of the nucleus.
      const isPlain = at > 0 && name.length > 2 && name === "g" + parseInt(name.slice(1)) && !its.includes("{");
      if (count > 0 && (!isPlain || its !== type)) all.push(type + " row" + all.length + "[" + count + "]"), (count = 0);
      if (!isPlain) all.push(member);
      else if (said.has(namesIn(name)[0])) this.excerpt.add(Section.Globals, name, "#define " + name + " row" + all.length + "[" + count + "]");
      if (isPlain) count++, (type = its);
    }
    return all.join(";");
  }

  private beginning = "";

  /** What comes before the text of an addition. */
  beginningOf(piece: int): string {
    return "#define OF_PIECE(name) name##" + piece + "\n" + this.beginning + "\n";
  }

  /** The identity of stages that need not be described again. What counts on that is not loaded unless they are known. */
  described: number = -1;

  /** Of what has been defined since the last time. */
  private takeStock(excerpt: Excerpt = this.excerpt): void {
    const l = this.l;
    for (const text of l.typeDefs.slice(excerpt.size(Section.Types))) excerpt.add(Section.Types, nameOfType(text), text);
    for (const text of l.protos.slice(excerpt.size(Section.Prototypes))) excerpt.add(Section.Prototypes, nameOfHelper(text), text);
    for (const [name, text] of [...this.declarations].slice(excerpt.size(Section.Functions))) excerpt.add(Section.Functions, name, text);
    for (const d of l.data.slice(excerpt.size(Section.Data))) {
      if (d.name.startsWith("str")) excerpt.addText(Section.Data, d.name, "extern " + d.head.slice(0, d.head.length - d.name.length));
      else excerpt.add(Section.Data, d.name, "extern " + d.head + ";");
    }
    for (const text of l.helpers.slice(excerpt.size(Section.Helpers))) excerpt.add(Section.Helpers, nameOfHelper(text), text);
  }

  private basics = "";
  private isAdding = false;

  private describe(k: Kind): string {
    const c = k.of === KindOf.Cell ? k.type!.cls! : null;
    const first = c?.isDeclared === true ? this.l.headerOf(c) : String(k.cid);
    return "{" + (k.words === "0" ? k.trace : "trace_words") + "," + (this.frameSizes.get(k.index) ?? String(k.size)) + "," + first + "," + k.blank + "," + (k.hides ? 1 : 0) + "," + (k.hasKeys ? 1 : 0) + "," + k.form + "," + k.words + "," + k.exact + "," + k.rows + "," + (k.hasTurns ? 1 : 0) + "," + (k.isPrivate ? 1 + +k.staysBehind : 0) + "," + (k.isRaw ? 1 : 0) + "," + k.lodge + "}";
  }

  /** What `P_fieldInOrder` goes by. */
  private fieldsInOrder(): string {
    const all = this.p.stages?.nodes.map((_, stage) => this.p.stages!.setAt(stage)) ?? [[]];
    const known = this.p.stages?.fields.slice(1) ?? [], numbers = new Map<Field, int>(known.map((f, i) => [f, i < 32767 ? i + 1 : 0]));
    const taken = [known.length + 1 + "u,0", ...known.map(f => this.l.takenBy(f))], first = all.length + 2 * taken.length;
    const heads: string[] = [];
    const entries: string[] = [];
    for (const [stage, fields] of all.entries()) {
      const goal = this.p.stages?.goals[stage];
      entries.push(this.p.stages?.finals.has(stage) === true ? String(this.l.cellKind(this.p.stages!.nodes[stage]).index) : "0");
      entries.push(goal?.isStage === true ? (goal.lastCid - STAGED) * 65536 + goal.cid - STAGED + "u" : "~0u");
      if (fields.length > 511 || first + entries.length >= 2 ** 23) throw new Error("Too many fields");
      heads.push(String((heads.length === 0 ? all.length : first + entries.length) * 512 + fields.length) + "u");
      for (const f of fields) entries.push("IN_ORDER(" + this.l.struct(f.owner) + "," + this.l.fieldName(f) + "," + (f.type.has(TK.Null) && !f.type.has(TK.Undef) ? "OR_NULL" : "OR_UNDEFINED") + "," + numbers.get(f)! + "u)");
    }
    return "const u32 in_order[]={" + heads.concat(taken).concat(entries).join() + "};";
  }

  /**
   * A piece of what a program that `run` has written can load while it runs. The last piece knows the `host` and puts all together.
   * Null if it needs more of the collector than the program has.
   */
  addition(fns: Fn[], piece: int, host: string): string | null {
    const l = this.l;
    this.addKinds();
    const kinds = l.kinds.length;
    const shared = l.data.length;
    if (this.literals !== l.literalCount()) return null;
    this.bodies.length = this.special.length = this.traps.length = 0;
    this.trapByText.clear();
    this.isAdding = true;
    [this.usableIn, this.lacking] = [0xffff, ""];
    if (host !== "") for (const g of this.p.promised.keys()) this.namesGlobal(g);
    for (const fn of fns) {
      if (fn.slot !== 0) this.declarations.set(this.fnName(fn), "#define " + this.fnName(fn) + " (" + this.pointerTo(fn) + "G.slots[" + fn.slot + "])");
      else if (fn.isElsewhere) this.declarations.set(this.fnName(fn), this.signature(fn) + ";");
      else this.function(fn);
      for (const f of fn.fills) if (f.fn.isElsewhere) this.declarations.set(this.fnName(f.fn), this.signature(f.fn) + ";");
    }
    if (l.kinds.length > kinds || l.kinds.slice(this.hostKinds).some(k => k.exact !== "0" || (k.trace !== "0" && k.words === "0"))) return null;
    if (host !== "") for (const text of this.p.texts) l.literal(text, false);
    const own = l.data.slice(shared).sort((a, b) => Number(a.name.startsWith("tab")) - Number(b.name.startsWith("tab")));
    const stages = host === "" ? 0 : (this.p.stages?.identity() ?? 0), isDescribed = stages === this.described;
    const inOrder = host === "" || isDescribed ? "const u32 in_order[1];" : this.fieldsInOrder();
    if (host === "" && fns.some(fn => fn.slot > this.slotsInCommon || fn.fills.length > 0)) return null;
    let install = host === "" ? "" : this.fillsFirst(fns);
    if (host !== "") for (const g of this.p.promised.keys()) install += "REQUIRE(" + this.isAsPromised(g) + ");";
    if (host !== "") for (const [fn, other] of this.p.instead!) install += "G.instead" + fn.id + "=" + this.fnName(other) + ";";
    const pieces: string[] = [];
    for (let i = 0; i <= piece; i++) pieces.push("piece" + i);
    const whole = [
      "extern const struct Piece " + pieces.join() + ";",
      "static " + inOrder,
      "static void install(Cx*cx){" + install + "}",
      this.p.countedOn.map(g => "extern const struct Guest " + g + ";").join("") + "static const struct Guest*const guests[]={" + this.p.countedOn.map(g => "&" + g + ",").join("") + "0};",
      "static const struct Kind more[]={" + l.kinds.slice(isDescribed ? kinds : this.hostKinds).map(k => this.describe(k)).join() + "};",
      "OFFERED const struct Addition dough_addition={" + host + ",CPU_NEEDED," + stages + "ull," + (isDescribed ? stages : (this.p.stages?.before ?? 0)) + "ull,sizeof more/sizeof*more,more,in_order,install,guests,{&" + pieces.join(",&") + ",0}};",
    ];
    const functions = this.inParts(1, Math.max(300000, this.bodies.reduce<int>((sum, text) => sum + text.length, 0) / 3)) + "\nEND_OF_FUNCTIONS\n";
    const define = (d: Datum): string => (d.name.startsWith("str") ? "static " : "REPEATED ") + d.head + "=" + d.value + ";";
    const again = new Excerpt();
    for (const d of this.brought) again.add(0, d.name, define(d));
    for (const text of this.brought.length === 0 ? [] : [functions, ...whole, ...own.map(define), l.allLiterals(l.hostLiterals)]) again.use(text);
    this.brought.push(...own);
    this.literals = l.literalCount();
    const data = [
      "#if IN_PART(1)",
      "const char*const traps[]={" + this.traps.join(",\n") + "};",
      again.used(0),
      own.map(define).join("\n"),
      "ptr added[]={" + l.allLiterals(l.hostLiterals) + "};",
      "const struct Piece piece" + piece + "={sizeof added/sizeof*added,added," + this.usableIn + "};//" + JSON.stringify(this.lacking),
      host === "" ? "" : whole.join("\n"),
      "#else\nextern const ptr added[];\n#endif",
    ].join("\n");
    l.data.length = shared;
    l.data.push(...own.filter(d => !d.name.startsWith("str")));
    this.takeStock();
    const back = again.places(0);
    const heads = [...own, ...this.brought.filter((_, i) => back.has(i))].map(d => (d.name.startsWith("str") || d.name.startsWith("tab") ? d.head : d.head + "=" + d.value));
    for (const text of [functions, ...(host === "" ? [] : whole), ...heads]) this.excerpt.use(text);
    const [types, prototypes, declarations, externs, helpers, globals] = [0, 1, 2, 3, 4, 5].map(section => this.excerpt.used(section));
    this.excerpt.release();
    return [globals, types, prototypes, declarations, externs, data, helpers, functions].join("\n");
  }

  /** The C compiler can be run on each part at the same time, with `-DPART=n`. */
  private inParts(first: int, most: number = 100000): string {
    const text: string[] = ["#if IN_PART(" + first + ")"];
    let size = 0;
    let part = first;
    const all = this.bodies.concat(this.special);
    for (let i = 0; i < all.length; i++) {
      const begins = size > 0 && size + all[i].length > most;
      if (begins) {
        text.push("#endif\n#if IN_PART(" + ++part + ")");
        size = 0;
      }
      if (i === this.bodies.length || (begins && i > this.bodies.length)) text.push(INTRINSICS);
      size += all[i].length;
      text.push(all[i]);
    }
    text.push("#endif\n//@parts " + (part + 1));
    return text.join("\n");
  }
}
