"use on demand";
"use among threads";
import { Buf, stripPrefix, stripPrefixBytes, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiDigit, isAsciiLower, isAsciiUpper, isSame, isText, lower } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { mappedBytes } from "../../../rust/rare.ts";
import { partitionPoint, pinned } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { indexOfCharUsize, split } from "../../bun-core/string/immutable.ts";
import { jsWhitespaceLen, trimJsWhitespace, trimJsWhitespaceEnd } from "../../bun-core/string/immutable/whitespace.ts";
import { sortSliceByKey } from "../../collections/index-sort.ts";
import { u32Cmp } from "../../common/answers.ts";
import { type Attribute, FLAGS_HAS_EXPLICIT_NAMESPACE, FLAGS_IS_COMPLETE, Kind, Node } from "./ast.ts";
import { DEFAULT_TAG_DEFINITION, isAttributeOfElement, isHtmlTag } from "./data.ts";
import { type SyntaxError, errorKindIsLexerError } from "./error.ts";
import { type Parser, ParserKind } from "./index.ts";
import { type LexedAttribute, Options as HtmlLexerOptions, Span } from "./lexer.ts";
import { Options as FormatHtmlParserOptions, type ParseResult, definitionOf, parse as parserParse } from "./parser.ts";
import { type Tree, isUnknownNamespace } from "./utilities.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";

export const enum ParseErrorKind {
  Syntax,
  NestedTooDeeply,
}
export type ParseError =
  { readonly kind: ParseErrorKind.Syntax; readonly value: SyntaxError } | { readonly kind: ParseErrorKind.NestedTooDeeply };

/** `ParseOptions` */
class ParseOptions implements Value {
  constructor(
    readonly name: Parser,
    readonly normalizeTagName: boolean,
    readonly normalizeAttributeName: boolean,
    readonly isTagNameCaseSensitive: boolean,
    readonly lexer: HtmlLexerOptions,
  ) {}
}

function parseOptions(parser: Parser): ParseOptions {
  const html = new ParseOptions(
    /* name */ { kind: ParserKind.Html },
    /* normalizeTagName */ true,
    /* normalizeAttributeName */ true,
    /* isTagNameCaseSensitive */ false,
    new HtmlLexerOptions(
      /* tokenizeAngularBlocks */ false,
      /* tokenizeLet */ false,
      /* canSelfClose */ true,
      /* allowHtmComponentClosingTags */ true,
      /* allowStartTagComments */ false,
    ),
  );
  const other = new ParseOptions(
    /* name */ parser,
    /* normalizeTagName */ false,
    /* normalizeAttributeName */ false,
    /* isTagNameCaseSensitive */ false,
    new HtmlLexerOptions(
      /* tokenizeAngularBlocks */ false,
      /* tokenizeLet */ false,
      /* canSelfClose */ true,
      /* allowHtmComponentClosingTags */ false,
      /* allowStartTagComments */ false,
    ),
  );
  switch (parser.kind) {
    case ParserKind.Html:
      return html;
    case ParserKind.Mjml:
      return new ParseOptions(
        /* name */ { kind: ParserKind.Mjml },
        html.normalizeTagName,
        html.normalizeAttributeName,
        html.isTagNameCaseSensitive,
        html.lexer,
      );
    case ParserKind.Angular:
      return new ParseOptions(
        other.name,
        other.normalizeTagName,
        other.normalizeAttributeName,
        other.isTagNameCaseSensitive,
        new HtmlLexerOptions(
          /* tokenizeAngularBlocks */ true,
          /* tokenizeLet */ true,
          other.lexer.canSelfClose,
          other.lexer.allowHtmComponentClosingTags,
          /* allowStartTagComments */ true,
        ),
      );
    case ParserKind.Vue:
      return new ParseOptions(
        other.name,
        other.normalizeTagName,
        other.normalizeAttributeName,
        /* isTagNameCaseSensitive */ true,
        other.lexer,
      );
    case ParserKind.Lwc:
      return new ParseOptions(
        other.name,
        other.normalizeTagName,
        other.normalizeAttributeName,
        other.isTagNameCaseSensitive,
        HtmlLexerOptions.default(),
      );
    case ParserKind.AngularExpression:
      // It isn't parsed as HTML.
      return other;
  }
}

