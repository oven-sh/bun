"use dough";
// Replies of a server, from valkey/valkey_protocol.rs
import { asciiLower, ch, latin1, u64, wrapU64 } from "dough";

export const enum Kind {
  Simple,
  Error,
  Bulk,
  Verbatim,
  BigNumber,
  Integer,
  Double,
  Boolean,
  Null,
  Array,
  Set,
  /** Keys and values in turns */
  Map,
  /** Its kind comes first. */
  Push,
}

export const enum Flaw {
  None,
  /** More has to come. */
  Incomplete,
  Malformed,
  BulkString,
  Integer,
  Type,
}

const DEEPEST = 128;
const LONGEST = 512 * 1024 * 1024;
const MOST = 0x7fffffffffffffffn;

function isDecimal(text: string): boolean {
  const isDigit = (at: int): boolean => at < text.length && text[at] >= "0" && text[at] <= "9";
  let at = text.startsWith("-") || text.startsWith("+") ? 1 : 0, digits = 0;
  for (; isDigit(at); at++) digits++;
  if (text.startsWith(".", at)) for (at++; isDigit(at); at++) digits++;
  if (digits === 0 || at === text.length) return digits > 0;
  if (text[at] !== "e" && text[at] !== "E") return false;
  at += text.startsWith("-", at + 1) || text.startsWith("+", at + 1) ? 2 : 1;
  if (!isDigit(at)) return false;
  while (isDigit(at)) at++;
  return at === text.length;
}

class Cursor {
  at: usize = 0;
  flaw = Flaw.None;
  /** Where the line that was read last starts and ends */
  protected from: usize = 0;
  protected to: usize = 0;
  /** So much of the next line is known to have no end. */
  protected skip: usize = 0;

  protected fail(flaw: Flaw): false {
    this.flaw = flaw;
    return false;
  }

  protected line(bytes: Uint8Array): boolean {
    const from = this.at, end = Math.min(bytes.length - 1, from + LONGEST + 1);
    let at = from + this.skip;
    this.skip = 0;
    while (at < end && (bytes[at] !== 13 || bytes[at + 1] !== 10)) {
      const next = at - from < 24 ? at + 1 : bytes.indexOf(13, at + 1);
      at = next < 0 ? bytes.length : next;
    }
    if (at >= end) return this.fail(bytes.length - from > LONGEST + 1 ? Flaw.Malformed : Flaw.Incomplete);
    this.from = from;
    this.to = at;
    this.at = at + 2;
    return true;
  }

  protected emptyLine(bytes: Uint8Array, otherwise: Flaw): boolean {
    return this.line(bytes) && (this.from === this.to || this.fail(otherwise));
  }

  /** NaN if there is none */
  protected integer(bytes: Uint8Array): number {
    if (!this.line(bytes)) return NaN;
    const isNegative = bytes[this.from] === ch("-");
    const digits = bytes.subarray(this.from + (isNegative || bytes[this.from] === ch("+") ? 1 : 0), this.to);
    let n = 0n, isValid = digits.length > 0 && digits[0] !== ch("_") && digits[digits.length - 1] !== ch("_");
    for (const byte of digits) {
      if (byte === ch("_")) continue;
      isValid &&= byte >= ch("0") && byte <= ch("9") && n <= MOST / 10n;
      n = wrapU64(n * 10n + u64(byte & 15));
    }
    if (!isValid || n > (isNegative ? MOST + 1n : MOST)) return this.fail(Flaw.Integer), NaN;
    return isNegative ? 0 - Number(n) : Number(n);
  }
}

/** The values of one reply, each before what it holds. The first is the reply. */
export class Reader extends Cursor {
  readonly kinds: Kind[] = [];
  /** Where a text starts, how many an aggregate holds, or the value */
  readonly numbers: number[] = [];
  /** Where a text ends, or the index behind an aggregate */
  readonly ends: usize[] = [];

  /** It has not had to hold much. */
  isSmall = true;

  private add(kind: Kind, number: number, end: usize): true {
    this.kinds.push(kind);
    this.numbers.push(number);
    this.ends.push(end);
    return true;
  }

  private cut(count: usize): void {
    this.kinds.length = this.numbers.length = this.ends.length = count;
  }

