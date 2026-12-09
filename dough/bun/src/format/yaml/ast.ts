"use on demand";
"use among threads";
import { stripPrefix, stripPrefixBytes, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, endsWithText, isAsciiDigit, isSame, isText } from "../../../rust/bytes.ts";
import { Ref, holdsFor, wrappingSub } from "../../../rust/core.ts";
import { isAscii } from "../../../rust/highway.ts";
import { saturatingAddU32, saturatingMulU32 } from "../../../rust/integers.ts";
import { lastPositionFrom } from "../../../rust/lists.ts";
import { Vec, filled, partitionPoint, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import type { EArray, EObject } from "../../ast/e.ts";
import { DataKind, type Expr } from "../../ast/expr.ts";
import type { Property } from "../../ast/g.ts";
import { storeRefAsPtr } from "../../ast/nodes.ts";
import {
  containsChar,
  immutableCountChar,
  immutableLastIndexOfChar,
  indexOfAny,
  indexOfCharUsize,
  splitAny,
} from "../../bun-core/string/immutable.ts";
import { trimJsWhitespaceEnd } from "../../bun-core/string/immutable/whitespace.ts";
import { sortSliceByKey } from "../../collections/index-sort.ts";
import { u32Cmp } from "../../common/answers.ts";
import type { Stack } from "../stack.ts";
import { Message, SyntaxError, ThrownSyntaxErrorSyntaxError } from "../syntax-error.ts";
import { Successors } from "../../model/core/iter/sources/successors.ts";
import { SourceToken, SourceTokenKind } from "../../parsers/yaml.ts";

class Point implements Value {
  constructor(
    readonly offset: u32,
    readonly line: u32,
    readonly column: u32,
  ) {}
}

class Position implements Value {
  constructor(
    public start: Point,
    public end: Point,
  ) {}

  copy(): Position {
    return new Position(this.start, this.end);
  }

  become(this: Pinned<Position>, other: Position): void {
    this.start = other.start;
    this.end = other.end;
  }
}

export const enum Kind {
  Root,
  Document,
  DocumentHead,
  DocumentBody,
  Directive,
  Comment,
  Alias,
  Tag,
  Anchor,
  BlockFolded,
  BlockLiteral,
  Plain,
  QuoteDouble,
  QuoteSingle,
  FlowMapping,
  FlowSequence,
  FlowMappingItem,
  FlowSequenceItem,
  Mapping,
  MappingItem,
  MappingKey,
  MappingValue,
  Sequence,
  SequenceItem,
}

/** `"leadingComments" in node` */
function kindHasLeadingComments(self: Kind): boolean {
  switch (self) {
    case Kind.Alias:
    case Kind.BlockFolded:
    case Kind.BlockLiteral:
    case Kind.Directive:
    case Kind.FlowMapping:
    case Kind.FlowSequence:
    case Kind.FlowMappingItem:
    case Kind.MappingItem:
    case Kind.MappingValue:
    case Kind.Mapping:
    case Kind.Plain:
    case Kind.QuoteDouble:
    case Kind.QuoteSingle:
    case Kind.SequenceItem:
    case Kind.Sequence:
      return true;
    default:
      return false;
  }
}

/** `"trailingComment" in node` */
function kindHasTrailingComment(self: Kind): boolean {
  switch (self) {
    case Kind.Alias:
    case Kind.Directive:
    case Kind.DocumentHead:
    case Kind.Document:
    case Kind.FlowMapping:
    case Kind.FlowSequence:
    case Kind.MappingKey:
    case Kind.MappingValue:
    case Kind.Plain:
    case Kind.QuoteDouble:
    case Kind.QuoteSingle:
    case Kind.SequenceItem:
      return true;
    default:
      return false;
  }
}

export const enum Chomping {
  Clip,
  Keep,
  Strip,
}

/** An index into `Tree.nodes`, stored plus one so that `Option<Id>` is no larger than `Id`. */
export type Id = u32;

function idFromIndex(index: usize): Id {
  return saturatingAddU32(1, index >>> 0);
}

export function idIndex(self: Id): usize {
  return self - 1;
}

/** A linked list of nodes, chained through `next`. A node is in at most one list. */
export class List implements Value {
  constructor(
    public first: Id | null,
    public last: Id | null,
    public len: u32,
  ) {}

  copy(): List {
    return new List(this.first, this.last, this.len);
  }

  static default(): List {
    return new List(null, null, 0);
  }

  isEmpty(this: Pinned<List>): boolean {
    return this.first === null;
  }
}

export class Node implements Value {
  constructor(
    readonly kind: Kind,
    readonly position: Inline<Pinned<Position>>,
    public parent: Id | null,
    /** The next node in the list that contains this one. */
    public next: Id | null,
    readonly children: Inline<Pinned<List>>,
    readonly leadingComments: Inline<Pinned<List>>,
    readonly middleComments: Inline<Pinned<List>>,
    readonly endComments: Inline<Pinned<List>>,
    public trailingComment: Id | null,
    public indicatorComment: Id | null,
    public tag: Id | null,
    public anchor: Id | null,
    /** The text of a comment, alias or anchor. For a directive, all of it. */
    public value: Bytes,
    /** For a tag: true if it's `tag:yaml.org,2002:set`. */
    public isSetTag: boolean,
    /** For a block scalar. */
    public chomping: Chomping,
    public indent: u32 | null,
    /** For a document. */
    public directivesEndMarker: boolean,
    public documentEndMarker: boolean,
  ) {}
}

export class Tree implements Value {
  constructor(
    readonly nodes: Pinned<Vec<Pinned<Node>>>,
    readonly root: Id,
  ) {}

  /** The nodes of `list`. */
  items(list: Pinned<List>): Successors<Id> {
    return items(this.nodes.all(), list);
  }
}

/** The nodes of `list`. */
function items(nodes: Lasting<Pinned<Node>[]>, list: Pinned<List>): Successors<Id> {
  "use inline";
  return new Successors<Id>(list.first, given => nodes[idIndex(given)].next);
}

/** Selects one of a node's lists. */
const enum Which {
  Children,
  LeadingComments,
  MiddleComments,
  EndComments,
}

/** Appends `item` to one of `owner`'s lists and makes `owner` its parent. */
function append(nodes: Lasting<Pinned<Node>[]>, owner: Id, which: Which, id: Id): void {
  const node = nodes[idIndex(owner)];
  let list: Pinned<List>;
  switch (which) {
    case Which.Children:
      list = node.children;
      break;
    case Which.LeadingComments:
      list = node.leadingComments;
      break;
    case Which.MiddleComments:
      list = node.middleComments;
      break;
    default:
      list = node.endComments;
      break;
  }
  list.len = (list.len + 1) >>> 0;
  const last = list.last;
  list.last = id;
  if (last === null) list.first = id;
  else nodes[idIndex(last)].next = id;
  nodes[idIndex(id)].parent = owner;
}

class Context implements Value {
  constructor(
    readonly text: Bytes,
    readonly tokens: Lasting<SourceToken[]>,
    /** Number of `tokens` consumed so far. */
    public at: usize,
    /** The document's `%TAG` directives as (handle, prefix). The last one for a handle wins. */
    readonly tags: Inline<Pinned<Vec<[Bytes, Bytes]>>>,
    readonly isAscii: boolean,
    /** The offset of each line's start. */
    readonly lineStarts: Inline<Pinned<Vec<u32>>>,
    /** The last line that was looked up: its number, its start and the next line's start. */
    public lastLine: [u32, u32, u32],
    /**
     * An offset in that line, and the number of UTF-16 code units before it in the line. The next lookup is usually
     * nearby, and a line can be as long as the whole text.
     */
    public lastOffset: [u32, u32],
    readonly nodes: Inline<Pinned<Vec<Pinned<Node>>>>,
    readonly comments: Inline<Pinned<Vec<Id>>>,
    /** Nodes whose parents haven't been created yet. */
    readonly pending: Inline<Pinned<Vec<Id>>>,
    /** True if there's a tag or an anchor. */
    public hasProperties: boolean,
    /** Message and position of an `Unexpected` error, if it has them. */
    public recordedError: SyntaxError | null,
    readonly stack: Pinned<Stack>,
  ) {}

  /** `transformOffset` */
  point(this: Pinned<Context>, offset: u32): Point {
    // It's usually the same line as last time, or the next one.
    const lastLine = this.lastLine;
    let line: u32 = lastLine[0];
    let start: u32 = lastLine[1];
    let next: u32 = lastLine[2];
    if (offset < start || offset >= next) {
      const holds =
        offset >= next &&
        holdsFor(((line + 2) >>> 0) - 1, at => offset < (at < this.lineStarts.length ? this.lineStarts.room[at] : 0xffffffff));
      line = Math.max(
        holds ? (line + 1) >>> 0 : partitionPoint(this.lineStarts.room, 0, this.lineStarts.length, given => given <= offset) >>> 0,
        1,
      );
      const at = line - 1;
      const at2 = ((line + 1) >>> 0) - 1;
      start = at < this.lineStarts.length ? this.lineStarts.room[at] : 0xffffffff;
      next = at2 < this.lineStarts.length ? this.lineStarts.room[at2] : 0xffffffff;
      this.lastLine = [line, start, next];
      this.lastOffset = [start, 0];
    }
    // Columns count UTF-16 code units.
    let column: u32;
    if (this.isAscii) {
      column = Math.max(offset - start, 0);
    } else if (Math.max(offset - start, 0) <= 64) {
      // Caching doesn't pay off near the start of the line.
      const between: Bytes | null = start <= offset && offset <= this.text.length ? cut(this.text, start, offset) : null;
      const between2 = between ?? NOTHING;
      const ascii = isAscii(between2);
      let count: usize;
      if (ascii) {
        count = between2.length;
      } else {
        let count2 = 0;
        for (const item of between2) {
          if ((item & 192) === 128) continue;
          count2++;
        }
        let count3 = 0;
        for (const item of between2) {
          if (item < 240) continue;
          count3++;
        }
        count = count2 + count3;
      }
      column = count >>> 0;
    } else {
      const [cachedOffset, cachedUnits]: [u32, u32] = this.lastOffset;
      const x = offset >= cachedOffset;
      let column2: u32;
      if (x) {
        const between = cachedOffset <= offset && offset <= this.text.length ? cut(this.text, cachedOffset, offset) : null;
        const between2 = between ?? NOTHING;
        const ascii = isAscii(between2);
        let count: usize;
        if (ascii) {
          count = between2.length;
        } else {
          let count2 = 0;
          for (const item of between2) {
            if ((item & 192) === 128) continue;
            count2++;
          }
          let count3 = 0;
          for (const item of between2) {
            if (item < 240) continue;
            count3++;
          }
          count = count2 + count3;
        }
        column2 = (cachedUnits + (count >>> 0)) >>> 0;
      } else {
        const between = offset <= cachedOffset && cachedOffset <= this.text.length ? cut(this.text, offset, cachedOffset) : null;
        const between2 = between ?? NOTHING;
        const ascii = isAscii(between2);
        let count: usize;
        if (ascii) {
          count = between2.length;
        } else {
          let count2 = 0;
          for (const item of between2) {
            if ((item & 192) === 128) continue;
            count2++;
          }
          let count3 = 0;
          for (const item of between2) {
            if (item < 240) continue;
            count3++;
          }
          count = count2 + count3;
        }
        column2 = Math.max(cachedUnits - (count >>> 0), 0);
      }
      this.lastOffset = [offset, column2];
      column = column2;
    }
    return new Point(offset, line, (column + 1) >>> 0);
  }

  /** `transformOffset`, reusing `known` if it's at the same offset. */
  pointNear(this: Pinned<Context>, offset: u32, known: Point): Point {
    "use inline";
    if (known.offset === offset) return known;
    return this.point(offset);
  }

  /** `transformRange` */
  position(this: Pinned<Context>, start: u32, end: u32): Position {
    "use inline";
    return new Position(this.point(start), this.point(end));
  }

  newNode(this: Pinned<Context>, kind: Kind, position: Pinned<Position>): Id {
    const id = idFromIndex(this.nodes.length);
    this.nodes.push(
      new Node(
        kind,
        position.copy(),
        /* parent */ null,
        /* next */ null,
        /* children */ List.default(),
        /* leadingComments */ List.default(),
        /* middleComments */ List.default(),
        /* endComments */ List.default(),
        /* trailingComment */ null,
        /* indicatorComment */ null,
        /* tag */ null,
        /* anchor */ null,
        /* value */ NOTHING,
        /* isSetTag */ false,
        Chomping.Clip,
        /* indent */ null,
        /* directivesEndMarker */ false,
        /* documentEndMarker */ false,
      ),
    );
    return id;
  }

  node(this: Pinned<Context>, id: Id): Pinned<Node> {
    return this.nodes.room[idIndex(id)];
  }

  positionOf(this: Pinned<Context>, id: Id): Position {
    return this.nodes.room[idIndex(id)].position.copy();
  }

  addChild(this: Pinned<Context>, parent: Id, child: Id): void {
    append(this.nodes.all(), parent, Which.Children, child);
  }

  /** Makes `self.pending[from..]` the children of `parent`. */
  addPendingChildren(this: Pinned<Context>, parent: Id, from: usize): void {
    "use inline";
    const end = this.pending.length;
    for (let index = from; index < end; index++) this.addChild(parent, this.pending.room[index]);
    this.pending.truncate(from);
  }

  /** Makes `owner` the parent of `related`. */
  own(this: Pinned<Context>, owner: Id, related: Id): Id | null {
    "use inline";
    this.node(related).parent = owner;
    return related;
  }

  transformComment(this: Pinned<Context>, token: SourceToken): Id {
    const id = this.newNode(Kind.Comment, this.position(token.start, token.end));
    const from = token.start + 1;
    const next = from <= token.end && token.end <= this.text.length ? cut(this.text, from, token.end) : NOTHING;
    this.node(id).value = next;
    this.comments.push(id);
    return id;
  }

  peek(this: Pinned<Context>): SourceToken | null {
    "use inline";
    const at = this.at;
    return at < this.tokens.length ? this.tokens[at] : null;
  }

  /** Consumes the next token if it's of `kind`. */
  take(this: Pinned<Context>, kind: SourceTokenKind): SourceToken | null {
    "use inline";
    const token = this.peek();
    if (!(token !== null && token.kind === kind)) return null;
    this.at++;
    return token;
  }

  expect(this: Pinned<Context>, kind: SourceTokenKind): SourceToken {
    const sourceToken = this.take(kind);
    if (sourceToken === null) throw new ThrownUnexpected(true);
    return sourceToken;
  }

  /** Moves the comments, tags and anchors that follow into `props`. */
  takeProps(this: Pinned<Context>, props: Pinned<Vec<SourceToken>>): void {
    for (;;) {
      const token = this.peek();
      if (!(token !== null && isContentProperty(token))) break;
      props.push(token);
      this.at++;
    }
  }

  /**
   * Moves the properties of `node`, which comes after `indicator` in a block collection, into `props`. If the node
   * has no content of its own, its properties must be on the indicator's line or indented further than `entry`,
   * the start of the item that the indicator belongs to. Anything else belongs to the next item.
   */
  takePropsAfter(this: Pinned<Context>, indicator: SourceToken, entry: u32, node: Expr, props: Pinned<Vec<SourceToken>>): void {
    if (node.data.kind !== DataKind.ENull) {
      this.takeProps(props);
      return;
    }
    for (;;) {
      const token = this.peek();
      if (!(token !== null && isContentProperty(token))) break;
      if (token.kind !== SourceTokenKind.Comment) {
        const tokenPoint = this.point(token.start);
        if (tokenPoint.line !== this.point(indicator.start).line && tokenPoint.column <= this.point(entry).column) break;
      }
      props.push(token);
      this.at++;
    }
  }

  takeComments(this: Pinned<Context>): void {
    for (;;) {
      const token = this.take(SourceTokenKind.Comment);
      if (token === null) break;
      this.transformComment(token);
    }
  }

  /** `extractComments` */
  extractComments(this: Pinned<Context>, props: Lasting<SourceToken[]>): void {
    "use inline";
    for (const token of props) if (token.kind === SourceTokenKind.Comment) this.transformComment(token);
  }

  /** True if the tag written as `source` resolves to `tag:yaml.org,2002:set`. */
  isSetTag(this: Pinned<Context>, source: Bytes): boolean {
    const verbatim = stripPrefix(source, "!<");
    if (verbatim !== null) {
      const rest = stripSuffix(verbatim, ">");
      return rest !== null && isSame(rest, SET);
    }
    const lastIndex = immutableLastIndexOfChar(source, ch("!"));
    const handleLen = lastIndex !== null ? lastIndex + 1 : 0;
    const handle = cut(source, 0, handleLen);
    const suffix = cut(source, handleLen);
    const all = this.tags.all();
    let declared: [Bytes, Bytes] | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const item = all[i];
      if (isSame(item[0], handle)) {
        declared = item;
        break;
      }
    }
    const prefix = declared !== null ? declared[1] : isText(handle, "!!") ? letters("tag:yaml.org,2002:") : null;
    if (prefix === null) return false;
    const rest = stripPrefixBytes(SET, prefix);
    return rest !== null && isSame(rest, suffix);
  }

  /** `transformContentProperties`, for the node `id`, whose content starts at `start`. */
  transformContentProperties(this: Pinned<Context>, id: Id, start: u32, props: Lasting<SourceToken[]>): void {
    let firstTagOrAnchorStart: u32 | null = null;
    this.hasProperties ||= props.length !== 0;
    for (const token of props) {
      const source = token.start <= token.end && token.end <= this.text.length ? cut(this.text, token.start, token.end) : null;
      const kind = token.kind;
      if (kind === SourceTokenKind.Tag) {
        if (firstTagOrAnchorStart === null) firstTagOrAnchorStart = token.start;
        const tag = this.newNode(Kind.Tag, this.position(token.start, token.end));
        const kind2 = this.nodes.room[idIndex(id)].kind;
        const next = (kind2 === Kind.Mapping || kind2 === Kind.FlowMapping) && this.isSetTag(source ?? NOTHING);
        this.node(tag).isSetTag = next;
        const nextOwn = this.own(id, tag);
        this.node(id).tag = nextOwn;
      } else if (kind === SourceTokenKind.Anchor) {
        if (firstTagOrAnchorStart === null) firstTagOrAnchorStart = token.start;
        const anchor = this.newNode(Kind.Anchor, this.position(token.start, token.end));
        const bytes = source !== null ? (1 <= source.length ? cut(source, 1) : null) : null;
        const next = bytes ?? NOTHING;
        this.node(anchor).value = next;
        const nextOwn = this.own(id, anchor);
        this.node(id).anchor = nextOwn;
      } else {
        const comment = this.transformComment(token);
        if (firstTagOrAnchorStart !== null && firstTagOrAnchorStart <= token.start && token.end <= start)
          append(this.nodes.all(), id, Which.MiddleComments, comment);
      }
    }
  }

  /**
   * True if the next token opens `mapping` itself, written in braces. It could also open the first key of a block
   * mapping, if that key is in brackets or braces. A block mapping starts where its first key does.
   */
  isInBraces(this: Pinned<Context>, node: Expr, mapping: EObject): boolean {
    const firstKey = mapping.properties.length > 0 ? mapping.properties.room[0].key : null;
    const peek = this.peek();
    if (!(peek !== null && peek.kind === SourceTokenKind.MappingStart)) return false;
    let holds: boolean;
    if (firstKey !== null) {
      const data = firstKey.data;
      holds = (data.kind === DataKind.EObject || data.kind === DataKind.EArray) && firstKey.loc === node.loc;
    } else {
      holds = false;
    }
    return !holds;
  }

  /** `transformNode`. `node` starts at the next token, after `props`. */
  transformNode(this: Pinned<Context>, node: Expr, props: Pinned<Vec<SourceToken>>): Id {
    if (!this.stack.hasRoom()) throw new ThrownUnexpected(true);
    const data = node.data;
    switch (data.kind) {
      case DataKind.EBoolean: {
        const scalar = data.value;
        if (scalar) return this.transformScalar(props.all());
        const expect = this.expect(SourceTokenKind.Alias);
        const { start, end } = expect;
        const id = this.newNode(Kind.Alias, this.position(start, end));
        this.transformContentProperties(id, start, props.all());
        const from = start + 1;
        const next = from <= end && end <= this.text.length ? cut(this.text, from, end) : NOTHING;
        this.node(id).value = next;
        return id;
      }
      case DataKind.EObject: {
        const mapping = data.value;
        if (this.isInBraces(node, storeRefAsPtr<EObject>(mapping)!))
          return this.transformFlowMap(storeRefAsPtr<EObject>(mapping)!, props.all());
        const mapping2 = data.value;
        return this.transformMap(storeRefAsPtr<EObject>(mapping2)!, props);
      }
      case DataKind.EArray: {
        const sequence = data.value;
        const peek = this.peek();
        if (peek !== null && peek.kind === SourceTokenKind.SequenceStart)
          return this.transformFlowSeq(storeRefAsPtr<EArray>(sequence)!, props.all());
        return this.transformSeq(storeRefAsPtr<EArray>(sequence)!, props.all());
      }
      default:
        return this.transformEmptyNode(props.all());
    }
  }

  /** A node that consists only of a tag or an anchor. */
  transformEmptyNode(this: Pinned<Context>, props: Lasting<SourceToken[]>): Id {
    let found: SourceToken | null = null;
    for (let i = props.length - 1; i >= 0; i--) {
      const prop = props[i];
      if (prop.kind === SourceTokenKind.Comment) continue;
      found = prop;
      break;
    }
    if (found === null) throw new ThrownUnexpected(true);
    const end = found.end;
    const id = this.newNode(Kind.Plain, this.position(end, end));
    this.transformContentProperties(id, end, props);
    return id;
  }

  transformScalar(this: Pinned<Context>, props: Lasting<SourceToken[]>): Id {
    const token = this.expect(SourceTokenKind.Scalar);
    const at = token.start;
    if (at < this.text.length && this.text[at] === ch("|")) return this.transformBlockScalar(Kind.BlockLiteral, token, props);
    if (at < this.text.length && this.text[at] === ch(">")) return this.transformBlockScalar(Kind.BlockFolded, token, props);
    let kind: Kind;
    let end: u32;
    if (at < this.text.length && this.text[at] === ch('"')) {
      kind = Kind.QuoteDouble;
      end = token.end;
    } else if (at < this.text.length && this.text[at] === ch("'")) {
      // Bun's parser accepts this outside of brackets.
      kind = Kind.QuoteSingle;
      end = token.end;
    } else {
      if (at < this.text.length && this.text[at] === ch(",")) throw new ThrownUnexpected(true);
      const source = token.start <= token.end && token.end <= this.text.length ? cut(this.text, token.start, token.end) : null;
      const x =
        source !== null
          ? lastPositionFrom(0, source.length, i => {
              const b = source[i];
              return !(b === 32 || b === 9 || b === 10);
            })
          : null;
      const len = x !== null ? x + 1 : 0;
      kind = Kind.Plain;
      end = (token.start + (len >>> 0)) >>> 0;
    }
    const id = this.newNode(kind, this.position(token.start, end));
    this.transformContentProperties(id, token.start, props);
    return id;
  }

  /**
   * Returns where `yaml` ends the block scalar whose lines start at `body` and whose successor starts at `next`.
   * Trailing blank lines that aren't indented further than the first line are only part of it with `+`.
   */
  endOfBlockScalar(this: Pinned<Context>, body: usize, next: usize, hasKeepIndicator: boolean): usize {
    const text = this.text;
    const x = next >= text.length && !endsWithText(text, "\n");
    let x2: usize;
    if (x) {
      x2 = text.length + 1;
    } else {
      const lastIndex = immutableLastIndexOfChar(cut(text, 0, Math.min(next, text.length)), 10);
      x2 = lastIndex !== null ? lastIndex + 1 : body;
    }
    let afterLineBreak: usize = x2;
    let indent: usize = 0;
    for (const byte of body <= text.length ? cut(text, body) : NOTHING) {
      if (byte === ch(" ")) indent++;
      else if (byte === 10) indent = 0;
      else break;
    }
    while (!hasKeepIndicator && afterLineBreak >= 2) {
      const last = afterLineBreak - 2;
      const to = last + 1;
      const all = to <= text.length ? cut(text, 0, to) : NOTHING;
      let count = 0;
      for (let i = all.length - 1; i >= 0; i--) {
        if (all[i] !== ch(" ")) break;
        count++;
      }
      if (last >= count) {
        const at = last - count;
        if (at >= body && text[at] === 10 && at + 1 + indent > last) {
          afterLineBreak = at + 1;
          continue;
        }
      }
      break;
    }
    return Math.min(Math.max(afterLineBreak, body), text.length);
  }

  transformBlockScalar(this: Pinned<Context>, kind: Kind, token: SourceToken, props: Lasting<SourceToken[]>): Id {
    const rest = token.start <= this.text.length ? cut(this.text, token.start) : NOTHING;
    const header = cut(rest, 0, indexOfAny(rest, letters(" \t\n")) ?? rest.length);
    // Bun's parser reads `| 2` and `|2 -` as `|2` and `|2-`. In YAML only a comment can follow the whitespace.
    const afterHeader = cut(rest, header.length);
    let count = 0;
    for (const item of afterHeader) {
      if (!(item === 32 || item === 9)) break;
      count++;
    }
    if (!(count >= afterHeader.length || (count < afterHeader.length && (afterHeader[count] === 10 || afterHeader[count] === 35)))) {
      this.recordedError = new SyntaxError(Message.UnexpectedCharacter, (token.start + ((header.length + count) >>> 0)) >>> 0);
      throw new ThrownUnexpected(true);
    }
    const it = this.peek();
    let indicatorComment: Id | null;
    if (it !== null && it.kind === SourceTokenKind.Comment && it.start < token.end) {
      this.at++;
      indicatorComment = this.transformComment(it);
    } else {
      indicatorComment = null;
    }
    // `/([+-]?)(\d*)([+-]?)$/`
    let beforeLastSign: Bytes;
    let lastSign: u8 | null;
    if (header.length >= 1 && (header[header.length - 1] === ch("+") || header[header.length - 1] === ch("-"))) {
      const sign = header[header.length - 1];
      const rest = cut(header, 0, header.length - 1);
      beforeLastSign = rest;
      lastSign = sign;
    } else {
      beforeLastSign = header;
      lastSign = null;
    }
    let count2 = 0;
    for (let i = beforeLastSign.length - 1; i >= 0; i--) {
      if (!isAsciiDigit(beforeLastSign[i])) break;
      count2++;
    }
    const at = beforeLastSign.length - count2;
    const beforeDigits = cut(beforeLastSign, 0, at);
    const digits = cut(beforeLastSign, at);
    let firstSign: u8 | null;
    if (beforeDigits.length > 0) {
      const b = beforeDigits[beforeDigits.length - 1];
      firstSign = b === 43 || b === 45 ? beforeDigits[beforeDigits.length - 1] : null;
    } else {
      firstSign = null;
    }
    const x = lastSign ?? firstSign;
    const chomping = x !== null && x === ch("+") ? Chomping.Keep : x !== null ? Chomping.Strip : Chomping.Clip;
    const index = indexOfCharUsize(rest, 10);
    const body = index !== null ? token.start + index + 1 : this.text.length;
    const end = this.endOfBlockScalar(body, token.end, (chomping as Chomping) === Chomping.Keep);
    const id = this.newNode(kind, this.position(token.start, end >>> 0));
    this.transformContentProperties(id, token.start, props);
    const block = this.node(id);
    let indent: u32 | null;
    if (digits.length !== 0) {
      let sum: u32 = 0;
      for (const digit of digits) sum = (saturatingMulU32(sum, 10) + ((digit - ch("0")) & 255)) >>> 0;
      indent = sum;
    } else {
      indent = null;
    }
    block.indent = indent;
    block.chomping = chomping;
    block.indicatorComment = indicatorComment;
    if (indicatorComment !== null) this.own(id, indicatorComment);
    return id;
  }

  /**
   * Consumes the comments and commas before a flow collection's closing bracket, and the bracket. `children` is
   * the index in `this.pending` where its items start.
   */
  finishFlowCollection(
    this: Pinned<Context>,
    kind: Kind,
    endKind: SourceTokenKind,
    start: SourceToken,
    children: usize,
    props: Lasting<SourceToken[]>,
  ): Id {
    this.takeComments();
    while (this.take(SourceTokenKind.CollectEntry) !== null) this.takeComments();
    const close = this.expect(endKind);
    const id = this.newNode(kind, this.position(start.start, close.end));
    this.transformContentProperties(id, start.start, props);
    this.addPendingChildren(id, children);
    return id;
  }

  transformFlowMap(this: Pinned<Context>, mapping: EObject, props: Lasting<SourceToken[]>): Id {
    const start = this.expect(SourceTokenKind.MappingStart);
    const children = this.pending.length;
    for (const property of mapping.properties.all()) {
      const child = this.transformPair(property, Kind.FlowMappingItem, new Vec<SourceToken>(64));
      this.pending.push(child);
    }
    return this.finishFlowCollection(Kind.FlowMapping, SourceTokenKind.MappingEnd, start, children, props);
  }

  transformFlowSeq(this: Pinned<Context>, sequence: EArray, props: Lasting<SourceToken[]>): Id {
    const start = this.expect(SourceTokenKind.SequenceStart);
    const children = this.pending.length;
    for (const item of sequence.items.all()) {
      const itemProps = pinned(new Vec<SourceToken>(64));
      this.takeProps(itemProps);
      while (this.take(SourceTokenKind.CollectEntry) !== null) this.takeProps(itemProps);
      const data = item.data;
      let child: Id;
      if (data.kind === DataKind.EObject && !this.isInBraces(item, storeRefAsPtr<EObject>(data.value)!)) {
        // `[ key: value ]`
        const properties = storeRefAsPtr<EObject>(data.value)!.properties;
        if (properties.length === 0) throw new ThrownUnexpected(true);
        child = this.transformPair(properties.room[0], Kind.FlowMappingItem, itemProps);
      } else {
        const content = this.transformNode(item, itemProps);
        const id = this.newNode(Kind.FlowSequenceItem, this.positionOf(content));
        this.addChild(id, content);
        child = id;
      }
      this.pending.push(child);
    }
    return this.finishFlowCollection(Kind.FlowSequence, SourceTokenKind.SequenceEnd, start, children, props);
  }

  /** Creates a node of `kind` that spans `self.pending[children..]` and takes them as its children. */
  finishBlockCollection(this: Pinned<Context>, kind: Kind, start: u32, children: usize, props: Lasting<SourceToken[]>): Id {
    if (!(children < this.pending.length && this.pending.length > 0)) throw new ThrownUnexpected(true);
    const first = this.pending.room[children];
    const last = this.pending.room[this.pending.length - 1];
    const position = pinned(new Position(pinned(this.positionOf(first)).start, pinned(this.positionOf(last)).end));
    const id = this.newNode(kind, position);
    this.transformContentProperties(id, start, props);
    this.addPendingChildren(id, children);
    return id;
  }

  transformMap(this: Pinned<Context>, mapping: EObject, props: Pinned<Vec<SourceToken>>): Id {
    const peek = this.peek();
    if (peek === null) throw new ThrownUnexpected(true);
    const start = peek.start;
    // `getFirstKeyStartProps`: properties on the first key's line belong to that key.
    const lastIndex = immutableLastIndexOfChar(cut(this.text, 0, start), 10);
    const lineStart = lastIndex !== null ? ((lastIndex >>> 0) + 1) >>> 0 : 0;
    const all = props.all();
    let count = 0;
    for (const item of all) {
      if (item.start >= lineStart) break;
      count++;
    }
    let keyProps: Pinned<Vec<SourceToken>> = vecOf(props.drainFrom(count).slice());
    const children = this.pending.length;
    for (const property of mapping.properties.all()) {
      if (this.pending.length > children && this.isAtKeyYamlRejects()) throw new ThrownUnexpected(true);
      const keyProps2 = keyProps;
      keyProps = new Vec<SourceToken>(64);
      const child = this.transformPair(property, Kind.MappingItem, keyProps2);
      this.pending.push(child);
    }
    return this.finishBlockCollection(Kind.Mapping, start, children, props.all());
  }

  /**
   * `yaml` 2.9 can't read a key in brackets or braces without a `?` if anything, even spaces, comes between it and
   * the line where the previous value ends. That value is in the last entry of `this.pending`.
   */
  isAtKeyYamlRejects(this: Pinned<Context>): boolean {
    const rest: Lasting<SourceToken[]> = this.at <= this.tokens.length ? subarray(this.tokens, this.at) : [];
    let left: Lasting<SourceToken[]> = rest;
    let first: SourceToken | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      if (item.kind === SourceTokenKind.Comment) continue;
      first = item;
      break;
    }
    if (first === null) return false;
    let sourceToken: SourceToken | null = null;
    outer: {
      for (const item of [first] as const) {
        if (!isContentProperty(item)) {
          sourceToken = item;
          break outer;
        }
      }
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const token = left2[0];
        if (token.kind === SourceTokenKind.Comment) continue;
        if (!isContentProperty(token)) {
          sourceToken = token;
          break outer;
        }
      }
    }
    const astId = this.pending.length > 0 ? this.nodes.room[idIndex(this.pending.room[this.pending.length - 1])].children.last : null;
    const id = astId !== null ? this.nodes.room[idIndex(astId)].children.first : null;
    const value = id !== null ? this.nodes.room[idIndex(id)] : null;
    if (!(
      sourceToken !== null &&
      (sourceToken.kind === SourceTokenKind.SequenceStart || sourceToken.kind === SourceTokenKind.MappingStart) &&
      value !== null
    ))
      return false;
    const end = value.position.end.offset;
    const between = end <= first.start && first.start <= this.text.length ? cut(this.text, end, first.start) : NOTHING;
    const kind = value.kind;
    if (kind === Kind.BlockFolded || kind === Kind.BlockLiteral) return containsChar(between, 10);
    if (kind === Kind.Plain && value.position.start.offset === end) return false;
    return !endsWithText(between, "\n") || immutableCountChar(between, 10) !== 1;
  }

  transformSeq(this: Pinned<Context>, sequence: EArray, props: Lasting<SourceToken[]>): Id {
    const peek = this.peek();
    if (peek === null) throw new ThrownUnexpected(true);
    const start = peek.start;
    const children = this.pending.length;
    for (const item of sequence.items.all()) {
      this.takeComments();
      const indicator = this.expect(SourceTokenKind.SequenceEntry);
      const itemProps = pinned(new Vec<SourceToken>(64));
      this.takePropsAfter(indicator, indicator.start, item, itemProps);
      // `transformItemValue`
      const emptyNode = isEmptyNode(item, itemProps.all());
      let content: Id | null;
      if (emptyNode) {
        this.extractComments(itemProps.all());
        content = null;
      } else {
        content = this.transformNode(item, itemProps);
      }
      const start = this.point(indicator.start);
      const end: Point = content !== null ? pinned(this.positionOf(content)).end : this.point(indicator.end);
      const position = pinned(new Position(start, end));
      const id = this.newNode(Kind.SequenceItem, position);
      if (content !== null) this.addChild(id, content);
      this.pending.push(id);
    }
    return this.finishBlockCollection(Kind.Sequence, start, children, props);
  }

  /** `transformPair`. `kind` is the item's kind. `keyProps` holds the key's properties that were already consumed. */
  transformPair(this: Pinned<Context>, kinds: Pinned<Property>, kind: Kind, keyProps: Pinned<Vec<SourceToken>>): Id {
    const { key, value } = kinds;
    if (!(key !== null && value !== null)) throw new ThrownUnexpected(true);
    const isFlow = kind === Kind.FlowMappingItem;
    let explicitKeyInd: SourceToken | null = null;
    for (;;) {
      if (explicitKeyInd !== null && !isFlow) this.takePropsAfter(explicitKeyInd, explicitKeyInd.start, key, keyProps);
      else this.takeProps(keyProps);
      const peek = this.peek();
      if (peek !== null && peek.kind === SourceTokenKind.MappingKey && explicitKeyInd === null) {
        explicitKeyInd = this.take(SourceTokenKind.MappingKey);
      } else if (peek !== null && peek.kind === SourceTokenKind.CollectEntry && isFlow) {
        this.at++;
      } else {
        break;
      }
    }
    const it = keyProps.all().find(item => item.kind !== SourceTokenKind.Comment) ?? explicitKeyInd ?? this.peek();
    let entry: u32;
    if (it !== null) entry = Math.min(it.start, explicitKeyInd !== null ? explicitKeyInd.start : 0xffffffff);
    else entry = 0;
    const peek = this.peek();
    const keyToken = peek !== null ? (key.data.kind !== DataKind.ENull ? peek : null) : null;
    // `transformAstPair`
    const emptyNode = isEmptyNode(key, keyProps.all());
    let keyContent: Id | null;
    if (emptyNode) {
      this.extractComments(keyProps.all());
      keyContent = null;
    } else {
      keyContent = this.transformNode(key, keyProps);
    }
    this.takeComments();
    // A `:` to the left of its `?` belongs to an enclosing mapping.
    const colon = this.peek();
    let mapValueInd: SourceToken | null;
    if (colon !== null) {
      let holds = colon.kind === SourceTokenKind.MappingValue;
      if (holds) {
        holds = isFlow;
        if (!holds) {
          if (explicitKeyInd !== null) {
            const key = this.point(explicitKeyInd.start);
            const colon2 = this.point(colon.start);
            holds = key.line === colon2.line || key.column <= colon2.column;
          } else {
            holds = true;
          }
        }
      }
      mapValueInd = holds ? colon : null;
    } else {
      mapValueInd = null;
    }
    const valueProps = pinned(new Vec<SourceToken>(64));
    if (mapValueInd !== null) {
      this.at++;
      if (isFlow) this.takeProps(valueProps);
      else this.takePropsAfter(mapValueInd, entry, value, valueProps);
    }
    const isEmptyNode2 = isEmptyNode(value, valueProps.all());
    let valueContent: Id | null;
    if (isEmptyNode2) {
      this.extractComments(valueProps.all());
      valueContent = null;
    } else {
      valueContent = this.transformNode(value, valueProps);
    }
    const sourceToken = explicitKeyInd ?? keyToken ?? mapValueInd;
    if (sourceToken === null) throw new ThrownUnexpected(true);
    const keyStart = sourceToken.start;
    let keyPosition: Pinned<Position>;
    if (keyContent !== null) {
      const content = pinned(this.positionOf(keyContent));
      keyPosition = new Position(this.pointNear(keyStart, content.start), content.end);
    } else {
      keyPosition = this.position(keyStart, explicitKeyInd !== null ? explicitKeyInd.end : keyStart);
    }
    const mappingKey = this.newNode(Kind.MappingKey, keyPosition);
    if (keyContent !== null) this.addChild(mappingKey, keyContent);
    let valuePosition: Pinned<Position>;
    if (mapValueInd !== null && valueContent !== null) {
      valuePosition = new Position(this.point(mapValueInd.start), pinned(this.positionOf(valueContent)).end);
    } else if (mapValueInd !== null && valueContent === null) {
      valuePosition = this.position(mapValueInd.start, (mapValueInd.start + 1) >>> 0);
    } else if (mapValueInd === null && valueContent !== null) {
      valuePosition = this.positionOf(valueContent);
    } else {
      valuePosition = new Position(keyPosition.end, keyPosition.end);
    }
    const mappingValue = this.newNode(Kind.MappingValue, valuePosition);
    if (valueContent !== null) this.addChild(mappingValue, valueContent);
    const id = this.newNode(kind, new Position(keyPosition.start, valuePosition.end));
    this.addChild(id, mappingKey);
    this.addChild(id, mappingValue);
    return id;
  }

  /** Returns the directive whose `%` is `token`, and the comment after it. */
  transformDirective(this: Pinned<Context>, token: SourceToken): [Id, SourceToken | null] {
    const text = this.text;
    const rest = token.start <= text.length ? cut(text, token.start) : NOTHING;
    const line = cut(rest, 0, indexOfCharUsize(rest, 10) ?? rest.length);
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, line.length]);
    const from = ref.value[0];
    const end = ref.value[1];
    let found: usize | null = null;
    for (let item = from; item < end; item++) {
      if (line[item] === ch("#")) {
        const c = line[item - 1];
        if (c === 32 || c === 9) {
          found = item;
          break;
        }
      }
    }
    const comment =
      found !== null
        ? new SourceToken(SourceTokenKind.Comment, (token.start + (found >>> 0)) >>> 0, (token.start + (line.length >>> 0)) >>> 0)
        : null;
    const line2 = cut(line, 0, comment !== null ? (comment.start - token.start) >>> 0 : line.length);
    const x = lastPositionFrom(0, line2.length, i => {
      const b = line2[i];
      return !(b === 32 || b === 9);
    });
    const line3 = cut(line2, 0, x !== null ? x + 1 : 0);
    const end2 = (token.start + (line3.length >>> 0)) >>> 0;
    const directive = this.newNode(Kind.Directive, this.position(token.start, end2));
    this.node(directive).value = line3;
    const left = splitAny(line3, letters(" \t"));
    let bytes: Bytes | null = null;
    for (let next = left.next(); next !== null; next = left.next()) {
      if (next.length === 0) continue;
      bytes = next;
      break;
    }
    let handle: Bytes | null = null;
    for (let next = left.next(); next !== null; next = left.next()) {
      if (next.length === 0) continue;
      handle = next;
      break;
    }
    let prefix: Bytes | null = null;
    for (let next = left.next(); next !== null; next = left.next()) {
      if (next.length === 0) continue;
      prefix = next;
      break;
    }
    if (bytes !== null && isText(bytes, "%TAG") && handle !== null && prefix !== null) this.tags.push([handle, prefix]);
    return [directive, comment];
  }

  /**
   * Consumes the comments after `content`, a document's whole content, as far as `yaml` counts them as part of the
   * document. Returns the ones that `yaml` puts at the end of the document itself and not inside any node.
   */
  takeEndComments(this: Pinned<Context>, content: Id | null): Vec<Id> {
    const endComments = pinned(new Vec<u32>());
    if (content === null) return endComments.moved();
    const content2 = this.nodes.room[idIndex(content)];
    const kind = content2.kind;
    const isBlock = kind === Kind.Mapping || kind === Kind.Sequence;
    // A comment after an item without a value belongs to that item.
    let isOpen = isBlock;
    if (isOpen) {
      const astId = content2.children.last;
      let node: Pinned<Node> | null;
      if (astId !== null) {
        const node2 = this.nodes.room[idIndex(astId)];
        const node3 =
          node2.kind === Kind.MappingItem ? (node2.children.last !== null ? this.nodes.room[idIndex(node2.children.last)] : null) : node2;
        node = node3;
      } else {
        node = null;
      }
      isOpen = node === null || node.children.isEmpty();
    }
    let last: SourceToken | null;
    if (this.at >= 1) {
      const at = this.at - 1;
      last = at < this.tokens.length ? this.tokens[at] : null;
    } else {
      last = null;
    }
    const isBlockScalar =
      last !== null && holdsFor(last.start, at => at < this.text.length && (this.text[at] === 124 || this.text[at] === 62));
    const next = this.peek();
    const end =
      !isBlockScalar && next !== null ? trimJsWhitespaceEnd(cut(this.text, 0, next.start)).length >>> 0 : content2.position.end.offset;
    const lastLine = this.point(Math.max(end - 1, 0)).line;
    // A comment that isn't indented more than the items doesn't belong to any of them.
    const astId = content2.children.first;
    const itemsColumn = astId !== null ? this.nodes.room[idIndex(astId)].position.start.column : 1;
    for (;;) {
      const token = this.peek();
      if (!(token !== null && token.kind === SourceTokenKind.Comment)) break;
      const tokenPoint = this.point(token.start);
      // A document whose content isn't a block collection ends with the line after the content.
      if (!isBlock && tokenPoint.line > (lastLine + 1) >>> 0) break;
      this.at++;
      const comment = this.transformComment(token);
      if (tokenPoint.line > lastLine && !isOpen && (!isBlock || tokenPoint.column <= itemsColumn || endComments.length !== 0))
        endComments.push(comment);
    }
    return endComments.moved();
  }

  /** `transformDocument`. `root` is the document's content. */
  transformDocument(this: Pinned<Context>, root: Expr | null): Id {
    const root2 = root !== null ? (root.data.kind !== DataKind.ENull ? root : null) : null;
    // `transformDocumentHead`
    this.tags.length = 0;
    const directives = pinned(new Vec<u32>());
    const endCommentCandidates = pinned(new Vec<u32>());
    // Bun's parser treats this comment as part of a directive that it doesn't know.
    let directiveComment: SourceToken | null = null;
    for (;;) {
      const unlisted = directiveComment;
      directiveComment = null;
      const token = unlisted !== null ? unlisted : this.take(SourceTokenKind.Comment);
      if (token !== null) {
        const comment = this.transformComment(token);
        const position = pinned(this.positionOf(comment));
        done2: {
          if (directives.length > 0) {
            const last = directives.room[directives.length - 1];
            if (pinned(this.positionOf(last)).end.line === position.start.line && this.nodes.room[idIndex(last)].trailingComment === null) {
              const directive = this.node(last);
              directive.trailingComment = comment;
              directive.position.end = position.end;
              this.own(last, comment);
              break done2;
            }
          }
          endCommentCandidates.push(comment);
        }
      } else {
        const token = this.take(SourceTokenKind.Directive);
        if (token !== null) {
          const [directive, comment] = this.transformDirective(token);
          directives.push(directive);
          let sourceToken: SourceToken | null;
          if (comment !== null) {
            const peek = this.peek();
            sourceToken = !(peek === null || comment === null ? peek === null && comment === null : peek.equals(comment)) ? comment : null;
          } else {
            sourceToken = null;
          }
          directiveComment = sourceToken;
          endCommentCandidates.length = 0;
        } else {
          break;
        }
      }
    }
    const docStart = this.take(SourceTokenKind.DocumentStart);
    const propTokens = pinned(new Vec<SourceToken>(64));
    this.takeProps(propTokens);
    const hasProperties = propTokens.all().some(x => x.kind !== SourceTokenKind.Comment);
    let contentsStart: u32;
    if (root2 === null) {
      const sourceTokens = propTokens.all();
      let next: SourceToken | null = null;
      for (let i = sourceTokens.length - 1; i >= 0; i--) {
        const sourceToken = sourceTokens[i];
        if (sourceToken.kind !== SourceTokenKind.Comment) {
          next = sourceToken;
          break;
        }
      }
      contentsStart = next !== null ? next.end : 0;
    } else {
      const comment = this.peek();
      if (comment === null) throw new ThrownUnexpected(true);
      contentsStart = comment.start;
    }
    let headStart: u32;
    let headEnd: u32;
    if (docStart !== null) {
      headStart = docStart.start;
      headEnd = docStart.end;
    } else {
      headStart = contentsStart;
      headEnd = contentsStart;
    }
    let headStart2: u32 = headStart;
    if (directives.length > 0) {
      const first = directives.room[0];
      headStart2 = pinned(this.positionOf(first)).start.offset;
    }
    const headPosition = pinned(this.position(headStart2, headEnd));
    let headTrailingComment: Id | null = null;
    if (docStart !== null && propTokens.length > 0) {
      const first = propTokens.room[0];
      if (first.kind === SourceTokenKind.Comment && this.point(first.start).line === headPosition.end.line) {
        headTrailingComment = this.transformComment(first);
        propTokens.remove(0);
      }
    }
    const head = this.newNode(Kind.DocumentHead, headPosition);
    for (const directive of directives.all()) this.addChild(head, directive);
    if (docStart !== null) {
      for (const comment of endCommentCandidates.all()) append(this.nodes.all(), head, Which.EndComments, comment);
    }
    this.node(head).trailingComment = headTrailingComment;
    const comment = headTrailingComment;
    if (comment !== null) this.own(head, comment);
    // `transformDocumentBody`
    let content: Id | null;
    if (root2 !== null) {
      content = this.transformNode(root2, propTokens);
    } else if (root2 === null && hasProperties) {
      content = this.transformEmptyNode(propTokens.all());
    } else {
      this.extractComments(propTokens.all());
      content = null;
    }
    const endComments = pinned(this.takeEndComments(content));
    const rest: Lasting<SourceToken[]> = this.at <= this.tokens.length ? subarray(this.tokens, this.at) : [];
    const restNext: SourceToken | null = rest.find(item => item.kind !== SourceTokenKind.Comment) ?? null;
    if (restNext !== null && restNext.kind === SourceTokenKind.DocumentEnd) this.takeComments();
    const docEnd = this.take(SourceTokenKind.DocumentEnd);
    let documentTrailingComment: Id | null = null;
    if (docEnd !== null) {
      const line = this.point(docEnd.start).line;
      const comment = this.peek();
      if (comment !== null && comment.kind === SourceTokenKind.Comment && this.point(comment.start).line === line) {
        this.at++;
        documentTrailingComment = this.transformComment(comment);
      }
    }
    const nextPeek = this.peek();
    const bodyEnd =
      docEnd !== null ? Math.max(docEnd.start - 1, 0) : docEnd === null && nextPeek !== null ? nextPeek.start : this.text.length >>> 0;
    let bodyStart: u32 = content !== null ? pinned(this.positionOf(content)).start.offset : bodyEnd;
    if (docStart !== null) {
      const docStartEnd = (docStart.end + 1) >>> 0;
      if (bodyStart < docStartEnd && docStartEnd <= bodyEnd) bodyStart = docStartEnd;
    }
    const bodyPosition = pinned(this.position(bodyStart, bodyEnd));
    const body = this.newNode(Kind.DocumentBody, bodyPosition);
    if (content !== null) this.addChild(body, content);
    for (const comment of endComments.all()) append(this.nodes.all(), body, Which.EndComments, comment);
    const documentEndPoint = docEnd !== null ? this.point(docEnd.end) : bodyPosition.end;
    const document = this.newNode(Kind.Document, new Position(headPosition.start, documentEndPoint));
    const node = this.node(document);
    node.trailingComment = documentTrailingComment;
    node.directivesEndMarker = docStart !== null;
    node.documentEndMarker = docEnd !== null;
    if (documentTrailingComment !== null) this.own(document, documentTrailingComment);
    this.addChild(document, head);
    this.addChild(document, body);
    return document;
  }

  /** `transformDocuments`. In `yaml`, every `...` ends a separate document. */
  transformDocuments(this: Pinned<Context>, documents: Lasting<Expr[]>): Vec<Id> {
    let roots = documents;
    const children = pinned(roomy<u32>(documents.length));
    for (;;) {
      const rest: Lasting<SourceToken[]> = this.at <= this.tokens.length ? subarray(this.tokens, this.at) : [];
      const next: SourceToken | null = rest.find(item => item.kind !== SourceTokenKind.Comment) ?? null;
      if (next === null && children.length !== 0) break;
      let root: Expr | null;
      if (next !== null && next.kind === SourceTokenKind.DocumentEnd && children.length !== 0) {
        root = null;
      } else {
        const left = roots;
        if (left.length > 0) roots = subarray(left, 1);
        if (left.length === 0) throw new ThrownUnexpected(true);
        root = left[0];
      }
      children.push(this.transformDocument(root));
    }
    this.takeComments();
    return children.moved();
  }
}

