"use on demand";
"use among threads";
import { Buf, stripPrefix, trimAsciiEnd, trimAsciiStart } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isAsciiDigit, isAsciiLower, isText, startsWithText } from "../../../rust/bytes.ts";
import { USIZE_MAX, holdsFor, isSomeAnd } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { contains, containsChar, indexOfCharUsize, split } from "../../bun-core/string/immutable.ts";
import { trimJsWhitespace, trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import {
  type Attribute,
  Children,
  FLAGS_HAS_DANGLING_SPACES,
  FLAGS_HAS_END_SPAN,
  FLAGS_HAS_EXPLICIT_NAMESPACE,
  FLAGS_HAS_LEADING_SPACES,
  FLAGS_HAS_TRAILING_SPACES,
  FLAGS_IS_COMPLETE,
  FLAGS_IS_SELF_CLOSING,
  FLAGS_IS_TRAILING_SPACE_SENSITIVE,
  Kind,
  NONE,
  type Node,
  type StartTagComment,
  some,
} from "./ast.ts";
import { Display, cssDisplayOfTag, displayFromName, displayIsBlockLike, isPreTag } from "./data.ts";
import { type Options, ParserKind } from "./index.ts";
import type { Span } from "./lexer.ts";
import { HtmlWhitespaceSensitivity } from "../options.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";

/**
 * The first half of `htmlWhitespace.dedentString(text)`: returns how many bytes to remove from the start of every
 * line.
 */
export function minIndentation(text: Bytes): usize {
  let minIndentation2: usize = USIZE_MAX;
  const iterator = split(text, letters("\n"));
  for (let line: Bytes | null = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
    if (line.length === 0) continue;
    const indentation = line.length - trimAsciiStart(line).length;
    if (indentation === 0) return 0;
    if (line.length !== indentation) minIndentation2 = Math.min(minIndentation2, indentation);
  }
  if (minIndentation2 === USIZE_MAX) return 0;
  return minIndentation2;
}

/** `htmlWhitespace.dedentString(text)` */
export function dedentString(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  const indentation = minIndentation(text);
  if (indentation === 0) return { kind: CowKind.Borrowed, value: text };
  const result = pinned(new Buf(text.length));
  const iterator = split(text, letters("\n"));
  let count = 0;
  for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
    const i = count++;
    if (i > 0) result.push(10);
    result.add(indentation <= line.length ? cut(line, indentation) : NOTHING);
  }
  return { kind: CowKind.Owned, value: result };
}

/** `htmlTrimPreserveIndentation` */
export function htmlTrimPreserveIndentation(text: Bytes): Bytes {
  // `.replaceAll(/^[\t\f\r ]*\n/g, "")`: without the `m` flag, it removes one line at most.
  const text2 = trimAsciiEnd(text);
  let count = 0;
  for (const item of text2) {
    if (!(item === 9 || item === 12 || item === 13 || item === 32)) break;
    count++;
  }
  if (count < text2.length && text2[count] === 10) return cut(text2, count + 1);
  return text2;
}

/** `isUnknownNamespace` */
export function isUnknownNamespace(node: Pinned<Node>): boolean {
  "use inline";
  if (!(node.kind === Kind.Element && !node.has(FLAGS_HAS_EXPLICIT_NAMESPACE))) return false;
  const namespace = node.namespace;
  return !(isText(namespace, "html") || isText(namespace, "svg"));
}

/** `isTextLikeNode` */
export function isTextLike(node: Pinned<Node>): boolean {
  "use inline";
  const kind = node.kind;
  if (kind === Kind.Text || kind === Kind.Comment) return true;
  return false;
}

/** `isPreLikeNode` and `isIndentationSensitiveNode` */
export function isPreLike(node: Pinned<Node>): boolean {
  return node.kind === Kind.Element && (node.namespace.length === 0 || isUnknownNamespace(node)) && isPreTag(cowDeref_U8s(node.name));
}

