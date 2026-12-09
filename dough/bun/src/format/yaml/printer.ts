"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, endsWithText, isAsciiBlank, isText, startsWith } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, holdsFor, unreachable } from "../../../rust/core.ts";
import { saturatingAddU32 } from "../../../rust/integers.ts";
import { allFrom, anyFrom } from "../../../rust/lists.ts";
import { Vec, mappedList, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { addressOfBytes, bitOf, ch, letters, swap } from "dough";
import { contains, containsChar, indexOfAny, indexOfCharUsize, split, splitAny } from "../../bun-core/string/immutable.ts";
import {
  jsWhitespaceLen,
  trimJsWhitespace,
  trimJsWhitespaceEnd,
  trimJsWhitespaceStart,
} from "../../bun-core/string/immutable/whitespace.ts";
import { AlignmentKind, type Elements, Group, IndentCommandKind, Line } from "../css/doc.ts";
import { ProseWrap } from "../options.ts";
import type { Stack } from "../stack.ts";
import { BOM, hasNewlineBackwards, isPreviousLineEmpty, startsWithWhiteSpace } from "../text.ts";
import { Chomping, type Id, Kind, type List, type Node, type Tree, idIndex } from "./ast.ts";
import { scalarSource } from "./scalar.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";

export class Printer implements Value {
  constructor(
    readonly tree: Tree,
    /** `options.originalText` */
    readonly text: Bytes,
    readonly proseWrap: ProseWrap,
    readonly singleQuote: boolean,
    readonly bracketSpacing: boolean,
    /** `trailingComma` isn't `"none"`. */
    readonly trailingComma: boolean,
    readonly tabWidth: u32,
    /** Follow oxfmt where its output differs from Prettier's. */
    readonly isOxfmt: boolean,
    /** True if the document being printed is the last one. */
    public isLastDocument: boolean,
    /** True if the first item of the mapping or sequence that's printed next is ignored. */
    public isFirstItemIgnored: boolean,
    /** A comment that's printed after the `[` or `{` at the given position instead of after the key before it. */
    public commentInBrackets: [Id, u32] | null,
    /** `printedEmptyLineCache`: for each offset, true if the line after a node that ends there was already checked. */
    readonly printedEmptyLines: Inline<Pinned<Vec<boolean>>>,
    public lastGroupId: u32,
    /** Number of keys that enclose the node being printed. */
    public keyDepth: u32,
    /** Offset of the first non-whitespace character in the text. */
    readonly startOfContent: u32,
    /** The output doc. */
    readonly out: Pinned<Elements>,
    readonly stack: Pinned<Stack>,
  ) {}

  node(this: Pinned<Printer>, id: Id): Pinned<Node> {
    return this.tree.nodes.room[idIndex(id)];
  }

  /** `node.content`, `node.key`, `node.head`: the first child. */
  firstChild(this: Pinned<Printer>, node: Pinned<Node>): Pinned<Node> | null {
    "use inline";
    const id = node.children.first;
    return id !== null ? this.node(id) : null;
  }

  source(this: Pinned<Printer>, node: Pinned<Node>): Bytes {
    "use inline";
    return node.position.start.offset <= node.position.end.offset && node.position.end.offset <= this.text.length
      ? cut(this.text, node.position.start.offset, node.position.end.offset)
      : NOTHING;
  }

  parent(this: Pinned<Printer>, node: Pinned<Node>): Pinned<Node> | null {
    "use inline";
    const nodeParent = node.parent;
    return nodeParent !== null ? this.node(nodeParent) : null;
  }

  /** `getLastDescendantNode` */
  lastDescendant(this: Pinned<Printer>, node: Pinned<Node>): Pinned<Node> {
    "use inline";
    for (;;) {
      const last = node.children.last;
      if (last === null) break;
      node = this.node(last);
    }
    return node;
  }

  startAlign(this: Pinned<Printer>, width: u32): void {
    "use inline";
    this.out.startIndent({ kind: IndentCommandKind.Align, value: { kind: AlignmentKind.Spaces, value: width } });
  }

  /** Makes `printNextEmptyLine` print nothing after `id`. */
  suppressNextEmptyLine(this: Pinned<Printer>, id: Id): void {
    "use inline";
    const end = this.node(id).position.end.offset;
    if (end < this.printedEmptyLines.length) this.printedEmptyLines.room[end] = true;
  }

  /**
   * oxfmt's single rule for empty lines between the parts of a stream: a line break, plus an empty line if the
   * source has one before `next`.
   */
  printLineBreakBefore(this: Pinned<Printer>, next: u32): void {
    "use inline";
    this.out.hardLine();
    if (isPreviousLineEmpty(this.text, next)) this.out.hardLine();
  }

  /** `join(hardline, path.map(print, ..))`, for comments. */
  printComments(this: Pinned<Printer>, comments: Pinned<List>): void {
    const iterator = pinned(this.tree.items(comments));
    let count = 0;
    for (let comment: Id | null = iterator.iteratorNext(); comment !== null; comment = iterator.iteratorNext()) {
      const i = count++;
      if (i > 0) this.out.hardLine();
      // `isLastDescendant` is never read for a comment.
      this.print(comment, false);
    }
  }

  /** `join(hardline, path.map(print, "children"))` */
  printChildren(this: Pinned<Printer>, node: Pinned<Node>, isLastDescendant: boolean): void {
    const iterator = pinned(this.tree.items(node.children));
    let count = 0;
    for (let child: Id | null = iterator.iteratorNext(); child !== null; child = iterator.iteratorNext()) {
      const i = count++;
      if (i > 0) this.out.hardLine();
      this.print(child, isLastDescendant && node.children.last === child);
    }
  }

  /** `isNextLineEmpty` */
  isNextLineEmpty(this: Pinned<Printer>, node: Pinned<Node>): boolean {
    const from = Math.max(node.position.end.offset - 1, 0);
    const rest = from <= this.text.length ? cut(this.text, from) : NOTHING;
    // Skip the rest of the line, whatever it is. It's usually one character.
    let count = 0;
    for (const item of rest) {
      if (item === 10) break;
      count++;
    }
    const from2 = count + 1;
    let rest2: Bytes = from2 <= rest.length ? cut(rest, from2) : NOTHING;
    for (;;) {
      let count = 0;
      for (const item of rest2) {
        if (item !== ch(" ")) break;
        count++;
      }
      rest2 = cut(rest2, count);
      const len = jsWhitespaceLen(rest2);
      if (len === 0) return false;
      if (rest2[0] === 10) return true;
      rest2 = cut(rest2, len);
    }
  }

  /** `printNextEmptyLine`: true if it returns a `softline`. */
  hasNextEmptyLine(this: Pinned<Printer>, node: Pinned<Node>): boolean {
    const at = node.position.end.offset;
    let holds: boolean;
    if (at < this.printedEmptyLines.length) {
      const old = this.printedEmptyLines.room[at];
      this.printedEmptyLines.room[at] = true;
      holds = !old;
    } else {
      holds = false;
    }
    if (!(holds && this.isNextLineEmpty(node))) return false;
    const parent = this.parent(node);
    return !(parent !== null && shouldPrintEndComments(parent));
  }

  /** `hasPrettierIgnore` */
  hasPrettierIgnore(this: Pinned<Printer>, node: Pinned<Node>): boolean {
    const kind = node.kind;
    let comments: Pinned<List>;
    if (kind === Kind.DocumentBody) {
      const parent = this.parent(node);
      const head = parent !== null ? this.firstChild(parent) : null;
      if (head !== null) comments = head.endComments.copy();
      else return false;
    } else {
      comments = node.leadingComments.copy();
    }
    const comment = comments.last;
    if (comment === null) return false;
    const rest = trimJsWhitespace(this.node(comment).value);
    return isText(rest, "prettier-ignore") || (isText(rest, "oxfmt-ignore") && this.isOxfmt);
  }

  /**
   * The fast path of `print`, which covers most nodes: a one-line scalar or an alias, or a key or value that holds
   * nothing else. Each prints as a group with one text in it. For any other node it returns false without writing
   * anything.
   */
  tryPrintText(this: Pinned<Printer>, node: Pinned<Node>): boolean {
    if (!isBare(node)) return false;
    const kind = node.kind;
    let scalar: Pinned<Node>;
    if (kind === Kind.MappingKey || kind === Kind.MappingValue || kind === Kind.FlowSequenceItem) {
      const content = this.firstChild(node);
      if (content !== null && isBare(content)) scalar = content;
      else return false;
    } else {
      scalar = node;
    }
    const scalarKind = scalar.kind;
    if (scalarKind !== Kind.Alias) {
      if (!(
        (scalarKind === Kind.Plain || scalarKind === Kind.QuoteDouble || scalarKind === Kind.QuoteSingle) &&
        this.proseWrap === ProseWrap.Preserve &&
        scalar.position.start.line === scalar.position.end.line
      ))
        return false;
    }
    this.out.textGroup();
    this.printNode(scalar, false);
    return true;
  }

  /**
   * `genericPrint`. `isLastDescendant` is `isLastDescendantNode(path)`. It only matters for a node that isn't a
   * comment, a tag or an anchor.
   */
  print(this: Pinned<Printer>, id: Id, isLastDescendant: boolean): void {
    const node = this.node(id);
    if (this.tryPrintText(node) || !this.stack.hasRoom()) return;
    if (node.kind !== Kind.MappingValue && !node.leadingComments.isEmpty()) {
      this.printComments(node.leadingComments.copy());
      this.out.hardLine();
    }
    const properties: Lasting<(u32 | null)[]> = [node.tag, node.anchor];
    if (this.isOxfmt) {
      if (properties[0] !== null && properties[1] !== null) {
        const tag = properties[0]!;
        const anchor = properties[1]!;
        if (this.node(anchor).position.start.offset < this.node(tag).position.start.offset) swap(properties, 0, 1);
      }
    }
    let count = 0;
    for (const index of properties) {
      if (index === null) continue;
      const i = count++;
      if (i > 0) this.out.token(" ");
      this.print(index, false);
    }
    const kind = node.kind as Kind;
    let holds: boolean;
    switch (kind) {
      case Kind.Mapping:
      case Kind.Sequence:
      case Kind.Comment:
      case Kind.Directive:
      case Kind.MappingItem:
      case Kind.SequenceItem:
        holds = true;
        break;
      default:
        holds = false;
    }
    const hasNextEmptyLine = holds && !(isLastDescendant && node.kind !== Kind.Comment) && this.hasNextEmptyLine(node);
    if (node.tag !== null || node.anchor !== null) {
      const kind = node.kind;
      if ((kind === Kind.Sequence || kind === Kind.Mapping) && node.middleComments.isEmpty()) this.out.hardLine();
      else this.out.token(" ");
    }
    if (!node.middleComments.isEmpty()) {
      if (node.middleComments.len !== 1) this.out.hardLine();
      this.printComments(node.middleComments.copy());
      this.out.hardLine();
    }
    let isIgnored = this.hasPrettierIgnore(node);
    if (this.isOxfmt) {
      // In oxfmt the comment applies to a single node. Before a mapping or a sequence, that's its first item.
      const kind = node.kind;
      if (kind === Kind.Mapping || kind === Kind.Sequence) {
        const old = isIgnored;
        isIgnored = false;
        this.isFirstItemIgnored = old;
      } else if (kind === Kind.MappingItem || kind === Kind.SequenceItem) {
        const old = this.isFirstItemIgnored;
        this.isFirstItemIgnored = false;
        isIgnored ||= old;
      }
    }
    if (isIgnored) {
      // `replaceEndOfLine`
      const iterator = split(trimJsWhitespaceEnd(this.source(node)), letters("\n"));
      let count = 0;
      for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
        const i = count++;
        if (i > 0) {
          this.out.line(Line.Literal);
          this.out.breakParent();
        }
        this.out.text(line);
      }
    } else {
      this.out.startGroup(Group.default());
      this.printNode(node, isLastDescendant);
      this.out.endGroup();
    }
    const comment = node.trailingComment;
    if (comment !== null) {
      const kind = node.kind;
      if (!(kind === Kind.Document || kind === Kind.DocumentHead)) {
        const commentInBrackets = this.commentInBrackets;
        if (commentInBrackets === null || commentInBrackets[0] !== comment) {
          const parent = this.parent(node);
          let isKeyOfMapping: boolean;
          if (parent !== null) {
            isKeyOfMapping = parent.kind === Kind.MappingKey;
            if (isKeyOfMapping) {
              const parent2 = this.parent(parent);
              const node = parent2 !== null ? this.parent(parent2) : null;
              isKeyOfMapping = node !== null && (node.kind === Kind.Mapping || this.isOxfmt);
            }
          } else {
            isKeyOfMapping = false;
          }
          this.out.startLineSuffix();
          if (!(node.kind === Kind.MappingValue && node.children.isEmpty())) this.out.token(" ");
          if (!(isKeyOfMapping && isInlineNode(node))) this.out.breakParent();
          if (this.isOxfmt) this.suppressNextEmptyLine(comment);
          this.print(comment, false);
          this.out.endLineSuffix();
        }
      }
    }
    if (shouldPrintEndComments(node)) {
      const isAligned = node.kind === Kind.SequenceItem;
      if (isAligned) this.startAlign(2);
      const iterator = pinned(this.tree.items(node.endComments));
      for (let comment: Id | null = iterator.iteratorNext(); comment !== null; comment = iterator.iteratorNext()) {
        this.out.hardLine();
        if (isPreviousLineEmpty(this.text, this.node(comment).position.start.offset)) this.out.hardLine();
        this.print(comment, false);
      }
      if (isAligned) this.out.endIndent();
    }
    if (hasNextEmptyLine) this.out.line(Line.Soft);
  }

  printNode(this: Pinned<Printer>, node: Pinned<Node>, isLastDescendant: boolean): void {
    const tree = this.tree;
    switch (node.kind) {
      case Kind.Root: {
        const last = this.lastDescendant(node);
        const source = this.source(last);
        // In oxfmt a file always ends with a line break, and here the scalar kept none.
        const kind = last.kind;
        let shouldPrintHardline = !((kind === Kind.BlockLiteral || kind === Kind.BlockFolded) && last.chomping === Chomping.Keep);
        if (!shouldPrintHardline) {
          shouldPrintHardline = this.isOxfmt;
          if (shouldPrintHardline) {
            const newline = indexOfCharUsize(source, 10);
            shouldPrintHardline =
              newline === null || holdsFor(newline + 1, from => allFrom(from, source.length, i => source[i] === ch(" ")));
          }
        }
        let keepsLineBreaks: boolean = false;
        const iterator = pinned(tree.items(node.children));
        let count = 0;
        for (let child: Id | null = iterator.iteratorNext(); child !== null; child = iterator.iteratorNext()) {
          const i = count++;
          const document = this.node(child);
          if (i > 0) {
            if (this.isOxfmt && !keepsLineBreaks) this.printLineBreakBefore(this.startOfDocument(document));
            else this.out.hardLine();
          }
          this.isLastDocument = document.next === null;
          // In oxfmt, the spacing between two documents doesn't depend on their content.
          this.print(child, this.isLastDocument || this.isOxfmt);
          const last = this.lastDescendant(document);
          const kind = last.kind;
          keepsLineBreaks = (kind === Kind.BlockLiteral || kind === Kind.BlockFolded) && last.chomping === Chomping.Keep;
          const id = document.next;
          if (this.shouldPrintDocumentEndMarker(document, id !== null ? this.node(id) : null)) {
            keepsLineBreaks = false;
            if (shouldPrintHardline && !(this.isOxfmt && this.isEmpty(document))) this.out.hardLine();
            this.out.token("...");
            const comment = document.trailingComment;
            if (comment !== null) {
              this.out.token(" ");
              this.print(comment, false);
            }
          }
        }
        if (shouldPrintHardline) {
          this.out.hardLine();
          return;
        }
        return;
      }
      case Kind.Document: {
        const { first: headId, last: bodyId, len: x } = node.children;
        if (!(headId !== null && bodyId !== null && x === 2)) return;
        const head = this.node(headId);
        const body = this.node(bodyId);
        let hasHead: boolean = false;
        // Prettier puts it at the start of a line, where it would be read as a marker.
        const it = this.firstChild(body);
        let looksLikeMarker: boolean;
        if (it !== null) {
          let holds: boolean = it.kind === Kind.Plain && it.tag === null && it.anchor === null && it.leadingComments.isEmpty();
          if (holds) {
            const source = this.source(it);
            done2: {
              if (source.length >= 3 && source[0] === ch("-") && source[1] === ch("-") && source[2] === ch("-")) {
                const rest = cut(source, 3);
                if (rest.length === 0 || isAsciiBlank(rest[0])) {
                  holds = true;
                  break done2;
                }
              }
              done3: {
                if (source.length >= 3 && source[0] === ch(".") && source[1] === ch(".") && source[2] === ch(".")) {
                  const rest = cut(source, 3);
                  if (rest.length === 0 || isAsciiBlank(rest[0])) {
                    holds = true;
                    break done3;
                  }
                }
                holds = false;
              }
            }
          }
          looksLikeMarker = holds;
        } else {
          looksLikeMarker = false;
        }
        // `shouldPrintDocumentHeadEndMarker`
        if (
          node.directivesEndMarker ||
          looksLikeMarker ||
          !head.children.isEmpty() ||
          !head.endComments.isEmpty() ||
          head.trailingComment !== null
        ) {
          if (!head.children.isEmpty() || !head.endComments.isEmpty()) {
            this.print(headId, isLastDescendant);
            this.out.hardLine();
          }
          this.out.token("---");
          const comment = head.trailingComment;
          if (comment !== null) {
            this.out.token(" ");
            this.print(comment, false);
          }
          hasHead = true;
        }
        if (!body.children.isEmpty() || !body.endComments.isEmpty()) {
          if (hasHead && (!looksLikeMarker || head.trailingComment !== null)) this.out.hardLine();
          if (looksLikeMarker) this.out.token(" ");
          this.print(bodyId, isLastDescendant);
          return;
        }
        return;
      }
      case Kind.DocumentHead:
        this.printChildren(node, isLastDescendant);
        if (!node.children.isEmpty() && !node.endComments.isEmpty()) this.out.hardLine();
        this.printComments(node.endComments.copy());
        return;
      case Kind.DocumentBody: {
        this.printChildren(node, isLastDescendant);
        const lastChild = node.children.last;
        const firstComment = node.endComments.first;
        if (lastChild !== null && firstComment !== null) {
          const last = this.lastDescendant(node);
          const start = this.node(firstComment).position.start.offset;
          const kind = last.kind;
          const isBlock = kind === Kind.BlockFolded || kind === Kind.BlockLiteral;
          let hardLines: usize;
          if (this.isOxfmt && !hasNewlineBackwards(this.text, start)) {
            // It stays on its line. A tag or anchor with nothing after it has already printed a space.
            if (this.source(last).length !== 0) this.out.token(" ");
            hardLines = 0;
          } else if (this.isOxfmt && !(isBlock && last.chomping === Chomping.Keep)) {
            hardLines = 1 + bitOf(isPreviousLineEmpty(this.text, start));
          } else if (isBlock) {
            // A block scalar that keeps its line breaks already ends with one.
            if (last.chomping === Chomping.Keep) hardLines = 0;
            else hardLines = 2;
          } else {
            const keepsEmptyLine = this.node(lastChild).kind === Kind.Mapping && isPreviousLineEmpty(this.text, start);
            if (keepsEmptyLine) hardLines = 2;
            else hardLines = 1;
          }
          for (let i = 0; i < hardLines; i++) this.out.hardLine();
        }
        if (this.isOxfmt) {
          const last = node.endComments.last;
          if (last !== null) this.suppressNextEmptyLine(last);
        }
        this.printComments(node.endComments.copy());
        return;
      }
      case Kind.Directive: {
        // The name without the `%`, and the parameters.
        this.out.token("%");
        const iterator = splitAny(trimJsWhitespace(node.value), letters(" \t"));
        let count = 0;
        for (let part = iterator.next(); part !== null; part = iterator.next()) {
          if (part.length === 0) continue;
          const i = count++;
          if (i > 0) this.out.token(" ");
          this.out.text(i === 0 ? (stripPrefix(part, "%") ?? part) : part);
        }
        return;
      }
      case Kind.Comment:
        this.out.token("#");
        this.out.text(node.value);
        return;
      case Kind.Alias:
        this.out.token("*");
        this.out.text(node.value);
        return;
      case Kind.Tag:
        this.out.text(this.source(node));
        return;
      case Kind.Anchor:
        this.out.token("&");
        this.out.text(node.value);
        return;
      case Kind.Plain:
        this.printFlowScalarContent(node, this.source(node));
        return;
      case Kind.QuoteDouble:
      case Kind.QuoteSingle:
        this.printQuoted(node);
        return;
      case Kind.BlockFolded:
      case Kind.BlockLiteral:
        this.printBlock(node, isLastDescendant);
        return;
      case Kind.Mapping:
      case Kind.Sequence:
        this.printChildren(node, isLastDescendant);
        return;
      case Kind.SequenceItem: {
        this.out.token("- ");
        this.startAlign(2);
        const content = node.children.first;
        if (content !== null) this.print(content, isLastDescendant);
        this.out.endIndent();
        return;
      }
      case Kind.MappingKey:
      case Kind.MappingValue:
      case Kind.FlowSequenceItem: {
        const content = node.children.first;
        if (content !== null) {
          this.print(content, isLastDescendant);
          return;
        }
        return;
      }
      case Kind.MappingItem:
      case Kind.FlowMappingItem:
        this.printMappingItem(node, isLastDescendant);
        return;
      default:
        this.printFlowMapping(node, isLastDescendant);
        return;
    }
  }

  /** Source offset of the first thing that's printed for a document. */
  startOfDocument(this: Pinned<Printer>, document: Pinned<Node>): u32 {
    const start = document.position.start.offset;
    const head = this.firstChild(document);
    if (head === null) return start;
    const all: Lasting<(u32 | null)[]> = [head.children.first, head.endComments.first];
    let sum: u32 = start;
    for (const item of all) {
      if (item === null) continue;
      sum = Math.min(sum, this.node(item).position.start.offset);
    }
    return sum;
  }

  /** True if nothing is printed for it except its end marker. */
  isEmpty(this: Pinned<Printer>, document: Pinned<Node>): boolean {
    if (document.directivesEndMarker) return false;
    const iterator = pinned(this.tree.items(document.children));
    let found: boolean = true;
    for (let next: Id | null = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      const part = this.node(next);
      if (!(part.children.isEmpty() && part.endComments.isEmpty() && part.trailingComment === null)) {
        found = false;
        break;
      }
    }
    return found;
  }

  /** `shouldPrintDocumentEndMarker` */
  shouldPrintDocumentEndMarker(this: Pinned<Printer>, document: Pinned<Node>, next: Pinned<Node> | null): boolean {
    if (document.documentEndMarker || document.trailingComment !== null) return true;
    // In oxfmt, comments between two documents don't justify adding a `...`.
    const head = next !== null ? this.firstChild(next) : null;
    return head !== null && (!head.children.isEmpty() || (!this.isOxfmt && !head.endComments.isEmpty()));
  }

  printQuoted(this: Pinned<Printer>, node: Pinned<Node>): void {
    const source = this.source(node);
    const to = Math.max(source.length - 1, 0);
    const raw: Bytes = 1 <= to && to <= source.length ? cut(source, 1, to) : NOTHING;
    const isDouble = node.kind === Kind.QuoteDouble;
    // `/\\[^"]/`
    let quote: Bytes;
    let holds: boolean = !isDouble && containsChar(raw, ch("\\"));
    if (!holds) {
      holds = isDouble;
      if (holds) {
        const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, raw.length]);
        const from = ref.value[0];
        const end = ref.value[1];
        holds = anyFrom(from, end, i => raw[i - 1] === ch("\\") && raw[i] !== ch('"'));
      }
    }
    let content: Cow<Bytes, Pinned<Buf>>;
    if (holds) {
      // Only double quotes support escapes, and a backslash in single quotes doesn't need one.
      quote = isDouble ? letters('"') : letters("'");
      content = { kind: CowKind.Borrowed, value: raw };
    } else if (containsChar(raw, ch('"'))) {
      let content2: Cow<Bytes, Pinned<Buf>>;
      if (!isDouble) {
        content2 = { kind: CowKind.Borrowed, value: raw };
      } else {
        // `.replaceAll('\\"', '"').replaceAll("'", "''")`
        const content = pinned(new Buf(raw.length));
        let i: usize = 0;
        for (;;) {
          const at = i;
          if (at >= raw.length) break;
          const byte = raw[at];
          done4: {
            if (byte === ch("\\")) {
              const at = i + 1;
              if (at < raw.length && raw[at] === ch('"')) {
                content.push(ch('"'));
                i++;
                break done4;
              }
            }
            if (byte === ch("'")) content.addShort(0x2727n, 2);
            else content.push(byte);
          }
          i++;
        }
        content2 = { kind: CowKind.Owned, value: content };
      }
      quote = letters("'");
      content = content2;
    } else if (containsChar(raw, ch("'"))) {
      let content2: Cow<Bytes, Pinned<Buf>>;
      if (isDouble) {
        content2 = { kind: CowKind.Borrowed, value: raw };
      } else {
        // `.replaceAll("''", "'")`
        const content = pinned(new Buf(raw.length));
        let i: usize = 0;
        for (;;) {
          const at = i;
          if (at >= raw.length) break;
          const byte = raw[at];
          content.push(byte);
          const holds = byte === ch("'") && holdsFor(i + 1, at => at < raw.length && raw[at] === ch("'"));
          i += holds ? 2 : 1;
        }
        content2 = { kind: CowKind.Owned, value: content };
      }
      quote = letters('"');
      content = content2;
    } else {
      quote = this.singleQuote ? letters("'") : letters('"');
      content = { kind: CowKind.Borrowed, value: raw };
    }
    this.out.text(quote);
    this.printFlowScalarContent(node, cowDeref_U8s(content));
    this.out.text(quote);
  }

  /** `printFlowScalarContent` */
  printFlowScalarContent(this: Pinned<Printer>, node: Pinned<Node>, content: Bytes): void {
    // Fast path: most scalars are a single line that's printed unchanged.
    if (this.proseWrap === ProseWrap.Preserve && node.position.start.line === node.position.end.line) {
      wordsWriteFill(wordsLine(content), this.out);
      return;
    }
    const all = this.flowScalarLineContents(node.kind, content).all();
    for (let index = 0; index < all.length; index++) {
      const words = all[index];
      if (index > 0) this.out.hardLine();
      wordsWriteFill(words, this.out);
    }
  }

  /** `getFlowScalarLineContents` */
  flowScalarLineContents(this: Pinned<Printer>, kind: Kind, content: Bytes): Vec<Words> {
    const iterator = split(content, letters("\n"));
    const rawLines = pinned(new Vec<Bytes>());
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) rawLines.push(next);
    const count = rawLines.length;
    const bytess = rawLines.all();
    for (let index = 0; index < bytess.length; index++) {
      const x = index === 0;
      const x2 = index + 1 === count;
      bytess[index] =
        x && x2
          ? bytess[index]
          : !x && !x2
            ? trimJsWhitespace(bytess[index])
            : x && !x2
              ? trimJsWhitespaceEnd(bytess[index])
              : trimJsWhitespaceStart(bytess[index]);
    }
    if (this.proseWrap === ProseWrap.Preserve) return mappedList<Bytes, Words>(rawLines.all(), item => wordsLine(item)).moved();
    const lines = pinned(new Vec<Pinned<Vec<Bytes>>>());
    const rawLinesBytess = rawLines.all();
    for (let index = 0; index < rawLinesBytess.length; index++) {
      const line = rawLinesBytess[index];
      const words = pinned(splitWithSingleSpace(line));
      const last = lines.length - 1;
      done: {
        if (lines.length > 0) {
          const lastLine = lines.room[last];
          if (
            index > 0 &&
            rawLines.room[index - 1].length !== 0 &&
            words.length !== 0 &&
            !(kind === Kind.QuoteDouble && lastLine.length > 0 && endsWithText(lastLine.room[lastLine.length - 1], "\\"))
          ) {
            // A backslash at the end of a line in double quotes stays there.
            lastLine.add(words.all());
            break done;
          }
        }
        lines.push(words);
      }
    }
    return joinWords(lines, (this.proseWrap as ProseWrap) === ProseWrap.Never);
  }

  /** `getBlockValueLineContents`. `itemColumn` is the zero-based column of the item that contains `node`, if any. */
  blockValueLineContents(this: Pinned<Printer>, node: Pinned<Node>, itemColumn: u32 | null, isLastDescendant: boolean): Vec<Words> {
    if (node.position.start.line === node.position.end.line) return new Vec<Words>();
    // Skip the line with the `>` or `|`.
    const source = this.source(node);
    const newline = indexOfCharUsize(source, 10);
    if (newline === null) return new Vec<Words>();
    const content = cut(source, newline + 1);
    if (content.length === 0) return new Vec<Words>();
    const indent = node.indent;
    let leadingSpaceCount: usize;
    if (indent === null) {
      // `/^(?<leadingSpace> *)[^\n\r ]/m`
      const iterator = split(content, letters("\n"));
      let found: usize | null = null;
      for (let iteratorLine = iterator.iteratorNext(); iteratorLine !== null; iteratorLine = iterator.iteratorNext()) {
        let count = 0;
        for (const item of iteratorLine) {
          if (item !== ch(" ")) break;
          count++;
        }
        if (count < iteratorLine.length) {
          found = count;
          break;
        }
      }
      leadingSpaceCount = found ?? USIZE_MAX;
    } else if (itemColumn !== null) {
      leadingSpaceCount = saturatingAddU32(itemColumn, indent);
    } else {
      leadingSpaceCount = Math.max(indent - 1, 0);
    }
    // Only strip spaces. Prettier strips `leadingSpaceCount` characters from every line, spaces or not.
    const iterator = split(content, letters("\n"));
    const rawLines = pinned(new Vec<Bytes>());
    for (let iteratorLine = iterator.iteratorNext(); iteratorLine !== null; iteratorLine = iterator.iteratorNext()) {
      const count = Math.min(iteratorLine.length, leadingSpaceCount);
      let count2 = 0;
      for (let i = 0; i < count; i++) {
        if (iteratorLine[i] !== ch(" ")) break;
        count2++;
      }
      rawLines.push(cut(iteratorLine, count2));
    }
    let lines: Pinned<Vec<Words>>;
    if (this.proseWrap === ProseWrap.Preserve || node.kind === Kind.BlockLiteral) {
      lines = mappedList<Bytes, Words>(rawLines.all(), item => wordsLine(item));
    } else {
      const lines2 = pinned(new Vec<Pinned<Vec<Bytes>>>());
      const bytess = rawLines.all();
      for (let index = 0; index < bytess.length; index++) {
        const line = bytess[index];
        // A more-indented line isn't folded, so oxfmt leaves it unchanged.
        // Prettier tests the array, which is coerced to its words joined by commas.
        const words = this.isOxfmt && startsWithWhiteSpace(line) ? pinned(vecOf([line])) : pinned(splitWithSingleSpace(line));
        const last = lines2.length - 1;
        done2: {
          if (lines2.length > 0) {
            const lastLine = lines2.room[last];
            if (index > 0 && words.length !== 0 && rawLines.room[index - 1].length !== 0) {
              const word = words.length > 0 ? words.room[0] : null;
              if (!(word !== null && startsWithWhiteSpace(word))) {
                const lastLineWord = lastLine.length > 0 ? lastLine.room[0] : null;
                if (!(lastLineWord !== null && startsWithWhiteSpace(lastLineWord))) {
                  const word = lastLine.length > 0 ? lastLine.room[lastLine.length - 1] : null;
                  if (!(word !== null && trimJsWhitespaceEnd(word).length < word.length)) {
                    lastLine.add(words.all());
                    break done2;
                  }
                }
              }
            }
          }
          lines2.push(words);
        }
      }
      // No whitespace at the end of a line: a word that ends with whitespace is merged with the next word.
      const merged = pinned(roomy<Words>(lines2.length));
      for (const words of lines2.all()) {
        const bytess = words.all();
        let found: boolean = false;
        let count = 0;
        for (let i = bytess.length - 1; i >= 0; i--) {
          if (!(count++ >= 1)) continue;
          const word = bytess[i];
          if (trimJsWhitespaceEnd(word).length < word.length) {
            found = true;
            break;
          }
        }
        if (!found && (this.proseWrap as ProseWrap) !== ProseWrap.Never) {
          merged.push({ kind: WordsKind.Slices, value: words });
          continue;
        }
        // In Prettier, the trailing empty lines of a scalar that keeps them are lines with one empty word at
        // this point. So it doesn't recognize the last one as the line break that ends the scalar, and it
        // prints one line too many.
        if (words.length === 0 && node.chomping === Chomping.Keep) {
          merged.push({ kind: WordsKind.None });
          continue;
        }
        if ((this.proseWrap as ProseWrap) === ProseWrap.Never) {
          const buf = pinned(new Buf());
          let isFirst = true;
          for (const word of words.all()) {
            if (!isFirst) buf.push(ch(" "));
            isFirst = false;
            buf.add(word);
          }
          merged.push({ kind: WordsKind.Joined, value: buf });
          continue;
        }
        // The words are adjacent in the source, separated by one space, so merging them only extends the
        // slice.
        const slices = pinned(roomy<Bytes>(words.length));
        for (const word of words.all()) {
          const last = slices.length - 1;
          if (slices.length > 0 && trimJsWhitespaceEnd(slices.room[last]).length < slices.room[last].length) {
            const start = addressOfBytes(slices.room[last]) - addressOfBytes(this.text);
            slices.room[last] = cut(this.text, start, start + slices.room[last].length + 1 + word.length);
          } else {
            slices.push(word);
          }
        }
        merged.push({ kind: WordsKind.Slices, value: slices });
      }
      lines = merged;
    }
    // `removeUnnecessaryTrailingNewlines`
    if (node.chomping === Chomping.Keep) {
      if ((endsWithText(content, "\n") || this.isOxfmt) && lines.length > 0 && wordsIsEmpty(lines.room[lines.length - 1]))
        lines.length > 0 ? lines.pop() : null;
      return lines.moved();
    }
    const wordss = lines.all();
    let count = 0;
    for (let i = wordss.length - 1; i >= 0; i--) {
      const words = wordss[i];
      let holds: boolean;
      switch (words.kind) {
        case WordsKind.None:
          // Spaces past the indentation are part of the value. Prettier treats a line of only spaces as empty.
          holds = true;
          break;
        case WordsKind.One: {
          const word = words.value;
          holds = word.length === 0;
          break;
        }
        case WordsKind.Slices:
          holds = words.value.all().every(x => x.length === 0);
          break;
        case WordsKind.Joined: {
          const text = words.value;
          holds = text.length === 0;
          break;
        }
      }
      if (!holds) break;
      count++;
    }
    // One stays as the next empty line.
    const removed = count === 0 ? 0 : count >= 2 && !isLastDescendant ? count - 1 : count;
    lines.truncate(lines.length - removed);
    return lines.moved();
  }

  /** `printBlock` */
  printBlock(this: Pinned<Printer>, node: Pinned<Node>, isLastDescendant: boolean): void {
    let parent = this.parent(node);
    for (;;) {
      if (parent === null) break;
      const kind = parent.kind;
      const node = !(kind === Kind.MappingItem || kind === Kind.SequenceItem) ? parent : null;
      if (node === null) break;
      parent = this.parent(node);
    }
    const itemColumn: u32 | null = parent !== null ? Math.max(parent.position.start.column - 1, 0) : null;
    this.out.text(node.kind === Kind.BlockFolded ? letters(">") : letters("|"));
    const indent = node.indent;
    if (indent !== null) this.out.text(bytesNear(String(indent)));
    switch (node.chomping) {
      case Chomping.Clip:
        break;
      case Chomping.Keep:
        this.out.token("+");
        break;
      default:
        this.out.token("-");
        break;
    }
    const comment = node.indicatorComment;
    if (comment !== null) {
      // oxfmt doesn't count it when it checks whether the `|` fits after the key.
      if (this.isOxfmt) this.out.startLineSuffix();
      this.out.token(" ");
      this.print(comment, false);
      if (this.isOxfmt) this.out.endLineSuffix();
    }
    const lines = pinned(this.blockValueLineContents(node, itemColumn, isLastDescendant));
    const nodeIndent = node.indent;
    if (nodeIndent === null) {
      this.out.startIndent({ kind: IndentCommandKind.Dedent });
      this.startAlign(this.tabWidth);
    } else if (nodeIndent !== null && itemColumn !== null) {
      // The indentation indicator is relative to the item. Prettier keeps the lines in their original columns, so
      // if the item moves, the value changes or the output isn't valid YAML.
      this.out.startIndent({ kind: IndentCommandKind.Dedent });
      this.startAlign(nodeIndent);
    } else {
      if (nodeIndent === null) unreachable();
      this.out.startIndent({ kind: IndentCommandKind.DedentToRoot });
      this.startAlign(Math.max(nodeIndent - 1, 0));
    }
    const out = this.out;
    const all = lines.all();
    for (let index = 0; index < all.length; index++) {
      const words = all[index];
      if (index === 0) out.hardLine();
      wordsWriteFill(words, out);
      // Trailing spaces and tabs are part of the value. Prettier drops them from the last line, because the hard
      // line after the scalar trims them (prettier#19764).
      if (wordsEndsWithSpaceOrTab(words)) out.keepTrailingWhitespace();
      if (index + 1 !== lines.length) {
        if (wordsIsEmpty(words)) {
          out.hardLine();
        } else {
          out.startIndent({ kind: IndentCommandKind.MarkAsRoot });
          out.line(Line.Literal);
          out.breakParent();
          out.endIndent();
        }
      } else if (node.chomping === Chomping.Keep && isLastDescendant && this.isLastDocument && this.keyDepth === 0) {
        out.startIndent({ kind: IndentCommandKind.DedentToRoot });
        if (wordsIsEmpty(words)) {
          out.hardLine();
        } else {
          out.line(Line.Literal);
          out.breakParent();
        }
        out.endIndent();
      }
    }
    out.endIndent();
    out.endIndent();
  }

  /** `printFlowMapping` and `printFlowSequence` */
  printFlowMapping(this: Pinned<Printer>, node: Pinned<Node>, isLastDescendant: boolean): void {
    const isMapping = node.kind === Kind.FlowMapping;
    const bracketSpacing = isMapping && !node.children.isEmpty() && this.bracketSpacing ? Line.Space : Line.Soft;
    const tree = this.tree;
    const last = node.children.last;
    let isLastItemEmptyMappingItem: boolean;
    if (last !== null) {
      const lastNode = this.node(last);
      let holds = lastNode.kind === Kind.FlowMappingItem;
      if (holds) {
        const iterator = pinned(tree.items(lastNode.children));
        let found: boolean = true;
        for (let id: Id | null = iterator.iteratorNext(); id !== null; id = iterator.iteratorNext()) {
          if (!isEmptyNode(this.node(id))) {
            found = false;
            break;
          }
        }
        holds = found;
      }
      isLastItemEmptyMappingItem = holds;
    } else {
      isLastItemEmptyMappingItem = false;
    }
    this.out.text(isMapping ? letters("{") : letters("["));
    this.startAlign(this.tabWidth);
    this.out.line(bracketSpacing);
    if (this.commentInBrackets !== null && this.commentInBrackets[1] === node.position.start.offset) {
      const old = this.commentInBrackets;
      this.commentInBrackets = null;
      if (old !== null) {
        const comment = old[0];
        this.suppressNextEmptyLine(comment);
        this.print(comment, false);
        this.out.hardLine();
      }
    }
    const iterator = pinned(tree.items(node.children));
    for (let id: Id | null = iterator.iteratorNext(); id !== null; id = iterator.iteratorNext()) {
      const child = this.node(id);
      this.print(id, isLastDescendant && child.next === null);
      // In oxfmt, the items between the brackets are either all on one line or each on its own line.
      let holds: boolean = this.isOxfmt && child.kind === Kind.FlowMappingItem;
      if (holds) {
        const firstChild = this.firstChild(child);
        const key = firstChild !== null ? this.firstChild(firstChild) : null;
        if (key !== null) {
          const it =
            key.trailingComment !== null ||
            holdsFor(
              key.kind,
              kind =>
                (kind === Kind.Plain || kind === Kind.QuoteDouble || kind === Kind.QuoteSingle) &&
                key.position.start.line !== key.position.end.line,
            );
          holds = it;
        } else {
          holds = false;
        }
      }
      if (holds) this.out.breakParent();
      const next = child.next;
      if (next === null) break;
      this.out.token(",");
      this.out.line(Line.Space);
      if (child.position.start.line !== this.node(next).position.start.line && this.hasNextEmptyLine(child)) this.out.line(Line.Soft);
    }
    if (this.trailingComma) {
      this.out.startIfBreak(0);
      this.out.token(",");
      this.out.otherwise();
      this.out.endIfBreak();
    }
    if (!node.endComments.isEmpty()) {
      this.out.hardLine();
      this.printComments(node.endComments.copy());
    }
    this.out.endIndent();
    if (!isLastItemEmptyMappingItem) this.out.line(bracketSpacing);
    this.out.text(isMapping ? letters("}") : letters("]"));
  }

  /** `isAbsolutelyPrintedAsSingleLineNode` */
  isAbsolutelyPrintedAsSingleLine(this: Pinned<Printer>, node: Pinned<Node> | null): boolean {
    if (node === null) return true;
    const kind = node.kind;
    if (!(kind === Kind.Plain || kind === Kind.QuoteSingle || kind === Kind.QuoteDouble)) {
      if (kind === Kind.Alias) return true;
      return false;
    }
    if (this.proseWrap === ProseWrap.Preserve) return node.position.start.line === node.position.end.line;
    // A backslash at the end of a line: `/\\$/m`
    const source = this.source(node);
    if (endsWithText(source, "\\") || contains(source, letters("\\\n"))) return false;
    const cow = scalarSource(node.kind, source);
    if ((this.proseWrap as ProseWrap) === ProseWrap.Never) return !containsChar(cowDeref_U8s(cow), 10);
    return indexOfAny(cowDeref_U8s(cow), letters("\n ")) === null;
  }

  /**
   * Prettier treats a key as the last descendant whenever its pair is. So it ends a scalar in a key that keeps its
   * line breaks the way it ends one at the end of the file, with an extra line break. `keyDepth` prevents that.
   */
  printKey(this: Pinned<Printer>, key: Id, isLastDescendant: boolean): void {
    "use inline";
    this.keyDepth = (this.keyDepth + 1) >>> 0;
    this.print(key, isLastDescendant);
    this.keyDepth = (this.keyDepth - 1) >>> 0;
  }

  /** True if a scalar inside `node` spans several lines. */
  hasMultilineScalar(this: Pinned<Printer>, node: Pinned<Node> | null): boolean {
    const tree = this.tree;
    let pending: Pinned<Vec<Id>>;
    if (node !== null) {
      const iterator = pinned(tree.items(node.children));
      const all = pinned(new Vec<u32>());
      for (let next: Id | null = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) all.push(next);
      pending = all;
    } else {
      pending = new Vec<u32>();
    }
    while (pending.length > 0) {
      const id = pending.pop();
      const node = this.node(id);
      const kind = node.kind;
      if (
        (kind === Kind.Plain || kind === Kind.QuoteDouble || kind === Kind.QuoteSingle) &&
        node.position.start.line !== node.position.end.line
      )
        return true;
      const iterator = pinned(tree.items(node.children));
      for (let next: Id | null = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) pending.push(next);
    }
    return false;
  }

  /** `printMappingItem` */
  printMappingItem(this: Pinned<Printer>, node: Pinned<Node>, isLastDescendant: boolean): void {
    const { first: keyId, last: valueId, len: x } = node.children;
    if (!(keyId !== null && valueId !== null && x === 2)) return;
    const key = this.node(keyId);
    const value = this.node(valueId);
    const parent = this.parent(node);
    const isEmptyKey = isEmptyNode(key);
    const isEmptyValue = isEmptyNode(value);
    if (isEmptyKey && isEmptyValue) {
      this.out.token(": ");
      return;
    }
    const keyContent = this.firstChild(key);
    const valueContent = this.firstChild(value);
    // In oxfmt a comment after the value's `[` or `{` stays inside the brackets. Prettier treats it as a comment
    // after the key.
    let keyComment: Id | null = keyContent !== null ? keyContent.trailingComment : null;
    if (this.isOxfmt) {
      if (keyComment !== null && valueContent !== null) {
        const kind = valueContent.kind;
        if (
          (kind === Kind.FlowMapping || kind === Kind.FlowSequence) &&
          !valueContent.children.isEmpty() &&
          valueContent.position.start.offset < this.node(keyComment).position.start.offset
        ) {
          this.commentInBrackets = [keyComment, valueContent.position.start.offset];
          keyComment = null;
        }
      }
    }
    // `needsSpaceInFrontOfMappingValue`
    const spaceBeforeColon = keyContent !== null && keyContent.kind === Kind.Alias ? letters(" ") : NOTHING;
    // U+FEFF at the start of the file is a byte order mark, and that's where Prettier puts it.
    const wouldBeByteOrderMark =
      node.position.start.offset === this.startOfContent && keyContent !== null && startsWith(this.source(keyContent), BOM);
    if (isEmptyValue) {
      if (node.kind === Kind.FlowMappingItem && parent !== null && parent.kind === Kind.FlowMapping) {
        this.printKey(keyId, isLastDescendant);
        return;
      }
      const id = parent !== null ? parent.tag : null;
      const isInSet = id !== null && this.node(id).isSetTag;
      if (
        node.kind === Kind.MappingItem &&
        this.isAbsolutelyPrintedAsSingleLine(keyContent) &&
        (keyContent === null || keyContent.trailingComment === null) &&
        !isInSet &&
        !wouldBeByteOrderMark
      ) {
        this.printKey(keyId, isLastDescendant);
        this.out.text(spaceBeforeColon);
        this.out.token(":");
        return;
      }
      this.out.token("? ");
      this.startAlign(2);
      this.printKey(keyId, isLastDescendant);
      this.out.endIndent();
      return;
    }
    if (isEmptyKey) {
      this.out.token(": ");
      this.startAlign(2);
      this.print(valueId, isLastDescendant);
      this.out.endIndent();
      return;
    }
    // An explicit key.
    if (!value.leadingComments.isEmpty() || !isInlineNode(keyContent) || wouldBeByteOrderMark) {
      this.out.token("? ");
      this.startAlign(2);
      this.printKey(keyId, isLastDescendant);
      this.out.endIndent();
      this.out.hardLine();
      const iterator = pinned(this.tree.items(value.leadingComments));
      for (let comment: Id | null = iterator.iteratorNext(); comment !== null; comment = iterator.iteratorNext()) {
        this.print(comment, false);
        this.out.hardLine();
      }
      this.out.token(": ");
      this.startAlign(2);
      this.print(valueId, isLastDescendant);
      this.out.endIndent();
      return;
    }
    const keyHasNoComments =
      (keyContent === null || (keyContent.leadingComments.isEmpty() && keyContent.middleComments.isEmpty())) &&
      keyComment === null &&
      key.endComments.isEmpty();
    // `isSingleLineNode`
    let isSingleLineKey: boolean;
    if (keyContent !== null) {
      const kind = keyContent.kind;
      isSingleLineKey =
        kind === Kind.Plain || kind === Kind.QuoteDouble || kind === Kind.QuoteSingle
          ? keyContent.position.start.line === keyContent.position.end.line
          : kind === Kind.Alias;
    } else {
      isSingleLineKey = true;
    }
    // On one line.
    if (
      isSingleLineKey &&
      keyHasNoComments &&
      (valueContent === null || (valueContent.leadingComments.isEmpty() && valueContent.middleComments.isEmpty())) &&
      (value.endComments.isEmpty() || this.isOxfmt) &&
      this.isAbsolutelyPrintedAsSingleLine(valueContent) &&
      this.isAbsolutelyPrintedAsSingleLine(keyContent)
    ) {
      // In oxfmt the comments after a value don't affect where it's placed.
      this.printKey(keyId, isLastDescendant);
      this.out.text(spaceBeforeColon);
      this.out.token(": ");
      if (value.endComments.isEmpty()) {
        this.print(valueId, isLastDescendant);
        return;
      }
      this.startAlign(this.tabWidth);
      this.print(valueId, isLastDescendant);
      this.out.endIndent();
      return;
    }
    // Writes the colon and whatever goes between it and the value. Both are printed as part of the value.
    const hasEndComments = !value.endComments.isEmpty();
    const isOxfmt = this.isOxfmt;
    this.out.startGroup(new Group(false, 0, true));
    // A key that's guaranteed to be on one line is implicit, no matter how long it is.
    if (this.isAbsolutelyPrintedAsSingleLine(keyContent) && keyHasNoComments) {
      this.printKey(keyId, isLastDescendant);
      this.startAlign(this.tabWidth);
      const out = this.out;
      out.text(spaceBeforeColon);
      out.token(":");
      const holds =
        hasEndComments &&
        valueContent !== null &&
        holdsFor(valueContent.kind, kind => (kind === Kind.FlowMapping || kind === Kind.FlowSequence) && valueContent.children.isEmpty());
      if (holds) {
        out.token(" ");
      } else {
        const holds =
          (valueContent !== null && !valueContent.leadingComments.isEmpty()) ||
          (hasEndComments &&
            !isOxfmt &&
            valueContent !== null &&
            holdsFor(valueContent.kind, kind => !(kind === Kind.Mapping || kind === Kind.Sequence)));
        let holds2: boolean =
          holds || (parent !== null && (parent.kind === Kind.Mapping || isOxfmt) && keyComment !== null && isInlineNode(valueContent));
        if (!holds2) {
          if (valueContent !== null) {
            const kind = valueContent.kind;
            holds2 = (kind === Kind.Mapping || kind === Kind.Sequence) && valueContent.tag === null && valueContent.anchor === null;
          } else {
            holds2 = false;
          }
        }
        if (holds2) out.hardLine();
        else if (valueContent !== null) out.line(Line.Space);
        else if (value.trailingComment !== null) out.token(" ");
      }
      this.print(valueId, isLastDescendant);
      this.out.endIndent();
      this.out.endGroup();
      return;
    }
    // Explicit if the key breaks, implicit otherwise. A line break in a scalar in a pair in `{ }` doesn't break
    // any group around the pair, so Prettier prints an implicit key that spans several lines, which can't be
    // parsed.
    const shouldBreak = this.hasMultilineScalar(keyContent);
    this.lastGroupId = (this.lastGroupId + 1) >>> 0;
    const groupId = this.lastGroupId;
    // `conditionalGroup`
    this.out.startGroup(new Group(shouldBreak, 0, false));
    this.out.startIfBreak(0);
    this.out.token("? ");
    this.out.otherwise();
    this.out.endIfBreak();
    this.out.startGroup(new Group(shouldBreak, groupId, false));
    this.startAlign(2);
    this.printKey(keyId, isLastDescendant);
    this.out.endIndent();
    this.out.endGroup();
    this.out.endGroup();
    // `ifBreak([hardline, ": ", align(2, value)], align(tabWidth, [colon, value]), { groupId })`. The value is
    // written only once. If it were in both branches, a mapping in a mapping would be written four times, and so
    // on.
    this.out.startIfBreak(groupId);
    this.out.hardLine();
    this.out.token(": ");
    this.out.otherwise();
    this.out.endIfBreak();
    this.out.startIndent({
      kind: IndentCommandKind.Align,
      value: { kind: AlignmentKind.IfBreak, groupId, broken: 2, flat: this.tabWidth },
    });
    this.out.startIfBreak(groupId);
    this.out.otherwise();
    const out = this.out;
    out.text(spaceBeforeColon);
    out.token(":");
    const holds =
      hasEndComments &&
      valueContent !== null &&
      holdsFor(valueContent.kind, kind => (kind === Kind.FlowMapping || kind === Kind.FlowSequence) && valueContent.children.isEmpty());
    if (holds) {
      out.token(" ");
    } else {
      const holds =
        (valueContent !== null && !valueContent.leadingComments.isEmpty()) ||
        (hasEndComments &&
          !isOxfmt &&
          valueContent !== null &&
          holdsFor(valueContent.kind, kind => !(kind === Kind.Mapping || kind === Kind.Sequence)));
      let holds2: boolean =
        holds || (parent !== null && (parent.kind === Kind.Mapping || isOxfmt) && keyComment !== null && isInlineNode(valueContent));
      if (!holds2) {
        if (valueContent !== null) {
          const kind = valueContent.kind;
          holds2 = (kind === Kind.Mapping || kind === Kind.Sequence) && valueContent.tag === null && valueContent.anchor === null;
        } else {
          holds2 = false;
        }
      }
      if (holds2) out.hardLine();
      else if (valueContent !== null) out.line(Line.Space);
      else if (value.trailingComment !== null) out.token(" ");
    }
    this.out.endIfBreak();
    this.print(valueId, isLastDescendant);
    this.out.endIndent();
    this.out.endGroup();
  }
}