/** `maybeContentPropertyToken` */
function isContentProperty(token: SourceToken): boolean {
  "use inline";
  const kind = token.kind;
  if (kind === SourceTokenKind.Comment || kind === SourceTokenKind.Tag || kind === SourceTokenKind.Anchor) return true;
  return false;
}

/** `isEmptyNode` */
function isEmptyNode(node: Expr, props: Lasting<SourceToken[]>): boolean {
  "use inline";
  return node.data.kind === DataKind.ENull && props.every(x => x.kind === SourceTokenKind.Comment);
}

const SET: Bytes = bytesOf("tag:yaml.org,2002:set");

class Line implements Value {
  constructor(
    readonly comment: Id | null,
    readonly leadingAttachableNode: Id | null,
    readonly trailingAttachableNode: Id | null,
    readonly trailingNode: Id | null,
  ) {}

  withComment(value: Id | null): Line {
    "use inline";
    return new Line(/* comment */ value, this.leadingAttachableNode, this.trailingAttachableNode, this.trailingNode);
  }

  withLeadingAttachableNode(value: Id | null): Line {
    "use inline";
    return new Line(this.comment, /* leadingAttachableNode */ value, this.trailingAttachableNode, this.trailingNode);
  }

  withTrailingAttachableNode(value: Id | null): Line {
    "use inline";
    return new Line(this.comment, this.leadingAttachableNode, /* trailingAttachableNode */ value, this.trailingNode);
  }

