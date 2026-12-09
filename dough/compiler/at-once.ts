"use dough";
import { Layout, MOST_IN_LINE, Way } from "./layout.ts";
import { Field, Rep, TK, Type } from "./types.ts";

/** What macros paste together has to be spelled out for `Excerpt`. */
function alias(name: string, needs: string): string {
  return "/*" + name + "(" + needs + "*/";
}

/** Writes the C that loads and stores what other threads may be writing. Whatever they do, what is loaded is a value of its type. */
export class AtOnce {
  constructor(private readonly l: Layout) {}

  private isNumber(t: Type): boolean {
    return t.isUnit() || (t.kind >= TK.Bool && t.kind <= TK.Simd);
  }

  take(e: string, t: Type): string {
    if (t.kind === TK.Bool) return "!!NUMBER(u8," + e + ")";
    if (this.isNumber(t)) return "NUMBER(" + this.l.stored(t) + "," + e + ")";
    if (!this.l.isAggregate(t)) return "__take8" + (t.isBoxed() ? "" : "p") + "(&" + e + ")";
    return "take_" + this.helpersFor(t) + "(&" + e + ")";
  }

  give(e: string, t: Type, value: string): string {
    if (this.isNumber(t)) return "NUMBER(" + this.l.stored(t) + "," + e + ")=" + value + ";";
    if (!this.l.isAggregate(t)) return "__give8" + (t.isBoxed() ? "" : "p") + "(&" + e + "," + value + ");";
    return "give_" + this.helpersFor(t) + "(&" + e + "," + value + ");";
  }

  /** For a field that `carries`, alone */
  giveBeside(e: string, t: Type, value: string): string {
    const size = this.l.sizeOf(t);
    return "*(Loose4*)((char*)&" + value + "+" + (size - 4) + ")=__take4((char*)&" + e + "+" + (size - 4) + ");" + this.give(e, t, value);
  }

  /** Nobody is meant to look at what is left. */
  clear(e: string, t: Type): string {
    return this.l.hasTurns(t) ? "clear_" + this.rowsFor(t) + "(&" + e + ",1);" : this.give(e, t, this.l.zero(t));
  }

  /** It matters in which order it is cleared. */
  isTouchy(t: Type): boolean {
    const wholes = new Map<int, Type>();
    this.l.wholesIn(t.room > 0 ? t.elem! : t, 0, wholes);
    return [...wholes.values()].some(part => !this.l.isPair(part));
  }

