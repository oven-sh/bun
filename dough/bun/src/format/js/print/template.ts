"use on demand";
"use among threads";
import { Buf, stripSuffix, trimAscii } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isText } from "../../../../rust/bytes.ts";
import { holdsFor, orderOf, unreachable } from "../../../../rust/core.ts";
import { orderOfOptions } from "../../../../rust/formatting.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { containsChar, immutableLastIndexOfChar, indexOfAny, split } from "../../../bun-core/string/immutable.ts";
import { pushCrlfAsLf } from "../../../bun-core/string/immutable/whitespace.ts";
import { writeTemplate as cssEmbedWriteTemplate } from "../../css/embed.ts";
import { withNodeMarksAt } from "../../cursor.ts";
import { mayHaveLanguageComment, writeTemplate as graphqlEmbedWriteTemplate } from "../../graphql/embed.ts";
import { writeTemplate as htmlInJsWriteTemplate } from "../../html/in-js.ts";
import {
  type FormatWith,
  type Writes,
  buildersText,
  formatWith,
  hardLineBreak,
  inAlign,
  inDedentToRoot,
  inGroup,
  inIndent,
  indent,
  lineSuffixBoundary,
  softBlockIndent,
  softLineBreak,
  space,
  written,
} from "../../ir/builders.ts";
import { TagKind } from "../../ir/element.ts";
import { type FormatElement, FormatElementKind, type IrFormatterFormatter, formatElementWillBreak, write } from "../../ir/formatter.ts";
import { stringWidthAs } from "../../ir/width.ts";
import { AstNodesKind, exprAsAstNodes, exprAstParent, typeNodeAsAstNodes } from "../ast-nodes.ts";
import { typeArguments } from "./type-parameters.ts";
import { sourceTextContainsNewline, sourceTextTextFor } from "../source-text.ts";
import { isTestEachPattern } from "../utils/call-expression.ts";
import { InTailwindContext, type TailwindContext, contextOfFunction, hasWhiteSpace, sortedTemplateText } from "../utils/tailwindcss.ts";
import { hasComments } from "../utils/typecast.ts";
import { writeTemplate as markdownEmbedWriteTemplate } from "../../markdown/embed.ts";
import { type Flavor, type IndentWidth, flavorIsOxfmt } from "../../options.ts";
import type { Tailwind } from "../../tailwind.ts";
import { type Call, Expr, ExprKindTag, type Template } from "../../../lint/ast/expr.ts";
import { TypeNode, type TypeTemplate } from "../../../lint/ast/ty.ts";
import { NodeKind } from "../../../lint/ast/walk.ts";
import { Span } from "../../../lint/span.ts";

/** True if Prettier's `embed` could apply to the template `e`. For most templates it can't. */
function mayHaveEmbeddedLanguage(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const parent = exprAstParent(e);
  switch (parent.kind) {
    case AstNodesKind.TaggedTemplateExpression:
    case AstNodesKind.JSXExpressionContainer:
    case AstNodesKind.ObjectProperty:
    case AstNodesKind.ArrayExpression:
      return true;
    case AstNodesKind.CallExpression: {
      const call = parent.value;
      const callee = call.callee();
      if (callee !== null && isText(callee.text(), "graphql")) return true;
      break;
    }
  }
  return mayHaveLanguageComment(e, f);
}

/** Prettier's `isJestEachTemplateLiteral`, plus `printJestEachTemplateLiteral`'s check that the table has a header. */
function isJestEachTemplateLiteral(e: Expr, template: Template): boolean {
  const parent = e.parent();
  let holds: boolean = false;
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === ExprKindTag.TaggedTemplate && kind.value.template()?.eq2(e) === true && isTestEachPattern(kind.value.callee())) {
      holds = true;
    }
  }
  return holds && trimAscii(template.raw(0)).length !== 0;
}

