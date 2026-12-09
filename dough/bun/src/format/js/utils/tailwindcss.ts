"use on demand";
"use among threads";
import { Buf, trimAscii } from "../../../../rust/buf.ts";
import { type Bytes, cut, isAsciiBlank, isText } from "../../../../rust/bytes.ts";
import { lastPositionFrom, positionFrom } from "../../../../rust/lists.ts";
import { Vec, pinned, reversePart } from "../../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import { contains, containsChar } from "../../../bun-core/string/immutable.ts";
import { type FormatFmt, type IrFormatterFormatter, formatFmt } from "../../ir/formatter.ts";
import { type AstNodes, AstNodesKind, astNodesAncestors, exprAstParent } from "../ast-nodes.ts";
import { sourceTextTextFor } from "../source-text.ts";
import { FormatLiteralStringToken, StringLiteralParentKind } from "./string.ts";
import { HtmlRoot } from "../../options.ts";
import { Ends, type Names, Oxc, type Tailwind } from "../../tailwind.ts";
import { Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import type { Span } from "../../../lint/span.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { BinOp } from "../../../sema/hir.ts";

/** The code being printed is in an attribute value, or among a function's arguments, that takes classes. */
export class TailwindContext implements Value {
  constructor(
    readonly preservesWhitespace: boolean,
    /** It's between a template's `${` and `}`. */
    readonly isInTemplateExpression: boolean,
    /** The text before that `${` ends with whitespace. */
    readonly hasWhitespaceBefore: boolean,
    /** The text after that `}` starts with whitespace. */
    readonly hasWhitespaceAfter: boolean,
    /** Which ends of the current template can lose their whitespace, given the `+`s around it. */
    readonly outerCollapse: Collapse,
    /** It's in a call of another function. Strings there aren't sorted. */
    readonly isDisabled: boolean,
    /** See `Tailwind.followsPlugin`. */
    readonly followsPlugin: boolean,
    /** The current template's texts are sorted. oxfmt sorts every template that's in a context. */
    readonly sortsTemplate: boolean,
  ) {}

  withIsDisabled(value: boolean): TailwindContext {
    "use inline";
    return new TailwindContext(
      this.preservesWhitespace,
      this.isInTemplateExpression,
      this.hasWhitespaceBefore,
      this.hasWhitespaceAfter,
      this.outerCollapse,
      /* isDisabled */ value,
      this.followsPlugin,
      this.sortsTemplate,
    );
  }

  /** For an attribute's value or a function's arguments. */
  static new(tailwind: Pinned<Tailwind>): TailwindContext {
    return new TailwindContext(
      tailwind.preservesWhitespace,
      /* isInTemplateExpression */ false,
      /* hasWhitespaceBefore */ true,
      /* hasWhitespaceAfter */ true,
      /* outerCollapse */ COLLAPSE_ALL,
      /* isDisabled */ false,
      /* followsPlugin */ false,
      /* sortsTemplate */ true,
    );
  }

  /** For a whole file where the plugin's rules apply. */
  static forPlugin(tailwind: Pinned<Tailwind>): TailwindContext {
    const base = TailwindContext.new(tailwind);
    return new TailwindContext(
      base.preservesWhitespace,
      base.isInTemplateExpression,
      base.hasWhitespaceBefore,
      base.hasWhitespaceAfter,
      base.outerCollapse,
      base.isDisabled,
      /* followsPlugin */ true,
      /* sortsTemplate */ false,
    );
  }

  /** For a template with classes that isn't in a template or a concatenation. */
  static forLoneTemplate(tailwind: Pinned<Tailwind>): TailwindContext {
    const base = TailwindContext.new(tailwind);
    return new TailwindContext(
      base.preservesWhitespace,
      base.isInTemplateExpression,
      base.hasWhitespaceBefore,
      base.hasWhitespaceAfter,
      base.outerCollapse,
      base.isDisabled,
      tailwind.followsPlugin,
      base.sortsTemplate,
    );
  }

  /** For the template `e`. */
  inTemplate(e: Expr, f: Pinned<IrFormatterFormatter>): TailwindContext {
    if (this.followsPlugin) return this.inTemplateAt(e.span(), exprAstParent(e), f);
    return new TailwindContext(
      this.preservesWhitespace,
      this.isInTemplateExpression,
      this.hasWhitespaceBefore,
      this.hasWhitespaceAfter,
      /* outerCollapse */ collapseInConcatenation(e.span(), exprAstParent(e)),
      this.isDisabled,
      this.followsPlugin,
      this.sortsTemplate,
    );
  }

  /** For the template at `span` in `parent`, under the plugin's rules. */
  inTemplateAt(span: Span, parent: AstNodes, f: Pinned<IrFormatterFormatter>): TailwindContext {
    const pluginCollapse = collapseByPlugin(span, parent, f);
    return new TailwindContext(
      this.preservesWhitespace,
      this.isInTemplateExpression,
      this.hasWhitespaceBefore,
      this.hasWhitespaceAfter,
      /* outerCollapse */ pluginCollapse ?? COLLAPSE_ALL,
      this.isDisabled,
      this.followsPlugin,
      /* sortsTemplate */ pluginCollapse !== null,
    );
  }

  /** For the content of a `${}` that has the text `before` in front of it and the text `following` after it. */
  inTemplateExpression(before: Bytes, following: Bytes): TailwindContext {
    return new TailwindContext(
      this.preservesWhitespace,
      /* isInTemplateExpression */ true,
      endsWithWhiteSpace(before),
      /* hasWhitespaceAfter */ startsWithWhiteSpace(following),
      /* outerCollapse */ COLLAPSE_ALL,
      /* isDisabled */ false,
      this.followsPlugin,
      /* sortsTemplate */ !this.followsPlugin,
    );
  }

  /** True if the line breaks in the current template are removed. */
  collapsesLineBreaks(): boolean {
    return this.sortsTemplate && !this.preservesWhitespace;
  }

  /** Which ends of the code being printed can lose their whitespace, given the template around it. */
  collapse(): Collapse {
    "use inline";
    return new Collapse(!this.isInTemplateExpression || this.hasWhitespaceBefore, !this.isInTemplateExpression || this.hasWhitespaceAfter);
  }
}

/** For the start and the end of a text, true if the whitespace there can be removed. Otherwise one space is kept. */
export class Collapse implements Value {
  constructor(
    readonly start: boolean,
    readonly end: boolean,
  ) {}

  /** Intersects with `start` and `end`. */
  and(start: boolean, end: boolean): Collapse {
    "use inline";
    return new Collapse(this.start && start, this.end && end);
  }
}

export const COLLAPSE_ALL: Collapse = new Collapse(true, true);

export function hasWhiteSpace(text: Bytes): boolean {
  return text.some(x => isAsciiBlank(x));
}

function startsWithWhiteSpace(text: Bytes): boolean {
  return text.length > 0 && isAsciiBlank(text[0]);
}

function endsWithWhiteSpace(text: Bytes): boolean {
  "use inline";
  return text.length > 0 && isAsciiBlank(text[text.length - 1]);
}

/** `content`, printed in a context if there is one. */
export class InTailwindContext<T extends FormatFmt> implements Value {
  constructor(
    readonly first: TailwindContext | null,
    readonly second: T,
  ) {}

  fmt(this: InTailwindContext<T>, f: Pinned<IrFormatterFormatter>): void {
    const context = this.first;
    if (context !== null) f.context.pushTailwindContext(context);
    formatFmt(this.second, f);
    if (this.first !== null) f.context.popTailwindContext();
  }
}

/** The context for `callee`'s arguments, or for the template it tags, if they're classes. */
export function contextOfFunction(callee: Expr, f: Pinned<IrFormatterFormatter>): TailwindContext | null {
  const tailwind = f.options().tailwind;
  const tailwind2 = tailwind !== null && !tailwind.followsPlugin && isClassFunction(callee, tailwind, f) ? tailwind : null;
  return tailwind2 !== null ? TailwindContext.new(tailwind2) : null;
}

/** The context for the value of the JSX attribute `name`, if it holds classes. */
export function contextOfAttribute(name: Bytes, f: Pinned<IrFormatterFormatter>): TailwindContext | null {
  const tailwind = f.options().tailwind;
  const tailwind2 = tailwind !== null && !tailwind.followsPlugin && isClassAttribute(name, tailwind) ? tailwind : null;
  return tailwind2 !== null ? TailwindContext.new(tailwind2) : null;
}

/** The context of the string literal `source`, if it should be sorted. A single class isn't. */
export function contextOfString(source: Bytes, f: Pinned<IrFormatterFormatter>): TailwindContext | null {
  const tailwindContext = f.context.tailwindContext();
  return tailwindContext !== null && !tailwindContext.isDisabled && hasWhiteSpace(source) ? tailwindContext : null;
}

/** True if the plugin has already joined the string `e` onto one line by the time Prettier sees it. */
export function losesLineBreaks(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const it = f.context.tailwindContext();
  return (
    it !== null &&
    it.followsPlugin &&
    !it.preservesWhitespace &&
    !contains(e.text(), letters("{{")) &&
    collapseByPlugin(e.span(), exprAstParent(e), f) !== null
  );
}

/** True if the value of the JSX attribute `name` holds classes. */
export function isClassAttribute(name: Bytes, tailwind: Pinned<Tailwind>): boolean {
  return isText(name, "class") || isText(name, "className") || (!containsChar(name, ch(":")) && has(tailwind.attributes, name, tailwind));
}

export function isNameOfClassFunction(name: Bytes, tailwind: Pinned<Tailwind>): boolean {
  return !tailwind.functions.isEmpty() && has(tailwind.functions, name, tailwind);
}

/** oxfmt's own rules don't support patterns. */
function has(names: Names, name: Bytes, tailwind: Pinned<Tailwind>): boolean {
  "use inline";
  return names.hasName(name) || (tailwind.followsPlugin && names.hasPatternFor(name));
}

/** True if `@prettier/plugin-oxc` parses the code being printed. */
function isParsedByOxc(tailwind: Pinned<Tailwind>, f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return tailwind.oxc !== Oxc.Absent && (!f.context.hasBabelTree || f.options().inHtml.root === HtmlRoot.None);
}

/** True if the plugin sees Babel's tree. */
function isBabel(tailwind: Pinned<Tailwind>, f: Pinned<IrFormatterFormatter>): boolean {
  return f.context.hasBabelTree && !isParsedByOxc(tailwind, f);
}

/**
 * True if the plugin sees `e`, which is in an optional chain, as a node kind other than a call or a member access. In
 * Babel that's every link from the `?.` on. In the other parsers it's the node wrapping the whole chain.
 */
function isOpaqueChainNodeToPlugin(e: Expr, tailwind: Pinned<Tailwind>, f: Pinned<IrFormatterFormatter>): boolean {
  if (isBabel(tailwind, f)) return e.isInOptionalChain();
  return e.isChainRoot();
}

/** True if `callee`'s arguments are classes: `cn`, `cn.a`, `cn()`. The plugin's `isSortableExpression`. */
function isClassFunction(callee: Expr, tailwind: Pinned<Tailwind>, f: Pinned<IrFormatterFormatter>): boolean {
  if (tailwind.functions.isEmpty()) return false;
  let node = callee;
  for (;;) {
    if (tailwind.followsPlugin && isOpaqueChainNodeToPlugin(node, tailwind, f)) return false;
    const kind = node.kind();
    let expr: Expr;
    switch (kind.kind) {
      case ExprKindTag.Call:
        expr = kind.value.callee();
        break;
      case ExprKindTag.Dot:
        expr = kind.obj;
        break;
      case ExprKindTag.Index:
        expr = kind.obj;
        break;
      case ExprKindTag.Ident:
        return has(tailwind.functions, node.text(), tailwind);
      default:
        return false;
    }
    node = expr;
  }
}

/**
 * Which ends of the string or template at `leaf` in `parent` can lose their whitespace, under the plugin's rules.
 * Returns `null` if it isn't sorted. The plugin sorts all strings and templates, however deep (`sortInside`), in an
 * attribute value or a function argument that takes classes, and the template tagged by such a function.
 */
function collapseByPlugin(leaf: Span, parent: AstNodes, f: Pinned<IrFormatterFormatter>): Collapse | null {
  const tailwind = f.options().tailwind;
  if (tailwind === null) return null;
  if (tailwind.oxc === Oxc.After && isParsedByOxc(tailwind, f)) return null;
  // Each `+` and each template around it, innermost first.
  const enclosing = pinned(new Vec<Expr>(64));
  let isSorted: boolean = false;
  let inner: AstNodes | null = null;
  const iterator = pinned(astNodesAncestors(parent));
  outer: for (let ancestor: AstNodes | null = iterator.iteratorNext(); ancestor !== null; ancestor = iterator.iteratorNext()) {
    switch (ancestor.kind) {
      case AstNodesKind.BinaryExpression:
        enclosing.push(ancestor.value);
        break;
      case AstNodesKind.TemplateLiteral:
        enclosing.push(ancestor.value);
        break;
      case AstNodesKind.TaggedTemplateExpression: {
        const e = ancestor.value;
        if (inner === null) {
          const kind = e.kind();
          isSorted = kind.kind === ExprKindTag.TaggedTemplate && isClassFunction(kind.value.callee(), tailwind, f);
          break;
        }
        break;
      }
      case AstNodesKind.JSXAttribute: {
        const attribute = ancestor.value;
        let holds: boolean = inner === null || (inner !== null && inner.kind === AstNodesKind.JSXExpressionContainer);
        if (holds) {
          const key = attribute.key();
          if (key !== null) {
            // The plugin only considers the nodes between the leaf and the innermost of these.
            const name = sourceTextTextFor(f.sourceText(), key.span(f.file()));
            holds = isClassAttribute(name, tailwind);
          } else {
            holds = false;
          }
        }
        if (holds) {
          isSorted = true;
          break outer;
        }
        break;
      }
      case AstNodesKind.CallExpression: {
        const e = ancestor.value;
        const kind = e.kind();
        if (kind.kind === ExprKindTag.Call) {
          const call = kind.value;
          const found = call.args().some(Expr, arg => {
            const span = arg.span();
            return span.start <= leaf.start && leaf.end <= span.end;
          });
          if (found && !(isBabel(tailwind, f) && e.isInOptionalChain()) && isClassFunction(call.callee(), tailwind, f)) {
            isSorted = true;
            break outer;
          }
        }
        break;
      }
    }
    inner = ancestor as AstNodes | null;
  }
  if (!isSorted) return null;
  const texts = f.context.hasBabelTree || isParsedByOxc(tailwind, f) ? Texts.Sorted : Texts.Unseen;
  reversePart(enclosing.room, 0, enclosing.length);
  return collapseAmong(enclosing.all(), leaf, tailwind, [true, texts]);
}

/** How much of a template's texts the plugin sees when it decides about the expressions between them. */
export const enum Texts {
  /** Nothing: TypeScript's tree doesn't have the positions it looks up, and in Vue it doesn't look. */
  Unseen,
  Unsorted,
  /** It has already sorted them. */
  Sorted,
}

/**
 * Which ends of the string or template at `leaf` can lose their whitespace. `enclosing` is each `+` and each template
 * around it, outermost first. With `everyPlus` all the `+`s count, as in the plugin's `canCollapseWhitespaceIn`.
 * Otherwise only the innermost does.
 */
export function collapseAmong(enclosing: Lasting<Expr[]>, leaf: Span, tailwind: Pinned<Tailwind>, given: [boolean, Texts]): Collapse {
  const [everyPlus, texts] = given;
  // `collapse` is what the plugin removes. `free` is where nothing touches the leaf.
  let collapse = COLLAPSE_ALL;
  let free = COLLAPSE_ALL;
  if (tailwind.preservesWhitespace) return collapse;
  for (const e of enclosing) {
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add) {
      const { left, right } = kind;
      const outer = everyPlus ? collapse : COLLAPSE_ALL;
      const span = right.span();
      const x = !(span.start <= leaf.start && leaf.end <= span.end);
      const leftSpan = left.span();
      collapse = outer.and(x, !(leftSpan.start <= leaf.start && leaf.end <= leftSpan.end));
      continue;
    }
    if (kind.kind !== ExprKindTag.Template) continue;
    const template = kind.value;
    const count = template.quasiCount();
    let found: [usize, Expr] | null = null;
    let count2 = 0;
    for (const getExpr of template.getExprs().each(Expr)) {
      const i = count2++;
      const span = getExpr.span();
      if (span.start <= leaf.start && leaf.end <= span.end) {
        found = [i, getExpr];
        break;
      }
    }
    if (found === null) continue;
    const [index, expression] = found;
    // The plugin looks at the texts after the expression, plus the one before it if nothing is between the `${` and
    // the expression. For the start it checks the start of each text.
    const touchesBrace = template.quasiSpan(index).end === expression.span().start;
    const seen = texts === Texts.Unseen ? count : index + bitOf(!touchesBrace);
    const templateCollapse = collapse;
    for (let i = seen; i < count; i++) {
      const raw = template.raw(i);
      const text: Cow<Bytes, Pinned<Buf>> = texts === Texts.Sorted
        ? tailwind.sortedBetween(raw, endsInTemplate(raw, [i === 0, i + 1 === count], templateCollapse))
        : { kind: CowKind.Borrowed, value: raw };
      collapse = collapse.and(startsWithWhiteSpace(cowDeref_U8s(text)), i === index || endsWithWhiteSpace(cowDeref_U8s(text)));
    }
    // So the plugin removes the space in `` `a${" b"}` ``, which merges `a` and `b` into one class. Here, a string
    // that touches a text keeps its space.
    const before = template.raw(index);
    const following = template.raw(index + 1);
    free = new Collapse(
      endsWithWhiteSpace(before) || (before.length === 0 && index === 0 && free.start),
      startsWithWhiteSpace(following) || (following.length === 0 && index + 2 === count && free.end),
    );
  }
  return collapse.and(free.start, free.end);
}

