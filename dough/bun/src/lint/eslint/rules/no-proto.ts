"use on demand";
"use among threads";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { PROTO_BIT } from "../../tables.ts";
import { isMemberExpression } from "../../utils/ast-utils.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow the use of the `__proto__` property. */
export class NoProto implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-proto", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().membersNamed(["__proto__"]).withExprs([ExprTag.Index]);
  }

  static new(given: Lasting<Json[]>): NoProto {
    return new NoProto();
  }

  start(file: File): true | null {
    return mentionsBit(file, PROTO_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoProto>>): void {
    const name = e.memberName();
    const index = e.index();
    let isProto: boolean;
    if (name !== null) {
      isProto = name.name.is("__proto__") && isMemberExpression(e);
    } else if (name === null && index !== null) {
      const kind = index.kind();
      if (kind.kind === ExprKindTag.String) {
        isProto = kind.value.is("__proto__");
      } else if (kind.kind === ExprKindTag.Template) {
        const template = kind.value;
        isProto = template.asStatic()?.is("__proto__") === true;
      } else {
        isProto = false;
      }
    } else {
      isProto = false;
    }
    if (isProto) cx.report(e, UNEXPECTED_PROTO).drop();
  }
}

const UNEXPECTED_PROTO: Message = Message.new("unexpectedProto", "The '__proto__' property is deprecated.");
