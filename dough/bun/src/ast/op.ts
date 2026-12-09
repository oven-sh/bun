"use on demand";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { filled } from "../../rust/vec.ts";
import { letters } from "dough";
import { AssignTarget } from "./nodes.ts";

export const enum Code {
  UnPos,
  UnNeg,
  UnCpl,
  UnNot,
  UnVoid,
  UnTypeof,
  UnDelete,
  UnPreDec,
  UnPreInc,
  UnPostDec,
  UnPostInc,
  /** Left-associative */
  BinAdd,
  /** Left-associative */
  BinSub,
  /** Left-associative */
  BinMul,
  /** Left-associative */
  BinDiv,
  /** Left-associative */
  BinRem,
  /** Left-associative */
  BinPow,
  /** Left-associative */
  BinLt,
  /** Left-associative */
  BinLe,
  /** Left-associative */
  BinGt,
  /** Left-associative */
  BinGe,
  /** Left-associative */
  BinIn,
  /** Left-associative */
  BinInstanceof,
  /** Left-associative */
  BinShl,
  /** Left-associative */
  BinShr,
  /** Left-associative */
  BinUShr,
  /** Left-associative */
  BinLooseEq,
  /** Left-associative */
  BinLooseNe,
  /** Left-associative */
  BinStrictEq,
  /** Left-associative */
  BinStrictNe,
  /** Left-associative */
  BinNullishCoalescing,
  /** Left-associative */
  BinLogicalOr,
  /** Left-associative */
  BinLogicalAnd,
  /** Left-associative */
  BinBitwiseOr,
  /** Left-associative */
  BinBitwiseAnd,
  /** Left-associative */
  BinBitwiseXor,
  /** Non-associative */
  BinComma,
  /** Right-associative */
  BinAssign,
  /** Right-associative */
  BinAddAssign,
  /** Right-associative */
  BinSubAssign,
  /** Right-associative */
  BinMulAssign,
  /** Right-associative */
  BinDivAssign,
  /** Right-associative */
  BinRemAssign,
  /** Right-associative */
  BinPowAssign,
  /** Right-associative */
  BinShlAssign,
  /** Right-associative */
  BinShrAssign,
  /** Right-associative */
  BinUShrAssign,
  /** Right-associative */
  BinBitwiseOrAssign,
  /** Right-associative */
  BinBitwiseAndAssign,
  /** Right-associative */
  BinBitwiseXorAssign,
  /** Right-associative */
  BinNullishCoalescingAssign,
  /** Right-associative */
  BinLogicalOrAssign,
  /** Right-associative */
  BinLogicalAndAssign,
}

export function codeUnaryAssignTarget(code: Code): AssignTarget {
  "use inline";
  if (code >= 7 && code <= 10) return AssignTarget.Update;
  return AssignTarget.None;
}

export function codeIsLeftAssociative(code: Code): boolean {
  "use inline";
  return code >= 11 && code < 36 && code !== Code.BinPow;
}

export function codeIsRightAssociative(code: Code): boolean {
  "use inline";
  return code >= 37 || code === Code.BinPow;
}

export function codeBinaryAssignTarget(self: Code): AssignTarget {
  "use inline";
  if (self === Code.BinAssign) return AssignTarget.Replace;
  if (self > 37) return AssignTarget.Update;
  return AssignTarget.None;
}

export function codeIsPrefix(code: Code): boolean {
  return code < 9;
}

export const enum Level {
  Lowest,
  Comma,
  Spread,
  Yield,
  Assign,
  Conditional,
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
  Prefix,
  Postfix,
  New,
  Call,
  Member,
}

export function levelLt(self: Level, b: Level): boolean {
  return self < b;
}

export function levelGt(self: Level, b: Level): boolean {
  return self > b;
}

export function levelGte(self: Level, b: Level): boolean {
  return self >= b;
}

export function levelLte(self: Level, b: Level): boolean {
  return self <= b;
}

export function levelEql(self: Level, b: Level): boolean {
  return self === b;
}

export function levelSub(self: Level, i: u8): Level {
  "use inline";
  return levelFromRaw((self - i) & 255);
}

export function levelAddF(self: Level, i: u8): Level {
  "use inline";
  return levelFromRaw((self + i) & 255);
}

function levelFromRaw(n: u8): Level {
  // Callers only pass values derived from a valid `Level` discriminant
  // ±1 (`sub`/`add_f`); decode by exhaustive match so an out-of-range
  // shift traps in release too instead of fabricating an invalid
  // discriminant.
  switch (n) {
    case 0:
      return Level.Lowest;
    case 1:
      return Level.Comma;
    case 2:
      return Level.Spread;
    case 3:
      return Level.Yield;
    case 4:
      return Level.Assign;
    case 5:
      return Level.Conditional;
    case 6:
      return Level.NullishCoalescing;
    case 7:
      return Level.LogicalOr;
    case 8:
      return Level.LogicalAnd;
    case 9:
      return Level.BitwiseOr;
    case 10:
      return Level.BitwiseXor;
    case 11:
      return Level.BitwiseAnd;
    case 12:
      return Level.Equals;
    case 13:
      return Level.Compare;
    case 14:
      return Level.Shift;
    case 15:
      return Level.Add;
    case 16:
      return Level.Multiply;
    case 17:
      return Level.Exponentiation;
    case 18:
      return Level.Prefix;
    case 19:
      return Level.Postfix;
    case 20:
      return Level.New;
    case 21:
      return Level.Call;
    case 22:
      return Level.Member;
    default:
      unreachable();
  }
}