function shouldParseAsRawTextInMjml(tagName: Bytes, hasParent: boolean, attrs: Lasting<LexedAttribute[]>): boolean {
  "use inline";
  if (isText(tagName, "mj-style") || isText(tagName, "mj-raw")) return true;
  return false;
}

function shouldParseAsRawTextInVue(tagName: Bytes, hasParent: boolean, attrs: Lasting<LexedAttribute[]>): boolean {
  if (!(!eqIgnoreAsciiCase(tagName, letters("html")) && !hasParent)) return false;
  if (!isText(tagName, "template")) return true;
  let found: boolean = false;
  for (const attr of attrs) {
    if (isText(attr.name, "lang")) {
      const value = attr.value;
      if (value !== null && !(isText(value, "html") || value.length === 0)) {
        found = true;
        break;
      }
    }
  }
  return found;
}

class Context implements Value {
  constructor(
    /** The text that's parsed, with the front matter replaced with spaces. */
    public text: Bytes,
    readonly tree: Pinned<Tree>,
    /** True if `parseVue` is the parsing function. The options can still be HTML's. */
    readonly isVue: boolean,
  ) {}

  angularHtmlParserParse(this: Pinned<Context>, range: Span, options: ParseOptions, decidesOnRawText: boolean): ParseResult {
    const name = options.name;
    const shouldParseAsRawText: ((a: Bytes, b: boolean, c: Lasting<LexedAttribute[]>) => boolean) | null = !decidesOnRawText
      ? null
      : name.kind === ParserKind.Mjml
        ? shouldParseAsRawTextInMjml
        : name.kind === ParserKind.Vue
          ? shouldParseAsRawTextInVue
          : null;
    const result = pinned(
      parserParse(
        this.tree,
        range.end <= this.text.length ? cut(this.text, 0, range.end) : this.text,
        range.start,
        new FormatHtmlParserOptions(options.lexer, options.isTagNameCaseSensitive, shouldParseAsRawText),
      ),
    );
    if (result.isNestedTooDeeply) throw new ThrownHtmlParseParseError({ kind: ParseErrorKind.NestedTooDeeply });
    return result.moved();
  }

  /** `parseHtml`. Returns a node whose children are the `rootNodes`. */
  parseHtml(this: Pinned<Context>, range: Span, options: ParseOptions): [ParseOptions, u32] {
    const result = pinned(this.angularHtmlParserParse(range, options, true));
    if (result.errors.length === 0) return [options, result.root];
    const error = result.errors.room[0];
    throw new ThrownHtmlParseParseError({ kind: ParseErrorKind.Syntax, value: error });
  }

