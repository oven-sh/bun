import { bytesOf } from "../rust/bytes.ts";
import { Ref, unreachable } from "../rust/core.ts";
import { Failure, ThrownFailure } from "./base/failure.ts";
import { storeNameInRef } from "./by-hand.ts";
import { T, tIsAssign } from "./ast-lexer-tables.ts";
import { Level, OpCode, levelGte, levelLt, levelSub } from "./ast-op.ts";
import { sideEffectsToNullOrUndefined } from "./scan-side-effects-2.ts";
import { skipTypeScriptType } from "./parse-skip-typescript.ts";
import { skipTypeScriptTypeArguments, trySkipTypeScriptTypeArgumentsWithBacktracking } from "./parse-skip-typescript-3.ts";
import { CallUnwrap, EBinary, ECall, EDot, EIndex, EUnary, callKindOf } from "./ast-e.ts";
import { EIf, ETemplate, TemplateContentsKind, TemplateTag } from "./ast-e-2.ts";
import { EFlags, EXPR_EMPTY, Expr, ExprTag } from "./ast-expr.ts";
import { isIdentifierOrKeyword, loc } from "./parser-lexer.ts";
import { expect } from "./parser-lexer-2.ts";
import { expected, isContextualKeyword, next, unexpected } from "./parser-lexer-3.ts";
import { range } from "./parser-lexer-4.ts";
import { rawTemplateContents } from "./parser-lexer-5.ts";
import { DeferredErrors } from "./parser-parser-2.ts";
import { parseCallArgs, parseExpr, parseExprWithFlags, parseTemplateParts } from "./parser-parse.ts";
import { P } from "./parser-p.ts";
import {
  newExprEBinary,
  newExprECall,
  newExprEDot,
  newExprEIf,
  newExprEIndex,
  newExprEPrivateIdentifier,
  newExprETemplate,
  newExprEUnary,
} from "./parser-p-3.ts";
import { NoOptionalChain, OptionalChain } from "./ast-nodes.ts";

const BYTES_AS = bytesOf("as");
const BYTES_SATISFIES = bytesOf("satisfies");

export const enum Continuation {
  Next,
  Done,
}

export function sfxHandleTypescriptAs(p: P, level: Level): Continuation {
  if (
    p.typescript &&
    levelLt(level, Level.Compare) &&
    !p.lexer.hasNewlineBefore &&
    (isContextualKeyword(p.lexer, BYTES_AS) || isContextualKeyword(p.lexer, BYTES_SATISFIES))
  ) {
    next(p.lexer);
    skipTypeScriptType(p, Level.Lowest);
    // These tokens are not allowed to follow a cast expression. This isn't
    // an outright error because it may be on a new line, in which case it's
    // the start of a new expression when it's after a cast:
    //
    //   x = y as z
    //   (something);
    //
    if (
      p.lexer.is(T.TPlusPlus) ||
      p.lexer.is(T.TMinusMinus) ||
      p.lexer.is(T.TNoSubstitutionTemplateLiteral) ||
      p.lexer.is(T.TTemplateHead) ||
      p.lexer.is(T.TOpenParen) ||
      p.lexer.is(T.TOpenBracket) ||
      p.lexer.is(T.TQuestionDot)
    ) {
      p.forbidSuffixAfterAsLoc = loc(p.lexer);
      return Continuation.Done;
    }
    if (tIsAssign(p.lexer.token)) {
      p.forbidSuffixAfterAsLoc = loc(p.lexer);
      return Continuation.Done;
    }
    return Continuation.Next;
  }
  return Continuation.Done;
}

