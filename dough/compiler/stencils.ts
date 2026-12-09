"use dough";
// This comes after the proof, so it is trusted. See "Woven code" in nucleus/README.md.
import { Handlers } from "./handlers.ts";
import { B, Block, Fn, Ins, Op, PK, VK, Var, successors } from "./ir.ts";
import { DISPATCH, OUTSIDE, Piece } from "./threaded.ts";
import { Rep, TK, Type, Types } from "./types.ts";

export const weaves = (fn: Fn): boolean => fn.directives.includes("use woven");
export const braids = (fn: Fn): boolean => fn.directives.includes("use braided");

/** A cloth is an address, and the loan checker only follows the first operand of `usually`. */
export function suits(ins: Ins, ts: Types): boolean {
  if (ins.name === "usually") return !ts.holdsView(ins.ty!);
  if (ins.name !== "weave" && ins.name !== "wear" && ins.name !== "unweave") return true;
  const t = (ins.dst ?? ins.args[0]).type;
  return t.kind === TK.Fn || (t.has(TK.Fn) && t.rep === Rep.Ptr);
}

/** By case: for each of `CUTS` and each unit that can name what has been computed last, and for the way to the long form. */
const FORMS = 16;
const AT_LENGTH = 15;
const MOST_TAKEN = 3;
/** As bun/cc/opt/holes.ts numbers them: only what is usual, all that needs no call, all. */
const CUTS = [16, 0, 32];
const MOST_LINES = 400;
const MOST_IN_TWINS = 60;
const FETCHES = 8;
const BEGINS = "begins each round with `anywhere` and `unitsIn`, and `anyLength` if it has bytes at hand";

const OF_LISTS = ["fixedSettled", "fixedHold", "fixedHeld"];

/** The instructions of `it = prim(it)`, ahead of which it is not looked at. None if a round does not begin with that. */
export function forgetting(h: Handlers, it: Var, prim: string): Ins[] {
  const links: Ins[] = [];
  for (let b = h.t.head; ; b = b.last().to!) {
    for (const ins of b.ins) {
      const last = links.at(-1)?.dst ?? it;
      let uses = false;
      if (ins.op !== Op.Nop) h.e.eachUse(ins, v => void (uses ||= v === last || v === it));
      if (!uses) continue;
      const isLink = (ins.op === Op.Mov || (ins.op === Op.Prim && ins.name === prim)) && (ins.a ?? ins.args[0]) === last;
      if (!isLink || (last !== it && last.uses !== 1)) return [];
      links.push(ins);
      if (ins.dst === it) return links.some(link => link.op === Op.Prim) ? links : [];
    }
    if (b.last().op !== Op.Jmp) return [];
  }
}

/** The cases of an interpreter once more, as templates for machine code and as what such code falls back on. */
export class Stencils {
  protected readonly pc: Var;
  protected readonly units: Var;
  protected readonly first: Var;
  protected readonly window: Var;
  protected readonly lists: Var[] = [];
  /** The list whose kind of element is held in a register. */
  private holds = -1;

  constructor(protected readonly h: Handlers) {
    const t = h.t;
    const isBraided = braids(h.fn);
    this.must(isBraided || (h.fn.params[0].type.cls?.fnType != null && h.fn.params[0].uses === 0), "captures nothing, and is only called as a value");
    const before = t.blocks.filter(b => t.of(b) === DISPATCH).flatMap(b => b.ins.filter(ins => ins.op !== Op.Nop));
    const read = before.findLast(ins => ins.op === Op.Load && this.leadsTo(ins.dst!, t.decoder.a!));
    this.must(read?.place?.projs.length === 1, "chooses by a unit");
    this.units = read!.place!.base;
    this.pc = h.e.origin(read!.place!.projs[0].index!);
    const stays = (v: Var, from: string): boolean =>
      t.passed.includes(v) && !t.changing.has(v) && v.defs === 1 && this.madeBy(v) === from;
    this.must(
      (isBraided ? stays(this.units, "units") : t.passed.includes(this.units) && this.units.defs === 2) && h.e.l.stored(this.units.type.elem!) === "u16" && t.passed.includes(this.pc),
      "gets its units from `units`",
    );
    const windows = t.passed.filter(v => (isBraided ? v.type.name === "Window" && t.changing.has(v) : stays(v, "windowAt")));
    const handed = [...t.passed, ...t.shared].filter(v => v !== this.pc && v !== this.units && v.type.kind !== TK.Slice && before.some(ins => ins.dst === v));
    this.must(windows.length === 1 && handed.length === 1 && t.passed.includes(handed[0]), "has one window, and reads one unit ahead");
    this.window = windows[0];
    this.first = handed[0];
    this.must(this.unitIn(this.first) === 1 && !this.leadsTo(this.first, t.decoder.a!) && this.first.defs === 1, "reads one unit ahead");
    this.must(isBraided || !t.passed.some(v => v.type.kind === TK.Slice), "keeps no part of a buffer from one case to the next");
    this.checkTests(before);
    this.checkWear();
    this.findLists();
  }

