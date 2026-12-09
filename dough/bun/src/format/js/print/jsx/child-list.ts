"use on demand";
"use among threads";
import { charInBytes } from "../../../../../rust/buf.ts";
import { type Bytes, cut, isText, startsWithText } from "../../../../../rust/bytes.ts";
import { unreachable } from "../../../../../rust/core.ts";
import { lenUtf16Char } from "../../../../../rust/rare.ts";
import { isAlphabeticChar } from "../../../../../rust/texts.ts";
import { Vec, pinned, reversePart, roomy, vecCopied } from "../../../../../rust/vec.ts";
import { bitOf, letters, subarray } from "dough";
import { indexOfAny } from "../../../../bun-core/string/immutable.ts";
import { withJsxChildrenMarks } from "../../../cursor.ts";
import {
  type Writes,
  emptyLine,
  hardLineBreak,
  inBlockIndent,
  inSoftBlockIndent,
  softLineBreak,
  softLineBreakOrSpace,
  textWithoutWhitespace,
} from "../../../ir/builders.ts";
import { Group, GroupMode, type Tag, TagKind } from "../../../ir/element.ts";
import { type FormatElement, FormatElementKind, type IrFormatterFormatter, formatElementWillBreak, write } from "../../../ir/formatter.ts";
import { AstNodesKind } from "../../ast-nodes.ts";
import { FormatJsxChild } from "./index.ts";
import type { JsxNode } from "../../settled/emit/jsx.ts";
import { sourceTextTextFor } from "../../source-text.ts";
import {
  JsxRawSpace,
  hasLineBreak,
  isJsxWhitespace,
  isMeaningfulJsxText,
  isWhitespaceJsxExpression,
  jsxSpaceFmt,
} from "../../utils/jsx.ts";
import { FormatSuppressedNode } from "../../utils/suppressed.ts";
import { type Flavor, flavorIsOxfmt } from "../../../options.ts";
import { Expr, ExprKindTag, type Jsx, JsxChildKind } from "../../../../lint/ast/expr.ts";

export function equalsPart(part: Part, part2: Part): boolean {
  switch (part.kind) {
    case PartKind.Content:
      return part2.kind === PartKind.Content && part.start === part2.start && part.end === part2.end;
    case PartKind.Separator:
      return part2.kind === PartKind.Separator && part.value === part2.value;
  }
}

function withEndOfPart(part: Part, value: u32): Part {
  switch (part.kind) {
    case PartKind.Content:
      return { kind: PartKind.Content, start: part.start, end: value };
    default:
      unreachable();
  }
}

function childNodeIsSelfClosingElement<T extends ChildNodeIsSelfClosingElement>(self: T): boolean {
  "use inline";
  if (self instanceof Expr) return exprIsSelfClosingElement(self);
  return self.isSelfClosingElement();
}

type ChildNodeIsSelfClosingElement = Expr | JsxNode;

function childNodeIsTag<T extends ChildNodeIsTag>(self: T): boolean {
  "use inline";
  if (self instanceof Expr) return exprIsTag(self);
  return self.childNodeIsTag();
}

type ChildNodeIsTag = Expr | JsxNode;

/** The separators that can appear between two children. */
export const enum Separator {
  /** A space. At the end of a line it has to be printed as `{" "}`. */
  JsxWhitespace,
  Line,
  SoftLine,
  HardLine,
}

function separatorFmt(self: Separator, f: Pinned<IrFormatterFormatter>): void {
  switch (self) {
    case Separator.JsxWhitespace:
      jsxSpaceFmt(f);
      return;
    case Separator.Line:
      softLineBreakOrSpace().fmt(f);
      return;
    case Separator.SoftLine:
      softLineBreak().fmt(f);
      return;
    default:
      hardLineBreak().fmt(f);
      return;
  }
}

export const enum ItemKind {
  /** One word of a text. */
  Word,
  /** An element, or something in braces. */
  Node,
}
export type Item<N> = { readonly kind: ItemKind.Word; readonly value: Bytes } | { readonly kind: ItemKind.Node; readonly value: N };