export function sfxTDot(
  p: P,
  optionalChain: Ref<OptionalChain | NoOptionalChain>,
  oldOptionalChain: OptionalChain | NoOptionalChain,
  left: Ref<Expr>,
): Continuation {
  next(p.lexer);
  const target = left.value;
  if (p.lexer.is(T.TPrivateIdentifier) && p.allowPrivateIdentifiers) {
    // "a.#b"
    // "a?.b.#c"
    const data = left.value.data;
    if (data.kind === ExprTag.ESuper) expected(p.lexer, T.TIdentifier);
    const name = p.lexer.identifier;
    const nameLoc = loc(p.lexer);
    next(p.lexer);
    const ref = storeNameInRef(p, name);
    const loc2 = left.value.loc;
    const index = newExprEPrivateIdentifier(p, ref, nameLoc);
    left.value = newExprEIndex(p, new EIndex(index, target, oldOptionalChain, false), loc2);
  } else {
    // "a.b"
    // "a?.b.c"
    if (!isIdentifierOrKeyword(p.lexer)) expect(p.lexer, T.TIdentifier);
    // `E::Dot::name` is spelled `&'static [u8]` but actually holds an
    // arena-owned slice; the lexer hands back `&'a [u8]`.
    const name = p.lexer.identifier;
    const nameLoc = loc(p.lexer);
    next(p.lexer);
    const data = target.data;
    if (data.kind === ExprTag.EImportMeta) {
    }
    const loc2 = left.value.loc;
    left.value = newExprEDot(p, new EDot(target, name, nameLoc, oldOptionalChain, false, CallUnwrap.Never, false), loc2);
  }
  optionalChain.value = oldOptionalChain;
  return Continuation.Next;
}

export function sfxTQuestionDot(p: P, level: Level, optionalChain: Ref<OptionalChain | NoOptionalChain>, left: Ref<Expr>): Continuation {
  next(p.lexer);
  let optionalStart: OptionalChain | NoOptionalChain = OptionalChain.Start;
  // Remove unnecessary optional chains
  if (p.options.features.minifySyntax) {
    const result = sideEffectsToNullOrUndefined(p, left.value.data);
    if (result !== null) if (!result.value) optionalStart = NoOptionalChain.None;
  }
  switch (p.lexer.token as T) {
    case T.TOpenBracket: {
      // "a?.[b]"
      next(p.lexer);
      // allow "in" inside the brackets;
      const oldAllowIn = p.allowIn;
      p.allowIn = true;
      const index = parseExpr(p, Level.Lowest);
      p.allowIn = oldAllowIn;
      expect(p.lexer, T.TCloseBracket);
      const loc2 = left.value.loc;
      const target = left.value;
      left.value = newExprEIndex(p, new EIndex(index, target, optionalStart, false), loc2);
      break;
    }
    case T.TOpenParen: {
      // "a?.()"
      if (levelGte(level, Level.Call)) return Continuation.Done;
      const listLoc = parseCallArgs(p);
      const loc2 = left.value.loc;
      const target = left.value;
      left.value = newExprECall(
        p,
        new ECall(target, listLoc.list, optionalStart, callKindOf(target), listLoc.loc, CallUnwrap.Never, false),
        loc2,
      );
      break;
    }
    case T.TLessThan:
    case T.TLessThanLessThan: {
      // "a?.<T>()"
      if (!p.typescript) {
        expected(p.lexer, T.TIdentifier);
        throw new ThrownFailure(Failure.SyntaxError);
      }
      skipTypeScriptTypeArguments(false, false, p);
      if (!p.lexer.is(T.TOpenParen)) expected(p.lexer, T.TOpenParen);
      if (levelGte(level, Level.Call)) return Continuation.Done;
      const listLoc = parseCallArgs(p);
      const loc2 = left.value.loc;
      const target = left.value;
      left.value = newExprECall(
        p,
        new ECall(target, listLoc.list, optionalStart, callKindOf(target), listLoc.loc, CallUnwrap.Never, false),
        loc2,
      );
      break;
    }
    default:
      if (p.lexer.is(T.TPrivateIdentifier) && p.allowPrivateIdentifiers) {
        // "a?.#b"
        const name = p.lexer.identifier;
        const nameLoc = loc(p.lexer);
        next(p.lexer);
        const ref = storeNameInRef(p, name);
        const loc2 = left.value.loc;
        const target = left.value;
        const index = newExprEPrivateIdentifier(p, ref, nameLoc);
        left.value = newExprEIndex(p, new EIndex(index, target, optionalStart, false), loc2);
      } else {
        // "a?.b"
        if (!isIdentifierOrKeyword(p.lexer)) expect(p.lexer, T.TIdentifier);
        const name = p.lexer.identifier;
        const nameLoc = loc(p.lexer);
        next(p.lexer);
        const loc2 = left.value.loc;
        const target = left.value;
        left.value = newExprEDot(p, new EDot(target, name, nameLoc, optionalStart, false, CallUnwrap.Never, false), loc2);
      }
  }
  // Only continue if we have started
  if (optionalStart !== NoOptionalChain.None && optionalStart === OptionalChain.Start) optionalChain.value = OptionalChain.Continuation;
  return Continuation.Next;
}

