"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import type { Class } from "../../ast/decl.ts";
import { Expr } from "../../ast/expr.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove } from "../../fix.ts";
import { asMemberExpression, getInnerExpression, isGlobalReference, isMethodCall, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { BUILT_IN_ERRORS } from "../unicorn.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag, FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const CAPTURE_STACK_TRACE_BIT: u32 = bitOfName("captureStackTrace");

/** Disallows unnecessary `Error.captureStackTrace(…)` in error constructors. */
export class NoUselessErrorCaptureStackTrace implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-useless-error-capture-stack-trace", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return NO_USELESS_ERROR_CAPTURE_STACK_TRACE_ON;
  }

  static new(given: Lasting<Json[]>): NoUselessErrorCaptureStackTrace {
    return new NoUselessErrorCaptureStackTrace();
  }

  narrow(file: File): On {
    if (mentionsBit(file, CAPTURE_STACK_TRACE_BIT)) return NO_USELESS_ERROR_CAPTURE_STACK_TRACE_ON.copy();
    return On.new();
  }

  start(given: File): Pinned<AncestorMemo<Class | null, Class | null | undefined>> | null {
    return AncestorMemo.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoUselessErrorCaptureStackTrace, Pinned<AncestorMemo<Class | null, Class | null | undefined>>>>): void {
    const call = e.asCall();
    if (call === null) return;
    if (!isMethodCall(call, ["Error"], ["captureStackTrace"], null, null)) return;
    const memberExpression = asMemberExpression(call.callee());
    const error = memberExpression !== null ? memberExpression.object() : null;
    if (error !== null && error.tag() === ExprTag.Ident && !error.isParenthesized() && !isGlobalReference(error)) return;
    // An unnamed function still counts as part of the constructor.
    const class_ = cx.state.find_2({ kind: NodeKind.Expr, value: e }, (given, parent) => {
      switch (parent.kind) {
        case NodeKind.Func: {
          const func = parent.value;
          const kind = func.kind();
          if (kind === FnKind.StaticBlock) return null;
          if ((kind === FnKind.Decl || kind === FnKind.Expr) && func.getName() !== null) return null;
          return undefined;
        }
        case NodeKind.Member: {
          const member = parent.value;
          if (member.isConstructor()) {
            const parent = member.parent();
            if (parent.kind === NodeKind.Class) return parent.value;
            return null;
          }
          break;
        }
        case NodeKind.Class:
          return null;
      }
      return undefined;
    });
    const class_2 = class_ !== undefined ? class_ : null;
    if (!(class_2 !== null && isErrorClass(class_2))) return;
    const argument = call.args().get(1, Expr);
    if (!(argument !== null && isReferencingClass(argument, class_2))) return;
    const gone = pinned(
      cx.report(e, NO_USELESS_ERROR_CAPTURE_STACK_TRACE).suggest(ALREADY_CALLED, (fixer): Pinned<Fix> | null => {
        const parent = e.parent();
        if (parent.kind === NodeKind.Stmt) {
          const statement = parent.value;
          if (statement.tag() === StmtTag.Expr && !e.isParenthesized() && statement.parent().kind === NodeKind.Func)
            return pinned(fixerRemove(fixer, statement));
        }
        return null;
      }),
    );
    gone.drop();
  }
}

const NO_USELESS_ERROR_CAPTURE_STACK_TRACE: Message = Message.new(
  "",
  "Do not use `Error.captureStackTrace(\xe2\x80\xa6)` in the constructor of an Error subclass",
);

const ALREADY_CALLED: Message = Message.new(
  "",
  "The Error constructor already calls `captureStackTrace` internally, so calling it again is unnecessary.",
);

const NO_USELESS_ERROR_CAPTURE_STACK_TRACE_ON: Pinned<On> = On.new().methodCalls(["captureStackTrace"]);

/** True if it extends one of the language's built-in errors. */
function isErrorClass(class_: Class): boolean {
  const extends2 = class_.extends();
  const superClass = extends2 !== null ? getInnerExpression(extends2) : null;
  return superClass !== null && superClass.asIdent()?.isAny(BUILT_IN_ERRORS) === true && isGlobalReference(superClass);
}

/** `MyError`, `new.target`, `this.constructor` */
function isReferencingClass(argument: Expr, class_: Class): boolean {
  const e = getInnerExpression(argument);
  switch (e.tag()) {
    case ExprTag.Ident: {
      if (class_.getName() === null) return false;
      const symbol2 = e.symbol();
      return symbol2 !== null && class_.symbol()?.eq(symbol2) === true;
    }
    case ExprTag.NewTarget:
      return true;
    case ExprTag.Dot:
    case ExprTag.Index:
      return (
        !e.isChainRoot() &&
        isSomeAnd(e.object(), object2 => getInnerExpression(object2).tag() === ExprTag.This) &&
        staticPropertyName(e)?.is("constructor") === true
      );
    default:
      return false;
  }
}