/** `isScriptLikeTag` */
export function isScriptLikeTag(node: Pinned<Node>, options: Pinned<Options>): boolean {
  if (node.kind !== Kind.Element) return false;
  const all = cowDeref_U8s(node.name);
  if (isText(all, "script") || isText(all, "style")) {
    const namespace = node.namespace;
    return namespace.length === 0 || isText(namespace, "svg") || isUnknownNamespace(node);
  }
  if (isText(all, "mj-style")) return node.namespace.length === 0 && options.parser.kind === ParserKind.Mjml;
  return false;
}

/** `isPrettierIgnore` */
function isPrettierIgnore(node: Pinned<Node>): boolean {
  return node.kind === Kind.Comment && isText(trimJsWhitespace(cowDeref_U8s(node.value)), "prettier-ignore");
}

/** `unescapeQuoteEntities` */
export function unescapeQuoteEntities(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (!contains(text, letters("&apos;")) && !contains(text, letters("&quot;"))) return { kind: CowKind.Borrowed, value: text };
  const result = pinned(new Buf(text.length));
  let rest = text;
  for (;;) {
    const at = indexOfCharUsize(rest, ch("&"));
    if (at === null) break;
    result.add(cut(rest, 0, at));
    rest = cut(rest, at);
    const after = stripPrefix(rest, "&apos;");
    if (after !== null) {
      result.push(ch("'"));
      rest = after;
    } else {
      const after = stripPrefix(rest, "&quot;");
      if (after !== null) {
        result.push(ch('"'));
        rest = after;
      } else {
        result.push(ch("&"));
        rest = cut(rest, 1);
      }
    }
  }
  result.add(rest);
  return { kind: CowKind.Owned, value: result };
}

/** `/^PRETTIER_HTML_PLACEHOLDER_\d+_\d+_IN_JS$/.test(value)` */
export function isPlaceholderInJs(value: Bytes): boolean {
  const f = (): boolean | null => {
    const rest = stripPrefix(value, "PRETTIER_HTML_PLACEHOLDER_");
    if (rest === null) return null;
    let count = 0;
    for (const item of rest) {
      if (!isAsciiDigit(item)) break;
      count++;
    }
    if (count <= 0) return null;
    const rest2 = stripPrefix(cut(rest, count), "_");
    if (rest2 === null) return null;
    let count2 = 0;
    for (const item of rest2) {
      if (!isAsciiDigit(item)) break;
      count2++;
    }
    if (count2 <= 0) return null;
    return isText(cut(rest2, count2), "_IN_JS");
  };
  return f() ?? false;
}

/** `shouldUnquoteAttributeValue` */
export function shouldUnquoteAttributeValue(attr: Pinned<Attribute>, options: Pinned<Options>): boolean {
  const { valueSpan: span, value } = attr;
  if (!(span !== null && value !== null)) return false;
  // `isAttributeValueQuoted`
  if (span.len() === value.length + 2) return false;
  return isPlaceholderInJs(value) || (options.parser.kind === ParserKind.Lwc && startsWithText(value, "{") && endsWithText(value, "}"));
}

/** `preferHardlineAsSurroundingSpaces` */
function preferHardlineAsSurroundingSpaces(node: Pinned<Node>): boolean {
  const kind = node.kind;
  if (kind === Kind.IeConditionalComment || kind === Kind.Comment) return true;
  if (kind === Kind.Element) {
    const all = cowDeref_U8s(node.name);
    if (isText(all, "script") || isText(all, "select")) return true;
    return false;
  }
  return false;
}

function isTextOrInterpolation(node: Pinned<Node>): boolean {
  "use inline";
  const kind = node.kind;
  if (kind === Kind.Text || kind === Kind.Interpolation) return true;
  return false;
}

