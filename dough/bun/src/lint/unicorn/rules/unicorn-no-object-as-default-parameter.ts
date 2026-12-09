"use on demand";
"use among threads";
import { type Param, Prop } from "../../ast/decl.ts";
import { ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow the use of an object literal as a default value for a parameter. */
export class NoObjectAsDefaultParameter implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-object-as-default-parameter", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().params();
  }

  static new(given: Lasting<Json[]>): NoObjectAsDefaultParameter {
    return new NoObjectAsDefaultParameter();
  }

  onParam(param: Param, cx: Pinned<Cx<NoObjectAsDefaultParameter>>): void {
    const expr = param.default();
    const object = expr !== null ? getInnerExpression(expr) : null;
    if (object === null) return;
    const kind = object.kind();
    if (!(kind.kind === ExprKindTag.Object && !kind.value.isEmpty(Prop))) return;
    const name = param.pat().asIdent();
    if (name !== null) cx.report(object, IDENTIFIER).data("param", name).drop();
    else cx.report(object, NON_IDENTIFIER).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const IDENTIFIER: Message = Message.new("", "Do not use an object literal as default for parameter `{{param}}`.");
const NON_IDENTIFIER: Message = Message.new("", "Do not use an object literal as default");
