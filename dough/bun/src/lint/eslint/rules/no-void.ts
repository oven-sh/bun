"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { isExpressionStatement } from "../../utils/estree-compat.ts";
import { UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `void` operators. */
export class NoVoid implements Value {
  constructor(readonly allowsAsStatement: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-void", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withUnaries([UnOp.Void]);
  }

  static new(options: Lasting<Json[]>): NoVoid {
    "use inline";
    return new NoVoid(objectBoolOr(optionsObject(options, 0), "allowAsStatement", false));
  }

  onUnary(e: Expr, cx: Pinned<Cx<NoVoid>>): void {
    if (this.allowsAsStatement) {
      const parent = e.parent();
      if (parent.kind === NodeKind.Stmt && isExpressionStatement(parent.value)) return;
    }
    const report = pinned(cx.report(e, NO_VOID));
    let reportLives = true;
    try {
      // oxlint's suggestion.
      if (cx.base.file.language.isOxlint) {
        reportLives = false;
        report.fix(fixer => pinned(fixerReplace(fixer, e, "undefined"))).drop();
        return;
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_VOID: Message = Message.new("noVoid", "Expected 'undefined' and instead saw 'void'.");
