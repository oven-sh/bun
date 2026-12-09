"use on demand";
"use among threads";
import { stripSuffix, trimAsciiEnd } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame } from "../../../../rust/bytes.ts";
import { Ref, wrappingSub } from "../../../../rust/core.ts";
import { usizeOfInt } from "../../../../rust/integers.ts";
import { either } from "../../../../rust/lists.ts";
import { type Aim, type One, Ptr, ToPlace, aim, aimed, oneOf } from "../../../../rust/pointers.ts";
import { Records, roomyRecords } from "../../../../rust/records.ts";
import { Vec, partitionPoint, pinned, roomy } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { indexOfAny } from "../../../bun-core/string/immutable.ts";
import { wtf8LenUtf16 } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { type Import, ImportSpec, KeyKindTag, Prop } from "../../../lint/ast/decl.ts";
import { type Iter, type List as LintAstList, body, hasBom, slice } from "../../../lint/ast/index.ts";
import type { Ident } from "../../../lint/ast/name.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../../lint/ast/stmt.ts";
import type { File } from "../../../lint/runner.ts";
import { Span } from "../../../lint/span.ts";
import { TokenKind, comments, tokenLen } from "../../../lint/tokens/index.ts";

class ToCommentsOfDeclaration extends Ptr<Attached> {
  constructor(private readonly it: Pinned<Declaration>) {
    super();
  }

  get(): Attached {
    return this.it.comments;
  }

  set(x: Attached): void {
    this.it.comments = x;
  }
}

class ToCommentsOfSpecifier extends Ptr<Attached> {
  constructor(private readonly it: Pinned<Specifier>) {
    super();
  }

  get(): Attached {
    return this.it.comments;
  }

  set(x: Attached): void {
    this.it.comments = x;
  }
}

class ToEmptyOfModel extends Ptr<Attached> {
  constructor(private readonly it: Pinned<Model>) {
    super();
  }

  get(): Attached {
    return this.it.empty;
  }

  set(x: Attached): void {
    this.it.empty = x;
  }
}

export function equalsNode(node: Node, node2: Node): boolean {
  switch (node.kind) {
    case NodeKind.Interpreter:
      return node2.kind === NodeKind.Interpreter;
    case NodeKind.Directive:
      return node2.kind === NodeKind.Directive && node.value === node2.value;
    case NodeKind.DirectiveLiteral:
      return node2.kind === NodeKind.DirectiveLiteral && node.value === node2.value;
    case NodeKind.Import:
      return node2.kind === NodeKind.Import && node.value === node2.value;
    case NodeKind.Specifier:
      return node2.kind === NodeKind.Specifier && node.value === node2.value;
    case NodeKind.Imported:
      return node2.kind === NodeKind.Imported && node.value === node2.value;
    case NodeKind.Local:
      return node2.kind === NodeKind.Local && node.value === node2.value;
    case NodeKind.Source:
      return node2.kind === NodeKind.Source && node.value === node2.value;
    case NodeKind.Attribute:
      return node2.kind === NodeKind.Attribute && node.value === node2.value;
    case NodeKind.AttributeKey:
      return node2.kind === NodeKind.AttributeKey && node.value === node2.value;
    case NodeKind.AttributeValue:
      return node2.kind === NodeKind.AttributeValue && node.value === node2.value;
    case NodeKind.Empty:
      return node2.kind === NodeKind.Empty;
    case NodeKind.NewLine:
      return node2.kind === NodeKind.NewLine;
    case NodeKind.NewLineLiteral:
      return node2.kind === NodeKind.NewLineLiteral;
  }
}

export class Comment implements Value {
  constructor(
    /** Includes the delimiters. */
    readonly span: Span,
    readonly isBlock: boolean,
    /** True if it has a `loc`, which is the next three fields. The plugins change and delete it. */
    readonly hasLoc: boolean,
    readonly startLine: i32,
    readonly endLine: i32,
    /** In UTF-16 code units. */
    readonly startColumn: u32,
  ) {}

  withStartLine(value: i32): Comment {
    "use inline";
    return new Comment(this.span, this.isBlock, this.hasLoc, /* startLine */ value, this.endLine, this.startColumn);
  }

  withEndLine(value: i32): Comment {
    "use inline";
    return new Comment(this.span, this.isBlock, this.hasLoc, this.startLine, /* endLine */ value, this.startColumn);
  }

  withStartColumn(value: u32): Comment {
    "use inline";
    return new Comment(this.span, this.isBlock, this.hasLoc, this.startLine, this.endLine, /* startColumn */ value);
  }

  withHasLoc(value: boolean): Comment {
    "use inline";
    return new Comment(this.span, this.isBlock, /* hasLoc */ value, this.startLine, this.endLine, this.startColumn);
  }
}

/** `leadingComments`, `innerComments` or `trailingComments`: a range of `Model.lists`. */
export class List implements Value {
  constructor(
    readonly start: u32,
    readonly len: u32,
  ) {}