/** Returns how many lines the start of `second` is below the end of `first`, capped at two. */
function linesBetween(options: Pinned<Options>, first: Span, second: Span): usize {
  if (!(first.end <= second.start && second.start <= options.originalText.length)) return 0;
  const between = cut(options.originalText, first.end, second.start);
  const firstIndexOfCharUsize = indexOfCharUsize(between, 10);
  if (firstIndexOfCharUsize === null) return 0;
  return 1 + bitOf(containsChar(cut(between, firstIndexOfCharUsize + 1), 10));
}

export class Tree implements Value {
  constructor(
    readonly nodes: Inline<Pinned<Records<Node>>>,
    readonly attrs: Inline<Pinned<Records<Attribute>>>,
    readonly startTagComments: Inline<Pinned<Vec<StartTagComment>>>,
    public root: u32,
  ) {}

  nodeAt(this: Pinned<Tree>, id: u32 | null): Pinned<Node> | null {
    return id !== null ? this.nodes.room[id] : null;
  }

  parentOf(this: Pinned<Tree>, id: u32): Pinned<Node> | null {
    return this.nodeAt(this.parent(id));
  }

  prevOf(this: Pinned<Tree>, id: u32): Pinned<Node> | null {
    return this.nodeAt(this.prev(id));
  }

  nextOf(this: Pinned<Tree>, id: u32): Pinned<Node> | null {
    return this.nodeAt(this.next(id));
  }

  /** `hasPrettierIgnore` */
  hasPrettierIgnore(this: Pinned<Tree>, id: u32): boolean {
    const node = this.prevOf(id);
    return node !== null && isPrettierIgnore(node);
  }

  /** `isVueSfcBlock` */
  isVueSfcBlock(this: Pinned<Tree>, id: u32, options: Pinned<Options>): boolean {
    const holds =
      options.parser.kind === ParserKind.Vue &&
      this.nodes.room[id].kind === Kind.Element &&
      isSomeAnd(this.parentOf(id), parentOf => parentOf.kind === Kind.Root);
    return (
      holds && !(this.nodes.room[id].namespace.length === 0 && eqIgnoreAsciiCase(cowDeref_U8s(this.nodes.room[id].name), letters("html")))
    );
  }

  /** `isVueCustomBlock` */
  isVueCustomBlock(this: Pinned<Tree>, id: u32, options: Pinned<Options>): boolean {
    const holds =
      this.isVueSfcBlock(id, options) &&
      !(
        this.nodes.room[id].namespace.length === 0 &&
        holdsFor(cowDeref_U8s(this.nodes.room[id].name), all => isText(all, "template") || isText(all, "style") || isText(all, "script"))
      );
    return holds;
  }

  /** `isVueNonHtmlBlock` */
  isVueNonHtmlBlock(this: Pinned<Tree>, id: u32, options: Pinned<Options>): boolean {
    return (
      this.isVueSfcBlock(id, options) &&
      (this.isVueCustomBlock(id, options) || isSomeAnd(this.attributeValue(id, letters("lang")), bytes => !isText(bytes, "html")))
    );
  }

  /** `isVueScriptTag` */
  isVueScriptTag(this: Pinned<Tree>, id: u32, options: Pinned<Options>): boolean {
    "use inline";
    return this.isVueSfcBlock(id, options) && isText(cowDeref_U8s(this.nodes.room[id].name), "script");
  }

  static default(): Tree {
    "use inline";
    return new Tree(/* nodes */ new Records<Node>(), /* attrs */ new Records<Attribute>(), new Vec<StartTagComment>(), /* root */ 0);
  }