  withTrailingNode(value: Id | null): Line {
    "use inline";
    return new Line(this.comment, this.leadingAttachableNode, this.trailingAttachableNode, /* trailingNode */ value);
  }

  static default(): Line {
    return new Line(/* comment */ null, /* leadingAttachableNode */ null, /* trailingAttachableNode */ null, /* trailingNode */ null);
  }
}

function initNodeTable(nodes: Lasting<Pinned<Node>[]>, table: Lasting<Line[]>, id: Id, stack: Pinned<Stack>): void {
  if (!stack.hasRoom()) return;
  const node = nodes[idIndex(id)];
  const { start, end } = node.position;
  if (start.offset === end.offset) return;
  const startLine = start.line - 1;
  const endLine = end.line - 1;
  if (kindHasLeadingComments(node.kind) && startLine < table.length) {
    const astId = table[startLine].leadingAttachableNode;
    const holds =
      astId === null || holdsFor(pinned(nodes[idIndex(astId)].position.copy()), position => start.column < position.start.column);
    if (holds) table[startLine] = table[startLine].withLeadingAttachableNode(id);
  }
  if (
    kindHasTrailingComment(node.kind) &&
    end.column > 1 &&
    !(node.kind === Kind.Document || node.kind === Kind.DocumentHead) &&
    endLine < table.length
  ) {
    const astId = table[endLine].trailingAttachableNode;
    if (astId === null || holdsFor(pinned(nodes[idIndex(astId)].position.copy()), position => end.column >= position.end.column))
      table[endLine] = table[endLine].withTrailingAttachableNode(id);
  }
  const kind = node.kind;
  if (!(kind === Kind.Root || kind === Kind.Document || kind === Kind.DocumentHead || kind === Kind.DocumentBody)) {
    const all: Lasting<(usize | null)[]> = [endLine, startLine !== endLine ? startLine : null];
    for (const index of all) {
      if (index === null) continue;
      if (index < table.length) {
        const astId = table[index].trailingNode;
        if (astId === null || holdsFor(pinned(nodes[idIndex(astId)].position.copy()), position => end.column >= position.end.column))
          table[index] = table[index].withTrailingNode(id);
      }
    }
  }
  const iterator = pinned(items(nodes, node.children));
  for (let child: Id | null = iterator.iteratorNext(); child !== null; child = iterator.iteratorNext()) {
    initNodeTable(nodes, table, child, stack);
  }
}

