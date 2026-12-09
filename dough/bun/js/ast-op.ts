"use on demand";
import { ch } from "dough";
import { NOTHING, bytesOf } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { filled, unreachable } from "../rust/core.ts";
import { AssignTarget } from "./ast-nodes.ts";

const BYTES_2b = bytesOf("+");
const BYTES_MINUS = bytesOf("-");
const BYTES_7e = bytesOf("~");
const BYTES_21 = bytesOf("!");
const BYTES_VOID = bytesOf("void");
const BYTES_TYPEOF = bytesOf("typeof");
const BYTES_DELETE = bytesOf("delete");
const BYTES_MINUS_MINUS = bytesOf("--");
const BYTES_2b_2b = bytesOf("++");
const BYTES_STAR = bytesOf("*");
const BYTES_SLASH = bytesOf("/");
const BYTES_25 = bytesOf("%");
const BYTES_STAR_STAR = bytesOf("**");
const BYTES_3c = bytesOf("<");
const BYTES_3c_3d = bytesOf("<=");
const BYTES_3e = bytesOf(">");
const BYTES_3e_3d = bytesOf(">=");
const BYTES_IN = bytesOf("in");
const BYTES_INSTANCEOF = bytesOf("instanceof");
const BYTES_3c_3c = bytesOf("<<");
const BYTES_3e_3e = bytesOf(">>");
const BYTES_3e_3e_3e = bytesOf(">>>");
const BYTES_3d_3d = bytesOf("==");
const BYTES_21_3d = bytesOf("!=");
const BYTES_3d_3d_3d = bytesOf("===");
const BYTES_21_3d_3d = bytesOf("!==");
const BYTES_QUESTION_QUESTION = bytesOf("??");
const BYTES_7c_7c = bytesOf("||");
const BYTES_26_26 = bytesOf("&&");
const BYTES_7c = bytesOf("|");
const BYTES_26 = bytesOf("&");
const BYTES_5e = bytesOf("^");
const BYTES_2c = bytesOf(",");
const BYTES_3d = bytesOf("=");
const BYTES_2b_3d = bytesOf("+=");
const BYTES_MINUS_3d = bytesOf("-=");
const BYTES_STAR_3d = bytesOf("*=");
const BYTES_SLASH_3d = bytesOf("/=");
const BYTES_25_3d = bytesOf("%=");
const BYTES_STAR_STAR_3d = bytesOf("**=");
const BYTES_3c_3c_3d = bytesOf("<<=");
const BYTES_3e_3e_3d = bytesOf(">>=");
const BYTES_3e_3e_3e_3d = bytesOf(">>>=");
const BYTES_7c_3d = bytesOf("|=");
const BYTES_26_3d = bytesOf("&=");
const BYTES_5e_3d = bytesOf("^=");
const BYTES_QUESTION_QUESTION_3d = bytesOf("??=");
const BYTES_7c_7c_3d = bytesOf("||=");
const BYTES_26_26_3d = bytesOf("&&=");

