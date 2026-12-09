"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWith, endsWithText } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { saturatingAddU32 } from "../../../rust/integers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, filled, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import { containsChar, immutableCountChar, immutableLastIndexOfChar, split } from "../../bun-core/string/immutable.ts";
import type { StackCheck } from "../../bun-core/util.ts";
import { type FormatError, FormatErrorKind, ThrownFormatError, isTooLong } from "../index.ts";
import { type FormatOptions, LineEnding, flavorIsOxfmt, indentStyleIsTab, trailingCommasIsNone } from "../options.ts";
import { type Element, Kind } from "./tree.ts";
import { repeat } from "../../model/alloc/slice.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";

/** `allowed_blank_lines` */
const MAX_EMPTY_LINES: usize = 2;

/** The `Printer.flat` value for something that can't be on one line. */
const NOT_FLAT: u32 = 0xffffffff;

class Context implements Value {
  constructor(
    readonly indentLevel: usize,
    readonly forceMultiline: boolean,
    /** Width of what comes before the value on its first line but isn't in the output buffer: `key = `. */
    readonly before: usize,
    /** Width of what follows the value on its last line, like a comma. */
    readonly after: usize,
    /** More entries follow on this line, so an array that could break stays on it even if it's too long. */
    readonly keepsFlat: boolean,
  ) {}
}

class FormattedEntry implements Value {
  constructor(
    /** The index of its value. */
    public valueNode: usize,
    readonly key: Inline<Pinned<Buf>>,
    readonly value: Inline<Pinned<Buf>>,
    public comment: [u32, u32] | null,
  ) {}

  moved(): FormattedEntry {
    return new FormattedEntry(this.valueNode, this.key.moved(), this.value.moved(), this.comment);
  }

  become(this: Pinned<FormattedEntry>, other: FormattedEntry): void {
    this.valueNode = other.valueNode;
    this.key.become(other.key);
    this.value.become(other.value);
    this.comment = other.comment;
  }
}

class Printer implements Value {
  constructor(
    readonly text: Bytes,
    readonly elements: Lasting<Element[]>,
    readonly columnWidth: usize,
    readonly indent: Inline<Pinned<Buf>>,
    readonly newline: Bytes,
    readonly arrayTrailingComma: boolean,
    /** For each element, the number of line-break elements and the number of comments before it. */
    readonly counts: Inline<Pinned<Vec<[u32, u32]>>>,
    /** Bun's own layout: the width of each element when it's printed on one line, or `NOT_FLAT`. `null` with an oxfmt config. */
    readonly flat: Pinned<Vec<u32>> | null,
    /** Number of comments written so far. */
    public writtenComments: u32,
    readonly stackCheck: StackCheck,
    /** Set once the output has to be discarded. After that, no more values or indentation are written. */
    public failure: FormatError | null,
  ) {}

  textOf(this: Pinned<Printer>, element: Element): Bytes {
    "use inline";
    return this.span([element.start, element.end]);
  }

  span(this: Pinned<Printer>, given: [u32, u32]): Bytes {
    "use inline";
    const [start, end] = given;
    return start <= end && end <= this.text.length ? cut(this.text, start, end) : NOTHING;
  }

  /** True if `node` contains both line breaks and comments. */
  hasLineBreaksAndComments(this: Pinned<Printer>, node: usize): boolean {
    "use inline";
    const from = this.counts.room[node + 1];
    const to = this.counts.room[this.elements[node].next];
    return from[0] < to[0] && from[1] < to[1];
  }

  hasChild(this: Pinned<Printer>, node: usize, kind: Kind): boolean {
    const end = this.elements[node].next;
    let index: usize = node + 1;
    const next = (): usize | null => {
      const at = index;
      if (!(at < this.elements.length && index < end)) return null;
      const element = this.elements[at];
      const old = index;
      index = element.next;
      return old;
    };
    let found: boolean = false;
    for (let item = next(); item !== null; item = next()) {
      if (this.elements[item].kind === kind) {
        found = true;
        break;
      }
    }
    return found;
  }

  /** The array or inline table that the value at `node` consists of, if any. */
  containerIn(this: Pinned<Printer>, node: usize): usize | null {
    const end = this.elements[node].next;
    let index: usize = node + 1;
    const next = (): usize | null => {
      const at = index;
      if (!(at < this.elements.length && index < end)) return null;
      const element = this.elements[at];
      const old = index;
      index = element.next;
      return old;
    };
    let found: usize | null = null;
    for (let index = next(); index !== null; index = next()) {
      const kind = this.elements[index].kind;
      if (kind === Kind.Array || kind === Kind.InlineTable) {
        found = index;
        break;
      }
    }
    return found;
  }