  /** `shouldPreserveContent`. Call it once nothing in `id` changes anymore. It looks at all children. */
  shouldPreserveContent(this: Pinned<Tree>, id: u32, options: Pinned<Options>): boolean {
    const node = this.nodes.room[id];
    if (node.kind === Kind.IeConditionalComment) {
      // An element that isn't closed inside the comment, or contents that couldn't be parsed.
      const last = this.nodeAt(this.lastChild(id));
      if (last !== null && !last.has(FLAGS_IS_SELF_CLOSING) && !last.has(FLAGS_HAS_END_SPAN)) return true;
      if (!node.has(FLAGS_IS_COMPLETE)) return true;
    }
    if (isPreLike(node)) {
      const iterator = pinned(this.children(id));
      let found: boolean = false;
      for (let next: u32 | null = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        if (!isTextOrInterpolation(this.nodes.room[next])) {
          found = true;
          break;
        }
      }
      if (found) return true;
    }
    // Whitespace-only content of a `<pre>` is rendered, and in a `<textarea>` it's the value. Prettier collapses it
    // to one space or removes it.
    if (isPreLike(node) && node.has(FLAGS_HAS_DANGLING_SPACES | FLAGS_HAS_END_SPAN)) return true;
    return this.isVueNonHtmlBlock(id, options) && !isScriptLikeTag(node, options);
  }

  /** `isWhitespaceSensitiveNode` */
  isWhitespaceSensitive(this: Pinned<Tree>, id: u32, options: Pinned<Options>): boolean {
    "use inline";
    const node = this.nodes.room[id];
    return isScriptLikeTag(node, options) || node.kind === Kind.Interpolation || isPreLike(node);
  }

  /**
   * The shared part of `isLeadingSpaceSensitiveNode` and `isTrailingSpaceSensitiveNode`. `neighbor` is the sibling
   * on the side in question.
   */
  isSpaceSensitive(this: Pinned<Tree>, id: u32, neighbor: Pinned<Node> | null, options: Pinned<Options>): boolean {
    const node = this.nodes.room[id];
    const kind = node.kind;
    if (kind === Kind.FrontMatter || kind === Kind.AngularControlFlowBlock) return false;
    if (isTextOrInterpolation(node) && neighbor !== null && isTextOrInterpolation(neighbor)) return true;
    const parentId = this.parent(id);
    if (parentId === null) return false;
    const parent = this.nodes.room[parentId];
    if (parent.cssDisplay === Display.None) return false;
    if (isPreLike(parent)) return true;
    if (neighbor === null)
      return !(
        parent.kind === Kind.Root ||
        isPreLike(node) ||
        isScriptLikeTag(parent, options) ||
        this.isVueCustomBlock(parentId, options) ||
        displayIsBlockLike(parent.cssDisplay) ||
        (parent.cssDisplay as Display) === Display.InlineBlock
      );
    return !displayIsBlockLike(neighbor.cssDisplay);
  }

  add(this: Pinned<Tree>, node: Pinned<Node>): u32 {
    "use inline";
    this.nodes.push(node);
    return (this.nodes.length - 1) >>> 0;
  }

  parent(this: Pinned<Tree>, id: u32): u32 | null {
    return some(this.nodes.room[id].parent);
  }

  prev(this: Pinned<Tree>, id: u32): u32 | null {
    return some(this.nodes.room[id].prev);
  }

  next(this: Pinned<Tree>, id: u32): u32 | null {
    return some(this.nodes.room[id].next);
  }

  firstChild(this: Pinned<Tree>, id: u32): u32 | null {
    return some(this.nodes.room[id].firstChild);
  }

  lastChild(this: Pinned<Tree>, id: u32): u32 | null {
    return some(this.nodes.room[id].lastChild);
  }

  /** `isLeadingSpaceSensitiveNode` */
  isLeadingSpaceSensitive(this: Pinned<Tree>, id: u32, options: Pinned<Options>): boolean {
    const prev = this.prevOf(id);
    const isSensitive = this.isSpaceSensitive(id, prev, options);
    if (isSensitive && prev === null) {
      const parent = this.parentOf(id);
      if (parent !== null && parent.kind === Kind.Element && parent.tagDefinition.ignoreFirstLf)
        return this.nodes.room[id].kind === Kind.Interpolation;
    }
    return isSensitive;
  }

  parameters(this: Pinned<Tree>, id: u32): u32 | null {
    return some(this.nodes.room[id].parameters);
  }