/** `` `a${b}c` `` */
export function writeTemplateLiteral(e: Expr, template: Template, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  if (isJestEachTemplateLiteral(e, template)) {
    EachTemplateTable.fromTemplate(template, f).fmt(f);
    return;
  }
  const context = f.context.tailwindContext();
  const content = formatWith(f2 => {
    if (
      !mayHaveEmbeddedLanguage(e, f2) ||
      (!cssEmbedWriteTemplate(e, template, f2) &&
        !graphqlEmbedWriteTemplate(e, template, f2) &&
        !htmlInJsWriteTemplate(e, template, f2) &&
        !markdownEmbedWriteTemplate(e, template, f2))
    ) {
      templateLikeFmt({ kind: TemplateLikeKind.TemplateLiteral, value: template }, f2);
      return;
    }
  });
  new InTailwindContext<FormatWith>(context !== null ? context.inTemplate(e, f) : null, content).fmt(f);
}

/** `${e}` at `i` in a template that's printed as its embedded language. Prettier's `printEmbeddedTemplateExpressions`. */
export function writeEmbeddedTemplateExpression(template: Template, i: usize, f: Pinned<IrFormatterFormatter>): void {
  const template2: TemplateLike = { kind: TemplateLikeKind.TemplateLiteral, value: template };
  const expression = templateLikeExpression(template2, i);
  if (expression !== null) {
    const expression2 = new FormatTemplateExpression(expression, templateLikeInterpolationSpan(template2, i), {
      kind: LinePositionKind.Unknown,
    });
    expression2.fmt(f);
  }
}

/** `` tag`a${b}c` ``. Prettier's `printTaggedTemplateExpression`. */
export function writeTaggedTemplateExpression(e: Expr, call: Call, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  write(f, call.callee(), typeArguments(call.typeArgs(), { kind: NodeKind.Expr, value: e }));
  const quasi = call.template();
  if (quasi === null) return;
  if (!f.isQuiet()) {
    const comment = f.comments().ofNode(exprAsAstNodes(quasi)).leading.first();
    if (comment !== null) {
      const angleBracketsSpan = call.typeArgs().angleBracketsSpan();
      const tagEnd = angleBracketsSpan !== null ? angleBracketsSpan.end : call.callee().span().end;
      if (sourceTextContainsNewline(f.sourceText(), Span.before(tagEnd, comment.span()))) softLineBreak().fmt(f);
      else space().fmt(f);
    }
  }
  const context = contextOfFunction(call.callee(), f);
  write(f, lineSuffixBoundary(), new InTailwindContext<Expr>(context, quasi));
}

/** `` `a${B}c` `` in a type */
export function writeTsTemplateLiteralType(ty: TypeNode, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  const template = ty.asTemplate();
  if (template !== null) templateLikeFmt({ kind: TemplateLikeKind.TSTemplateLiteralType, value: template }, f);
}

const enum TemplateElementLayout {
  /** On one line, however long it is. */
  SingleLine,
  /** Breaks where it has to. */
  Fit,
}

/** How many columns the line of a `${` is indented by. */
type TemplateElementIndention = u32;

function templateElementIndentionLevel(self: TemplateElementIndention, indentWidth: IndentWidth): u32 {
  "use inline";
  return Math.trunc(self / Math.max(indentWidth, 1));
}

function templateElementIndentionAlign(self: TemplateElementIndention, indentWidth: IndentWidth): u32 {
  return self % Math.max(indentWidth, 1);
}

/** The indentation of `text`'s last line, or `previousIndention` if `text` is all on one line. */
function templateElementIndentionAfterLastNewLine(
  text: Bytes,
  tabWidth: u32,
  previousIndention: TemplateElementIndention,
): TemplateElementIndention {
  const lastIndex = immutableLastIndexOfChar(text, 10);
  const indexOfChar = immutableLastIndexOfChar(text, 13);
  const newLine = orderOfOptions(indexOfChar, lastIndex, (x, y) => orderOf(x, y)) < 0 ? lastIndex : indexOfChar;
  if (newLine === null) return previousIndention;
  let size: u32 = 0;
  const from = newLine + 1;
  for (const byte of from <= text.length ? cut(text, from) : NOTHING) {
    if (byte === 9) size = (((size + tabWidth) >>> 0) - (size % Math.max(tabWidth, 1))) >>> 0;
    else if (byte === ch(" ")) size = (size + 1) >>> 0;
    else break;
  }
  return size;
}

