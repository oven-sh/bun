"use on demand";
"use among threads";
import { Buf, concat, oneByte, stripPrefix, stripSuffix, trimAsciiEnd } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  cut,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiBlank,
  isAsciiDigit,
  isAsciiLetter,
  isText,
  lower,
  startsWithText,
} from "../../../rust/bytes.ts";
import { Ref, holdsFor, unreachable } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { mappedBytes } from "../../../rust/rare.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import {
  contains,
  containsChar,
  immutableCountChar,
  indexOf,
  indexOfAny,
  indexOfCharPos,
  indexOfCharUsize,
  isRegexpWordByte,
  split,
  splitAny,
} from "../../bun-core/string/immutable.ts";
import { trimJsWhitespace, trimJsWhitespaceEnd, trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { Parser } from "./index.ts";
import { MediaKind, type MediaNode } from "./media-query.ts";
import type { Memo } from "./memo.ts";
import {
  adjustNumbers,
  adjustStrings,
  endsWithHexEscape,
  endsWithUnescapedBackslash,
  lastLineHasInlineComment,
  maybeToLowerCase,
  printCssNumber,
  printString,
  printUnit,
  quoteAttributeValue,
  toLowerCase,
} from "./misc.ts";
import {
  type Context,
  type CssNode,
  type Params,
  ParamsKind,
  type Parsed,
  ToRejectionOfContext,
  ValueKind as CssParseValueKind,
} from "./parse.ts";
import { Kind, type Node, Range, type Tree } from "./postcss.ts";
import { type Namespace, NamespaceKind, SelectorKind, Selectors } from "./selector-parser.ts";
import { type Sink, sinkHardLine, sinkSoftLine } from "./sink.ts";
import { printerPrintCommaSeparatedValueGroup, printerPrintParenthesizedValueGroup } from "./value-groups.ts";
import { Before, ValueKind as CssValueParserValueKind, ValueRef, Values } from "./value-parser.ts";
import { FormatErrorKind } from "../index.ts";
import { ThrownRejected } from "../records.ts";
import { Message, SyntaxError, rejectionReason } from "../syntax-error.ts";
import type { Tailwind } from "../tailwind.ts";
import { hasNewlineBackwards, isNextLineEmpty, leadingWhiteSpaceLen, startsWithWhiteSpace } from "../text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { Successors } from "../../model/core/iter/sources/successors.ts";

const PRINT_NAME_AND_EXTEND_TABLE: Lasting<Bytes[]> = [
  letters("plugin"),
  letters("stylistic"),
  letters("historical-forms"),
  letters("styleset"),
  letters("character-variant"),
  letters("swash"),
  letters("ornaments"),
  letters("annotation"),
];

const PRINT_SELECTOR_TABLE: Lasting<Bytes[]> = [letters("extend"), letters("custom-selector"), letters("nest")];

/** A node and its chain of ancestors. */
class Scope implements Value {
  constructor(
    public node: Pinned<CssNode>,
    readonly parent: Pinned<Scope> | null,
    /** The tree that `node` belongs to. */
    readonly tree: Tree,
  ) {}
}

/** The node being printed, with its parsed selectors and values. */
export class Statement implements Value {
  constructor(
    readonly scope: Pinned<Scope>,
    readonly selectors: Pinned<Selectors>,
    readonly values: Pinned<Values>,
    /** The nearest at-rule, which can be the node itself. */
    readonly atRule: Pinned<CssNode> | null,
  ) {}

  withAtRule(value: Pinned<CssNode> | null): Statement {
    "use inline";
    return new Statement(this.scope, this.selectors, this.values, /* atRule */ value);
  }

  static new(scope: Pinned<Scope>, selectors: Pinned<Selectors>, values: Pinned<Values>): Statement {
    let statement: Statement = new Statement(scope, selectors, values, /* atRule */ null);
    const next = statement.cssAncestor(Kind.AtRule);
    statement = statement.withAtRule(next);
    return statement;
  }

  parent(): Pinned<CssNode> | null {
    "use inline";
    const parent2 = this.scope.parent;
    return parent2 !== null ? parent2.node : null;
  }

  /**
   * `path.findAncestor((node) => node.type === kind)`, as seen from inside a selector, a value or params. So the
   * statement's own node counts as an ancestor.
   */
  cssAncestor(kind: Kind): Pinned<CssNode> | null {
    const iterator: Pinned<Successors<Pinned<Scope>>> = new Successors<Pinned<Scope>>(this.scope, scope => scope.parent);
    let found: Pinned<CssNode> | null = null;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (next.node.kind === kind) {
        found = next.node;
        break;
      }
    }
    return found;
  }

  /** `insideAtRuleNode` */
  insideAtRule(names: Lasting<Bytes[]>): boolean {
    "use inline";
    const node = this.atRule;
    return node !== null && names.some(x => eqIgnoreAsciiCase(node.name, x));
  }

  /**
   * True for a custom property. Scripts read its value exactly as it is, and `style()` queries compare it that
   * way. So its tokens are printed unchanged, spaces aren't added where there were none, and lines don't break after
   * a comma that touches the next token. Prettier and oxfmt format it like any other value: `#FFF` becomes `#fff`,
   * `.50` becomes `0.5`, `'a'` becomes `"a"`, `1,000` becomes `1, 000`, and in Prettier `16:9` becomes `16: 9`.
   */
  isCustomProperty(): boolean {
    "use inline";
    return this.scope.node.kind === Kind.Decl && startsWithText(cowDeref_U8s(this.scope.node.prop), "--");
  }

  isInKeyframes(): boolean {
    "use inline";
    const atRule = this.atRule;
    if (atRule === null) return false;
    const buffer = pinned(mappedBytes(atRule.name, lower));
    return endsWithText(buffer.bytes(), "keyframes");
  }

  /** `insideIcssRuleNode`, for a declaration. */
  insideIcssRule(): boolean {
    const room = pinned(new Successors<Pinned<Scope>>(this.scope, scope => scope.parent));
    let found: boolean = false;
    for (let next = room.iteratorNext(); next !== null; next = room.iteratorNext()) {
      const node = next.node;
      if (
        node.kind === Kind.Rule &&
        (startsWithText(cowDeref_U8s(node.rawSelector), ":import") || startsWithText(cowDeref_U8s(node.rawSelector), ":export"))
      ) {
        found = true;
        break;
      }
    }
    return found;
  }
}

export class Printer implements Value {
  constructor(
    readonly context: Inline<Pinned<Context>>,
    readonly singleQuote: boolean,
    /** `trailingComma` is `"es5"` or `"all"`. */
    readonly trailingComma: boolean,
    /** Part of the memo key, so output cached for one flavor is never reused for the other. */
    readonly isOxfmt: boolean,
    /**
     * Prettier's `__isHTMLStyleAttribute`: the declarations go on one line if they fit. It isn't part of the memo key
     * because it requires `Sink.toDocument()`, which never caches.
     */
    readonly isHtmlStyleAttribute: boolean,
    /** oxfmt's `sortTailwindcss`, for the classes after `@apply`. */
    readonly tailwind: Pinned<Tailwind> | null,
    /** The ancestors, within the value, of the value node being printed. */
    readonly valueStack: Inline<Pinned<Vec<u32>>>,
    /** If nonzero, the comment that starts the item after a comma and has already been printed right after that comma. */
    public commentAfterComma: u32,
    /** Index of the `value-comma_group` member being printed. */
    public indexInCommaGroup: usize,
    /** A list item, and how many of its leading comments have already been printed above it. */
    public commentsAboveItem: [u32, usize],
    /** Scratch buffer for building text to print. */
    readonly scratch: Inline<Pinned<Buf>>,
    /** Set if Prettier would throw on this style sheet. */
    public failure: SyntaxError | null,
    readonly sink: Inline<Pinned<Sink>>,
    readonly memo: Pinned<Memo>,
    /** True while the current declaration's output depends only on its text and on what `memoContext` covers. */
    public isMemoizable: boolean,
  ) {}

  /**
   * Runs `write` to print a unit: output that isn't inside a group and is followed by a line break. See `Sink`.
   * `write` may run twice, so any side effects besides writing must be idempotent.
   *
   * `isTooLong` is a hint that the unit probably won't fit on the line.
   */
  unit(this: Pinned<Printer>, isTooLong: boolean, write: (a: Pinned<Printer>) => void): void {
    const mark = this.sink.startUnit();
    if (!(isTooLong && mark !== null)) write(this);
    if (mark !== null && (isTooLong || !this.sink.endUnit())) {
      this.sink.startDocument(mark);
      write(this);
      if (this.context.stack.getRanOut()) this.sink.fail({ kind: FormatErrorKind.NestedTooDeeply });
      this.sink.endDocument();
    }
  }

  /** Rejects the style sheet. Only the first error is reported. */
  fail(this: Pinned<Printer>, error: SyntaxError): void {
    "use cold";
    if (this.failure === null) this.failure = error;
  }

  printRoot(this: Pinned<Printer>, tree: Tree, parsed: Pinned<Parsed>): void {
    const root = this.context.convert(tree, 0, parsed);
    if (root instanceof ThrownRejected) {
      this.fail(rejectionReason(new ToRejectionOfContext(this.context)));
      return;
    }
    let after = trimJsWhitespace(root.after);
    const rest = stripPrefix(after, ";");
    if (rest !== null) after = trimJsWhitespace(rest);
    const scope = pinned(new Scope(root, null, tree));
    this.printSequence(scope, tree.nodes.room[0], after, parsed);
    if (tree.nodes.room[0].firstChild !== 0) sinkHardLine(this.sink);
  }

  /** True if `raw` is printed without a block. */
  hasNoBlock(this: Pinned<Printer>, raw: Pinned<Node>): boolean {
    switch (raw.kind) {
      case Kind.Root:
      case Kind.Rule:
        return false;
      case Kind.Comment:
        return true;
      case Kind.Decl:
        // A custom property set looks like a declaration.
        return !raw.hasBlock && !(startsWithText(this.context.of(raw.prop), "--") && startsWithText(this.context.of(raw.value), "{"));
      default:
        return !raw.hasBlock || (this.context.syntax === Parser.Less && (raw.mixin || raw.function_));
    }
  }