  static default(): List {
    return new List(0, 0);
  }

  isEmpty(): boolean {
    return this.len === 0;
  }
}

export const enum Which {
  Leading,
  Inner,
  Trailing,
}

/** `loc.start.line` and `loc.end.line` */
export class Lines implements Value {
  constructor(
    readonly start: i32,
    readonly end: i32,
  ) {}

  withStart(value: i32): Lines {
    "use inline";
    return new Lines(value, this.end);
  }

  static default(): Lines {
    return new Lines(0, 0);
  }
}

export class Attached implements Value {
  constructor(
    readonly leading: List,
    readonly inner: List,
    readonly trailing: List,
  ) {}

  withLeading(value: List): Attached {
    "use inline";
    return new Attached(value, this.inner, this.trailing);
  }

  withInner(value: List): Attached {
    "use inline";
    return new Attached(this.leading, value, this.trailing);
  }

  withTrailing(value: List): Attached {
    "use inline";
    return new Attached(this.leading, this.inner, value);
  }

  static default(): Attached {
    return new Attached(List.default(), List.default(), List.default());
  }

  get(which: Which): List {
    "use inline";
    switch (which) {
      case Which.Leading:
        return this.leading;
      case Which.Inner:
        return this.inner;
      default:
        return this.trailing;
    }
  }
}

/** An `ImportDeclaration`. */
export class Declaration implements Value {
  constructor(
    public import_: Import,
    /** `start` and `end`. `null` for a node that a plugin created. */
    public span: Span | null,
    public lines: Lines | null,
    /** `importKind === "type"` */
    public isType: boolean,
    /** `specifiers`: a range of `Model.orders`. */
    public specifiers: [u32, u32],
    /** The module specifier, with its quotes. */
    public source: Span,
    /** A node that a plugin created has no attributes. */
    public hasAttributes: boolean,
    public comments: Attached,
  ) {}

  moved(): Declaration {
    return new Declaration(
      this.import_,
      this.span,
      this.lines,
      this.isType,
      this.specifiers,
      this.source,
      this.hasAttributes,
      this.comments,
    );
  }

  become(this: Pinned<Declaration>, other: Declaration): void {
    this.import_ = other.import_;
    this.span = other.span;
    this.lines = other.lines;
    this.isType = other.isType;
    this.specifiers = other.specifiers;
    this.source = other.source;
    this.hasAttributes = other.hasAttributes;
    this.comments = other.comments;
  }

  copy(): Declaration {
    return new Declaration(
      this.import_,
      this.span,
      this.lines,
      this.isType,
      this.specifiers,
      this.source,
      this.hasAttributes,
      this.comments,
    );
  }
}

export const enum SpecifierKind {
  Default,
  Namespace,
  Named,
}

/** An `ImportDefaultSpecifier`, an `ImportNamespaceSpecifier` or an `ImportSpecifier`. */
class Specifier implements Value {
  constructor(
    public kind: SpecifierKind,
    /** `importKind === "type"` */
    public isType: boolean,
    /** The same as `local` unless there's an `as`. */
    public imported: Ident,
    public local: Ident,
    public span: Span,
    public comments: Attached,
  ) {}

  moved(): Specifier {
    return new Specifier(this.kind, this.isType, this.imported, this.local, this.span, this.comments);
  }

  become(this: Pinned<Specifier>, other: Specifier): void {
    this.kind = other.kind;
    this.isType = other.isType;
    this.imported = other.imported;
    this.local = other.local;
    this.span = other.span;
    this.comments = other.comments;
  }

  copy(): Specifier {
    return new Specifier(this.kind, this.isType, this.imported, this.local, this.span, this.comments);
  }

  isRenamed(this: Pinned<Specifier>): boolean {
    return !this.imported.span().equals(this.local.span());
  }
}

/** `"use strict";` */
export class Directive implements Value {
  constructor(
    readonly span: Span,
    /** The string literal. */
    readonly literal: Span,
    readonly comments: Attached,
  ) {}

  withComments(value: Attached): Directive {
    "use inline";
    return new Directive(this.span, this.literal, value);
  }
}