/** `isExplicitMappingKey` */
function isExplicitMappingKey(nodes: Lasting<Pinned<Node>[]>, id: Id): boolean {
  "use inline";
  const node = nodes[idIndex(id)];
  const astId = node.children.first;
  return astId === null || node.position.start.offset !== nodes[idIndex(astId)].position.start.offset;
}

function shouldOwnEndComment(nodes: Lasting<Pinned<Node>[]>, id: Id, comment: Pinned<Position>): boolean {
  const node = nodes[idIndex(id)];
  const holds =
    node.position.start.offset < comment.start.offset &&
    node.position.end.offset > comment.end.offset &&
    (node.kind === Kind.FlowMapping || node.kind === Kind.FlowSequence);
  if (holds) {
    const astId = node.children.last;
    return astId === null || comment.start.line > nodes[idIndex(astId)].position.end.line;
  }
  if (comment.end.offset < node.position.end.offset) return false;
  const kind = node.kind;
  if (kind === Kind.SequenceItem) return comment.start.column > node.position.start.column;
  if (kind === Kind.MappingKey || kind === Kind.MappingValue) {
    const astId = node.parent;
    const parentColumn = astId !== null ? nodes[idIndex(astId)].position.start.column : 0;
    let holds: boolean = comment.start.column > parentColumn;
    if (holds) {
      const child = node.children.first;
      if (child === null) {
        holds = true;
      } else if (child !== null && node.children.len === 1) {
        const kind = nodes[idIndex(child)].kind;
        holds = !(kind === Kind.BlockFolded || kind === Kind.BlockLiteral);
      } else {
        holds = false;
      }
    }
    return holds && (node.kind === Kind.MappingValue || isExplicitMappingKey(nodes, id));
  }
  return false;
}

