"use on demand";
"use among threads";
import { Buf, trimAsciiEnd } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, endsWithText, isText } from "../../../rust/bytes.ts";
import { pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import {
  FLAGS_HAS_CONDITION,
  FLAGS_HAS_END_SPAN,
  FLAGS_HAS_HTM_COMPONENT_CLOSING_TAG,
  FLAGS_HAS_LEADING_SPACES,
  FLAGS_HAS_TRAILING_SPACES,
  FLAGS_IS_LEADING_SPACE_SENSITIVE,
  FLAGS_IS_SELF_CLOSING,
  FLAGS_IS_TRAILING_SPACE_SENSITIVE,
  FLAGS_PRESERVES_CONTENT,
  Kind,
} from "./ast.ts";
import type { Options } from "./index.ts";
import { type Tree, isPreLike, isTextLike } from "./utilities.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";

const HTML5_DOCTYPE_START_MARKER: Bytes = bytesOf("<!doctype");

/** The context for building the strings. */
export class Tags implements Value {
  constructor(
    readonly tree: Pinned<Tree>,
    readonly options: Pinned<Options>,
  ) {}

  closingTag(id: u32, out: Pinned<Buf>): void {
    if (!this.tree.nodes.room[id].has(FLAGS_IS_SELF_CLOSING)) this.closingTagStart(id, out);
    this.closingTagEnd(id, out);
  }

  closingTagStart(id: u32, out: Pinned<Buf>): void {
    const lastChild = this.tree.lastChild(id);
    if (lastChild !== null && this.needsToBorrowParentClosingTagStartMarker(lastChild)) return;
    this.closingTagPrefix(id, out);
    this.closingTagStartMarker(id, out);
  }

  /** True if what follows the node prints the end of the node's closing tag. */
  lendsClosingTagEndMarker(id: u32): boolean {
    const next = this.tree.next(id);
    const parent = this.tree.parent(id);
    if (next !== null) return this.needsToBorrowPrevClosingTagEndMarker(next);
    if (next === null && parent !== null) return this.needsToBorrowLastChildClosingTagEndMarker(parent);
    return false;
  }

  closingTagEnd(id: u32, out: Pinned<Buf>): void {
    "use inline";
    if (this.lendsClosingTagEndMarker(id)) return;
    this.closingTagEndMarker(id, out);
    this.closingTagSuffix(id, out);
  }

  closingTagPrefix(id: u32, out: Pinned<Buf>): void {
    "use inline";
    if (this.needsToBorrowLastChildClosingTagEndMarker(id)) {
      const last = this.tree.lastChild(id);
      if (last !== null) this.closingTagEndMarker(last, out);
    }
  }

  closingTagSuffix(id: u32, out: Pinned<Buf>): void {
    if (this.needsToBorrowParentClosingTagStartMarker(id)) {
      const parent = this.tree.parent(id);
      if (parent !== null) {
        this.closingTagStartMarker(parent, out);
        return;
      }
      return;
    }
    if (this.needsToBorrowNextOpeningTagStartMarker(id)) {
      const next = this.tree.next(id);
      if (next !== null) this.openingTagStartMarker(next, out);
    }
  }

  closingTagStartMarker(id: u32, out: Pinned<Buf>): void {
    if (this.shouldNotPrintClosingTag(id)) return;
    const node = this.tree.nodes.room[id];
    const kind = node.kind;
    if (kind === Kind.IeConditionalComment) {
      out.addShort(0x213cn, 2);
      return;
    }
    if (kind === Kind.Element && node.has(FLAGS_HAS_HTM_COMPONENT_CLOSING_TAG)) {
      out.addShort(0x2f2f3cn, 3);
      return;
    }
    out.addShort(0x2f3cn, 2);
    pushRawName(node.rawName(), out);
  }

  closingTagEndMarker(id: u32, out: Pinned<Buf>): void {
    if (this.shouldNotPrintClosingTag(id)) return;
    const node = this.tree.nodes.room[id];
    const kind = node.kind;
    let bytes: Bytes;
    matched: {
      switch (kind) {
        case Kind.IeConditionalComment:
        case Kind.IeConditionalEndComment:
          bytes = letters("[endif]-->");
          break matched;
        case Kind.IeConditionalStartComment:
          bytes = letters("]><!-->");
          break matched;
        case Kind.Interpolation:
          bytes = letters("}}");
          break matched;
        case Kind.AngularIcuExpression:
          bytes = letters("}");
          break matched;
        case Kind.Element:
          if (node.has(FLAGS_IS_SELF_CLOSING) && !this.isVerbatimVoidWithoutSlash(id)) {
            bytes = letters("/>");
            break matched;
          }
          break;
      }
      bytes = letters(">");
    }
    out.add(bytes);
  }

  /**
   * True if `id` is a void element written without a slash, like `<br>`, and is printed verbatim. The marker it
   * lends is then `>`. Prettier assumes `/>`, so `<img a=b>c` becomes `<img a=/>c`.
   */
  isVerbatimVoidWithoutSlash(id: u32): boolean {
    "use inline";
    const end = this.tree.nodes.room[id].span.end;
    return (
      this.tree.hasPrettierIgnore(id) &&
      end <= this.options.originalText.length &&
      !endsWithText(cut(this.options.originalText, 0, end), "/>")
    );
  }

  /**
   * True if the contents of `id` are printed verbatim and `id` has no end tag to mark where they end. Prettier
   * treats the contents as empty: `<pre><b>a</b>` becomes `<pre>>`. Here they're printed through the end of the last
   * descendant, without adding an end tag.
   */
  isVerbatimWithoutEndTag(id: u32): boolean {
    const node = this.tree.nodes.room[id];
    return (
      node.has(FLAGS_PRESERVES_CONTENT) && (node.flags & (FLAGS_IS_SELF_CLOSING | FLAGS_HAS_END_SPAN)) === 0 && this.tree.hasChildren(id)
    );
  }

  shouldNotPrintClosingTag(id: u32): boolean {
    const holds =
      (this.tree.nodes.room[id].flags & (FLAGS_IS_SELF_CLOSING | FLAGS_HAS_END_SPAN)) === 0 &&
      (this.tree.hasPrettierIgnore(id) ||
        this.isVerbatimWithoutEndTag(id) ||
        this.tree.parentOf(id)?.has(FLAGS_PRESERVES_CONTENT) === true);
    return holds;
  }

  /**
   * ```html
   * <p></p
   * >123
   * ```
   */
  needsToBorrowPrevClosingTagEndMarker(id: u32): boolean {
    const node = this.tree.nodes.room[id];
    if (!(
      (node.flags & (FLAGS_IS_LEADING_SPACE_SENSITIVE | FLAGS_HAS_LEADING_SPACES)) >>> 0 === FLAGS_IS_LEADING_SPACE_SENSITIVE &&
      node.kind !== Kind.AngularControlFlowBlock
    ))
      return false;
    const prev = this.tree.prevOf(id);
    return prev !== null && prev.kind !== Kind.DocType && !isTextLike(prev);
  }

  /**
   * ```html
   * <p
   *   ><a></a
   *   ></p
   * >
   * ```
   */
  needsToBorrowLastChildClosingTagEndMarker(id: u32): boolean {
    const last = this.tree.lastChild(id);
    return (
      last !== null &&
      (this.tree.nodes.room[last].flags & (FLAGS_IS_TRAILING_SPACE_SENSITIVE | FLAGS_HAS_TRAILING_SPACES)) >>> 0 ===
        FLAGS_IS_TRAILING_SPACE_SENSITIVE &&
      !isTextLike(this.tree.nodes.room[this.tree.lastDescendant(last)]) &&
      !isPreLike(this.tree.nodes.room[id])
    );
  }

  /**
   * ```html
   * <p>
   *   123</p
   * >
   * ```
   */
  needsToBorrowParentClosingTagStartMarker(id: u32): boolean {
    return (
      this.tree.next(id) === null &&
      (this.tree.nodes.room[id].flags & (FLAGS_IS_TRAILING_SPACE_SENSITIVE | FLAGS_HAS_TRAILING_SPACES)) >>> 0 ===
        FLAGS_IS_TRAILING_SPACE_SENSITIVE &&
      isTextLike(this.tree.nodes.room[this.tree.lastDescendant(id)])
    );
  }

  /**
   * ```html
   * 123<p
   * >
   * ```
   */
  needsToBorrowNextOpeningTagStartMarker(id: u32): boolean {
    const node = this.tree.nodes.room[id];
    if (!(
      isTextLike(node) &&
      (node.flags & (FLAGS_IS_TRAILING_SPACE_SENSITIVE | FLAGS_HAS_TRAILING_SPACES)) >>> 0 === FLAGS_IS_TRAILING_SPACE_SENSITIVE
    ))
      return false;
    const nextOf = this.tree.nextOf(id);
    return nextOf !== null && !isTextLike(nextOf);
  }

  /**
   * ```html
   * <p
   *   >123
   * ```
   */
  needsToBorrowParentOpeningTagEndMarker(id: u32): boolean {
    "use inline";
    return (
      this.tree.prev(id) === null &&
      (this.tree.nodes.room[id].flags & (FLAGS_IS_LEADING_SPACE_SENSITIVE | FLAGS_HAS_LEADING_SPACES)) >>> 0 ===
        FLAGS_IS_LEADING_SPACE_SENSITIVE
    );
  }

  openingTagEnd(id: u32, out: Pinned<Buf>): void {
    const firstChild = this.tree.firstChild(id);
    if (!(firstChild !== null && this.needsToBorrowParentOpeningTagEndMarker(firstChild))) this.openingTagEndMarker(id, out);
  }

  openingTagStart(id: u32, out: Pinned<Buf>): void {
    const prev = this.tree.prev(id);
    if (prev !== null && this.needsToBorrowNextOpeningTagStartMarker(prev)) return;
    this.openingTagPrefix(id, out);
    this.openingTagStartMarker(id, out);
  }

  openingTagPrefix(id: u32, out: Pinned<Buf>): void {
    if (this.needsToBorrowParentOpeningTagEndMarker(id)) {
      const parent = this.tree.parent(id);
      if (parent !== null) {
        this.openingTagEndMarker(parent, out);
        return;
      }
      return;
    }
    if (this.needsToBorrowPrevClosingTagEndMarker(id)) {
      const prev = this.tree.prev(id);
      if (prev !== null) this.closingTagEndMarker(prev, out);
    }
  }

  openingTagStartMarker(id: u32, out: Pinned<Buf>): void {
    const node = this.tree.nodes.room[id];
    switch (node.kind) {
      case Kind.IeConditionalComment:
      case Kind.IeConditionalStartComment:
        out.addShort(0x2066695b2d2d213cn, 8);
        out.add(cowDeref_U8s(node.value));
        return;
      case Kind.IeConditionalEndComment:
        out.addShort(0x213c2d2d213cn, 6);
        return;
      case Kind.Interpolation:
        out.addShort(0x7b7bn, 2);
        return;
      case Kind.DocType: {
        // The HTML5 doctype is only lowercased in `.html` and `.htm` files.
        const path = this.options.filepath;
        const isHtmlFile = path !== null && (endsWithText(path, ".html") || endsWithText(path, ".htm"));
        if (isText(cowDeref_U8s(node.value), "html") && isHtmlFile) {
          out.add(HTML5_DOCTYPE_START_MARKER);
          return;
        }
        const rest = node.span.start <= this.options.originalText.length ? cut(this.options.originalText, node.span.start) : NOTHING;
        out.add(cut(rest, 0, Math.min(rest.length, HTML5_DOCTYPE_START_MARKER.length)));
        return;
      }
      case Kind.AngularIcuExpression:
        out.push(ch("{"));
        return;
      case Kind.AngularLetDeclaration:
        // It has no `rawName`.
        out.addText("<undefined");
        return;
      default:
        if (node.has(FLAGS_HAS_CONDITION)) {
          out.addShort(0x2066695b2d2d213cn, 8);
          out.add(cowDeref_U8s(node.value));
          out.addShort(0x3e2d2d213c3e5dn, 7);
        }
        out.push(ch("<"));
        pushRawName(node.rawName(), out);
        return;
    }
  }

  openingTagEndMarker(id: u32, out: Pinned<Buf>): void {
    "use inline";
    const node = this.tree.nodes.room[id];
    const kind = node.kind;
    out.add(
      kind === Kind.IeConditionalComment
        ? letters("]>")
        : kind === Kind.Element && node.has(FLAGS_HAS_CONDITION)
          ? letters("><!--<![endif]-->")
          : letters(">"),
    );
  }

  /** Returns the length of what `write` writes. */
  lenOf(write: (a: Tags, b: Pinned<Buf>) => void): usize {
    "use inline";
    const out = pinned(new Buf());
    write(this, out);
    return out.length;
  }

  /** `getNodeContent` */
  nodeContent(id: u32): Bytes {
    const node = this.tree.nodes.room[id];
    let start: usize = node.startSpan.end;
    const firstChild = this.tree.firstChild(id);
    if (firstChild !== null && this.needsToBorrowParentOpeningTagEndMarker(firstChild)) {
      start = Math.max(
        start -
          this.lenOf((tags, out) => {
            tags.openingTagEndMarker(id, out);
          }),
        0,
      );
    }
    const endSpan = node.getEndSpan();
    if (endSpan === null) {
      if (!this.isVerbatimWithoutEndTag(id)) return NOTHING;
      let end: u32 = node.span.end;
      let at: u32 = id;
      for (;;) {
        const last = this.tree.lastChild(at);
        if (last === null) break;
        end = Math.max(end, this.tree.nodes.room[last].span.end);
        at = last;
      }
      const content = start <= end && end <= this.options.originalText.length ? cut(this.options.originalText, start, end) : null;
      return trimAsciiEnd(content ?? NOTHING);
    }
    let end: usize = endSpan.start;
    const lastChild = this.tree.lastChild(id);
    if (lastChild !== null && this.needsToBorrowParentClosingTagStartMarker(lastChild)) {
      const more = this.lenOf((tags, out) => {
        tags.closingTagStartMarker(id, out);
      });
      end += more;
    } else if (this.needsToBorrowLastChildClosingTagEndMarker(id)) {
      const last = this.tree.lastChild(id);
      if (last !== null) {
        end = Math.max(
          end -
            this.lenOf((tags, out) => {
              tags.closingTagEndMarker(last, out);
            }),
          0,
        );
      }
    }
    return start <= end && end <= this.options.originalText.length ? cut(this.options.originalText, start, end) : NOTHING;
  }
}

function pushRawName(given: [Bytes, Bytes], out: Pinned<Buf>): void {
  "use inline";
  const [namespace, name] = given;
  if (namespace.length !== 0) {
    out.add(namespace);
    out.push(ch(":"));
  }
  out.add(name);
}