  /** Returns the `Memo.context` for the declarations in `scope`'s block, or `null` if they can't be cached. */
  memoContext(this: Pinned<Printer>, scope: Pinned<Scope>): u32 | null {
    const parent = scope.node;
    if (parent.value.kind === CssParseValueKind.Rule || !this.context.isOriginalText) return null;
    const [selectors, values]: [Pinned<Selectors>, Pinned<Values>] = [pinned(Selectors.default()), pinned(Values.default())];
    const statement = Statement.new(scope, selectors, values);
    const x = this.context.syntax === Parser.Less;
    const x2 = this.context.syntax === Parser.Scss;
    const { singleQuote: x3, trailingComma: x4, isOxfmt: x5 } = this;
    const insideIcssRule = statement.insideIcssRule();
    const x6 = parent.kind === Kind.AtRule && parent.variable;
    const cssAncestor = statement.cssAncestor(Kind.Rule);
    const flags: Lasting<boolean[]> = [
      x,
      x2,
      x3,
      x4,
      x5,
      insideIcssRule,
      x6,
      cssAncestor !== null && cssAncestor.isScssNestedProperty,
      statement.atRule !== null,
    ];
    let sum: u32 = 0;
    for (const flag of flags) sum = ((sum << 1) | bitOf(flag)) >>> 0;
    const atRule = statement.atRule;
    return this.memo.context(sum, atRule !== null ? atRule.name : NOTHING);
  }

  /**
   * Returns the source text of the declaration `raw`, if that text determines everything `postcss` recorded about
   * it.
   */
  memoText(this: Pinned<Printer>, raw: Pinned<Node>): Bytes | null {
    const isPlain2 =
      raw.kind === Kind.Decl &&
      !raw.isNested &&
      raw.cleanValue === null &&
      this.hasNoBlock(raw) &&
      this.context.of(raw.before).every(x => isAsciiBlank(x));
    // All of its parts must be in the text, at or after its start.
    const { prop: parts, between: parts2, value: parts3 } = raw;
    const rawParts = raw.rawImportant ?? Range.default();
    const end = raw.end;
    if (!(end !== null && isPlain2)) return null;
    let sum: u32 = end;
    for (const item of [parts, parts2, parts3, rawParts] as const) sum = Math.max(sum, item.end);
    const ranges: Lasting<Range[]> = [parts, parts2, parts3, rawParts];
    const isInOrder = ranges.every(x => x.isEmpty() || x.start >= raw.start);
    const bytes = raw.start <= sum && sum <= this.context.text.length ? (isInOrder ? cut(this.context.text, raw.start, sum) : null) : null;
    return bytes;
  }

  /**
   * `printSequence` for the children of `block`, whose scope is `scope`. Then prints a space and `after`, unless
   * `after` is empty.
   */
  printSequence(this: Pinned<Printer>, scope: Pinned<Scope>, block: Pinned<Node>, after: Bytes, parsed: Pinned<Parsed>): void {
    const text = this.context.originalText;
    const tree = scope.tree;
    const memoContext = this.memoContext(scope);
    let previous: Pinned<Node> | null = null as Pinned<Node> | null;
    let first: u32 = block.firstChild;
    if (first === 0 && after.length !== 0) {
      this.sink.token(" ");
      this.sink.text(after);
    }
    while (first !== 0) {
      // The nodes from `first` up to, but not including, `end` go on one line.
      let last = tree.nodes.room[first];
      for (;;) {
        const at = last.nextSibling;
        if (!(at < tree.nodes.length && last.nextSibling !== 0)) break;
        const next = tree.nodes.room[at];
        const holds =
          (next.kind === Kind.Comment && !hasNewlineBackwards(text, Math.min(next.start, text.length))) ||
          (next.kind === Kind.AtRule && last.kind !== Kind.Comment && isText(this.context.nameOfAtRule(next), "else"));
        if (!holds) break;
        last = next;
      }
      const end = last.nextSibling;
      // Leading comments and nodes with a block are printed directly. A node with a block makes its own unit for
      // the line that ends with its `{`. The rest of the line is one unit.
      let id: u32 = first;
      while (id !== end) {
        const raw = tree.nodes.room[id];
        if (!(raw.kind === Kind.Comment || !this.hasNoBlock(raw))) break;
        if (id !== first) this.sink.token(" ");
        this.printInSequence(scope, id, previous, null, parsed, null);
        previous = raw;
        id = raw.nextSibling;
      }
      if (id === end) {
        if (end === 0 && after.length !== 0) {
          this.sink.token(" ");
          this.sink.text(after);
        }
      } else {
        const raw = tree.nodes.room[id];
        // If the unit's closure runs twice, the node's parse results can be reused, as long as nothing else on
        // the line overwrites `parsed`.
        const node: Gc<Ref<Pinned<CssNode> | null>> = new Ref<Pinned<CssNode> | null>(null);
        const iterator: Pinned<Successors<u32>> = new Successors<u32>(raw.nextSibling, given => tree.nodes.room[given].nextSibling);
        let found: boolean = true;
        for (let id: u32 | null = iterator.iteratorNext(); id !== null; id = iterator.iteratorNext()) {
          if (id === end) break;
          const node = tree.nodes.room[id];
          if (!(node.kind === Kind.Comment && !node.inline && node.end !== null)) {
            found = false;
            break;
          }
        }
        const rawEnd = raw.end;
        const isTooLong = rawEnd !== null && !this.sink.hasRoomFor((rawEnd - Math.min(raw.start, rawEnd)) >>> 0);
        this.unit(isTooLong, printer => {
          let id2: u32 = id;
          let previous2 = previous;
          while (id2 !== end) {
            const raw = tree.nodes.room[id2];
            // oxfmt ignores a trailing `//` comment when it measures whether the line fits.
            const isLineSuffix =
              printer.isOxfmt && id2 !== first && raw.kind === Kind.Comment && (raw.inline || raw.rawInline) && raw.nextSibling === end;
            if (isLineSuffix) printer.sink.startLineSuffix();
            if (id2 !== first) printer.sink.token(" ");
            const node2: Gc<Ref<Pinned<CssNode> | null>> | null = found ? node : null;
            printer.printInSequence(scope, id2, previous2, memoContext, parsed, node2);
            if (isLineSuffix) printer.sink.endLineSuffix();
            previous2 = raw;
            id2 = raw.nextSibling;
          }
          if (end === 0 && after.length !== 0) {
            printer.sink.token(" ");
            printer.sink.text(after);
          }
        });
      }
      previous = last;
      if (end !== 0) {
        if (this.isHtmlStyleAttribute) this.sink.line();
        else sinkHardLine(this.sink);
        const end2 = last.end;
        let lastEnd: usize;
        if (end2 !== null && !last.inline) {
          lastEnd = Math.min(end2, text.length);
        } else {
          let id: u32 = first;
          while (tree.nodes.room[id].nextSibling !== end) id = tree.nodes.room[id].nextSibling;
          lastEnd = this.context.endOf(tree, id, parsed);
        }
        if (isNextLineEmpty(text, lastEnd)) sinkHardLine(this.sink);
      }
      first = end;
    }
  }

  /**
   * Prints the node `id`, a child of `parent` that follows `previous`. `converted` caches the converted node, unless
   * it's a comment, so a second call doesn't convert it again.
   */
  printInSequence(
    this: Pinned<Printer>,
    parent: Pinned<Scope>,
    id: u32,
    previous: Pinned<Node> | null,
    memoContext: u32 | null,
    parsed: Pinned<Parsed>,
    converted: Gc<Ref<Pinned<CssNode> | null>> | null,
  ): void {
    if (!this.context.stack.hasRoom()) return;
    const text = this.context.originalText;
    const tree = parent.tree;
    const raw = tree.nodes.room[id];
    const start = Math.min(raw.start, text.length);
    if (previous !== null) {
      if (previous.kind === Kind.Comment) {
        const rest = trimJsWhitespace(this.context.of(previous.text));
        if (isText(rest, "prettier-ignore") || (isText(rest, "oxfmt-ignore") && this.isOxfmt)) {
          const end = this.context.endOf(tree, id, parsed);
          this.sink.text(start <= end && end <= text.length ? cut(text, start, end) : NOTHING);
          return;
        }
      }
    }
    if (raw.kind === Kind.Comment) {
      const to = this.context.endOf(tree, id, parsed);
      const comment = start <= to && to <= text.length ? cut(text, start, to) : NOTHING;
      this.sink.text(raw.inline || raw.rawInline ? trimJsWhitespaceEnd(comment) : comment);
      return;
    }
    const memoText = this.memoText(raw);
    const bytes: [u32, Bytes] | null = memoContext !== null && memoText !== null ? [memoContext, memoText] : null;
    const position2 = this.sink.position();
    const position: [[u32, Bytes], [usize, u32]] | null = bytes !== null && position2 !== null ? [bytes, position2] : null;
    if (position !== null) {
      const context = position[0][0];
      const text = position[0][1];
      const bytes = this.memo.get(context, text);
      if (bytes !== null) {
        const [output, hasGroup] = bytes;
        this.sink.replayOutput(output, hasGroup);
        return;
      }
    }
    const own: Gc<Ref<Pinned<CssNode> | null>> = new Ref<Pinned<CssNode> | null>(null);
    const converted2: Gc<Ref<Pinned<CssNode> | null>> = converted ?? own;
    if (converted2.value === null) {
      const convert = this.context.convert(tree, id, parsed);
      const result: Pinned<CssNode> | null = convert instanceof ThrownRejected ? null : convert;
      converted2.value = result;
    }
    const node = converted2.value;
    if (node === null) {
      this.fail(rejectionReason(new ToRejectionOfContext(this.context)));
      return;
    }
    const scope = pinned(new Scope(node, parent, tree));
    this.isMemoizable = true;
    switch (node.kind) {
      case Kind.Root:
      case Kind.Comment:
        break;
      case Kind.Rule:
        this.printRule(scope, raw, parsed);
        break;
      case Kind.Decl:
        this.printDeclaration(scope, raw, parsed);
        break;
      default:
        this.printAtRule(scope, raw, parsed);
        break;
    }
    if (position !== null) {
      const context = position[0][0];
      const text = position[0][1];
      const position2 = position[1];
      if (this.isMemoizable && this.failure === null) {
        const writtenSince = this.sink.writtenSince(position2);
        if (writtenSince !== null) {
          const [output, hasGroup] = writtenSince;
          this.memo.insert(context, text, output, hasGroup);
        }
      }
    }
  }

