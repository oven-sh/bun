"use dough";
import { B, Diag, Fn, Ins, Op, PK, VK, Var, lineOf } from "./ir.ts";
import { Program } from "./program.ts";
import { Reach } from "./reach.ts";
import { TK, Type, Types } from "./types.ts";

const TAKES_ITS_TIME = [B.Div, B.Mod, B.Pow, B.IDiv, B.FloorDiv, B.Min, B.Max, B.Abs];

/** Looks at what is about to be written as C, and takes nothing from how it was made. */
export class Secrets {
  private readonly ts: Types;

  constructor(
    readonly p: Program,
    readonly reach: Reach,
  ) {
    this.ts = p.types;
  }

  private isSecret(v: Var | null): boolean {
    return v !== null && v.kind !== VK.Const && this.ts.isSecret(v.type);
  }

  private members(t: Type): Type[] {
    return t.kind === TK.Union ? t.members.slice() : [t];
  }

  private isAlike(a: Type, b: Type): boolean {
    return b.kind === TK.Any || (a.kind <= TK.U64 ? b.kind <= TK.U64 && !b.isSingleton() : this.ts.plain(this.ts.owned(a)) === this.ts.plain(this.ts.owned(b)));
  }

  /** A secret becomes public, or what is public can be given secrets. */
  private leaks(from: Type, to: Type): boolean {
    const ts = this.ts;
    if (from === to || (!ts.holdsSecret(from) && !ts.holdsSecret(to))) return false;
    if (to.kind === TK.Box && from === to.elem) return false;
    const isKept = (m: Type, w: Type): boolean => (m.elem === null ? ts.isSubtype(ts.secret(w), w) || !ts.isSecret(m) || m === w : w.lit || ts.owned(m) === ts.owned(w));
    const isDropped = (m: Type): boolean => to.kind !== TK.Union && from.kind !== TK.Union && ts.holdsSecret(m) && !to.isSingleton() && !this.isAlike(m, to);
    return this.members(from).some(m => isDropped(m) || this.members(to).some(w => this.isAlike(m, w) && !isKept(m, w)));
  }

  private flows(from: Var | null, to: Type): string {
    return from !== null && from.kind !== VK.Const && this.leaks(from.type, to) ? from.type.toString() + " is not assignable to " + to.toString() + " without declassify" : "";
  }

  private place(ins: Ins): string {
    const place = ins.place!;
    if (place.projs.some(s => this.isSecret(s.index))) return "An address cannot depend on a secret";
    if (ins.op === Op.Len || ins.op === Op.FactDef) return "";
    if (ins.op !== Op.Store && ins.op !== Op.MoveIn) {
      const t = place.type;
      if (t.open !== null && t.kind === TK.Int && (t.lo > 0 || t.hi < 0) && !place.isVar()) return "A secret in memory has to be able to be 0";
      const to = ins.dst!.type;
      return this.leaks(to.kind === TK.Ref && ins.op !== Op.Load ? this.ts.ref(t) : t, to) ? t.toString() + " is not assignable to " + to.toString() : "";
    }
    if (place.projs.some(s => s.kind === PK.Index && s.from.lit)) return "This view is only for reading";
    return this.flows(ins.a, place.type);
  }

  private arithmetic(ins: Ins): string {
    if (!this.isSecret(ins.a) && !this.isSecret(ins.b)) return "";
    if (ins.checked) return "Cannot prove that this does not overflow, and a trap would give the secret away";
    if (TAKES_ITS_TIME.includes(ins.sub)) return "How long this takes can depend on a secret";
    if (ins.sub >= B.Shl && ins.sub <= B.UShr && this.isSecret(ins.b)) return "The distance of a shift cannot be secret";
    return this.isSecret(ins.dst) || ins.dst!.type.isSingleton() ? "" : "The result has to be secret";
  }