/**
 * The arguments that the plugin's `sortTemplateLiteral` passes to `sortClasses` for `text`. `templateEnds` is which
 * of the template's ends can lose their whitespace.
 */
export function endsInTemplate(text: Bytes, given: [boolean, boolean], templateEnds: Collapse): Ends {
  const [isFirst, isLast] = given;
  return new Ends(
    /* ignoresFirst */ !isFirst && !startsWithWhiteSpace(text),
    /* ignoresLast */ !isLast && !endsWithWhiteSpace(text),
    templateEnds.start && isFirst,
    templateEnds.end && isLast,
  );
}

/**
 * Which ends of the node at `span` in `parent` can lose their whitespace inside `a + .. + b`: an end that something is
 * concatenated to has to keep a space. The plugin's `canCollapseWhitespaceIn`.
 */
function collapseInConcatenation(span: Span, parent: AstNodes): Collapse {
  let collapse = COLLAPSE_ALL;
  const iterator = pinned(astNodesAncestors(parent));
  outer: for (let ancestor: AstNodes | null = iterator.iteratorNext(); ancestor !== null; ancestor = iterator.iteratorNext()) {
    switch (ancestor.kind) {
      case AstNodesKind.BinaryExpression: {
        const binary = ancestor.value;
        const kind = binary.kind();
        if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add)) break outer;
        const { left, right } = kind;
        collapse = collapse.and(
          !(right.span().start <= span.start && span.end <= right.span().end),
          !(left.span().start <= span.start && span.end <= left.span().end),
        );
        if (!collapse.start && !collapse.end) break outer;
        break;
      }
      case AstNodesKind.ConditionalExpression:
      case AstNodesKind.TSAsExpression:
      case AstNodesKind.TSSatisfiesExpression:
      case AstNodesKind.TSNonNullExpression:
      case AstNodesKind.TSTypeAssertion:
        break;
      default:
        break outer;
    }
  }
  return collapse;
}