  private madeBy(v: Var): string {
    const def = this.h.e.origin(v).def;
    return def?.name === "atLeast" && braids(this.h.fn) ? this.madeBy(def.args[0]) : (def?.name ?? "");
  }

  protected must(holds: boolean, what: string): void {
    if (!holds) this.h.e.p.fail("weave", "What can be woven " + what, this.h.fn.module, this.h.fn.pos);
  }

  private leadsTo(v: Var, to: Var): boolean {
    const def = to.defs === 1 ? to.def : null;
    return v === to || (def !== null && [def.a, def.b, ...def.args].some(it => it !== null && this.leadsTo(v, it)));
  }

  private forgetting(it: Var, prim: string): Ins[] {
    const links = forgetting(this.h, it, prim);
    this.must(links.length > 0, BEGINS);
    return links;
  }

  /** What is tested ahead of the `switch` only depends on the place and on how many units there are, so it can be tested beforehand. */
  private checkTests(before: Ins[]): void {
    const [known, read] = [new Set<Var>([this.pc, this.units]), new Set<Var>()];
    const links = this.forgetting(this.pc, "anywhere");
    if (!braids(this.h.fn)) links.push(...this.forgetting(this.units, "units"));
    for (const v of this.h.t.passed) if (v.type.kind === TK.Slice) links.push(...this.forgetting(v, "anyLength"));
    for (const ins of before.filter(it => !links.includes(it))) {
      let isRead = false;
      this.h.e.eachUse(ins, v => {
        this.must(v.kind === VK.Const || known.has(v) || read.has(v), "only looks at its units ahead of the `switch`");
        isRead ||= read.has(v);
      });
      const isTest = ins.op === Op.Br || ins.checked || ins.place !== null;
      this.must(ins === this.h.t.decoder || !(isRead && isTest), "does not test its units ahead of the `switch`");
      this.must(
        ins.dst !== this.pc &&
          (ins.op <= Op.Load || ins.op === Op.Len || ins.op >= Op.FactDef || this.h.e.isPure(ins) || ins.op === Op.Bin),
        "does nothing ahead of the `switch`",
      );
      if (ins.dst !== null) (isRead || ins.op === Op.Load ? read : known).add(ins.dst);
    }
  }

  private checkWear(): void {
    const seen = new Set<Block>([this.h.t.blocks[0]]);
    for (const b of seen) {
      const set = b.ins.findIndex(ins => ins.dst === this.units);
      for (const ins of b.ins.slice(0, set < 0 ? b.ins.length : set)) {
        this.must(ins.op !== Op.Prim || ins.name !== "wear", "has its units before `wear` looks at them");
        if (ins.handler !== null) seen.add(ins.handler);
      }
      if (set < 0) successors(b.last(), next => void seen.add(next));
    }
  }

  /** Nothing is known of them, as nothing else mentions them. */
  private findLists(): void {
    const t = this.h.t;
    const [mentions, holding, lasting] = [new Map<Var, int>(), new Set<Var>(), [...t.passed, ...t.shared]];
    for (const ins of t.blocks.flatMap(b => b.ins.filter(it => it.op === Op.Prim && OF_LISTS.includes(it.name)))) {
      let v = ins.args[0];
      while (!lasting.includes(v) && v.defs === 1 && v.uses === 1 && v.def!.op === Op.Mov) v = v.def!.a!;
      mentions.set(v, (mentions.get(v) ?? 0) + 1);
      if (ins.name !== "fixedSettled") holding.add(v);
    }
    for (const [v, count] of [...mentions].sort(([a], [b]) => a.id - b.id)) {
      this.must(lasting.includes(v) && !t.changing.has(v) && v.uses === count && !v.addressed, "only gives such a list to `sewn`");
      const ts = this.h.e.p.types;
      this.must(
        v.type.elem!.kind > TK.F32 && v.type.elem!.kind !== TK.Struct && ts.isCopy(v.type.elem!) && !ts.holdsView(v.type.elem!) && !ts.holdsSecret(v.type.elem!),
        "has lists of what can be copied",
      );
      this.must(
        this.h.e.l.sizeOf(v.type.elem!) === 8 && this.lists.every(it => this.kindOf(it) !== this.kindOf(v)),
        "has lists of different words",
      );
      this.lists.push(v);
    }
    this.must(this.lists.length <= 5 && holding.size <= 1, "has at most five lists, and holds what is like the elements of one");
    this.holds = this.lists.findIndex(v => holding.has(v));
  }

