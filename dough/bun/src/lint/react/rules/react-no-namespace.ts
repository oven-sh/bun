"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { isCreateElementCall } from "../react.ts";
import { CREATE_ELEMENT_BIT } from "./tables.ts";
import { CREATE_ELEMENT_BIT_2 } from "../tables.ts";
import { isCreateElement } from "../util-is-create-element.ts";
import { getFromContext } from "../util-pragma.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce that namespaces are not used in React elements */
export class NoNamespace implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-namespace", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx, ExprTag.Call]);
  }

  static new(given: Lasting<Json[]>): NoNamespace {
    return new NoNamespace();
  }

  narrow(file: File): On {
    const on = pinned(On.new().withExprs([ExprTag.Jsx]));
    // Upstream treats `React.#createElement` as `React.createElement`.
    if (!mentionsBit(file, CREATE_ELEMENT_BIT_2) && (file.language.isOxlint || !mentionsBit(file, CREATE_ELEMENT_BIT))) return on.copy();
    return on.callsNamed(["createElement"]);
  }

  start(given: File): Bytes | null | undefined {
    return null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoNamespace, Bytes | null>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    const call = e.asCall();
    // The tag name, which is a string if it has a hyphen or a colon, or the first argument of `createElement`.
    let name: Expr | null;
    if (call !== null) {
      // oxlint's AST has a node for parentheses.
      const args = call.args().first(Expr);
      name = args !== null && (!isOxlint || !args.isParenthesized()) ? args : null;
    } else {
      const kind = e.kind();
      if (kind.kind === ExprKindTag.Jsx) name = kind.value.tag();
      else name = null;
    }
    if (name === null) return;
    const componentName = name.asString();
    if (!(componentName !== null && containsChar(componentName.bytes(), ch(":")))) return;
    // oxlint accepts any `createElement` except `document.createElement`.
    if (call !== null) {
      if (isOxlint) {
        if (!isCreateElementCall(call)) return;
      } else {
        cx.state ??= getFromContext(cx.base.file);
        if (!isCreateElement(e, cx.state)) return;
      }
    }
    if (isOxlint) {
      // oxlint reports the name.
      cx.report(name, OXLINT).data("component_name", componentName).drop();
      return;
    }
    const kind = e.kind();
    const whole = kind.kind === ExprKindTag.Jsx ? kind.value.openingSpan() : e.span();
    cx.report(whole, NO_NAMESPACE).data("name", componentName).drop();
  }
}

const NO_NAMESPACE: Message = Message.new(
  "noNamespace",
  "React component {{name}} must not be in a namespace, as React does not support them",
);

const OXLINT: Message = Message.new("", "React component {{component_name}} must not be in a namespace, as React does not support them.");
