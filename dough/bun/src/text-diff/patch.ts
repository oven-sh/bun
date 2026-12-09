"use on demand";
import { countUnit } from "../../rust/alike.ts";
import { Buf, countChar, repeated, stripPrefixBytes, stripSuffixBytes } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, endsWithText, isAsciiAlphanumeric, isSame, startsWithText } from "../../rust/bytes.ts";
import { Ref, caught, holdsFor } from "../../rust/core.ts";
import { Formatter, formatted } from "../../rust/formatting.ts";
import { checkedAddI32, checkedMulI32, usizeOfInt, wrappingPowU64 } from "../../rust/integers.ts";
import { ThrownUsize, allFrom, anyFrom } from "../../rust/lists.ts";
import { storedAll } from "../../rust/pointers.ts";
import { Records } from "../../rust/records.ts";
import { debugText } from "../../rust/texts.ts";
import { type SliceOf, Vec, isSameList, partitionPoint, pinned, roomy } from "../../rust/vec.ts";
import { bitOf, ch, int, letters, load16, store16, subarray, u64, wrapU64 } from "dough";
import { resultUnwrapOrOom_VecU16ToUTF16Error } from "../bun-core/global.ts";
import { u16FromU8, u16IndexOfUnit, u16Units, u8FromU8, u8IndexOfUnit, u8Units } from "../bun-core/index.ts";
import { toUtf16AllocForReal } from "../bun-core/string/immutable.ts";
import { ThrownToUTF16Error } from "../bun-core/string/immutable/unicode.ts";
import { isJsLineTerminator, isJsWhitespace } from "../bun-core/string/immutable/whitespace.ts";
import { encodedSliceFmt } from "../bun-core/string/index.ts";
import { architectureEq, behaviorEq } from "../common/answers.ts";
import { OF_TEXT_TABLE, QUOTE_TABLE, WITHOUT_CR_TABLE } from "../common/tables.ts";
import { Split as IterSplit } from "../model/core/slice/iter.ts";
import { EncodedSlice } from "../model/core/string.ts";
import { Split as TextDiffTokensSplit, is, lineStart, lineStart_U8, splitCount } from "./tokens.ts";
import { hashWithSeed } from "../wyhash/index.ts";

/** A start is the first line of the range, from 1. If the range is empty, it is the line after it. */
export class PatchHunk<Line_> implements Value {
  constructor(
    public oldStart: usize,
    public oldLines: usize,
    public newStart: usize,
    public newLines: usize,
    readonly lines: Inline<Pinned<Vec<Line_>>>,
  ) {}

  moved(): PatchHunk<Line_> {
    return new PatchHunk<Line_>(this.oldStart, this.oldLines, this.newStart, this.newLines, this.lines.moved());
  }

  become(this: Pinned<PatchHunk<Line_>>, other: PatchHunk<Line_>): void {
    this.oldStart = other.oldStart;
    this.oldLines = other.oldLines;
    this.newStart = other.newStart;
    this.newLines = other.newLines;
    this.lines.become(other.lines);
  }
}

export const NO_NEWLINE: Bytes = bytesOf("\\ No newline at end of file");

export const enum LineKind {
  /** ` `, `-` or `+`, and the place of the line without its `\n`: in the old text for `-`, else in the new one. */
  Text,
  NoNewline,
}
export type Line =
  { readonly kind: LineKind.Text; readonly first: u8; readonly second: [usize, usize] } | { readonly kind: LineKind.NoNewline };

const ESCAPES: Lasting<[u8, u8][]> = [
  [7, ch("a")],
  [8, ch("b")],
  [9, ch("t")],
  [10, ch("n")],
  [11, ch("v")],
  [12, ch("f")],
  [13, ch("r")],
  [ch('"'), ch('"')],
  [ch("\\"), ch("\\")],
];

/** As Git and GNU diff quote a file name in UTF-8. The result is ASCII. */
export function quote(name: Bytes): Buf {
  const isPadded = startsWithText(name, " ") || endsWithText(name, " ");
  if (!isPadded && name.every(x => x >= 32 && x <= 126 && !(x === 34 || x === 92))) return Buf.of(name);
  const out = pinned(Buf.of(QUOTE_TABLE));
  for (const byte of name) {
    if (byte >= 32 && byte <= 126 && !(byte === 34 || byte === 92)) {
      out.push(byte);
    } else {
      let found: [u8, u8] | null = null;
      for (const item of ESCAPES) {
        if (item[0] === byte) {
          found = item;
          break;
        }
      }
      if (found !== null) {
        const letter = found[1];
        out.pushAll(ch("\\"), letter);
      } else {
        const how = Formatter.with(1761607712, 3, null);
        out.push(92);
        out.addText(how.number(byte.toString(8)));
      }
    }
  }
  out.push(ch('"'));
  return out.moved();
}

export class FilePatch implements Value {
  constructor(
    public index: Pinned<Vec<u16>> | null,
    public oldFileName: Pinned<Vec<u16>> | null,
    public oldHeader: Pinned<Vec<u16>> | null,
    public newFileName: Pinned<Vec<u16>> | null,
    public newHeader: Pinned<Vec<u16>> | null,
    public oldMode: Pinned<Vec<u16>> | null,
    public newMode: Pinned<Vec<u16>> | null,
    public isGit: boolean,
    public isRename: boolean,
    public isCopy: boolean,
    public isCreate: boolean,
    public isDelete: boolean,
    public isBinary: boolean,
    /** The patch was trimmed. Its last lines include a `\r` that has to be appended to it. */
    public lostCr: boolean,
    /** A line is its place in the patch. */
    readonly hunks: Inline<Pinned<Records<PatchHunk<[usize, usize]>>>>,
  ) {}

  moved(): FilePatch {
    return new FilePatch(
      this.index,
      this.oldFileName,
      this.oldHeader,
      this.newFileName,
      this.newHeader,
      this.oldMode,
      this.newMode,
      this.isGit,
      this.isRename,
      this.isCopy,
      this.isCreate,
      this.isDelete,
      this.isBinary,
      this.lostCr,
      this.hunks.moved(),
    );
  }

  become(this: Pinned<FilePatch>, other: FilePatch): void {
    this.index = other.index;
    this.oldFileName = other.oldFileName;
    this.oldHeader = other.oldHeader;
    this.newFileName = other.newFileName;
    this.newHeader = other.newHeader;
    this.oldMode = other.oldMode;
    this.newMode = other.newMode;
    this.isGit = other.isGit;
    this.isRename = other.isRename;
    this.isCopy = other.isCopy;
    this.isCreate = other.isCreate;
    this.isDelete = other.isDelete;
    this.isBinary = other.isBinary;
    this.lostCr = other.lostCr;
    this.hunks.become(other.hunks);
  }

  static default(): FilePatch {
    "use inline";
    return new FilePatch(
      /* index */ null,
      /* oldFileName */ null,
      /* oldHeader */ null,
      /* newFileName */ null,
      /* newHeader */ null,
      /* oldMode */ null,
      /* newMode */ null,
      /* isGit */ false,
      /* isRename */ false,
      /* isCopy */ false,
      /* isCreate */ false,
      /* isDelete */ false,
      /* isBinary */ false,
      /* lostCr */ false,
      /* hunks */ new Records<PatchHunk<[usize, usize]>>(),
    );
  }

  isEmpty(this: Pinned<FilePatch>): boolean {
    "use inline";
    return !this.isGit && this.index === null && this.oldFileName === null && this.hunks.length === 0;
  }

  readGitExtendedHeader(this: Pinned<FilePatch>, line: Lasting<u16[]>): void {
    const name = (prefix: Bytes, side: u8): Pinned<Vec<u16>> | null => {
      const text = strip(line, prefix);
      if (text === null) return null;
      const name2 = splitWhile(text, unit => !isJsLineTerminator(unit))[0];
      const all = pinned(new Vec<u16>());
      all.pushAll(side, 47);
      all.add(unquoteIfQuoted(name2).all());
      return all;
    };
    const name2 = name(letters("rename from "), ch("a"));
    if (name2 !== null) {
      this.oldFileName = name2 as Pinned<Vec<u16>> | null;
      this.isRename = true;
      return;
    }
    const name3 = name(letters("rename to "), ch("b"));
    if (name3 !== null) {
      this.newFileName = name3 as Pinned<Vec<u16>> | null;
      this.isRename = true;
      return;
    }
    const name4 = name(letters("copy from "), ch("a"));
    if (name4 !== null) {
      this.oldFileName = name4 as Pinned<Vec<u16>> | null;
      this.isCopy = true;
      return;
    }
    const name5 = name(letters("copy to "), ch("b"));
    if (name5 !== null) {
      this.newFileName = name5 as Pinned<Vec<u16>> | null;
      this.isCopy = true;
      return;
    }
    const f = (prefix: Bytes): Pinned<Vec<u16>> | null => {
      const text = strip(line, prefix);
      if (text === null) return null;
      const digits = splitWhile(text, patchIsDigit)[0];
      return digits.length !== 0 ? widen(digits) : null;
    };
    const mode = f(letters("new file mode "));
    if (mode !== null) {
      this.newMode = mode as Pinned<Vec<u16>> | null;
      this.isCreate = true;
      return;
    }
    const f2 = (prefix: Bytes): Pinned<Vec<u16>> | null => {
      const text = strip(line, prefix);
      if (text === null) return null;
      const digits = splitWhile(text, patchIsDigit)[0];
      return digits.length !== 0 ? widen(digits) : null;
    };
    const mode2 = f2(letters("deleted file mode "));
    if (mode2 !== null) {
      this.oldMode = mode2 as Pinned<Vec<u16>> | null;
      this.isDelete = true;
      return;
    }
    const f3 = (prefix: Bytes): Pinned<Vec<u16>> | null => {
      const text = strip(line, prefix);
      if (text === null) return null;
      const digits = splitWhile(text, patchIsDigit)[0];
      return digits.length !== 0 ? widen(digits) : null;
    };
    const mode3 = f3(letters("old mode "));
    if (mode3 !== null) {
      this.oldMode = mode3 as Pinned<Vec<u16>> | null;
      return;
    }
    const f4 = (prefix: Bytes): Pinned<Vec<u16>> | null => {
      const text = strip(line, prefix);
      if (text === null) return null;
      const digits = splitWhile(text, patchIsDigit)[0];
      return digits.length !== 0 ? widen(digits) : null;
    };
    const mode4 = f4(letters("new mode "));
    if (mode4 !== null) {
      this.newMode = mode4 as Pinned<Vec<u16>> | null;
      return;
    }
    if (strip(line, letters("Binary files ")) !== null || strip(line, letters("GIT binary patch")) !== null) this.isBinary = true;
  }

  readGitExtendedHeaderU8(this: Pinned<FilePatch>, line: Bytes): void {
    const name = (prefix: Bytes, side: u8): Pinned<Vec<u16>> | null => {
      const text = strip_U8(line, prefix);
      if (text === null) return null;
      const name2 = splitWhile2(text, unit => !isJsLineTerminator(unit))[0];
      const all = pinned(new Vec<u16>());
      all.pushAll(side, 47);
      all.add(unquoteIfQuoted_U8(name2).all());
      return all;
    };
    const name2 = name(letters("rename from "), ch("a"));
    if (name2 !== null) {
      this.oldFileName = name2 as Pinned<Vec<u16>> | null;
      this.isRename = true;
      return;
    }
    const name3 = name(letters("rename to "), ch("b"));
    if (name3 !== null) {
      this.newFileName = name3 as Pinned<Vec<u16>> | null;
      this.isRename = true;
      return;
    }
    const name4 = name(letters("copy from "), ch("a"));
    if (name4 !== null) {
      this.oldFileName = name4 as Pinned<Vec<u16>> | null;
      this.isCopy = true;
      return;
    }
    const name5 = name(letters("copy to "), ch("b"));
    if (name5 !== null) {
      this.newFileName = name5 as Pinned<Vec<u16>> | null;
      this.isCopy = true;
      return;
    }
    const f = (prefix: Bytes): Pinned<Vec<u16>> | null => {
      const text = strip_U8(line, prefix);
      if (text === null) return null;
      const digits = splitWhile2(text, patchIsDigit)[0];
      return digits.length !== 0 ? widen(digits) : null;
    };
    const mode = f(letters("new file mode "));
    if (mode !== null) {
      this.newMode = mode as Pinned<Vec<u16>> | null;
      this.isCreate = true;
      return;
    }
    const f2 = (prefix: Bytes): Pinned<Vec<u16>> | null => {
      const text = strip_U8(line, prefix);
      if (text === null) return null;
      const digits = splitWhile2(text, patchIsDigit)[0];
      return digits.length !== 0 ? widen(digits) : null;
    };
    const mode2 = f2(letters("deleted file mode "));
    if (mode2 !== null) {
      this.oldMode = mode2 as Pinned<Vec<u16>> | null;
      this.isDelete = true;
      return;
    }
    const f3 = (prefix: Bytes): Pinned<Vec<u16>> | null => {
      const text = strip_U8(line, prefix);
      if (text === null) return null;
      const digits = splitWhile2(text, patchIsDigit)[0];
      return digits.length !== 0 ? widen(digits) : null;
    };
    const mode3 = f3(letters("old mode "));
    if (mode3 !== null) {
      this.oldMode = mode3 as Pinned<Vec<u16>> | null;
      return;
    }
    const f4 = (prefix: Bytes): Pinned<Vec<u16>> | null => {
      const text = strip_U8(line, prefix);
      if (text === null) return null;
      const digits = splitWhile2(text, patchIsDigit)[0];
      return digits.length !== 0 ? widen(digits) : null;
    };
    const mode4 = f4(letters("new mode "));
    if (mode4 !== null) {
      this.newMode = mode4 as Pinned<Vec<u16>> | null;
      return;
    }
    if (strip_U8(line, letters("Binary files ")) !== null || strip_U8(line, letters("GIT binary patch")) !== null) this.isBinary = true;
  }

  readFileHeader(this: Pinned<FilePatch>, line: Lasting<u16[]>): void {
    const tab: u16 = 9;
    const fields = pinned(new IterSplit<u16, Lasting<u16[]>>(trim(subarray(line, 3)), given => architectureEq(given, tab), false));
    const x = fields.next();
    const name: Lasting<u16[]> = x !== null ? x : [];
    const fieldsX = fields.next();
    const header = widen(trim(fieldsX !== null ? fieldsX : []));
    let name2: Pinned<Vec<u16>>;
    if (is<u16>(name.length > 0 ? name[0] : null, ch('"'), u16FromU8)) {
      name2 = unquoteIfQuoted(name);
    } else {
      const unescaped = pinned(roomy<u16>(name.length));
      let rest = name;
      while (rest.length > 0) {
        const unit = rest[0];
        const after = subarray(rest, 1);
        unescaped.push(unit);
        const restStrip = strip(rest, letters("\\\\"));
        rest = restStrip !== null ? restStrip : after;
      }
      name2 = unescaped;
    }
    if (is<u16>(line.length > 0 ? line[0] : null, ch("-"), u16FromU8)) {
      this.oldFileName = name2;
      this.oldHeader = header;
      return;
    }
    this.newFileName = name2;
    this.newHeader = header;
  }

  readFileHeaderU8(this: Pinned<FilePatch>, line: Bytes): void {
    const tab: u8 = 9;
    const fields = pinned(new IterSplit<u8, Bytes>(trim_U8(cut(line, 3)), given => behaviorEq(given, tab), false));
    const name = fields.next_2() ?? NOTHING;
    const header = pinned(widen(trim_U8(fields.next_2() ?? NOTHING)));
    let name2: Pinned<Vec<u16>>;
    if (is<u8>(name.length > 0 ? name[0] : null, ch('"'), u8FromU8)) {
      name2 = unquoteIfQuoted_U8(name);
    } else {
      const unescaped = pinned(roomy<u16>(name.length));
      let rest = name;
      while (rest.length > 0) {
        const unit = rest[0];
        const after = cut(rest, 1);
        unescaped.push(unit);
        rest = strip_U8(rest, letters("\\\\")) ?? after;
      }
      name2 = unescaped;
    }
    if (is<u8>(line.length > 0 ? line[0] : null, ch("-"), u8FromU8)) {
      this.oldFileName = name2;
      this.oldHeader = header;
      return;
    }
    this.newFileName = name2;
    this.newHeader = header;
  }
}

/** `at` is the line of the hunk's header, from 1. */
const enum ParseErrorKind {
  MissingFileHeader,
  InvalidHunkHeader,
  InvalidLine,
  AddedCount,
  RemovedCount,
  ExtraLines,
}
type ParseError =
  | { readonly kind: ParseErrorKind.MissingFileHeader; readonly marker: string; readonly name: Pinned<Vec<u16>> }
  | { readonly kind: ParseErrorKind.InvalidHunkHeader; readonly at: usize }
  | { readonly kind: ParseErrorKind.InvalidLine; readonly at: usize; readonly line: Pinned<Vec<u16>> }
  | { readonly kind: ParseErrorKind.AddedCount; readonly at: usize }
  | { readonly kind: ParseErrorKind.RemovedCount; readonly at: usize }
  | { readonly kind: ParseErrorKind.ExtraLines; readonly at: usize; readonly oldLines: usize; readonly newLines: usize };

/** How much of the patch a message repeats. */
const MAX_QUOTED: usize = 0x100;

