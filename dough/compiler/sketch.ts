"use dough";
import { check } from "dough";
import { Direct } from "./door.ts";
import { Drawing, fitsLine, isArithmetic, MOST_INSTRUCTIONS, withAdapters } from "./drawing.ts";
import { Facts } from "./facts.ts";
import { Guest, isDoor, isHosted } from "./guest.ts";
import { Inliner } from "./inline.ts";
import { Fn, Ins, Op, Var } from "./ir.ts";
import { Layout } from "./layout.ts";
import { Reach } from "./reach.ts";
import { STAGED } from "./stages.ts";
import { asFunction, endOfBody, Heap, piecesIn } from "./translation.ts";
import { ClassInfo, Field, Rep, TK, Type } from "./types.ts";

class Way {
  body: string[] = [];
  constructor(
    readonly about: Direct,
    readonly cell: ClassInfo,
    readonly direct: Fn,
    readonly slow: Fn,
    /** Like `direct`, but for arrays. It is only there to be drawn. */
    readonly looks: Fn | null,
    readonly forFaces: Fn | null,
  ) {}
}

/** What a guest tells who compiles JavaScript that uses it: engine/aot-guests.ts. A line begins with what it is about. */
export class Sketch {
  private readonly ways: Way[] = [];
  /** See `Seeing`. */
  pieces: Fn[] = [];
  /** For the stubs: methods of the object that has the helpers, and the functions that they call. */
  readonly scripts: string[] = [];
  readonly declarations = new Set<string>();

  constructor(private readonly g: Guest) {}

  isSimple(t: Type): boolean {
    const ts = this.g.p.types;
    if (this.g.isInBun && (t.kind === TK.Union || t === ts.str || t === ts.any)) return false;
    if (t.kind === TK.Union) return t.rep !== Rep.Tagged && t.members.every(m => m.isNullish() || this.isSimple(m));
    if (t.kind === TK.Class) return this.g.border.isPlain(t) && !t.cls!.isForeign && t.cls!.module?.isLib === false;
    return (t.kind === TK.Int && t.open === null) || [ts.f64, ts.bool, ts.str, ts.any].includes(t);
  }

  nameOf(t: Type): string {
    const ts = this.g.p.types;
    if (t.kind === TK.Array || t.kind === TK.Ref) return t.kind === TK.Array ? "A" + this.nameOf(t.elem!) : "L" + this.nameOf(t.elem!.elem!);
    if (t.kind === TK.Union) return t.members.map(m => this.nameOf(m)).join("|");
    if (t.kind === TK.Int) return "i" + t.lo + ":" + t.hi;
    if (t.kind === TK.Empty) return "E";
    if (t.kind === TK.Str && t.lit) return "q" + t.str.split("").map(c => c.charCodeAt(0)).join(".");
    if (t.kind === TK.Class) return t.cls!.isDeclared ? "D" + this.g.inOrder().indexOf(t.cls!) : "O";
    return "BfbynsauN"[[ts.f64, ts.bool, ts.yes, ts.no, ts.str, ts.any, ts.undef, ts.nul].indexOf(t) + 1];
  }

  add(about: Direct, cell: ClassInfo, direct: Fn, slow: Fn, looks: Fn | null, forFaces: Fn | null): void {
    check(isDoor(direct) && isDoor(slow) && (forFaces === null || isDoor(forFaces)));
    if (forFaces !== null) forFaces.cName = "G_(d" + about.forFaces!.number + ")";
    direct.cName = "G_(d" + about.number + ")";
    slow.cName = "G_(s" + about.number + ")";
    this.ways.push(new Way(about, cell, direct, slow, looks, forFaces));
  }

  entries(): Fn[] {
    return this.ways.flatMap(w => (this.g.isInBun ? [w.direct] : w.forFaces === null ? [w.direct, w.slow] : [w.direct, w.slow, w.forFaces]));
  }

  drafts(): Fn[] {
    return [...this.ways.flatMap(w => (w.looks === null ? [] : [w.looks])), ...this.g.border.sights.fns.values()];
  }

  // ── small functions ──

  /** In one word. */
  canHold(t: Type): boolean {
    return this.canName(t) && (t.kind !== TK.Union || t.rep !== Rep.Tagged);
  }

  canName(t: Type): boolean {
    const ts = this.g.p.types;
    const isObject = (m: Type): boolean => m.kind === TK.Class && m.cls!.name === "JSObject" && m.cls!.module?.isLib === true, isText = (m: Type): boolean => m === ts.str || (m.kind === TK.Str && m.lit);
    const isPart = (m: Type): boolean => m.isNullish() || [ts.yes, ts.no, ts.any, ts.empty].includes(m) || (this.isSimple(m) && m.cls?.isDeclared !== false) || isText(m) || isObject(m);
    return t.kind === TK.Union ? t.members.every(isPart) : isPart(t);
  }

  isList(t: Type): boolean {
    return t.kind === TK.Array && this.g.border.isWord(t.elem!) && this.canHold(t.elem!) && !t.elem!.isSingleton();
  }

