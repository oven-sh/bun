"use on demand";
"use among threads";
import { Buf, bytesOf64, trimAsciiEnd, trimAsciiStart } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesOf,
  cut,
  isAsciiBlank,
  isAsciiLetter,
  isSame,
  isText,
  lower,
  startsWithText,
} from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase, isAsciiCode } from "../../../rust/formatting.ts";
import { floatIn } from "../../../rust/rare.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { bitOf, bitsOf, ch, floatOf, latin1, letters, subarray } from "dough";
import { indexOfAny, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { sortSlice_U8s } from "../../collections/index-sort.ts";
import {
  AST_NOTHING,
  CHAINED,
  CLOSE_CLOSE,
  CLOSE_OPEN,
  type Call,
  HandlebarsAstKindKind,
  INVERSE_CLOSE,
  type Node,
  OPEN_OPEN,
  Range,
  type Text,
  type Tree,
} from "./ast.ts";
import type { Stack } from "../stack.ts";
import type { Tailwind } from "../tailwind.ts";

const HTML_WHITE_SPACE: Bytes = bytesOf("\t\n\f\r ");

export class Writer implements Value {
  constructor(
    readonly tree: Pinned<Tree>,
    readonly source: Bytes,
    readonly isWhiteSpaceSensitive: boolean,
    readonly out: Inline<Pinned<Buf>>,
    /** Buffer for a run of adjacent texts, joined. */
    readonly run: Inline<Pinned<Buf>>,
    /** The number of enclosing elements in which all whitespace is significant. */
    public preDepth: usize,
    readonly tailwind: Pinned<Tailwind> | null,
    /**
     * Set in the value of an attribute whose classes are sorted. `[start, end]`: true if a string's rendered value
     * comes directly after, or directly before, something that isn't, or might not be, whitespace.
     */
    public touches: [boolean, boolean] | null,
    readonly stack: Inline<Pinned<Stack>>,
  ) {}

  text(this: Pinned<Writer>, text: Text): Bytes {
    return this.tree.text(this.source, text);
  }

  list(this: Pinned<Writer>, range: Range): Lasting<u32[]> {
    return this.tree.list(range);
  }

  /** `mark` identifies the field, and a NUL terminates it. */
  field(this: Pinned<Writer>, mark: u8, bytes: Bytes): void {
    "use inline";
    this.out.push(mark);
    this.out.add(bytes);
    this.out.push(0);
  }

  writeVerbatim(this: Pinned<Writer>, node: Node): void {
    const text = node.start <= node.end && node.end <= this.source.length ? cut(this.source, node.start, node.end) : null;
    this.field(ch("W"), text ?? NOTHING);
  }

  names(this: Pinned<Writer>, names: Range): void {
    for (const name of this.tree.withNames(names)) this.field(ch("|"), this.text(name));
  }

  words(this: Pinned<Writer>, text: Bytes): void {
    let rest = trimAsciiStart(text);
    while (rest.length !== 0) {
      const len = indexOfAny(rest, HTML_WHITE_SPACE) ?? rest.length;
      this.field(ch("w"), cut(rest, 0, len));
      rest = trimAsciiStart(cut(rest, len));
    }
  }

  /** Writes the classes in `text`. See the module docs. */
  classes(this: Pinned<Writer>, text: Bytes, given: [boolean, boolean]): void {
    const [touchesStart, touchesEnd] = given;
    const words = pinned(new Vec<Bytes>());
    let rest = trimAsciiStart(text);
    while (rest.length !== 0) {
      const len = indexOfAny(rest, HTML_WHITE_SPACE) ?? rest.length;
      words.push(cut(rest, 0, len));
      rest = trimAsciiStart(cut(rest, len));
    }
    let words2 = words.all();
    if (touchesStart) {
      const end = text.length > 0 ? text[0] : null;
      const x = end !== null && isAsciiBlank(end);
      const all = words2;
      words2 = [];
      if (!x && all.length >= 1) {
        const rest = subarray(all, 1);
        this.field(ch("F"), all[0]);
        words2 = rest;
      } else {
        this.out.push(ch(" "));
        words2 = all;
      }
    }
    let last: Bytes | null = null;
    if (touchesEnd) {
      const end = text.length > 0 ? text[text.length - 1] : null;
      if (!(end !== null && isAsciiBlank(end))) {
        const all = words2;
        words2 = [];
        if (all.length >= 1) {
          const rest = subarray(all, 0, all.length - 1);
          last = all[all.length - 1];
          words2 = rest;
        }
      }
    }
    sortSlice_U8s(words2);
    let previous: Bytes | null = null;
    for (const word of words2) {
      const old = previous;
      previous = word;
      if (!(old !== null && isSame(old, word))) this.field(ch("w"), word);
    }
    if (last !== null) {
      this.field(ch("L"), last);
      return;
    }
    if (last === null && touchesEnd) this.out.push(ch(" "));
  }

  /**
   * Returns `touches` for `nodes[index]`. `nodes` are the consecutive parts of a container whose own `touches` is
   * `outer`.
   */
  touchesOf(this: Pinned<Writer>, nodes: Lasting<u32[]>, index: usize, outer: [boolean, boolean]): [boolean, boolean] {
    let before: u32 | null;
    if (index >= 1) {
      const at = index - 1;
      before = at < nodes.length ? nodes[at] : null;
    } else {
      before = null;
    }
    let holds: boolean;
    if (before !== null) {
      const kind = this.tree.kind(before);
      let holds2: boolean;
      if (!(kind.kind === HandlebarsAstKindKind.Text || kind.kind === HandlebarsAstKindKind.String)) {
        holds2 = false;
      } else {
        const text =
          kind.kind === HandlebarsAstKindKind.Text ? kind.chars : kind.kind === HandlebarsAstKindKind.String ? kind.value : unreachable();
        const text2 = this.text(text);
        const end = text2.length > 0 ? text2[text2.length - 1] : null;
        holds2 = end !== null && isAsciiBlank(end);
      }
      holds = !holds2;
    } else {
      holds = outer[0];
    }
    const at = index + 1;
    let holds2: boolean;
    if (at < nodes.length) {
      const kind = this.tree.kind(nodes[at]);
      let holds: boolean;
      if (!(kind.kind === HandlebarsAstKindKind.Text || kind.kind === HandlebarsAstKindKind.String)) {
        holds = false;
      } else {
        const text =
          kind.kind === HandlebarsAstKindKind.Text ? kind.chars : kind.kind === HandlebarsAstKindKind.String ? kind.value : unreachable();
        const text2 = this.text(text);
        const end = text2.length > 0 ? text2[0] : null;
        holds = end !== null && isAsciiBlank(end);
      }
      holds2 = !holds;
    } else {
      holds2 = outer[1];
    }
    return [holds, holds2];
  }

  isWhiteSpace(this: Pinned<Writer>, nodes: Lasting<u32[]>): boolean {
    const found = nodes.every(item => {
      const kind = this.tree.kind(item);
      return kind.kind === HandlebarsAstKindKind.Text && trimAsciiStart(this.text(kind.chars)).length === 0;
    });
    return found;
  }

  template(this: Pinned<Writer>, template: u32): void {
    const kind = this.tree.kind(template);
    if (kind.kind === HandlebarsAstKindKind.Template) this.children(this.list(kind.body), false);
  }

  /** With `isInStyle`, whitespace between a text and a non-text node is significant. */
  children(this: Pinned<Writer>, nodes: Lasting<u32[]>, isInStyle: boolean): void {
    if (!this.stack.hasRoom()) return;
    let index: usize = 0;
    for (;;) {
      if (index >= nodes.length) break;
      const id = nodes[index];
      const node = this.tree.node(id);
      if (node.kind.kind !== HandlebarsAstKindKind.Text) {
        this.child(node);
        index++;
        continue;
      }
      const first = index;
      const run = pinned(this.run.taken());
      run.length = 0;
      for (;;) {
        const kind = index < nodes.length ? this.tree.kind(nodes[index]) : null;
        if (!(kind !== null && kind.kind === HandlebarsAstKindKind.Text)) break;
        run.add(this.text(kind.chars));
        index++;
      }
      if (this.preDepth > 0) {
        this.field(ch("t"), run.bytes());
      } else {
        if (isInStyle && first > 0 && trimAsciiStart(run.bytes()).length < run.length) this.out.push(ch(" "));
        this.words(run.bytes());
        if (isInStyle && index < nodes.length && trimAsciiEnd(run.bytes()).length < run.length) this.out.push(ch(" "));
      }
      this.run.become(run);
    }
  }

  child(this: Pinned<Writer>, node: Node): void {
    const kind = node.kind;
    if (node.isVerbatim) {
      this.writeVerbatim(node);
      return;
    }
    switch (kind.kind) {
      case HandlebarsAstKindKind.Element:
        this.element(node);
        return;
      case HandlebarsAstKindKind.BlockStatement:
        this.block(node, false);
        return;
      case HandlebarsAstKindKind.Mustache:
        this.mustache(node);
        return;
      case HandlebarsAstKindKind.MustacheComment:
        this.mustacheComment(node, kind.value);
        return;
      case HandlebarsAstKindKind.Comment: {
        const value = kind.value;
        this.field(ch("c"), this.text(value));
        return;
      }
      case HandlebarsAstKindKind.Doctype:
        this.writeVerbatim(node);
        return;
    }
  }

  mustacheComment(this: Pinned<Writer>, node: Node, value: Text): void {
    const at: usize | null = node.start + 2;
    const nodeAt: usize | null = node.end >= 3 ? node.end - 3 : null;
    const strips = (at !== null ? (at < this.source.length ? this.source[at] : null) : null) === ch("~");
    const strips2 = (nodeAt !== null ? (nodeAt < this.source.length ? this.source[nodeAt] : null) : null) === ch("~");
    this.out.pushAll(bitOf(strips), bitOf(strips2));
    this.field(ch("!"), this.text(value));
  }

  element(this: Pinned<Writer>, node: Node): void {
    const kind = node.kind;
    if (kind.kind !== HandlebarsAstKindKind.Element) return;
    const { tag, attributes, blockParams, children } = kind;
    const tag2 = this.text(tag);
    const children2 = this.list(children);
    this.field(ch("<"), tag2);
    for (const attribute of this.list(attributes)) this.attribute(attribute);
    this.names(blockParams);
    this.out.push(ch(">"));
    const keepsWhiteSpace =
      !this.isWhiteSpace(children2) &&
      (eqIgnoreAsciiCase(tag2, letters("script")) ||
        eqIgnoreAsciiCase(tag2, letters("textarea")) ||
        (eqIgnoreAsciiCase(tag2, letters("pre")) && this.isWhiteSpaceSensitive));
    this.preDepth += bitOf(keepsWhiteSpace);
    const isStyle = isText(tag2, "style");
    done: {
      if (isStyle && children2.length === 1) {
        const only = children2[0];
        if (this.tree.kind(only).kind === HandlebarsAstKindKind.Text) {
          // The style sheet may have been formatted.
          const kind = this.tree.kind(only);
          if (kind.kind === HandlebarsAstKindKind.Text) {
            for (const char of this.text(kind.chars)) {
              if (!(isAsciiLetter(char) || !isAsciiCode(char))) continue;
              this.out.push(lower(char));
            }
          }
          break done;
        }
      }
      this.children(children2, isStyle);
    }
    this.preDepth -= bitOf(keepsWhiteSpace);
    this.out.push(ch("/"));
  }

  attribute(this: Pinned<Writer>, id: u32): void {
    const node = this.tree.node(id);
    const kind = node.kind;
    if (node.isVerbatim) {
      this.writeVerbatim(node);
      return;
    }
    switch (kind.kind) {
      case HandlebarsAstKindKind.Attr: {
        const { name, value } = kind;
        const name2 = this.text(name);
        this.field(ch("@"), name2);
        const isClass = eqIgnoreAsciiCase(name2, letters("class"));
        const tailwind = this.tailwind;
        const isSorted = tailwind !== null && (isText(name2, "class") || tailwind.attributes.has(name2));
        const node = this.tree.node(value);
        const nodeKind = node.kind;
        if (nodeKind.kind !== HandlebarsAstKindKind.Text || !nodeKind.chars.isEmpty() || node.start !== node.end) {
          if (nodeKind.kind === HandlebarsAstKindKind.Concat) {
            const parts = nodeKind.parts;
            this.out.push(ch("="));
            const parts2 = this.list(parts);
            for (let index = 0; index < parts2.length; index++) {
              const part = parts2[index];
              this.touches = isSorted ? this.touchesOf(parts2, index, [false, false]) : null;
              this.partOfValue(this.tree.node(part), isClass);
            }
          } else {
            this.out.push(ch("="));
            this.touches = isSorted ? [false, false] : null;
            this.partOfValue(node, isClass);
          }
        }
        this.touches = null;
        return;
      }
      case HandlebarsAstKindKind.ElementModifier: {
        const call = kind.call;
        this.out.push(ch("M"));
        this.withCall(call);
        return;
      }
      case HandlebarsAstKindKind.MustacheComment:
        this.mustacheComment(node, kind.value);
        return;
    }
  }

  partOfValue(this: Pinned<Writer>, node: Node, isClass: boolean): void {
    const kind = node.kind;
    if (kind.kind !== HandlebarsAstKindKind.Text) {
      this.mustache(node);
      return;
    }
    let rest = this.text(kind.chars);
    const touches = this.touches;
    if (touches !== null) {
      this.classes(rest, touches);
      return;
    }
    if (isClass) {
      this.words(rest);
      return;
    }
    // The printer writes the enclosing quote character as an entity.
    this.out.push(ch("t"));
    for (;;) {
      const at = indexOfCharUsize(rest, ch("&"));
      if (at === null) break;
      this.out.add(cut(rest, 0, at));
      rest = cut(rest, at);
      let character: u8;
      let len: usize;
      if (startsWithText(rest, "&quot;")) {
        character = ch('"');
        len = 6;
      } else if (startsWithText(rest, "&apos;")) {
        character = ch("'");
        len = 6;
      } else {
        character = ch("&");
        len = 1;
      }
      this.out.push(character);
      rest = cut(rest, len);
    }
    this.out.add(rest);
    this.out.push(0);
  }

  bodyOf(this: Pinned<Writer>, block: u32): [Lasting<u32[]>, Range] {
    const kind = this.tree.kind(block);
    if (kind.kind === HandlebarsAstKindKind.Block) {
      const { body, blockParams } = kind;
      return [this.list(body), blockParams];
    }
    return [[], Range.default()];
  }

  /**
   * `isAllOfInverse` means that, apart from whitespace, this block is the whole `{{else}}` part of the enclosing
   * block. Then `{{else if a}}` and `{{else}}{{#if a}}..{{/if}}` are equivalent. And when two tags have nothing
   * between them, the first one's right `~` and the second one's left `~` strip nothing, so they're ignored.
   */
  block(this: Pinned<Writer>, node: Node, isAllOfInverse: boolean): void {
    const kind = node.kind;
    if (kind.kind !== HandlebarsAstKindKind.BlockStatement) return;
    const { call, program, inverse, strip } = kind;
    if (!this.stack.hasRoom()) return;
    const [body, blockParams] = this.bodyOf(program);
    const inverseBody = this.bodyOf(inverse)[0];
    let left = inverseBody;
    let only: u32 | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      if (!(this.preDepth > 0 || !this.isWhiteSpace([item]))) continue;
      only = item;
      break;
    }
    let result: u32 | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      if (!(this.preDepth > 0 || !this.isWhiteSpace([item]))) continue;
      result = item;
      break;
    }
    let only2: Node | null;
    if (only !== null && result === null) {
      const it = this.tree.node(only);
      only2 = it.kind.kind === HandlebarsAstKindKind.BlockStatement && !it.isVerbatim ? it : null;
    } else {
      only2 = null;
    }
    let strip2: u8 = strip & (~CHAINED & 255);
    if (only2 !== null) strip2 &= ~(INVERSE_CLOSE | CLOSE_OPEN) & 255;
    if (isAllOfInverse) strip2 &= ~(OPEN_OPEN | CLOSE_CLOSE) & 255;
    this.out.pushAll(ch("#"), strip2);
    this.withCall(call);
    this.names(blockParams);
    this.out.push(ch(">"));
    this.children(body, false);
    if (inverse !== AST_NOTHING) {
      this.out.push(ch("^"));
      if (only2 !== null) this.block(only2, true);
      else this.children(inverseBody, false);
    }
    this.out.push(ch("/"));
  }

  mustache(this: Pinned<Writer>, node: Node): void {
    const kind = node.kind;
    if (node.isVerbatim) {
      this.writeVerbatim(node);
      return;
    }
    if (kind.kind === HandlebarsAstKindKind.Mustache) {
      const { call, isTrusting, strip } = kind;
      this.out.pushAll(ch("{"), bitOf(isTrusting), strip);
      this.withCall(call);
    }
  }

  withCall(this: Pinned<Writer>, call: Call): void {
    this.expression(call.path);
    const params = this.list(call.params);
    const outer = this.touches;
    const kind = this.tree.kind(call.path);
    const isConcat = kind.kind === HandlebarsAstKindKind.Path && kind.tail.isEmpty() && isText(this.text(kind.name), "concat");
    for (let index = 0; index < params.length; index++) {
      const param = params[index];
      this.out.push(ch(","));
      if (isConcat) this.touches = outer !== null ? this.touchesOf(params, index, outer) : null;
      this.expression(param);
    }
    this.touches = outer;
    for (const pair of this.list(call.pairs)) {
      const kind = this.tree.kind(pair);
      if (kind.kind === HandlebarsAstKindKind.HashPair) {
        const { key, value } = kind;
        this.field(ch("="), this.text(key));
        this.expression(value);
      }
    }
    this.out.push(ch("}"));
  }

  expression(this: Pinned<Writer>, id: u32): void {
    const node = this.tree.node(id);
    const kind = node.kind;
    if (node.isVerbatim) {
      this.writeVerbatim(node);
      return;
    }
    switch (kind.kind) {
      case HandlebarsAstKindKind.SubExpression: {
        if (!this.stack.hasRoom()) return;
        const call = kind.call;
        this.out.push(ch("("));
        this.withCall(call);
        return;
      }
      case HandlebarsAstKindKind.Path: {
        const { head, name, tail } = kind;
        this.out.push(head);
        this.field(ch("p"), this.text(name));
        this.names(tail);
        return;
      }
      case HandlebarsAstKindKind.String: {
        const value = kind.value;
        const touches = this.touches;
        if (touches !== null) {
          this.classes(this.text(value), touches);
          return;
        }
        this.field(ch("s"), this.text(value));
        return;
      }
      case HandlebarsAstKindKind.Number: {
        const bytes = this.text(kind.token);
        const value = isUtf8(bytes) ? latin1(bytes) : null;
        const x = value !== null ? floatIn(value) : null;
        const value2 = x ?? floatOf(0x7ff8000000000000n);
        this.field(ch("n"), bytesOf64(bitsOf(value2)));
        return;
      }
      case HandlebarsAstKindKind.Boolean: {
        const value = kind.value;
        this.out.pushAll(ch("b"), bitOf(value));
        return;
      }
      case HandlebarsAstKindKind.Undefined:
        this.out.push(ch("u"));
        return;
      case HandlebarsAstKindKind.Null:
        this.out.push(ch("0"));
        return;
    }
  }
}
