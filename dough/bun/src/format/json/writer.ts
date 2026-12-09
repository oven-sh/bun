"use on demand";
"use among threads";
import { Buf, oneByte } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isText } from "../../../rust/bytes.ts";
import { holdsFor } from "../../../rust/core.ts";
import { checkedMulU32, saturatingAddU32, saturatingMulU32, toDigit } from "../../../rust/integers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import { containsChar, immutableLastIndexOfChar, split } from "../../bun-core/string/immutable.ts";
import { pushCodepointWtf8Joined } from "../../bun-core/string/immutable/wtf8-text.ts";
import { jsonStringify } from "../../bun-core/string/index.ts";
import { FormatErrorKind, ThrownFormatError, isTooLong as formatIsTooLong } from "../index.ts";
import { stringWidth } from "../ir/width.ts";
import { formatTrimmedNumber } from "../js/utils/number.ts";
import type { Config } from "./index.ts";
import { BLANK_AFTER, CONCISE, Kind, MUST_BREAK, type Node, QUOTED, REWRITTEN, type Tree, UNQUOTED } from "./parser.ts";
import { IndentStyle, QuoteStyle, quoteStyleAsByte } from "../options.ts";
import { writeWithLineEnding } from "../range.ts";
import { makeString } from "../text.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";

/** An open container. */
class Frame implements Value {
  constructor(
    /** The index of the node after it. */
    readonly end: u32,
    readonly isObject: boolean,
    /** It's on one line. */
    readonly isFlat: boolean,
    readonly isConcise: boolean,
    readonly isFirst: boolean,
    /** An empty line follows the last property or element written. */
    readonly isAfterBlank: boolean,
    readonly isAfterHole: boolean,
  ) {}

  withIsFirst(value: boolean): Frame {
    "use inline";
    return new Frame(this.end, this.isObject, this.isFlat, this.isConcise, /* isFirst */ value, this.isAfterBlank, this.isAfterHole);
  }

  withIsAfterBlank(value: boolean): Frame {
    "use inline";
    return new Frame(this.end, this.isObject, this.isFlat, this.isConcise, this.isFirst, /* isAfterBlank */ value, this.isAfterHole);
  }

  withIsAfterHole(value: boolean): Frame {
    "use inline";
    return new Frame(this.end, this.isObject, this.isFlat, this.isConcise, this.isFirst, this.isAfterBlank, /* isAfterHole */ value);
  }
}

/** The allocations for writing a document. */
export class Frames implements Value {
  constructor(
    readonly frames: Inline<Pinned<Vec<Frame>>>,
    readonly lineStart: Inline<Pinned<Buf>>,
  ) {}

  static default(): Frames {
    "use inline";
    return new Frames(new Vec<Frame>(), new Buf());
  }
}

class Writer implements Value {
  constructor(
    public text: Bytes,
    readonly config: Pinned<Config>,
    readonly out: Pinned<Buf>,
    /** How many enclosing containers aren't on one line. */
    public level: u32,
    /** The column of the next byte. */
    public column: u32,
    /** A line break and the deepest indentation so far. */
    readonly lineStart: Pinned<Buf>,
    /** The output got too long, and no new line has been started since. */
    public isTooLong: boolean,
  ) {}

  put(this: Pinned<Writer>, bytes: Bytes, width: u32): void {
    "use inline";
    this.out.add(bytes);
    this.column = saturatingAddU32(this.column, width);
  }

  newLine(this: Pinned<Writer>): void {
    if (formatIsTooLong(this.out.length)) {
      this.isTooLong = true;
      return;
    }
    const { alignment, indentWidth, lineEnding } = this.config;
    let byte: u8;
    let count: u32;
    if (this.config.indentStyle === IndentStyle.Space) {
      this.column = saturatingAddU32(alignment, saturatingMulU32(this.level, indentWidth));
      byte = ch(" ");
      count = this.column;
    } else {
      // The alignment's remainder also becomes a tab, unless no indentation follows it.
      const tabs = (Math.trunc(alignment / Math.max(indentWidth, 1)) + this.level) >>> 0;
      const spaces = alignment % Math.max(indentWidth, 1);
      if (tabs === 0) {
        this.out.add(lineEnding);
        this.out.resize(this.out.length + spaces, ch(" "));
        this.column = spaces;
        return;
      }
      const tabs2 = (tabs + bitOf(spaces > 0)) >>> 0;
      this.column = saturatingMulU32(tabs2, indentWidth);
      byte = 9;
      count = tabs2;
    }
    const len = lineEnding.length + count;
    if (formatIsTooLong(this.out.length + len)) {
      this.isTooLong = true;
      return;
    }
    if (this.lineStart.length < len) this.lineStart.resize(len, byte);
    this.out.add(cut(this.lineStart.room, 0, len));
  }