  /** Prints `block`'s children, one per line, and the `}`. The `{` is already printed. */
  printBlock(this: Pinned<Printer>, scope: Pinned<Scope>, block: Pinned<Node>, isHardLine: boolean, parsed: Pinned<Parsed>): void {
    const line = isHardLine ? sinkHardLine : sinkSoftLine;
    if (block.firstChild !== 0) {
      this.sink.startIndent();
      line(this.sink);
      this.printSequence(scope, block, NOTHING, parsed);
      this.sink.endIndent();
    }
    line(this.sink);
    this.sink.token("}");
  }

  printRule(this: Pinned<Printer>, scope: Pinned<Scope>, raw: Pinned<Node>, parsed: Pinned<Parsed>): void {
    const node = scope.node;
    const statement = Statement.new(scope, parsed.selectors, parsed.values);
    const selector = node.selector;
    const unknownSelector = selector !== null && statement.selectors.node(selector).kind === SelectorKind.Unknown ? selector : null;
    // `isDetachedRulesetDeclarationNode`: `/^@.+:.*$/`
    let isDetachedRuleset: boolean;
    if (unknownSelector !== null) {
      const slice = statement.selectors.value(unknownSelector);
      isDetachedRuleset =
        startsWithText(slice, "@") && indexOfAny(slice, letters("\n\r")) === null && indexOfCharPos(slice, ch(":"), 2) !== null;
    } else {
      isDetachedRuleset = false;
    }
    this.unit(false, printer => {
      if (printer.isOxfmt && hasPlaceholderInFirstSelector(cowDeref_U8s(node.rawSelector))) {
        printer.printLinesOfSelector(cowDeref_U8s(node.rawSelector));
      } else {
        const selector = node.selector;
        if (selector !== null) printer.printSelector(statement, selector, null, null);
      }
      if (node.important) printer.sink.token(" !important");
      const selector = node.selector;
      if (unknownSelector !== null && lastLineHasInlineComment(statement.selectors.value(unknownSelector))) printer.sink.line();
      else if (selector !== null) printer.sink.token(" ");
      printer.sink.token("{");
    });
    this.printBlock(scope, raw, true, parsed);
    if (isDetachedRuleset) this.sink.token(";");
  }