  /** From `*p` to `v`, or back */
  private moves(t: Type, isTaken: boolean): string {
    const l = this.l, size = l.sizeOf(t) - (l.hasSpare(t) ? 4 : 0);
    const part = (path: string, of: Type): string => (isTaken ? "v." + path + "=" + this.take("p->" + path, of) + ";" : this.give("p->" + path, of, "v." + path));
    const field = (path: string, f: Field): string => (!l.isLoose(f) ? part(path, f.type) : isTaken ? "v." + path + "=p->" + path + ";" : "p->" + path + "=v." + path + ";");
    const each = (count: int, text: string): string => "for(u32 i=0;i<" + count + ";i++){" + text + "}";
    if (t.room > 0 && !l.isRaw(t.elem!)) return each(t.room, part("p[i]", t.elem!));
    if (size > MOST_IN_LINE && !l.hasTurns(t) && (t.kind !== TK.Union || l.hasSeveral(t))) {
      const here = "*(Loose4*)((char*)&v+" + (size - 4) + ")", there = "(char*)p+" + (size - 4);
      const tag = !l.hasSpare(t) ? "" : isTaken ? here + "=__take4(" + there + ");" : "__give4(" + there + "," + here + ");";
      const n = l.alignOf(t), own = "*(" + (n === 16 ? "Two" : "Once" + n) + "*)((char*)&v+i)";
      const piece = isTaken ? own + "=__take" + n + "((char*)p+i);" : "__give" + n + "((char*)p+i," + own + ");";
      return "for(u64 i=0;i<" + (tag === "" ? size : size - 4) + ";i+=" + n + ")" + piece + tag;
    }
    if (t.kind === TK.Struct) return l.shapeOf(t.cls!).order.filter(f => !l.isCarried(f)).map(f => field(l.fieldName(f), f)).join("");
    const only = t.members.findIndex(m => !m.isSingleton()), niche = l.nicheIn(t);
    if (niche !== null) {
      const s = l.shapeOf(l.canonical(t.members[only]).cls!), at = s.order.indexOf(niche);
      let end = at + 1;
      while (!s.guests.has(niche) && end < s.order.length && s.guests.has(s.order[end])) end++;
      return [...s.order.slice(0, at), ...s.order.slice(end), ...s.order.slice(at, end)].map(f => field("u.m" + only + "." + l.fieldName(f), f)).join("");
    }
    if (only >= 0 && l.ts.isCopy(t) && !l.hasSeveral(t)) return part("u.m" + only, t.members[only]) + (l.hasTagInLength(t) ? "" : isTaken ? "v.tag=__take" + l.bytesOfTag(t) + "(&p->tag);" : "__give" + l.bytesOfTag(t) + "(&p->tag,v.tag);");
    const wholes = new Map<int, Type>(), most = t.room > 0 ? 8 : Math.min(l.alignOf(t), 8);
    l.wholesIn(t, 0, wholes);
    let text = "";
    for (let at = 0; at < size; ) {
      const whole = wholes.get(at), bytes = whole !== undefined ? l.sizeOf(whole) : [8, 4, 2, 1].find(n => n <= most && n <= size - at && at % n === 0)!;
      const c = whole !== undefined ? l.stored(whole) : "Loose" + bytes, here = "(*(" + c + "*)((char*)&v+" + at + "))", there = "(*(" + c + "*)((char*)p+" + at + "))";
      if (whole !== undefined) text += isTaken ? here + "=" + this.take(there, whole) + ";" : this.give(there, whole, here);
      else if (t.room > 0) text += isTaken ? here + "=NUMBER(" + c + "," + there + ");" : "NUMBER(" + c + "," + there + ")=" + here + ";";
      else text += isTaken ? here + "=__take" + bytes + "(&" + there + ");" : "__give" + bytes + "(&" + there + "," + here + ");";
      at += bytes;
    }
    return text;
  }

  private inOne(t: Type, isTaken: boolean): string {
    const size = this.l.sizeOf(t);
    if (size < 16) return isTaken ? "v.all[0]=__take" + size + "(p);" : "__give" + size + "(p,v.all[0]);";
    return isTaken ? "Two w=__take16(p);v.all[0]=w[0];v.all[1]=w[1];" : "__give16(p,(Two){v.all[0],v.all[1]});";
  }

  private inTurns(t: Type, word: (e: string) => string): string {
    const count = (this.l.sizeOf(t) >> 3) - 1;
    if (count * 8 > MOST_IN_LINE) return "for(u32 i=0;i<" + count + ";i++)" + word("all[i]");
    return new Array<int>(count).fill(0).map((_, i) => word("all[" + i + "]")).join("");
  }

  private clearing(e: string, t: Type): string {
    if (this.l.wayOf(t) === Way.InTurns) return this.inTurns(t, w => "__give8(&" + e + "." + w + ",0);");
    if (t.room > 0) return "clear_" + this.rowsFor(t.elem!) + "(" + e + ".p," + t.room + ");";
    const field = (there: string, f: Field): string => (this.l.isLoose(f) ? there + "=" + this.l.zero(f.type) + ";" : this.clear(there, f.type));
    if (t.kind === TK.Struct) return this.l.shapeOf(t.cls!).order.map(f => field(e + "." + this.l.fieldName(f), f)).join("");
    return this.give(e, t, this.l.zero(t));
  }

