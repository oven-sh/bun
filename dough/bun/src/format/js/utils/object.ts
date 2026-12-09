"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, cut, endsWithText, isAsciiUpper, isSame, isText, lower, startsWithText } from "../../../../rust/bytes.ts";
import { USIZE_MAX, unreachable } from "../../../../rust/core.ts";
import { mappedBytes } from "../../../../rust/rare.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar, withoutUtf8Bom } from "../../../bun-core/string/immutable.ts";
import { pushCrlfAsLf } from "../../../bun-core/string/immutable/whitespace.ts";
import { buildersText, sourceText } from "../../ir/builders.ts";
import { textWidthValue } from "../../ir/element.ts";
import { FormatElementKind, type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { stringWidth } from "../../ir/width.ts";
import { type AstNodes, AstNodesKind, memberAsAstNodes, propAsAstNodes } from "../ast-nodes.ts";
import { exprFmt, formatName } from "../format.ts";
import { sourceTextTextFor } from "../source-text.ts";
import { formatTrimmedNumber } from "./number.ts";
import {
  FormatLiteralStringToken,
  StringLiteralParentKind,
  isCanonicalSimpleNumber,
  isNameWithoutQuotes,
  isSimpleNumber,
} from "./string.ts";
import { type TailwindContext, contextOfString, hasWhiteSpace, sortedStringLiteral, sortedTemplateText } from "./tailwindcss.ts";
import { HtmlRoot, QuoteProperties, flavorIsOxfmt, quotePropertiesIsConsistent, quoteStyleAsByte } from "../../options.ts";
import type { Tailwind } from "../../tailwind.ts";
import { type Key, KeyKindTag, type Member, Modifier, Prop } from "../../../lint/ast/decl.ts";
import { ExprKindTag } from "../../../lint/ast/expr.ts";
import { PatKindTag, PatProp } from "../../../lint/ast/pat.ts";
import { NodeKind } from "../../../lint/ast/walk.ts";
import { isFlowFile } from "../../../lint/linter/syntax/index.ts";
import type { File } from "../../../lint/runner.ts";
import type { Span } from "../../../lint/span.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { FLAGS_ABSTRACT } from "../../../sema/hir.ts";

/**
 * Prettier's `printKey`, without a computed key's brackets, with the comments around it. Quotes are added and removed
 * according to `quoteProps`.
 */
export class FormatKey implements Value {
  constructor(
    readonly key: Key,
    /** The node it names. */
    readonly parent: AstNodes,
  ) {}

  static new(key: Key, parent: AstNodes): FormatKey {
    return new FormatKey(key, parent);
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    "use inline";
    const kind = this.key.kind;
    if (kind.kind === KeyKindTag.Computed) {
      const expression = kind.value;
      exprFmt(expression, f);
      return;
    }
    writeKey(this.key, { kind: KeyParentKind.Node, value: this.parent }, f);
  }
}

/**
 * The node that a key names. Most keys are printed without looking at it, so the node kind of a member or property is
 * only computed on demand.
 */
export const enum KeyParentKind {
  Node,
  Member,
  Property,
}
export type KeyParent =
  | { readonly kind: KeyParentKind.Node; readonly value: AstNodes }
  | { readonly kind: KeyParentKind.Member; readonly value: Member }
  | { readonly kind: KeyParentKind.Property; readonly value: Prop };

function keyParentAsAstNodes(self: KeyParent): AstNodes {
  "use inline";
  switch (self.kind) {
    case KeyParentKind.Node:
      return self.value;
    case KeyParentKind.Member: {
      const member = self.value;
      return memberAsAstNodes(member);
    }
    case KeyParentKind.Property: {
      const property = self.value;
      return propAsAstNodes(property);
    }
  }
}

/** Prints `key`, which isn't an expression in brackets. Returns its width in columns. */
function writeKey(key: Key, parent: KeyParent, f: Pinned<IrFormatterFormatter>): usize {
  const span = key.innerSpan(fileOf(f));
  const kind = key.kind;
  const isName = kind.kind === KeyKindTag.Ident || kind.kind === KeyKindTag.Private;
  if (isName && f.isQuiet() && !quotePropertiesIsConsistent(f.options().quoteProperties)) {
    sourceText(span).fmt(f);
    const all = f.elements();
    const formatElement = all.length > 0 ? all[all.length - 1] : null;
    if (formatElement !== null && formatElement.kind === FormatElementKind.SourceText) {
      const text = formatElement.value;
      return textWidthValue(text.width);
    }
    return 0;
  }
  let printed = printedKey(key, span, keyParentAsAstNodes(parent), f);
  // Prettier's `printPropertyKey` prints a key like any other node unless it adds or removes the quotes, so a
  // `prettier-ignore` comment applies to `0XAB` and `'a-b'`, and not to the `'a'` that is printed as `a`.
  const source = sourceTextTextFor(f.sourceText(), span);
  if (!f.isQuiet()) {
    const text = cowDeref_U8s(printed);
    if (
      (source.length > 0 && (source[0] === 34 || source[0] === 39)) === (text.length > 0 && (text[0] === 34 || text[0] === 39)) &&
      f.comments().ofName(span.start).isIgnored
    ) {
      printed = { kind: CowKind.Borrowed, value: source } as Cow<Bytes, Pinned<Buf>>;
    }
  }
  formatName(span, f, f2 => {
    if (printed.kind === CowKind.Borrowed && isName) {
      sourceText(span).fmt(f2);
      return;
    }
    buildersText(cowDeref_U8s(printed)).fmt(f2);
  });
  // With a line break in it, it isn't a single string to Prettier, which only measures the width of single strings.
  if (containsChar(cowDeref_U8s(printed), 10)) return USIZE_MAX;
  return stringWidth(cowDeref_U8s(printed));
}

function fileOf(f: Pinned<IrFormatterFormatter>): File {
  return f.file();
}

/** `text` wrapped in the configured quotes. It has no quotes in it. */
function objectQuoted(text: Bytes, f: Pinned<IrFormatterFormatter>): Cow<Bytes, Pinned<Buf>> {
  const quote = quoteStyleAsByte(f.options().quoteStyle);
  const quoted = pinned(new Buf(text.length + 2));
  quoted.push(quote);
  quoted.add(text);
  quoted.push(quote);
  return { kind: CowKind.Owned, value: quoted };
}

/** `text` with `\r\n` and `\r` replaced by `\n`, which is what Prettier gets. */
function withNormalizedNewlines(text: Cow<Bytes, Pinned<Buf>>): Cow<Bytes, Pinned<Buf>> {
  if (!containsChar(cowDeref_U8s(text), 13)) return text;
  const normalized = pinned(new Buf(cowDeref_U8s(text).length));
  pushCrlfAsLf(normalized, cowDeref_U8s(text));
  return { kind: CowKind.Owned, value: normalized };
}

/** The printed form of `key`, which is at `span` and isn't an expression in brackets. */
function printedKey(key: Key, span: Span, parent: AstNodes, f: Pinned<IrFormatterFormatter>): Cow<Bytes, Pinned<Buf>> {
  const source = sourceTextTextFor(f.sourceText(), span);
  const kind = key.kind;
  if ((kind.kind === KeyKindTag.String || kind.kind === KeyKindTag.ComputedString) && !startsWithText(source, "`")) {
    const context: TailwindContext | null = contextOfString(source, f);
    if (context !== null) {
      const sorted: Pinned<Buf> | null = sortedStringLiteral(source, false, [span, parent], context, f);
      if (sorted !== null) {
        return { kind: CowKind.Owned, value: sorted };
      }
    }
  }
  if (key.kind.kind === KeyKindTag.ComputedString && source.length >= 2 && source[0] === ch("`") && source[source.length - 1] === ch("`")) {
    const text: Bytes = cut(source, 1, source.length - 1);
    if (hasWhiteSpace(text)) {
      const tailwind: Pinned<Tailwind> | null = f.options().tailwind;
      const context: TailwindContext | null = f.context.tailwindContext();
      if (context !== null && tailwind !== null) {
        const context2 = context.followsPlugin ? context.inTemplateAt(span, parent, f) : context;
        const sorted: Pinned<Buf> | null = sortedTemplateText(text, [true, true], context2, tailwind);
        if (sorted !== null) {
          return withNormalizedNewlines({ kind: CowKind.Owned, value: pinned(concat(letters("`"), sorted.bytes(), letters("`"))) });
        }
      }
    }
  }
  const keyKind = key.kind;
  arm: {
    switch (keyKind.kind) {
      case KeyKindTag.Ident: {
        const name = keyKind.value;
        if (shouldQuoteKeys(parent, f)) return objectQuoted(name.bytes(), f);
        return { kind: CowKind.Borrowed, value: source };
      }
      case KeyKindTag.Private:
      case KeyKindTag.Computed:
        return { kind: CowKind.Borrowed, value: source };
      case KeyKindTag.String: {
        const content: Bytes | null = unquoted(source, parent, f);
        if (content !== null && shouldUnquoteKeys(parent, f)) {
          return { kind: CowKind.Borrowed, value: content };
        }
        return FormatLiteralStringToken.new(source, false, StringLiteralParentKind.Expression).cleanText(f).text;
      }
      case KeyKindTag.ComputedString:
        if (startsWithText(source, "`")) return withNormalizedNewlines({ kind: CowKind.Borrowed, value: source });
        return FormatLiteralStringToken.new(source, false, StringLiteralParentKind.Expression).cleanText(f).text;
      case KeyKindTag.Number: {
        if (endsWithText(source, "n")) break arm;
        const name = keyKind.value;
        const printed = formatTrimmedNumber(source);
        // Prettier's `isKeySafeToQuote`: not in TypeScript, where it changes the type, and only if the number is
        // written the same way it converts to a string.
        const isSafeToQuote =
          (f.context.hasBabelTree || f.file().isFlow) &&
          isSimpleNumber(cowDeref_U8s(printed)) &&
          isSame(name.bytes(), cowDeref_U8s(printed));
        if (isSafeToQuote && shouldQuoteKeys(parent, f)) return objectQuoted(cowDeref_U8s(printed), f);
        return printed;
      }
      case KeyKindTag.ComputedNumber:
        if (endsWithText(source, "n")) break arm;
        return formatTrimmedNumber(source);
    }
    unreachable();
  }
  if (source.some(x => isAsciiUpper(x))) return { kind: CowKind.Owned, value: mappedBytes(source, lower) };
  return { kind: CowKind.Borrowed, value: source };
}

/**
 * True if Prettier's `parser` is `babel` or similar, not one of the parsers for an expression in HTML or for JSX in
 * MDX. Prettier doesn't list those where it unquotes a number.
 */
function isParserForPrograms(f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  const root = f.options().inHtml.root;
  return (root === HtmlRoot.None || root === HtmlRoot.Program) && !f.options().isMdxJsx;
}

/** Prettier's `isKeySafeToUnquote`. `string` is a string literal that names `parent`. Returns it without its quotes. */
function unquoted(string_: Bytes, parent: AstNodes | null, f: Pinned<IrFormatterFormatter>): Bytes | null {
  const to = Math.max(string_.length - 1, 0);
  if (!(1 <= to && to <= string_.length)) return null;
  const content = cut(string_, 1, to);
  const isJavascript = f.file().isJs;
  let isSafe: boolean;
  if (parent !== null && parent.kind === AstNodesKind.TSMethodSignature && isText(content, "new")) {
    // With `strictPropertyInitialization`, TypeScript treats a property with a quoted name
    // differently.
    isSafe = false;
  } else {
    done2: {
      if (parent !== null && parent.kind === AstNodesKind.PropertyDefinition) {
        const member = parent.value;
        if (!isJavascript && !member.modifiers().some(Modifier, modifier => modifier.flag() === FLAGS_ABSTRACT)) {
          isSafe = false;
          break done2;
        }
      }
      // In TypeScript, `1` and `"1"` are different types.
      isSafe =
        isNameWithoutQuotes(content, f.options().flavor) ||
        (isJavascript &&
          isParserForPrograms(f) &&
          isSimpleNumber(content) &&
          isCanonicalSimpleNumber(content) &&
          !f.file().isFlow &&
          (flavorIsOxfmt(f.options().flavor) || !isFlowFile(withoutUtf8Bom(f.file().hir.text), f.filepath())));
    }
  }
  return isSafe ? content : null;
}

/**
 * True if `key`, which names `parent`, is a string that needs its quotes. With `quoteProps: "consistent"`, the names
 * next to it are then quoted too.
 */
export function keyRequiresQuotes(key: Key, parent: AstNodes, f: Pinned<IrFormatterFormatter>): boolean {
  return requiresQuotes(key, parent, f);
}

/** `keyRequiresQuotes` without the checks that only apply to the names of some kinds of members. */
export function shouldPreserveQuote(key: Key, f: Pinned<IrFormatterFormatter>): boolean {
  return requiresQuotes(key, null, f);
}

function requiresQuotes(key: Key, parent: AstNodes | null, f: Pinned<IrFormatterFormatter>): boolean {
  if (key.kind.kind !== KeyKindTag.String) return false;
  const name = unquoted(sourceTextTextFor(f.sourceText(), key.span(fileOf(f))), parent, f);
  return name === null || (numberInQuotesRequiresThem(f) && !isNameWithoutQuotes(name, f.options().flavor));
}

/**
 * With `quoteProps: "consistent"`, Prettier prints `{ "1": a, b: c }` as `{ 1: a, b: c }` and oxfmt as `{ "1": a, "b":
 * c }`.
 */
function numberInQuotesRequiresThem(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * Prettier's `hasSiblingsRequireQuoted`. `parent` is the node with the name.
 *
 * Objects, classes, interfaces and enums, which can be large, have already cached the answer in the context. For
 * patterns, this looks at all the names.
 */
function siblingsRequireQuotes(parent: AstNodes, f: Pinned<IrFormatterFormatter>): boolean {
  switch (parent.kind) {
    case AstNodesKind.ObjectProperty:
    case AstNodesKind.TSPropertySignature:
    case AstNodesKind.TSMethodSignature:
    case AstNodesKind.MethodDefinition:
    case AstNodesKind.PropertyDefinition:
    case AstNodesKind.AccessorProperty:
    case AstNodesKind.TSEnumMember:
      return f.context.isQuoteNeeded();
    case AstNodesKind.BindingProperty: {
      const property = parent.value;
      const propertyParent = property.parent();
      if (propertyParent.kind === NodeKind.Pat) {
        const pattern = propertyParent.value;
        const kind = pattern.kind();
        if (kind.kind === PatKindTag.Object) {
          const properties = kind.value;
          const found = properties.some(PatProp, it => {
            const key = it.key();
            return key !== null && keyRequiresQuotes(key, { kind: AstNodesKind.BindingProperty, value: it }, f);
          });
          if (found) return true;
        }
        return false;
      }
      return false;
    }
    case AstNodesKind.AssignmentTargetPropertyProperty: {
      const property = parent.value;
      const propertyParent = property.parent();
      if (propertyParent.kind === NodeKind.Expr) {
        const object = propertyParent.value;
        const kind = object.kind();
        if (kind.kind === ExprKindTag.Object) {
          const properties = kind.value;
          const found = properties.some(Prop, it => {
            const key = it.key();
            return key !== null && keyRequiresQuotes(key, parent, f);
          });
          if (found) return true;
        }
        return false;
      }
      return false;
    }
    default:
      return false;
  }
}

/** The part of Prettier's `shouldQuoteKey` that's the same for all of an object's names. */
function shouldQuoteKeys(parent: AstNodes, f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return quotePropertiesIsConsistent(f.options().quoteProperties) && siblingsRequireQuotes(parent, f);
}

/** The part of Prettier's `shouldUnquoteKey` that's the same for all of an object's names. */
function shouldUnquoteKeys(parent: AstNodes, f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  switch (f.options().quoteProperties) {
    case QuoteProperties.AsNeeded:
      return true;
    case QuoteProperties.Preserve:
      return false;
    default:
      return !siblingsRequireQuotes(parent, f);
  }
}

/** Prettier's `printKey`. */
export function formatComputedOrPropertyKey(key: Key, parent: AstNodes, f: Pinned<IrFormatterFormatter>): void {
  if (key.isComputed()) {
    write(f, "[", FormatKey.new(key, parent), "]");
    return;
  }
  FormatKey.new(key, parent).fmt(f);
}

/** Prints a key that isn't computed. Returns its width in columns. */
export function writeMemberName(key: Key, parent: KeyParent, f: Pinned<IrFormatterFormatter>): usize {
  return writeKey(key, parent, f);
}