/**
 * The output for the string literal `source`, which is at `span` in `parent`. `isJsx` means it's an attribute's
 * value. Returns `null` if it isn't sorted.
 */
export function sortedStringLiteral(
  source: Bytes,
  isJsx: boolean,
  given: [Span, AstNodes],
  context: TailwindContext,
  f: Pinned<IrFormatterFormatter>,
): Pinned<Buf> | null {
  const [span, parent] = given;
  let byPlugin: Collapse | null;
  if (context.followsPlugin) {
    const collapse = collapseByPlugin(span, parent, f);
    if (collapse === null) return null;
    byPlugin = collapse;
  } else {
    byPlugin = null;
  }
  const normalized = FormatLiteralStringToken.new(source, isJsx, StringLiteralParentKind.Expression).cleanText(f).text;
  const tailwind = f.options().tailwind;
  if (tailwind === null) return null;
  const x = cowDeref_U8s(normalized);
  if (x.length < 2) return null;
  const quote = x[0];
  const content = cut(x, 1, x.length - 1);
  const printed = pinned(new Buf(cowDeref_U8s(normalized).length));
  printed.push(quote);
  const trimmed = trimAscii(content);
  if (byPlugin !== null) {
    const ends = new Ends(/* ignoresFirst */ false, /* ignoresLast */ false, byPlugin.start, byPlugin.end);
    printed.add(cowDeref_U8s(tailwind.sortedBetween(content, ends)));
  } else if (context.preservesWhitespace) {
    printed.add(cowDeref_U8s(tailwind.sorted(content)));
  } else if (trimmed.length === 0) {
    if (content.length > 0) printed.push(ch(" "));
  } else {
    const inner = context.collapse();
    const outer = collapseInConcatenation(span, parent);
    if (startsWithWhiteSpace(content) && !(inner.start && outer.start)) printed.push(ch(" "));
    printed.add(cowDeref_U8s(tailwind.sorted(trimmed)));
    if (endsWithWhiteSpace(content) && !(inner.end && outer.end)) printed.push(ch(" "));
  }
  printed.push(quote);
  return printed;
}

