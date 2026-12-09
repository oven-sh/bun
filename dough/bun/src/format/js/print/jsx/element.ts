"use on demand";
"use among threads";
import { unreachable } from "../../../../../rust/core.ts";
import { pinned } from "../../../../../rust/vec.ts";
import {
  type BlockIndent,
  type FormatWith,
  type IfGroupBreaks,
  captureVariant,
  formatWith,
  group,
  ifGroupBreaks,
  inGroup,
  softBlockIndent,
  writeBestFitting,
} from "../../../ir/builders.ts";
import { type IrFormatterFormatter, memoized, write } from "../../../ir/formatter.ts";
import {
  type AstNodes,
  AstNodesKind,
  astNodesParent,
  astNodesSpan,
  astNodesWithoutChainExpression,
  exprAsAstNodes,
  exprAstParent,
  expressionStatementIsArrowFunctionBody,
} from "../../ast-nodes.ts";
import { Marker } from "../../attach/index.ts";
import { CommentList } from "../../comments.ts";
import { formatNode } from "../../format.ts";
import { needsParentheses as parenthesesExpressionNeedsParentheses } from "../../parentheses/expression.ts";
import { danglingCommentsWithMarker } from "../class.ts";
import { isMatchExpressionCase } from "../flow.ts";
import { FormatChildrenResultKind, formatChildren } from "./child-list.ts";
import { FormatJsxChild, writeJsxClosingElement, writeJsxFragmentTag } from "./index.ts";
import { FormatOpeningElement } from "./opening-element.ts";
import { asLeadingComments, asTrailingComments } from "../../trivia.ts";
import { WrapState } from "../../utils/jsx.ts";
import { FormatSuppressedNode } from "../../utils/suppressed.ts";
import { flavorIsOxfmt } from "../../../options.ts";
import { Prop } from "../../../../lint/ast/decl.ts";
import { type Expr, ExprKindTag, type Jsx, JsxChildKind } from "../../../../lint/ast/expr.ts";
import type { Span } from "../../../../lint/span.ts";

/** An element or a fragment. */
export class AnyJsxTagWithChildren implements Value {
  constructor(
    readonly expr: Expr,
    readonly jsx: Jsx,
  ) {}

  span(): Span {
    return this.expr.span();
  }

  parent(): AstNodes {
    return exprAstParent(this.expr);
  }

  /** The comments inside `<>`, which have no marker, or inside `</>`. */
  commentsInFragmentTag(marker: Marker, f: Pinned<IrFormatterFormatter>): CommentList {
    "use inline";
    if (f.isQuiet()) return CommentList.empty();
    return danglingCommentsWithMarker(exprAsAstNodes(this.expr), marker, f);
  }

  /** Prettier's `isNoWrapParent`. */
  getWrapState(parent: AstNodes): WrapState {
    switch (parent.kind) {
      case AstNodesKind.ArrayExpression:
      case AstNodesKind.JSXAttribute:
      case AstNodesKind.JSXElement:
      case AstNodesKind.JSXExpressionContainer:
      case AstNodesKind.JSXFragment:
      case AstNodesKind.ConditionalExpression:
      case AstNodesKind.CallExpression:
      case AstNodesKind.NewExpression:
      case AstNodesKind.Program:
        return WrapState.NoWrap;
      case AstNodesKind.ExpressionStatement: {
        const statement = parent.value;
        if (!expressionStatementIsArrowFunctionBody(statement)) return WrapState.NoWrap;
        break;
      }
      case AstNodesKind.ObjectProperty: {
        const case_ = parent.value;
        if (isMatchExpressionCase(case_)) return WrapState.NoWrap;
        break;
      }
    }
    return WrapState.WrapOnBreak;
  }