  /** The column where the next byte of `out` will be written. */
  column(this: Pinned<Printer>, context: Context, out: Bytes): usize {
    const at = immutableLastIndexOfChar(out, 10);
    if (at !== null) return printerChars(cut(out, at + 1));
    return context.before + printerChars(out);
  }

  /** Bun's layout: returns true if `node` fits on the rest of the line. */
  fits(this: Pinned<Printer>, node: usize, context: Context, out: Bytes): boolean {
    "use inline";
    const flat2 = this.flat;
    const flat = flat2 !== null ? flat2.room[node] : NOT_FLAT;
    return flat !== NOT_FLAT && this.column(context, out) + flat + context.after <= this.columnWidth;
  }

  /** Returns true if a comment belongs to the array or inline table at `node` itself, not to something nested in it. */
  hasOwnComment(this: Pinned<Printer>, node: usize): boolean {
    const end = this.elements[node].next;
    let index: usize = node + 1;
    const next = (): usize | null => {
      const at = index;
      if (!(at < this.elements.length && index < end)) return null;
      const element = this.elements[at];
      const old = index;
      index = element.next;
      return old;
    };
    let found: boolean = false;
    for (let index = next(); index !== null; index = next()) {
      const kind = this.elements[index].kind;
      let holds: boolean;
      if (kind === Kind.Comment) {
        holds = true;
      } else if (kind === Kind.Entry) {
        const end = this.elements[index].next;
        let index2: usize = index + 1;
        const next = (): usize | null => {
          const at = index2;
          if (!(at < this.elements.length && index2 < end)) return null;
          const element = this.elements[at];
          const old = index2;
          index2 = element.next;
          return old;
        };
        let holds2: boolean = false;
        for (let index = next(); index !== null; index = next()) {
          if (this.elements[index].kind === Kind.Value && this.hasChild(index, Kind.Comment)) {
            holds2 = true;
            break;
          }
        }
        holds = holds2;
      } else {
        holds = this.elements[index].kind === Kind.Value && this.hasChild(index, Kind.Comment);
      }
      if (holds) {
        found = true;
        break;
      }
    }
    return found;
  }

  /**
   * Bun's layout: returns true if the inline table at `node` gets one entry per line. It needs a line break of its own for
   * that, which means the file already requires a TOML 1.1 parser.
   */
  expands(this: Pinned<Printer>, node: usize, context: Context, out: Bytes): boolean {
    return (
      this.flat !== null &&
      this.hasChild(node, Kind.LineBreaks) &&
      (startsOnNewLine(this.elements, node) || this.hasOwnComment(node) || !this.fits(node, context, out))
    );
  }

  /**
   * Bun's layout: returns true if the array at `node`, which doesn't fit on the line, hugs its last value, a multi-line
   * table: `["warn", {` .. `}]`. The values before it have to be plain and fit on the first line.
   */
  hugsLastValue(this: Pinned<Printer>, node: usize, context: Context, out: Bytes): boolean {
    const flat = this.flat;
    if (flat === null) return false;
    let last: usize | null = null;
    let head: usize = 0;
    const end = this.elements[node].next;
    let index: usize = node + 1;
    const next = (): usize | null => {
      const at = index;
      if (!(at < this.elements.length && index < end)) return null;
      const element = this.elements[at];
      const old = index;
      index = element.next;
      return old;
    };
    for (let index = next(); index !== null; index = next()) {
      const kind = this.elements[index].kind;
      if (kind === Kind.Comment) return false;
      if (kind === Kind.Value) {
        const previous = last;
        last = index as usize | null;
        if (previous !== null) {
          if (flat.room[previous] === NOT_FLAT || this.containerIn(previous) !== null) return false;
          head += flat.room[previous] + 2;
        }
      }
    }
    // `[` and `{`
    const index2 = last !== null ? this.containerIn(last) : null;
    return (
      index2 !== null &&
      this.elements[index2].kind === Kind.InlineTable &&
      this.hasChild(index2, Kind.LineBreaks) &&
      this.column(context, out) + head + 2 <= this.columnWidth
    );
  }

  lineBreaks(this: Pinned<Printer>, element: Element): usize {
    return immutableCountChar(this.textOf(element), 10);
  }

  /** `Options.newlines` */
  writeNewlines(this: Pinned<Printer>, count: usize, out: Pinned<Buf>): void {
    "use inline";
    const end = Math.min(count, MAX_EMPTY_LINES + 1);
    for (let i = 0; i < end; i++) out.add(this.newline);
  }