/** `next_leading[line]` is the index of the first line at or after index `line` that has a `leadingAttachableNode`. */
function attachComment(
  nodes: Lasting<Pinned<Node>[]>,
  table: Lasting<Line[]>,
  nextLeading: Lasting<u32[]>,
  comment: Id,
  document: Id,
): void {
  const position = pinned(nodes[idIndex(comment)].position.copy());
  const commentLine = position.start.line;
  const at = wrappingSub(commentLine, 1);
  const node = (at < table.length ? table[at] : Line.default()).trailingAttachableNode;
  if (node !== null) {
    const at = idIndex(node);
    const old = nodes[at].trailingComment;
    nodes[at].trailingComment = comment;
    if (old !== null) throw new ThrownUnexpected(true);
    nodes[idIndex(comment)].parent = node as u32 | null;
    return;
  }
  const documentPosition = pinned(nodes[idIndex(document)].position.copy());
  let line: usize = commentLine;
  while (line >= documentPosition.start.line && line > 0) {
    const at = wrappingSub(line, 1);
    const node = (at < table.length ? table[at] : Line.default()).trailingNode;
    let id: Id;
    if (node !== null) {
      id = node;
    } else {
      // Use the owner of a comment on an earlier line.
      const at = wrappingSub(line, 1);
      const other = (at < table.length ? table[at] : Line.default()).comment;
      if (other !== null && line !== commentLine) {
        const parent = nodes[idIndex(other)].parent;
        if (parent === null) throw new ThrownUnexpected(true);
        id = parent;
      } else {
        line--;
        continue;
      }
    }
    let current: Id = id;
    const kind = nodes[idIndex(current)].kind;
    if (kind === Kind.Sequence || kind === Kind.Mapping) {
      const id = nodes[idIndex(current)].children.first;
      if (id === null) throw new ThrownUnexpected(true);
      current = id;
    }
    if (nodes[idIndex(current)].kind === Kind.MappingItem) {
      const children = pinned(nodes[idIndex(current)].children.copy());
      const { first: key, last: value, len: x } = children;
      if (!(key !== null && value !== null && x === 2)) throw new ThrownUnexpected(true);
      current = isExplicitMappingKey(nodes, key) ? key : value;
    }
    for (;;) {
      if (shouldOwnEndComment(nodes, current, position)) {
        append(nodes, current, Which.EndComments, comment);
        return;
      }
      const parent = nodes[idIndex(current)].parent;
      if (parent !== null) current = parent;
      else break;
    }
    break;
  }
  // The first such line after the comment's line, if it's still in the document.
  if (commentLine < nextLeading.length) {
    const index = nextLeading[commentLine];
    if (index < documentPosition.end.line) {
      const node = index < table.length ? table[index].leadingAttachableNode : null;
      if (node !== null) {
        append(nodes, node, Which.LeadingComments, comment);
        return;
      }
    }
  }
  const body = nodes[idIndex(document)].children.last;
  if (!(body !== null && nodes[idIndex(document)].children.len > 1)) throw new ThrownUnexpected(true);
  append(nodes, body, Which.EndComments, comment);
}