  close(this: Pinned<Writer>, frame: Frame): void {
    // The comma after a hole is what makes it an element.
    if (frame.isAfterHole && !this.config.isStringify()) this.put(letters(","), 1);
    if (frame.isFlat) {
      if (frame.isObject && this.config.bracketSpacing) this.put(letters(" "), 1);
    } else {
      if (this.config.trailingComma && !frame.isAfterHole) this.put(letters(","), 1);
      this.level = Math.max(this.level - 1, 0);
      this.newLine();
    }
    this.put(frame.isObject ? letters("}") : letters("]"), 1);
  }

  withName(this: Pinned<Writer>, node: Node): void {
    if (node.has(UNQUOTED)) {
      const from = node.start + 1;
      const to = Math.max(node.end - 1, 0);
      const source = from <= to && to <= this.text.length ? cut(this.text, from, to) : null;
      this.put(source ?? NOTHING, node.width);
      return;
    }
    if (node.has(QUOTED)) {
      const quote = oneByte(quoteStyleAsByte(this.config.nameQuote));
      this.out.add(quote);
      this.scalar(node);
      this.out.add(quote);
      return;
    }
    this.scalar(node);
  }

  /** Anything but an object, an array or a sign. */
  scalar(this: Pinned<Writer>, node: Node): void {
    "use inline";
    this.column = saturatingAddU32(this.column, node.width);
    const source = node.start <= node.end && node.end <= this.text.length ? cut(this.text, node.start, node.end) : NOTHING;
    const kind = node.kind;
    if ((kind === Kind.String || kind === Kind.Number || kind === Kind.Identifier) && !node.has(REWRITTEN) && node.width !== MUST_BREAK) {
      this.out.add(source);
      return;
    }
    this.rareScalar(node, source);
  }

  /** A scalar that isn't, or isn't always, copied from `source`, its source text. */
  rareScalar(this: Pinned<Writer>, node: Node, source: Bytes): void {
    "use noinline";
    // Whatever follows a multi-line name comes after its last line.
    if (node.width === MUST_BREAK) {
      const lineBreak = immutableLastIndexOfChar(source, 10);
      if (lineBreak !== null) this.column = stringWidth(cut(source, lineBreak + 1));
    }
    const kind = node.kind;
    arm: {
      switch (kind) {
        case Kind.Hole:
          if (this.config.isStringify()) {
            this.out.addShort(0x6c6c756en, 4);
            return;
          }
          break;
        case Kind.Template:
          if (this.config.isStringify()) {
            writeTemplateAsString(source, this.out);
            return;
          }
          if (node.width === MUST_BREAK && !isText(this.config.lineEnding, "\n")) break arm;
          break;
        case Kind.String:
          if (node.has(REWRITTEN)) {
            const quote = source.length > 0 && source[0] === ch('"') ? QuoteStyle.Single : QuoteStyle.Double;
            const start = this.out.length;
            const to = Math.max(source.length - 1, 0);
            makeString(1 <= to && to <= source.length ? cut(source, 1, to) : NOTHING, quoteStyleAsByte(quote), this.out);
            // The line break after a `\` is written like every other one.
            if (start <= this.out.length) {
              const quoted = cut(this.out.room, start, this.out.length);
              if (containsChar(quoted, 10) && !isText(this.config.lineEnding, "\n")) {
                const quoted2 = pinned(this.out.splitOff(start));
                writeWithLineEnding(quoted2.bytes(), this.config.lineEnding, this.out);
                return;
              }
            }
            return;
          }
          if (node.width === MUST_BREAK && !isText(this.config.lineEnding, "\n")) break arm;
          break;
        case Kind.Number:
          if (node.has(REWRITTEN)) {
            this.out.add(cowDeref_U8s(formatTrimmedNumber(source)));
            return;
          }
          break;
      }
      this.out.add(source);
      return;
    }
    const iterator = split(source, letters("\n"));
    let count = 0;
    for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
      const i = count++;
      if (i > 0) this.out.add(this.config.lineEnding);
      this.out.add(line);
    }
  }
}