const enum TemplateLikeKind {
  TemplateLiteral,
  TSTemplateLiteralType,
}
type TemplateLike =
  | { readonly kind: TemplateLikeKind.TemplateLiteral; readonly value: Template }
  | { readonly kind: TemplateLikeKind.TSTemplateLiteralType; readonly value: TypeTemplate };

function templateLikeQuasiCount(self: TemplateLike): usize {
  "use inline";
  if (self.kind === TemplateLikeKind.TemplateLiteral) return self.value.quasiCount();
  return self.value.quasiCount();
}

function templateLikeRaw(self: TemplateLike, i: usize): Bytes {
  "use inline";
  if (self.kind === TemplateLikeKind.TemplateLiteral) return self.value.raw(i);
  return self.value.raw(i);
}

/** The span of the text at `i`, without its delimiters: the range of ESTree's `TemplateElement`. */
function templateLikeContentSpan(self: TemplateLike, i: usize): Span {
  const span = self.kind === TemplateLikeKind.TemplateLiteral ? self.value.quasiSpan(i) : self.value.quasiSpan(i);
  return span.shrink(1, i + 1 === templateLikeQuasiCount(self) ? 1 : 2);
}

function templateLikeExpression(self: TemplateLike, i: usize): TemplateExpression | null {
  if (self.kind === TemplateLikeKind.TemplateLiteral) {
    const exprs = self.value.getExprs().get(i, Expr);
    return exprs !== null ? { kind: TemplateExpressionKind.Expression, value: exprs } : null;
  }
  const types = self.value.getTypes().get(i, TypeNode);
  return types !== null ? { kind: TemplateExpressionKind.TSType, value: types } : null;
}

/** The span between the `${` and the `}` of the substitution at `i`. */
function templateLikeInterpolationSpan(self: TemplateLike, i: usize): Span {
  if (self.kind === TemplateLikeKind.TemplateLiteral) {
    const t = self.value;
    return t.quasiSpan(i).between(t.quasiSpan(i + 1));
  }
  const t = self.value;
  return t.quasiSpan(i).between(t.quasiSpan(i + 1));
}

