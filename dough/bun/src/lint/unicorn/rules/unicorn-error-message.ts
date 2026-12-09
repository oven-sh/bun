"use on demand";
"use among threads";
import { endsWithText, isText } from "../../../../rust/bytes.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Iter } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { isGlobalReference } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName } from "../../source.ts";
import { BUILT_IN_ERRORS } from "../unicorn.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforces providing a `message` when creating built-in `Error` objects to improve readability and debugging. */
export class ErrorMessage implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "error-message", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]).functionCalls(BUILT_IN_ERRORS);
  }

  static new(given: Lasting<Json[]>): ErrorMessage {
    return new ErrorMessage();
  }

  start(file: File): true | null {
    "use inline";
    return BUILT_IN_ERRORS.some(x => findName(file, x) !== null) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<ErrorMessage>>): void {
    const call = e.asCall() ?? e.asNew();
    if (call === null) return;
    const callee = call.callee();
    const it = callee.asIdent();
    if (!(it !== null && endsWithText(it.bytes(), "Error") && it.isAny(BUILT_IN_ERRORS))) return;
    if (callee.isParenthesized() || !isGlobalReference(callee)) return;
    const bytes = it.bytes();
    const messageArgumentIdx = isText(bytes, "AggregateError") ? 1 : isText(bytes, "SuppressedError") ? 2 : 0;
    // A spread at or before the message makes the order of the arguments unknown.
    const iterator: Pinned<Iter<Expr>> = call.args().iter();
    const most = messageArgumentIdx + 1;
    let found: boolean = false;
    let count = 0;
    while (count < most) {
      const next: Expr | null = iterator.next(Expr);
      if (next === null) break;
      count++;
      if (next.tag() === ExprTag.Spread) {
        found = true;
        break;
      }
    }
    if (found) return;
    const arg = call.args().get(messageArgumentIdx, Expr);
    if (arg === null) {
      cx.report(e, MISSING_MESSAGE).data("ctor_name", it).drop();
      return;
    }
    const kind = arg.kind();
    let message: Message;
    matched: {
      if (arg.isParenthesized()) return;
      switch (kind.kind) {
        case ExprKindTag.Array:
        case ExprKindTag.Object:
          message = NOT_STRING;
          break matched;
        case ExprKindTag.String:
          if (kind.value.bytes().length === 0) {
            message = EMPTY_MESSAGE;
            break matched;
          }
          break;
        case ExprKindTag.Template:
          if (arg.span().len() === 2) {
            message = EMPTY_MESSAGE;
            break matched;
          }
          break;
      }
      return;
    }
    cx.report(arg, message).drop();
  }
}

const MISSING_MESSAGE: Message = Message.new("", "Pass a message to the {{ctor_name}} constructor.");
const EMPTY_MESSAGE: Message = Message.new("", "Error message should not be an empty string.");
const NOT_STRING: Message = Message.new("", "Error message should be a string.");