  /**
   * Prints a selector list in JavaScript whose first selector has a `${}` the way oxfmt does: keeps the line breaks,
   * collapses the whitespace within each line to one space and doesn't indent any line.
   */
  printLinesOfSelector(this: Pinned<Printer>, selector: Bytes): void {
    let isFirst: boolean = true;
    const iterator = split(selector, letters("\n"));
    for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
      const iterator2 = splitAny(line, letters(" \t\r\f"));
      const all = pinned(new Vec<Bytes>());
      for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
        if (next.length === 0) continue;
        all.push(next);
      }
      const words = all.all();
      if (words.length === 0) continue;
      const old = isFirst;
      isFirst = false;
      if (!old) sinkHardLine(this.sink);
      for (let index = 0; index < words.length; index++) {
        const word = words[index];
        if (index > 0) this.sink.token(" ");
        this.sink.text(word);
      }
    }
  }

  printDeclaration(this: Pinned<Printer>, scope: Pinned<Scope>, raw: Pinned<Node>, parsed: Pinned<Parsed>): void {
    const node = scope.node;
    const x = node.value;
    if (x.kind === CssParseValueKind.Rule) {
      const tree = x.value;
      // This unit spans the whole block. The block's lines still go straight to the output, as nested units.
      this.unit(false, printer => {
        const isOnItsOwnLine = printer.printName(scope);
        printer.sink.token("{");
        const scope2 = pinned(new Scope(scope.node, scope.parent, tree.value));
        printer.printBlock(scope2, tree.value.nodes.room[tree.value.nodes.room[0].firstChild], true, parsed);
        if (isOnItsOwnLine) {
          printer.sink.endIndent();
          printer.sink.endIndent();
        }
        printer.printRestOfDeclaration(scope2, raw);
      });
      return;
    }
    const statement = Statement.new(scope, parsed.selectors, parsed.values);
    const write = (printer: Pinned<Printer>): void => {
      const isOnItsOwnLine = printer.printNameAndExtend(statement);
      const x = node.value;
      switch (x.kind) {
        case CssParseValueKind.None:
        case CssParseValueKind.Rule:
          break;
        case CssParseValueKind.Text: {
          const cow = x.value;
          printer.sink.text(cowDeref_U8s(cow));
          break;
        }
        case CssParseValueKind.Parsed: {
          if (
            printer.isOxfmt &&
            startsWithText(cowDeref_U8s(node.prop), "--") &&
            !(node.scssDefault || node.scssGlobal) &&
            hasNonValueSyntax(printer.context.of(raw.value), printer.context.syntax)
          ) {
            // The raw text includes `!default` and `!global`, which are also printed after the value.
            printer.sink.text(printer.context.originalTextOf(raw.value));
            break;
          }
          const root = x.value;
          // `hasComposesNode`
          const isWithoutLines =
            statement.values.node(root).kind === CssValueParserValueKind.Root &&
            eqIgnoreAsciiCase(cowDeref_U8s(node.prop), letters("composes"));
          if (isWithoutLines) printer.sink.startWithoutLines();
          printer.printValue(statement, root, null);
          if (isWithoutLines) printer.sink.endWithoutLines();
          // `$a: 1,` is a one-item list in SCSS, and oxfmt keeps the comma.
          if (
            printer.isOxfmt &&
            startsWithText(cowDeref_U8s(node.prop), "$") &&
            endsWithText(trimJsWhitespaceEnd(printer.context.of(raw.value)), ",")
          ) {
            const group = topLevelGroup(statement.values, root);
            const holds =
              group === null ||
              holdsFor(
                statement.values.node(group),
                it => it.kind !== CssValueParserValueKind.ParenGroup || it.open !== 0 || statement.values.withGroups(group).length === 1,
              );
            if (holds) printer.sink.token(",");
          }
          break;
        }
      }
      if (isOnItsOwnLine) {
        printer.sink.endIndent();
        printer.sink.endIndent();
      }
      // Otherwise the backslash would escape the `;`, as it does in Prettier's output.
      if (endsWithUnescapedBackslash(trimAsciiEnd(printer.context.of(raw.value)))) printer.sink.token(" ");
      printer.printRestOfDeclaration(scope, raw);
    };
    if (!node.hasBlock) {
      write(this);
      return;
    }
    this.unit(false, write);
    this.printBlock(scope, raw, false, parsed);
  }

  /** Prints the name of a declaration whose value is a block. See `printNameAndExtend`. */
  printName(this: Pinned<Printer>, scope: Pinned<Scope>): boolean {
    const [selectors, values]: [Pinned<Selectors>, Pinned<Values>] = [pinned(Selectors.default()), pinned(Values.default())];
    return this.printNameAndExtend(Statement.new(scope, selectors, values));
  }

  /**
   * Prints everything before the value. Returns true if it opened an `indent` and a `dedent` inside it for the
   * value, which the caller must close.
   */
  printNameAndExtend(this: Pinned<Printer>, statement: Statement): boolean {
    const node = statement.scope.node;
    const trimmedBetween = trimJsWhitespace(cowDeref_U8s(node.between));
    const isColon = isText(trimmedBetween, ":");
    const x = node.value;
    const isValueAllSpace = x.kind === CssParseValueKind.Text && cowDeref_U8s(x.value).every(x => x === ch(" "));
    if (node.before.some(x => x !== ch(";") && !startsWithWhiteSpace(oneByte(x)))) {
      const before = node.before;
      const before2 = pinned(new Buf());
      for (const item of before) {
        if (!(item !== ch(";") && !startsWithWhiteSpace(oneByte(item)))) continue;
        before2.push(item);
      }
      this.sink.text(before2.bytes());
    }
    const parent = statement.parent();
    const isInLessVariable = parent !== null && parent.kind === Kind.AtRule && parent.variable;
    // Tailwind `@plugin` options are JavaScript object keys, and the names in `@font-feature-values` blocks are
    // chosen by the author. Both are case-sensitive. Prettier prints `className` as `classname`.
    const isAuthorDefinedName = statement.insideAtRule(PRINT_NAME_AND_EXTEND_TABLE);
    if (isInLessVariable || isAuthorDefinedName || statement.insideIcssRule()) this.sink.text(cowDeref_U8s(node.prop));
    else this.sink.text(cowDeref_U8s(maybeToLowerCase(cowDeref_U8s(node.prop))));
    if (startsWithText(trimmedBetween, "//")) this.sink.token(" ");
    this.sink.text(trimmedBetween);
    // `a:${b} { .. }` in a JavaScript template.
    let isPlaceholderRightAfterColon: boolean = node.isNested && !(isColon && endsWithText(cowDeref_U8s(node.between), " "));
    if (isPlaceholderRightAfterColon) {
      const x = node.value;
      done2: {
        if (x.kind === CssParseValueKind.Parsed) {
          const root = x.value;
          const group = topLevelGroup(statement.values, root);
          if (group !== null) {
            let holds = isAtWordPlaceholder(statement.values, group);
            if (!holds) {
              const withGroups = statement.values.withGroups(group);
              holds = withGroups.length > 0 && isAtWordPlaceholder(statement.values, withGroups[0]);
            }
            if (holds) {
              isPlaceholderRightAfterColon = true;
              break done2;
            }
          }
        }
        isPlaceholderRightAfterColon = false;
      }
    }
    if (!(node.extend || isValueAllSpace || isPlaceholderRightAfterColon)) this.sink.token(" ");
    const selector = node.selector;
    if (selector !== null && this.context.syntax === Parser.Less && node.extend) {
      if (statement.selectors.node(selector).childCount > 1) {
        this.sink.startGroup(false);
        this.sink.token("extend(");
        this.sink.startIndent();
        sinkSoftLine(this.sink);
        this.printSelector(statement, selector, null, null);
        this.sink.endIndent();
        sinkSoftLine(this.sink);
        this.sink.token(")");
        this.sink.endGroup();
      } else {
        this.sink.token("extend(");
        this.printSelector(statement, selector, null, null);
        this.sink.token(")");
      }
    }
    // `path.call(() => shouldBreakList(path), "value", "group", "group")`
    const nodeX = node.value;
    let holds: boolean = false;
    if (nodeX.kind === CssParseValueKind.Parsed) {
      const root = nodeX.value;
      const id = topLevelGroup(statement.values, root);
      if (id !== null && isListWithCommaGroup(statement.values, id, this.isOxfmt)) holds = true;
    }
    const shouldBreakTopLevelList = holds && !startsWithText(cowDeref_U8s(node.prop), "--");
    const isOnItsOwnLine = !isColon && lastLineHasInlineComment(trimmedBetween) && !shouldBreakTopLevelList;
    if (isOnItsOwnLine) {
      this.sink.startIndent();
      sinkHardLine(this.sink);
      this.sink.startDedent();
    }
    return isOnItsOwnLine;
  }

  /** Prints everything after the value, through the `{` if there's a block. */
  printRestOfDeclaration(this: Pinned<Printer>, scope: Pinned<Scope>, raw: Pinned<Node>): void {
    const node = scope.node;
    // `!default /* comment */ ;`: oxfmt trims the whitespace before the `;`. Prettier prints the text from
    // `postcss` as is.
    const isOxfmt = this.isOxfmt;
    const { rawImportant: raw2, important: isSet } = node;
    const word = "important" as string;
    if (raw2 !== null) {
      this.sink.text(normalizeBang(isOxfmt ? trimJsWhitespaceEnd(raw2) : raw2, bytesNear(word), true).bytes());
    } else if (raw2 === null && isSet) {
      this.sink.token(" !");
      this.sink.token(word);
    }
    const { rawScssDefault: raw3, scssDefault: isSet2 } = node;
    const word2 = "default" as string;
    if (raw3 !== null) {
      this.sink.text(normalizeBang(isOxfmt ? trimJsWhitespaceEnd(raw3) : raw3, bytesNear(word2), false).bytes());
    } else if (raw3 === null && isSet2) {
      this.sink.token(" !");
      this.sink.token(word2);
    }
    const { rawScssGlobal: raw4, scssGlobal: isSet3 } = node;
    const word3 = "global" as string;
    if (raw4 !== null) {
      this.sink.text(normalizeBang(isOxfmt ? trimJsWhitespaceEnd(raw4) : raw4, bytesNear(word3), false).bytes());
    } else if (raw4 === null && isSet3) {
      this.sink.token(" !");
      this.sink.token(word3);
    }
    if (node.hasBlock) {
      this.sink.token(" {");
    } else if (!(
      !(node.hasBlock as boolean) &&
      startsWithText(cowDeref_U8s(node.prop), "@prettier-placeholder") &&
      this.hasNoSemicolon(scope)
    )) {
      if (!(node.hasBlock as boolean) && this.isHtmlStyleAttribute && raw.nextSibling === 0) {
        // `isTemplatePropNode`
        this.sink.ifBreak(";");
      } else {
        this.sink.token(";");
      }
    }
    this.printLineComment(node);
  }

  /** True if there's no semicolon after `scope`'s node. */
  hasNoSemicolon(this: Pinned<Printer>, scope: Pinned<Scope>): boolean {
    this.isMemoizable = false;
    const scopeParent = scope.parent;
    const parent = scopeParent !== null ? scopeParent.node : null;
    // Prettier's node for `--a: { .. }` has no `raws`, so it throws when it reads them.
    if (parent !== null && parent.value.kind === CssParseValueKind.Rule)
      this.fail(new SyntaxError(Message.UnreadableValue, scope.node.start >>> 0));
    // oxfmt always treats it as a separate statement.
    if (!(this.isOxfmt || (parent !== null && !parent.semicolon))) return false;
    let x: u8 | null;
    if (scope.node.end >= 1) {
      const at = scope.node.end - 1;
      x = at < this.context.originalText.length ? this.context.originalText[at] : null;
    } else {
      x = null;
    }
    return x !== ch(";");
  }

  printAtRule(this: Pinned<Printer>, scope: Pinned<Scope>, raw: Pinned<Node>, parsed: Pinned<Parsed>): void {
    const statement = Statement.new(scope, parsed.selectors, parsed.values);
    if (this.hasNoBlock(raw)) {
      this.printAtRuleUpToBlock(statement);
      return;
    }
    this.unit(false, printer => {
      printer.printAtRuleUpToBlock(statement);
    });
    this.printBlock(scope, raw, false, parsed);
    if (this.context.syntax === Parser.Less && scope.node.variable) {
      const semicolon = this.semicolonOfAtRule(scope);
      this.sink.token(semicolon);
    }
  }

  semicolonOfAtRule(this: Pinned<Printer>, scope: Pinned<Scope>): string {
    "use inline";
    // `isTemplatePlaceholderNode`: an expression in a JavaScript template.
    if (startsWithText(scope.node.name, "prettier-placeholder") && this.hasNoSemicolon(scope)) return "";
    return ";";
  }

  /** Prints a whole at-rule or, if it has a block, everything through the `{`. */
  printAtRuleUpToBlock(this: Pinned<Printer>, statement: Statement): void {
    const node = statement.scope.node;
    const isPlaceholder = startsWithText(node.name, "prettier-placeholder");
    const semicolon = this.semicolonOfAtRule(statement.scope);
    // `/^\(\s*\)$/`
    const rest = stripPrefix(cowDeref_U8s(node.rawParams), "(");
    const text = rest !== null ? stripSuffix(rest, ")") : null;
    const isDetachedRulesetCall = text !== null && trimJsWhitespace(text).length === 0;
    if (this.context.syntax === Parser.Less) {
      if (node.mixin) {
        const selector = node.selector;
        if (selector !== null) this.printSelector(statement, selector, null, null);
        if (node.important) this.sink.token(" !important");
        this.sink.token(semicolon);
        this.printLineComment(node);
        return;
      }
      if (node.function_) {
        this.sink.text(node.name);
        const params = node.params;
        if (params.kind === ParamsKind.Text) {
          const params2 = params.value;
          this.sink.text(cowDeref_U8s(params2));
        }
        this.sink.token(semicolon);
        return;
      }
      if (node.variable) {
        const between = trimJsWhitespace(cowDeref_U8s(node.between));
        this.sink.token("@");
        this.sink.text(node.name);
        this.sink.token(": ");
        const x = node.value;
        if (x.kind === CssParseValueKind.Parsed) {
          this.printValue(statement, x.value, null);
          this.sink.lineSuffixBoundary();
        }
        if (between.length !== 0) {
          this.sink.text(between);
          this.sink.token(" ");
        }
        this.sink.token(node.hasBlock ? "{" : semicolon);
        return;
      }
    }
    const isControlDirective = this.isScssControlDirective(node);
    this.sink.token("@");
    if (isDetachedRulesetCall || endsWithText(node.name, ":") || isPlaceholder) this.sink.text(node.name);
    else this.sink.text(cowDeref_U8s(maybeToLowerCase(node.name)));
    if ((node.params as Params).kind !== ParamsKind.None) {
      const params = node.params as Params;
      if (!(params.kind === ParamsKind.Text && cowDeref_U8s(params.value).length === 0)) {
        // Count the line breaks in the leading whitespace of `raws.afterName`.
        const spaces = cut(node.afterName, 0, leadingWhiteSpaceLen(node.afterName));
        const char = immutableCountChar(spaces, 10);
        matched: {
          if (isDetachedRulesetCall) break matched;
          if (!isPlaceholder) {
            this.sink.token(" ");
            break matched;
          }
          if (node.afterName.length === 0) break matched;
          if (endsWithText(node.name, ":")) {
            this.sink.token(" ");
            break matched;
          }
          switch (char) {
            case 0:
              this.sink.token(" ");
              break matched;
            case 1:
              sinkHardLine(this.sink);
              break matched;
          }
          sinkHardLine(this.sink);
          sinkHardLine(this.sink);
        }
        const nodeParams = node.params as Params;
        matched2: {
          let params: Cow<Bytes, Pinned<Buf>>;
          switch (nodeParams.kind) {
            case ParamsKind.None:
              break matched2;
            case ParamsKind.Text: {
              const nodeParamsParams = nodeParams.value;
              if (
                this.isOxfmt &&
                (statement.isInKeyframes() || holdsFor(node.name, name => isText(name, "error") || isText(name, "warn")))
              ) {
                // oxfmt normalizes the quotes in a `@keyframes` name and in `@error` and `@warn` messages like
                // everywhere else.
                this.sink.text(cowDeref_U8s(adjustStrings(cowDeref_U8s(nodeParamsParams), this.singleQuote)));
                break matched2;
              }
              const params2 = nodeParams.value;
              if (this.isOxfmt && isPlaceholder && node.hasBlock) {
                // `${a}-b > c,⏎ .d {` is a rule whose selectors start with a `${}`.
                this.printLinesOfSelector(cowDeref_U8s(params2));
                break matched2;
              }
              const params3 = nodeParams.value;
              if (!this.isOxfmt && this.tailwind !== null) {
                const name = node.name;
                if (isText(name, "plugin") || isText(name, "config") || isText(name, "source")) {
                  // `prettier-plugin-tailwindcss` makes Prettier parse these params like the params of `@import`.
                  this.sink.text(cowDeref_U8s(adjustStrings(cowDeref_U8s(params3), this.singleQuote)));
                  break matched2;
                }
              }
              params = nodeParams.value;
              break;
            }
            case ParamsKind.Unknown: {
              const nodeParamsParams = nodeParams.value;
              if (
                this.isOxfmt &&
                (statement.isInKeyframes() || holdsFor(node.name, name => isText(name, "error") || isText(name, "warn")))
              ) {
                this.sink.text(cowDeref_U8s(adjustStrings(cowDeref_U8s(nodeParamsParams), this.singleQuote)));
                break matched2;
              }
              const params2 = nodeParams.value;
              if (this.isOxfmt && isPlaceholder && node.hasBlock) {
                this.printLinesOfSelector(cowDeref_U8s(params2));
                break matched2;
              }
              const params3 = nodeParams.value;
              if (!this.isOxfmt && this.tailwind !== null) {
                const name = node.name;
                if (isText(name, "plugin") || isText(name, "config") || isText(name, "source")) {
                  this.sink.text(cowDeref_U8s(adjustStrings(cowDeref_U8s(params3), this.singleQuote)));
                  break matched2;
                }
              }
              params = nodeParams.value;
              break;
            }
            case ParamsKind.Media:
              this.printMedia(nodeParams.value, true);
              break matched2;
            case ParamsKind.Value:
              this.printValue(statement, nodeParams.value, null);
              break matched2;
          }
          const isSorted = isText(node.name, "apply") && !node.hasBlock;
          // The plugin sorts the words of a comment as if they were classes. oxfmt doesn't sort a list with a
          // comment.
          const hasComment = contains(cowDeref_U8s(params), letters("/*"));
          const tailwind = this.tailwind;
          const sorted =
            tailwind !== null && isSorted && (tailwind.followsPlugin || !hasComment)
              ? tailwind.sortedApplyParams(cowDeref_U8s(params))
              : null;
          this.sink.text(sorted !== null ? sorted.bytes() : cowDeref_U8s(params));
        }
      }
    }
    const selector = node.selector;
    if (selector !== null) {
      this.sink.startIndent();
      this.sink.token(" ");
      this.printSelector(statement, selector, null, null);
      this.sink.endIndent();
    }
    const endsWithSpace = node.value.kind === CssParseValueKind.Parsed ? isControlDirective : isText(node.name, "else");
    const x = node.value;
    if (x.kind === CssParseValueKind.Parsed) {
      const root = x.value;
      // `hasParensAroundNode`
      const levelGroup = topLevelGroup(statement.values, root);
      const hasParens =
        levelGroup !== null &&
        holdsFor(
          statement.values.node(levelGroup),
          group => group.kind === CssValueParserValueKind.ParenGroup && group.open !== 0 && group.close !== 0,
        );
      this.sink.startGroup(false);
      this.sink.token(" ");
      this.printValue(statement, root, null);
      if (isControlDirective) {
        if (isControlDirective && hasParens) this.sink.token(" ");
        else this.sink.line();
      }
      this.sink.endGroup();
    } else if (isText(node.name, "else")) {
      this.sink.token(" ");
    }
    let isImportThatEndsWithSemicolon = isText(node.name, "import");
    if (isImportThatEndsWithSemicolon) {
      const params = node.params;
      done: {
        if (params.kind === ParamsKind.Value) {
          const value = params.value;
          if (statement.values.node(value).kind === CssValueParserValueKind.Unknown) {
            const bytes = statement.values.value(value);
            if (bytes !== null && endsWithText(bytes, ";")) {
              isImportThatEndsWithSemicolon = true;
              break done;
            }
          }
        }
        isImportThatEndsWithSemicolon = false;
      }
    }
    if ((node.hasBlock as boolean) && node.lineComment.length !== 0) {
      if (!endsWithSpace) this.sink.token(" ");
      this.sink.text(node.lineComment);
      sinkHardLine(this.sink);
      this.sink.token("{");
      return;
    }
    if (node.hasBlock as boolean) {
      const selector = node.selector;
      const params = node.params as Params;
      let hasInlineComment: boolean;
      if (selector !== null) {
        hasInlineComment =
          statement.selectors.node(selector).kind === SelectorKind.Unknown && lastLineHasInlineComment(statement.selectors.value(selector));
      } else if (selector === null && params.kind === ParamsKind.Text) {
        const params2 = params.value;
        hasInlineComment = lastLineHasInlineComment(cowDeref_U8s(params2));
      } else {
        hasInlineComment = false;
      }
      if (!isControlDirective) {
        if (!isControlDirective && hasInlineComment) this.sink.line();
        else this.sink.token(" ");
      }
      this.sink.token("{");
      return;
    }
    if (!(node.hasBlock as boolean) && isImportThatEndsWithSemicolon) return;
    // Otherwise the backslash would escape the `;`, as it does in Prettier's output. The value of `@if` is
    // already followed by a space.
    if (endsWithUnescapedBackslash(cowDeref_U8s(node.rawParams)) && !isControlDirective) this.sink.token(" ");
    this.sink.token(semicolon);
    this.printLineComment(node);
  }

  /** Prints `CssNode.lineComment` after a `;`. */
  printLineComment(this: Pinned<Printer>, node: Pinned<CssNode>): void {
    if (node.lineComment.length !== 0) {
      this.sink.token(" ");
      this.sink.text(node.lineComment);
    }
  }

  /**
   * `atRuleAncestorNode`, for a value. In oxfmt only an at-rule's own params count as inside it. The contents of its
   * block are printed as they would be anywhere else.
   */
  enclosingAtRule(this: Pinned<Printer>, statement: Statement): Pinned<CssNode> | null {
    "use inline";
    const atRule = statement.atRule;
    return atRule !== null && (!this.isOxfmt || statement.scope.node.kind === Kind.AtRule) ? atRule : null;
  }

  /** `isSCSSControlDirectiveNode` */
  isScssControlDirective(this: Pinned<Printer>, node: Pinned<CssNode>): boolean {
    if (!(this.context.syntax === Parser.Scss && node.kind === Kind.AtRule)) return false;
    const name = node.name;
    return isText(name, "if") || isText(name, "else") || isText(name, "for") || isText(name, "each") || isText(name, "while");
  }

  printMedia(this: Pinned<Printer>, node: MediaNode, isLast: boolean): void {
    const nodes = node.nodes;
    const children: Lasting<MediaNode[]> = nodes !== null ? nodes.all() : [];
    switch (node.kind) {
      case MediaKind.QueryList: {
        this.sink.startGroup(false);
        this.sink.startIndent();
        let isFirst: boolean = true;
        for (let index = 0; index < children.length; index++) {
          const child = children[index];
          if (child.kind === MediaKind.Query && child.value.length === 0) continue;
          const old = isFirst;
          isFirst = false;
          if (!old) this.sink.line();
          this.printMedia(child, index + 1 === children.length);
        }
        this.sink.endIndent();
        this.sink.endGroup();
        return;
      }
      case MediaKind.Query:
        for (let index = 0; index < children.length; index++) {
          const child = children[index];
          if (index > 0) this.sink.token(" ");
          this.printMedia(child, false);
        }
        if (!isLast) {
          this.sink.token(",");
          return;
        }
        return;
      case MediaKind.Type:
      case MediaKind.Value: {
        const isExpression = (node.kind as MediaKind) === MediaKind.Value && this.isOxfmt && this.context.syntax === Parser.Scss;
        const cow: Cow<Bytes, Pinned<Buf>> = isExpression
          ? withSpacesAroundOperators(node.value)
          : { kind: CowKind.Borrowed, value: node.value };
        this.sink.text(cowDeref_U8s(adjustNumbers(cowDeref_U8s(adjustStrings(cowDeref_U8s(cow), this.singleQuote)))));
        return;
      }
      case MediaKind.FeatureExpression: {
        const children = node.nodes;
        if (children === null) {
          this.sink.text(node.value);
          return;
        }
        if (children !== null && this.isOxfmt && isRangeOrCondition(node.value)) {
          const text = pinned(withSpacesInMediaFeature(node.value));
          this.sink.text(
            cowDeref_U8s(adjustNumbers(cowDeref_U8s(maybeToLowerCase(cowDeref_U8s(adjustStrings(text.bytes(), this.singleQuote)))))),
          );
          return;
        }
        if (children === null) unreachable();
        this.sink.token("(");
        for (const child of children.all()) this.printMedia(child, false);
        // `(a\ )`, which Prettier prints as `(a\)`.
        const inner = stripSuffix(node.value, ")");
        if (inner !== null && inner.length > 0 && isAsciiBlank(inner[inner.length - 1]) && endsWithUnescapedBackslash(trimAsciiEnd(inner)))
          this.sink.token(" ");
        this.sink.token(")");
        return;
      }
      case MediaKind.Feature: {
        // `value.replaceAll(/ +/g, " ")`
        const value = pinned(new Buf(node.value.length));
        for (const byte of node.value) {
          if (byte !== ch(" ") || !(value.length > 0 && value.room[value.length - 1] === ch(" "))) value.push(byte);
        }
        this.sink.text(cowDeref_U8s(maybeToLowerCase(cowDeref_U8s(adjustStrings(value.bytes(), this.singleQuote)))));
        return;
      }
      case MediaKind.Colon:
        this.sink.text(node.value);
        this.sink.token(" ");
        return;
      case MediaKind.Keyword:
        this.sink.text(cowDeref_U8s(adjustStrings(node.value, this.singleQuote)));
        return;
      case MediaKind.Url: {
        // `.replaceAll(/^url\(\s+/gi, "url(").replaceAll(/\s+\)$/g, ")")`
        let value: Pinned<Buf> = Buf.of(node.value);
        if (
          value.length >= 4 &&
          eqIgnoreAsciiCase(cut(value.room, 0, 4), letters("url(")) &&
          startsWithWhiteSpace(cut(value.room, 4, value.length))
        )
          value = concat(letters("url("), trimJsWhitespaceStart(cut(value.room, 4, value.length)));
        const rest = stripSuffix(value.bytes(), ")");
        if (rest !== null && trimJsWhitespaceEnd(rest).length < rest.length) value = concat(trimJsWhitespaceEnd(rest), letters(")"));
        this.sink.text(cowDeref_U8s(adjustStrings(value.bytes(), this.singleQuote)));
        return;
      }
      default:
        this.sink.text(node.value);
        return;
    }
  }

  printNamespace(this: Pinned<Printer>, selectors: Pinned<Selectors>, namespace: Namespace | null): void {
    if (namespace === null) return;
    if (namespace !== null && namespace.kind === NamespaceKind.Empty) {
      this.sink.token("|");
      return;
    }
    if (!(namespace !== null && namespace.kind === NamespaceKind.Name)) unreachable();
    const name = namespace.value;
    this.sink.text(trimJsWhitespace(selectors.withText(name)));
    this.sink.token("|");
  }

  /** `parent` is the selector node that contains `id`, and `previous` is `id`'s previous sibling. */
  printSelector(this: Pinned<Printer>, statement: Statement, id: u32, parent: u32 | null, previous: u32 | null): void {
    const selectors = statement.selectors;
    const node = selectors.node(id);
    const text = selectors.withText(node.value);
    const singleQuote = this.singleQuote;
    switch (node.kind) {
      case SelectorKind.Root: {
        if (!this.context.stack.hasRoom()) return;
        const insideAtRule = statement.insideAtRule([letters("custom-selector")]);
        let customSelector: Bytes | null;
        if (insideAtRule) {
          const atRule = statement.atRule;
          const bytes = atRule !== null ? (atRule.customSelector !== null ? cowDeref_U8s(atRule.customSelector) : null) : null;
          customSelector = bytes;
        } else {
          customSelector = null;
        }
        const isOnOneLine = statement.insideAtRule(PRINT_SELECTOR_TABLE);
        // One selector per line, and those hard line breaks break the group.
        this.sink.startGroup(!isOnOneLine && node.childCount > 1);
        if (customSelector !== null) {
          this.sink.text(customSelector);
          this.sink.line();
        }
        let child: u32 = node.firstChild;
        let previous: u32 | null = null;
        while (child !== 0) {
          if (previous !== null) {
            this.sink.token(",");
            if (isOnOneLine) this.sink.line();
            else sinkHardLine(this.sink);
          }
          this.printSelector(statement, child, id, previous);
          previous = child;
          child = selectors.node(child).nextSibling;
        }
        this.sink.endGroup();
        return;
      }
      case SelectorKind.Pseudo:
        if (!this.context.stack.hasRoom()) return;
        this.sink.text(cowDeref_U8s(maybeToLowerCase(text)));
        if (node.firstChild !== 0) {
          this.sink.startGroup(false);
          this.sink.token("(");
          this.sink.startIndent();
          sinkSoftLine(this.sink);
          let child: u32 = node.firstChild;
          let previous: u32 | null = null;
          while (child !== 0) {
            if (previous !== null) {
              this.sink.token(",");
              this.sink.line();
            }
            this.printSelector(statement, child, id, previous);
            previous = child;
            child = selectors.node(child).nextSibling;
          }
          this.sink.endIndent();
          sinkSoftLine(this.sink);
          this.sink.token(")");
          this.sink.endGroup();
          return;
        }
        return;
      case SelectorKind.Selector: {
        this.sink.startGroup(false);
        if (node.childCount > 2) this.sink.startIndent();
        let child: u32 = node.firstChild;
        let previous: u32 | null = null;
        while (child !== 0) {
          this.printSelector(statement, child, id, previous);
          previous = child;
          child = selectors.node(child).nextSibling;
        }
        if (node.childCount > 2) this.sink.endIndent();
        this.sink.endGroup();
        return;
      }
      case SelectorKind.Comment:
      case SelectorKind.Nesting:
        this.sink.text(text);
        return;
      case SelectorKind.String:
        this.sink.text(cowDeref_U8s(adjustStrings(text, singleQuote)));
        return;
      case SelectorKind.Tag: {
        this.printNamespace(selectors, node.namespace);
        if (previous !== null && selectors.node(previous).kind === SelectorKind.Nesting) {
          this.sink.text(text);
          return;
        }
        // `isKeyframeAtRuleKeywords`
        const isKeyframeKeyword =
          (eqIgnoreAsciiCase(text, letters("from")) || eqIgnoreAsciiCase(text, letters("to"))) && statement.isInKeyframes();
        if (isKeyframeKeyword) {
          this.sink.text(mappedBytes(text, lower).bytes());
          return;
        }
        this.sink.text(cowDeref_U8s(adjustNumbers(text)));
        return;
      }
      case SelectorKind.Id:
        // Include the `#` before it.
        this.sink.text(selectors.withText([Math.max(node.value[0] - 1, 0), node.value[1]]));
        return;
      case SelectorKind.Class: {
        if (this.isOxfmt && previous === null && text.length > 0 && isAsciiDigit(text[0]) && statement.isInKeyframes()) {
          // oxfmt treats `.50%` in `@keyframes` as a number.
          const number = selectors.withText([Math.max(node.value[0] - 1, 0), node.value[1]]);
          this.sink.text(cowDeref_U8s(adjustNumbers(number)));
          return;
        }
        const adjusted = adjustStrings(text, singleQuote);
        const numbers = adjustNumbers(text);
        if (adjusted.kind === CowKind.Borrowed && numbers.kind === CowKind.Borrowed) {
          // Include the `.` before it.
          this.sink.text(selectors.withText([Math.max(node.value[0] - 1, 0), node.value[1]]));
          return;
        }
        this.sink.token(".");
        this.sink.text(cowDeref_U8s(adjustNumbers(cowDeref_U8s(adjusted))));
        return;
      }
      case SelectorKind.Attribute: {
        this.sink.token("[");
        this.printNamespace(selectors, node.namespace);
        this.sink.text(trimJsWhitespace(selectors.withText(node.attribute)));
        const operator = node.operator;
        this.sink.text(operator !== null ? selectors.withText(operator) : NOTHING);
        if (node.hasValue) {
          const value = trimJsWhitespaceStart(text);
          let len: usize = trimJsWhitespaceEnd(value).length;
          if (len < value.length && endsWithUnescapedBackslash(cut(value, 0, len))) len++;
          const adjusted = adjustStrings(cut(value, 0, len), singleQuote);
          // `replaceEndOfLine(.., literallineWithoutBreakParent)`
          const iterator = split(cowDeref_U8s(quoteAttributeValue(adjusted, singleQuote)), letters("\n"));
          let count = 0;
          for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
            const i = count++;
            if (i > 0) this.sink.literalLine();
            this.sink.text(line);
          }
        }
        this.sink.token(node.insensitive ? " i]" : "]");
        return;
      }
      case SelectorKind.Combinator: {
        if (
          (text.length === 1 && text[0] === ch("+")) ||
          (text.length === 1 && text[0] === ch(">")) ||
          (text.length === 1 && text[0] === ch("~")) ||
          isText(text, ">>>")
        ) {
          const isFirst =
            parent !== null &&
            holdsFor(selectors.node(parent), parent2 => parent2.kind === SelectorKind.Selector && parent2.firstChild === id);
          if (!isFirst) this.sink.line();
          this.sink.text(text);
          // `:nth-child(+n+3)` and the keyframe selector `+50%`. Prettier prints a space after the sign,
          // which makes them invalid.
          let isSign: boolean =
            isFirst &&
            isText(text, "+") &&
            holdsFor(selectors.withText([node.value[1], node.value[1] + 1]), all => all.length > 0 && !isAsciiBlank(all[0]));
          if (isSign) {
            if (parent !== null) {
              const container = selectors.node(selectors.node(parent).parent);
              const kind = container.kind;
              if (kind === SelectorKind.Pseudo) {
                const all = selectors.withText(container.value);
                isSign = 5 <= all.length && eqIgnoreAsciiCase(cut(all, 0, 5), letters(":nth-"));
              } else if (kind === SelectorKind.Root) {
                isSign = statement.isInKeyframes();
              } else {
                isSign = false;
              }
            } else {
              isSign = false;
            }
          }
          if (node.nextSibling !== 0 && !isSign) this.sink.token(" ");
          return;
        }
        if (text.every(x => isAsciiBlank(x))) {
          // The first space of `.\31  .b` ends the escape and the second is the combinator. Prettier prints
          // `.\31 .b`, which is a compound selector.
          if (
            text.length > 1 &&
            previous !== null &&
            holdsFor(selectors.node(previous).value[0], name => endsWithHexEscape(selectors.withText([name, node.value[0]])))
          )
            this.sink.token(" ");
          this.sink.line();
          return;
        }
        if (startsWithText(trimJsWhitespaceStart(text), "(")) this.sink.line();
        const adjusted = adjustStrings(trimJsWhitespace(text), singleQuote);
        const adjusted2 = adjustNumbers(cowDeref_U8s(adjusted));
        if (cowDeref_U8s(adjusted2).length === 0) {
          this.sink.line();
          return;
        }
        this.sink.text(cowDeref_U8s(adjusted2));
        return;
      }
      case SelectorKind.Universal:
        this.printNamespace(selectors, node.namespace);
        this.sink.text(text);
        return;
      default:
        this.printUnknownSelector(statement, text);
        return;
    }
  }

  printUnknownSelector(this: Pinned<Printer>, statement: Statement, value: Bytes): void {
    this.isMemoizable = false;
    const cssAncestor = statement.cssAncestor(Kind.Rule);
    if (cssAncestor !== null && cssAncestor.isScssNestedProperty) {
      const cow = maybeToLowerCase(value);
      this.sink.text(cowDeref_U8s(adjustNumbers(cowDeref_U8s(adjustStrings(cowDeref_U8s(cow), this.singleQuote)))));
      return;
    }
    const values = statement.values;
    // Inside the parentheses of `selector()`.
    if (this.valueStack.length >= 2) {
      const func = this.valueStack.room[this.valueStack.length - 2];
      const parenGroup = this.valueStack.room[this.valueStack.length - 1];
      const valuesParenGroup = values.node(parenGroup);
      if (
        valuesParenGroup.kind === CssValueParserValueKind.ParenGroup &&
        valuesParenGroup.open !== 0 &&
        valuesParenGroup.close !== 0 &&
        values.node(func).kind === CssValueParserValueKind.Func
      ) {
        const bytes = values.value(func);
        if (bytes !== null && isText(bytes, "selector")) {
          const endOffset = values.node(valuesParenGroup.open).loc.getEndOffset();
          const start = endOffset !== null ? endOffset + 1 : 0;
          const end = values.node(valuesParenGroup.close).loc.getStartOffset() ?? 0;
          const selector = trimJsWhitespace(
            start <= end && end <= this.context.originalText.length ? cut(this.context.originalText, start, end) : NOTHING,
          );
          if (lastLineHasInlineComment(selector)) this.sink.breakParent();
          this.sink.text(selector);
          return;
        }
      }
    }
    // Use the original text, because the parsed copy of a Less file has some characters blanked out.
    const parent = statement.scope.node;
    if (this.valueStack.length === 0 && cowDeref_U8s(parent.rawSelector).length !== 0) {
      const end = parent.start + cowDeref_U8s(parent.rawSelector).length;
      this.sink.text(
        trimJsWhitespace(
          parent.start <= end && end <= this.context.originalText.length ? cut(this.context.originalText, parent.start, end) : NOTHING,
        ),
      );
      return;
    }
    this.sink.text(value);
  }

  /** Returns the name of the innermost function around the value node being printed. */
  valueFunction(this: Pinned<Printer>, values: Pinned<Values>): Bytes | null {
    const all = this.valueStack.all();
    let function_: u32 | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const item = all[i];
      if (values.node(item).kind === CssValueParserValueKind.Func) {
        function_ = item;
        break;
      }
    }
    return function_ !== null ? values.value(function_) : null;
  }

  /** `insideValueFunctionNode` */
  insideValueFunction(this: Pinned<Printer>, values: Pinned<Values>, name: Bytes): boolean {
    "use inline";
    const valueFunction = this.valueFunction(values);
    return valueFunction !== null && eqIgnoreAsciiCase(valueFunction, name);
  }

  /** `previous` is the node before `id` in its group. */
  printValue(this: Pinned<Printer>, statement: Statement, id: u32, previous: u32 | null): void {
    const values = statement.values;
    const node = values.node(id);
    const raw = values.value(id) ?? NOTHING;
    switch (node.kind) {
      case CssValueParserValueKind.Root:
      case CssValueParserValueKind.Value:
        if (!this.context.stack.hasRoom()) return;
        this.printChildValue(statement, id, node.group);
        return;
      case CssValueParserValueKind.CommaGroup:
        if (!this.context.stack.hasRoom()) return;
        printerPrintCommaSeparatedValueGroup(this, statement, id);
        return;
      case CssValueParserValueKind.ParenGroup:
        if (!this.context.stack.hasRoom()) return;
        printerPrintParenthesizedValueGroup(this, statement, id);
        return;
      case CssValueParserValueKind.Func: {
        if (!this.context.stack.hasRoom()) return;
        const all: Lasting<string[]> = ["not", "and", "or"];
        const isKeyword = all.some(x => eqIgnoreAsciiCase(raw, bytesNear(x)));
        this.sink.text(raw);
        if (isKeyword && statement.insideAtRule([letters("supports")])) this.sink.token(" ");
        this.printChildValue(statement, id, node.group);
        return;
      }
      case CssValueParserValueKind.Selector:
        if (!this.context.stack.hasRoom()) return;
        this.printSelector(statement, node.selector, null, null);
        return;
      case CssValueParserValueKind.Comment: {
        this.isMemoizable = false;
        const start = node.loc.getStartOffset() ?? 0;
        const end = node.loc.getEndOffset() ?? 0;
        const text = start <= end && end <= this.context.originalText.length ? cut(this.context.originalText, start, end) : NOTHING;
        if (node.inline) {
          this.sink.startLineSuffix();
          this.sink.text(trimJsWhitespaceEnd(text));
          this.sink.endLineSuffix();
          return;
        }
        this.sink.text(text);
        return;
      }
      case CssValueParserValueKind.Number: {
        const sourceText = statement.isCustomProperty() ? new ValueRef(values, id).numberSourceText() : null;
        if (sourceText !== null) {
          this.sink.text(sourceText);
          return;
        }
        this.scratch.length = 0;
        printCssNumber(raw, this.scratch);
        this.sink.text(this.scratch.bytes());
        this.sink.text(printUnit(values.withText(node.unit)));
        return;
      }
      case CssValueParserValueKind.Paren:
      case CssValueParserValueKind.Operator:
      case CssValueParserValueKind.UnicodeRange:
      case CssValueParserValueKind.Unknown:
      case CssValueParserValueKind.Comma:
        this.sink.text(raw);
        return;
      case CssValueParserValueKind.Text:
        this.sink.text(values.textOf(id));
        return;
      case CssValueParserValueKind.Word: {
        const all: Lasting<string[]> = ["initial", "inherit", "unset", "revert"];
        const isWideKeyword = all.some(x => eqIgnoreAsciiCase(raw, bytesNear(x)));
        if (((node.isColor && node.isHex) || isWideKeyword) && !statement.isCustomProperty()) {
          this.sink.text(cowDeref_U8s(toLowerCase(raw)));
          return;
        }
        this.sink.text(raw);
        return;
      }
      case CssValueParserValueKind.Colon: {
        const bytes = previous !== null ? values.value(previous) : null;
        const isEscaped = bytes !== null && endsWithText(bytes, "\\");
        this.sink.startGroup(false);
        this.sink.token(":");
        const isVerbatim = statement.isCustomProperty() && new ValueRef(values, id).whitespaceAfter() === 0;
        if (!(isEscaped || isVerbatim || this.insideValueFunction(values, letters("url")))) this.sink.line();
        this.sink.endGroup();
        return;
      }
      case CssValueParserValueKind.String:
        if (this.isOxfmt && statement.insideAtRule([letters("import")])) {
          const valueFunction = this.valueFunction(values);
          if (valueFunction !== null && !eqIgnoreAsciiCase(valueFunction, letters("url"))) {
            // `@import "a" source('b')`: oxfmt only normalizes quotes inside `url()`. A string in any other function
            // keeps its quotes.
            this.sink.text(values.rawString(id));
            return;
          }
        }
        if (statement.isCustomProperty()) {
          this.sink.text(values.rawString(id));
          return;
        }
        this.scratch.length = 0;
        printString(values.rawString(id), this.singleQuote, this.scratch);
        this.sink.text(this.scratch.bytes());
        return;
      default:
        this.sink.token("@");
        // oxfmt prints `@a!important` as `@a !important`.
        if (raw.length >= 10) {
          const at = raw.length - 10;
          const x: usize | null = this.isOxfmt && at > 0 && eqIgnoreAsciiCase(cut(raw, at), letters("!important")) ? raw.length - 10 : null;
          if (x !== null) {
            this.sink.text(cut(raw, 0, x));
            this.sink.token(" !important");
            return;
          }
        }
        this.sink.text(raw);
        return;
    }
  }

  printChildValue(this: Pinned<Printer>, statement: Statement, parent: u32, child: u32): void {
    "use inline";
    this.valueStack.push(parent);
    this.printValue(statement, child, null);
    if (this.valueStack.length > 0) this.valueStack.pop();
  }
}