function templateLikeFmt(self: TemplateLike, f: Pinned<IrFormatterFormatter>): void {
  write(f, lineSuffixBoundary(), "`");
  const context: TailwindContext | null = f.context.tailwindContext();
  // The line breaks between classes are removed, so they can't tell where a `${` ends up.
  const collapsesLineBreaks = context !== null && context.collapsesLineBreaks();
  const tabWidth = f.options().indentWidth;
  let indention: TemplateElementIndention = 0;
  const end = templateLikeQuasiCount(self);
  const all = pinned(new Vec<FormatTemplateExpression>());
  for (let item = 0; item < end; item++) {
    const f2 = (i: usize): FormatTemplateExpression | null => {
      const quasiText: Bytes = templateLikeRaw(self, i);
      indention = templateElementIndentionAfterLastNewLine(quasiText, tabWidth, indention);
      const indention2 = indention;
      const templateExpression: TemplateExpression | null = templateLikeExpression(self, i);
      if (templateExpression === null) return null;
      const interpolation = templateLikeInterpolationSpan(self, i);
      const x =
        indention2 === 0 && quasiText.length > 0 && (quasiText[quasiText.length - 1] === 10 || quasiText[quasiText.length - 1] === 13);
      return new FormatTemplateExpression(
        templateExpression,
        interpolation,
        x ? { kind: LinePositionKind.StartOfLine } : { kind: LinePositionKind.After, value: indention2 },
      );
    };
    const formatTemplateExpression: FormatTemplateExpression | null = f2(item);
    if (formatTemplateExpression === null) break;
    all.push(formatTemplateExpression);
  }
  let left: Lasting<FormatTemplateExpression[]> = all.all();
  const count = templateLikeQuasiCount(self);
  for (let i = 0; i < count; i++) {
    const source: Bytes = templateLikeRaw(self, i);
    let sorted: Pinned<Buf> | null;
    if (context !== null && hasWhiteSpace(source)) {
      const f2 = (context: TailwindContext): Pinned<Buf> | null => {
        const tailwind: Pinned<Tailwind> | null = f.options().tailwind;
        if (tailwind === null) return null;
        const firstAndLast = i === 0;
        const firstAndLast2 = i + 1 === count;
        return sortedTemplateText(source, [firstAndLast, firstAndLast2], context, tailwind);
      };
      sorted = f2(context);
    } else {
      sorted = null;
    }
    const raw: Bytes = sorted !== null ? sorted.bytes() : source;
    withNodeMarksAt(
      (): Span => templateLikeContentSpan(self, i),
      f,
      (f2: Pinned<IrFormatterFormatter>): void => {
        if (containsChar(raw, 13)) {
          f2.writeBuiltText((out: Pinned<Buf>): void => {
            pushCrlfAsLf(out, raw);
          });
          return;
        }
        buildersText(raw).fmt(f2);
      },
    );
    const inner: TailwindContext | null =
      context !== null && i + 1 < count ? context.inTemplateExpression(source, templateLikeRaw(self, i + 1)) : null;
    let found: FormatTemplateExpression | null = null;
    for (;;) {
      const left2: Lasting<FormatTemplateExpression[]> = left;
      if (!(left2.length > 0)) break;
      left = subarray(left2, 1);
      const it = left2[0];
      found = collapsesLineBreaks
        ? new FormatTemplateExpression(it.expression, it.interpolation, { kind: LinePositionKind.After, value: 0 })
        : it;
      break;
    }
    new InTailwindContext<FormatTemplateExpression | null>(inner, found).fmt(f);
  }
  write(f, "`");
}

const enum TemplateExpressionKind {
  Expression,
  TSType,
}
type TemplateExpression =
  | { readonly kind: TemplateExpressionKind.Expression; readonly value: Expr }
  | { readonly kind: TemplateExpressionKind.TSType; readonly value: TypeNode };