  /** While the functions have all their checks. */
  drawAll(inliner: Inliner): void {
    const opens = (call: Ins): boolean => !call.fn!.noinline && !call.fn!.cold && !isHosted(call.fn!) && !isArithmetic(call.fn!) && call.fn!.name !== "wordsOf" && this.g.border.sights.glanceOf(call.fn!) === null && call.fn!.size <= MOST_INSTRUCTIONS;
    const isGiven = (v: Var): boolean => this.canName(v.type) || (v.type.kind === TK.Ref && this.isList(v.type.elem!));
    for (const w of this.ways) {
      const fn = w.looks ?? w.direct;
      const all = new Set<Fn>([fn]);
      for (const each of all) {
        const drawing = new Drawing(this, this.g, withAdapters(inliner.opened(each, opens), copy => inliner.opened(copy, opens)));
        const lines = each.params.every(isGiven) && this.canName(each.ret!) ? drawing.lines(each !== fn) : [];
        if (lines.length === 0) {
          w.body = [];
          break;
        }
        w.body.push(...(each === fn ? [] : ["piece " + this.pieces.indexOf(each) + " " + each.params.length]), ...lines);
        for (const piece of drawing.calls) all.add(piece);
      }
      if (!this.g.isInBun && endOfBody(w.body) < w.body.length) this.script(w, fn);
    }
  }

  /** What is in pieces cannot be run in the place of a call. */
  private script(w: Way, fn: Fn): void {
    const title = "script " + w.about.title, count = fn.params.length, heap = new Heap(), pieces = piecesIn(w.body, heap);
    const whole = asFunction(JSON.stringify(title), w.body.slice(0, endOfBody(w.body)), count, heap);
    w.body = [];
    if (pieces === null || whole === "" || w.about.title === "") return;
    for (const piece of pieces) this.declarations.add(piece);
    this.scripts.push(whole);
    const call = ["do", Op.Call, 0, 0, count, "- - script $0", ...fn.params.map((_, i) => i)].join(" ");
    w.body = ["body " + fn.params.map(v => this.nameOf(v.type)).join(" ") + " a", "text " + title, "block 0 0 0", call, ["do", Op.Ret, 0, 0, "-", count, "- -1 -1 "].join(" ")];
  }

  // ── the rest ──

  /** What a call can do (x: it must not be made): j run JavaScript, r the same when it is done with what it has been lent, f write fields, b write bytes, t see to texts, or what the offers that are named do. */
  private effectsOf(fn: Fn, reach: Reach, facts: Facts): string {
    const p = this.g.p, below = new Set<Fn>([fn]), own = new Set<string>();
    for (const each of below) if (!isHosted(each)) for (const t of reach.callees.get(each)!) below.add(t);
    for (const each of below) {
      if (isHosted(each)) own.add(!each.directives.includes("use js") ? each.directives[0].slice(11) : each.name.startsWith("record") ? "r" : "j");
      for (const ins of isHosted(each) ? [] : each.blocks.flatMap(b => b.ins.slice())) {
        const owners = ins.place?.projs.map(s => s.field?.owner ?? null) ?? [];
        const writes = ins.op === Op.Store || ins.op === Op.MoveIn || ins.op === Op.MoveOut;
        if ((writes || ins.op === Op.Borrow || ins.op === Op.Addr) && owners.some(c => c?.isDeclared === true || c?.needsFace === true)) own.add("f");
        if (owners.some(c => c?.extendsClass(p.types.str.cls!) === true) || ins.args.some(a => a.type.has(TK.Str))) own.add("t");
        const isOfBytes = (t: Type): boolean => t.kind === TK.Slice || t.kind === TK.Typed;
        if (writes ? ins.place!.projs.some(s => isOfBytes(s.from)) : ins.op === Op.Prim && ins.args.some((a, i) => (ins.cases.at(i) ?? 0) !== 0 && isOfBytes(a.type))) own.add("b");
      }
    }
    return own.has("j") ? "j" : own.has("r") ? "r" : ["-", ...own].join();
  }

  private readonly effects = new Map<Fn, string>();

  /** Before the models of the offers are gone. */
  examine(reach: Reach, facts: Facts): void {
    const all = this.ways.flatMap(w => (w.forFaces === null ? [w.direct] : [w.direct, w.forFaces]));
    for (const direct of all) this.effects.set(direct, reach.callees.get(direct)!.some(fn => fn.name === "$notThisWay") ? "x" : this.effectsOf(direct, reach, facts));
  }

  private shown(c: ClassInfo, l: Layout): Field[] {
    return c.fields.filter(f => f.owner === c && (this.canHold(f.type) || this.isList(f.type)) && !f.type.isSingleton() && l.offsetOf(f) >= 0);
  }

  /** What C has to agree to. */
  assertions(l: Layout): string {
    const each = (c: ClassInfo): string[] => this.shown(c, l).map(f => "_Static_assert(__builtin_offsetof(" + l.struct(c) + "," + l.fieldName(f) + ")==" + l.offsetOf(f) + ',"");');
    return this.g.inOrder().flatMap(each).join("\n");
  }