function exprIsTag(self: Expr): boolean {
  return self.jsxContainerSpan() === null;
}

function exprIsSelfClosingElement(self: Expr): boolean {
  if (!exprIsTag(self)) return false;
  const kind = self.kind();
  return kind.kind === ExprKindTag.Jsx && kind.value.isSelfClosing();
}

function exprIsExpressionContainer(self: Expr): boolean {
  "use inline";
  return !exprIsTag(self) && self.kind().kind !== ExprKindTag.Spread;
}

/** An entry of Prettier's `children`. Contents and separators alternate, as in a fill. */
export const enum PartKind {
  /** `items[start..end]`. An empty range is Prettier's `""`. */
  Content,
  Separator,
}
export type Part =
  | { readonly kind: PartKind.Content; readonly start: u32; readonly end: u32 }
  | { readonly kind: PartKind.Separator; readonly value: Separator };

export function partIsEmptyContent(self: Part): boolean {
  "use inline";
  if (self.kind === PartKind.Content) {
    if (self.start === self.end) return true;
  }
  return false;
}

/** Prettier's `isEmptyStringOrAnyLine`. */
function partIsEmptyContentOrAnyLine(self: Part, isMdxBlock: boolean): boolean {
  "use inline";
  if (self.kind === PartKind.Content) return self.start === self.end;
  const separator = self.value;
  return isMdxBlock || separator !== Separator.JsxWhitespace;
}

/** A child as ESTree has it, after `{" "}` has been turned into text. */
export const enum ChildKind {
  Text,
  Node,
}
export type Child<N> = { readonly kind: ChildKind.Text; readonly value: Bytes } | { readonly kind: ChildKind.Node; readonly value: N };

function childIsSelfClosingElement<N extends ChildNodeIsSelfClosingElement>(self: Child<N>): boolean {
  "use inline";
  if (self.kind === ChildKind.Node) {
    const node = self.value;
    if (childNodeIsSelfClosingElement(node)) return true;
  }
  return false;
}

/** Returns `word`'s character if it has exactly one. */
function singleCharacter(word: Bytes): u32 | null {
  if (word.length === 0) return null;
  const [character, length] = charInBytes(word, 0);
  return length >= word.length ? character : null;
}

/**
 * oxfmt's version of `Children.pushSeparatorWithWhitespace` before `text`, which starts with a word. A single
 * letter followed by more words starts a sentence, like `A dog`, and stays on its line. The node after the text only
 * matters if the text is that one word.
 */
function isJoinedToPreviousChild(text: Bytes, isBeforeSelfClosingElement: boolean): boolean {
  const [word, afterWord] = splitFirstWord(text);
  const [whitespace, rest] = splitLeadingWhitespace(afterWord);
  const c = singleCharacter(word);
  return (
    c !== null &&
    (rest.length === 0 ? !(isBeforeSelfClosingElement && (whitespace.length === 0 || hasLineBreak(whitespace))) : !isAlphabeticChar(c))
  );
}

function splitLeadingWhitespace(text: Bytes): [Bytes, Bytes] {
  let count = 0;
  for (const item of text) {
    if (!isJsxWhitespace(item)) break;
    count++;
  }
  return [cut(text, 0, count), cut(text, count)];
}

function splitFirstWord(text: Bytes): [Bytes, Bytes] {
  let count = 0;
  for (const item of text) {
    if (isJsxWhitespace(item)) break;
    count++;
  }
  return [cut(text, 0, count), cut(text, count)];
}

class ChildrenMeta implements Value {
  constructor(
    /** Has an element or a fragment. */
    public containsTag: boolean,
    /** Has more than one `{e}`. */
    public containsMultipleExpressions: boolean,
    /** Has `{" "}`, or text that isn't just whitespace with a line break. */
    public containsText: boolean,
  ) {}

  copy(): ChildrenMeta {
    return new ChildrenMeta(this.containsTag, this.containsMultipleExpressions, this.containsText);
  }

  static default(): ChildrenMeta {
    return new ChildrenMeta(false, false, false);
  }
}