export function parseErrorFmt(self: ParseError, f: Formatter): true | null {
  switch (self.kind) {
    case ParseErrorKind.MissingFileHeader: {
      const { marker, name } = self;
      f.add(
        `Missing "${marker} ..." file header for ${formatted(f => encodedSliceFmt(EncodedSlice.utf16(subarray(name.room, 0, Math.min(name.length, MAX_QUOTED))), f))}`,
      );
      return true;
    }
    case ParseErrorKind.InvalidHunkHeader:
      f.add(`Hunk at line ${self.at} does not start with "@@ -start,lines +start,lines @@"`);
      return true;
    case ParseErrorKind.InvalidLine: {
      const { at, line } = self;
      f.add(
        `Hunk at line ${at} contained invalid line ${formatted(f => encodedSliceFmt(EncodedSlice.utf16(subarray(line.room, 0, Math.min(line.length, MAX_QUOTED))), f))}`,
      );
      return true;
    }
    case ParseErrorKind.AddedCount:
      f.add(`Added line count did not match for hunk at line ${self.at}`);
      return true;
    case ParseErrorKind.RemovedCount:
      f.add(`Removed line count did not match for hunk at line ${self.at}`);
      return true;
    case ParseErrorKind.ExtraLines:
      f.add(`Hunk at line ${self.at} has more lines than expected (expected ${self.oldLines} old lines and ${self.newLines} new lines)`);
      return true;
  }
}

function widen<U extends SliceOf<number>>(text: U): Vec<u16> {
  "use inline";
  const all = pinned(new Vec<u16>());
  all.reserve(text.length);
  for (const item of text) all.push(item);
  return all.moved();
}

function strip(text: Lasting<u16[]>, prefix: Bytes): Lasting<u16[]> | null {
  const at = prefix.length;
  if (at > text.length) return null;
  const start = subarray(text, 0, at);
  const rest = subarray(text, at);
  const count = Math.min(start.length, prefix.length);
  const same = allFrom(0, count, i => architectureEq(start[i], u16FromU8(prefix[i])));
  return same ? rest : null;
}

function strip_U8(text: Bytes, prefix: Bytes): Bytes | null {
  const at = prefix.length;
  if (at > text.length) return null;
  const start = cut(text, 0, at);
  const rest = cut(text, at);
  const count = Math.min(start.length, prefix.length);
  const same = allFrom(0, count, i => behaviorEq(start[i], u8FromU8(prefix[i])));
  return same ? rest : null;
}

function splitWhile(text: Lasting<u16[]>, matches: (a: u32) => boolean): [Lasting<u16[]>, Lasting<u16[]>] {
  "use inline";
  let count = 0;
  for (const item of text) {
    if (!matches(item)) break;
    count++;
  }
  return [subarray(text, 0, count), subarray(text, count)];
}

function splitWhile2(text: Bytes, matches: (a: u32) => boolean): [Bytes, Bytes] {
  "use inline";
  let count = 0;
  for (const item of text) {
    if (!matches(item)) break;
    count++;
  }
  return [cut(text, 0, count), cut(text, count)];
}

export function trim(text: Lasting<u16[]>): Lasting<u16[]> {
  const text2 = splitWhile(text, isJsWhitespace)[1];
  const x = text2.length;
  let count = 0;
  for (let i = text2.length - 1; i >= 0; i--) {
    if (!isJsWhitespace(text2[i])) break;
    count++;
  }
  return subarray(text2, 0, x - count);
}

export function trim_U8(text: Bytes): Bytes {
  const text2 = splitWhile2(text, isJsWhitespace)[1];
  const x = text2.length;
  let count = 0;
  for (let i = text2.length - 1; i >= 0; i--) {
    if (!isJsWhitespace(text2[i])) break;
    count++;
  }
  return cut(text2, 0, x - count);
}

function withoutCr(line: Lasting<u16[]>): Lasting<u16[]> {
  "use inline";
  const all: Lasting<u16[]> = [13];
  const has = line.length >= 1 && isSameList(subarray(line, line.length - 1), all, (x, y) => x === y);
  return has ? subarray(line, 0, line.length - 1) : line;
}

function withoutCr_U8(line: Bytes): Bytes {
  return stripSuffixBytes(line, WITHOUT_CR_TABLE) ?? line;
}

function patchIsDigit(unit: u32): boolean {
  "use inline";
  switch (unit) {
    case 48:
    case 49:
    case 50:
    case 51:
    case 52:
    case 53:
    case 54:
    case 55:
    case 56:
    case 57:
      return true;
    default:
      return false;
  }
}

function startsWithSpace<U extends SliceOf<number>>(text: U): boolean {
  return text.length > 0 && isJsWhitespace(text[0]);
}

/** What follows `marker`, which starts with a space. */
function afterMarker(line: Lasting<u16[]>, marker: Bytes): Lasting<u16[]> | null {
  "use inline";
  const rest = strip(line, marker);
  return rest !== null && startsWithSpace(rest) ? rest : null;
}

/** What follows `marker`, which starts with a space. */
function afterMarker_U8(line: Bytes, marker: Bytes): Bytes | null {
  "use inline";
  const rest = strip_U8(line, marker);
  return rest !== null && startsWithSpace(rest) ? rest : null;
}

function isFileHeader(line: Lasting<u16[]>): boolean {
  return afterMarker(line, letters("---")) !== null || afterMarker(line, letters("+++")) !== null;
}

function isFileHeader_U8(line: Bytes): boolean {
  return afterMarker_U8(line, letters("---")) !== null || afterMarker_U8(line, letters("+++")) !== null;
}

function isHunkHeader(line: Lasting<u16[]>): boolean {
  "use inline";
  const rest = strip(line, letters("@@"));
  return rest !== null && (rest.length === 0 || startsWithSpace(rest));
}

function isHunkHeader_U8(line: Bytes): boolean {
  "use inline";
  const rest = strip_U8(line, letters("@@"));
  return rest !== null && (rest.length === 0 || startsWithSpace(rest));
}

/** `Index: name`, or Mercurial's `diff -r 9117c6561b0b -r 273ce12ad8f1 name`. */
function indexName(line: Lasting<u16[]>): Lasting<u16[]> | null {
  const name = afterMarker(line, letters("Index:"));
  if (name !== null) return name;
  const isWord = (unit: u32): boolean => unit < 128 && (unit === 95 || isAsciiAlphanumeric(unit & 255));
  const lineStrip = strip(line, letters("diff"));
  if (lineStrip === null) return null;
  let rest = lineStrip;
  let name2: Lasting<u16[]> | null = null;
  for (;;) {
    const text = strip(rest, letters(" -r "));
    const x = text !== null ? splitWhile(text, isWord) : null;
    if (x === null) break;
    const [revision, after] = x;
    if (revision.length === 0) break;
    if (!startsWithSpace(after)) break;
    rest = after;
    name2 = after;
  }
  return name2;
}

/** `Index: name`, or Mercurial's `diff -r 9117c6561b0b -r 273ce12ad8f1 name`. */
function indexName_U8(line: Bytes): Bytes | null {
  const name = afterMarker_U8(line, letters("Index:"));
  if (name !== null) return name;
  const isWord = (unit: u32): boolean => unit < 128 && (unit === 95 || isAsciiAlphanumeric(unit & 255));
  const lineStrip = strip_U8(line, letters("diff"));
  if (lineStrip === null) return null;
  let rest = lineStrip;
  let name2: Bytes | null = null;
  for (;;) {
    const text = strip_U8(rest, letters(" -r "));
    const bytes = text !== null ? splitWhile2(text, isWord) : null;
    if (bytes === null) break;
    const [revision, after] = bytes;
    if (revision.length === 0) break;
    if (!startsWithSpace(after)) break;
    rest = after;
    name2 = after;
  }
  return name2;
}

const GIT_HEADER: Bytes = bytesOf("diff --git ");

function isDiffHeader(line: Lasting<u16[]>): boolean {
  "use inline";
  return strip(line, GIT_HEADER) !== null || indexName(line) !== null;
}

function isDiffHeader_U8(line: Bytes): boolean {
  "use inline";
  return strip_U8(line, GIT_HEADER) !== null || indexName_U8(line) !== null;
}

function isRule(line: Lasting<u16[]>): boolean {
  "use inline";
  return strip(line, repeated(ch("="), 67)) !== null;
}

function isRule_U8(line: Bytes): boolean {
  "use inline";
  return strip_U8(line, repeated(ch("="), 67)) !== null;
}

/** The name that `text` starts with in quotes, and what follows it. */
function unquote(text: Lasting<u16[]>): [Pinned<Vec<u16>>, Lasting<u16[]>] | null {
  const textStrip = strip(text, letters('"'));
  if (textStrip === null) return null;
  let rest = textStrip;
  const name = pinned(new Vec<u16>());
  const bytes = pinned(new Buf());
  for (;;) {
    const escape = strip(rest, letters("\\"));
    if (escape !== null && escape.length >= 3) {
      const digits: [u16, u16, u16] = [escape[0], escape[1], escape[2]];
      const after = subarray(escape, 3);
      const all: Lasting<u16[]> = [digits[0], digits[1], digits[2]];
      let found: boolean = true;
      for (const item of all) {
        let holds: boolean;
        switch (item) {
          case 48:
          case 49:
          case 50:
          case 51:
          case 52:
          case 53:
          case 54:
          case 55:
            holds = true;
            break;
          default:
            holds = false;
        }
        if (!holds) {
          found = false;
          break;
        }
      }
      if (found && digits[0] <= 51) {
        let sum: u32 = 0;
        for (const item of [digits[0], digits[1], digits[2]] as const) sum = ((((Math.imul(sum, 8) >>> 0) + item) >>> 0) - 48) >>> 0;
        bytes.push(sum & 255);
        rest = after;
        continue;
      }
    }
    if (bytes.length !== 0) {
      name.add(
        resultUnwrapOrOom_VecU16ToUTF16Error(
          caught((): Pinned<Vec<u16>> => toUtf16AllocForReal(bytes.bytes(), false, false), ThrownToUTF16Error),
        ).all(),
      );
      bytes.length = 0;
    }
    if (rest.length === 0) return null;
    const unit = rest[0];
    const after = subarray(rest, 1);
    rest = after;
    if (architectureEq(unit, 34)) return [name, rest];
    if (architectureEq(unit, 92)) {
      if (rest.length === 0) return null;
      const letter = rest[0];
      const after = subarray(rest, 1);
      let escape: [u8, u8] | null = null;
      for (const item of ESCAPES) {
        if (architectureEq(u16FromU8(item[1]), letter)) {
          escape = item;
          break;
        }
      }
      if (escape === null) return null;
      name.push(escape[0]);
      rest = after;
    } else {
      name.push(unit);
    }
  }
}

/** The name that `text` starts with in quotes, and what follows it. */
function unquote_U8(text: Bytes): [Pinned<Vec<u16>>, Bytes] | null {
  const textStrip = strip_U8(text, letters('"'));
  if (textStrip === null) return null;
  let rest = textStrip;
  const name = pinned(new Vec<u16>());
  const bytes = pinned(new Buf());
  for (;;) {
    const escape = strip_U8(rest, letters("\\"));
    if (escape !== null && escape.length >= 3) {
      const digits = cut(escape, 0, 3);
      const after = cut(escape, 3);
      let found: boolean = true;
      for (const digit of digits) {
        let holds: boolean;
        switch (digit) {
          case 48:
          case 49:
          case 50:
          case 51:
          case 52:
          case 53:
          case 54:
          case 55:
            holds = true;
            break;
          default:
            holds = false;
        }
        if (!holds) {
          found = false;
          break;
        }
      }
      if (found && digits[0] <= 51) {
        let sum: u32 = 0;
        for (const digit of digits) sum = ((((Math.imul(sum, 8) >>> 0) + digit) >>> 0) - 48) >>> 0;
        bytes.push(sum & 255);
        rest = after;
        continue;
      }
    }
    if (bytes.length !== 0) {
      name.add(
        resultUnwrapOrOom_VecU16ToUTF16Error(
          caught((): Pinned<Vec<u16>> => toUtf16AllocForReal(bytes.bytes(), false, false), ThrownToUTF16Error),
        ).all(),
      );
      bytes.length = 0;
    }
    if (rest.length === 0) return null;
    const after = cut(rest, 1);
    const unit = rest[0];
    rest = after;
    if (behaviorEq(unit, 34)) return [name, rest];
    if (behaviorEq(unit, 92)) {
      if (rest.length === 0) return null;
      const after = cut(rest, 1);
      const letter = rest[0];
      let escape: [u8, u8] | null = null;
      for (const item of ESCAPES) {
        if (behaviorEq(u8FromU8(item[1]), letter)) {
          escape = item;
          break;
        }
      }
      if (escape === null) return null;
      name.push(escape[0]);
      rest = after;
    } else {
      name.push(unit);
    }
  }
}

function unquoteIfQuoted(text: Lasting<u16[]>): Vec<u16> {
  const textUnquote = unquote(text);
  return textUnquote !== null ? textUnquote[0].moved() : widen<Lasting<u16[]>>(text);
}

function unquoteIfQuoted_U8(text: Bytes): Vec<u16> {
  const bytess = unquote_U8(text);
  return bytess !== null ? bytess[0].moved() : widen<Bytes>(text);
}

/** `a/old b/new` */
function gitHeaderNames(names: Lasting<u16[]>): [Pinned<Vec<u16>>, Pinned<Vec<u16>>] | null {
  const quote = u16IndexOfUnit(names, 34);
  if (quote !== null && quote === 0) {
    const namesUnquote = unquote(names);
    if (namesUnquote === null) return null;
    const [old, rest] = namesUnquote;
    const new_: Lasting<u16[]> = 1 <= rest.length ? subarray(rest, 1) : [];
    const isQuoted = is<u16>(new_.length > 0 ? new_[0] : null, ch('"'), u16FromU8);
    let x: Pinned<Vec<u16>>;
    if (isQuoted) {
      const unquote2 = unquote(new_);
      if (unquote2 === null) return null;
      x = unquote2[0];
    } else {
      x = widen(new_);
    }
    return [old, x];
  }
  if (quote !== null) {
    const x = pinned(widen(subarray(names, 0, quote - 1)));
    const unquote2 = unquote(subarray(names, quote));
    if (unquote2 === null) return null;
    return [x, unquote2[0]];
  }
  // A name can have ` b/` in it. Unless the names are the same, a later line has them, and if they are, it
  // is the one in the middle that is between them.
  if (strip(names, letters("a/")) === null) return null;
  const end = names.length;
  let count = 0;
  for (let item = 1; item < end; item++) {
    if (strip(subarray(names, item), letters(" b/")) === null) continue;
    count++;
  }
  const { length: end2, length: end3 } = names;
  let count2 = 0;
  for (let item = 1; item < end3; item++) {
    if (strip(subarray(names, item), letters(" b/")) === null) continue;
    count2++;
  }
  let split: usize | null = null;
  let count3 = 0;
  for (let item = 1; item < end2; item++) {
    if (strip(subarray(names, item), letters(" b/")) === null) continue;
    if (!(count3++ >= Math.trunc(count2 / 2))) continue;
    split = item;
    break;
  }
  if (split === null) return null;
  return [widen(subarray(names, 0, split)), widen(subarray(names, split + 1))];
}

/** `a/old b/new` */
function gitHeaderNames_U8(names: Bytes): [Pinned<Vec<u16>>, Pinned<Vec<u16>>] | null {
  const quote = u8IndexOfUnit(names, 34);
  if (quote !== null && quote === 0) {
    const bytess = unquote_U8(names);
    if (bytess === null) return null;
    const [old, rest] = bytess;
    const new_: Bytes = 1 <= rest.length ? cut(rest, 1) : NOTHING;
    const isQuoted = is<u8>(new_.length > 0 ? new_[0] : null, ch('"'), u8FromU8);
    let x: Pinned<Vec<u16>>;
    if (isQuoted) {
      const bytess = unquote_U8(new_);
      if (bytess === null) return null;
      x = bytess[0];
    } else {
      x = widen(new_);
    }
    return [old, x];
  }
  if (quote !== null) {
    const x = pinned(widen(cut(names, 0, quote - 1)));
    const bytess = unquote_U8(cut(names, quote));
    if (bytess === null) return null;
    return [x, bytess[0]];
  }
  // A name can have ` b/` in it. Unless the names are the same, a later line has them, and if they are, it
  // is the one in the middle that is between them.
  if (strip_U8(names, letters("a/")) === null) return null;
  const end = names.length;
  let count = 0;
  for (let item = 1; item < end; item++) {
    if (strip_U8(cut(names, item), letters(" b/")) === null) continue;
    count++;
  }
  const { length: end2, length: end3 } = names;
  let count2 = 0;
  for (let item = 1; item < end3; item++) {
    if (strip_U8(cut(names, item), letters(" b/")) === null) continue;
    count2++;
  }
  let split: usize | null = null;
  let count3 = 0;
  for (let item = 1; item < end2; item++) {
    if (strip_U8(cut(names, item), letters(" b/")) === null) continue;
    if (!(count3++ >= Math.trunc(count2 / 2))) continue;
    split = item;
    break;
  }
  if (split === null) return null;
  return [widen(cut(names, 0, split)), widen(cut(names, split + 1))];
}

/** `start,lines` or `start`, and what follows it. No string has more lines than `i32::MAX`. */
function hunkRange(text: Lasting<u16[]>): [usize, usize, Lasting<u16[]>] | null {
  const textNumber = hunkRangeNumber(text);
  if (textNumber === null) return null;
  const [start, rest] = textNumber;
  const rest2 = strip(rest, letters(","));
  let lines: usize;
  let rest3: Lasting<u16[]>;
  if (rest2 !== null) {
    const number2 = hunkRangeNumber(rest2);
    if (number2 === null) return null;
    lines = number2[0];
    rest3 = number2[1];
  } else {
    lines = 1;
    rest3 = rest;
  }
  return [start + bitOf(lines === 0), lines, rest3];
}

