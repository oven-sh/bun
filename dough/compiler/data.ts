"use dough";
import { latin1 } from "dough";
import type { Text } from "./text.ts";

const DEEPEST = 48;
const NO = -1;
const HEX = "0123456789abcdef";

function isDigit(c: u8): boolean {
  return c >= 48 && c <= 57;
}

function isInName(c: u8): boolean {
  return ((c | 32) >= 97 && (c | 32) <= 122) || isDigit(c) || c === 95 || c === 36;
}

function isHex(c: u8): boolean {
  return isDigit(c) || ((c | 32) >= 97 && (c | 32) <= 102);
}

function isHarmless(c: u8): boolean {
  return c !== 0 && c !== 255 && c !== 35 && c !== 64;
}

/** Writes a literal that holds nothing but data as JSON. Each method gets where to begin and gives where it has ended, or `NO`. */
export class Data {
  private out = new Uint8Array(1024);
  private size: int = 0;
  /** How far it has looked */
  reached: int = 0;
  private objects: int = 0;
  private leaves: int = 0;
  private fractions: int = 0;

  constructor(private readonly text: Text) {}

  read(at: int): int {
    this.size = this.objects = this.leaves = this.fractions = 0;
    this.reached = at;
    return this.value(at, 0);
  }

  /** Brackets alone can be a pattern, and how arrays of fractions are laid out goes by where they are made. */
  isWorthIt(): boolean {
    return this.leaves > 0 && (this.objects > 0 || this.fractions === 0);
  }

  json(): string {
    const s = latin1(this.out.subarray(0, this.size));
    if (this.out.length > 65536) this.out = new Uint8Array(1024);
    return s;
  }

  private at(i: int): u8 {
    return i < this.text.bytes.length ? this.text.bytes[i] : 0;
  }

  private grow(): void {
    const more = new Uint8Array(this.out.length * 2);
    more.set(this.out);
    this.out = more;
  }

  private put(c: u8): void {
    if (this.size === this.out.length) this.grow();
    this.out[this.size++] = c;
  }

  private copy(from: int, to: int): int {
    for (let i = from; i < to; i++) this.put(this.at(i));
    return to;
  }

  /** Short integers with nothing but commas between them. Gives the place of the last comma, or `at`. */
  private integers(at: int): int {
    const bytes = this.text.bytes;
    let [comma, from] = [at, at];
    for (let i = at; i < bytes.length; i++) {
      if (isDigit(bytes[i])) continue;
      if (bytes[i] !== 44 || i === from || i - from > 9 || (i - from > 1 && bytes[from] === 48)) break;
      [comma, from] = [i, i + 1];
    }
    while (this.size + comma - at >= this.out.length) this.grow();
    this.out.set(bytes.subarray(at, comma), this.size);
    this.size += comma - at;
    this.leaves += comma - at;
    return comma;
  }

  private putWord(word: string): void {
    for (let i = 0; i < word.length; i++) this.put(word.charCodeAt(i) & 255);
  }

  private putUnit(unit: u16): void {
    this.putWord("\\u");
    for (let shift = 12; shift >= 0; shift -= 4) this.put(HEX.charCodeAt((unit >> shift) & 15) & 255);
  }

  /** The lexer has to see comments that can hold directives. */
  private spaces(from: int): int {
    let i = from;
    for (;;) {
      const c = this.at(i);
      if (c === 32 || c === 10 || c === 9 || c === 13) {
        i++;
      } else if (c === 47 && this.at(i + 1) === 47) {
        let j = i;
        while (this.at(j) !== 10 && this.at(j) !== 13 && isHarmless(this.at(j))) j++;
        if (!isHarmless(this.at(j))) return (this.reached = i);
        i = j;
      } else if (c === 47 && this.at(i + 1) === 42) {
        let j = i + 2;
        while (isHarmless(this.at(j)) && (this.at(j) !== 42 || this.at(j + 1) !== 47)) j++;
        if (this.at(j) !== 42) return (this.reached = i);
        i = j + 2;
      } else {
        return (this.reached = i);
      }
    }
  }

  private value(at: int, depth: int): int {
    const c = this.at(at);
    if (c === 123) return depth < DEEPEST ? this.object(at, depth + 1) : NO;
    if (c === 91) return depth < DEEPEST ? this.array(at, depth + 1) : NO;
    this.leaves++;
    if (c === 34 || c === 39 || c === 96) return this.string(at, c);
    if (isDigit(c) || c === 46) return this.number(at);
    if (c === 45) return (this.put(c), this.number(at + 1));
    if (c === 33) return this.word(at, this.at(at + 1) === 48 ? "!0" : "!1", this.at(at + 1) === 48 ? "true" : "false");
    const word = c === 116 ? "true" : c === 102 ? "false" : "null";
    return this.word(at, word, word);
  }