  private blob(bytes: Uint8Array, kind: Kind): boolean {
    const length = this.integer(bytes), flaw = kind === Kind.Bulk ? Flaw.BulkString : Flaw.Malformed;
    if (length !== length) return false;
    if (length < 0 && kind === Kind.Bulk) return this.add(Kind.Null, 0, 0);
    if (length < 0 || length > LONGEST) return this.fail(flaw);
    const from = this.at, to = from + (length >>> 0);
    if (to > bytes.length) return this.fail(Flaw.Incomplete);
    this.at = to;
    if (!this.emptyLine(bytes, flaw)) return false;
    if (kind !== Kind.Verbatim) return this.add(kind, from, to);
    return length >= 4 && bytes[from + 3] === ch(":") ? this.add(kind, from + 4, to) : this.fail(Flaw.Malformed);
  }

  private double(bytes: Uint8Array): boolean {
    if (!this.line(bytes)) return false;
    const text = latin1(bytes.subarray(this.from, this.to));
    if (isDecimal(text)) return this.add(Kind.Double, Number(text), 0);
    const word = asciiLower(text.startsWith("-") || text.startsWith("+") ? text.slice(1) : text);
    if (word === "nan") return this.add(Kind.Double, NaN, 0);
    if (word !== "inf" && word !== "infinity") return this.fail(Flaw.Malformed);
    return this.add(Kind.Double, text.startsWith("-") ? -Infinity : Infinity, 0);
  }

  private many(bytes: Uint8Array, count: number, depth: u8): boolean {
    for (let i = 0; i < count; i++) if (!this.value(bytes, depth + 1)) return false;
    return true;
  }

  private aggregate(bytes: Uint8Array, kind: Kind, depth: u8): boolean {
    if (depth >= DEEPEST) return this.fail(Flaw.Malformed);
    const count = this.integer(bytes), index = this.kinds.length;
    if (count !== count) return false;
    if (count < 0 && kind === Kind.Array) return this.add(Kind.Null, 0, 0);
    if (count < (kind === Kind.Push ? 1 : 0)) return this.fail(Flaw.Malformed);
    this.add(kind, count, 0);
    this.isSmall &&= count + index < 1024;
    if (kind === Kind.Push) {
      if (!this.value(bytes, depth + 1)) return false;
      if (this.kinds[index + 1] !== Kind.Simple && this.kinds[index + 1] !== Kind.Bulk) return this.fail(Flaw.Malformed);
    }
    if (!this.many(bytes, kind === Kind.Map ? 2 * count : kind === Kind.Push ? count - 1 : count, depth)) return false;
    this.ends[index] = this.kinds.length;
    return true;
  }

  /** Nothing reads the pairs: the reply is the value behind them. */
  private attribute(bytes: Uint8Array, depth: u8): boolean {
    if (depth >= DEEPEST) return this.fail(Flaw.Malformed);
    const count = this.integer(bytes), index = this.kinds.length;
    if (count !== count) return false;
    if (count < 0) return this.fail(Flaw.Malformed);
    if (!this.many(bytes, 2 * count, depth)) return false;
    this.cut(index);
    return this.value(bytes, depth + 1);
  }

  private value(bytes: Uint8Array, depth: u8): boolean {
    if (this.at >= bytes.length) return this.fail(Flaw.Incomplete);
    switch (bytes[this.at++]) {
      case ch("+"):
        return this.line(bytes) && this.add(Kind.Simple, this.from, this.to);
      case ch("-"):
        return this.line(bytes) && this.add(Kind.Error, this.from, this.to);
      case ch("("):
        return this.line(bytes) && this.add(Kind.BigNumber, this.from, this.to);
      case ch(":"): {
        const n = this.integer(bytes);
        return n === n && this.add(Kind.Integer, n, 0);
      }
      case ch("$"):
        return this.blob(bytes, Kind.Bulk);
      case ch("!"):
        return this.blob(bytes, Kind.Error);
      case ch("="):
        return this.blob(bytes, Kind.Verbatim);
      case ch("_"):
        return this.emptyLine(bytes, Flaw.Malformed) && this.add(Kind.Null, 0, 0);
      case ch(","):
        return this.double(bytes);
      case ch("#"): {
        if (!this.line(bytes)) return false;
        const letter = this.to - this.from === 1 ? bytes[this.from] : 0;
        return letter === ch("t") || letter === ch("f") ? this.add(Kind.Boolean, letter === ch("t") ? 1 : 0, 0) : this.fail(Flaw.Malformed);
      }
      case ch("*"):
        return this.aggregate(bytes, Kind.Array, depth);
      case ch("~"):
        return this.aggregate(bytes, Kind.Set, depth);
      case ch("%"):
        return this.aggregate(bytes, Kind.Map, depth);
      case ch(">"):
        return this.aggregate(bytes, Kind.Push, depth);
      case ch("|"):
        return this.attribute(bytes, depth);
    }
    return this.fail(Flaw.Type);
  }