  private kindOf(list: Var): int {
    return this.h.e.l.fixedKind(list.type.elem!).index;
  }

  /** Which unit of the instruction it is, or -1. */
  private unitIn(v: Var): int {
    const def = this.h.e.origin(v).def;
    if (def?.op !== Op.Load || def.place!.base !== this.units || def.place!.projs[0].kind !== PK.Index) return -1;
    const sum = this.h.e.origin(def.place!.projs[0].index!).def;
    return sum?.op === Op.Bin && this.h.e.origin(sum.a!) === this.pc && sum.b!.kind === VK.Const ? sum.b!.num | 0 : -1;
  }

  /** What takes the first may hand it on, so it writes no register by another name. */
  private reads(p: Piece, unit: int): boolean {
    const isIt = (ins: Ins): boolean =>
      ins.op === Op.Load && ins.place!.base === this.window && this.unitIn(ins.place!.projs[0].index!) === unit;
    const isStack = (t: Type): boolean => t.name === "Stack" || t.name === "Window";
    const goesAround = (ins: Ins): boolean =>
      ins.op === Op.Store
        ? ins.place!.base !== this.window && ins.place!.projs.some(s => isStack(s.from))
        : ins.op === Op.Prim && ins.args.some((v, i) => isStack(v.type) && (ins.cases.at(i) ?? 0) !== 0);
    const all = this.h.t.blocks.filter(b => this.h.t.pieces[this.h.t.of(b)] === p).flatMap(b => b.ins.slice());
    return all.some(isIt) && !(unit === 1 && all.some(goesAround));
  }

  private isStraight(p: Piece): boolean {
    return !this.h.t.calls(p) && this.h.t.blocks.every(b => this.h.t.pieces[this.h.t.of(b)] !== p || b.last().op === Op.Jmp);
  }

  /** It boxes a number, or shifts. */
  private gainsByTwin(p: Piece): boolean {
    const shifts = (ins: Ins): boolean => ins.op === Op.Bin && ins.sub >= B.Shl && ins.sub <= B.UShr && ins.b!.kind !== VK.Const;
    if (p.lines.some(it => it.replaceAll("unbox_f64(", "").includes("box_f64("))) return true;
    return this.h.t.blocks.some(b => this.h.t.pieces[this.h.t.of(b)] === p && b.ins.some(shifts));
  }

  private needsFirst(p: Piece): boolean {
    let isUsed = [...p.exits.values()].some(to => !this.h.isOutside(to));
    for (const b of this.h.t.blocks) {
      if (this.h.t.pieces[this.h.t.of(b)] === p || this.h.isOutside(b))
        for (const ins of b.ins) this.h.e.eachUse(ins, v => void (isUsed ||= v === this.first));
    }
    return isUsed;
  }

  /** It leaves the loop at once. */
  private ends(p: Piece): boolean {
    const t = this.h.t;
    let goesOn = t.calls(p) || p.exits.size === 0;
    for (const b of t.blocks) if (t.pieces[t.of(b)] === p) successors(b.last(), to => void (goesOn ||= to === t.head));
    return !goesOn && [...p.exits.values()].every(to => to !== null && this.h.isOutside(to) && to.ins[0].op !== Op.Catch);
  }

  /** They are in registers while the interpreter runs, and in the structure while woven code does. */
  private get moved(): Var[] {
    return this.h.t.passed.filter(v => ![this.pc, this.units, this.first, this.window, ...this.lists].includes(v));
  }

  get fields(): string {
    const type = (v: Var): string => (v.type.kind === TK.Int ? "i64" : this.h.e.l.local(v.type));
    return "const struct Cloth*cloth;" + (this.holds < 0 ? "" : "i64 held;") + [this.window, ...this.moved].map(v => `${type(v)} s${v.id};`).join("");
  }

