"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { optionsStr as lintOptionsOptionsStr } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { isOnOneLine } from "../../utils/ast-utils.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce proper position of the first property in JSX */
export class JsxFirstPropNewLine implements Value {
  constructor(readonly configuration: Configuration) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-first-prop-new-line", Kind.None).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): JsxFirstPropNewLine {
    const optionsStr = lintOptionsOptionsStr(options, 0);
    return new JsxFirstPropNewLine(
      optionsStr !== null && optionsStr === "always"
        ? Configuration.Always
        : optionsStr !== null && optionsStr === "never"
          ? Configuration.Never
          : optionsStr !== null && optionsStr === "multiline"
            ? Configuration.Multiline
            : optionsStr !== null && optionsStr === "multiprop"
              ? Configuration.Multiprop
              : Configuration.MultilineMultiprop,
    );
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxFirstPropNewLine>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    // Without attributes upstream reports nothing, or throws with `"multiprop"` on a multiline tag.
    const name = jsx.tag();
    const firstNode = jsx.attrs().first(Prop);
    if (!(name !== null && firstNode !== null)) return;
    const file = cx.base.file;
    const node = jsx.openingSpan();
    const hasSeveral = jsx.attrs().getLen(Prop) > 1;
    const configuration = this.configuration;
    let expectsNewLine: boolean;
    switch (configuration) {
      case Configuration.Always:
      case Configuration.Multiline:
        expectsNewLine = true;
        break;
      case Configuration.Never:
        expectsNewLine = false;
        break;
      case Configuration.MultilineMultiprop:
        if (!hasSeveral) return;
        expectsNewLine = true;
        break;
      default:
        expectsNewLine = hasSeveral;
        break;
    }
    // Check whether both start on the same line.
    if (isOnOneLine(file, Span.before(node.start, firstNode.span())) !== expectsNewLine) return;
    if (!expectsNewLine) {
      // The fix removes the type arguments along with the whitespace.
      const gone = pinned(
        cx
          .report(firstNode, PROP_ON_SAME_LINE)
          .listenedOn(node)
          .fix(fixer => pinned(fixerReplace(fixer, name.span().between(firstNode.span()), " "))),
      );
      gone.drop();
      return;
    }
    // `isMultilineJSX`
    const configuration2 = this.configuration;
    if ((configuration2 === Configuration.Multiline || configuration2 === Configuration.MultilineMultiprop) && isOnOneLine(file, node))
      return;
    const gone = pinned(
      cx
        .report(firstNode, PROP_ON_NEW_LINE)
        .listenedOn(node)
        .fix(fixer => {
          const before = jsx.typeArgs().angleBracketsSpan() ?? name.span();
          return pinned(fixerReplace(fixer, before.between(firstNode.span()), "\n"));
        }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const enum Configuration {
  Always,
  Never,
  Multiline,
  MultilineMultiprop,
  Multiprop,
}

const PROP_ON_NEW_LINE: Message = Message.new("propOnNewLine", "Property should be placed on a new line");
const PROP_ON_SAME_LINE: Message = Message.new("propOnSameLine", "Property should be placed on the same line as the component declaration");