  /** `parseVue` */
  parseVue(this: Pinned<Context>, range: Span, options: ParseOptions): [ParseOptions, u32] {
    const angularHtmlParserParse = pinned(this.angularHtmlParserParse(range, options, true));
    const { root, errors } = angularHtmlParserParse;
    // A top-level void element makes Prettier report the second result's errors.
    let reportsSecondResultErrors: boolean = false;
    const iterator = pinned(this.tree.children(root));
    let found: boolean = false;
    for (let id: u32 | null = iterator.iteratorNext(); id !== null; id = iterator.iteratorNext()) {
      const node = this.tree.nodes.room[id];
      const kind = node.kind;
      if (
        kind === Kind.DocType
          ? isText(cowDeref_U8s(node.value), "html")
          : kind === Kind.Element && node.namespace.length === 0 && eqIgnoreAsciiCase(cowDeref_U8s(node.name), letters("html"))
      ) {
        found = true;
        break;
      }
    }
    if (found) return this.parseHtml(range, parseOptions({ kind: ParserKind.Html }));
    let second: Pinned<ParseResult> | null = null;
    // The second result's first error, before the errors are sorted.
    let secondResultFirstError: SyntaxError | null = null;
    // The first top-level node of the second result that doesn't start before the current element.
    let candidate: u32 | null = null;
    let next: u32 | null = this.tree.firstChild(root);
    for (;;) {
      const id = next;
      if (id === null) break;
      next = this.tree.next(id);
      const node = this.tree.nodes.room[id];
      if (node.kind !== Kind.Element) continue;
      const endSpan = node.getEndSpan();
      const startSpan = node.startSpan;
      const isPlain2 = node.namespace.length === 0;
      const isVoid = isPlain2 && definitionOf(cowDeref_U8s(node.name), options.isTagNameCaseSensitive).isVoid;
      // `shouldParseVueRootNodeAsHtml`
      let isHtmlTemplate: boolean = isPlain2 && isText(cowDeref_U8s(node.name), "template");
      if (isHtmlTemplate) {
        const language =
          this.tree.withAttrs(id).find(item => item.namespace.length === 0 && isText(cowDeref_U8s(item.name), "lang")) ?? null;
        if (language !== null) {
          const valueSpan = language.valueSpan;
          const value = valueSpan !== null ? valueSpan.of(this.text) : NOTHING;
          let value2: Bytes;
          if (value.length >= 2 && (value[0] === ch('"') || value[0] === ch("'"))) {
            const inner = cut(value, 1, value.length - 1);
            value2 = inner;
          } else {
            value2 = value;
          }
          isHtmlTemplate = value2.length === 0 || isText(value2, "html");
        } else {
          isHtmlTemplate = true;
        }
      }
      if (!isVoid && !isHtmlTemplate) continue;
      let second3: Pinned<ParseResult>;
      if (second !== null) {
        second3 = second;
      } else {
        second = this.angularHtmlParserParse(range, options, false);
        secondResultFirstError = second.errors.length > 0 ? second.errors.room[0] : null;
        sortSliceByKey(second.errors.all(), it => it.at, u32Cmp);
        candidate = this.tree.firstChild(second.root);
        second3 = second;
      }
      if (isVoid) {
        reportsSecondResultErrors = true;
      } else {
        // Without an end tag, Prettier throws when it reads the end tag's span.
        const first = partitionPoint(second3.errors.room, 0, second3.errors.length, it => it.at <= startSpan.start);
        const all: Lasting<SyntaxError[]> =
          first <= second3.errors.length ? subarray(second3.errors.room, first, second3.errors.length) : [];
        let syntaxError: SyntaxError | null = null;
        for (const item of all) {
          if (!(endSpan === null || item.at < endSpan.end)) break;
          syntaxError = item;
          break;
        }
        const first2 = syntaxError;
        if (first2 !== null) {
          let syntaxError: SyntaxError | null = null;
          for (const item of all) {
            if (!(endSpan === null || item.at < endSpan.end)) break;
            if (errorKindIsLexerError(item.kind)) {
              syntaxError = item;
              break;
            }
          }
          const error = syntaxError ?? first2;
          throw new ThrownHtmlParseParseError({ kind: ParseErrorKind.Syntax, value: error });
        }
      }
      // `getElementWithSameLocation`. Both lists are in source order.
      for (;;) {
        if (!(candidate !== null && this.tree.nodes.room[candidate].span.start < startSpan.start)) break;
        candidate = this.tree.next(candidate);
      }
      const other = candidate;
      if (
        other !== null &&
        this.tree.nodes.room[other].kind === Kind.Element &&
        this.tree.nodes.room[other].startSpan.start === startSpan.start
      ) {
        candidate = this.tree.next(other);
        this.tree.remove(other);
        this.tree.replace(id, other);
      }
    }
    const error = reportsSecondResultErrors ? secondResultFirstError : errors.length > 0 ? errors.room[0] : null;
    if (error === null) return [options, root];
    throw new ThrownHtmlParseParseError({ kind: ParseErrorKind.Syntax, value: error });
  }

  /** `parse`, without the front matter. Returns a node whose children are the root's children. */
  parse(this: Pinned<Context>, range: Span, options: ParseOptions): u32 {
    let actualOptions: ParseOptions;
    let root: u32;
    if (this.isVue) {
      const vue = this.parseVue(range, options);
      actualOptions = vue[0];
      root = vue[1];
    } else {
      const html = this.parseHtml(range, options);
      actualOptions = html[0];
      root = html[1];
    }
    this.postprocess(root, actualOptions);
    return root;
  }

