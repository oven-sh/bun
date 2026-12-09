"use on demand";
"use among threads";
import { type Bytes, bytesNear } from "../../../../rust/bytes.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { latin1 } from "dough";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { globalInComments } from "../../linter/per-file.ts";
import { markVariableAsUsed } from "../util-eslint.ts";
import { getFragmentFromContext, getFromContext } from "../util-pragma.ts";
import { Kind, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileNameOf, mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow React to be incorrectly marked as unused */
export class JsxUsesReact implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-uses-react", Kind.None).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): JsxUsesReact {
    return new JsxUsesReact();
  }

  start(file: File): Pragmas | null {
    const f = (name: Bytes): Name | null => {
      if (!isUtf8(name)) return null;
      const name2 = latin1(name);
      const isNamed = mentionsBit(file, bitOfName(name2)) || globalInComments(file, bytesNear(name2)) !== null;
      return isNamed ? fileNameOf(file, name2) : null;
    };
    const pragma = f(getFromContext(file));
    const f2 = (name: Bytes): Name | null => {
      if (!isUtf8(name)) return null;
      const name2 = latin1(name);
      const isNamed = mentionsBit(file, bitOfName(name2)) || globalInComments(file, bytesNear(name2)) !== null;
      return isNamed ? fileNameOf(file, name2) : null;
    };
    const fragment = f2(getFragmentFromContext(file));
    return pragma !== null || fragment !== null ? new Pragmas(pragma, fragment) : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxUsesReact, Pragmas>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const pragma = cx.state.pragma;
    if (pragma !== null) markVariableAsUsed(pragma, { kind: NodeKind.Expr, value: e });
    if (jsx.isFragment()) {
      const fragment = cx.state.fragment;
      if (fragment !== null) markVariableAsUsed(fragment, { kind: NodeKind.Expr, value: e });
    }
  }
}

/** Each is only set if the file mentions the name, in code or in a `/* global * /` comment. */
export class Pragmas implements Value {
  constructor(
    readonly pragma: Name | null,
    readonly fragment: Name | null,
  ) {}
}
