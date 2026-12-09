"use on demand";
"use among threads";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Declaration, newDeclaration, nodeScope, variables } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { OBJECT_BIT } from "../../tables.ts";
import { getVariableByName } from "../../utils/ast-utils.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `Object` constructors. */
export class NoNewObject implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-new-object", Kind.Suggestion).deprecated();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]);
  }

  static new(given: Lasting<Json[]>): NoNewObject {
    return new NoNewObject();
  }

  start(file: File): true | null {
    return mentionsBit(file, OBJECT_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoNewObject>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.New) return;
    const call = kind.value;
    if (!call.callee().isIdent("Object")) return;
    const variable = getVariableByName(nodeScope({ kind: NodeKind.Expr, value: e }), "Object");
    if (variable !== null) {
      const file = variable.file;
      const variable2 = variable.variable();
      const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
      const variableFile = variable.file;
      const variable3 = variable.variable();
      const decls: Lasting<Decl[]> = variable3 !== null ? variables(variableFile).declarationsOf(variable3) : [];
      let found: Declaration | null = null;
      for (const decl of decls) {
        found = newDeclaration(variableFile, decl);
        break;
      }
      if (found !== null) return;
    }
    cx.report(e, PREFER_LITERAL).drop();
  }
}

const PREFER_LITERAL: Message = Message.new("preferLiteral", "The object literal notation {} is preferable.");
