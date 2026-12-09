"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace, fixerReplace2 } from "../../fix.ts";
import {
  getDeclarationOfVariable,
  getInnerExpression,
  getMemberExpr,
  isComputed,
  isGlobalReferenceName,
  isMethodCall,
} from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { DeclarationTag } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { ARRAY_BIT, LENGTH_BIT } from "../../tables.ts";
import { commentsIn } from "../../tokens/index.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { Chain, ExprTag, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const SET_BIT: u32 = bitOfName("Set");
const FROM_BIT: u32 = bitOfName("from");

/** Prefer `Set#size` over `Set#length` when the `Set` is converted to an array. */
export class PreferSetSize implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-set-size", Kind.Problem).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return PREFER_SET_SIZE_ON;
  }

  static new(given: Lasting<Json[]>): PreferSetSize {
    return new PreferSetSize();
  }

  narrow(file: File): On {
    if (!mentionsBit(file, SET_BIT) || !mentionsBit(file, LENGTH_BIT)) return On.new();
    if (mentionsBit(file, ARRAY_BIT) && mentionsBit(file, FROM_BIT)) return PREFER_SET_SIZE_ON.copy();
    return On.new().withExprs([ExprTag.Spread]);
  }

  /** `e` is the `...set` in `[...set]`, or `Array.from(set)`. */
  onExpr(e: Expr, cx: Pinned<Cx<PreferSetSize>>): void {
    const call = e.asCall();
    let obj: Expr;
    let maybeSet: Expr | null;
    if (call !== null) {
      const args = call.args().first(Expr);
      obj = e;
      maybeSet = args !== null && args.tag() !== ExprTag.Spread && isArrayFromCall(call) ? args : null;
    } else {
      const parent = e.parent();
      if (parent.kind !== NodeKind.Expr) return;
      const array = parent.value;
      const array2 = array.asArray();
      if (array2 === null || array2.getLen(Expr) !== 1) return;
      obj = array;
      maybeSet = e.operand();
    }
    const parent = obj.parent();
    if (!(maybeSet !== null && parent.kind === NodeKind.Expr)) return;
    const member = parent.value;
    const dot = member.asDot();
    if (!(dot !== null && dot[0].eq2(obj))) return;
    const [, name, chain] = dot;
    if (
      !name.name.is("length") ||
      chain === Chain.Start ||
      member.isJsxTagName() ||
      member.isInTypeQuery() ||
      !isSet(getInnerExpression(maybeSet))
    )
      return;
    const conversion = obj.span();
    const set = maybeSet.outerSpan();
    const report = pinned(cx.report(name, PREFER_SET_SIZE));
    let reportLives = true;
    try {
      if (commentsIn(cx.base.file, conversion).sizeHint()[0] <= commentsIn(cx.base.file, set).sizeHint()[0]) {
        // oxlint's name for its fix.
        reportLives = false;
        const gone = pinned(
          report
            .helpString("Replace array conversion with direct `Set.size` access")
            .fix((fixer: File): [Pinned<Fix>, Pinned<Fix>] => [
              fixerReplace(fixer, conversion, slice(fixer, set)),
              pinned(fixerReplace2(fixer, name, "size")),
            ]),
        );
        gone.drop();
        return;
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_SET_SIZE: Message = Message.new(
  "",
  "Use `Set#size` instead of converting a `Set` to an array and using its `length` property.",
);

const PREFER_SET_SIZE_ON: Pinned<On> = On.new().withExprs([ExprTag.Spread]).methodCalls(["from"]);

function isArrayFromCall(call: Call): boolean {
  return (
    !call.isOptional() &&
    isSomeAnd(getMemberExpr(call.callee()), callee => !callee.isOptional() && !isComputed(callee)) &&
    isMethodCall(call, ["Array"], ["from"], 1, 1)
  );
}

function isSet(maybeSet: Expr): boolean {
  if (maybeSet.tag() === ExprTag.New) return isNewSet(maybeSet);
  const declarationOfVariable = getDeclarationOfVariable(maybeSet);
  if (!(declarationOfVariable !== null && declarationOfVariable.kind === DeclarationTag.Var)) return false;
  const pat = declarationOfVariable.value;
  const parent = pat.parent();
  if (parent.kind !== NodeKind.VarDecl) return false;
  const declarator = parent.value;
  if (declarator.varKind() !== VarKind.Const) return false;
  const init = declarator.init();
  return init !== null && !init.isParenthesized() && isNewSet(init);
}

function isNewSet(e: Expr): boolean {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.New) {
    const new_ = kind.value;
    if (isGlobalReferenceName(new_.callee(), "Set")) return true;
  }
  return false;
}
