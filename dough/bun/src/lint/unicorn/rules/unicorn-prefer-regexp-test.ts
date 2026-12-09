"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { pinned, vecOf } from "../../../../rust/vec.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { StmtKindTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace, fixerReplace2 } from "../../fix.ts";
import { getMemberExpr } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { VisibleRegExp, isVisiblyString, visibleRegexp } from "../../utils/visible.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const MATCH_OR_EXEC_BITS: Lasting<u32[]> = bitsOfNames(["match", "exec"]);

/** Prefers `RegExp#test()` over `String#match()` and `String#exec()`. */
export class PreferRegexpTest implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-regexp-test", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return PREFER_REGEXP_TEST_ON;
  }

  static new(given: Lasting<Json[]>): PreferRegexpTest {
    return new PreferRegexpTest();
  }

  narrow(file: File): On {
    if (MATCH_OR_EXEC_BITS.some(x => mentionsBit(file, x))) return PREFER_REGEXP_TEST_ON.copy();
    return On.new();
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferRegexpTest>>): void {
    const it = e.asCall();
    if (!(it !== null && it.args().getLen(Expr) === 1 && !it.isOptional())) return;
    const memberExpr = getMemberExpr(it.callee());
    const exprKind = memberExpr !== null ? memberExpr.kind() : null;
    if (!(exprKind !== null && exprKind.kind === ExprKindTag.Dot)) return;
    const { obj, name } = exprKind;
    const argument = it.args().first(Expr);
    if (!(argument !== null && argument.tag() !== ExprTag.Spread)) return;
    const bytes = name.bytes();
    let isMatch: boolean;
    if (isText(bytes, "match")) isMatch = true;
    else if (isText(bytes, "exec")) isMatch = false;
    else return;
    const isMatch22 = isMatch;
    if (isOtherLiteral(obj) || (isMatch22 && isOtherLiteral(argument)) || !isInBooleanPosition(e)) return;
    // oxlint assumes every `.exec` is `RegExp#exec` and every `.match` is `String#match`. But `database.exec(sql)`
    // is a different method, and `text.match("a")` passes a string, which has no `test`.
    // With the `g` flag, `test` resumes from `lastIndex` but `match` always starts at 0.
    const isSafe = (): boolean => {
      if (isMatch22) return visibleRegexp(argument) === VisibleRegExp.NotGlobal && isVisiblyString(obj);
      return visibleRegexp(obj) !== null;
    };
    const gone = pinned(
      cx.report(name, PREFER_REGEXP_TEST).fixWhereSafe(isSafe, fixer => {
        const fixes = pinned(vecOf([pinned(fixerReplace2(fixer, name, "test"))]));
        if (isMatch22) {
          const string_ = obj.outerSpan();
          const regexp = argument.outerSpan();
          fixes.push(fixerReplace(fixer, regexp, slice(fixer, string_)));
          fixes.push(fixerReplace(fixer, string_, slice(fixer, regexp)));
        }
        return fixes;
      }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_REGEXP_TEST: Message = Message.new("", "Prefer `RegExp#test()` over `String#match()` and `RegExp#exec()`.");

/** A literal that isn't a regular expression. */
function isOtherLiteral(e: Expr): boolean {
  let isParenthesized = !e.isParenthesized();
  if (isParenthesized) {
    switch (e.tag()) {
      case ExprTag.True:
      case ExprTag.False:
      case ExprTag.Null:
      case ExprTag.Number:
      case ExprTag.BigInt:
      case ExprTag.String:
        isParenthesized = true;
        break;
      default:
        isParenthesized = false;
    }
  }
  return isParenthesized;
}

/** True if only `call`'s truthiness matters. */
function isInBooleanPosition(call: Expr): boolean {
  if (call.isChainRoot()) return false;
  const parent = call.parent();
  if (parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === StmtKindTag.For) {
      const test = kind.test;
      return test !== null && test.eq2(call) && !call.isParenthesized();
    }
    if (kind.kind === StmtKindTag.While || kind.kind === StmtKindTag.DoWhile || kind.kind === StmtKindTag.If) return true;
    return false;
  }
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    switch (kind.kind) {
      case ExprKindTag.Cond:
        return kind.test.eq2(call) && !call.isParenthesized();
      case ExprKindTag.Call: {
        const outer = kind.value;
        return outer.callee().isIdent("Boolean") && !outer.callee().isParenthesized();
      }
      case ExprKindTag.Unary: {
        const op = kind.op;
        return !(op === UnOp.PreInc || op === UnOp.PreDec || op === UnOp.PostInc || op === UnOp.PostDec);
      }
      default:
        return false;
    }
  } else {
    return false;
  }
}

const PREFER_REGEXP_TEST_ON: Pinned<On> = On.new().methodCalls(["match", "exec"]);