export function sfxTNoSubstitutionTemplateLiteral(
  p: P,
  level: Level,
  optionalChain: Ref<OptionalChain | NoOptionalChain>,
  oldOptionalChain: OptionalChain | NoOptionalChain,
  left: Ref<Expr>,
): Continuation {
  if (oldOptionalChain !== NoOptionalChain.None)
    p.log.error(p.source, range(p.lexer), "Template literals cannot have an optional chain as a tag");
  // p.markSyntaxFeature(compat.TemplateLiteral, p.lexer.Range());
  const head = rawTemplateContents(p.lexer);
  next(p.lexer);
  const loc = left.value.loc;
  const tag = left.value;
  left.value = newExprETemplate(
    p,
    new ETemplate(TemplateTag.create(tag), ETemplate.emptyParts(), { kind: TemplateContentsKind.Raw, value: head }),
    loc,
  );
  return Continuation.Next;
}

export function sfxTTemplateHead(
  p: P,
  level: Level,
  optionalChain: Ref<OptionalChain | NoOptionalChain>,
  oldOptionalChain: OptionalChain | NoOptionalChain,
  left: Ref<Expr>,
): Continuation {
  if (oldOptionalChain !== NoOptionalChain.None)
    p.log.error(p.source, range(p.lexer), "Template literals cannot have an optional chain as a tag");
  // p.markSyntaxFeature(compat.TemplateLiteral, p.lexer.Range());
  const head = rawTemplateContents(p.lexer);
  const [parts, tailLoc] = parseTemplateParts(p, true);
  const tag = left.value;
  const loc = left.value.loc;
  left.value = newExprETemplate(p, new ETemplate(TemplateTag.create(tag), parts, { kind: TemplateContentsKind.Raw, value: head }), loc);
  return Continuation.Next;
}

export function sfxTOpenBracket(
  p: P,
  optionalChain: Ref<OptionalChain | NoOptionalChain>,
  oldOptionalChain: OptionalChain | NoOptionalChain,
  left: Ref<Expr>,
  flags: EFlags,
): Continuation {
  // When parsing a decorator, ignore EIndex expressions since they may be
  // part of a computed property:
  //
  //   class Foo {
  //     @foo ['computed']() {}
  //   }
  //
  // This matches the behavior of the TypeScript compiler.
  if (flags === EFlags.TsDecorator) return Continuation.Done;
  next(p.lexer);
  // Allow "in" inside the brackets
  const oldAllowIn = p.allowIn;
  p.allowIn = true;
  const index = parseExpr(p, Level.Lowest);
  p.allowIn = oldAllowIn;
  expect(p.lexer, T.TCloseBracket);
  const loc = left.value.loc;
  const target = left.value;
  left.value = newExprEIndex(p, new EIndex(index, target, oldOptionalChain, false), loc);
  optionalChain.value = oldOptionalChain;
  return Continuation.Next;
}

export function sfxTOpenParen(
  p: P,
  level: Level,
  optionalChain: Ref<OptionalChain | NoOptionalChain>,
  oldOptionalChain: OptionalChain | NoOptionalChain,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Call)) return Continuation.Done;
  const listLoc = parseCallArgs(p);
  const loc = left.value.loc;
  const target = left.value;
  left.value = newExprECall(
    p,
    new ECall(target, listLoc.list, oldOptionalChain, callKindOf(target), listLoc.loc, CallUnwrap.Never, false),
    loc,
  );
  optionalChain.value = oldOptionalChain;
  return Continuation.Next;
}