  /** Prettier's `maybeWrapJsxElementInParens`. */
  fmtInParentheses(element: FormatWith, f: Pinned<IrFormatterFormatter>): void {
    const parent = this.parent();
    if (this.getWrapState(parent) === WrapState.NoWrap) {
      element.fmt(f);
      return;
    }
    const needsParentheses = parenthesesExpressionNeedsParentheses(this.expr, f);
    group<[IfGroupBreaks<string> | null, BlockIndent<FormatWith>, IfGroupBreaks<string> | null]>([
      !needsParentheses ? ifGroupBreaks("(") : null,
      softBlockIndent(element),
      !needsParentheses ? ifGroupBreaks(")") : null,
    ])
      .withShouldExpand(shouldExpand(parent))
      .fmt(f);
  }

  fmtOpening(f: Pinned<IrFormatterFormatter>): void {
    if (this.jsx.isFragment()) {
      const comments = this.commentsInFragmentTag(Marker.None, f);
      writeJsxFragmentTag(this.jsx.openingSpan(), comments, false, f);
      return;
    }
    new FormatOpeningElement(this.expr, this.jsx).fmt(f);
  }

  fmtClosing(f: Pinned<IrFormatterFormatter>): void {
    const name = this.jsx.closeTag();
    const tag = this.jsx.closingSpan();
    if (name !== null) {
      writeJsxClosingElement(name, f);
      return;
    }
    if (name === null && tag !== null && this.jsx.isFragment()) {
      const comments = this.commentsInFragmentTag(Marker.ClosingFragment, f);
      writeJsxFragmentTag(tag, comments, true, f);
    }
  }

  layout(): ElementLayout {
    const children = pinned(this.jsx.childrenWithWhitespace());
    const jsxChild = children.next();
    const childrenJsxChild = children.next();
    if (jsxChild === null && !this.jsx.isFragment()) return { kind: ElementLayoutKind.NoChildren };
    if (jsxChild !== null && jsxChild.kind === JsxChildKind.Whitespace && childrenJsxChild === null && !this.jsx.isFragment()) {
      return { kind: ElementLayoutKind.NoChildren };
    }
    if (jsxChild !== null && jsxChild.kind === JsxChildKind.Expr && childrenJsxChild === null) {
      const child = jsxChild.value;
      if (child.jsxContainerSpan() !== null) {
        const kind = child.kind();
        if (kind.kind === ExprKindTag.Template || kind.kind === ExprKindTag.TaggedTemplate) {
          return { kind: ElementLayoutKind.Template, value: child };
        }
      }
    }
    return { kind: ElementLayoutKind.Default };
  }

  /** Prettier's `printJsxElementInternal`. */
  fmtTagsAndChildren(f: Pinned<IrFormatterFormatter>): void {
    const formatOpening = new FormatOpening(this);
    const formatClosing = new FormatClosing(this);
    const layout = this.layout();
    switch (layout.kind) {
      case ElementLayoutKind.NoChildren:
        write(f, formatOpening, formatClosing);
        return;
      case ElementLayoutKind.Template: {
        const expression = layout.value;
        write(f, formatOpening, new FormatJsxChild(expression), formatClosing);
        return;
      }
      case ElementLayoutKind.Default: {
        const formatOpening2 = pinned(memoized(formatOpening));
        const openingBreaks = formatOpening2.inspect(f).getWillBreak();
        const multipleAttributes = this.jsx.attrs().getLen(Prop) > 1;
        // Prettier's `isMdxBlock`
        const isMdxBlock = f.options().isMdxJsx && this.span().start === 0;
        const child = formatChildren(this.jsx, multipleAttributes || openingBreaks, isMdxBlock, f);
        switch (child.kind) {
          case FormatChildrenResultKind.ForceMultiline: {
            const children = child.value;
            if (isMdxBlock) {
              children.fmtContent(f);
              return;
            }
            const multiline = child.value;
            inGroup(f, f2 => write(f2, formatOpening2, multiline, formatClosing));
            return;
          }
          case FormatChildrenResultKind.BestFitting: {
            const children = child.expandedChildren;
            if (isMdxBlock) {
              children.fmtContent(f);
              return;
            }
            const { flatChildren, expandedChildren } = child;
            const formatClosing2 = pinned(memoized(formatClosing));
            const flat = captureVariant(f, () => inGroup(f, f2 => write(f2, formatOpening2, flatChildren, formatClosing2)));
            const expanded = captureVariant(f, () => inGroup(f, f2 => write(f2, formatOpening2, expandedChildren, formatClosing2)));
            writeBestFitting(f, [flat, expanded]);
            return;
          }
          case FormatChildrenResultKind.SingleChild: {
            const child2 = child.value;
            inGroup(f, f2 => write(f2, formatOpening2, child2, formatClosing));
            return;
          }
        }
        unreachable();
      }
    }
  }