/** Prettier's `printJsxChildren`, before anything is formatted. */
export class Children<N extends ChildNodeIsTag & ChildNodeIsSelfClosingElement> implements Value {
  constructor(
    readonly items: Inline<Pinned<Vec<Item<N>>>>,
    readonly parts: Inline<Pinned<Vec<Part>>>,
    /** `<fbt>`: Facebook's translation tag, which preserves whitespace. */
    readonly isFacebookTranslationTag: boolean,
    /**
     * See `FormatOptions.isMdxJsx`. Prettier then uses `line` for the whitespace, the same as between two words.
     * Here both are `Separator.JsxWhitespace`, which is printed as a line.
     */
    readonly isMdxBlock: boolean,
    readonly isOxfmt: boolean,
    readonly meta: Inline<Pinned<ChildrenMeta>>,
  ) {}

  moved(): Children<N> {
    return new Children<N>(
      this.items.moved(),
      this.parts.moved(),
      this.isFacebookTranslationTag,
      this.isMdxBlock,
      this.isOxfmt,
      this.meta.copy(),
    );
  }

  push(this: Pinned<Children<N>>, item: Item<N>): void {
    this.items.push(item);
    const last = this.parts.length - 1;
    const x = this.parts.length > 0 ? this.parts.room[last] : null;
    if (x !== null && x.kind === PartKind.Content) {
      let end: u32 = x.end;
      end = this.items.length;
      this.parts.room[last] = withEndOfPart(this.parts.room[last], end);
    }
  }

  pushLine(this: Pinned<Children<N>>, separator: Separator): void {
    const at = this.items.length;
    const separator2 = separator === Separator.Line && this.isMdxBlock ? Separator.JsxWhitespace : separator;
    this.parts.push({ kind: PartKind.Separator, value: separator2 });
    this.parts.push({ kind: PartKind.Content, start: at, end: at });
  }

  /** Prettier checks `word.length === 1`, which counts UTF-16 units. oxfmt also counts an emoji as one character. */
  isSingleCharacter(this: Pinned<Children<N>>, word: Bytes): boolean {
    "use inline";
    const character = singleCharacter(word);
    return character !== null && (this.isOxfmt || lenUtf16Char(character) === 1);
  }

  /** Prettier's `separatorNoWhitespace`. `word` is the word next to the separator. */
  pushSeparatorNoWhitespace(this: Pinned<Children<N>>, word: Bytes, isNextToSelfClosingElement: boolean): void {
    "use inline";
    if (this.isFacebookTranslationTag) return;
    this.pushLine(isNextToSelfClosingElement && !this.isSingleCharacter(word) ? Separator.HardLine : Separator.SoftLine);
  }

  /** Prettier's `separatorWithWhitespace`. `word` is the word next to the separator. */
  pushSeparatorWithWhitespace(this: Pinned<Children<N>>, word: Bytes, isNextToSelfClosingElement: boolean): void {
    "use inline";
    const isSoft = !this.isFacebookTranslationTag && this.isSingleCharacter(word) && !isNextToSelfClosingElement;
    this.pushLine(isSoft ? Separator.SoftLine : Separator.HardLine);
  }