/**
 * `updatePositions`. `hasProperties` means there are comments, tags or anchors. Without them, the positions in a
 * document's body are already correct.
 */
function updatePositions(nodes: Lasting<Pinned<Node>[]>, id: Id, hasProperties: boolean, stack: Pinned<Stack>): void {
  if (!stack.hasRoom()) return;
  const children = pinned(nodes[idIndex(id)].children.copy());
  const kind = nodes[idIndex(id)].kind;
  let holds: boolean;
  switch (kind) {
    case Kind.Directive:
    case Kind.Comment:
    case Kind.Alias:
    case Kind.Tag:
    case Kind.Anchor:
    case Kind.BlockFolded:
    case Kind.BlockLiteral:
    case Kind.Plain:
    case Kind.QuoteDouble:
    case Kind.QuoteSingle:
      holds = true;
      break;
    default:
      holds = false;
  }
  const hasChildrenField = !holds;
  if (!hasChildrenField) return;
  const childrenId = children.first;
  let child: Id | null = childrenId !== null && (hasProperties || nodes[idIndex(id)].kind !== Kind.DocumentBody) ? childrenId : null;
  for (;;) {
    if (child === null) break;
    updatePositions(nodes, child, hasProperties, stack);
    child = nodes[idIndex(child)].next;
  }
  const nodesKind = nodes[idIndex(id)].kind;
  const { first: head, last: body, len: x } = children;
  if (nodesKind === Kind.Document && head !== null && body !== null && x === 2) {
    const headPosition = pinned(nodes[idIndex(head)].position.copy());
    const bodyPosition = pinned(nodes[idIndex(body)].position.copy());
    if (headPosition.start.offset === headPosition.end.offset) {
      nodes[idIndex(head)].position.become(new Position(bodyPosition.start, bodyPosition.start));
    } else if (bodyPosition.start.offset === bodyPosition.end.offset) {
      nodes[idIndex(body)].position.become(new Position(headPosition.end, headPosition.end));
    }
  }
  const position = pinned(nodes[idIndex(id)].position.copy());
  const updateStart = (point: Point): void => {
    if (point.offset < position.start.offset) {
      position.start = point;
      return;
    }
  };
  const positionOf2 = (id: Id): Pinned<Position> => nodes[idIndex(id)].position.copy();
  const node = nodes[idIndex(id)];
  const astId = children.first;
  const firstChild = astId !== null ? nodes[idIndex(astId)] : null;
  updateStartPoints(node, firstChild, positionOf2, updateStart);
  let end = position.end;
  const last = node.endComments.last;
  if (last !== null) {
    const point = positionOf2(last).end;
    if (point.offset > end.offset) end = point;
  }
  const childrenLast = children.last;
  if (childrenLast !== null) {
    const point = positionOf2(childrenLast).end;
    if (point.offset > end.offset) end = point;
    const comment = nodes[idIndex(childrenLast)].trailingComment;
    if (comment !== null) {
      const point = positionOf2(comment).end;
      if (point.offset > end.offset) end = point;
    }
  }
  position.end = end;
  nodes[idIndex(id)].position.become(position);
}