  /** What Bun calls. It passes no more than 32 bits of an integer without delay, an object by where it is in what is used of the heap, and other values on the stack from `base` on. */
  wrappers(l: Layout, canLeave: (fn: Fn) => boolean): string {
    const isWide = (t: Type): boolean => t.kind === TK.Int && (t.lo < -2147483648 || t.hi > (t.lo < 0 ? 2147483647 : 4294967295));
    const outside = (t: Type): string => (t.kind === TK.Class ? "i32" : t.kind === TK.F64 || isWide(t) ? "f64" : t.kind === TK.Int ? (t.lo < 0 ? "i32" : "u32") : t.kind === TK.Bool ? "bool" : "void");
    const each = (w: Way): string => {
      const types = w.direct.params.map(v => v.type), result = w.direct.ret!;
      let next = 0;
      const typed = w.about.kinds.filter(kind => kind >= 0), shift = (i: int): string => "000112212333"[typed[types.slice(0, i).filter(t => t.kind === TK.Slice).length]];
      const params = types.flatMap((t, i) => (t.kind === TK.Any ? [] : t.kind === TK.Slice ? ["ptr a" + i, "u32 n" + i] : [outside(t) + " a" + i]));
      const args = types.map((t, i) => (t.kind === TK.Any ? "SLOT(base+" + next++ + ")" : t.kind === TK.Slice ? "(Sl){a" + i + ",(u64)n" + i + "<<" + shift(i) + "}" : t.kind === TK.Class ? "HEAP+SMALL+a" + i + "*8ull" : "a" + i));
      const call = w.direct.cName + "(" + ["cx", ...args].join() + ");", isLow = this.effects.get(w.direct) === "-" ? "" : "IF_LOW_RETURN " + (outside(result) === "void" ? ";" : "0;");
      const end = result.kind === TK.Any ? "SLOT(base)=r;" : result.isUnit() ? "" : result.kind === TK.Class ? "return ((u32)(u64)r-SMALL)>>3;" : "return r;";
      const head = outside(result) + " x" + w.about.number + "(" + ([...(next > 0 || result.kind === TK.Any ? ["u32 base"] : []), ...params].join() || "void") + ")";
      return head + "{Cx*cx=guest_cx;" + isLow + (result.isUnit() ? "" : l.local(result) + " r=") + call + (canLeave(w.direct) ? "IF_THROWN_TELL " : "") + end + "}";
    };
    return this.ways.map(each).join("\n");
  }

  /** `next`: where the numbers of the next guest can begin. */
  text(l: Layout, identity: string, next: int[], convention: (fn: Fn) => string, canLeave: (fn: Fn) => boolean): string {
    const order = this.g.inOrder(), lines = ["guest " + identity, "next " + next.join(" ")];
    for (const c of order) lines.push(["class", c.cid - STAGED, c.lastCid - STAGED, c.base === null ? -1 : order.indexOf(c.base), c.fields.filter(f => !f.name.startsWith("#")).length, JSON.stringify(c.name)].join(" "));
    for (const c of order) {
      for (const f of this.shown(c, l)) {
        const how = this.isList(f.type) ? "-" + l.stored(f.type.elem!) : f.name.startsWith("#") ? "-" : this.g.border.isWritable(f) && this.isSimple(f.type) ? "w" : "r";
        lines.push(["field", order.indexOf(c), f.index, l.offsetOf(f), l.stored(f.type), Number(f.readonly), how, this.nameOf(f.type), fitsLine(f.name) ? f.name : ""].join(" "));
      }
      for (const key of this.g.border.namesIn(c).filter(fitsLine)) lines.push("member " + order.indexOf(c) + " " + key);
    }
    if (this.g.isInBun) for (const title of this.g.border.titles) lines.push("named " + title);
    const effectsBy = (about: Direct, direct: Fn): string => (this.effects.get(direct) === "j" && about.kinds.some(kind => kind >= 0 || kind === -3) ? "x" : this.effects.get(direct)!);
    const describe = (what: string, w: Way, about: Direct, direct: Fn): string[] => {
      const head = [w.cell.cid, about.number, Number(about.takesThis), Number(about.makes !== null), about.of === null ? -1 : order.indexOf(about.of), about.kinds.join() || "-"];
      const types = [direct.ret!, ...direct.params.map(v => v.type)].map(t => this.nameOf(t));
      return [[what, ...head, Number(canLeave(direct)), effectsBy(about, direct), convention(direct).replaceAll(" ", "_"), ...types].join(" "), "key " + about.key, "fields " + about.fields.map(names => names.join()).join(" ")];
    };
    for (const w of this.ways) {
      const { about, direct, forFaces } = w, [how, , fields] = forFaces === null ? ["", "", ""] : describe("faced", w, about.forFaces!, forFaces);
      if (effectsBy(about, direct) === "x" && w.body.length === 0 && forFaces === null) continue;
      lines.push(...describe("door", w, about, direct), ...w.body, ...(forFaces === null ? [] : ["faces " + about.faces.join(), how, fields]));
    }
    return lines.join("\n") + "\n";
  }
}