  pushText(this: Pinned<Children<N>>, text: Bytes, next: Child<N> | null): void {
    if (!isMeaningfulJsxText(text)) {
      // Keep at most one empty line between two children.
      let rest: Bytes | null = text;
      const next = (): Bytes | null => {
        const text = rest;
        if (text === null) return null;
        const at = indexOfAny(text, letters("\n\r"));
        if (at === null) {
          rest = null;
          return text;
        }
        const len = startsWithText(cut(text, at), "\r\n") ? 2 : 1;
        rest = cut(text, at + len);
        return cut(text, 0, at);
      };
      let count = 0;
      while (next() !== null) count++;
      if (count > 2) this.pushLine(Separator.HardLine);
      return;
    }
    this.meta.containsText = true;
    const isBeforeSelfClosingElement = next !== null && childIsSelfClosingElement<N>(next);
    const parts = splitLeadingWhitespace(text);
    const leadingWhitespace = parts[0];
    let rest = parts[1];
    if (leadingWhitespace.length !== 0) {
      const lineBreak = hasLineBreak(leadingWhitespace);
      if (lineBreak && this.isOxfmt && !this.isFacebookTranslationTag) {
        this.pushLine(isJoinedToPreviousChild(rest, isBeforeSelfClosingElement) ? Separator.SoftLine : Separator.HardLine);
      } else if (lineBreak) {
        this.pushSeparatorWithWhitespace(splitFirstWord(rest)[0], isBeforeSelfClosingElement);
      } else {
        this.pushLine(Separator.JsxWhitespace);
      }
    }
    while (rest.length !== 0) {
      const [word, afterWord] = splitFirstWord(rest);
      const [whitespace, afterWhitespace] = splitLeadingWhitespace(afterWord);
      this.push({ kind: ItemKind.Word, value: word });
      rest = afterWhitespace;
      if (rest.length !== 0) this.pushLine(Separator.Line);
      else if (whitespace.length === 0) this.pushSeparatorNoWhitespace(word, isBeforeSelfClosingElement);
      else if (hasLineBreak(whitespace)) this.pushSeparatorWithWhitespace(word, isBeforeSelfClosingElement);
      else this.pushLine(Separator.JsxWhitespace);
    }
  }

  pushNode(this: Pinned<Children<N>>, node: N, next: Child<N> | null): void {
    if (childNodeIsTag(node)) this.meta.containsTag = true;
    this.push({ kind: ItemKind.Node, value: node });
    if (next !== null && next.kind === ChildKind.Text) {
      const text = next.value;
      if (isMeaningfulJsxText(text)) {
        const firstWord = splitFirstWord(splitLeadingWhitespace(text)[1])[0];
        this.pushSeparatorNoWhitespace(firstWord, childNodeIsSelfClosingElement(node));
        return;
      }
    }
    this.pushLine(Separator.HardLine);
  }

  static new(iter: Lasting<Child<Expr>[]>, isFacebookTranslationTag: boolean, isMdxBlock: boolean, flavor: Flavor): Children<Expr> {
    const children = pinned(
      new Children<Expr>(
        /* items */ new Vec<Item<Expr>>(320),
        /* parts */ new Vec<Part>(384),
        isFacebookTranslationTag,
        isMdxBlock,
        flavorIsOxfmt(flavor),
        ChildrenMeta.default(),
      ),
    );
    children.parts.push({ kind: PartKind.Content, start: 0, end: 0 });
    let expressionCount: usize = 0;
    let iter2 = iter;
    for (;;) {
      const left = iter2;
      if (left.length > 0) iter2 = subarray(left, 1);
      if (left.length === 0) break;
      const child = left[0];
      const next = iter2.length > 0 ? iter2[0] : null;
      if (child.kind === ChildKind.Text) {
        const text = child.value;
        children.pushText(text, next);
      } else {
        const node = child.value;
        const more = bitOf(exprIsExpressionContainer(node));
        expressionCount += more;
        children.pushNode(node, next);
      }
    }
    children.meta.containsMultipleExpressions = expressionCount > 1;
    children.parts.become(withoutRedundantSeparators(children.parts.all(), children.meta, children.isMdxBlock));
    return children.moved();
  }

  static newJsxNode(
    iter: Lasting<Child<JsxNode>[]>,
    isFacebookTranslationTag: boolean,
    isMdxBlock: boolean,
    flavor: Flavor,
  ): Children<JsxNode> {
    const children = pinned(
      new Children<JsxNode>(
        /* items */ new Vec<Item<JsxNode>>(320),
        /* parts */ new Vec<Part>(384),
        isFacebookTranslationTag,
        isMdxBlock,
        flavorIsOxfmt(flavor),
        ChildrenMeta.default(),
      ),
    );
    children.parts.push({ kind: PartKind.Content, start: 0, end: 0 });
    let expressionCount: usize = 0;
    let iter2 = iter;
    for (;;) {
      const left = iter2;
      if (left.length > 0) iter2 = subarray(left, 1);
      if (left.length === 0) break;
      const child = left[0];
      const next = iter2.length > 0 ? iter2[0] : null;
      if (child.kind === ChildKind.Text) {
        const text = child.value;
        children.pushText(text, next);
      } else {
        const node = child.value;
        expressionCount += bitOf(node.isExpressionContainer());
        children.pushNode(node, next);
      }
    }
    children.meta.containsMultipleExpressions = expressionCount > 1;
    children.parts.become(withoutRedundantSeparators(children.parts.all(), children.meta, children.isMdxBlock));
    return children.moved();
  }

