"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Call, Expr } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { TypeNode } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { global } from "../../linter/globals/index.ts";
import { couldBeAsiHazard, isGlobalReferenceName } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { ARRAY_BIT } from "../../tables.ts";
import { type TokensToken, commentsExistBetween2, firstToken, lastToken, tokenAfter, tokensAfter } from "../../tokens/index.ts";
import { isStartOfExpressionStatement, needsPrecedingSemicolon } from "../../utils/ast-utils.ts";
import { isClosingParenToken, isOpeningParenToken } from "../../utils/eslint-utils/token-predicate.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `Array` constructors. */
export class NoArrayConstructor implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-array-constructor", Kind.Suggestion).withFixable(Fixable.Code).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().functionCalls(["Array"]).withExprs([ExprTag.New]);
  }

  static new(given: Lasting<Json[]>): NoArrayConstructor {
    return new NoArrayConstructor();
  }

  start(file: File): true | null {
    "use inline";
    if (!mentionsBit(file, ARRAY_BIT)) return null;
    return true;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoArrayConstructor>>): void {
    const call = asArrayCall(e);
    if (call === null) return;
    if (cx.base.file.language.isOxlint) {
      if (isReportedByOxlint(call)) {
        cx.report(e, PREFER_LITERAL)
          .fix(fixer => replaceAsOxlint(fixer, e, call))
          .drop();
      }
      return;
    }
    const args = call.args();
    if (args.getLen(Expr) === 1) {
      const argsExpr = args.first(Expr);
      if (argsExpr !== null && argsExpr.tag() !== ExprTag.Spread) return;
    }
    if (global(cx.base.file, letters("Array")) === null || nodeScope({ kind: NodeKind.Expr, value: e }).resolve("Array") !== null) return;
    const gone = pinned(
      cx
        .report(e, PREFER_LITERAL)
        .fix(fixer => replaceWithLiteral(fixer, e, call, { kind: ChangeKind.Fix }))
        .suggest(USE_LITERAL, fixer => replaceWithLiteral(fixer, e, call, { kind: ChangeKind.Suggestion, isAfterSemicolon: false }))
        .suggest(USE_LITERAL_AFTER_SEMICOLON, fixer =>
          replaceWithLiteral(fixer, e, call, { kind: ChangeKind.Suggestion, isAfterSemicolon: true }),
        ),
    );
    gone.drop();
  }
}

const PREFER_LITERAL: Message = Message.new("preferLiteral", "The array literal notation [] is preferable.");
const USE_LITERAL: Message = Message.new("useLiteral", "Replace with an array literal.");

const USE_LITERAL_AFTER_SEMICOLON: Message = Message.new(
  "useLiteralAfterSemicolon",
  "Replace with an array literal, add preceding semicolon.",
);

/** Returns the call if `e` calls or constructs something named `Array`, without type arguments. */
export function asArrayCall(e: Expr): Call | null {
  const call = e.asCall() ?? e.asNew();
  if (call === null) return null;
  const callee = call.callee();
  // The name's source text starts with an `A` or with an escape.
  const canBeArray =
    callee.tag() === ExprTag.Ident &&
    holdsFor(callee.span().start, at => at < e.file.hir.text.length && (e.file.hir.text[at] === 65 || e.file.hir.text[at] === 92));
  return canBeArray && callee.isIdent("Array") && call.typeArgs().isEmpty(TypeNode) ? call : null;
}

/**
 * True if oxlint reports `call`, which [calls `Array`](as_array_call): the name isn't parenthesized and nothing
 * declares it, the call isn't optional, and it either doesn't have exactly one argument or ends with `...a`.
 */
export function isReportedByOxlint(call: Call): boolean {
  const args = call.args().last(Expr);
  const endsWithSpread = args !== null && args.tag() === ExprTag.Spread;
  return isGlobalReferenceName(call.callee(), "Array") && !call.isOptional() && (call.args().getLen(Expr) !== 1 || endsWithSpread);
}

/** ESLint's `getArgumentsText`: the text between the call parentheses of `e`, which is `call`. Empty if there are none. */
export function getArgumentsText(e: Expr, call: Call): Bytes {
  const file = e.file;
  const token = lastToken(file, e);
  if (!(token !== null && isClosingParenToken(token))) return NOTHING;
  const iterator = pinned(tokensAfter(file, call.callee()));
  let firstToken: TokensToken | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.eq(token)) break;
    if (isOpeningParenToken(next)) {
      firstToken = next;
      break;
    }
  }
  if (firstToken !== null) return slice(file, firstToken.span().between(token.span()));
  return NOTHING;
}

/** ESLint's `hasCommentsInArrayConstructor`: only looks before the arguments. */
function hasCommentsInArrayConstructor(e: Expr, call: Call): boolean {
  const file = e.file;
  const token = firstToken(file, e);
  const lastToken2 = lastToken(file, e);
  const lastRelevantToken = lastToken(file, call.callee());
  if (!(token !== null && lastToken2 !== null && lastRelevantToken !== null)) return false;
  let lastRelevantToken2 = lastRelevantToken;
  while (!lastRelevantToken2.eq(lastToken2) && !isOpeningParenToken(lastRelevantToken2)) {
    const next = tokenAfter(file, lastRelevantToken2);
    if (next === null) break;
    lastRelevantToken2 = next;
  }
  return commentsExistBetween2(file, token, lastRelevantToken2);
}

const enum ChangeKind {
  Fix,
  Suggestion,
}
type Change = { readonly kind: ChangeKind.Fix } | { readonly kind: ChangeKind.Suggestion; readonly isAfterSemicolon: boolean };

/** Replaces `e` with an array literal, if that should be done as a `change`. */
function replaceWithLiteral(fixer: File, e: Expr, call: Call, change: Change): Pinned<Fix> | null {
  const args = call.args();
  let count = 0;
  for (const arg of args.each(Expr)) {
    if (arg.tag() === ExprTag.Spread) continue;
    count++;
  }
  const shouldSuggest = call.isOptional() || (!args.isEmpty(Expr) && count < 2) || hasCommentsInArrayConstructor(e, call);
  if (shouldSuggest !== (change.kind === ChangeKind.Suggestion)) return null;
  // A line break ends the statement before `Array()`, but not before `[]`.
  const needsSemicolon = isStartOfExpressionStatement(e) && needsPrecedingSemicolon(e);
  if (change.kind === ChangeKind.Suggestion && change.isAfterSemicolon !== needsSemicolon) return null;
  const open = needsSemicolon ? letters(";[") : letters("[");
  return fixerReplace<Expr, Pinned<Buf>>(fixer, e, concat(open, getArgumentsText(e, call), letters("]")));
}

/** oxlint's fix: keeps everything from the first argument on. No fix for `Array(...a)` and `Array(a, ...b)`. */
export function replaceAsOxlint(fixer: File, e: Expr, call: Call): Pinned<Fix> | null {
  const args = call.args();
  if (args.getLen(Expr) <= 2) {
    const expr = args.last(Expr);
    if (expr !== null && expr.tag() === ExprTag.Spread) return null;
  }
  const open = couldBeAsiHazard(e) ? letters(";[") : letters("[");
  const expr = args.first(Expr);
  const argumentsSpan = expr !== null ? Span.new(expr.outerSpan().start, (e.span().end - 1) >>> 0) : null;
  return fixerReplace<Expr, Pinned<Buf>>(fixer, e, concat(open, slice(fixer, argumentsSpan ?? Span.default()), letters("]")));
}