  writeIndent(this: Pinned<Printer>, context: Context, out: Pinned<Buf>): void {
    if (isTooLong(out.length)) this.failure = { kind: FormatErrorKind.TooLong } as FormatError | null;
    if (this.failure !== null) return;
    const end = context.indentLevel;
    for (let i = 0; i < end; i++) out.add(this.indent.bytes());
  }

  /** `format_root` */
  root(this: Pinned<Printer>, out: Pinned<Buf>): void {
    const context = new Context(/* indentLevel */ 0, /* forceMultiline */ false, /* before */ 0, /* after */ 0, /* keepsFlat */ false);
    // Entries and comments are buffered until we know what follows them. The line break after each one is
    // skipped, because it would otherwise be written before them.
    const entries = pinned(new Records<FormattedEntry>());
    const comments = pinned(new Vec<[u32, u32]>());
    let skipNewlines: usize = 0;
    const end = this.elements.length;
    let index: usize = 0;
    const next = (): usize | null => {
      const at = index;
      if (!(at < this.elements.length && index < end)) return null;
      const element = this.elements[at];
      const old = index;
      index = element.next;
      return old;
    };
    for (let index = next(); index !== null; index = next()) {
      const element = this.elements[index];
      switch (element.kind) {
        case Kind.Header: {
          if (this.addEntries(entries, out)) {
            out.add(this.newline);
            skipNewlines = 0;
          }
          if (this.addComments(comments, out)) {
            out.add(this.newline);
            skipNewlines = 0;
          }
          const comment = this.tableHeader(index, out);
          if (comment !== null) {
            out.push(ch(" "));
            this.writeComment(comment, out);
          }
          break;
        }
        case Kind.Entry:
          if (this.addComments(comments, out)) {
            out.add(this.newline);
            skipNewlines = 0;
          }
          entries.push(this.entry(index, context));
          skipNewlines++;
          break;
        case Kind.LineBreaks: {
          const count = this.lineBreaks(element);
          if (count > 1) {
            this.addComments(comments, out);
            this.addEntries(entries, out);
            skipNewlines = 0;
          }
          this.writeNewlines(Math.max(count - skipNewlines, 0), out);
          break;
        }
        case Kind.Comment:
          if (this.addEntries(entries, out)) {
            out.add(this.newline);
            skipNewlines = 0;
          }
          comments.push([element.start, element.end]);
          skipNewlines++;
          break;
      }
    }
    this.addComments(comments, out);
    this.addEntries(entries, out);
  }

  writeComment(this: Pinned<Printer>, comment: [u32, u32], out: Pinned<Buf>): void {
    out.add(this.span(comment));
    this.writtenComments = (this.writtenComments + 1) >>> 0;
  }

  /** Returns true if there were any. */
  addComments(this: Pinned<Printer>, comments: Pinned<Vec<[u32, u32]>>, out: Pinned<Buf>): boolean {
    const all = comments.all();
    for (let index = 0; index < all.length; index++) {
      const comment = all[index];
      if (index !== 0) out.add(this.newline);
      this.writeComment(comment, out);
    }
    const wereComments = comments.length !== 0;
    comments.length = 0;
    return wereComments;
  }