/** `start,lines` or `start`, and what follows it. No string has more lines than `i32::MAX`. */
function hunkRange_U8(text: Bytes): [usize, usize, Bytes] | null {
  const textNumber = number_U8(text);
  if (textNumber === null) return null;
  const [start, rest] = textNumber;
  const rest2 = strip_U8(rest, letters(","));
  let lines: usize;
  let rest3: Bytes;
  if (rest2 !== null) {
    const number2 = number_U8(rest2);
    if (number2 === null) return null;
    lines = number2[0];
    rest3 = number2[1];
  } else {
    lines = 1;
    rest3 = rest;
  }
  return [start + bitOf(lines === 0), lines, rest3];
}

function hunkRangeNumber(text: Lasting<u16[]>): [usize, Lasting<u16[]>] | null {
  const [digits, rest] = splitWhile(text, patchIsDigit);
  let sum: i32 | null = 0;
  for (const digit of digits) {
    if (sum === null) break;
    const f = (n: i32, given: u16): i32 | null => {
      const checkedMulI322 = checkedMulI32(n, 10);
      if (checkedMulI322 === null) return null;
      return checkedAddI32(checkedMulI322, given - 48);
    };
    sum = f(sum, digit);
  }
  if (sum === null) return null;
  return digits.length !== 0 ? [usizeOfInt(sum), rest] : null;
}

function number_U8(text: Bytes): [usize, Bytes] | null {
  const [digits, rest] = splitWhile2(text, patchIsDigit);
  let sum: i32 | null = 0;
  for (const digit of digits) {
    if (sum === null) break;
    const f = (n: i32, given: u8): i32 | null => {
      const checkedMulI322 = checkedMulI32(n, 10);
      if (checkedMulI322 === null) return null;
      return checkedAddI32(checkedMulI322, given - 48);
    };
    sum = f(sum, digit);
  }
  if (sum === null) return null;
  return digits.length !== 0 ? [usizeOfInt(sum), rest] : null;
}

function hunkHeader(line: Lasting<u16[]>): Pinned<PatchHunk<[usize, usize]>> | null {
  const text = strip(line, letters("@@ -"));
  if (text === null) return null;
  const range = hunkRange(text);
  if (range === null) return null;
  const [oldStart, oldLines, rest] = range;
  const restStrip = strip(rest, letters(" +"));
  if (restStrip === null) return null;
  const restStripHunkRange = hunkRange(restStrip);
  if (restStripHunkRange === null) return null;
  const [newStart, newLines, restStripHunkRangeRest] = restStripHunkRange;
  if (strip(restStripHunkRangeRest, letters(" @@")) === null) return null;
  return new PatchHunk<[usize, usize]>(oldStart, oldLines, newStart, newLines, /* lines */ new Vec<[usize, usize]>());
}

function hunkHeader_U8(line: Bytes): Pinned<PatchHunk<[usize, usize]>> | null {
  const text = strip_U8(line, letters("@@ -"));
  if (text === null) return null;
  const range = hunkRange_U8(text);
  if (range === null) return null;
  const [oldStart, oldLines, rest] = range;
  const restStrip = strip_U8(rest, letters(" +"));
  if (restStrip === null) return null;
  const restStripHunkRange = hunkRange_U8(restStrip);
  if (restStripHunkRange === null) return null;
  const [newStart, newLines, restStripHunkRangeRest] = restStripHunkRange;
  if (strip_U8(restStripHunkRangeRest, letters(" @@")) === null) return null;
  return new PatchHunk<[usize, usize]>(oldStart, oldLines, newStart, newLines, /* lines */ new Vec<[usize, usize]>());
}

/** `text.split("\n")`, one at a time. */
class Parser<T extends number, U extends SliceOf<T>> implements Value {
  constructor(
    public text: U,
    /** `None` after the last. */
    public line: [usize, usize] | null,
    /** From 1. */
    public number: usize,
    public nextHeader: NextHeader,
  ) {}

  /** Without its `\r`, which only the lines of a hunk keep. */
  peek(this: Pinned<Parser<u16, Lasting<u16[]>>>): Lasting<u16[]> | null {
    const line = this.line;
    if (line === null) return null;
    return withoutCr(subarray(this.text, line[0], line[1]));
  }

  /** Without its `\r`, which only the lines of a hunk keep. */
  peekU8(this: Pinned<Parser<u8, Bytes>>): Bytes | null {
    "use inline";
    const line = this.line;
    if (line === null) return null;
    return withoutCr_U8(cut(this.text, line[0], line[1]));
  }

  advance(this: Pinned<Parser<u16, Lasting<u16[]>>>): void {
    const old = this.line;
    this.line = null as [usize, usize] | null;
    const beforeLast = old !== null && old[1] < this.text.length ? old : null;
    this.line = beforeLast !== null ? parserLineFrom(this.text, beforeLast[1] + 1) : null;
    this.number++;
  }

  advanceU8(this: Pinned<Parser<u8, Bytes>>): void {
    const old = this.line;
    this.line = null as [usize, usize] | null;
    const beforeLast = old !== null && old[1] < this.text.length ? old : null;
    this.line = beforeLast !== null ? parserLineFrom_U8(this.text, beforeLast[1] + 1) : null;
    this.number++;
  }

  /** A commit message can have a line like `--- Original Message ---`. It is alone, and a section follows it. */
  isAtFileHeader(this: Pinned<Parser<u16, Lasting<u16[]>>>): boolean {
    const line = this.peek();
    if (!(line !== null && isFileHeader(line))) return false;
    const ahead = pinned(new Parser<u16, Lasting<u16[]>>(this.text, this.line, this.number, this.nextHeader));
    ahead.advance();
    const peek = ahead.peek();
    const next: Lasting<u16[]> = peek !== null ? peek : [];
    if (
      is<u16>(line.length > 0 ? line[0] : null, ch("-"), u16FromU8) &&
      (afterMarker(next, letters("+++")) !== null || this.isInHeader(next))
    )
      return true;
    if (this.number >= this.nextHeader.number) {
      let last = line;
      for (let line = ahead.peek(); line !== null; line = ahead.peek()) {
        if (isDiffHeader(line)) break;
        if (strip(line, letters("@@")) !== null) break;
        if (!!(afterMarker(line, letters("+++")) !== null && afterMarker(last, letters("---")) !== null)) break;
        last = line;
        ahead.advance();
      }
      const text = ahead.peek();
      this.nextHeader = new NextHeader(ahead.number, text !== null && strip(text, letters("@@")) === null);
    }
    return !this.nextHeader.isSection;
  }

  /** A commit message can have a line like `--- Original Message ---`. It is alone, and a section follows it. */
  isAtFileHeaderU8(this: Pinned<Parser<u8, Bytes>>): boolean {
    const line = this.peekU8();
    if (!(line !== null && isFileHeader_U8(line))) return false;
    const ahead = pinned(new Parser<u8, Bytes>(this.text, this.line, this.number, this.nextHeader));
    ahead.advanceU8();
    const next = ahead.peekU8() ?? NOTHING;
    if (
      is<u8>(line.length > 0 ? line[0] : null, ch("-"), u8FromU8) &&
      (afterMarker_U8(next, letters("+++")) !== null || this.isInHeaderU8(next))
    )
      return true;
    if (this.number >= this.nextHeader.number) {
      let last = line;
      for (let line = ahead.peekU8(); line !== null; line = ahead.peekU8()) {
        if (isDiffHeader_U8(line)) break;
        if (strip_U8(line, letters("@@")) !== null) break;
        if (!!(afterMarker_U8(line, letters("+++")) !== null && afterMarker_U8(last, letters("---")) !== null)) break;
        last = line;
        ahead.advanceU8();
      }
      const text = ahead.peekU8();
      this.nextHeader = new NextHeader(ahead.number, text !== null && strip_U8(text, letters("@@")) === null);
    }
    return !this.nextHeader.isSection;
  }

  isAfterRuleOfIndex(this: Pinned<Parser<u16, Lasting<u16[]>>>): boolean {
    const line = this.line;
    const start = line !== null ? line[0] : 0;
    const text = this.text;
    let start2: usize = start;
    const next = (): Lasting<u16[]> | null => {
      if (start2 < 1) return null;
      const end = start2 - 1;
      start2 = lineStart(text, end);
      return withoutCr(subarray(text, start2, end));
    };
    const all = pinned(new Vec<Lasting<u16[]>>());
    for (let item = next(); item !== null; item = all.length < 2 ? next() : null) all.push(item);
    let before = all.all();
    const left = before;
    if (left.length > 0) before = subarray(left, 1);
    if (!(left.length > 0 && isRule(left[0]))) return false;
    const left2 = before;
    if (left2.length > 0) before = subarray(left2, 1);
    return (left2.length > 0 ? indexName(left2[0]) : null) !== null;
  }

  isAfterRuleOfIndexU8(this: Pinned<Parser<u8, Bytes>>): boolean {
    const line = this.line;
    const start = line !== null ? line[0] : 0;
    const text = this.text;
    let start2: usize = start;
    const next = (): Bytes | null => {
      if (start2 < 1) return null;
      const end = start2 - 1;
      start2 = lineStart_U8(text, end);
      return withoutCr_U8(cut(text, start2, end));
    };
    const all = pinned(new Vec<Bytes>());
    for (let item = next(); item !== null; item = all.length < 2 ? next() : null) all.push(item);
    let before = all.all();
    const left = before;
    if (left.length > 0) before = subarray(left, 1);
    if (!(left.length > 0 && isRule_U8(left[0]))) return false;
    const left2 = before;
    if (left2.length > 0) before = subarray(left2, 1);
    return (left2.length > 0 ? indexName_U8(left2[0]) : null) !== null;
  }

  /** After `Index:` or its rule, or between `*** name` and the stars that start a hunk of `diff -c`. */
  isInHeader(this: Pinned<Parser<u16, Lasting<u16[]>>>, next: Lasting<u16[]>): boolean {
    const line = this.line;
    const start = line !== null ? line[0] : 0;
    const text = this.text;
    let start2 = start;
    const next2 = (): Lasting<u16[]> | null => {
      if (start2 < 1) return null;
      const end = start2 - 1;
      start2 = lineStart(text, end);
      return withoutCr(subarray(text, start2, end));
    };
    const line2 = this.line;
    const start3 = line2 !== null ? line2[0] : 0;
    const text2 = this.text;
    let start4: usize = start3;
    const next3 = (): Lasting<u16[]> | null => {
      if (start4 < 1) return null;
      const end = start4 - 1;
      start4 = lineStart(text2, end);
      return withoutCr(subarray(text2, start4, end));
    };
    let found: Lasting<u16[]> | null = null;
    for (let item = next3(); item !== null; item = next3()) {
      found = item;
      break;
    }
    const last: Lasting<u16[]> = found !== null ? found : [];
    return (
      indexName(last) !== null ||
      this.isAfterRuleOfIndex() ||
      (afterMarker(last, letters("***")) !== null && strip(next, repeated(ch("*"), 15)) !== null)
    );
  }

  /** After `Index:` or its rule, or between `*** name` and the stars that start a hunk of `diff -c`. */
  isInHeaderU8(this: Pinned<Parser<u8, Bytes>>, next: Bytes): boolean {
    const line = this.line;
    const start = line !== null ? line[0] : 0;
    const text = this.text;
    let start2 = start;
    const next2 = (): Bytes | null => {
      if (start2 < 1) return null;
      const end = start2 - 1;
      start2 = lineStart_U8(text, end);
      return withoutCr_U8(cut(text, start2, end));
    };
    const line2 = this.line;
    const start3 = line2 !== null ? line2[0] : 0;
    const text2 = this.text;
    let start4: usize = start3;
    const next3 = (): Bytes | null => {
      if (start4 < 1) return null;
      const end = start4 - 1;
      start4 = lineStart_U8(text2, end);
      return withoutCr_U8(cut(text2, start4, end));
    };
    let found: Bytes | null = null;
    for (let item = next3(); item !== null; item = next3()) {
      found = item;
      break;
    }
    const last = found ?? NOTHING;
    return (
      indexName_U8(last) !== null ||
      this.isAfterRuleOfIndexU8() ||
      (afterMarker_U8(last, letters("***")) !== null && strip_U8(next, repeated(ch("*"), 15)) !== null)
    );
  }

  file(this: Pinned<Parser<u16, Lasting<u16[]>>>): FilePatch {
    const file = pinned(FilePatch.default());
    let hasDiffHeader: boolean = false;
    for (let line = this.peek(); line !== null; line = this.peek()) {
      if (this.isAtFileHeader()) break;
      if (isHunkHeader(line)) break;
      // `svn diff --git` writes `Index:`, the rule and `diff --git`.
      const isSvnGit = strip(line, GIT_HEADER) !== null && this.isAfterRuleOfIndex();
      if (isDiffHeader(line)) {
        const old = hasDiffHeader;
        hasDiffHeader = true;
        if (old && !isSvnGit) return file.moved();
      }
      if (file.isGit) {
        file.readGitExtendedHeader(line);
      } else {
        const names = strip(line, GIT_HEADER);
        if (names !== null) {
          file.isGit = true;
          const headerNames = gitHeaderNames(names);
          const lhs = headerNames !== null ? headerNames[0] : null;
          const lhs2 = headerNames !== null ? headerNames[1] : null;
          file.oldFileName = lhs;
          file.newFileName = lhs2;
        } else {
          const name = indexName(line);
          if (name !== null) file.index = widen(trim(name));
        }
      }
      this.advance();
    }
    for (let i = 0; i < 2; i++) {
      const line = this.peek();
      if (line !== null && isFileHeader(line)) {
        file.readFileHeader(line);
        this.advance();
      }
    }
    const { oldFileName: name, newFileName: name2 } = file;
    if (name !== null && name2 === null) {
      const name3 = pinned(name.taken());
      const marker = "+++" as string;
      throw new ThrownPatchParseError({ kind: ParseErrorKind.MissingFileHeader, marker, name: name3 });
    }
    if (name === null && name2 !== null) {
      const name3 = pinned(name2.taken());
      const marker = "---" as string;
      throw new ThrownPatchParseError({ kind: ParseErrorKind.MissingFileHeader, marker, name: name3 });
    }
    if (this.isAtStrayLine()) throw new ThrownPatchParseError({ kind: ParseErrorKind.InvalidHunkHeader, at: this.number });
    let firstText: [usize, Lasting<u16[]>] | null = null;
    for (let line = this.peek(); line !== null; line = this.peek()) {
      if (isDiffHeader(line)) break;
      if (this.isAtFileHeader()) break;
      if (isRule(line)) break;
      if (isHunkHeader(line)) {
        const line2 = this.line;
        const header: Lasting<u16[]> = line2 !== null ? subarray(this.text, line2[0], line2[1]) : [];
        file.hunks.push(this.hunk(line));
        file.lostCr = this.restoreCr(header, file.hunks.all(), u16FromU8);
      } else {
        if (firstText === null && trim(line).length !== 0) firstText = [this.number, line];
        // `Only in dir: file` of `diff -r`, `Property changes on:` of `svn diff`, the rest of an email.
        this.advance();
      }
    }
    if (firstText !== null) {
      const [at, line] = firstText;
      if (file.hunks.length === 0 && strip(line, letters("Property changes on:")) === null) {
        throw new ThrownPatchParseError({ kind: ParseErrorKind.InvalidHunkHeader, at });
      }
    }
    return file.moved();
  }

  fileU8(this: Pinned<Parser<u8, Bytes>>): FilePatch {
    const file = pinned(FilePatch.default());
    let hasDiffHeader: boolean = false;
    for (let line = this.peekU8(); line !== null; line = this.peekU8()) {
      if (this.isAtFileHeaderU8()) break;
      if (isHunkHeader_U8(line)) break;
      // `svn diff --git` writes `Index:`, the rule and `diff --git`.
      const isSvnGit = strip_U8(line, GIT_HEADER) !== null && this.isAfterRuleOfIndexU8();
      if (isDiffHeader_U8(line)) {
        const old = hasDiffHeader;
        hasDiffHeader = true;
        if (old && !isSvnGit) return file.moved();
      }
      if (file.isGit) {
        file.readGitExtendedHeaderU8(line);
      } else {
        const names = strip_U8(line, GIT_HEADER);
        if (names !== null) {
          file.isGit = true;
          const headerNames = gitHeaderNames_U8(names);
          const lhs = headerNames !== null ? headerNames[0] : null;
          const lhs2: Pinned<Vec<u16>> | null = headerNames !== null ? headerNames[1] : null;
          file.oldFileName = lhs;
          file.newFileName = lhs2;
        } else {
          const name = indexName_U8(line);
          if (name !== null) file.index = widen(trim_U8(name));
        }
      }
      this.advanceU8();
    }
    for (let i = 0; i < 2; i++) {
      const line = this.peekU8();
      if (line !== null && isFileHeader_U8(line)) {
        file.readFileHeaderU8(line);
        this.advanceU8();
      }
    }
    const { oldFileName: name, newFileName: name2 } = file;
    if (name !== null && name2 === null) {
      const name3 = pinned(name.taken());
      const marker = "+++" as string;
      throw new ThrownPatchParseError({ kind: ParseErrorKind.MissingFileHeader, marker, name: name3 });
    }
    if (name === null && name2 !== null) {
      const name3 = pinned(name2.taken());
      const marker = "---" as string;
      throw new ThrownPatchParseError({ kind: ParseErrorKind.MissingFileHeader, marker, name: name3 });
    }
    if (this.isAtStrayLineU8()) throw new ThrownPatchParseError({ kind: ParseErrorKind.InvalidHunkHeader, at: this.number });
    let firstText: [usize, Bytes] | null = null;
    for (let line: Bytes | null = this.peekU8(); line !== null; line = this.peekU8()) {
      if (isDiffHeader_U8(line)) break;
      if (this.isAtFileHeaderU8()) break;
      if (isRule_U8(line)) break;
      if (isHunkHeader_U8(line)) {
        const line2 = this.line;
        const header: Bytes = line2 !== null ? cut(this.text, line2[0], line2[1]) : OF_TEXT_TABLE;
        file.hunks.push(this.hunkU8(line));
        file.lostCr = this.restoreCr(header, file.hunks.all(), u8FromU8);
      } else {
        if (firstText === null && trim_U8(line).length !== 0) firstText = [this.number, line];
        // `Only in dir: file` of `diff -r`, `Property changes on:` of `svn diff`, the rest of an email.
        this.advanceU8();
      }
    }
    if (firstText !== null) {
      const [at, line] = firstText;
      if (file.hunks.length === 0 && strip_U8(line, letters("Property changes on:")) === null) {
        throw new ThrownPatchParseError({ kind: ParseErrorKind.InvalidHunkHeader, at });
      }
    }
    return file.moved();
  }