  /** What the interpreter itself needs. */
  ahead(decoding: string, selector: string): string {
    const { name, result, params } = this.h;
    const fits = `IS_WOVEN(w_)&&c_->loom==&${name}_loom`;
    return [
      `#ifdef __STENCILS__\nextern const struct Loom ${name}_loom;static CASE ${result} ${name}_resume${params};`,
      `static const ${name}_case ${name}_resumes[]={[0 ... 255]=${name}_resume};`,
      redefined("WEAR(c)", `({ptr w_=c;const struct Cloth*c_=CLOTH_OF(w_);if(${fits}){S->cloth=c_;cases=${name}_resumes;}})`) + "\n#endif",
    ].join("\n");
  }

  private get params(): string {
    return `(i64 given,Cx*cx,ptr v${this.window.id},i64 spare,u64 latest,i64 v${this.pc.id},i64 v${this.first.id})`;
  }

  private along(latest: string = "none", place: string = "v" + this.pc.id, unit: string = "(i64)none"): string {
    return `((i64)none,cx,v${this.window.id},${this.holds < 0 ? "(i64)none" : "spare"},(u64)${latest},${place},${unit})`;
  }

  private head(name: string): string {
    return `NOINLINE CASE ${this.h.result} ${name}${this.params}`;
  }

  private get shed(): string {
    return `if(leaves)JUMP return ${this.h.name}_shed${this.along()};`;
  }

  private get trap(): string {
    return redefined("trap(n)", `JUMP return ${this.h.name}_trapw(n,cx,v${this.window.id},(i64)none,(u64)none,(i64)none,(i64)none)`);
  }

  /** What is in the structure while woven code runs. */
  private get far(): Var[] {
    return [...this.moved, ...this.h.t.shared.filter(v => !this.lists.includes(v))];
  }

  private get again(): string {
    return `${this.shed}JUMP return __onward_${this.h.name}${this.along()};`;
  }

  write(decoding: string, selector: string): string {
    const text = ["#ifdef __STENCILS__", ...this.atLength(decoding, selector), ...this.templates(decoding)];
    for (const it of ["CLOTH", ...[...this.moved, ...this.lists].map(v => "v" + v.id)]) text.push("#undef " + it);
    for (const v of this.lists) text.push("#undef YARN_" + this.kindOf(v));
    for (const it of "WEAR SETTLED SELDOM UNITS EARLY USUALLY ALIKE HOLD_ON HELD IS_I32".split(" ")) text.push(redefined(it, "PLAIN_" + it));
    return text.join("\n") + "\n#endif";
  }

