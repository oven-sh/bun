import { Ref } from "../rust/core.ts";
import { Failure, ThrownFailure } from "./base/failure.ts";
import { T } from "./ast-lexer-tables.ts";
import { Level, OpCode, levelAddF, levelEql, levelGte, levelLt, levelSub } from "./ast-op.ts";
import {
  Continuation,
  sfxHandleTypescriptAs,
  sfxTAsterisk,
  sfxTAsteriskAsterisk,
  sfxTAsteriskAsteriskEquals,
  sfxTAsteriskEquals,
  sfxTComma,
  sfxTDot,
  sfxTEqualsEquals,
  sfxTEqualsEqualsEquals,
  sfxTExclamation,
  sfxTExclamationEquals,
  sfxTExclamationEqualsEquals,
  sfxTGreaterThan,
  sfxTGreaterThanEquals,
  sfxTGreaterThanGreaterThan,
  sfxTGreaterThanGreaterThanEquals,
  sfxTGreaterThanGreaterThanGreaterThan,
  sfxTGreaterThanGreaterThanGreaterThanEquals,
  sfxTLessThan,
  sfxTLessThanEquals,
  sfxTLessThanLessThan,
  sfxTLessThanLessThanEquals,
  sfxTMinus,
  sfxTMinusEquals,
  sfxTMinusMinus,
  sfxTNoSubstitutionTemplateLiteral,
  sfxTOpenBracket,
  sfxTOpenParen,
  sfxTPercent,
  sfxTPercentEquals,
  sfxTPlus,
  sfxTPlusEquals,
  sfxTPlusPlus,
  sfxTQuestion,
  sfxTQuestionDot,
  sfxTQuestionQuestion,
  sfxTQuestionQuestionEquals,
  sfxTSlash,
  sfxTSlashEquals,
  sfxTTemplateHead,
} from "./parse-suffix.ts";
import { EBinary } from "./ast-e.ts";
import { EFlags, Expr, ExprTag } from "./ast-expr.ts";
import { loc } from "./parser-lexer.ts";
import { next, unexpected } from "./parser-lexer-3.ts";
import { DeferredErrors } from "./parser-parser-2.ts";
import { parseExpr } from "./parser-parse.ts";
import { P } from "./parser-p.ts";
import { newExprEBinary } from "./parser-p-3.ts";
import { NoOptionalChain, OptionalChain } from "./ast-nodes.ts";

function sfxTBarBar(p: P, level: Level, left: Ref<Expr>, flags: EFlags): Continuation {
  if (levelGte(level, Level.LogicalOr)) return Continuation.Done;
  // Prevent "||" inside "??" from the right
  if (levelEql(level, Level.NullishCoalescing)) {
    unexpected(p.lexer);
    throw new ThrownFailure(Failure.SyntaxError);
  }
  next(p.lexer);
  const right = parseExpr(p, Level.LogicalOr);
  const loc = left.value.loc;
  const prev = left.value;
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinLogicalOr), loc);
  if (levelLt(level, Level.NullishCoalescing)) {
    left.value = parseSuffix(p, left.value, levelAddF(Level.NullishCoalescing, 1), null, flags);
    if (p.lexer.is(T.TQuestionQuestion)) {
      unexpected(p.lexer);
      throw new ThrownFailure(Failure.SyntaxError);
    }
  }
  return Continuation.Next;
}

function sfxTBarBarEquals(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, levelSub(Level.Assign, 1));
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinLogicalOrAssign), loc);
  return Continuation.Next;
}

function sfxTAmpersandAmpersand(p: P, level: Level, left: Ref<Expr>, flags: EFlags): Continuation {
  if (levelGte(level, Level.LogicalAnd)) return Continuation.Done;
  // Prevent "&&" inside "??" from the right
  if (levelEql(level, Level.NullishCoalescing)) {
    unexpected(p.lexer);
    throw new ThrownFailure(Failure.SyntaxError);
  }
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, Level.LogicalAnd);
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinLogicalAnd), loc);
  // Prevent "&&" inside "??" from the left
  if (levelLt(level, Level.NullishCoalescing)) {
    left.value = parseSuffix(p, left.value, levelAddF(Level.NullishCoalescing, 1), null, flags);
    if (p.lexer.is(T.TQuestionQuestion)) {
      unexpected(p.lexer);
      throw new ThrownFailure(Failure.SyntaxError);
    }
  }
  return Continuation.Next;
}

function sfxTAmpersandAmpersandEquals(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, levelSub(Level.Assign, 1));
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinLogicalAndAssign), loc);
  return Continuation.Next;
}

function sfxTBar(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.BitwiseOr)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, Level.BitwiseOr);
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinBitwiseOr), loc);
  return Continuation.Next;
}