  itemsOf(this: Pinned<Children<N>>, part: Part): Lasting<Item<N>[]> {
    "use inline";
    if (part.kind === PartKind.Content) {
      const { start, end } = part;
      return start <= end && end <= this.items.length ? subarray(this.items.room, start, end) : [];
    }
    return [];
  }
}

/**
 * Merges consecutive separators with nothing between them into one, and removes leading and trailing ones.
 *
 * Prettier walks from the end to the start and splices. Here the kept parts go on a stack, whose top is the part
 * after the current one.
 */
function withoutRedundantSeparators(parts: Lasting<Part[]>, meta: Pinned<ChildrenMeta>, isMdxBlock: boolean): Vec<Part> {
  const containsText = meta.containsText;
  const kept = pinned(roomy<Part>(parts.length, 384));
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    let next: Part | null;
    let afterNext: Part | null;
    if (kept.length >= 2) {
      const keptAfterNext = kept.room[kept.length - 2];
      next = kept.room[kept.length - 1];
      afterNext = keptAfterNext;
    } else if (kept.length === 1) {
      next = kept.room[0];
      afterNext = null;
    } else {
      next = null;
      afterNext = null;
    }
    if (!(part.kind === PartKind.Separator && next !== null && afterNext !== null && afterNext.kind === PartKind.Separator)) {
      kept.push(part);
      continue;
    }
    const separator = part.value;
    const afterNext2 = afterNext.value;
    if (!partIsEmptyContent(next)) {
      kept.push(part);
      continue;
    }
    if (separator === Separator.HardLine && afterNext2 === Separator.HardLine && !containsText) {
      kept.push(part);
    } else if (
      (separator === Separator.HardLine && afterNext2 === Separator.HardLine) ||
      ((separator === Separator.SoftLine || separator === Separator.HardLine) && afterNext2 === Separator.JsxWhitespace) ||
      (separator === Separator.JsxWhitespace && afterNext2 === Separator.JsxWhitespace) ||
      (separator === Separator.SoftLine && afterNext2 === Separator.HardLine) ||
      (separator === Separator.HardLine && afterNext2 === Separator.SoftLine)
    ) {
      if (kept.length > 0) kept.pop();
    } else if (separator === Separator.JsxWhitespace && (afterNext2 === Separator.SoftLine || afterNext2 === Separator.HardLine)) {
      if (kept.length > 0) kept.pop();
      if (kept.length > 0) kept.pop();
      kept.push(part);
    } else {
      kept.push(part);
    }
  }
  reversePart(kept.room, 0, kept.length);
  let keptParts = kept.all();
  while (keptParts.length >= 1) {
    const last = keptParts[keptParts.length - 1];
    const rest = subarray(keptParts, 0, keptParts.length - 1);
    if (!partIsEmptyContentOrAnyLine(last, isMdxBlock)) break;
    keptParts = rest;
  }
  while (keptParts.length >= 2) {
    const first = keptParts[0];
    const second = keptParts[1];
    const rest = subarray(keptParts, 2);
    if (!partIsEmptyContentOrAnyLine(first, isMdxBlock)) break;
    if (!partIsEmptyContentOrAnyLine(second, isMdxBlock)) break;
    keptParts = rest;
  }
  return vecCopied<Part>(keptParts, 384);
}

