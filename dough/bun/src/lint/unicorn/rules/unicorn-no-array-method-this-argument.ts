"use on demand";
"use among threads";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { asMemberExpression, isMethodCall } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { doesExprMatchAnyPath } from "../unicorn.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * Disallows the use of the `thisArg` parameter in array iteration methods such as `map`, `filter`, `some`, `every`,
 * and similar methods.
 */
export class NoArrayMethodThisArgument implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-array-method-this-argument", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(METHODS).methodCalls(["from", "fromAsync"]);
  }

  static new(given: Lasting<Json[]>): NoArrayMethodThisArgument {
    return new NoArrayMethodThisArgument();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoArrayMethodThisArgument>>): void {
    const callExpr = e.asCall();
    if (callExpr === null) return;
    const arguments_ = callExpr.args();
    const len = arguments_.getLen(Expr);
    const isMethod =
      len === 2
        ? isMethodCall(callExpr, null, METHODS, null, null)
        : len === 3 && isMethodCall(callExpr, ["Array"], ["from", "fromAsync"], null, null);
    if (!isMethod || callExpr.isOptional()) return;
    const callback = arguments_.first(Expr);
    const thisArgument = arguments_.get(1, Expr);
    const thisArgument2 = arguments_.get(2, Expr);
    if (callback !== null && thisArgument !== null && thisArgument2 === null) {
      // `array.map(callback, thisArgument)`
      if (!isNodeNotFunction(callback) && thisArgument.tag() !== ExprTag.Spread && !doesExprMatchAnyPath(callExpr.callee(), IGNORED)) {
        cx.report(callback.outerSpan(), NO_ARRAY_METHOD_THIS_ARGUMENT).drop();
        return;
      }
      return;
    }
    if (callback !== null && thisArgument !== null && thisArgument2 !== null) {
      // `Array.from(iterable, callback, thisArgument)`
      if (
        asMemberExpression(callExpr.callee())?.isOptional() !== true &&
        callback.tag() !== ExprTag.Spread &&
        thisArgument2.tag() !== ExprTag.Spread &&
        !isNodeNotFunction(thisArgument)
      ) {
        cx.report(thisArgument2.outerSpan(), NO_ARRAY_METHOD_THIS_ARGUMENT).drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_ARRAY_METHOD_THIS_ARGUMENT: Message = Message.new("", "Avoid using 'thisArg' with array iteration methods");

const METHODS: Lasting<string[]> = [
  "every",
  "filter",
  "find",
  "findLast",
  "findIndex",
  "findLastIndex",
  "flatMap",
  "forEach",
  "map",
  "some",
];

function isNodeNotFunction(expr: Expr): boolean {
  if (expr.tag() === ExprTag.Spread) return true;
  if (expr.isParenthesized() || expr.isChainRoot()) return false;
  const kind = expr.kind();
  switch (kind.kind) {
    case ExprKindTag.Array:
    case ExprKindTag.Class:
    case ExprKindTag.Null:
    case ExprKindTag.Regex:
    case ExprKindTag.String:
    case ExprKindTag.BigInt:
    case ExprKindTag.Number:
    case ExprKindTag.Template:
    case ExprKindTag.Unary:
    case ExprKindTag.Assign:
    case ExprKindTag.Await:
    case ExprKindTag.New:
    case ExprKindTag.TaggedTemplate:
    case ExprKindTag.This:
      return true;
    case ExprKindTag.Binary: {
      const { op, left } = kind;
      return (
        !(op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish || op === BinOp.Comma) && left.tag() !== ExprTag.PrivateIdentifier
      );
    }
    case ExprKindTag.Ident:
      return kind.value.is("undefined");
    case ExprKindTag.Call: {
      const callExpr = kind.value;
      return !isMethodCall(callExpr, null, ["bind"], null, null);
    }
    default:
      return false;
  }
}

const IGNORED: Lasting<Lasting<string[]>[]> = [
  ["lodash", "every"],
  ["_", "every"],
  ["underscore", "every"],
  ["lodash", "filter"],
  ["_", "filter"],
  ["underscore", "filter"],
  ["Vue", "filter"],
  ["R", "filter"],
  ["lodash", "find"],
  ["_", "find"],
  ["underscore", "find"],
  ["R", "find"],
  ["lodash", "findLast"],
  ["_", "findLast"],
  ["underscore", "findLast"],
  ["R", "findLast"],
  ["lodash", "findIndex"],
  ["_", "findIndex"],
  ["underscore", "findIndex"],
  ["R", "findIndex"],
  ["lodash", "findLastIndex"],
  ["_", "findLastIndex"],
  ["underscore", "findLastIndex"],
  ["R", "findLastIndex"],
  ["lodash", "flatMap"],
  ["_", "flatMap"],
  ["lodash", "forEach"],
  ["_", "forEach"],
  ["React", "Children", "forEach"],
  ["Children", "forEach"],
  ["R", "forEach"],
  ["lodash", "map"],
  ["_", "map"],
  ["underscore", "map"],
  ["React", "Children", "map"],
  ["Children", "map"],
  ["jQuery", "map"],
  ["$", "map"],
  ["R", "map"],
  ["lodash", "some"],
  ["_", "some"],
];
