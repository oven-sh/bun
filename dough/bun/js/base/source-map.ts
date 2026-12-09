// The mappings of what is being printed, from sourcemap/Chunk.rs and LineOffsetTable.rs
import { ch } from "dough";
import { Vec8, wtf8SequenceLength } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { indexOfNewlineOrNonAscii } from "../../rust/search.ts";
import { VLQ_MAX_IN_BYTES, storeVlq } from "../../sourcemap/vlq.ts";
import { decodeOr } from "./text.ts";

const ALL_ASCII = 0x7fffffff;
const isNewline = (c: i32): boolean => c === 0x0d || c === 0x0a || c === 0x2028 || c === 0x2029;

class Lines implements Value {
  readonly starts: u32[] = [];
  readonly firstNonAscii: u32[] = [];
  /** Where in `columns` those of a line begin */
  readonly firstColumn: u32[] = [0];
  readonly columns: i32[] = [];

  private add(start: u32, firstNonAscii: u32): void {
    this.starts.push(start);
    this.firstNonAscii.push(firstNonAscii);
    this.firstColumn.push(this.columns.length);
  }

  read(contents: Uint8Array): void {
    let column = 0;
    let first: u32 = ALL_ASCII;
    let columnOffset = 0;
    let start = 0;
    for (let i = 0; i < contents.length;) {
      const width = wtf8SequenceLength(contents[i]);
      const after = Math.min(i + width, contents.length);
      const c = width === 1 ? contents[i] : decodeOr(contents.subarray(i, after), width, 0);
      if (column === 0) start = i;
      if (c > 0x7f && first === ALL_ASCII) first = columnOffset = i - start;
      if (first !== ALL_ASCII) {
        for (; columnOffset <= i - start; columnOffset++) this.columns.push(column);
        if (c >= 14 && c <= 127) {
          const end = indexOfNewlineOrNonAscii(contents, after);
          for (column++, i++; i < end; i++) this.columns.push(column++);
          columnOffset = end - start;
          continue;
        }
      } else if (c >= 14) {
        const end = indexOfNewlineOrNonAscii(contents, after);
        column += end - i;
        i = end;
        continue;
      }
      if (!isNewline(c) || (c === 0x0d && after < contents.length && contents[after] === 0x0a)) {
        column += c > 0xffff ? 2 : 1;
      } else {
        this.add(start, first);
        column = columnOffset = start = 0;
        first = ALL_ASCII;
      }
      i = after;
    }
    if (column === 0) start = contents.length;
    if (first !== ALL_ASCII) for (; columnOffset <= contents.length - start; columnOffset++) this.columns.push(column);
    this.add(start, first);
  }

  find(loc: u32, hint: u32): int {
    const count = this.starts.length;
    if (hint < count && this.starts[hint] <= loc) {
      for (let next = hint + 1; next <= hint + 3; next++) if (next >= count || loc < this.starts[next]) return next - 1;
    }
    let low = 0;
    for (let high = count; low < high;) {
      const middle = (low + high) >>> 1;
      if (this.starts[middle] <= loc) low = middle + 1;
      else high = middle;
    }
    return low - 1;
  }

  columnAt(line: u32, offset: int): int {
    const isWide = offset >= this.firstNonAscii[line] && this.firstColumn[line + 1] > this.firstColumn[line];
    return isWide ? this.columns[this.firstColumn[line] + offset - this.firstNonAscii[line]] : offset;
  }
}

export class SourceMapBuilder {
  private readonly mappings = new Vec8();
  private readonly lines = new Lines();
  private seen: usize = 0;
  private column: int = 0;
  private lastLoc: i32 = -1;
  private lastColumn: int = 0;
  private lastOriginalLine: int = 0;
  private lastOriginalColumn: int = 0;
  private hasMappings = false;
  private doesLineStartWithMapping = false;

  constructor(private readonly contents: Bytes) {}

  private append(column: int, originalLine: int, originalColumn: int): void {
    if (this.mappings.length > 0 && this.mappings.last() !== ch(";")) this.mappings.push(ch(","));
    const room = this.mappings.spare(1 + 3 * VLQ_MAX_IN_BYTES);
    let at = storeVlq(room, 0, (column - this.lastColumn) | 0);
    room[at] = ch("A");
    at = storeVlq(room, at + 1, (originalLine - this.lastOriginalLine) | 0);
    this.mappings.commit(storeVlq(room, at, (originalColumn - this.lastOriginalColumn) | 0));
    this.lastColumn = column;
    this.lastOriginalLine = originalLine;
    this.lastOriginalColumn = originalColumn;
    this.hasMappings = true;
  }

  private coverLine(): void {
    if (!this.doesLineStartWithMapping && this.hasMappings) this.append(0, this.lastOriginalLine, this.lastOriginalColumn);
  }

  private catchUp(output: Uint8Array): void {
    const from = this.seen;
    this.seen = output.length;
    for (let i = from; i < output.length;) {
      const width = wtf8SequenceLength(output[i]);
      const c = width === 1 ? output[i] : decodeOr(output.subarray(i), width, 0xfffd);
      i += width;
      if (c >= 14 && c <= 127) {
        const end = indexOfNewlineOrNonAscii(output, i);
        this.column += end - i + 1;
        i = end;
      } else if (!isNewline(c)) {
        this.column += c > 0xffff ? 2 : 1;
      } else if (c !== 0x0d || i + 1 >= output.length || output[i + 1] !== 0x0a) {
        this.coverLine();
        this.lastColumn = this.column = 0;
        this.mappings.push(ch(";"));
        this.doesLineStartWithMapping = false;
      }
    }
  }

  add(loc: i32, output: Uint8Array): void {
    if (loc === this.lastLoc || loc < 0) return;
    this.lastLoc = loc;
    if (this.lines.starts.length === 0) this.lines.read(this.contents);
    const line = Math.max(this.lines.find(loc, this.lastOriginalLine as u32), 0);
    const column = this.lines.columnAt(line, loc - this.lines.starts[line]);
    this.catchUp(output);
    if (this.column > 0) this.coverLine();
    this.append(this.column, line, Math.max(column, 0));
    this.doesLineStartWithMapping = true;
  }

  finish(output: Uint8Array): View<Uint8Array> {
    this.catchUp(output);
    return this.mappings.view();
  }
}