  /** The source text of an element with a `prettier-ignore` comment, along with the element's comments. */
  fmtIgnored(f: Pinned<IrFormatterFormatter>): void {
    const skipTrailingComments = f.context.takeSkipTrailingComments();
    const comments = f.comments().ofNode(exprAsAstNodes(this.expr));
    write(
      f,
      asLeadingComments(comments.leading),
      new FormatSuppressedNode(this.span()),
      !skipTrailingComments ? asTrailingComments(comments.trailing) : null,
    );
  }

  /** Prettier's `printJsxElement`: the element's comments go inside the parentheses. */
  fmt(f: Pinned<IrFormatterFormatter>): void {
    const node = exprAsAstNodes(this.expr);
    if (!f.isQuiet() && f.comments().isIgnored(node)) {
      this.fmtInParentheses(
        formatWith(f2 => {
          this.fmtIgnored(f2);
        }),
        f,
      );
      return;
    }
    const formatWithComments = formatWith(f2 => {
      formatNode(node, f2, f3 => {
        this.fmtTagsAndChildren(f3);
      });
    });
    this.fmtInParentheses(formatWithComments, f);
  }
}

/**
 * ```jsx
 * a = (                      a =
 *   // prettier-ignore         // prettier-ignore
 *   <b   />                    <b   />;
 * );
 * ```
 *
 * oxfmt is on the left, Prettier on the right.
 */
export function ignoredJsxGetsNoParentheses(f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return !flavorIsOxfmt(f.options().flavor);
}

/**
 * `{items.map((item) => <a />)}`: the body of an arrow function that's an argument of a call, where the call is the
 * only thing in the braces.
 */
function shouldExpand(parent: AstNodes): boolean {
  if (parent.kind !== AstNodesKind.ExpressionStatement) return false;
  const statement = parent.value;
  if (!expressionStatementIsArrowFunctionBody(statement)) return false;
  // The `FunctionBody`, and then the arrow function.
  const arrow = astNodesParent(astNodesParent(parent));
  const call = astNodesParent(arrow);
  if (call.kind === AstNodesKind.CallExpression) {
    const callee = call.value.callee();
    return (
      (callee === null || !callee.span().equals(astNodesSpan(arrow))) &&
      astNodesWithoutChainExpression(astNodesParent(call)).kind === AstNodesKind.JSXExpressionContainer
    );
  }
  return false;
}

const enum ElementLayoutKind {
  /** `<a></a>` */
  NoChildren,
  /** ``<a>{`b`}</a>``: the template is printed right after the tag. */
  Template,
  Default,
}
type ElementLayout =
  | { readonly kind: ElementLayoutKind.NoChildren }
  | { readonly kind: ElementLayoutKind.Template; readonly value: Expr }
  | { readonly kind: ElementLayoutKind.Default };

class FormatOpening implements Value {
  constructor(readonly tag: AnyJsxTagWithChildren) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    this.tag.fmtOpening(f);
  }
}

class FormatClosing implements Value {
  constructor(readonly tag: AnyJsxTagWithChildren) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    this.tag.fmtClosing(f);
  }
}