  setParameters(this: Pinned<Tree>, id: u32, parameters: u32): void {
    "use inline";
    this.nodes.room[id].parameters = parameters;
    this.nodes.room[parameters].parent = id;
  }

  hasChildren(this: Pinned<Tree>, id: u32): boolean {
    return this.nodes.room[id].firstChild !== NONE;
  }

  /** Returns the child of `id` if there's exactly one. */
  onlyChild(this: Pinned<Tree>, id: u32): u32 | null {
    "use inline";
    const node = this.nodes.room[id];
    const some2 = some(node.firstChild);
    return some2 !== null && some2 === node.lastChild ? some2 : null;
  }

  /** `isTrailingSpaceSensitiveNode` */
  isTrailingSpaceSensitive(this: Pinned<Tree>, id: u32, options: Pinned<Options>): boolean {
    return this.isSpaceSensitive(id, this.nextOf(id), options);
  }

  children(this: Pinned<Tree>, id: u32): Children {
    return new Children(this, this.nodes.room[id].firstChild);
  }

  /** `isDanglingSpaceSensitiveNode` */
  isDanglingSpaceSensitive(this: Pinned<Tree>, id: u32, options: Pinned<Options>): boolean {
    const node = this.nodes.room[id];
    return !displayIsBlockLike(node.cssDisplay) && node.cssDisplay !== Display.InlineBlock && !isScriptLikeTag(node, options);
  }

  withAttrs(this: Pinned<Tree>, id: u32): Lasting<Attribute[]> {
    "use inline";
    const [start, end] = this.nodes.room[id].attrs;
    return start <= end && end <= this.attrs.length ? subarray(this.attrs.room, start, end) : [];
  }

  /** `forceNextEmptyLine` */
  forceNextEmptyLine(this: Pinned<Tree>, id: u32, options: Pinned<Options>): boolean {
    if (this.nodes.room[id].kind === Kind.FrontMatter) return true;
    const nextOf = this.nextOf(id);
    return nextOf !== null && linesBetween(options, this.nodes.room[id].span, nextOf.span) > 1;
  }

  withStartTagComments(this: Pinned<Tree>, id: u32): Lasting<StartTagComment[]> {
    "use inline";
    const [start, end] = this.nodes.room[id].startTagComments;
    return start <= end && end <= this.startTagComments.length ? subarray(this.startTagComments.room, start, end) : [];
  }

  /** `hasNonTextChild` */
  hasNonTextChild(this: Pinned<Tree>, id: u32): boolean {
    if (!this.nodes.room[id].hasChildrenProperty()) return false;
    const iterator = pinned(this.children(id));
    let found: boolean = false;
    for (let next: u32 | null = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (this.nodes.room[next].kind !== Kind.Text) {
        found = true;
        break;
      }
    }
    return found;
  }

  /** Makes `child`, which must be detached, the last child of `parent`. */
  appendChild(this: Pinned<Tree>, parent: u32, child: u32): void {
    const last = this.nodes.room[parent].lastChild;
    const node = this.nodes.room[child];
    node.parent = parent;
    node.prev = last;
    node.next = NONE;
    this.nodes.room[parent].lastChild = child;
    const lastSome = some(last);
    if (lastSome !== null) {
      this.nodes.room[lastSome].next = child;
      return;
    }
    this.nodes.room[parent].firstChild = child;
  }

  /** `forceBreakContent` */
  forceBreakContent(this: Pinned<Tree>, id: u32, options: Pinned<Options>): boolean {
    const node = this.nodes.room[id];
    if (this.forceBreakChildren(id)) return true;
    if (node.kind === Kind.Element && this.hasChildren(id)) {
      const all = cowDeref_U8s(node.name);
      if (isText(all, "body") || isText(all, "script") || isText(all, "style")) return true;
      const iterator = pinned(this.children(id));
      let found: boolean = false;
      for (let next: u32 | null = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        if (this.hasNonTextChild(next)) {
          found = true;
          break;
        }
      }
      if (found) return true;
    }
    const only = this.onlyChild(id);
    return (
      only !== null &&
      this.nodes.room[only].kind !== Kind.Text &&
      this.hasLeadingLineBreak(only, options) &&
      (!this.nodes.room[only].has(FLAGS_IS_TRAILING_SPACE_SENSITIVE) || this.hasTrailingLineBreak(only, options))
    );
  }

