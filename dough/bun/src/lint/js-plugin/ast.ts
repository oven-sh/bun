"use on demand";
"use among threads";
import { Buf, orderOfTextAndBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, startsWith } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { u32OfFloat } from "../../../rust/formatting.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Vec, madeTimes, pinned, reversePart, searchBy, vecOf } from "../../../rust/vec.ts";
import { addressOfBytes, bitsOf } from "dough";
import type { Utf16OffsetTable } from "../../bun-core/string/immutable/utf16-offsets.ts";
import { utf8DecodedLenUtf16, wtf8HasSurrogate } from "../../bun-core/string/immutable/wtf8-text.ts";
import { charAndSize } from "../../bun-core/string/index.ts";
import { Tree as CodePathEstreeTree } from "../code-path/estree.ts";
import { Dialect, dialectOf } from "../estree/index.ts";
import { NodeType, nodeTypeEmitFields } from "../estree/schema.ts";
import { type LintValue, type Nodes, ObjectKind, ValueKind } from "../estree/value.ts";
import { VNode } from "../estree/vnode.ts";
import { wireWords } from "./wire.ts";
import type { File } from "../runner.ts";
import { EsNode, type Selector } from "../selector/index.ts";
import type { Span } from "../span.ts";
import { LocalKey } from "../../model/std/thread/local.ts";

class Tree implements Value {
  constructor(
    readonly numbers: Inline<Pinned<Vec<number>>>,
    readonly starts: Inline<Pinned<Vec<u32>>>,
    readonly ends: Inline<Pinned<Vec<u32>>>,
    readonly parents: Inline<Pinned<Vec<u32>>>,
    readonly fields: Inline<Pinned<Vec<u32>>>,
    readonly lists: Inline<Pinned<Vec<u32>>>,
    /** Pairs: a string's start and end, in the file's text or in `extra`. */
    readonly strings: Inline<Pinned<Vec<u32>>>,
    /**
     * The nodes that are in two fields of their parent, which ESLint visits twice. It isn't part of the message:
     * `calls.rs` reads it.
     */
    readonly twice: Inline<Pinned<Vec<u32>>>,
    readonly types: Inline<Pinned<Buf>>,
    /** UTF-8. */
    readonly extra: Inline<Pinned<Buf>>,
  ) {}

  moved(): Tree {
    return new Tree(
      this.numbers.moved(),
      this.starts.moved(),
      this.ends.moved(),
      this.parents.moved(),
      this.fields.moved(),
      this.lists.moved(),
      this.strings.moved(),
      this.twice.moved(),
      this.types.moved(),
      this.extra.moved(),
    );
  }

  static default(): Tree {
    "use inline";
    return new Tree(
      new Vec<number>(),
      /* starts */ new Vec<u32>(),
      /* ends */ new Vec<u32>(),
      /* parents */ new Vec<u32>(),
      /* fields */ new Vec<u32>(),
      /* lists */ new Vec<u32>(),
      /* strings */ new Vec<u32>(),
      /* twice */ new Vec<u32>(),
      /* types */ new Buf(),
      /* extra */ new Buf(),
    );
  }
}

let AST_SPARE_HERE: PerThread<Pinned<LocalKey<[Pinned<Vec<VNode>>, Pinned<Tree>]>> | null> = null;
function SPARE(): Pinned<LocalKey<[Pinned<Vec<VNode>>, Pinned<Tree>]>> {
  return (AST_SPARE_HERE ??= pinned(new LocalKey<[Pinned<Vec<VNode>>, Pinned<Tree>]>(atFirst())));
}

/** The meaning of the number in a word. */
const enum Tag {
  /** One of the constants below. */
  Constant,
  Node,
  /** The offset in `lists` of a list of nodes: its length, then the nodes. 0 is a hole. */
  List,
  /** The index of a pair in `strings`. */
  String,
  /** The index of one of `STRINGS`. */
  Known,
  /** The integer itself. */
  Integer,
  /** An index into `numbers`. */
  Number,
  /** The offset in `lists` of a string's length and UTF-16 code units. */
  Units,
  /** The offset in `lists` of two words: a `RegExp`'s pattern and flags. */
  RegExp,
  /** The same for `{ pattern, flags }`. */
  RegExpParts,
  /** The same for `{ cooked, raw }`. */
  Template,
  /** The offset in `lists` of one word: a `bigint`'s digits. */
  BigInt,
}