  /** The part of `postprocess` that handles `id` itself. */
  postprocessNode(this: Pinned<Context>, id: u32, options: ParseOptions): void {
    const text = this.text;
    switch (this.tree.nodes.room[id].kind) {
      case Kind.Element:
        this.postprocessElement(id, options);
        break;
      case Kind.Comment: {
        const node = this.tree.nodes.room[id];
        const source = node.span.of(text);
        const to = Math.max(source.length - 3, 0);
        node.value = { kind: CowKind.Borrowed, value: 4 <= to && to <= source.length ? cut(source, 4, to) : NOTHING } as Cow<
          Bytes,
          Pinned<Buf>
        >;
        this.parseIeConditionalComment(id, options);
        break;
      }
      case Kind.Text: {
        const node = this.tree.nodes.room[id];
        node.value = { kind: CowKind.Borrowed, value: node.span.of(text) } as Cow<Bytes, Pinned<Buf>>;
        break;
      }
      case Kind.AngularControlFlowBlock: {
        // `name.toLowerCase().replaceAll(/\s+/g, " ").trim()`
        const node = this.tree.nodes.room[id];
        const isNormal = cowDeref_U8s(node.name).every(x => isAsciiLower(x) || isAsciiDigit(x) || x === ch("_"));
        if (!isNormal) {
          const all = cowDeref_U8s(node.name);
          if (!(isText(all, "else if") || isText(all, "default never"))) {
            node.name = {
              kind: CowKind.Owned,
              value: collapseWhiteSpace(mappedBytes(cowDeref_U8s(node.name), lower).bytes()),
            } as Cow<Bytes, Pinned<Buf>>;
          }
        }
        break;
      }
    }
  }

  postprocessElement(this: Pinned<Context>, id: u32, options: ParseOptions): void {
    const text = this.text;
    const node = this.tree.nodes.room[id];
    const namespace = node.namespace;
    const rawName = node.nameSpan.of(text);
    let explicit: Bytes | null;
    if (namespace.length === 0) {
      explicit = null;
    } else {
      const rest = stripPrefixBytes(rawName, namespace);
      explicit = rest !== null ? stripPrefix(rest, ":") : null;
    }
    const name = explicit ?? rawName;
    const hasExplicitNamespace = explicit !== null;
    const oldName = node.name;
    node.name = { kind: CowKind.Borrowed, value: name } as Cow<Bytes, Pinned<Buf>>;
    if (hasExplicitNamespace) node.flags = (node.flags | FLAGS_HAS_EXPLICIT_NAMESPACE) >>> 0;
    else node.flags = (node.flags & ~FLAGS_HAS_EXPLICIT_NAMESPACE) >>> 0;
    // `addTagDefinition`. Without a namespace, the parser has already looked up the same name.
    const definition =
      node.namespace.length === 0 && isSame(cowDeref_U8s(oldName), name)
        ? node.tagDefinition
        : definitionOf(name, options.isTagNameCaseSensitive);
    const isPlain2 =
      node.namespace.length === 0 ||
      (definition.implicitNamespacePrefix !== null && isSame(definition.implicitNamespacePrefix, node.namespace)) ||
      isUnknownNamespace(node);
    node.tagDefinition = isPlain2 ? definition : DEFAULT_TAG_DEFINITION;
    // `normalizeName`
    if (options.normalizeTagName && isPlain2 && name.some(x => isAsciiUpper(x))) {
      const lower2 = pinned(mappedBytes(name, lower));
      if (isHtmlTag(lower2.bytes())) node.name = { kind: CowKind.Owned, value: lower2 } as Cow<Bytes, Pinned<Buf>>;
    }
    const [start, end] = node.attrs;
    const { nodes, attrs } = this.tree;
    const elementName = nodes.room[id].name;
    const all: Lasting<Attribute[]> = start <= end && end <= attrs.length ? subarray(attrs.room, start, end) : [];
    for (const item of all) {
      // What Prettier treats as `:namespace:name` can be a name that starts with a colon: `::a` is `:a` without a
      // prefix.
      if (item.namespace.length === 0) {
        const name = item.name;
        if (name.kind === CowKind.Borrowed && name.value.length >= 1 && name.value[0] === ch(":")) {
          const rest = cut(name.value, 1);
          item.namespace = split(rest, letters(":")).next() ?? NOTHING;
        }
      }
      const namespace = item.namespace;
      // `restoreName`
      const rawName = item.nameSpan.of(text);
      let explicit: Bytes | null;
      if (namespace.length === 0) {
        explicit = null;
      } else {
        const rest = stripPrefixBytes(rawName, namespace);
        explicit = rest !== null ? stripPrefix(rest, ":") : null;
      }
      const name = explicit ?? rawName;
      const hasExplicitNamespace = explicit !== null;
      item.name = { kind: CowKind.Borrowed, value: name } as Cow<Bytes, Pinned<Buf>>;
      item.hasExplicitNamespace = hasExplicitNamespace;
      const span = item.valueSpan;
      let bytes: Bytes | null;
      if (span !== null) {
        const value = span.of(text);
        if (value.length === 1 && (value[0] === ch('"') || value[0] === ch("'"))) {
          bytes = NOTHING;
        } else if (value.length >= 2 && (value[0] === ch('"') || value[0] === ch("'"))) {
          const inner = cut(value, 1, value.length - 1);
          bytes = inner;
        } else {
          bytes = value;
        }
      } else {
        bytes = null;
      }
      item.value = bytes;
      if (options.normalizeAttributeName && item.namespace.length === 0 && name.some(x => isAsciiUpper(x))) {
        const lower2 = pinned(mappedBytes(name, lower));
        if (isAttributeOfElement(cowDeref_U8s(elementName), lower2.bytes())) {
          item.name = { kind: CowKind.Owned, value: lower2 } as Cow<Bytes, Pinned<Buf>>;
        }
      }
    }
  }