  /** What follows a value is a comma or a bracket, or it is no data. */
  private word(at: int, spelled: string, means: string): int {
    if (!this.text.units.flat.text.startsWith(spelled, at)) return NO;
    this.putWord(means);
    return at + spelled.length;
  }

  private digits(from: int): int {
    let i = from;
    while (isDigit(this.at(i))) i++;
    return i;
  }

  private number(at: int): int {
    let i = this.digits(at);
    if (this.at(at) === 48 && (this.at(at + 1) | 32) === 120) return this.hex(at + 2);
    if (i - at > 1 && this.at(at) === 48) return NO;
    if (i === at && (this.at(at) !== 46 || !isDigit(this.at(at + 1)))) return NO;
    if (i === at) this.put(48);
    this.copy(at, i);
    if (this.at(i) === 46 || (this.at(i) | 32) === 101 || i - at > 9) this.fractions++;
    if (this.at(i) === 46) {
      const end = this.digits(i + 1);
      if (end > i + 1) this.copy(i, end);
      i = end;
    }
    if ((this.at(i) | 32) !== 101) return i;
    const first = this.at(i + 1) === 43 || this.at(i + 1) === 45 ? i + 2 : i + 1, end = this.digits(first);
    return end === first ? NO : this.copy(i, end);
  }

  private hex(from: int): int {
    let i = from;
    while (isHex(this.at(i))) i++;
    if (i === from || i - from > 12) return NO;
    if (i - from > 7) this.fractions++;
    this.putWord(String(parseInt(this.text.units.slice(from, i), 16)));
    return i;
  }

  private string(at: int, quote: u8): int {
    this.put(34);
    for (let i = at + 1; ; i++) {
      const c = this.at(i);
      if (c === quote) return (this.put(34), i + 1);
      if (c === 92) {
        i = this.escape(i + 1);
        if (i === NO) return NO;
      } else if (c === 34) {
        this.putWord('\\"');
      } else if (c >= 32 && c < 128) {
        if (c === 36 && quote === 96 && this.at(i + 1) === 123) return NO;
        this.put(c);
      } else {
        if (i >= this.text.length || c === 13 || (c === 10 && quote !== 96)) return NO;
        this.putUnit(this.text.units.at(i));
      }
    }
  }

  /** Gives the place of its last character. */
  private escape(at: int): int {
    const c = this.at(at);
    if (c === 120 || c === 117) {
      const end = at + (c === 120 ? 2 : 4);
      for (let i = at + 1; i <= end; i++) if (!isHex(this.at(i))) return NO;
      this.putWord(c === 120 ? "\\u00" : "\\u");
      return this.copy(at + 1, end + 1) - 1;
    }
    if (c === 48 && !isDigit(this.at(at + 1))) this.putUnit(0);
    else if (c === 118) this.putUnit(11);
    else if (c === 39 || c === 96 || c === 36) this.put(c);
    else if ('"\\/bfnrt'.includes(String.fromCharCode(c))) this.copy(at - 1, at + 1);
    else return NO;
    return at;
  }

  private array(at: int, depth: int): int {
    this.put(91);
    let i = this.spaces(at + 1);
    while (this.at(i) !== 93) {
      const comma = isDigit(this.at(i)) ? this.integers(i) : i;
      i = comma > i ? comma : this.value(i, depth);
      if (i === NO) return NO;
      i = this.spaces(i);
      if (this.at(i) === 93) break;
      if (this.at(i) !== 44) return NO;
      i = this.spaces(i + 1);
      if (this.at(i) !== 93) this.put(44);
    }
    this.put(93);
    return i + 1;
  }

  /** `__proto__` means something else in a literal. */
  private key(at: int): int {
    const c = this.at(at), isQuoted = c === 34 || c === 39, from = isQuoted ? at + 1 : at;
    if (this.text.units.flat.text.startsWith("__proto__", from)) return NO;
    if (isQuoted) {
      const end = this.string(at, c);
      for (let i = at; i < end; i++) if (this.at(i) === 92) return NO;
      return end;
    }
    let i = at;
    while (isInName(this.at(i))) i++;
    if (i === at || (isDigit(c) && (this.digits(at) !== i || i - at > 15 || (c === 48 && i - at > 1)))) return NO;
    this.put(34);
    this.copy(at, i);
    this.put(34);
    return i;
  }

  private object(at: int, depth: int): int {
    this.objects++;
    this.put(123);
    let i = this.spaces(at + 1);
    while (this.at(i) !== 125) {
      i = this.key(i);
      if (i === NO) return NO;
      i = this.spaces(i);
      if (this.at(i) !== 58) return NO;
      this.put(58);
      i = this.value(this.spaces(i + 1), depth);
      if (i === NO) return NO;
      i = this.spaces(i);
      if (this.at(i) === 125) break;
      if (this.at(i) !== 44) return NO;
      i = this.spaces(i + 1);
      if (this.at(i) !== 125) this.put(44);
    }
    this.put(125);
    return i + 1;
  }
}