/** A node that can have comments. */
export const enum NodeKind {
  /** `#!/usr/bin/env node` */
  Interpreter,
  /** An index into `Model.directives`. */
  Directive,
  DirectiveLiteral,
  /** An index into `Model.declarations`. */
  Import,
  /** An index into `Model.specifiers`. */
  Specifier,
  Imported,
  Local,
  /** Keyed by its start offset, like the next three. Two declarations can share a `source`. */
  Source,
  Attribute,
  AttributeKey,
  AttributeValue,
  /** The `EmptyStatement` that a plugin inserts first to hold comments. */
  Empty,
  /** The statement that becomes an empty line, and the string in it. */
  NewLine,
  NewLineLiteral,
}
export type Node =
  | { readonly kind: NodeKind.Interpreter }
  | { readonly kind: NodeKind.Directive; readonly value: u32 }
  | { readonly kind: NodeKind.DirectiveLiteral; readonly value: u32 }
  | { readonly kind: NodeKind.Import; readonly value: u32 }
  | { readonly kind: NodeKind.Specifier; readonly value: u32 }
  | { readonly kind: NodeKind.Imported; readonly value: u32 }
  | { readonly kind: NodeKind.Local; readonly value: u32 }
  | { readonly kind: NodeKind.Source; readonly value: u32 }
  | { readonly kind: NodeKind.Attribute; readonly value: u32 }
  | { readonly kind: NodeKind.AttributeKey; readonly value: u32 }
  | { readonly kind: NodeKind.AttributeValue; readonly value: u32 }
  | { readonly kind: NodeKind.Empty }
  | { readonly kind: NodeKind.NewLine }
  | { readonly kind: NodeKind.NewLineLiteral };

export class Model implements Value {
  constructor(
    readonly file: File,
    readonly text: Bytes,
    /** The comments up to `Model.restStart`. */
    readonly comments: Inline<Pinned<Vec<Comment>>>,
    readonly lists: Inline<Pinned<Vec<u32>>>,
    public interpreter: [Span, Attached] | null,
    readonly directives: Inline<Pinned<Vec<Directive>>>,
    readonly declarations: Inline<Pinned<Records<Declaration>>>,
    readonly specifiers: Inline<Pinned<Records<Specifier>>>,
    /** Indices into `specifiers`. */
    readonly orders: Inline<Pinned<Vec<u32>>>,
    /**
     * The comments on the nodes inside specifiers, on sources, on attributes and on directives' strings. The plugins
     * don't touch them.
     */
    readonly deep: Inline<Pinned<Vec<[Node, Which, List]>>>,
    /** True if there's a comment inside an import. */
    public hasCommentsInImports: boolean,
    /** `Node.Empty`'s comments. */
    public empty: Attached,
    /** `program.body[0]`: its start offset and its `leadingComments`. */
    public firstStatement: [u32, List] | null,
    /** True if the imports are the first statements after the directives, with nothing between them. */
    public isContiguous: boolean,
    /** The start of the first token after the last import, or the end of the file. */
    public restStart: u32,
    /** Line start offsets, up to `restStart`. Empty if there are no comments. */
    readonly lineStarts: Inline<Pinned<Vec<u32>>>,
  ) {}

  /** Returns `null` if the file has no imports. */
  static new(file: File): Pinned<Model> | null {
    const iterator: Pinned<Iter<Stmt>> = body(file).iter();
    let lastImport: Stmt | null = null;
    for (let next: Stmt | null = iterator.nextBack(Stmt); next !== null; next = iterator.nextBack(Stmt)) {
      if (next.tag() === StmtTag.Import) {
        lastImport = next;
        break;
      }
    }
    if (lastImport === null) return null;
    const model = pinned(
      new Model(
        file,
        file.hir.text,
        /* comments */ new Vec<Comment>(),
        /* lists */ new Vec<u32>(),
        /* interpreter */ null,
        /* directives */ new Vec<Directive>(),
        /* declarations */ roomyRecords<Declaration>(32),
        /* specifiers */ roomyRecords<Specifier>(64),
        /* orders */ roomy<u32>(64),
        /* deep */ new Vec<[Node, Which, List]>(),
        /* hasCommentsInImports */ false,
        /* empty */ Attached.default(),
        /* firstStatement */ null,
        /* isContiguous */ true,
        /* restStart */ 0,
        /* lineStarts */ new Vec<u32>(),
      ),
    );
    model.collectComments(lastImport.span().end);
    model.collectStatements();
    return model;
  }

  /** The start of the text, after a byte order mark. */
  textStart(this: Pinned<Model>): u32 {
    "use inline";
    if (hasBom(this.file)) return 3;
    return 0;
  }