  /** `postprocess`, for all descendants of `root`. */
  postprocess(this: Pinned<Context>, root: u32, options: ParseOptions): void {
    // Preorder: a node's descendants come right after it, and no node is visited before its parent.
    let next: u32 | null = this.tree.firstChild(root);
    for (;;) {
      const id = next;
      if (id === null) break;
      this.postprocessNode(id, options);
      // A conditional comment's contents have already been postprocessed.
      const firstChild2 = this.tree.firstChild(id);
      const firstChild: u32 | null =
        firstChild2 !== null && this.tree.nodes.room[id].kind !== Kind.IeConditionalComment ? firstChild2 : null;
      if (firstChild !== null) {
        next = firstChild;
      } else {
        const f = (): u32 | null => {
          let at: u32 = id;
          for (;;) {
            const next = this.tree.next(at);
            if (next !== null) return next;
            const parent = this.tree.parent(at);
            if (!(parent !== null && parent !== root)) return null;
            at = parent;
          }
        };
        next = f();
      }
    }
  }

  /** `parseIeConditionalComment`: changes the comment's kind if it's a conditional comment. */
  parseIeConditionalComment(this: Pinned<Context>, id: u32, options: ParseOptions): void {
    const text = this.text;
    const span = this.tree.nodes.room[id].span;
    const x = this.tree.nodes.room[id].value;
    if (x.kind !== CowKind.Borrowed) return;
    const value = x.value;
    // `<!\s*\[endif\]$`: this is the text before the match.
    const suffix = stripSuffix(value, "[endif]");
    const beforeEnd = suffix !== null ? stripSuffix(trimJsWhitespaceEnd(suffix), "<!") : null;
    if (beforeEnd !== null && isText(beforeEnd, "")) {
      this.tree.nodes.room[id].kind = Kind.IeConditionalEndComment;
      return;
    }
    // `[if`, the condition, `]>`
    const rest = stripPrefix(value, "[if");
    if (rest === null) return;
    const conditionLen = indexOfCharUsize(rest, ch("]"));
    if (conditionLen === null) return;
    const afterCondition = stripPrefix(cut(rest, conditionLen + 1), ">");
    if (afterCondition === null) return;
    const condition = pinned(collapseWhiteSpace(cut(rest, 0, conditionLen)));
    const openingLen = 3 + conditionLen + 2;
    const dataLen: usize | null = beforeEnd !== null ? (beforeEnd.length >= openingLen ? beforeEnd.length - openingLen : null) : null;
    if (dataLen === null) {
      if (isText(afterCondition, "<!")) {
        const node = this.tree.nodes.room[id];
        node.kind = Kind.IeConditionalStartComment;
        node.value = { kind: CowKind.Owned, value: condition } as Cow<Bytes, Pinned<Buf>>;
      }
      return;
    }
    const contentStart = (((span.start + 4) >>> 0) + (openingLen >>> 0)) >>> 0;
    const content = Span.new(contentStart, (contentStart + (dataLen >>> 0)) >>> 0);
    if (!isSafeToRecurse(init())) throw new ThrownHtmlParseParseError({ kind: ParseErrorKind.NestedTooDeeply });
    const parsed = caught(() => this.parse(content, options), ThrownHtmlParseParseError);
    let isComplete: boolean;
    if (!(parsed instanceof ThrownHtmlParseParseError)) {
      const root = parsed as u32;
      // Prettier parses it with everything before it replaced with spaces, so the first child is a text.
      const first = this.tree.firstChild(root);
      const startsWithText =
        first !== null && this.tree.nodes.room[first].kind === Kind.Text && this.tree.nodes.room[first].span.start === content.start;
      if (!startsWithText) {
        const empty = this.tree.add(Node.text({ kind: CowKind.Borrowed, value: NOTHING }, Span.new(content.start, content.start)));
        this.tree.appendChild(id, empty);
      }
      let next: u32 | null = this.tree.firstChild(root);
      for (;;) {
        const child = next;
        if (child === null) break;
        next = this.tree.next(child);
        this.tree.appendChild(id, child);
      }
      isComplete = true;
    } else {
      if (parsed instanceof ThrownHtmlParseParseError && parsed.error.kind === ParseErrorKind.NestedTooDeeply) {
        throw new ThrownHtmlParseParseError({ kind: ParseErrorKind.NestedTooDeeply });
      }
      const only = this.tree.add(Node.text({ kind: CowKind.Borrowed, value: content.of(text) }, content));
      this.tree.appendChild(id, only);
      isComplete = false;
    }
    const node = this.tree.nodes.room[id];
    node.kind = Kind.IeConditionalComment;
    if (isComplete) node.flags = (node.flags | FLAGS_IS_COMPLETE) >>> 0;
    else node.flags = (node.flags & ~FLAGS_IS_COMPLETE) >>> 0;
    node.value = { kind: CowKind.Owned, value: condition } as Cow<Bytes, Pinned<Buf>>;
    node.setStartSpan(Span.new(span.start, content.start));
    node.setEndSpan(Span.new(content.end, span.end));
  }
}

