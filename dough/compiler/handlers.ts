"use dough";
import type { Emitter } from "./emit.ts";
import { Block, Fn, Ins, Op, VK, Var } from "./ir.ts";
import { braids } from "./stencils.ts";
import { DISPATCH, OUTSIDE, Piece, Threading } from "./threaded.ts";
import { TK, Type } from "./types.ts";

/** With an index, the C compiler may lose sight of where an address comes from. */
function hasRoom(t: Type): boolean {
  return t.room > 0 || (t.kind === TK.Struct && t.cls!.fields.some(f => hasRoom(f.type))) || t.members.some(hasRoom);
}

const LOOKS = ["tail", "stackIsLow", "isOpen", "isNested"];

/** An interpreter for a C compiler that can be made to turn calls into jumps. */
export class Handlers {
  readonly name: string;
  readonly result: string;
  readonly cases: Piece[];
  /** By what the `switch` looks at. */
  readonly table: Piece[] = [];
  /** The labels outside to which cases go. */
  readonly exits: string[] = [];
  /** What is outside, without what only comes first. */
  behind = "";
  restarts = new Set<Block>();

  constructor(
    readonly e: Emitter,
    readonly fn: Fn,
    readonly t: Threading,
  ) {
    const l = e.l;
    t.place(
      (ins, visit) => e.eachUse(ins, visit),
      fn.params,
      v =>
        v.addressed || v.zeroed || v.type.kind === TK.F64 || v.type.kind === TK.F32
          ? 0
          : v.type.kind === TK.Slice
            ? 2
            : l.isAggregate(v.type)
              ? 0
              : 1,
    );
    this.name = e.fnName(fn);
    this.result = e.result(fn.ret!);
    this.cases = t.pieces.slice(DISPATCH + 1);
    for (let i = 0; i <= t.decoder.a!.type.hi; i++) {
      const at = t.decoder.cases.indexOf(i);
      this.table.push(t.pieces[t.of(at < 0 ? t.decoder.other! : t.decoder.targets[at])]);
    }
    for (const p of this.cases)
      for (const [label, to] of p.exits) if (this.isOutside(to) && !this.exits.includes(label)) this.exits.push(label);
  }

  /** Without those that can only be woven. */
  get run(): Gc<Piece[]> {
    return this.cases.filter(p => this.table.indexOf(p) < 256);
  }

  isOutside(to: Block | null): boolean {
    return to === null || this.t.of(to) === OUTSIDE;
  }

  /** `starts`, `ends`: where the lines of each block are in `out`. */
  divide(out: string[], starts: int[], ends: int[], loopClosedAt: int): void {
    const t = this.t;
    const outside = t.pieces[OUTSIDE].lines;
    const goesInPlace = (p: Piece, ins: Ins): boolean => braids(this.fn) && ins.op === Op.Call && !ins.fn!.usesCx && this.table.indexOf(p) > 255;
    const restarts = (this.restarts = t.restarts(ins => LOOKS.includes(ins.name) || this.e.isPure(ins), goesInPlace));
    let first = 0;
    for (let i = 0; i < t.blocks.length; i++) {
      const lines = out.slice(starts[i], i + 1 < starts.length ? starts[i + 1] : out.length);
      const isLastOfLoop = t.of(t.blocks[i]) > DISPATCH && (i + 1 === starts.length || t.blocks[i + 1].order >= t.head.loopEnd);
      const cut = !isLastOfLoop ? lines.length : (t.blocks[i].order < t.head.loopEnd ? loopClosedAt : ends[i]) - starts[i];
      const p = t.pieces[t.of(t.blocks[i])];
      if (t.blocks[i].order === t.firstAround) first = outside.length;
      if (restarts.has(t.blocks[i]))
        p.quick.push(lines[0], "JUMP return " + this.at(p) + "s ALONG;", ...lines.slice(ends[i] - starts[i], cut));
      else if (p.hasQuickForm) p.quick.push(...lines.slice(0, cut));
      if (t.of(t.blocks[i]) !== DISPATCH) p.lines.push(...lines.slice(0, cut));
      else if (t.blocks[i] === t.head) outside.push(out[starts[i]], "for(;;){", "ENTER");
      outside.push(...lines.slice(cut));
    }
    this.behind = outside.slice(first).join("\n");
  }

