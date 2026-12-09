"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { trimJsWhitespaceEnd, trimJsWhitespaceStart } from "../../../bun-core/string/immutable/whitespace.ts";
import { Prop } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { type List, slice, span } from "../../ast/index.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore, fixerRemove, fixerReplace } from "../../fix.ts";
import {
  asMemberExpression,
  getInnerExpression,
  getInnerExpressionUnlessChain,
  isMethodCall,
  isReferenceToGlobalVariable,
} from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { TokenKind, type TokensToken, lastToken, tokenAfter, tokensAfter, tokensBefore, tokensIn } from "../../tokens/index.ts";
import { getStaticPropertyName, isParenthesised, isStartOfExpressionStatement, needsPrecedingSemicolon } from "../../utils/ast-utils.ts";
import { ReferenceTracker, TRACE_MAP_EMPTY_Unit, TraceMap, TraceMapAsTrace } from "../../utils/eslint-utils/reference-tracker.ts";
import { isCommaToken, isOpeningParenToken } from "../../utils/eslint-utils/token-predicate.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { type BinOp, ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const ASSIGN_BIT: u32 = bitOfName("assign");

/**
 * Disallow using `Object.assign` with an object literal as the first argument and prefer the use
 * of object spread instead.
 */
export class PreferObjectSpread implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("prefer-object-spread", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]).finish();
  }

  static new(given: Lasting<Json[]>): PreferObjectSpread {
    return new PreferObjectSpread();
  }

  narrow(file: File): On {
    if (file.language.isOxlint) return On.new().methodCalls(["assign"]);
    return On.new().withExprs([ExprTag.Call]).finish();
  }

  start(file: File): boolean | null {
    return !(file.hasExprs([ExprTag.Call]) && (!file.language.isOxlint || mentionsBit(file, ASSIGN_BIT))) && null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferObjectSpread, boolean>>): void {
    if (cx.base.file.language.isOxlint) {
      const call = e.asCall();
      if (call !== null) {
        const message = oxlintMessageFor(call);
        if (message !== null) {
          cx.report(e, message)
            .fix(fixer => defineFixer(fixer, e, call))
            .drop();
        }
      }
      return;
    }
    let state = cx.state;
    if (!state) {
      const call = e.asCall();
      state = (call !== null ? messageFor(call) : null) !== null;
    }
    cx.state = state;
  }

  finish(cx: Pinned<Cx<PreferObjectSpread, boolean>>): void {
    if (!cx.state) return;
    for (const item of ReferenceTracker.new(cx.base.file)
      .iterateGlobalReferences(new TraceMapAsTrace(boxed(TRACE_MAP)))
      .all()) {
      const node = item.expr();
      const call = item.getCall();
      if (node !== null && call !== null) {
        const message = messageFor(call);
        if (message !== null) {
          cx.report(node, message)
            .fix(fixer => defineFixer(fixer, node, call))
            .drop();
        }
      }
    }
  }
}

const USE_SPREAD_MESSAGE: Message = Message.new("useSpreadMessage", "Use an object spread instead of `Object.assign` eg: `{ ...foo }`.");

const USE_LITERAL_MESSAGE: Message = Message.new(
  "useLiteralMessage",
  "Use an object literal instead of `Object.assign`. eg: `{ foo: bar }`.",
);

const TRACE_MAP: TraceMap = TraceMap.new([["Object", TraceMap.new([["assign", TRACE_MAP_EMPTY_Unit.withCall(true)]])]]);

function preferObjectSpreadProperties(e: Expr): List<Prop> | null {
  "use inline";
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Object) return kind.value;
  return null;
}

/** ESLint's `hasAccessors`. */
function hasAccessors(properties: List<Prop>): boolean {
  const found = properties.some(Prop, it => {
    const kind = it.kind();
    return kind === PropKind.Getter || kind === PropKind.Setter;
  });
  return found;
}

/** ESLint's `hasProtoProperty`. */
function hasProtoProperty(properties: List<Prop>): boolean {
  let found: boolean = false;
  for (const it of properties.each(Prop)) {
    if (it.kind() !== PropKind.Spread) {
      const cow = getStaticPropertyName(it);
      if (cow !== null && isText(cowDeref_U8s(cow), "__proto__")) {
        found = true;
        break;
      }
    }
  }
  return found;
}

