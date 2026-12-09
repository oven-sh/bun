"use on demand";
"use among threads";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { isSpecificId } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import { isLiteral } from "../../utils/ast-utils.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Forbid `require()` calls with expressions. */
export class NoDynamicRequire implements Value {
  constructor(readonly esmodule: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-dynamic-require", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.ImportCall, ExprTag.Call]);
  }

  static new(options: Lasting<Json[]>): NoDynamicRequire {
    "use inline";
    return new NoDynamicRequire(objectBoolOr(optionsObject(options, 0), "esmodule", false));
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new();
    if (this.esmodule) on = on.withExprs([ExprTag.ImportCall]);
    if (mentionsBit(file, REQUIRE_BIT)) on = on.withExprs([ExprTag.Call]);
    return on.copy();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoDynamicRequire>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    const tag = e.tag();
    if (tag === ExprTag.ImportCall) {
      const kind = e.kind();
      if (kind.kind === ExprKindTag.ImportCall) {
        const source = kind.args.first(Expr);
        if (source !== null && !isStaticValue(source, isOxlint)) {
          // oxlint reports the argument.
          if (isOxlint) cx.report(source.outerSpan(), OXLINT).drop();
          else cx.report(e, IMPORT).drop();
          return;
        }
      }
      return;
    }
    if (tag === ExprTag.Call) {
      const call = e.asCall();
      if (call === null) return;
      // oxlint looks through TypeScript wrappers such as `as` and `!`.
      const isRequire = isOxlint ? isSpecificId(call.callee(), "require") : call.callee().isIdent("require");
      if (isRequire) {
        const args = call.args().first(Expr);
        if (args !== null && !isStaticValue(args, isOxlint)) {
          // oxlint reports `require`.
          if (isOxlint) cx.report(call.callee().outerSpan(), OXLINT).drop();
          else cx.report(e, REQUIRE).drop();
        }
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const REQUIRE: Message = Message.new("", "Calls to require() should use string literals");
const IMPORT: Message = Message.new("", "Calls to import() should use string literals");
const OXLINT: Message = Message.new("", "Expected a literal string or immutable template literal");

/**
 * upstream's `isStaticValue`. For oxlint the only static literal is a string, nothing parenthesized is static, and
 * `...a` isn't reported.
 */
function isStaticValue(e: Expr, isOxlint: boolean): boolean {
  const kind = e.kind();
  if (isOxlint && e.isParenthesized()) return false;
  switch (kind.kind) {
    case ExprKindTag.Spread:
      return isOxlint;
    case ExprKindTag.String:
      return true;
    case ExprKindTag.Template:
      return kind.value.getExprs().isEmpty(Expr);
  }
  return !isOxlint && isLiteral(e);
}