  /** Collects the comments up to the first token after `end`, where the last import ends. */
  collectComments(this: Pinned<Model>, end: u32): void {
    let restStart: u32 = skipWhitespace(this.text, end) >>> 0;
    const iterator = pinned(comments(this.file));
    for (let token = iterator.next(); token !== null; token = iterator.next()) {
      const span = token.span();
      if (span.start > restStart) break;
      if (span.start === restStart) restStart = skipWhitespace(this.text, span.end) >>> 0;
      const kind = token.raw.kind;
      if (kind === TokenKind.Shebang) {
        this.interpreter = [span, Attached.default()];
      } else {
        this.comments.push(
          new Comment(
            span,
            (kind as TokenKind) === TokenKind.Block,
            /* hasLoc */ true,
            /* startLine */ 0,
            /* endLine */ 0,
            /* startColumn */ 0,
          ),
        );
      }
    }
    this.restStart = restStart;
    if (this.comments.length === 0) return;
    this.lineStarts.push(0);
    const region = cut(this.text, 0, Math.min(restStart, this.text.length));
    let at: usize = 0;
    for (;;) {
      const found = indexOfAny(cut(region, at), letters("\n\r\xe2"));
      if (found === null) break;
      at += found;
      const x = cut(region, at);
      let x2: usize;
      if (x.length >= 2 && x[0] === 13 && x[1] === 10) {
        x2 = 2;
      } else if (x.length >= 1 && (x[0] === 10 || x[0] === 13)) {
        x2 = 1;
      } else if (x.length >= 3 && x[0] === 226 && x[1] === 128 && (x[2] === 168 || x[2] === 169)) {
        x2 = 3;
      } else {
        at++;
        continue;
      }
      at += x2;
      this.lineStarts.push(at >>> 0);
    }
    const end2 = this.comments.length;
    for (let index = 0; index < end2; index++) {
      const span = this.comments.room[index].span;
      const lines = this.linesOf(span);
      const lineStart = Math.max(this.lineStarts.room[usizeOfInt(lines.start) - 1], this.textStart());
      const startColumn = wtf8LenUtf16(cut(this.text, lineStart, span.start));
      this.comments.room[index] = this.comments.room[index].withStartLine(lines.start);
      this.comments.room[index] = this.comments.room[index].withEndLine(lines.end);
      this.comments.room[index] = this.comments.room[index].withStartColumn(startColumn);
    }
  }

  /** The 1-based line that `offset` is on. Returns 0 if there are no comments, but then the result is never used. */
  lineOf(this: Pinned<Model>, offset: u32): i32 {
    "use inline";
    return partitionPoint(this.lineStarts.room, 0, this.lineStarts.length, start => start <= offset) | 0;
  }

  linesOf(this: Pinned<Model>, span: Span): Lines {
    return new Lines(this.lineOf(span.start), this.lineOf(span.end));
  }

  list(this: Pinned<Model>, list: List): Lasting<u32[]> {
    "use inline";
    const to = (list.start + list.len) >>> 0;
    return list.start <= to && to <= this.lists.length ? subarray(this.lists.room, list.start, to) : [];
  }

  newList(this: Pinned<Model>, comments: [u32, u32]): List {
    const start = this.lists.length;
    const [from, end] = comments;
    for (let item = from; item < end; item++) this.lists.push(item);
    return new List(start, (this.lists.length - start) >>> 0);
  }

  newListU32(this: Pinned<Model>, comments: [u32]): List {
    "use inline";
    const start = this.lists.length;
    this.lists.add([comments[0]]);
    return new List(start, (this.lists.length - start) >>> 0);
  }

  /** `[...a, ...b]` */
  concat(this: Pinned<Model>, a: List, b: List): List {
    if (a.isEmpty() || b.isEmpty()) {
      if (a.isEmpty()) return b;
      return a;
    }
    const start = this.lists.length;
    this.lists.addFromWithin(a.start, (a.start + a.len) >>> 0);
    this.lists.addFromWithin(b.start, (b.start + b.len) >>> 0);
    return new List(start, (a.len + b.len) >>> 0);
  }

  /** Without the delimiters. */
  commentValue(this: Pinned<Model>, comment: u32): Bytes {
    const comment2 = this.comments.room[comment];
    return slice(this.file, comment2.span.shrink(2, comment2.isBlock ? 2 : 0));
  }

  /** `declaration.specifiers` */
  specifiersOf(this: Pinned<Model>, declaration: Pinned<Declaration>): Lasting<u32[]> {
    "use inline";
    const [start, len] = declaration.specifiers;
    const to = (start + len) >>> 0;
    return start <= to && to <= this.orders.length ? subarray(this.orders.room, start, to) : [];
  }

  newSpecifiers(this: Pinned<Model>, specifiers: Pinned<Vec<u32>>): [u32, u32] {
    "use inline";
    const start = this.orders.length;
    this.orders.add(specifiers.all());
    return [start, (this.orders.length - start) >>> 0];
  }

  /** `declaration.source.value` */
  sourceOf(this: Pinned<Model>, declaration: Pinned<Declaration>): Bytes {
    return declaration.import_.spec().bytes();
  }

  /** The module specifier, with its quotes. */
  sourceSpan(this: Pinned<Model>, declaration: Pinned<Declaration>): Span {
    return declaration.source;
  }

