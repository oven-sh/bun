"use on demand";
"use among threads";
import { isAsciiLower } from "../../../../rust/bytes.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { markVariableAsUsed } from "../util-eslint.ts";
import { Kind, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileNameOf } from "../../source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow variables used in JSX to be incorrectly marked as unused */
export class JsxUsesVars implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-uses-vars", Kind.None).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): JsxUsesVars {
    return new JsxUsesVars();
  }

  onExpr(e: Expr, given: Pinned<Cx<JsxUsesVars>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const tag = jsx.tag();
    if (tag === null) return;
    let tag2 = tag;
    const isMember = tag2.tag() === ExprTag.Dot;
    for (let object = tag2.object(); object !== null; object = tag2.object()) tag2 = object;
    const kind2 = tag2.kind();
    let name: Name;
    if (kind2.kind === ExprKindTag.Ident && (isMember || !isTagName(kind2.value))) {
      name = kind2.value;
    } else if (kind2.kind === ExprKindTag.This && isMember) {
      // TypeScript's `this` parameter.
      name = fileNameOf(e.file, "this");
    } else {
      // `<a:b>` and `<a-b>` aren't variable names.
      return;
    }
    markVariableAsUsed(name, { kind: NodeKind.Expr, value: e });
  }

  start(given: File): true | null {
    return true;
  }
}

/** `isTagName`: `<div>` */
function isTagName(name: Name): boolean {
  "use inline";
  const all = name.bytes();
  return all.length > 0 && isAsciiLower(all[0]);
}
