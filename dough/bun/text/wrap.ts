// Bun.wrapAnsi, from wrapAnsi.cpp
import { ch, hasRoomFor, TextBuilder, withUnits } from "dough";
import { closeCodeOf, consumeAnsi, ESC, indexOfEscape, isEscape } from "./ansi.ts";
import { tables, widthOf } from "./graphemes.ts";
import { codePointAt, made } from "./units.ts";
import type { Units } from "./units.ts";
import { visibleWidth } from "./width.ts";

const SPACE = ch(" ");
const TAB = ch("\t");

export class Wrapping implements Value {
  constructor(
    readonly columns: int,
    readonly isHard: boolean,
    readonly keepsWords: boolean,
    readonly trims: boolean,
    readonly isAmbiguousWide: boolean,
  ) {}
}

/** An escape sequence is opaque: a space in it does not separate words. */
function endOfWord<A extends Units>(s: A, start: usize): usize {
  let i = start;
  while (i < s.length && s[i] !== SPACE) i = isEscape(s[i]) ? consumeAnsi(s, i) : i + 1;
  return i;
}

/** Whether the width of a row grows by that of the word. `before` is what the row ends with. */
function addsUp<A extends Units>(word: A, followsSpace: boolean, before: u16): boolean {
  const first = consumeAnsi(word, 0);
  if (first >= word.length) return true;
  if (!followsSpace) return before < 0x80 && word[first] < 0x80;
  if (word[first] < 0x80) return true;
  return (tables().decision(tables().classify(SPACE), tables().classify(codePointAt(word, first)), 0) & 1) !== 0;
}

class Row implements Value {
  /** As far as spaces have been removed */
  private scanned: usize;
  private isTrimmed = false;

  constructor(
    readonly start: usize,
    public end: usize,
    readonly beginsLine: boolean,
  ) {
    this.scanned = start;
  }

  /** It says how many columns that were. */
  trimStart<A extends Units>(all: A): usize {
    if (this.isTrimmed) return 0;
    const s = all.subarray(0, this.end);
    let read = this.scanned;
    let write = read;
    let removed = 0;
    while (read < s.length && !this.isTrimmed) {
      if (isEscape(s[read])) {
        const after = consumeAnsi(s, read);
        s.copyWithin(write, read, after);
        write += after - read;
        read = after;
      } else if (s[read] === SPACE || s[read] === TAB) {
        if (s[read++] === SPACE) removed++;
      } else {
        this.isTrimmed = true;
      }
    }
    if (write === read) this.scanned = write;
    else {
      s.copyWithin(write, read);
      this.scanned = this.end = write + s.length - read;
    }
    return removed;
  }

  /** Behind the last word that can be seen only the spaces go. */
  trimEnd<A extends Units>(all: A, isAmbiguousWide: boolean): void {
    const s = all.subarray(0, this.end);
    let write = this.start;
    for (let start = this.start; start <= s.length;) {
      const end = endOfWord(s, start);
      if (visibleWidth(s.subarray(start, end), isAmbiguousWide) > 0) write = end;
      start = end + 1;
    }
    for (let read = write; read < s.length;) {
      const after = isEscape(s[read]) ? consumeAnsi(s, read) : read + 1;
      if (s[read] !== SPACE) {
        s.copyWithin(write, read, after);
        write += after - read;
      }
      read = after;
    }
    this.end = write;
  }
}

/** The rows follow each other in `all`, which has room for the whole text. */
class Rows<A extends Units> implements Value {
  readonly list: Row[] = [];
  private width: int = 0;
  private isWidthKnown = true;
  private firstOfLine: int = 0;
  mostInLine: int = 0;
  longest: int = 0;

  constructor(
    readonly all: A,
    private readonly how: Wrapping,
  ) {}

  private get last(): int {
    return this.list.length - 1;
  }

  private begin(beginsLine: boolean = false): void {
    const end = this.list.length === 0 ? 0 : this.list[this.last].end;
    if (beginsLine) this.firstOfLine = this.list.length;
    this.list.push(new Row(end, end, beginsLine));
    this.mostInLine = Math.max(this.mostInLine, this.list.length - this.firstOfLine);
  }