  private test(ins: Ins): string {
    const looksInside = (m: Type): boolean => this.ts.isSecret(m) && !this.ts.isSubtype(m, ins.ty!) && this.members(ins.ty!).some(w => this.isAlike(m, w));
    return this.members(ins.a!.type).some(looksInside) ? "This tests a secret" : "";
  }

  private primitive(ins: Ins): string {
    if (ins.name.startsWith("open")) return "";
    const ts = this.ts;
    const reads = ins.args.some((a, i) => a.kind !== VK.Const && ts.holdsSecret(a.type) && (ins.cases.at(i) ?? 0) === 0);
    for (let i = 0; i < ins.args.length; i++) {
      const t = ins.args[i].type;
      const isWritten = (ins.cases.at(i) ?? 0) !== 0;
      if (isWritten && t.lit) return "This view is only for reading";
      if (isWritten && reads && !ts.holdsSecret(t)) return "This writes a secret to " + t.toString();
      const isInput = isWritten && ins.name.startsWith("SYS(");
      const isMoved = ins.name === "frame" || (ins.name.startsWith("vec") && !ts.isSecret(ins.ty!));
      if (ins.args[i].kind !== VK.Const && ts.holdsSecret(t) && t.kind !== TK.Simd && ((ins.blind >> i) & 1) === 0 && !isInput && !isMoved) return "This cannot be given a secret";
    }
    const dst = ins.dst;
    if (dst === null || !reads || ins.name === "frame" || ins.name.startsWith("vec")) return "";
    return ts.holdsSecret(dst.type) && (dst.type.kind !== TK.Slice || dst.type.lit || !ins.args[0].type.lit) ? "" : "The result has to be secret";
  }

  private call(ins: Ins): string {
    for (const t of this.reach.targets(ins)) {
      for (let i = 0; i < Math.min(ins.args.length, t.params.length); i++) if (this.flows(ins.args[i], t.params[i].type) !== "") return this.flows(ins.args[i], t.params[i].type);
      if (ins.dst !== null && this.leaks(t.ret!, ins.dst.type)) return "'" + t.name + "' is recursive, so its type has to say that the result is secret";
    }
    return "";
  }

  private problem(fn: Fn, ins: Ins): string {
    const made = ins.dst?.type;
    if (made?.kind === TK.Array && this.ts.isSecret(made.elem!)) return "A list leaves its elements behind when it grows. Keep secrets in a typed array";
    if (ins.place !== null) return this.place(ins);
    switch (ins.op) {
      case Op.Br:
      case Op.Switch:
        return this.isSecret(ins.a) ? "A branch cannot depend on a secret" : "";
      case Op.Mov:
      case Op.Conv:
        if (ins.checked && this.isSecret(ins.a)) return "Cannot prove that this is a " + made!.toString() + ", and a trap would give the secret away";
        return this.flows(ins.a, made!);
      case Op.Bin:
      case Op.Un:
        return this.arithmetic(ins);
      case Op.Is:
        return this.test(ins);
      case Op.Prim:
        return this.primitive(ins);
      case Op.Call:
      case Op.CallSlot:
      case Op.CallValue:
        return this.call(ins);
      case Op.Ret:
        return this.flows(ins.a, fn.ret!);
      default:
        return ins.op !== Op.Drop && this.isSecret(ins.a) ? "This cannot be given a secret" : "";
    }
  }

  run(): void {
    for (const fn of this.reach.fns) {
      if (!fn.vars.some(v => this.ts.holdsSecret(v.type))) continue;
      for (const b of fn.blocks) {
        for (const ins of b.ins) {
          const why = this.problem(fn, ins);
          if (why === "") continue;
          const asked = ins.askedIn;
          const d = new Diag("secret", why, asked ?? ins.module ?? fn.module, asked === null ? ins.pos : ins.askedAt, asked === null ? [] : ["in " + lineOf(ins.module!, ins.pos)]);
          d.fn = fn;
          this.p.diags.push(d);
        }
      }
    }
  }
}