  /** What woven code falls back on. It is part of the program, and finds its way back by the place. */
  private atLength(decoding: string, selector: string): string[] {
    const { t, name, result, run, exits } = this.h;
    const [pc, units, first, window] = [this.pc, this.units, this.first, this.window].map(v => "v" + v.id);
    const begin = `{AMONG;bool leaves=0,steps=0;ptr unused,${units}=S->cloth->units;`;
    const text = [`typedef CASE ${result}(*${name}_woven)${this.params};`];
    for (const it of [`__onward_${name}`, `${name}_step`, `${name}_shed`]) text.push(this.head(it) + ";");
    for (const it of [...run.map(p => this.h.at(p)), ...exits.map(label => `${name}_${label}`)]) text.push(this.head(it + "w") + ";");
    const atFirst = this.holds < 0 ? "" : `i64 spare=SETTLED_IN(i64,S->cloth->lists[${this.holds}],0);`;
    const stored = [this.window, ...this.moved].map(v => `S->s${v.id}=v${v.id};`).join("");
    text.push(`static CASE ${result} ${name}_resume${this.h.params}{AMONG;${stored}${atFirst}JUMP return __onward_${name}${this.along()};}`);
    text.push(redefined("HOLD_ON(x)", "(spare=(i64)(x))"), redefined("HELD(T,a)", "((T)spare)"));
    for (const v of this.moved) text.push(this.h.macroFor(v));
    for (const [i, v] of this.lists.entries()) text.push(redefined("v" + v.id, "unused"), `#define YARN_${this.kindOf(v)} ${i}`);
    text.push(redefined("ALONG", this.along("none", pc, first)), `COLD CASE ${result} ${name}_trapw${this.params}{AMONG;trap(given);}`);
    text.push(
      this.trap,
      redefined("WEAR(c)", "(leaves=(c)!=(ptr)&CLOTH->clo)"),
      redefined("CLOTH", "S->cloth"),
      redefined("STEP", "(steps=1)"),
    );
    const [keep, recall] = this.holds < 0 ? ["", ""] : ["S->held=spare;", "spare=S->held;"];
    const called = "OFTEN(IS_WOVEN(c),.9)?((T)__bare(CLOTH_OF(c)->entry))args:((T)__bare(((struct Clo*)c)->code))args";
    text.push(redefined("ALIKE(T,c,args)", `({${keep}__typeof(((T)0)args)r_=${called};${window}=S->s${this.window.id};${recall}r_;})`));
    text.push(redefined("SETTLED(T,K,a,i)", "SETTLED_IN(T,S->cloth->lists[YARN_##K],i)"));
    const found = `u32 d_=(u64)${pc}<CLOTH->count?CLOTH->doors[${pc}]:0;if(UNLIKELY(!d_)||steps)JUMP return ${name}_step${this.along()};`;
    const door = `{${found}JUMP return ((${name}_woven)DOOR((char*)CLOTH->doors+d_))${this.along()};}`;
    text.push(this.head(`__onward_${name}`) + begin + door + "}", redefined("ONWARD", `{${this.shed}${door}}`));
    const real = this.h.table.slice(0, 256).map(p => this.h.at(p) + "w");
    text.push(`static const ${name}_woven ${name}_long[]={${real.join()}};`);
    const decoded = begin + this.h.localsOf() + decoding;
    text.push(`${this.head(name + "_step")}${decoded}JUMP return ${name}_long[${selector}]ALONG;}`);
    const now = (v: Var): string => (this.lists.includes(v) ? `CLOTH->lists[${this.lists.indexOf(v)}]` : "v" + v.id);
    const lists = this.lists.map(v => (t.shared.includes(v) && this.h.isKept(v) ? `S->s${v.id}=${now(v)};` : "")).join("");
    const plain = `(none,cx,${t.passed.map(now).join()},${name}_cases)`;
    text.push(`${this.head(name + "_shed")}${decoded}${lists}JUMP return ${name}_cases[${selector}]${plain};}`);
    for (const p of run) {
      text.push(`${this.head(this.h.at(p) + "w")}${begin}${this.h.localsOf(p)}\n${p.lines.join("\n")}\n${this.h.endsOf(p, "w")}}`);
    }
    text.push(redefined("ONWARD", "continue;"));
    for (const label of exits) {
      text.push(
        this.h.outside(this.head(`${name}_${label}w`) + begin, [], this.far, false, this.again, `goto ${label};\n${this.h.behind}`),
      );
    }
    const admits = `static bool ${name}_admits(ptr ${units},i64 ${pc}){i64 ${first};${this.h.localsOf()}${decoding}return 1;}`;
    return [...text, redefined("trap(n)", "return 0"), admits];
  }

