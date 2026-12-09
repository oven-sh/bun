"use on demand";
"use among threads";
import { stripPrefix } from "../../../../rust/buf.ts";
import { isText } from "../../../../rust/bytes.ts";
import type { Expr } from "../../ast/expr.ts";
import { type TypeNode, TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { ARGUMENTS_BIT } from "../../tables.ts";
import { isMemberExpression } from "../../utils/ast-utils.ts";
import { estreeTypeName } from "../../utils/estree-compat.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow the use of `arguments.caller` or `arguments.callee`. */
export class NoCaller implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-caller", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().membersNamed(["callee", "caller"]).withTypes([TypeTag.Ref]);
  }

  static new(given: Lasting<Json[]>): NoCaller {
    return new NoCaller();
  }

  start(file: File): true | null {
    "use inline";
    if (!mentionsBit(file, ARGUMENTS_BIT)) return null;
    return true;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoCaller>>): void {
    const dot = e.asDot();
    if (dot === null) return;
    const [obj, name] = dot;
    const at = name.start;
    if (!(
      at < cx.base.file.hir.text.length &&
      (cx.base.file.hir.text[at] === 99 || cx.base.file.hir.text[at] === 35 || cx.base.file.hir.text[at] === 92)
    ))
      return;
    // The `name` of ESLint's `PrivateIdentifier` doesn't include the `#`.
    const prop = name.bytes();
    const prop2 = stripPrefix(prop, "#") ?? prop;
    if ((isText(prop2, "callee") || isText(prop2, "caller")) && obj.isIdent("arguments") && isMemberExpression(e)) {
      // oxlint reports at the property.
      const reportSpan = cx.base.file.language.isOxlint ? name.span() : e.span();
      cx.report(reportSpan, UNEXPECTED).data("prop", prop2).drop();
    }
  }

  onTy(ty: TypeNode, cx: Pinned<Cx<NoCaller>>): void {
    const ref = ty.asRef();
    if (ref !== null) {
      const name = ref[0];
      const object = name.get(0);
      const property = name.get(1);
      if (
        object !== null &&
        property !== null &&
        object.name.is("arguments") &&
        property.name.isAny(["callee", "caller"]) &&
        estreeTypeName({ kind: NodeKind.Type, value: ty }) !== "TSTypeReference"
      ) {
        cx.report(object.span().to(property.span()), UNEXPECTED).data("prop", property.bytes()).drop();
      }
    }
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "Avoid arguments.{{prop}}.");
