"use on demand";
"use among threads";
import { Buf, concat, stripSuffix, trimAsciiEnd } from "../../../../rust/buf.ts";
import { bytesNear, startsWithText } from "../../../../rust/bytes.ts";
import { USIZE_MAX } from "../../../../rust/core.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { Param } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Iter, slice } from "../../ast/index.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore, fixerReplace } from "../../fix.ts";
import { calleeName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName } from "../../source.ts";
import type { Span } from "../../span.ts";
import { isParenthesised_AstNodeNode } from "../../utils/ast-utils.ts";
import { estreeSpan } from "../../utils/estree-compat.ts";
import type { Json } from "../../../sema/json.ts";

/** Require all forwardRef components include a ref parameter. */
export class ForwardRefUsesRef implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "forward-ref-uses-ref", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return FORWARD_REF_USES_REF_ON;
  }

  static new(given: Lasting<Json[]>): ForwardRefUsesRef {
    return new ForwardRefUsesRef();
  }

  narrow(file: File): On {
    if (findName(file, "forwardRef") !== null) return FORWARD_REF_USES_REF_ON.copy();
    return On.new();
  }

  start(given: File): true | null {
    return true;
  }

  onExpr(e: Expr, cx: Pinned<Cx<ForwardRefUsesRef>>): void {
    const call = e.asCall();
    if (call === null) return;
    const isOxlint = cx.base.file.language.isOxlint;
    // oxlint also accepts `a["forwardRef"]`, but not a parenthesized name.
    const isForwardRefCall = isOxlint ? calleeName(call)?.is("forwardRef") === true : isForwardRef(call.callee());
    if (!isForwardRefCall) return;
    // oxlint only checks the first argument, and doesn't look inside parentheses.
    const checked = isOxlint ? 1 : USIZE_MAX;
    const iterator: Pinned<Iter<Expr>> = call.args().iter();
    let count = 0;
    while (count < checked) {
      const exp: Expr | null = iterator.next(Expr);
      if (exp === null) break;
      count++;
      if (!(!isOxlint || !exp.isParenthesized())) continue;
      const func = exp.asFn();
      if (func === null) continue;
      // oxlint doesn't count `this`, and ignores a rest parameter.
      const thisParam = isOxlint ? null : func.thisParam();
      const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
      const funcIterator: Pinned<Iter<Param>> = func.params().intoIter();
      const vec = pinned(new Vec<Param>());
      vec.add(all);
      for (let next: Param | null = funcIterator.next(Param); next !== null; next = funcIterator.next(Param)) vec.push(next);
      let params = vec.all();
      const left = params;
      if (left.length > 0) params = subarray(left, 1);
      const param: Param | null = left.length > 0 ? left[0] : null;
      const left2 = params;
      if (left2.length > 0) params = subarray(left2, 1);
      if (!(param !== null && left2.length === 0)) continue;
      if (!isOxlint) {
        const gone = pinned(
          cx
            .report(exp, MISSING_REF_PARAMETER)
            .suggest(ADD_REF_PARAMETER, (fixer: File): Pinned<Vec<Pinned<Fix>>> => {
              const at = estreeSpan({ kind: NodeKind.Param, value: param });
              const x = func.isArrow() && !isParenthesised_AstNodeNode({ kind: NodeKind.Param, value: param });
              if (x) return vecOf<Pinned<Fix>>([pinned(fixerInsertBefore(fixer, at, "(")), pinned(fixerInsertAfter(fixer, at, ", ref)"))]);
              return vecOf<Pinned<Fix>>([pinned(fixerInsertAfter(fixer, at, ", ref"))]);
            })
            .suggest(REMOVE_FORWARD_REF, (fixer: File): Pinned<Fix> => fixerReplace(fixer, e, exp.text())),
        );
        gone.drop();
        continue;
      }
      if (param.isRest()) continue;
      // A statement can't start with `function (`.
      let canRemoveForwardRef: boolean = func.isArrow() || func.getName() !== null || e.isChainRoot();
      if (!canRemoveForwardRef) {
        const parent = e.parent();
        canRemoveForwardRef = !(parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Expr);
      }
      let report = pinned(cx.report(exp, OXLINT_FORWARD_REF_USES_REF));
      let reportLives = true;
      try {
        if (canRemoveForwardRef) {
          reportLives = false;
          const next = pinned(
            report.suggest(OXLINT_REMOVE_FORWARD_REF_WRAPPER, (fixer: File): Pinned<Fix> => fixerReplace(fixer, e, exp.text())),
          );
          if (reportLives) report.drop();
          report = next;
          reportLives = true;
        }
        reportLives = false;
        const gone = pinned(
          report.suggest(OXLINT_ADD_REF_PARAMETER, (fixer: File): Pinned<Fix> | null => {
            const span = func.paramsSpan();
            if (span === null) return null;
            const paramsText = slice(fixer, span);
            const paramsText2 = trimAsciiEnd(stripSuffix(paramsText, ")") ?? paramsText);
            const paramsText3 = stripSuffix(paramsText2, ",") ?? paramsText2;
            const open = startsWithText(paramsText3, "(") ? "" : "(";
            return fixerReplace<Span, Pinned<Buf>>(fixer, span, concat(bytesNear(open), paramsText3, letters(", ref)")));
          }),
        );
        gone.drop();
      } finally {
        if (reportLives) report.drop();
      }
    }
  }
}

const MISSING_REF_PARAMETER: Message = Message.new(
  "missingRefParameter",
  "forwardRef is used with this component but no ref parameter is set",
);

const ADD_REF_PARAMETER: Message = Message.new("addRefParameter", "Add a ref parameter");
const REMOVE_FORWARD_REF: Message = Message.new("removeForwardRef", "Remove forwardRef wrapper");
const OXLINT_FORWARD_REF_USES_REF: Message = Message.new("", "Components wrapped with `forwardRef` must have a `ref` parameter");
const OXLINT_REMOVE_FORWARD_REF_WRAPPER: Message = Message.new("", "remove `forwardRef` wrapper");
const OXLINT_ADD_REF_PARAMETER: Message = Message.new("", "add `ref` parameter");
const FORWARD_REF_USES_REF_ON: Pinned<On> = On.new().callsNamed(["forwardRef"]);

/** upstream's `isForwardRefCall`, for the callee: `forwardRef`, `a.forwardRef`, `a[forwardRef]`. */
function isForwardRef(callee: Expr): boolean {
  const kind = callee.kind();
  switch (kind.kind) {
    case ExprKindTag.Ident:
      return kind.value.is("forwardRef");
    case ExprKindTag.Dot:
      return kind.name.name.is("forwardRef") && !callee.isChainRoot();
    case ExprKindTag.Index:
      return kind.index.isIdent("forwardRef") && !callee.isChainRoot();
    default:
      return false;
  }
}