/** `{/* prettier-ignore * /}`. `emptyExpression` is the content of the braces. */
function hasIgnoreComment(emptyExpression: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const comments = f.comments();
  const iterator = pinned(comments.ofNode({ kind: AstNodesKind.JSXEmptyExpression, value: emptyExpression }).dangling.iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (comments.isSuppressionComment(next)) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * ```jsx
 * {/* prettier-ignore * /}
 *
 * <b   c />
 * ```
 *
 * Prettier copies the element. oxfmt formats it.
 */
function emptyLineEndsIgnoreComment(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** Formats `jsx`'s children. `forcedBreak` means they're already known to go on their own lines. */
export function formatChildren(jsx: Jsx, forcedBreak: boolean, isMdxBlock: boolean, f: Pinned<IrFormatterFormatter>): FormatChildrenResult {
  const comments = f.comments();
  const source = f.sourceText();
  const iterator = pinned(jsx.childrenWithWhitespace());
  const tag = jsx.tag();
  const holds = tag !== null && isText(tag.text(), "fbt");
  const all = pinned(new Vec<Child<Expr>>());
  for (let child = iterator.next(); child !== null; child = iterator.next()) {
    let child2: Child<Expr>;
    switch (child.kind) {
      case JsxChildKind.Whitespace: {
        const span = child.value;
        child2 = { kind: ChildKind.Text, value: sourceTextTextFor(source, span) };
        break;
      }
      case JsxChildKind.Expr: {
        const e = child.value;
        if (e.isJsxText()) {
          child2 = { kind: ChildKind.Text, value: e.text() };
          break;
        }
        if (isWhitespaceJsxExpression(child.value, comments)) {
          child2 = { kind: ChildKind.Text, value: letters(" ") };
          break;
        }
        child2 = { kind: ChildKind.Node, value: child.value };
        break;
      }
    }
    all.push(child2);
  }
  const children = pinned(Children.new(all.all(), holds, isMdxBlock, f.options().flavor));
  const meta = pinned(children.meta.copy());
  let forcedBreak2: boolean = forcedBreak || meta.containsTag || meta.containsMultipleExpressions;
  if (children.parts.length === 1) {
    const itemsOf = children.itemsOf(children.parts.room[0]);
    if (itemsOf.length === 1) {
      const item = itemsOf[0];
      if (!isMdxBlock) {
        return { kind: FormatChildrenResultKind.SingleChild, value: new FormatSingleChild(item, forcedBreak2, jsx.openingSpan().start) };
      }
    }
  }
  const flat = pinned(new FlatBuilder(f.takeVec(), forcedBreak2));
  const multiline = MultilineBuilder.new(meta.containsText, f);
  // True if the last child that isn't whitespace with a line break is `{/* prettier-ignore */}`.
  let isAfterIgnoreComment: boolean = false;
  const parts = children.parts.all();
  for (let index = 0; index < parts.length; index++) {
    const part = parts[index];
    if (part.kind !== PartKind.Separator) {
      for (const item of children.itemsOf(part)) {
        if (item.kind === ItemKind.Word) {
          const word = item.value;
          isAfterIgnoreComment = false;
          const word2 = textWithoutWhitespace(word);
          flat.write(f2 => word2.fmt(f2), f);
          multiline.writeContent(f2 => word2.fmt(f2), f);
          continue;
        }
        const node2 = item.value;
        const node: FormatJsxChild = new FormatJsxChild(node2);
        // Prettier applies it to an element or a fragment only. oxfmt also applies it to `{e}`.
        const isSuppressed = isAfterIgnoreComment && (node.value.kind().kind === ExprKindTag.Jsx || children.isOxfmt);
        isAfterIgnoreComment = node.value.kind().kind === ExprKindTag.Missing && hasIgnoreComment(node.value, f);
        const formatNode = (f2: Pinned<IrFormatterFormatter>): void => {
          if (isSuppressed) {
            new FormatSuppressedNode(node.span()).fmt(f2);
            return;
          }
          node.fmt(f2);
        };
        if (forcedBreak2) {
          multiline.writeContent(formatNode, f);
        } else {
          const element = f.internWith(formatNode);
          if (element !== null) {
            forcedBreak2 = formatElementWillBreak(element, f);
            flat.disabled = forcedBreak2;
            flat.write(f2 => f2.writeElement(element), f);
            multiline.writeContent(f2 => f2.writeElement(element), f);
          }
        }
      }
      continue;
    }
    const separator = part.value;
    flat.write(f2 => separatorFmt(separator, f2), f);
    const n = 1 as usize;
    let childListPart: Part | null;
    if (index >= n) {
      const at = index - n;
      childListPart = at < parts.length ? parts[at] : null;
    } else {
      childListPart = null;
    }
    let isAfterLineBreak: boolean = childListPart !== null && partIsEmptyContent(childListPart);
    if (isAfterLineBreak) {
      const n = 2 as usize;
      let part: Part | null;
      if (index >= n) {
        const at = index - n;
        part = at < parts.length ? parts[at] : null;
      } else {
        part = null;
      }
      isAfterLineBreak = part !== null && equalsPart(part, { kind: PartKind.Separator, value: Separator.HardLine });
    }
    if (separator === Separator.JsxWhitespace) {
      isAfterIgnoreComment = false;
      if (index === 1) {
        const n = 1 as usize;
        let childListPart: Part | null;
        if (index >= n) {
          const at = index - n;
          childListPart = at < parts.length ? parts[at] : null;
        } else {
          childListPart = null;
        }
        if (childListPart !== null && partIsEmptyContent(childListPart)) {
          if (parts.length === 2) {
            // The whitespace is the only child.
            multiline.writeContent(f2 => new JsxRawSpace().fmt(f2), f);
          } else {
            multiline.writeSeparator(f2 => {
              write(f2, new JsxRawSpace(), hardLineBreak());
            }, f);
          }
          continue;
        }
      }
      const isLast = index + 1 === parts.length;
      if (isLast || isAfterLineBreak) {
        multiline.writeContent(f2 => new JsxRawSpace().fmt(f2), f);
        continue;
      }
    }
    if (separator === Separator.HardLine) {
      forcedBreak2 = true;
      flat.disabled = true;
    }
    const x = separator === Separator.HardLine && isAfterLineBreak;
    if (x) {
      // The printer collapses two line breaks in a row into one, so print an empty line.
      isAfterIgnoreComment &&= !emptyLineEndsIgnoreComment(f);
      multiline.writeSeparator(f2 => emptyLine().fmt(f2), f);
    } else if (!x && isMdxBlock && separator === Separator.JsxWhitespace) {
      multiline.writeSeparator(f2 => separatorFmt(Separator.Line, f2), f);
    } else {
      multiline.writeSeparator(f2 => separatorFmt(separator, f2), f);
    }
  }
  const flatChildren = flat.finish(f);
  const expandedChildren = multiline.finish(jsx.openingSpan().start, f);
  if (forcedBreak2) return { kind: FormatChildrenResultKind.ForceMultiline, value: expandedChildren };
  return { kind: FormatChildrenResultKind.BestFitting, flatChildren, expandedChildren };
}

export const enum FormatChildrenResultKind {
  /** The children go on their own lines. */
  ForceMultiline,
  /** The children go on the tags' line if that fits. */
  BestFitting,
  /** Exactly one child and nothing else. It isn't formatted yet. */
  SingleChild,
}
export type FormatChildrenResult =
  | { readonly kind: FormatChildrenResultKind.ForceMultiline; readonly value: FormatMultilineChildren }
  | {
      readonly kind: FormatChildrenResultKind.BestFitting;
      readonly flatChildren: FormatFlatChildren;
      readonly expandedChildren: FormatMultilineChildren;
    }
  | { readonly kind: FormatChildrenResultKind.SingleChild; readonly value: FormatSingleChild };

/** The children's layout when they're on their own lines: Prettier's `multilineChildren`. */
class MultilineBuilder implements Value {
  constructor(
    /** With text, each line gets as many children as fit. Without text, each child is on its own line. */
    readonly isFill: boolean,
    readonly result: Pinned<Vec<FormatElement>>,
  ) {}

  static new(isFill: boolean, f: Pinned<IrFormatterFormatter>): MultilineBuilder {
    const result = f.takeVec();
    if (isFill) result.push({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartEntry } });
    return new MultilineBuilder(isFill, result);
  }

  /** Appends to the content after the last separator. */
  writeContent(content: Writes, f: Pinned<IrFormatterFormatter>): void {
    "use inline";
    f.writeInto(this.result, content);
  }

  writeSeparator(separator: Writes, f: Pinned<IrFormatterFormatter>): void {
    "use inline";
    if (this.isFill) {
      this.result.push({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndEntry } });
      this.result.push({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartEntry } });
    }
    f.writeInto(this.result, separator);
    if (this.isFill) {
      this.result.push({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndEntry } });
      this.result.push({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartEntry } });
    }
  }

  finish(element: u32, f: Pinned<IrFormatterFormatter>): FormatMultilineChildren {
    if (this.isFill) this.result.push({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndEntry } });
    const elements = f.internSlice(this.result.all());
    f.recycleVec(this.result);
    return new FormatMultilineChildren(this.isFill, elements, element);
  }
}