/** `isInlineNode` */
function isInlineNode(node: Pinned<Node> | null): boolean {
  if (node !== null) {
    switch (node.kind) {
      case Kind.Plain:
      case Kind.QuoteDouble:
      case Kind.QuoteSingle:
      case Kind.Alias:
      case Kind.FlowMapping:
      case Kind.FlowSequence:
        return true;
      default:
        return false;
    }
  } else {
    return true;
  }
}

function hasComments(node: Pinned<Node>): boolean {
  "use inline";
  return (
    !node.leadingComments.isEmpty() ||
    !node.middleComments.isEmpty() ||
    node.indicatorComment !== null ||
    node.trailingComment !== null ||
    !node.endComments.isEmpty()
  );
}

/** True if `printNode`'s output is all that's printed for it. */
function isBare(node: Pinned<Node>): boolean {
  return !hasComments(node) && node.tag === null && node.anchor === null;
}

/** `isEmptyNode` */
function isEmptyNode(node: Pinned<Node>): boolean {
  return node.children.isEmpty() && !hasComments(node);
}

/** `shouldPrintEndComments` */
function shouldPrintEndComments(node: Pinned<Node>): boolean {
  "use inline";
  if (!!node.endComments.isEmpty()) return false;
  const kind = node.kind;
  return !(kind === Kind.DocumentHead || kind === Kind.DocumentBody || kind === Kind.FlowMapping || kind === Kind.FlowSequence);
}

