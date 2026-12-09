"use on demand";
"use among threads";
import { orderOf } from "../../../../rust/core.ts";
import { int } from "dough";
import { binOpText, unOpText } from "../../../lint/ast/expr.ts";
import { BinOp, UnOp } from "../../../sema/hir.ts";

const PRECEDENCE_TABLE: Inline<Lasting<Precedence[]>, 26> = [
  10, 10, 11, 11, 11, 12, 9, 9, 9, 6, 4, 5, 8, 8, 8, 8, 7, 7, 7, 7, 8, 8, 3, 2, 1, 0,
];

export function precedenceCmp(self: Precedence, other: Precedence): int {
  return orderOf(self, other);
}

/** How tightly an operator binds. Only the order matters. */
export const enum Precedence {
  Comma,
  NullishCoalescing,
  LogicalOr,
  LogicalAnd,
  BitwiseOr,
  BitwiseXor,
  BitwiseAnd,
  Equals,
  Compare,
  Shift,
  Add,
  Multiply,
  Exponentiation,
}

export function precedenceIsBitwise(self: Precedence): boolean {
  "use inline";
  if (self === Precedence.BitwiseOr || self === Precedence.BitwiseXor || self === Precedence.BitwiseAnd) return true;
  return false;
}

export function precedenceIsShift(self: Precedence): boolean {
  "use inline";
  if (self === Precedence.Shift) return true;
  return false;
}

export function precedenceIsAdditive(self: Precedence): boolean {
  "use inline";
  if (self === Precedence.Add) return true;
  return false;
}

export function binOpPrecedence(self: BinOp): Precedence {
  return PRECEDENCE_TABLE[self];
}

export function binOpAsStr(self: BinOp): string {
  return binOpText(self);
}

export function binOpIsLogical(self: BinOp): boolean {
  "use inline";
  if (self === BinOp.And || self === BinOp.Or || self === BinOp.Nullish) return true;
  return false;
}

export function binOpIsRemainder(self: BinOp): boolean {
  return self === BinOp.Rem;
}

export function unOpAsStr(self: UnOp): string {
  return unOpText(self);
}

export function unOpIsKeyword(self: UnOp): boolean {
  "use inline";
  if (self === UnOp.Typeof || self === UnOp.Void || self === UnOp.Delete) return true;
  return false;
}

export function unOpIsUpdate(self: UnOp): boolean {
  "use inline";
  if (self === UnOp.PreInc || self === UnOp.PreDec || self === UnOp.PostInc || self === UnOp.PostDec) return true;
  return false;
}

export function unOpIsPrefix(self: UnOp): boolean {
  "use inline";
  return !(self === UnOp.PostInc || self === UnOp.PostDec);
}