function sfxTBarEquals(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, levelSub(Level.Assign, 1));
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinBitwiseOrAssign), loc);
  return Continuation.Next;
}

function sfxTAmpersand(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.BitwiseAnd)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, Level.BitwiseAnd);
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinBitwiseAnd), loc);
  return Continuation.Next;
}

function sfxTAmpersandEquals(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, levelSub(Level.Assign, 1));
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinBitwiseAndAssign), loc);
  return Continuation.Next;
}

function sfxTCaret(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.BitwiseXor)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, Level.BitwiseXor);
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinBitwiseXor), loc);
  return Continuation.Next;
}

function sfxTCaretEquals(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, levelSub(Level.Assign, 1));
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinBitwiseXorAssign), loc);
  return Continuation.Next;
}

function sfxTEquals(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, levelSub(Level.Assign, 1));
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinAssign), loc);
  return Continuation.Next;
}

function sfxTIn(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Compare) || !p.allowIn) return Continuation.Done;
  // Warn about "!a in b" instead of "!(a in b)"
  const data = left.value.data;
  if (data.kind === ExprTag.EUnary) {
    const unary = data.value;
    if (unary.op === OpCode.UnNot) {
    }
  }
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, Level.Compare);
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinIn), loc);
  return Continuation.Next;
}

function sfxTInstanceof(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Compare)) return Continuation.Done;
  // Warn about "!a instanceof b" instead of "!(a instanceof b)". Here's an
  // example of code with this problem: https://github.com/mrdoob/three.js/pull/11182.
  if (!p.options.suppressWarningsAboutWeirdCode) {
    const data = left.value.data;
    if (data.kind === ExprTag.EUnary) {
      const unary = data.value;
      if (unary.op === OpCode.UnNot) {
      }
    }
  }
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, Level.Compare);
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinInstanceof), loc);
  return Continuation.Next;
}

