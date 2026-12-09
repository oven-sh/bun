"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { FUNCTION_BIT } from "../../tables.ts";
import { isGlobalReference, isMemberAccessOfAny } from "../../utils/ast-utils.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `new` operators with the `Function` object. */
export class NoNewFunc implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-new-func", Kind.Suggestion).reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return NO_NEW_FUNC_ON;
  }

  static new(given: Lasting<Json[]>): NoNewFunc {
    return new NoNewFunc();
  }

  narrow(file: File): On {
    if (mentionsBit(file, FUNCTION_BIT)) return NO_NEW_FUNC_ON.copy();
    return On.new();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoNewFunc>>): void {
    const kind = e.kind();
    let call: Call;
    let isNew: boolean;
    if (kind.kind === ExprKindTag.Call) {
      call = kind.value;
      isNew = false;
    } else if (kind.kind === ExprKindTag.New) {
      call = kind.value;
      isNew = true;
    } else {
      return;
    }
    const call2 = call;
    const callee = call2.callee();
    const calleeKind = callee.kind();
    let function_: Expr;
    switch (calleeKind.kind) {
      case ExprKindTag.Ident:
        function_ = callee;
        break;
      case ExprKindTag.Dot: {
        const obj = calleeKind.obj;
        if (!isNew && obj.isIdent("Function") && isMemberAccessOfAny(callee, ["apply", "bind", "call"])) {
          function_ = obj;
          break;
        }
        return;
      }
      case ExprKindTag.Index: {
        const obj = calleeKind.obj;
        if (!isNew && obj.isIdent("Function") && isMemberAccessOfAny(callee, ["apply", "bind", "call"])) {
          function_ = obj;
          break;
        }
        return;
      }
      default:
        return;
    }
    if (function_.isIdent("Function") && isGlobalReference(function_)) {
      // oxlint points at the `Function`.
      const location = cx.base.file.language.isOxlint ? function_ : e;
      const gone = pinned(
        cx.report(location, NO_FUNCTION_CONSTRUCTOR).labelsWith(labels => {
          const first = call2.args().first(Expr);
          const last = call2.args().last(Expr);
          if (first !== null && last !== null) {
            const arguments_ = first.outerSpan().to(last.outerSpan());
            labels.push(arguments_, "`Function` evaluates source text at runtime, similar to `eval`.");
            return;
          }
        }),
      );
      gone.drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_FUNCTION_CONSTRUCTOR: Message = Message.new("noFunctionConstructor", "The Function constructor is eval.");
const NO_NEW_FUNC_ON: Pinned<On> = On.new().functionCalls(["Function"]).methodCalls(["apply", "bind", "call"]).withExprs([ExprTag.New]);