function word(tag: Tag, number: usize): u32 {
  "use inline";
  return ((number << 4) | tag) >>> 0;
}

const UNDEFINED: u32 = 0;
const NULL: u32 = 16;
const FALSE: u32 = 32;
const TRUE: u32 = 48;

/** The node's text. */
const TEXT: u32 = 64;

/** The node's text without its first and last characters. */
const INNER_TEXT: u32 = 80;

/** Frequent strings that aren't at the start of their node. Sorted. */
export const STRINGS: Lasting<string[]> = [
  "!",
  "!=",
  "!==",
  "%",
  "%=",
  "&",
  "&&",
  "&&=",
  "&=",
  "*",
  "**",
  "**=",
  "*=",
  "+",
  "++",
  "+=",
  "-",
  "--",
  "-=",
  "/",
  "/=",
  "<",
  "<<",
  "<<=",
  "<=",
  "=",
  "==",
  "===",
  ">",
  ">=",
  ">>",
  ">>=",
  ">>>",
  ">>>=",
  "??",
  "??=",
  "^",
  "^=",
  "await using",
  "const",
  "constructor",
  "delete",
  "get",
  "in",
  "init",
  "instanceof",
  "keyof",
  "let",
  "method",
  "module",
  "namespace",
  "private",
  "protected",
  "public",
  "readonly",
  "script",
  "set",
  "type",
  "typeof",
  "unique",
  "using",
  "value",
  "var",
  "void",
  "|",
  "|=",
  "||",
  "||=",
  "~",
];

function atFirst(): [Pinned<Vec<VNode>>, Pinned<Tree>] {
  return [new Vec<VNode>(), Tree.default()];
}

/** A file's numbered nodes. Later requests about the same tree read them. */
export class Numbered implements Value {
  constructor(
    readonly nodes: Inline<Pinned<Vec<VNode>>>,
    /** Each node's `NodeType`. */
    readonly types: Inline<Pinned<Buf>>,
    readonly parents: Inline<Pinned<Vec<u32>>>,
    /** See `Tree.twice`. */
    readonly twice: Inline<Pinned<Vec<u32>>>,
  ) {}

  drop(this: Pinned<Numbered>): void {
    const localkey = SPARE();
    const [nodes, tree] = localkey.value;
    giveBack_VNode(emptied(pinned(this.nodes.taken())), nodes);
    giveBack_U8(pinned(this.types.taken()), tree.types);
    giveBack(pinned(this.parents.taken()), tree.parents);
  }

  [Symbol.dispose](this: Pinned<Numbered>): void {
    "use inline";
    this.drop();
  }

  view(this: Pinned<Numbered>): CodePathEstreeTree {
    "use inline";
    return new CodePathEstreeTree(this.nodes.all(), this.types.bytes(), this.parents.all(), this.twice.all());
  }
}

const HEADER: usize = 8;

/** Set in the start of a `strings` pair if the string is in `extra`. */
const IN_EXTRA: u32 = (1 << 31) >>> 0;

function giveBack(list: Pinned<Vec<u32>>, spare: Pinned<Vec<u32>>): void {
  "use inline";
  if (list.capacity() * 4 <= 0x400000) {
    list.length = 0;
    spare.become(list);
  }
}

function giveBack_U8(list: Pinned<Buf>, spare: Pinned<Buf>): void {
  "use inline";
  if (list.room.length * 1 <= 0x400000) {
    list.length = 0;
    spare.become(list);
  }
}

function giveBack_VNode(list: Pinned<Vec<VNode>>, spare: Pinned<Vec<VNode>>): void {
  "use inline";
  if (list.capacity() * 32 <= 0x400000) {
    list.length = 0;
    spare.become(list);
  }
}

/** The same memory, for the nodes of another file. */
function emptied(nodes: Pinned<Vec<VNode>>): Vec<VNode> {
  nodes.length = 0;
  const all = nodes.all();
  const vec = pinned(new Vec<VNode>());
  vec.reserve(all.length);
  for (const item of all) unreachable();
  return vec.moved();
}

