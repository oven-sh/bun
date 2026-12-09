"use on demand";
import { areSameUnits } from "../../rust/alike.ts";
import { bytesOfUnits } from "../../rust/units.ts";
import { Buf, utf8Of, zeros } from "../../rust/buf.ts";
import {
  type Bytes,
  bytesOf,
  cut,
  isAsciiAlphanumeric,
  isAsciiDigit,
  isAsciiGraphic,
  isAsciiLetter,
  isSame,
  kept,
  startsWithText,
} from "../../rust/bytes.ts";
import { Ref, USIZE_MAX, isSomeAnd, unreachable } from "../../rust/core.ts";
import { Formatter, displayed, formatted, isSameLetter } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { fromU32, maxU64, saturatingAddU32, saturatingMulU32 } from "../../rust/integers.ts";
import { allFrom, anyFrom, with4, with5 } from "../../rust/lists.ts";
import { type Aim, ToPlace, aimed } from "../../rust/pointers.ts";
import { encodeUtf16Char, isControlChar, swapped16, wrappingMulUsize } from "../../rust/rare.ts";
import { Records, roomyRecords } from "../../rust/records.ts";
import {
  type ListLike,
  type SliceOf,
  Vec,
  type VecLike,
  filled,
  isSameList,
  isSameSlice,
  mappedList,
  pinned,
  roomy,
} from "../../rust/vec.ts";
import { addressOfBytes, bitOf, ch, copyOver, int, letters, load16, subarray, u64, wrapU64 } from "dough";
import {
  ArrayJSON,
  JsonTape,
  type JsonValue,
  JsonValueKind,
  ObjectJSON,
  PropertyJSON,
  StrEncoding,
  type TapeAlloc,
  TapeAllocKind,
} from "../ast/e.ts";
import { type Data, DataKind, Expr } from "../ast/expr.ts";
import { AddErrorOptions, LOC_EMPTY, type Loc, type Log, type Source } from "../ast/index.ts";
import { babyVecIntoBumpSlice, vecIntoBumpSlice } from "../bun-alloc/mimalloc-arena.ts";
import { encodeWtf8Rune, toUtf8FromLatin1, wtf8ByteSequenceLength } from "../bun-core/index.ts";
import { indexOf } from "../bun-core/string/immutable.ts";
import { decodeWtf8RuneT } from "../bun-core/string/immutable/unicode.ts";
import type { StackCheck } from "../bun-core/util.ts";
import { CLASS_ALWAYS, CLASS_GT, CLASS_LT, CLASS_TAG } from "../codegen/xml-byte-class.ts";
import {
  type AutoHashContext,
  HashMap,
  type MapEntry,
  MapEntryKind,
  OfAutoHashContext16,
  OfAutoHashContext24,
  OfAutoHashContext25,
  autoHashContextCtxEql_U8s,
  autoHashContextCtxEql_U8s_2,
  autoHashContextCtxHash_U8s_2,
  mapEntryOrDefault_U16sAttListU16AutoHashContext,
  mapEntryOrDefault_U8sAttListU8AutoHashContext,
} from "../collections/zig-hash-map.ts";
import { columnFlagsNe, u8NePartialEq } from "../common/answers.ts";
import { OfU162, OfU8 } from "../common/manuals.ts";
import { ThrownDecodeUtf16Error, ThrownSourceTooLarge } from "../common/records.ts";
import { OF_TEXT_TABLE } from "../common/tables.ts";
import { ownEndElement, ownEndElement_2, ownFmt, ownFmt_2, ownIntoDataStore, ownText, ownText_2 } from "../common/traits.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import {
  alloc as mimallocArenaAlloc,
  allocSliceCopy2,
  allocSliceFillDefault,
  allocSliceFillDefault_U8,
  allocUninitSlice,
} from "../model/alloc/mimalloc-arena.ts";
import { DecodeUtf16 } from "../model/core/char/decode.ts";
import { BorrowedBuf } from "../model/core/io/borrowed-buf.ts";
import { init, isSafeToRecurse } from "../model/core/util.ts";
import { xmlStructuralIndex16Chunk, xmlStructuralIndexChunk } from "../model/highway.ts";
import { ErrorKind, ThrownParsersErrorError, errorFrom_42 } from "./error.ts";
import { XML_BYTE_CLASS_AT_HAND } from "./tables.ts";
import { StructuralIndex } from "./xml-index.ts";
import { OfU32 } from "../sema/atom.ts";
import { WithUtf8Len, withErrorsLe_230, withErrorsUtf8 } from "../simdutf-sys/simdutf.ts";

const KEY_DATA_N: usize = 4;

const KEY_DATA_B: Bytes = bytesOf("data");

const KEY_DATA_W: [u16, u16, u16, u16] = KEYDATAWiden();

const KEY_DATA_TABLE: Lasting<u16[]> = [KEY_DATA_W[0], KEY_DATA_W[1], KEY_DATA_W[2], KEY_DATA_W[3]];

const KEY_NAME_N: usize = 4;

const KEY_NAME_B: Bytes = bytesOf("name");

const KEY_NAME_W: [u16, u16, u16, u16] = KEYNAMEWiden();

const KEY_NAME_TABLE: Lasting<u16[]> = [KEY_NAME_W[0], KEY_NAME_W[1], KEY_NAME_W[2], KEY_NAME_W[3]];

const KEY_TEXT_N: usize = 5;

const KEY_TEXT_B: Bytes = bytesOf("#text");

const KEY_TEXT_W: [u16, u16, u16, u16, u16] = KEYTEXTWiden();

const KEY_TEXT_TABLE: Lasting<u16[]> = [KEY_TEXT_W[0], KEY_TEXT_W[1], KEY_TEXT_W[2], KEY_TEXT_W[3], KEY_TEXT_W[4]];

/**
 * Bit 0: an ASCII `NameStartChar`; bit 1: an ASCII `NameChar`. Zero for
 * bytes >= 0x80, which callers decode separately.
 */
const NAME_ASCII: Bytes = bytesOf(
  "\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0002\u0002\u0000\u0002\u0002\u0002\u0002\u0002\u0002\u0002\u0002\u0002\u0002\u0003\u0000\u0000\u0000\u0000\u0000\u0000\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0000\u0000\u0000\u0000\u0003\u0000\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0003\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000",
);

const NAME_ASCII_AT_HAND: Inline<Bytes, 256> = NAME_ASCII.slice();

function copied10U16(x: Lasting<u16[]>): Lasting<u16[]> {
  "use inline";
  return pinned(new Room10U16(x.slice())).all;
}

function copied6U16(x: Lasting<u16[]>): Lasting<u16[]> {
  "use inline";
  return pinned(new Room6U16(x.slice())).all;
}

function copied7U16(x: Lasting<u16[]>): Lasting<u16[]> {
  "use inline";
  return pinned(new Room7U16(x.slice())).all;
}

function copied8U16(x: Lasting<u16[]>): Lasting<u16[]> {
  "use inline";
  return pinned(new Room8U16(x.slice())).all;
}

function equalsKind(kinds: Kind<u16, Lasting<u16[]>>, kinds2: Kind<u16, Lasting<u16[]>>): boolean {
  switch (kinds.kind) {
    case KindTag.Eof:
      return (
        kinds2.kind === KindTag.Eof &&
        (kinds.value === null || kinds2.value === null
          ? kinds.value === null && kinds2.value === null
          : areSameUnits(kinds.value, kinds2.value))
      );
    case KindTag.Name:
      return kinds2.kind === KindTag.Name && isSameList(kinds.value, kinds2.value, (x, y) => x === y);
    case KindTag.Nmtoken:
      return kinds2.kind === KindTag.Nmtoken && isSameList(kinds.value, kinds2.value, (x, y) => x === y);
    case KindTag.Hash:
      return kinds2.kind === KindTag.Hash && isSameList(kinds.value, kinds2.value, (x, y) => x === y);
    case KindTag.PeReference:
      return kinds2.kind === KindTag.PeReference && isSameList(kinds.value, kinds2.value, (x, y) => x === y);
    case KindTag.Percent:
      return kinds2.kind === KindTag.Percent;
    case KindTag.PercentName:
      return kinds2.kind === KindTag.PercentName && isSameList(kinds.value, kinds2.value, (x, y) => x === y);
    case KindTag.Literal:
      return kinds2.kind === KindTag.Literal && isSameList(kinds.value, kinds2.value, (x, y) => x === y);
    case KindTag.Eq:
      return kinds2.kind === KindTag.Eq;
    case KindTag.Gt:
      return kinds2.kind === KindTag.Gt;
    case KindTag.SlashGt:
      return kinds2.kind === KindTag.SlashGt;
    case KindTag.ParenOpen:
      return kinds2.kind === KindTag.ParenOpen;
    case KindTag.ParenClose:
      return kinds2.kind === KindTag.ParenClose;
    case KindTag.Bar:
      return kinds2.kind === KindTag.Bar;
    case KindTag.Comma:
      return kinds2.kind === KindTag.Comma;
    case KindTag.Question:
      return kinds2.kind === KindTag.Question;
    case KindTag.Star:
      return kinds2.kind === KindTag.Star;
    case KindTag.Plus:
      return kinds2.kind === KindTag.Plus;
    case KindTag.BracketOpen:
      return kinds2.kind === KindTag.BracketOpen;
    case KindTag.BracketClose:
      return kinds2.kind === KindTag.BracketClose;
    case KindTag.Decl:
      return kinds2.kind === KindTag.Decl && kinds.value === kinds2.value;
    case KindTag.XmlDecl:
      return kinds2.kind === KindTag.XmlDecl;
    case KindTag.Comment:
      return kinds2.kind === KindTag.Comment && isSameList(kinds.value, kinds2.value, (x, y) => x === y);
    case KindTag.Pi:
      return (
        kinds2.kind === KindTag.Pi &&
        isSameList(kinds.first, kinds2.first, (x, y) => x === y) &&
        isSameList(kinds.second, kinds2.second, (x, y) => x === y)
      );
    case KindTag.StartTag:
      return kinds2.kind === KindTag.StartTag && isSameList(kinds.value, kinds2.value, (x, y) => x === y);
    case KindTag.EndTag:
      return kinds2.kind === KindTag.EndTag && isSameList(kinds.value, kinds2.value, (x, y) => x === y);
    case KindTag.Text:
      return kinds2.kind === KindTag.Text && isSameList(kinds.value, kinds2.value, (x, y) => x === y);
    case KindTag.Unexpected:
      return kinds2.kind === KindTag.Unexpected && kinds.value === kinds2.value;
  }
}

function equalsKindU8(kind: Kind<u8, Bytes>, kind2: Kind<u8, Bytes>): boolean {
  switch (kind.kind) {
    case KindTag.Eof:
      return (
        kind2.kind === KindTag.Eof &&
        (kind.value === null || kind2.value === null ? kind.value === null && kind2.value === null : isSame(kind.value, kind2.value))
      );
    case KindTag.Name:
      return kind2.kind === KindTag.Name && isSame(kind.value, kind2.value);
    case KindTag.Nmtoken:
      return kind2.kind === KindTag.Nmtoken && isSame(kind.value, kind2.value);
    case KindTag.Hash:
      return kind2.kind === KindTag.Hash && isSame(kind.value, kind2.value);
    case KindTag.PeReference:
      return kind2.kind === KindTag.PeReference && isSame(kind.value, kind2.value);
    case KindTag.Percent:
      return kind2.kind === KindTag.Percent;
    case KindTag.PercentName:
      return kind2.kind === KindTag.PercentName && isSame(kind.value, kind2.value);
    case KindTag.Literal:
      return kind2.kind === KindTag.Literal && isSame(kind.value, kind2.value);
    case KindTag.Eq:
      return kind2.kind === KindTag.Eq;
    case KindTag.Gt:
      return kind2.kind === KindTag.Gt;
    case KindTag.SlashGt:
      return kind2.kind === KindTag.SlashGt;
    case KindTag.ParenOpen:
      return kind2.kind === KindTag.ParenOpen;
    case KindTag.ParenClose:
      return kind2.kind === KindTag.ParenClose;
    case KindTag.Bar:
      return kind2.kind === KindTag.Bar;
    case KindTag.Comma:
      return kind2.kind === KindTag.Comma;
    case KindTag.Question:
      return kind2.kind === KindTag.Question;
    case KindTag.Star:
      return kind2.kind === KindTag.Star;
    case KindTag.Plus:
      return kind2.kind === KindTag.Plus;
    case KindTag.BracketOpen:
      return kind2.kind === KindTag.BracketOpen;
    case KindTag.BracketClose:
      return kind2.kind === KindTag.BracketClose;
    case KindTag.Decl:
      return kind2.kind === KindTag.Decl && kind.value === kind2.value;
    case KindTag.XmlDecl:
      return kind2.kind === KindTag.XmlDecl;
    case KindTag.Comment:
      return kind2.kind === KindTag.Comment && isSame(kind.value, kind2.value);
    case KindTag.Pi:
      return kind2.kind === KindTag.Pi && isSame(kind.first, kind2.first) && isSame(kind.second, kind2.second);
    case KindTag.StartTag:
      return kind2.kind === KindTag.StartTag && isSame(kind.value, kind2.value);
    case KindTag.EndTag:
      return kind2.kind === KindTag.EndTag && isSame(kind.value, kind2.value);
    case KindTag.Text:
      return kind2.kind === KindTag.Text && isSame(kind.value, kind2.value);
    case KindTag.Unexpected:
      return kind2.kind === KindTag.Unexpected && kind.value === kind2.value;
  }
}

function filled10U16(x: u16): Lasting<u16[]> {
  "use inline";
  return pinned(new Room10U16(new Array<u16>(10).fill(x))).all;
}

function filled6U16(x: u16): Lasting<u16[]> {
  "use inline";
  return pinned(new Room6U16(new Array<u16>(6).fill(x))).all;
}

function filled7U16(x: u16): Lasting<u16[]> {
  "use inline";
  return pinned(new Room7U16(new Array<u16>(7).fill(x))).all;
}

function filled8U16(x: u16): Lasting<u16[]> {
  "use inline";
  return pinned(new Room8U16(new Array<u16>(8).fill(x))).all;
}

export function u16FromU16(self: u16): u16 {
  return self;
}

export function u16KEYATTRIBUTES(): Lasting<u16[]> {
  return U16_KEY_ATTRIBUTES;
}

export function u16KEYCHILDREN(): Lasting<u16[]> {
  return U16_KEY_CHILDREN;
}

export function u16KEYCOMMENT(): Lasting<u16[]> {
  return U16_KEY_COMMENT;
}

export function u16KEYDATA(): Lasting<u16[]> {
  return U16_KEY_DATA;
}

export function u16KEYNAME(): Lasting<u16[]> {
  return U16_KEY_NAME;
}

export function u16KEYTARGET(): Lasting<u16[]> {
  return U16_KEY_TARGET;
}

export function u16KEYTEXT(): Lasting<u16[]> {
  return U16_KEY_TEXT;
}

export function u16WIDE(): boolean {
  return U16_WIDE;
}

export function u8Ascii(self: u8): u8 {
  return self;
}

export function u8Bytes(self: Bytes): Bytes {
  return self;
}

export function u8KEYATTRIBUTES(): Bytes {
  return U8_KEY_ATTRIBUTES;
}

export function u8KEYCHILDREN(): Bytes {
  return U8_KEY_CHILDREN;
}

export function u8KEYCOMMENT(): Bytes {
  return U8_KEY_COMMENT;
}

export function u8KEYDATA(): Bytes {
  return U8_KEY_DATA;
}

export function u8KEYNAME(): Bytes {
  return U8_KEY_NAME;
}

export function u8KEYTARGET(): Bytes {
  return U8_KEY_TARGET;
}

export function u8KEYTEXT(): Bytes {
  return U8_KEY_TEXT;
}

export function u8Low(self: u8): u8 {
  return self;
}

export function u8WIDE(): boolean {
  return U8_WIDE;
}

/** Scalar stop classes for the contexts that skip ahead (see `Scanner.nextStop`). */
const STOP_CONTENT: u8 = CLASS_LT | CLASS_GT | CLASS_ALWAYS;

const STOP_ATT_VALUE: u8 = CLASS_LT | CLASS_GT | CLASS_ALWAYS | CLASS_TAG;

const STOP_SKIPPED: u8 = CLASS_ALWAYS;

export class Options implements Value {
  constructor(
    /** Build the compact object shape (`true`) or the node tree (`false`). */
    readonly compact: boolean,
    readonly encoding: InputEncoding,
  ) {}

  withEncoding(value: InputEncoding): Options {
    "use inline";
    return new Options(this.compact, value);
  }
}

/**
 * What the bytes handed to the parser are, which decides how much of
 * §4.3.3 (BOM / UTF-16 detection, the `encoding` declaration) applies.
 */
export const enum InputEncoding {
  /**
   * Raw bytes (`XML.parse` of a Buffer/Blob): full detection, and a
   * declaration that contradicts the bytes is an error.
   */
  Bytes,
  /**
   * A file read by the module loader: detection applies, but the file
   * reader has already converted UTF-16LE-with-BOM to UTF-8 and stripped
   * UTF-8 byte-order marks, so a UTF-16 declaration on UTF-8 input is
   * taken as already satisfied rather than as a contradiction.
   */
  File,
  /**
   * Already-decoded text (a JS string, re-encoded as UTF-8): nothing to
   * detect; the declaration is checked for syntax but not acted upon.
   */
  Text,
  /**
   * Already-decoded text, one byte per character (a Latin-1 JS string,
   * borrowed as is). Strings in the result are Latin-1 too; a character
   * reference above U+00FF cannot be represented and the parse stops
   * with `Error.NeedsWiderEncoding`.
   */
  Latin1,
}

/**
 * Parses `source` (UTF-8 bytes, or Latin-1 with `InputEncoding.Latin1`)
 * into `E.ObjectJSON` / `E.ArrayJSON` rows whose tape (and every string
 * that does not borrow the source) lives in `bump`.
 */
export function xmlParse(source: Pinned<Source>, log: Log, options: Options): Expr | ThrownParsersErrorError {
  const contents = cowDeref_U8s(source.contents);
  const result = xmlParseUnits_U8(source, contents, log, options);
  if (result instanceof ThrownParsersErrorError) return result;
  return result;
}

/**
 * `parse` for a UTF-16 document (a 16-bit JS string):
 * the strings in the result are UTF-16 as well. `source` is only what
 * diagnostics are attributed to and what the length limit is checked on.
 */
export function xmlParseUtf16(source: Pinned<Source>, units: Lasting<u16[]>, log: Log, options: Options): Expr | ThrownParsersErrorError {
  "use inline";
  options = options.withEncoding(InputEncoding.Text);
  const result = xmlParseUnits(source, units, log, options);
  if (result instanceof ThrownParsersErrorError) return result;
  return result;
}

function xmlParseUnits(source: Pinned<Source>, contents: Lasting<u16[]>, log: Log, options: Options): Expr | ThrownParsersErrorError {
  try {
    source.checkParseableLen(log, "XML document");
  } catch (e) {
    if (!(e instanceof ThrownSourceTooLarge)) throw e;
    return new ThrownParsersErrorError(errorFrom_42());
  }
  const encoding = u16WIDE() ? StrEncoding.Utf16 : options.encoding === InputEncoding.Latin1 ? StrEncoding.Latin1 : StrEncoding.Utf8;
  const tape = pinned(Tape.newIn(contents.length * 2, encoding));
  let root: Expr | ThrownXmlPErr;
  if (options.compact) {
    root = Parser.new(
      source,
      contents,
      log,
      options,
      pinned(CompactSink.new<u16, typeof OfU162, Lasting<u16[]>>(tape, OfU162)),
    ).parseDocument();
  } else {
    root = Parser.new(
      source,
      contents,
      log,
      options,
      pinned(NodeSink.new<u16, typeof OfU162, Lasting<u16[]>>(tape, OfU162)),
    ).parseDocumentU16();
  }
  if (!(root instanceof ThrownXmlPErr)) return root;
  if (root instanceof ThrownXmlPErr && root.error === PErr.Syntax) return new ThrownParsersErrorError({ kind: ErrorKind.SyntaxError });
  if (root instanceof ThrownXmlPErr && root.error === PErr.StackOverflow) {
    return new ThrownParsersErrorError({ kind: ErrorKind.StackOverflow });
  }
  return new ThrownParsersErrorError({ kind: ErrorKind.NeedsWiderEncoding });
}

function xmlParseUnits_U8(source: Pinned<Source>, contents: Bytes, log: Log, options: Options): Expr | ThrownParsersErrorError {
  try {
    source.checkParseableLen(log, "XML document");
  } catch (e) {
    if (!(e instanceof ThrownSourceTooLarge)) throw e;
    return new ThrownParsersErrorError(errorFrom_42());
  }
  const encoding = u8WIDE() ? StrEncoding.Utf16 : options.encoding === InputEncoding.Latin1 ? StrEncoding.Latin1 : StrEncoding.Utf8;
  const tape = pinned(Tape.newIn(contents.length * 1, encoding));
  let root: Expr | ThrownXmlPErr;
  if (options.compact) {
    root = Parser.newU8(source, contents, log, options, pinned(CompactSink.new<u8, typeof OfU8, Bytes>(tape, OfU8))).parseDocumentU8();
  } else {
    root = Parser.newU8(source, contents, log, options, pinned(NodeSink.new<u8, typeof OfU8, Bytes>(tape, OfU8))).parseDocumentBytes();
  }
  if (!(root instanceof ThrownXmlPErr)) return root;
  if (root instanceof ThrownXmlPErr && root.error === PErr.Syntax) return new ThrownParsersErrorError({ kind: ErrorKind.SyntaxError });
  if (root instanceof ThrownXmlPErr && root.error === PErr.StackOverflow) {
    return new ThrownParsersErrorError({ kind: ErrorKind.StackOverflow });
  }
  return new ThrownParsersErrorError({ kind: ErrorKind.NeedsWiderEncoding });
}

const enum PErr {
  /** Already logged. */
  Syntax,
  StackOverflow,
  /** See `InputEncoding.Latin1`. */
  NeedsWiderEncoding,
}

/**
 * Entity expansion is bounded the way expat bounds it (billion laughs): once
 * the text produced by parsing passes the threshold, it may not exceed
 * `MAX_AMPLIFICATION` times the size of the document. (expat activates at
 * 8 MiB; internal entities are the only kind expanded here, and a document
 * that small legitimately producing more than 1 MiB from them is unheard of,
 * so the work an attacker can force is capped lower.)
 */
const AMPLIFICATION_THRESHOLD: u64 = 0x100000n; // 0x400n * 0x400n

const MAX_AMPLIFICATION: u64 = 100n;

/** Entity references open at any one time (the depth of the reference chain). */
const MAX_ENTITY_DEPTH: usize = 0x100;

const U8_WIDE: boolean = false;

export function u8Value(self: u8): u32 {
  return self;
}

export function fromU16(given: u16): u8 {
  unreachable();
}

export function u8StructuralIndexChunk(
  chunk: Bytes,
  baseOffset: usize,
  out: Pinned<BorrowedBuf<u32, Lasting<u32[]>>>,
  state: Lasting<u64[]>,
): void {
  xmlStructuralIndexChunk(chunk, baseOffset, out, state);
}

const U8_KEY_TEXT: Bytes = bytesOf("#text");

const U8_KEY_NAME: Bytes = bytesOf("name");

const U8_KEY_ATTRIBUTES: Bytes = bytesOf("attributes");

const U8_KEY_CHILDREN: Bytes = bytesOf("children");

const U8_KEY_COMMENT: Bytes = bytesOf("comment");

const U8_KEY_TARGET: Bytes = bytesOf("target");

const U8_KEY_DATA: Bytes = bytesOf("data");

const KEY_ATTRIBUTES_B: Bytes = bytesOf("attributes");

const KEY_CHILDREN_B: Bytes = bytesOf("children");

const KEY_COMMENT_B: Bytes = bytesOf("comment");

const KEY_TARGET_B: Bytes = bytesOf("target");

const KEY_ATTRIBUTES_N: usize = 10;

const KEY_CHILDREN_N: usize = 8;

const KEY_COMMENT_N: usize = 7;

const KEY_TARGET_N: usize = 6;

function KEYATTRIBUTESWiden(): Lasting<u16[]> {
  const out = filled10U16(0);
  let i: usize = 0;
  while (i < KEY_ATTRIBUTES_N) {
    out[i] = KEY_ATTRIBUTES_B[i];
    i++;
  }
  return copied10U16(out);
}

function KEYCHILDRENWiden(): Lasting<u16[]> {
  const out = filled8U16(0);
  let i: usize = 0;
  while (i < KEY_CHILDREN_N) {
    out[i] = KEY_CHILDREN_B[i];
    i++;
  }
  return copied8U16(out);
}

function KEYCOMMENTWiden(): Lasting<u16[]> {
  const out = filled7U16(0);
  let i: usize = 0;
  while (i < KEY_COMMENT_N) {
    out[i] = KEY_COMMENT_B[i];
    i++;
  }
  return copied7U16(out);
}

function KEYDATAWiden(): [u16, u16, u16, u16] {
  "use inline";
  let out: [u16, u16, u16, u16] = [0, 0, 0, 0];
  let i: usize = 0;
  while (i < KEY_DATA_N) {
    out = with4(out, i, KEY_DATA_B[i]);
    i++;
  }
  return out;
}

function KEYNAMEWiden(): [u16, u16, u16, u16] {
  "use inline";
  let out: [u16, u16, u16, u16] = [0, 0, 0, 0];
  let i: usize = 0;
  while (i < KEY_NAME_N) {
    out = with4(out, i, KEY_NAME_B[i]);
    i++;
  }
  return out;
}

function KEYTARGETWiden(): Lasting<u16[]> {
  const out = filled6U16(0);
  let i: usize = 0;
  while (i < KEY_TARGET_N) {
    out[i] = KEY_TARGET_B[i];
    i++;
  }
  return copied6U16(out);
}

function KEYTEXTWiden(): [u16, u16, u16, u16, u16] {
  let out: [u16, u16, u16, u16, u16] = [0, 0, 0, 0, 0];
  let i: usize = 0;
  while (i < KEY_TEXT_N) {
    out = with5(out, i, KEY_TEXT_B[i]);
    i++;
  }
  return out;
}

class Room10U16 implements Value {
  constructor(readonly all: Inline<Lasting<u16[]>, 10>) {}
}

const KEY_ATTRIBUTES_W: Lasting<u16[]> = KEYATTRIBUTESWiden();

class Room8U16 implements Value {
  constructor(readonly all: Inline<Lasting<u16[]>, 8>) {}
}

const KEY_CHILDREN_W: Lasting<u16[]> = KEYCHILDRENWiden();

class Room7U16 implements Value {
  constructor(readonly all: Inline<Lasting<u16[]>, 7>) {}
}

const KEY_COMMENT_W: Lasting<u16[]> = KEYCOMMENTWiden();

class Room6U16 implements Value {
  constructor(readonly all: Inline<Lasting<u16[]>, 6>) {}
}

const KEY_TARGET_W: Lasting<u16[]> = KEYTARGETWiden();

const U16_WIDE: boolean = true;

export function low(self: u16): u8 {
  "use inline";
  if (self < 0x100) return self & 255;
  return 255;
}

export function u16Value(self: u16): u32 {
  return self;
}

export function ascii(b: u8): u16 {
  return b;
}

export function UnitBytes(units: Lasting<u16[]>): Bytes {
  "use inline";
  return bytesOfUnits(units);
}

export function fromBytes(given: Bytes): Lasting<u16[]> {
  unreachable();
}

export function u16StructuralIndexChunk(
  chunk: Lasting<u16[]>,
  baseOffset: usize,
  out: Pinned<BorrowedBuf<u32, Lasting<u32[]>>>,
  state: Lasting<u64[]>,
): void {
  xmlStructuralIndex16Chunk(chunk, baseOffset, out, state);
}

const U16_KEY_TEXT: Lasting<u16[]> = KEY_TEXT_TABLE;

const U16_KEY_NAME: Lasting<u16[]> = KEY_NAME_TABLE;

const U16_KEY_ATTRIBUTES: Lasting<u16[]> = KEY_ATTRIBUTES_W;

const U16_KEY_CHILDREN: Lasting<u16[]> = KEY_CHILDREN_W;

const U16_KEY_COMMENT: Lasting<u16[]> = KEY_COMMENT_W;

const U16_KEY_TARGET: Lasting<u16[]> = KEY_TARGET_W;

const U16_KEY_DATA: Lasting<u16[]> = KEY_DATA_TABLE;

/** `units` spell the ASCII `lit`. */
function eqAscii<U extends number, V extends SliceOf<U>>(units: V, lit: Bytes, low: (self: U) => u8): boolean {
  "use inline";
  if (units.length !== lit.length) return false;
  const count = Math.min(units.length, lit.length);
  return allFrom(0, count, i => low(units[i]) === lit[i]);
}

function eqAsciiIgnoreCase<U extends number, V extends SliceOf<U>>(units: V, lit: Bytes, low: (self: U) => u8): boolean {
  "use inline";
  if (units.length !== lit.length) return false;
  const count = Math.min(units.length, lit.length);
  return allFrom(0, count, i => isSameLetter(low(units[i]), lit[i]));
}

function startsWithAscii(units: Lasting<u16[]>, lit: Bytes): boolean {
  "use inline";
  return units.length >= lit.length && eqAscii(subarray(units, 0, lit.length), lit, low);
}

function startsWithAscii_U8(units: Bytes, lit: Bytes): boolean {
  "use inline";
  return units.length >= lit.length && eqAscii(cut(units, 0, lit.length), lit, u8Low);
}

/** The first occurrence of the ASCII `lit` in `units`. */
function findAscii(units: Lasting<u16[]>, lit: Bytes): usize | null {
  if (!u16WIDE()) return indexOf(UnitBytes(units), lit);
  const first = lit[0];
  let i: usize = 0;
  while (i + lit.length <= units.length) {
    if (low(units[i]) === first && eqAscii(subarray(units, i, i + lit.length), lit, low)) return i;
    i++;
  }
  return null;
}

/** The first occurrence of the ASCII `lit` in `units`. */
function findAscii_U8(units: Bytes, lit: Bytes): usize | null {
  if (!u8WIDE()) return indexOf(units, lit);
  const first = lit[0];
  let i: usize = 0;
  while (i + lit.length <= units.length) {
    if (u8Low(units[i]) === first && eqAscii(cut(units, i, i + lit.length), lit, u8Low)) return i;
    i++;
  }
  return null;
}

/** `S` (§2.3 [3]). */
function isWs(c: u8): boolean {
  "use inline";
  if (c === 32 || c === 9 || c === 10 || c === 13) return true;
  return false;
}

function isNameStartAscii(c: u8): boolean {
  return (NAME_ASCII_AT_HAND[c] & 1) !== 0;
}

function isNameCharAscii(c: u8): boolean {
  return (NAME_ASCII_AT_HAND[c] & 2) !== 0;
}

/** `NameStartChar` (§2.3 [4]) above ASCII. */
function isNameStartCodePoint(cp: u32): boolean {
  if (
    (cp >= 192 && cp <= 214) ||
    (cp >= 216 && cp <= 246) ||
    (cp >= 248 && cp <= 767) ||
    (cp >= 880 && cp <= 893) ||
    (cp >= 895 && cp <= 0x1fff) ||
    (cp >= 8204 && cp <= 8205) ||
    (cp >= 8304 && cp <= 8591) ||
    (cp >= 11264 && cp <= 12271) ||
    (cp >= 12289 && cp <= 55295) ||
    (cp >= 63744 && cp <= 64975) ||
    (cp >= 65008 && cp <= 65533) ||
    (cp >= 0x10000 && cp <= 0xeffff)
  )
    return true;
  return false;
}

/** `NameChar` (§2.3 [4a]) above ASCII. */
function isNameCodePoint(cp: u32): boolean {
  "use inline";
  return isNameStartCodePoint(cp) || cp === 183 || (cp >= 0x300 && cp <= 879) || (cp >= 8255 && cp <= 0x2040);
}

/** `Char` (§2.2 [2]). */
export function isXmlChar(cp: u32): boolean {
  "use inline";
  if (cp === 9 || cp === 10 || cp === 13 || (cp >= 32 && cp <= 55295) || (cp >= 57344 && cp <= 65533) || (cp >= 0x10000 && cp <= 0x10ffff))
    return true;
  return false;
}

/**
 * `NameStartChar` (§2.3 [4]) for any code point; used by `XML.stringify`
 * to refuse names the parser would reject.
 */
export function isNameStartChar(cp: u32): boolean {
  "use inline";
  if (cp < 128) return isNameStartAscii(cp & 255);
  return isNameStartCodePoint(cp);
}

/** `NameChar` (§2.3 [4a]) for any code point. */
export function isNameChar(cp: u32): boolean {
  "use inline";
  if (cp < 128) return isNameCharAscii(cp & 255);
  return isNameCodePoint(cp);
}

/** `PubidChar` (§2.3 [13]). */
function isPubidChar(c: u8): boolean {
  let asciiAlphanumeric = isAsciiAlphanumeric(c);
  if (!asciiAlphanumeric) {
    switch (c) {
      case 32:
      case 13:
      case 10:
      case 45:
      case 39:
      case 40:
      case 41:
      case 43:
      case 44:
      case 46:
      case 47:
      case 58:
      case 61:
      case 63:
      case 59:
      case 33:
      case 42:
      case 35:
      case 64:
      case 36:
      case 95:
      case 37:
        asciiAlphanumeric = true;
        break;
      default:
        asciiAlphanumeric = false;
    }
  }
  return asciiAlphanumeric;
}

/** `text` with `S` trimmed from both ends. */
function trimWs(text: Lasting<u16[]>): Lasting<u16[]> {
  return trimWsEnd(trimWsStart(text));
}

/** `text` with `S` trimmed from both ends. */
function trimWs_U8(text: Bytes): Bytes {
  return trimWsEnd_U8(trimWsStart_U8(text));
}

function trimWsStart(text: Lasting<u16[]>): Lasting<u16[]> {
  "use inline";
  let a: usize = 0;
  while (a < text.length && isWs(low(text[a]))) a++;
  return subarray(text, a);
}

function trimWsStart_U8(text: Bytes): Bytes {
  "use inline";
  let a: usize = 0;
  while (a < text.length && isWs(u8Low(text[a]))) a++;
  return cut(text, a);
}

function trimWsEnd(text: Lasting<u16[]>): Lasting<u16[]> {
  "use inline";
  let b: usize = text.length;
  while (b > 0 && isWs(low(text[b - 1]))) b--;
  return subarray(text, 0, b);
}

function trimWsEnd_U8(text: Bytes): Bytes {
  "use inline";
  let b: usize = text.length;
  while (b > 0 && isWs(u8Low(text[b - 1]))) b--;
  return cut(text, 0, b);
}

/** `a == b` for the short slices names are, without a `memcmp` call. */
function nameEq_U16(a: Lasting<u16[]>, b: Lasting<u16[]>): boolean {
  "use inline";
  if (a.length !== b.length) return false;
  if (a.length >= 16) return areSameUnits(a, b);
  let i: usize = 0;
  while (i < a.length) {
    if (columnFlagsNe(a[i], b[i])) return false;
    i++;
  }
  return true;
}

/** `a == b` for the short slices names are, without a `memcmp` call. */
function nameEq(a: Bytes, b: Bytes): boolean {
  "use inline";
  if (a.length !== b.length) return false;
  if (a.length >= 16) return isSame(a, b);
  let i: usize = 0;
  while (i < a.length) {
    if (u8NePartialEq(a[i], b[i])) return false;
    i++;
  }
  return true;
}

/**
 * What the scanner hands the parser: `Scanner.next` produces everything
 * but `Text`; `Scanner.nextContent` produces `Text`, the tags and `Eof`.
 */
class Token<U, V> implements Value {
  constructor(
    readonly kind: Kind<U, V>,
    /** Byte offset in the document, for diagnostics. */
    readonly pos: usize,
    /**
     * The input frame (document or entity replacement text) the token was
     * read from; elements and declarations must begin and end in the same
     * one.
     */
    readonly frame: u32,
    /**
     * Whether whitespace came directly before the token. `S` is required,
     * optional or forbidden depending on the position, and the parser
     * checks that with this flag.
     */
    readonly spaced: boolean,
  ) {}
}

const enum KindTag {
  /**
   * The end of the document or, with its name, of an entity's replacement
   * text where that is not simply the end of an inclusion.
   */
  Eof,
  /** `Name` (§2.3 [5]); keywords such as `SYSTEM` or `CDATA` are names too. */
  Name,
  /**
   * A run of name characters that does not start with a `NameStartChar`,
   * so only an `Nmtoken` (§2.3 [7]).
   */
  Nmtoken,
  /** `#` and a name: `#PCDATA`, `#REQUIRED`, `#IMPLIED`, `#FIXED`. */
  Hash,
  /**
   * `%Name;` outside parameter-entity replacement text (inside it, a
   * reference is included in place, §4.4.8, and never surfaces).
   */
  PeReference,
  /** `%` not followed by a name: the parameter-entity declaration marker. */
  Percent,
  /**
   * `%Name` with no `;`: a malformed reference — or, right after
   * `<!ENTITY`, a parameter-entity declaration missing its space.
   */
  PercentName,
  /** A quoted literal, read as the `Literal` kind the parser asked for. */
  Literal,
  Eq,
  Gt,
  SlashGt,
  ParenOpen,
  ParenClose,
  Bar,
  Comma,
  Question,
  Star,
  Plus,
  BracketOpen,
  BracketClose,
  /** `<!DOCTYPE`, `<!ELEMENT`, `<!ATTLIST`, `<!ENTITY`, `<!NOTATION`. */
  Decl,
  /**
   * `<?xml` at the very start of the document; its pseudo-attributes
   * follow as ordinary tokens.
   */
  XmlDecl,
  /**
   * A comment's text, and a processing instruction's target and data
   * (empty outside element content unless `Scanner.keepMarkup`).
   */
  Comment,
  Pi,
  /** `<Name` */
  StartTag,
  /** `</Name` */
  EndTag,
  /**
   * Character data with CDATA sections, references and included entities
   * folded in.
   */
  Text,
  /**
   * A character that cannot start any token; always an error, which the
   * parser reports along with what it expected there.
   */
  Unexpected,
}
type Kind<U, V> =
  | { readonly kind: KindTag.Eof; readonly value: V | null }
  | { readonly kind: KindTag.Name; readonly value: V }
  | { readonly kind: KindTag.Nmtoken; readonly value: V }
  | { readonly kind: KindTag.Hash; readonly value: V }
  | { readonly kind: KindTag.PeReference; readonly value: V }
  | { readonly kind: KindTag.Percent }
  | { readonly kind: KindTag.PercentName; readonly value: V }
  | { readonly kind: KindTag.Literal; readonly value: V }
  | { readonly kind: KindTag.Eq }
  | { readonly kind: KindTag.Gt }
  | { readonly kind: KindTag.SlashGt }
  | { readonly kind: KindTag.ParenOpen }
  | { readonly kind: KindTag.ParenClose }
  | { readonly kind: KindTag.Bar }
  | { readonly kind: KindTag.Comma }
  | { readonly kind: KindTag.Question }
  | { readonly kind: KindTag.Star }
  | { readonly kind: KindTag.Plus }
  | { readonly kind: KindTag.BracketOpen }
  | { readonly kind: KindTag.BracketClose }
  | { readonly kind: KindTag.Decl; readonly value: DeclKind }
  | { readonly kind: KindTag.XmlDecl }
  | { readonly kind: KindTag.Comment; readonly value: V }
  | { readonly kind: KindTag.Pi; readonly first: V; readonly second: V }
  | { readonly kind: KindTag.StartTag; readonly value: V }
  | { readonly kind: KindTag.EndTag; readonly value: V }
  | { readonly kind: KindTag.Text; readonly value: V }
  | { readonly kind: KindTag.Unexpected; readonly value: u32 };

/**
 * Source text (a name, usually) quoted in a diagnostic: UTF-8 as is, or
 * Latin-1 (`InputEncoding.Latin1`) transcoded so the message stays UTF-8.
 */
class Show<U, V extends SliceOf<U>> implements Value {
  constructor(
    readonly first: V,
    readonly second: boolean,
  ) {}

  fmt(this: Show<u16, Lasting<u16[]>>, f: Formatter): true | null {
    if (u16WIDE()) {
      const iterator: Pinned<DecodeUtf16> = new DecodeUtf16(mappedList<u16, u16>(this.first, item => u16Value(item) & 0xffff).all(), null);
      for (let c: u32 | ThrownDecodeUtf16Error | null = iterator.next(); c !== null; c = iterator.next()) {
        let result: u32;
        try {
          const result2 = c;
          if (result2 instanceof ThrownDecodeUtf16Error) throw result2;
          result = result2;
        } catch (e) {
          if (!(e instanceof ThrownDecodeUtf16Error)) throw e;
          result = 65533;
        }
        f.add(utf8Of(result));
      }
      return true;
    }
    if (!this.second) {
      f.pad(asUtf8(UnitBytes(this.first)));
      return true;
    }
    for (const b of this.first) f.add(utf8Of(low(b)));
    return true;
  }

  fmt_2(this: Show<u8, Bytes>, f: Formatter): true | null {
    if (u8WIDE()) {
      const all = this.first;
      const vec = pinned(new Vec<u16>());
      vec.reserve(all.length);
      for (const item of all) vec.push(u8Value(item) & 0xffff);
      const iterator: Pinned<DecodeUtf16> = new DecodeUtf16(vec.all(), null);
      for (let c: u32 | ThrownDecodeUtf16Error | null = iterator.next(); c !== null; c = iterator.next()) {
        let result: u32;
        try {
          const result2 = c;
          if (result2 instanceof ThrownDecodeUtf16Error) throw result2;
          result = result2;
        } catch (e) {
          if (!(e instanceof ThrownDecodeUtf16Error)) throw e;
          result = 65533;
        }
        f.add(utf8Of(result));
      }
      return true;
    }
    if (!this.second) {
      f.pad(asUtf8(this.first));
      return true;
    }
    for (const b of this.first) f.add(utf8Of(u8Low(b)));
    return true;
  }
}

/** A token as named in "but found …" diagnostics; `.1` as for `Show`. */
class KindDisplay<U, V extends SliceOf<U>> implements Value {
  constructor(
    readonly first: Kind<U, V>,
    readonly second: boolean,
  ) {}

  fmt(this: KindDisplay<u16, Lasting<u16[]>>, f: Formatter): true | null {
    const latin12 = this.second;
    const name = (f2: Formatter, prefix: string, name2: Lasting<u16[]>, suffix: string): true | null => {
      f2.add(`'${prefix}${displayed(new Show<u16, Lasting<u16[]>>(name2, latin12))}${suffix}'`);
      return true;
    };
    const x = this.first;
    let n: Lasting<u16[]>;
    switch (x.kind) {
      case KindTag.Eof:
        if (x.value !== null) {
          const entity = x.value;
          f.add(`the end of entity '${displayed(new Show<u16, Lasting<u16[]>>(entity, latin12))}'`);
          return true;
        }
        if (x.value === null) {
          f.add("end of input");
          return true;
        }
        unreachable();
      case KindTag.Name: {
        const n2 = x.value;
        n = n2;
        break;
      }
      case KindTag.Nmtoken: {
        const n2 = x.value;
        n = n2;
        break;
      }
      case KindTag.Hash: {
        const n = x.value;
        return name(f, "#", n, "");
      }
      case KindTag.PeReference: {
        const n = x.value;
        return name(f, "%", n, ";");
      }
      case KindTag.Percent:
        f.add("'%'");
        return true;
      case KindTag.PercentName: {
        const n = x.value;
        return name(f, "%", n, "");
      }
      case KindTag.Literal:
        f.add("a quoted string");
        return true;
      case KindTag.Eq:
        f.add("'='");
        return true;
      case KindTag.Gt:
        f.add("'>'");
        return true;
      case KindTag.SlashGt:
        f.add("'/>'");
        return true;
      case KindTag.ParenOpen:
        f.add("'('");
        return true;
      case KindTag.ParenClose:
        f.add("')'");
        return true;
      case KindTag.Bar:
        f.add("'|'");
        return true;
      case KindTag.Comma:
        f.add("','");
        return true;
      case KindTag.Question:
        f.add("'?'");
        return true;
      case KindTag.Star:
        f.add("'*'");
        return true;
      case KindTag.Plus:
        f.add("'+'");
        return true;
      case KindTag.BracketOpen:
        f.add("'['");
        return true;
      case KindTag.BracketClose:
        f.add("']'");
        return true;
      case KindTag.Decl: {
        const kind = x.value;
        f.add(declKindOpener(kind));
        return true;
      }
      case KindTag.XmlDecl:
        f.add("'<?xml'");
        return true;
      case KindTag.Comment:
        f.add("a comment");
        return true;
      case KindTag.Pi:
        f.add("a processing instruction");
        return true;
      case KindTag.StartTag: {
        const n = x.value;
        return name(f, "<", n, "");
      }
      case KindTag.EndTag: {
        const n = x.value;
        return name(f, "</", n, "");
      }
      case KindTag.Text:
        f.add("text");
        return true;
      case KindTag.Unexpected: {
        const cp = x.value;
        const c = fromU32(cp);
        if (c !== null && isAsciiGraphic(c)) {
          f.add(`'${utf8Of(c)}'`);
          return true;
        }
        if (c !== null && !isControlChar(c)) {
          const how = Formatter.with(1761607712, 4, null);
          f.add(`'${utf8Of(c)}' (U+${how.number(cp.toString(16).toUpperCase(), "0x")})`);
          return true;
        }
        const how = Formatter.with(1761607712, 4, null);
        f.add(`U+${how.number(cp.toString(16).toUpperCase(), "0x")}`);
        return true;
      }
    }
    return name(f, "", n, "");
  }

  fmt_2(this: KindDisplay<u8, Bytes>, f: Formatter): true | null {
    const latin12 = this.second;
    const name = (f2: Formatter, prefix: string, name2: Bytes, suffix: string): true | null => {
      f2.add(`'${prefix}${formatted(f => new Show<u8, Bytes>(name2, latin12).fmt_2(f))}${suffix}'`);
      return true;
    };
    const x = this.first;
    let n: Bytes;
    switch (x.kind) {
      case KindTag.Eof:
        if (x.value !== null) {
          const entity = x.value;
          f.add(`the end of entity '${formatted(f => new Show<u8, Bytes>(entity, latin12).fmt_2(f))}'`);
          return true;
        }
        if (x.value === null) {
          f.add("end of input");
          return true;
        }
        unreachable();
      case KindTag.Name:
        n = x.value;
        break;
      case KindTag.Nmtoken:
        n = x.value;
        break;
      case KindTag.Hash:
        return name(f, "#", x.value, "");
      case KindTag.PeReference:
        return name(f, "%", x.value, ";");
      case KindTag.Percent:
        f.add("'%'");
        return true;
      case KindTag.PercentName:
        return name(f, "%", x.value, "");
      case KindTag.Literal:
        f.add("a quoted string");
        return true;
      case KindTag.Eq:
        f.add("'='");
        return true;
      case KindTag.Gt:
        f.add("'>'");
        return true;
      case KindTag.SlashGt:
        f.add("'/>'");
        return true;
      case KindTag.ParenOpen:
        f.add("'('");
        return true;
      case KindTag.ParenClose:
        f.add("')'");
        return true;
      case KindTag.Bar:
        f.add("'|'");
        return true;
      case KindTag.Comma:
        f.add("','");
        return true;
      case KindTag.Question:
        f.add("'?'");
        return true;
      case KindTag.Star:
        f.add("'*'");
        return true;
      case KindTag.Plus:
        f.add("'+'");
        return true;
      case KindTag.BracketOpen:
        f.add("'['");
        return true;
      case KindTag.BracketClose:
        f.add("']'");
        return true;
      case KindTag.Decl: {
        const kind = x.value;
        f.add(declKindOpener(kind));
        return true;
      }
      case KindTag.XmlDecl:
        f.add("'<?xml'");
        return true;
      case KindTag.Comment:
        f.add("a comment");
        return true;
      case KindTag.Pi:
        f.add("a processing instruction");
        return true;
      case KindTag.StartTag:
        return name(f, "<", x.value, "");
      case KindTag.EndTag:
        return name(f, "</", x.value, "");
      case KindTag.Text:
        f.add("text");
        return true;
      case KindTag.Unexpected: {
        const cp = x.value;
        const c = fromU32(cp);
        if (c !== null && isAsciiGraphic(c)) {
          f.add(`'${utf8Of(c)}'`);
          return true;
        }
        if (c !== null && !isControlChar(c)) {
          const how = Formatter.with(1761607712, 4, null);
          f.add(`'${utf8Of(c)}' (U+${how.number(cp.toString(16).toUpperCase(), "0x")})`);
          return true;
        }
        const how = Formatter.with(1761607712, 4, null);
        f.add(`U+${how.number(cp.toString(16).toUpperCase(), "0x")}`);
        return true;
      }
    }
    return name(f, "", n, "");
  }
}

/** See `Parser.contentStep`. */
const enum Step {
  /** One content item was consumed (a child opened or the element closed). */
  Handled,
  Slow,
}

/** See `Scanner.tagStep`. */
const enum TagStepKind {
  End,
  Attr,
  Slow,
}
type TagStep<U, V> =
  | { readonly kind: TagStepKind.End; readonly empty: boolean }
  | { readonly kind: TagStepKind.Attr; readonly name: V; readonly pos: usize; readonly quote: u8 }
  | { readonly kind: TagStepKind.Slow };

const enum DeclKind {
  Doctype,
  Element,
  Attlist,
  Entity,
  Notation,
}

function declKindOpener(self: DeclKind): string {
  "use inline";
  switch (self) {
    case DeclKind.Doctype:
      return "'<!DOCTYPE'";
    case DeclKind.Element:
      return "'<!ELEMENT'";
    case DeclKind.Attlist:
      return "'<!ATTLIST'";
    case DeclKind.Entity:
      return "'<!ENTITY'";
    default:
      return "'<!NOTATION'";
  }
}

/**
 * How the quoted literal at the next token is read. The literal
 * productions (§2.3 [9]–[12]) differ in what they recognize between the
 * quotes, and only the parser knows which one its position calls for.
 */
const enum LiteralTag {
  /** No literal is legal here: a quote is a `Kind.Unexpected` token. */
  None,
  /**
   * XML declaration values: no references, and `<` and `>` are rejected
   * so a missing quote cannot swallow markup.
   */
  Plain,
  /**
   * `AttValue`: references included and whitespace normalized (§4.4.5,
   * §3.3.3); `collapse` when the attribute is declared with a tokenized
   * or enumerated type, whose values additionally have leading and
   * trailing spaces dropped and inner runs collapsed.
   */
  AttValue,
  /**
   * `EntityValue`: character and parameter-entity references included,
   * general entity references bypassed (§4.4.5, §4.4.7).
   */
  EntityValue,
  /** `SystemLiteral`: anything up to the closing quote. */
  System,
  /** `PubidLiteral`: `PubidChar`s only. */
  Pubid,
}
type Literal =
  | { readonly kind: LiteralTag.None }
  | { readonly kind: LiteralTag.Plain }
  | { readonly kind: LiteralTag.AttValue; readonly collapse: boolean }
  | { readonly kind: LiteralTag.EntityValue }
  | { readonly kind: LiteralTag.System }
  | { readonly kind: LiteralTag.Pubid };

const enum EntityValueKind {
  /**
   * Replacement text: character references (and, in text that came from
   * a parameter entity, parameter-entity references) already resolved,
   * general entity references bypassed (§4.4.7), line ends normalized.
   */
  Internal,
  /** Declared SYSTEM/PUBLIC; never read. */
  External,
  /** External with NDATA — not a parsed entity at all. */
  Unparsed,
}
type EntityValue<U, V> =
  | { readonly kind: EntityValueKind.Internal; readonly value: V }
  | { readonly kind: EntityValueKind.External }
  | { readonly kind: EntityValueKind.Unparsed };

class Entities<U, V, W> implements Value {
  constructor(
    readonly general: Pinned<HashMap<V, EntityValue<U, V>, AutoHashContext, W>>,
    readonly parameter: Pinned<HashMap<V, EntityValue<U, V>, AutoHashContext, W>>,
  ) {}
}

function predefinedEntity<U extends number, V extends SliceOf<U>>(name: V, low: (self: U) => u8): u8 | null {
  switch (name.length) {
    case 2:
      if (eqAscii(name, letters("lt"), low)) return ch("<");
      if (eqAscii(name, letters("gt"), low)) return ch(">");
      break;
    case 3:
      if (eqAscii(name, letters("amp"), low)) return ch("&");
      break;
    case 4:
      if (eqAscii(name, letters("apos"), low)) return ch("'");
      if (eqAscii(name, letters("quot"), low)) return ch('"');
      break;
  }
  return null;
}

/** What a general entity reference contributes where it is included. */
const enum ResolvedKind {
  /** A predefined entity's character. */
  Byte,
  /** Replacement text to scan in a new input frame. */
  Text,
  /** Nothing known: the reference itself is kept as character data. */
  Unexpanded,
}
type Resolved<U, V> =
  | { readonly kind: ResolvedKind.Byte; readonly value: u8 }
  | { readonly kind: ResolvedKind.Text; readonly value: V }
  | { readonly kind: ResolvedKind.Unexpanded };

const enum FrameKind {
  /** The document entity. Line ends are normalized while scanning it. */
  Document,
  /** A general entity included in content (§4.4.2). */
  Content,
  /** An entity included in a literal (§4.4.5): quotes inside it are data. */
  Literal,
  /** A parameter entity included in the DTD (§4.4.8). */
  Declarations,
}

class Frame<U, V> implements Value {
  constructor(
    public src: V,
    public pos: usize,
    public id: u32,
    public kind: FrameKind,
    /** The entity this frame is the replacement text of: (name, is-parameter). */
    public entity: [V, boolean] | null,
    /**
     * Where diagnostics for tokens read from this frame point: the position
     * of the outermost reference in the document.
     */
    public reportPos: usize,
  ) {}

  moved(): Frame<U, V> {
    return new Frame<U, V>(this.src, this.pos, this.id, this.kind, this.entity, this.reportPos);
  }

  become(this: Pinned<Frame<U, V>>, other: Frame<U, V>): void {
    this.src = other.src;
    this.pos = other.pos;
    this.id = other.id;
    this.kind = other.kind;
    this.entity = other.entity;
    this.reportPos = other.reportPos;
  }
}

/**
 * Owns the byte cursor, the input-frame stack and the entity tables; the
 * only component that reads bytes.
 */
class Scanner<
  U extends number,
  OfU extends {
    low(self: U): u8;
    WIDE(): boolean;
    bytes(units: V): Bytes;
    fromBytes(given: Bytes): V;
    fromU16(self: u16): U;
    ascii(b: u8): U;
  },
  V extends SliceOf<U>,
  W,
> implements Value {
  constructor(
    /**
     * The frame being read (the fields of `Frame`, unpacked for the hot
     * path); enclosing frames wait in `suspended`.
     */
    public src: V,
    public pos: usize,
    public frameId: u32,
    public frameKind: FrameKind,
    public frameEntity: [V, boolean] | null,
    public frameReportPos: usize,
    readonly suspended: Inline<Pinned<Records<Frame<U, V>>>>,
    public nextFrameId: u32,
    readonly entities: Entities<U, V, W>,
    /** Bytes of replacement text pushed so far, for the amplification limit. */
    public expandedBytes: u64,
    readonly documentLen: u64,
    /** Facts about the document that well-formedness rules depend on. */
    public standalone: boolean,
    public hasExternalSubset: boolean,
    /** A parameter-entity reference was seen in the DTD. */
    public sawPeReference: boolean,
    /**
     * A reference to a parameter entity that was not read (external or
     * undeclared) was seen: later declarations may depend on it.
     */
    public sawUnreadPe: boolean,
    /**
     * Positions cannot be mapped back to `source` once the input has been
     * transcoded, so diagnostics carry no location in that case.
     */
    public transcoded: boolean,
    public sawUtf8Bom: boolean,
    public needsUtf16Declaration: boolean,
    /**
     * Where the document proper starts (after a byte-order mark): the only
     * place an XML declaration may stand.
     */
    public contentStart: usize,
    readonly encoding: InputEncoding,
    /**
     * The structural index of the document buffer (`src` of frame 0), built
     * once the encoding is settled and the input validated; `cursor` is the
     * scanner's position in it.
     */
    public idx: Pinned<StructuralIndex<U, V>> | null,
    public cursor: usize,
    /** One byte per character (`InputEncoding.Latin1`). */
    readonly latin1: boolean,
    /**
     * Comments and processing instructions in element content become
     * tokens (the node tree keeps them) instead of vanishing inside a text
     * run.
     */
    readonly keepMarkup: boolean,
    /** The current token: `next` / `nextContent` write it in place. */
    public tok: Token<U, V>,
    /**
     * A `>` was read as literal data since the last `<`: the index producer
     * (which does not track quotes — XML has two quote characters that
     * only mean anything inside tags, so quote state and in-tag state are
     * circular) took it for the end of the tag, so until markup next
     * closes or opens a tag its in-tag entries are missing and attribute
     * values are scanned bytewise. Set by every literal scanner
     * (`sawGtInLiteral`), cleared wherever a `<`, `>` or `/>` is
     * consumed as markup.
     */
    public tagDegraded: boolean,
    readonly source: Pinned<Source>,
    readonly log: Log,
    readonly ofU: OfU,
  ) {}

  buildIndex(this: Pinned<Scanner<U, OfU, V, W>>): void {
    "use inline";
    this.idx = StructuralIndex.new<U, V>(this.src);
    this.cursor = 0;
  }

  /**
   * The next position at or after the cursor that the current context
   * has to look at, or the end of the frame. In the document that is the
   * next index entry (whatever its class — callers treat an entry they do
   * not care about as one ordinary byte); in entity replacement text, the
   * next byte whose class is in `scalarMask`.
   */
  nextStop(this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, W>>, scalarMask: u8): usize {
    "use inline";
    if (this.frameKind === FrameKind.Document) {
      const idx = this.idx;
      if (idx !== null) {
        const [cursor, p]: [usize, usize] = idx.seek(this.cursor, this.pos);
        this.cursor = cursor;
        if (!this.tagDegraded) return p;
        // The in-tag entries may be missing, but the ones the index
        // always has (control and non-characters among them) still count.
        return Math.min(p, this.scalarStop(scalarMask));
      }
    }
    return this.scalarStop(scalarMask);
  }

  /**
   * The next position at or after the cursor that the current context
   * has to look at, or the end of the frame. In the document that is the
   * next index entry (whatever its class — callers treat an entry they do
   * not care about as one ordinary byte); in entity replacement text, the
   * next byte whose class is in `scalarMask`.
   */
  nextStopU8(this: Pinned<Scanner<u8, typeof OfU8, Bytes, W>>, scalarMask: u8): usize {
    "use inline";
    if (this.frameKind === FrameKind.Document) {
      const idx = this.idx;
      if (idx !== null) {
        const [cursor, p]: [usize, usize] = idx.seekU8(this.cursor, this.pos);
        this.cursor = cursor;
        if (!this.tagDegraded) return p;
        // The in-tag entries may be missing, but the ones the index
        // always has (control and non-characters among them) still count.
        return Math.min(p, this.scalarStop(scalarMask));
      }
    }
    return this.scalarStop(scalarMask);
  }

  scalarStop(this: Pinned<Scanner<U, OfU, V, W>>, mask: u8): usize {
    "use inline";
    let p: usize = this.pos;
    while (p < this.src.length && (XML_BYTE_CLASS_AT_HAND[this.ofU.low(this.src[p])] & mask) === 0) p++;
    return p;
  }

  /**
   * The error for an index entry that is not markup: a control character,
   * or the last byte of an encoded U+FFFE / U+FFFF.
   */
  errAtEntry(this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, typeof OfAutoHashContext16>>, c: u8): PErr {
    "use cold";
    if (c >= 128 && !u16WIDE()) this.pos -= 2;
    return this.errInvalidChar();
  }

  /**
   * The error for an index entry that is not markup: a control character,
   * or the last byte of an encoded U+FFFE / U+FFFF.
   */
  errAtEntryU8(this: Pinned<Scanner<u8, typeof OfU8, Bytes, typeof OfAutoHashContext24>>, c: u8): PErr {
    "use cold";
    if (c >= 128 && !u8WIDE()) this.pos -= 2;
    return this.errInvalidCharU8();
  }

  /** See `tagDegraded`: call for every `>` consumed as literal data. */
  sawGtInLiteral(this: Pinned<Scanner<U, OfU, V, W>>): void {
    "use inline";
    if (this.inDocument()) this.tagDegraded = true;
  }

  loc(this: Pinned<Scanner<U, OfU, V, W>>, pos: usize): Loc {
    "use inline";
    if (this.transcoded) return LOC_EMPTY;
    return pos <= 0x7fffffff ? pos : 0x7fffffff;
  }

  err(this: Pinned<Scanner<U, OfU, V, W>>, pos: usize, msg: string): PErr {
    return this.errFmt(pos, `${msg}`);
  }

  errFmt(this: Pinned<Scanner<U, OfU, V, W>>, pos: usize, args: string): PErr {
    "use inline";
    const loc = this.loc(pos);
    this.log.addErrorFmtOpts(args, new AddErrorOptions(this.source, loc, /* len */ 0, /* redactSensitiveInformation */ false));
    return PErr.Syntax;
  }

  /** `{before} '{name}'{after}`. */
  errNamed(
    this: Pinned<Scanner<U, OfU, V, W>>,
    pos: usize,
    before: string,
    name: V,
    after: string,
    fmt: (show: Show<U, V>, f: Formatter) => true | null,
  ): PErr {
    return this.errFmt(pos, `${before} '${formatted(f => fmt(new Show<U, V>(name, this.latin1), f))}'${after}`);
  }

  errInvalidChar(this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, typeof OfAutoHashContext16>>): PErr {
    return scannerErrHere(this, "Invalid character in XML:");
  }

  errInvalidCharU8(this: Pinned<Scanner<u8, typeof OfU8, Bytes, typeof OfAutoHashContext24>>): PErr {
    return scannerErrHere_U8(this, "Invalid character in XML:");
  }

  /** Document position for diagnostics about the byte at the cursor. */
  here(this: Pinned<Scanner<U, OfU, V, W>>): usize {
    "use inline";
    if (this.inDocument()) return this.pos;
    return this.frameReportPos;
  }

  peek(this: Pinned<Scanner<U, OfU, V, W>>): u8 {
    return this.peekAt(this.pos);
  }

  peekAt(this: Pinned<Scanner<U, OfU, V, W>>, pos: usize): u8 {
    "use inline";
    if (pos < this.src.length) return this.ofU.low(this.src[pos]);
    return 0;
  }

  /** The code unit at the cursor (which must not be at the end). */
  unit(this: Pinned<Scanner<U, OfU, V, W>>): U {
    return this.src[this.pos];
  }

  /** End of the current frame (not necessarily of the document). */
  atEnd(this: Pinned<Scanner<U, OfU, V, W>>): boolean {
    return this.pos >= this.src.length;
  }

  startsWith(this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, W>>, s: Bytes): boolean {
    return startsWithAscii(subarray(this.src, Math.min(this.pos, this.src.length)), s);
  }

  startsWithU8(this: Pinned<Scanner<u8, typeof OfU8, Bytes, W>>, s: Bytes): boolean {
    "use inline";
    return startsWithAscii_U8(cut(this.src, Math.min(this.pos, this.src.length)), s);
  }

  inDocument(this: Pinned<Scanner<U, OfU, V, W>>): boolean {
    return this.frameKind === FrameKind.Document;
  }

  /**
   * Decodes the UTF-8 sequence at the cursor: (code point, byte length).
   * Only the XML declaration is tokenized before the input is validated;
   * there a malformed sequence decodes as (0, len) or, when cut off by
   * the end of the frame, as (lead byte, 1) — never past the end, and
   * never as a character a name or the parser accepts.
   */
  decodeUtf8(this: Pinned<Scanner<U, OfU, V, W>>): [u32, usize] {
    const first = this.unit();
    if (u16WIDE()) {
      // UTF-16: a surrogate pair is one character; a lone surrogate
      // stands for itself (and is no name character).
      const lead = u16Value(first);
      if (lead >= 55296 && lead < 56320 && this.pos + 1 < this.src.length) {
        const trail = u16Value(this.src[this.pos + 1]);
        if (trail >= 56320 && trail < 57344)
          return [(((0x10000 + (((lead - 55296) << 10) >>> 0)) >>> 0) + ((trail - 56320) >>> 0)) >>> 0, 2];
      }
      return [lead, 1];
    }
    if (this.latin1) return [u16Value(first), 1];
    const firstLow = low(first);
    const len = wtf8ByteSequenceLength(firstLow);
    if (len === 1 || this.pos + len > this.src.length) return [firstLow, 1];
    const bytes = zeros(4);
    for (let i = 0; i < len; i++) bytes[i] = low(this.src[this.pos + i]);
    return [decodeWtf8RuneT<u32, typeof OfU32>(bytes, len, 0, OfU32), len];
  }

  /**
   * Decodes the UTF-8 sequence at the cursor: (code point, byte length).
   * Only the XML declaration is tokenized before the input is validated;
   * there a malformed sequence decodes as (0, len) or, when cut off by
   * the end of the frame, as (lead byte, 1) — never past the end, and
   * never as a character a name or the parser accepts.
   */
  decodeUtf8U8(this: Pinned<Scanner<u8, typeof OfU8, Bytes, W>>): [u32, usize] {
    const first = this.unit();
    if (u8WIDE()) {
      // UTF-16: a surrogate pair is one character; a lone surrogate
      // stands for itself (and is no name character).
      const lead = u8Value(first);
      if (lead >= 55296 && lead < 56320 && this.pos + 1 < this.src.length) {
        const trail = u8Value(this.src[this.pos + 1]);
        if (trail >= 56320 && trail < 57344)
          return [(((0x10000 + (((lead - 55296) << 10) >>> 0)) >>> 0) + ((trail - 56320) >>> 0)) >>> 0, 2];
      }
      return [lead, 1];
    }
    if (this.latin1) return [u8Value(first), 1];
    const firstLow = u8Low(first);
    const len = wtf8ByteSequenceLength(firstLow);
    if (len === 1 || this.pos + len > this.src.length) return [firstLow, 1];
    const bytes = zeros(4);
    for (let i = 0; i < len; i++) bytes[i] = u8Low(this.src[this.pos + i]);
    return [decodeWtf8RuneT<u32, typeof OfU32>(bytes, len, 0, OfU32), len];
  }

  /**
   * Validates the non-ASCII sequence at the cursor as a `Char` (in valid
   * UTF-8 only U+FFFE and U+FFFF are excluded) and returns its byte
   * length. A malformed sequence can only be met inside the XML
   * declaration, before the input has been validated.
   */
  checkNonAsciiChar(this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, typeof OfAutoHashContext16>>): usize | ThrownXmlPErr {
    if (this.latin1) return 1;
    const [cp, len]: [u32, usize] = this.decodeUtf8();
    if (u16WIDE()) {
      if (cp === 65534 || cp === 0xffff || (cp >= 55296 && cp < 57344)) return new ThrownXmlPErr(this.errInvalidChar());
      return len;
    }
    if (len === 1 || cp === 0) return new ThrownXmlPErr(this.err(this.here(), "Invalid UTF-8"));
    if (cp === 65534 || cp === 0xffff) return new ThrownXmlPErr(this.errInvalidChar());
    return len;
  }

  /**
   * Validates the non-ASCII sequence at the cursor as a `Char` (in valid
   * UTF-8 only U+FFFE and U+FFFF are excluded) and returns its byte
   * length. A malformed sequence can only be met inside the XML
   * declaration, before the input has been validated.
   */
  checkNonAsciiCharU8(this: Pinned<Scanner<u8, typeof OfU8, Bytes, typeof OfAutoHashContext24>>): usize | ThrownXmlPErr {
    if (this.latin1) return 1;
    const [cp, len]: [u32, usize] = this.decodeUtf8U8();
    if (u8WIDE()) {
      if (cp === 65534 || cp === 0xffff || (cp >= 55296 && cp < 57344)) return new ThrownXmlPErr(this.errInvalidCharU8());
      return len;
    }
    if (len === 1 || cp === 0) return new ThrownXmlPErr(this.err(this.here(), "Invalid UTF-8"));
    if (cp === 65534 || cp === 0xffff) return new ThrownXmlPErr(this.errInvalidCharU8());
    return len;
  }

  pushFrame(
    this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, W>>,
    text: Lasting<u16[]>,
    kind: FrameKind,
    entity: [Lasting<u16[]>, boolean],
    refPos: usize,
  ): true | ThrownXmlPErr {
    if (this.suspended.length >= MAX_ENTITY_DEPTH) return new ThrownXmlPErr(this.err(refPos, "Entity references are nested too deeply"));
    // WFC: No Recursion.
    const holds =
      (this.frameEntity !== null && isSameList(this.frameEntity[0], entity[0], (x, y) => x === y) && this.frameEntity[1] === entity[1]) ||
      this.suspended
        .all()
        .some(x => x.entity !== null && isSameList(x.entity[0], entity[0], (x, y) => x === y) && x.entity[1] === entity[1]);
    if (holds) return new ThrownXmlPErr(this.errNamed(refPos, "Entity", entity[0], " refers to itself", ownFmt));
    this.expandedBytes = wrapU64(this.expandedBytes + u64(text.length));
    const produced = wrapU64(this.documentLen + this.expandedBytes);
    if (produced > AMPLIFICATION_THRESHOLD && produced > wrapU64(MAX_AMPLIFICATION * maxU64(this.documentLen, 1n)))
      return new ThrownXmlPErr(this.err(refPos, "Entity expansion exceeds the amplification limit"));
    const reportPos = this.inDocument() ? refPos : this.frameReportPos;
    this.suspended.push(
      new Frame<u16, Lasting<u16[]>>(this.src, this.pos, this.frameId, this.frameKind, this.frameEntity, this.frameReportPos),
    );
    this.src = text;
    this.pos = 0;
    this.frameId = this.nextFrameId;
    this.nextFrameId = (this.nextFrameId + 1) >>> 0;
    this.frameKind = kind;
    this.frameEntity = entity;
    this.frameReportPos = reportPos;
    return true;
  }

  pushFrameU8(
    this: Pinned<Scanner<u8, typeof OfU8, Bytes, W>>,
    text: Bytes,
    kind: FrameKind,
    entity: [Bytes, boolean],
    refPos: usize,
  ): true | ThrownXmlPErr {
    if (this.suspended.length >= MAX_ENTITY_DEPTH) return new ThrownXmlPErr(this.err(refPos, "Entity references are nested too deeply"));
    // WFC: No Recursion.
    const holds =
      (this.frameEntity !== null && isSame(this.frameEntity[0], entity[0]) && this.frameEntity[1] === entity[1]) ||
      this.suspended.all().some(x => x.entity !== null && isSame(x.entity[0], entity[0]) && x.entity[1] === entity[1]);
    if (holds) return new ThrownXmlPErr(this.errNamed(refPos, "Entity", entity[0], " refers to itself", ownFmt_2));
    this.expandedBytes = wrapU64(this.expandedBytes + u64(text.length));
    const produced = wrapU64(this.documentLen + this.expandedBytes);
    if (produced > AMPLIFICATION_THRESHOLD && produced > wrapU64(MAX_AMPLIFICATION * maxU64(this.documentLen, 1n)))
      return new ThrownXmlPErr(this.err(refPos, "Entity expansion exceeds the amplification limit"));
    const reportPos = this.inDocument() ? refPos : this.frameReportPos;
    this.suspended.push(new Frame<u8, Bytes>(this.src, this.pos, this.frameId, this.frameKind, this.frameEntity, this.frameReportPos));
    this.src = text;
    this.pos = 0;
    this.frameId = this.nextFrameId;
    this.nextFrameId = (this.nextFrameId + 1) >>> 0;
    this.frameKind = kind;
    this.frameEntity = entity;
    this.frameReportPos = reportPos;
    return true;
  }

  popFrame(this: Pinned<Scanner<U, OfU, V, W>>): void {
    const frame = (this.suspended.length > 0 ? pinned(this.suspended.pop()) : null)!;
    this.src = frame.src;
    this.pos = frame.pos;
    this.frameId = frame.id;
    this.frameKind = frame.kind;
    this.frameEntity = frame.entity;
    this.frameReportPos = frame.reportPos;
  }

  /** Resolves `&name;` for inclusion in content or an attribute value. */
  resolveGeneralEntity(
    this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, W>>,
    name: Lasting<u16[]>,
    refPos: usize,
    inAttribute: boolean,
  ): Resolved<u16, Lasting<u16[]>> | ThrownXmlPErr {
    const c = predefinedEntity(name, low);
    if (c !== null) return { kind: ResolvedKind.Byte, value: c };
    const u16s = this.entities.general.getU16s(name);
    if (u16s !== null && u16s.kind === EntityValueKind.Internal) {
      const text = u16s.value;
      // WFC: No External Entity References.
      return { kind: ResolvedKind.Text, value: text };
    }
    if (u16s !== null && u16s.kind === EntityValueKind.External && inAttribute)
      return new ThrownXmlPErr(this.errNamed(refPos, "Attribute values cannot reference external entity", name, "", ownFmt));
    if (u16s !== null && u16s.kind === EntityValueKind.External) {
      // A non-validating processor may decline to include an external
      // entity but must let the application know it was there
      // (§4.4.3): the reference is kept as written.
      // WFC: Parsed Entity.
      // WFC: Entity Declared applies to documents without a DTD, with
      // standalone="yes", or whose DTD has no parameter-entity
      // references and no external subset. Otherwise the declaration
      // may live in the part of the DTD that is not loaded, an
      // undeclared entity is only a validity error, and the reference
      // is kept as written.
      return { kind: ResolvedKind.Unexpanded };
    }
    if (u16s !== null && u16s.kind === EntityValueKind.Unparsed)
      return new ThrownXmlPErr(this.errNamed(refPos, "Unparsed entity", name, " cannot be referenced", ownFmt));
    if (u16s === null && (this.standalone || !(this.hasExternalSubset || this.sawPeReference)))
      return new ThrownXmlPErr(this.errNamed(refPos, "Entity", name, " is not declared", ownFmt));
    return { kind: ResolvedKind.Unexpanded };
  }

  /** Resolves `&name;` for inclusion in content or an attribute value. */
  resolveGeneralEntityU8(
    this: Pinned<Scanner<u8, typeof OfU8, Bytes, W>>,
    name: Bytes,
    refPos: usize,
    inAttribute: boolean,
  ): Resolved<u8, Bytes> | ThrownXmlPErr {
    const c = predefinedEntity(name, u8Low);
    if (c !== null) return { kind: ResolvedKind.Byte, value: c };
    const entityValue = this.entities.general.get(name, autoHashContextCtxHash_U8s_2, autoHashContextCtxEql_U8s_2);
    if (entityValue !== null && entityValue.kind === EntityValueKind.Internal) {
      const text = entityValue.value;
      // WFC: No External Entity References.
      return { kind: ResolvedKind.Text, value: text };
    }
    if (entityValue !== null && entityValue.kind === EntityValueKind.External && inAttribute)
      return new ThrownXmlPErr(this.errNamed(refPos, "Attribute values cannot reference external entity", name, "", ownFmt_2));
    if (entityValue !== null && entityValue.kind === EntityValueKind.External) {
      // A non-validating processor may decline to include an external
      // entity but must let the application know it was there
      // (§4.4.3): the reference is kept as written.
      // WFC: Parsed Entity.
      // WFC: Entity Declared applies to documents without a DTD, with
      // standalone="yes", or whose DTD has no parameter-entity
      // references and no external subset. Otherwise the declaration
      // may live in the part of the DTD that is not loaded, an
      // undeclared entity is only a validity error, and the reference
      // is kept as written.
      return { kind: ResolvedKind.Unexpanded };
    }
    if (entityValue !== null && entityValue.kind === EntityValueKind.Unparsed)
      return new ThrownXmlPErr(this.errNamed(refPos, "Unparsed entity", name, " cannot be referenced", ownFmt_2));
    if (entityValue === null && (this.standalone || !(this.hasExternalSubset || this.sawPeReference)))
      return new ThrownXmlPErr(this.errNamed(refPos, "Entity", name, " is not declared", ownFmt_2));
    return { kind: ResolvedKind.Unexpanded };
  }

  /**
   * Includes the parameter entity `name` as declarations (§4.4.8): pushes
   * its replacement text (the caller accounts for the space it counts as
   * on either side), or records that an entity that is not read was
   * referenced.
   */
  includeParameterEntity(
    this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, W>>,
    name: Lasting<u16[]>,
    refPos: usize,
  ): true | ThrownXmlPErr {
    this.sawPeReference = true;
    const u16s = this.entities.parameter.getU16s(name);
    if (u16s !== null && u16s.kind === EntityValueKind.Internal) {
      const text = u16s.value;
      return this.pushFrame(text, FrameKind.Declarations, [name, true], refPos);
    }
    if (u16s !== null) {
      this.sawUnreadPe = true;
      // Undeclared: only a well-formedness error when standalone (WFC:
      // Entity Declared); otherwise the DTD is merely incomplete.
      return true;
    }
    if (u16s === null && this.standalone)
      return new ThrownXmlPErr(this.errNamed(refPos, "Parameter entity", name, " is not declared", ownFmt));
    this.sawUnreadPe = true;
    return true;
  }

  /**
   * Includes the parameter entity `name` as declarations (§4.4.8): pushes
   * its replacement text (the caller accounts for the space it counts as
   * on either side), or records that an entity that is not read was
   * referenced.
   */
  includeParameterEntityU8(this: Pinned<Scanner<u8, typeof OfU8, Bytes, W>>, name: Bytes, refPos: usize): true | ThrownXmlPErr {
    this.sawPeReference = true;
    const entityValue = this.entities.parameter.get(name, autoHashContextCtxHash_U8s_2, autoHashContextCtxEql_U8s_2);
    if (entityValue !== null && entityValue.kind === EntityValueKind.Internal) {
      const text = entityValue.value;
      return this.pushFrameU8(text, FrameKind.Declarations, [name, true], refPos);
    }
    if (entityValue !== null) {
      this.sawUnreadPe = true;
      // Undeclared: only a well-formedness error when standalone (WFC:
      // Entity Declared); otherwise the DTD is merely incomplete.
      return true;
    }
    if (entityValue === null && this.standalone)
      return new ThrownXmlPErr(this.errNamed(refPos, "Parameter entity", name, " is not declared", ownFmt_2));
    this.sawUnreadPe = true;
    return true;
  }

  /**
   * Byte-order mark handling and UTF-16 detection (§4.3.3, Appendix F);
   * UTF-16 input is transcoded to UTF-8 up front. Returns whether an XML
   * declaration may follow, in which case validating the input has to
   * wait for the encoding it declares.
   */
  initDocument(this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, W>>): boolean | ThrownXmlPErr {
    if (u16WIDE()) {
      // A UTF-16 JS string: characters, nothing to detect but a BOM.
      if (this.src.length !== 0 && u16Value(this.src[0]) === 65279) this.pos = 1;
    } else {
      const bytes = UnitBytes(this.src);
      if (startsWithText(bytes, "\xef\xbb\xbf")) {
        this.pos = 3;
        this.sawUtf8Bom = true;
      } else {
        const encoding = this.encoding;
        if (!(encoding === InputEncoding.Text || encoding === InputEncoding.Latin1)) {
          if (startsWithText(bytes, "\xfe\xff")) {
            // A JS string is characters, not bytes: nothing to detect.
            const result = this.transcodeUtf16(cut(bytes, 2), true);
            if (result instanceof ThrownXmlPErr) return result;
          } else if (startsWithText(bytes, "\xff\xfe")) {
            const result = this.transcodeUtf16(cut(bytes, 2), false);
            if (result instanceof ThrownXmlPErr) return result;
          } else if (startsWithText(bytes, "\u0000<")) {
            const result = this.transcodeUtf16(bytes, true);
            if (result instanceof ThrownXmlPErr) return result;
            this.needsUtf16Declaration = true;
          } else if (startsWithText(bytes, "<\u0000")) {
            const result = this.transcodeUtf16(bytes, false);
            if (result instanceof ThrownXmlPErr) return result;
            this.needsUtf16Declaration = true;
          }
        }
      }
    }
    this.contentStart = this.pos;
    return this.startsWith(letters("<?xml")) && isWs(this.peekAt(this.pos + 5));
  }

  /**
   * Byte-order mark handling and UTF-16 detection (§4.3.3, Appendix F);
   * UTF-16 input is transcoded to UTF-8 up front. Returns whether an XML
   * declaration may follow, in which case validating the input has to
   * wait for the encoding it declares.
   */
  initDocumentU8(this: Pinned<Scanner<u8, typeof OfU8, Bytes, W>>): boolean | ThrownXmlPErr {
    if (u8WIDE()) {
      // A UTF-16 JS string: characters, nothing to detect but a BOM.
      if (this.src.length !== 0 && u8Value(this.src[0]) === 65279) this.pos = 1;
    } else {
      const bytes = this.src;
      if (startsWithText(bytes, "\xef\xbb\xbf")) {
        this.pos = 3;
        this.sawUtf8Bom = true;
      } else {
        const encoding = this.encoding;
        if (!(encoding === InputEncoding.Text || encoding === InputEncoding.Latin1)) {
          if (startsWithText(bytes, "\xfe\xff")) {
            // A JS string is characters, not bytes: nothing to detect.
            const result = this.transcodeUtf16(cut(bytes, 2), true);
            if (result instanceof ThrownXmlPErr) return result;
          } else if (startsWithText(bytes, "\xff\xfe")) {
            const result = this.transcodeUtf16(cut(bytes, 2), false);
            if (result instanceof ThrownXmlPErr) return result;
          } else if (startsWithText(bytes, "\u0000<")) {
            const result = this.transcodeUtf16(bytes, true);
            if (result instanceof ThrownXmlPErr) return result;
            this.needsUtf16Declaration = true;
          } else if (startsWithText(bytes, "<\u0000")) {
            const result = this.transcodeUtf16(bytes, false);
            if (result instanceof ThrownXmlPErr) return result;
            this.needsUtf16Declaration = true;
          }
        }
      }
    }
    this.contentStart = this.pos;
    return this.startsWithU8(letters("<?xml")) && isWs(this.peekAt(this.pos + 5));
  }

  /**
   * The input must be valid UTF-8 (§4.3.3: malformed byte sequences are
   * fatal). Run after the XML declaration — whose encoding may first
   * cause the input to be transcoded — and before anything is decoded.
   */
  validateUtf8(this: Pinned<Scanner<U, OfU, V, W>>): true | ThrownXmlPErr {
    // Text re-encoded from a JS string, or transcoded here from UTF-16 /
    // Latin-1, is valid UTF-8 by construction; only raw bytes need it.
    if (this.ofU.WIDE() || this.encoding === InputEncoding.Text || this.encoding === InputEncoding.Latin1 || this.transcoded) return true;
    const result = withErrorsUtf8(this.ofU.bytes(this.src));
    if (result.isSuccessful()) return true;
    return new ThrownXmlPErr(this.err(result.count, "Invalid UTF-8"));
  }

  transcodeUtf16(this: Pinned<Scanner<U, OfU, V, W>>, payload: Bytes, bigEndian: boolean): true | ThrownXmlPErr {
    const length = payload.length;
    const count = Math.trunc(length / 2);
    const rest = cut(payload, length - (length % 2));
    if (rest.length !== 0) return new ThrownXmlPErr(this.err(payload.length, "UTF-16 input has an odd number of bytes"));
    const units = pinned(new Vec<u16>());
    units.reserve(count);
    for (let i = 0; i < count; i++) {
      const p = kept(payload.subarray(i * 2, (i + 1) * 2));
      units.push(bigEndian ? swapped16(load16(p, 0)) : load16(p, 0));
    }
    const input = WithUtf8Len.utf16(units.all());
    const utf82 = pinned(new BorrowedBuf<u8, Bytes>(allocUninitSlice(input.utf8Len), 0));
    const result = withErrorsLe_230(input, utf82);
    if (!result.isSuccessful()) return new ThrownXmlPErr(this.err(result.count * 2, "Invalid UTF-16"));
    this.src = this.ofU.fromBytes(cut(utf82.buf, 0, utf82.filled));
    this.pos = 0;
    this.transcoded = true;
    return true;
  }

  /**
   * UTF-16 without a byte-order mark is only legal with an encoding
   * declaration naming UTF-16 (§4.3.3); `applyDeclaredEncoding` clears
   * the requirement when it sees one.
   */
  checkUtf16Declaration(this: Pinned<Scanner<U, OfU, V, W>>): true | ThrownXmlPErr {
    "use inline";
    if (this.needsUtf16Declaration)
      return new ThrownXmlPErr(this.err(0, 'UTF-16 input must start with a byte-order mark or declare encoding="UTF-16"'));
    return true;
  }

  /**
   * Acts on the encoding named by the XML declaration (the cursor is just
   * past the declaration, which is ASCII in every supported encoding).
   */
  applyDeclaredEncoding(
    this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, W>>,
    name: Lasting<u16[]>,
    pos: usize,
  ): true | ThrownXmlPErr {
    if (u16WIDE() || this.encoding === InputEncoding.Text || this.encoding === InputEncoding.Latin1) return true;
    if (
      eqAsciiIgnoreCase(name, letters("UTF-8"), low) ||
      eqAsciiIgnoreCase(name, letters("UTF8"), low) ||
      eqAsciiIgnoreCase(name, letters("US-ASCII"), low) ||
      eqAsciiIgnoreCase(name, letters("ASCII"), low)
    ) {
      if (this.transcoded) return new ThrownXmlPErr(this.errNamed(pos, "Document is UTF-16 but declares encoding", name, "", ownFmt));
      return true;
    }
    if (
      eqAsciiIgnoreCase(name, letters("UTF-16"), low) ||
      eqAsciiIgnoreCase(name, letters("UTF-16LE"), low) ||
      eqAsciiIgnoreCase(name, letters("UTF-16BE"), low)
    ) {
      if (!this.transcoded && (this.encoding as InputEncoding) === InputEncoding.Bytes)
        return new ThrownXmlPErr(this.errNamed(pos, "Document is not UTF-16 but declares encoding", name, "", ownFmt));
      this.needsUtf16Declaration = false;
      return true;
    }
    if (
      eqAsciiIgnoreCase(name, letters("ISO-8859-1"), low) ||
      eqAsciiIgnoreCase(name, letters("ISO_8859-1"), low) ||
      eqAsciiIgnoreCase(name, letters("LATIN1"), low) ||
      eqAsciiIgnoreCase(name, letters("L1"), low) ||
      eqAsciiIgnoreCase(name, letters("CP819"), low)
    ) {
      if (this.transcoded) return new ThrownXmlPErr(this.errNamed(pos, "Document is UTF-16 but declares encoding", name, "", ownFmt));
      if (this.sawUtf8Bom)
        return new ThrownXmlPErr(this.errNamed(pos, "Document has a UTF-8 byte-order mark but declares encoding", name, "", ownFmt));
      const utf82 = toUtf8FromLatin1(UnitBytes(subarray(this.src, this.pos)));
      if (utf82 !== null) {
        this.src = fromBytes(allocSliceCopy2(utf82.bytes()));
        this.pos = 0;
        this.contentStart = USIZE_MAX;
        this.transcoded = true;
      }
      return true;
    }
    return new ThrownXmlPErr(this.errNamed(pos, "Unsupported encoding", name, " (supported: UTF-8, UTF-16, ISO-8859-1)", ownFmt));
  }

  /**
   * Acts on the encoding named by the XML declaration (the cursor is just
   * past the declaration, which is ASCII in every supported encoding).
   */
  applyDeclaredEncodingU8(this: Pinned<Scanner<u8, typeof OfU8, Bytes, W>>, name: Bytes, pos: usize): true | ThrownXmlPErr {
    if (u8WIDE() || this.encoding === InputEncoding.Text || this.encoding === InputEncoding.Latin1) return true;
    if (
      eqAsciiIgnoreCase(name, letters("UTF-8"), u8Low) ||
      eqAsciiIgnoreCase(name, letters("UTF8"), u8Low) ||
      eqAsciiIgnoreCase(name, letters("US-ASCII"), u8Low) ||
      eqAsciiIgnoreCase(name, letters("ASCII"), u8Low)
    ) {
      if (this.transcoded) return new ThrownXmlPErr(this.errNamed(pos, "Document is UTF-16 but declares encoding", name, "", ownFmt_2));
      return true;
    }
    if (
      eqAsciiIgnoreCase(name, letters("UTF-16"), u8Low) ||
      eqAsciiIgnoreCase(name, letters("UTF-16LE"), u8Low) ||
      eqAsciiIgnoreCase(name, letters("UTF-16BE"), u8Low)
    ) {
      if (!this.transcoded && (this.encoding as InputEncoding) === InputEncoding.Bytes)
        return new ThrownXmlPErr(this.errNamed(pos, "Document is not UTF-16 but declares encoding", name, "", ownFmt_2));
      this.needsUtf16Declaration = false;
      return true;
    }
    if (
      eqAsciiIgnoreCase(name, letters("ISO-8859-1"), u8Low) ||
      eqAsciiIgnoreCase(name, letters("ISO_8859-1"), u8Low) ||
      eqAsciiIgnoreCase(name, letters("LATIN1"), u8Low) ||
      eqAsciiIgnoreCase(name, letters("L1"), u8Low) ||
      eqAsciiIgnoreCase(name, letters("CP819"), u8Low)
    ) {
      if (this.transcoded) return new ThrownXmlPErr(this.errNamed(pos, "Document is UTF-16 but declares encoding", name, "", ownFmt_2));
      if (this.sawUtf8Bom)
        return new ThrownXmlPErr(this.errNamed(pos, "Document has a UTF-8 byte-order mark but declares encoding", name, "", ownFmt_2));
      const utf82 = toUtf8FromLatin1(cut(this.src, this.pos));
      if (utf82 !== null) {
        this.src = allocSliceCopy2(utf82.bytes());
        this.pos = 0;
        this.contentStart = USIZE_MAX;
        this.transcoded = true;
      }
      return true;
    }
    return new ThrownXmlPErr(this.errNamed(pos, "Unsupported encoding", name, " (supported: UTF-8, UTF-16, ISO-8859-1)", ownFmt_2));
  }

  /**
   * `Name` (§2.3 [5]) at the cursor, where the grammar allows nothing
   * else (after `<`, `</`, `&`, `%`, `#`, `<?`). `what` phrases the "but
   * found" error.
   */
  scanName(
    this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, typeof OfAutoHashContext16>>,
    what: string,
  ): Lasting<u16[]> | ThrownXmlPErr {
    "use inline";
    const start = this.pos;
    const c = this.peek();
    if (isNameStartAscii(c)) {
      this.pos++;
    } else if (c >= 128 && isNameStartCodePoint(this.decodeUtf8()[0])) {
      const more = this.decodeUtf8()[1];
      this.pos += more;
    } else {
      return new ThrownXmlPErr(scannerErrHere(this, what));
    }
    this.scanNameChars();
    return subarray(this.src, start, this.pos);
  }

  /**
   * `Name` (§2.3 [5]) at the cursor, where the grammar allows nothing
   * else (after `<`, `</`, `&`, `%`, `#`, `<?`). `what` phrases the "but
   * found" error.
   */
  scanNameU8(this: Pinned<Scanner<u8, typeof OfU8, Bytes, typeof OfAutoHashContext24>>, what: string): Bytes | ThrownXmlPErr {
    "use inline";
    const start = this.pos;
    const c = this.peek();
    if (isNameStartAscii(c)) {
      this.pos++;
    } else if (c >= 128 && isNameStartCodePoint(this.decodeUtf8U8()[0])) {
      const more = this.decodeUtf8U8()[1];
      this.pos += more;
    } else {
      return new ThrownXmlPErr(scannerErrHere_U8(this, what));
    }
    this.scanNameCharsU8();
    return cut(this.src, start, this.pos);
  }

  /** Whether a `NameStartChar` is at the cursor. */
  atNameStart(this: Pinned<Scanner<U, OfU, V, W>>): boolean {
    const c = this.peek();
    if (c < 128) return isNameStartAscii(c);
    return isNameStartCodePoint(this.decodeUtf8()[0]);
  }

  /** Whether a `NameStartChar` is at the cursor. */
  atNameStartU8(this: Pinned<Scanner<u8, typeof OfU8, Bytes, W>>): boolean {
    const c = this.peek();
    if (c < 128) return isNameStartAscii(c);
    return isNameStartCodePoint(this.decodeUtf8U8()[0]);
  }

  scanNameChars(this: Pinned<Scanner<U, OfU, V, W>>): void {
    "use inline";
    for (;;) {
      const c = this.peek();
      if (isNameCharAscii(c)) {
        this.pos++;
      } else if (c >= 128) {
        const [cp, len]: [u32, usize] = this.decodeUtf8();
        if (!isNameCodePoint(cp)) return;
        this.pos += len;
      } else {
        return;
      }
    }
  }

  scanNameCharsU8(this: Pinned<Scanner<u8, typeof OfU8, Bytes, W>>): void {
    "use inline";
    for (;;) {
      const c = this.peek();
      if (isNameCharAscii(c)) {
        this.pos++;
      } else if (c >= 128) {
        const [cp, len]: [u32, usize] = this.decodeUtf8U8();
        if (!isNameCodePoint(cp)) return;
        this.pos += len;
      } else {
        return;
      }
    }
  }

  /**
   * A maximal run of `NameChar`s at the cursor and whether it starts with
   * a `NameStartChar` (a `Name`) or not (only an `Nmtoken`); `null` if the
   * character at the cursor cannot start either.
   */
  scanNameRun(this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, W>>): [Lasting<u16[]>, boolean] | null {
    const start = this.pos;
    const c = this.peek();
    let isName: boolean;
    let len: usize;
    if (c < 128) {
      if (isNameStartAscii(c)) {
        isName = true;
        len = 1;
      } else if (isNameCharAscii(c)) {
        isName = false;
        len = 1;
      } else {
        return null;
      }
    } else {
      const [cp, len2]: [u32, usize] = this.decodeUtf8();
      if (isNameStartCodePoint(cp)) {
        isName = true;
        len = len2;
      } else if (isNameCodePoint(cp)) {
        isName = false;
        len = len2;
      } else {
        return null;
      }
    }
    this.pos += len;
    this.scanNameChars();
    return [subarray(this.src, start, this.pos), isName];
  }

  /**
   * A maximal run of `NameChar`s at the cursor and whether it starts with
   * a `NameStartChar` (a `Name`) or not (only an `Nmtoken`); `null` if the
   * character at the cursor cannot start either.
   */
  scanNameRunU8(this: Pinned<Scanner<u8, typeof OfU8, Bytes, W>>): [Bytes, boolean] | null {
    const start = this.pos;
    const c = this.peek();
    let isName: boolean;
    let len: usize;
    if (c < 128) {
      if (isNameStartAscii(c)) {
        isName = true;
        len = 1;
      } else if (isNameCharAscii(c)) {
        isName = false;
        len = 1;
      } else {
        return null;
      }
    } else {
      const [cp, len2]: [u32, usize] = this.decodeUtf8U8();
      if (isNameStartCodePoint(cp)) {
        isName = true;
        len = len2;
      } else if (isNameCodePoint(cp)) {
        isName = false;
        len = len2;
      } else {
        return null;
      }
    }
    this.pos += len;
    this.scanNameCharsU8();
    return [cut(this.src, start, this.pos), isName];
  }

  /** `Name ';'` after `&` or `%`. */
  scanReferenceName(
    this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, typeof OfAutoHashContext16>>,
    what: string,
  ): Lasting<u16[]> | ThrownXmlPErr {
    const name = this.scanName(what);
    if (name instanceof ThrownXmlPErr) return name;
    if (this.peek() !== ch(";")) return new ThrownXmlPErr(scannerErrHere(this, "Expected ';' after the entity name but found"));
    this.pos++;
    return name;
  }

  /** `Name ';'` after `&` or `%`. */
  scanReferenceNameU8(this: Pinned<Scanner<u8, typeof OfU8, Bytes, typeof OfAutoHashContext24>>, what: string): Bytes | ThrownXmlPErr {
    const name = this.scanNameU8(what);
    if (name instanceof ThrownXmlPErr) return name;
    if (this.peek() !== ch(";")) return new ThrownXmlPErr(scannerErrHere_U8(this, "Expected ';' after the entity name but found"));
    this.pos++;
    return name;
  }

  /**
   * The rest of `&#...;` / `&#x...;` after `&#`. Returns the code point,
   * which must be a `Char` (WFC: Legal Character).
   */
  scanCharRef(this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, typeof OfAutoHashContext16>>, refPos: usize): u32 | ThrownXmlPErr {
    const textStart = this.pos - 2;
    const hex = this.peek() === ch("x");
    if (hex) this.pos++;
    let cp: u32 = 0;
    let digits: i32 = 0;
    for (;;) {
      const c = this.peek();
      let digit: u32;
      matched: {
        switch (c) {
          case ch("0"):
          case ch("1"):
          case ch("2"):
          case ch("3"):
          case ch("4"):
          case ch("5"):
          case ch("6"):
          case ch("7"):
          case ch("8"):
          case ch("9"):
            digit = (c - ch("0")) & 255;
            break matched;
          case ch("a"):
          case ch("b"):
          case ch("c"):
          case ch("d"):
          case ch("e"):
          case ch("f"):
            if (hex) {
              digit = (((c - ch("a")) & 255) + 10) & 255;
              break matched;
            }
            break;
          case ch("A"):
          case ch("B"):
          case ch("C"):
          case ch("D"):
          case ch("E"):
          case ch("F"):
            if (hex) {
              digit = (((c - ch("A")) & 255) + 10) & 255;
              break matched;
            }
            break;
        }
        break;
      }
      cp = saturatingAddU32(saturatingMulU32(cp, hex ? 16 : 10), digit);
      digits = (digits + 1) | 0;
      this.pos++;
    }
    if (digits === 0 || this.peek() !== ch(";"))
      return new ThrownXmlPErr(scannerErrHere(this, "Invalid character reference: expected a number followed by ';' but found"));
    this.pos++;
    if (!isXmlChar(cp)) {
      const text = subarray(this.src, textStart, this.pos);
      return new ThrownXmlPErr(this.errNamed(refPos, "Character reference", text, " is not a valid XML character", ownFmt));
    }
    return cp;
  }

  /**
   * The rest of `&#...;` / `&#x...;` after `&#`. Returns the code point,
   * which must be a `Char` (WFC: Legal Character).
   */
  scanCharRefU8(this: Pinned<Scanner<u8, typeof OfU8, Bytes, typeof OfAutoHashContext24>>, refPos: usize): u32 | ThrownXmlPErr {
    const textStart = this.pos - 2;
    const hex = this.peek() === ch("x");
    if (hex) this.pos++;
    let cp: u32 = 0;
    let digits: i32 = 0;
    for (;;) {
      const c = this.peek();
      let digit: u32;
      matched: {
        switch (c) {
          case ch("0"):
          case ch("1"):
          case ch("2"):
          case ch("3"):
          case ch("4"):
          case ch("5"):
          case ch("6"):
          case ch("7"):
          case ch("8"):
          case ch("9"):
            digit = (c - ch("0")) & 255;
            break matched;
          case ch("a"):
          case ch("b"):
          case ch("c"):
          case ch("d"):
          case ch("e"):
          case ch("f"):
            if (hex) {
              digit = (((c - ch("a")) & 255) + 10) & 255;
              break matched;
            }
            break;
          case ch("A"):
          case ch("B"):
          case ch("C"):
          case ch("D"):
          case ch("E"):
          case ch("F"):
            if (hex) {
              digit = (((c - ch("A")) & 255) + 10) & 255;
              break matched;
            }
            break;
        }
        break;
      }
      cp = saturatingAddU32(saturatingMulU32(cp, hex ? 16 : 10), digit);
      digits = (digits + 1) | 0;
      this.pos++;
    }
    if (digits === 0 || this.peek() !== ch(";"))
      return new ThrownXmlPErr(scannerErrHere_U8(this, "Invalid character reference: expected a number followed by ';' but found"));
    this.pos++;
    if (!isXmlChar(cp)) {
      const text = cut(this.src, textStart, this.pos);
      return new ThrownXmlPErr(this.errNamed(refPos, "Character reference", text, " is not a valid XML character", ownFmt_2));
    }
    return cp;
  }

  pushCodePoint<X extends VecLike<U>>(this: Pinned<Scanner<U, OfU, V, W>>, buf: Pinned<X>, cp: u32): true | ThrownXmlPErr {
    if (this.ofU.WIDE()) {
      const tmp: Lasting<u16[]> = [0, 0];
      const all = encodeUtf16Char(fromU32(cp)!, tmp);
      for (let i = 0; i < all.length; i++) buf.push(this.ofU.fromU16(all[i]));
      return true;
    }
    if (this.latin1) {
      if (cp > 255) return new ThrownXmlPErr(PErr.NeedsWiderEncoding);
      buf.push(this.ofU.ascii(cp));
      return true;
    }
    const tmp = zeros(4);
    const n = encodeWtf8Rune(tmp, cp);
    for (let i = 0; i < n; i++) {
      const b = tmp[i];
      buf.push(this.ofU.ascii(b));
    }
    return true;
  }

  /**
   * A `Plain`, `System` or `Pubid` literal after the opening quote: no
   * references are recognized; the kinds differ only in the characters
   * they admit.
   */
  scanSimpleLiteral(
    this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, typeof OfAutoHashContext16>>,
    quote: u8,
    open: usize,
    literal: Literal,
  ): Lasting<u16[]> | ThrownXmlPErr {
    const start = this.pos;
    for (;;) {
      const c = this.peek();
      arm: {
        if (this.atEnd()) return new ThrownXmlPErr(this.err(open, "Unterminated quoted string"));
        if (c === quote) {
          const value = subarray(this.src, start, this.pos);
          this.pos++;
          return value;
        }
        if (literal.kind === LiteralTag.Pubid && !isPubidChar(c))
          return new ThrownXmlPErr(scannerErrHere(this, "Invalid character in a public identifier:"));
        switch (c) {
          case ch("<"):
            if (literal.kind === LiteralTag.Plain) break arm;
            break;
          case ch(">"):
            if (literal.kind === LiteralTag.Plain) break arm;
            this.sawGtInLiteral();
            this.pos++;
            continue;
        }
        if (c >= 128) {
          const result = this.checkNonAsciiChar();
          if (result instanceof ThrownXmlPErr) return result;
          this.pos += result;
          continue;
        }
        if (c < 32 && !isWs(c)) return new ThrownXmlPErr(this.errInvalidChar());
        this.pos++;
        continue;
      }
      return new ThrownXmlPErr(scannerErrHere(this, "Invalid character in a quoted string:"));
    }
  }

  /**
   * A `Plain`, `System` or `Pubid` literal after the opening quote: no
   * references are recognized; the kinds differ only in the characters
   * they admit.
   */
  scanSimpleLiteralU8(
    this: Pinned<Scanner<u8, typeof OfU8, Bytes, typeof OfAutoHashContext24>>,
    quote: u8,
    open: usize,
    literal: Literal,
  ): Bytes | ThrownXmlPErr {
    const start = this.pos;
    for (;;) {
      const c = this.peek();
      arm: {
        if (this.atEnd()) return new ThrownXmlPErr(this.err(open, "Unterminated quoted string"));
        if (c === quote) {
          const value = cut(this.src, start, this.pos);
          this.pos++;
          return value;
        }
        if (literal.kind === LiteralTag.Pubid && !isPubidChar(c))
          return new ThrownXmlPErr(scannerErrHere_U8(this, "Invalid character in a public identifier:"));
        switch (c) {
          case ch("<"):
            if (literal.kind === LiteralTag.Plain) break arm;
            break;
          case ch(">"):
            if (literal.kind === LiteralTag.Plain) break arm;
            this.sawGtInLiteral();
            this.pos++;
            continue;
        }
        if (c >= 128) {
          const result = this.checkNonAsciiCharU8();
          if (result instanceof ThrownXmlPErr) return result;
          this.pos += result;
          continue;
        }
        if (c < 32 && !isWs(c)) return new ThrownXmlPErr(this.errInvalidCharU8());
        this.pos++;
        continue;
      }
      return new ThrownXmlPErr(scannerErrHere_U8(this, "Invalid character in a quoted string:"));
    }
  }

  /**
   * `AttValue` (§2.3 [10]) after the opening quote, normalized per §3.3.3:
   * a character reference appends the character, an entity reference
   * appends its (recursively normalized) replacement text, a whitespace
   * character appends a space; then, for a tokenized type (`collapse`),
   * spaces are trimmed and collapsed.
   */
  scanAttValue(
    this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, typeof OfAutoHashContext16>>,
    quote: u8,
    collapse: boolean,
  ): Lasting<u16[]> | ThrownXmlPErr {
    "use inline";
    // Nothing but ordinary characters up to the closing quote: the
    // overwhelmingly common case, one index hop.
    if (this.inDocument() && !this.tagDegraded && this.idx !== null && !collapse) {
      const start = this.pos;
      const stop = this.nextStop(STOP_ATT_VALUE);
      if (stop < this.src.length && low(this.src[stop]) === quote) {
        this.pos = stop + 1;
        return subarray(this.src, start, stop);
      }
    }
    const result = this.scanAttValueGeneral(quote, collapse);
    if (result instanceof ThrownXmlPErr) return result;
    return result;
  }

  /**
   * `AttValue` (§2.3 [10]) after the opening quote, normalized per §3.3.3:
   * a character reference appends the character, an entity reference
   * appends its (recursively normalized) replacement text, a whitespace
   * character appends a space; then, for a tokenized type (`collapse`),
   * spaces are trimmed and collapsed.
   */
  scanAttValueU8(
    this: Pinned<Scanner<u8, typeof OfU8, Bytes, typeof OfAutoHashContext24>>,
    quote: u8,
    collapse: boolean,
  ): Bytes | ThrownXmlPErr {
    "use inline";
    // Nothing but ordinary characters up to the closing quote: the
    // overwhelmingly common case, one index hop.
    if (this.inDocument() && !this.tagDegraded && this.idx !== null && !collapse) {
      const start = this.pos;
      const stop = this.nextStopU8(STOP_ATT_VALUE);
      if (stop < this.src.length && u8Low(this.src[stop]) === quote) {
        this.pos = stop + 1;
        return cut(this.src, start, stop);
      }
    }
    const result = this.scanAttValueGeneralU8(quote, collapse);
    if (result instanceof ThrownXmlPErr) return result;
    return result;
  }

  scanAttValueGeneral(
    this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, typeof OfAutoHashContext16>>,
    quote: u8,
    collapse: boolean,
  ): Lasting<u16[]> | ThrownXmlPErr {
    const literalFrame = this.frameId;
    const openPos = this.here();
    // The value borrows `src[start..]` until normalization or a
    // reference forces a copy; once `buf` exists everything is appended.
    const start = this.pos;
    let buf: Pinned<Vec<u16>> | null = null as Pinned<Vec<u16>> | null;
    for (;;) {
      const stop = this.nextStop(STOP_ATT_VALUE);
      if (stop !== this.pos) {
        if (buf !== null) buf.add(subarray(this.src, this.pos, stop));
        this.pos = stop;
      }
      const c = this.peek();
      arm: {
        if (this.atEnd()) {
          if (this.frameId !== literalFrame) {
            this.popFrame();
            continue;
          }
          return new ThrownXmlPErr(this.err(openPos, "Unterminated attribute value"));
        }
        if (c === quote && this.frameId === literalFrame) {
          const end = this.pos;
          this.pos++;
          const value = buf !== null ? babyVecIntoBumpSlice(buf) : subarray(this.src, start, end);
          return collapse ? collapseSpaces(value) : value;
        }
        switch (c) {
          case ch("<"):
            // WFC: No < in Attribute Values (also via replacement text).
            return new ThrownXmlPErr(this.err(this.here(), "'<' is not allowed in attribute values"));
          case ch("&"): {
            const refPos = this.here();
            const ref = new Ref<Pinned<Vec<u16>> | null>(buf);
            const b = scannerMaterialize(this.src, start, this.pos, ref);
            buf = ref.value;
            this.pos++;
            if (this.peek() === ch("#")) {
              this.pos++;
              const cp = this.scanCharRef(refPos);
              if (cp instanceof ThrownXmlPErr) return cp;
              const pushCodePoint = this.pushCodePoint(b, cp);
              if (pushCodePoint instanceof ThrownXmlPErr) return pushCodePoint;
            } else {
              const name = this.scanReferenceName("Expected an entity name after '&' but found");
              if (name instanceof ThrownXmlPErr) return name;
              const generalEntity = this.resolveGeneralEntity(name, refPos, true);
              if (generalEntity instanceof ThrownXmlPErr) return generalEntity;
              switch (generalEntity.kind) {
                case ResolvedKind.Byte: {
                  const byte = generalEntity.value;
                  b.push(ascii(byte));
                  break;
                }
                case ResolvedKind.Text: {
                  const text = generalEntity.value;
                  const pushFrame = this.pushFrame(text, FrameKind.Literal, [name, false], refPos);
                  if (pushFrame instanceof ThrownXmlPErr) return pushFrame;
                  break;
                }
                case ResolvedKind.Unexpanded:
                  scannerPushReference(b, name);
                  break;
              }
            }
            continue;
          }
          case 13:
            if (this.inDocument()) {
              // A line end in the document (CR or CRLF) is one #xA,
              // hence one space.
              const ref = new Ref<Pinned<Vec<u16>> | null>(buf);
              const b = scannerMaterialize(this.src, start, this.pos, ref);
              buf = ref.value;
              b.push(32);
              this.pos++;
              if (this.peek() === 10) this.pos++;
              continue;
            }
            break arm;
          case 9:
          case 10:
            break arm;
        }
        if (c < 32 || (c >= 128 && !this.latin1)) return new ThrownXmlPErr(this.errAtEntry(c));
        // `>`, `=` or the other quote (or, in Latin-1, a byte the
        // index took for part of a non-character): plain data here.
        if (c === ch(">")) this.sawGtInLiteral();
        if (buf !== null) buf.push(this.unit());
        this.pos++;
        continue;
      }
      const ref = new Ref<Pinned<Vec<u16>> | null>(buf);
      const b = scannerMaterialize(this.src, start, this.pos, ref);
      buf = ref.value;
      b.push(32);
      this.pos++;
    }
  }

  scanAttValueGeneralU8(
    this: Pinned<Scanner<u8, typeof OfU8, Bytes, typeof OfAutoHashContext24>>,
    quote: u8,
    collapse: boolean,
  ): Bytes | ThrownXmlPErr {
    const literalFrame = this.frameId;
    const openPos = this.here();
    // The value borrows `src[start..]` until normalization or a
    // reference forces a copy; once `buf` exists everything is appended.
    const start = this.pos;
    let buf: Pinned<Buf> | null = null as Pinned<Buf> | null;
    for (;;) {
      const stop = this.nextStopU8(STOP_ATT_VALUE);
      if (stop !== this.pos) {
        if (buf !== null) buf.add(cut(this.src, this.pos, stop));
        this.pos = stop;
      }
      const c = this.peek();
      arm: {
        if (this.atEnd()) {
          if (this.frameId !== literalFrame) {
            this.popFrame();
            continue;
          }
          return new ThrownXmlPErr(this.err(openPos, "Unterminated attribute value"));
        }
        if (c === quote && this.frameId === literalFrame) {
          const end = this.pos;
          this.pos++;
          const value = buf !== null ? vecIntoBumpSlice(buf) : cut(this.src, start, end);
          return collapse ? collapseSpaces_U8(value) : value;
        }
        switch (c) {
          case ch("<"):
            // WFC: No < in Attribute Values (also via replacement text).
            return new ThrownXmlPErr(this.err(this.here(), "'<' is not allowed in attribute values"));
          case ch("&"): {
            const refPos = this.here();
            const ref = new Ref<Pinned<Buf> | null>(buf);
            const b = scannerMaterialize_U8(this.src, start, this.pos, ref);
            buf = ref.value;
            this.pos++;
            if (this.peek() === ch("#")) {
              this.pos++;
              const cp = this.scanCharRefU8(refPos);
              if (cp instanceof ThrownXmlPErr) return cp;
              const pushCodePoint = this.pushCodePoint(b, cp);
              if (pushCodePoint instanceof ThrownXmlPErr) return pushCodePoint;
            } else {
              const name = this.scanReferenceNameU8("Expected an entity name after '&' but found");
              if (name instanceof ThrownXmlPErr) return name;
              const generalEntityU8 = this.resolveGeneralEntityU8(name, refPos, true);
              if (generalEntityU8 instanceof ThrownXmlPErr) return generalEntityU8;
              switch (generalEntityU8.kind) {
                case ResolvedKind.Byte: {
                  const byte = generalEntityU8.value;
                  b.push(u8Ascii(byte));
                  break;
                }
                case ResolvedKind.Text: {
                  const text = generalEntityU8.value;
                  const pushFrameU8 = this.pushFrameU8(text, FrameKind.Literal, [name, false], refPos);
                  if (pushFrameU8 instanceof ThrownXmlPErr) return pushFrameU8;
                  break;
                }
                case ResolvedKind.Unexpanded:
                  scannerPushReference(b, name);
                  break;
              }
            }
            continue;
          }
          case 13:
            if (this.inDocument()) {
              // A line end in the document (CR or CRLF) is one #xA,
              // hence one space.
              const ref = new Ref<Pinned<Buf> | null>(buf);
              const b = scannerMaterialize_U8(this.src, start, this.pos, ref);
              buf = ref.value;
              b.push(32);
              this.pos++;
              if (this.peek() === 10) this.pos++;
              continue;
            }
            break arm;
          case 9:
          case 10:
            break arm;
        }
        if (c < 32 || (c >= 128 && !this.latin1)) return new ThrownXmlPErr(this.errAtEntryU8(c));
        // `>`, `=` or the other quote (or, in Latin-1, a byte the
        // index took for part of a non-character): plain data here.
        if (c === ch(">")) this.sawGtInLiteral();
        if (buf !== null) buf.push(this.unit());
        this.pos++;
        continue;
      }
      const ref = new Ref<Pinned<Buf> | null>(buf);
      const b = scannerMaterialize_U8(this.src, start, this.pos, ref);
      buf = ref.value;
      b.push(32);
      this.pos++;
    }
  }

  /**
   * `EntityValue` (§2.3 [9]) after the opening quote: character
   * references are included; parameter-entity references are included in
   * literal, which is only legal outside the internal subset proper (WFC:
   * PEs in Internal Subset); general entity references are bypassed —
   * checked for form and kept verbatim (§4.4.7).
   */
  scanEntityValue(
    this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, typeof OfAutoHashContext16>>,
    quote: u8,
  ): Lasting<u16[]> | ThrownXmlPErr {
    const literalFrame = this.frameId;
    const inInternalSubset = this.inDocument();
    const openPos = this.here();
    const buf = pinned(roomy<u16>(32));
    for (;;) {
      const c = this.peek();
      if (this.atEnd()) {
        if (this.frameId !== literalFrame) {
          this.popFrame();
          continue;
        }
        return new ThrownXmlPErr(this.err(openPos, "Unterminated entity value"));
      }
      if (c === quote && this.frameId === literalFrame) {
        this.pos++;
        return babyVecIntoBumpSlice(buf);
      }
      switch (c) {
        case ch("%"): {
          const refPos = this.here();
          this.pos++;
          const name = this.scanReferenceName("Expected a parameter entity name after '%' but found");
          if (name instanceof ThrownXmlPErr) return name;
          if (inInternalSubset)
            return new ThrownXmlPErr(
              this.err(refPos, "Parameter entity references are not allowed inside markup declarations in the internal subset"),
            );
          this.sawPeReference = true;
          const u16s = this.entities.parameter.getU16s(name);
          if (u16s !== null && u16s.kind === EntityValueKind.Internal) {
            const text = u16s.value;
            const pushFrame = this.pushFrame(text, FrameKind.Literal, [name, true], refPos);
            if (pushFrame instanceof ThrownXmlPErr) return pushFrame;
          } else {
            if (u16s !== null)
              return new ThrownXmlPErr(
                this.errNamed(
                  refPos,
                  "External parameter entity",
                  name,
                  " cannot be included because external entities are not loaded",
                  ownFmt,
                ),
              );
            return new ThrownXmlPErr(this.errNamed(refPos, "Parameter entity", name, " is not declared", ownFmt));
          }
          continue;
        }
        case ch("&"): {
          const refPos = this.here();
          this.pos++;
          if (this.peek() === ch("#")) {
            this.pos++;
            const cp = this.scanCharRef(refPos);
            if (cp instanceof ThrownXmlPErr) return cp;
            const pushCodePoint = this.pushCodePoint(buf, cp);
            if (pushCodePoint instanceof ThrownXmlPErr) return pushCodePoint;
          } else {
            const name = this.scanReferenceName("Expected an entity name after '&' but found");
            if (name instanceof ThrownXmlPErr) return name;
            scannerPushReference(buf, name);
          }
          continue;
        }
        case 13:
          if (this.inDocument()) {
            buf.push(10);
            this.pos++;
            if (this.peek() === 10) this.pos++;
            continue;
          }
          break;
      }
      if (c < 32 && !isWs(c)) return new ThrownXmlPErr(this.errInvalidChar());
      if (c === ch(">")) this.sawGtInLiteral();
      let len: usize;
      if (c >= 128) {
        const result = this.checkNonAsciiChar();
        if (result instanceof ThrownXmlPErr) return result;
        len = result;
      } else {
        len = 1;
      }
      buf.add(subarray(this.src, this.pos, this.pos + len));
      this.pos += len;
    }
  }

  /**
   * `EntityValue` (§2.3 [9]) after the opening quote: character
   * references are included; parameter-entity references are included in
   * literal, which is only legal outside the internal subset proper (WFC:
   * PEs in Internal Subset); general entity references are bypassed —
   * checked for form and kept verbatim (§4.4.7).
   */
  scanEntityValueU8(this: Pinned<Scanner<u8, typeof OfU8, Bytes, typeof OfAutoHashContext24>>, quote: u8): Bytes | ThrownXmlPErr {
    const literalFrame = this.frameId;
    const inInternalSubset = this.inDocument();
    const openPos = this.here();
    const buf = pinned(new Buf(32));
    for (;;) {
      const c = this.peek();
      if (this.atEnd()) {
        if (this.frameId !== literalFrame) {
          this.popFrame();
          continue;
        }
        return new ThrownXmlPErr(this.err(openPos, "Unterminated entity value"));
      }
      if (c === quote && this.frameId === literalFrame) {
        this.pos++;
        return vecIntoBumpSlice(buf);
      }
      switch (c) {
        case ch("%"): {
          const refPos = this.here();
          this.pos++;
          const name = this.scanReferenceNameU8("Expected a parameter entity name after '%' but found");
          if (name instanceof ThrownXmlPErr) return name;
          if (inInternalSubset)
            return new ThrownXmlPErr(
              this.err(refPos, "Parameter entity references are not allowed inside markup declarations in the internal subset"),
            );
          this.sawPeReference = true;
          const entityValue = this.entities.parameter.get(name, autoHashContextCtxHash_U8s_2, autoHashContextCtxEql_U8s_2);
          if (entityValue !== null && entityValue.kind === EntityValueKind.Internal) {
            const text = entityValue.value;
            const pushFrameU8 = this.pushFrameU8(text, FrameKind.Literal, [name, true], refPos);
            if (pushFrameU8 instanceof ThrownXmlPErr) return pushFrameU8;
          } else {
            if (entityValue !== null)
              return new ThrownXmlPErr(
                this.errNamed(
                  refPos,
                  "External parameter entity",
                  name,
                  " cannot be included because external entities are not loaded",
                  ownFmt_2,
                ),
              );
            return new ThrownXmlPErr(this.errNamed(refPos, "Parameter entity", name, " is not declared", ownFmt_2));
          }
          continue;
        }
        case ch("&"): {
          const refPos = this.here();
          this.pos++;
          if (this.peek() === ch("#")) {
            this.pos++;
            const cp = this.scanCharRefU8(refPos);
            if (cp instanceof ThrownXmlPErr) return cp;
            const pushCodePoint = this.pushCodePoint(buf, cp);
            if (pushCodePoint instanceof ThrownXmlPErr) return pushCodePoint;
          } else {
            const name = this.scanReferenceNameU8("Expected an entity name after '&' but found");
            if (name instanceof ThrownXmlPErr) return name;
            scannerPushReference(buf, name);
          }
          continue;
        }
        case 13:
          if (this.inDocument()) {
            buf.push(10);
            this.pos++;
            if (this.peek() === 10) this.pos++;
            continue;
          }
          break;
      }
      if (c < 32 && !isWs(c)) return new ThrownXmlPErr(this.errInvalidCharU8());
      if (c === ch(">")) this.sawGtInLiteral();
      let len: usize;
      if (c >= 128) {
        const result = this.checkNonAsciiCharU8();
        if (result instanceof ThrownXmlPErr) return result;
        len = result;
      } else {
        len = 1;
      }
      buf.add(cut(this.src, this.pos, this.pos + len));
      this.pos += len;
    }
  }

  /**
   * Moves the cursor to `limit` over bytes that are dropped (a comment or
   * processing instruction body), rejecting invalid characters on the way.
   */
  skipDropped(this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, typeof OfAutoHashContext16>>, limit: usize): true | ThrownXmlPErr {
    for (;;) {
      const stop = Math.min(this.nextStop(STOP_SKIPPED), limit);
      this.pos = stop;
      if (stop >= limit) return true;
      const c = this.peek();
      if ((c < 32 && !isWs(c)) || (c >= 128 && !this.latin1)) return new ThrownXmlPErr(this.errAtEntry(c));
      this.pos++;
    }
  }

  /**
   * Moves the cursor to `limit` over bytes that are dropped (a comment or
   * processing instruction body), rejecting invalid characters on the way.
   */
  skipDroppedU8(this: Pinned<Scanner<u8, typeof OfU8, Bytes, typeof OfAutoHashContext24>>, limit: usize): true | ThrownXmlPErr {
    for (;;) {
      const stop = Math.min(this.nextStopU8(STOP_SKIPPED), limit);
      this.pos = stop;
      if (stop >= limit) return true;
      const c = this.peek();
      if ((c < 32 && !isWs(c)) || (c >= 128 && !this.latin1)) return new ThrownXmlPErr(this.errAtEntryU8(c));
      this.pos++;
    }
  }

  /** The rest of a comment after `<!--` (§2.5 [15]): its text. */
  scanComment(
    this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, typeof OfAutoHashContext16>>,
    startPos: usize,
  ): Lasting<u16[]> | ThrownXmlPErr {
    const bodyStart = this.pos;
    const ascii = findAscii(subarray(this.src, this.pos), letters("--"));
    const dashes: usize | null = ascii !== null ? this.pos + ascii : null;
    const result = this.skipDropped(dashes ?? this.src.length);
    if (result instanceof ThrownXmlPErr) return result;
    if (dashes === null) return new ThrownXmlPErr(this.err(startPos, "Unterminated comment"));
    if (dashes !== null && this.peekAt(dashes + 2) === ch(">")) {
      this.pos = dashes + 3;
      return this.kept(bodyStart, dashes);
    }
    return new ThrownXmlPErr(this.err(this.here(), "'--' is not allowed inside a comment"));
  }

  /** The rest of a comment after `<!--` (§2.5 [15]): its text. */
  scanCommentU8(this: Pinned<Scanner<u8, typeof OfU8, Bytes, typeof OfAutoHashContext24>>, startPos: usize): Bytes | ThrownXmlPErr {
    const bodyStart = this.pos;
    const ascii = findAscii_U8(cut(this.src, this.pos), letters("--"));
    const dashes: usize | null = ascii !== null ? this.pos + ascii : null;
    const result = this.skipDroppedU8(dashes ?? this.src.length);
    if (result instanceof ThrownXmlPErr) return result;
    if (dashes === null) return new ThrownXmlPErr(this.err(startPos, "Unterminated comment"));
    if (dashes !== null && this.peekAt(dashes + 2) === ch(">")) {
      this.pos = dashes + 3;
      return this.keptU8(bodyStart, dashes);
    }
    return new ThrownXmlPErr(this.err(this.here(), "'--' is not allowed inside a comment"));
  }

  /**
   * `src[start..end]` as data handed on (a kept comment or processing
   * instruction): line ends normalized if this is the document entity.
   */
  kept(this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, W>>, start: usize, end: usize): Lasting<u16[]> {
    if (!this.keepMarkup) return [];
    const raw = subarray(this.src, start, end);
    if (this.frameKind !== FrameKind.Document) return raw;
    const i = findAscii(raw, letters("\r"));
    if (i === null) return raw;
    let i2: usize = i;
    const out = pinned(roomy<u16>(raw.length));
    out.add(subarray(raw, 0, i2));
    while (i2 < raw.length) {
      if (low(raw[i2]) === 13) {
        out.push(10);
        if (i2 + 1 < raw.length && low(raw[i2 + 1]) === 10) i2++;
      } else {
        out.push(raw[i2]);
      }
      i2++;
    }
    return babyVecIntoBumpSlice(out);
  }

  /**
   * `src[start..end]` as data handed on (a kept comment or processing
   * instruction): line ends normalized if this is the document entity.
   */
  keptU8(this: Pinned<Scanner<u8, typeof OfU8, Bytes, W>>, start: usize, end: usize): Bytes {
    if (!this.keepMarkup) return OF_TEXT_TABLE;
    const raw = cut(this.src, start, end);
    if (this.frameKind !== FrameKind.Document) return raw;
    const i = findAscii_U8(raw, letters("\r"));
    if (i === null) return raw;
    let i2: usize = i;
    const out = pinned(new Buf(raw.length));
    out.add(cut(raw, 0, i2));
    while (i2 < raw.length) {
      if (u8Low(raw[i2]) === 13) {
        out.push(10);
        if (i2 + 1 < raw.length && u8Low(raw[i2 + 1]) === 10) i2++;
      } else {
        out.push(raw[i2]);
      }
      i2++;
    }
    return vecIntoBumpSlice(out);
  }

  /**
   * The rest of a processing instruction after `<?` (§2.6 [16]): its
   * target and data. Returns `null` instead, leaving the
   * pseudo-attributes unread, when this is the XML declaration: `<?xml`
   * as the very first thing in the document.
   */
  scanPi(
    this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, typeof OfAutoHashContext16>>,
    startPos: usize,
  ): [Lasting<u16[]>, Lasting<u16[]>] | null | ThrownXmlPErr {
    const atDocumentStart = this.inDocument() && startPos === this.contentStart;
    const target = this.scanName("Expected a processing instruction target after '<?' but found");
    if (target instanceof ThrownXmlPErr) return target;
    if (eqAscii(target, letters("xml"), low) && atDocumentStart) return null;
    if (eqAsciiIgnoreCase(target, letters("xml"), low))
      return new ThrownXmlPErr(
        this.err(startPos, "'<?xml' is reserved for the XML declaration, which is only allowed at the very start of the document"),
      );
    if (this.startsWith(letters("?>"))) {
      this.pos += 2;
      return [target, []];
    }
    if (!isWs(this.peek()))
      return new ThrownXmlPErr(scannerErrHere(this, "Expected whitespace or '?>' after the processing instruction target but found"));
    while (!this.atEnd() && isWs(this.peek())) this.pos++;
    const dataStart = this.pos;
    const ascii = findAscii(subarray(this.src, this.pos), letters("?>"));
    const close: usize | null = ascii !== null ? this.pos + ascii : null;
    const skipDropped = this.skipDropped(close ?? this.src.length);
    if (skipDropped instanceof ThrownXmlPErr) return skipDropped;
    if (close === null) return new ThrownXmlPErr(this.err(startPos, "Unterminated processing instruction"));
    this.pos = close + 2;
    return [target, this.kept(dataStart, close)];
  }

  /**
   * The rest of a processing instruction after `<?` (§2.6 [16]): its
   * target and data. Returns `null` instead, leaving the
   * pseudo-attributes unread, when this is the XML declaration: `<?xml`
   * as the very first thing in the document.
   */
  scanPiU8(
    this: Pinned<Scanner<u8, typeof OfU8, Bytes, typeof OfAutoHashContext24>>,
    startPos: usize,
  ): [Bytes, Bytes] | null | ThrownXmlPErr {
    const atDocumentStart = this.inDocument() && startPos === this.contentStart;
    const target = this.scanNameU8("Expected a processing instruction target after '<?' but found");
    if (target instanceof ThrownXmlPErr) return target;
    if (eqAscii(target, letters("xml"), u8Low) && atDocumentStart) return null;
    if (eqAsciiIgnoreCase(target, letters("xml"), u8Low))
      return new ThrownXmlPErr(
        this.err(startPos, "'<?xml' is reserved for the XML declaration, which is only allowed at the very start of the document"),
      );
    if (this.startsWithU8(letters("?>"))) {
      this.pos += 2;
      return [target, OF_TEXT_TABLE];
    }
    if (!isWs(this.peek()))
      return new ThrownXmlPErr(scannerErrHere_U8(this, "Expected whitespace or '?>' after the processing instruction target but found"));
    while (!this.atEnd() && isWs(this.peek())) this.pos++;
    const dataStart = this.pos;
    const ascii = findAscii_U8(cut(this.src, this.pos), letters("?>"));
    const close: usize | null = ascii !== null ? this.pos + ascii : null;
    const skipDroppedU8 = this.skipDroppedU8(close ?? this.src.length);
    if (skipDroppedU8 instanceof ThrownXmlPErr) return skipDroppedU8;
    if (close === null) return new ThrownXmlPErr(this.err(startPos, "Unterminated processing instruction"));
    this.pos = close + 2;
    return [target, this.keptU8(dataStart, close)];
  }

  /**
   * The body of a CDATA section after `<![CDATA[`, appended to `out` with
   * line ends normalized; the cursor ends after `]]>`.
   */
  scanCdata(
    this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, typeof OfAutoHashContext16>>,
    startPos: usize,
    out: Pinned<Vec<u16>>,
  ): true | ThrownXmlPErr {
    const ascii = findAscii(subarray(this.src, this.pos), letters("]]>"));
    const close: usize | null = ascii !== null ? this.pos + ascii : null;
    const limit = close ?? this.src.length;
    for (;;) {
      const stop = Math.min(this.nextStop(STOP_SKIPPED), limit);
      out.add(subarray(this.src, this.pos, stop));
      this.pos = stop;
      if (stop >= limit) break;
      const c = this.peek();
      if (c === 13 && this.inDocument()) {
        out.push(10);
        this.pos++;
        if (this.peek() === 10) this.pos++;
      } else {
        if ((c < 32 && !isWs(c)) || (c >= 128 && !this.latin1)) return new ThrownXmlPErr(this.errAtEntry(c));
        out.push(this.unit());
        this.pos++;
      }
    }
    if (close === null) return new ThrownXmlPErr(this.err(startPos, "Unterminated CDATA section"));
    this.pos = limit + 3;
    return true;
  }

  /**
   * The body of a CDATA section after `<![CDATA[`, appended to `out` with
   * line ends normalized; the cursor ends after `]]>`.
   */
  scanCdataU8(
    this: Pinned<Scanner<u8, typeof OfU8, Bytes, typeof OfAutoHashContext24>>,
    startPos: usize,
    out: Pinned<Buf>,
  ): true | ThrownXmlPErr {
    const ascii = findAscii_U8(cut(this.src, this.pos), letters("]]>"));
    const close: usize | null = ascii !== null ? this.pos + ascii : null;
    const limit = close ?? this.src.length;
    for (;;) {
      const stop = Math.min(this.nextStopU8(STOP_SKIPPED), limit);
      out.add(cut(this.src, this.pos, stop));
      this.pos = stop;
      if (stop >= limit) break;
      const c = this.peek();
      if (c === 13 && this.inDocument()) {
        out.push(10);
        this.pos++;
        if (this.peek() === 10) this.pos++;
      } else {
        if ((c < 32 && !isWs(c)) || (c >= 128 && !this.latin1)) return new ThrownXmlPErr(this.errAtEntryU8(c));
        out.push(this.unit());
        this.pos++;
      }
    }
    if (close === null) return new ThrownXmlPErr(this.err(startPos, "Unterminated CDATA section"));
    this.pos = limit + 3;
    return true;
  }

  /**
   * The next token anywhere outside element content. Whitespace between
   * tokens is consumed here and reported as `Token.spaced`; a quoted
   * literal is read the way `literal` says.
   */
  next(this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, typeof OfAutoHashContext16>>, literal: Literal): true | ThrownXmlPErr {
    let spaced: boolean = false;
    let kind: Kind<u16, Lasting<u16[]>>;
    let pos: usize;
    outer: for (;;) {
      const c = this.peek();
      const pos2 = this.here();
      if (this.atEnd()) {
        // Parameter-entity text included as declarations just
        // ends here, counting as whitespace (§4.4.8); the end of
        // any other frame is for the parser to reject, or the
        // end of the document.
        if (this.frameKind === FrameKind.Declarations) {
          this.popFrame();
          spaced = true;
          continue;
        }
        const frameEntity = this.frameEntity;
        kind = { kind: KindTag.Eof, value: frameEntity !== null ? frameEntity[0] : null };
        pos = pos2;
        break;
      }
      switch (c) {
        case ch(" "):
        case 9:
        case 10:
        case 13:
          this.pos++;
          spaced = true;
          continue;
        case ch("<"):
          this.tagDegraded &&= !this.inDocument();
          switch (this.peekAt(this.pos + 1)) {
            case ch("?"): {
              this.pos += 2;
              const result = this.scanPi(pos2);
              if (result instanceof ThrownXmlPErr) return result;
              if (result === null) {
                kind = { kind: KindTag.XmlDecl };
                pos = pos2;
                break outer;
              }
              const [target, data] = result;
              kind = { kind: KindTag.Pi, first: target, second: data };
              pos = pos2;
              break outer;
            }
            case ch("/"): {
              this.pos += 2;
              const name = this.scanName("Expected an element name after '</' but found");
              if (name instanceof ThrownXmlPErr) return name;
              kind = { kind: KindTag.EndTag, value: name };
              pos = pos2;
              break outer;
            }
            case ch("!"): {
              if (this.startsWith(letters("<!--"))) {
                this.pos += 4;
                const name = this.scanComment(pos2);
                if (name instanceof ThrownXmlPErr) return name;
                kind = { kind: KindTag.Comment, value: name };
                pos = pos2;
                break outer;
              }
              let found: [Bytes, DeclKind] | null = null;
              for (const item of [OPENERS[0], OPENERS[1], OPENERS[2], OPENERS[3], OPENERS[4]] as const) {
                const opener = item[0];
                if (this.startsWith(opener)) {
                  found = item;
                  break;
                }
              }
              if (found !== null) {
                const [opener, kind2] = found;
                this.pos += opener.length;
                kind = { kind: KindTag.Decl, value: kind2 };
                pos = pos2;
                break outer;
              }
              if (this.startsWith(letters("<![CDATA[")))
                return new ThrownXmlPErr(this.err(pos2, "CDATA sections are only allowed inside elements"));
              if (this.startsWith(letters("<![")))
                return new ThrownXmlPErr(this.err(pos2, "Conditional sections are only allowed in the external DTD subset"));
              return new ThrownXmlPErr(
                this.err(pos2, "'<!' must begin a comment, '<![CDATA[', or a DOCTYPE, ELEMENT, ATTLIST, ENTITY or NOTATION declaration"),
              );
            }
            default: {
              this.pos++;
              const name = this.scanName("Expected an element name after '<' but found");
              if (name instanceof ThrownXmlPErr) return name;
              kind = { kind: KindTag.StartTag, value: name };
              pos = pos2;
              break outer;
            }
          }
          continue;
        case ch('"'):
        case ch("'"): {
          this.pos++;
          let value: Lasting<u16[]>;
          switch (literal.kind) {
            case LiteralTag.None:
              kind = { kind: KindTag.Unexpected, value: c };
              pos = pos2;
              break outer;
            case LiteralTag.AttValue: {
              const name = this.scanAttValue(c, literal.collapse);
              if (name instanceof ThrownXmlPErr) return name;
              value = name;
              break;
            }
            case LiteralTag.EntityValue: {
              const name = this.scanEntityValue(c);
              if (name instanceof ThrownXmlPErr) return name;
              value = name;
              break;
            }
            case LiteralTag.Plain:
            case LiteralTag.System:
            case LiteralTag.Pubid: {
              const name = this.scanSimpleLiteral(c, pos2, literal);
              if (name instanceof ThrownXmlPErr) return name;
              value = name;
              break;
            }
          }
          kind = { kind: KindTag.Literal, value };
          pos = pos2;
          break outer;
        }
        case ch("="):
          this.pos++;
          kind = { kind: KindTag.Eq };
          pos = pos2;
          break outer;
        case ch(">"):
          this.pos++;
          this.tagDegraded &&= !this.inDocument();
          kind = { kind: KindTag.Gt };
          pos = pos2;
          break outer;
        case ch("/"):
          this.pos++;
          if (this.peek() !== ch(">")) return new ThrownXmlPErr(scannerErrHere(this, "Expected '>' after '/' but found"));
          this.pos++;
          this.tagDegraded &&= !this.inDocument();
          kind = { kind: KindTag.SlashGt };
          pos = pos2;
          break outer;
        case ch("("):
          this.pos++;
          kind = { kind: KindTag.ParenOpen };
          pos = pos2;
          break outer;
        case ch(")"):
          this.pos++;
          kind = { kind: KindTag.ParenClose };
          pos = pos2;
          break outer;
        case ch("|"):
          this.pos++;
          kind = { kind: KindTag.Bar };
          pos = pos2;
          break outer;
        case ch(","):
          this.pos++;
          kind = { kind: KindTag.Comma };
          pos = pos2;
          break outer;
        case ch("?"):
          this.pos++;
          kind = { kind: KindTag.Question };
          pos = pos2;
          break outer;
        case ch("*"):
          this.pos++;
          kind = { kind: KindTag.Star };
          pos = pos2;
          break outer;
        case ch("+"):
          this.pos++;
          kind = { kind: KindTag.Plus };
          pos = pos2;
          break outer;
        case ch("["):
          this.pos++;
          kind = { kind: KindTag.BracketOpen };
          pos = pos2;
          break outer;
        case ch("]"):
          this.pos++;
          kind = { kind: KindTag.BracketClose };
          pos = pos2;
          break outer;
        case ch("#"): {
          this.pos++;
          const name = this.scanName("Expected a keyword after '#' but found");
          if (name instanceof ThrownXmlPErr) return name;
          kind = { kind: KindTag.Hash, value: name };
          pos = pos2;
          break outer;
        }
        case ch("%"): {
          this.pos++;
          if (!this.atNameStart()) {
            kind = { kind: KindTag.Percent };
            pos = pos2;
            break outer;
          }
          const name = this.scanName("Expected a parameter entity name after '%' but found");
          if (name instanceof ThrownXmlPErr) return name;
          if (this.peek() !== ch(";")) {
            kind = { kind: KindTag.PercentName, value: name };
            pos = pos2;
            break outer;
          }
          this.pos++;
          if (this.frameKind !== FrameKind.Declarations) {
            kind = { kind: KindTag.PeReference, value: name };
            pos = pos2;
            break outer;
          }
          // In replacement text a reference may stand between any
          // two tokens of a declaration (§2.8) and is included in
          // place, counting as whitespace on both sides (§4.4.8).
          const includeParameterEntity = this.includeParameterEntity(name, pos2);
          if (includeParameterEntity instanceof ThrownXmlPErr) return includeParameterEntity;
          spaced = true;
          continue;
        }
      }
      if (c < 32) return new ThrownXmlPErr(this.errInvalidChar());
      const scanNameRun = this.scanNameRun();
      if (scanNameRun !== null && scanNameRun[1]) {
        const run = scanNameRun[0];
        kind = { kind: KindTag.Name, value: run };
        pos = pos2;
        break;
      }
      if (scanNameRun !== null && !scanNameRun[1]) {
        const run = scanNameRun[0];
        kind = { kind: KindTag.Nmtoken, value: run };
        pos = pos2;
        break;
      }
      let len: usize;
      if (c >= 128) {
        const checkNonAsciiChar = this.checkNonAsciiChar();
        if (checkNonAsciiChar instanceof ThrownXmlPErr) return checkNonAsciiChar;
        len = checkNonAsciiChar;
      } else {
        len = 1;
      }
      const cp = this.decodeUtf8()[0];
      this.pos += len;
      kind = { kind: KindTag.Unexpected, value: cp };
      pos = pos2;
      break;
    }
    this.tok = new Token<u16, Lasting<u16[]>>(kind, pos, this.frameId, spaced);
    return true;
  }

  /**
   * The next token anywhere outside element content. Whitespace between
   * tokens is consumed here and reported as `Token.spaced`; a quoted
   * literal is read the way `literal` says.
   */
  next_2(this: Pinned<Scanner<u8, typeof OfU8, Bytes, typeof OfAutoHashContext24>>, literal: Literal): true | ThrownXmlPErr {
    let spaced: boolean = false;
    let kind: Kind<u8, Bytes>;
    let pos: usize;
    outer: for (;;) {
      const c = this.peek();
      const pos2 = this.here();
      if (this.atEnd()) {
        // Parameter-entity text included as declarations just
        // ends here, counting as whitespace (§4.4.8); the end of
        // any other frame is for the parser to reject, or the
        // end of the document.
        if (this.frameKind === FrameKind.Declarations) {
          this.popFrame();
          spaced = true;
          continue;
        }
        const frameEntity = this.frameEntity;
        kind = { kind: KindTag.Eof, value: frameEntity !== null ? frameEntity[0] : null };
        pos = pos2;
        break;
      }
      switch (c) {
        case ch(" "):
        case 9:
        case 10:
        case 13:
          this.pos++;
          spaced = true;
          continue;
        case ch("<"):
          this.tagDegraded &&= !this.inDocument();
          switch (this.peekAt(this.pos + 1)) {
            case ch("?"): {
              this.pos += 2;
              const result = this.scanPiU8(pos2);
              if (result instanceof ThrownXmlPErr) return result;
              if (result === null) {
                kind = { kind: KindTag.XmlDecl };
                pos = pos2;
                break outer;
              }
              const [target, data] = result;
              kind = { kind: KindTag.Pi, first: target, second: data };
              pos = pos2;
              break outer;
            }
            case ch("/"): {
              this.pos += 2;
              const name = this.scanNameU8("Expected an element name after '</' but found");
              if (name instanceof ThrownXmlPErr) return name;
              kind = { kind: KindTag.EndTag, value: name };
              pos = pos2;
              break outer;
            }
            case ch("!"): {
              if (this.startsWithU8(letters("<!--"))) {
                this.pos += 4;
                const name = this.scanCommentU8(pos2);
                if (name instanceof ThrownXmlPErr) return name;
                kind = { kind: KindTag.Comment, value: name };
                pos = pos2;
                break outer;
              }
              let found: [Bytes, DeclKind] | null = null;
              for (const item of [OPENERS[0], OPENERS[1], OPENERS[2], OPENERS[3], OPENERS[4]] as const) {
                const opener = item[0];
                if (this.startsWithU8(opener)) {
                  found = item;
                  break;
                }
              }
              if (found !== null) {
                const [opener, kind2] = found;
                this.pos += opener.length;
                kind = { kind: KindTag.Decl, value: kind2 };
                pos = pos2;
                break outer;
              }
              if (this.startsWithU8(letters("<![CDATA[")))
                return new ThrownXmlPErr(this.err(pos2, "CDATA sections are only allowed inside elements"));
              if (this.startsWithU8(letters("<![")))
                return new ThrownXmlPErr(this.err(pos2, "Conditional sections are only allowed in the external DTD subset"));
              return new ThrownXmlPErr(
                this.err(pos2, "'<!' must begin a comment, '<![CDATA[', or a DOCTYPE, ELEMENT, ATTLIST, ENTITY or NOTATION declaration"),
              );
            }
            default: {
              this.pos++;
              const name = this.scanNameU8("Expected an element name after '<' but found");
              if (name instanceof ThrownXmlPErr) return name;
              kind = { kind: KindTag.StartTag, value: name };
              pos = pos2;
              break outer;
            }
          }
          continue;
        case ch('"'):
        case ch("'"): {
          this.pos++;
          let value: Bytes;
          switch (literal.kind) {
            case LiteralTag.None:
              kind = { kind: KindTag.Unexpected, value: c };
              pos = pos2;
              break outer;
            case LiteralTag.AttValue: {
              const name = this.scanAttValueU8(c, literal.collapse);
              if (name instanceof ThrownXmlPErr) return name;
              value = name;
              break;
            }
            case LiteralTag.EntityValue: {
              const name = this.scanEntityValueU8(c);
              if (name instanceof ThrownXmlPErr) return name;
              value = name;
              break;
            }
            case LiteralTag.Plain:
            case LiteralTag.System:
            case LiteralTag.Pubid: {
              const name = this.scanSimpleLiteralU8(c, pos2, literal);
              if (name instanceof ThrownXmlPErr) return name;
              value = name;
              break;
            }
          }
          kind = { kind: KindTag.Literal, value };
          pos = pos2;
          break outer;
        }
        case ch("="):
          this.pos++;
          kind = { kind: KindTag.Eq };
          pos = pos2;
          break outer;
        case ch(">"):
          this.pos++;
          this.tagDegraded &&= !this.inDocument();
          kind = { kind: KindTag.Gt };
          pos = pos2;
          break outer;
        case ch("/"):
          this.pos++;
          if (this.peek() !== ch(">")) return new ThrownXmlPErr(scannerErrHere_U8(this, "Expected '>' after '/' but found"));
          this.pos++;
          this.tagDegraded &&= !this.inDocument();
          kind = { kind: KindTag.SlashGt };
          pos = pos2;
          break outer;
        case ch("("):
          this.pos++;
          kind = { kind: KindTag.ParenOpen };
          pos = pos2;
          break outer;
        case ch(")"):
          this.pos++;
          kind = { kind: KindTag.ParenClose };
          pos = pos2;
          break outer;
        case ch("|"):
          this.pos++;
          kind = { kind: KindTag.Bar };
          pos = pos2;
          break outer;
        case ch(","):
          this.pos++;
          kind = { kind: KindTag.Comma };
          pos = pos2;
          break outer;
        case ch("?"):
          this.pos++;
          kind = { kind: KindTag.Question };
          pos = pos2;
          break outer;
        case ch("*"):
          this.pos++;
          kind = { kind: KindTag.Star };
          pos = pos2;
          break outer;
        case ch("+"):
          this.pos++;
          kind = { kind: KindTag.Plus };
          pos = pos2;
          break outer;
        case ch("["):
          this.pos++;
          kind = { kind: KindTag.BracketOpen };
          pos = pos2;
          break outer;
        case ch("]"):
          this.pos++;
          kind = { kind: KindTag.BracketClose };
          pos = pos2;
          break outer;
        case ch("#"): {
          this.pos++;
          const name = this.scanNameU8("Expected a keyword after '#' but found");
          if (name instanceof ThrownXmlPErr) return name;
          kind = { kind: KindTag.Hash, value: name };
          pos = pos2;
          break outer;
        }
        case ch("%"): {
          this.pos++;
          if (!this.atNameStartU8()) {
            kind = { kind: KindTag.Percent };
            pos = pos2;
            break outer;
          }
          const name = this.scanNameU8("Expected a parameter entity name after '%' but found");
          if (name instanceof ThrownXmlPErr) return name;
          if (this.peek() !== ch(";")) {
            kind = { kind: KindTag.PercentName, value: name };
            pos = pos2;
            break outer;
          }
          this.pos++;
          if (this.frameKind !== FrameKind.Declarations) {
            kind = { kind: KindTag.PeReference, value: name };
            pos = pos2;
            break outer;
          }
          // In replacement text a reference may stand between any
          // two tokens of a declaration (§2.8) and is included in
          // place, counting as whitespace on both sides (§4.4.8).
          const includeParameterEntityU8 = this.includeParameterEntityU8(name, pos2);
          if (includeParameterEntityU8 instanceof ThrownXmlPErr) return includeParameterEntityU8;
          spaced = true;
          continue;
        }
      }
      if (c < 32) return new ThrownXmlPErr(this.errInvalidCharU8());
      const scanNameRunU8 = this.scanNameRunU8();
      if (scanNameRunU8 !== null && scanNameRunU8[1]) {
        const run = scanNameRunU8[0];
        kind = { kind: KindTag.Name, value: run };
        pos = pos2;
        break;
      }
      if (scanNameRunU8 !== null && !scanNameRunU8[1]) {
        const run = scanNameRunU8[0];
        kind = { kind: KindTag.Nmtoken, value: run };
        pos = pos2;
        break;
      }
      let len: usize;
      if (c >= 128) {
        const checkNonAsciiCharU8 = this.checkNonAsciiCharU8();
        if (checkNonAsciiCharU8 instanceof ThrownXmlPErr) return checkNonAsciiCharU8;
        len = checkNonAsciiCharU8;
      } else {
        len = 1;
      }
      const cp = this.decodeUtf8U8()[0];
      this.pos += len;
      kind = { kind: KindTag.Unexpected, value: cp };
      pos = pos2;
      break;
    }
    this.tok = new Token<u8, Bytes>(kind, pos, this.frameId, spaced);
    return true;
  }

  /**
   * One step through a start tag in the document entity, straight off the
   * bytes: the end of the tag, or an attribute's `S Name Eq` and opening
   * quote (the cursor is left after the quote). Anything else — which
   * includes everything that is an error — is `Slow` with the cursor
   * unchanged, for the token path to read and report.
   */
  tagStep(this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, W>>): TagStep<u16, Lasting<u16[]>> {
    "use inline";
    const src = this.src;
    let p: usize = this.pos;
    const unspaced = p;
    for (;;) {
      if (!isWs(p < src.length ? low(src[p]) : 0)) break;
      p++;
    }
    const p2 = p;
    const c = p2 < src.length ? low(src[p2]) : 0;
    if (c === ch(">")) {
      this.pos = p + 1;
      this.tagDegraded = false;
      return { kind: TagStepKind.End, empty: false };
    }
    if (c === ch("/")) {
      const p2 = p + 1;
      if ((p2 < src.length ? low(src[p2]) : 0) === ch(">")) {
        this.pos = p + 2;
        this.tagDegraded = false;
        return { kind: TagStepKind.End, empty: true };
      }
    }
    if (p > unspaced && isNameStartAscii(c)) {
      const nameStart = p;
      p++;
      for (;;) {
        if (!isNameCharAscii(p < src.length ? low(src[p]) : 0)) break;
        p++;
      }
      if ((p < src.length ? low(src[p]) : 0) >= 128) return { kind: TagStepKind.Slow };
      const name = subarray(src, nameStart, p);
      for (;;) {
        if (!isWs(p < src.length ? low(src[p]) : 0)) break;
        p++;
      }
      if ((p < src.length ? low(src[p]) : 0) !== ch("=")) return { kind: TagStepKind.Slow };
      p++;
      for (;;) {
        if (!isWs(p < src.length ? low(src[p]) : 0)) break;
        p++;
      }
      const quote = p < src.length ? low(src[p]) : 0;
      if (quote === ch('"') || quote === ch("'")) {
        this.pos = p + 1;
        return { kind: TagStepKind.Attr, name, pos: nameStart, quote };
      }
      return { kind: TagStepKind.Slow };
    }
    return { kind: TagStepKind.Slow };
  }

  /**
   * One step through a start tag in the document entity, straight off the
   * bytes: the end of the tag, or an attribute's `S Name Eq` and opening
   * quote (the cursor is left after the quote). Anything else — which
   * includes everything that is an error — is `Slow` with the cursor
   * unchanged, for the token path to read and report.
   */
  tagStepU8(this: Pinned<Scanner<u8, typeof OfU8, Bytes, W>>): TagStep<u8, Bytes> {
    "use inline";
    const src = this.src;
    let p: usize = this.pos;
    const unspaced = p;
    for (;;) {
      if (!isWs(p < src.length ? u8Low(src[p]) : 0)) break;
      p++;
    }
    const p2 = p;
    const c = p2 < src.length ? u8Low(src[p2]) : 0;
    if (c === ch(">")) {
      this.pos = p + 1;
      this.tagDegraded = false;
      return { kind: TagStepKind.End, empty: false };
    }
    if (c === ch("/")) {
      const p2 = p + 1;
      if ((p2 < src.length ? u8Low(src[p2]) : 0) === ch(">")) {
        this.pos = p + 2;
        this.tagDegraded = false;
        return { kind: TagStepKind.End, empty: true };
      }
    }
    if (p > unspaced && isNameStartAscii(c)) {
      const nameStart = p;
      p++;
      for (;;) {
        if (!isNameCharAscii(p < src.length ? u8Low(src[p]) : 0)) break;
        p++;
      }
      if ((p < src.length ? u8Low(src[p]) : 0) >= 128) return { kind: TagStepKind.Slow };
      const name = cut(src, nameStart, p);
      for (;;) {
        if (!isWs(p < src.length ? u8Low(src[p]) : 0)) break;
        p++;
      }
      if ((p < src.length ? u8Low(src[p]) : 0) !== ch("=")) return { kind: TagStepKind.Slow };
      p++;
      for (;;) {
        if (!isWs(p < src.length ? u8Low(src[p]) : 0)) break;
        p++;
      }
      const quote: u8 = p < src.length ? u8Low(src[p]) : 0;
      if (quote === ch('"') || quote === ch("'")) {
        this.pos = p + 1;
        return { kind: TagStepKind.Attr, name, pos: nameStart, quote };
      }
      return { kind: TagStepKind.Slow };
    }
    return { kind: TagStepKind.Slow };
  }

  /** Consumes `S? '>'` if that is what comes next. */
  takeGt(this: Pinned<Scanner<U, OfU, V, W>>): boolean {
    "use inline";
    let p: usize = this.pos;
    while (p < this.src.length && isWs(this.ofU.low(this.src[p]))) p++;
    if (p < this.src.length && this.ofU.low(this.src[p]) === ch(">")) {
      this.pos = p + 1;
      this.tagDegraded &&= !this.inDocument();
      return true;
    }
    return false;
  }

  /**
   * The next token inside an element: one maximal `Text` run (CDATA
   * sections, references and included entities folded in, comments and
   * processing instructions dropped), a `StartTag` or `EndTag`, or `Eof`.
   */
  nextContent(this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, typeof OfAutoHashContext16>>): true | ThrownXmlPErr {
    // The run borrows `src[start..pos]` while it is a plain slice of
    // one frame; the first divergence copies it into `buf`, after which
    // everything is appended to `buf` and `start` is kept at `pos`.
    let start: usize = this.pos;
    const textPos = this.here();
    // Whether any text has been collected so far.
    let buf: Pinned<Vec<u16>> | null = null as Pinned<Vec<u16>> | null;
    for (;;) {
      // Ordinary character data up to the next byte one of the arms
      // below has to see.
      const stop = this.nextStop(STOP_CONTENT);
      if (stop !== this.pos) {
        this.pos = stop;
        if (buf !== null) {
          buf.add(subarray(this.src, start, this.pos));
          start = this.pos;
        }
      }
      const c = this.peek();
      if (this.atEnd()) {
        if (this.frameKind === FrameKind.Content) {
          // Moves the borrowed run into `buf` (creating it) before the cursor
          // skips non-text bytes or changes frame. Once `buf` exists, every
          // arm keeps `start == pos`.
          const ref = new Ref<Pinned<Vec<u16>> | null>(buf);
          scannerMaterialize(this.src, start, this.pos, ref);
          buf = ref.value;
          this.popFrame();
          start = this.pos;
          continue;
        }
        if (buf !== null ? buf.length !== 0 || this.pos > start : this.pos > start) {
          this.finishText(start, buf, textPos);
          return true;
        }
        const frameEntity = this.frameEntity;
        this.tok = new Token<u16, Lasting<u16[]>>(
          { kind: KindTag.Eof, value: frameEntity !== null ? frameEntity[0] : null },
          /* pos */ this.here(),
          this.frameId,
          /* spaced */ false,
        );
        return true;
      }
      switch (c) {
        case ch("<"): {
          this.tagDegraded &&= !this.inDocument();
          const pos = this.here();
          const next = this.peekAt(this.pos + 1);
          if (next === ch("?") || (next === ch("!") && this.startsWith(letters("<!--")))) {
            if (!this.keepMarkup) {
              const ref = new Ref<Pinned<Vec<u16>> | null>(buf);
              scannerMaterialize(this.src, start, this.pos, ref);
              buf = ref.value;
            } else {
              if (buf !== null ? buf.length !== 0 || this.pos > start : this.pos > start) {
                // The comment / PI is a token of its own; the run ends here.
                this.finishText(start, buf, textPos);
                return true;
              }
            }
            const frame = this.frameId;
            let kind: Kind<u16, Lasting<u16[]>>;
            if (next === ch("?")) {
              this.pos += 2;
              const result = this.scanPi(pos);
              if (result instanceof ThrownXmlPErr) return result;
              if (result === null) unreachable();
              const [target, data] = result;
              kind = { kind: KindTag.Pi, first: target, second: data };
            } else {
              this.pos += 4;
              const scanComment = this.scanComment(pos);
              if (scanComment instanceof ThrownXmlPErr) return scanComment;
              kind = { kind: KindTag.Comment, value: scanComment };
            }
            if (this.keepMarkup) {
              this.tok = new Token<u16, Lasting<u16[]>>(kind, pos, frame, /* spaced */ false);
              return true;
            }
            start = this.pos;
          } else if (next === ch("!") && this.startsWith(letters("<![CDATA["))) {
            const b2 = buf;
            buf = null;
            let b: Pinned<Vec<u16>>;
            if (b2 !== null) {
              b2.add(subarray(this.src, start, this.pos));
              b = b2;
            } else {
              const b2 = pinned(roomy<u16>(this.pos - start + 32));
              b2.add(subarray(this.src, start, this.pos));
              b = b2;
            }
            this.pos += 9;
            const scanCdata = this.scanCdata(pos, b);
            if (scanCdata instanceof ThrownXmlPErr) return scanCdata;
            buf = b as Pinned<Vec<u16>> | null;
            start = this.pos;
          } else {
            if (buf !== null ? buf.length !== 0 || this.pos > start : this.pos > start) {
              // A tag ends the run; leave it for the next call.
              this.finishText(start, buf, textPos);
              return true;
            }
            if (next === ch("!")) return new ThrownXmlPErr(this.err(pos, "Expected a comment or CDATA section after '<!'"));
            const frame = this.frameId;
            let kind: Kind<u16, Lasting<u16[]>>;
            if (next === ch("/")) {
              this.pos += 2;
              const scanName = this.scanName("Expected an element name after '</' but found");
              if (scanName instanceof ThrownXmlPErr) return scanName;
              kind = { kind: KindTag.EndTag, value: scanName };
            } else {
              this.pos++;
              const scanName = this.scanName("Expected an element name after '<' but found");
              if (scanName instanceof ThrownXmlPErr) return scanName;
              kind = { kind: KindTag.StartTag, value: scanName };
            }
            this.tok = new Token<u16, Lasting<u16[]>>(kind, pos, frame, /* spaced */ false);
            return true;
          }
          continue;
        }
        case ch("&"): {
          const refPos = this.here();
          const ref = new Ref<Pinned<Vec<u16>> | null>(buf);
          const b = scannerMaterialize(this.src, start, this.pos, ref);
          buf = ref.value;
          this.pos++;
          if (this.peek() === ch("#")) {
            this.pos++;
            const cp = this.scanCharRef(refPos);
            if (cp instanceof ThrownXmlPErr) return cp;
            const pushCodePoint = this.pushCodePoint(b, cp);
            if (pushCodePoint instanceof ThrownXmlPErr) return pushCodePoint;
            start = this.pos;
          } else {
            const name = this.scanReferenceName("Expected an entity name after '&' but found");
            if (name instanceof ThrownXmlPErr) return name;
            const generalEntity = this.resolveGeneralEntity(name, refPos, false);
            if (generalEntity instanceof ThrownXmlPErr) return generalEntity;
            switch (generalEntity.kind) {
              case ResolvedKind.Byte: {
                const byte = generalEntity.value;
                b.push(ascii(byte));
                break;
              }
              case ResolvedKind.Text: {
                const text = generalEntity.value;
                const pushFrame = this.pushFrame(text, FrameKind.Content, [name, false], refPos);
                if (pushFrame instanceof ThrownXmlPErr) return pushFrame;
                break;
              }
              case ResolvedKind.Unexpanded:
                scannerPushReference(b, name);
                break;
            }
            start = this.pos;
          }
          continue;
        }
        case ch(">"):
          if (this.pos >= 2 && eqAscii(subarray(this.src, this.pos - 2, this.pos), letters("]]"), low)) {
            return new ThrownXmlPErr(
              this.err(this.inDocument() ? this.pos - 2 : this.here(), "']]>' is only allowed as the end of a CDATA section"),
            );
          }
          // An index entry that is ordinary character data in this context.
          if (buf !== null) {
            buf.push(this.unit());
            start = this.pos + 1;
          }
          this.pos++;
          continue;
        case 13:
          if (this.frameKind === FrameKind.Document) {
            const ref = new Ref<Pinned<Vec<u16>> | null>(buf);
            const b = scannerMaterialize(this.src, start, this.pos, ref);
            buf = ref.value;
            b.push(10);
            this.pos++;
            if (this.peek() === 10) this.pos++;
            start = this.pos;
            continue;
          }
          if (buf !== null) {
            buf.push(this.unit());
            start = this.pos + 1;
          }
          this.pos++;
          continue;
      }
      if (c >= 128 && this.latin1) {
        if (buf !== null) {
          buf.push(this.unit());
          start = this.pos + 1;
        }
        this.pos++;
        continue;
      }
      return new ThrownXmlPErr(this.errAtEntry(c));
    }
  }

  /**
   * The next token inside an element: one maximal `Text` run (CDATA
   * sections, references and included entities folded in, comments and
   * processing instructions dropped), a `StartTag` or `EndTag`, or `Eof`.
   */
  nextContentU8(this: Pinned<Scanner<u8, typeof OfU8, Bytes, typeof OfAutoHashContext24>>): true | ThrownXmlPErr {
    // The run borrows `src[start..pos]` while it is a plain slice of
    // one frame; the first divergence copies it into `buf`, after which
    // everything is appended to `buf` and `start` is kept at `pos`.
    let start: usize = this.pos;
    const textPos = this.here();
    // Whether any text has been collected so far.
    let buf: Pinned<Buf> | null = null as Pinned<Buf> | null;
    for (;;) {
      // Ordinary character data up to the next byte one of the arms
      // below has to see.
      const stop = this.nextStopU8(STOP_CONTENT);
      if (stop !== this.pos) {
        this.pos = stop;
        if (buf !== null) {
          buf.add(cut(this.src, start, this.pos));
          start = this.pos;
        }
      }
      const c = this.peek();
      if (this.atEnd()) {
        if (this.frameKind === FrameKind.Content) {
          // Moves the borrowed run into `buf` (creating it) before the cursor
          // skips non-text bytes or changes frame. Once `buf` exists, every
          // arm keeps `start == pos`.
          const ref = new Ref<Pinned<Buf> | null>(buf);
          scannerMaterialize_U8(this.src, start, this.pos, ref);
          buf = ref.value;
          this.popFrame();
          start = this.pos;
          continue;
        }
        if (buf !== null ? buf.length !== 0 || this.pos > start : this.pos > start) {
          this.finishTextU8(start, buf, textPos);
          return true;
        }
        const frameEntity = this.frameEntity;
        this.tok = new Token<u8, Bytes>(
          { kind: KindTag.Eof, value: frameEntity !== null ? frameEntity[0] : null },
          /* pos */ this.here(),
          this.frameId,
          /* spaced */ false,
        );
        return true;
      }
      switch (c) {
        case ch("<"): {
          this.tagDegraded &&= !this.inDocument();
          const pos = this.here();
          const next = this.peekAt(this.pos + 1);
          if (next === ch("?") || (next === ch("!") && this.startsWithU8(letters("<!--")))) {
            if (!this.keepMarkup) {
              const ref = new Ref<Pinned<Buf> | null>(buf);
              scannerMaterialize_U8(this.src, start, this.pos, ref);
              buf = ref.value;
            } else {
              if (buf !== null ? buf.length !== 0 || this.pos > start : this.pos > start) {
                // The comment / PI is a token of its own; the run ends here.
                this.finishTextU8(start, buf, textPos);
                return true;
              }
            }
            const frame = this.frameId;
            let kind: Kind<u8, Bytes>;
            if (next === ch("?")) {
              this.pos += 2;
              const result = this.scanPiU8(pos);
              if (result instanceof ThrownXmlPErr) return result;
              if (result === null) unreachable();
              const [target, data] = result;
              kind = { kind: KindTag.Pi, first: target, second: data };
            } else {
              this.pos += 4;
              const scanCommentU8 = this.scanCommentU8(pos);
              if (scanCommentU8 instanceof ThrownXmlPErr) return scanCommentU8;
              kind = { kind: KindTag.Comment, value: scanCommentU8 };
            }
            if (this.keepMarkup) {
              this.tok = new Token<u8, Bytes>(kind, pos, frame, /* spaced */ false);
              return true;
            }
            start = this.pos;
          } else if (next === ch("!") && this.startsWithU8(letters("<![CDATA["))) {
            const b2 = buf;
            buf = null;
            let b: Pinned<Buf>;
            if (b2 !== null) {
              b2.add(cut(this.src, start, this.pos));
              b = b2;
            } else {
              const b2 = pinned(new Buf(this.pos - start + 32));
              b2.add(cut(this.src, start, this.pos));
              b = b2;
            }
            this.pos += 9;
            const scanCdataU8 = this.scanCdataU8(pos, b);
            if (scanCdataU8 instanceof ThrownXmlPErr) return scanCdataU8;
            buf = b as Pinned<Buf> | null;
            start = this.pos;
          } else {
            if (buf !== null ? buf.length !== 0 || this.pos > start : this.pos > start) {
              // A tag ends the run; leave it for the next call.
              this.finishTextU8(start, buf, textPos);
              return true;
            }
            if (next === ch("!")) return new ThrownXmlPErr(this.err(pos, "Expected a comment or CDATA section after '<!'"));
            const frame = this.frameId;
            let kind: Kind<u8, Bytes>;
            if (next === ch("/")) {
              this.pos += 2;
              const scanNameU8 = this.scanNameU8("Expected an element name after '</' but found");
              if (scanNameU8 instanceof ThrownXmlPErr) return scanNameU8;
              kind = { kind: KindTag.EndTag, value: scanNameU8 };
            } else {
              this.pos++;
              const scanNameU8 = this.scanNameU8("Expected an element name after '<' but found");
              if (scanNameU8 instanceof ThrownXmlPErr) return scanNameU8;
              kind = { kind: KindTag.StartTag, value: scanNameU8 };
            }
            this.tok = new Token<u8, Bytes>(kind, pos, frame, /* spaced */ false);
            return true;
          }
          continue;
        }
        case ch("&"): {
          const refPos = this.here();
          const ref = new Ref<Pinned<Buf> | null>(buf);
          const b = scannerMaterialize_U8(this.src, start, this.pos, ref);
          buf = ref.value;
          this.pos++;
          if (this.peek() === ch("#")) {
            this.pos++;
            const cp = this.scanCharRefU8(refPos);
            if (cp instanceof ThrownXmlPErr) return cp;
            const pushCodePoint = this.pushCodePoint(b, cp);
            if (pushCodePoint instanceof ThrownXmlPErr) return pushCodePoint;
            start = this.pos;
          } else {
            const name = this.scanReferenceNameU8("Expected an entity name after '&' but found");
            if (name instanceof ThrownXmlPErr) return name;
            const generalEntityU8 = this.resolveGeneralEntityU8(name, refPos, false);
            if (generalEntityU8 instanceof ThrownXmlPErr) return generalEntityU8;
            switch (generalEntityU8.kind) {
              case ResolvedKind.Byte: {
                const byte = generalEntityU8.value;
                b.push(u8Ascii(byte));
                break;
              }
              case ResolvedKind.Text: {
                const text = generalEntityU8.value;
                const pushFrameU8 = this.pushFrameU8(text, FrameKind.Content, [name, false], refPos);
                if (pushFrameU8 instanceof ThrownXmlPErr) return pushFrameU8;
                break;
              }
              case ResolvedKind.Unexpanded:
                scannerPushReference(b, name);
                break;
            }
            start = this.pos;
          }
          continue;
        }
        case ch(">"):
          if (this.pos >= 2 && eqAscii(cut(this.src, this.pos - 2, this.pos), letters("]]"), u8Low)) {
            return new ThrownXmlPErr(
              this.err(this.inDocument() ? this.pos - 2 : this.here(), "']]>' is only allowed as the end of a CDATA section"),
            );
          }
          // An index entry that is ordinary character data in this context.
          if (buf !== null) {
            buf.push(this.unit());
            start = this.pos + 1;
          }
          this.pos++;
          continue;
        case 13:
          if (this.frameKind === FrameKind.Document) {
            const ref = new Ref<Pinned<Buf> | null>(buf);
            const b = scannerMaterialize_U8(this.src, start, this.pos, ref);
            buf = ref.value;
            b.push(10);
            this.pos++;
            if (this.peek() === 10) this.pos++;
            start = this.pos;
            continue;
          }
          if (buf !== null) {
            buf.push(this.unit());
            start = this.pos + 1;
          }
          this.pos++;
          continue;
      }
      if (c >= 128 && this.latin1) {
        if (buf !== null) {
          buf.push(this.unit());
          start = this.pos + 1;
        }
        this.pos++;
        continue;
      }
      return new ThrownXmlPErr(this.errAtEntryU8(c));
    }
  }

  finishText(this: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, W>>, start: usize, buf: Pinned<Vec<u16>> | null, pos: usize): void {
    let text: Lasting<u16[]>;
    if (buf !== null) {
      buf.add(subarray(this.src, start, this.pos));
      text = babyVecIntoBumpSlice(buf);
    } else {
      text = subarray(this.src, start, this.pos);
    }
    this.tok = new Token<u16, Lasting<u16[]>>({ kind: KindTag.Text, value: text }, pos, this.frameId, /* spaced */ false);
  }

  finishTextU8(this: Pinned<Scanner<u8, typeof OfU8, Bytes, W>>, start: usize, buf: Pinned<Buf> | null, pos: usize): void {
    let text: Bytes;
    if (buf !== null) {
      buf.add(cut(this.src, start, this.pos));
      text = vecIntoBumpSlice(buf);
    } else {
      text = cut(this.src, start, this.pos);
    }
    this.tok = new Token<u8, Bytes>({ kind: KindTag.Text, value: text }, pos, this.frameId, /* spaced */ false);
  }
}

/**
 * `{what} {the character at the cursor}` — for "expected X but found"
 * diagnostics.
 */
function scannerErrHere(self: Pinned<Scanner<u16, typeof OfU162, Lasting<u16[]>, typeof OfAutoHashContext16>>, what: string): PErr {
  "use alone";
  "use among threads";
  const pos = self.here();
  if (self.atEnd()) {
    const frameEntity = self.frameEntity;
    if (frameEntity !== null) {
      const name = frameEntity[0];
      return self.errFmt(pos, `${what} the end of entity '${displayed(new Show<u16, Lasting<u16[]>>(name, self.latin1))}'`);
    }
    return self.errFmt(pos, `${what} end of input`);
  }
  const c = self.peek();
  if (isAsciiGraphic(c)) {
    return self.errFmt(pos, `${what} '${utf8Of(c)}'`);
  }
  if (c >= 128) {
    const cp = self.decodeUtf8()[0];
    const ch_ = fromU32(cp);
    if (ch_ !== null && !isControlChar(ch_)) {
      const how = Formatter.with(1761607712, 4, null);
      return self.errFmt(pos, `${what} '${utf8Of(ch_)}' (U+${how.number(cp.toString(16).toUpperCase(), "0x")})`);
    }
    const how = Formatter.with(1761607712, 4, null);
    return self.errFmt(pos, `${what} U+${how.number(cp.toString(16).toUpperCase(), "0x")}`);
  }
  let name: string;
  switch (c) {
    case ch(" "):
      name = "space";
      break;
    case 9:
      name = "tab";
      break;
    case 10:
    case 13:
      name = "newline";
      break;
    default:
      name = "";
  }
  if (name === "") {
    const how = Formatter.with(1761607712, 2, null);
    return self.errFmt(pos, `${what} control character 0x${how.number(c.toString(16).toUpperCase(), "0x")}`);
  }
  return self.errFmt(pos, `${what} ${name}`);
}

/**
 * `{what} {the character at the cursor}` — for "expected X but found"
 * diagnostics.
 */
function scannerErrHere_U8(self: Pinned<Scanner<u8, typeof OfU8, Bytes, typeof OfAutoHashContext24>>, what: string): PErr {
  "use alone";
  "use among threads";
  const pos = self.here();
  if (self.atEnd()) {
    const frameEntity = self.frameEntity;
    if (frameEntity !== null) {
      const name = frameEntity[0];
      return self.errFmt(pos, `${what} the end of entity '${formatted(f => new Show<u8, Bytes>(name, self.latin1).fmt_2(f))}'`);
    }
    return self.errFmt(pos, `${what} end of input`);
  }
  const c = self.peek();
  if (isAsciiGraphic(c)) {
    return self.errFmt(pos, `${what} '${utf8Of(c)}'`);
  }
  if (c >= 128) {
    const cp = self.decodeUtf8U8()[0];
    const ch_ = fromU32(cp);
    if (ch_ !== null && !isControlChar(ch_)) {
      const how = Formatter.with(1761607712, 4, null);
      return self.errFmt(pos, `${what} '${utf8Of(ch_)}' (U+${how.number(cp.toString(16).toUpperCase(), "0x")})`);
    }
    const how = Formatter.with(1761607712, 4, null);
    return self.errFmt(pos, `${what} U+${how.number(cp.toString(16).toUpperCase(), "0x")}`);
  }
  let name: string;
  switch (c) {
    case ch(" "):
      name = "space";
      break;
    case 9:
      name = "tab";
      break;
    case 10:
    case 13:
      name = "newline";
      break;
    default:
      name = "";
  }
  if (name === "") {
    const how = Formatter.with(1761607712, 2, null);
    return self.errFmt(pos, `${what} control character 0x${how.number(c.toString(16).toUpperCase(), "0x")}`);
  }
  return self.errFmt(pos, `${what} ${name}`);
}

/** Appends `&name;` for a reference that is kept rather than expanded. */
function scannerPushReference<U extends VecLike<number> & { add(items: V): void }, V>(buf: Pinned<U>, name: V): void {
  "use inline";
  buf.push(38);
  buf.add(name);
  buf.push(59);
}

/**
 * Copies the borrowed run `src[start..end]` into a buffer the first
 * time decoding has to diverge from the source bytes.
 */
function scannerMaterialize(src: Lasting<u16[]>, start: usize, end: usize, buf: Ref<Pinned<Vec<u16>> | null>): Pinned<Vec<u16>> {
  "use inline";
  if (buf.value === null) {
    const b = pinned(roomy<u16>(end - start + 32));
    b.add(subarray(src, start, end));
    buf.value = b;
  }
  return buf.value;
}

/**
 * Copies the borrowed run `src[start..end]` into a buffer the first
 * time decoding has to diverge from the source bytes.
 */
function scannerMaterialize_U8(src: Bytes, start: usize, end: usize, buf: Ref<Pinned<Buf> | null>): Pinned<Buf> {
  "use inline";
  if (buf.value === null) {
    const b = pinned(new Buf(end - start + 32));
    b.add(cut(src, start, end));
    buf.value = b;
  }
  return buf.value;
}

const OPENERS: [[Bytes, DeclKind], [Bytes, DeclKind], [Bytes, DeclKind], [Bytes, DeclKind], [Bytes, DeclKind]] = [
  [letters("<!DOCTYPE"), DeclKind.Doctype],
  [letters("<!ELEMENT"), DeclKind.Element],
  [letters("<!ATTLIST"), DeclKind.Attlist],
  [letters("<!ENTITY"), DeclKind.Entity],
  [letters("<!NOTATION"), DeclKind.Notation],
];

/** Rows staged for the tape, in the two columns the tape appends them as. */
class Rows<T, U extends ListLike<T>> implements Value {
  constructor(
    readonly values: Inline<Pinned<U>>,
    readonly locs: Inline<Pinned<Vec<Loc>>>,
  ) {}

  moved(): Rows<T, U> {
    return new Rows<T, U>(this.values.moved(), this.locs.moved());
  }

  static withCapacity(capacity: usize): Rows<JsonValue, Vec<JsonValue>> {
    "use inline";
    return new Rows<JsonValue, Vec<JsonValue>>(roomy<JsonValue>(capacity), roomy<i32>(capacity));
  }

  static withCapacityPropertyJSON(capacity: usize): Rows<Pinned<PropertyJSON>, Records<PropertyJSON>> {
    "use inline";
    return new Rows<Pinned<PropertyJSON>, Records<PropertyJSON>>(roomyRecords<PropertyJSON>(capacity), roomy<i32>(capacity));
  }

  len(this: Pinned<Rows<T, U>>): usize {
    return this.values.length;
  }

  push(this: Pinned<Rows<T, U>>, value: T, loc: Loc): void {
    "use inline";
    this.values.push(value);
    this.locs.push(loc);
  }

  pushPropertyJSON(this: Pinned<Rows<Pinned<PropertyJSON>, Records<PropertyJSON>>>, value: Pinned<PropertyJSON>, loc: Loc): void {
    "use inline";
    this.values.push(value.copy());
    this.locs.push(loc);
  }

  truncate(this: Pinned<Rows<T, U>>, len: usize): void {
    "use inline";
    this.values.truncate(len);
    this.locs.truncate(len);
  }

  reset(this: Pinned<Rows<JsonValue, Vec<JsonValue>>>, len: usize, value: JsonValue, loc: Loc): void {
    "use inline";
    this.values.length = 0;
    this.values.resize(len, value);
    this.locs.length = 0;
    this.locs.resize(len, loc);
  }

  set(this: Pinned<Rows<T, U>>, i: usize, value: T, loc: Loc): void {
    "use inline";
    this.values.room[i] = value;
    this.locs.room[i] = loc;
  }

  setPropertyJSON(this: Pinned<Rows<Pinned<PropertyJSON>, Records<PropertyJSON>>>, i: usize, value: Pinned<PropertyJSON>, loc: Loc): void {
    "use inline";
    this.values.room[i].become(value);
    this.locs.room[i] = loc;
  }

  columns<T extends V, U extends ListLike<T>, V>(this: Pinned<Rows<T, U>>, range: [usize, usize]): [Lasting<V[]>, Lasting<Loc[]>] {
    "use inline";
    return [subarray(this.values.room, range[0], range[1]), subarray(this.locs.room, range[0], range[1])];
  }
}

/**
 * The document's `E.JsonTape` plus the scratch stacks rows are staged on
 * until their object or array is complete (a node's rows are contiguous on
 * the tape, so they can only be appended once all of them are known).
 */
class Tape implements Value {
  constructor(
    public tape: Pinned<JsonTape>,
    readonly props: Inline<Pinned<Rows<Pinned<PropertyJSON>, Records<PropertyJSON>>>>,
    readonly items: Inline<Pinned<Rows<JsonValue, Vec<JsonValue>>>>,
    /**
     * `{}` and `[]` are immutable and carry no data, so one row of each
     * serves every empty object / array in the document.
     */
    public emptyObject: Gc<Ref<ObjectJSON>> | null,
    public emptyArray: Gc<Ref<ArrayJSON>> | null,
  ) {}

  moved(): Tape {
    return new Tape(this.tape, this.props.moved(), this.items.moved(), this.emptyObject, this.emptyArray);
  }

  static newIn(sourceLen: usize, encoding: StrEncoding): Tape {
    const alloc: TapeAlloc = { kind: TapeAllocKind.Arena };
    const tape = mimallocArenaAlloc<Pinned<JsonTape>>(JsonTape.emptyIn(alloc));
    tape.encoding = encoding;
    // A first guess so typical documents do not regrow the tape (each
    // growth step copies it); bounded so a huge text-heavy input does
    // not reserve memory it will never use.
    const rows = Math.min(Math.trunc(sourceLen / 32), 0x100000);
    tape.reserve(rows, Math.trunc(rows / 2));
    return new Tape(
      tape.rootPtr(),
      /* props */ Rows.withCapacityPropertyJSON(0 + Math.trunc(rows / 4) + 16),
      /* items */ Rows.withCapacity(0 + Math.trunc(rows / 8) + 16),
      /* emptyObject */ null,
      /* emptyArray */ null,
    );
  }

  static str<U>(units: U, bytes: (units: U) => Bytes): JsonValue {
    "use inline";
    return { kind: JsonValueKind.String, value: bytes(units) };
  }

  pushProp(this: Pinned<Tape>, key: Bytes, value: JsonValue, loc: Loc): void {
    this.props.pushPropertyJSON(new PropertyJSON(key, loc, value), loc);
  }

  pushItem(this: Pinned<Tape>, value: JsonValue, loc: Loc): void {
    this.items.push(value, loc);
  }

  /** Moves the properties staged since `mark` to the tape as one object. */
  objectFrom(this: Pinned<Tape>, mark: usize, loc: Loc): Gc<Ref<ObjectJSON>> {
    const empty = mark === this.props.len();
    if (empty) {
      const row = this.emptyObject;
      if (row !== null) return row;
    }
    const tape = this.tape;
    const [props, locs] = this.props.columns<Pinned<PropertyJSON>, Records<PropertyJSON>, PropertyJSON>([mark, this.props.len()]);
    const [first, count]: [u32, u32] = tape.appendProps(props, locs);
    this.props.truncate(mark);
    const object = ObjectJSON.new(this.tape, first, count, false, loc);
    const data = Expr.init(object, loc, ownIntoDataStore).data;
    if (data.kind !== DataKind.EObjectJSON) unreachable();
    const row = data.value;
    if (empty) this.emptyObject = row as Gc<Ref<ObjectJSON>> | null;
    return row;
  }

  /** Moves the items staged since `mark` to the tape as one array. */
  arrayFrom(this: Pinned<Tape>, mark: usize, loc: Loc): Gc<Ref<ArrayJSON>> {
    if (mark === this.items.len()) {
      const empty = this.emptyArray;
      if (empty !== null) return empty;
      const tape = this.tape;
      const all: Lasting<JsonValue[]> = [];
      const all2: Lasting<i32[]> = [];
      const [first, count]: [u32, u32] = tape.appendItems(all, all2);
      const array = ArrayJSON.new(tape, first, count, false, loc);
      const data = Expr.init(array, loc, ownIntoDataStore).data;
      if (data.kind !== DataKind.EArrayJSON) unreachable();
      const row = data.value;
      this.emptyArray = row;
      return row;
    }
    const [items, locs] = this.items.columns<JsonValue, Vec<JsonValue>, JsonValue>([mark, this.items.len()]);
    const tape = this.tape;
    const [first, count]: [u32, u32] = tape.appendItems(items, locs);
    const array = ArrayJSON.new(tape, first, count, false, loc);
    const data = Expr.init(array, loc, ownIntoDataStore).data;
    if (data.kind !== DataKind.EArrayJSON) unreachable();
    const row = data.value;
    this.items.truncate(mark);
    return row;
  }
}

/**
 * Builds `{ "@attr": .., child: .., "#text": .. }`; the mapping rules are
 * documented on `Bun.XML.parse` in bun.d.ts.
 */
class CompactSink<
  U extends number,
  OfU extends { bytes(units: V): Bytes; KEY_TEXT(): V; low(self: U): u8 },
  V extends SliceOf<U>,
> implements Value {
  constructor(
    readonly tape: Inline<Pinned<Tape>>,
    readonly stack: Inline<Pinned<Records<CompactFrame<U, V>>>>,
    /**
     * The text runs of every open element, oldest first, each with whether
     * it is whitespace only; a frame owns the tail from its `textMark`.
     * Concatenated when the element ends.
     */
    readonly textRuns: Inline<Pinned<Vec<[V, boolean]>>>,
    /**
     * Recently built `@name` keys, direct-mapped by a cheap hash of the
     * name: attribute names repeat, their keys need not be rebuilt.
     */
    readonly keyCache: Lasting<(Bytes | null)[]>,
    /** Scratch for `endElement`'s grouping of repeated child names. */
    readonly groupOf: Inline<Pinned<Vec<u32>>>,
    readonly groups: Inline<Pinned<Records<Group>>>,
    readonly gathered: Inline<Pinned<Rows<JsonValue, Vec<JsonValue>>>>,
    readonly groupIndex: Inline<Pinned<HashMap<Bytes, u32, AutoHashContext, typeof OfAutoHashContext25>>>,
    public root: [V, JsonValue, Loc] | null,
    readonly ofU: OfU,
  ) {}

  moved(): CompactSink<U, OfU, V> {
    return new CompactSink<U, OfU, V>(
      this.tape.moved(),
      this.stack.moved(),
      this.textRuns.moved(),
      this.keyCache.slice(),
      this.groupOf.moved(),
      this.groups.moved(),
      this.gathered.moved(),
      this.groupIndex.moved(),
      this.root,
      this.ofU,
    );
  }

  static new<U extends number, OfU extends { bytes(units: V): Bytes; KEY_TEXT(): V; low(self: U): u8 }, V extends SliceOf<U>>(
    tape: Pinned<Tape>,
    ofU: OfU,
  ): CompactSink<U, OfU, V> {
    const stack = pinned(roomyRecords<CompactFrame<U, V>>(64));
    const textRuns = pinned(roomy<[V, boolean]>(tape.items.values.capacity()));
    const keyCache: Lasting<(Bytes | null)[]> = filled(64, null);
    const gathered = pinned(Rows.withCapacity(0));
    return new CompactSink<U, OfU, V>(
      tape.moved(),
      stack.moved(),
      textRuns.moved(),
      keyCache,
      /* groupOf */ new Vec<u32>(),
      new Records<Group>(),
      gathered.moved(),
      /* groupIndex */ HashMap.default2(OfAutoHashContext25),
      /* root */ null,
      ofU,
    );
  }

  /**
   * The runs from `mark`, concatenated — all of them, or only those that
   * are not whitespace-only. A single surviving run is borrowed, not
   * copied.
   */
  concatText(this: Pinned<CompactSink<u16, typeof OfU162, Lasting<u16[]>>>, mark: usize, skipWsOnly: boolean): Lasting<u16[]> {
    const runs = subarray(this.textRuns.room, mark, this.textRuns.length);
    let left = runs;
    let found: [Lasting<u16[]>, boolean] | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      const ws = item[1];
      if (!!(skipWsOnly && ws)) continue;
      found = item;
      break;
    }
    if (found === null) return [];
    const first = found[0];
    let found2: [Lasting<u16[]>, boolean] | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      const ws = item[1];
      if (!!(skipWsOnly && ws)) continue;
      found2 = item;
      break;
    }
    if (found2 === null) return first;
    const second = found2[0];
    const x = first.length + second.length;
    let sum: usize = 0;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      const ws = item[1];
      if (!!(skipWsOnly && ws)) continue;
      const r = item[0];
      sum += r.length;
    }
    const len = x + sum;
    const buf = pinned(roomy<u16>(len));
    for (const [run2, ws] of runs) if (!(skipWsOnly && ws)) buf.add(run2);
    return babyVecIntoBumpSlice(buf);
  }

  /**
   * The runs from `mark`, concatenated — all of them, or only those that
   * are not whitespace-only. A single surviving run is borrowed, not
   * copied.
   */
  concatTextU8(this: Pinned<CompactSink<u8, typeof OfU8, Bytes>>, mark: usize, skipWsOnly: boolean): Bytes {
    const runs = subarray(this.textRuns.room, mark, this.textRuns.length);
    let left = runs;
    let found: [Bytes, boolean] | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      const ws = item[1];
      if (!!(skipWsOnly && ws)) continue;
      found = item;
      break;
    }
    if (found === null) return OF_TEXT_TABLE;
    const first = found[0];
    let bytes: [Bytes, boolean] | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      const ws = item[1];
      if (!!(skipWsOnly && ws)) continue;
      bytes = item;
      break;
    }
    if (bytes === null) return first;
    const second = bytes[0];
    const x = first.length + second.length;
    let sum: usize = 0;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      const ws = item[1];
      if (!!(skipWsOnly && ws)) continue;
      const r = item[0];
      sum += r.length;
    }
    const len = x + sum;
    const buf = pinned(new Buf(len));
    for (const [run, ws] of runs) if (!(skipWsOnly && ws)) buf.add(run);
    return vecIntoBumpSlice(buf);
  }

  /**
   * Folds the child properties staged from `mark` so each name keeps one
   * property, in order of first occurrence, a repeated name holding the
   * array of its values.
   */
  foldRepeats(this: Pinned<CompactSink<U, OfU, V>>, mark: usize): void {
    const children = subarray(this.tape.props.values.room, mark, this.tape.props.values.length);
    const n = children.length;
    if (n > 8) {
      let seen: u64 = 0n;
      let collided: boolean = false;
      for (const item of children) {
        const key = item.key;
        // Usually every name is distinct: settle that cheaply first. A
        // 64-slot filter on (length, first, last byte) says "all distinct"
        // with no comparisons; a collision falls to comparing pairwise.
        const h = int(u64(key.length) ^ u64(key[0] << 1) ^ u64(key[key.length - 1] << 3));
        const bit = wrapU64(1n << u64(h & 63));
        collided ||= (seen & bit) !== 0n;
        seen |= bit;
      }
      if (!collided) return;
    }
    if (n <= LINEAR_CHILD_LIMIT) {
      let repeated: boolean = false;
      outer: for (let i = 1; i < n; i++) {
        const name = children[i].key;
        for (let i2 = 0; i2 < i; i2++) {
          const prev = children[i2];
          if (nameEq(prev.key, name)) {
            repeated = true;
            break outer;
          }
        }
      }
      if (!repeated) return;
    }
    this.foldRepeatsSlow(mark);
  }

  foldRepeatsSlow(this: Pinned<CompactSink<U, OfU, V>>, mark: usize): void {
    "use cold";
    const children = subarray(this.tape.props.values.room, mark, this.tape.props.values.length);
    const n = children.length;
    // Group by name.
    this.groups.length = 0;
    this.groupOf.length = 0;
    if (n <= LINEAR_CHILD_LIMIT) {
      outer: for (let i = 0; i < children.length; i++) {
        const child = children[i];
        const name = child.key;
        const all = this.groups.all();
        for (let g = 0; g < all.length; g++) {
          const group = all[g];
          if (nameEq(children[group.first].key, name)) {
            group.count = (group.count + 1) >>> 0;
            this.groupOf.push(g >>> 0);
            continue outer;
          }
        }
        this.groupOf.push(this.groups.length);
        this.groups.push(new Group(i >>> 0, 1, 0));
      }
    } else {
      const index = this.groupIndex;
      index.clear();
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        const next = this.groups.length;
        const entry = index.entry(child.key, autoHashContextCtxEql_U8s);
        let x: Aim<u32>;
        if (entry.kind === MapEntryKind.Occupied) {
          const o = entry.value;
          const at = o.idx;
          const slot = o.map.slots.room[at];
          if (slot === null) unreachable();
          x = new ToPlace<u32>(
            () => slot[1],
            x2 => {
              o.map.slots.room[at] = [slot[0], x2];
            },
          );
        } else {
          const v = entry.value;
          const idx = v.map.getOrPutSlot_2(v.key, autoHashContextCtxEql_U8s)[0];
          v.map.slots.room[idx] = [v.key, next];
          const slot = v.map.slots.room[idx];
          if (slot === null) unreachable();
          x = new ToPlace<u32>(
            () => slot[1],
            x2 => {
              v.map.slots.room[idx] = [slot[0], x2];
            },
          );
        }
        const g = aimed<u32>(x);
        if (g === next) this.groups.push(new Group(i >>> 0, 0, 0));
        this.groups.room[g].count = (this.groups.room[g].count + 1) >>> 0;
        this.groupOf.push(g);
      }
    }
    if (this.groups.length === n) return;
    // Lay the values of repeated names out group by group and cut one
    // array per repeated group.
    let next: u32 = 0;
    for (const group of this.groups.all()) {
      group.cursor = next;
      if (group.count > 1) next = (next + group.count) >>> 0;
    }
    this.gathered.reset(next, { kind: JsonValueKind.Null }, LOC_EMPTY);
    const all = this.groupOf.all();
    for (let i = 0; i < all.length; i++) {
      const g = all[i];
      const group = this.groups.room[g];
      if (group.count > 1) {
        this.gathered.set(group.cursor, children[i].value, this.tape.props.locs.room[mark + i]);
        group.cursor = (group.cursor + 1) >>> 0;
      }
    }
    // Compact the run to one property per group (a group's first
    // property is never behind its final slot, so this is in place).
    const groups = this.groups.all();
    for (let slot = 0; slot < groups.length; slot++) {
      const g = groups[slot];
      const prop = pinned(this.tape.props.values.room[mark + g.first].copy());
      if (g.count > 1) {
        const from = (g.cursor - g.count) >>> 0;
        const to = g.cursor;
        const [values, locs] = this.gathered.columns<JsonValue, Vec<JsonValue>, JsonValue>([from, to]);
        const tape = this.tape.tape;
        const loc = prop.keyLoc;
        const [first, count]: [u32, u32] = tape.appendItems(values, locs);
        const array = ArrayJSON.new(tape, first, count, false, loc);
        const data = Expr.init(array, loc, ownIntoDataStore).data;
        if (data.kind !== DataKind.EArrayJSON) unreachable();
        const row = data.value;
        prop.value = { kind: JsonValueKind.Array, value: row } as JsonValue;
      }
      this.tape.props.setPropertyJSON(mark + slot, prop, prop.keyLoc);
    }
    this.tape.props.truncate(mark + this.groups.length);
  }

  /**
   * An element with no child elements: its text if it has no attributes
   * either, else `{ "@attr".., "#text" }` (`#text` only if there is any).
   */
  leafValue(this: Pinned<CompactSink<U, OfU, V>>, frame: Pinned<CompactFrame<U, V>>, text: V): JsonValue {
    if (frame.attributeCount === 0) return Tape.str(text, this.ofU.bytes);
    if (text.length !== 0) this.tape.pushProp(this.ofU.bytes(this.ofU.KEY_TEXT()), Tape.str(text, this.ofU.bytes), frame.loc);
    return { kind: JsonValueKind.Object, value: this.tape.objectFrom(frame.propsMark, frame.loc) };
  }

  /** Hands a finished element to its parent (or keeps it as the root). */
  deliver(this: Pinned<CompactSink<U, OfU, V>>, name: V, value: JsonValue, loc: Loc): void {
    "use inline";
    if (this.stack.length > 0) {
      this.tape.pushProp(this.ofU.bytes(name), value, loc);
      return;
    }
    this.root = [name, value, loc];
  }

  beginElement(this: Pinned<CompactSink<U, OfU, V>>, name: V, loc: Loc): void {
    "use inline";
    this.stack.push(
      new CompactFrame<U, V>(
        name,
        loc,
        /* attributeCount */ 0,
        this.tape.props.len() >>> 0,
        /* textMark */ this.textRuns.length,
        /* textProp */ 0xffffffff,
      ),
    );
  }

  attribute(this: Pinned<CompactSink<u16, typeof OfU162, Lasting<u16[]>>>, name: Lasting<u16[]>, value: Lasting<u16[]>): void {
    const last = this.stack.length - 1;
    if (this.stack.length === 0) unreachable();
    const frame = this.stack.room[last];
    frame.attributeCount = (frame.attributeCount + 1) >>> 0;
    const loc = frame.loc;
    const unit = 2;
    const slot = keyCacheSlot(UnitBytes(name));
    const key2 = this.keyCache[slot];
    let key: Bytes;
    if (key2 !== null && nameEq(cut(key2, unit), UnitBytes(name))) {
      key = key2;
    } else {
      // `@name`, in the tape's encoding.
      const joined = allocSliceFillDefault<typeof OfU162, u16>(name.length + 1, this.ofU);
      joined[0] = 64;
      copyOver(joined, 1, name);
      const key2 = UnitBytes(joined);
      this.keyCache[slot] = key2;
      key = key2;
    }
    this.tape.pushProp(key, Tape.str(value, UnitBytes), loc);
  }

  attribute_2(this: Pinned<CompactSink<u8, typeof OfU8, Bytes>>, name: Bytes, value: Bytes): void {
    const last = this.stack.length - 1;
    if (this.stack.length === 0) unreachable();
    const frame = this.stack.room[last];
    frame.attributeCount = (frame.attributeCount + 1) >>> 0;
    const loc = frame.loc;
    const unit = 1;
    const slot = keyCacheSlot(name);
    const key2 = this.keyCache[slot];
    let key: Bytes;
    if (key2 !== null && nameEq(cut(key2, unit), name)) {
      key = key2;
    } else {
      // `@name`, in the tape's encoding.
      const joined = allocSliceFillDefault_U8(name.length + 1);
      joined[0] = 64;
      joined.set(name, 1);
      this.keyCache[slot] = joined;
      key = joined;
    }
    this.tape.pushProp(key, Tape.str(value, u8Bytes), loc);
  }

  text(this: Pinned<CompactSink<U, OfU, V>>, text: V, loc: Loc): void {
    const wsOnly = isWsOnly(text, this.ofU.low);
    this.textRuns.push([text, wsOnly]);
    if (!wsOnly) {
      const last = this.stack.length - 1;
      if (this.stack.length === 0) unreachable();
      const frame = this.stack.room[last];
      if (frame.textProp === 0xffffffff) {
        // Reserve `#text`'s place among the children; filled in at the end.
        frame.textProp = this.tape.props.len() >>> 0;
        const loc = frame.loc;
        this.tape.pushProp(this.ofU.bytes(this.ofU.KEY_TEXT()), { kind: JsonValueKind.Null }, loc);
      }
    }
  }

  endLeaf(this: Pinned<CompactSink<U, OfU, V>>, text: V, loc: Loc): void {
    const frame = (this.stack.length > 0 ? pinned(this.stack.pop()) : null)!;
    const value = this.leafValue(frame, text);
    this.deliver(frame.name, value, frame.loc);
  }

  endElement(this: Pinned<CompactSink<u16, typeof OfU162, Lasting<u16[]>>>): void {
    const frame = (this.stack.length > 0 ? pinned(this.stack.pop()) : null)!;
    const textMark = frame.textMark;
    const childrenMark = frame.propsMark + frame.attributeCount;
    const hasText = frame.textProp !== 0xffffffff;
    // Past the attributes, `props` holds one entry per child element plus
    // the `#text` placeholder if there is one.
    const hasElements = this.tape.props.len() > childrenMark + bitOf(hasText);
    let value: JsonValue;
    if (!hasElements) {
      // Every run, exactly; the placeholder (if any) is re-made last.
      const text = this.concatText(textMark, false);
      this.tape.props.truncate(childrenMark);
      value = this.leafValue(frame, text);
    } else {
      // Whitespace-only runs between child elements are layout.
      if (hasText) {
        const text = this.concatText(textMark, true);
        const next = Tape.str<Lasting<u16[]>>(text, UnitBytes);
        this.tape.props.values.room[frame.textProp].value = next;
      }
      if (this.tape.props.len() > childrenMark + 1) this.foldRepeats(childrenMark);
      value = { kind: JsonValueKind.Object, value: this.tape.objectFrom(frame.propsMark, frame.loc) };
    }
    this.textRuns.truncate(textMark);
    this.deliver(frame.name, value, frame.loc);
  }

  endElement_2(this: Pinned<CompactSink<u8, typeof OfU8, Bytes>>): void {
    const frame = (this.stack.length > 0 ? pinned(this.stack.pop()) : null)!;
    const textMark = frame.textMark;
    const childrenMark = frame.propsMark + frame.attributeCount;
    const hasText = frame.textProp !== 0xffffffff;
    // Past the attributes, `props` holds one entry per child element plus
    // the `#text` placeholder if there is one.
    const hasElements = this.tape.props.len() > childrenMark + bitOf(hasText);
    let value: JsonValue;
    if (!hasElements) {
      // Every run, exactly; the placeholder (if any) is re-made last.
      const text = this.concatTextU8(textMark, false);
      this.tape.props.truncate(childrenMark);
      value = this.leafValue(frame, text);
    } else {
      // Whitespace-only runs between child elements are layout.
      if (hasText) {
        const text = this.concatTextU8(textMark, true);
        this.tape.props.values.room[frame.textProp].value = Tape.str<Bytes>(text, u8Bytes);
      }
      if (this.tape.props.len() > childrenMark + 1) this.foldRepeats(childrenMark);
      value = { kind: JsonValueKind.Object, value: this.tape.objectFrom(frame.propsMark, frame.loc) };
    }
    this.textRuns.truncate(textMark);
    this.deliver(frame.name, value, frame.loc);
  }

  finish(this: Pinned<CompactSink<U, OfU, V>>): Expr {
    const old = this.root;
    this.root = null;
    const [name, value, loc] = old!;
    const mark = this.tape.props.len();
    this.tape.pushProp(this.ofU.bytes(name), value, loc);
    const data: Data = { kind: DataKind.EObjectJSON, value: this.tape.objectFrom(mark, loc) };
    return new Expr(loc, data);
  }
}

/**
 * An open element. Its properties are staged on `Tape.props` from
 * `propsMark`: the `@`-attributes, then one per child element as each one
 * ends (repeats are folded when this element ends), with a `#text`
 * placeholder where the first text run that is not whitespace-only fell
 * among them.
 */
class CompactFrame<U, V> implements Value {
  constructor(
    public name: V,
    public loc: Loc,
    public attributeCount: u32,
    public propsMark: u32,
    public textMark: u32,
    /** Index on `Tape.props` of this element's `#text` placeholder, or `u32::MAX`. */
    public textProp: u32,
  ) {}

  moved(): CompactFrame<U, V> {
    return new CompactFrame<U, V>(this.name, this.loc, this.attributeCount, this.propsMark, this.textMark, this.textProp);
  }

  become(this: Pinned<CompactFrame<U, V>>, other: CompactFrame<U, V>): void {
    this.name = other.name;
    this.loc = other.loc;
    this.attributeCount = other.attributeCount;
    this.propsMark = other.propsMark;
    this.textMark = other.textMark;
    this.textProp = other.textProp;
  }
}

const KEY_CACHE_SIZE: usize = 64;

function keyCacheSlot(name: Bytes): usize {
  "use inline";
  const n = name.length;
  if (n === 0) return 0;
  return (
    int(u64(wrappingMulUsize(n, 31)) ^ u64(wrappingMulUsize(name[0], 7)) ^ u64(name[n - 1]) ^ u64(name[Math.trunc(n / 2)] << 2)) %
    KEY_CACHE_SIZE
  );
}

class Group implements Value {
  constructor(
    /** Index of the name's first property in the frame's child run. */
    public first: u32,
    public count: u32,
    /**
     * While gathering a repeated group: the next free slot of its run in
     * `CompactSink.gathered`.
     */
    public cursor: u32,
  ) {}

  moved(): Group {
    return new Group(this.first, this.count, this.cursor);
  }

  become(this: Pinned<Group>, other: Group): void {
    this.first = other.first;
    this.count = other.count;
    this.cursor = other.cursor;
  }
}

/**
 * Up to this many child properties, a repeat is found by comparing names
 * pairwise; beyond it, through a hash map.
 */
const LINEAR_CHILD_LIMIT: usize = 16;

function isWsOnly<U extends SliceOf<V>, V extends number>(text: U, low: (self: V) => u8): boolean {
  "use inline";
  return text.every(x => isWs(low(x)));
}

/**
 * Builds `{ name, attributes: {..}, children: [..] }` per element; text
 * children are strings, kept exactly (including whitespace-only runs).
 */
class NodeSink<
  U extends number,
  OfU extends {
    bytes(units: V): Bytes;
    KEY_COMMENT(): V;
    KEY_TARGET(): V;
    KEY_DATA(): V;
    KEY_NAME(): V;
    KEY_ATTRIBUTES(): V;
    KEY_CHILDREN(): V;
  },
  V extends SliceOf<U>,
> implements Value {
  constructor(
    readonly tape: Inline<Pinned<Tape>>,
    readonly stack: Inline<Pinned<Vec<NodeFrame<U, V>>>>,
    public root: Gc<Ref<ObjectJSON>> | null,
    readonly ofU: OfU,
  ) {}

  moved(): NodeSink<U, OfU, V> {
    return new NodeSink<U, OfU, V>(this.tape.moved(), this.stack.moved(), this.root, this.ofU);
  }

  static new<
    U extends number,
    OfU extends {
      bytes(units: V): Bytes;
      KEY_COMMENT(): V;
      KEY_TARGET(): V;
      KEY_DATA(): V;
      KEY_NAME(): V;
      KEY_ATTRIBUTES(): V;
      KEY_CHILDREN(): V;
    },
    V extends SliceOf<U>,
  >(tape: Pinned<Tape>, ofU: OfU): NodeSink<U, OfU, V> {
    "use inline";
    return new NodeSink<U, OfU, V>(tape.moved(), /* stack */ new Vec<NodeFrame<U, V>>(), /* root */ null, ofU);
  }

  beginElement(this: Pinned<NodeSink<U, OfU, V>>, name: V, loc: Loc): void {
    "use inline";
    this.stack.push(new NodeFrame<U, V>(name, loc, this.tape.props.len() >>> 0, /* childrenMark */ this.tape.items.len() >>> 0));
  }

  attribute(this: Pinned<NodeSink<u16, typeof OfU162, Lasting<u16[]>>>, name: Lasting<u16[]>, value: Lasting<u16[]>): void {
    if (this.stack.length === 0) unreachable();
    const loc = this.stack.room[this.stack.length - 1].loc;
    this.tape.pushProp(UnitBytes(name), Tape.str(value, UnitBytes), loc);
  }

  attribute_2(this: Pinned<NodeSink<u8, typeof OfU8, Bytes>>, name: Bytes, value: Bytes): void {
    "use inline";
    if (this.stack.length === 0) unreachable();
    const loc = this.stack.room[this.stack.length - 1].loc;
    this.tape.pushProp(name, Tape.str(value, u8Bytes), loc);
  }

  text(this: Pinned<NodeSink<u16, typeof OfU162, Lasting<u16[]>>>, text: Lasting<u16[]>, loc: Loc): void {
    this.tape.pushItem(Tape.str(text, UnitBytes), loc);
  }

  text_2(this: Pinned<NodeSink<u8, typeof OfU8, Bytes>>, text: Bytes, loc: Loc): void {
    this.tape.pushItem(Tape.str(text, u8Bytes), loc);
  }

  comment(this: Pinned<NodeSink<U, OfU, V>>, text: V, loc: Loc): void {
    const mark = this.tape.props.len();
    this.tape.pushProp(this.ofU.bytes(this.ofU.KEY_COMMENT()), Tape.str(text, this.ofU.bytes), loc);
    const node = this.tape.objectFrom(mark, loc);
    this.tape.pushItem({ kind: JsonValueKind.Object, value: node }, loc);
  }

  pi(this: Pinned<NodeSink<U, OfU, V>>, target: V, data: V, loc: Loc): void {
    const mark = this.tape.props.len();
    this.tape.pushProp(this.ofU.bytes(this.ofU.KEY_TARGET()), Tape.str(target, this.ofU.bytes), loc);
    this.tape.pushProp(this.ofU.bytes(this.ofU.KEY_DATA()), Tape.str(data, this.ofU.bytes), loc);
    const node = this.tape.objectFrom(mark, loc);
    this.tape.pushItem({ kind: JsonValueKind.Object, value: node }, loc);
  }

  endLeaf(this: Pinned<NodeSink<U, OfU, V>>, text: V, loc: Loc): void {
    "use inline";
    if (text.length !== 0) this.tape.pushItem(Tape.str(text, this.ofU.bytes), loc);
    this.endElement();
  }

  endElement(this: Pinned<NodeSink<U, OfU, V>>): void {
    const frame = (this.stack.length > 0 ? this.stack.pop() : null)!;
    const attributes = this.tape.objectFrom(frame.propsMark, frame.loc);
    const children = this.tape.arrayFrom(frame.childrenMark, frame.loc);
    const mark = this.tape.props.len();
    this.tape.pushProp(this.ofU.bytes(this.ofU.KEY_NAME()), Tape.str(frame.name, this.ofU.bytes), frame.loc);
    this.tape.pushProp(this.ofU.bytes(this.ofU.KEY_ATTRIBUTES()), { kind: JsonValueKind.Object, value: attributes }, frame.loc);
    this.tape.pushProp(this.ofU.bytes(this.ofU.KEY_CHILDREN()), { kind: JsonValueKind.Array, value: children }, frame.loc);
    const node = this.tape.objectFrom(mark, frame.loc);
    if (this.stack.length > 0) {
      this.tape.pushItem({ kind: JsonValueKind.Object, value: node }, frame.loc);
      return;
    }
    this.root = node;
  }

  finish(this: Pinned<NodeSink<U, OfU, V>>): Expr {
    const old = this.root;
    this.root = null;
    const root = old!;
    return new Expr(0, { kind: DataKind.EObjectJSON, value: root });
  }
}

class NodeFrame<U, V> implements Value {
  constructor(
    readonly name: V,
    readonly loc: Loc,
    /**
     * The attributes are staged on `Tape.props` from here until the
     * element ends (nothing else of this element goes on `props`).
     */
    readonly propsMark: u32,
    readonly childrenMark: u32,
  ) {}
}

/**
 * One declared attribute of an element type: its normalization class and
 * its (already normalized) default.
 */
class AttDef<U, V> implements Value {
  constructor(
    readonly name: V,
    readonly cdata: boolean,
    /** The default, already normalized. */
    readonly default_: V | null,
  ) {}
}

/**
 * The ATTLIST declarations for one element type, in declaration order (the
 * first declaration of an attribute is binding, §3.3), indexed by name.
 */
export class AttList<U extends number, V extends SliceOf<U>, W> implements Value {
  constructor(
    readonly defs: Inline<Pinned<Vec<AttDef<U, V>>>>,
    readonly byName: Inline<Pinned<HashMap<V, u32, AutoHashContext, W>>>,
  ) {}

  static default<U extends number, OfC, V extends SliceOf<U>>(ofC: OfC): AttList<U, V, OfC> {
    "use inline";
    return new AttList<U, V, OfC>(new Vec<AttDef<U, V>>(), HashMap.default2(ofC));
  }

  get(this: Pinned<AttList<u16, Lasting<u16[]>, W>>, name: Lasting<u16[]>): AttDef<u16, Lasting<u16[]>> | null {
    "use inline";
    const u16s = this.byName.getU16s(name);
    return u16s !== null ? this.defs.room[u16s] : null;
  }

  getU8(this: Pinned<AttList<u8, Bytes, W>>, name: Bytes): AttDef<u8, Bytes> | null {
    "use inline";
    const x = this.byName.get(name, autoHashContextCtxHash_U8s_2, autoHashContextCtxEql_U8s_2);
    return x !== null ? this.defs.room[x] : null;
  }

  declare(this: Pinned<AttList<u16, Lasting<u16[]>, typeof OfAutoHashContext16>>, def: AttDef<u16, Lasting<u16[]>>): void {
    "use inline";
    if (!this.byName.containsKeyU16s(def.name)) {
      this.byName.insertU16s(def.name, this.defs.length);
      this.defs.push(def);
    }
  }

  declareU8(this: Pinned<AttList<u8, Bytes, typeof OfAutoHashContext25>>, def: AttDef<u8, Bytes>): void {
    "use inline";
    if (!this.byName.containsKey(def.name, autoHashContextCtxHash_U8s_2)) {
      this.byName.insert_2(def.name, this.defs.length, autoHashContextCtxEql_U8s);
      this.defs.push(def);
    }
  }
}

/**
 * Up to this many attributes on one tag, duplicates are found by comparing
 * names pairwise (`Parser.attributeFirst`); beyond it, through
 * `Parser.attributeNames`.
 */
const LINEAR_ATTRIBUTE_LIMIT: usize = 8;

/**
 * Elements open at once. Parsing is iterative, so this is not about the
 * native stack; it bounds memory on hostile input and keeps the (recursive)
 * consumers of the result safe. `Bun.XML.parse` reports it as a `RangeError`.
 */
const MAX_DEPTH: usize = 0x186a0;

/**
 * Checks the grammar and the structural well-formedness constraints over
 * the scanner's tokens (and, in the document entity, its fast paths),
 * applies DTD information to attributes, and drives a `Sink`.
 * `repr(C)` with `sink` last: everything the sink-independent methods (the
 * DTD parser) touch sits at the same offset for every `S`, so those
 * instantiations are identical and the linker folds them.
 */
class Parser<
  U extends number,
  S_,
  V extends SliceOf<U>,
  W extends {
    low(self: U): u8;
    WIDE(): boolean;
    bytes(units: V): Bytes;
    fromBytes(given: Bytes): V;
    fromU16(self: u16): U;
    ascii(b: u8): U;
  },
  X,
  Y,
> implements Value {
  constructor(
    readonly scanner: Inline<Pinned<Scanner<U, W, V, Y>>>,
    /** For the content-model parser, which does recurse. */
    readonly stackCheck: StackCheck,
    /** The open elements: name and the input frame the start tag was in. */
    readonly open: Inline<Pinned<Vec<[V, u32]>>>,
    /**
     * The current start tag's attribute names: the first few in `first`,
     * and once there are more than `LINEAR_ATTRIBUTE_LIMIT`, all in `names`.
     */
    readonly attributeFirst: Inline<Lasting<V[]>, 8>,
    readonly attributeNames: Inline<Pinned<HashMap<V, true, AutoHashContext, X>>>,
    public attributeCount: usize,
    /** Inside the document type declaration, for diagnostics. */
    public inDtd: boolean,
    readonly sink: Inline<S_>,
  ) {}

  static new<S_ extends { moved(): S_ }>(
    source: Pinned<Source>,
    contents: Lasting<u16[]>,
    log: Log,
    options: Options,
    sink: S_,
  ): Parser<u16, S_, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16> {
    "use inline";
    // UTF-16 unit offsets are not byte offsets into `source`.
    return new Parser<u16, S_, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>(
      new Scanner<u16, typeof OfU162, Lasting<u16[]>, typeof OfAutoHashContext16>(
        /* src */ contents,
        /* pos */ 0,
        /* frameId */ 0,
        FrameKind.Document,
        /* frameEntity */ null,
        /* frameReportPos */ 0,
        /* suspended */ new Records<Frame<u16, Lasting<u16[]>>>(),
        /* nextFrameId */ 1,
        new Entities<u16, Lasting<u16[]>, typeof OfAutoHashContext16>(
          HashMap.default2(OfAutoHashContext16),
          HashMap.default2(OfAutoHashContext16),
        ),
        /* expandedBytes */ 0n,
        /* documentLen */ u64(contents.length),
        /* standalone */ false,
        /* hasExternalSubset */ false,
        /* sawPeReference */ false,
        /* sawUnreadPe */ false,
        /* transcoded */ u16WIDE(),
        /* sawUtf8Bom */ false,
        /* needsUtf16Declaration */ false,
        /* contentStart */ 0,
        options.encoding,
        /* idx */ null,
        /* cursor */ 0,
        options.encoding === InputEncoding.Latin1,
        /* keepMarkup */ !options.compact,
        new Token<u16, Lasting<u16[]>>({ kind: KindTag.Eof, value: null }, /* pos */ 0, /* frame */ 0, /* spaced */ false),
        /* tagDegraded */ false,
        source,
        log,
        /* ofU */ OfU162,
      ),
      init(),
      /* open */ new Vec<[Lasting<u16[]>, u32]>(),
      /* attributeFirst */ new Array<Lasting<u16[]>>(8).fill([]),
      /* attributeNames */ HashMap.default2(OfAutoHashContext16),
      /* attributeCount */ 0,
      /* inDtd */ false,
      sink.moved(),
    );
  }

  static newU8<S_ extends { moved(): S_ }>(
    source: Pinned<Source>,
    contents: Bytes,
    log: Log,
    options: Options,
    sink: S_,
  ): Parser<u8, S_, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24> {
    "use inline";
    // UTF-16 unit offsets are not byte offsets into `source`.
    return new Parser<u8, S_, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>(
      new Scanner<u8, typeof OfU8, Bytes, typeof OfAutoHashContext24>(
        /* src */ contents,
        /* pos */ 0,
        /* frameId */ 0,
        FrameKind.Document,
        /* frameEntity */ null,
        /* frameReportPos */ 0,
        /* suspended */ new Records<Frame<u8, Bytes>>(),
        /* nextFrameId */ 1,
        new Entities<u8, Bytes, typeof OfAutoHashContext24>(HashMap.default2(OfAutoHashContext24), HashMap.default2(OfAutoHashContext24)),
        /* expandedBytes */ 0n,
        /* documentLen */ u64(contents.length),
        /* standalone */ false,
        /* hasExternalSubset */ false,
        /* sawPeReference */ false,
        /* sawUnreadPe */ false,
        /* transcoded */ u8WIDE(),
        /* sawUtf8Bom */ false,
        /* needsUtf16Declaration */ false,
        /* contentStart */ 0,
        options.encoding,
        /* idx */ null,
        /* cursor */ 0,
        options.encoding === InputEncoding.Latin1,
        /* keepMarkup */ !options.compact,
        new Token<u8, Bytes>({ kind: KindTag.Eof, value: null }, /* pos */ 0, /* frame */ 0, /* spaced */ false),
        /* tagDegraded */ false,
        source,
        log,
        /* ofU */ OfU8,
      ),
      init(),
      /* open */ new Vec<[Bytes, u32]>(),
      /* attributeFirst */ new Array<Bytes>(8).fill(OF_TEXT_TABLE),
      /* attributeNames */ HashMap.default2(OfAutoHashContext25),
      /* attributeCount */ 0,
      /* inDtd */ false,
      sink.moved(),
    );
  }

  /**
   * Nesting too deep to recurse into. The message is for the module
   * loader's log; `Bun.XML.parse` throws a `RangeError` regardless.
   */
  stackOverflow(this: Pinned<Parser<U, S_, V, W, X, Y>>): PErr {
    "use inline";
    this.scanner.err(this.scanner.tok.pos, "Nesting is too deep");
    return PErr.StackOverflow;
  }

  advance(
    this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>>,
  ): true | ThrownXmlPErr {
    "use inline";
    return this.advanceLiteral({ kind: LiteralTag.None });
  }

  advanceU8(
    this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>>,
  ): true | ThrownXmlPErr {
    "use inline";
    return this.advanceLiteralU8({ kind: LiteralTag.None });
  }

  /** `advance`, saying how a quoted literal is to be read if one is next. */
  advanceLiteral(
    this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>>,
    literal: Literal,
  ): true | ThrownXmlPErr {
    "use inline";
    return this.scanner.next(literal);
  }

  /** `advance`, saying how a quoted literal is to be read if one is next. */
  advanceLiteralU8<S_>(
    this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>>,
    literal: Literal,
  ): true | ThrownXmlPErr {
    "use inline";
    return this.scanner.next_2(literal);
  }

  advanceContent<S_>(
    this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>>,
  ): true | ThrownXmlPErr {
    "use inline";
    return this.scanner.nextContent();
  }

  advanceContentU8<S_>(
    this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>>,
  ): true | ThrownXmlPErr {
    "use inline";
    return this.scanner.nextContentU8();
  }

  /** "Expected {expected} but found {the current token}". */
  unexpected(this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, X, Y>>, expected: string): PErr {
    // WFC: PEs in Internal Subset is the likeliest reason for a stray
    // reference inside a declaration, so say that instead.
    const holds = this.inDtd && this.scanner.tok.kind.kind === KindTag.PeReference;
    if (holds)
      return this.scanner.err(
        this.scanner.tok.pos,
        "Parameter entity references are not allowed inside markup declarations in the internal subset",
      );
    const x = this.scanner.tok.kind;
    if (x.kind === KindTag.PercentName) {
      const name = x.value;
      return this.scanner.errNamed(this.scanner.tok.pos, "Expected ';' to end the parameter entity reference", name, "", ownFmt);
    }
    const tok = this.scanner.tok;
    const pos = tok.pos;
    return this.scanner.errFmt(
      pos,
      `Expected ${expected} but found ${displayed(new KindDisplay<u16, Lasting<u16[]>>(tok.kind, this.scanner.latin1))}`,
    );
  }

  /** "Expected {expected} but found {the current token}". */
  unexpectedU8(this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, X, Y>>, expected: string): PErr {
    // WFC: PEs in Internal Subset is the likeliest reason for a stray
    // reference inside a declaration, so say that instead.
    const holds = this.inDtd && this.scanner.tok.kind.kind === KindTag.PeReference;
    if (holds)
      return this.scanner.err(
        this.scanner.tok.pos,
        "Parameter entity references are not allowed inside markup declarations in the internal subset",
      );
    const x = this.scanner.tok.kind;
    if (x.kind === KindTag.PercentName) {
      const name = x.value;
      return this.scanner.errNamed(this.scanner.tok.pos, "Expected ';' to end the parameter entity reference", name, "", ownFmt_2);
    }
    const tok = this.scanner.tok;
    const pos = tok.pos;
    return this.scanner.errFmt(
      pos,
      `Expected ${expected} but found ${formatted(f => new KindDisplay<u8, Bytes>(tok.kind, this.scanner.latin1).fmt_2(f))}`,
    );
  }

  /** Where the grammar has a required `S` before the current token. */
  requireSpaced(
    this: Pinned<Parser<U, S_, V, W, X, Y>>,
    fmt: (kindDisplay: KindDisplay<U, V>, f: Formatter) => true | null,
  ): true | ThrownXmlPErr {
    if (this.scanner.tok.spaced) return true;
    const tok = this.scanner.tok;
    const pos = tok.pos;
    return new ThrownXmlPErr(
      this.scanner.errFmt(
        pos,
        `Whitespace is required before ${formatted(f => fmt(new KindDisplay<U, V>(tok.kind, this.scanner.latin1), f))}`,
      ),
    );
  }

  expectName(this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, X, Y>>, expected: string): Lasting<u16[]> | ThrownXmlPErr {
    "use inline";
    const kind = this.scanner.tok.kind;
    if (kind.kind === KindTag.Name) {
      const name = kind.value;
      return name;
    }
    return new ThrownXmlPErr(this.unexpected(expected));
  }

  expectNameU8(this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, X, Y>>, expected: string): Bytes | ThrownXmlPErr {
    "use inline";
    const kind = this.scanner.tok.kind;
    if (kind.kind === KindTag.Name) return kind.value;
    return new ThrownXmlPErr(this.unexpectedU8(expected));
  }

  /** The `>` ending a declaration or tag; returns the frame it came from. */
  expectGt(this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, X, Y>>, expected: string): u32 | ThrownXmlPErr {
    "use inline";
    if (this.scanner.tok.kind.kind === KindTag.Gt) return this.scanner.tok.frame;
    return new ThrownXmlPErr(this.unexpected(expected));
  }

  /** The `>` ending a declaration or tag; returns the frame it came from. */
  expectGtU8(this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, X, Y>>, expected: string): u32 | ThrownXmlPErr {
    "use inline";
    if (this.scanner.tok.kind.kind === KindTag.Gt) return this.scanner.tok.frame;
    return new ThrownXmlPErr(this.unexpectedU8(expected));
  }

  /** `document ::= prolog element Misc*` (§2.1 [1]). */
  parseDocument(
    this: Pinned<
      Parser<
        u16,
        Pinned<CompactSink<u16, typeof OfU162, Lasting<u16[]>>>,
        Lasting<u16[]>,
        typeof OfU162,
        typeof OfAutoHashContext16,
        typeof OfAutoHashContext16
      >
    >,
  ): Expr | ThrownXmlPErr {
    // An XML declaration has to be read before the encoding it declares
    // can be applied and the input validated (its tokens are checked
    // against ASCII names and values, so nothing mis-decoded survives).
    const validationDeferred = this.scanner.initDocument();
    if (validationDeferred instanceof ThrownXmlPErr) return validationDeferred;
    if (!validationDeferred) {
      const checkUtf16Declaration = this.scanner.checkUtf16Declaration();
      if (checkUtf16Declaration instanceof ThrownXmlPErr) return checkUtf16Declaration;
      const validateUtf8 = this.scanner.validateUtf8();
      if (validateUtf8 instanceof ThrownXmlPErr) return validateUtf8;
      this.scanner.buildIndex();
    }
    const advance = this.advance();
    if (advance instanceof ThrownXmlPErr) return advance;
    const hasXmlDecl = this.scanner.tok.kind.kind === KindTag.XmlDecl;
    if (hasXmlDecl) {
      const xmlDecl = this.parseXmlDecl();
      if (xmlDecl instanceof ThrownXmlPErr) return xmlDecl;
    }
    if (validationDeferred) {
      const checkUtf16Declaration = this.scanner.checkUtf16Declaration();
      if (checkUtf16Declaration instanceof ThrownXmlPErr) return checkUtf16Declaration;
      const validateUtf8 = this.scanner.validateUtf8();
      if (validateUtf8 instanceof ThrownXmlPErr) return validateUtf8;
      this.scanner.buildIndex();
    }
    if (hasXmlDecl) {
      const advance = this.advance();
      if (advance instanceof ThrownXmlPErr) return advance;
    }
    // prolog: Misc* (doctypedecl Misc*)?
    let seenDoctype: boolean = false;
    const attlists = pinned(
      HashMap.default2<
        Lasting<u16[]>,
        Pinned<AttList<u16, Lasting<u16[]>, typeof OfAutoHashContext16>>,
        AutoHashContext,
        typeof OfAutoHashContext16
      >(OfAutoHashContext16),
    );
    outer: for (;;) {
      const x = this.scanner.tok.kind;
      matched: {
        switch (x.kind) {
          case KindTag.Comment:
          case KindTag.Pi:
            break matched;
          case KindTag.Decl:
            if (x.value === DeclKind.Doctype && !seenDoctype) {
              seenDoctype = true;
              const doctype = this.parseDoctype(attlists);
              if (doctype instanceof ThrownXmlPErr) return doctype;
              break matched;
            }
            if (x.value === DeclKind.Doctype)
              return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "Only one document type declaration is allowed"));
            break;
          case KindTag.StartTag:
            break outer;
          case KindTag.Eof:
            return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "XML document must have a root element"));
          case KindTag.PeReference:
          case KindTag.Percent:
          case KindTag.PercentName:
            break;
          default:
            return new ThrownXmlPErr(this.unexpected("the root element"));
        }
        return new ThrownXmlPErr(
          this.scanner.err(
            this.scanner.tok.pos,
            "Markup declarations and parameter-entity references are only allowed in the document type declaration",
          ),
        );
      }
      const advance = this.advance();
      if (advance instanceof ThrownXmlPErr) return advance;
    }
    const tree = this.parseTree(attlists);
    if (tree instanceof ThrownXmlPErr) return tree;
    // Misc*
    outer: for (;;) {
      const advance = this.advance();
      if (advance instanceof ThrownXmlPErr) return advance;
      switch ((this.scanner.tok.kind as Kind<u16, Lasting<u16[]>>).kind) {
        case KindTag.Comment:
        case KindTag.Pi:
          break;
        case KindTag.Eof:
          break outer;
        case KindTag.StartTag:
          return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "Only one root element is allowed"));
        default: {
          const tok = this.scanner.tok;
          const pos = tok.pos;
          return new ThrownXmlPErr(
            this.scanner.errFmt(
              pos,
              `Unexpected ${displayed(new KindDisplay<u16, Lasting<u16[]>>(tok.kind, this.scanner.latin1))} after the root element`,
            ),
          );
        }
      }
    }
    return this.sink.finish();
  }

  /** `document ::= prolog element Misc*` (§2.1 [1]). */
  parseDocumentU16(
    this: Pinned<
      Parser<
        u16,
        Pinned<NodeSink<u16, typeof OfU162, Lasting<u16[]>>>,
        Lasting<u16[]>,
        typeof OfU162,
        typeof OfAutoHashContext16,
        typeof OfAutoHashContext16
      >
    >,
  ): Expr | ThrownXmlPErr {
    // An XML declaration has to be read before the encoding it declares
    // can be applied and the input validated (its tokens are checked
    // against ASCII names and values, so nothing mis-decoded survives).
    const validationDeferred = this.scanner.initDocument();
    if (validationDeferred instanceof ThrownXmlPErr) return validationDeferred;
    if (!validationDeferred) {
      const checkUtf16Declaration = this.scanner.checkUtf16Declaration();
      if (checkUtf16Declaration instanceof ThrownXmlPErr) return checkUtf16Declaration;
      const validateUtf8 = this.scanner.validateUtf8();
      if (validateUtf8 instanceof ThrownXmlPErr) return validateUtf8;
      this.scanner.buildIndex();
    }
    const advance = this.advance();
    if (advance instanceof ThrownXmlPErr) return advance;
    const hasXmlDecl = this.scanner.tok.kind.kind === KindTag.XmlDecl;
    if (hasXmlDecl) {
      const xmlDecl = this.parseXmlDecl();
      if (xmlDecl instanceof ThrownXmlPErr) return xmlDecl;
    }
    if (validationDeferred) {
      const checkUtf16Declaration = this.scanner.checkUtf16Declaration();
      if (checkUtf16Declaration instanceof ThrownXmlPErr) return checkUtf16Declaration;
      const validateUtf8 = this.scanner.validateUtf8();
      if (validateUtf8 instanceof ThrownXmlPErr) return validateUtf8;
      this.scanner.buildIndex();
    }
    if (hasXmlDecl) {
      const advance = this.advance();
      if (advance instanceof ThrownXmlPErr) return advance;
    }
    // prolog: Misc* (doctypedecl Misc*)?
    let seenDoctype: boolean = false;
    const attlists = pinned(
      HashMap.default2<
        Lasting<u16[]>,
        Pinned<AttList<u16, Lasting<u16[]>, typeof OfAutoHashContext16>>,
        AutoHashContext,
        typeof OfAutoHashContext16
      >(OfAutoHashContext16),
    );
    outer: for (;;) {
      const x = this.scanner.tok.kind;
      matched: {
        switch (x.kind) {
          case KindTag.Comment:
          case KindTag.Pi:
            break matched;
          case KindTag.Decl:
            if (x.value === DeclKind.Doctype && !seenDoctype) {
              seenDoctype = true;
              const doctype = this.parseDoctype(attlists);
              if (doctype instanceof ThrownXmlPErr) return doctype;
              break matched;
            }
            if (x.value === DeclKind.Doctype)
              return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "Only one document type declaration is allowed"));
            break;
          case KindTag.StartTag:
            break outer;
          case KindTag.Eof:
            return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "XML document must have a root element"));
          case KindTag.PeReference:
          case KindTag.Percent:
          case KindTag.PercentName:
            break;
          default:
            return new ThrownXmlPErr(this.unexpected("the root element"));
        }
        return new ThrownXmlPErr(
          this.scanner.err(
            this.scanner.tok.pos,
            "Markup declarations and parameter-entity references are only allowed in the document type declaration",
          ),
        );
      }
      const advance = this.advance();
      if (advance instanceof ThrownXmlPErr) return advance;
    }
    const treeU16 = this.parseTreeU16(attlists);
    if (treeU16 instanceof ThrownXmlPErr) return treeU16;
    // Misc*
    outer: for (;;) {
      const advance = this.advance();
      if (advance instanceof ThrownXmlPErr) return advance;
      switch ((this.scanner.tok.kind as Kind<u16, Lasting<u16[]>>).kind) {
        case KindTag.Comment:
        case KindTag.Pi:
          break;
        case KindTag.Eof:
          break outer;
        case KindTag.StartTag:
          return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "Only one root element is allowed"));
        default: {
          const tok = this.scanner.tok;
          const pos = tok.pos;
          return new ThrownXmlPErr(
            this.scanner.errFmt(
              pos,
              `Unexpected ${displayed(new KindDisplay<u16, Lasting<u16[]>>(tok.kind, this.scanner.latin1))} after the root element`,
            ),
          );
        }
      }
    }
    return this.sink.finish();
  }

  /** `document ::= prolog element Misc*` (§2.1 [1]). */
  parseDocumentU8(
    this: Pinned<
      Parser<u8, Pinned<CompactSink<u8, typeof OfU8, Bytes>>, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>
    >,
  ): Expr | ThrownXmlPErr {
    // An XML declaration has to be read before the encoding it declares
    // can be applied and the input validated (its tokens are checked
    // against ASCII names and values, so nothing mis-decoded survives).
    const validationDeferred = this.scanner.initDocumentU8();
    if (validationDeferred instanceof ThrownXmlPErr) return validationDeferred;
    if (!validationDeferred) {
      const checkUtf16Declaration = this.scanner.checkUtf16Declaration();
      if (checkUtf16Declaration instanceof ThrownXmlPErr) return checkUtf16Declaration;
      const validateUtf8 = this.scanner.validateUtf8();
      if (validateUtf8 instanceof ThrownXmlPErr) return validateUtf8;
      this.scanner.buildIndex();
    }
    const advanceU8 = this.advanceU8();
    if (advanceU8 instanceof ThrownXmlPErr) return advanceU8;
    const hasXmlDecl = this.scanner.tok.kind.kind === KindTag.XmlDecl;
    if (hasXmlDecl) {
      const xmlDeclU8 = this.parseXmlDeclU8();
      if (xmlDeclU8 instanceof ThrownXmlPErr) return xmlDeclU8;
    }
    if (validationDeferred) {
      const checkUtf16Declaration = this.scanner.checkUtf16Declaration();
      if (checkUtf16Declaration instanceof ThrownXmlPErr) return checkUtf16Declaration;
      const validateUtf8 = this.scanner.validateUtf8();
      if (validateUtf8 instanceof ThrownXmlPErr) return validateUtf8;
      this.scanner.buildIndex();
    }
    if (hasXmlDecl) {
      const advanceU8 = this.advanceU8();
      if (advanceU8 instanceof ThrownXmlPErr) return advanceU8;
    }
    // prolog: Misc* (doctypedecl Misc*)?
    let seenDoctype: boolean = false;
    const attlists = pinned(
      HashMap.default2<Bytes, Pinned<AttList<u8, Bytes, typeof OfAutoHashContext25>>, AutoHashContext, typeof OfAutoHashContext24>(
        OfAutoHashContext24,
      ),
    );
    outer: for (;;) {
      const x = this.scanner.tok.kind;
      matched: {
        switch (x.kind) {
          case KindTag.Comment:
          case KindTag.Pi:
            break matched;
          case KindTag.Decl:
            if (x.value === DeclKind.Doctype && !seenDoctype) {
              seenDoctype = true;
              const doctypeU8 = this.parseDoctypeU8(attlists);
              if (doctypeU8 instanceof ThrownXmlPErr) return doctypeU8;
              break matched;
            }
            if (x.value === DeclKind.Doctype)
              return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "Only one document type declaration is allowed"));
            break;
          case KindTag.StartTag:
            break outer;
          case KindTag.Eof:
            return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "XML document must have a root element"));
          case KindTag.PeReference:
          case KindTag.Percent:
          case KindTag.PercentName:
            break;
          default:
            return new ThrownXmlPErr(this.unexpectedU8("the root element"));
        }
        return new ThrownXmlPErr(
          this.scanner.err(
            this.scanner.tok.pos,
            "Markup declarations and parameter-entity references are only allowed in the document type declaration",
          ),
        );
      }
      const advanceU8 = this.advanceU8();
      if (advanceU8 instanceof ThrownXmlPErr) return advanceU8;
    }
    const treeU8 = this.parseTreeU8(attlists);
    if (treeU8 instanceof ThrownXmlPErr) return treeU8;
    // Misc*
    outer: for (;;) {
      const advanceU8 = this.advanceU8();
      if (advanceU8 instanceof ThrownXmlPErr) return advanceU8;
      switch ((this.scanner.tok.kind as Kind<u8, Bytes>).kind) {
        case KindTag.Comment:
        case KindTag.Pi:
          break;
        case KindTag.Eof:
          break outer;
        case KindTag.StartTag:
          return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "Only one root element is allowed"));
        default: {
          const tok = this.scanner.tok;
          const pos = tok.pos;
          return new ThrownXmlPErr(
            this.scanner.errFmt(
              pos,
              `Unexpected ${formatted(f => new KindDisplay<u8, Bytes>(tok.kind, this.scanner.latin1).fmt_2(f))} after the root element`,
            ),
          );
        }
      }
    }
    return this.sink.finish();
  }

  /** `document ::= prolog element Misc*` (§2.1 [1]). */
  parseDocumentBytes(
    this: Pinned<
      Parser<u8, Pinned<NodeSink<u8, typeof OfU8, Bytes>>, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>
    >,
  ): Expr | ThrownXmlPErr {
    // An XML declaration has to be read before the encoding it declares
    // can be applied and the input validated (its tokens are checked
    // against ASCII names and values, so nothing mis-decoded survives).
    const validationDeferred = this.scanner.initDocumentU8();
    if (validationDeferred instanceof ThrownXmlPErr) return validationDeferred;
    if (!validationDeferred) {
      const checkUtf16Declaration = this.scanner.checkUtf16Declaration();
      if (checkUtf16Declaration instanceof ThrownXmlPErr) return checkUtf16Declaration;
      const validateUtf8 = this.scanner.validateUtf8();
      if (validateUtf8 instanceof ThrownXmlPErr) return validateUtf8;
      this.scanner.buildIndex();
    }
    const advanceU8 = this.advanceU8();
    if (advanceU8 instanceof ThrownXmlPErr) return advanceU8;
    const hasXmlDecl = this.scanner.tok.kind.kind === KindTag.XmlDecl;
    if (hasXmlDecl) {
      const xmlDeclU8 = this.parseXmlDeclU8();
      if (xmlDeclU8 instanceof ThrownXmlPErr) return xmlDeclU8;
    }
    if (validationDeferred) {
      const checkUtf16Declaration = this.scanner.checkUtf16Declaration();
      if (checkUtf16Declaration instanceof ThrownXmlPErr) return checkUtf16Declaration;
      const validateUtf8 = this.scanner.validateUtf8();
      if (validateUtf8 instanceof ThrownXmlPErr) return validateUtf8;
      this.scanner.buildIndex();
    }
    if (hasXmlDecl) {
      const advanceU8 = this.advanceU8();
      if (advanceU8 instanceof ThrownXmlPErr) return advanceU8;
    }
    // prolog: Misc* (doctypedecl Misc*)?
    let seenDoctype: boolean = false;
    const attlists = pinned(
      HashMap.default2<Bytes, Pinned<AttList<u8, Bytes, typeof OfAutoHashContext25>>, AutoHashContext, typeof OfAutoHashContext24>(
        OfAutoHashContext24,
      ),
    );
    outer: for (;;) {
      const x = this.scanner.tok.kind;
      matched: {
        switch (x.kind) {
          case KindTag.Comment:
          case KindTag.Pi:
            break matched;
          case KindTag.Decl:
            if (x.value === DeclKind.Doctype && !seenDoctype) {
              seenDoctype = true;
              const doctypeU8 = this.parseDoctypeU8(attlists);
              if (doctypeU8 instanceof ThrownXmlPErr) return doctypeU8;
              break matched;
            }
            if (x.value === DeclKind.Doctype)
              return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "Only one document type declaration is allowed"));
            break;
          case KindTag.StartTag:
            break outer;
          case KindTag.Eof:
            return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "XML document must have a root element"));
          case KindTag.PeReference:
          case KindTag.Percent:
          case KindTag.PercentName:
            break;
          default:
            return new ThrownXmlPErr(this.unexpectedU8("the root element"));
        }
        return new ThrownXmlPErr(
          this.scanner.err(
            this.scanner.tok.pos,
            "Markup declarations and parameter-entity references are only allowed in the document type declaration",
          ),
        );
      }
      const advanceU8 = this.advanceU8();
      if (advanceU8 instanceof ThrownXmlPErr) return advanceU8;
    }
    const treeBytes = this.parseTreeBytes(attlists);
    if (treeBytes instanceof ThrownXmlPErr) return treeBytes;
    // Misc*
    outer: for (;;) {
      const advanceU8 = this.advanceU8();
      if (advanceU8 instanceof ThrownXmlPErr) return advanceU8;
      switch ((this.scanner.tok.kind as Kind<u8, Bytes>).kind) {
        case KindTag.Comment:
        case KindTag.Pi:
          break;
        case KindTag.Eof:
          break outer;
        case KindTag.StartTag:
          return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "Only one root element is allowed"));
        default: {
          const tok = this.scanner.tok;
          const pos = tok.pos;
          return new ThrownXmlPErr(
            this.scanner.errFmt(
              pos,
              `Unexpected ${formatted(f => new KindDisplay<u8, Bytes>(tok.kind, this.scanner.latin1).fmt_2(f))} after the root element`,
            ),
          );
        }
      }
    }
    return this.sink.finish();
  }

  /**
   * `XMLDecl ::= '<?xml' VersionInfo EncodingDecl? SDDecl? S? '?>'`
   * (§2.8 [23]); the current token is `<?xml`. Ends on the `>` of `?>`.
   */
  parseXmlDecl<Z>(
    this: Pinned<Parser<u16, Pinned<Z>, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>>,
  ): true | ThrownXmlPErr {
    const result = this.advance();
    if (result instanceof ThrownXmlPErr) return result;
    // VersionInfo. VersionNum ::= '1.' [0-9]+; a 1.x document other
    // than 1.0 is processed as 1.0 (§2.8, erratum E10).
    const pseudoAttribute = this.parsePseudoAttribute(letters("version"));
    if (pseudoAttribute instanceof ThrownXmlPErr) return pseudoAttribute;
    if (pseudoAttribute === null) {
      const kind = this.scanner.tok.kind;
      let error: PErr;
      done2: {
        if (kind.kind === KindTag.Name) {
          const n = kind.value;
          if (eqAscii(n, letters("encoding"), low) || eqAscii<u16, Lasting<u16[]>>(n, letters("standalone"), low)) {
            error = this.scanner.err(this.scanner.tok.pos, 'The XML declaration must start with version="1.0"');
            break done2;
          }
        }
        if (kind.kind === KindTag.Question) error = this.scanner.err(this.scanner.tok.pos, "The XML declaration must specify the version");
        else error = this.unexpected('version="1.0" in the XML declaration');
      }
      return new ThrownXmlPErr(error);
    }
    const [version, pos] = pseudoAttribute;
    if (!(version.length >= 3 && startsWithAscii(version, letters("1.")) && allFrom(2, version.length, i => isAsciiDigit(low(version[i])))))
      return new ThrownXmlPErr(this.scanner.errNamed(pos, "Unsupported XML version", version, " (this is an XML 1.0 parser)", ownFmt));
    // EncodingDecl. EncName ::= [A-Za-z] ([A-Za-z0-9._] | '-')*
    const encoding = this.parsePseudoAttribute(letters("encoding"));
    if (encoding instanceof ThrownXmlPErr) return encoding;
    if (encoding !== null) {
      const [name, pos] = encoding;
      const valid =
        name.length > 0 &&
        isAsciiLetter(low(name[0])) &&
        name.every(x => {
          const c = low(x);
          return isAsciiAlphanumeric(c) || c === 46 || c === 95 || c === 45;
        });
      if (!valid) return new ThrownXmlPErr(this.scanner.errNamed(pos, "Invalid encoding name", name, " in the XML declaration", ownFmt));
    }
    // SDDecl.
    const pseudoAttribute2 = this.parsePseudoAttribute(letters("standalone"));
    if (pseudoAttribute2 instanceof ThrownXmlPErr) return pseudoAttribute2;
    if (pseudoAttribute2 !== null) {
      const [value, pos] = pseudoAttribute2;
      if (eqAscii(value, letters("yes"), low)) {
        this.scanner.standalone = true;
      } else if (!eqAscii(value, letters("no"), low)) {
        return new ThrownXmlPErr(
          this.scanner.errNamed(pos, "Invalid value", value, " for standalone in the XML declaration (expected yes or no)", ownFmt),
        );
      }
    }
    // S? '?>'
    const x = this.scanner.tok.kind;
    switch (x.kind) {
      case KindTag.Question: {
        const advance = this.advance();
        if (advance instanceof ThrownXmlPErr) return advance;
        if (this.scanner.tok.kind.kind !== KindTag.Gt || this.scanner.tok.spaced)
          return new ThrownXmlPErr(this.unexpected("'?>' to end the XML declaration"));
        break;
      }
      case KindTag.Name: {
        const name = x.value;
        if (eqAscii(name, letters("version"), low) || eqAscii(name, letters("encoding"), low) || eqAscii(name, letters("standalone"), low))
          return new ThrownXmlPErr(
            this.scanner.errNamed(
              this.scanner.tok.pos,
              "Misplaced",
              name,
              " in the XML declaration (the order is version, encoding, standalone)",
              ownFmt,
            ),
          );
        const name2 = x.value;
        return new ThrownXmlPErr(
          this.scanner.errNamed(
            this.scanner.tok.pos,
            "Unexpected",
            name2,
            " in the XML declaration (expected version, encoding or standalone)",
            ownFmt,
          ),
        );
      }
      case KindTag.Eof:
        return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "Unterminated XML declaration: expected '?>'"));
      default:
        return new ThrownXmlPErr(this.unexpected("'?>' to end the XML declaration"));
    }
    if (encoding !== null) {
      const [name, pos] = encoding;
      const applyDeclaredEncoding = this.scanner.applyDeclaredEncoding(name, pos);
      if (applyDeclaredEncoding instanceof ThrownXmlPErr) return applyDeclaredEncoding;
    }
    return true;
  }

  /**
   * `XMLDecl ::= '<?xml' VersionInfo EncodingDecl? SDDecl? S? '?>'`
   * (§2.8 [23]); the current token is `<?xml`. Ends on the `>` of `?>`.
   */
  parseXmlDeclU8<Z>(
    this: Pinned<Parser<u8, Pinned<Z>, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>>,
  ): true | ThrownXmlPErr {
    const result = this.advanceU8();
    if (result instanceof ThrownXmlPErr) return result;
    // VersionInfo. VersionNum ::= '1.' [0-9]+; a 1.x document other
    // than 1.0 is processed as 1.0 (§2.8, erratum E10).
    const pseudoAttributeU8 = this.parsePseudoAttributeU8(letters("version"));
    if (pseudoAttributeU8 instanceof ThrownXmlPErr) return pseudoAttributeU8;
    if (pseudoAttributeU8 === null) {
      const kind = this.scanner.tok.kind;
      let error: PErr;
      if (
        kind.kind === KindTag.Name &&
        (eqAscii(kind.value, letters("encoding"), u8Low) || eqAscii<u8, Bytes>(kind.value, letters("standalone"), u8Low))
      ) {
        error = this.scanner.err(this.scanner.tok.pos, 'The XML declaration must start with version="1.0"');
      } else if (kind.kind === KindTag.Question) {
        error = this.scanner.err(this.scanner.tok.pos, "The XML declaration must specify the version");
      } else {
        error = this.unexpectedU8('version="1.0" in the XML declaration');
      }
      return new ThrownXmlPErr(error);
    }
    const [version, pos] = pseudoAttributeU8;
    if (!(
      version.length >= 3 &&
      startsWithAscii_U8(version, letters("1.")) &&
      allFrom(2, version.length, i => isAsciiDigit(u8Low(version[i])))
    ))
      return new ThrownXmlPErr(this.scanner.errNamed(pos, "Unsupported XML version", version, " (this is an XML 1.0 parser)", ownFmt_2));
    // EncodingDecl. EncName ::= [A-Za-z] ([A-Za-z0-9._] | '-')*
    const encoding = this.parsePseudoAttributeU8(letters("encoding"));
    if (encoding instanceof ThrownXmlPErr) return encoding;
    if (encoding !== null) {
      const [name, pos] = encoding;
      const valid =
        name.length > 0 &&
        isAsciiLetter(u8Low(name[0])) &&
        name.every(x => {
          const c = u8Low(x);
          return isAsciiAlphanumeric(c) || c === 46 || c === 95 || c === 45;
        });
      if (!valid) return new ThrownXmlPErr(this.scanner.errNamed(pos, "Invalid encoding name", name, " in the XML declaration", ownFmt_2));
    }
    // SDDecl.
    const pseudoAttributeU82 = this.parsePseudoAttributeU8(letters("standalone"));
    if (pseudoAttributeU82 instanceof ThrownXmlPErr) return pseudoAttributeU82;
    if (pseudoAttributeU82 !== null) {
      const [value, pos] = pseudoAttributeU82;
      if (eqAscii(value, letters("yes"), u8Low)) {
        this.scanner.standalone = true;
      } else if (!eqAscii(value, letters("no"), u8Low)) {
        return new ThrownXmlPErr(
          this.scanner.errNamed(pos, "Invalid value", value, " for standalone in the XML declaration (expected yes or no)", ownFmt_2),
        );
      }
    }
    // S? '?>'
    const x = this.scanner.tok.kind;
    switch (x.kind) {
      case KindTag.Question: {
        const advanceU8 = this.advanceU8();
        if (advanceU8 instanceof ThrownXmlPErr) return advanceU8;
        if (this.scanner.tok.kind.kind !== KindTag.Gt || this.scanner.tok.spaced)
          return new ThrownXmlPErr(this.unexpectedU8("'?>' to end the XML declaration"));
        break;
      }
      case KindTag.Name: {
        const name = x.value;
        if (
          eqAscii(name, letters("version"), u8Low) ||
          eqAscii(name, letters("encoding"), u8Low) ||
          eqAscii(name, letters("standalone"), u8Low)
        )
          return new ThrownXmlPErr(
            this.scanner.errNamed(
              this.scanner.tok.pos,
              "Misplaced",
              name,
              " in the XML declaration (the order is version, encoding, standalone)",
              ownFmt_2,
            ),
          );
        const name2 = x.value;
        return new ThrownXmlPErr(
          this.scanner.errNamed(
            this.scanner.tok.pos,
            "Unexpected",
            name2,
            " in the XML declaration (expected version, encoding or standalone)",
            ownFmt_2,
          ),
        );
      }
      case KindTag.Eof:
        return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "Unterminated XML declaration: expected '?>'"));
      default:
        return new ThrownXmlPErr(this.unexpectedU8("'?>' to end the XML declaration"));
    }
    if (encoding !== null) {
      const [name, pos] = encoding;
      const applyDeclaredEncodingU8 = this.scanner.applyDeclaredEncodingU8(name, pos);
      if (applyDeclaredEncodingU8 instanceof ThrownXmlPErr) return applyDeclaredEncodingU8;
    }
    return true;
  }

  /**
   * `S name Eq "value"` in the XML declaration if the current token is
   * `name`: returns the value and the name's position and advances past
   * it; otherwise consumes nothing.
   */
  parsePseudoAttribute(
    this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>>,
    name: Bytes,
  ): [Lasting<u16[]>, usize] | null | ThrownXmlPErr {
    const kind = this.scanner.tok.kind;
    if (!(kind.kind === KindTag.Name && eqAscii(kind.value, name, low))) return null;
    const result = this.requireSpaced(ownFmt);
    if (result instanceof ThrownXmlPErr) return result;
    const pos = this.scanner.tok.pos;
    const advance = this.advance();
    if (advance instanceof ThrownXmlPErr) return advance;
    if (this.scanner.tok.kind.kind !== KindTag.Eq) return new ThrownXmlPErr(this.unexpected("'=' after the name in the XML declaration"));
    const advanceLiteral = this.advanceLiteral({ kind: LiteralTag.Plain });
    if (advanceLiteral instanceof ThrownXmlPErr) return advanceLiteral;
    const x = this.scanner.tok.kind as Kind<u16, Lasting<u16[]>>;
    if (x.kind !== KindTag.Literal) return new ThrownXmlPErr(this.unexpected("a quoted value in the XML declaration"));
    const value = x.value;
    const advance2 = this.advance();
    if (advance2 instanceof ThrownXmlPErr) return advance2;
    return [value, pos];
  }

  /**
   * `S name Eq "value"` in the XML declaration if the current token is
   * `name`: returns the value and the name's position and advances past
   * it; otherwise consumes nothing.
   */
  parsePseudoAttributeU8<S_>(
    this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>>,
    name: Bytes,
  ): [Bytes, usize] | null | ThrownXmlPErr {
    const kind = this.scanner.tok.kind;
    if (!(kind.kind === KindTag.Name && eqAscii(kind.value, name, u8Low))) return null;
    const result = this.requireSpaced(ownFmt_2);
    if (result instanceof ThrownXmlPErr) return result;
    const pos = this.scanner.tok.pos;
    const advanceU8 = this.advanceU8();
    if (advanceU8 instanceof ThrownXmlPErr) return advanceU8;
    if (this.scanner.tok.kind.kind !== KindTag.Eq) return new ThrownXmlPErr(this.unexpectedU8("'=' after the name in the XML declaration"));
    const advanceLiteralU8 = this.advanceLiteralU8({ kind: LiteralTag.Plain });
    if (advanceLiteralU8 instanceof ThrownXmlPErr) return advanceLiteralU8;
    const x = this.scanner.tok.kind as Kind<u8, Bytes>;
    if (x.kind !== KindTag.Literal) return new ThrownXmlPErr(this.unexpectedU8("a quoted value in the XML declaration"));
    const value = x.value;
    const advanceU82 = this.advanceU8();
    if (advanceU82 instanceof ThrownXmlPErr) return advanceU82;
    return [value, pos];
  }

  /**
   * `doctypedecl` (§2.8 [28]); the current token is `<!DOCTYPE`. Ends on
   * its `>`.
   */
  parseDoctype(
    this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>>,
    attlists: Pinned<
      HashMap<Lasting<u16[]>, Pinned<AttList<u16, Lasting<u16[]>, typeof OfAutoHashContext16>>, AutoHashContext, typeof OfAutoHashContext16>
    >,
  ): true | ThrownXmlPErr {
    this.inDtd = true;
    const result = this.advance();
    if (result instanceof ThrownXmlPErr) return result;
    const expectName = this.expectName("the document type name");
    if (expectName instanceof ThrownXmlPErr) return expectName;
    const requireSpaced = this.requireSpaced(ownFmt);
    if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
    const advance = this.advance();
    if (advance instanceof ThrownXmlPErr) return advance;
    const kind = this.scanner.tok.kind;
    if (
      kind.kind === KindTag.Name &&
      (eqAscii(kind.value, letters("SYSTEM"), low) || eqAscii<u16, Lasting<u16[]>>(kind.value, letters("PUBLIC"), low))
    ) {
      const requireSpaced = this.requireSpaced(ownFmt);
      if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
      const externalId = this.parseExternalId(false);
      if (externalId instanceof ThrownXmlPErr) return externalId;
      this.scanner.hasExternalSubset = true;
    }
    const x = this.scanner.tok.kind;
    if (x.kind !== KindTag.Gt) {
      if (x.kind === KindTag.BracketOpen) {
        const internalSubset = this.parseInternalSubset(attlists);
        if (internalSubset instanceof ThrownXmlPErr) return internalSubset;
        const advance = this.advance();
        if (advance instanceof ThrownXmlPErr) return advance;
        const expectGt = this.expectGt("'>' to close the document type declaration");
        if (expectGt instanceof ThrownXmlPErr) return expectGt;
      } else {
        return new ThrownXmlPErr(this.unexpected("SYSTEM, PUBLIC, '[' or '>' in the document type declaration"));
      }
    }
    this.inDtd = false;
    return true;
  }

  /**
   * `doctypedecl` (§2.8 [28]); the current token is `<!DOCTYPE`. Ends on
   * its `>`.
   */
  parseDoctypeU8(
    this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>>,
    attlists: Pinned<HashMap<Bytes, Pinned<AttList<u8, Bytes, typeof OfAutoHashContext25>>, AutoHashContext, typeof OfAutoHashContext24>>,
  ): true | ThrownXmlPErr {
    this.inDtd = true;
    const result = this.advanceU8();
    if (result instanceof ThrownXmlPErr) return result;
    const expectNameU8 = this.expectNameU8("the document type name");
    if (expectNameU8 instanceof ThrownXmlPErr) return expectNameU8;
    const requireSpaced = this.requireSpaced(ownFmt_2);
    if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
    const advanceU8 = this.advanceU8();
    if (advanceU8 instanceof ThrownXmlPErr) return advanceU8;
    const kind = this.scanner.tok.kind;
    if (
      kind.kind === KindTag.Name &&
      (eqAscii(kind.value, letters("SYSTEM"), u8Low) || eqAscii<u8, Bytes>(kind.value, letters("PUBLIC"), u8Low))
    ) {
      const requireSpaced = this.requireSpaced(ownFmt_2);
      if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
      const externalIdU8 = this.parseExternalIdU8(false);
      if (externalIdU8 instanceof ThrownXmlPErr) return externalIdU8;
      this.scanner.hasExternalSubset = true;
    }
    const x = this.scanner.tok.kind;
    if (x.kind !== KindTag.Gt) {
      if (x.kind === KindTag.BracketOpen) {
        const internalSubsetU8 = this.parseInternalSubsetU8(attlists);
        if (internalSubsetU8 instanceof ThrownXmlPErr) return internalSubsetU8;
        const advanceU8 = this.advanceU8();
        if (advanceU8 instanceof ThrownXmlPErr) return advanceU8;
        const expectGtU8 = this.expectGtU8("'>' to close the document type declaration");
        if (expectGtU8 instanceof ThrownXmlPErr) return expectGtU8;
      } else {
        return new ThrownXmlPErr(this.unexpectedU8("SYSTEM, PUBLIC, '[' or '>' in the document type declaration"));
      }
    }
    this.inDtd = false;
    return true;
  }

  /**
   * `ExternalID` (§4.2.2 [75]) — or, for a NOTATION (`notation`, [83]),
   * also a `PublicID` without system identifier; the current token is
   * `SYSTEM` or `PUBLIC`. The identifiers are checked and dropped (nothing
   * external is read). Ends on the token after the last literal.
   */
  parseExternalId(
    this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>>,
    notation: boolean,
  ): true | ThrownXmlPErr {
    const kind = this.scanner.tok.kind;
    if (kind.kind === KindTag.Name && eqAscii(kind.value, letters("SYSTEM"), low)) {
      const result = this.advanceLiteral({ kind: LiteralTag.System });
      if (result instanceof ThrownXmlPErr) return result;
      if (this.scanner.tok.kind.kind !== KindTag.Literal)
        return new ThrownXmlPErr(this.unexpected("a quoted system identifier after SYSTEM"));
      const requireSpaced = this.requireSpaced(ownFmt);
      if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
      return this.advance();
    }
    const result = this.advanceLiteral({ kind: LiteralTag.Pubid });
    if (result instanceof ThrownXmlPErr) return result;
    if (this.scanner.tok.kind.kind !== KindTag.Literal)
      return new ThrownXmlPErr(this.unexpected("a quoted public identifier after PUBLIC"));
    const requireSpaced = this.requireSpaced(ownFmt);
    if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
    const advanceLiteral = this.advanceLiteral({ kind: LiteralTag.System });
    if (advanceLiteral instanceof ThrownXmlPErr) return advanceLiteral;
    if ((this.scanner.tok.kind as Kind<u16, Lasting<u16[]>>).kind === KindTag.Literal) {
      const requireSpaced = this.requireSpaced(ownFmt);
      if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
      return this.advance();
    }
    if (notation) return true;
    return new ThrownXmlPErr(this.unexpected("a quoted system identifier after the public identifier"));
  }

  /**
   * `ExternalID` (§4.2.2 [75]) — or, for a NOTATION (`notation`, [83]),
   * also a `PublicID` without system identifier; the current token is
   * `SYSTEM` or `PUBLIC`. The identifiers are checked and dropped (nothing
   * external is read). Ends on the token after the last literal.
   */
  parseExternalIdU8(
    this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>>,
    notation: boolean,
  ): true | ThrownXmlPErr {
    const kind = this.scanner.tok.kind;
    if (kind.kind === KindTag.Name && eqAscii(kind.value, letters("SYSTEM"), u8Low)) {
      const result = this.advanceLiteralU8({ kind: LiteralTag.System });
      if (result instanceof ThrownXmlPErr) return result;
      if (this.scanner.tok.kind.kind !== KindTag.Literal)
        return new ThrownXmlPErr(this.unexpectedU8("a quoted system identifier after SYSTEM"));
      const requireSpaced = this.requireSpaced(ownFmt_2);
      if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
      return this.advanceU8();
    }
    const result = this.advanceLiteralU8({ kind: LiteralTag.Pubid });
    if (result instanceof ThrownXmlPErr) return result;
    if (this.scanner.tok.kind.kind !== KindTag.Literal)
      return new ThrownXmlPErr(this.unexpectedU8("a quoted public identifier after PUBLIC"));
    const requireSpaced = this.requireSpaced(ownFmt_2);
    if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
    const advanceLiteralU8 = this.advanceLiteralU8({ kind: LiteralTag.System });
    if (advanceLiteralU8 instanceof ThrownXmlPErr) return advanceLiteralU8;
    if ((this.scanner.tok.kind as Kind<u8, Bytes>).kind === KindTag.Literal) {
      const requireSpaced = this.requireSpaced(ownFmt_2);
      if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
      return this.advanceU8();
    }
    if (notation) return true;
    return new ThrownXmlPErr(this.unexpectedU8("a quoted system identifier after the public identifier"));
  }

  /**
   * Whether ENTITY and ATTLIST declarations are still processed: not
   * after a reference to a parameter entity that was not read, unless
   * standalone="yes" (§5.1).
   */
  processingDeclarations(this: Pinned<Parser<U, S_, V, W, X, Y>>): boolean {
    return this.scanner.standalone || !this.scanner.sawUnreadPe;
  }

  /**
   * `intSubset ::= (markupdecl | DeclSep)*` (§2.8 [28b]); the current
   * token is ``. Ends on the matching ``.
   */
  parseInternalSubset(
    this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>>,
    attlists: Pinned<
      HashMap<Lasting<u16[]>, Pinned<AttList<u16, Lasting<u16[]>, typeof OfAutoHashContext16>>, AutoHashContext, typeof OfAutoHashContext16>
    >,
  ): true | ThrownXmlPErr {
    for (;;) {
      const result = this.advance();
      if (result instanceof ThrownXmlPErr) return result;
      const { pos, frame } = this.scanner.tok;
      // Only the document's own `]` closes the subset (a frame
      // holding included declarations has a nonzero id).
      const kind = this.scanner.tok.kind;
      let endFrame: u32;
      matched: {
        switch (kind.kind) {
          case KindTag.BracketClose:
            if (frame === 0) return true;
            return new ThrownXmlPErr(this.scanner.err(pos, "']' inside a parameter entity cannot close the internal subset"));
          case KindTag.Comment:
          case KindTag.Pi:
            continue;
          case KindTag.PeReference: {
            const name = kind.value;
            const includeParameterEntity = this.scanner.includeParameterEntity(name, pos);
            if (includeParameterEntity instanceof ThrownXmlPErr) return includeParameterEntity;
            continue;
          }
          case KindTag.Decl:
            switch (kind.value) {
              case DeclKind.Element: {
                const elementDecl = this.parseElementDecl();
                if (elementDecl instanceof ThrownXmlPErr) return elementDecl;
                endFrame = elementDecl;
                break matched;
              }
              case DeclKind.Attlist: {
                const attlistDecl = this.parseAttlistDecl(attlists);
                if (attlistDecl instanceof ThrownXmlPErr) return attlistDecl;
                endFrame = attlistDecl;
                break matched;
              }
              case DeclKind.Entity: {
                const entityDecl = this.parseEntityDecl();
                if (entityDecl instanceof ThrownXmlPErr) return entityDecl;
                endFrame = entityDecl;
                break matched;
              }
              case DeclKind.Notation: {
                const notationDecl = this.parseNotationDecl();
                if (notationDecl instanceof ThrownXmlPErr) return notationDecl;
                endFrame = notationDecl;
                break matched;
              }
              case DeclKind.Doctype:
                return new ThrownXmlPErr(this.scanner.err(pos, "'<!DOCTYPE' cannot appear inside the internal subset"));
            }
            break;
          case KindTag.Eof:
            return new ThrownXmlPErr(this.scanner.err(pos, "Unterminated internal subset: expected ']'"));
        }
        return new ThrownXmlPErr(this.unexpected("a markup declaration or ']' in the internal subset"));
      }
      // WFC: PE Between Declarations (and, for what is read, proper
      // declaration/PE nesting): a declaration ends in the entity it
      // began in.
      if (endFrame !== frame) return new ThrownXmlPErr(this.scanner.err(pos, "A markup declaration must begin and end in the same entity"));
    }
  }

  /**
   * `intSubset ::= (markupdecl | DeclSep)*` (§2.8 [28b]); the current
   * token is ``. Ends on the matching ``.
   */
  parseInternalSubsetU8(
    this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>>,
    attlists: Pinned<HashMap<Bytes, Pinned<AttList<u8, Bytes, typeof OfAutoHashContext25>>, AutoHashContext, typeof OfAutoHashContext24>>,
  ): true | ThrownXmlPErr {
    for (;;) {
      const result = this.advanceU8();
      if (result instanceof ThrownXmlPErr) return result;
      const { pos, frame } = this.scanner.tok;
      // Only the document's own `]` closes the subset (a frame
      // holding included declarations has a nonzero id).
      const kind = this.scanner.tok.kind;
      let endFrame: u32;
      matched: {
        switch (kind.kind) {
          case KindTag.BracketClose:
            if (frame === 0) return true;
            return new ThrownXmlPErr(this.scanner.err(pos, "']' inside a parameter entity cannot close the internal subset"));
          case KindTag.Comment:
          case KindTag.Pi:
            continue;
          case KindTag.PeReference: {
            const name = kind.value;
            const includeParameterEntityU8 = this.scanner.includeParameterEntityU8(name, pos);
            if (includeParameterEntityU8 instanceof ThrownXmlPErr) return includeParameterEntityU8;
            continue;
          }
          case KindTag.Decl:
            switch (kind.value) {
              case DeclKind.Element: {
                const elementDeclU8 = this.parseElementDeclU8();
                if (elementDeclU8 instanceof ThrownXmlPErr) return elementDeclU8;
                endFrame = elementDeclU8;
                break matched;
              }
              case DeclKind.Attlist: {
                const attlistDeclU8 = this.parseAttlistDeclU8(attlists);
                if (attlistDeclU8 instanceof ThrownXmlPErr) return attlistDeclU8;
                endFrame = attlistDeclU8;
                break matched;
              }
              case DeclKind.Entity: {
                const entityDeclU8 = this.parseEntityDeclU8();
                if (entityDeclU8 instanceof ThrownXmlPErr) return entityDeclU8;
                endFrame = entityDeclU8;
                break matched;
              }
              case DeclKind.Notation: {
                const notationDeclU8 = this.parseNotationDeclU8();
                if (notationDeclU8 instanceof ThrownXmlPErr) return notationDeclU8;
                endFrame = notationDeclU8;
                break matched;
              }
              case DeclKind.Doctype:
                return new ThrownXmlPErr(this.scanner.err(pos, "'<!DOCTYPE' cannot appear inside the internal subset"));
            }
            break;
          case KindTag.Eof:
            return new ThrownXmlPErr(this.scanner.err(pos, "Unterminated internal subset: expected ']'"));
        }
        return new ThrownXmlPErr(this.unexpectedU8("a markup declaration or ']' in the internal subset"));
      }
      // WFC: PE Between Declarations (and, for what is read, proper
      // declaration/PE nesting): a declaration ends in the entity it
      // began in.
      if (endFrame !== frame) return new ThrownXmlPErr(this.scanner.err(pos, "A markup declaration must begin and end in the same entity"));
    }
  }

  /**
   * `elementdecl` (§3.2 [45]); the current token is `<!ELEMENT`. The
   * content model is checked and dropped. Returns the frame of its `>`.
   */
  parseElementDecl(
    this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>>,
  ): u32 | ThrownXmlPErr {
    const result = this.advance();
    if (result instanceof ThrownXmlPErr) return result;
    const expectName = this.expectName("an element name after '<!ELEMENT'");
    if (expectName instanceof ThrownXmlPErr) return expectName;
    const requireSpaced = this.requireSpaced(ownFmt);
    if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
    const advance = this.advance();
    if (advance instanceof ThrownXmlPErr) return advance;
    const kind = this.scanner.tok.kind;
    done: {
      if (kind.kind === KindTag.Name) {
        const n = kind.value;
        if (eqAscii(n, letters("EMPTY"), low) || eqAscii<u16, Lasting<u16[]>>(n, letters("ANY"), low)) {
          const requireSpaced = this.requireSpaced(ownFmt);
          if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
          const advance = this.advance();
          if (advance instanceof ThrownXmlPErr) return advance;
          break done;
        }
      }
      if (kind.kind === KindTag.ParenOpen) {
        const requireSpaced = this.requireSpaced(ownFmt);
        if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
        const advance = this.advance();
        if (advance instanceof ThrownXmlPErr) return advance;
        const x = this.scanner.tok.kind;
        if (x.kind === KindTag.Hash && eqAscii(x.value, letters("PCDATA"), low)) {
          const mixed = this.parseMixed();
          if (mixed instanceof ThrownXmlPErr) return mixed;
        } else {
          const group = this.parseGroup();
          if (group instanceof ThrownXmlPErr) return group;
        }
      } else {
        return new ThrownXmlPErr(this.unexpected("EMPTY, ANY or '(' in the element declaration"));
      }
    }
    const expectGt = this.expectGt("'>' to end the element declaration");
    if (expectGt instanceof ThrownXmlPErr) return expectGt;
    return expectGt;
  }

  /**
   * `elementdecl` (§3.2 [45]); the current token is `<!ELEMENT`. The
   * content model is checked and dropped. Returns the frame of its `>`.
   */
  parseElementDeclU8(
    this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>>,
  ): u32 | ThrownXmlPErr {
    const result = this.advanceU8();
    if (result instanceof ThrownXmlPErr) return result;
    const expectNameU8 = this.expectNameU8("an element name after '<!ELEMENT'");
    if (expectNameU8 instanceof ThrownXmlPErr) return expectNameU8;
    const requireSpaced = this.requireSpaced(ownFmt_2);
    if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
    const advanceU8 = this.advanceU8();
    if (advanceU8 instanceof ThrownXmlPErr) return advanceU8;
    const kind = this.scanner.tok.kind;
    if (
      kind.kind === KindTag.Name &&
      (eqAscii(kind.value, letters("EMPTY"), u8Low) || eqAscii<u8, Bytes>(kind.value, letters("ANY"), u8Low))
    ) {
      const requireSpaced = this.requireSpaced(ownFmt_2);
      if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
      const advanceU8 = this.advanceU8();
      if (advanceU8 instanceof ThrownXmlPErr) return advanceU8;
    } else if (kind.kind === KindTag.ParenOpen) {
      const requireSpaced = this.requireSpaced(ownFmt_2);
      if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
      const advanceU8 = this.advanceU8();
      if (advanceU8 instanceof ThrownXmlPErr) return advanceU8;
      const x = this.scanner.tok.kind;
      if (x.kind === KindTag.Hash && eqAscii(x.value, letters("PCDATA"), u8Low)) {
        const mixedU8 = this.parseMixedU8();
        if (mixedU8 instanceof ThrownXmlPErr) return mixedU8;
      } else {
        const groupU8 = this.parseGroupU8();
        if (groupU8 instanceof ThrownXmlPErr) return groupU8;
      }
    } else {
      return new ThrownXmlPErr(this.unexpectedU8("EMPTY, ANY or '(' in the element declaration"));
    }
    const expectGtU8 = this.expectGtU8("'>' to end the element declaration");
    if (expectGtU8 instanceof ThrownXmlPErr) return expectGtU8;
    return expectGtU8;
  }

  /**
   * `Mixed` (§3.2.2 [51]) after `(`; the current token is `#PCDATA`.
   * Ends on the token after the group (and its `*`).
   */
  parseMixed(
    this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>>,
  ): true | ThrownXmlPErr {
    let names: usize = 0;
    outer: for (;;) {
      const result = this.advance();
      if (result instanceof ThrownXmlPErr) return result;
      const kind = this.scanner.tok.kind;
      switch (kind.kind) {
        case KindTag.ParenClose:
          break outer;
        case KindTag.Bar: {
          const advance = this.advance();
          if (advance instanceof ThrownXmlPErr) return advance;
          const x = this.scanner.tok.kind;
          if (x.kind === KindTag.Name) {
            names++;
          } else {
            if (x.kind === KindTag.Hash || x.kind === KindTag.ParenOpen)
              return new ThrownXmlPErr(
                this.scanner.err(this.scanner.tok.pos, "Only element names may follow #PCDATA in a mixed content model"),
              );
            return new ThrownXmlPErr(this.unexpected("an element name after '|'"));
          }
          continue;
        }
        case KindTag.Comma:
          return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "A mixed content model is separated by '|', not ','"));
        case KindTag.Question:
        case KindTag.Star:
        case KindTag.Plus:
          if (!this.scanner.tok.spaced && names > 0)
            return new ThrownXmlPErr(
              this.scanner.err(this.scanner.tok.pos, "Names in a mixed content model cannot have occurrence indicators"),
            );
          break;
      }
      return new ThrownXmlPErr(this.unexpected("'|' or ')' in the mixed content model"));
    }
    const result = this.advance();
    if (result instanceof ThrownXmlPErr) return result;
    const x = this.scanner.tok.kind;
    if (x.kind === KindTag.Star && !this.scanner.tok.spaced) return this.advance();
    if ((x.kind === KindTag.Question || x.kind === KindTag.Plus) && !this.scanner.tok.spaced)
      return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "A mixed content model may only be followed by '*'"));
    if (names > 0)
      return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "A mixed content model with element names must end with ')*'"));
    return true;
  }

  /**
   * `Mixed` (§3.2.2 [51]) after `(`; the current token is `#PCDATA`.
   * Ends on the token after the group (and its `*`).
   */
  parseMixedU8(
    this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>>,
  ): true | ThrownXmlPErr {
    let names: usize = 0;
    outer: for (;;) {
      const result = this.advanceU8();
      if (result instanceof ThrownXmlPErr) return result;
      const kind = this.scanner.tok.kind;
      switch (kind.kind) {
        case KindTag.ParenClose:
          break outer;
        case KindTag.Bar: {
          const advanceU8 = this.advanceU8();
          if (advanceU8 instanceof ThrownXmlPErr) return advanceU8;
          const x = this.scanner.tok.kind;
          if (x.kind === KindTag.Name) {
            names++;
          } else {
            if (x.kind === KindTag.Hash || x.kind === KindTag.ParenOpen)
              return new ThrownXmlPErr(
                this.scanner.err(this.scanner.tok.pos, "Only element names may follow #PCDATA in a mixed content model"),
              );
            return new ThrownXmlPErr(this.unexpectedU8("an element name after '|'"));
          }
          continue;
        }
        case KindTag.Comma:
          return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "A mixed content model is separated by '|', not ','"));
        case KindTag.Question:
        case KindTag.Star:
        case KindTag.Plus:
          if (!this.scanner.tok.spaced && names > 0)
            return new ThrownXmlPErr(
              this.scanner.err(this.scanner.tok.pos, "Names in a mixed content model cannot have occurrence indicators"),
            );
          break;
      }
      return new ThrownXmlPErr(this.unexpectedU8("'|' or ')' in the mixed content model"));
    }
    const result = this.advanceU8();
    if (result instanceof ThrownXmlPErr) return result;
    const x = this.scanner.tok.kind;
    if (x.kind === KindTag.Star && !this.scanner.tok.spaced) return this.advanceU8();
    if ((x.kind === KindTag.Question || x.kind === KindTag.Plus) && !this.scanner.tok.spaced)
      return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "A mixed content model may only be followed by '*'"));
    if (names > 0)
      return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "A mixed content model with element names must end with ')*'"));
    return true;
  }

  /**
   * The rest of a `choice` or `seq` (§3.2.1 [49] [50]) after `(`; the
   * current token starts its first particle. Ends on the token after
   * the group's `)` and occurrence indicator.
   */
  parseGroup(
    this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>>,
  ): true | ThrownXmlPErr {
    const result = this.parseParticle();
    if (result instanceof ThrownXmlPErr) return result;
    let separator: Kind<u16, Lasting<u16[]>> | null = null;
    for (;;) {
      const kind = this.scanner.tok.kind;
      if (kind.kind === KindTag.ParenClose) {
        const advance = this.advance();
        if (advance instanceof ThrownXmlPErr) return advance;
        return this.parseOccurrence();
      }
      if (kind.kind === KindTag.Bar || kind.kind === KindTag.Comma) {
        if (separator === null) separator = this.scanner.tok.kind as Kind<u16, Lasting<u16[]>> | null;
        if (!equalsKind(separator!, this.scanner.tok.kind))
          return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "A content model group cannot mix ',' and '|'"));
        const advance = this.advance();
        if (advance instanceof ThrownXmlPErr) return advance;
        const particle = this.parseParticle();
        if (particle instanceof ThrownXmlPErr) return particle;
      } else {
        return new ThrownXmlPErr(this.unexpected("')', '|' or ',' in the content model"));
      }
    }
  }

  /**
   * The rest of a `choice` or `seq` (§3.2.1 [49] [50]) after `(`; the
   * current token starts its first particle. Ends on the token after
   * the group's `)` and occurrence indicator.
   */
  parseGroupU8(
    this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>>,
  ): true | ThrownXmlPErr {
    const result = this.parseParticleU8();
    if (result instanceof ThrownXmlPErr) return result;
    let separator: Kind<u8, Bytes> | null = null;
    for (;;) {
      const kind = this.scanner.tok.kind;
      if (kind.kind === KindTag.ParenClose) {
        const advanceU8 = this.advanceU8();
        if (advanceU8 instanceof ThrownXmlPErr) return advanceU8;
        return this.parseOccurrenceU8();
      }
      if (kind.kind === KindTag.Bar || kind.kind === KindTag.Comma) {
        if (separator === null) separator = this.scanner.tok.kind as Kind<u8, Bytes> | null;
        if (!equalsKindU8(separator!, this.scanner.tok.kind))
          return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "A content model group cannot mix ',' and '|'"));
        const advanceU8 = this.advanceU8();
        if (advanceU8 instanceof ThrownXmlPErr) return advanceU8;
        const particleU8 = this.parseParticleU8();
        if (particleU8 instanceof ThrownXmlPErr) return particleU8;
      } else {
        return new ThrownXmlPErr(this.unexpectedU8("')', '|' or ',' in the content model"));
      }
    }
  }

  /**
   * `cp ::= (Name | choice | seq) ('?' | '*' | '+')?` (§3.2.1 [48]); the
   * current token starts the particle. Ends on the token after it.
   */
  parseParticle(
    this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>>,
  ): true | ThrownXmlPErr {
    if (!isSafeToRecurse(this.stackCheck)) return new ThrownXmlPErr(this.stackOverflow());
    const kind = this.scanner.tok.kind;
    switch (kind.kind) {
      case KindTag.Name: {
        const result = this.advance();
        if (result instanceof ThrownXmlPErr) return result;
        return this.parseOccurrence();
      }
      case KindTag.ParenOpen: {
        const result = this.advance();
        if (result instanceof ThrownXmlPErr) return result;
        return this.parseGroup();
      }
      case KindTag.Hash: {
        const n = kind.value;
        if (eqAscii(n, letters("PCDATA"), low))
          return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "#PCDATA must come first in a content model, as (#PCDATA|a|b)*"));
        break;
      }
    }
    return new ThrownXmlPErr(this.unexpected("an element name or '(' in the content model"));
  }

  /**
   * `cp ::= (Name | choice | seq) ('?' | '*' | '+')?` (§3.2.1 [48]); the
   * current token starts the particle. Ends on the token after it.
   */
  parseParticleU8(
    this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>>,
  ): true | ThrownXmlPErr {
    if (!isSafeToRecurse(this.stackCheck)) return new ThrownXmlPErr(this.stackOverflow());
    const kind = this.scanner.tok.kind;
    switch (kind.kind) {
      case KindTag.Name: {
        const result = this.advanceU8();
        if (result instanceof ThrownXmlPErr) return result;
        return this.parseOccurrenceU8();
      }
      case KindTag.ParenOpen: {
        const result = this.advanceU8();
        if (result instanceof ThrownXmlPErr) return result;
        return this.parseGroupU8();
      }
      case KindTag.Hash: {
        const n = kind.value;
        if (eqAscii(n, letters("PCDATA"), u8Low))
          return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "#PCDATA must come first in a content model, as (#PCDATA|a|b)*"));
        break;
      }
    }
    return new ThrownXmlPErr(this.unexpectedU8("an element name or '(' in the content model"));
  }

  /**
   * An optional occurrence indicator, which must directly follow its
   * particle.
   */
  parseOccurrence(
    this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>>,
  ): true | ThrownXmlPErr {
    switch (this.scanner.tok.kind.kind) {
      case KindTag.Question:
      case KindTag.Star:
      case KindTag.Plus:
        if (!this.scanner.tok.spaced) return this.advance();
        return new ThrownXmlPErr(
          this.scanner.err(this.scanner.tok.pos, "An occurrence indicator must directly follow the name or ')' it applies to"),
        );
      default:
        return true;
    }
  }

  /**
   * An optional occurrence indicator, which must directly follow its
   * particle.
   */
  parseOccurrenceU8(
    this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>>,
  ): true | ThrownXmlPErr {
    switch (this.scanner.tok.kind.kind) {
      case KindTag.Question:
      case KindTag.Star:
      case KindTag.Plus:
        if (!this.scanner.tok.spaced) return this.advanceU8();
        return new ThrownXmlPErr(
          this.scanner.err(this.scanner.tok.pos, "An occurrence indicator must directly follow the name or ')' it applies to"),
        );
      default:
        return true;
    }
  }

  /**
   * `AttlistDecl` (§3.3 [52]); the current token is `<!ATTLIST`. Returns
   * the frame of its `>`.
   */
  parseAttlistDecl<S_>(
    this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>>,
    attlists: Pinned<
      HashMap<Lasting<u16[]>, Pinned<AttList<u16, Lasting<u16[]>, typeof OfAutoHashContext16>>, AutoHashContext, typeof OfAutoHashContext16>
    >,
  ): u32 | ThrownXmlPErr {
    const result = this.advance();
    if (result instanceof ThrownXmlPErr) return result;
    const element = this.expectName("an element name after '<!ATTLIST'");
    if (element instanceof ThrownXmlPErr) return element;
    const requireSpaced = this.requireSpaced(ownFmt);
    if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
    for (;;) {
      const advance = this.advance();
      if (advance instanceof ThrownXmlPErr) return advance;
      const kind = this.scanner.tok.kind;
      if (kind.kind === KindTag.Gt) return this.scanner.tok.frame;
      if (kind.kind !== KindTag.Name) return new ThrownXmlPErr(this.unexpected("an attribute name or '>' in the ATTLIST declaration"));
      const name = kind.value;
      const requireSpaced = this.requireSpaced(ownFmt);
      if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
      // AttType (§3.3.1): without validation only CDATA versus the
      // rest matters, for attribute-value normalization (§3.3.3).
      const advance2 = this.advance();
      if (advance2 instanceof ThrownXmlPErr) return advance2;
      const x = this.scanner.tok.kind;
      let cdata: boolean;
      matched: {
        switch (x.kind) {
          case KindTag.Name: {
            const n = x.value;
            if (eqAscii(n, letters("CDATA"), low)) {
              const requireSpaced = this.requireSpaced(ownFmt);
              if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
              cdata = true;
              break matched;
            }
            const n2 = x.value;
            if (
              eqAscii(n2, letters("ID"), low) ||
              eqAscii(n2, letters("IDREF"), low) ||
              eqAscii(n2, letters("IDREFS"), low) ||
              eqAscii(n2, letters("ENTITY"), low) ||
              eqAscii(n2, letters("ENTITIES"), low) ||
              eqAscii(n2, letters("NMTOKEN"), low) ||
              eqAscii(n2, letters("NMTOKENS"), low)
            ) {
              const requireSpaced = this.requireSpaced(ownFmt);
              if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
              cdata = false;
              break matched;
            }
            const n3 = x.value;
            if (eqAscii(n3, letters("NOTATION"), low)) {
              const requireSpaced = this.requireSpaced(ownFmt);
              if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
              const advance = this.advance();
              if (advance instanceof ThrownXmlPErr) return advance;
              if (this.scanner.tok.kind.kind !== KindTag.ParenOpen) return new ThrownXmlPErr(this.unexpected("'(' after NOTATION"));
              const requireSpaced2 = this.requireSpaced(ownFmt);
              if (requireSpaced2 instanceof ThrownXmlPErr) return requireSpaced2;
              const enumeration = this.parseEnumeration(true);
              if (enumeration instanceof ThrownXmlPErr) return enumeration;
              cdata = false;
              break matched;
            }
            break;
          }
          case KindTag.ParenOpen: {
            const requireSpaced = this.requireSpaced(ownFmt);
            if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
            const enumeration = this.parseEnumeration(false);
            if (enumeration instanceof ThrownXmlPErr) return enumeration;
            cdata = false;
            break matched;
          }
        }
        return new ThrownXmlPErr(
          this.unexpected("an attribute type (CDATA, ID, IDREF, IDREFS, ENTITY, ENTITIES, NMTOKEN, NMTOKENS, NOTATION or an enumeration)"),
        );
      }
      // DefaultDecl (§3.3.2). The value is normalized as the type
      // says, like a specified one (§3.3.3).
      const literal: Literal = { kind: LiteralTag.AttValue, collapse: !cdata };
      const advanceLiteral = this.advanceLiteral(literal);
      if (advanceLiteral instanceof ThrownXmlPErr) return advanceLiteral;
      const x2 = this.scanner.tok.kind;
      let default_: Lasting<u16[]> | null;
      matched2: {
        switch (x2.kind) {
          case KindTag.Hash: {
            const n = x2.value;
            if (eqAscii(n, letters("REQUIRED"), low) || eqAscii<u16, Lasting<u16[]>>(n, letters("IMPLIED"), low)) {
              const requireSpaced = this.requireSpaced(ownFmt);
              if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
              default_ = null;
              break matched2;
            }
            const n2 = x2.value;
            if (eqAscii(n2, letters("FIXED"), low)) {
              const requireSpaced = this.requireSpaced(ownFmt);
              if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
              const advanceLiteral = this.advanceLiteral(literal);
              if (advanceLiteral instanceof ThrownXmlPErr) return advanceLiteral;
              const x = this.scanner.tok.kind;
              if (x.kind !== KindTag.Literal) return new ThrownXmlPErr(this.unexpected("a quoted default value after #FIXED"));
              const value = x.value;
              const requireSpaced2 = this.requireSpaced(ownFmt);
              if (requireSpaced2 instanceof ThrownXmlPErr) return requireSpaced2;
              default_ = value;
              break matched2;
            }
            break;
          }
          case KindTag.Literal: {
            const value = x2.value;
            const requireSpaced = this.requireSpaced(ownFmt);
            if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
            default_ = value;
            break matched2;
          }
        }
        return new ThrownXmlPErr(this.unexpected("#REQUIRED, #IMPLIED, #FIXED or a quoted default value"));
      }
      if (this.processingDeclarations())
        mapEntryOrDefault_U16sAttListU16AutoHashContext(attlists.entryU16s(element)).declare(
          new AttDef<u16, Lasting<u16[]>>(name, cdata, default_),
        );
    }
  }

  /**
   * `AttlistDecl` (§3.3 [52]); the current token is `<!ATTLIST`. Returns
   * the frame of its `>`.
   */
  parseAttlistDeclU8(
    this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>>,
    attlists: Pinned<HashMap<Bytes, Pinned<AttList<u8, Bytes, typeof OfAutoHashContext25>>, AutoHashContext, typeof OfAutoHashContext24>>,
  ): u32 | ThrownXmlPErr {
    const result = this.advanceU8();
    if (result instanceof ThrownXmlPErr) return result;
    const element = this.expectNameU8("an element name after '<!ATTLIST'");
    if (element instanceof ThrownXmlPErr) return element;
    const requireSpaced = this.requireSpaced(ownFmt_2);
    if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
    for (;;) {
      const advanceU8 = this.advanceU8();
      if (advanceU8 instanceof ThrownXmlPErr) return advanceU8;
      const kind = this.scanner.tok.kind;
      if (kind.kind === KindTag.Gt) return this.scanner.tok.frame;
      if (kind.kind !== KindTag.Name) return new ThrownXmlPErr(this.unexpectedU8("an attribute name or '>' in the ATTLIST declaration"));
      const name = kind.value;
      const requireSpaced = this.requireSpaced(ownFmt_2);
      if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
      // AttType (§3.3.1): without validation only CDATA versus the
      // rest matters, for attribute-value normalization (§3.3.3).
      const advanceU82 = this.advanceU8();
      if (advanceU82 instanceof ThrownXmlPErr) return advanceU82;
      const x = this.scanner.tok.kind;
      let cdata: boolean;
      matched: {
        switch (x.kind) {
          case KindTag.Name: {
            if (eqAscii(x.value, letters("CDATA"), u8Low)) {
              const requireSpaced = this.requireSpaced(ownFmt_2);
              if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
              cdata = true;
              break matched;
            }
            const n = x.value;
            if (
              eqAscii(n, letters("ID"), u8Low) ||
              eqAscii(n, letters("IDREF"), u8Low) ||
              eqAscii(n, letters("IDREFS"), u8Low) ||
              eqAscii(n, letters("ENTITY"), u8Low) ||
              eqAscii(n, letters("ENTITIES"), u8Low) ||
              eqAscii(n, letters("NMTOKEN"), u8Low) ||
              eqAscii(n, letters("NMTOKENS"), u8Low)
            ) {
              const requireSpaced = this.requireSpaced(ownFmt_2);
              if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
              cdata = false;
              break matched;
            }
            if (eqAscii(x.value, letters("NOTATION"), u8Low)) {
              const requireSpaced = this.requireSpaced(ownFmt_2);
              if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
              const advanceU8 = this.advanceU8();
              if (advanceU8 instanceof ThrownXmlPErr) return advanceU8;
              if (this.scanner.tok.kind.kind !== KindTag.ParenOpen) return new ThrownXmlPErr(this.unexpectedU8("'(' after NOTATION"));
              const requireSpaced2 = this.requireSpaced(ownFmt_2);
              if (requireSpaced2 instanceof ThrownXmlPErr) return requireSpaced2;
              const enumerationU8 = this.parseEnumerationU8(true);
              if (enumerationU8 instanceof ThrownXmlPErr) return enumerationU8;
              cdata = false;
              break matched;
            }
            break;
          }
          case KindTag.ParenOpen: {
            const requireSpaced = this.requireSpaced(ownFmt_2);
            if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
            const enumerationU8 = this.parseEnumerationU8(false);
            if (enumerationU8 instanceof ThrownXmlPErr) return enumerationU8;
            cdata = false;
            break matched;
          }
        }
        return new ThrownXmlPErr(
          this.unexpectedU8(
            "an attribute type (CDATA, ID, IDREF, IDREFS, ENTITY, ENTITIES, NMTOKEN, NMTOKENS, NOTATION or an enumeration)",
          ),
        );
      }
      // DefaultDecl (§3.3.2). The value is normalized as the type
      // says, like a specified one (§3.3.3).
      const literal: Literal = { kind: LiteralTag.AttValue, collapse: !cdata };
      const advanceLiteralU8 = this.advanceLiteralU8(literal);
      if (advanceLiteralU8 instanceof ThrownXmlPErr) return advanceLiteralU8;
      const x2 = this.scanner.tok.kind;
      let default_: Bytes | null;
      matched2: {
        switch (x2.kind) {
          case KindTag.Hash: {
            const n = x2.value;
            if (eqAscii(n, letters("REQUIRED"), u8Low) || eqAscii<u8, Bytes>(n, letters("IMPLIED"), u8Low)) {
              const requireSpaced = this.requireSpaced(ownFmt_2);
              if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
              default_ = null;
              break matched2;
            }
            if (eqAscii(x2.value, letters("FIXED"), u8Low)) {
              const requireSpaced = this.requireSpaced(ownFmt_2);
              if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
              const advanceLiteralU8 = this.advanceLiteralU8(literal);
              if (advanceLiteralU8 instanceof ThrownXmlPErr) return advanceLiteralU8;
              const x = this.scanner.tok.kind;
              if (x.kind !== KindTag.Literal) return new ThrownXmlPErr(this.unexpectedU8("a quoted default value after #FIXED"));
              const value = x.value;
              const requireSpaced2 = this.requireSpaced(ownFmt_2);
              if (requireSpaced2 instanceof ThrownXmlPErr) return requireSpaced2;
              default_ = value;
              break matched2;
            }
            break;
          }
          case KindTag.Literal: {
            const value = x2.value;
            const requireSpaced = this.requireSpaced(ownFmt_2);
            if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
            default_ = value;
            break matched2;
          }
        }
        return new ThrownXmlPErr(this.unexpectedU8("#REQUIRED, #IMPLIED, #FIXED or a quoted default value"));
      }
      if (this.processingDeclarations())
        mapEntryOrDefault_U8sAttListU8AutoHashContext(attlists.entry(element, autoHashContextCtxEql_U8s)).declareU8(
          new AttDef<u8, Bytes>(name, cdata, default_),
        );
    }
  }

  /**
   * `'(' S? x (S? '|' S? x)* S? ')'` where `x` is a `Name` (NOTATION
   * types, `names`) or an `Nmtoken` (enumerations); the current token is
   * `(`. Ends on `)`.
   */
  parseEnumeration(
    this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>>,
    names: boolean,
  ): true | ThrownXmlPErr {
    for (;;) {
      const result = this.advance();
      if (result instanceof ThrownXmlPErr) return result;
      const kind = this.scanner.tok.kind;
      if (kind.kind !== KindTag.Name) {
        if (!(kind.kind === KindTag.Nmtoken && !names)) {
          if (names) return new ThrownXmlPErr(this.unexpected("a notation name"));
          return new ThrownXmlPErr(this.unexpected("a name token in the enumeration"));
        }
      }
      const advance = this.advance();
      if (advance instanceof ThrownXmlPErr) return advance;
      const x = this.scanner.tok.kind;
      if (x.kind !== KindTag.Bar) {
        if (x.kind === KindTag.ParenClose) return true;
        return new ThrownXmlPErr(this.unexpected("'|' or ')' in the enumeration"));
      }
    }
  }

  /**
   * `'(' S? x (S? '|' S? x)* S? ')'` where `x` is a `Name` (NOTATION
   * types, `names`) or an `Nmtoken` (enumerations); the current token is
   * `(`. Ends on `)`.
   */
  parseEnumerationU8(
    this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>>,
    names: boolean,
  ): true | ThrownXmlPErr {
    for (;;) {
      const result = this.advanceU8();
      if (result instanceof ThrownXmlPErr) return result;
      const kind = this.scanner.tok.kind;
      if (kind.kind !== KindTag.Name) {
        if (!(kind.kind === KindTag.Nmtoken && !names)) {
          if (names) return new ThrownXmlPErr(this.unexpectedU8("a notation name"));
          return new ThrownXmlPErr(this.unexpectedU8("a name token in the enumeration"));
        }
      }
      const advanceU8 = this.advanceU8();
      if (advanceU8 instanceof ThrownXmlPErr) return advanceU8;
      const x = this.scanner.tok.kind;
      if (x.kind !== KindTag.Bar) {
        if (x.kind === KindTag.ParenClose) return true;
        return new ThrownXmlPErr(this.unexpectedU8("'|' or ')' in the enumeration"));
      }
    }
  }

  /**
   * `EntityDecl` (§4.2 [70]); the current token is `<!ENTITY`. Returns
   * the frame of its `>`.
   */
  parseEntityDecl<S_>(
    this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>>,
  ): u32 | ThrownXmlPErr {
    const result = this.advance();
    if (result instanceof ThrownXmlPErr) return result;
    const kind = this.scanner.tok.kind;
    if (kind.kind === KindTag.PercentName)
      return new ThrownXmlPErr(
        this.scanner.err(this.scanner.tok.pos, "Whitespace is required between '%' and the name in a parameter entity declaration"),
      );
    const parameter = this.scanner.tok.kind.kind === KindTag.Percent;
    if (parameter) {
      const requireSpaced = this.requireSpaced(ownFmt);
      if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
      const advance = this.advance();
      if (advance instanceof ThrownXmlPErr) return advance;
    }
    const name = this.expectName(parameter ? "the parameter entity name after '%'" : "an entity name or '%' after '<!ENTITY'");
    if (name instanceof ThrownXmlPErr) return name;
    const requireSpaced = this.requireSpaced(ownFmt);
    if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
    const advanceLiteral = this.advanceLiteral({ kind: LiteralTag.EntityValue });
    if (advanceLiteral instanceof ThrownXmlPErr) return advanceLiteral;
    const x = this.scanner.tok.kind;
    let value: EntityValue<u16, Lasting<u16[]>>;
    if (x.kind === KindTag.Literal) {
      const value2 = x.value;
      const requireSpaced = this.requireSpaced(ownFmt);
      if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
      const advance = this.advance();
      if (advance instanceof ThrownXmlPErr) return advance;
      value = { kind: EntityValueKind.Internal, value: value2 };
    } else {
      done2: {
        if (x.kind === KindTag.Name) {
          const n = x.value;
          if (eqAscii(n, letters("SYSTEM"), low) || eqAscii<u16, Lasting<u16[]>>(n, letters("PUBLIC"), low)) {
            const requireSpaced = this.requireSpaced(ownFmt);
            if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
            const externalId = this.parseExternalId(false);
            if (externalId instanceof ThrownXmlPErr) return externalId;
            const x = this.scanner.tok.kind;
            if (x.kind === KindTag.Name && eqAscii(x.value, letters("NDATA"), low)) {
              const requireSpaced = this.requireSpaced(ownFmt);
              if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
              if (parameter) return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "Parameter entities cannot have NDATA"));
              const advance = this.advance();
              if (advance instanceof ThrownXmlPErr) return advance;
              const expectName = this.expectName("a notation name after NDATA");
              if (expectName instanceof ThrownXmlPErr) return expectName;
              const requireSpaced2 = this.requireSpaced(ownFmt);
              if (requireSpaced2 instanceof ThrownXmlPErr) return requireSpaced2;
              const advance2 = this.advance();
              if (advance2 instanceof ThrownXmlPErr) return advance2;
              value = { kind: EntityValueKind.Unparsed };
            } else {
              value = { kind: EntityValueKind.External };
            }
            break done2;
          }
        }
        return new ThrownXmlPErr(this.unexpected("a quoted entity value, SYSTEM or PUBLIC"));
      }
    }
    const frame = this.expectGt("'>' to end the entity declaration");
    if (frame instanceof ThrownXmlPErr) return frame;
    if (this.processingDeclarations()) {
      const table = parameter ? this.scanner.entities.parameter : this.scanner.entities.general;
      // The first declaration is binding (§4.2).
      const entryU16s: MapEntry<
        Lasting<u16[]>,
        EntityValue<u16, Lasting<u16[]>>,
        AutoHashContext,
        typeof OfAutoHashContext16
      > = table.entryU16s(name);
      let entityValues: Aim<EntityValue<u16, Lasting<u16[]>>>;
      if (entryU16s.kind === MapEntryKind.Occupied) {
        const o = entryU16s.value;
        const at = o.idx;
        const slot = o.map.slots.room[at];
        if (slot === null) unreachable();
        entityValues = new ToPlace<EntityValue<u16, Lasting<u16[]>>>(
          () => slot[1],
          entityValues2 => {
            o.map.slots.room[at] = [slot[0], entityValues2];
          },
        );
      } else {
        const v = entryU16s.value;
        const idx = v.map.getOrPutSlotU16s(v.key)[0];
        v.map.slots.room[idx] = [v.key, value];
        const slot = v.map.slots.room[idx];
        if (slot === null) unreachable();
        entityValues = new ToPlace<EntityValue<u16, Lasting<u16[]>>>(
          () => slot[1],
          entityValues2 => {
            v.map.slots.room[idx] = [slot[0], entityValues2];
          },
        );
      }
    }
    return frame;
  }

  /**
   * `EntityDecl` (§4.2 [70]); the current token is `<!ENTITY`. Returns
   * the frame of its `>`.
   */
  parseEntityDeclU8(
    this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>>,
  ): u32 | ThrownXmlPErr {
    const result = this.advanceU8();
    if (result instanceof ThrownXmlPErr) return result;
    const kind = this.scanner.tok.kind;
    if (kind.kind === KindTag.PercentName)
      return new ThrownXmlPErr(
        this.scanner.err(this.scanner.tok.pos, "Whitespace is required between '%' and the name in a parameter entity declaration"),
      );
    const parameter = this.scanner.tok.kind.kind === KindTag.Percent;
    if (parameter) {
      const requireSpaced = this.requireSpaced(ownFmt_2);
      if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
      const advanceU8 = this.advanceU8();
      if (advanceU8 instanceof ThrownXmlPErr) return advanceU8;
    }
    const name = this.expectNameU8(parameter ? "the parameter entity name after '%'" : "an entity name or '%' after '<!ENTITY'");
    if (name instanceof ThrownXmlPErr) return name;
    const requireSpaced = this.requireSpaced(ownFmt_2);
    if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
    const advanceLiteralU8 = this.advanceLiteralU8({ kind: LiteralTag.EntityValue });
    if (advanceLiteralU8 instanceof ThrownXmlPErr) return advanceLiteralU8;
    const x = this.scanner.tok.kind;
    let value: EntityValue<u8, Bytes>;
    if (x.kind === KindTag.Literal) {
      const value2 = x.value;
      const requireSpaced = this.requireSpaced(ownFmt_2);
      if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
      const advanceU8 = this.advanceU8();
      if (advanceU8 instanceof ThrownXmlPErr) return advanceU8;
      value = { kind: EntityValueKind.Internal, value: value2 };
    } else {
      if (
        x.kind === KindTag.Name &&
        (eqAscii(x.value, letters("SYSTEM"), u8Low) || eqAscii<u8, Bytes>(x.value, letters("PUBLIC"), u8Low))
      ) {
        const requireSpaced = this.requireSpaced(ownFmt_2);
        if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
        const externalIdU8 = this.parseExternalIdU8(false);
        if (externalIdU8 instanceof ThrownXmlPErr) return externalIdU8;
        const x2 = this.scanner.tok.kind;
        if (x2.kind === KindTag.Name && eqAscii(x2.value, letters("NDATA"), u8Low)) {
          const requireSpaced = this.requireSpaced(ownFmt_2);
          if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
          if (parameter) return new ThrownXmlPErr(this.scanner.err(this.scanner.tok.pos, "Parameter entities cannot have NDATA"));
          const advanceU8 = this.advanceU8();
          if (advanceU8 instanceof ThrownXmlPErr) return advanceU8;
          const expectNameU8 = this.expectNameU8("a notation name after NDATA");
          if (expectNameU8 instanceof ThrownXmlPErr) return expectNameU8;
          const requireSpaced2 = this.requireSpaced(ownFmt_2);
          if (requireSpaced2 instanceof ThrownXmlPErr) return requireSpaced2;
          const advanceU82 = this.advanceU8();
          if (advanceU82 instanceof ThrownXmlPErr) return advanceU82;
          value = { kind: EntityValueKind.Unparsed };
        } else {
          value = { kind: EntityValueKind.External };
        }
      } else {
        return new ThrownXmlPErr(this.unexpectedU8("a quoted entity value, SYSTEM or PUBLIC"));
      }
    }
    const frame = this.expectGtU8("'>' to end the entity declaration");
    if (frame instanceof ThrownXmlPErr) return frame;
    if (this.processingDeclarations()) {
      const table = parameter ? this.scanner.entities.parameter : this.scanner.entities.general;
      // The first declaration is binding (§4.2).
      const entry = table.entry(name, autoHashContextCtxEql_U8s);
      let entityValue: Aim<EntityValue<u8, Bytes>>;
      if (entry.kind === MapEntryKind.Occupied) {
        const o = entry.value;
        const at = o.idx;
        const slot = o.map.slots.room[at];
        if (slot === null) unreachable();
        entityValue = new ToPlace<EntityValue<u8, Bytes>>(
          () => slot[1],
          entityValue2 => {
            o.map.slots.room[at] = [slot[0], entityValue2];
          },
        );
      } else {
        const v = entry.value;
        const idx = v.map.getOrPutSlot(v.key)[0];
        v.map.slots.room[idx] = [v.key, value];
        const slot = v.map.slots.room[idx];
        if (slot === null) unreachable();
        entityValue = new ToPlace<EntityValue<u8, Bytes>>(
          () => slot[1],
          entityValue2 => {
            v.map.slots.room[idx] = [slot[0], entityValue2];
          },
        );
      }
    }
    return frame;
  }

  /**
   * `NotationDecl` (§4.7 [82]); the current token is `<!NOTATION`.
   * Returns the frame of its `>`.
   */
  parseNotationDecl(
    this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>>,
  ): u32 | ThrownXmlPErr {
    const result = this.advance();
    if (result instanceof ThrownXmlPErr) return result;
    const expectName = this.expectName("a notation name after '<!NOTATION'");
    if (expectName instanceof ThrownXmlPErr) return expectName;
    const requireSpaced = this.requireSpaced(ownFmt);
    if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
    const advance = this.advance();
    if (advance instanceof ThrownXmlPErr) return advance;
    const kind = this.scanner.tok.kind;
    const x = kind.kind === KindTag.Name && (eqAscii(kind.value, letters("SYSTEM"), low) || eqAscii(kind.value, letters("PUBLIC"), low));
    if (!x) return new ThrownXmlPErr(this.unexpected("SYSTEM or PUBLIC in the notation declaration"));
    const requireSpaced2 = this.requireSpaced(ownFmt);
    if (requireSpaced2 instanceof ThrownXmlPErr) return requireSpaced2;
    const externalId = this.parseExternalId(true);
    if (externalId instanceof ThrownXmlPErr) return externalId;
    const expectGt = this.expectGt("'>' to end the notation declaration");
    if (expectGt instanceof ThrownXmlPErr) return expectGt;
    return expectGt;
  }

  /**
   * `NotationDecl` (§4.7 [82]); the current token is `<!NOTATION`.
   * Returns the frame of its `>`.
   */
  parseNotationDeclU8(
    this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>>,
  ): u32 | ThrownXmlPErr {
    const result = this.advanceU8();
    if (result instanceof ThrownXmlPErr) return result;
    const expectNameU8 = this.expectNameU8("a notation name after '<!NOTATION'");
    if (expectNameU8 instanceof ThrownXmlPErr) return expectNameU8;
    const requireSpaced = this.requireSpaced(ownFmt_2);
    if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
    const advanceU8 = this.advanceU8();
    if (advanceU8 instanceof ThrownXmlPErr) return advanceU8;
    const kind = this.scanner.tok.kind;
    const x =
      kind.kind === KindTag.Name &&
      (eqAscii(kind.value, letters("SYSTEM"), u8Low) || eqAscii<u8, Bytes>(kind.value, letters("PUBLIC"), u8Low));
    if (!x) return new ThrownXmlPErr(this.unexpectedU8("SYSTEM or PUBLIC in the notation declaration"));
    const requireSpaced2 = this.requireSpaced(ownFmt_2);
    if (requireSpaced2 instanceof ThrownXmlPErr) return requireSpaced2;
    const externalIdU8 = this.parseExternalIdU8(true);
    if (externalIdU8 instanceof ThrownXmlPErr) return externalIdU8;
    const expectGtU8 = this.expectGtU8("'>' to end the notation declaration");
    if (expectGtU8 instanceof ThrownXmlPErr) return expectGtU8;
    return expectGtU8;
  }

  /**
   * The root `element` (§3.1 [39]) and everything inside it; the current
   * token is its `<Name`. Iterative: `open` is the element stack.
   */
  parseTree(
    this: Pinned<
      Parser<
        u16,
        Pinned<CompactSink<u16, typeof OfU162, Lasting<u16[]>>>,
        Lasting<u16[]>,
        typeof OfU162,
        typeof OfAutoHashContext16,
        typeof OfAutoHashContext16
      >
    >,
    attlists: Pinned<
      HashMap<Lasting<u16[]>, Pinned<AttList<u16, Lasting<u16[]>, typeof OfAutoHashContext16>>, AutoHashContext, typeof OfAutoHashContext16>
    >,
  ): true | ThrownXmlPErr {
    const result = this.openElement(attlists);
    if (result instanceof ThrownXmlPErr) return result;
    while (this.open.length > 0) {
      const name = this.open.room[this.open.length - 1][0];
      const frame = this.open.room[this.open.length - 1][1];
      // The common shapes straight off the index; everything else
      // through `nextContent`'s tokens.
      if (this.scanner.inDocument() && this.scanner.idx !== null) {
        const contentStep = this.contentStep(name, frame, attlists);
        if (contentStep instanceof ThrownXmlPErr) return contentStep;
        if (contentStep === Step.Handled) continue;
      }
      const advanceContent = this.advanceContent();
      if (advanceContent instanceof ThrownXmlPErr) return advanceContent;
      const kind = this.scanner.tok.kind;
      switch (kind.kind) {
        case KindTag.Text: {
          const text = kind.value;
          const loc = this.scanner.loc(this.scanner.tok.pos);
          this.sink.text(text, loc);
          break;
        }
        case KindTag.StartTag: {
          const openElement = this.openElement(attlists);
          if (openElement instanceof ThrownXmlPErr) return openElement;
          break;
        }
        case KindTag.EndTag: {
          const endName = kind.value;
          const { pos, frame: endFrame } = this.scanner.tok;
          const closeElement = this.closeElement(name, frame, endName, pos, endFrame);
          if (closeElement instanceof ThrownXmlPErr) return closeElement;
          break;
        }
        case KindTag.Comment:
          this.scanner.loc(this.scanner.tok.pos);
          break;
        case KindTag.Pi:
          this.scanner.loc(this.scanner.tok.pos);
          break;
        case KindTag.Eof:
          return new ThrownXmlPErr(this.scanner.errNamed(this.scanner.tok.pos, "Missing closing tag for element", name, "", ownFmt));
        default:
          unreachable();
      }
    }
    return true;
  }

  /**
   * The root `element` (§3.1 [39]) and everything inside it; the current
   * token is its `<Name`. Iterative: `open` is the element stack.
   */
  parseTreeU16(
    this: Pinned<
      Parser<
        u16,
        Pinned<NodeSink<u16, typeof OfU162, Lasting<u16[]>>>,
        Lasting<u16[]>,
        typeof OfU162,
        typeof OfAutoHashContext16,
        typeof OfAutoHashContext16
      >
    >,
    attlists: Pinned<
      HashMap<Lasting<u16[]>, Pinned<AttList<u16, Lasting<u16[]>, typeof OfAutoHashContext16>>, AutoHashContext, typeof OfAutoHashContext16>
    >,
  ): true | ThrownXmlPErr {
    const result = this.openElement(attlists);
    if (result instanceof ThrownXmlPErr) return result;
    while (this.open.length > 0) {
      const name = this.open.room[this.open.length - 1][0];
      const frame = this.open.room[this.open.length - 1][1];
      // The common shapes straight off the index; everything else
      // through `nextContent`'s tokens.
      if (this.scanner.inDocument() && this.scanner.idx !== null) {
        const contentStep = this.contentStep(name, frame, attlists);
        if (contentStep instanceof ThrownXmlPErr) return contentStep;
        if (contentStep === Step.Handled) continue;
      }
      const advanceContent = this.advanceContent();
      if (advanceContent instanceof ThrownXmlPErr) return advanceContent;
      const kind = this.scanner.tok.kind;
      switch (kind.kind) {
        case KindTag.Text: {
          const text = kind.value;
          const loc = this.scanner.loc(this.scanner.tok.pos);
          this.sink.text(text, loc);
          break;
        }
        case KindTag.StartTag: {
          const openElement = this.openElement(attlists);
          if (openElement instanceof ThrownXmlPErr) return openElement;
          break;
        }
        case KindTag.EndTag: {
          const endName = kind.value;
          const { pos, frame: endFrame } = this.scanner.tok;
          const closeElement = this.closeElement(name, frame, endName, pos, endFrame);
          if (closeElement instanceof ThrownXmlPErr) return closeElement;
          break;
        }
        case KindTag.Comment: {
          const text = kind.value;
          const loc = this.scanner.loc(this.scanner.tok.pos);
          this.sink.comment(text, loc);
          break;
        }
        case KindTag.Pi: {
          const target = kind.first;
          const data = kind.second;
          const loc = this.scanner.loc(this.scanner.tok.pos);
          this.sink.pi(target, data, loc);
          break;
        }
        case KindTag.Eof:
          return new ThrownXmlPErr(this.scanner.errNamed(this.scanner.tok.pos, "Missing closing tag for element", name, "", ownFmt));
        default:
          unreachable();
      }
    }
    return true;
  }

  /**
   * The root `element` (§3.1 [39]) and everything inside it; the current
   * token is its `<Name`. Iterative: `open` is the element stack.
   */
  parseTreeU8(
    this: Pinned<
      Parser<u8, Pinned<CompactSink<u8, typeof OfU8, Bytes>>, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>
    >,
    attlists: Pinned<HashMap<Bytes, Pinned<AttList<u8, Bytes, typeof OfAutoHashContext25>>, AutoHashContext, typeof OfAutoHashContext24>>,
  ): true | ThrownXmlPErr {
    const result = this.openElementU8(attlists, ownEndElement_2);
    if (result instanceof ThrownXmlPErr) return result;
    while (this.open.length > 0) {
      const name = this.open.room[this.open.length - 1][0];
      const frame = this.open.room[this.open.length - 1][1];
      // The common shapes straight off the index; everything else
      // through `nextContent`'s tokens.
      if (this.scanner.inDocument() && this.scanner.idx !== null) {
        const contentStepU8 = this.contentStepU8(name, frame, attlists, ownText, ownEndElement_2);
        if (contentStepU8 instanceof ThrownXmlPErr) return contentStepU8;
        if (contentStepU8 === Step.Handled) continue;
      }
      const advanceContentU8 = this.advanceContentU8();
      if (advanceContentU8 instanceof ThrownXmlPErr) return advanceContentU8;
      const kind = this.scanner.tok.kind;
      switch (kind.kind) {
        case KindTag.Text: {
          const text = kind.value;
          const loc = this.scanner.loc(this.scanner.tok.pos);
          this.sink.text(text, loc);
          break;
        }
        case KindTag.StartTag: {
          const openElementU8 = this.openElementU8(attlists, ownEndElement_2);
          if (openElementU8 instanceof ThrownXmlPErr) return openElementU8;
          break;
        }
        case KindTag.EndTag: {
          const endName = kind.value;
          const { pos, frame: endFrame } = this.scanner.tok;
          const closeElementU8 = this.closeElementU8(name, frame, endName, pos, endFrame, ownEndElement_2);
          if (closeElementU8 instanceof ThrownXmlPErr) return closeElementU8;
          break;
        }
        case KindTag.Comment:
          this.scanner.loc(this.scanner.tok.pos);
          break;
        case KindTag.Pi:
          this.scanner.loc(this.scanner.tok.pos);
          break;
        case KindTag.Eof:
          return new ThrownXmlPErr(this.scanner.errNamed(this.scanner.tok.pos, "Missing closing tag for element", name, "", ownFmt_2));
        default:
          unreachable();
      }
    }
    return true;
  }

  /**
   * The root `element` (§3.1 [39]) and everything inside it; the current
   * token is its `<Name`. Iterative: `open` is the element stack.
   */
  parseTreeBytes(
    this: Pinned<
      Parser<u8, Pinned<NodeSink<u8, typeof OfU8, Bytes>>, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>
    >,
    attlists: Pinned<HashMap<Bytes, Pinned<AttList<u8, Bytes, typeof OfAutoHashContext25>>, AutoHashContext, typeof OfAutoHashContext24>>,
  ): true | ThrownXmlPErr {
    const result = this.openElementU8(attlists, ownEndElement);
    if (result instanceof ThrownXmlPErr) return result;
    while (this.open.length > 0) {
      const name = this.open.room[this.open.length - 1][0];
      const frame = this.open.room[this.open.length - 1][1];
      // The common shapes straight off the index; everything else
      // through `nextContent`'s tokens.
      if (this.scanner.inDocument() && this.scanner.idx !== null) {
        const contentStepU8 = this.contentStepU8(name, frame, attlists, ownText_2, ownEndElement);
        if (contentStepU8 instanceof ThrownXmlPErr) return contentStepU8;
        if (contentStepU8 === Step.Handled) continue;
      }
      const advanceContentU8 = this.advanceContentU8();
      if (advanceContentU8 instanceof ThrownXmlPErr) return advanceContentU8;
      const kind = this.scanner.tok.kind;
      switch (kind.kind) {
        case KindTag.Text: {
          const text = kind.value;
          const loc = this.scanner.loc(this.scanner.tok.pos);
          this.sink.text_2(text, loc);
          break;
        }
        case KindTag.StartTag: {
          const openElementU8 = this.openElementU8(attlists, ownEndElement);
          if (openElementU8 instanceof ThrownXmlPErr) return openElementU8;
          break;
        }
        case KindTag.EndTag: {
          const endName = kind.value;
          const { pos, frame: endFrame } = this.scanner.tok;
          const closeElementU8 = this.closeElementU8(name, frame, endName, pos, endFrame, ownEndElement);
          if (closeElementU8 instanceof ThrownXmlPErr) return closeElementU8;
          break;
        }
        case KindTag.Comment: {
          const text = kind.value;
          const loc = this.scanner.loc(this.scanner.tok.pos);
          this.sink.comment(text, loc);
          break;
        }
        case KindTag.Pi: {
          const { first: target, second: data } = kind;
          const loc = this.scanner.loc(this.scanner.tok.pos);
          this.sink.pi(target, data, loc);
          break;
        }
        case KindTag.Eof:
          return new ThrownXmlPErr(this.scanner.errNamed(this.scanner.tok.pos, "Missing closing tag for element", name, "", ownFmt_2));
        default:
          unreachable();
      }
    }
    return true;
  }

  /**
   * The start tag whose `<Name` is the current token: attributes, then
   * push the element (or finish it, for an empty-element tag).
   */
  openElement<
    S_ extends {
      beginElement(name: Lasting<u16[]>, loc: Loc): void;
      endElement(): void;
      endLeaf(text: Lasting<u16[]>, loc: Loc): void;
      attribute(name: Lasting<u16[]>, value2: Lasting<u16[]>): void;
    },
  >(
    this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>>,
    attlists: Pinned<
      HashMap<Lasting<u16[]>, Pinned<AttList<u16, Lasting<u16[]>, typeof OfAutoHashContext16>>, AutoHashContext, typeof OfAutoHashContext16>
    >,
  ): true | ThrownXmlPErr {
    const tok = this.scanner.tok;
    if (tok.kind.kind !== KindTag.StartTag) unreachable();
    const name = tok.kind.value;
    const { pos, frame } = tok;
    if (this.open.length >= MAX_DEPTH) return new ThrownXmlPErr(this.stackOverflow());
    const loc = this.scanner.loc(pos);
    this.sink.beginElement(name, loc);
    const empty = this.parseAttributes(name, attlists);
    if (empty instanceof ThrownXmlPErr) return empty;
    if (empty) {
      this.sink.endElement();
    } else {
      const leafFast = this.leafFast(name, frame);
      if (leafFast instanceof ThrownXmlPErr) return leafFast;
      if (!leafFast) this.open.push([name, frame]);
    }
    return true;
  }

  /**
   * The start tag whose `<Name` is the current token: attributes, then
   * push the element (or finish it, for an empty-element tag).
   */
  openElementU8<
    S_ extends {
      beginElement(name: Bytes, loc: Loc): void;
      endLeaf(text: Bytes, loc: Loc): void;
      attribute_2(name: Bytes, value2: Bytes): void;
    },
  >(
    this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>>,
    attlists: Pinned<HashMap<Bytes, Pinned<AttList<u8, Bytes, typeof OfAutoHashContext25>>, AutoHashContext, typeof OfAutoHashContext24>>,
    endElement: (compactSink: S_) => void,
  ): true | ThrownXmlPErr {
    const tok = this.scanner.tok;
    if (tok.kind.kind !== KindTag.StartTag) unreachable();
    const name = tok.kind.value;
    const { pos, frame } = tok;
    if (this.open.length >= MAX_DEPTH) return new ThrownXmlPErr(this.stackOverflow());
    const loc = this.scanner.loc(pos);
    this.sink.beginElement(name, loc);
    const empty = this.parseAttributesU8(name, attlists);
    if (empty instanceof ThrownXmlPErr) return empty;
    if (empty) {
      endElement(this.sink);
    } else {
      const leafFastU8 = this.leafFastU8(name, frame);
      if (leafFastU8 instanceof ThrownXmlPErr) return leafFastU8;
      if (!leafFastU8) this.open.push([name, frame]);
    }
    return true;
  }

  /**
   * The commonest element of all — plain text (or nothing) then its own
   * end tag — finished without going round the content loop: `true` if
   * that is what followed (and it is consumed), `false` (cursor unmoved)
   * for the loop to take over.
   */
  leafFast<Z extends { endLeaf(text: Lasting<u16[]>, loc: Loc): void }>(
    this: Pinned<Parser<u16, Pinned<Z>, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>>,
    name: Lasting<u16[]>,
    frame: u32,
  ): boolean | ThrownXmlPErr {
    const sc = this.scanner;
    if (!sc.inDocument() || sc.idx === null || sc.frameId !== frame) return false;
    const src = sc.src;
    const start = sc.pos;
    const stop = sc.nextStop(STOP_CONTENT);
    const n = name.length;
    const close = stop + 2 + n;
    if (
      close < src.length &&
      low(src[stop]) === ch("<") &&
      low(src[stop + 1]) === ch("/") &&
      low(src[close]) === ch(">") &&
      nameEq_U16(subarray(src, stop + 2, close), name)
    ) {
      sc.pos = close + 1;
      sc.tagDegraded = false;
      const loc = sc.loc(start);
      this.sink.endLeaf(subarray(src, start, stop), loc);
      return true;
    }
    return false;
  }

  /**
   * The commonest element of all — plain text (or nothing) then its own
   * end tag — finished without going round the content loop: `true` if
   * that is what followed (and it is consumed), `false` (cursor unmoved)
   * for the loop to take over.
   */
  leafFastU8<Z extends { endLeaf(text: Bytes, loc: Loc): void }>(
    this: Pinned<Parser<u8, Pinned<Z>, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>>,
    name: Bytes,
    frame: u32,
  ): boolean | ThrownXmlPErr {
    const sc = this.scanner;
    if (!sc.inDocument() || sc.idx === null || sc.frameId !== frame) return false;
    const { src, pos: start } = sc;
    const stop = sc.nextStopU8(STOP_CONTENT);
    const n = name.length;
    const close = stop + 2 + n;
    if (
      close < src.length &&
      u8Low(src[stop]) === ch("<") &&
      u8Low(src[stop + 1]) === ch("/") &&
      u8Low(src[close]) === ch(">") &&
      nameEq(cut(src, stop + 2, close), name)
    ) {
      sc.pos = close + 1;
      sc.tagDegraded = false;
      const loc = sc.loc(start);
      this.sink.endLeaf(cut(src, start, stop), loc);
      return true;
    }
    return false;
  }

  /**
   * The checks on an end tag `</end_name` at `pos` for the open element
   * `name`, its `>`, and pop.
   */
  closeElement<S_ extends { endElement(): void }>(
    this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>>,
    name: Lasting<u16[]>,
    frame: u32,
    endName: Lasting<u16[]>,
    pos: usize,
    endFrame: u32,
  ): true | ThrownXmlPErr {
    // WFC: Element Type Match.
    if (!isSameSlice(endName, name) && !areSameUnits(endName, name)) {
      return new ThrownXmlPErr(
        this.scanner.errFmt(
          pos,
          `Expected closing tag </${displayed(new Show<u16, Lasting<u16[]>>(name, this.scanner.latin1))}> but found </${displayed(new Show<u16, Lasting<u16[]>>(endName, this.scanner.latin1))}>`,
        ),
      );
    }
    if (endFrame !== frame)
      return new ThrownXmlPErr(this.scanner.errNamed(pos, "Element", name, " must start and end within the same entity", ownFmt));
    if (!this.scanner.takeGt()) {
      const result = this.advance();
      if (result instanceof ThrownXmlPErr) return result;
      const expectGt = this.expectGt("'>' to end the closing tag");
      if (expectGt instanceof ThrownXmlPErr) return expectGt;
    }
    this.sink.endElement();
    if (this.open.length > 0) this.open.pop();
    return true;
  }

  /**
   * The checks on an end tag `</end_name` at `pos` for the open element
   * `name`, its `>`, and pop.
   */
  closeElementU8<S_>(
    this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>>,
    name: Bytes,
    frame: u32,
    endName: Bytes,
    pos: usize,
    endFrame: u32,
    endElement: (compactSink: S_) => void,
  ): true | ThrownXmlPErr {
    // WFC: Element Type Match.
    if (addressOfBytes(endName) !== addressOfBytes(name) && !isSame(endName, name)) {
      return new ThrownXmlPErr(
        this.scanner.errFmt(
          pos,
          `Expected closing tag </${formatted(f => new Show<u8, Bytes>(name, this.scanner.latin1).fmt_2(f))}> but found </${formatted(f => new Show<u8, Bytes>(endName, this.scanner.latin1).fmt_2(f))}>`,
        ),
      );
    }
    if (endFrame !== frame)
      return new ThrownXmlPErr(this.scanner.errNamed(pos, "Element", name, " must start and end within the same entity", ownFmt_2));
    if (!this.scanner.takeGt()) {
      const result = this.advanceU8();
      if (result instanceof ThrownXmlPErr) return result;
      const expectGtU8 = this.expectGtU8("'>' to end the closing tag");
      if (expectGtU8 instanceof ThrownXmlPErr) return expectGtU8;
    }
    endElement(this.sink);
    if (this.open.length > 0) this.open.pop();
    return true;
  }

  /**
   * One item of element content in the document entity, straight off the
   * index: a text run followed by a child's start tag or by the end tag of
   * `name`. Everything else (references, comments, CDATA sections,
   * processing instructions, line ends to normalize, errors) is `Slow`
   * with the cursor back at the start of the run, for `nextContent`.
   */
  contentStep<
    S_ extends {
      text(text: Lasting<u16[]>, loc: Loc): void;
      endElement(): void;
      beginElement(name: Lasting<u16[]>, loc: Loc): void;
      endLeaf(text: Lasting<u16[]>, loc: Loc): void;
      attribute(name: Lasting<u16[]>, value2: Lasting<u16[]>): void;
    },
  >(
    this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>>,
    name: Lasting<u16[]>,
    frame: u32,
    attlists: Pinned<
      HashMap<Lasting<u16[]>, Pinned<AttList<u16, Lasting<u16[]>, typeof OfAutoHashContext16>>, AutoHashContext, typeof OfAutoHashContext16>
    >,
  ): Step | ThrownXmlPErr {
    "use inline";
    const sc = this.scanner;
    const src = sc.src;
    const start = sc.pos;
    const stop = sc.nextStop(STOP_CONTENT);
    if (stop + 1 >= src.length || low(src[stop]) !== ch("<")) return Step.Slow;
    const next = low(src[stop + 1]);
    if (next === ch("!") || next === ch("?")) return Step.Slow;
    if (stop > start) {
      const loc = sc.loc(start);
      this.sink.text(subarray(src, start, stop), loc);
    }
    if (next === ch("/")) {
      sc.pos = stop + 2;
      const n = name.length;
      const fastMatch =
        src.length - sc.pos > n &&
        nameEq_U16(subarray(src, sc.pos, sc.pos + n), name) &&
        !isNameCharAscii(low(src[sc.pos + n])) &&
        low(src[sc.pos + n]) < 128;
      let endName: Lasting<u16[]>;
      if (fastMatch) {
        sc.pos += n;
        endName = name;
      } else {
        const result = sc.scanName("Expected an element name after '</' but found");
        if (result instanceof ThrownXmlPErr) return result;
        endName = result;
      }
      const endFrame = sc.frameId;
      const result = this.closeElement(name, frame, endName, stop, endFrame);
      if (result instanceof ThrownXmlPErr) return result;
      return Step.Handled;
    }
    sc.pos = stop + 1;
    sc.tagDegraded = false;
    const child = sc.scanName("Expected an element name after '<' but found");
    if (child instanceof ThrownXmlPErr) return child;
    sc.tok = new Token<u16, Lasting<u16[]>>({ kind: KindTag.StartTag, value: child }, /* pos */ stop, sc.frameId, /* spaced */ false);
    const openElement = this.openElement(attlists);
    if (openElement instanceof ThrownXmlPErr) return openElement;
    return Step.Handled;
  }

  /**
   * One item of element content in the document entity, straight off the
   * index: a text run followed by a child's start tag or by the end tag of
   * `name`. Everything else (references, comments, CDATA sections,
   * processing instructions, line ends to normalize, errors) is `Slow`
   * with the cursor back at the start of the run, for `nextContent`.
   */
  contentStepU8<
    S_ extends {
      beginElement(name: Bytes, loc: Loc): void;
      endLeaf(text: Bytes, loc: Loc): void;
      attribute_2(name: Bytes, value2: Bytes): void;
    },
  >(
    this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>>,
    name: Bytes,
    frame: u32,
    attlists: Pinned<HashMap<Bytes, Pinned<AttList<u8, Bytes, typeof OfAutoHashContext25>>, AutoHashContext, typeof OfAutoHashContext24>>,
    textS_: (compactSink: S_, text: Bytes, loc: Loc) => void,
    endElement: (compactSink: S_) => void,
  ): Step | ThrownXmlPErr {
    "use inline";
    const sc = this.scanner;
    const { src, pos: start } = sc;
    const stop = sc.nextStopU8(STOP_CONTENT);
    if (stop + 1 >= src.length || u8Low(src[stop]) !== ch("<")) return Step.Slow;
    const next = u8Low(src[stop + 1]);
    if (next === ch("!") || next === ch("?")) return Step.Slow;
    if (stop > start) {
      const loc = sc.loc(start);
      textS_(this.sink, cut(src, start, stop), loc);
    }
    if (next === ch("/")) {
      sc.pos = stop + 2;
      const n = name.length;
      const fastMatch =
        src.length - sc.pos > n &&
        nameEq(cut(src, sc.pos, sc.pos + n), name) &&
        !isNameCharAscii(u8Low(src[sc.pos + n])) &&
        u8Low(src[sc.pos + n]) < 128;
      let endName: Bytes;
      if (fastMatch) {
        sc.pos += n;
        endName = name;
      } else {
        const result = sc.scanNameU8("Expected an element name after '</' but found");
        if (result instanceof ThrownXmlPErr) return result;
        endName = result;
      }
      const endFrame = sc.frameId;
      const result = this.closeElementU8(name, frame, endName, stop, endFrame, endElement);
      if (result instanceof ThrownXmlPErr) return result;
      return Step.Handled;
    }
    sc.pos = stop + 1;
    sc.tagDegraded = false;
    const child = sc.scanNameU8("Expected an element name after '<' but found");
    if (child instanceof ThrownXmlPErr) return child;
    sc.tok = new Token<u8, Bytes>({ kind: KindTag.StartTag, value: child }, /* pos */ stop, sc.frameId, /* spaced */ false);
    const openElementU8 = this.openElementU8(attlists, endElement);
    if (openElementU8 instanceof ThrownXmlPErr) return openElementU8;
    return Step.Handled;
  }

  /**
   * The attributes of the start tag of `element`, streamed to the sink:
   * duplicates rejected (WFC: Unique Att Spec), values normalized per
   * their declared type (§3.3.3), declared defaults supplied (§3.3.2).
   * Returns whether the tag was an empty-element tag.
   */
  parseAttributes<S_ extends { attribute(name: Lasting<u16[]>, value2: Lasting<u16[]>): void }>(
    this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>>,
    element: Lasting<u16[]>,
    attlists: Pinned<
      HashMap<Lasting<u16[]>, Pinned<AttList<u16, Lasting<u16[]>, typeof OfAutoHashContext16>>, AutoHashContext, typeof OfAutoHashContext16>
    >,
  ): boolean | ThrownXmlPErr {
    this.attributeCount = 0;
    const defs = attlists.isEmpty() ? null : attlists.getU16s(element);
    let empty: boolean;
    outer: for (;;) {
      // The common shapes straight off the bytes; anything else (and
      // so every error) goes through the token path below.
      if (this.scanner.inDocument()) {
        const tagStep = this.scanner.tagStep();
        switch (tagStep.kind) {
          case TagStepKind.End:
            empty = tagStep.empty;
            break outer;
          case TagStepKind.Attr: {
            const name = tagStep.name;
            const { pos, quote } = tagStep;
            if (this.hasAttribute(name)) return new ThrownXmlPErr(this.scanner.errNamed(pos, "Duplicate attribute", name, "", ownFmt));
            const collapse = defs !== null && isSomeAnd(defs.get(name), attDefs => !attDefs.cdata);
            const value = this.scanner.scanAttValue(quote, collapse);
            if (value instanceof ThrownXmlPErr) return value;
            this.pushAttribute(name, value);
            continue;
          }
          case TagStepKind.Slow:
            break;
        }
      }
      const result = this.scanner.next({ kind: LiteralTag.None });
      if (result instanceof ThrownXmlPErr) return result;
      const kind = this.scanner.tok.kind;
      let name: Lasting<u16[]>;
      switch (kind.kind) {
        case KindTag.Gt:
          empty = false;
          break outer;
        case KindTag.SlashGt:
          empty = true;
          break outer;
        case KindTag.Name: {
          const name2 = kind.value;
          name = name2;
          break;
        }
        default:
          return new ThrownXmlPErr(this.unexpected("an attribute name, '>' or '/>' in the start tag"));
      }
      const requireSpaced = this.requireSpaced(ownFmt);
      if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
      const pos = this.scanner.tok.pos;
      if (this.hasAttribute(name)) return new ThrownXmlPErr(this.scanner.errNamed(pos, "Duplicate attribute", name, "", ownFmt));
      const result2 = this.scanner.next({ kind: LiteralTag.None });
      if (result2 instanceof ThrownXmlPErr) return result2;
      if (this.scanner.tok.kind.kind !== KindTag.Eq) return new ThrownXmlPErr(this.unexpected("'=' after the attribute name"));
      const collapse = defs !== null && isSomeAnd(defs.get(name), attDefs => !attDefs.cdata);
      const result3 = this.scanner.next({ kind: LiteralTag.AttValue, collapse });
      if (result3 instanceof ThrownXmlPErr) return result3;
      const x = this.scanner.tok.kind as Kind<u16, Lasting<u16[]>>;
      if (x.kind !== KindTag.Literal) return new ThrownXmlPErr(this.unexpected("a quoted attribute value"));
      const value = x.value;
      this.pushAttribute(name, value);
    }
    if (defs !== null) {
      for (const def of defs.defs.all()) {
        const value = def.default_;
        if (value !== null && !this.hasAttribute(def.name)) this.pushAttribute(def.name, value);
      }
    }
    return empty;
  }

  /**
   * The attributes of the start tag of `element`, streamed to the sink:
   * duplicates rejected (WFC: Unique Att Spec), values normalized per
   * their declared type (§3.3.3), declared defaults supplied (§3.3.2).
   * Returns whether the tag was an empty-element tag.
   */
  parseAttributesU8<S_ extends { attribute_2(name: Bytes, value2: Bytes): void }>(
    this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>>,
    element: Bytes,
    attlists: Pinned<HashMap<Bytes, Pinned<AttList<u8, Bytes, typeof OfAutoHashContext25>>, AutoHashContext, typeof OfAutoHashContext24>>,
  ): boolean | ThrownXmlPErr {
    this.attributeCount = 0;
    const defs = attlists.isEmpty() ? null : attlists.get(element, autoHashContextCtxHash_U8s_2, autoHashContextCtxEql_U8s_2);
    let empty: boolean;
    outer: for (;;) {
      // The common shapes straight off the bytes; anything else (and
      // so every error) goes through the token path below.
      if (this.scanner.inDocument()) {
        const tagStepU8 = this.scanner.tagStepU8();
        switch (tagStepU8.kind) {
          case TagStepKind.End:
            empty = tagStepU8.empty;
            break outer;
          case TagStepKind.Attr: {
            const name = tagStepU8.name;
            const pos = tagStepU8.pos;
            const quote = tagStepU8.quote;
            if (this.hasAttributeU8(name)) return new ThrownXmlPErr(this.scanner.errNamed(pos, "Duplicate attribute", name, "", ownFmt_2));
            const collapse = defs !== null && isSomeAnd(defs.getU8(name), u82 => !u82.cdata);
            const value = this.scanner.scanAttValueU8(quote, collapse);
            if (value instanceof ThrownXmlPErr) return value;
            this.pushAttributeU8(name, value);
            continue;
          }
          case TagStepKind.Slow:
            break;
        }
      }
      const result = this.scanner.next_2({ kind: LiteralTag.None });
      if (result instanceof ThrownXmlPErr) return result;
      const kind = this.scanner.tok.kind;
      let name: Bytes;
      switch (kind.kind) {
        case KindTag.Gt:
          empty = false;
          break outer;
        case KindTag.SlashGt:
          empty = true;
          break outer;
        case KindTag.Name:
          name = kind.value;
          break;
        default:
          return new ThrownXmlPErr(this.unexpectedU8("an attribute name, '>' or '/>' in the start tag"));
      }
      const requireSpaced = this.requireSpaced(ownFmt_2);
      if (requireSpaced instanceof ThrownXmlPErr) return requireSpaced;
      const pos = this.scanner.tok.pos;
      if (this.hasAttributeU8(name)) return new ThrownXmlPErr(this.scanner.errNamed(pos, "Duplicate attribute", name, "", ownFmt_2));
      const result2 = this.scanner.next_2({ kind: LiteralTag.None });
      if (result2 instanceof ThrownXmlPErr) return result2;
      if (this.scanner.tok.kind.kind !== KindTag.Eq) return new ThrownXmlPErr(this.unexpectedU8("'=' after the attribute name"));
      const collapse = defs !== null && isSomeAnd(defs.getU8(name), u82 => !u82.cdata);
      const result3 = this.scanner.next_2({ kind: LiteralTag.AttValue, collapse });
      if (result3 instanceof ThrownXmlPErr) return result3;
      const x = this.scanner.tok.kind as Kind<u8, Bytes>;
      if (x.kind !== KindTag.Literal) return new ThrownXmlPErr(this.unexpectedU8("a quoted attribute value"));
      const value = x.value;
      this.pushAttributeU8(name, value);
    }
    if (defs !== null) {
      for (const def of defs.defs.all()) {
        const value = def.default_;
        if (value !== null && !this.hasAttributeU8(def.name)) this.pushAttributeU8(def.name, value);
      }
    }
    return empty;
  }

  hasAttribute<S_>(
    this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>>,
    name: Lasting<u16[]>,
  ): boolean {
    "use inline";
    if (this.attributeCount <= LINEAR_ATTRIBUTE_LIMIT) {
      const all = this.attributeFirst;
      return anyFrom(0, this.attributeCount, i => nameEq_U16(all[i], name));
    }
    return this.attributeNames.containsKeyU16s(name);
  }

  hasAttributeU8<S_>(
    this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>>,
    name: Bytes,
  ): boolean {
    "use inline";
    if (this.attributeCount <= LINEAR_ATTRIBUTE_LIMIT) {
      const all = this.attributeFirst;
      return anyFrom(0, this.attributeCount, i => nameEq(all[i], name));
    }
    return this.attributeNames.containsKey(name, autoHashContextCtxHash_U8s_2);
  }

  pushAttribute<S_ extends { attribute(name: Lasting<u16[]>, value2: Lasting<u16[]>): void }>(
    this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>>,
    name: Lasting<u16[]>,
    value: Lasting<u16[]>,
  ): void {
    "use inline";
    this.sink.attribute(name, value);
    if (this.attributeCount < LINEAR_ATTRIBUTE_LIMIT) this.attributeFirst[this.attributeCount] = name;
    else this.spillAttributeName(name);
    this.attributeCount++;
  }

  pushAttributeU8<S_ extends { attribute_2(name: Bytes, value2: Bytes): void }>(
    this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>>,
    name: Bytes,
    value: Bytes,
  ): void {
    "use inline";
    this.sink.attribute_2(name, value);
    if (this.attributeCount < LINEAR_ATTRIBUTE_LIMIT) this.attributeFirst[this.attributeCount] = name;
    else this.spillAttributeNameU8(name);
    this.attributeCount++;
  }

  spillAttributeName(
    this: Pinned<Parser<u16, S_, Lasting<u16[]>, typeof OfU162, typeof OfAutoHashContext16, typeof OfAutoHashContext16>>,
    name: Lasting<u16[]>,
  ): void {
    "use cold";
    if (this.attributeCount === LINEAR_ATTRIBUTE_LIMIT) {
      this.attributeNames.clear();
      for (const first of this.attributeFirst) this.attributeNames.insert_8(first, true);
    }
    this.attributeNames.insert_8(name, true);
  }

  spillAttributeNameU8<S_>(
    this: Pinned<Parser<u8, S_, Bytes, typeof OfU8, typeof OfAutoHashContext25, typeof OfAutoHashContext24>>,
    name: Bytes,
  ): void {
    "use cold";
    if (this.attributeCount === LINEAR_ATTRIBUTE_LIMIT) {
      this.attributeNames.clear();
      for (const first of this.attributeFirst) this.attributeNames.insertTrue(first, true, autoHashContextCtxEql_U8s);
    }
    this.attributeNames.insertTrue(name, true, autoHashContextCtxEql_U8s);
  }
}

/**
 * The extra normalization for attributes declared with a tokenized or
 * enumerated type (§3.3.3): leading and trailing spaces removed, runs of
 * spaces collapsed. All whitespace in `value` is already #x20.
 */
function collapseSpaces(value: Lasting<u16[]>): Lasting<u16[]> {
  // All whitespace in `value` is already #x20, so `trimWs` trims spaces.
  const trimmed = trimWs(value);
  if (findAscii(trimmed, letters("  ")) === null) return trimmed;
  const out = pinned(roomy<u16>(trimmed.length));
  let previousSpace: boolean = false;
  for (const c of trimmed) {
    const space = low(c) === ch(" ");
    if (!space || !previousSpace) out.push(c);
    previousSpace = space;
  }
  return babyVecIntoBumpSlice(out);
}

/**
 * The extra normalization for attributes declared with a tokenized or
 * enumerated type (§3.3.3): leading and trailing spaces removed, runs of
 * spaces collapsed. All whitespace in `value` is already #x20.
 */
function collapseSpaces_U8(value: Bytes): Bytes {
  // All whitespace in `value` is already #x20, so `trimWs` trims spaces.
  const trimmed = trimWs_U8(value);
  if (findAscii_U8(trimmed, letters("  ")) === null) return trimmed;
  const out = pinned(new Buf(trimmed.length));
  let previousSpace: boolean = false;
  for (const c of trimmed) {
    const space = u8Low(c) === ch(" ");
    if (!space || !previousSpace) out.push(c);
    previousSpace = space;
  }
  return vecIntoBumpSlice(out);
}

class ThrownXmlPErr implements Value {
  constructor(readonly error: PErr) {}
}