/** `splitWithSingleSpace`: `" a   b c   d e   f "` becomes `[" a   b", "c   d", "e   f "]`. */
function splitWithSingleSpace(text: Bytes): Vec<Bytes> {
  const words = pinned(new Vec<Bytes>());
  if (text.length === 0) return words.moved();
  let start: usize = 0;
  const end = Math.max(text.length - 1, 0);
  for (let i = 1; i < end; i++) {
    if (text[i] === ch(" ") && text[i - 1] !== ch(" ") && text[i + 1] !== ch(" ")) {
      words.push(cut(text, start, i));
      start = i + 1;
    }
  }
  words.push(cut(text, start));
  return words.moved();
}

/** One line of a scalar, either split into words or whole. */
const enum WordsKind {
  None,
  One,
  Slices,
  Joined,
}
type Words =
  | { readonly kind: WordsKind.None }
  | { readonly kind: WordsKind.One; readonly value: Bytes }
  | { readonly kind: WordsKind.Slices; readonly value: Pinned<Vec<Bytes>> }
  | { readonly kind: WordsKind.Joined; readonly value: Pinned<Buf> };

/** A whole line. */
function wordsLine(line: Bytes): Words {
  "use inline";
  if (line.length === 0) return { kind: WordsKind.None };
  return { kind: WordsKind.One, value: line };
}