/** `text.trim().replaceAll(/\s+/g, " ")` */
function collapseWhiteSpace(value: Bytes): Buf {
  let rest = trimJsWhitespace(value);
  const result = pinned(new Buf(rest.length));
  while (rest.length > 0) {
    const byte = rest[0];
    const len = jsWhitespaceLen(rest);
    if (len >= 1) {
      if (!(result.length > 0 && result.room[result.length - 1] === ch(" "))) result.push(ch(" "));
      rest = cut(rest, len);
    } else {
      result.push(byte);
      rest = cut(rest, 1);
    }
  }
  return result.moved();
}

/**
 * Parses `text` into `tree`. The front matter, which is `frontMatterLen` bytes long, must have been replaced with
 * spaces.
 */
export function parse(text: Bytes, frontMatterLen: usize | null, parser: Parser, tree: Pinned<Tree>): void {
  const all = Span.new(0, text.length >>> 0);
  const context = pinned(new Context(text, tree, parser.kind === ParserKind.Vue));
  const root = context.parse(all, parseOptions(parser));
  if (frontMatterLen !== null) {
    const frontMatter = tree.add(Node.new(Kind.FrontMatter, Span.new(0, frontMatterLen >>> 0)));
    const first = tree.firstChild(root);
    if (first !== null) tree.insertBefore(first, frontMatter);
    else tree.appendChild(root, frontMatter);
  }
  tree.root = root;
}

export class ThrownHtmlParseParseError {
  constructor(readonly error: ParseError) {}
}