/** Returns the message to report for `call` if it calls `Object.assign`. It only depends on the arguments. */
function messageFor(call: Call): Message | null {
  const args = call.args();
  const expr = args.first(Expr);
  if (expr === null) return null;
  if (expr.tag() !== ExprTag.Object || args.some(Expr, arg => arg.tag() === ExprTag.Spread)) return null;
  if (args.getLen(Expr) === 1) return USE_LITERAL_MESSAGE;
  const found = args.some(Expr, arg => {
    const list = preferObjectSpreadProperties(arg);
    if (list === null) return false;
    return hasAccessors(list);
  });
  let cannotBeInlined = found;
  if (!cannotBeInlined) {
    let holds: boolean = false;
    let count = 0;
    for (const arg of args.each(Expr)) {
      if (!(count++ >= 1)) continue;
      const list = preferObjectSpreadProperties(arg);
      if (list === null) continue;
      if (hasProtoProperty(list)) {
        holds = true;
        break;
      }
    }
    cannotBeInlined = holds;
  }
  return !cannotBeInlined ? USE_SPREAD_MESSAGE : null;
}

/**
 * Returns the message oxlint reports for `call`. It doesn't follow variables: the callee has to be a literal
 * `Object.assign` or `globalThis.Object.assign`.
 */
function oxlintMessageFor(call: Call): Message | null {
  const args = call.args();
  const expr = args.first(Expr);
  if (expr === null) return null;
  if (getInnerExpression(expr).tag() !== ExprTag.Object || !isMethodCall(call, null, ["assign"], 1, null)) return null;
  const memberExpression = asMemberExpression(call.callee());
  if (memberExpression === null) return null;
  const memberExpressionObject = memberExpression.object();
  if (memberExpressionObject === null) return null;
  const object2 = getInnerExpressionUnlessChain(memberExpressionObject);
  if (object2 === null) return null;
  const kind = object2.kind();
  const isObject =
    kind.kind === ExprKindTag.Dot
      ? isText(kind.name.bytes(), "Object") &&
        holdsFor(getInnerExpression(kind.obj), e => e.isIdent("globalThis") && isReferenceToGlobalVariable(e))
      : object2.isIdent("Object") && isReferenceToGlobalVariable(object2);
  if (!isObject || args.some(Expr, arg => arg.tag() === ExprTag.Spread)) return null;
  if (args.getLen(Expr) === 1) return USE_LITERAL_MESSAGE;
  const found = args.some(Expr, arg => {
    const list = preferObjectSpreadProperties(getInnerExpression(arg));
    if (list === null) return false;
    return hasAccessors(list);
  });
  return !found ? USE_SPREAD_MESSAGE : null;
}

/** ESLint's `needsParens`: true if an object literal in place of `node` needs parentheses. */
function needsParens(node: Expr): boolean {
  let isSafe = !node.isChainRoot();
  if (isSafe) {
    const parent = node.parent();
    switch (parent.kind) {
      case NodeKind.VarDecl:
        isSafe = true;
        break;
      case NodeKind.Stmt: {
        const parent2 = parent.value;
        isSafe = parent2.tag() === StmtTag.Return;
        break;
      }
      case NodeKind.Prop: {
        const prop = parent.value;
        isSafe = prop.kind() !== PropKind.Spread && !prop.isJsxAttribute();
        break;
      }
      case NodeKind.PatProp: {
        const prop = parent.value;
        isSafe = prop.default()?.eq2(node) !== true;
        break;
      }
      case NodeKind.Expr: {
        const parent2 = parent.value;
        const kind = parent2.kind();
        if (kind.kind === ExprKindTag.Array || kind.kind === ExprKindTag.Call) {
          isSafe = true;
        } else if (kind.kind === ExprKindTag.Assign) {
          const op = kind.op !== 255 ? (kind.op as BinOp) : null;
          // Not the default value in a pattern.
          isSafe = !kind.target.eq2(node) && !(op === null && isAssignmentTarget(parent2));
        } else {
          isSafe = false;
        }
        break;
      }
      default:
        isSafe = false;
    }
  }
  return !isSafe && !isParenthesised(node);
}

/** ESLint's `argNeedsParens`. */
function argNeedsParens(node: Expr): boolean {
  const kind = node.kind();
  const isLoose =
    kind.kind === ExprKindTag.Assign || kind.kind === ExprKindTag.Cond ? true : kind.kind === ExprKindTag.Fn ? kind.value.isArrow() : false;
  return isLoose && !isParenthesised(node);
}