/** True if the first selector in the list `selector` contains the placeholder of a JavaScript `${}`. */
function hasPlaceholderInFirstSelector(selector: Bytes): boolean {
  const at = indexOf(selector, letters("@prettier-placeholder-"));
  if (at === null) return false;
  let depth: u32 = 0;
  let quote: u8 = 0;
  for (let i = 0; i < at; i++) {
    const byte = selector[i];
    if (quote !== 0) {
      if (byte === quote) quote = 0;
      continue;
    }
    switch (byte) {
      case ch('"'):
      case ch("'"):
        quote = byte;
        continue;
      case ch("("):
      case ch("["):
        depth = (depth + 1) >>> 0;
        continue;
      case ch(")"):
      case ch("]"):
        depth = Math.max(depth - 1, 0);
        continue;
      case ch(","):
        if (depth === 0) return false;
        break;
    }
  }
  return true;
}

/**
 * True if oxfmt prints a custom property's `value` verbatim because part of it isn't a valid value in the language, as
 * in `--a: [{"b":1}]`, `--a: b:c` and `--a: 1px !b`. Prettier formats it as a value anyway. Only applies to
 * single-line values.
 */
function hasNonValueSyntax(value: Bytes, syntax: Parser): boolean {
  // The number of open `(`.
  let depth: u32 = 0;
  let at: usize = 0;
  outer: for (;;) {
    if (at >= value.length) break;
    const byte = value[at];
    const at3 = at + 1;
    const next = at3 < value.length ? value[at3] : null;
    switch (byte) {
      case 10:
        return false;
      case ch('"'):
      case ch("'"):
        at++;
        for (;;) {
          if (!(at < value.length && value[at] !== byte)) break;
          at += 1 + bitOf(value[at] === ch("\\"));
        }
        break;
      case ch("#"):
        if (syntax === Parser.Scss && next === ch("{")) {
          const more = indexOfCharUsize(cut(value, at), ch("}")) ?? 0;
          at += more;
          break;
        }
        break;
      case ch(":"):
      case ch("{"):
      case ch("}"):
      case ch("!"):
        // The placeholder of a JavaScript `${}` counts as a value.
        // Bare parentheses are only fine inside a function's parentheses.
        break outer;
      case ch("<"):
      case ch(">"):
        if (syntax === Parser.Css) break outer;
        break;
      case ch("@"):
        if (startsWithText(cut(value, at), "@prettier-placeholder-")) break;
        if (syntax !== Parser.Less || next === ch("{")) break outer;
        break;
      case ch("("): {
        if (at >= 3 && eqIgnoreAsciiCase(cut(value, at - 3, at), letters("url"))) {
          const more = indexOfCharUsize(cut(value, at), ch(")")) ?? 0;
          at += more;
          break;
        }
        const holds =
          syntax !== Parser.Scss &&
          depth === 0 &&
          !(at >= 1 && holdsFor(value[at - 1], byte => isRegexpWordByte(byte) || byte === ch("-") || byte >= 128));
        if (holds) break outer;
        depth = (depth + 1) >>> 0;
        break;
      }
      case ch(")"):
        depth = Math.max(depth - 1, 0);
        break;
    }
    at++;
  }
  return at < value.length && !containsChar(cut(value, at), 10);
}

