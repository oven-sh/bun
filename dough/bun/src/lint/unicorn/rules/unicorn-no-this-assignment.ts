"use on demand";
"use among threads";
import { NodeKind } from "../../../ahead.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow assigning `this` to a variable. */
export class NoThisAssignment implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-this-assignment", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.This]);
  }

  static new(given: Lasting<Json[]>): NoThisAssignment {
    return new NoThisAssignment();
  }

  onExpr(this_: Expr, cx: Pinned<Cx<NoThisAssignment>>): void {
    const parent = this_.parent();
    if (parent.kind === NodeKind.VarDecl) {
      const declarator = parent.value;
      const identName = declarator.pat().asIdent();
      if (identName !== null) {
        cx.report(declarator, NO_THIS_ASSIGNMENT).data("ident_name", identName).drop();
        return;
      }
      return;
    }
    if (parent.kind === NodeKind.Expr) {
      const assignment = parent.value;
      const assign = assignment.asAssign();
      if (assign !== null) {
        const target = assign[1];
        const identName = target.asIdent();
        if (identName !== null && !assignment.isAssignmentTarget()) {
          // A default value in a pattern isn't an assignment.
          cx.report(assignment, NO_THIS_ASSIGNMENT).data("ident_name", identName).drop();
        }
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_THIS_ASSIGNMENT: Message = Message.new("", "Do not assign `this` to `{{ident_name}}`");
