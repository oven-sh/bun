"use on demand";
"use among threads";
import { trimAscii } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiDigit, isText, lower, upper } from "../../../rust/bytes.ts";
import { failsWith } from "../../../rust/core.ts";
import { filled, isSameList, pinned } from "../../../rust/vec.ts";
import { ch, copyOver, letters, subarray, u64, wrapU64 } from "dough";
import { indexOf } from "../../bun-core/string/immutable.ts";
import { jsWhitespaceLen } from "../../bun-core/string/immutable/whitespace.ts";
import { arrayBitSetHas, arrayBitSetOf } from "../../collections/bit-set.ts";
import { Kind } from "./ast.ts";
import { type Parser, ParserKind, withoutFrontMatter } from "./index.ts";
import { ThrownHtmlParseParseError, parse } from "./parse.ts";
import { Tree } from "./utilities.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { FxHasher } from "../../model/rustc-hash.ts";

function copied154U64(x: Lasting<u64[]>): Lasting<u64[]> {
  "use inline";
  return pinned(new Room154U64(x.slice())).all;
}

function filled154U64(x: u64): Lasting<u64[]> {
  "use inline";
  return pinned(new Room154U64(new Array<u64>(154).fill(x))).all;
}

/** The facts about a text that are compared. */
export class Signature implements Value {
  constructor(
    /** A hash of the nodes that aren't text. */
    public structure: u64,
    /** The count of each letter, and of each byte of non-ASCII characters. */
    readonly letters: Lasting<u64[]>,
  ) {}

  equals(this: Pinned<Signature>, signature: Pinned<Signature>): boolean {
    return this.structure === signature.structure && isSameList(this.letters, signature.letters, (x, y) => x === y);
  }
}

export class Reader implements Value {
  constructor(
    readonly structure: Inline<Pinned<FxHasher>>,
    /** The count of each byte that matters. */
    readonly bytes: Lasting<u64[]>,
  ) {}

  static default(): Reader {
    "use inline";
    return new Reader(FxHasher.default(), filled(256, 0n));
  }

  add(this: Pinned<Reader>, byte: u8): void {
    this.bytes[byte] = wrapU64(this.bytes[byte] + 1n);
  }

  /** Un-counts `byte`, whether it has already been added or will be added later. */
  uncount(this: Pinned<Reader>, byte: u8): void {
    this.bytes[byte] = wrapU64(this.bytes[byte] - 1n);
  }

  /** Records something that isn't text. */
  mark(this: Pinned<Reader>, mark: u8): void {
    this.structure.writeU8(mark);
  }

  finish(this: Pinned<Reader>): Signature {
    "use inline";
    return new Signature(this.structure.finish(), this.letters());
  }

  count(this: Pinned<Reader>, text: Bytes): void {
    for (let at = 0; at < text.length; at++) {
      const byte = text[at];
      this.add(byte);
      if (arrayBitSetHas(SPECIAL, byte)) this.adjustForSpecialByte(text, at);
    }
  }

