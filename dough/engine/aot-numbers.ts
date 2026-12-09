"use dough";
import { othersWritten, registersRead, Terrain, writesFirst } from "./foresee-forms.ts";
import * as E from "./index.ts";
import { Op } from "./index.ts";

const enum Need {
  Index = 1,
  /** To 32 bits. */
  Cut = 2,
  Scaled = 4,
  Text = 8,
  /** It may be something else than a number. */
  Test = 16,
}

export const enum Held {
  Boxed,
  Whole,
  Double,
}

const FURTHEST = 300;
const OF_FRACTIONS = "sqrt sin cos tan asin acos atan atan2 exp log pow hypot cbrt fround".split(" ");
const OF_PLACES = "charCodeAt charAt codePointAt substring substr slice splice subarray fromCharCode getUint8 getInt32 getUint16 getUint32".split(" ");

function isIn(op: Op, first: Op, last: Op): boolean {
  return op >= first && op <= last;
}

/** What the text of a function suggests about its numbers, for code that nobody has seen running. */
export class Numbers {
  private readonly needs = new Map<int, int>();
  private readonly doubles = new Set<int>();
  private readonly hasBigInts: boolean;

  constructor(
    private readonly code: E.Code,
    private readonly terrain: Terrain,
  ) {
    this.hasBigInts = code.constants.some(k => k instanceof E.JSBigInt) || code.caches.some(c => typeof c.key === "string" && c.key.startsWith("Big"));
    for (const pc of code.starts) if (this.unit(pc + 1) < code.locals && this.makesFractions(pc)) this.doubles.add(this.unit(pc + 1));
  }

  private op(pc: int): Op {
    return E.opAt(this.code, pc);
  }

  private unit(at: int): int {
    return this.code.ops[at];
  }

  private writes(pc: int, r: int): boolean {
    return (writesFirst(this.op(pc)) && this.unit(pc + 1) === r) || othersWritten(this.code, pc).includes(r);
  }

  /** What is done with the result. */
  private needOf(pc: int): int {
    if (this.needs.has(pc)) return this.needs.get(pc)!;
    this.needs.set(pc, 0);
    const r = this.unit(pc + 1);
    const seen = new Set<int>(this.terrain.successors(pc));
    let need = 0;
    for (const at of seen) {
      need |= this.neededBy(at, r);
      if (!this.writes(at, r) && seen.size < FURTHEST) for (const to of this.terrain.successors(at)) seen.add(to);
    }
    this.needs.set(pc, need);
    return need;
  }

  private neededBy(pc: int, r: int): int {
    const op = this.op(pc);
    const k = this.terrain.reads(pc).lastIndexOf(r);
    if (k < 0) return 0;
    if (isIn(op, Op.Shl, Op.Xor) || isIn(op, Op.ShlI, Op.OrI) || op === Op.BitNot || isIn(op, Op.JAnd, Op.JNotAnd)) return Need.Cut;
    if (op === Op.GetElem || op === Op.SetElem || op === Op.In) return k === 1 ? Need.Index : k === 0 ? Need.Test : 0;
    if (op === Op.Switch || op === Op.Inc || op === Op.Dec || op === Op.Mod) return Need.Index;
    if (op === Op.Div) return Need.Scaled;
    if (op === Op.Mul || op === Op.MulI) return this.needOf(pc) & (Need.Index | Need.Cut) || Need.Scaled;
    if (op === Op.Add && this.isText(pc, this.unit(pc + (k === 0 ? 3 : 2)))) return Need.Text;
    if (op === Op.Mov || isIn(op, Op.Add, Op.Sub) || isIn(op, Op.AddI, Op.SubI) || op === Op.Neg || isIn(op, Op.ToNumber, Op.ToNumeric)) return this.needOf(pc);
    if (isIn(op, Op.ToStr, Op.Join)) return Need.Text;
    if (op === Op.TypeOf || op === Op.Not || isIn(op, Op.JTrue, Op.JNeNull) || isIn(op, Op.JStrictEqK, Op.JNotInstanceOf)) return Need.Test;
    if (op === Op.GetProp || op === Op.SetProp || op === Op.GetLength) return k === 0 ? Need.Test : 0;
    const name = op === Op.CallMethod && k > 1 ? (this.code.at.calleeNames.get(pc) ?? "") : "";
    return OF_FRACTIONS.includes(name) ? Need.Scaled : OF_PLACES.includes(name) ? Need.Index : 0;
  }