  /** See [`FilePatch::lost_cr`]. */
  restoreCr(this: Pinned<Parser<T, U>>, header: U, hunks: Lasting<PatchHunk<[usize, usize]>[]>, fromU8: (self: u8) => T): boolean {
    const end = this.text.length;
    if (this.line !== null || is<T>(this.text.length > 0 ? this.text[this.text.length - 1] : null, 13, fromU8)) return false;
    if (hunks.length === 0) return false;
    const last = hunks[hunks.length - 1];
    const earlier = subarray(hunks, 0, hunks.length - 1);
    const at = partitionPoint(last.lines.room, 0, last.lines.length, line => line[1] < end);
    const whole = subarray(last.lines.room, 0, at);
    const trimmed = subarray(last.lines.room, at, last.lines.length);
    const earlier2: Lasting<PatchHunk<[usize, usize]>[]> = whole.length === 0 ? earlier : [];
    let lostCr = trimmed.length !== 0;
    if (lostCr) {
      let holds = is<T>(header.length > 0 ? header[header.length - 1] : null, 13, fromU8);
      if (!holds) {
        let holds2 = !trimmed.some(([at]) => {
          return is<T>(at < this.text.length ? this.text[at] : null, ch("\\"), fromU8);
        });
        if (holds2) {
          const vec = pinned(new Vec<[usize, usize]>());
          for (const item of earlier2) {
            for (const line of item.lines.all()) vec.push(line);
          }
          for (const item of whole) vec.push(item);
          const vecAll = vec.all();
          const vec2 = pinned(new Vec<boolean>());
          let count = 0;
          for (const item of earlier2) {
            for (const line of item.lines.all()) {
              if (!(count++ >= 1)) continue;
              const at = line[0];
              vec2.push(is<T>(at < this.text.length ? this.text[at] : null, ch("\\"), fromU8));
            }
          }
          for (const item of whole) {
            if (!(count++ >= 1)) continue;
            const at = item[0];
            vec2.push(is<T>(at < this.text.length ? this.text[at] : null, ch("\\"), fromU8));
          }
          for (const item of [false] as const) vec2.push(item);
          const all2 = vec2.all();
          const count2 = Math.min(vecAll.length, all2.length);
          let found: boolean = true;
          for (let i = 0; i < count2; i++) {
            const line = vecAll[i];
            const holds = all2[i] || is<T>(line[0] < this.text.length ? this.text[line[0]] : null, ch("\\"), fromU8);
            if (!(holds || is<T>(line[1] - line[0] > 0 ? this.text[line[1] - 1] : null, 13, fromU8))) {
              found = false;
              break;
            }
          }
          holds2 = found;
        }
        let holds3 = holds2;
        if (holds3) {
          let found: boolean = false;
          outer: {
            for (const item of earlier2) {
              const all = item.lines.all();
              for (const [from, to] of all) {
                if (is<T>(to - from > 0 ? this.text[to - 1] : null, 13, fromU8)) {
                  found = true;
                  break outer;
                }
              }
            }
            for (const [from, to] of whole) {
              if (is<T>(to - from > 0 ? this.text[to - 1] : null, 13, fromU8)) {
                found = true;
                break outer;
              }
            }
          }
          holds3 = found;
        }
        holds = holds3;
      }
      lostCr = holds;
    }
    if (lostCr) {
      for (let i = 0; i < trimmed.length; i++) trimmed[i] = [trimmed[i][0], trimmed[i][1] + 1];
    }
    return lostCr;
  }

  /** At a line that only a hunk has. */
  isAtStrayLine(this: Pinned<Parser<u16, Lasting<u16[]>>>): boolean {
    const peek = this.peek();
    const next: Lasting<u16[]> = peek !== null ? peek : [];
    // The signature that `git format-patch` ends a message with.
    if (!(next.length > 0 && holdsFor(next[0], it => it === 32 || it === 43 || it === 45) && !this.isAtFileHeader())) return false;
    const rest = strip(trim(next), letters("--"));
    return !(rest !== null && isSameList(rest, [], (x, y) => x === y));
  }

  /** At a line that only a hunk has. */
  isAtStrayLineU8(this: Pinned<Parser<u8, Bytes>>): boolean {
    const next = this.peekU8() ?? NOTHING;
    // The signature that `git format-patch` ends a message with.
    if (!(next.length > 0 && holdsFor(next[0], it => it === 32 || it === 43 || it === 45) && !this.isAtFileHeaderU8())) return false;
    const rest = strip_U8(trim_U8(next), letters("--"));
    return !(rest !== null && isSame(rest, OF_TEXT_TABLE));
  }

  hunk(this: Pinned<Parser<u16, Lasting<u16[]>>>, header: Lasting<u16[]>): PatchHunk<[usize, usize]> {
    const at = this.number;
    const hunk2 = hunkHeader(header);
    if (hunk2 === null) throw new ThrownPatchParseError({ kind: ParseErrorKind.InvalidHunkHeader, at });
    this.advance();
    let added: usize = 0;
    let removed: usize = 0;
    let kept: usize = 0;
    for (;;) {
      const place = this.line;
      if (place === null) break;
      const line = withoutCr(subarray(this.text, place[0], place[1]));
      if (removed >= hunk2.oldLines && added >= hunk2.newLines && !is<u16>(line.length > 0 ? line[0] : null, ch("\\"), u16FromU8)) break;
      const isAfterLastNewline = line.length === 0 && place[1] === this.text.length;
      const operation = operationOf(line);
      if (operation !== null && !isAfterLastNewline && operation === Operation.Add) {
        added++;
      } else if (operation !== null && !isAfterLastNewline && operation === Operation.Remove) {
        removed++;
      } else if (operation !== null && !isAfterLastNewline && operation === Operation.Keep) {
        added += 1;
        removed += 1;
        kept += 1;
      } else if (!(operation !== null && !isAfterLastNewline && operation === Operation.NoNewline)) {
        const line2 = pinned(widen(subarray(line, 0, Math.min(line.length, MAX_QUOTED))));
        throw new ThrownPatchParseError({ kind: ParseErrorKind.InvalidLine, at, line: line2 });
      }
      hunk2.lines.push(place);
      this.advance();
    }
    // `trim()` takes the empty lines that the last hunk keeps at its end.
    const end = this.text.length;
    if (this.line === null && hunk2.oldLines >= removed && hunk2.oldLines - removed >= 1 && hunk2.oldLines - removed <= 3) {
      const missing = hunk2.oldLines - removed;
      if (added + missing === hunk2.newLines && !startsWithSpace(subarray(this.text, end - 1)) && added + removed !== 2 * kept) {
        const at = lineStart(this.text, end);
        if (!is<u16>(at < this.text.length ? this.text[at] : null, ch("\\"), u16FromU8)) {
          for (let i = 0; i < missing; i++) hunk2.lines.push([end, end]);
          return hunk2.moved();
        }
      }
    }
    if (added !== hunk2.newLines) throw new ThrownPatchParseError({ kind: ParseErrorKind.AddedCount, at });
    if (removed !== hunk2.oldLines) throw new ThrownPatchParseError({ kind: ParseErrorKind.RemovedCount, at });
    if (this.isAtStrayLine()) {
      throw new ThrownPatchParseError({ kind: ParseErrorKind.ExtraLines, at, oldLines: hunk2.oldLines, newLines: hunk2.newLines });
    }
    return hunk2.moved();
  }

  hunkU8(this: Pinned<Parser<u8, Bytes>>, header: Bytes): PatchHunk<[usize, usize]> {
    const at = this.number;
    const hunk2 = hunkHeader_U8(header);
    if (hunk2 === null) throw new ThrownPatchParseError({ kind: ParseErrorKind.InvalidHunkHeader, at });
    this.advanceU8();
    let added: usize = 0;
    let removed: usize = 0;
    let kept: usize = 0;
    for (;;) {
      const place = this.line;
      if (place === null) break;
      const line = withoutCr_U8(cut(this.text, place[0], place[1]));
      if (removed >= hunk2.oldLines && added >= hunk2.newLines && !is<u8>(line.length > 0 ? line[0] : null, ch("\\"), u8FromU8)) break;
      const isAfterLastNewline = line.length === 0 && place[1] === this.text.length;
      const operation = operationOf(line);
      if (operation !== null && !isAfterLastNewline && operation === Operation.Add) {
        added++;
      } else if (operation !== null && !isAfterLastNewline && operation === Operation.Remove) {
        removed++;
      } else if (operation !== null && !isAfterLastNewline && operation === Operation.Keep) {
        added += 1;
        removed += 1;
        kept += 1;
      } else if (!(operation !== null && !isAfterLastNewline && operation === Operation.NoNewline)) {
        const line2 = pinned(widen(cut(line, 0, Math.min(line.length, MAX_QUOTED))));
        throw new ThrownPatchParseError({ kind: ParseErrorKind.InvalidLine, at, line: line2 });
      }
      hunk2.lines.push(place);
      this.advanceU8();
    }
    // `trim()` takes the empty lines that the last hunk keeps at its end.
    const end = this.text.length;
    if (this.line === null && hunk2.oldLines >= removed && hunk2.oldLines - removed >= 1 && hunk2.oldLines - removed <= 3) {
      const missing = hunk2.oldLines - removed;
      if (added + missing === hunk2.newLines && !startsWithSpace(cut(this.text, end - 1)) && added + removed !== 2 * kept) {
        const at = lineStart_U8(this.text, end);
        if (!is<u8>(at < this.text.length ? this.text[at] : null, ch("\\"), u8FromU8)) {
          for (let i = 0; i < missing; i++) hunk2.lines.push([end, end]);
          return hunk2.moved();
        }
      }
    }
    if (added !== hunk2.newLines) throw new ThrownPatchParseError({ kind: ParseErrorKind.AddedCount, at });
    if (removed !== hunk2.oldLines) throw new ThrownPatchParseError({ kind: ParseErrorKind.RemovedCount, at });
    if (this.isAtStrayLineU8()) {
      throw new ThrownPatchParseError({ kind: ParseErrorKind.ExtraLines, at, oldLines: hunk2.oldLines, newLines: hunk2.newLines });
    }
    return hunk2.moved();
  }
}

/** The line that starts a hunk or a section or ends a pair, seen from the last `---` or `+++` that looked for it. */
class NextHeader implements Value {
  constructor(
    readonly number: usize,
    readonly isSection: boolean,
  ) {}

  static default(): NextHeader {
    return new NextHeader(0, false);
  }
}

function parserLineFrom(text: Lasting<u16[]>, start: usize): [usize, usize] {
  "use inline";
  const length = u16IndexOfUnit(subarray(text, start), 10);
  return [start, length !== null ? start + length : text.length];
}

function parserLineFrom_U8(text: Bytes, start: usize): [usize, usize] {
  "use inline";
  const length = u8IndexOfUnit(cut(text, start), 10);
  return [start, length !== null ? start + length : text.length];
}

export function parse(text: Lasting<u16[]>): Records<FilePatch> {
  const parser = pinned(new Parser<u16, Lasting<u16[]>>(text, parserLineFrom(text, 0), /* number */ 1, NextHeader.default()));
  const files = pinned(new Records<FilePatch>());
  while (parser.line !== null) {
    const file = pinned(parser.file());
    if (!file.isEmpty()) files.push(file);
  }
  return files.moved();
}

export function parse_U8(text: Bytes): Records<FilePatch> {
  const parser = pinned(new Parser<u8, Bytes>(text, parserLineFrom_U8(text, 0), /* number */ 1, NextHeader.default()));
  const files = pinned(new Records<FilePatch>());
  while (parser.line !== null) {
    const file = pinned(parser.fileU8());
    if (!file.isEmpty()) files.push(file);
  }
  return files.moved();
}

/** Whether `text`, which has `file` or none and no hunks, is a patch that changes no lines. */
export function canLackHunks(text: Lasting<u16[]>, file: Pinned<FilePatch> | null): boolean {
  "use inline";
  if (file === null) return trim(text).length === 0;
  return file.isRename || file.isCopy || file.oldMode !== null || file.newMode !== null || file.newHeader !== null;
}

/** Whether `text`, which has `file` or none and no hunks, is a patch that changes no lines. */
export function canLackHunks_U8(text: Bytes, file: Pinned<FilePatch> | null): boolean {
  "use inline";
  if (file === null) return trim_U8(text).length === 0;
  return file.isRename || file.isCopy || file.oldMode !== null || file.newMode !== null || file.newHeader !== null;
}

const enum Operation {
  Keep,
  Remove,
  Add,
  NoNewline,
}

function operationOf<U extends SliceOf<number>>(line: U): Operation | null {
  // Mail clients and editors strip the space of an empty line that is kept.
  switch (line.length > 0 ? line[0] : 32) {
    case 32:
      return Operation.Keep;
    case 45:
      return Operation.Remove;
    case 43:
      return Operation.Add;
    case 92:
      return Operation.NoNewline;
    default:
      return null;
  }
}

/** `hunk` counts from 0. */
export const enum ApplyErrorKind {
  /** `lines[line]` starts with none of ` `, `-`, `+` and `\`. */
  InvalidOperation,
  Mismatch,
}
export type ApplyError =
  | { readonly kind: ApplyErrorKind.InvalidOperation; readonly hunk: usize; readonly line: usize }
  | { readonly kind: ApplyErrorKind.Mismatch; readonly hunk: usize; readonly reason: Mismatch };

export const enum MismatchKind {
  /** The first difference where the hunk says it goes. `line` counts from 1. */
  Line,
  AlreadyApplied,
  Order,
  LastNewline,
}
export type Mismatch =
  | { readonly kind: MismatchKind.Line; readonly line: usize; readonly expected: Pinned<Vec<u16>>; readonly found: Pinned<Vec<u16>> | null }
  | { readonly kind: MismatchKind.AlreadyApplied }
  | { readonly kind: MismatchKind.Order }
  | { readonly kind: MismatchKind.LastNewline };

export function mismatchFmt(self: Mismatch, f: Formatter): true | null {
  switch (self.kind) {
    case MismatchKind.Line: {
      const { line, expected, found } = self;
      f.add(`expected ${debugText(formatted(f => encodedSliceFmt(EncodedSlice.utf16(expected.all()), f)))} at line ${line}`);
      if (found !== null) {
        f.add(`, found ${debugText(formatted(f => encodedSliceFmt(EncodedSlice.utf16(found.all()), f)))}`);
        return true;
      }
      f.add(", found the end of the source");
      return true;
    }
    case MismatchKind.AlreadyApplied:
      f.add("the source already has its changes");
      return true;
    case MismatchKind.Order:
      f.add("it goes before the end of the previous hunk");
      return true;
    case MismatchKind.LastNewline:
      f.add("the source does not end as the hunk says");
      return true;
  }
}

export class HunkToApply<T, U> implements Value {
  constructor(
    readonly oldStart: u32,
    readonly lines: Pinned<Vec<U>>,
  ) {}
}

class Step<T extends number, U extends SliceOf<T>> implements Value {
  constructor(
    readonly operation: Operation,
    readonly text: U,
    /** The `\r` after `text`. */
    readonly cr: T | null,
    /** Neither `\ No newline at end of file` nor the line that says it of. */
    readonly hasLineEnding: boolean,
  ) {}

  withCr(value: T | null): Step<T, U> {
    "use inline";
    return new Step<T, U>(this.operation, this.text, /* cr */ value, this.hasLineEnding);
  }

  hasNewline<T extends number, U extends SliceOf<T>>(this: Step<T, U>, indexOfUnit: (s: U, unit: T) => usize | null): boolean {
    return indexOfUnit(this.text, 10 as T) !== null;
  }

  len(this: Step<u16, Lasting<u16[]>>): usize {
    "use inline";
    const cr = this.cr;
    const all: Lasting<u16[]> = cr !== null ? [cr] : [];
    return this.text.length + all.length;
  }

  lenU8(this: Step<u8, Bytes>): usize {
    "use inline";
    const cr = this.cr;
    const all = cr !== null ? repeated(cr, 1) : NOTHING;
    return this.text.length + all.length;
  }
}