  /** `take_` and `give_` go before the name that it returns. */
  helpersFor(type: Type): string {
    const l = this.l, c = type.kind === TK.Bool ? "_Bool" : l.stored(type);
    if (!l.once("take_" + c)) return c;
    const t = type.kind === TK.Struct || type.kind === TK.Union ? l.canonical(type) : type, way = l.wayOf(t), how = l.sizeOf(t) > MOST_IN_LINE ? "static " : "INLINE ";
    let take = "", give = "";
    if (!l.isAggregate(t)) [take, give] = ["v=" + this.take("*p", t) + ";", this.give("*p", t, "v")];
    else if (way === Way.AtOnce) [take, give] = [this.inOne(t, true), this.inOne(t, false)];
    else if (way === Way.InTurns) take = "BETWEEN_TURNS(p->tag," + this.inTurns(t, w => "v." + w + "=__take8(&p->" + w + ");") + "v.tag=turn_&TAGS;)";
    else [take, give] = l.isPair(t) ? ["v=*p;", "*p=v;"] : [this.moves(t, true), this.moves(t, false)];
    if (way === Way.InTurns) give = "IN_TURN(p->tag,v.tag," + this.inTurns(t, w => "__give8(&p->" + w + ",v." + w + ");") + ")";
    if (!l.isPair(t) || !l.isRaced(t)) l.helpers.push(how + c + " take_" + c + "(" + c + "*p){" + c + " v;" + take + "return v;}" + how + "void give_" + c + "(" + c + "*p," + c + " v){" + give + "}", alias("give_" + c, "take_" + c));
    return c;
  }

  /** And `move_`, `clear_`, `blank_` and `touchy_` */
  rowsFor(type: Type): string {
    const l = this.l, c = this.helpersFor(type), t = type.kind === TK.Struct || type.kind === TK.Union ? l.canonical(type) : type;
    if (!l.once("move_" + c)) return c;
    const rows = l.hasTurns(t) ? "ONE_BY_ONE(" + c + "," + this.clearing("p[k]", t) + ")" : "IN_PIECES(" + c + ")";
    const blank = "INLINE void blank_" + c + "(" + c + "*p){" + this.clear("(*p)", t) + "}enum{touchy_" + c + "=" + (this.isTouchy(t) ? 1 : 0) + "};";
    l.helpers.push(alias("move_" + c, "take_" + c + " clear_" + c) + rows + blank, ...["clear_", "blank_", "touchy_"].map(name => alias(name + c, "move_" + c)));
    return c;
  }

  /** For the nucleus, which has bytes in mind: it copies so many, or clears them. */
  wiper(t: Type): string {
    const c = this.rowsFor(t), name = "rows_" + c;
    if (this.l.once(name)) this.l.tracers.push("static void " + name + "(ptr to,ptr from,u64 n){n/=sizeof(" + c + ");if(from)move_" + c + "(to,from,n);else clear_" + c + "(to,n);}");
    return name;
  }

  /** As `Layout.borrow` */
  borrow(e: string, t: Type): string {
    const l = this.l, ts = l.ts, to = ts.borrowed(t);
    if (t.room > 0) return l.borrow(e, t);
    if (ts.isCopy(t) || t.kind === TK.Typed) return this.take(e, t);
    if (t.kind === TK.Box) return to.kind === TK.Ref && t.elem!.kind !== TK.Box ? this.take(e, t) : this.borrow("(*(" + l.stored(t.elem!) + "*)" + this.take(e, t) + ")", t.elem!);
    if (t.kind !== TK.Union) return "(ptr)&" + e;
    if (t.rep === Rep.Ptr && to.rep === Rep.Ptr) return this.take(e, t);
    const name = "borrowAtOnce" + t.id, isTagged = l.isTagged(t);
    if (l.once(name)) {
      let text = "INLINE " + l.local(to) + " " + name + "(" + l.stored(t) + "*x){" + l.stored(t) + (isTagged ? " h;h.tag=__take4(&x->tag);" : " h=" + this.take("*x", t) + ";");
      for (const [i, m] of t.members.entries()) {
        if (i < t.members.length - 1) text += isTagged ? "if(" + l.hasTag("h", t, i) + ")" : "if" + l.test("h", t, m);
        const view = m.isSingleton() ? l.only(m) : this.borrow(l.payload(isTagged ? "(*x)" : "h", t, m), m);
        text += "return " + l.convert(view, ts.borrowed(m), to) + ";";
      }
      l.helpers.push(text + "}");
    }
    return name + "(&" + e + ")";
  }
}