  at(p: Piece): string {
    return this.name + "_" + p.head.order;
  }

  /** `form` is put behind the names of the functions to which it goes. */
  endsOf(p: Piece, form: string): string {
    let text = "";
    for (const [label, to] of p.exits) {
      text +=
        label +
        ":;JUMP return " +
        (this.isOutside(to) ? this.name + "_" + label : this.at(this.t.pieces[this.t.of(to!)])) +
        form +
        " ALONG;";
    }
    return text;
  }

  localsOf(...pieces: Piece[]): string {
    return this.e.declare(
      [...new Set([...pieces, this.t.pieces[DISPATCH]])].flatMap(p => p.vars.slice()),
      v => this.e.initial(v),
    );
  }

  get formal(): string {
    return (
      "(" + (this.fn.usesCx ? ["Cx*cx STAYS"] : []).concat(this.fn.params.map(v => this.e.passed(v.type) + " p" + v.id)).join(",") + ")"
    );
  }

  get actual(): string {
    return "(" + (this.fn.usesCx ? ["cx"] : []).concat(this.fn.params.map(v => "p" + v.id)).join(",") + ")";
  }

  /** Where a variable is that no function has for itself. A copy of a constant is fetched again. */
  placeOf(v: Var): string {
    const first = this.e.origin(v);
    const from =
      first.defs === 1 && first.type === v.type && !v.addressed && first.def?.op === Op.Load && first.def.place!.isVar()
        ? first.def.place!.base
        : null;
    return from !== null && this.e.stays(from) ? "G.g" + from.id : "S->s" + v.id;
  }

  isKept(v: Var): boolean {
    return this.placeOf(v)[0] === "S";
  }

  macroFor(v: Var): string {
    return "#define v" + v.id + " (" + this.placeOf(v) + ")";
  }

  /** What is outside works on variables. `far` are otherwise in the structure, and are put there by `ENTER`, which then does `enter`. */
  outside(head: string, near: Var[], far: Var[], begins: boolean, enter: string, body: string): string {
    const { e, t } = this;
    const loose = far.filter(v => !v.addressed && !v.zeroed);
    const matters = (v: Var): boolean => this.isKept(v) && t.isLive(v, (ins, visit) => e.eachUse(ins, visit));
    const back = loose.filter(v => (begins || t.changing.has(v)) && matters(v)).map(v => `S->s${v.id}=v${v.id};`);
    let text = loose.map(v => `#undef v${v.id}\n`).join("") + `#undef ENTER\n#define ENTER {${back.join("")}${enter}}\n${head}`;
    const later = (v: Var): string => (loose.includes(v) ? "=" + this.placeOf(v) : v.kind === VK.Param ? "" : e.initial(v));
    const vars = [...t.pieces[OUTSIDE].vars, ...t.pieces[DISPATCH].vars, ...near, ...loose];
    text += e.declare(vars, v => (begins ? e.initial(v) : later(v)));
    for (const v of far) {
      if (!begins || loose.includes(v) || e.initial(v) === "") continue;
      text += `v${v.id}${v.kind === VK.Param ? e.initial(v) : "=" + e.l.zero(v.type)};`;
    }
    return `${text}\n${body}\n}` + loose.map(v => "\n" + this.macroFor(v)).join("");
  }

  get params(): string {
    const type = (v: Var): string => (v.type.kind === TK.Int ? "i64" : this.e.l.local(v.type));
    const all = this.t.passed.map(v => (v.type.kind === TK.Slice ? `,ptr p${v.id},u64 n${v.id}` : `,${type(v)} v${v.id}`));
    return `(struct ${this.name}_state*given,Cx*cx${all.join("")},const void*cases)`;
  }

  /** Ahead of the names of macros. */
  private get kind(): string {
    return braids(this.fn) ? "LOOSE_" : "";
  }

