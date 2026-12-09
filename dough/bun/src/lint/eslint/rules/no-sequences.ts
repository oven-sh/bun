"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import { StmtKindTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { skipTrivia } from "../../tokens/index.ts";
import { isSequenceRoot } from "../../utils/estree-compat.ts";
import { BinOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow comma operators. */
export class NoSequences implements Value {
  constructor(readonly allowInParentheses: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-sequences", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.Comma]);
  }

  static new(options: Lasting<Json[]>): NoSequences {
    "use inline";
    return new NoSequences(objectBoolOr(optionsObject(options, 0), "allowInParentheses", true));
  }

  onBinary(e: Expr, cx: Pinned<Cx<NoSequences>>): void {
    if (!isSequenceRoot(e) || isInitOrUpdateOfFor(e)) return;
    if (this.allowInParentheses) {
      const rest = e.parens();
      if (rest.length >= parenthesesNeeded(e)) return;
    }
    const sequence = pinned(e.sequence());
    if (sequence.length === 0) return;
    const first = sequence.room[0];
    const afterFirst = first.outerSpan().end;
    // oxlint points at everything between the first two expressions.
    let location: Span;
    if (1 < sequence.length && cx.base.file.language.isOxlint) {
      const second = sequence.room[1];
      location = first.outerSpan().between(second.outerSpan());
    } else {
      const comma = skipTrivia(cx.base.file.hir.text, afterFirst);
      location = Span.new(comma, (comma + 1) >>> 0);
    }
    cx.report(location, UNEXPECTED_COMMA_EXPRESSION).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const UNEXPECTED_COMMA_EXPRESSION: Message = Message.new("unexpectedCommaExpression", "Unexpected use of comma operator.");

/**
 * Returns how many pairs of parentheses around `e` show that the comma operator is intentional. The parentheses a
 * statement's syntax requires don't count as `e`'s. An arrow function body's do, and the syntax requires one pair.
 */
function parenthesesNeeded(e: Expr): usize {
  const parent = e.parent();
  if (parent.kind === NodeKind.Func) {
    const func = parent.value;
    if (func.isArrow()) return 2;
  }
  return 1;
}

/** True if `e` is the `init` or the `update` of a `for` statement. */
function isInitOrUpdateOfFor(e: Expr): boolean {
  const parent2 = e.parent();
  if (parent2.kind !== NodeKind.Stmt) return false;
  const parent = parent2.value;
  const kind = parent.kind();
  if (kind.kind !== StmtKindTag.For) return false;
  const init = kind.init;
  const update = kind.update;
  return (update !== null && update.eq2(e)) || (init !== null && init.asExpr()?.eq2(e) === true);
}
