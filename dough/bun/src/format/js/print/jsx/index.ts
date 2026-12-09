"use on demand";
"use among threads";
import { isAsciiAlphanumeric } from "../../../../../rust/bytes.ts";
import { pinned } from "../../../../../rust/vec.ts";
import {
  type BlockIndent,
  type Line,
  type LineSuffixBoundary,
  buildersText,
  group,
  hardLineBreak,
  inIndent,
  indent as buildersIndent,
  lineSuffixBoundary,
  softBlockIndent,
  sourceText,
  space,
  textWithoutWhitespace,
} from "../../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../../ir/formatter.ts";
import { type AstNodes, AstNodesKind, astNodesParent, exprAsAstNodes, exprAsChainElement } from "../../ast-nodes.ts";
import type { CommentList } from "../../comments.ts";
import { exprArgument } from "../../fields.ts";
import { ExprOptionsKind, exprFmt, formatName, formatNode, identifier, writeExpression } from "../../format.ts";
import { AnyJsxTagWithChildren } from "./element.ts";
import { sourceTextTextFor } from "../../source-text.ts";
import {
  DanglingIndentMode,
  FormatDanglingCommentsKind,
  type FormatLeadingComments,
  asLeadingComments,
  formatDanglingCommentsFmt,
  formatLeadingCommentsFmt,
  formatTrailingCommentsFmt,
  leadingComments as triviaLeadingComments,
  trailingComments,
} from "../../trivia.ts";
import { FormatSuppressedNode } from "../../utils/suppressed.ts";
import { InTailwindContext, contextOfAttribute } from "../../utils/tailwindcss.ts";
import { commentsOfExpression, hasCommentsThatCount, isCastTarget } from "../../utils/typecast.ts";
import { flavorIsOxfmt } from "../../../options.ts";
import type { Prop } from "../../../../lint/ast/decl.ts";
import { type Expr, ExprKindTag, type Jsx } from "../../../../lint/ast/expr.ts";
import { Span } from "../../../../lint/span.ts";
import { PropKind } from "../../../../sema/hir.ts";

/** `<a>b</a>`, `<a />`, `<>b</>` */
export function writeJsxElement(e: Expr, jsx: Jsx, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  new AnyJsxTagWithChildren(e, jsx).fmt(f);
}

/** A tag name: `a`, `a.b`, `a-b`, `a:b`. */
export class FormatJsxName implements Value {
  constructor(readonly value: Expr) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const name = this.value;
    formatNode(exprAsAstNodes(name), f, f2 => {
      const kind = name.kind();
      if (kind.kind === ExprKindTag.Dot && !f2.context.hasStackLeft()) return;
      if (kind.kind === ExprKindTag.Dot) {
        const { obj, name: property } = kind;
        write(f2, new FormatJsxName(obj), ".", identifier(property));
        // The object isn't printed through `Expr`, so the stack check has to happen here.
        return;
      }
      writeJsxIdentifier(name.span(), f2);
    });
  }
}

/** `a`, `a-b`, `a:b`, with the names' comments. */
function writeJsxIdentifier(span: Span, f: Pinned<IrFormatterFormatter>): void {
  const text = sourceTextTextFor(f.sourceText(), span);
  let count = 0;
  for (const item of text) {
    if (!(isAsciiAlphanumeric(item) || item === 95 || item === 36 || item === 45 || item >= 128)) break;
    count++;
  }
  const namespaceLen = count >>> 0;
  if (namespaceLen === span.len()) {
    formatName(span, f, f2 => {
      textWithoutWhitespace(text).fmt(f2);
    });
    return;
  }
  const namespace = Span.new(span.start, (span.start + namespaceLen) >>> 0);
  const end = span.end;
  let count2 = 0;
  for (let i = text.length - 1; i >= 0; i--) {
    const b = text[i];
    if (!(isAsciiAlphanumeric(b) || b === 95 || b === 36 || b === 45 || b >= 128)) break;
    count2++;
  }
  const name = Span.new((end - (count2 >>> 0)) >>> 0, span.end);
  formatName(namespace, f, f2 => {
    sourceText(namespace).fmt(f2);
  });
  write(f, ":");
  formatName(name, f, f2 => {
    sourceText(name).fmt(f2);
  });
}

/** `</a>`. Prettier's `printJsxClosingElement`. */
export function writeJsxClosingElement(name: Expr, f: Pinned<IrFormatterFormatter>): void {
  if (f.isQuiet()) {
    write(f, "</", new FormatJsxName(name), ">");
    return;
  }
  const leadingComments = f.comments().ofNode(exprAsAstNodes(name)).leading;
  const name2 = new FormatJsxName(name);
  write(f, "</");
  const iterator = pinned(leadingComments.iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.isLine()) {
      found = true;
      break;
    }
  }
  if (found) write(f, buildersIndent<[Line, FormatJsxName]>([hardLineBreak(), name2]), hardLineBreak());
  else write(f, !leadingComments.isEmpty() ? space() : null, name2);
  write(f, ">");
}