  /** Un-counts the bytes that shouldn't count because of the byte at `at`, which is one of `SPECIAL`. */
  adjustForSpecialByte(this: Pinned<Reader>, text: Bytes, at: usize): void {
    const bytes: [Bytes, Bytes] = at <= text.length ? [cut(text, 0, at), cut(text, at)] : [NOTHING, NOTHING];
    const [before, rest] = bytes;
    const previous = before.length > 0 ? before[before.length - 1] : 0;
    if (rest.length >= 1 && (rest[0] === ch("e") || rest[0] === ch("E"))) {
      const byte = rest[0];
      const exponent = cut(rest, 1);
      // A number's exponent, which is dropped if it's zero.
      if (
        ((before.length >= 1 && before[before.length - 1] >= ch("0") && before[before.length - 1] <= ch("9")) ||
          (before.length >= 2 &&
            before[before.length - 2] >= ch("0") &&
            before[before.length - 2] <= ch("9") &&
            before[before.length - 1] === ch("."))) &&
        isZero(exponent)
      ) {
        this.uncount(byte);
        return;
      }
      return;
    }
    if (rest.length >= 2 && rest[0] === ch("\\")) {
      // `\n` in a template with HTML in it is whitespace.
      this.uncount(rest[1]);
      return;
    }
    if (previous === ch("\\")) return;
    if (rest.length >= 2 && rest[0] === 196 && rest[1] === 176) {
      // Lowercased, U+0130 becomes an `i` and U+0307.
      const all = "\xc4\xb0";
      for (let i = 0; i < 2; i++) {
        const byte = all.charCodeAt(i);
        this.uncount(byte);
      }
      const all2 = "i\xcc\x87";
      for (let i = 0; i < 3; i++) {
        const byte = all2.charCodeAt(i);
        this.add(byte);
      }
      return;
    }
    const count = Math.min(rest.length, jsWhitespaceLen(rest));
    for (let i = 0; i < count; i++) {
      const byte = rest[i];
      this.uncount(byte);
    }
  }

  /** Like `count`, for an attribute value, where a quote can be written as an entity. */
  countValue(this: Pinned<Reader>, value: Bytes): void {
    this.count(value);
    const all: Lasting<Bytes[]> = [letters("&quot;"), letters("&apos;")];
    for (const entity of all) {
      let rest = value;
      for (;;) {
        const at = indexOf(rest, entity);
        if (at === null) break;
        for (const item of entity) this.uncount(item);
        rest = cut(rest, at + entity.length);
      }
    }
  }

  /** Returns the count of each letter, and of each byte of non-ASCII characters. */
  letters(this: Pinned<Reader>): Lasting<u64[]> {
    const letters2 = filled154U64(0n);
    const end = ch("z") + 1;
    const count = Math.min(154, Math.max(end - ch("a"), 0));
    for (let i = 0; i < count; i++) {
      const lower = ch("a") + i;
      const lowerUpper = upper(lower);
      letters2[i] = wrapU64(this.bytes[lower] + this.bytes[lowerUpper]);
    }
    copyOver(letters2, 26, subarray(this.bytes, 128, 256));
    return copied154U64(letters2);
  }

  /** Records text that has to stay where it is, byte for byte. */
  exact(this: Pinned<Reader>, text: Bytes): void {
    "use inline";
    this.structure.write(text);
    this.structure.writeU8(0);
  }

  withName(this: Pinned<Reader>, namespace: Bytes, name: Bytes): void {
    const all = ":";
    for (const byte of namespace) this.structure.writeU8(lower(byte));
    for (let i = 0; i < 1; i++) {
      const byte = all.charCodeAt(i);
      this.structure.writeU8(lower(byte));
    }
    for (const byte of name) this.structure.writeU8(lower(byte));
    this.structure.writeU8(0);
  }

  /** Records `id` itself, before its children. */
  enter(this: Pinned<Reader>, tree: Pinned<Tree>, id: u32, text: Bytes): void {
    const node = tree.nodes.room[id];
    const kind = node.kind;
    if (!(kind === Kind.Text || kind === Kind.Cdata)) this.structure.writeU8((1 + node.kind) & 255);
    switch (node.kind) {
      case Kind.Element:
        this.withName(node.namespace, cowDeref_U8s(node.name));
        for (const item of tree.withAttrs(id)) {
          this.withName(item.namespace, cowDeref_U8s(item.name));
          this.countValue(item.value ?? NOTHING);
        }
        for (const comment of tree.withStartTagComments(id)) this.count(comment.value);
        return;
      case Kind.FrontMatter:
        this.count(node.span.of(text));
        return;
      case Kind.AngularControlFlowBlock:
      case Kind.AngularLetDeclaration:
      case Kind.AngularIcuExpression: {
        this.count(cowDeref_U8s(node.name));
        this.count(cowDeref_U8s(node.value));
        const parameters = tree.parameters(id);
        const all: Lasting<u32[]> = parameters !== null ? [parameters] : [];
        for (const part of all) {
          const iterator = pinned(tree.children(part));
          for (let parameter: u32 | null = iterator.iteratorNext(); parameter !== null; parameter = iterator.iteratorNext()) {
            this.count(cowDeref_U8s(tree.nodes.room[parameter].value));
          }
        }
        return;
      }
      default:
        this.count(cowDeref_U8s(node.value));
        return;
    }
  }
}