  /** Inserts `added`, which must be detached, before `target`. */
  insertBefore(this: Pinned<Tree>, target: u32, added: u32): void {
    const parent = this.nodes.room[target].parent;
    const prev = this.nodes.room[target].prev;
    const node = this.nodes.room[added];
    node.parent = parent;
    node.prev = prev;
    node.next = target;
    this.nodes.room[target].prev = added;
    const prev2 = some(prev);
    if (prev2 !== null) {
      this.nodes.room[prev2].next = added;
      return;
    }
    const parent2 = some(parent);
    if (parent2 !== null) this.nodes.room[parent2].firstChild = added;
  }

  /** `forceBreakChildren` */
  forceBreakChildren(this: Pinned<Tree>, id: u32): boolean {
    const node = this.nodes.room[id];
    if (!(node.kind === Kind.Element && this.hasChildren(id))) return false;
    const all = cowDeref_U8s(node.name);
    return (
      isText(all, "html") ||
      isText(all, "head") ||
      isText(all, "ul") ||
      isText(all, "ol") ||
      isText(all, "select") ||
      node.cssDisplay === Display.Table
    );
  }

  /** Detaches `child` from its parent. */
  remove(this: Pinned<Tree>, child: u32): void {
    const node = this.nodes.room[child];
    const { parent, prev, next } = node;
    node.parent = NONE;
    node.prev = NONE;
    node.next = NONE;
    const prev2 = some(prev);
    if (prev2 !== null) {
      this.nodes.room[prev2].next = next;
    } else {
      const parent2 = some(parent);
      if (parent2 !== null) this.nodes.room[parent2].firstChild = next;
    }
    const nextSome = some(next);
    if (nextSome !== null) {
      this.nodes.room[nextSome].prev = prev;
      return;
    }
    const parent2 = some(parent);
    if (parent2 !== null) this.nodes.room[parent2].lastChild = prev;
  }

  /** `preferHardlineAsLeadingSpaces` */
  preferHardlineAsLeadingSpaces(this: Pinned<Tree>, id: u32, options: Pinned<Options>): boolean {
    const holds =
      preferHardlineAsSurroundingSpaces(this.nodes.room[id]) ||
      isSomeAnd(this.prev(id), prev => this.preferHardlineAsTrailingSpaces(prev, options));
    return holds || this.hasSurroundingLineBreak(id, options);
  }

  preferHardlineAsTrailingSpaces(this: Pinned<Tree>, id: u32, options: Pinned<Options>): boolean {
    return (
      preferHardlineAsSurroundingSpaces(this.nodes.room[id]) ||
      (this.nodes.room[id].kind === Kind.Element && this.nodes.room[id].isFullName(letters("br"))) ||
      this.hasSurroundingLineBreak(id, options)
    );
  }

  hasSurroundingLineBreak(this: Pinned<Tree>, id: u32, options: Pinned<Options>): boolean {
    "use inline";
    return this.hasLeadingLineBreak(id, options) && this.hasTrailingLineBreak(id, options);
  }

  /** Replaces `target` with `replacement`, which must be detached. */
  replace(this: Pinned<Tree>, target: u32, replacement: u32): void {
    "use inline";
    this.insertBefore(target, replacement);
    this.remove(target);
  }

  hasLeadingLineBreak(this: Pinned<Tree>, id: u32, options: Pinned<Options>): boolean {
    const node = this.nodes.room[id];
    if (!node.has(FLAGS_HAS_LEADING_SPACES)) return false;
    const prev = this.prevOf(id);
    const parent = this.parentOf(id);
    const holds =
      prev !== null
        ? linesBetween(options, prev.span, node.span) > 0
        : prev === null && parent !== null
          ? parent.kind === Kind.Root || isSomeAnd(parent.getStartSpan(), startSpan => linesBetween(options, startSpan, node.span) > 0)
          : false;
    return holds;
  }