export function sfxTQuestion(p: P, level: Level, errors: DeferredErrors | null, left: Ref<Expr>, flags: EFlags): Continuation {
  if (levelGte(level, Level.Conditional)) return Continuation.Done;
  next(p.lexer);
  // Stop now if we're parsing one of these:
  // "(a?) => {}"
  // "(a?: b) => {}"
  // "(a?, b?) => {}"
  if (
    p.typescript &&
    left.value.loc === p.latestArrowArgLoc &&
    (p.lexer.is(T.TColon) || p.lexer.is(T.TCloseParen) || p.lexer.is(T.TComma))
  ) {
    if (errors === null) {
      unexpected(p.lexer);
      throw new ThrownFailure(Failure.SyntaxError);
    }
    errors.invalidExprAfterQuestion = range(p.lexer);
    return Continuation.Done;
  }
  const loc = left.value.loc;
  const prev = left.value;
  // The `Data::EIf(StoreRef<E::If>)` payload is a
  // boxed arena slot: allocate first, then fill via DerefMut on StoreRef.
  const ternary = newExprEIf(p, new EIf(prev, EXPR_EMPTY, EXPR_EMPTY), loc);
  const data = ternary.data;
  if (data.kind !== ExprTag.EIf) unreachable();
  let eIf: EIf = data.value;
  // Allow "in" in between "?" and ":"
  const oldAllowIn = p.allowIn;
  p.allowIn = true;
  // condition ? yes : no
  //             ^
  eIf.yes = parseExprWithFlags(p, Level.Comma, EFlags.AfterQuestionAndBeforeColon, eIf.yes);
  p.allowIn = oldAllowIn;
  // condition ? yes : no
  //                 ^
  expect(p.lexer, T.TColon);
  // condition ? yes : no
  //                   ^
  // Still between the "?" and ":" of an outer conditional when nested in its "yes"
  const noFlags: EFlags = flags === EFlags.AfterQuestionAndBeforeColon ? flags : EFlags.None;
  eIf.no = parseExprWithFlags(p, Level.Comma, noFlags, eIf.no);
  left.value = ternary;
  return Continuation.Next;
}

export function sfxTExclamation(
  p: P,
  optionalChain: Ref<OptionalChain | NoOptionalChain>,
  oldOptionalChain: OptionalChain | NoOptionalChain,
): Continuation {
  // Skip over TypeScript non-null assertions
  if (p.lexer.hasNewlineBefore) return Continuation.Done;
  if (!p.typescript) {
    unexpected(p.lexer);
    throw new ThrownFailure(Failure.SyntaxError);
  }
  next(p.lexer);
  optionalChain.value = oldOptionalChain;
  return Continuation.Next;
}

export function sfxTMinusMinus(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (p.lexer.hasNewlineBefore || levelGte(level, Level.Postfix)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const value = left.value;
  left.value = newExprEUnary(p, new EUnary(OpCode.UnPostDec, value, 0), loc);
  return Continuation.Next;
}

export function sfxTPlusPlus(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (p.lexer.hasNewlineBefore || levelGte(level, Level.Postfix)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const value = left.value;
  left.value = newExprEUnary(p, new EUnary(OpCode.UnPostInc, value, 0), loc);
  return Continuation.Next;
}

export function sfxTComma(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Comma)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, Level.Comma);
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinComma), loc);
  return Continuation.Next;
}

export function sfxTPlus(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Add)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, Level.Add);
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinAdd), loc);
  return Continuation.Next;
}

export function sfxTPlusEquals(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, levelSub(Level.Assign, 1));
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinAddAssign), loc);
  return Continuation.Next;
}

export function sfxTMinus(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Add)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, Level.Add);
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinSub), loc);
  return Continuation.Next;
}

export function sfxTMinusEquals(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, levelSub(Level.Assign, 1));
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinSubAssign), loc);
  return Continuation.Next;
}

export function sfxTAsterisk(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Multiply)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, Level.Multiply);
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinMul), loc);
  return Continuation.Next;
}

export function sfxTAsteriskAsterisk(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Exponentiation)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, levelSub(Level.Exponentiation, 1));
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinPow), loc);
  return Continuation.Next;
}

export function sfxTAsteriskAsteriskEquals(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, levelSub(Level.Assign, 1));
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinPowAssign), loc);
  return Continuation.Next;
}

export function sfxTAsteriskEquals(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, levelSub(Level.Assign, 1));
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinMulAssign), loc);
  return Continuation.Next;
}

export function sfxTPercent(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Multiply)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, Level.Multiply);
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinRem), loc);
  return Continuation.Next;
}

export function sfxTPercentEquals(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, levelSub(Level.Assign, 1));
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinRemAssign), loc);
  return Continuation.Next;
}

