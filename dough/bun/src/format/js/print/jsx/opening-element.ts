"use on demand";
"use among threads";
import { letters } from "dough";
import { indexOfAny } from "../../../../bun-core/string/immutable.ts";
import {
  emptyLine,
  hardLineBreak,
  inGroup,
  inSoftLineIndentOrSpace,
  softLineBreak,
  softLineBreakOrSpace,
  space,
} from "../../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../../ir/formatter.ts";
import { type AstNodes, AstNodesKind, exprAsAstNodes, propAsAstNodes } from "../../ast-nodes.ts";
import type { CommentList } from "../../comments.ts";
import { propFmt } from "../../format.ts";
import { FormatJsxName } from "./index.ts";
import { typeArguments } from "../type-parameters.ts";
import { asTrailingComments, formatTrailingCommentsFmt } from "../../trivia.ts";
import { losesLineBreaks } from "../../utils/tailwindcss.ts";
import { AttributePosition, flavorIsOxfmt } from "../../../options.ts";
import { isNextLineEmpty } from "../../../text.ts";
import { Prop } from "../../../../lint/ast/decl.ts";
import { type Expr, ExprKindTag, type Jsx } from "../../../../lint/ast/expr.ts";
import { TypeNode } from "../../../../lint/ast/ty.ts";
import { NodeKind } from "../../../../lint/ast/walk.ts";
import { PropKind } from "../../../../sema/hir.ts";

/** `<a b="c">`, `<a b="c" />` */
export class FormatOpeningElement implements Value {
  constructor(
    readonly expr: Expr,
    readonly jsx: Jsx,
  ) {}

  /** `<a b /⏎// comment⏎>`. oxfmt only: see `handleCommentAfterSlashOfJsxTagForOxfmt`. */
  commentsAfterSlash(f: Pinned<IrFormatterFormatter>): CommentList {
    "use inline";
    return f.comments().ofNode({ kind: AstNodesKind.JSXOpeningElement, value: this.expr }).dangling;
  }