  /** True if any line of `entry` exceeds the line width. */
  isTooLong(this: Pinned<Printer>, entry: Pinned<FormattedEntry>): boolean {
    // Includes the space before it.
    const entryComment = entry.comment;
    const comment = entryComment !== null ? printerChars(this.span(entryComment)) + 1 : 0;
    const last = immutableCountChar(entry.value.bytes(), 10);
    const iterator = split(entry.value.bytes(), letters("\n"));
    let found: boolean = false;
    let count = 0;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      const i = count++;
      const before = i === 0 ? printerChars(entry.key.bytes()) + 3 : 0;
      const after = i === last ? comment : 0;
      if (before + printerChars(next) + after > this.columnWidth) {
        found = true;
        break;
      }
    }
    return found;
  }

  /** Returns true if there were any. */
  addEntries(this: Pinned<Printer>, entries: Pinned<Records<FormattedEntry>>, out: Pinned<Buf>): boolean {
    const wereEntries = entries.length !== 0;
    const all = entries.drainFrom(0);
    for (let index = 0; index < all.length; index++) {
      const entry = pinned(all[index].moved());
      // In Bun's layout every array has already decided for itself.
      if (this.flat === null && this.isTooLong(entry)) {
        const context: Context = new Context(
          /* indentLevel */ 0,
          /* forceMultiline */ true,
          /* before */ 0,
          /* after */ 0,
          /* keepsFlat */ false,
        );
        entry.value.length = 0;
        entry.comment = this.value(entry.valueNode, context, entry.value) ?? entry.comment;
      }
      if (index !== 0) out.add(this.newline);
      this.writeEntry(entry, out);
    }
    return wereEntries;
  }

  writeEntry(this: Pinned<Printer>, entry: Pinned<FormattedEntry>, out: Pinned<Buf>): void {
    "use inline";
    out.add(entry.key.bytes());
    out.addShort(0x203d20n, 3);
    out.add(entry.value.bytes());
    const comment = entry.comment;
    if (comment !== null) {
      out.push(ch(" "));
      this.writeComment(comment, out);
    }
  }

  /** `format_entry` */
  entry(this: Pinned<Printer>, node: usize, context: Context): FormattedEntry {
    const entry = pinned(new FormattedEntry(node, /* key */ new Buf(), /* value */ new Buf(), /* comment */ null));
    const end = this.elements[node].next;
    let index: usize = node + 1;
    const next = (): usize | null => {
      const at = index;
      if (!(at < this.elements.length && index < end)) return null;
      const element = this.elements[at];
      const old = index;
      index = element.next;
      return old;
    };
    for (let index = next(); index !== null; index = next()) {
      const element = this.elements[index];
      const kind = element.kind;
      let comment: [u32, u32] | null;
      switch (kind) {
        case Kind.Key:
          this.key(index, entry.key);
          comment = null;
          break;
        case Kind.Value: {
          entry.valueNode = index;
          const context2: Context = new Context(
            context.indentLevel,
            context.forceMultiline,
            /* before */ printerChars(entry.key.bytes()) + 3,
            context.after,
            context.keepsFlat,
          );
          comment = this.value(index, context2, entry.value);
          break;
        }
        case Kind.Comment:
          comment = [element.start, element.end];
          break;
        default:
          comment = null;
      }
      // Only the first comment is kept.
      entry.comment = entry.comment ?? comment;
    }
    return entry.moved();
  }

  /**
   * Writes the entry at `node`, which is in an inline table, straight to `out`. The output is the same as
   * `Printer.writeEntry` of `Printer.entry`.
   */
  entryWithComment(this: Pinned<Printer>, node: usize, context: Context, out: Pinned<Buf>): void {
    "use inline";
    const comment = this.entryWithoutComment(node, context, out);
    if (comment !== null) {
      out.push(ch(" "));
      this.writeComment(comment, out);
    }
  }

  /** Writes `key = value` of the entry at `node`. Returns the comment after it. */
  entryWithoutComment(this: Pinned<Printer>, node: usize, context: Context, out: Pinned<Buf>): [u32, u32] | null {
    let firstComment: [u32, u32] | null = null;
    const end = this.elements[node].next;
    let index: usize = node + 1;
    const next = (): usize | null => {
      const at = index;
      if (!(at < this.elements.length && index < end)) return null;
      const element = this.elements[at];
      const old = index;
      index = element.next;
      return old;
    };
    for (let index = next(); index !== null; index = next()) {
      const element = this.elements[index];
      const kind = element.kind;
      let comment: [u32, u32] | null;
      switch (kind) {
        case Kind.Key:
          this.key(index, out);
          out.addShort(0x203d20n, 3);
          comment = null;
          break;
        case Kind.Value:
          comment = this.value(index, context, out);
          break;
        case Kind.Comment:
          comment = [element.start, element.end];
          break;
        default:
          comment = null;
      }
      firstComment = firstComment ?? comment;
    }
    return firstComment;
  }

  /** `formatKey`: names and periods without whitespace. */
  key(this: Pinned<Printer>, node: usize, out: Pinned<Buf>): void {
    const end = this.elements[node].next;
    let index: usize = node + 1;
    const next = (): usize | null => {
      const at = index;
      if (!(at < this.elements.length && index < end)) return null;
      const element = this.elements[at];
      const old = index;
      index = element.next;
      return old;
    };
    for (let index = next(); index !== null; index = next()) out.add(this.textOf(this.elements[index]));
  }

  /** `formatValue`. Returns the comment after the value. */
  value(this: Pinned<Printer>, node: usize, context: Context, out: Pinned<Buf>): [u32, u32] | null {
    if (!isSafeToRecurse(this.stackCheck)) this.failure = { kind: FormatErrorKind.NestedTooDeeply } as FormatError | null;
    if (this.failure !== null) return null;
    let comment: [u32, u32] | null = null;
    const end = this.elements[node].next;
    let index: usize = node + 1;
    const next = (): usize | null => {
      const at = index;
      if (!(at < this.elements.length && index < end)) return null;
      const element = this.elements[at];
      const old = index;
      index = element.next;
      return old;
    };
    for (let index = next(); index !== null; index = next()) {
      const element = this.elements[index];
      switch (element.kind) {
        case Kind.Array:
          this.array(index, context, out);
          break;
        case Kind.InlineTable:
          this.inlineTable(index, context, out);
          break;
        case Kind.Comment:
          comment = [element.start, element.end];
          break;
        default:
          out.add(this.textOf(element));
      }
    }
    return comment;
  }

  /** `format_inline_table` */
  inlineTable(this: Pinned<Printer>, node: usize, context: Context, out: Pinned<Buf>): void {
    const expands = this.flat !== null ? this.expands(node, context, out.bytes()) : this.hasOwnComment(node);
    if (expands && (this.hasChild(node, Kind.Entry) || this.hasChild(node, Kind.Comment))) {
      this.list(node, context, true, out);
      return;
    }
    if (!this.hasChild(node, Kind.Entry)) {
      out.addShort(0x7d7bn, 2);
      return;
    }
    // ` }`
    const context2 = new Context(context.indentLevel, context.forceMultiline, context.before, context.after + 2, context.keepsFlat);
    const end = this.elements[node].next;
    let index: usize = node + 1;
    const next = (): usize | null => {
      const at = index;
      if (!(at < this.elements.length && index < end)) return null;
      const element = this.elements[at];
      const old = index;
      index = element.next;
      return old;
    };
    let sum: usize | null = null;
    for (let item = next(); item !== null; item = next()) {
      if (this.elements[item].kind !== Kind.Entry) continue;
      sum = item;
    }
    let isFirst: boolean = true;
    let isAfterComment: boolean = false;
    const end2 = this.elements[node].next;
    let index2: usize = node + 1;
    const next2 = (): usize | null => {
      const at = index2;
      if (!(at < this.elements.length && index2 < end2)) return null;
      const element = this.elements[at];
      const old = index2;
      index2 = element.next;
      return old;
    };
    for (let index = next2(); index !== null; index = next2()) {
      const element = this.elements[index];
      switch (element.kind) {
        case Kind.Entry: {
          if (!isFirst) out.addShort(0x202cn, 2);
          else if (isAfterComment) out.push(ch(" "));
          const context: Context = new Context(
            context2.indentLevel,
            context2.forceMultiline,
            context2.before,
            context2.after,
            context2.keepsFlat || sum !== index,
          );
          this.entryWithComment(index, context, out);
          isFirst = false;
          isAfterComment = false;
          break;
        }
        case Kind.Open:
          out.addShort(0x207bn, 2);
          break;
        case Kind.Close:
          out.addShort(0x7d20n, 2);
          break;
        case Kind.Comment:
          if (!(out.length > 0 && (out.room[out.length - 1] === 32 || out.room[out.length - 1] === 123))) out.push(ch(" "));
          this.writeComment([element.start, element.end], out);
          isAfterComment = true;
          break;
      }
    }
  }

  array(this: Pinned<Printer>, node: usize, context: Context, out: Pinned<Buf>): void {
    const flat = this.flat;
    let isMultiline: boolean;
    if (flat !== null) {
      // Breaking doesn't help a line that is too long before the array starts.
      const staysFlat = flat.room[node] !== NOT_FLAT && (context.keepsFlat || this.column(context, out.bytes()) >= this.columnWidth);
      isMultiline = !staysFlat && !this.fits(node, context, out.bytes()) && !this.hugsLastValue(node, context, out.bytes());
    } else {
      isMultiline = context.forceMultiline || this.hasLineBreaksAndComments(node);
    }
    this.list(node, context, isMultiline, out);
  }

  /** `format_array`. Also for an inline table with one entry per line. */
  list(this: Pinned<Printer>, node: usize, context: Context, isMultiline: boolean, out: Pinned<Buf>): void {
    let open: u8;
    let close: u8;
    if (this.elements[node].kind === Kind.InlineTable) {
      open = ch("{");
      close = ch("}");
    } else {
      open = ch("[");
      close = ch("]");
    }
    // The comma.
    const inner = isMultiline
      ? new Context(context.indentLevel + 1, context.forceMultiline, context.before, /* after */ 1, /* keepsFlat */ false)
      : null;
    // On one line, the `]` follows the last value.
    const valueContext =
      inner ?? new Context(context.indentLevel, context.forceMultiline, context.before, context.after + 1, context.keepsFlat);
    const end = this.elements[node].next;
    let index: usize = node + 1;
    const next = (): usize | null => {
      const at = index;
      if (!(at < this.elements.length && index < end)) return null;
      const element = this.elements[at];
      const old = index;
      index = element.next;
      return old;
    };
    let count = 0;
    for (let item = next(); item !== null; item = next()) {
      const kind = this.elements[item].kind;
      if (!(kind === Kind.Value || kind === Kind.Entry)) continue;
      count++;
    }
    // oxc-toml buffers the values the way `root` buffers the entries, and adds them once it knows what follows.
    // Here a value is written immediately, because otherwise a value nested in `n` arrays would be copied `n`
    // times. Only the comment after the last value depends on what follows. `values` is the number of values that
    // oxc-toml would have buffered.
    let values: usize = 0;
    let commentAfterLast: [u32, u32] | null = null;
    let skipNewlines: usize = 0;
    let valueIndex: usize = 0;
    let previous = Kind.Open;
    const end2 = this.elements[node].next;
    let index2: usize = node + 1;
    const next2 = (): usize | null => {
      const at = index2;
      if (!(at < this.elements.length && index2 < end2)) return null;
      const element = this.elements[at];
      const old = index2;
      index2 = element.next;
      return old;
    };
    for (let index = next2(); index !== null; index = next2()) {
      const element = this.elements[index];
      const kind = element.kind;
      matched: {
        switch (kind) {
          case Kind.Value:
          case Kind.Entry: {
            if (isMultiline && out.length > 0 && out.room[out.length - 1] === open) out.add(this.newline);
            const comment = commentAfterLast;
            commentAfterLast = null;
            if (comment !== null && isMultiline) {
              out.push(ch(" "));
              this.writeComment(comment, out);
            }
            if (inner === null && values !== 0) {
              // On one line.
              out.push(ch(" "));
            } else if (inner !== null) {
              if (inner === null) unreachable();
              if (values !== 0) out.add(this.newline);
              this.writeIndent(inner, out);
            }
            commentAfterLast =
              element.kind === Kind.Entry ? this.entryWithoutComment(index, valueContext, out) : this.value(index, valueContext, out);
            valueIndex++;
            if (valueIndex < count || (isMultiline && this.arrayTrailingComma)) out.push(ch(","));
            values++;
            skipNewlines++;
            break matched;
          }
          case Kind.Open:
            out.push(open);
            break matched;
          case Kind.Close: {
            // The tail of oxc-toml's `addValues`. Returns true if there were any.
            const comment = commentAfterLast;
            commentAfterLast = null;
            if (comment !== null && isMultiline) {
              out.push(ch(" "));
              this.writeComment(comment, out);
            }
            values = 0;
            if (isMultiline) {
              if (!(out.length > 0 && out.room[out.length - 1] === 10)) out.add(this.newline);
              // Bun's layout has no empty lines before the closing bracket.
              const emptyLine = pinned(concat(this.newline, this.newline));
              while (this.flat !== null && endsWith(out.bytes(), emptyLine.bytes())) out.truncate(out.length - this.newline.length);
              this.writeIndent(context, out);
            }
            out.push(close);
            break matched;
          }
          case Kind.LineBreaks:
            if (this.flat !== null && previous === Kind.Open) {
              // Bun's layout has no empty lines after the opening bracket.
              if (isMultiline) out.add(this.newline);
              break matched;
            }
            if (isMultiline) {
              const count = this.lineBreaks(element);
              if (count > 1) {
                const comment = commentAfterLast;
                commentAfterLast = null;
                if (comment !== null && isMultiline) {
                  out.push(ch(" "));
                  this.writeComment(comment, out);
                }
                values = 0;
                skipNewlines = 0;
              }
              this.writeNewlines(Math.max(count - skipNewlines, 0), out);
              break matched;
            }
            break;
          case Kind.Comment: {
            const { start: comment, end: comment2 } = element;
            // It follows the last value on the same line.
            if (values !== 0 && previous !== Kind.LineBreaks) {
              commentAfterLast = [comment, comment2];
            } else {
              const comment3 = commentAfterLast;
              commentAfterLast = null;
              if (comment3 !== null && isMultiline) {
                out.push(ch(" "));
                this.writeComment(comment3, out);
              }
              const old = values;
              values = 0;
              if (old !== 0) {
                out.add(this.newline);
                skipNewlines = 0;
              }
              if (out.length > 0 && out.room[out.length - 1] === open) out.push(ch(" "));
              else this.writeIndent(valueContext, out);
              this.writeComment([comment, comment2], out);
            }
            break matched;
          }
        }
      }
      previous = element.kind;
    }
  }

  /** `format_table_header`. Returns the comment after it. */
  tableHeader(this: Pinned<Printer>, node: usize, out: Pinned<Buf>): [u32, u32] | null {
    let comment: [u32, u32] | null = null;
    const end = this.elements[node].next;
    let index: usize = node + 1;
    const next = (): usize | null => {
      const at = index;
      if (!(at < this.elements.length && index < end)) return null;
      const element = this.elements[at];
      const old = index;
      index = element.next;
      return old;
    };
    for (let index = next(); index !== null; index = next()) {
      const element = this.elements[index];
      const kind = element.kind;
      if (kind === Kind.Key) this.key(index, out);
      else if (kind === Kind.Comment) comment = [element.start, element.end];
      else out.add(this.textOf(element));
    }
    return comment;
  }
}