export function sfxTSlash(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Multiply)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, Level.Multiply);
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinDiv), loc);
  return Continuation.Next;
}

export function sfxTSlashEquals(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, levelSub(Level.Assign, 1));
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinDivAssign), loc);
  return Continuation.Next;
}

export function sfxTEqualsEquals(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Equals)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, Level.Equals);
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinLooseEq), loc);
  return Continuation.Next;
}

export function sfxTExclamationEquals(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Equals)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, Level.Equals);
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinLooseNe), loc);
  return Continuation.Next;
}

export function sfxTEqualsEqualsEquals(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Equals)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, Level.Equals);
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinStrictEq), loc);
  return Continuation.Next;
}

export function sfxTExclamationEqualsEquals(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Equals)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, Level.Equals);
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinStrictNe), loc);
  return Continuation.Next;
}

export function sfxTLessThan(
  p: P,
  level: Level,
  optionalChain: Ref<OptionalChain | NoOptionalChain>,
  oldOptionalChain: OptionalChain | NoOptionalChain,
  left: Ref<Expr>,
): Continuation {
  // TypeScript allows type arguments to be specified with angle brackets
  // inside an expression. Unlike in other languages, this unfortunately
  // appears to require backtracking to parse.
  if (p.typescript && trySkipTypeScriptTypeArgumentsWithBacktracking(p)) {
    optionalChain.value = oldOptionalChain;
    return Continuation.Next;
  }
  if (levelGte(level, Level.Compare)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, Level.Compare);
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinLt), loc);
  return Continuation.Next;
}

export function sfxTLessThanEquals(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Compare)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, Level.Compare);
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinLe), loc);
  return Continuation.Next;
}

export function sfxTGreaterThan(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Compare)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, Level.Compare);
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinGt), loc);
  return Continuation.Next;
}

export function sfxTGreaterThanEquals(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Compare)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, Level.Compare);
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinGe), loc);
  return Continuation.Next;
}

export function sfxTLessThanLessThan(
  p: P,
  level: Level,
  optionalChain: Ref<OptionalChain | NoOptionalChain>,
  oldOptionalChain: OptionalChain | NoOptionalChain,
  left: Ref<Expr>,
): Continuation {
  // TypeScript allows type arguments to be specified with angle brackets
  // inside an expression. Unlike in other languages, this unfortunately
  // appears to require backtracking to parse.
  if (p.typescript && trySkipTypeScriptTypeArgumentsWithBacktracking(p)) {
    optionalChain.value = oldOptionalChain;
    return Continuation.Next;
  }
  if (levelGte(level, Level.Shift)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, Level.Shift);
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinShl), loc);
  return Continuation.Next;
}

export function sfxTLessThanLessThanEquals(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, levelSub(Level.Assign, 1));
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinShlAssign), loc);
  return Continuation.Next;
}

export function sfxTGreaterThanGreaterThan(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Shift)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, Level.Shift);
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinShr), loc);
  return Continuation.Next;
}

export function sfxTGreaterThanGreaterThanEquals(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, levelSub(Level.Assign, 1));
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinShrAssign), loc);
  return Continuation.Next;
}

export function sfxTGreaterThanGreaterThanGreaterThan(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Shift)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, Level.Shift);
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinUShr), loc);
  return Continuation.Next;
}

export function sfxTGreaterThanGreaterThanGreaterThanEquals(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, levelSub(Level.Assign, 1));
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinUShrAssign), loc);
  return Continuation.Next;
}

export function sfxTQuestionQuestion(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.NullishCoalescing)) return Continuation.Done;
  next(p.lexer);
  const prev = left.value;
  const loc = left.value.loc;
  const right = parseExpr(p, Level.NullishCoalescing);
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinNullishCoalescing), loc);
  return Continuation.Next;
}

export function sfxTQuestionQuestionEquals(p: P, level: Level, left: Ref<Expr>): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  next(p.lexer);
  const loc = left.value.loc;
  const prev = left.value;
  const right = parseExpr(p, levelSub(Level.Assign, 1));
  left.value = newExprEBinary(p, new EBinary(prev, right, OpCode.BinNullishCoalescingAssign), loc);
  return Continuation.Next;
}