/** The slot that a node's number gets written to. */
const enum SlotKind {
  /** Nowhere: it's the `Program`. */
  None,
  /** An index into `Tree.fields`. */
  Field,
  /** Two such indices: the node is in two fields of its parent. */
  Fields,
  /** An index into `Tree.lists`. */
  List,
}
type Slot =
  | { readonly kind: SlotKind.None }
  | { readonly kind: SlotKind.Field; readonly value: u32 }
  | { readonly kind: SlotKind.Fields; readonly first: u32; readonly second: u32 }
  | { readonly kind: SlotKind.List; readonly value: u32 };

/** A node that hasn't been written yet. */
class Pending implements Value {
  constructor(
    readonly node: VNode,
    readonly parent: u32,
    readonly to: Slot,
  ) {}

  withTo(value: Slot): Pending {
    "use inline";
    return new Pending(this.node, this.parent, value);
  }
}

export class Writer implements Value {
  constructor(
    readonly text: Bytes,
    readonly dialect: Dialect,
    readonly shortensNodes: boolean,
    readonly offsets: Utf16OffsetTable,
    readonly selectors: Lasting<(Pinned<Selector> | null)[]>,
    /** The nodes that match each of `selectors`. */
    readonly matches: Inline<Pinned<Vec<Pinned<Vec<u32>>>>>,
    readonly nodes: Inline<Pinned<Vec<VNode>>>,
    readonly tree: Inline<Pinned<Tree>>,
    /** The length of `Tree.extra` in UTF-16 code units. */
    public extraUnits: u32,
    /** A stack: the last entry is written next. */
    readonly open: Inline<Pinned<Vec<Pending>>>,
  ) {}

  moved(): Writer {
    return new Writer(
      this.text,
      this.dialect,
      this.shortensNodes,
      this.offsets,
      this.selectors,
      this.matches.moved(),
      this.nodes.moved(),
      this.tree.moved(),
      this.extraUnits,
      this.open.moved(),
    );
  }

  view(this: Pinned<Writer>): CodePathEstreeTree {
    "use inline";
    return new CodePathEstreeTree(this.nodes.all(), this.tree.types.bytes(), this.tree.parents.all(), this.tree.twice.all());
  }

  /** The nodes that match each of the selectors. */
  getMatches(this: Pinned<Writer>): Lasting<Pinned<Vec<u32>>[]> {
    return this.matches.all();
  }

  intoNumbered(this: Pinned<Writer>): Numbered {
    const localkey = SPARE();
    const tree = localkey.value[1];
    giveBack(this.tree.starts.moved(), tree.starts);
    giveBack(this.tree.ends.moved(), tree.ends);
    giveBack(this.tree.fields.moved(), tree.fields);
    giveBack(this.tree.lists.moved(), tree.lists);
    giveBack(this.tree.strings.moved(), tree.strings);
    return new Numbered(this.nodes.moved(), this.tree.types.moved(), this.tree.parents.moved(), this.tree.twice.moved());
  }

  /** Writes `node` and queues its children. Returns its number. */
  writeNode(this: Pinned<Writer>, node: VNode, parent: u32): u32 {
    const id = this.tree.types.length >>> 0;
    const [nodeType, span]: [NodeType, Span] = node.typeAndSpan();
    this.nodes.push(node);
    if (this.selectors.length !== 0) {
      const esNode = EsNode.of(node, nodeType);
      const all = this.selectors;
      const all2 = this.matches.all();
      const count = Math.min(all.length, all2.length);
      for (let i = 0; i < count; i++) {
        const selector = all[i];
        const matches = all2[i];
        if (selector !== null && selector.matches(esNode)) matches.push(id);
      }
    }
    this.tree.types.push(nodeType);
    this.tree.starts.push(this.offsets.toUtf16(span.start));
    this.tree.ends.push(this.offsets.toUtf16(span.end));
    this.tree.parents.push(parent);
    const openBefore = this.open.length;
    const withoutTypescript = this.dialect === Dialect.Espree || (this.shortensNodes && isShort(nodeType));
    nodeTypeEmitFields(nodeType, node, withoutTypescript, pinned(new Fields(/* writer */ this, id, span, openBefore)));
    // The first child has to be popped first.
    reversePart(this.open.room, openBefore, this.open.length);
    return id;
  }