/** Prettier leaves `< /* prettier-ignore * / >` as is. oxfmt prints `</* prettier-ignore * />`. */
function ignoreCommentAppliesToFragmentTag(f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return !flavorIsOxfmt(f.options().flavor);
}

/** `<>` or `</>` at `tag`, with the `comments` inside the tag. Prettier's `printJsxOpeningClosingFragment`. */
export function writeJsxFragmentTag(tag: Span, comments: CommentList, isClosing: boolean, f: Pinned<IrFormatterFormatter>): void {
  const open = isClosing ? "</" : "<";
  if (comments.isEmpty()) {
    write(f, open, ">");
    return;
  }
  if (ignoreCommentAppliesToFragmentTag(f)) {
    const iterator = pinned(comments.iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (f.comments().isSuppressionComment(next)) {
        found = true;
        break;
      }
    }
    if (found) {
      new FormatSuppressedNode(tag).fmt(f);
      return;
    }
  }
  const iterator = pinned(comments.iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.isLine()) {
      found = true;
      break;
    }
  }
  const formatComments = (f2: Pinned<IrFormatterFormatter>): void => {
    if (found) hardLineBreak().fmt(f2);
    else if (isClosing) space().fmt(f2);
    formatDanglingCommentsFmt(
      { isFormatDanglingComments: true, kind: FormatDanglingCommentsKind.Comments, comments, indent: DanglingIndentMode.None },
      f2,
    );
  };
  write(f, open);
  inIndent(f, formatComments);
  write(f, found ? hardLineBreak() : null, ">");
}

/** An element's child or an attribute's value: text, an element, `{e}`, `{...e}`. */
export class FormatJsxChild implements Value {
  constructor(readonly value: Expr) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const e = this.value;
    if (e.jsxContainerSpan() === null) {
      exprFmt(e, f);
      return;
    }
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Spread) {
      const argument = kind.value;
      formatNode({ kind: AstNodesKind.JSXSpreadChild, value: e }, f, (f2: Pinned<IrFormatterFormatter>): void => {
        writeJsxSpread(argument, f2);
      });
      return;
    }
    const node: AstNodes = { kind: AstNodesKind.JSXExpressionContainer, value: e };
    formatNode(node, f, f2 => {
      writeJsxExpressionContainer(e, astNodesParent(node), f2);
    });
  }

  span(): Span {
    "use inline";
    return this.value.jsxContainerSpan() ?? this.value.span();
  }
}

/** `{e}`. Prettier's `printJsxExpressionContainer`. */
function writeJsxExpressionContainer(expression: Expr, parent: AstNodes, f: Pinned<IrFormatterFormatter>): void {
  if (expression.kind().kind === ExprKindTag.Missing) {
    group<[string, FormatJsxEmptyExpression, LineSuffixBoundary, string]>([
      "{",
      new FormatJsxEmptyExpression(expression),
      lineSuffixBoundary(),
      "}",
    ]).fmt(f);
    return;
  }
  const isChild = parent.kind === AstNodesKind.JSXElement || parent.kind === AstNodesKind.JSXFragment;
  if (shouldInlineJsxExpression(expression, isChild, f)) {
    group<[string, Expr, LineSuffixBoundary, string]>(["{", expression, lineSuffixBoundary(), "}"]).fmt(f);
    return;
  }
  group<[string, BlockIndent<Expr>, LineSuffixBoundary, string]>(["{", softBlockIndent(expression), lineSuffixBoundary(), "}"]).fmt(f);
}

/** The content of the braces in `{/* comment * /}`. Prettier's `printJsxEmptyExpression`. */
class FormatJsxEmptyExpression implements Value {
  constructor(readonly value: Expr) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const comments = f.comments().ofNode({ kind: AstNodesKind.JSXEmptyExpression, value: this.value });
    // `{   /* prettier-ignore */   }`: in Prettier the comment also applies to the `JSXEmptyExpression` that owns
    // it, which is everything between the braces, so the whitespace stays.
    if (comments.isIgnored) {
      const braces = this.value.jsxContainerSpan();
      if (braces !== null) {
        new FormatSuppressedNode(Span.new((braces.start + 1) >>> 0, (braces.end - 1) >>> 0)).fmt(f);
        return;
      }
    }
    const comments2 = comments.dangling;
    const iterator = pinned(comments2.iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (next.isLine()) {
        found = true;
        break;
      }
    }
    const indent = found ? DanglingIndentMode.Block : DanglingIndentMode.None;
    formatDanglingCommentsFmt(
      { isFormatDanglingComments: true, kind: FormatDanglingCommentsKind.Comments, comments: comments2, indent },
      f,
    );
  }
}

/**
 * ```jsx
 * <a                 <a
 *   b={                b={{
 *     {                  // comment
 *       // comment     }}
 *     }              />
 *   }
 * />
 * ```
 *
 * Prettier is on the left, oxfmt on the right. See `hasCommentsThatCount`.
 */
function hasCommentsInBraces(expression: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return !f.isQuiet() && hasCommentsThatCount(expression, f);
}

/**
 * Prettier's `shouldInline` in `printJsxExpressionContainer`: the expression starts right after the `{` and ends right
 * before the `}`, even if it breaks. `isChild` means the braces are a child of an element.
 */