/**
 * True if the parenthesized `text` is more than a name and a value: `(width>=1px)`, `((color) or (hover))`. False if
 * it starts with a variable or an interpolation, which oxfmt doesn't parse either. A function call's `(` doesn't
 * count.
 */
function isRangeOrCondition(text: Bytes): boolean {
  const inner: Bytes = 1 <= text.length ? cut(text, 1) : NOTHING;
  const all = trimJsWhitespaceStart(inner);
  if (all.length > 0 && (all[0] === 36 || all[0] === 64 || all[0] === 35)) return false;
  let from: usize = 0;
  for (;;) {
    const found = indexOfAny(cut(inner, from), letters("<>=("));
    if (found === null) break;
    const at = from + found;
    const isCall = inner[at] === ch("(") && at >= 1 && holdsFor(at - 1, it => !isAsciiBlank(inner[it]) && inner[it] !== ch("("));
    if (!isCall) return true;
    from = at + 1;
  }
  return false;
}

/**
 * In a media query, oxfmt puts a space on both sides of `<`, `>`, `=`, `<=` and `>=`, one after a `:`, and none after
 * a `(` or before a `)`. Prettier only understands a name, a `:` and a value, and leaves everything else alone.
 */
function withSpacesInMediaFeature(text: Bytes): Buf {
  const result = pinned(new Buf(text.length + 8));
  let from: usize = 0;
  for (;;) {
    const at2 = from;
    if (at2 >= text.length) break;
    const byte = text[at2];
    let len: usize = 1;
    matched: {
      switch (byte) {
        case ch('"'):
        case ch("'"):
          for (;;) {
            const at2 = from + len;
            if (!(at2 < text.length && text[at2] !== byte)) break;
            len += 1 + bitOf(text[from + len] === ch("\\"));
          }
          len = Math.min(len + 1, text.length - from);
          result.add(cut(text, from, from + len));
          break matched;
      }
      if (isAsciiBlank(byte)) {
        if (!(
          result.length === 0 ||
          (result.length > 0 && (result.room[result.length - 1] === 40 || result.room[result.length - 1] === 32))
        ))
          result.push(ch(" "));
        break matched;
      }
      switch (byte) {
        case ch(")"):
          if (result.length > 0 && result.room[result.length - 1] === ch(" ")) result.length > 0 ? result.pop() : null;
          result.push(byte);
          break matched;
        case ch("<"):
        case ch(">"):
        case ch("="): {
          let count = 0;
          for (let i = from; i < text.length; i++) {
            const it = text[i];
            if (!(it === 60 || it === 62 || it === 61)) break;
            count++;
          }
          len = count;
          if (!(
            result.length === 0 ||
            (result.length > 0 && (result.room[result.length - 1] === 40 || result.room[result.length - 1] === 32))
          ))
            result.push(ch(" "));
          result.add(cut(text, from, from + len));
          result.push(ch(" "));
          break matched;
        }
        case ch(":"):
          if (result.length > 0 && result.room[result.length - 1] === ch(" ")) result.length > 0 ? result.pop() : null;
          result.addShort(0x203an, 2);
          break matched;
      }
      result.push(byte);
    }
    from += len;
  }
  return result.moved();
}