/** Appends the document to `out`. */
export function print(text: Bytes, elements: Lasting<Element[]>, options: Pinned<FormatOptions>, out: Pinned<Buf>): void {
  const counts = pinned(roomy<[u32, u32]>(elements.length + 1));
  let count: [u32, u32] = [0, 0];
  counts.push(count);
  for (const element of elements) {
    count = [(count[0] + bitOf(element.kind === Kind.LineBreaks)) >>> 0, count[1]];
    count = [count[0], (count[1] + bitOf(element.kind === Kind.Comment)) >>> 0];
    counts.push(count);
  }
  const tab = indentStyleIsTab(options.indentStyle);
  const lineEnding = options.lineEnding;
  const printer = pinned(
    new Printer(
      text,
      elements,
      /* columnWidth */ options.lineWidth,
      tab ? Buf.ofText("\t") : repeat(letters(" "), options.indentWidth),
      /* newline */ lineEnding === LineEnding.Crlf ? letters("\r\n") : letters("\n"),
      /* arrayTrailingComma */ !trailingCommasIsNone(options.trailingCommas),
      counts.moved(),
      /* flat */ !flavorIsOxfmt(options.flavor) ? measure(text, elements) : null,
      /* writtenComments */ 0,
      init(),
      /* failure */ null,
    ),
  );
  const start = out.length;
  out.reserve(text.length);
  printer.root(out);
  const failure = printer.failure;
  if (failure !== null) {
    out.truncate(start);
    throw new ThrownFormatError(failure);
  }
  // Losing a comment doesn't change the parsed value, so the caller's check wouldn't notice.
  if (printer.flat !== null && printer.writtenComments !== count[1]) {
    out.truncate(start);
    throw new ThrownFormatError({ kind: FormatErrorKind.InvalidDocument });
  }
  if (endsWithText(cut(out.room, start, out.length), "\r\n")) out.truncate(out.length - 2);
  else if (endsWithText(cut(out.room, start, out.length), "\n")) out.truncate(out.length - 1);
  out.add(printer.newline);
}

