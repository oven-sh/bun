"use on demand";
"use among threads";
import { holdsFor } from "../../../../rust/core.ts";
import { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { equalTokens, isNullOrUndefined, isSpecificMemberAccess, memberObject } from "../../utils/ast-utils.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const APPLY_BIT: u32 = bitOfName("apply");

/** Require spread operators instead of `.apply()`. */
export class PreferSpread implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("prefer-spread", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["apply"]);
  }

  static new(given: Lasting<Json[]>): PreferSpread {
    return new PreferSpread();
  }

  start(file: File): true | null {
    "use inline";
    if (!mentionsBit(file, APPLY_BIT)) return null;
    return true;
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferSpread>>): void {
    const call = e.asCall();
    if (call === null) return;
    const callee = call.callee();
    const args = call.args();
    const thisArg = args.get(0, Expr);
    const list = args.get(1, Expr);
    if (!(thisArg !== null && list !== null)) return;
    if (
      args.getLen(Expr) !== 2 ||
      holdsFor(list.tag(), tag => tag === ExprTag.Array || tag === ExprTag.Spread) ||
      !isSpecificMemberAccess(callee, null, "apply")
    )
      return;
    const applied = memberObject(callee);
    if (applied === null) return;
    // True if `.apply()` passes the same `this` as a plain call would.
    // For oxlint, only calling an identifier has no `this`.
    const expectedThis = memberObject(applied);
    const isValidThisArg =
      expectedThis !== null
        ? equalTokens(cx.base.file, expectedThis, thisArg)
        : isNullOrUndefined(thisArg) && (!cx.base.file.language.isOxlint || applied.tag() === ExprTag.Ident);
    if (isValidThisArg) cx.report(e, PREFER_SPREAD).drop();
  }
}

const PREFER_SPREAD: Message = Message.new("preferSpread", "Use the spread operator instead of '.apply()'.");
