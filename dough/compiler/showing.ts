"use dough";
import { Fn, Var } from "./ir.ts";
import { Kind, KindOf, Layout } from "./layout.ts";
import { ClassInfo, Field, Rep, TK, Type } from "./types.ts";

/** What the tasks of a crew can load of what they have not made. */
export class Sight {
  readonly keys = new Set<int>();
  readonly globals = new Set<Var>();
  /** Nothing is loaded from their instances. */
  readonly passed = new Set<ClassInfo>();
  /** The types of what `$show` is given. */
  readonly shown: Type[] = [];
  constructor(
    readonly index: int,
    /** Of the task. */
    readonly type: Type,
    readonly work: Fn,
  ) {}

  /** In `shown_by`. */
  placeOf(t: Type): int {
    return this.index * 2 + (this.shown.includes(t) ? this.shown.indexOf(t) : this.shown.push(t) - 1);
  }

  /** What refers to these need not have come through the field. */
  follows(f: Field): boolean {
    return f.isTail || f.owner.isStage || this.keys.has(f.key);
  }
}

/** It is assigned again, or in parts. */
export function canChange(l: Layout, g: Var): boolean {
  return !g.own || !l.ts.isCopy(g.type) || g.type.has(TK.Struct) || g.type.room > 0;
}

/** Writes the functions that go through it. */
class Showing {
  private readonly text: string[] = [];
  private readonly heads: string[] = [];

  constructor(
    private readonly l: Layout,
    private readonly sight: Sight,
  ) {}

  private fields(of: string, c: ClassInfo): string {
    return this.l.shapeOf(c).order.map(f => (this.sight.follows(f) ? this.value(of + this.l.fieldName(f), f.type) : "")).join("");
  }

  private value(e: string, t: Type): string {
    const l = this.l;
    if (!l.ts.holdsAddress(t) || t === l.ts.atom) return "";
    if (t.room > 0) return this.rowsOf(t.elem!) === "0" ? "" : this.rowsOf(t.elem!) + "(cx," + e + ".p," + t.room + ");";
    if (t.kind === TK.Typed) return "show_owned(cx," + e + ".p,0,0);";
    if (t.kind === TK.Box) return "show_owned(cx," + e + ",1," + this.rowsOf(t.elem!) + ");";
    if (t.kind === TK.Ref) return this.unlessIdle(e, t) + "show_pinned(cx," + e + "," + this.pinned(t.elem!) + ");";
    if (t.kind === TK.Slice) return this.unlessIdle(e + ".p", t) + "show_part(" + ["cx", "(Sl){" + e + ".p," + e + ".len&0xffffffffffff}", l.sizeOf(t.elem!), this.rowsOf(t.elem!)].join() + ");";
    if (t.kind === TK.Array) return "show_owned(cx," + e + ".p," + e + ".len," + this.rowsOf(t.elem!) + ");";
    if (t.kind === TK.Struct) return this.fields(e + ".", l.canonical(t).cls!);
    if (t.kind !== TK.Union || t.rep === Rep.Slot) return "show_cell(cx,(ptr)" + e + ");";
    if (t.rep === Rep.Ptr) return this.value(e, t.member(TK.Box) ?? t.member(TK.Ref) ?? l.ts.str);
    const parts = t.members.map((m, i) => this.value(e + ".u.m" + i, m));
    return parts.map((part, i) => (part === "" ? "" : "if(" + l.hasTag(e, t, i) + "){" + part + "}")).join("");
  }

  private define(name: string, body: () => string): string {
    if (!this.l.once(name)) return name;
    const head = "static void " + name + "(Cx*cx,ptr p,u64 n)";
    this.heads.push(head + ";");
    const text = body();
    this.text.push(head + "{" + text + "}");
    return name;
  }

  /** For `n` of these at `p`, or 0 if there is nothing to it. */
  private rowsOf(t: Type): string {
    if (!this.l.ts.holdsAddress(t)) return "0";
    return this.define("show" + this.sight.index + "_" + t.id, () => this.l.stored(t) + "*e=p;for(u64 i=0;i<n;i++){" + this.value("e[i]", t) + "}");
  }

