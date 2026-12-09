"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { NOTHING, cut, isSame } from "../../../rust/bytes.ts";
import { isSomeAnd } from "../../../rust/core.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { letters } from "dough";
import { trimUnicodeWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { wtf8FirstCodepoint } from "../../bun-core/string/immutable/wtf8-text.ts";
import { isTypeScriptIdentifierPart } from "../../bun-core/string/index.ts";
import { type Expr, ExprKindTag } from "../ast/expr.ts";
import { slice } from "../ast/index.ts";
import { nodeAncestors } from "../ast/node.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../ast/stmt.ts";
import { NodeKind } from "../ast/walk.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore, fixerRemove, fixerReplace } from "../fix.ts";
import { couldBeAsiHazard } from "./ast-util.ts";
import type { File } from "../runner.ts";
import { lineOf } from "../source.ts";
import { lastCodePoint } from "../utils/text.ts";
import { BinOp, ExprTag } from "../../sema/hir.ts";

export function fixIfStatement(fixer: File, test: Expr, consequent: Stmt, alternate: Stmt): Vec<Pinned<Fix>> {
  "use inline";
  const fixes = pinned(roomy<Pinned<Fix>>(3));
  const fix = invertTest(fixer, test);
  if (fix !== null) fixes.push(fix);
  pushSwapStatementBranches(fixes, fixer, consequent, alternate);
  return fixes.moved();
}

function invertTest(fixer: File, negatedTest: Expr): Pinned<Fix> | null {
  const operator = negatedTest.operatorSpan();
  if (operator === null) return null;
  const binaryOp = negatedTest.binaryOp();
  return binaryOp !== null && binaryOp === BinOp.NotEq
    ? pinned(fixerReplace(fixer, operator, "=="))
    : binaryOp !== null
      ? pinned(fixerReplace(fixer, operator, "==="))
      : pinned(fixerRemove(fixer, operator));
}

function pushSwapStatementBranches(fixes: Pinned<Vec<Pinned<Fix>>>, fixer: File, consequent: Stmt, alternate: Stmt): void {
  // Wrap a statement that isn't a block in braces. It may rely on an implicit `;`, or be an `if` that would capture
  // the `else`.
  if (isSame(consequent.text(), alternate.text()) && (consequent.tag() === StmtTag.Block) === (alternate.tag() === StmtTag.Block)) return;
  fixes.pushAll(
    pinned(
      fixerReplace<Stmt, Pinned<Buf>>(
        fixer,
        consequent,
        alternate.tag() === StmtTag.Block ? Buf.of(alternate.text()) : concat(letters("{"), alternate.text(), letters("}")),
      ),
    ),
    pinned(
      fixerReplace<Stmt, Pinned<Buf>>(
        fixer,
        alternate,
        consequent.tag() === StmtTag.Block ? Buf.of(consequent.text()) : concat(letters("{"), consequent.text(), letters("}")),
      ),
    ),
  );
}

export function fixConditionalExpression(fixer: File, e: Expr, test: Expr, yes: Expr, no: Expr): Vec<Pinned<Fix>> {
  const fixes = pinned(roomy<Pinned<Fix>>(8));
  const kind = test.kind();
  if (kind.kind === ExprKindTag.Unary) {
    const argument = kind.operand;
    // The first character of the expression once the `!` is removed.
    const afterBang = slice(fixer, test.span().shrink(1, 0));
    const firstSignificant = wtf8FirstCodepoint(trimUnicodeWhitespaceStart(afterBang));
    let needsRestrictedParens: boolean =
      lineOf(fixer, (test.span().start + 1) >>> 0) !== lineOf(fixer, test.span().end) && !test.isParenthesized() && !e.isParenthesized();
    if (needsRestrictedParens) {
      const parent = e.parent();
      if (parent.kind === NodeKind.Stmt) {
        const parent2 = parent.value;
        const tag = parent2.tag();
        if (tag === StmtTag.Return || tag === StmtTag.Throw) needsRestrictedParens = true;
        else needsRestrictedParens = false;
      } else if (parent.kind === NodeKind.Expr) {
        const parent2 = parent.value;
        needsRestrictedParens = parent2.tag() === ExprTag.Yield;
      } else {
        needsRestrictedParens = false;
      }
    }
    const to = e.span().start;
    const before = to <= fixer.hir.text.length ? cut(fixer.hir.text, 0, to) : NOTHING;
    let needsSpaceBefore: boolean =
      !needsRestrictedParens && isSomeAnd(lastCodePoint(before), lastCodePoint2 => isTypeScriptIdentifierPart(lastCodePoint2 | 0));
    if (needsSpaceBefore) {
      needsSpaceBefore = firstSignificant !== null && isTypeScriptIdentifierPart(firstSignificant | 0);
      if (!needsSpaceBefore) {
        if (firstSignificant !== null) {
          const all = "\\([`/+-.";
          needsSpaceBefore = anyFrom(0, 8, i => all.charCodeAt(i) === firstSignificant);
        } else {
          needsSpaceBefore = false;
        }
      }
    }
    let holds: boolean = !needsRestrictedParens && !needsSpaceBefore;
    if (holds) {
      if (firstSignificant !== null) {
        const all = "([`+-/";
        holds = anyFrom(0, 6, i => all.charCodeAt(i) === firstSignificant);
      } else {
        holds = false;
      }
    }
    const needsAsiSemi = holds && couldBeAsiHazard(e);
    const prefix = needsAsiSemi ? letters(";") : needsSpaceBefore ? letters(" ") : needsRestrictedParens ? letters("(") : NOTHING;
    if (prefix.length !== 0) fixes.push(fixerInsertBefore(fixer, e, prefix));
    if (needsRestrictedParens) fixes.push(pinned(fixerInsertAfter(fixer, e, ")")));
    const tag = argument.tag();
    if (
      (tag === ExprTag.Object || tag === ExprTag.Class || isSomeAnd(argument.asFn(), fn => !fn.isArrow())) &&
      isExpressionStatementStart(e)
    ) {
      const argumentSpan = argument.outerSpan();
      fixes.pushAll(pinned(fixerInsertBefore(fixer, argumentSpan, "(")), pinned(fixerInsertAfter(fixer, argumentSpan, ")")));
    }
  }
  const fix = invertTest(fixer, test);
  if (fix !== null) fixes.push(fix);
  const consSpan = yes.outerSpan();
  const altSpan = no.outerSpan();
  const consSrc = slice(fixer, consSpan);
  const altSrc = slice(fixer, altSpan);
  if (!isSame(consSrc, altSrc)) {
    // `for (a ? b : c in d;;)` would parse differently.
    let holds: boolean =
      yes.binaryOp() === BinOp.In && !yes.isParenthesized() && isSomeAnd(yes.left(), left => left.tag() !== ExprTag.PrivateIdentifier);
    if (holds) {
      let isParenthesized = !e.isParenthesized();
      if (isParenthesized) {
        const parent = e.parent();
        done3: {
          if (parent.kind === NodeKind.Stmt) {
            const parent2 = parent.value;
            const kind = parent2.kind();
            if (kind.kind === StmtKindTag.For && kind.init !== null) {
              const kind2 = kind.init.kind();
              if (kind2.kind === StmtKindTag.Expr && kind2.value.eq2(e)) {
                isParenthesized = true;
                break done3;
              }
            }
          }
          isParenthesized = false;
        }
      }
      holds = isParenthesized;
    }
    const newAlt = holds ? pinned(concat(letters("("), consSrc, letters(")"))) : pinned(Buf.of(consSrc));
    fixes.pushAll(pinned(fixerReplace(fixer, consSpan, altSrc)), pinned(fixerReplace(fixer, altSpan, newAlt)));
  }
  return fixes.moved();
}

/** True if a statement starts with `e`. */
function isExpressionStatementStart(e: Expr): boolean {
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: e }));
  for (let ancestor = iterator.next(); ancestor !== null; ancestor = iterator.next()) {
    switch (ancestor.kind) {
      case NodeKind.Stmt: {
        const statement = ancestor.value;
        return statement.tag() === StmtTag.Expr && statement.span().start === e.span().start;
      }
      case NodeKind.Expr: {
        const outer = ancestor.value;
        if (outer.span().start !== e.span().start) return false;
        const ancestorOuter = ancestor.value;
        switch (ancestorOuter.tag()) {
          case ExprTag.Binary:
          case ExprTag.Assign:
          case ExprTag.Cond:
          case ExprTag.As:
          case ExprTag.AsConst:
          case ExprTag.Satisfies:
          case ExprTag.NonNull:
          case ExprTag.Instantiation:
            break;
          default:
            // `outer` starts earlier, so the statement doesn't start with `e`.
            return false;
        }
        break;
      }
      default:
        return false;
    }
  }
  return false;
}