  run(this: Pinned<Writer>, program: VNode): void {
    this.open.push(new Pending(program, 0, { kind: SlotKind.None }));
    while (this.open.length > 0) {
      const pending = this.open.pop();
      const { node, parent } = pending;
      const to = pending.to;
      const id = this.writeNode(node, parent);
      const inField = word(Tag.Node, id);
      const fields = this.tree.fields;
      switch (to.kind) {
        case SlotKind.None:
          break;
        case SlotKind.Field: {
          const at = to.value;
          fields.room[at] = inField;
          break;
        }
        case SlotKind.Fields: {
          const { first, second } = to;
          fields.room[first] = inField;
          fields.room[second] = inField;
          this.tree.twice.push(id);
          break;
        }
        case SlotKind.List: {
          const at = to.value;
          this.tree.lists.room[at] = id;
          break;
        }
      }
    }
  }

  /** The word for a `RegExp`, a `bigint` or an object in a field of the node at `span`. */
  other(this: Pinned<Writer>, value: LintValue, span: Span): u32 {
    switch (value.kind) {
      case ValueKind.Regex:
        return this.pair(Tag.RegExp, value.pattern, value.flags, span);
      case ValueKind.BigInt: {
        const digits = value.value;
        const digits2 = this.string(digits, span);
        this.tree.lists.push(digits2);
        return word(Tag.BigInt, this.tree.lists.length - 1);
      }
      case ValueKind.Object:
        if (value.value.kind === ObjectKind.Regex) return this.pair(Tag.RegExpParts, value.value.pattern, value.value.flags, span);
        if (value.value.kind === ObjectKind.Template) return this.pair(Tag.Template, value.value.cooked, value.value.raw, span);
        break;
    }
    return UNDEFINED;
  }

  number(this: Pinned<Writer>, value: number): u32 {
    const integer = u32OfFloat(value);
    if (integer < 0x10000000 && bitsOf(integer as number) === bitsOf(value)) return word(Tag.Integer, integer);
    this.tree.numbers.push(value);
    return word(Tag.Number, this.tree.numbers.length - 1);
  }

  pair(this: Pinned<Writer>, tag: Tag, first: Bytes | null, second: Bytes, span: Span): u32 {
    const secondWord = this.string(second, span);
    let firstWord: u32;
    if (first === null) {
      firstWord = NULL;
    } else if (first !== null && isSame(first, second)) {
      firstWord = secondWord;
    } else {
      if (first === null) unreachable();
      firstWord = this.string(first, span);
    }
    this.tree.lists.pushAll(firstWord, secondWord);
    return word(tag, this.tree.lists.length - 2);
  }

  /** The word for a string in a field of the node at `span`. */
  string(this: Pinned<Writer>, value: Bytes, span: Span): u32 {
    const whole = span.start <= span.end && span.end <= this.text.length ? cut(this.text, span.start, span.end) : NOTHING;
    if (isSame(value, whole)) return TEXT;
    if (whole.length >= 2) {
      const inner = cut(whole, 1, whole.length - 1);
      if (isSame(inner, value)) return INNER_TEXT;
    }
    if (value.length <= 11) {
      const at = searchBy(STRINGS, it => orderOfTextAndBytes(it, value));
      if (!(at instanceof ThrownUsize)) return word(Tag.Known, at);
    }
    const starts = startsWith(whole, value);
    let startInText: u32 | null;
    if (starts) {
      startInText = span.start;
    } else {
      const x = cut(this.text, this.text.length);
      const x2 = cut(value, value.length);
      const isInside = addressOfBytes(this.text) <= addressOfBytes(value) && addressOfBytes(x2) <= addressOfBytes(x);
      startInText = isInside ? (addressOfBytes(value) - addressOfBytes(this.text)) >>> 0 : null;
    }
    let start: u32;
    let end: u32;
    if (startInText !== null) {
      start = this.offsets.toUtf16(startInText);
      end = this.offsets.toUtf16((startInText + (value.length >>> 0)) >>> 0);
    } else {
      if (startInText === null && wtf8HasSurrogate(value)) return this.units(value);
      const start2 = this.extraUnits;
      this.tree.extra.add(value);
      const more = utf8DecodedLenUtf16(value);
      this.extraUnits = (this.extraUnits + more) >>> 0;
      start = (start2 | IN_EXTRA) >>> 0;
      end = this.extraUnits;
    }
    this.tree.strings.pushAll(start, end);
    return word(Tag.String, Math.trunc(this.tree.strings.length / 2) - 1);
  }