function stepsOf(lines: Lasting<Lasting<u16[]>[]>): Pinned<Vec<Step<u16, Lasting<u16[]>>>> | ThrownUsize {
  const all = pinned(new Vec<Step<u16, Lasting<u16[]>>>());
  all.reserve(lines.length);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const cr = line.length > 0 && is<u16>(line[line.length - 1], 13, u16FromU8) ? line[line.length - 1] : null;
    const all2: Lasting<u16[]> = cr !== null ? [cr] : [];
    const line2 = subarray(line, 0, line.length - all2.length);
    // No tool writes `\r` after the marker, so the patch was converted, and this line got one too.
    const at = i + 1;
    let holds: boolean;
    if (at < lines.length) {
      const line = lines[at];
      holds = is<u16>(line.length > 0 ? line[0] : null, ch("\\"), u16FromU8);
    } else {
      holds = false;
    }
    let isConverted = holds;
    if (isConverted) {
      const line = lines[i + 1];
      isConverted = is<u16>(line.length > 0 ? line[line.length - 1] : null, 13, u16FromU8);
    }
    const operation = operationOf(line2);
    if (operation === null) return new ThrownUsize(i);
    const all3: Lasting<u16[]> = 1 <= line2.length ? subarray(line2, 1) : [];
    const x = cr !== null && !isConverted ? cr : null;
    let holds2: boolean;
    if (i < lines.length) {
      const line = lines[i];
      holds2 = is<u16>(line.length > 0 ? line[0] : null, ch("\\"), u16FromU8);
    } else {
      holds2 = false;
    }
    let holds3 = !holds2;
    if (holds3) {
      const at = i + 1;
      let holds: boolean;
      if (at < lines.length) {
        const line = lines[at];
        holds = is<u16>(line.length > 0 ? line[0] : null, ch("\\"), u16FromU8);
      } else {
        holds = false;
      }
      holds3 = !holds;
    }
    all.push(new Step<u16, Lasting<u16[]>>(operation, /* text */ all3, /* cr */ x, /* hasLineEnding */ holds3));
  }
  return all;
}

function stepsOf_U8(lines: Lasting<Bytes[]>): Pinned<Vec<Step<u8, Bytes>>> | ThrownUsize {
  const all = pinned(new Vec<Step<u8, Bytes>>());
  all.reserve(lines.length);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const cr = line.length > 0 && is<u8>(line[line.length - 1], 13, u8FromU8) ? line[line.length - 1] : null;
    const bytes = cr !== null ? repeated(cr, 1) : NOTHING;
    const line2 = cut(line, 0, line.length - bytes.length);
    // No tool writes `\r` after the marker, so the patch was converted, and this line got one too.
    const at = i + 1;
    const holds = at < lines.length && holdsFor(lines[at], line => is<u8>(line.length > 0 ? line[0] : null, ch("\\"), u8FromU8));
    const isConverted = holds && holdsFor(lines[i + 1], line => is<u8>(line.length > 0 ? line[line.length - 1] : null, 13, u8FromU8));
    const operation = operationOf(line2);
    if (operation === null) return new ThrownUsize(i);
    const bytes2: Bytes = 1 <= line2.length ? cut(line2, 1) : NOTHING;
    const x = cr !== null && !isConverted ? cr : null;
    const holds2 =
      !(i < lines.length && holdsFor(lines[i], line => is<u8>(line.length > 0 ? line[0] : null, ch("\\"), u8FromU8))) &&
      holdsFor(
        i + 1,
        at => !(at < lines.length && holdsFor(lines[at], line => is<u8>(line.length > 0 ? line[0] : null, ch("\\"), u8FromU8))),
      );
    all.push(new Step<u8, Bytes>(operation, /* text */ bytes2, /* cr */ x, /* hasLineEnding */ holds2));
  }
  return all;
}

/** A patch with only `\n` gets `\r\n` for a source with only `\r\n`, and the other way round. */
function convertLineEndings(source: Lasting<u16[]>, hunks: Lasting<Pinned<Vec<Step<u16, Lasting<u16[]>>>>[]>): void {
  const terminated = subarray(source, 0, lineStart(source, source.length));
  if (terminated.length === 0) return;
  const terminated2 = subarray(terminated, 0, terminated.length - 1);
  let found: boolean = true;
  outer: for (const part of hunks) {
    for (const item of part.all()) {
      if (!(item.cr === null || item.operation === Operation.NoNewline)) {
        found = false;
        break outer;
      }
    }
  }
  if (found) {
    let rest: Lasting<u16[]> | null = terminated2;
    const next = (): Lasting<u16[]> | null => {
      const x = rest;
      if (x === null) return null;
      const text = rest;
      if (text === null) return null;
      const at = parserLineFrom(text, 0)[1];
      const line = subarray(x, 0, at);
      const after = subarray(x, at);
      rest = 1 <= after.length ? subarray(after, 1) : null;
      return line;
    };
    let holds: boolean = true;
    for (let item = next(); item !== null; item = next()) {
      if (!is<u16>(item.length > 0 ? item[item.length - 1] : null, 13, u16FromU8)) {
        holds = false;
        break;
      }
    }
    if (holds) {
      // On a line without a newline it is text.
      for (const part of hunks) {
        const all = part.all();
        for (let i = 0; i < all.length; i++) all[i] = all[i].withCr(all[i].hasLineEnding ? 13 : null);
      }
      return;
    }
  }
  let holds: boolean = true;
  outer: for (const part of hunks) {
    for (const item of part.all()) {
      if (!(item.cr !== null || !item.hasLineEnding)) {
        holds = false;
        break outer;
      }
    }
  }
  if (holds) {
    let holds2: boolean = false;
    outer: for (const part of hunks) {
      for (const item of part.all()) {
        if (item.cr !== null && (item.hasLineEnding || item.operation === Operation.NoNewline)) {
          holds2 = true;
          break outer;
        }
      }
    }
    if (holds2) {
      let rest: Lasting<u16[]> | null = terminated2;
      const next = (): Lasting<u16[]> | null => {
        const x = rest;
        if (x === null) return null;
        const text = rest;
        if (text === null) return null;
        const at = parserLineFrom(text, 0)[1];
        const line = subarray(x, 0, at);
        const after = subarray(x, at);
        rest = 1 <= after.length ? subarray(after, 1) : null;
        return line;
      };
      let holds: boolean = false;
      for (let item = next(); item !== null; item = next()) {
        if (is<u16>(item.length > 0 ? item[item.length - 1] : null, 13, u16FromU8)) {
          holds = true;
          break;
        }
      }
      if (!holds) {
        for (const part of hunks) {
          const all = part.all();
          for (let i = 0; i < all.length; i++) all[i] = all[i].withCr(null);
        }
      }
    }
  }
}

/** A patch with only `\n` gets `\r\n` for a source with only `\r\n`, and the other way round. */
function convertLineEndings_U8(source: Bytes, hunks: Lasting<Pinned<Vec<Step<u8, Bytes>>>[]>): void {
  const terminated = cut(source, 0, lineStart_U8(source, source.length));
  if (terminated.length === 0) return;
  const terminated2 = cut(terminated, 0, terminated.length - 1);
  let found: boolean = true;
  outer: for (const part of hunks) {
    for (const item of part.all()) {
      if (!(item.cr === null || item.operation === Operation.NoNewline)) {
        found = false;
        break outer;
      }
    }
  }
  if (found) {
    let rest: Bytes | null = terminated2;
    const next = (): Bytes | null => {
      const bytes = rest;
      if (bytes === null) return null;
      const text = rest;
      if (text === null) return null;
      const at = parserLineFrom_U8(text, 0)[1];
      const line = cut(bytes, 0, at);
      const after = cut(bytes, at);
      rest = 1 <= after.length ? cut(after, 1) : null;
      return line;
    };
    let holds: boolean = true;
    for (let item = next(); item !== null; item = next()) {
      if (!is<u8>(item.length > 0 ? item[item.length - 1] : null, 13, u8FromU8)) {
        holds = false;
        break;
      }
    }
    if (holds) {
      // On a line without a newline it is text.
      for (const part of hunks) {
        const all = part.all();
        for (let i = 0; i < all.length; i++) all[i] = all[i].withCr(all[i].hasLineEnding ? 13 : null);
      }
      return;
    }
  }
  let holds: boolean = true;
  outer: for (const part of hunks) {
    for (const item of part.all()) {
      if (!(item.cr !== null || !item.hasLineEnding)) {
        holds = false;
        break outer;
      }
    }
  }
  if (holds) {
    let holds2: boolean = false;
    outer: for (const part of hunks) {
      for (const item of part.all()) {
        if (item.cr !== null && (item.hasLineEnding || item.operation === Operation.NoNewline)) {
          holds2 = true;
          break outer;
        }
      }
    }
    if (holds2) {
      let rest: Bytes | null = terminated2;
      const next = (): Bytes | null => {
        const bytes = rest;
        if (bytes === null) return null;
        const text = rest;
        if (text === null) return null;
        const at = parserLineFrom_U8(text, 0)[1];
        const line = cut(bytes, 0, at);
        const after = cut(bytes, at);
        rest = 1 <= after.length ? cut(after, 1) : null;
        return line;
      };
      let holds: boolean = false;
      for (let item = next(); item !== null; item = next()) {
        if (is<u8>(item.length > 0 ? item[item.length - 1] : null, 13, u8FromU8)) {
          holds = true;
          break;
        }
      }
      if (!holds) {
        for (const part of hunks) {
          const all = part.all();
          for (let i = 0; i < all.length; i++) all[i] = all[i].withCr(null);
        }
      }
    }
  }
}

/** Where a line of `source.split("\n")` starts, counting a newline after each line, even the last. */
class Place implements Value {
  constructor(
    readonly line: usize,
    readonly unit: usize,
  ) {}

  withLine(value: usize): Place {
    "use inline";
    return new Place(value, this.unit);
  }

  withUnit(value: usize): Place {
    "use inline";
    return new Place(this.line, value);
  }

  static default(): Place {
    return new Place(0, 0);
  }

  /** The next line, if this one has `length` units. */
  after(length: usize): Place {
    const line = this.line + 1;
    const unit = this.unit + length + 1;
    return new Place(line, unit);
  }
}

/**
 * A last newline makes an empty last line. `end` moves by that line if `last_hunk` adds or removes the newline.
 * False if the source does not end as `last_hunk` says.
 */
function changeLastNewline<T extends number, U extends SliceOf<T>>(
  end: Ref<Place>,
  hasNewline: boolean,
  lastHunk: Lasting<Step<T, U>[]>,
): boolean {
  const count = Math.max(lastHunk.length + 1 - 2, 0);
  const x = anyFrom(0, count, i => {
    const to = i + 2;
    const one = lastHunk[i];
    const next = lastHunk[i + 1];
    return one.operation === Operation.Remove && next.operation === Operation.NoNewline;
  });
  const count2 = Math.max(lastHunk.length + 1 - 2, 0);
  const x2 = anyFrom(0, count2, i => {
    const to = i + 2;
    const one = lastHunk[i];
    const next = lastHunk[i + 1];
    return one.operation === Operation.Add && next.operation === Operation.NoNewline;
  });
  if (!x && !x2) return true;
  if (x && hasNewline) return false;
  if (!(x && x2)) {
    if (x && !x2) {
      end.value = end.value.after(0);
    } else if (!x && x2 && hasNewline) {
      const next = end.value.unit - 1;
      end.value = end.value.withLine(end.value.line - 1);
      end.value = end.value.withUnit(next);
    } else {
      return false;
    }
  }
  return true;
}

/** As if the end of the source had cut it short. */
function hasOnlyContextBefore<T extends number, U extends SliceOf<T>>(hunk: Lasting<Step<T, U>[]>): boolean {
  "use inline";
  return (
    hunk.length > 0 && hunk[0].operation === Operation.Keep && !(hunk.length > 0 && hunk[hunk.length - 1].operation === Operation.Keep)
  );
}

/** In lines. */
function growth<T extends number, U extends SliceOf<T>>(hunk: Lasting<Step<T, U>[]>): int {
  let count = 0;
  for (const item of hunk) {
    if (item.operation !== Operation.Add) continue;
    count++;
  }
  let count2 = 0;
  for (const item of hunk) {
    if (item.operation !== Operation.Remove) continue;
    count2++;
  }
  return count - count2;
}

const HASH_BASE: u64 = 0x9e3779b97f4a7c15n;

/** `hash` of some lines, extended by `line` and `cr`. A last `\r` counts the same in either. */
function roll(hash: u64, line: Lasting<u16[]>, cr: u16 | null): u64 {
  const text = cr !== null ? line : withoutCr(line);
  const hasCr = cr !== null || text.length < line.length;
  const line2 = hashWithSeed(
    u64(bitOf(hasCr)),
    storedAll(text, 2, (bytes, to, at) => {
      store16(to, at, load16(to, at) | bytes);
    }),
  );
  return wrapU64(wrapU64(hash * HASH_BASE) + line2);
}

/** `hash` of some lines, extended by `line` and `cr`. A last `\r` counts the same in either. */
function roll_U8(hash: u64, line: Bytes, cr: u8 | null): u64 {
  const text = cr !== null ? line : withoutCr_U8(line);
  const hasCr = cr !== null || text.length < line.length;
  const line2 = hashWithSeed(u64(bitOf(hasCr)), text);
  return wrapU64(wrapU64(hash * HASH_BASE) + line2);
}

class Source<T extends number, U extends SliceOf<T>> implements Value {
  constructor(
    public text: U,
    /** Without the empty one after the last newline. */
    readonly lineCount: usize,
    readonly end: Place,
    public index: Index | null,
    /** What is left for trying places, in all hunks together. */
    public work: usize,
  ) {}

  textFrom(this: Pinned<Source<u16, Lasting<u16[]>>>, unit: usize): Lasting<u16[]> {
    return unit <= this.text.length ? subarray(this.text, unit) : [];
  }

  textFromU8(this: Pinned<Source<u8, Bytes>>, unit: usize): Bytes {
    "use inline";
    return unit <= this.text.length ? cut(this.text, unit) : NOTHING;
  }

  /** Where `line` starts. It is not before `before`. */
  place(this: Pinned<Source<u16, Lasting<u16[]>>>, line: usize, before: Place): Place {
    const index = this.index;
    if (index !== null) return new Place(line, index.lengths.room[line]);
    // Counting the newlines of a block is faster than finding each. Only the last block is read line by line.
    let left: usize = line - before.line;
    let unit: usize = before.unit;
    const all: Lasting<u16[]> = this.textFrom(unit);
    for (let at = 0; left > 0 && at < all.length; at += 0x200) {
      const block: Lasting<u16[]> = subarray(all, at, Math.min(at + 0x200, all.length));
      const newlines = countUnit(block, 10);
      if (newlines >= left) break;
      left = left - newlines;
      unit = unit + block.length;
    }
    for (; left > 0 && unit < this.text.length; left--) unit = parserLineFrom(this.text, unit)[1] + 1;
    return new Place(line, unit + left);
  }

  /** Where `line` starts. It is not before `before`. */
  placeU8(this: Pinned<Source<u8, Bytes>>, line: usize, before: Place): Place {
    const index = this.index;
    if (index !== null) return new Place(line, index.lengths.room[line]);
    // Counting the newlines of a block is faster than finding each. Only the last block is read line by line.
    let left: usize = line - before.line;
    let unit: usize = before.unit;
    const all: Bytes = this.textFromU8(unit);
    for (let at = 0; left > 0 && at < all.length; at += 0x200) {
      const block: Bytes = cut(all, at, Math.min(at + 0x200, all.length));
      const newlines = countChar(block, 10);
      if (newlines >= left) break;
      left = left - newlines;
      unit = unit + block.length;
    }
    for (; left > 0 && unit < this.text.length; left--) unit = parserLineFrom_U8(this.text, unit)[1] + 1;
    return new Place(line, unit + left);
  }

  /** Appends the units from `from` to `to`. Past the end of the text they are the newlines that [`Place`] counts. */
  copy(this: Pinned<Source<u16, Lasting<u16[]>>>, out: Pinned<Vec<u16>>, from: Place, to: Place): void {
    const text = this.textFrom(from.unit);
    const length = to.unit - from.unit;
    const end = out.length + length;
    out.add(subarray(text, 0, Math.min(text.length, length)));
    out.resize(end, 10);
  }

  /** Appends the units from `from` to `to`. Past the end of the text they are the newlines that [`Place`] counts. */
  copyU8(this: Pinned<Source<u8, Bytes>>, out: Pinned<Buf>, from: Place, to: Place): void {
    const text = this.textFromU8(from.unit);
    const length = to.unit - from.unit;
    const end = out.length + length;
    out.add(cut(text, 0, Math.min(text.length, length)));
    out.resize(end, 10);
  }

  /** `wanted`, if it is a line of the source from `first` on. */
  declared(this: Pinned<Source<u16, Lasting<u16[]>>>, wanted: int, first: Place): Place | null {
    const line: usize | null = wanted >= 0 && wanted <= 0x7fffffffffff ? wanted : null;
    const line2: usize | null = line !== null && line >= first.line && line < this.lineCount ? line : null;
    return line2 !== null ? this.place(line2, first) : null;
  }

  /** `wanted`, if it is a line of the source from `first` on. */
  declaredU8(this: Pinned<Source<u8, Bytes>>, wanted: int, first: Place): Place | null {
    const line: usize | null = wanted >= 0 && wanted <= 0x7fffffffffff ? wanted : null;
    const line2: usize | null = line !== null && line >= first.line && line < this.lineCount ? line : null;
    return line2 !== null ? this.placeU8(line2, first) : null;
  }

