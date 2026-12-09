"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { Prop } from "../../../ahead.ts";
import type { Expr } from "../../ast/expr.ts";
import { type Pat, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import type { Cx } from "../../context.ts";
import { objectStr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow Object Rest/Spread Properties. */
export class NoRestSpreadProperties implements Value {
  constructor(
    readonly objectSpreadMessage: string,
    readonly objectRestMessage: string,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Oxc, "no-rest-spread-properties", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Object]).withPats([PatTag.Object]);
  }

  static new(options: Lasting<Json[]>): NoRestSpreadProperties {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new NoRestSpreadProperties(objectStr(options2, "objectSpreadMessage") ?? "", objectStr(options2, "objectRestMessage") ?? "");
  }

  onExpr(object: Expr, cx: Pinned<Cx<NoRestSpreadProperties>>): void {
    const properties = object.asObject();
    if (properties === null) return;
    let isTarget: boolean | null = null;
    for (const property of properties.each(Prop)) {
      if (property.kind() !== PropKind.Spread) continue;
      if (isTarget === null) isTarget = object.isAssignmentTarget();
      if (isTarget) {
        this.reportRest(property.span(), cx);
      } else {
        const gone = pinned(
          cx
            .report(property, NO_REST_SPREAD_PROPERTIES)
            .data("kind", "object spread property")
            .data("message_suffix", this.objectSpreadMessage)
            .helpString("Use `Object.assign()` to combine objects instead of object spread syntax."),
        );
        gone.drop();
      }
    }
  }

  onPat(pattern: Pat, cx: Pinned<Cx<NoRestSpreadProperties>>): void {
    const kind = pattern.kind();
    if (kind.kind === PatKindTag.Object) {
      const properties = kind.value;
      const rest = properties.last(PatProp);
      if (rest !== null && rest.isRest()) this.reportRest(rest.span(), cx);
    }
  }

  reportRest(span: Span, cx: Pinned<Cx<NoRestSpreadProperties>>): void {
    const gone = pinned(
      cx
        .report(span, NO_REST_SPREAD_PROPERTIES)
        .data("kind", "object rest property")
        .data("message_suffix", this.objectRestMessage)
        .helpString("List the properties you need explicitly instead of using object rest syntax."),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_REST_SPREAD_PROPERTIES: Message = Message.new("", "{{kind}} are not allowed. {{message_suffix}}");