/** `str::chars().count()` */
function printerChars(text: Bytes): usize {
  "use inline";
  let count = 0;
  for (const item of text) {
    if ((item & 192) === 128) continue;
    count++;
  }
  return count;
}

/** Returns true if the first thing after the `{` of the inline table at `node` is a line break. */
function startsOnNewLine(elements: Lasting<Element[]>, node: usize): boolean {
  "use inline";
  // `node + 1` is the `{`.
  const at = node + 2;
  return at < elements.length && elements[at].kind === Kind.LineBreaks;
}

/** Computes `Printer.flat`. Children come after their parent, so going backwards visits them first. */
function measure(text: Bytes, elements: Lasting<Element[]>): Vec<u32> {
  const flat = pinned(vecOf(filled<u32>(elements.length, 0)));
  for (let i = elements.length - 1; i >= 0; i--) {
    const element = elements[i];
    // A comment makes the sum `NOT_FLAT`, and it stays that way.
    const kind = element.kind;
    let x: u32;
    switch (kind) {
      case Kind.Comment:
        x = NOT_FLAT;
        break;
      case Kind.LineBreaks:
      case Kind.Comma:
      case Kind.Header:
        x = 0;
        break;
      case Kind.Text:
      case Kind.Open:
      case Kind.Close: {
        const token = element.start <= element.end && element.end <= text.length ? cut(text, element.start, element.end) : NOTHING;
        if (containsChar(token, 10)) x = NOT_FLAT;
        else x = printerChars(token) >>> 0;
        break;
      }
      case Kind.Key:
      case Kind.Value: {
        // ` = `
        // `, ` between the items.
        const end = element.next;
        let index: usize = i + 1;
        const next = (): usize | null => {
          const at = index;
          if (!(at < elements.length && index < end)) return null;
          const element = elements[at];
          const old = index;
          index = element.next;
          return old;
        };
        let sum: u32 = 0;
        for (let child = next(); child !== null; child = next()) sum = saturatingAddU32(sum, flat.room[child]);
        x = sum;
        break;
      }
      case Kind.Entry: {
        const end = element.next;
        let index: usize = i + 1;
        const next = (): usize | null => {
          const at = index;
          if (!(at < elements.length && index < end)) return null;
          const element = elements[at];
          const old = index;
          index = element.next;
          return old;
        };
        let sum: u32 = 0;
        for (let child = next(); child !== null; child = next()) sum = saturatingAddU32(sum, flat.room[child]);
        x = saturatingAddU32(sum, 3);
        break;
      }
      case Kind.Array: {
        const end = element.next;
        let index: usize = i + 1;
        const next = (): usize | null => {
          const at = index;
          if (!(at < elements.length && index < end)) return null;
          const element = elements[at];
          const old = index;
          index = element.next;
          return old;
        };
        let sum: u32 = 0;
        for (let child = next(); child !== null; child = next()) sum = saturatingAddU32(sum, flat.room[child]);
        const elementEnd = element.next;
        let index2: usize = i + 1;
        const next2 = (): usize | null => {
          const at = index2;
          if (!(at < elements.length && index2 < elementEnd)) return null;
          const element = elements[at];
          const old = index2;
          index2 = element.next;
          return old;
        };
        let count = 0;
        for (let child = next2(); child !== null; child = next2()) {
          const kind = elements[child].kind;
          if (!(kind === Kind.Value || kind === Kind.Entry)) continue;
          count++;
        }
        x = saturatingAddU32(sum, Math.imul(2, Math.max((count >>> 0) - 1, 0)) >>> 0);
        break;
      }
      default: {
        const end = element.next;
        let index: usize = i + 1;
        const next = (): usize | null => {
          const at = index;
          if (!(at < elements.length && index < end)) return null;
          const element = elements[at];
          const old = index;
          index = element.next;
          return old;
        };
        let count = 0;
        for (let child = next(); child !== null; child = next()) {
          const kind = elements[child].kind;
          if (!(kind === Kind.Value || kind === Kind.Entry)) continue;
          count++;
        }
        if (count >>> 0 === 0) {
          const end = element.next;
          let index: usize = i + 1;
          const next = (): usize | null => {
            const at = index;
            if (!(at < elements.length && index < end)) return null;
            const element = elements[at];
            const old = index;
            index = element.next;
            return old;
          };
          let sum: u32 = 0;
          for (let child = next(); child !== null; child = next()) sum = saturatingAddU32(sum, flat.room[child]);
          x = sum;
          break;
        }
        if (startsOnNewLine(elements, i)) {
          x = NOT_FLAT;
          break;
        }
        // The same, plus a space inside each brace.
        const elementEnd = element.next;
        let index2: usize = i + 1;
        const next2 = (): usize | null => {
          const at = index2;
          if (!(at < elements.length && index2 < elementEnd)) return null;
          const element = elements[at];
          const old = index2;
          index2 = element.next;
          return old;
        };
        let sum: u32 = 0;
        for (let child = next2(); child !== null; child = next2()) sum = saturatingAddU32(sum, flat.room[child]);
        const end2 = element.next;
        let index3: usize = i + 1;
        const next3 = (): usize | null => {
          const at = index3;
          if (!(at < elements.length && index3 < end2)) return null;
          const element = elements[at];
          const old = index3;
          index3 = element.next;
          return old;
        };
        let count2 = 0;
        for (let child = next3(); child !== null; child = next3()) {
          const kind = elements[child].kind;
          if (!(kind === Kind.Value || kind === Kind.Entry)) continue;
          count2++;
        }
        x = saturatingAddU32(sum, Math.imul(2, count2 >>> 0) >>> 0);
        break;
      }
    }
    flat.room[i] = x;
  }
  return flat.moved();
}

// From src/format/toml/printer.rs:
// Tree to text. A port of oxc-toml's `formatter/mod.rs`, with the options that oxfmt leaves at their defaults
// hard-coded: nothing is aligned, sorted or indented, an array that fits on the line and has no comment goes on one
// line, and one that doesn't fit gets one element per line. There's one difference from oxc-toml: an inline table
// with a comment gets one entry per line. oxc-toml joins the lines, which comments out the rest of the table.