  /** The one that starts at `from`. It ends at `at`. */
  read(bytes: Uint8Array, from: usize): boolean {
    this.cut(0);
    this.at = from;
    return this.value(bytes, 0);
  }

  /** The index of the value behind */
  after(index: usize): usize {
    return this.kinds[index] >= Kind.Array ? this.ends[index] : index + 1;
  }

  /** Of a text */
  bytesOf(bytes: Uint8Array, index: usize): View<Uint8Array> {
    return bytes.subarray(this.numbers[index] as int, this.ends[index]);
  }

  /** For looking at: no more than so many bytes of a text */
  startOf(bytes: Uint8Array, index: usize, most: u8): string {
    return latin1(this.bytesOf(bytes, index).subarray(0, most));
  }

  isStatus(bytes: Uint8Array, index: usize, status: string): boolean {
    return this.kinds[index] === Kind.Simple && this.startOf(bytes, index, 16) === status;
  }
}

/** Finds the end of a reply that comes in pieces, and looks at no byte over and over. */
export class Scanner extends Cursor {
  /** How many values each aggregate that has begun still lacks */
  private readonly lacking: number[] = [];

  reset(): void {
    this.at = this.skip = this.lacking.length = 0;
  }

  /** How many values it holds, or NaN */
  private skipOne(bytes: Uint8Array): number {
    if (this.at >= bytes.length) return this.fail(Flaw.Incomplete), NaN;
    const type = bytes[this.at++];
    if (type === ch("_")) return this.emptyLine(bytes, Flaw.Malformed) ? 0 : NaN;
    if ([ch("+"), ch("-"), ch(":"), ch(","), ch("#"), ch("(")].includes(type)) return this.line(bytes) ? 0 : NaN;
    const isBlob = type === ch("$") || type === ch("!") || type === ch("="), flaw = type === ch("$") ? Flaw.BulkString : Flaw.Malformed;
    if (!isBlob && ![ch("*"), ch("~"), ch(">"), ch("%"), ch("|")].includes(type)) return this.fail(Flaw.Type), NaN;
    if (!isBlob && this.lacking.length >= DEEPEST) return this.fail(Flaw.Malformed), NaN;
    const n = this.integer(bytes);
    if (n !== n) return NaN;
    if (n < 0 && (type === ch("$") || type === ch("*"))) return 0;
    if (n < (type === ch(">") ? 1 : 0) || (isBlob && n > LONGEST)) return this.fail(flaw), NaN;
    if (!isBlob) return type === ch("%") ? 2 * n : type === ch("|") ? 2 * n + 1 : n;
    const end = this.at + (n >>> 0);
    if (end + 2 > bytes.length) return this.fail(Flaw.Incomplete), NaN;
    if (bytes[end] !== 13 || bytes[end + 1] !== 10) return this.fail(flaw), NaN;
    this.at = end + 2;
    return 0;
  }

  /** Whether it is all there. `bytes` are those of the last time, and perhaps more. */
  scan(bytes: Uint8Array): boolean {
    const lacking = this.lacking;
    for (;;) {
      const start = this.at, holds = this.skipOne(bytes);
      if (holds !== holds) {
        this.skip = this.at === start + 1 ? Math.max(bytes.length - this.at - 1, 0) : 0;
        this.at = start;
        return false;
      }
      this.skip = 0;
      if (holds > 0) lacking.push(holds);
      else while (lacking.length > 0 && --lacking[lacking.length - 1] <= 0) lacking.pop();
      if (lacking.length === 0) return true;
    }
  }
}