  isApplied(this: Pinned<Source<u16, Lasting<u16[]>>>, steps: Lasting<Step<u16, Lasting<u16[]>>[]>, wanted: int, first: Place): boolean {
    const found = steps.some(item => {
      const operation = item.operation;
      if (!(operation === Operation.Keep || operation === Operation.Add)) return false;
      return item.operation === Operation.Add;
    });
    if (!found) return false;
    const at = this.declared(wanted, first);
    if (at !== null) {
      const line = at.line;
      let count = 0;
      for (const step of steps) {
        const operation = step.operation;
        if (!(operation === Operation.Keep || operation === Operation.Add)) continue;
        count++;
      }
      if (line + count > this.lineCount) return false;
      const all = pinned(new Vec<Step<u16, Lasting<u16[]>>>());
      for (const step of steps) {
        const operation = step.operation;
        if (!(operation === Operation.Keep || operation === Operation.Add)) continue;
        all.push(step);
      }
      let allSteps = all.all();
      let at2 = at;
      let steps2: [Step<u16, Lasting<u16[]>>, Place] | null = null;
      for (;;) {
        const left = allSteps;
        if (left.length === 0) break;
        allSteps = subarray(left, 1);
        const item = left[0];
        const f = (step: Step<u16, Lasting<u16[]>>): [Step<u16, Lasting<u16[]>>, Place] | null => {
          const textFrom = this.textFrom(at2.unit);
          const has =
            textFrom.length >= step.text.length && isSameList(subarray(textFrom, 0, step.text.length), step.text, (x, y) => x === y);
          const rest = has ? subarray(textFrom, step.text.length) : null;
          let x: Lasting<u16[]> | null;
          if (rest !== null) {
            const cr = step.cr;
            const all: Lasting<u16[]> = cr !== null ? [cr] : [];
            const has = rest.length >= all.length && isSameList(subarray(rest, 0, all.length), all, (x, y) => x === y);
            x = has ? subarray(rest, all.length) : null;
          } else {
            x = null;
          }
          const rest2 = x;
          if (rest2 !== null) {
            const rest = rest2;
            if (rest.length === 0 || is<u16>(rest.length > 0 ? rest[0] : null, 10, u16FromU8)) {
              at2 = at2.after(step.len());
              return null;
            }
          }
          return [step, at2];
        };
        const steps = f(item);
        if (steps !== null) {
          steps2 = steps;
          break;
        }
      }
      return steps2 === null;
    }
    return false;
  }

  isAppliedU8(this: Pinned<Source<u8, Bytes>>, steps: Lasting<Step<u8, Bytes>[]>, wanted: int, first: Place): boolean {
    const found = steps.some(item => {
      const operation = item.operation;
      if (!(operation === Operation.Keep || operation === Operation.Add)) return false;
      return item.operation === Operation.Add;
    });
    if (!found) return false;
    const at = this.declaredU8(wanted, first);
    if (at !== null) {
      const line = at.line;
      let count = 0;
      for (const step of steps) {
        const operation = step.operation;
        if (!(operation === Operation.Keep || operation === Operation.Add)) continue;
        count++;
      }
      if (line + count > this.lineCount) return false;
      const all = pinned(new Vec<Step<u8, Bytes>>());
      for (const step of steps) {
        const operation = step.operation;
        if (!(operation === Operation.Keep || operation === Operation.Add)) continue;
        all.push(step);
      }
      let allSteps = all.all();
      let at2 = at;
      let step: [Step<u8, Bytes>, Place] | null = null;
      for (;;) {
        const left = allSteps;
        if (left.length === 0) break;
        allSteps = subarray(left, 1);
        const item = left[0];
        const f = (step: Step<u8, Bytes>): [Step<u8, Bytes>, Place] | null => {
          const rest = stripPrefixBytes(this.textFromU8(at2.unit), step.text);
          const bytes = rest !== null ? stripPrefixBytes(rest, step.cr !== null ? repeated(step.cr, 1) : NOTHING) : null;
          if (bytes !== null && (bytes.length === 0 || is<u8>(bytes.length > 0 ? bytes[0] : null, 10, u8FromU8))) {
            at2 = at2.after(step.lenU8());
            return null;
          }
          return [step, at2];
        };
        const f2 = f(item);
        if (f2 !== null) {
          step = f2;
          break;
        }
      }
      return step === null;
    }
    return false;
  }

  /** Why [`Self::locate`] found nothing. */
  mismatch(this: Pinned<Source<u16, Lasting<u16[]>>>, steps: Lasting<Step<u16, Lasting<u16[]>>[]>, wanted: int, first: Place): Mismatch {
    "use cold";
    if (this.isApplied(steps, wanted, first)) return { kind: MismatchKind.AlreadyApplied };
    const all = pinned(new Vec<Step<u16, Lasting<u16[]>>>());
    for (const step of steps) {
      const operation = step.operation;
      if (!(operation === Operation.Keep || operation === Operation.Remove)) continue;
      all.push(step);
    }
    let old = all.all();
    const line = usizeOfInt(Math.min(Math.max(wanted, first.line), this.lineCount));
    const at = this.place(line, first);
    const left = this.lineCount - line;
    const ref: Gc<Ref<Lasting<Step<u16, Lasting<u16[]>>[]>>> = new Ref<Lasting<Step<u16, Lasting<u16[]>>[]>>(old);
    let found: usize | null = null;
    let count = 0;
    for (;;) {
      const left = ref.value;
      if (left.length === 0) break;
      ref.value = subarray(left, 1);
      if (left[0].hasNewline(u16IndexOfUnit)) {
        found = count;
        break;
      }
      count++;
    }
    const before = found;
    let difference: [Step<u16, Lasting<u16[]>>, Place] | null;
    if (before !== null) {
      const left2 = old;
      old = subarray(left2, Math.min(before, left2.length));
      const left3 = old;
      if (left3.length > 0) old = subarray(left3, 1);
      difference = left3.length > 0 ? [left3[0], this.place(line + Math.min(before, left), at)] : null;
    } else {
      const vec = pinned(new Vec<Step<u16, Lasting<u16[]>>>());
      let count = 0;
      while (count < left) {
        const left2 = old;
        if (left2.length === 0) break;
        old = subarray(left2, 1);
        const item = left2[0];
        count++;
        vec.push(item);
      }
      let steps = vec.all();
      let at2 = at;
      let steps2: [Step<u16, Lasting<u16[]>>, Place] | null = null;
      for (;;) {
        const left = steps;
        if (left.length === 0) break;
        steps = subarray(left, 1);
        const item = left[0];
        const f = (step: Step<u16, Lasting<u16[]>>): [Step<u16, Lasting<u16[]>>, Place] | null => {
          const textFrom = this.textFrom(at2.unit);
          const has =
            textFrom.length >= step.text.length && isSameList(subarray(textFrom, 0, step.text.length), step.text, (x, y) => x === y);
          const rest = has ? subarray(textFrom, step.text.length) : null;
          let x: Lasting<u16[]> | null;
          if (rest !== null) {
            const cr = step.cr;
            const all: Lasting<u16[]> = cr !== null ? [cr] : [];
            const has = rest.length >= all.length && isSameList(subarray(rest, 0, all.length), all, (x, y) => x === y);
            x = has ? subarray(rest, all.length) : null;
          } else {
            x = null;
          }
          const rest2 = x;
          if (rest2 !== null) {
            const rest = rest2;
            if (rest.length === 0 || is<u16>(rest.length > 0 ? rest[0] : null, 10, u16FromU8)) {
              at2 = at2.after(step.len());
              return null;
            }
          }
          return [step, at2];
        };
        const f2 = f(item);
        if (f2 !== null) {
          steps2 = f2;
          break;
        }
      }
      difference = steps2;
    }
    const steps2 = difference !== null ? (difference[1].line < this.lineCount ? difference : null) : null;
    let found2: Lasting<u16[]> | null;
    if (steps2 !== null) {
      const at = steps2[1];
      let rest: Lasting<u16[]> | null = this.textFrom(at.unit);
      const next = (): Lasting<u16[]> | null => {
        const x = rest;
        if (x === null) return null;
        const text = rest;
        if (text === null) return null;
        const at = parserLineFrom(text, 0)[1];
        const line = subarray(x, 0, at);
        const after = subarray(x, at);
        rest = 1 <= after.length ? subarray(after, 1) : null;
        return line;
      };
      const vec = pinned(new Vec<Lasting<u16[]>>());
      for (let item = next(); item !== null; item = null) vec.push(item);
      vec.all();
      let rest2: Lasting<u16[]> | null = this.textFrom(at.unit);
      const next2 = (): Lasting<u16[]> | null => {
        const x = rest2;
        if (x === null) return null;
        const text = rest2;
        if (text === null) return null;
        const at = parserLineFrom(text, 0)[1];
        const line = subarray(x, 0, at);
        const after = subarray(x, at);
        rest2 = 1 <= after.length ? subarray(after, 1) : null;
        return line;
      };
      const all2: Lasting<u16[]> = [];
      const vec2 = pinned(new Vec<Lasting<u16[]>>());
      for (let item = next2(); item !== null; item = null) vec2.push(item);
      const all3 = vec2.all();
      const count = all3.length;
      let found: Lasting<u16[]> | null = null;
      for (let i = 0; ; i++) {
        found = i < count ? all3[i] : all2;
        break;
      }
      found2 = found;
    } else {
      found2 = null;
    }
    let steps3: [Step<u16, Lasting<u16[]>>, usize] | null;
    if (difference !== null) {
      steps3 = [difference[0], difference[1].line];
    } else {
      const f = (): [Step<u16, Lasting<u16[]>>, usize] | null => {
        const left = old;
        if (left.length > 0) old = subarray(left, 1);
        if (left.length === 0) return null;
        return [left[0], this.lineCount];
      };
      steps3 = f();
    }
    if (steps3 === null) return { kind: MismatchKind.Order };
    const [step, line2] = steps3;
    const stepText = step.text;
    const all2: Lasting<u16[]> = found2 !== null ? found2 : [];
    const count2 = Math.min(stepText.length, all2.length);
    let count3 = 0;
    for (let i = 0; i < count2; i++) {
      const a = stepText[i];
      const b = all2[i];
      if (!architectureEq(a, b)) break;
      count3++;
    }
    const x = line2 + 1;
    const text = step.text;
    const from = Math.max(count3 - (0 + Math.trunc(MAX_QUOTED / 2)), 0);
    const cr = step.cr;
    const all3: Lasting<u16[]> = cr !== null ? [cr] : [];
    const vec = pinned(new Vec<u16>());
    let count4 = 0;
    outer: {
      for (let i = from; i < text.length; i++) {
        if (count4 >= MAX_QUOTED) break outer;
        count4++;
        vec.push(text[i]);
      }
      for (const item of all3) {
        if (count4 >= MAX_QUOTED) break outer;
        count4++;
        vec.push(item);
      }
    }
    const expected = pinned(widen(vec.all()));
    let x2: Pinned<Vec<u16>> | null;
    if (found2 !== null) {
      const from2 = Math.max(count3 - (0 + Math.trunc(MAX_QUOTED / 2)), 0);
      const all: Lasting<u16[]> = [];
      const vec = pinned(new Vec<u16>());
      let count = 0;
      outer: {
        for (let i = from2; i < found2.length; i++) {
          if (count >= MAX_QUOTED) break outer;
          count++;
          vec.push(found2[i]);
        }
        for (const item of all) {
          if (count >= MAX_QUOTED) break outer;
          count++;
          vec.push(item);
        }
      }
      x2 = widen(vec.all());
    } else {
      x2 = null;
    }
    return { kind: MismatchKind.Line, line: x, expected, found: x2 };
  }

  /** Why [`Self::locate`] found nothing. */
  mismatchU8(this: Pinned<Source<u8, Bytes>>, steps: Lasting<Step<u8, Bytes>[]>, wanted: int, first: Place): Mismatch {
    "use cold";
    if (this.isAppliedU8(steps, wanted, first)) return { kind: MismatchKind.AlreadyApplied };
    const all = pinned(new Vec<Step<u8, Bytes>>());
    for (const step of steps) {
      const operation = step.operation;
      if (!(operation === Operation.Keep || operation === Operation.Remove)) continue;
      all.push(step);
    }
    let old = all.all();
    const line = usizeOfInt(Math.min(Math.max(wanted, first.line), this.lineCount));
    const at = this.placeU8(line, first);
    const left = this.lineCount - line;
    const ref: Gc<Ref<Lasting<Step<u8, Bytes>[]>>> = new Ref<Lasting<Step<u8, Bytes>[]>>(old);
    let before: usize | null = null;
    let count = 0;
    for (;;) {
      const left = ref.value;
      if (left.length === 0) break;
      ref.value = subarray(left, 1);
      if (left[0].hasNewline(u8IndexOfUnit)) {
        before = count;
        break;
      }
      count++;
    }
    let difference: [Step<u8, Bytes>, Place] | null;
    if (before !== null) {
      const left2 = old;
      old = subarray(left2, Math.min(before, left2.length));
      const left3 = old;
      if (left3.length > 0) old = subarray(left3, 1);
      difference = left3.length > 0 ? [left3[0], this.placeU8(line + Math.min(before, left), at)] : null;
    } else {
      const vec = pinned(new Vec<Step<u8, Bytes>>());
      let count = 0;
      while (count < left) {
        const left2 = old;
        if (left2.length === 0) break;
        old = subarray(left2, 1);
        const item = left2[0];
        count++;
        vec.push(item);
      }
      let steps = vec.all();
      let at2 = at;
      let step: [Step<u8, Bytes>, Place] | null = null;
      for (;;) {
        const left = steps;
        if (left.length === 0) break;
        steps = subarray(left, 1);
        const item = left[0];
        const f = (step: Step<u8, Bytes>): [Step<u8, Bytes>, Place] | null => {
          const rest = stripPrefixBytes(this.textFromU8(at2.unit), step.text);
          const bytes = rest !== null ? stripPrefixBytes(rest, step.cr !== null ? repeated(step.cr, 1) : NOTHING) : null;
          if (bytes !== null && (bytes.length === 0 || is<u8>(bytes.length > 0 ? bytes[0] : null, 10, u8FromU8))) {
            at2 = at2.after(step.lenU8());
            return null;
          }
          return [step, at2];
        };
        const f2 = f(item);
        if (f2 !== null) {
          step = f2;
          break;
        }
      }
      difference = step;
    }
    const step2 = difference !== null ? (difference[1].line < this.lineCount ? difference : null) : null;
    let found2: Bytes | null;
    if (step2 !== null) {
      const at = step2[1];
      let rest: Bytes | null = this.textFromU8(at.unit);
      const next = (): Bytes | null => {
        const bytes = rest;
        if (bytes === null) return null;
        const text = rest;
        if (text === null) return null;
        const at = parserLineFrom_U8(text, 0)[1];
        const line = cut(bytes, 0, at);
        const after = cut(bytes, at);
        rest = 1 <= after.length ? cut(after, 1) : null;
        return line;
      };
      const vec = pinned(new Vec<Bytes>());
      for (let item = next(); item !== null; item = null) vec.push(item);
      vec.all();
      let rest2: Bytes | null = this.textFromU8(at.unit);
      const next2 = (): Bytes | null => {
        const bytes = rest2;
        if (bytes === null) return null;
        const text = rest2;
        if (text === null) return null;
        const at = parserLineFrom_U8(text, 0)[1];
        const line = cut(bytes, 0, at);
        const after = cut(bytes, at);
        rest2 = 1 <= after.length ? cut(after, 1) : null;
        return line;
      };
      const vec2 = pinned(new Vec<Bytes>());
      for (let item = next2(); item !== null; item = null) vec2.push(item);
      const bytess2 = vec2.all();
      const count = bytess2.length;
      let bytes: Bytes | null = null;
      for (let i = 0; ; i++) {
        bytes = i < count ? bytess2[i] : OF_TEXT_TABLE;
        break;
      }
      found2 = bytes;
    } else {
      found2 = null;
    }
    let step3: [Step<u8, Bytes>, usize] | null;
    if (difference !== null) {
      step3 = [difference[0], difference[1].line];
    } else {
      const f = (): [Step<u8, Bytes>, usize] | null => {
        const left = old;
        if (left.length > 0) old = subarray(left, 1);
        if (left.length === 0) return null;
        return [left[0], this.lineCount];
      };
      step3 = f();
    }
    if (step3 === null) return { kind: MismatchKind.Order };
    const [step, line2] = step3;
    const text = step.text;
    const all2 = found2 ?? NOTHING;
    const count2 = Math.min(text.length, all2.length);
    let count3 = 0;
    for (let i = 0; i < count2; i++) {
      const a = text[i];
      const b = all2[i];
      if (!behaviorEq(a, b)) break;
      count3++;
    }
    const x = line2 + 1;
    const stepText = step.text;
    const from = Math.max(count3 - (0 + Math.trunc(MAX_QUOTED / 2)), 0);
    const cr = step.cr;
    const all3: Lasting<u8[]> = cr !== null ? [cr] : [];
    const buf = pinned(new Buf());
    let count4 = 0;
    outer: {
      for (let i = from; i < stepText.length; i++) {
        if (count4 >= MAX_QUOTED) break outer;
        count4++;
        buf.push(stepText[i]);
      }
      for (const item of all3) {
        if (count4 >= MAX_QUOTED) break outer;
        count4++;
        buf.push(item);
      }
    }
    const expected = pinned(widen(buf.bytes()));
    let x2: Pinned<Vec<u16>> | null;
    if (found2 !== null) {
      const from2 = Math.max(count3 - (0 + Math.trunc(MAX_QUOTED / 2)), 0);
      const all: Lasting<u8[]> = [];
      const buf = pinned(new Buf());
      let count = 0;
      outer: {
        for (let i = from2; i < found2.length; i++) {
          if (count >= MAX_QUOTED) break outer;
          count++;
          buf.push(found2[i]);
        }
        for (const item of all) {
          if (count >= MAX_QUOTED) break outer;
          count++;
          buf.push(item);
        }
      }
      x2 = widen(buf.bytes());
    } else {
      x2 = null;
    }
    return { kind: MismatchKind.Line, line: x, expected, found: x2 };
  }