/**
 * oxfmt prints `f($a)-1` in an SCSS media query as `f($a) - 1`, as it does in a value. Prettier leaves it alone.
 *
 * - `*` always gets spaces around it.
 * - `+` and `-` get them if there's no space before them and a variable, a name or a function is next to them, so not
 *   in `1+2`. A `-` after anything but a `)` is part of a name, and so is one before a letter.
 */
function withSpacesAroundOperators(value: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (indexOfAny(value, letters("+-*")) === null) return { kind: CowKind.Borrowed, value };
  const result = pinned(new Buf(value.length + 4));
  let quote: u8 = 0;
  for (let at = 0; at < value.length; at++) {
    const byte = value[at];
    if (quote !== 0 || byte === 34 || byte === 39) {
      quote = quote === 0 ? byte : byte === quote ? 0 : quote;
      result.push(byte);
      continue;
    }
    const previous = at >= 1 ? value[at - 1] : null;
    const at2 = at + 1;
    const next = at2 < value.length ? value[at2] : null;
    let isOperator: boolean;
    if (
      (byte === ch("*") && previous !== null && next !== null) ||
      (byte === ch("+") && previous !== null && previous === ch(")") && next !== null)
    ) {
      isOperator = true;
    } else if (byte === ch("-") && previous !== null && previous === ch(")") && next !== null) {
      isOperator = isAsciiDigit(next) || next === 36 || next === 40 || next === 46 || next === 32;
    } else if (byte === ch("+") && previous !== null && next !== null && !isAsciiBlank(previous)) {
      let count = 0;
      for (let i = at - 1; i >= 0; i--) {
        const it = value[i];
        let asciiAlphanumeric = isAsciiAlphanumeric(it);
        if (!asciiAlphanumeric) {
          switch (it) {
            case 36:
            case 95:
            case 45:
            case 46:
            case 37:
              asciiAlphanumeric = true;
              break;
            default:
              asciiAlphanumeric = false;
          }
        }
        if (!asciiAlphanumeric) break;
        count++;
      }
      isOperator =
        next === ch("$") ||
        isAsciiLetter(next) ||
        (count > 0 && holdsFor(value[at - count], byte => byte === ch("$") || isAsciiLetter(byte)));
    } else {
      isOperator = false;
    }
    if (isOperator && !(previous !== null && isAsciiBlank(previous))) result.push(ch(" "));
    result.push(byte);
    if (isOperator && !(next !== null && isAsciiBlank(next))) result.push(ch(" "));
  }
  return { kind: CowKind.Owned, value: result };
}