/** ESLint's `getStartWithSpaces`: the start of `token` and the whitespace before it. */
function getStartWithSpaces(file: File, token: Span): u32 {
  // Anything moved right after a line comment would become part of it.
  const before = tokensBefore(file, token).withComments().next();
  if (before !== null && before.raw.kind === TokenKind.Line) return token.start;
  return trimJsWhitespaceEnd(slice(file, Span.before(0, token))).length >>> 0;
}

/** ESLint's `getEndWithSpaces`: the end of `token` and the whitespace after it. */
function getEndWithSpaces(file: File, token: Span): u32 {
  const rest = slice(file, Span.new(token.end, span(file).end));
  return (token.end + ((rest.length - trimJsWhitespaceStart(rest).length) >>> 0)) >>> 0;
}

/** ESLint's `defineFixer`. */
function defineFixer(fixer: File, node: Expr, call: Call): Pinned<Vec<Pinned<Fix>>> | null {
  const iterator = pinned(tokensAfter(fixer, call.callee()));
  let leftParen: TokensToken | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isOpeningParenToken(next)) {
      leftParen = next;
      break;
    }
  }
  if (leftParen === null) return null;
  const rightParen = lastToken(fixer, node);
  if (rightParen === null) return null;
  const fixes = pinned(vecOf([pinned(fixerRemove(fixer, Span.new(node.span().start, leftParen.raw.start)))]));
  // The callee, type arguments, and the whitespace before the `(`.
  if (needsParens(node)) {
    const needsSemicolon = isStartOfExpressionStatement(node) && needsPrecedingSemicolon(node);
    fixes.push(pinned(fixerReplace(fixer, leftParen, needsSemicolon ? ";({" : "({")));
    fixes.push(pinned(fixerReplace(fixer, rightParen, "})")));
  } else {
    fixes.push(pinned(fixerReplace(fixer, leftParen, "{")));
    fixes.push(pinned(fixerReplace(fixer, rightParen, "}")));
  }
  for (const arg of call.args().each(Expr)) {
    const inner = arg.span();
    const outer = arg.outerSpan();
    const properties = preferObjectSpreadProperties(arg);
    if (properties === null) {
      if (argNeedsParens(arg)) {
        fixes.push(pinned(fixerInsertBefore(fixer, outer, "...(")));
        fixes.push(pinned(fixerInsertAfter(fixer, outer, ")")));
      } else {
        fixes.push(pinned(fixerInsertBefore(fixer, outer, "...")));
      }
      continue;
    }
    // Remove the braces and the parentheses, and with the outermost pair the whitespace just inside it.
    const parens = arg.parens();
    const count = parens.length;
    const all: Lasting<Span[]> = count > 0 ? [inner] : [];
    const count2 = Math.min(parens.length, Math.max(count - 1, 0));
    for (const pair of all) {
      fixes.push(pinned(fixerRemove(fixer, Span.new(pair.start, (pair.start + 1) >>> 0))));
      fixes.push(pinned(fixerRemove(fixer, Span.new((pair.end - 1) >>> 0, pair.end))));
    }
    for (let i = 0; i < count2; i++) {
      const pair = parens[i];
      fixes.push(pinned(fixerRemove(fixer, Span.new(pair.start, (pair.start + 1) >>> 0))));
      fixes.push(pinned(fixerRemove(fixer, Span.new((pair.end - 1) >>> 0, pair.end))));
    }
    const left = Span.new(outer.start, (outer.start + 1) >>> 0);
    const right = Span.new((outer.end - 1) >>> 0, outer.end);
    const leftEnd = getEndWithSpaces(fixer, left);
    fixes.push(pinned(fixerRemove(fixer, Span.new(left.start, leftEnd))));
    fixes.push(pinned(fixerRemove(fixer, Span.new(Math.max(getStartWithSpaces(fixer, right), leftEnd), right.end))));
    // The comma after this argument would be a second comma in a row.
    let endsWithComma = properties.isEmpty(Prop);
    if (!endsWithComma) {
      const iterator = pinned(tokensIn(fixer, arg));
      let token: TokensToken | null = null;
      let count = 0;
      for (let next = iterator.nextBack(); next !== null; next = iterator.nextBack()) {
        if (!(count++ >= 1)) continue;
        token = next;
        break;
      }
      endsWithComma = token !== null && isCommaToken(token);
    }
    if (endsWithComma) {
      const comma = tokenAfter(fixer, right);
      if (comma !== null && isCommaToken(comma)) fixes.push(pinned(fixerRemove(fixer, comma)));
    }
  }
  return fixes;
}