function shouldInlineJsxExpression(expression: Expr, isChild: boolean, f: Pinned<IrFormatterFormatter>): boolean {
  for (;;) {
    if (hasCommentsInBraces(expression, f) || isCastTarget(expression, f)) return false;
    const astNodes = exprAsAstNodes(expression);
    switch (astNodes.kind) {
      case AstNodesKind.ArrayExpression:
      case AstNodesKind.ObjectExpression:
      case AstNodesKind.ArrowFunctionExpression:
      case AstNodesKind.Function:
      case AstNodesKind.TemplateLiteral:
      case AstNodesKind.TaggedTemplateExpression:
        return true;
      case AstNodesKind.AwaitExpression: {
        const argument = exprArgument(astNodes.value);
        if (argument !== null) {
          if (exprAsAstNodes(argument).kind === AstNodesKind.JSXElement) return true;
        }
        if (argument !== null) {
          expression = argument;
          isChild = false;
        } else {
          return false;
        }
        break;
      }
      case AstNodesKind.ConditionalExpression:
      case AstNodesKind.LogicalExpression:
      case AstNodesKind.BinaryExpression:
      case AstNodesKind.PrivateInExpression:
        return isChild;
      default: {
        // Prettier's `stripChainElementWrappers`
        let callee = expression;
        for (;;) {
          const kind = callee.kind();
          if (kind.kind !== ExprKindTag.NonNull) break;
          callee = kind.value;
        }
        if (exprAsChainElement(callee).kind === AstNodesKind.CallExpression) return true;
        return false;
      }
    }
  }
}

/** `a="b"`, `a={b}`, `a`, `{...a}` */
export function writeJsxAttribute(attribute: Prop, f: Pinned<IrFormatterFormatter>): void {
  if (attribute.kind() === PropKind.Spread) {
    const argument = attribute.value();
    if (argument !== null) writeJsxSpread(argument, f);
    return;
  }
  const key = attribute.key();
  if (key !== null) {
    const span = key.span(f.file());
    writeJsxIdentifier(span, f);
  }
  const value = attribute.value();
  if (value !== null) {
    const key = attribute.key();
    const context = key !== null ? contextOfAttribute(sourceTextTextFor(f.sourceText(), key.span(f.file())), f) : null;
    write(f, "=", new InTailwindContext<FormatJsxAttributeValue>(context, new FormatJsxAttributeValue(value)));
  }
}

/**
 * Prettier prints `a=/* prettier-ignore * / 'b'` as `a=/* prettier-ignore * / "b"`: `printJsxAttribute` prints a string
 * itself, ignored or not. oxfmt copies it.
 */
function formatsIgnoredAttributeString(f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return !flavorIsOxfmt(f.options().flavor);
}

/** `"b"`, `{b}` or `<b />` after an attribute's `=`. */
class FormatJsxAttributeValue implements Value {
  constructor(readonly value: Expr) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const exprExpr = this.value;
    if (f.isQuiet() || exprExpr.jsxContainerSpan() !== null) {
      new FormatJsxChild(exprExpr).fmt(f);
      return;
    }
    const node = exprAsAstNodes(exprExpr);
    if (node.kind !== AstNodesKind.StringLiteral || !f.comments().isIgnored(node) || !formatsIgnoredAttributeString(f)) {
      new FormatJsxChild(exprExpr).fmt(f);
      return;
    }
    formatLeadingCommentsFmt(triviaLeadingComments(node), f);
    writeExpression(exprExpr, { kind: ExprOptionsKind.None }, f);
    formatTrailingCommentsFmt(trailingComments(node), f);
  }
}

/** `{...argument}`. Prettier's `printJsxSpreadAttributeOrChild`: the argument's comments are printed before the dots. */
function writeJsxSpread(argument: Expr, f: Pinned<IrFormatterFormatter>): void {
  if (!hasCommentsInBraces(argument, f)) {
    write(f, "{...", argument, "}");
    return;
  }
  const comments = commentsOfExpression(argument, f);
  // `{⏎// prettier-ignore⏎...a⏎// comment⏎.b}`: a leading comment can be inside the argument. An ignored argument is
  // copied along with it.
  let leadingComments: CommentList;
  if (comments.isIgnored) {
    const iterator = pinned(comments.leading.iter());
    let count = 0;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (!(next.span().start < argument.span().start)) break;
      count++;
    }
    leadingComments = comments.leading.slice(0, count);
  } else {
    leadingComments = comments.leading;
  }
  write(f, "{", softBlockIndent<[FormatLeadingComments, string, Expr]>([asLeadingComments(leadingComments), "...", argument]), "}");
}

/** `{...e}` as a child of an element. `e` is the `Spread`. */
export function writeJsxSpreadChild(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Spread) {
    const argument = kind.value;
    writeJsxSpread(argument, f);
  }
}

/** Text that's printed as a whole. Text among an element's children is printed word by word in `child_list.rs`. */
export function writeJsxText(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  buildersText(e.text()).fmt(f);
}
