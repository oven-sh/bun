"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import type { Expr } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { couldBeError, isGlobalReference } from "../../utils/ast-utils.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow throwing literals as exceptions. */
export class NoThrowLiteral implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-throw-literal", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Throw]);
  }

  static new(given: Lasting<Json[]>): NoThrowLiteral {
    return new NoThrowLiteral();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoThrowLiteral>>): void {
    const kind = stmt.kind();
    if (kind.kind !== StmtKindTag.Throw) return;
    const argument = kind.value;
    if (cx.base.file.language.isOxlint) {
      checkAsOxlint(argument, cx);
      return;
    }
    if (!couldBeError(argument)) {
      cx.report(stmt, OBJECT).drop();
      return;
    }
    if (argument.isIdent("undefined") && isGlobalReference(argument)) cx.report(stmt, UNDEF).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const OBJECT: Message = Message.new("object", "Expected an error object to be thrown.");
const UNDEF: Message = Message.new("undef", "Do not throw undefined.");

/**
 * oxlint looks through type-only wrappers and points at the thrown expression, including its parentheses if that's a
 * string, a template or `undefined`.
 */
function checkAsOxlint(argument: Expr, cx: Pinned<Cx<NoThrowLiteral>>): void {
  const inner = argument.skipTypeWrappers();
  const tag = inner.tag();
  if (tag === ExprTag.String || tag === ExprTag.Template) {
    const whole = argument.outerSpan();
    const gone = pinned(
      cx
        .report(whole, OBJECT)
        .unlessClaimed(argument)
        .fix((fixer): Pinned<Fix> =>
          fixerReplace<Span, Pinned<Buf>>(fixer, whole, concat(letters("new Error("), slice(fixer, whole), letters(")"))),
        ),
    );
    gone.drop();
    return;
  }
  if (inner.isIdent("undefined") && isGlobalReference(inner)) {
    cx.report(argument.outerSpan(), UNDEF).unlessClaimed(argument).drop();
    return;
  }
  if (!couldBeError(inner)) cx.report(inner, OBJECT).unlessClaimed(argument).drop();
}