export class Op implements Value {
  constructor(
    readonly text: Bytes,
    readonly level: Level,
    readonly isKeyword: boolean,
  ) {}

  static init(text: Bytes, level: Level, isKeyword: boolean): Op {
    return new Op(text, level, isKeyword);
  }
}

export function tableGetPtrConst(self: Lasting<Op[]>, code: Code): Op {
  return self[code];
}

const NIL: Op = Op.init(NOTHING, Level.Lowest, false);

export const TABLE: Lasting<Op[]> = ((): Lasting<Op[]> => {
  const t = filled(53, NIL);
  t[0] = Op.init(letters("+"), Level.Prefix, false);
  t[1] = Op.init(letters("-"), Level.Prefix, false);
  t[2] = Op.init(letters("~"), Level.Prefix, false);
  t[3] = Op.init(letters("!"), Level.Prefix, false);
  t[4] = Op.init(letters("void"), Level.Prefix, true);
  t[5] = Op.init(letters("typeof"), Level.Prefix, true);
  t[6] = Op.init(letters("delete"), Level.Prefix, true);
  t[7] = Op.init(letters("--"), Level.Prefix, false);
  t[8] = Op.init(letters("++"), Level.Prefix, false);
  t[9] = Op.init(letters("--"), Level.Postfix, false);
  t[10] = Op.init(letters("++"), Level.Postfix, false);
  t[11] = Op.init(letters("+"), Level.Add, false);
  t[12] = Op.init(letters("-"), Level.Add, false);
  t[13] = Op.init(letters("*"), Level.Multiply, false);
  t[14] = Op.init(letters("/"), Level.Multiply, false);
  t[15] = Op.init(letters("%"), Level.Multiply, false);
  t[16] = Op.init(letters("**"), Level.Exponentiation, false);
  t[17] = Op.init(letters("<"), Level.Compare, false);
  t[18] = Op.init(letters("<="), Level.Compare, false);
  t[19] = Op.init(letters(">"), Level.Compare, false);
  t[20] = Op.init(letters(">="), Level.Compare, false);
  t[21] = Op.init(letters("in"), Level.Compare, true);
  t[22] = Op.init(letters("instanceof"), Level.Compare, true);
  t[23] = Op.init(letters("<<"), Level.Shift, false);
  t[24] = Op.init(letters(">>"), Level.Shift, false);
  t[25] = Op.init(letters(">>>"), Level.Shift, false);
  t[26] = Op.init(letters("=="), Level.Equals, false);
  t[27] = Op.init(letters("!="), Level.Equals, false);
  t[28] = Op.init(letters("==="), Level.Equals, false);
  t[29] = Op.init(letters("!=="), Level.Equals, false);
  t[30] = Op.init(letters("??"), Level.NullishCoalescing, false);
  t[31] = Op.init(letters("||"), Level.LogicalOr, false);
  t[32] = Op.init(letters("&&"), Level.LogicalAnd, false);
  t[33] = Op.init(letters("|"), Level.BitwiseOr, false);
  t[34] = Op.init(letters("&"), Level.BitwiseAnd, false);
  t[35] = Op.init(letters("^"), Level.BitwiseXor, false);
  t[36] = Op.init(letters(","), Level.Comma, false);
  t[37] = Op.init(letters("="), Level.Assign, false);
  t[38] = Op.init(letters("+="), Level.Assign, false);
  t[39] = Op.init(letters("-="), Level.Assign, false);
  t[40] = Op.init(letters("*="), Level.Assign, false);
  t[41] = Op.init(letters("/="), Level.Assign, false);
  t[42] = Op.init(letters("%="), Level.Assign, false);
  t[43] = Op.init(letters("**="), Level.Assign, false);
  t[44] = Op.init(letters("<<="), Level.Assign, false);
  t[45] = Op.init(letters(">>="), Level.Assign, false);
  t[46] = Op.init(letters(">>>="), Level.Assign, false);
  t[47] = Op.init(letters("|="), Level.Assign, false);
  t[48] = Op.init(letters("&="), Level.Assign, false);
  t[49] = Op.init(letters("^="), Level.Assign, false);
  t[50] = Op.init(letters("??="), Level.Assign, false);
  t[51] = Op.init(letters("||="), Level.Assign, false);
  t[52] = Op.init(letters("&&="), Level.Assign, false);
  return t.slice();
})();