  private endAt(end: usize): void {
    this.list[this.last].end = end;
    this.longest = Math.max(this.longest, end - this.list[this.last].start);
  }

  private add<B extends Units>(part: B): void {
    this.all.set(part, this.list[this.last].end);
    this.endAt(this.list[this.last].end + part.length);
  }

  private measured(): int {
    return visibleWidth(this.all.subarray(this.list[this.last].start, this.list[this.last].end), this.how.isAmbiguousWide);
  }

  private breakUp<B extends Units>(word: B): void {
    const { columns, isAmbiguousWide } = this.how;
    let width = this.measured();
    this.isWidthKnown = false;
    for (let i = 0; i < word.length;) {
      if (isEscape(word[i])) {
        const after = consumeAnsi(word, i);
        this.add(word.subarray(i, after));
        i = after;
        continue;
      }
      const c = codePointAt(word, i);
      const more = widthOf(tables().classify(c), isAmbiguousWide);
      if (width + more > columns) {
        this.begin();
        width = 0;
      }
      this.add(word.subarray(i, (i += c > 0xffff ? 2 : 1)));
      width += more;
      if (width === columns && i < word.length) {
        this.begin();
        width = 0;
      }
    }
    const { start, end, beginsLine } = this.list[this.last];
    if (width > 0 || start === end || beginsLine) return;
    this.list.length = this.last;
    this.endAt(end);
  }

  private place<B extends Units>(word: B, isFirst: boolean): void {
    const { columns, isHard, keepsWords, trims, isAmbiguousWide } = this.how;
    if (trims) this.width = Math.max(this.width - this.list[this.last].trimStart(this.all), 0);
    let used = this.isWidthKnown ? this.width : this.measured();
    let followsSpace = true;
    let before: u16 = SPACE;
    if (!isFirst) {
      if (used >= columns && (!keepsWords || !trims)) {
        this.begin();
        used = 0;
      }
      const { start, end } = this.list[this.last];
      if (used > 0 || !trims) {
        this.all[end] = SPACE;
        this.endAt(end + 1);
        used++;
      } else if (end > start) {
        followsSpace = false;
        before = this.all[end - 1];
      }
    }
    const width = visibleWidth(word, isAmbiguousWide);
    if (isHard && width > columns) {
      const left = Math.max(columns - used, 0);
      if (Math.trunc((width - 1) / columns) < 1 + Math.trunc((width - left - 1) / columns)) this.begin();
      return this.breakUp(word);
    }
    if (used + width > columns && used > 0 && width > 0) {
      if (!keepsWords && used < columns) return this.breakUp(word);
      this.begin();
      used = 0;
    }
    if (used + width > columns && !keepsWords) return this.breakUp(word);
    this.add(word);
    this.width = used + width;
    this.isWidthKnown = addsUp(word, followsSpace, before);
  }

  addLine<B extends Units>(line: B): void {
    this.begin(true);
    const first = this.last;
    let blank = 0;
    while (blank < line.length && (line[blank] === SPACE || line[blank] === TAB)) blank++;
    if (this.how.trims && blank === line.length) return;
    this.width = 0;
    this.isWidthKnown = true;
    for (let start = 0; start <= line.length;) {
      const end = endOfWord(line, start);
      this.place(line.subarray(start, end), start === 0);
      start = end + 1;
    }
    if (this.how.trims) for (let i = first; i < this.list.length; i++) this.list[i].trimEnd(this.all, this.how.isAmbiguousWide);
  }
}

/** What has to be closed at the end of a row, and opened again. */
class Style implements Value {
  code: u32 = 0;
  /** Where `params;URI` of a hyperlink is, if these differ */
  linkStart: usize = 0;
  linkEnd: usize = 0;

  private readCode<A extends Units>(parameters: A): void {
    let code: u32 = 0;
    for (const c of parameters) {
      if (c === ch("m")) this.code = code;
      if (c < ch("0") || c > ch("9")) return;
      code = (code * 10 + c - ch("0")) >>> 0;
    }
  }