export const enum OpCode {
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

export function opCodeUnaryAssignTarget(code: OpCode): AssignTarget {
  if (code >= 7 && code <= 10) return AssignTarget.Update;
  return AssignTarget.None;
}

export function opCodeIsLeftAssociative(code: OpCode): boolean {
  return code >= 11 && code < 36 && code !== OpCode.BinPow;
}

export function opCodeIsRightAssociative(code: OpCode): boolean {
  return code >= 37 || code === OpCode.BinPow;
}

export function opCodeBinaryAssignTarget(opCode: OpCode): AssignTarget {
  const code: OpCode = opCode;
  if (code === OpCode.BinAssign) return AssignTarget.Replace;
  if (code > 37) return AssignTarget.Update;
  return AssignTarget.None;
}

export function opCodeIsPrefix(code: OpCode): boolean {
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

export function levelLt(level: Level, b: Level): boolean {
  "use inline";
  return level < b;
}

export function levelGt(level: Level, b: Level): boolean {
  "use inline";
  return level > b;
}

export function levelGte(level: Level, b: Level): boolean {
  "use inline";
  return level >= b;
}

export function levelLte(level: Level, b: Level): boolean {
  "use inline";
  return level <= b;
}

export function levelEql(level: Level, b: Level): boolean {
  "use inline";
  return level === b;
}

export function levelSub(level: Level, i: u8): Level {
  "use inline";
  return levelFromRaw(level - i);
}

export function levelAddF(level: Level, i: u8): Level {
  "use inline";
  return levelFromRaw(level + i);
}

function levelFromRaw(n: u8): Level {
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
    case ch("\t"):
      return Level.BitwiseOr;
    case ch("\n"):
      return Level.BitwiseXor;
    case 11:
      return Level.BitwiseAnd;
    case 12:
      return Level.Equals;
    case ch("\r"):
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

export class OpInfo {
  constructor(
    readonly text: Bytes,
    readonly level: Level,
    readonly isKeyword: boolean,
  ) {}

  static init(text: Bytes, level: Level, isKeyword: boolean): OpInfo {
    return new OpInfo(text, level, isKeyword);
  }
}

/**
 * `.rodata` `[Op; Code::COUNT]` indexed by [`Code`] discriminant. Exposes
 * a `get_ptr_const` accessor so downstream callers don't see the raw array.
 */
type OpTable = OpInfo[];

export function opTableGetPtrConst(opTable: OpTable, code: OpCode): OpInfo {
  "use inline";
  return opTable[code];
}

const NIL: OpInfo = OpInfo.init(NOTHING, Level.Lowest, false);

export const TABLE = ((): OpTable => {
  const t: OpInfo[] = filled<OpInfo>(53, NIL);
  // Prefix
  t[0] = OpInfo.init(BYTES_2b, Level.Prefix, false);
  t[1] = OpInfo.init(BYTES_MINUS, Level.Prefix, false);
  t[2] = OpInfo.init(BYTES_7e, Level.Prefix, false);
  t[3] = OpInfo.init(BYTES_21, Level.Prefix, false);
  t[4] = OpInfo.init(BYTES_VOID, Level.Prefix, true);
  t[5] = OpInfo.init(BYTES_TYPEOF, Level.Prefix, true);
  t[6] = OpInfo.init(BYTES_DELETE, Level.Prefix, true);
  // Prefix update
  t[7] = OpInfo.init(BYTES_MINUS_MINUS, Level.Prefix, false);
  t[8] = OpInfo.init(BYTES_2b_2b, Level.Prefix, false);
  // Postfix update
  t[9] = OpInfo.init(BYTES_MINUS_MINUS, Level.Postfix, false);
  t[10] = OpInfo.init(BYTES_2b_2b, Level.Postfix, false);
  // Left-associative
  t[11] = OpInfo.init(BYTES_2b, Level.Add, false);
  t[12] = OpInfo.init(BYTES_MINUS, Level.Add, false);
  t[13] = OpInfo.init(BYTES_STAR, Level.Multiply, false);
  t[14] = OpInfo.init(BYTES_SLASH, Level.Multiply, false);
  t[15] = OpInfo.init(BYTES_25, Level.Multiply, false);
  t[16] = OpInfo.init(BYTES_STAR_STAR, Level.Exponentiation, false);
  t[17] = OpInfo.init(BYTES_3c, Level.Compare, false);
  t[18] = OpInfo.init(BYTES_3c_3d, Level.Compare, false);
  t[19] = OpInfo.init(BYTES_3e, Level.Compare, false);
  t[20] = OpInfo.init(BYTES_3e_3d, Level.Compare, false);
  t[21] = OpInfo.init(BYTES_IN, Level.Compare, true);
  t[22] = OpInfo.init(BYTES_INSTANCEOF, Level.Compare, true);
  t[23] = OpInfo.init(BYTES_3c_3c, Level.Shift, false);
  t[24] = OpInfo.init(BYTES_3e_3e, Level.Shift, false);
  t[25] = OpInfo.init(BYTES_3e_3e_3e, Level.Shift, false);
  t[26] = OpInfo.init(BYTES_3d_3d, Level.Equals, false);
  t[27] = OpInfo.init(BYTES_21_3d, Level.Equals, false);
  t[28] = OpInfo.init(BYTES_3d_3d_3d, Level.Equals, false);
  t[29] = OpInfo.init(BYTES_21_3d_3d, Level.Equals, false);
  t[30] = OpInfo.init(BYTES_QUESTION_QUESTION, Level.NullishCoalescing, false);
  t[31] = OpInfo.init(BYTES_7c_7c, Level.LogicalOr, false);
  t[32] = OpInfo.init(BYTES_26_26, Level.LogicalAnd, false);
  t[33] = OpInfo.init(BYTES_7c, Level.BitwiseOr, false);
  t[34] = OpInfo.init(BYTES_26, Level.BitwiseAnd, false);
  t[35] = OpInfo.init(BYTES_5e, Level.BitwiseXor, false);
  // Non-associative
  t[36] = OpInfo.init(BYTES_2c, Level.Comma, false);
  // Right-associative
  t[37] = OpInfo.init(BYTES_3d, Level.Assign, false);
  t[38] = OpInfo.init(BYTES_2b_3d, Level.Assign, false);
  t[39] = OpInfo.init(BYTES_MINUS_3d, Level.Assign, false);
  t[40] = OpInfo.init(BYTES_STAR_3d, Level.Assign, false);
  t[41] = OpInfo.init(BYTES_SLASH_3d, Level.Assign, false);
  t[42] = OpInfo.init(BYTES_25_3d, Level.Assign, false);
  t[43] = OpInfo.init(BYTES_STAR_STAR_3d, Level.Assign, false);
  t[44] = OpInfo.init(BYTES_3c_3c_3d, Level.Assign, false);
  t[45] = OpInfo.init(BYTES_3e_3e_3d, Level.Assign, false);
  t[46] = OpInfo.init(BYTES_3e_3e_3e_3d, Level.Assign, false);
  t[47] = OpInfo.init(BYTES_7c_3d, Level.Assign, false);
  t[48] = OpInfo.init(BYTES_26_3d, Level.Assign, false);
  t[49] = OpInfo.init(BYTES_5e_3d, Level.Assign, false);
  t[50] = OpInfo.init(BYTES_QUESTION_QUESTION_3d, Level.Assign, false);
  t[51] = OpInfo.init(BYTES_7c_7c_3d, Level.Assign, false);
  t[52] = OpInfo.init(BYTES_26_26_3d, Level.Assign, false);
  return t;
})();