  /** Detaches all children of `id`. They stay linked to each other as siblings. */
  clearChildren(this: Pinned<Tree>, id: u32): void {
    "use inline";
    const node = this.nodes.room[id];
    node.firstChild = NONE;
    node.lastChild = NONE;
  }

  /** `attrMap[name]`: `null` if there's no such attribute, `Some(None)` if it has no value. */
  attribute(this: Pinned<Tree>, id: u32, name: Bytes): Bytes | null | undefined {
    // The last attribute with that name wins.
    const all = this.withAttrs(id);
    let found: Pinned<Attribute> | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const item = all[i];
      if (item.isFullName(name)) {
        found = item;
        break;
      }
    }
    return found !== null ? found.value : undefined;
  }

  hasTrailingLineBreak(this: Pinned<Tree>, id: u32, options: Pinned<Options>): boolean {
    const node = this.nodes.room[id];
    if (!node.has(FLAGS_HAS_TRAILING_SPACES)) return false;
    const next = this.nextOf(id);
    const parent = this.parentOf(id);
    const holds =
      next !== null
        ? linesBetween(options, node.span, next.span) > 0
        : next === null && parent !== null
          ? parent.kind === Kind.Root || isSomeAnd(parent.getEndSpan(), endSpan => linesBetween(options, node.span, endSpan) > 0)
          : false;
    return holds;
  }

  /** `attrMap[name]`, if it's a non-empty string. */
  attributeValue(this: Pinned<Tree>, id: u32, name: Bytes): Bytes | null {
    "use inline";
    const attribute = this.attribute(id, name);
    const bytes = attribute !== undefined ? attribute : null;
    return bytes !== null && bytes.length !== 0 ? bytes : null;
  }

  /** `getLastDescendant` */
  lastDescendant(this: Pinned<Tree>, id: u32): u32 {
    "use inline";
    for (;;) {
      const last = this.lastChild(id);
      if (last === null) break;
      id = last;
    }
    return id;
  }

  /** `getNodeCssStyleDisplay`. `isInSvgForeignObject` is true if the node or one of its ancestors is one. */
  cssDisplay(this: Pinned<Tree>, id: u32, isInSvgForeignObject: boolean, options: Pinned<Options>): Display {
    if (this.isVueSfcBlock(id, options)) return Display.Block;
    const node = this.nodes.room[id];
    // `<!-- display: block -->`: `/^\s*display:\s*([a-z]+)\s*$/`
    const prev = this.prevOf(id);
    if (prev !== null && prev.kind === Kind.Comment) {
      const text = stripPrefix(trimJsWhitespace(cowDeref_U8s(prev.value)), "display:");
      if (text !== null) {
        const name = trimJsWhitespaceStart(text);
        if (name.length !== 0 && name.every(x => isAsciiLower(x))) return displayFromName(name);
      }
    }
    const isSvg = node.kind === Kind.Element && isText(node.namespace, "svg");
    if (isSvg && !isInSvgForeignObject) {
      if (isText(cowDeref_U8s(node.name), "svg")) return Display.InlineBlock;
      return Display.Block;
    }
    switch (options.format.htmlWhitespaceSensitivity) {
      case HtmlWhitespaceSensitivity.Strict:
        return Display.Inline;
      case HtmlWhitespaceSensitivity.Ignore:
        return Display.Block;
      default: {
        const isHtml = node.kind === Kind.Element && (node.namespace.length === 0 || isSvg || isUnknownNamespace(node));
        const display = isHtml ? cssDisplayOfTag(cowDeref_U8s(node.name)) : undefined;
        const display2 = display !== undefined ? display : null;
        return display2 ?? Display.Inline;
      }
    }
  }
}