  /** The word for a string that isn't valid UTF-8 because it has an unpaired surrogate. */
  units(this: Pinned<Writer>, value: Bytes): u32 {
    const at = this.tree.lists.length;
    this.tree.lists.push(0);
    let i: usize = 0;
    while (i < value.length) {
      const x = cut(value, i);
      if (x.length >= 3 && x[0] === 237 && x[1] >= 160 && x[1] <= 191 && x[2] >= 128 && x[2] <= 191) {
        const second = x[1];
        const third = x[2];
        this.tree.lists.push(53248 | ((second & 63) << 6) | (third & 63));
        i += 3;
        continue;
      }
      const [c, size]: [i32, usize] = charAndSize(value, i);
      i += Math.max(size, 1);
      const c2 = c >= 0 ? c : 65533;
      if (c2 >= 0x10000) this.tree.lists.pushAll(55296 + ((c2 - 0x10000) >>> 10), 56320 + (c2 & 0x3ff));
      else this.tree.lists.push(c2);
    }
    this.tree.lists.room[at] = this.tree.lists.length - at - 1;
    return word(Tag.Units, at);
  }

  /** Appends the tree. For `alternates`, see `layouts.rs`. */
  append(this: Pinned<Writer>, alternates: Lasting<u32[]>, out: Pinned<Buf>): void {
    const tree = this.tree;
    const header: Lasting<u32[]> = [
      tree.types.length >>> 0,
      tree.fields.length,
      tree.lists.length,
      tree.strings.length,
      tree.numbers.length,
      tree.extra.length >>> 0,
      alternates.length,
      0,
    ];
    const x = HEADER + alternates.length;
    const all: Lasting<Pinned<Vec<u32>>[]> = [tree.starts, tree.ends, tree.parents, tree.fields, tree.lists, tree.strings];
    let sum: usize = 0;
    for (const item of all) sum += item.length;
    const words = x + sum;
    out.reserveExactly(4 * words + 8 * tree.numbers.length + tree.types.length + tree.extra.length);
    wireWords(out, header);
    for (const number of tree.numbers.all()) out.add64(bitsOf(number));
    const all2: Lasting<Lasting<u32[]>[]> = [
      tree.starts.all(),
      tree.ends.all(),
      tree.parents.all(),
      tree.fields.all(),
      tree.lists.all(),
      tree.strings.all(),
      alternates,
    ];
    for (const part of all2) wireWords(out, part);
    out.add(tree.types.bytes());
    out.add(tree.extra.bytes());
  }
}

/** Writes a node's fields. */
export class Fields implements Value {
  constructor(
    public writer: Pinned<Writer>,
    readonly id: u32,
    readonly span: Span,
    /** The length of `Writer.open` before this node. */
    readonly openBefore: usize,
  ) {}

  put(this: Pinned<Fields>, word: u32): void {
    this.writer.tree.fields.push(word);
  }

  undefined(this: Pinned<Fields>): void {
    this.put(UNDEFINED);
  }

  null(this: Pinned<Fields>): void {
    this.put(NULL);
  }

  bool(this: Pinned<Fields>, value: boolean): void {
    this.put(value ? TRUE : FALSE);
  }

  number(this: Pinned<Fields>, value: number): void {
    "use inline";
    const word = this.writer.number(value);
    this.put(word);
  }

  str(this: Pinned<Fields>, value: Bytes): void {
    "use inline";
    const word = this.writer.string(value, this.span);
    this.put(word);
  }

  node(this: Pinned<Fields>, node: VNode): void {
    "use noinline";
    const at = this.writer.tree.fields.length;
    this.put(UNDEFINED);
    // In espree, both names of `import { a }` are the same node.
    const from = this.openBefore;
    const last = this.writer.open.length - 1;
    if (this.writer.open.length - from > 0) {
      const x = this.writer.open.room[last].to;
      if (x.kind === SlotKind.Field) {
        const first = x.value;
        if (this.writer.open.room[last].node.equals(node)) {
          this.writer.open.room[last] = this.writer.open.room[last].withTo({ kind: SlotKind.Fields, first, second: at });
          return;
        }
      }
    }
    this.writer.open.push(new Pending(node, this.id, { kind: SlotKind.Field, value: at }));
  }

