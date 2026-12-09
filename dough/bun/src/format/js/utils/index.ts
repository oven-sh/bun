"use on demand";
"use among threads";
import { isAsciiCode } from "../../../../rust/formatting.ts";
import { ch } from "dough";
import { type FormatFmt, type IrFormatterFormatter, formatFmt } from "../../ir/formatter.ts";
import { Expr } from "../../../lint/ast/expr.ts";
import { NodeKind } from "../../../lint/ast/walk.ts";
import { ExprTag } from "../../../sema/hir.ts";

/** Prints a node without the trailing comments it owns. The caller prints them. */
export class FormatNodeWithoutTrailingComments<T_ extends FormatFmt> implements Value {
  constructor(readonly value: T_) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    if (f.isQuiet()) {
      formatFmt(this.value, f);
      return;
    }
    f.context.setSkipTrailingComments(true);
    formatFmt(this.value, f);
    f.context.setSkipTrailingComments(false);
  }
}

/** Prints a node without the trailing comments it owns. The caller prints them. */
export class FormatNodeWithoutTrailingComments2<T_ extends FormatFmt> implements Value {
  constructor(readonly value: T_) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    "use inline";
    if (f.isQuiet()) {
      formatFmt(this.value, f);
      return;
    }
    f.context.setSkipTrailingComments(true);
    formatFmt(this.value, f);
    f.context.setSkipTrailingComments(false);
  }
}

/** `connect(a, b, c)(d)`: `call` is the callee of a call that has fewer arguments, but at least one. */
export function isLongCurriedCall(call: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const callLike = call.asCallLike();
  if (!(callLike !== null && callLike.args().getLen(Expr) > 1 && mayBeFollowedByArguments(call))) return false;
  const parent = call.parent();
  return parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.Call && isLongCurriedCallee(call, parent.value, f);
}

/**
 * True if the character after `callee` can come between a callee and its arguments: whitespace, a comment, a `)`, or
 * the start of `(`, `<T>(` or `?.(`.
 */
function mayBeFollowedByArguments(callee: Expr): boolean {
  const at = callee.span().end;
  if (at >= callee.file.hir.text.length) return false;
  const next = callee.file.hir.text[at];
  let holds: boolean = next <= ch(" ") || !isAsciiCode(next);
  if (!holds) {
    switch (next) {
      case 40:
      case 41:
      case 60:
      case 63:
      case 47:
        holds = true;
        break;
      default:
        holds = false;
    }
  }
  return holds;
}

/**
 * `parent` is the call that contains `call`. A whole optional chain is in a `ChainExpression`, unless the tree is
 * Babel's.
 */
function isLongCurriedCallee(call: Expr, parent: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const this_ = call.asCallLike();
  const parent2 = parent.asCallLike();
  if (!(this_ !== null && parent2 !== null)) return false;
  return (
    parent2.callee().eq2(call) &&
    (f.context.hasBabelTree || !call.isChainRoot()) &&
    this_.args().getLen(Expr) > parent2.args().getLen(Expr) &&
    !parent2.args().isEmpty(Expr)
  );
}
