"use on demand";
"use among threads";
import type { Expr } from "../../ast/expr.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { ExprTag, FLAGS_ACCESSOR } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow use of chained assignment expressions. */
export class NoMultiAssign implements Value {
  constructor(readonly ignoreNonDeclaration: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-multi-assign", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Assign]);
  }

  static new(options: Lasting<Json[]>): NoMultiAssign {
    "use inline";
    return new NoMultiAssign(objectBoolOr(optionsObject(options, 0), "ignoreNonDeclaration", false));
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoMultiAssign>>): void {
    const parent = e.parent();
    let isChained: boolean;
    switch (parent.kind) {
      case NodeKind.VarDecl: {
        const declaration = parent.value;
        isChained = declaration.init()?.eq2(e) === true;
        break;
      }
      case NodeKind.Member: {
        const member = parent.value;
        isChained = member.init()?.eq2(e) === true && (member.flags() & FLAGS_ACCESSOR) === 0;
        break;
      }
      case NodeKind.Expr: {
        const parent2 = parent.value;
        if (!this.ignoreNonDeclaration) {
          // Skip a default value in a destructuring assignment.
          const assign = parent2.asAssign();
          isChained = assign !== null && assign[2].eq2(e) && !isAssignmentTarget(parent2);
          break;
        }
        isChained = false;
        break;
      }
      default:
        isChained = false;
    }
    // oxlint's rule runs on the node whose value is this assignment.
    if (isChained) cx.report(e, UNEXPECTED_CHAIN).calledWithNode(e.parent()).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const UNEXPECTED_CHAIN: Message = Message.new("unexpectedChain", "Unexpected chained assignment.");
