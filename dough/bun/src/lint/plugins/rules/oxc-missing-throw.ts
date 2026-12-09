"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerInsertBefore } from "../../fix.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const ERROR_BIT: u32 = bitOfName("Error");

/** Checks whether the `throw` keyword is missing in front of a `new` expression. */
export class MissingThrow implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Oxc, "missing-throw", Kind.Problem).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]);
  }

  static new(given: Lasting<Json[]>): MissingThrow {
    return new MissingThrow();
  }

  start(file: File): true | null {
    return mentionsBit(file, ERROR_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<MissingThrow>>): void {
    const callee = e.callee();
    if (callee !== null && getInnerExpression(callee).isIdent("Error")) {
      const parent = e.parent();
      if (parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Expr && !e.isParenthesized()) {
        cx.report(e, MISSING_THROW)
          .suggest(ADD_THROW, fixer => pinned(fixerInsertBefore(fixer, e, "throw ")))
          .drop();
      }
    }
  }
}

const MISSING_THROW: Message = Message.new("", "Missing throw");
const ADD_THROW: Message = Message.new("", "The `throw` keyword seems to be missing in front of this 'new' expression");
