"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { fixerInsertAfter, fixerInsertBefore, fixerRemove } from "../../fix.ts";
import { optionsStr } from "../../options.ts";
import { isSpaceBetweenTokens } from "../util-eslint.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { skipTrivia, tokenAt } from "../../tokens/index.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce or disallow spaces around equal signs in JSX attributes */
export class JsxEqualsSpacing implements Value {
  constructor(
    /** True for `"always"`, false for `"never"`. */
    readonly always: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-equals-spacing", Kind.None).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): JsxEqualsSpacing {
    "use inline";
    return new JsxEqualsSpacing(optionsStr(options, 0) === "always");
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxEqualsSpacing>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const file = cx.base.file;
    for (const attrNode of jsx.attrs().each(Prop)) {
      // `hasEqual`
      const attrNodeName = attrNode.key();
      if (!(attrNodeName !== null && attrNode.value() !== null)) continue;
      const name = attrNodeName.span(file);
      const at = skipTrivia(file.hir.text, name.end);
      const equalToken = Span.new(at, (at + 1) >>> 0);
      const value = skipTrivia(file.hir.text, equalToken.end);
      const spacedBefore = isSpaced(file, name, at);
      const spacedAfter = isSpaced(file, equalToken, value);
      if (this.always) {
        if (!spacedBefore) {
          cx.reportAt(at, NEED_SPACE_BEFORE)
            .fix(fixer => pinned(fixerInsertBefore(fixer, equalToken, " ")))
            .drop();
        }
        if (!spacedAfter) {
          cx.reportAt(at, NEED_SPACE_AFTER)
            .fix(fixer => pinned(fixerInsertAfter(fixer, equalToken, " ")))
            .drop();
        }
      } else {
        if (spacedBefore) {
          cx.reportAt(at, NO_SPACE_BEFORE)
            .fix(fixer => pinned(fixerRemove(fixer, name.between(equalToken))))
            .drop();
        }
        if (spacedAfter) {
          cx.reportAt(at, NO_SPACE_AFTER)
            .fix(fixer => pinned(fixerRemove(fixer, Span.after(equalToken, value))))
            .drop();
        }
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_SPACE_BEFORE: Message = Message.new("noSpaceBefore", "There should be no space before '='");
const NO_SPACE_AFTER: Message = Message.new("noSpaceAfter", "There should be no space after '='");
const NEED_SPACE_BEFORE: Message = Message.new("needSpaceBefore", "A space is required before '='");
const NEED_SPACE_AFTER: Message = Message.new("needSpaceAfter", "A space is required after '='");

/** `isSpaceBetweenTokens` for `first` and the next token, which starts at `second`. */
function isSpaced(file: File, first: Span, second: u32): boolean {
  const all = slice(file, Span.after(first, second));
  if (all.length === 0) return false;
  if (all.length > 0 && all[0] === ch("/")) {
    const token = tokenAt(file, second);
    return token !== null && isSpaceBetweenTokens(file, first, token.span());
  }
  return true;
}