/**
 * Splits `text`, which is between two `${}` of a template or at one of its ends, into three parts: a class that
 * touches the `}` before it, the sortable part, and a class that touches the `${` after it.
 */
function splitTemplateText(text: Bytes, isFirst: boolean, isLast: boolean): [Bytes, Bytes, Bytes] {
  const prefixEnd = !isFirst && !startsWithWhiteSpace(text) ? positionFrom(0, text.length, i => isAsciiBlank(text[i])) : null;
  const x = !isLast && !endsWithWhiteSpace(text);
  let suffixStart: usize | null;
  if (x) {
    const lastPosition = lastPositionFrom(0, text.length, i => isAsciiBlank(text[i]));
    suffixStart = lastPosition !== null ? lastPosition + 1 : null;
  } else {
    suffixStart = null;
  }
  let prefixEnd2: usize;
  let suffixStart2: usize;
  if (prefixEnd !== null && suffixStart !== null && prefixEnd < suffixStart) {
    prefixEnd2 = prefixEnd;
    suffixStart2 = suffixStart;
  } else if (prefixEnd !== null) {
    prefixEnd2 = prefixEnd;
    suffixStart2 = text.length;
  } else if (prefixEnd === null && suffixStart !== null) {
    prefixEnd2 = 0;
    suffixStart2 = suffixStart;
  } else {
    prefixEnd2 = 0;
    suffixStart2 = text.length;
  }
  const rest = cut(text, 0, suffixStart2);
  const suffix = cut(text, suffixStart2);
  const prefix = cut(rest, 0, prefixEnd2);
  const sortable = cut(rest, prefixEnd2);
  return [prefix, sortable, suffix];
}