  /** What is not loaded may be written. */
  private unlessIdle(address: string, to: Type): string {
    return to.elem!.kind !== TK.Struct || to.elem!.cls!.fields.some(f => this.sight.follows(f)) ? "" : "if(IS_OF_TASK(" + address + "))";
  }

  /** What is not loaded, and is often written by way of its address. */
  private holes(within: string, path: string, c: ClassInfo): string {
    const shape = this.l.shapeOf(c);
    const one = (f: Field, i: int): string => {
      const at = path + this.l.fieldName(f);
      if (i + 1 < shape.order.length && shape.guests.has(shape.order[i + 1])) return "";
      if (this.sight.follows(f)) return f.type.kind === TK.Struct ? this.holes(within, at + ".", this.l.canonical(f.type).cls!) : "";
      return f.type.kind === TK.Struct || !this.l.ts.isCopy(f.type) ? "__builtin_offsetof(" + within + "," + at + "),sizeof x->" + at + "," : "";
    };
    return shape.order.map(one).join("");
  }

  private itself(within: string, c: ClassInfo, size: string): string {
    return within + "*x=p;static const u32 holes[]={" + this.holes(within, "", c) + "0,0};show_but(cx,p," + size + ",holes);" + this.fields("x->", c);
  }

  private pinned(t: Type): string {
    const within = this.l.stored(t);
    const body = (): string => (t.kind === TK.Struct ? this.itself(within, this.l.canonical(t).cls!, "sizeof*x") : within + "*x=p;show_bytes(cx,p,sizeof*x);" + this.value("(*x)", t));
    return this.define("showPinned" + this.sight.index + "_" + t.id, body);
  }

  /** For a cell of `n` bytes. */
  private cell(k: Kind): string {
    if (k.type === null || k.of === KindOf.Buffer) return "0";
    if (k.blank === 10) return "show_too_much";
    const name = "showCell" + this.sight.index + "_" + k.index;
    const c = k.of === KindOf.Cell ? k.type.cls! : null, rows = c === null ? this.rowsOf(k.type) : c.tail === null ? "0" : this.rowsOf(c.tail.type.elem!);
    if (c === null) return rows === "0" ? "show_bytes" : this.define(name, () => "show_bytes(cx,p,n);" + rows + "(cx,FIXED_DATA(p),FIXED_LEN(p));");
    if (this.sight.passed.has(c) || (!c.isStage && !c.fields.some(f => this.sight.follows(f)))) return "0";
    if (rows === "0" && this.fields("", c) + this.holes("", "", c) === "") return "show_bytes";
    return this.define(name, () => this.itself(this.l.struct(c), c, "n") + (rows === "0" ? "" : rows + "(cx,x+1,FIXED_LEN(TAIL(x)));"));
  }

  all(): string {
    const n = this.sight.index, kinds = this.l.kinds.map(k => this.cell(k)), roots = [0, 1].map(i => (i < this.sight.shown.length ? this.rowsOf(this.sight.shown[i]) : "0"));
    const globals = [...this.sight.globals].map(g => (canChange(this.l, g) && !g.isCache ? "show_bytes(cx,&G.g" + g.id + ",sizeof G.g" + g.id + ");" : "") + this.value("G.g" + g.id, g.type));
    this.define("showGlobals" + n, () => globals.join(""));
    const table = "static Show*const shows" + n + "[KINDS+MORE_KINDS+1]={showGlobals" + n + "," + kinds.join() + "};";
    return [...this.heads, ...this.text, table, "#define SHOWN_BY" + n + " " + roots.map(name => (name === "0" ? "show_nothing" : name)).join()].join("\n");
  }
}

export function showing(l: Layout, sights: Sight[]): string {
  const tables = "static Show*const*const sights[]={" + sights.map(s => "shows" + s.index + ",").join("") + "0};static Show*const shown_by[]={" + sights.map(s => "SHOWN_BY" + s.index + ",").join("") + "0};";
  return ["static void show_nothing(Cx*cx,ptr p,u64 n){}", ...sights.map(s => new Showing(l, s).all()), tables].join("\n");
}