/** `${e}` */
class FormatTemplateExpression implements Value {
  constructor(
    readonly expression: TemplateExpression,
    /** The span between the `${` and the `}`. */
    readonly interpolation: Span,
    readonly linePosition: LinePosition,
  ) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const expression = this.expression;
    let hasComment: boolean;
    let internedExpression: FormatElement | null;
    if (expression.kind === TemplateExpressionKind.Expression) {
      const e = expression.value;
      hasComment = !f.isQuiet() && hasComments(e, f);
      internedExpression = f.intern(e);
    } else {
      const t = expression.value;
      hasComment = typeHasComment(t, f);
      internedExpression = f.intern(t);
    }
    const hasComment22 = hasComment;
    const internedExpression2 = internedExpression;
    if (internedExpression2 === null) {
      write(f, "${}");
      return;
    }
    const interpolation = sourceTextTextFor(f.sourceText(), this.interpolation);
    const hasLineBreak = indexOfAny(interpolation, letters("\r\n")) !== null;
    const layout =
      hasLineBreak || formatElementWillBreak(internedExpression2, f) ? TemplateElementLayout.Fit : TemplateElementLayout.SingleLine;
    const content = written(internedExpression2);
    const formatInner = (f2: Pinned<IrFormatterFormatter>): void => {
      switch (layout as TemplateElementLayout) {
        case TemplateElementLayout.SingleLine:
          if (f2.options().htmlTemplateDepth > 0) {
            // One string, as in Prettier. A placeholder inside it later becomes a document, and that document isn't
            // nested in any of these elements.
            const printed = pinned(
              f2.printToText(
                formatWith(f3 => {
                  f3.writeWithoutSoftLines(f3.capture(content));
                }),
              ),
            );
            f2.writeText(printed.bytes(), null);
            return;
          }
          f2.writeWithoutSoftLines(f2.capture(content));
          return;
        default: {
          let indent = hasComment22;
          if (!indent) {
            const expression = this.expression;
            done: {
              if (expression.kind === TemplateExpressionKind.Expression) {
                const e = expression.value;
                // Prettier's `stripChainElementWrappers`
                let stripped = e;
                for (;;) {
                  const kind = stripped.kind();
                  if (kind.kind !== ExprKindTag.NonNull) break;
                  stripped = kind.value;
                }
                const kind = stripped.kind();
                let holds: boolean = kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index;
                if (!holds) {
                  switch (exprAsAstNodes(e).kind) {
                    case AstNodesKind.ConditionalExpression:
                    case AstNodesKind.SequenceExpression:
                    case AstNodesKind.TSAsExpression:
                    case AstNodesKind.TSSatisfiesExpression:
                    case AstNodesKind.BinaryExpression:
                    case AstNodesKind.LogicalExpression:
                    case AstNodesKind.PrivateInExpression:
                    case AstNodesKind.IdentifierReference:
                      holds = true;
                      break;
                    default:
                      holds = false;
                  }
                }
                if (holds) {
                  indent = true;
                  break done;
                }
              }
              indent = false;
            }
          }
          if (indent) {
            softBlockIndent(content).fmt(f2);
            return;
          }
          content.fmt(f2);
          return;
        }
      }
    };
    const formatIndented = (f2: Pinned<IrFormatterFormatter>): void => {
      const linePosition = this.linePosition;
      switch (linePosition.kind) {
        case LinePositionKind.Unknown:
          formatInner(f2);
          return;
        case LinePositionKind.StartOfLine:
          inDedentToRoot(f2, formatInner);
          return;
        case LinePositionKind.After: {
          const indention = linePosition.value;
          writeWithIndention(formatInner, indention, f2.options().indentWidth, f2);
          return;
        }
      }
      unreachable();
    };
    inGroup(f, () => {
      write(f, "${");
      formatIndented(f);
      write(f, lineSuffixBoundary(), "}");
    });
  }
}

/** Where a `${` is on its line. */
const enum LinePositionKind {
  /** How the text before it will be printed isn't known. */
  Unknown,
  /** It's the first thing on its line. */
  StartOfLine,
  /** On a line with this indentation. */
  After,
}
type LinePosition =
  | { readonly kind: LinePositionKind.Unknown }
  | { readonly kind: LinePositionKind.StartOfLine }
  | { readonly kind: LinePositionKind.After; readonly value: TemplateElementIndention };

/** Prettier's `hasComment(node)`. oxfmt only looks at comments on expressions. */
function typeHasComment(ty: TypeNode, f: Pinned<IrFormatterFormatter>): boolean {
  return !f.isQuiet() && !flavorIsOxfmt(f.options().flavor) && f.comments().hasComments(typeNodeAsAstNodes(ty));
}

/** Prints `content` indented like the template line it starts on, regardless of the template's own indentation. */
function writeWithIndention(
  content: Writes,
  indention: TemplateElementIndention,
  indentWidth: IndentWidth,
  f: Pinned<IrFormatterFormatter>,
): void {
  const level = templateElementIndentionLevel(indention, indentWidth);
  const spaces = templateElementIndentionAlign(indention, indentWidth);
  if (level === 0 && spaces === 0) {
    content(f);
    return;
  }
  const formatIndented = (f2: Pinned<IrFormatterFormatter>): void => {
    for (let i = 0; i < level; i++) f2.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartIndent } });
    content(f2);
    for (let i = 0; i < level; i++) f2.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndIndent } });
  };
  const formatAligned = (f2: Pinned<IrFormatterFormatter>): void => {
    if (spaces === 0) {
      formatIndented(f2);
      return;
    }
    inAlign(f2, formatIndented, spaces);
  };
  inDedentToRoot(f, formatAligned);
}