  nodes(this: Pinned<Fields>, nodes: Pinned<Nodes>): void {
    const lists = this.writer.tree.lists;
    const open = this.writer.open;
    const at = lists.length;
    lists.push(0);
    const iterator = pinned(nodes.copy());
    for (let node = iterator.next(); node !== undefined; node = iterator.next()) {
      if (node !== null) open.push(new Pending(node, this.id, { kind: SlotKind.List, value: lists.length }));
      lists.push(0);
    }
    lists.room[at] = lists.length - at - 1;
    this.put(word(Tag.List, at));
  }

  other(this: Pinned<Fields>, value: LintValue): void {
    "use inline";
    const word = this.writer.other(value, this.span);
    this.put(word);
  }
}

/**
 * True if the fields that only TypeScript can fill in aren't written for the types that `isShort` lists. In oxlint,
 * a node of a JavaScript file has them anyway: an `Identifier` has `decorators`, `optional` and `typeAnnotation`.
 * There they're always `[]`, `false` and `null`, which `layouts.rs` sends once per type.
 */
export function shortensNodes(file: File): boolean {
  return file.language.isOxlint && file.isJs;
}

/**
 * The types whose TypeScript-only fields are the same in every node of a JavaScript file, because anything that would
 * change one is a syntax error there, both in oxlint and in Bun. That doesn't hold for every type: JavaScript has
 * decorators on classes and their members and `import defer`, and both parsers accept `class C { m?() {} p?; }`. None
 * of these types has an espree-only field, which `emit_fields` would write for them.
 */
export function isShort(nodeType: NodeType): boolean {
  switch (nodeType) {
    case NodeType.Identifier:
    case NodeType.CallExpression:
    case NodeType.NewExpression:
    case NodeType.TaggedTemplateExpression:
    case NodeType.VariableDeclaration:
    case NodeType.VariableDeclarator:
    case NodeType.ArrowFunctionExpression:
    case NodeType.FunctionExpression:
    case NodeType.FunctionDeclaration:
    case NodeType.Property:
    case NodeType.ObjectPattern:
    case NodeType.ArrayPattern:
    case NodeType.AssignmentPattern:
    case NodeType.RestElement:
    case NodeType.JSXOpeningElement:
    case NodeType.ImportSpecifier:
    case NodeType.ExportSpecifier:
    case NodeType.ExportNamedDeclaration:
    case NodeType.ExportDefaultDeclaration:
    case NodeType.ExportAllDeclaration:
      return true;
    default:
      return false;
  }
}

/** Walks `file`'s tree, numbers the nodes, and records which ones match `selectors`. */
export function walk(file: File, offsets: Utf16OffsetTable, selectors: Lasting<(Pinned<Selector> | null)[]>): Writer {
  const localkey = SPARE();
  const old = localkey.value;
  localkey.value = [new Vec<VNode>(), Tree.default()];
  const [nodes, tree] = old;
  const each = pinned(new Vec<u32>());
  const writer = pinned(
    new Writer(
      file.hir.text,
      dialectOf(file),
      shortensNodes(file),
      offsets,
      selectors,
      /* matches */ vecOf<Pinned<Vec<u32>>>(madeTimes(selectors.length, (): Pinned<Vec<u32>> => each.clone())),
      emptied(nodes),
      tree.moved(),
      /* extraUnits */ 0,
      /* open */ new Vec<Pending>(),
    ),
  );
  const nodes2 = Math.trunc(file.hir.text.length / 8);
  writer.nodes.reserve(nodes2);
  writer.tree.types.reserve(nodes2);
  writer.tree.starts.reserve(nodes2);
  writer.tree.ends.reserve(nodes2);
  writer.tree.parents.reserve(nodes2);
  writer.tree.fields.reserve(nodes2 * 3);
  writer.run(VNode.program(file));
  return writer.moved();
}