/** Bytes that don't always count, or that can make a neighboring byte not count. */
const SPECIAL: Lasting<u64[]> = arrayBitSetOf(letters("eE\\\xc2\xc4\xe1\xe2\xe3\xef"));

/** `/^[+-]?0+(?!\d)/.test(text)` */
function isZero(text: Bytes): boolean {
  let digits: Bytes;
  if (text.length >= 1 && (text[0] === ch("+") || text[0] === ch("-"))) {
    const digits2 = cut(text, 1);
    digits = digits2;
  } else {
    digits = text;
  }
  let count = 0;
  for (const digit of digits) {
    if (digit !== ch("0")) break;
    count++;
  }
  return count > 0 && !(count < digits.length && isAsciiDigit(digits[count]));
}

/** True if `id` contains code in another language. Formatting can remove all of it, as in `<script>;</script>`. */
function hasOtherLanguage(tree: Pinned<Tree>, id: u32, parser: Parser): boolean {
  const all = cowDeref_U8s(tree.nodes.room[id].name);
  return (
    isText(all, "script") ||
    isText(all, "style") ||
    isText(all, "mj-style") ||
    (parser.kind === ParserKind.Vue && tree.parent(id) === tree.root)
  );
}

function signature(text: Bytes, parser: Parser): Pinned<Signature> | null {
  const [content, frontMatterLen] = withoutFrontMatter(text);
  const tree = pinned(Tree.default());
  if (failsWith(() => parse(cowDeref_U8s(content), frontMatterLen, parser, tree), ThrownHtmlParseParseError)) return null;
  const reader = pinned(Reader.default());
  // Preorder: a node's children come right after it.
  const root = tree.root;
  let next: u32 | null = tree.firstChild(root);
  // Adjacent text nodes count as one.
  let isAfterText: boolean = false;
  for (;;) {
    const id = next;
    if (id === null) break;
    const kind = tree.nodes.room[id].kind;
    if (!(kind === Kind.Text || kind === Kind.Cdata)) {
      isAfterText = false;
    } else if (!isAfterText && trimAscii(cowDeref_U8s(tree.nodes.room[id].value)).length !== 0) {
      const parent = tree.parent(id);
      if (!(parent !== null && hasOtherLanguage(tree, parent, parser))) {
        reader.mark(4);
        isAfterText = true;
      }
    }
    reader.enter(tree, id, text);
    const firstChild = tree.firstChild(id);
    if (firstChild !== null) {
      next = firstChild;
    } else {
      const f = (): u32 | null => {
        let at: u32 = id;
        for (;;) {
          const kind = tree.nodes.room[at].kind;
          if (!(kind === Kind.Text || kind === Kind.Cdata)) {
            reader.structure.writeU8(0);
            isAfterText = false;
          }
          const next = tree.next(at);
          if (next !== null) return next;
          const parent = tree.parent(at);
          if (!(parent !== null && parent !== root)) return null;
          at = parent;
        }
      };
      next = f();
    }
  }
  return reader.finish();
}

/**
 * True if `after`, the result of formatting `before`, has the same content as `before`. Both must have gone through
 * `preparedText`.
 */
export function hasSameContent(before: Bytes, after: Bytes, parser: Parser): boolean {
  "use inline";
  const before2 = signature(before, parser);
  const after2 = signature(after, parser);
  if (before2 !== null && after2 !== null) return before2.equals(after2);
  return false;
}

class Room154U64 implements Value {
  constructor(readonly all: Inline<Lasting<u64[]>, 154>) {}
}