  private templates(decoding: string): string[] {
    const { t, name, result, table, formal, actual } = this.h;
    const [pc, units, first, window] = [this.pc, this.units, this.first, this.window].map(v => "v" + v.id);
    const text = [redefined("CLOTH", "((const struct Cloth*)__hole10)"), redefined("SELDOM(n)", "__seldom##n()")];
    text.push(redefined("SETTLED(T,K,a,i)", "((T)GLUED(__listed,YARN_##K)(i))"), redefined("USUALLY(x,c)", "c"), redefined("STEP", "0"));
    text.push(redefined("IS_I32", "IS_TAGGED"));
    const [all, twins] = [new Map<int, string>(), new Set<string>()];
    const named = (place: int, takes: int): string => {
      all.set(place, `__stencil${takes}_${name}_${place}`);
      return `${this.head(all.get(place)!)}{AMONG;bool leaves=0;ptr unused,${units}=__hole9-8;`;
    };
    const decode = `\n${redefined("trap(n)", "__builtin_unreachable()")}\n${pc}=(i64)__hole8;${decoding}\n${this.trap}\n`;
    const next = `JUMP return __onward_${name}${this.along(`WINDOW(u64,${window})[${first}]`)};`;
    for (const [i, p] of table.entries()) {
      const same = table.indexOf(p);
      for (let k = 0; k < FORMS && same < i; k++) if (all.has(same * FORMS + k)) all.set(i * FORMS + k, all.get(same * FORMS + k)!);
      if (same < i) continue;
      const cuts = this.isStraight(p) ? 1 : CUTS.length;
      for (let form = 0; form < cuts * (MOST_TAKEN + 1); form++) {
        const k = form % (MOST_TAKEN + 1);
        if ((k > 0 && (p.lines.length > MOST_LINES || !this.reads(p, k))) || (i > 255 && cuts > 1 && form <= MOST_TAKEN)) continue;
        const given = k === 0 ? "" : `__holds(&WINDOW(u64,${window})[(u64)__hole${k}],latest);\n`;
        const [head, body] = [named(i * FORMS + form, k + CUTS[form >> 2]), `${decode}${given}${p.lines.join("\n")}\n`];
        text.push(redefined("ONWARD", this.ends(p) ? "continue;" : `{${this.shed}${next}}`));
        if (this.ends(p))
          text.push(this.h.outside(head, p.vars, this.far, false, this.again, `if(__never1())${next}${body}${this.h.behind}`));
        else text.push(head + this.h.localsOf(p) + body + this.h.endsOf(p, "w") + "}");
        if (this.ends(p) || p.lines.length > MOST_IN_TWINS || !this.gainsByTwin(p)) continue;
        const it = all.get(i * FORMS + form)!;
        twins.add(it);
        text.push("#ifndef __aarch64__", `TARGET(",avx2,bmi,bmi2,lzcnt")${text.at(-1)!.replace(it, it + "t")}`, "#endif");
      }
      if (i < 256)
        text.push(
          `${named(i * FORMS + AT_LENGTH, 0)}${this.h.localsOf()}${decode}JUMP return ${this.h.at(p)}w${this.needsFirst(p) ? " ALONG" : this.along()};}`,
        );
    }
    const last = table.length * FORMS;
    text.push(`${named(last, 0)}${this.h.localsOf()}${decode}JUMP return ${name}_step${this.along()};}`);
    text.push(`${named(last + 1, FETCHES)}${this.h.localsOf()}${decode}${pc}++;${next}}`);

    text.push("#undef trap", redefined("UNITS(a)", "(__hole9-8)"), redefined("EARLY(k,x)", "((u16)(u64)__hole##k)"));
    text.push(redefined("WEAR(c)", "0"), redefined("ONWARD", "continue;"));
    const start = `JUMP return __onward_${name}${this.along("none", "(i64)__hole8+1")};`;
    const enter = `S->cloth=CLOTH;S->s${this.window.id}=${window};if(!${pc})${start}${this.again}`;
    const spare = this.holds < 0 ? "" : `i64 spare=__listed${this.holds}((u64)__hole3);`;
    const type = `(OURS ${result}(*)${formal})`;
    const entry = `NOINLINE OURS ${result} __stencil0_${name}${formal}{ptr none,unused;bool leaves=0;${spare}__opens(ABOVE(*S));`;
    const otherwise = `if(__never())JUMP return (${type}__bare(${name}_bare))${actual.replace("p" + this.h.fn.params[0].id, "none")};`;
    const near = [this.pc, this.units, this.first, this.window];
    text.push(this.h.outside(entry + otherwise, near, this.far, true, enter, t.pieces[OUTSIDE].lines.join("\n")));
    const bare = `CLOTH_OF(p${this.h.fn.params[0].id})->entry`;
    text.push(`static OURS ${result} ${name}_worn${formal}{return (${type}__bare(${bare}))${actual};}`);
    text.push(`static const struct Stencil*const ${name}_stencils[]={${[...all].map(([at, it]) => `[${at}]=(ptr)${it}`).join()}};`);
    const best = [...all].map(([at, it]) => `[${at}]=(ptr)${twins.has(it) ? `BY_MACHINE(${it}t,${it})` : it}`);
    text.push(`static const struct Stencil*const ${name}_twins[]={${best.join()}};`);
    const kinds = this.lists.map(v => this.kindOf(v) + 1).join();
    const loom = `{${last + 2},${name}_stencils,(ptr)__stencil0_${name},${name}_admits,${name}_worn,{${kinds}},.twins=${name}_twins}`;
    return [...text, `const struct Loom ${name}_loom=${loom};`];
  }
}

export function redefined(macro: string, as: string): string {
  return `#undef ${macro.split("(")[0]}\n#define ${macro} ${as}`;
}