  /** The place from `first` on, nearest to `wanted`, that has what the hunk keeps and removes. */
  locate(
    this: Pinned<Source<u16, Lasting<u16[]>>>,
    steps: Lasting<Step<u16, Lasting<u16[]>>[]>,
    wanted: int,
    first: Place,
    prefersEnd: boolean,
  ): Place | null {
    let count = 0;
    for (const step of steps) {
      const operation = step.operation;
      if (!(operation === Operation.Keep || operation === Operation.Remove)) continue;
      count++;
    }
    // The empty line after the last newline can only be kept.
    const end =
      steps.length > 0 &&
      (steps[steps.length - 1].operation === Operation.Keep || steps[steps.length - 1].operation === Operation.NoNewline)
        ? this.end.line
        : this.lineCount;
    if (end < count) return null;
    const max = end - count;
    const min = first.line;
    if (count === 0) {
      const wanted2 = usizeOfInt(Math.min(Math.max(wanted, 0), max));
      return wanted2 >= min ? this.place(wanted2, first) : null;
    }
    if (min > max) return null;
    // `fits` would match such a line across two lines of the source.
    const found = steps.some(item => {
      const operation = item.operation;
      if (!(operation === Operation.Keep || operation === Operation.Remove)) return false;
      return item.hasNewline(u16IndexOfUnit);
    });
    if (found) return null;
    // It can fit again, next to what it added. Without context, having those lines can be chance.
    const hasNewline = is<u16>(this.text.length > 0 ? this.text[this.text.length - 1] : null, 10, u16FromU8);
    if (prefersEnd && this.lineCount >= count) {
      const line = this.lineCount - count;
      const x = this.text.length + bitOf(!hasNewline);
      let sum: usize = 0;
      for (const step of steps) {
        const operation = step.operation;
        if (!(operation === Operation.Keep || operation === Operation.Remove)) continue;
        sum += step.len() + 1;
      }
      if (x >= sum) {
        const unit = x - sum;
        if (unit >= first.unit) {
          let holds: boolean = unit === 0;
          if (!holds) {
            const at = unit - 1;
            holds = is<u16>(at < this.text.length ? this.text[at] : null, 10, u16FromU8);
          }
          if (holds) {
            let steps2: Step<u16, Lasting<u16[]>> | null = null;
            for (let i = steps.length - 1; i >= 0; i--) {
              const step = steps[i];
              const operation = step.operation;
              if (!(operation === Operation.Keep || operation === Operation.Remove)) continue;
              steps2 = step;
              break;
            }
            const result = steps2;
            if (result !== null && result.hasLineEnding === hasNewline) {
              const at = new Place(line, unit);
              const all = pinned(new Vec<Step<u16, Lasting<u16[]>>>());
              for (const step of steps) {
                const operation = step.operation;
                if (!(operation === Operation.Keep || operation === Operation.Remove)) continue;
                all.push(step);
              }
              let allSteps = all.all();
              let at2 = at;
              let steps2: [Step<u16, Lasting<u16[]>>, Place] | null = null;
              for (;;) {
                const left = allSteps;
                if (left.length === 0) break;
                allSteps = subarray(left, 1);
                const item = left[0];
                const f = (step: Step<u16, Lasting<u16[]>>): [Step<u16, Lasting<u16[]>>, Place] | null => {
                  const textFrom = this.textFrom(at2.unit);
                  const has =
                    textFrom.length >= step.text.length &&
                    isSameList(subarray(textFrom, 0, step.text.length), step.text, (x, y) => x === y);
                  const rest = has ? subarray(textFrom, step.text.length) : null;
                  let x: Lasting<u16[]> | null;
                  if (rest !== null) {
                    const cr = step.cr;
                    const all: Lasting<u16[]> = cr !== null ? [cr] : [];
                    const has = rest.length >= all.length && isSameList(subarray(rest, 0, all.length), all, (x, y) => x === y);
                    x = has ? subarray(rest, all.length) : null;
                  } else {
                    x = null;
                  }
                  const rest2 = x;
                  if (rest2 !== null) {
                    const rest = rest2;
                    if (rest.length === 0 || is<u16>(rest.length > 0 ? rest[0] : null, 10, u16FromU8)) {
                      at2 = at2.after(step.len());
                      return null;
                    }
                  }
                  return [step, at2];
                };
                const steps = f(item);
                if (steps !== null) {
                  steps2 = steps;
                  break;
                }
              }
              if (steps2 === null) {
                const moved = line - wanted;
                let isTwice: boolean = moved > 0 && moved === growth(steps);
                if (isTwice) {
                  const found = steps.some(item => {
                    const operation = item.operation;
                    if (!(operation === Operation.Keep || operation === Operation.Remove)) return false;
                    return item.operation === Operation.Keep;
                  });
                  isTwice = found && this.isApplied(steps, wanted, first);
                }
                return !isTwice ? new Place(line, unit) : null;
              }
            }
          }
        }
      }
    }
    const nearest = usizeOfInt(Math.min(Math.max(wanted, min), max));
    const at = this.place(nearest, first);
    const all = pinned(new Vec<Step<u16, Lasting<u16[]>>>());
    for (const step of steps) {
      const operation = step.operation;
      if (!(operation === Operation.Keep || operation === Operation.Remove)) continue;
      all.push(step);
    }
    let allSteps = all.all();
    let at2: Place = at;
    let steps2: [Step<u16, Lasting<u16[]>>, Place] | null = null;
    for (;;) {
      const left = allSteps;
      if (left.length === 0) break;
      allSteps = subarray(left, 1);
      const item = left[0];
      const f = (step: Step<u16, Lasting<u16[]>>): [Step<u16, Lasting<u16[]>>, Place] | null => {
        const textFrom = this.textFrom(at2.unit);
        const has =
          textFrom.length >= step.text.length && isSameList(subarray(textFrom, 0, step.text.length), step.text, (x, y) => x === y);
        const rest = has ? subarray(textFrom, step.text.length) : null;
        let x: Lasting<u16[]> | null;
        if (rest !== null) {
          const cr = step.cr;
          const all: Lasting<u16[]> = cr !== null ? [cr] : [];
          const has = rest.length >= all.length && isSameList(subarray(rest, 0, all.length), all, (x, y) => x === y);
          x = has ? subarray(rest, all.length) : null;
        } else {
          x = null;
        }
        const rest2 = x;
        if (rest2 !== null) {
          const rest = rest2;
          if (rest.length === 0 || is<u16>(rest.length > 0 ? rest[0] : null, 10, u16FromU8)) {
            at2 = at2.after(step.len());
            return null;
          }
        }
        return [step, at2];
      };
      const steps = f(item);
      if (steps !== null) {
        steps2 = steps;
        break;
      }
    }
    const fitsHere = steps2 === null;
    if (prefersEnd || !fitsHere) {
      const found = steps.some(item => {
        const operation = item.operation;
        if (!(operation === Operation.Keep || operation === Operation.Remove)) return false;
        return item.operation === Operation.Keep;
      });
      if (found && this.isApplied(steps, wanted, at)) return null;
    }
    if (fitsHere) return at;
    if (this.index === null) {
      let rest: Lasting<u16[]> | null = this.textFrom(0);
      const next = (): Lasting<u16[]> | null => {
        const x = rest;
        if (x === null) return null;
        const text = rest;
        if (text === null) return null;
        const at = parserLineFrom(text, 0)[1];
        const line = subarray(x, 0, at);
        const after = subarray(x, at);
        rest = 1 <= after.length ? subarray(after, 1) : null;
        return line;
      };
      const all: Lasting<u16[]> = [];
      const vec = pinned(new Vec<Lasting<u16[]>>());
      for (let item = next(); item !== null; item = next()) vec.push(item);
      const vecAll = vec.all();
      const count = vecAll.length;
      const line = this.end.line;
      const count2 = this.end.line + 1;
      const index: [Pinned<Vec<u64>>, Pinned<Vec<u32>>] = [pinned(roomy<u64>(count2)), pinned(roomy<u32>(count2))];
      const all2: Lasting<[u64, u32][]> = [[0n, 0]];
      const [list, indexList] = index;
      for (const item of all2) {
        list.push(item[0]);
        indexList.push(item[1]);
      }
      let state: [u64, u32] = [0n, 0];
      for (let i = 0; i < line; i++) {
        const x = state;
        const line2 = i < count ? vecAll[i] : all;
        const next = roll(state[0], line2, null);
        const next2 = (((state[1] + line2.length) >>> 0) + 1) >>> 0;
        state = [next, state[1]];
        state = [state[0], next2];
        list.push(state[0]);
        indexList.push(state[1]);
      }
      const [hashes, lengths] = index;
      this.index = new Index(hashes, lengths);
    }
    const hashes = this.index.hashes;
    let hash: u64 = 0n;
    for (const step of steps) {
      const operation = step.operation;
      if (!(operation === Operation.Keep || operation === Operation.Remove)) continue;
      hash = roll(hash, step.text, step.cr);
    }
    const shift = wrappingPowU64(HASH_BASE, count >>> 0);
    const end2 = Math.max(max - nearest, nearest - min) + 1;
    let sum: usize = 0;
    for (const step of steps) {
      const operation = step.operation;
      if (!(operation === Operation.Keep || operation === Operation.Remove)) continue;
      sum += step.len() + 1;
    }
    let work: usize = this.work;
    for (let part = 1; part < end2; part++) {
      const later: usize | null = nearest + part <= max ? nearest + part : null;
      const x: usize | null = nearest >= part ? (nearest - part >= min ? nearest - part : null) : null;
      const all: Lasting<usize[]> = later !== null ? [later] : [];
      const all2: Lasting<usize[]> = x !== null ? [x] : [];
      const allCount = all.length;
      const count2 = allCount + all2.length;
      for (let i = 0; i < count2; i++) {
        const at = i < allCount ? all[i] : all2[i - allCount];
        if (wrapU64(hashes.room[at + count] - wrapU64(hashes.room[at] * shift)) === hash) {
          const at2 = this.place(at, first);
          const vec = pinned(new Vec<Step<u16, Lasting<u16[]>>>());
          for (const step of steps) {
            const operation = step.operation;
            if (!(operation === Operation.Keep || operation === Operation.Remove)) continue;
            vec.push(step);
          }
          let vecSteps = vec.all();
          let at10: Place = at2;
          let steps2: [Step<u16, Lasting<u16[]>>, Place] | null = null;
          for (;;) {
            const left = vecSteps;
            if (left.length === 0) break;
            vecSteps = subarray(left, 1);
            const item = left[0];
            const f = (step: Step<u16, Lasting<u16[]>>): [Step<u16, Lasting<u16[]>>, Place] | null => {
              const textFrom = this.textFrom(at10.unit);
              const has =
                textFrom.length >= step.text.length && isSameList(subarray(textFrom, 0, step.text.length), step.text, (x, y) => x === y);
              const rest = has ? subarray(textFrom, step.text.length) : null;
              let x: Lasting<u16[]> | null;
              if (rest !== null) {
                const cr = step.cr;
                const all: Lasting<u16[]> = cr !== null ? [cr] : [];
                const has = rest.length >= all.length && isSameList(subarray(rest, 0, all.length), all, (x, y) => x === y);
                x = has ? subarray(rest, all.length) : null;
              } else {
                x = null;
              }
              const rest2 = x;
              if (rest2 !== null) {
                const rest = rest2;
                if (rest.length === 0 || is<u16>(rest.length > 0 ? rest[0] : null, 10, u16FromU8)) {
                  at10 = at10.after(step.len());
                  return null;
                }
              }
              return [step, at10];
            };
            const steps = f(item);
            if (steps !== null) {
              steps2 = steps;
              break;
            }
          }
          if (steps2 === null) {
            this.work = work;
            return at2;
          }
          if (work < sum) return null;
          work -= sum;
        }
        if (work < 1) return null;
        work -= 1;
      }
    }
    return null;
  }

  /** The place from `first` on, nearest to `wanted`, that has what the hunk keeps and removes. */
  locateU8(
    this: Pinned<Source<u8, Bytes>>,
    steps: Lasting<Step<u8, Bytes>[]>,
    wanted: int,
    first: Place,
    prefersEnd: boolean,
  ): Place | null {
    let count = 0;
    for (const step of steps) {
      const operation = step.operation;
      if (!(operation === Operation.Keep || operation === Operation.Remove)) continue;
      count++;
    }
    // The empty line after the last newline can only be kept.
    const end =
      steps.length > 0 &&
      (steps[steps.length - 1].operation === Operation.Keep || steps[steps.length - 1].operation === Operation.NoNewline)
        ? this.end.line
        : this.lineCount;
    if (end < count) return null;
    const max = end - count;
    const min = first.line;
    if (count === 0) {
      const wanted2 = usizeOfInt(Math.min(Math.max(wanted, 0), max));
      return wanted2 >= min ? this.placeU8(wanted2, first) : null;
    }
    if (min > max) return null;
    // `fits` would match such a line across two lines of the source.
    const found = steps.some(item => {
      const operation = item.operation;
      if (!(operation === Operation.Keep || operation === Operation.Remove)) return false;
      return item.hasNewline(u8IndexOfUnit);
    });
    if (found) return null;
    // It can fit again, next to what it added. Without context, having those lines can be chance.
    const hasNewline = is<u8>(this.text.length > 0 ? this.text[this.text.length - 1] : null, 10, u8FromU8);
    if (prefersEnd && this.lineCount >= count) {
      const line = this.lineCount - count;
      const x = this.text.length + bitOf(!hasNewline);
      let sum: usize = 0;
      for (const step of steps) {
        const operation = step.operation;
        if (!(operation === Operation.Keep || operation === Operation.Remove)) continue;
        sum += step.lenU8() + 1;
      }
      if (x >= sum) {
        const unit = x - sum;
        if (
          unit >= first.unit &&
          (unit === 0 || holdsFor(unit - 1, at => is<u8>(at < this.text.length ? this.text[at] : null, 10, u8FromU8)))
        ) {
          let step: Step<u8, Bytes> | null = null;
          for (let i = steps.length - 1; i >= 0; i--) {
            const stepsStep = steps[i];
            const operation = stepsStep.operation;
            if (!(operation === Operation.Keep || operation === Operation.Remove)) continue;
            step = stepsStep;
            break;
          }
          const result = step;
          if (result !== null && result.hasLineEnding === hasNewline) {
            const at = new Place(line, unit);
            const all = pinned(new Vec<Step<u8, Bytes>>());
            for (const step of steps) {
              const operation = step.operation;
              if (!(operation === Operation.Keep || operation === Operation.Remove)) continue;
              all.push(step);
            }
            let allSteps = all.all();
            let at2 = at;
            let step: [Step<u8, Bytes>, Place] | null = null;
            for (;;) {
              const left = allSteps;
              if (left.length === 0) break;
              allSteps = subarray(left, 1);
              const item = left[0];
              const f = (step: Step<u8, Bytes>): [Step<u8, Bytes>, Place] | null => {
                const rest = stripPrefixBytes(this.textFromU8(at2.unit), step.text);
                const bytes = rest !== null ? stripPrefixBytes(rest, step.cr !== null ? repeated(step.cr, 1) : NOTHING) : null;
                if (bytes !== null && (bytes.length === 0 || is<u8>(bytes.length > 0 ? bytes[0] : null, 10, u8FromU8))) {
                  at2 = at2.after(step.lenU8());
                  return null;
                }
                return [step, at2];
              };
              const f2 = f(item);
              if (f2 !== null) {
                step = f2;
                break;
              }
            }
            if (step === null) {
              const moved = line - wanted;
              let isTwice: boolean = moved > 0 && moved === growth(steps);
              if (isTwice) {
                const found = steps.some(item => {
                  const operation = item.operation;
                  if (!(operation === Operation.Keep || operation === Operation.Remove)) return false;
                  return item.operation === Operation.Keep;
                });
                isTwice = found && this.isAppliedU8(steps, wanted, first);
              }
              return !isTwice ? new Place(line, unit) : null;
            }
          }
        }
      }
    }
    const nearest = usizeOfInt(Math.min(Math.max(wanted, min), max));
    const at = this.placeU8(nearest, first);
    const all = pinned(new Vec<Step<u8, Bytes>>());
    for (const step of steps) {
      const operation = step.operation;
      if (!(operation === Operation.Keep || operation === Operation.Remove)) continue;
      all.push(step);
    }
    let allSteps = all.all();
    let at2: Place = at;
    let step: [Step<u8, Bytes>, Place] | null = null;
    for (;;) {
      const left = allSteps;
      if (left.length === 0) break;
      allSteps = subarray(left, 1);
      const item = left[0];
      const f = (step: Step<u8, Bytes>): [Step<u8, Bytes>, Place] | null => {
        const rest = stripPrefixBytes(this.textFromU8(at2.unit), step.text);
        const bytes = rest !== null ? stripPrefixBytes(rest, step.cr !== null ? repeated(step.cr, 1) : NOTHING) : null;
        if (bytes !== null && (bytes.length === 0 || is<u8>(bytes.length > 0 ? bytes[0] : null, 10, u8FromU8))) {
          at2 = at2.after(step.lenU8());
          return null;
        }
        return [step, at2];
      };
      const f2 = f(item);
      if (f2 !== null) {
        step = f2;
        break;
      }
    }
    const fitsHere = step === null;
    if (prefersEnd || !fitsHere) {
      const found = steps.some(item => {
        const operation = item.operation;
        if (!(operation === Operation.Keep || operation === Operation.Remove)) return false;
        return item.operation === Operation.Keep;
      });
      if (found && this.isAppliedU8(steps, wanted, at)) return null;
    }
    if (fitsHere) return at;
    if (this.index === null) {
      let rest: Bytes | null = this.textFromU8(0);
      const next = (): Bytes | null => {
        const bytes = rest;
        if (bytes === null) return null;
        const text = rest;
        if (text === null) return null;
        const at = parserLineFrom_U8(text, 0)[1];
        const line = cut(bytes, 0, at);
        const after = cut(bytes, at);
        rest = 1 <= after.length ? cut(after, 1) : null;
        return line;
      };
      const vec = pinned(new Vec<Bytes>());
      for (let item = next(); item !== null; item = next()) vec.push(item);
      const bytess = vec.all();
      const count = bytess.length;
      const line = this.end.line;
      const count2 = this.end.line + 1;
      const index: [Pinned<Vec<u64>>, Pinned<Vec<u32>>] = [pinned(roomy<u64>(count2)), pinned(roomy<u32>(count2))];
      const all: Lasting<[u64, u32][]> = [[0n, 0]];
      const [list, indexList] = index;
      for (const item of all) {
        list.push(item[0]);
        indexList.push(item[1]);
      }
      let state: [u64, u32] = [0n, 0];
      for (let i = 0; i < line; i++) {
        const line2 = i < count ? bytess[i] : OF_TEXT_TABLE;
        const next = roll_U8(state[0], line2, null);
        const next2 = (((state[1] + (line2.length >>> 0)) >>> 0) + 1) >>> 0;
        state = [next, state[1]];
        state = [state[0], next2];
        list.push(state[0]);
        indexList.push(state[1]);
      }
      const [hashes, lengths] = index;
      this.index = new Index(hashes, lengths);
    }
    const hashes = this.index.hashes;
    let hash: u64 = 0n;
    for (const step of steps) {
      const operation = step.operation;
      if (!(operation === Operation.Keep || operation === Operation.Remove)) continue;
      hash = roll_U8(hash, step.text, step.cr);
    }
    const shift = wrappingPowU64(HASH_BASE, count >>> 0);
    const end2 = Math.max(max - nearest, nearest - min) + 1;
    let sum: usize = 0;
    for (const step of steps) {
      const operation = step.operation;
      if (!(operation === Operation.Keep || operation === Operation.Remove)) continue;
      sum += step.lenU8() + 1;
    }
    let work: usize = this.work;
    for (let part = 1; part < end2; part++) {
      const later: usize | null = nearest + part <= max ? nearest + part : null;
      const x: usize | null = nearest >= part ? (nearest - part >= min ? nearest - part : null) : null;
      const all: Lasting<usize[]> = later !== null ? [later] : [];
      const all2: Lasting<usize[]> = x !== null ? [x] : [];
      const allCount = all.length;
      const count2 = allCount + all2.length;
      for (let i = 0; i < count2; i++) {
        const at = i < allCount ? all[i] : all2[i - allCount];
        if (wrapU64(hashes.room[at + count] - wrapU64(hashes.room[at] * shift)) === hash) {
          const at2 = this.placeU8(at, first);
          const vec = pinned(new Vec<Step<u8, Bytes>>());
          for (const step of steps) {
            const operation = step.operation;
            if (!(operation === Operation.Keep || operation === Operation.Remove)) continue;
            vec.push(step);
          }
          let vecSteps = vec.all();
          let at10: Place = at2;
          let step: [Step<u8, Bytes>, Place] | null = null;
          for (;;) {
            const left = vecSteps;
            if (left.length === 0) break;
            vecSteps = subarray(left, 1);
            const item = left[0];
            const f = (step: Step<u8, Bytes>): [Step<u8, Bytes>, Place] | null => {
              const rest = stripPrefixBytes(this.textFromU8(at10.unit), step.text);
              const bytes = rest !== null ? stripPrefixBytes(rest, step.cr !== null ? repeated(step.cr, 1) : NOTHING) : null;
              if (bytes !== null && (bytes.length === 0 || is<u8>(bytes.length > 0 ? bytes[0] : null, 10, u8FromU8))) {
                at10 = at10.after(step.lenU8());
                return null;
              }
              return [step, at10];
            };
            const f2 = f(item);
            if (f2 !== null) {
              step = f2;
              break;
            }
          }
          if (step === null) {
            this.work = work;
            return at2;
          }
          if (work < sum) return null;
          work -= sum;
        }
        if (work < 1) return null;
        work -= 1;
      }
    }
    return null;
  }
}