export function parseSuffix(p: P, left: Expr, level: Level, errors: DeferredErrors | null, flags: EFlags): Expr {
  const held = new Ref<Expr>(left);
  const p2 = p;
  const optionalChain = new Ref<OptionalChain | NoOptionalChain>(NoOptionalChain.None);
  for (;;) {
    if (loc(p2.lexer) === p2.afterArrowBodyLoc) {
      for (;;) {
        if (p2.lexer.is(T.TComma)) {
          if (levelGte(level, Level.Comma)) return held.value;
          next(p2.lexer);
          const loc2 = held.value.loc;
          const prev = held.value;
          const right = parseExpr(p2, Level.Comma);
          held.value = newExprEBinary(p2, new EBinary(prev, right, OpCode.BinComma), loc2);
          continue;
        }
        return held.value;
      }
    }
    if (p.typescript) if (p2.forbidSuffixAfterAsLoc > -1 && loc(p2.lexer) === p2.forbidSuffixAfterAsLoc) break;
    // Reset the optional chain flag by default. That way we won't accidentally
    // treat "c.d" as OptionalChainContinue in "a?.b + c.d".
    const oldOptionalChain = optionalChain.value;
    optionalChain.value = NoOptionalChain.None;
    // Each of these tokens are split into a function to conserve
    // stack space.
    let continuation: Continuation;
    switch (p2.lexer.token as T) {
      case T.TAmpersand:
        continuation = sfxTAmpersand(p2, level, held);
        break;
      case T.TAmpersandAmpersandEquals:
        continuation = sfxTAmpersandAmpersandEquals(p2, level, held);
        break;
      case T.TAmpersandEquals:
        continuation = sfxTAmpersandEquals(p2, level, held);
        break;
      case T.TAsterisk:
        continuation = sfxTAsterisk(p2, level, held);
        break;
      case T.TAsteriskAsterisk:
        continuation = sfxTAsteriskAsterisk(p2, level, held);
        break;
      case T.TAsteriskAsteriskEquals:
        continuation = sfxTAsteriskAsteriskEquals(p2, level, held);
        break;
      case T.TAsteriskEquals:
        continuation = sfxTAsteriskEquals(p2, level, held);
        break;
      case T.TBar:
        continuation = sfxTBar(p2, level, held);
        break;
      case T.TBarBarEquals:
        continuation = sfxTBarBarEquals(p2, level, held);
        break;
      case T.TBarEquals:
        continuation = sfxTBarEquals(p2, level, held);
        break;
      case T.TCaret:
        continuation = sfxTCaret(p2, level, held);
        break;
      case T.TCaretEquals:
        continuation = sfxTCaretEquals(p2, level, held);
        break;
      case T.TComma:
        continuation = sfxTComma(p2, level, held);
        break;
      case T.TEquals:
        continuation = sfxTEquals(p2, level, held);
        break;
      case T.TEqualsEquals:
        continuation = sfxTEqualsEquals(p2, level, held);
        break;
      case T.TEqualsEqualsEquals:
        continuation = sfxTEqualsEqualsEquals(p2, level, held);
        break;
      case T.TExclamationEquals:
        continuation = sfxTExclamationEquals(p2, level, held);
        break;
      case T.TExclamationEqualsEquals:
        continuation = sfxTExclamationEqualsEquals(p2, level, held);
        break;
      case T.TGreaterThan:
        continuation = sfxTGreaterThan(p2, level, held);
        break;
      case T.TGreaterThanEquals:
        continuation = sfxTGreaterThanEquals(p2, level, held);
        break;
      case T.TGreaterThanGreaterThan:
        continuation = sfxTGreaterThanGreaterThan(p2, level, held);
        break;
      case T.TGreaterThanGreaterThanEquals:
        continuation = sfxTGreaterThanGreaterThanEquals(p2, level, held);
        break;
      case T.TGreaterThanGreaterThanGreaterThan:
        continuation = sfxTGreaterThanGreaterThanGreaterThan(p2, level, held);
        break;
      case T.TGreaterThanGreaterThanGreaterThanEquals:
        continuation = sfxTGreaterThanGreaterThanGreaterThanEquals(p2, level, held);
        break;
      case T.TIn:
        continuation = sfxTIn(p2, level, held);
        break;
      case T.TInstanceof:
        continuation = sfxTInstanceof(p2, level, held);
        break;
      case T.TLessThanEquals:
        continuation = sfxTLessThanEquals(p2, level, held);
        break;
      case T.TLessThanLessThanEquals:
        continuation = sfxTLessThanLessThanEquals(p2, level, held);
        break;
      case T.TMinus:
        continuation = sfxTMinus(p2, level, held);
        break;
      case T.TMinusEquals:
        continuation = sfxTMinusEquals(p2, level, held);
        break;
      case T.TMinusMinus:
        continuation = sfxTMinusMinus(p2, level, held);
        break;
      case T.TPercent:
        continuation = sfxTPercent(p2, level, held);
        break;
      case T.TPercentEquals:
        continuation = sfxTPercentEquals(p2, level, held);
        break;
      case T.TPlus:
        continuation = sfxTPlus(p2, level, held);
        break;
      case T.TPlusEquals:
        continuation = sfxTPlusEquals(p2, level, held);
        break;
      case T.TPlusPlus:
        continuation = sfxTPlusPlus(p2, level, held);
        break;
      case T.TQuestionQuestion:
        continuation = sfxTQuestionQuestion(p2, level, held);
        break;
      case T.TQuestionQuestionEquals:
        continuation = sfxTQuestionQuestionEquals(p2, level, held);
        break;
      case T.TSlash:
        continuation = sfxTSlash(p2, level, held);
        break;
      case T.TSlashEquals:
        continuation = sfxTSlashEquals(p2, level, held);
        break;
      case T.TExclamation:
        continuation = sfxTExclamation(p2, optionalChain, oldOptionalChain);
        break;
      case T.TBarBar:
        continuation = sfxTBarBar(p2, level, held, flags);
        break;
      case T.TAmpersandAmpersand:
        continuation = sfxTAmpersandAmpersand(p2, level, held, flags);
        break;
      case T.TQuestion:
        continuation = sfxTQuestion(p2, level, errors, held, flags);
        break;
      case T.TQuestionDot:
        continuation = sfxTQuestionDot(p2, level, optionalChain, held);
        break;
      case T.TTemplateHead:
        continuation = sfxTTemplateHead(p2, level, optionalChain, oldOptionalChain, held);
        break;
      case T.TLessThan:
        continuation = sfxTLessThan(p2, level, optionalChain, oldOptionalChain, held);
        break;
      case T.TOpenParen:
        continuation = sfxTOpenParen(p2, level, optionalChain, oldOptionalChain, held);
        break;
      case T.TNoSubstitutionTemplateLiteral:
        continuation = sfxTNoSubstitutionTemplateLiteral(p2, level, optionalChain, oldOptionalChain, held);
        break;
      case T.TOpenBracket:
        continuation = sfxTOpenBracket(p2, optionalChain, oldOptionalChain, held, flags);
        break;
      case T.TDot:
        continuation = sfxTDot(p2, optionalChain, oldOptionalChain, held);
        break;
      case T.TLessThanLessThan:
        continuation = sfxTLessThanLessThan(p2, level, optionalChain, oldOptionalChain, held);
        break;
      default:
        continuation = sfxHandleTypescriptAs(p2, level);
    }
    if (continuation !== Continuation.Next) break;
  }
  return held.value;
}