  computeLayout(f: Pinned<IrFormatterFormatter>): OpeningElementLayout {
    const attributes = this.jsx.attrs();
    const comments = f.comments();
    let nameHasComments: boolean = false;
    let lastAttributeHasTrailingComments: boolean = false;
    let onlyAttributeHasComments: boolean = false;
    if (!f.isQuiet()) {
      const typeArguments: AstNodes = {
        kind: AstNodesKind.TSTypeParameterInstantiation,
        value: { kind: NodeKind.Expr, value: this.expr },
      };
      const exprExpr = this.jsx.tag();
      const name = exprExpr !== null ? exprAsAstNodes(exprExpr) : null;
      if (onlyCommentAfterNameCounts(f)) {
        const astNodes = !this.jsx.typeArgs().isEmpty(TypeNode) ? typeArguments : null;
        const astNodes2 = astNodes ?? name;
        nameHasComments = astNodes2 !== null && !comments.ofNode(astNodes2).trailing.isEmpty();
      } else {
        nameHasComments = (name !== null && comments.hasComments(name)) || comments.hasComments(typeArguments);
      }
      const last = attributes.last(Prop);
      if (last !== null) {
        const comments2 = comments.ofNode(propAsAstNodes(last));
        const hasCommentsAfterSlash = !this.commentsAfterSlash(f).isEmpty();
        lastAttributeHasTrailingComments = !comments2.trailing.isEmpty() || hasCommentsAfterSlash;
        onlyAttributeHasComments = !comments2.isEmpty() || hasCommentsAfterSlash;
      }
    }
    if (this.jsx.isSelfClosing() && attributes.isEmpty(Prop) && !nameHasComments) return { kind: OpeningElementLayoutKind.Inline };
    if (attributes.getLen(Prop) === 1 && !nameHasComments && !onlyAttributeHasComments) {
      const attribute = attributes.first(Prop);
      const string_ = attribute !== null ? asStringLiteralAttributeValue(attribute) : null;
      if (string_ !== null && !hasLineBreak(string_, f)) return { kind: OpeningElementLayoutKind.SingleStringAttribute };
    }
    return { kind: OpeningElementLayoutKind.IndentAttributes, nameHasComments, lastAttributeHasTrailingComments };
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const { expr: e, jsx } = this;
    const isSelfClosing = jsx.isSelfClosing();
    const attributes = jsx.attrs();
    const tag = jsx.tag();
    const formatOpen = tag !== null ? new FormatJsxName(tag) : null;
    const formatOpen2 = typeArguments(jsx.typeArgs(), { kind: NodeKind.Expr, value: e });
    const formatClose: string | null = isSelfClosing ? "/" : null;
    const formatAttributes = (f2: Pinned<IrFormatterFormatter>): void => {
      const lineBreak =
        f2.options().attributePosition === AttributePosition.Multiline && attributes.getLen(Prop) > 1
          ? hardLineBreak()
          : softLineBreakOrSpace();
      let previous: Prop | null = null;
      for (const attribute of attributes.each(Prop)) {
        // Keep an empty line between two attributes.
        const previous2 = previous;
        previous = attribute as Prop | null;
        if (previous2 !== null && isNextLineEmpty(f2.sourceText(), previous2.span().end)) emptyLine().fmt(f2);
        else if (previous2 !== null) lineBreak.fmt(f2);
        propFmt(attribute, f2);
      }
    };
    const layout = this.computeLayout(f);
    switch (layout.kind) {
      case OpeningElementLayoutKind.Inline:
        write(f, ["<", formatOpen, formatOpen2], space(), [formatClose, ">"]);
        return;
      case OpeningElementLayoutKind.SingleStringAttribute:
        // Nothing in the group breaks. It's a group because that's what a fill measures after a line break.
        inGroup(f, () => {
          write(f, ["<", formatOpen, formatOpen2], space());
          formatAttributes(f);
          write(f, isSelfClosing ? space() : null, [formatClose, ">"]);
        });
        return;
      case OpeningElementLayoutKind.IndentAttributes: {
        const { nameHasComments, lastAttributeHasTrailingComments } = layout;
        const formatInner = (f2: Pinned<IrFormatterFormatter>): void => {
          write(f2, "<", formatOpen, formatOpen2);
          if (!attributes.isEmpty(Prop)) {
            inSoftLineIndentOrSpace(f2, formatAttributes);
          }
          if (!f2.isQuiet()) {
            formatTrailingCommentsFmt(asTrailingComments(this.commentsAfterSlash(f2)), f2);
          }
          // Prettier's `shouldPrintBracketSameLine`
          const bracketSameLine = attributes.isEmpty(Prop)
            ? !nameHasComments
            : f2.options().bracketSameLine && !lastAttributeHasTrailingComments;
          if (isSelfClosing) {
            write(f2, softLineBreakOrSpace(), [formatClose, ">"]);
            return;
          }
          if (bracketSameLine) {
            write(f2, formatClose, ">");
            return;
          }
          write(f2, softLineBreak(), [formatClose, ">"]);
        };
        const found = attributes.some(Prop, attribute => {
          const string_ = asStringLiteralAttributeValue(attribute);
          if (string_ === null) return false;
          return hasLineBreak(string_, f);
        });
        inGroup(f, formatInner, null, found);
        return;
      }
    }
  }
}

/** The value in `a="b"`. */
function asStringLiteralAttributeValue(attribute: Prop): Expr | null {
  const value = attribute.value();
  const expr =
    value !== null
      ? attribute.kind() !== PropKind.Spread && value.jsxContainerSpan() === null && value.kind().kind === ExprKindTag.String
        ? value
        : null
      : null;
  return expr;
}

function hasLineBreak(string_: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  return indexOfAny(string_.text(), letters("\r\n")) !== null && !losesLineBreaks(string_, f);
}

/**
 * ```jsx
 * <// comment       <// comment
 * a                 a />
 * />
 * ```
 *
 * Prettier is on the left: any comment on the name or the type arguments counts. oxfmt is on the right.
 */
function onlyCommentAfterNameCounts(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

const enum OpeningElementLayoutKind {
  /** `<a />` */
  Inline,
  /** `<a b="c">`, which never breaks. */
  SingleStringAttribute,
  /** Each attribute goes on its own line if they don't all fit on one. */
  IndentAttributes,
}
type OpeningElementLayout =
  | { readonly kind: OpeningElementLayoutKind.Inline }
  | { readonly kind: OpeningElementLayoutKind.SingleStringAttribute }
  | {
      readonly kind: OpeningElementLayoutKind.IndentAttributes;
      readonly nameHasComments: boolean;
      readonly lastAttributeHasTrailingComments: boolean;
    };