/** Appends `tree`, which has at least one node and no comments, to `out`. */
export function write(text: Bytes, tree: Pinned<Tree>, config: Pinned<Config>, frames: Pinned<Frames>, out: Pinned<Buf>): void {
  const { frames: frames2, lineStart } = frames;
  frames2.length = 0;
  lineStart.length = 0;
  lineStart.add(config.lineEnding);
  out.reserve(text.length + Math.trunc(text.length / 4));
  const writer = pinned(new Writer(text, config, out, /* level */ 0, /* column */ config.alignment, lineStart, /* isTooLong */ false));
  const nodes = tree.nodes.all();
  const trailingComma = bitOf(config.trailingComma);
  let index: u32 = 0;
  for (;;) {
    while (frames2.length > 0) {
      const frame = frames2.room[frames2.length - 1];
      if (frame.end !== index) break;
      writer.close(frame);
      if (frames2.length > 0) frames2.pop();
    }
    const at = index;
    if (at >= nodes.length) break;
    const node = nodes[at];
    // What comes before the property or element.
    let isFlat: boolean = false;
    let rest: u32 = 0;
    let node2 = node;
    const last = frames2.length - 1;
    if (frames2.length > 0) {
      isFlat = frames2.room[last].isFlat;
      const isFirst = frames2.room[last].isFirst;
      frames2.room[last] = frames2.room[last].withIsFirst(false);
      const isAfterBlank = frames2.room[last].isAfterBlank;
      frames2.room[last] = frames2.room[last].withIsAfterBlank(false);
      if (!isFirst) writer.put(letters(","), 1);
      if (isFlat) {
        if (!isFirst || (frames2.room[last].isObject && config.bracketSpacing)) writer.put(letters(" "), 1);
      } else if (frames2.room[last].isConcise && !isFirst && !isAfterBlank) {
        const comma = node2.next === frames2.room[last].end ? trailingComma : 1;
        if (saturatingAddU32(saturatingAddU32(writer.column, 1 + comma), node2.width) <= config.printWidth) writer.put(letters(" "), 1);
        else writer.newLine();
      } else {
        if (isAfterBlank) writer.out.add(config.lineEnding);
        writer.newLine();
      }
      if (frames2.room[last].isObject) {
        writer.withName(node2);
        writer.put(letters(": "), 2);
        index = (index + 1) >>> 0;
        if (index >= nodes.length) break;
        node2 = nodes[index];
      }
      frames2.room[last] = frames2.room[last].withIsAfterBlank(node2.has(BLANK_AFTER));
      frames2.room[last] = frames2.room[last].withIsAfterHole(node2.kind === Kind.Hole);
      rest = node2.next === frames2.room[last].end ? trailingComma : 1;
    }
    index = (index + 1) >>> 0;
    if (!node2.isContainer()) {
      if (node2.kind === Kind.Unary) {
        if (!(config.isStringify() && holdsFor(node2.start, at => at < text.length && text[at] === ch("+")))) {
          const to = node2.start + 1;
          writer.put(node2.start <= to && to <= text.length ? cut(text, node2.start, to) : NOTHING, 1);
        }
        if (index < nodes.length) {
          const operand = nodes[index];
          writer.scalar(operand);
        }
        index = (index + 1) >>> 0;
      } else {
        writer.scalar(node2);
      }
      continue;
    }
    const isObject = node2.kind === Kind.Object;
    if (node2.count === 0) {
      writer.put(isObject ? letters("{}") : letters("[]"), 2);
      continue;
    }
    const isFlat2 =
      isFlat || (node2.width !== MUST_BREAK && saturatingAddU32(saturatingAddU32(writer.column, node2.width), rest) <= config.printWidth);
    writer.put(isObject ? letters("{") : letters("["), 1);
    writer.level = (writer.level + bitOf(!isFlat2)) >>> 0;
    frames2.push(
      new Frame(
        /* end */ node2.next,
        isObject,
        isFlat2,
        node2.has(CONCISE),
        /* isFirst */ true,
        /* isAfterBlank */ false,
        /* isAfterHole */ false,
      ),
    );
  }
  writer.out.add(config.lineEnding);
  if (writer.isTooLong) throw new ThrownFormatError({ kind: FormatErrorKind.TooLong });
}