export class FormatMultilineChildren implements Value {
  constructor(
    readonly isFill: boolean,
    readonly elements: FormatElement | null,
    /** The start of the element that owns the children. */
    readonly element: u32,
  ) {}

  /** Prettier's `content`. */
  fmtContent(f: Pinned<IrFormatterFormatter>): void {
    let start: Tag;
    let end: Tag;
    if (this.isFill) {
      start = { kind: TagKind.StartFill };
      end = { kind: TagKind.EndFill };
    } else {
      start = { kind: TagKind.StartGroup, value: Group.new().withWithMode(GroupMode.Expand) };
      end = { kind: TagKind.EndGroup };
    }
    f.writeElement({ kind: FormatElementKind.Tag, value: start });
    const elements = this.elements;
    if (elements !== null) f.writeElement(elements);
    f.writeElement({ kind: FormatElementKind.Tag, value: end });
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    if (this.elements === null) {
      // The line break after the opening tag and the one before the closing tag.
      write(f, hardLineBreak(), emptyLine());
      return;
    }
    const formatInner = (f2: Pinned<IrFormatterFormatter>): void => {
      this.fmtContent(f2);
    };
    const formatInner2 = (f2: Pinned<IrFormatterFormatter>): void => {
      withJsxChildrenMarks(this.element, false, f2, f3 => {
        formatInner(f3);
      });
    };
    inBlockIndent(f, formatInner2);
  }
}

