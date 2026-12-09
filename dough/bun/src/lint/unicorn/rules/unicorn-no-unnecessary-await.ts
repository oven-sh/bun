"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow awaiting non-promise values. */
export class NoUnnecessaryAwait implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-unnecessary-await", Kind.Problem).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Await]);
  }

  static new(given: Lasting<Json[]>): NoUnnecessaryAwait {
    return new NoUnnecessaryAwait();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoUnnecessaryAwait>>): void {
    const argument = e.operand();
    if (argument === null) return;
    if (!notPromise(argument)) return;
    const start = e.span().start;
    // `await null` still yields to the caller and to queued microtasks, and some code relies on that. oxlint
    // removes it with `--fix`.
    const gone = pinned(
      cx
        .report(Span.new(start, (start + 5) >>> 0), UNNECESSARY_AWAIT)
        .fixDangerously((fixer): Pinned<Fix> | null =>
          isFixable(e, argument) ? fixerReplace(fixer, e, slice(fixer, argument.outerSpan())) : null,
        ),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const UNNECESSARY_AWAIT: Message = Message.new("", "Unexpected `await` on a non-Promise value");

function notPromise(argument: Expr): boolean {
  let at = argument;
  for (;;) {
    const kind = at.kind();
    if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma)) break;
    at = kind.right;
  }
  const kind = at.kind();
  switch (kind.kind) {
    case ExprKindTag.Binary:
      if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) return false;
      return kind.left.tag() !== ExprTag.PrivateIdentifier;
    case ExprKindTag.Array:
    case ExprKindTag.Fn:
    case ExprKindTag.Await:
    case ExprKindTag.Class:
    case ExprKindTag.Jsx:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Null:
    case ExprKindTag.Number:
    case ExprKindTag.BigInt:
    case ExprKindTag.Regex:
    case ExprKindTag.String:
    case ExprKindTag.Template:
    case ExprKindTag.Unary:
      return true;
    default:
      return false;
  }
}

function isFixable(e: Expr, argument: Expr): boolean {
  if (argument.isParenthesized()) return true;
  // Without the `await` these can become declarations.
  const fn = argument.asFn();
  const isFunction = fn !== null && !fn.isArrow();
  if (isFunction || argument.tag() === ExprTag.Class) return false;
  // `+await +1` would become `++1`.
  const parent2 = e.parent();
  const isParenthesized = e.isParenthesized();
  if (!(parent2.kind === NodeKind.Expr && !isParenthesized)) return true;
  const parent = parent2.value;
  const outer = parent.unaryOp();
  const inner = argument.unaryOp();
  if (outer !== null && inner !== null && inner === UnOp.PreInc) return outer !== UnOp.Plus;
  if (outer !== null && inner !== null && inner === UnOp.PreDec) return outer !== UnOp.Minus;
  if (outer !== null && inner !== null && (inner === UnOp.PostInc || inner === UnOp.PostDec)) return true;
  if (outer !== null && inner !== null) return outer !== inner;
  return true;
}