/** Hunks can be made to each search the whole source, or to have its hash everywhere. */
const WORK: usize = 1 << 22;

const WORK_PER_UNIT: usize = 16;

/** Entry `n` is for the first `n` lines. */
class Index implements Value {
  constructor(
    /** Trying a place takes one step, however much of the hunk matches there. */
    readonly hashes: Pinned<Vec<u64>>,
    /** With their newlines. A JS string has at most `i32::MAX` units. */
    readonly lengths: Pinned<Vec<u32>>,
  ) {}
}

export function apply(source: Lasting<u16[]>, hunks: Lasting<HunkToApply<u16, Lasting<u16[]>>[]>): Vec<u16> {
  const steps = pinned(roomy<Pinned<Vec<Step<u16, Lasting<u16[]>>>>>(hunks.length));
  for (let hunk = 0; hunk < hunks.length; hunk++) {
    const stepsOf2 = stepsOf(hunks[hunk].lines.all());
    let e: ThrownUsize;
    if (stepsOf2 instanceof ThrownUsize) {
      e = stepsOf2;
      throw new ThrownPatchApplyError({ kind: ApplyErrorKind.InvalidOperation, hunk, line: e.error });
    }
    steps.push(stepsOf2);
  }
  convertLineEndings(source, steps.all());
  // Without the empty one after the last newline.
  const lineCount = splitCount<u16, Lasting<u16[]>>(TextDiffTokensSplit.Lines, source, u16FromU8, u16Units);
  const hasNewline = source.length === 0 || is<u16>(source.length > 0 ? source[source.length - 1] : null, 10, u16FromU8);
  let end: Place = new Place(lineCount + bitOf(hasNewline), source.length + 1);
  const lastHunk: Lasting<Step<u16, Lasting<u16[]>>[]> = steps.length > 0 ? steps.room[steps.length - 1].all() : [];
  const hasMarker = lastHunk.some(x => !x.hasLineEnding);
  if (hasMarker) {
    const ref = new Ref<Place>(end);
    const result = changeLastNewline(ref, hasNewline, lastHunk);
    end = ref.value;
    if (!result) {
      const hunk = Math.max(hunks.length - (0 + 1), 0);
      throw new ThrownPatchApplyError({ kind: ApplyErrorKind.Mismatch, hunk, reason: { kind: MismatchKind.LastNewline } });
    }
  }
  const isMadeAtEnd = hasMarker || hasOnlyContextBefore(lastHunk);
  const all = steps.all();
  let sum: usize = 0;
  for (const part of all) {
    for (const item of part.all()) {
      if (item.operation !== Operation.Add) continue;
      sum += item.len() + 1;
    }
  }
  const steps2 = steps.all();
  let sum2: usize = 0;
  for (const part of steps2) {
    for (const item of part.all()) {
      if (item.operation !== Operation.Remove) continue;
      sum2 += item.len() + 1;
    }
  }
  const growth = Math.max(sum - sum2, 0);
  // A hunk may not fit, so no more than twice the source is reserved.
  const out = pinned(roomy<u16>(end.unit + Math.min(growth, source.length)));
  const source2 = pinned(
    new Source<u16, Lasting<u16[]>>(/* text */ source, lineCount, end, /* index */ null, WORK + WORK_PER_UNIT * source.length),
  );
  // Lines that a hunk keeps after its last change are not copied yet: the next hunk can start among them.
  let copied = Place.default();
  let offset: int = 0;
  const hunksEnd = hunks.length;
  const steps3 = steps.all();
  const count = Math.min(hunks.length, steps3.length);
  const count2 = Math.min(hunksEnd, count);
  for (let i = 0; i < count2; i++) {
    const left = hunksEnd - 1 - i;
    const hunk = hunks[i];
    const steps = steps3[i];
    const declared = Math.max(hunk.oldStart - 1, 0);
    const prefersEnd = left === 0 && isMadeAtEnd;
    const at = source2.locate(steps.all(), declared + offset, copied, prefersEnd);
    if (at === null) {
      const reason = source2.mismatch(steps.all(), declared + offset, copied);
      const hunk = Math.max(hunks.length - (left + 1), 0);
      throw new ThrownPatchApplyError({ kind: ApplyErrorKind.Mismatch, hunk, reason });
    }
    let at2 = at;
    offset = at2.line - declared;
    source2.copy(out, copied, at2);
    copied = at2;
    let hasLastLine: boolean = false;
    for (const step of steps.all()) {
      const holds = !step.hasLineEnding && (step.operation === Operation.Add || step.operation === Operation.Remove);
      hasLastLine ||= holds;
      const next = at2.after(step.len());
      switch (step.operation) {
        case Operation.Keep:
          at2 = next;
          break;
        case Operation.Remove:
          source2.copy(out, copied, at2);
          at2 = next;
          copied = next;
          break;
        case Operation.Add: {
          source2.copy(out, copied, at2);
          copied = at2;
          out.add(step.text);
          const cr = step.cr;
          if (cr !== null) out.push(cr);
          out.push(10);
          break;
        }
        default:
          break;
      }
    }
    if (copied.line > lineCount || (hasLastLine && at2.line < lineCount)) {
      const hunk = Math.max(hunks.length - (left + 1), 0);
      throw new ThrownPatchApplyError({ kind: ApplyErrorKind.Mismatch, hunk, reason: { kind: MismatchKind.LastNewline } });
    }
  }
  source2.copy(out, copied, end);
  if (out.length > 0) out.pop();
  // Half of a line ending, unless a line without a newline had it.
  if (
    is<u16>(out.length > 0 ? out.room[out.length - 1] : null, 13, u16FromU8) &&
    !is<u16>(source2.text.length > 0 ? source2.text[source2.text.length - 1] : null, 13, u16FromU8)
  ) {
    const steps2 = steps.all();
    const vec = pinned(new Vec<Step<u16, Lasting<u16[]>>>());
    for (const part of steps2) {
      for (const item of part.all()) vec.push(item);
    }
    const vecSteps = vec.all();
    let found: Step<u16, Lasting<u16[]>> | null = null;
    for (let i = vecSteps.length - 1; i >= 0; i--) {
      const vecStep = vecSteps[i];
      if (vecStep.operation === Operation.Add) {
        found = vecStep;
        break;
      }
    }
    const lastAdded = found;
    if (lastAdded === null || lastAdded.hasLineEnding) {
      const hunk = Math.max(hunks.length - (0 + 1), 0);
      throw new ThrownPatchApplyError({ kind: ApplyErrorKind.Mismatch, hunk, reason: { kind: MismatchKind.LastNewline } });
    }
  }
  return out.moved();
}

export function apply_U8(source: Bytes, hunks: Lasting<HunkToApply<u8, Bytes>[]>): Buf {
  const steps = pinned(roomy<Pinned<Vec<Step<u8, Bytes>>>>(hunks.length));
  for (let hunk = 0; hunk < hunks.length; hunk++) {
    const stepsOf2 = stepsOf_U8(hunks[hunk].lines.all());
    let e: ThrownUsize;
    if (stepsOf2 instanceof ThrownUsize) {
      e = stepsOf2;
      throw new ThrownPatchApplyError({ kind: ApplyErrorKind.InvalidOperation, hunk, line: e.error });
    }
    steps.push(stepsOf2);
  }
  convertLineEndings_U8(source, steps.all());
  // Without the empty one after the last newline.
  const lineCount = splitCount<u8, Bytes>(TextDiffTokensSplit.Lines, source, u8FromU8, u8Units);
  const hasNewline = source.length === 0 || is<u8>(source.length > 0 ? source[source.length - 1] : null, 10, u8FromU8);
  let end: Place = new Place(lineCount + bitOf(hasNewline), source.length + 1);
  const lastHunk: Lasting<Step<u8, Bytes>[]> = steps.length > 0 ? steps.room[steps.length - 1].all() : [];
  const hasMarker = lastHunk.some(x => !x.hasLineEnding);
  if (hasMarker) {
    const ref = new Ref<Place>(end);
    const result = changeLastNewline(ref, hasNewline, lastHunk);
    end = ref.value;
    if (!result) {
      const hunk = Math.max(hunks.length - (0 + 1), 0);
      throw new ThrownPatchApplyError({ kind: ApplyErrorKind.Mismatch, hunk, reason: { kind: MismatchKind.LastNewline } });
    }
  }
  const isMadeAtEnd = hasMarker || hasOnlyContextBefore(lastHunk);
  const all = steps.all();
  let sum: usize = 0;
  for (const part of all) {
    for (const item of part.all()) {
      if (item.operation !== Operation.Add) continue;
      sum += item.lenU8() + 1;
    }
  }
  const steps2 = steps.all();
  let sum2: usize = 0;
  for (const part of steps2) {
    for (const item of part.all()) {
      if (item.operation !== Operation.Remove) continue;
      sum2 += item.lenU8() + 1;
    }
  }
  const growth = Math.max(sum - sum2, 0);
  // A hunk may not fit, so no more than twice the source is reserved.
  const out = pinned(new Buf(end.unit + Math.min(growth, source.length)));
  const source2 = pinned(new Source<u8, Bytes>(/* text */ source, lineCount, end, /* index */ null, WORK + WORK_PER_UNIT * source.length));
  // Lines that a hunk keeps after its last change are not copied yet: the next hunk can start among them.
  let copied = Place.default();
  let offset: int = 0;
  const hunksEnd = hunks.length;
  const steps3 = steps.all();
  const count = Math.min(hunks.length, steps3.length);
  const count2 = Math.min(hunksEnd, count);
  for (let i = 0; i < count2; i++) {
    const left = hunksEnd - 1 - i;
    const hunk = hunks[i];
    const steps = steps3[i];
    const declared = Math.max(hunk.oldStart - 1, 0);
    const prefersEnd = left === 0 && isMadeAtEnd;
    const at = source2.locateU8(steps.all(), declared + offset, copied, prefersEnd);
    if (at === null) {
      const reason = source2.mismatchU8(steps.all(), declared + offset, copied);
      const hunk = Math.max(hunks.length - (left + 1), 0);
      throw new ThrownPatchApplyError({ kind: ApplyErrorKind.Mismatch, hunk, reason });
    }
    let at2 = at;
    offset = at2.line - declared;
    source2.copyU8(out, copied, at2);
    copied = at2;
    let hasLastLine: boolean = false;
    for (const step of steps.all()) {
      const holds = !step.hasLineEnding && (step.operation === Operation.Add || step.operation === Operation.Remove);
      hasLastLine ||= holds;
      const next = at2.after(step.lenU8());
      switch (step.operation) {
        case Operation.Keep:
          at2 = next;
          break;
        case Operation.Remove:
          source2.copyU8(out, copied, at2);
          at2 = next;
          copied = next;
          break;
        case Operation.Add: {
          source2.copyU8(out, copied, at2);
          copied = at2;
          out.add(step.text);
          const cr = step.cr;
          if (cr !== null) out.push(cr);
          out.push(10);
          break;
        }
        default:
          break;
      }
    }
    if (copied.line > lineCount || (hasLastLine && at2.line < lineCount)) {
      const hunk = Math.max(hunks.length - (left + 1), 0);
      throw new ThrownPatchApplyError({ kind: ApplyErrorKind.Mismatch, hunk, reason: { kind: MismatchKind.LastNewline } });
    }
  }
  source2.copyU8(out, copied, end);
  if (out.length > 0) out.pop();
  // Half of a line ending, unless a line without a newline had it.
  if (
    is<u8>(out.length > 0 ? out.room[out.length - 1] : null, 13, u8FromU8) &&
    !is<u8>(source2.text.length > 0 ? source2.text[source2.text.length - 1] : null, 13, u8FromU8)
  ) {
    const steps2 = steps.all();
    const vec = pinned(new Vec<Step<u8, Bytes>>());
    for (const part of steps2) {
      for (const item of part.all()) vec.push(item);
    }
    const vecSteps = vec.all();
    let lastAdded: Step<u8, Bytes> | null = null;
    for (let i = vecSteps.length - 1; i >= 0; i--) {
      const vecStep = vecSteps[i];
      if (vecStep.operation === Operation.Add) {
        lastAdded = vecStep;
        break;
      }
    }
    if (lastAdded === null || lastAdded.hasLineEnding) {
      const hunk = Math.max(hunks.length - (0 + 1), 0);
      throw new ThrownPatchApplyError({ kind: ApplyErrorKind.Mismatch, hunk, reason: { kind: MismatchKind.LastNewline } });
    }
  }
  return out.moved();
}

export class ThrownPatchApplyError {
  constructor(readonly error: ApplyError) {}
}

export class ThrownPatchParseError {
  constructor(readonly error: ParseError) {}
}

// From src/text_diff/patch.rs:
// Unified diffs: a port of `structuredPatch`, `formatPatch`, `parsePatch` and `applyPatch` of the package `diff` 9.0.0.
// https://github.com/kpdecker/jsdiff/tree/v9.0.0/src/patch
//
// jsdiff is Copyright (c) 2009-2015, Kevin Decker <kpdecker@gmail.com>,
// licensed under the BSD 3-Clause License.