/** A cell or the end of a row in the table of `` describe.each`..` ``. */
const enum EachTemplateElementKind {
  Column,
  LineBreak,
}
type EachTemplateElement =
  | { readonly kind: EachTemplateElementKind.Column; readonly value: EachTemplateColumn }
  | { readonly kind: EachTemplateElementKind.LineBreak };

class EachTemplateColumn implements Value {
  constructor(
    readonly text: Pinned<Buf>,
    readonly width: usize,
    /** Spans more than one line. */
    readonly willBreak: boolean,
  ) {}

  static new(text: Pinned<Buf>, willBreak: boolean, flavor: Flavor): EachTemplateColumn {
    const width = stringWidthAs(text.bytes(), flavor);
    return new EachTemplateColumn(text, width, willBreak);
  }
}

/**
 * Prettier's `printJestEachTemplateLiteral`: the columns are aligned.
 *
 * ```js
 * describe.each`
 *   a    | b    | expected
 *   ${1} | ${1} | ${2}
 *   ${11} | ${1} | ${12}
 * `
 * ```
 */
class EachTemplateTable implements Value {
  constructor(
    /** For each row, true if it has a cell that spans more than one line. Such a row isn't aligned. */
    readonly rows: Inline<Pinned<Vec<boolean>>>,
    readonly columnsWidth: Inline<Pinned<Vec<usize>>>,
    readonly elements: Inline<Pinned<Vec<EachTemplateElement>>>,
    readonly currentRowWidths: Inline<Pinned<Vec<usize>>>,
    public currentRowHasLineBreakColumn: boolean,
  ) {}

  moved(): EachTemplateTable {
    return new EachTemplateTable(
      this.rows.moved(),
      this.columnsWidth.moved(),
      this.elements.moved(),
      this.currentRowWidths.moved(),
      this.currentRowHasLineBreakColumn,
    );
  }

  static default(): EachTemplateTable {
    "use inline";
    return new EachTemplateTable(
      /* rows */ new Vec<boolean>(),
      /* columnsWidth */ new Vec<usize>(),
      /* elements */ new Vec<EachTemplateElement>(),
      /* currentRowWidths */ new Vec<usize>(),
      /* currentRowHasLineBreakColumn */ false,
    );
  }

  entry(this: Pinned<EachTemplateTable>, element: EachTemplateElement): void {
    "use inline";
    if (element.kind === EachTemplateElementKind.Column) {
      const column = element.value;
      this.currentRowHasLineBreakColumn ||= column.willBreak;
      if (!this.currentRowHasLineBreakColumn) this.currentRowWidths.push(column.width);
    } else {
      this.nextRow();
    }
    this.elements.push(element);
  }

  nextRow(this: Pinned<EachTemplateTable>): void {
    if (!this.currentRowHasLineBreakColumn) {
      const all = this.currentRowWidths.all();
      for (let index = 0; index < all.length; index++) {
        const width = all[index];
        if (index < this.columnsWidth.length) this.columnsWidth.room[index] = Math.max(this.columnsWidth.room[index], width);
        else this.columnsWidth.push(width);
      }
    }
    this.rows.push(this.currentRowHasLineBreakColumn);
    this.currentRowWidths.length = 0;
    this.currentRowHasLineBreakColumn = false;
  }