  private readLink<A extends Units>(s: A, from: usize, to: usize): void {
    if (to - from < 2 || s[from] !== ch("8") || s[from + 1] !== ch(";")) return;
    let uri = from + 2;
    while (uri < to && s[uri] !== ch(";")) uri++;
    if (uri === to) return;
    this.linkStart = from + 2;
    this.linkEnd = uri + 1 === to ? from + 2 : to;
  }

  /** Where the one sequence that starts there ends. */
  read<A extends Units>(s: A, start: usize): usize {
    let kind: int = s[start];
    let body = start + 1;
    if (kind === ESC) {
      if (body === s.length) return body;
      const next = s[body++];
      if (next >= 0x20 && next <= 0x2f) return body < s.length && s[body] !== ESC ? body + 1 : body;
      if (next < 0x30 || next > 0x7e) return start + 1;
      kind = next + 0x40;
      if (!isEscape(kind)) return body;
    } else if (!isEscape(s[start])) {
      return body;
    }
    let i = body;
    const isAborted = (): boolean => s[i] === ESC || s[i] === 0x18 || s[i] === 0x1a || s[i] === 0x9c;
    if (kind === 0x9b) {
      while (i < s.length && !isAborted() && (s[i] < 0x40 || s[i] > 0x7e)) i++;
      const end = i < s.length && s[i] !== ESC ? i + 1 : i;
      this.readCode(s.subarray(body, end));
      return end;
    }
    while (i < s.length && !isAborted() && !(kind === 0x9d && s[i] === 7)) i++;
    if (i === s.length) return i;
    const endsWithBackslash = s[i] === ESC && i + 1 < s.length && s[i + 1] === ch("\\");
    if (kind === 0x9d && (endsWithBackslash || s[i] === 7 || s[i] === 0x9c)) this.readLink(s, body, i);
    return endsWithBackslash ? i + 2 : s[i] === ESC ? i : i + 1;
  }
}

function joined<A extends Units>(all: A, rows: Row[], most: int): string | null {
  const text = made(all, all.length, units => units.set(all));
  const out = new TextBuilder();
  let style = new Style();
  for (let i = 0; i < rows.length && out.length <= most; i++) {
    const { start, end, beginsLine } = rows[i];
    const close = closeCodeOf(style.code);
    if (beginsLine) {
      style = new Style();
      if (i > 0) out.addCode(ch("\n"));
    } else {
      if (style.linkEnd > style.linkStart) out.add("\x1b]8;;\x07");
      out.add(close === 0 ? "\n" : "\x1b[" + close + "m\n\x1b[" + style.code + "m");
      if (style.linkEnd > style.linkStart) out.add("\x1b]8;" + text.slice(style.linkStart, style.linkEnd) + "\x07");
    }
    const s = all.subarray(0, end);
    for (let at = indexOfEscape(s, start); at < end;) at = indexOfEscape(s, style.read(s, at));
    out.addPart(text, start, end);
  }
  return out.length > most ? null : out.finish();
}

function wrapped<A extends Units>(s: A, room: Own<A>, how: Wrapping, most: int): string | null {
  const rows = new Rows<A>(room, how);
  for (let start = 0; start <= s.length;) {
    let end = start;
    while (end < s.length && s[end] !== ch("\n") && s[end] !== ch("\r")) end++;
    rows.addLine(s.subarray(start, end));
    start = end + 1 < s.length && s[end] === ch("\r") && s[end + 1] === ch("\n") ? end + 2 : end + 1;
  }
  const isTooMuch = rows.mostInLine * 32 > most || rows.longest * (s instanceof Uint8Array ? 1 : 2) > most;
  return isTooMuch ? null : joined(rows.all, rows.list, most);
}

/** Null if that would be longer than `most`. */
export function wrapAnsi(text: string, how: Wrapping, most: int): string | null {
  if (how.columns === 0 || text.length === 0) return text;
  if (!hasRoomFor(text.length * 128)) return null;
  return withUnits(
    text,
    s => wrapped<Uint8Array>(s, new Uint8Array(s.length), how, most),
    s => wrapped<Uint16Array>(s, new Uint16Array(s.length), how, most),
  );
}
