"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { PROMISE_CALLS, isPromiseWithContext } from "../oxlint/promise.ts";
import { THEN_OR_CATCH_ETC_BITS } from "./tables.ts";
import { Kind, Message, Meta, type On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce that Promise functions are called with the correct number of arguments. */
export class ValidParams implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Promise, "valid-params", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return PROMISE_CALLS.copy();
  }

  static new(given: Lasting<Json[]>): ValidParams {
    return new ValidParams();
  }

  start(file: File): true | null {
    "use inline";
    return THEN_OR_CATCH_ETC_BITS.some(x => mentionsBit(file, x)) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<ValidParams>>): void {
    const callExpr = e.asCall();
    if (callExpr === null) return;
    // Fast path: nearly every call to these has one argument.
    const argsLen = callExpr.args().getLen(Expr);
    if (argsLen === 1) return;
    const propName = isPromiseWithContext(callExpr);
    if (propName === null) return;
    const bytes = propName.bytes();
    let message: Message;
    if ((isText(bytes, "resolve") || isText(bytes, "reject")) && argsLen > 1) {
      message = ZERO_OR_ONE_ARGUMENT_REQUIRED;
    } else if (isText(bytes, "then") && argsLen !== 2) {
      message = ONE_OR_TWO_ARGUMENT_REQUIRED;
    } else if (
      isText(bytes, "race") ||
      isText(bytes, "all") ||
      isText(bytes, "allSettled") ||
      isText(bytes, "any") ||
      isText(bytes, "catch") ||
      isText(bytes, "finally")
    ) {
      message = ONE_ARGUMENT_REQUIRED;
    } else {
      return;
    }
    cx.report(e, message).data("prop_name", propName).data<usize>("args_len", argsLen).drop();
  }
}

const ZERO_OR_ONE_ARGUMENT_REQUIRED: Message = Message.new(
  "",
  "`Promise.{{prop_name}}()` requires 0 or 1 arguments, but received {{args_len}}.",
);

const ONE_OR_TWO_ARGUMENT_REQUIRED: Message = Message.new(
  "",
  "`Promise.{{prop_name}}()` requires 1 or 2 arguments, but received {{args_len}}.",
);

const ONE_ARGUMENT_REQUIRED: Message = Message.new("", "`Promise.{{prop_name}}()` requires 1 argument, but received {{args_len}}.");