/**
 * The output for `text`, one of a template's texts. `isFirst` and `isLast` are its position among them. Returns
 * `null` if it isn't sorted.
 */
export function sortedTemplateText(
  text: Bytes,
  given: [boolean, boolean],
  context: TailwindContext,
  tailwind: Pinned<Tailwind>,
): Pinned<Buf> | null {
  const [isFirst, isLast] = given;
  if (context.followsPlugin) {
    const ends = endsInTemplate(text, [isFirst, isLast], context.outerCollapse);
    if (context.sortsTemplate) {
      const sortedBetween = tailwind.sortedBetween(text, ends);
      const buf: Pinned<Buf> = sortedBetween.kind === CowKind.Borrowed ? Buf.of(sortedBetween.value) : sortedBetween.value;
      return buf;
    }
    return null;
  }
  const [prefix, sortable, suffix] = splitTemplateText(text, isFirst, isLast);
  const printed = pinned(new Buf(text.length));
  printed.add(prefix);
  const trimmed = trimAscii(sortable);
  if (context.preservesWhitespace) {
    printed.add(cowDeref_U8s(tailwind.sorted(sortable)));
  } else if (trimmed.length === 0) {
    if (sortable.length > 0) printed.push(ch(" "));
  } else {
    // Only the template's ends have something other than its own `${}` next to them.
    const inner = context.collapse();
    const outer = context.outerCollapse;
    const isAtAnEnd = isFirst || isLast;
    const keepsStart = isAtAnEnd && !(inner.start && outer.start);
    const keepsEnd = isAtAnEnd && !(inner.end && outer.end);
    if (!isFirst || prefix.length !== 0 || (startsWithWhiteSpace(sortable) && keepsStart)) printed.push(ch(" "));
    printed.add(cowDeref_U8s(tailwind.sorted(trimmed)));
    if (!isLast || suffix.length !== 0 || (endsWithWhiteSpace(sortable) && keepsEnd)) printed.push(ch(" "));
  }
  printed.add(suffix);
  return printed;
}

// From src/format/js/utils/tailwindcss.rs:
// A port of `oxc_formatter/src/utils/tailwindcss.rs`, which follows `prettier-plugin-tailwindcss`. The code being
// printed is in a context, the top of a stack: `JsFormatContext::tailwind_context`.