  static fromTemplate(template: Template, f: Pinned<IrFormatterFormatter>): EachTemplateTable {
    const table = pinned(EachTemplateTable.default());
    const header = template.raw(0);
    const header2 = stripSuffix(header, "|") ?? header;
    const iterator = split(header2, letters("|"));
    for (let column = iterator.iteratorNext(); column !== null; column = iterator.iteratorNext()) {
      table.entry({
        kind: EachTemplateElementKind.Column,
        value: EachTemplateColumn.new(Buf.of(trimAscii(column)), false, f.options().flavor),
      });
    }
    table.entry({ kind: EachTemplateElementKind.LineBreak });
    const self: TemplateLike = { kind: TemplateLikeKind.TemplateLiteral, value: template };
    const tabWidth = f.options().indentWidth;
    let indention: TemplateElementIndention = 0;
    const end = templateLikeQuasiCount(self);
    let count = 0;
    for (let index = 0; index < end; index++) {
      const f2 = (i: usize): FormatTemplateExpression | null => {
        const quasiText = templateLikeRaw(self, i);
        indention = templateElementIndentionAfterLastNewLine(quasiText, tabWidth, indention);
        const indention2 = Math.max(indention, tabWidth);
        const templateExpression = templateLikeExpression(self, i);
        if (templateExpression === null) return null;
        const interpolation = templateLikeInterpolationSpan(self, i);
        const x =
          indention2 === 0 && quasiText.length > 0 && (quasiText[quasiText.length - 1] === 10 || quasiText[quasiText.length - 1] === 13);
        return new FormatTemplateExpression(
          templateExpression,
          interpolation,
          x ? { kind: LinePositionKind.StartOfLine } : { kind: LinePositionKind.After, value: indention2 },
        );
      };
      const formatExpression = f2(index);
      if (formatExpression === null) break;
      const i = count++;
      const text = pinned(
        f.printToText(
          formatWith(f3 => {
            f3.writeWithoutSoftLines(f3.capture(formatExpression));
          }),
        ),
      );
      const willBreak = containsChar(text.bytes(), 10);
      table.entry({ kind: EachTemplateElementKind.Column, value: EachTemplateColumn.new(text, willBreak, f.options().flavor) });
      if (i + 1 < template.quasiCount() && indexOfAny(template.raw(i + 1), letters("\r\n")) !== null) {
        table.entry({ kind: EachTemplateElementKind.LineBreak });
      }
    }
    table.nextRow();
    return table.moved();
  }

  fmt(this: Pinned<EachTemplateTable>, f: Pinned<IrFormatterFormatter>): void {
    const tableContent = (f2: Pinned<IrFormatterFormatter>): void => {
      let currentColumn: usize = 0;
      let currentRow: usize = 0;
      let iter = this.elements.all();
      hardLineBreak().fmt(f2);
      for (;;) {
        const left = iter;
        if (left.length > 0) iter = subarray(left, 1);
        if (left.length === 0) break;
        const element = left[0];
        const isLast = iter.length === 0;
        let holds = isLast;
        if (!holds) {
          const eachTemplateElement = iter.length > 0 ? iter[0] : null;
          holds = eachTemplateElement !== null && eachTemplateElement.kind === EachTemplateElementKind.LineBreak;
        }
        const isLastInRow = holds;
        if (element.kind === EachTemplateElementKind.Column) {
          const column = element.value;
          const isAligned = !isLastInRow && holdsFor(currentRow, at => at < this.rows.length && this.rows.room[at] === false);
          const at = currentColumn;
          const columnWidth = at < this.columnsWidth.length ? this.columnsWidth.room[at] : 0;
          f2.writeBuiltText(out => {
            if (currentColumn !== 0 && (!isLastInRow || column.text.length !== 0)) out.push(ch(" "));
            out.add(column.text.bytes());
            if (isAligned) {
              const count = Math.max(columnWidth - column.width, 0);
              for (let i = 0; i < count; i++) out.push(ch(" "));
            }
            if (!isLastInRow) {
              out.push(ch(" "));
              return;
            }
          });
          if (!isLastInRow) write(f2, "|");
          currentColumn++;
        } else {
          currentColumn = 0;
          currentRow++;
          if (!isLast) hardLineBreak().fmt(f2);
        }
      }
    };
    write(f, lineSuffixBoundary(), "`");
    inIndent(f, tableContent);
    write(f, hardLineBreak(), "`");
  }
}