  private writerOf(pc: int, r: int): int {
    const { starts } = this.code;
    for (let i = starts.indexOf(pc as u32) - 1, left = 40; i >= 0 && left > 0; i--, left--) if (this.writes(starts[i], r)) return starts[i];
    return -1;
  }

  private isText(pc: int, r: int): boolean {
    const at = this.writerOf(pc, r);
    if (at < 0) return false;
    if (this.op(at) === Op.Add) return this.isText(at, this.unit(at + 2)) || this.isText(at, this.unit(at + 3));
    return isIn(this.op(at), Op.ToStr, Op.Join) || (this.op(at) === Op.LoadK && typeof this.code.constants[this.unit(at + 2)] === "string");
  }

  private makesFractions(pc: int): boolean {
    const op = this.op(pc);
    if (op === Op.LoadK) return typeof this.code.constants[this.unit(pc + 2)] === "number" && (this.needOf(pc) & (Need.Index | Need.Cut)) === 0;
    if (op === Op.Mov || op === Op.Neg) return this.comesFromFractions(pc, this.unit(pc + 2));
    if (op === Op.Div || op === Op.Mul || op === Op.MulI || op === Op.CallMethod) return this.at(pc) === E.Reckons.InDoubles;
    if (!isIn(op, Op.Add, Op.Sub) || this.at(pc) === E.Reckons.AsItComes) return false;
    return this.at(pc) === E.Reckons.InDoubles || registersRead(this.code, pc).some(r => this.comesFromFractions(pc, r));
  }

  private comesFromFractions(pc: int, r: int): boolean {
    return r >= this.code.locals && this.writerOf(pc, r) >= 0 && this.makesFractions(this.writerOf(pc, r));
  }

  at(pc: int): E.Reckons {
    const op = this.op(pc);
    if (this.hasBigInts) return E.Reckons.AsItComes;
    if (op === Op.Div) return E.Reckons.InDoubles;
    if (op === Op.CallMethod) return OF_FRACTIONS.includes(this.code.at.calleeNames.get(pc) ?? "") ? E.Reckons.InDoubles : E.Reckons.AsItComes;
    const need = this.needOf(pc);
    if ((need & (Need.Index | Need.Cut | (op === Op.Add ? Need.Text : 0))) !== 0) return E.Reckons.AsItComes;
    return op === Op.Mul || op === Op.MulI || (need & Need.Scaled) !== 0 ? E.Reckons.InDoubles : E.Reckons.LikeOperands;
  }

  /** Of an access to an element. */
  keyAt(pc: int): E.Met {
    if (this.op(pc) !== Op.GetElem && this.op(pc) !== Op.SetElem) return E.Met.Other;
    const r = this.unit(pc + (this.op(pc) === Op.GetElem ? 3 : 2));
    const isNamed = (at: int): boolean => this.op(at) === Op.ForInNext || (this.op(at) === Op.Mov && this.op(Math.max(this.writerOf(at, this.unit(at + 2)), 0)) === Op.ForInNext);
    if (this.code.starts.some(at => this.writes(at, r) && isNamed(at) && this.terrain.loop[at] >= 0 && this.terrain.isIn(pc, this.terrain.loop[at]))) return E.Met.Enumerated;
    return this.isText(pc, r) ? E.Met.Text : E.Met.Other;
  }

  holdsDoubles(r: int): boolean {
    return this.doubles.has(r);
  }

  /** What a variable can be expected to hold where the loop starts. */
  heldIn(loop: int, r: int): Held {
    if (r >= this.code.locals || this.hasBigInts) return Held.Boxed;
    const body = this.code.starts.filter(pc => this.terrain.isIn(pc, loop));
    const need = body.reduce<int>((all, pc) => all | (isIn(this.op(pc), Op.Inc, Op.Dec) ? 0 : this.neededBy(pc, r)), 0);
    if (this.code.starts.some(pc => (this.neededBy(pc, r) & (Need.Test | Need.Text)) !== 0)) return Held.Boxed;
    const written = body.filter(pc => this.writes(pc, r));
    const counts = (pc: int): boolean => isIn(this.op(pc), Op.Inc, Op.Dec) || (isIn(this.op(pc), Op.AddI, Op.SubI) && this.unit(pc + 2) === r);
    if ((need & (Need.Index | Need.Cut)) !== 0) return written.length > 0 && written.every(counts) ? Held.Whole : Held.Boxed;
    return (need & Need.Scaled) !== 0 && written.every(pc => this.makesFractions(pc)) ? Held.Double : Held.Boxed;
  }
}