  /** The span of the module specifier of `import`, the statement at `span`. */
  findSource(this: Pinned<Model>, import_: Import, span: Span): Span {
    // It's nearly always the last thing before the `;`, with no escapes.
    const text = slice(this.file, span);
    const text2 = trimAsciiEnd(stripSuffix(text, ";") ?? text);
    if (text2.length > 0 && (text2[text2.length - 1] === 34 || text2[text2.length - 1] === 39)) {
      const quote = text2[text2.length - 1];
      const before = cut(text2, 0, text2.length - 1);
      const y = import_.spec().bytes().length;
      if (before.length >= y) {
        const at = before.length - y;
        const bytes: [Bytes, Bytes] | null = [cut(before, 0, at), cut(before, at)];
        if (bytes !== null) {
          const all = import_.spec().bytes();
          if (isSame(bytes[1], all)) {
            const all2 = bytes[0];
            if (all2.length > 0 && all2[all2.length - 1] === quote)
              return Span.new((((span.start + (bytes[0].length >>> 0)) >>> 0) - 1) >>> 0, (span.start + (text2.length >>> 0)) >>> 0);
          }
        }
      }
    }
    return import_.specSpan() ?? Span.default();
  }

  commentsOf(this: Pinned<Model>, node: Node, which: Which): List {
    switch (node.kind) {
      case NodeKind.Interpreter: {
        const interpreter = this.interpreter;
        return interpreter !== null ? interpreter[1].get(which) : List.default();
      }
      case NodeKind.Directive: {
        const index = node.value;
        return this.directives.room[index].comments.get(which);
      }
      case NodeKind.Import: {
        const index = node.value;
        return this.declarations.room[index].comments.get(which);
      }
      case NodeKind.Specifier: {
        const index = node.value;
        return this.specifiers.room[index].comments.get(which);
      }
      case NodeKind.Empty:
        return this.empty.get(which);
      case NodeKind.NewLine:
      case NodeKind.NewLineLiteral:
        return List.default();
      default: {
        const result = this.deep.all().find(item => equalsNode(item[0], node) && item[1] === which) ?? null;
        return result !== null ? result[2] : List.default();
      }
    }
  }

  /** Appends `list` to `node`'s comments. */
  attach(this: Pinned<Model>, node: Node, which: Which, list: List): void {
    if (list.isEmpty()) return;
    const all = this.concat(this.commentsOf(node, which), list);
    let attached: Aim<Attached> | null;
    switch (node.kind) {
      case NodeKind.Interpreter:
        attached =
          this.interpreter !== null
            ? new ToPlace<Attached>(
                () => this.interpreter![1],
                attached2 => {
                  this.interpreter = [this.interpreter![0], attached2];
                },
              )
            : null;
        break;
      case NodeKind.Directive: {
        const index = node.value;
        attached =
          index < this.directives.length
            ? new ToPlace<Attached>(
                () => this.directives.room[index].comments,
                attached2 => {
                  this.directives.room[index] = this.directives.room[index].withComments(attached2);
                },
              )
            : null;
        break;
      }
      case NodeKind.Import: {
        const index = node.value;
        const attached2: Aim<Attached> | null =
          index < this.declarations.length ? new ToCommentsOfDeclaration(this.declarations.room[index]) : null;
        attached = attached2;
        break;
      }
      case NodeKind.Specifier: {
        const index = node.value;
        const attached2: Aim<Attached> | null =
          index < this.specifiers.length ? new ToCommentsOfSpecifier(this.specifiers.room[index]) : null;
        attached = attached2;
        break;
      }
      case NodeKind.Empty:
        attached = new ToEmptyOfModel(this);
        break;
      default:
        attached = null;
    }
    if (attached !== null) {
      const attached2 = attached;
      let list: Aim<List>;
      switch (which) {
        case Which.Leading:
          list = new ToPlace<List>(
            () => aimed<Attached>(attached2).leading,
            list2 => {
              aim<Attached>(attached2, aimed<Attached>(attached2).withLeading(list2));
            },
          );
          break;
        case Which.Inner:
          list = new ToPlace<List>(
            () => aimed<Attached>(attached2).inner,
            list2 => {
              aim<Attached>(attached2, aimed<Attached>(attached2).withInner(list2));
            },
          );
          break;
        default:
          list = new ToPlace<List>(
            () => aimed<Attached>(attached2).trailing,
            list2 => {
              aim<Attached>(attached2, aimed<Attached>(attached2).withTrailing(list2));
            },
          );
          break;
      }
      aim<List>(list, all);
      return;
    }
    const nodes = this.deep.all();
    let entry: One<[Node, Which, List]> | null = null;
    for (let i = 0; i < nodes.length; i++) {
      if (equalsNode(nodes[i][0], node) && nodes[i][1] === which) {
        entry = oneOf<[Node, Which, List]>(nodes, i);
        break;
      }
    }
    if (entry !== null) {
      entry[0] = [entry[0][0], entry[0][1], all];
      return;
    }
    this.deep.push([node, which, all]);
  }

  group(this: Pinned<Model>, first: u32, after: u32): Group | null {
    "use inline";
    return first < after
      ? new Group(
          skipWhitespaceBack(this.text, this.comments.room[first].span.start) >>> 0,
          skipWhitespace(this.text, this.comments.room[after - 1].span.end) >>> 0,
          first,
          after,
        )
      : null;
  }