/** `text.replace(/\s*!\s*important/i, " !important")`, and the same for other words. */
function normalizeBang(text: Bytes, word: Bytes, allowsSpace: boolean): Buf {
  let from: usize = 0;
  for (;;) {
    const bang = indexOfCharPos(text, ch("!"), from);
    if (bang === null) break;
    const after = cut(text, bang + 1);
    const after2 = allowsSpace ? trimJsWhitespaceStart(after) : after;
    if (after2.length >= word.length && eqIgnoreAsciiCase(cut(after2, 0, word.length), word)) {
      const out = pinned(Buf.of(trimJsWhitespaceEnd(cut(text, 0, bang))));
      out.addShort(0x2120n, 2);
      out.add(word);
      out.add(cut(after2, word.length));
      return out.moved();
    }
    from = bang + 1;
  }
  return Buf.of(text);
}

/** `isAtWordPlaceholderNode` */
export function isAtWordPlaceholder(values: Pinned<Values>, id: u32): boolean {
  if (values.node(id).kind !== CssValueParserValueKind.AtWord) return false;
  const bytes = values.value(id);
  return bytes !== null && startsWithText(bytes, "prettier-placeholder-");
}

/** `node.value.group.group` */
function topLevelGroup(values: Pinned<Values>, root: u32): u32 | null {
  const valuesRoot = values.node(root);
  const value = values.node(valuesRoot.group);
  if (!(valuesRoot.kind === CssValueParserValueKind.Root && value.kind === CssValueParserValueKind.Value)) return null;
  return value.group;
}

/**
 * `-apple-system`, `+3em`: postcss-value-parser treats a sign that isn't at the start of a value as an operator, so
 * Prettier sees two nodes.
 */
function isSignedWord(values: Pinned<Values>, id: u32): boolean {
  const withGroups = values.withGroups(id);
  if (withGroups.length === 2) {
    const sign = withGroups[0];
    const word = withGroups[1];
    if (values.node(sign).kind === CssValueParserValueKind.Operator) {
      const firstByte = values.node(sign).firstByte;
      if ((firstByte === 45 || firstByte === 43) && values.node(word).before === Before.Empty) return true;
    }
  }
  return false;
}

/**
 * The first condition of `shouldBreakList`. `signedWordIsOne` is oxfmt's behavior, which keeps
 * `font-family: a, -apple-system` on one line.
 */
export function isListWithCommaGroup(values: Pinned<Values>, id: u32, signedWordIsOne: boolean): boolean {
  const node = values.node(id);
  const holds =
    node.kind === CssValueParserValueKind.ParenGroup &&
    node.open === 0 &&
    values
      .withGroups(id)
      .some(x => values.node(x).kind === CssValueParserValueKind.CommaGroup && !(signedWordIsOne && isSignedWord(values, x)));
  return holds;
}