function wordsIsEmpty(self: Words): boolean {
  return self.kind === WordsKind.None || (self.kind === WordsKind.Slices && self.value.length === 0);
}

function wordsEndsWithSpaceOrTab(self: Words): boolean {
  let last: Bytes | null;
  switch (self.kind) {
    case WordsKind.None:
      last = null;
      break;
    case WordsKind.One:
      last = self.value;
      break;
    case WordsKind.Slices: {
      const words = self.value;
      last = words.length > 0 ? words.room[words.length - 1] : null;
      break;
    }
    case WordsKind.Joined:
      last = self.value.bytes();
      break;
  }
  if (last === null) return false;
  return last.length > 0 && (last[last.length - 1] === 32 || last[last.length - 1] === 9);
}

/** `fill(join(line, words))` */
function wordsWriteFill(self: Words, out: Pinned<Elements>): void {
  let words: Lasting<Bytes[]>;
  switch (self.kind) {
    case WordsKind.None:
      return;
    case WordsKind.One: {
      const word = self.value;
      // A single word doesn't need a fill.
      out.text(word);
      return;
    }
    case WordsKind.Slices:
      words = self.value.all();
      break;
    case WordsKind.Joined: {
      const text = self.value;
      words = [text.bytes()];
      break;
    }
  }
  out.startFill();
  for (let index = 0; index < words.length; index++) {
    const word = words[index];
    if (index > 0) {
      out.startItem();
      out.line(Line.Space);
      out.endItem();
    }
    out.startItem();
    out.text(word);
    out.endItem();
  }
  out.endFill();
}

function joinWords(lines: Pinned<Vec<Pinned<Vec<Bytes>>>>, isNever: boolean): Vec<Words> {
  const all = lines.all();
  const vec = pinned(new Vec<Words>());
  vec.reserve(all.length);
  for (const item of all) {
    let words: Words;
    if (isNever) {
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const item2 of item.all()) {
        if (!isFirst) buf.push(ch(" "));
        isFirst = false;
        buf.add(item2);
      }
      words = { kind: WordsKind.Joined, value: buf };
    } else {
      words = { kind: WordsKind.Slices, value: item };
    }
    vec.push(words);
  }
  return vec.moved();
}