function updateStartPoints(
  node: Pinned<Node>,
  firstChild: Pinned<Node> | null,
  positionOf2: (a: Id) => Pinned<Position>,
  updateStart: (a: Point) => void,
): void {
  const first = node.endComments.first;
  if (first !== null) updateStart(positionOf2(first).start);
  if (firstChild !== null) {
    updateStart(firstChild.position.start);
    const id = firstChild.leadingComments.first;
    const all: Lasting<u32[]> = id !== null ? [id] : [];
    const tag = firstChild.tag;
    const all2: Lasting<u32[]> = tag !== null ? [tag] : [];
    const anchor = firstChild.anchor;
    const all3: Lasting<u32[]> = anchor !== null ? [anchor] : [];
    for (const related of all) updateStart(positionOf2(related).start);
    for (const related of all2) updateStart(positionOf2(related).start);
    for (const related of all3) updateStart(positionOf2(related).start);
  }
}

/** `yaml-unist-parser`'s `parse`. */
export function build(
  text: Bytes,
  documents: Lasting<Expr[]>,
  tokens: Lasting<SourceToken[]>,
  stack: Pinned<Stack>,
): Tree | ThrownSyntaxErrorSyntaxError {
  const lineStarts = pinned(vecOf<u32>([0]));
  let from: usize = 0;
  for (;;) {
    const at = indexOfCharUsize(cut(text, from), 10);
    if (at === null) break;
    from += at + 1;
    lineStarts.push(from >>> 0);
  }
  // An empty range before the first line, so the first lookup misses.
  // A key, its `:` and its value are three tokens and five nodes.
  const context = pinned(
    new Context(
      text,
      tokens,
      /* at */ 0,
      /* tags */ new Vec<[Bytes, Bytes]>(64),
      isAscii(text),
      lineStarts.moved(),
      /* lastLine */ [0, 0, 0],
      /* lastOffset */ [0, 0],
      /* nodes */ roomy<Pinned<Node>>(tokens.length * 2 + 16),
      /* comments */ new Vec<u32>(),
      /* pending */ new Vec<u32>(),
      /* hasProperties */ false,
      /* recordedError */ null,
      stack,
    ),
  );
  // The last node created is next to the one that failed, so report its position.
  let children: Pinned<Vec<Id>>;
  try {
    children = context.transformDocuments(documents);
  } catch (e) {
    if (!(e instanceof ThrownUnexpected)) throw e;
    const recordedError = context.recordedError;
    let error: SyntaxError;
    if (recordedError !== null) {
      error = recordedError;
    } else {
      const last = context.nodes.length > 0 ? context.nodes.room[context.nodes.length - 1] : null;
      error = new SyntaxError(Message.CannotBeFormatted, last !== null ? last.position.start.offset : 0);
    }
    return new ThrownSyntaxErrorSyntaxError(error);
  }
  const root = context.newNode(Kind.Root, context.position(0, text.length >>> 0));
  for (const child of children.all()) context.addChild(root, child);
  const nodes = pinned(context.nodes.moved());
  const comments = pinned(context.comments.moved());
  const hasProperties = context.hasProperties;
  sortSliceByKey<Id, u32>(comments.all(), given => nodes.room[idIndex(given)].position.start.offset, u32Cmp);
  // `attachComments`, if there are comments to attach.
  if (comments.all().every(x => nodes.room[idIndex(x)].parent !== null)) {
    updatePositions(nodes.all(), root, hasProperties || comments.length !== 0, stack);
    return new Tree(nodes, root);
  }
  const table = pinned(vecOf(filled(nodes.room[idIndex(root)].position.end.line, Line.default())));
  for (const comment of comments.all()) {
    const at = nodes.room[idIndex(comment)].position.start.line - 1;
    if (at < table.length) table.room[at] = table.room[at].withComment(comment);
  }
  initNodeTable(nodes.all(), table.all(), root, stack);
  const nextLeading = pinned(vecOf(filled<u32>(table.length, 0xffffffff)));
  const end = table.length;
  for (let index = end - 1; index >= 0; index--) {
    const leadingAttachableNode = table.room[index].leadingAttachableNode;
    let x: u32;
    if (leadingAttachableNode !== null) {
      x = index >>> 0;
    } else {
      const at = index + 1;
      x = at < nextLeading.length ? nextLeading.room[at] : 0xffffffff;
    }
    nextLeading.room[index] = x;
  }
  let restDocuments = children.all();
  for (const comment of comments.all()) {
    if (nodes.room[idIndex(comment)].parent !== null) continue;
    while (restDocuments.length >= 2) {
      const first = restDocuments[0];
      if (!(nodes.room[idIndex(comment)].position.start.line > nodes.room[idIndex(first)].position.end.line)) break;
      restDocuments = subarray(restDocuments, 1);
    }
    const misplaced: SyntaxError = new SyntaxError(Message.MisplacedComment, nodes.room[idIndex(comment)].position.start.offset);
    try {
      if (restDocuments.length === 0) return new ThrownSyntaxErrorSyntaxError(misplaced);
      attachComment(nodes.all(), table.all(), nextLeading.all(), comment, restDocuments[0]);
    } catch (e) {
      if (!(e instanceof ThrownUnexpected)) throw e;
      return new ThrownSyntaxErrorSyntaxError(misplaced);
    }
  }
  updatePositions(nodes.all(), root, true, stack);
  return new Tree(nodes, root);
}

class ThrownUnexpected {
  constructor(readonly error: true) {}
}

// From src/format/yaml/ast.rs:
// A port of `yaml-unist-parser` 3.2. Builds the tree that Prettier prints from the output of Bun's parser: the
// documents give the nesting, and the tokens give the source positions.