/** The children's layout when they're on the tags' line. */
class FlatBuilder implements Value {
  constructor(
    readonly result: Pinned<Vec<FormatElement>>,
    /** This layout is already ruled out. */
    public disabled: boolean,
  ) {}

  write(this: Pinned<FlatBuilder>, content: Writes, f: Pinned<IrFormatterFormatter>): void {
    "use inline";
    if (!this.disabled) f.writeInto(this.result, content);
  }

  finish(this: Pinned<FlatBuilder>, f: Pinned<IrFormatterFormatter>): FormatFlatChildren {
    "use inline";
    const elements = this.disabled ? null : f.internSlice(this.result.all());
    f.recycleVec(this.result);
    return new FormatFlatChildren(elements);
  }
}

export class FormatFlatChildren implements Value {
  constructor(readonly elements: FormatElement | null) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const elements = this.elements;
    if (elements !== null) f.writeElement(elements);
  }
}

/**
 * With only one child, a group with line breaks around the child has the same effect as Prettier's choice between the
 * two layouts.
 */
export class FormatSingleChild implements Value {
  constructor(
    readonly item: Item<Expr>,
    readonly forcedBreak: boolean,
    /** The start of the element that owns the child. */
    readonly element: u32,
  ) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const formatInner = (f2: Pinned<IrFormatterFormatter>): void => {
      withJsxChildrenMarks(this.element, !this.forcedBreak, f2, f3 => {
        const item = this.item;
        if (item.kind === ItemKind.Word) {
          const word = item.value;
          textWithoutWhitespace(word).fmt(f3);
          return;
        }
        const node = item.value;
        new FormatJsxChild(node).fmt(f3);
      });
    };
    if (this.forcedBreak) {
      inBlockIndent(f, formatInner);
      return;
    }
    inSoftBlockIndent(f, formatInner);
  }
}
