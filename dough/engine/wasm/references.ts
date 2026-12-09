"use dough";
import { Arithmetic, bytesOf, DefType, Held, isNullable, isRef, Kept, Near, Op, Operand, Prefix, ref, T, Test } from "./middle.ts";
import type { ValType } from "./middle.ts";

/** With the place of a number */
export const IS_SINGLE = 8;

/** The instructions for references that are frequent */
export abstract class References extends Arithmetic {
  private result(op: Op, ...operands: u32[]): void {
    this.compute(op, this.types[this.types.length - 1]);
    for (const n of operands) this.ops.push(n & 0xffff);
    this.computed();
  }

  /** Where a type of the module is named. Each thread has its own numbers for them. */
  readonly casts: u32[] = [];

  /** For the two units that begin so far ahead */
  castTo(type: ValType, ahead: int): u32 {
    if (this.lastNamed < 0) return type >>> 0;
    this.casts.push(this.ops.length + ahead);
    return ref(this.lastNamed | 0, isNullable(type)) >>> 0;
  }

  private fits(type: u32): void {
    this.result(Op.Fits, this.read(this.take()), type, type >>> 16);
  }

  private placeIn(type: DefType, field: u32): u32 {
    const place = type.places[field], t = type.fields[field].type;
    return isRef(t) ? place : place >= Near.End ? place - Near.End : t === T.F32 && place < Near.Wide ? place | IS_SINGLE : place;
  }

  private setField(struct: u32, type: DefType, field: u32, value: Operand): void {
    const t = type.fields[field].type;
    let from = this.read(value);
    if (t === T.I8 || t === T.I16) {
      this.emit(Op.And32I, value.slot, from);
      this.wide(t === T.I8 ? 0xff : 0xffff);
      from = value.slot;
    }
    if (type.kept[field] === Kept.Loose) return this.emit(Op.SetLoose, struct, from);
    this.emit(isRef(t) ? Op.SetRef : type.places[field] < Near.End ? Op.SetNear : Op.SetMore, struct, from, this.placeIn(type, field));
  }

  private getField(type: DefType, field: u32, isSigned: boolean): void {
    const t = type.fields[field].type;
    if (type.kept[field] === Kept.Loose) return this.result(Op.GetLoose, this.read(this.take()));
    this.result(isRef(t) ? (type.kept[field] === Kept.Tight ? Op.GetRef : Op.GetBoxed) : type.places[field] < Near.End ? Op.GetNear : Op.GetMore, this.read(this.take()), this.placeIn(type, field));
    if (isSigned) this.onUnary(t === T.I8 ? 0xc0 : 0xc1, T.I32);
  }

  private newStruct(index: u32, hasValues: boolean): void {
    const type = this.m.types[index], made = this.next, values = type.fields.map(() => (hasValues ? this.take() : null)).reverse();
    this.frame = Math.max(this.frame, made + 1);
    this.emit(Op.Blank, made);
    this.wide(index);
    this.wide(this.m.types.findIndex(t => t.refCount === type.refCount && t.wordCount === type.wordCount && t.kind === type.kind));
    values.forEach((v, i) => void (v !== null && (v.held !== Held.Constant || v.bits !== 0n) && this.setField(made, type, i, v)));
    if (made === this.next) return this.holdResults(1);
    this.result(Op.MovRef, made);
  }

  private element(op: u32, type: DefType): void {
    const t = type.fields[0].type, isTight = type.kept[0] === Kept.Tight;
    const value = op === 14 ? this.read(this.take()) : 0, i = this.read(this.take()), array = this.read(this.take()), log2 = 31 - Math.clz32(bytesOf(t));
    if (op === 14 && isRef(t)) this.emit(isTight ? Op.SetElementTight : Op.SetElementRef, array, i, value);
    else if (op === 14) this.emit(Op.SetElement, array, i, value), this.ops.push(log2);
    else if (isRef(t)) this.result(isTight ? Op.ElementTight : Op.ElementRef, array, i);
    else this.result(Op.Element, array, i, log2 > 1 ? log2 + 2 : 2 * log2 + (op === 12 ? 0 : 1));
  }

  private insist(op: Op, type: ValType): void {
    this.emit(op, this.read(this.stack[this.stack.length - 1]));
    if (op === Op.Cast) this.wide(this.castTo(type, 0));
    this.onRetype(this.types[this.types.length - 1]);
  }

  private isNull(): void {
    const start = this.ops.length, from = this.read(this.take());
    this.result(Op.IsNull, from);
    this.tested(start, new Test(Op.JNull, Op.JNotNull, from, 0, false));
  }

  wroteForReferences(op: u32, a: u32, b: u32): boolean {
    const more = op - Prefix.Gc, isOfType = more >= 0 && more <= 14;
    if (isOfType && this.m.types[a].fields.some(f => f.type === T.V128)) return false;
    if (op === 0xd0) this.result(Op.Null);
    else if (op === 0xd1) this.isNull();
    else if (op === 0xd3) this.result(Op.Same, this.read(this.take()), this.read(this.take()));
    else if (op === 0xd4) this.insist(Op.NotNull, 0);
    else if (more < 0 || op >= Prefix.Misc) return false;
    else if ((more === 0 && this.m.types[a].kept.includes(Kept.Boxed)) || (more === 5 && this.m.types[a].kept[b] === Kept.Boxed)) return false;
    else if (more < 2) this.newStruct(a, more === 0);
    else if (more < 5) this.getField(this.m.types[a], b, more === 3);
    else if (more === 5) this.setField(this.read(this.stack[this.stack.length - 2]), this.m.types[a], b, [this.take(), this.take()][0]);
    else if (more >= 11 && more <= 14) this.element(more, this.m.types[a]);
    else if (more === 15) this.result(Op.Length, this.read(this.take()));
    else if (more === 20 || more === 21) this.fits(this.castTo(a | 0, 3));
    else if (more === 22 || more === 23) this.insist(Op.Cast, a | 0);
    else return false;
    return true;
  }
}