/** `JSON.stringify` of the value of the template `source`, which has no substitutions. */
function writeTemplateAsString(source: Bytes, out: Pinned<Buf>): void {
  "use cold";
  const to = Math.max(source.length - 1, 0);
  const raw: Bytes = 1 <= to && to <= source.length ? cut(source, 1, to) : NOTHING;
  jsonStringify(writerCooked(raw).bytes(), out);
}

/** The value of a string or a template, as WTF-8. `raw` is the text between its quotes. */
export function writerCooked(raw: Bytes): Buf {
  "use cold";
  const cooked = pinned(new Buf(raw.length));
  let rest = raw;
  while (rest.length > 0) {
    const byte = rest[0];
    const tail = cut(rest, 1);
    rest = tail;
    if (byte !== ch("\\")) {
      cooked.push(byte);
      continue;
    }
    if (rest.length === 0) break;
    const escaped = rest[0];
    const tail2 = cut(rest, 1);
    rest = tail2;
    switch (escaped) {
      case ch("n"):
        cooked.push(10);
        break;
      case ch("t"):
        cooked.push(9);
        break;
      case ch("r"):
        cooked.push(13);
        break;
      case ch("b"):
        cooked.push(8);
        break;
      case ch("f"):
        cooked.push(12);
        break;
      case ch("v"):
        cooked.push(11);
        break;
      case ch("0"):
        cooked.push(0);
        break;
      case 10:
        break;
      case ch("x"):
        // A line continuation
        if (2 <= rest.length) {
          const digits = cut(rest, 0, 2);
          let sum: u32 | null = 0;
          for (const digit of digits) {
            if (sum === null) break;
            const f = (value: u32, digit: u8): u32 | null => {
              const checkedMulU322 = checkedMulU32(value, 16);
              if (checkedMulU322 === null) return null;
              const digit2 = toDigit(digit, 16);
              if (digit2 === null) return null;
              return (checkedMulU322 + digit2) >>> 0;
            };
            sum = f(sum, digit);
          }
          if (sum !== null) {
            pushCodepointWtf8Joined(cooked, sum);
            rest = cut(rest, 2);
          }
        }
        break;
      case ch("u"):
        if (rest.length > 0 && rest[0] === ch("{")) {
          let count = 0;
          for (const item of rest) {
            if (item === ch("}")) break;
            count++;
          }
          if (1 <= count && count <= rest.length) {
            const digits = cut(rest, 1, count);
            let sum: u32 | null = 0;
            for (const digit of digits) {
              if (sum === null) break;
              const f = (value: u32, digit: u8): u32 | null => {
                const checkedMulU322 = checkedMulU32(value, 16);
                if (checkedMulU322 === null) return null;
                const digit2 = toDigit(digit, 16);
                if (digit2 === null) return null;
                return (checkedMulU322 + digit2) >>> 0;
              };
              sum = f(sum, digit);
            }
            if (sum !== null) pushCodepointWtf8Joined(cooked, sum);
          }
          const from = count + 1;
          rest = from <= rest.length ? cut(rest, from) : NOTHING;
          break;
        }
        if (4 <= rest.length) {
          const digits = cut(rest, 0, 4);
          let sum: u32 | null = 0;
          for (const digit of digits) {
            if (sum === null) break;
            const f = (value: u32, digit: u8): u32 | null => {
              const checkedMulU322 = checkedMulU32(value, 16);
              if (checkedMulU322 === null) return null;
              const digit2 = toDigit(digit, 16);
              if (digit2 === null) return null;
              return (checkedMulU322 + digit2) >>> 0;
            };
            sum = f(sum, digit);
          }
          if (sum !== null) {
            pushCodepointWtf8Joined(cooked, sum);
            rest = cut(rest, 4);
          }
        }
        break;
      default:
        cooked.push(escaped);
    }
  }
  return cooked.moved();
}