  /** The next group of comments that starts before `end`. A group is comments with only whitespace between them. */
  nextGroupBefore(this: Pinned<Model>, cursor: Ref<u32>, end: u32): Group | null {
    const first = cursor.value;
    if (!(first < this.comments.length && this.comments.room[first].span.start < end)) return null;
    let groupEnd: u32 = this.comments.room[first].span.end;
    cursor.value = (cursor.value + 1) >>> 0;
    for (;;) {
      const at = cursor.value;
      if (at >= this.comments.length) break;
      const next = this.comments.room[at];
      if (next.span.start >= end) break;
      if (skipWhitespace(this.text, groupEnd) >>> 0 !== next.span.start) break;
      groupEnd = next.span.end;
      cursor.value = (cursor.value + 1) >>> 0;
    }
    return this.group(first, cursor.value);
  }

  collectStatements(this: Pinned<Model>): void {
    let cursor: u32 = 0;
    // The node that the following comments trail.
    let previous: Node | null = this.interpreter !== null ? { kind: NodeKind.Interpreter } : null;
    const interpreter = this.interpreter;
    let previousEnd: u32 = interpreter !== null ? interpreter[0].end : this.textStart();
    let isInPrologue: boolean = true;
    let hasSeenOther: boolean = false;
    for (const statement of body(this.file).each(Stmt)) {
      const span = statement.span();
      const ref = new Ref<u32>(cursor);
      const group = this.nextGroupBefore(ref, span.start);
      cursor = ref.value;
      const start = group !== null ? group.end : skipWhitespace(this.text, previousEnd) >>> 0;
      const list = group !== null ? this.newList([group.first, group.after]) : null;
      const between = list ?? List.default();
      const previous2 = previous;
      previous = null;
      if (previous2 !== null) this.attach(previous2, Which.Trailing, between);
      isInPrologue = isInPrologue && statement.directive() !== null;
      if (!isInPrologue && this.firstStatement === null) this.firstStatement = [start, between];
      if (start >= this.restStart) return;
      previousEnd = span.end;
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.Expr && isInPrologue) {
        const expression = kind.value;
        const index = this.directives.length;
        this.directives.push(new Directive(span, expression.span(), Attached.default()));
        this.attach({ kind: NodeKind.Directive, value: index }, Which.Leading, between);
        for (;;) {
          const ref = new Ref<u32>(cursor);
          const group = this.nextGroupBefore(ref, span.end);
          cursor = ref.value;
          if (group === null) break;
          this.attach({ kind: NodeKind.DirectiveLiteral, value: index }, Which.Trailing, this.newList([group.first, group.after]));
        }
        previous = { kind: NodeKind.Directive, value: index } as Node | null;
      } else if (kind.kind === StmtKindTag.Import) {
        const import_ = kind.value;
        this.isContiguous &&= !hasSeenOther;
        const ref = new Ref<u32>(cursor);
        const index = this.addDeclaration(statement, import_, ref);
        cursor = ref.value;
        this.attach({ kind: NodeKind.Import, value: index }, Which.Leading, between);
        previous = { kind: NodeKind.Import, value: index } as Node | null;
      } else {
        hasSeenOther = true;
        for (;;) {
          if (!(cursor < this.comments.length && this.comments.room[cursor].span.start < span.end)) break;
          cursor = (cursor + 1) >>> 0;
        }
      }
    }
    // At the end of the file.
    if (previous !== null) this.attach(previous, Which.Trailing, this.newList([cursor, this.comments.length]));
  }

  addSpecifier(this: Pinned<Model>, kind: SpecifierKind, isType: boolean, imported: Ident, local: Ident, span: Span): void {
    "use inline";
    this.orders.push(this.specifiers.length);
    this.specifiers.push(new Specifier(kind, isType, imported, local, span, /* comments */ Attached.default()));
  }

  addDeclaration(this: Pinned<Model>, statement: Stmt, import_: Import, cursor: Ref<u32>): u32 {
    const span = statement.span();
    const index = this.declarations.length;
    const first = this.orders.length;
    const default_ = import_.default();
    if (default_ !== null) this.addSpecifier(SpecifierKind.Default, false, default_, default_, default_.span());
    const namespace = import_.namespace();
    const span2 = import_.namespaceSpan();
    if (namespace !== null && span2 !== null) this.addSpecifier(SpecifierKind.Namespace, false, namespace, namespace, span2);
    for (const named of import_.named().each(ImportSpec)) {
      this.addSpecifier(SpecifierKind.Named, named.isTypeOnly(), named.imported(), named.local(), named.span());
    }
    const lines = this.linesOf(span);
    const isType = import_.isTypeOnly();
    const x = (this.orders.length - first) >>> 0;
    const source = this.findSource(import_, span);
    const attributes = import_.attributes();
    this.declarations.push(
      new Declaration(
        import_,
        span,
        lines,
        isType,
        /* specifiers */ [first, x],
        source,
        attributes !== null && !attributes.entries().isEmpty(Prop),
        /* comments */ Attached.default(),
      ),
    );
    for (;;) {
      const group = this.nextGroupBefore(cursor, span.end);
      if (group === null) break;
      this.attachInDeclaration(index, group);
    }
    return index;
  }

  /** Attaches `group` to the node at `span` if it's right after or right before it. */
  attachIfAdjacent(this: Pinned<Model>, node: Node, span: Span, group: Group, list: List): boolean {
    if (span.end === group.start) this.attach(node, Which.Trailing, list);
    if (span.start === group.end) this.attach(node, Which.Leading, list);
    return span.end === group.start || span.start === group.end;
  }

  /** Babel's `processComment` and `finalizeComment` for comments inside an import. */
  attachInDeclaration(this: Pinned<Model>, index: u32, group: Group): void {
    this.hasCommentsInImports = true;
    const declaration = pinned(this.declarations.room[index].copy());
    const list = this.newList([group.first, group.after]);
    let isAttached: boolean = false;
    // Specifiers start out in source order.
    const from = declaration.specifiers[0];
    const first = this.orders.length - from > 0 ? this.orders.room[from] : 0;
    const count = declaration.specifiers[1];
    const end = (first + count) >>> 0;
    for (let at = first; at < end; at++) {
      const specifier = pinned(this.specifiers.room[at].copy());
      const span = specifier.span;
      if (!(span.start < group.start && group.end < span.end)) {
        const more = this.attachIfAdjacent({ kind: NodeKind.Specifier, value: at }, specifier.span, group, list);
        isAttached ||= more;
        continue;
      }
      const x = specifier.kind === SpecifierKind.Named;
      isAttached = x
        ? either(
            this.attachIfAdjacent({ kind: NodeKind.Imported, value: at }, specifier.imported.span(), group, list),
            specifier.isRenamed() && this.attachIfAdjacent({ kind: NodeKind.Local, value: at }, specifier.local.span(), group, list),
          )
        : this.attachIfAdjacent({ kind: NodeKind.Local, value: at }, specifier.local.span(), group, list);
      if (!isAttached) this.attach({ kind: NodeKind.Specifier, value: at }, Which.Inner, list);
      return;
    }
    const source = this.sourceSpan(declaration);
    const more = this.attachIfAdjacent({ kind: NodeKind.Source, value: source.start }, source, group, list);
    isAttached ||= more;
    const attributes = declaration.import_.attributes();
    const list2 = attributes !== null ? attributes.entries() : null;
    const all: Lasting<LintAstList<Prop>[]> = list2 !== null ? [list2] : [];
    for (const part of all) {
      for (const attribute of part.each(Prop)) {
        const span = attribute.span();
        if (!(span.start < group.start && group.end < span.end)) {
          const more = this.attachIfAdjacent({ kind: NodeKind.Attribute, value: span.start }, span, group, list);
          isAttached ||= more;
          continue;
        }
        const key = attributeKeySpan(this.file, attribute);
        const expr = attribute.value();
        const value = expr !== null ? expr.span() : null;
        isAttached = either(
          key !== null && this.attachIfAdjacent({ kind: NodeKind.AttributeKey, value: span.start }, key, group, list),
          value !== null && this.attachIfAdjacent({ kind: NodeKind.AttributeValue, value: span.start }, value, group, list),
        );
        if (!isAttached) this.attach({ kind: NodeKind.Attribute, value: span.start }, Which.Inner, list);
        return;
      }
    }
    if (isAttached) return;
    // `adjustInnerComments`
    const at = wrappingSub(group.start, 1);
    const isAfterComma = at < this.text.length && this.text[at] === ch(",");
    if (count > 0) {
      const last = (((first + count) >>> 0) - 1) >>> 0;
      if (isAfterComma && this.specifiers.room[last].span.start <= group.start) {
        this.attach({ kind: NodeKind.Specifier, value: last }, Which.Trailing, list);
        return;
      }
    }
    this.attach({ kind: NodeKind.Import, value: index }, Which.Inner, list);
  }

  /** `node.start` and `node.end` */
  span(this: Pinned<Model>, node: Node): Span | null {
    let span2: Span;
    switch (node.kind) {
      case NodeKind.Interpreter: {
        const interpreter = this.interpreter;
        if (interpreter === null) return null;
        span2 = interpreter[0];
        break;
      }
      case NodeKind.Directive: {
        const index = node.value;
        span2 = this.directives.room[index].span;
        break;
      }
      case NodeKind.DirectiveLiteral: {
        const index = node.value;
        span2 = this.directives.room[index].literal;
        break;
      }
      case NodeKind.Import: {
        const index = node.value;
        const span3 = this.declarations.room[index].span;
        if (span3 === null) return null;
        span2 = span3;
        break;
      }
      case NodeKind.Specifier: {
        const index = node.value;
        span2 = this.specifiers.room[index].span;
        break;
      }
      case NodeKind.Imported: {
        const index = node.value;
        span2 = this.specifiers.room[index].imported.span();
        break;
      }
      case NodeKind.Local: {
        const index = node.value;
        span2 = this.specifiers.room[index].local.span();
        break;
      }
      case NodeKind.Source: {
        const start = node.value;
        const len = tokenLen(start <= this.text.length ? cut(this.text, start) : NOTHING);
        span2 = Span.new(start, (start + (len >>> 0)) >>> 0);
        break;
      }
      case NodeKind.Attribute: {
        const start = node.value;
        const attributeAt = this.attributeAt(start);
        if (attributeAt === null) return null;
        span2 = attributeAt.span();
        break;
      }
      case NodeKind.AttributeKey: {
        const start = node.value;
        const attribute = this.attributeAt(start);
        if (attribute === null) return null;
        const keySpan = attributeKeySpan(this.file, attribute);
        if (keySpan === null) return null;
        span2 = keySpan;
        break;
      }
      case NodeKind.AttributeValue: {
        const start = node.value;
        const attributeAt = this.attributeAt(start);
        if (attributeAt === null) return null;
        const expr = attributeAt.value();
        if (expr === null) return null;
        span2 = expr.span();
        break;
      }
      case NodeKind.Empty:
      case NodeKind.NewLine:
      case NodeKind.NewLineLiteral:
        return null;
    }
    return span2;
  }

  /** `node.loc` */
  lines(this: Pinned<Model>, node: Node): Lines | null {
    if (node.kind === NodeKind.Import) {
      const index = node.value;
      return this.declarations.room[index].lines;
    }
    if (node.kind === NodeKind.Empty) return Lines.default();
    const span = this.span(node);
    return span !== null ? this.linesOf(span) : null;
  }

  attributeAt(this: Pinned<Model>, start: u32): Prop | null {
    const declaration =
      this.declarations.all().find(item => {
        const span = item.span;
        return span !== null && span.containsOffset(start);
      }) ?? null;
    if (declaration === null) return null;
    const attributes = declaration.import_.attributes();
    if (attributes === null) return null;
    return attributes.entries().find(Prop, entry => entry.span().start === start);
  }
}

