"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName, mentionsBit } from "../../source.ts";
import { equalTokens, isNullOrUndefined } from "../../utils/ast-utils.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const CALL_OR_APPLY_BITS: Lasting<u32[]> = bitsOfNames(["call", "apply"]);

/** Disallow unnecessary calls to `.call()` and `.apply()`. */
export class NoUselessCall implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-useless-call", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return NO_USELESS_CALL_ON;
  }

  static new(given: Lasting<Json[]>): NoUselessCall {
    return new NoUselessCall();
  }

  narrow(file: File): On {
    if (CALL_OR_APPLY_BITS.some(x => mentionsBit(file, x))) return NO_USELESS_CALL_ON.copy();
    return On.new();
  }

  start(file: File): [Name | null, Name | null] | null {
    "use inline";
    const mentioned = findName(file, "call");
    const mentioned2 = findName(file, "apply");
    const all: Lasting<(Name | null)[]> = [mentioned, mentioned2];
    return all.some(x => x !== null) ? [mentioned, mentioned2] : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoUselessCall, [Name | null, Name | null]>>): void {
    const call = e.asCall();
    if (call === null) return;
    const applied = call.callee().object();
    const name = call.callee().memberName();
    if (!(applied !== null && name !== null)) return;
    const args = call.args();
    const [callName, applyName] = cx.state;
    const it: Name | null = name.name;
    if (it === null || callName === null ? it === null && callName === null : it.eq2(callName)) {
      if (!!args.isEmpty(Expr)) return;
    } else {
      const it: Name | null = name.name;
      if (it === null || applyName === null ? it === null && applyName === null : it.eq2(applyName)) {
        if (!(args.getLen(Expr) === 2 && isSomeAnd(args.get(1, Expr), expr2 => expr2.tag() === ExprTag.Array))) return;
      } else {
        return;
      }
    }
    const thisArg = args.first(Expr);
    if (thisArg === null) return;
    const kind = applied.kind();
    let isValidThisArg: boolean;
    if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) {
      const obj = kind.obj;
      isValidThisArg = equalTokens(cx.base.file, obj, thisArg);
    } else if (cx.base.file.language.isOxlint && applied.tag() !== ExprTag.Ident) {
      // Other than for a member call, oxlint only knows what `this` is when the callee is an identifier.
      isValidThisArg = false;
    } else {
      isValidThisArg = isNullOrUndefined(thisArg);
    }
    if (isValidThisArg) cx.report(e, UNNECESSARY_CALL).data("name", name).drop();
  }
}

const UNNECESSARY_CALL: Message = Message.new("unnecessaryCall", "Unnecessary '.{{name}}()'.");
const NO_USELESS_CALL_ON: Pinned<On> = On.new().methodCalls(["call", "apply"]);