  get begin(): string {
    const slices = this.t.passed.filter(v => v.type.kind === TK.Slice);
    return `${this.params}{${this.kind}AMONG;` + slices.map(v => `Sl v${v.id}={p${v.id},n${v.id}};`).join("");
  }

  private either(braided: string, plain: string): string {
    return braids(this.fn) ? `\n#ifdef __BRAIDS__\n${braided}\n#else\n${plain}\n#endif\n` : plain;
  }

  write(decoding: string, selector: string, fields: string, more: string): string {
    const { e, t, name, result, params, begin, kind } = this;
    const known = `cases=${name}_cases;`;
    const others = t.passed.map(v => (v.type.kind === TK.Slice ? `,v${v.id}.p,v${v.id}.len` : ",v" + v.id)).join("");
    const state = `struct ${name}_state`;
    const shared = [...t.shared].sort((a, b) => (e.l.sizeOf(a.type) % 8) - (e.l.sizeOf(b.type) % 8));
    for (const v of shared.filter(it => this.isKept(it))) fields += `${v.addressed ? e.l.stored(v.type) : e.l.local(v.type)} s${v.id};`;
    const text = [`${state}{${fields}};`, `typedef CASE ${result}(*${name}_case)${params};`];
    text.push(`#define S ${kind}STATE(${state},${shared.some(v => v.addressed || e.l.sizeOf(v.type) > 16 || hasRoom(v.type)) ? 1 : 0})`, `#define ALONG (${kind}PASSED,cx${others},cases)`);
    for (const v of shared) text.push(this.macroFor(v));
    text.push(`COLD CASE ${result} ${name}_trap${params}{${kind}AMONG;trap((i64)given);}`);
    text.push(`#define trap(n) JUMP return ${name}_trap((ptr)n,cx${others},cases)`);
    const [real, run] = [this.table.slice(0, 256), this.run];
    for (const it of [...run.map(p => this.at(p)), ...this.exits.map(label => `${name}_${label}`)]) {
      text.push(`static CASE ${result} ${it}${params};`);
    }
    text.push(`static const ${name}_case ${name}_cases[]={${real.map(p => this.at(p)).join()}};`, more);
    const chosen = `return ((const ${name}_case*)cases)[${selector}]ALONG;`;
    text.push(`#undef ONWARD\n#define ONWARD {${kind === "" ? "" : "LOOSE(TURNS,)"}${decoding}JUMP ${chosen}}`);
    for (const p of run) {
      const [head, locals, ends] = [`CASE ${result} ${this.at(p)}`, begin + this.localsOf(p), this.endsOf(p, "")];
      text.push(`NOINLINE ${head}${p.hasQuickForm ? "s" : ""}${locals}${t.calls(p) ? this.either("", known) : ""}\n${p.lines.join("\n")}\n${ends}}`);
      if (p.hasQuickForm) text.push(`static ${head}${locals}\n${p.quick.join("\n")}\n${ends}}`);
    }
    text.push("#undef trap\n#undef ONWARD\n#define ONWARD continue;");
    for (const label of this.exits) {
      const head = `NOINLINE CASE ${result} ${name}_${label}${begin}${this.either("__loose1();", "")}${known}`;
      text.push(this.outside(head, [], t.shared, false, `${decoding}JUMP ${chosen}`, `goto ${label};\n${this.behind}`));
    }
    const entrance = `${kind}ENTRANCE(${[result, name, this.formal, this.actual].join()}){${kind}OPENED(${state});const void*${known}`;
    const plain = `${decoding}JUMP_IN ${chosen}`;
    if (kind !== "") text.push(this.either(`#define BEGIN return ${name}_first ALONG;`, "#define BEGIN " + plain));
    text.push(this.outside(entrance, t.passed, t.shared, true, kind === "" ? plain : "BEGIN", t.pieces[OUTSIDE].lines.join("\n")));
    return text.join("\n");
  }

  get end(): string {
    return ["S", "ALONG", "BEGIN", ...this.t.shared.map(v => "v" + v.id)].map(it => "#undef " + it).join("\n");
  }
}