function skipWhitespace(text: Bytes, at: usize): usize {
  for (;;) {
    const bytes = at <= text.length ? cut(text, at) : NOTHING;
    if (
      bytes.length >= 1 &&
      (bytes[0] === ch(" ") || bytes[0] === 9 || bytes[0] === 10 || bytes[0] === 13 || bytes[0] === 11 || bytes[0] === 12)
    ) {
      at++;
    } else if (bytes.length >= 2 && bytes[0] === 194 && bytes[1] === 160) {
      at += 2;
    } else if (
      (bytes.length >= 3 && bytes[0] === 226 && bytes[1] === 128 && (bytes[2] === 168 || bytes[2] === 169)) ||
      (bytes.length >= 3 && bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191)
    ) {
      at += 3;
    } else {
      return at;
    }
  }
}

function skipWhitespaceBack(text: Bytes, at: usize): usize {
  for (;;) {
    const bytes = at <= text.length ? cut(text, 0, at) : NOTHING;
    if (
      bytes.length >= 1 &&
      (bytes[bytes.length - 1] === ch(" ") ||
        bytes[bytes.length - 1] === 9 ||
        bytes[bytes.length - 1] === 10 ||
        bytes[bytes.length - 1] === 13 ||
        bytes[bytes.length - 1] === 11 ||
        bytes[bytes.length - 1] === 12)
    ) {
      at--;
    } else if (bytes.length >= 2 && bytes[bytes.length - 2] === 194 && bytes[bytes.length - 1] === 160) {
      at -= 2;
    } else if (
      (bytes.length >= 3 &&
        bytes[bytes.length - 3] === 226 &&
        bytes[bytes.length - 2] === 128 &&
        (bytes[bytes.length - 1] === 168 || bytes[bytes.length - 1] === 169)) ||
      (bytes.length >= 3 && bytes[bytes.length - 3] === 239 && bytes[bytes.length - 2] === 187 && bytes[bytes.length - 1] === 191)
    ) {
      at -= 3;
    } else {
      return at;
    }
  }
}

/** Babel's `CommentWhitespace`: the comments between two tokens. */
class Group implements Value {
  constructor(
    /** The end of the previous token. */
    readonly start: u32,
    /** The start of the next token. */
    readonly end: u32,
    /** A range of `Model.comments`. */
    readonly first: u32,
    readonly after: u32,
  ) {}
}

export function attributeKeySpan(file: File, attribute: Prop): Span | null {
  const key = attribute.key();
  if (key === null) return null;
  const kind = key.kind;
  return kind.kind === KeyKindTag.String || kind.kind === KeyKindTag.Ident ? key.span(file) : null;
}
