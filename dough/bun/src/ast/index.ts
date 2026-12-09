"use on demand";
import { Buf, utf8Of } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, isText, kept } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { Formatter, displayed, formatted, tinted } from "../../rust/formatting.ts";
import { asUtf8, widthOfUtf8 } from "../../rust/highway.ts";
import { usizeOfInt } from "../../rust/integers.ts";
import { positionFrom } from "../../rust/lists.ts";
import { type Aim, aim, aimed, boxed } from "../../rust/pointers.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { addressOfBytes, bitOf, ch, copyOver, int, letters, load32, u64, wrapU64 } from "dough";
import {
  Cursor,
  ENABLE_ANSI_COLORS_STDERR,
  FileFile as File,
  HighlighterOptions,
  Lexer,
  NewCodePointIterator,
  ThrownJsParserLexerError,
  ThrownParsersErrorError,
  appenderWriteChar,
  bomDetect,
  bomRemoveAndConvertToUtf8AndFree,
  escapeControlCharsFmt_BStr,
  escapeControlCharsMultilineFmt,
  fmtJavascript,
  i32DigitCount,
  immutableCountChar,
  indexOf,
  isAllAscii,
  isUtf8CharBoundary,
  lastIndexOf,
  split,
  writeBytesWriteStr,
} from "../ahead.ts";
import { type Index, i32IntoIndexInt } from "./base.ts";
import { type AstErrorError, ErrorKind } from "./error.ts";
import { isIdentifierContinue } from "./lexer-tables.ts";
import { astAllocVec_U8, trimLeft, trimRight } from "../bun-alloc/index.ts";
import type { FormatValidIdentifier } from "../bun-core/fmt.ts";
import { isIdentifierStart } from "../bun-core/string/identifier.ts";
import { wtf8LenUtf16, wtf8OffsetOfUtf16Index } from "../bun-core/string/immutable/wtf8-text.ts";
import { type Fd, fdCwd, ioWriterWriteStr, u64FromF64, u64FromI32, u64MAXI128, u64MINI128 } from "../bun-core/util.ts";
import { ANSI_BLUE, ANSI_BOLD, ANSI_DIM, ANSI_YELLOW, RED } from "../bun-output-tags/index.ts";
import { partsHashOne, reverseU64Le, reverseU64Lt } from "../common/answers.ts";
import { ThrownSourceTooLarge } from "../common/records.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { allocSliceCopy2 } from "../model/alloc/mimalloc-arena.ts";
import { __AssertStr } from "../model/const-format/pmr.ts";
import { newAtomicCell } from "../model/core/atomic-cell.ts";
import type { Writer } from "../model/core/util/io.ts";
import type { ParsersErrorError } from "../parsers/error.ts";
import type { MiniLog, Parser } from "../parsers/json-stage2.ts";
import { Path } from "../paths/index.ts";
import { coreutilsErrorMapGet } from "../sys/coreutils-error-map.ts";
import type { SysErrorError } from "../sys/error.ts";

function lexerLogIsLogDisabled<T extends LexerLog>(self: T): boolean {
  "use inline";
  if (self instanceof Lexer) return self.lexerLogIsLogDisabled();
  if ("isLogDisabled" in self) return self.isLogDisabled();
  return isLogDisabled(self);
}

export type LexerLog = Lexer | Parser | MiniLog;

function intoTextIntoText<T extends IntoTextIntoText>(self: T): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  if (self instanceof Uint8Array) return u8sIntoText(self);
  if (self instanceof Buf) return vecIntoText(self);
  if (typeof self === "string") return strIntoText(self);
  return self;
}

type IntoTextIntoText = Bytes | Buf | string | Cow<Bytes, Pinned<Buf>>;

export const enum ImportKind {
  /** An entry point provided to `bun run` or `bun` */
  EntryPointRun,
  /** An entry point provided to `bun build` or `Bun.build` */
  EntryPointBuild,
  /** An ES6 import or re-export statement */
  Stmt,
  /** A call to "require()" */
  Require,
  /** An "import()" expression with a string argument */
  Dynamic,
  /** A call to "require.resolve()" */
  RequireResolve,
  /** A CSS "@import" rule */
  At,
  /** A CSS "@import" rule with import conditions */
  AtConditional,
  /** A CSS "url(...)" token */
  Url,
  /** A CSS "composes" property */
  Composes,
  HtmlManifest,
  Internal,
}

/** js/json gate every push on this. */
function isLogDisabled(self: Pinned<MiniLog>): boolean {
  return false;
}

export function addError<Self extends { prevErrorLocMut(): Aim<Loc>; lexerLogSource(): Pinned<Source>; logMut(): Log } & LexerLog>(
  self: Self,
  loc: usize,
  args: string,
): void {
  "use cold";
  if (lexerLogIsLogDisabled(self)) return;
  const l = usize2loc(loc);
  if (locEql(l, aimed(self.prevErrorLocMut()))) return;
  const source = self.lexerLogSource();
  self.logMut().addErrorFmtOpts(args, new AddErrorOptions(source, /* loc */ l, /* len */ 0, /* redactSensitiveInformation */ false));
  const to = self.prevErrorLocMut();
  aim<i32>(to, l);
}

export function addRangeError_JsonStage2Parser(self: Pinned<Parser>, r: Range, args: string): true | ThrownParsersErrorError {
  "use cold";
  if (self.isLogDisabled()) return true;
  if (locEql(r.loc, aimed(self.prevErrorLocMut()))) return true;
  const source = self.lexerLogSource();
  self.logMut().addErrorFmtOpts(args, new AddErrorOptions(source, r.loc, r.len, /* redactSensitiveInformation */ false));
  const to = self.prevErrorLocMut();
  aim<i32>(to, r.loc);
  return true;
}

export function addRangeError(self: Pinned<Lexer>, r: Range, args: string): void {
  "use cold";
  if (self.lexerLogIsLogDisabled()) return;
  if (locEql(r.loc, aimed(self.prevErrorLocMut()))) return;
  const source = self.lexerLogSource();
  self.logMut().addErrorFmtOpts(args, new AddErrorOptions(source, r.loc, r.len, /* redactSensitiveInformation */ false));
  const to = self.prevErrorLocMut();
  aim<i32>(to, r.loc);
}

/**
 * With code splitting, whether an edge of this kind puts its target in a
 * chunk of its own that is loaded when the expression runs, rather than
 * in the importer's static closure. `require()` qualifies only when the
 * output runs in Bun, which loads the chunk synchronously through
 * `import.meta.require`.
 */
export function importKindCanBeLazyChunk(self: ImportKind, targetIsBun: boolean): boolean {
  "use inline";
  if (self === ImportKind.Dynamic) return true;
  if (self === ImportKind.Require) return targetIsBun;
  return false;
}

const CONCAT_STR: string = "\u001b[2m\u001b[1m";

export function importKindLabel(self: ImportKind): Bytes {
  "use inline";
  switch (self) {
    case ImportKind.EntryPointRun:
      return letters("entry-point-run");
    case ImportKind.EntryPointBuild:
      return letters("entry-point-build");
    case ImportKind.Stmt:
      return letters("import-statement");
    case ImportKind.Require:
      return letters("require-call");
    case ImportKind.Dynamic:
      return letters("dynamic-import");
    case ImportKind.RequireResolve:
      return letters("require-resolve");
    case ImportKind.At:
      return letters("import-rule");
    case ImportKind.AtConditional:
      return NOTHING;
    case ImportKind.Url:
      return letters("url-token");
    case ImportKind.Composes:
      return letters("composes");
    case ImportKind.Internal:
      return letters("internal");
    default:
      return letters("html_manifest");
  }
}

export function syntaxError<
  Self extends { logMut(): Log; start(): usize; prevErrorLocMut(): Aim<Loc>; lexerLogSource(): Pinned<Source> } & LexerLog,
  SelfClass extends { syntaxErr(): ParsersErrorError },
>(self: Self, classOfSelf: SelfClass): true | ThrownParsersErrorError {
  "use cold";
  // Only add this if there is not already an error — a more descriptive
  // one may already have been emitted.
  if (!self.logMut().hasErrors()) addError(self, self.start(), "Syntax Error");
  return new ThrownParsersErrorError(classOfSelf.syntaxErr());
}

export function syntaxError_Lexer(self: Pinned<Lexer>): void {
  "use cold";
  // Only add this if there is not already an error — a more descriptive
  // one may already have been emitted.
  if (!self.logMut().hasErrors()) addError(self, self.lexerLogStart(), "Syntax Error");
  throw new ThrownJsParserLexerError(Lexer.syntaxErr());
}

export function addDefaultError<
  Self extends { start(): usize; prevErrorLocMut(): Aim<Loc>; lexerLogSource(): Pinned<Source>; logMut(): Log } & LexerLog,
  SelfClass extends { syntaxErr(): ParsersErrorError },
>(self: Self, msg: Bytes, classOfSelf: SelfClass): true | ThrownParsersErrorError {
  "use cold";
  addError(self, self.start(), asUtf8(msg));
  return new ThrownParsersErrorError(classOfSelf.syntaxErr());
}

export function addDefaultError_Lexer(self: Pinned<Lexer>, msg: Bytes): void {
  "use cold";
  addError(self, self.lexerLogStart(), asUtf8(msg));
  throw new ThrownJsParserLexerError(Lexer.syntaxErr());
}

export function addSyntaxError(self: Pinned<Lexer>, loc: usize, args: string): void {
  "use cold";
  addError(self, loc, args);
  throw new ThrownJsParserLexerError(Lexer.syntaxErr());
}

export function importKindErrorLabel(self: ImportKind): Bytes {
  "use inline";
  switch (self) {
    case ImportKind.EntryPointRun:
      return letters("entry point (run)");
    case ImportKind.EntryPointBuild:
      return letters("entry point (build)");
    case ImportKind.Stmt:
      return letters("import");
    case ImportKind.Require:
      return letters("require()");
    case ImportKind.Dynamic:
      return letters("import()");
    case ImportKind.RequireResolve:
      return letters("require.resolve()");
    case ImportKind.At:
      return letters("@import");
    case ImportKind.AtConditional:
      return NOTHING;
    case ImportKind.Url:
      return letters("url()");
    case ImportKind.Internal:
      return letters("<bun internal>");
    case ImportKind.Composes:
      return letters("composes");
    default:
      return letters("HTML import");
  }
}

export function importKindIsCommonJs(self: ImportKind): boolean {
  "use inline";
  if (self === ImportKind.Require || self === ImportKind.RequireResolve) return true;
  return false;
}

export function importKindIsEntryPoint(self: ImportKind): boolean {
  "use inline";
  if (self === ImportKind.EntryPointRun || self === ImportKind.EntryPointBuild) return true;
  return false;
}

export const enum Level {
  Verbose,
  Debug,
  Info,
  Warn,
  Err,
}

const VALUES_LEVEL_MAP: [Level, Level, Level, Level, Level] = [Level.Verbose, Level.Debug, Level.Info, Level.Warn, Level.Err];

export function levelmapGet(key: Bytes): Level | null {
  const all: Lasting<Level[]> = [VALUES_LEVEL_MAP[0], VALUES_LEVEL_MAP[1], VALUES_LEVEL_MAP[2], VALUES_LEVEL_MAP[3], VALUES_LEVEL_MAP[4]];
  const at = levelmapKeyIndex(key);
  return at < 5 ? all[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function levelmapKeyIndex(key: Bytes): u32 {
  "use inline";
  switch (key.length) {
    case 4:
      if (isText(key, "info")) return 2;
      if (isText(key, "warn")) return 3;
      return 0xffffffff;
    case 5:
      if (isText(key, "debug")) return 1;
      if (isText(key, "error")) return 4;
      return 0xffffffff;
    case 7:
      if (isText(key, "verbose")) return 0;
      return 0xffffffff;
    default:
      return 0xffffffff;
  }
}

export function importKindIsFromCss(self: ImportKind): boolean {
  "use inline";
  return (
    self === ImportKind.AtConditional ||
    (self as ImportKind) === ImportKind.At ||
    (self as ImportKind) === ImportKind.Url ||
    (self as ImportKind) === ImportKind.Composes
  );
}

/** Tag bits of `Ref`. */
export const enum RefTag {
  Invalid,
  AllocatedName,
  SourceContentsSlice,
  Symbol,
}

/**
 * Packed-u64 symbol reference: `{inner_index: u28, user: u3, tag: u2, source_index: u31}`.
 *
 * LSB-first packing for the `tag`/`sourceIndex` fields, with 3 bits stolen
 * from `innerIndex` (31 → 28 bits, max 268M symbols/file —
 * three.js peaks at ~50K) so that `E.Identifier` / `E.ImportIdentifier` /
 * `E.CommonJSExportIdentifier` can pack their boolean side-flags inline,
 * shrinking `expr::Data` from 24→16 bytes and `Expr` from 32→24. The
 * rarely-set flags (`with`-stmt guard, known-pure-global hints) ride in
 * otherwise-dead bits instead of forcing 8 bytes of struct padding on every
 * identifier node.
 *
 * User bits are *not* part of the ref's identity: `eq`/`hash`/`eql`/`as_u64`
 * all mask them off, so `id.ref_` (which may carry flags) compares/hashes
 * identically to the symbol-table key it indexes. `pack()` always writes 0
 * into the user-bit lane, so for every `Ref` constructed via `new`/`init`
 * the masking is a no-op and hashing is bit-identical to the pre-shrink
 * layout — preserving output sha-identity.
 *
 * `packed(4)` lowers the alignment to 4 without changing the single-scalar
 * representation, so `Ref` is still passed/returned in one register and
 * `this.0` is still one `mov`. The align-4 part is what lets the inline
 * identifier payloads — and therefore `expr::Data` and `Expr` — pack into 16
 * bytes. All accessors take `self` by value (`Copy`), so the packed-field
 * reference restriction never applies.
 */
export type AstRef = u64;

const REF_INNER_MASK: u64 = 0x7fffffffn; // (1n << 31) - 1n

/**
 * `innerIndex` width — 28 bits, leaving 3 user bits.
 * `debug_assert!` in `pack()` catches any source large enough to overflow
 * (would require >268M symbols or a >268MB source-contents-slice offset).
 */
const REF_INNER_BITS: u64 = 0xfffffffn; // (1n << 28) - 1n

/**
 * Bits 28..31 — opaque per-node flags (E::Identifier side-effect hints,
 * E::ImportIdentifier `wasOriginallyIdentifier`, E::CommonJSExportIdentifier
 * `base`). Never set by `pack()`; only via `set_user_bit`. Masked out of
 * identity (`eq`/`hash`/`as_u64`).
 */
const REF_USER_BITS_MASK: u64 = 0x70000000n; // 7n << 28

const REF_SRC_SHIFT: u32 = 33;

/** Represents a null state without using an extra bit. */
export const REF_NONE: AstRef = 0n;

/**
 * General constructor exposing all three packed fields. Prefer `init` for
 * the common source-contents/allocated-name case; this exists for callers
 * that need to set `tag` explicitly (e.g. `RefTag.Symbol`).
 */
export function newRef(innerIndex: u32, sourceIndex: u32, tag: RefTag): AstRef {
  return refPack(innerIndex, tag, sourceIndex);
}

function refPack(inner: u32, tag: RefTag, src: u32): AstRef {
  "use inline";
  return (u64(inner) & REF_INNER_BITS) | wrapU64(u64(tag) << 31n) | wrapU64((u64(src) & REF_INNER_MASK) << u64(REF_SRC_SHIFT));
}

export function refInnerIndex(self: AstRef): u32 {
  return int(self & REF_INNER_BITS);
}

export function refSourceIndex(self: AstRef): u32 {
  "use inline";
  return int(self >> u64(REF_SRC_SHIFT)) & int(REF_INNER_MASK);
}

export function refTag(self: AstRef): RefTag {
  "use inline";
  switch (int((self >> 31n) & 255n) & 3) {
    case 0:
      return RefTag.Invalid;
    case 1:
      return RefTag.AllocatedName;
    case 2:
      return RefTag.SourceContentsSlice;
    default:
      return RefTag.Symbol;
  }
}

export function refIsEmpty(self: AstRef): boolean {
  "use inline";
  // Mask user bits so a flagged `Ref.NONE` (e.g. the define-template
  // `E.Identifier.init(Ref.NONE).with_can_be_removed_if_unused(true)`)
  // still reports null — keeps `isEmpty`/`isNull` consistent with
  // `eq`/`hash`/`eql`/`as_u64`, which all ignore the user-bit lane.
  return (self & wrapU64(~REF_USER_BITS_MASK)) === 0n;
}

export function refIsValid(self: AstRef): boolean {
  "use inline";
  return refTag(self) !== RefTag.Invalid;
}

export function refIsSymbol(self: AstRef): boolean {
  "use inline";
  if (refTag(self) === RefTag.Symbol) return true;
  return false;
}

export function refIsSourceContentsSlice(self: AstRef): boolean {
  "use inline";
  if (refTag(self) === RefTag.SourceContentsSlice) return true;
  return false;
}

export function refIsSourceIndexNull(i: u32): boolean {
  "use inline";
  // maxInt(u31)
  return i === int(REF_INNER_MASK);
}

export function refInit(innerIndex: u32, sourceIndex: u32, isSourceContentsSlice: boolean): AstRef {
  "use inline";
  const tag = isSourceContentsSlice ? RefTag.SourceContentsSlice : RefTag.AllocatedName;
  return refPack(innerIndex, tag, sourceIndex);
}

/**
 * Identity bits (user/flag lane masked off). For all refs constructed via
 * `new`/`init`/`pack` this equals the raw `this.0` (user bits are 0 there),
 * so wyhash output is unchanged vs the pre-shrink layout.
 */
function refAsU64(self: AstRef): u64 {
  return self & wrapU64(~REF_USER_BITS_MASK);
}

export function refUserBit(self: AstRef, n: u32): boolean {
  "use inline";
  return ((self >> u64((28 + n) >>> 0)) & 1n) !== 0n;
}

export function refSetUserBit(self: Ref<AstRef>, n: u32, v: boolean): void {
  "use inline";
  const bit = wrapU64(1n << u64((28 + n) >>> 0));
  self.value = (self.value & wrapU64(~bit)) | wrapU64(u64(bitOf(v)) << u64((28 + n) >>> 0));
}

export function refWithUserBit(self: AstRef, n: u32, v: boolean): AstRef {
  "use inline";
  const bit = wrapU64(1n << u64((28 + n) >>> 0));
  self = (self & wrapU64(~bit)) | wrapU64(u64(bitOf(v)) << u64((28 + n) >>> 0));
  return self;
}

/**
 * Identity bits only (user/flag lane zeroed). Use when handing a
 * flag-carrying `E.Identifier.ref_` to a context that stores its own
 * flags in the same lane (e.g. `E.ImportIdentifier.new`), so stale
 * `canBeRemovedIfUnused`/`callCanBeUnwrappedIfUnused` bits don't
 * leak across node kinds.
 */
export function refWithoutUserBits(self: AstRef): AstRef {
  return self & wrapU64(~REF_USER_BITS_MASK);
}

/**
 * Replace the identity bits with those of `self` while keeping `src`'s
 * user-bit lane. Used by `handleIdentifier`'s `id_clone.ref_ = result.ref`
 * assignment — the flags ride in `ref_` and would otherwise be silently
 * zeroed by a whole-word write.
 */
export function refWithUserBitsFrom(self: AstRef, src: AstRef): AstRef {
  "use inline";
  return (self & wrapU64(~REF_USER_BITS_MASK)) | (src & REF_USER_BITS_MASK);
}

export function refEql(self: AstRef, other: AstRef): boolean {
  "use inline";
  // User-bit lane is not part of identity — see type-level doc.
  return refAsU64(self) === refAsU64(other);
}

/**
 * `Ref.NONE` → `null`, otherwise `Some(self)`. For sites that previously
 * stored `Option<Ref>` and want option combinators on the sentinel form.
 */
export function refToNullable(self: AstRef): AstRef | null {
  "use inline";
  if (refIsEmpty(self)) return null;
  return self;
}

export function refDefault(): AstRef {
  return REF_NONE;
}

export function refEq(self: AstRef, other: AstRef): boolean {
  return refEql(self, other);
}

export function refHash<H extends { writeU64(i: u64): void }>(self: AstRef, state: H): void {
  state.writeU64(refAsU64(self));
}

function u8sIntoText(self: Bytes): Cow<Bytes, Pinned<Buf>> {
  return { kind: CowKind.Borrowed, value: self };
}

function strIntoText(self: string): Cow<Bytes, Pinned<Buf>> {
  return { kind: CowKind.Borrowed, value: bytesNear(self) };
}

function vecIntoText(self: Pinned<Buf>): Cow<Bytes, Pinned<Buf>> {
  return { kind: CowKind.Owned, value: self };
}

export const enum Kind0 {
  Err,
  Warn,
  Note,
  Debug,
  Verbose,
}

export function kindShouldPrint(self: Kind0, other: Level): boolean {
  "use inline";
  switch (other) {
    case Level.Err:
      if (self === Kind0.Err || self === Kind0.Note) return true;
      return false;
    case Level.Warn:
      if (self === Kind0.Err || self === Kind0.Warn || self === Kind0.Note) return true;
      return false;
    case Level.Info:
    case Level.Debug:
      return self !== Kind0.Verbose;
    default:
      return true;
  }
}

export function kindString(self: Kind0): Bytes {
  "use inline";
  switch (self) {
    case Kind0.Err:
      return letters("error");
    case Kind0.Warn:
      return letters("warn");
    case Kind0.Note:
      return letters("note");
    case Kind0.Debug:
      return letters("debug");
    default:
      return letters("verbose");
  }
}

export function kindLabel(self: Kind0): Label {
  let color: string;
  let textColor: string;
  switch (self) {
    case Kind0.Err:
      color = RED;
      textColor = ANSI_BOLD;
      break;
    case Kind0.Warn:
      color = ANSI_YELLOW;
      textColor = ANSI_BOLD;
      break;
    case Kind0.Note:
      color = ANSI_BLUE;
      textColor = ANSI_BLUE;
      break;
    default:
      color = ANSI_DIM;
      textColor = new __AssertStr(CONCAT_STR).x;
      break;
  }
  return new Label(kindString(self), color, textColor);
}

/** The word in front of the text of a message, and the colors of the two. */
export class Label implements Value {
  constructor(
    readonly word: Bytes,
    readonly color: string,
    readonly textColor: string,
  ) {}
}

export type Loc = i32;

export function locDefault(): Loc {
  return -1;
}

export const LOC_EMPTY: Loc = -1;

export function locToNullable(self: Loc): Loc | null {
  "use inline";
  if (self === -1) return null;
  return self;
}

export function locToUsize(self: Loc): usize {
  return locI(self);
}

export function locI(self: Loc): usize {
  return Math.max(self, 0);
}

export function locEql(self: Loc, other: Loc): boolean {
  return self === other;
}

export function locIsEmpty(self: Loc): boolean {
  return locEql(self, LOC_EMPTY);
}

/** Owns its bytes: a diagnostic outlives the `Source` it describes. */
export class Location {
  constructor(
    public file: Bytes,
    public namespace: Bytes,
    /**
     * Text on the line, avoiding the need to refetch the source code. It may be prefixed by the
     * preceding lines, which are printed too.
     */
    public lineText: Bytes | null,
    /**
     * Number of bytes this location should highlight.
     * 0 to just point at a single character
     */
    public length: usize,
    public offset: usize,
    /**
     * 1-based line number.
     * Line <= 0 means there is no line and column information.
     */
    public line: i32,
    public column: i32,
  ) {}

  clone(): Location {
    const lineText = this.lineText;
    return new Location(
      kept(this.file),
      kept(this.namespace),
      lineText !== null ? kept(lineText) : null,
      this.length,
      this.offset,
      this.line,
      this.column,
    );
  }

  static default(): Location {
    "use inline";
    return new Location(
      /* file */ NOTHING,
      /* namespace */ letters("file"),
      /* lineText */ null,
      /* length */ 0,
      /* offset */ 0,
      /* line */ 0,
      /* column */ 0,
    );
  }

  /** Writes `at file:line:column` on its own line, under a message of `kind`. Writes nothing if there's no file. */
  writePlace_2<ENABLE_ANSI_COLORS extends Exact<boolean>>(to: Pinned<Buf>, kind: Kind0, enableAnsiColors: ENABLE_ANSI_COLORS): true | null {
    if (this.file.length === 0) return true;
    if (writeBytesWriteStr(to, "\n") === null) return null;
    if (writeNBytes_Appender(to, ch(" "), kindString(kind).length + ": ".length - "at ".length) === null) return null;
    if (
      writeBytesWriteStr(
        to,
        tinted(enableAnsiColors, c => `${c.d}at ${c.r}${c.cyan}${formatted(f => escapeControlCharsFmt_BStr(this.file, f))}${c.r}`),
      ) === null
    )
      return null;
    if (this.line > 0 && this.column > -1) {
      const x = enableAnsiColors
        ? writeBytesWriteStr(to, `\u001b[2m:\u001b[0m\u001b[33m${this.line}\u001b[0m\u001b[2m:\u001b[0m\u001b[33m${this.column}\u001b[0m`)
        : writeBytesWriteStr(to, `:${this.line}:${this.column}`);
      if (x === null) return null;
    } else if (this.line > -1) {
      const x = enableAnsiColors
        ? writeBytesWriteStr(to, `\u001b[2m:\u001b[0m\u001b[33m${this.line}\u001b[0m`)
        : writeBytesWriteStr(to, `:${this.line}`);
      if (x === null) return null;
    }
    return true;
  }

  /** Writes `at file:line:column` on its own line, under a message of `kind`. Writes nothing if there's no file. */
  writePlace<ENABLE_ANSI_COLORS extends Exact<boolean>, U>(
    to: U,
    kind: Kind0,
    enableAnsiColors: ENABLE_ANSI_COLORS,
    writeStr: (asFmt: U, s: string) => true | null,
  ): true | null {
    if (this.file.length === 0) return true;
    if (writeStr(to, "\n") === null) return null;
    if (writeNBytes(to, ch(" "), kindString(kind).length + ": ".length - "at ".length, writeStr) === null) return null;
    if (
      writeStr(
        to,
        tinted(enableAnsiColors, c => `${c.d}at ${c.r}${c.cyan}${formatted(f => escapeControlCharsFmt_BStr(this.file, f))}${c.r}`),
      ) === null
    )
      return null;
    if (this.line > 0 && this.column > -1) {
      const x = enableAnsiColors
        ? writeStr(to, `\u001b[2m:\u001b[0m\u001b[33m${this.line}\u001b[0m\u001b[2m:\u001b[0m\u001b[33m${this.column}\u001b[0m`)
        : writeStr(to, `:${this.line}:${this.column}`);
      if (x === null) return null;
    } else if (this.line > -1) {
      const x = enableAnsiColors ? writeStr(to, `\u001b[2m:\u001b[0m\u001b[33m${this.line}\u001b[0m`) : writeStr(to, `:${this.line}`);
      if (x === null) return null;
    }
    return true;
  }

  /** Writes `at file:line:column` on its own line, under a message of `kind`. Writes nothing if there's no file. */
  writePlaceAim<ENABLE_ANSI_COLORS extends Exact<boolean>>(
    to: Aim<string>,
    kind: Kind0,
    enableAnsiColors: ENABLE_ANSI_COLORS,
  ): true | null {
    if (this.file.length === 0) return true;
    aim<string>(to, aimed<string>(to) + "\n");
    if (writeNBytes_MutString(to, ch(" "), kindString(kind).length + ": ".length - "at ".length) === null) return null;
    aim<string>(
      to,
      aimed<string>(to) +
        tinted(enableAnsiColors, c => `${c.d}at ${c.r}${c.cyan}${formatted(f => escapeControlCharsFmt_BStr(this.file, f))}${c.r}`),
    );
    if (true === null) return null;
    if (this.line > 0 && this.column > -1) {
      aim<string>(
        to,
        aimed<string>(to) +
          tinted(enableAnsiColors, c => `${c.d}:${c.r}${c.yellow}${this.line}${c.r}${c.d}:${c.r}${c.yellow}${this.column}${c.r}`),
      );
      if (true === null) return null;
    } else if (this.line > -1) {
      aim<string>(to, aimed<string>(to) + tinted(enableAnsiColors, c => `${c.d}:${c.r}${c.yellow}${this.line}${c.r}`));
      if (true === null) return null;
    }
    return true;
  }

  /** Writes `at file:line:column` on its own line, under a message of `kind`. Writes nothing if there's no file. */
  writePlaceString<ENABLE_ANSI_COLORS extends Exact<boolean>>(
    to: Ref<string>,
    kind: Kind0,
    enableAnsiColors: ENABLE_ANSI_COLORS,
  ): true | null {
    if (this.file.length === 0) return true;
    to.value = to.value + "\n";
    if (writeNBytes_String(to, ch(" "), kindString(kind).length + ": ".length - "at ".length) === null) return null;
    to.value =
      to.value + tinted(enableAnsiColors, c => `${c.d}at ${c.r}${c.cyan}${formatted(f => escapeControlCharsFmt_BStr(this.file, f))}${c.r}`);
    if (true === null) return null;
    if (this.line > 0 && this.column > -1) {
      to.value =
        to.value + tinted(enableAnsiColors, c => `${c.d}:${c.r}${c.yellow}${this.line}${c.r}${c.d}:${c.r}${c.yellow}${this.column}${c.r}`);
      if (true === null) return null;
    } else if (this.line > -1) {
      to.value = to.value + tinted(enableAnsiColors, c => `${c.d}:${c.r}${c.yellow}${this.line}${c.r}`);
      if (true === null) return null;
    }
    return true;
  }

  /** Writes `at file:line:column` on its own line, under a message of `kind`. Writes nothing if there's no file. */
  writePlace_5<ENABLE_ANSI_COLORS extends Exact<boolean>>(to: Pinned<Buf>, kind: Kind0, enableAnsiColors: ENABLE_ANSI_COLORS): true | null {
    if (this.file.length === 0) return true;
    if (writeBytesWriteStr(to, "\n") === null) return null;
    if (writeNBytes_VecWriter(to, ch(" "), kindString(kind).length + ": ".length - "at ".length) === null) return null;
    if (
      writeBytesWriteStr(
        to,
        tinted(enableAnsiColors, c => `${c.d}at ${c.r}${c.cyan}${formatted(f => escapeControlCharsFmt_BStr(this.file, f))}${c.r}`),
      ) === null
    )
      return null;
    if (this.line > 0 && this.column > -1) {
      const x = enableAnsiColors
        ? writeBytesWriteStr(to, `\u001b[2m:\u001b[0m\u001b[33m${this.line}\u001b[0m\u001b[2m:\u001b[0m\u001b[33m${this.column}\u001b[0m`)
        : writeBytesWriteStr(to, `:${this.line}:${this.column}`);
      if (x === null) return null;
    } else if (this.line > -1) {
      const x = enableAnsiColors
        ? writeBytesWriteStr(to, `\u001b[2m:\u001b[0m\u001b[33m${this.line}\u001b[0m`)
        : writeBytesWriteStr(to, `:${this.line}`);
      if (x === null) return null;
    }
    return true;
  }

  static initOrNull(source: Pinned<Source> | null, r: Range): Location | null {
    return Location.initOrNullImpl(source, r, null);
  }

  /**
   * `initOrNull`, but computing the line/column through a
   * `LineColumnTracker` so repeated diagnostics against the same source
   * don't rescan it from the start for every message.
   */
  static initOrNullTracked(source: Pinned<Source> | null, r: Range, tracker: Pinned<LineColumnTracker>): Location | null {
    return Location.initOrNullImpl(source, r, tracker);
  }

  static initOrNullImpl(source: Pinned<Source> | null, r: Range, tracker: Pinned<LineColumnTracker> | null): Location | null {
    if (source !== null) {
      const file = kept(source.path.text);
      const namespace = kept(source.path.namespace);
      if (r.isEmpty())
        return new Location(file, namespace, /* lineText */ NOTHING, /* length */ 0, /* offset */ 0, /* line */ -1, /* column */ -1);
      const data = tracker !== null ? tracker.errorPosition(source, r.loc) : source.initErrorPosition(r.loc);
      let fullLine = cowDeref_U8s(source.contents).subarray(data.lineStart, data.lineEnd);
      // Window a long line to ~120 bytes around the error. Bounds are
      // BYTE offsets; the gate keeps the original shape (no left trim for
      // an error in the last 80 bytes) so `writeFormat`'s caret aligns.
      const offsetInLine = Math.min(Math.max(clampErrorOffset(cowDeref_U8s(source.contents), r.loc) - data.lineStart, 0), fullLine.length);
      if (fullLine.length > 80 + offsetInLine) {
        let lo: usize = Math.max(offsetInLine - 40, 0);
        let hi: usize = Math.min(offsetInLine + 80, fullLine.length);
        while (lo > 0 && !isUtf8CharBoundary(fullLine[lo])) lo--;
        while (hi < fullLine.length && !isUtf8CharBoundary(fullLine[hi])) hi++;
        fullLine = fullLine.subarray(lo, hi);
      }
      const offset = Math.max(r.loc, 0);
      return new Location(
        file,
        namespace,
        /* lineText */ kept(trimLeft(fullLine, letters("\n\r"))),
        r.len > -1 ? r.len : 1,
        offset,
        usize2loc(data.lineCount),
        usize2loc(data.columnCount),
      );
    }
    return null;
  }
}

export class Data {
  constructor(
    public text: Cow<Bytes, Pinned<Buf>>,
    public location: Location | null,
  ) {}

  clone(): Data {
    const text = this.text;
    const cow: Cow<Bytes, Pinned<Buf>> = text.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: text.value }
      : { kind: CowKind.Owned, value: pinned(Buf.of(text.value.bytes())) };
    const location: Location | null = this.location;
    return new Data(cow, location !== null ? location.clone() : null);
  }

  static default(): Data {
    return new Data({ kind: CowKind.Borrowed, value: NOTHING }, null);
  }

  writeFormat_2<ENABLE_ANSI_COLORS extends Exact<boolean>>(
    to: Pinned<Buf>,
    kind: Kind0,
    redactSensitiveInformation: boolean,
    enableAnsiColors: ENABLE_ANSI_COLORS,
  ): true | null {
    return this.writeLabeled_2(to, kind, kindLabel(kind), redactSensitiveInformation, enableAnsiColors);
  }

  writeFormat<ENABLE_ANSI_COLORS extends Exact<boolean>, U>(
    to: U,
    kind: Kind0,
    redactSensitiveInformation: boolean,
    enableAnsiColors: ENABLE_ANSI_COLORS,
    writeStr: (asFmt: U, s: string) => true | null,
  ): true | null {
    "use inline";
    return this.writeLabeled(to, kind, kindLabel(kind), redactSensitiveInformation, enableAnsiColors, writeStr);
  }

  writeFormatAim<ENABLE_ANSI_COLORS extends Exact<boolean>>(
    to: Aim<string>,
    kind: Kind0,
    redactSensitiveInformation: boolean,
    enableAnsiColors: ENABLE_ANSI_COLORS,
  ): true | null {
    return this.writeLabeledAim(to, kind, kindLabel(kind), redactSensitiveInformation, enableAnsiColors);
  }

  writeFormatString<ENABLE_ANSI_COLORS extends Exact<boolean>>(
    to: Ref<string>,
    kind: Kind0,
    redactSensitiveInformation: boolean,
    enableAnsiColors: ENABLE_ANSI_COLORS,
  ): true | null {
    return this.writeLabeledString(to, kind, kindLabel(kind), redactSensitiveInformation, enableAnsiColors);
  }

  writeFormat_5<ENABLE_ANSI_COLORS extends Exact<boolean>>(
    to: Pinned<Buf>,
    kind: Kind0,
    redactSensitiveInformation: boolean,
    enableAnsiColors: ENABLE_ANSI_COLORS,
  ): true | null {
    return this.writeLabeled_5(to, kind, kindLabel(kind), redactSensitiveInformation, enableAnsiColors);
  }

  /** Laid out like a message of `kind`, under another label. */
  writeLabeled_2<ENABLE_ANSI_COLORS extends Exact<boolean>>(
    to: Pinned<Buf>,
    kind: Kind0,
    label: Label,
    redactSensitiveInformation: boolean,
    enableAnsiColors: ENABLE_ANSI_COLORS,
  ): true | null {
    if (cowDeref_U8s(this.text).length === 0) return true;
    // Local wrapper around `prettyFmt!` so the const-generic
    // `ENABLE_ANSI_COLORS` selects the right compile-time template at each call
    // site (the macro pattern-matches a literal `true`/`false` token).
    const { textColor: messageColor, color: colorName } = label;
    const location = this.location;
    if (location !== null) {
      const lineText_ = location.lineText;
      if (lineText_ !== null) {
        const lineTextRightTrimmed = trimRight(lineText_, letters(" \r\n\t"));
        const lineText = trimLeft(lineTextRightTrimmed, letters("\n\r"));
        // The creator of the location may have included the lines preceding its own line.
        const iterator = split(lineText, letters("\n"));
        const linesBefore = pinned(new Vec<Bytes>());
        for (let next = iterator.next(); next !== null; next = iterator.next()) linesBefore.push(next);
        const bytes = linesBefore.length > 0 ? linesBefore.pop() : null;
        const lineText2 = bytes ?? NOTHING;
        if (location.column > 0 && lineText2.length !== 0) {
          let lineOffsetForSecondLine: usize = widthBefore(lineText2, (location.column - 1) | 0);
          const gutter = i32DigitCount(location.line);
          const from = (location.line - linesBefore.length) | 0;
          const bytess = linesBefore.all();
          const count = bytess.length;
          for (let i = 0; i < count; i++) {
            const line = from + i;
            const text = bytess[i];
            const how = Formatter.with(671088672, gutter, null);
            if (
              writeBytesWriteStr(
                to,
                tinted(enableAnsiColors, c => `${c.d}${how.number(String(line))} | ${c.r}`),
              ) === null
            )
              return null;
            if (
              writeBytesWriteStr(
                to,
                `${displayed(fmtJavascript(printable(text).bytes(), new HighlighterOptions(enableAnsiColors, true, redactSensitiveInformation)))}\n`,
              ) === null
            )
              return null;
          }
          if (location.line > -1) {
            const bold = kind === Kind0.Err || kind === Kind0.Warn;
            // bold the line number for error but dim for the attached note
            if (bold) {
              const x = enableAnsiColors
                ? writeBytesWriteStr(to, `\u001b[1m${location.line} | \u001b[0m`)
                : writeBytesWriteStr(to, `${location.line} | `);
              if (x === null) return null;
            } else {
              const x = enableAnsiColors
                ? writeBytesWriteStr(to, `\u001b[2m${location.line} | \u001b[0m`)
                : writeBytesWriteStr(to, `${location.line} | `);
              if (x === null) return null;
            }
            lineOffsetForSecondLine += i32DigitCount(location.line) + " | ".length;
          }
          if (
            writeBytesWriteStr(
              to,
              `${displayed(fmtJavascript(printable(lineText2).bytes(), new HighlighterOptions(enableAnsiColors, true, redactSensitiveInformation)))}\n`,
            ) === null
          )
            return null;
          if (writeNBytes_Appender(to, ch(" "), lineOffsetForSecondLine) === null) return null;
          if (enableAnsiColors) {
            if (writeBytesWriteStr(to, messageColor) === null) return null;
            if (writeBytesWriteStr(to, colorName) === null) return null;
            // always bold the ^
            if (writeBytesWriteStr(to, ANSI_BOLD) === null) return null;
            if (appenderWriteChar(to, ch("^")) === null) return null;
            if (writeBytesWriteStr(to, "\u001b[0m\n") === null) return null;
          } else {
            if (writeBytesWriteStr(to, "^\n") === null) return null;
          }
        }
      }
    }
    if (enableAnsiColors) {
      if (writeBytesWriteStr(to, colorName) === null) return null;
    }
    if (writeBytesWriteStr(to, asUtf8(label.word)) === null) return null;
    const x = enableAnsiColors ? writeBytesWriteStr(to, "\u001b[0m\u001b[2m: \u001b[0m") : writeBytesWriteStr(to, ": ");
    if (x === null) return null;
    if (enableAnsiColors) {
      if (writeBytesWriteStr(to, messageColor) === null) return null;
    }
    const x2 = enableAnsiColors
      ? writeBytesWriteStr(to, `${asUtf8(cowDeref_U8s(this.text))}\u001b[0m`)
      : writeBytesWriteStr(to, asUtf8(cowDeref_U8s(this.text)));
    if (x2 === null) return null;
    const location2 = this.location;
    if (location2 !== null) {
      if (location2.writePlace_2(to, kind, enableAnsiColors) === null) return null;
    }
    return true;
  }

  /** Laid out like a message of `kind`, under another label. */
  writeLabeled<ENABLE_ANSI_COLORS extends Exact<boolean>, U>(
    to: U,
    kind: Kind0,
    label: Label,
    redactSensitiveInformation: boolean,
    enableAnsiColors: ENABLE_ANSI_COLORS,
    writeStr: (asFmt: U, s: string) => true | null,
  ): true | null {
    if (cowDeref_U8s(this.text).length === 0) return true;
    // Local wrapper around `prettyFmt!` so the const-generic
    // `ENABLE_ANSI_COLORS` selects the right compile-time template at each call
    // site (the macro pattern-matches a literal `true`/`false` token).
    const { textColor: messageColor, color: colorName } = label;
    const location = this.location;
    if (location !== null) {
      const lineText_ = location.lineText;
      if (lineText_ !== null) {
        const lineTextRightTrimmed = trimRight(lineText_, letters(" \r\n\t"));
        const lineText = trimLeft(lineTextRightTrimmed, letters("\n\r"));
        // The creator of the location may have included the lines preceding its own line.
        const iterator = split(lineText, letters("\n"));
        const linesBefore = pinned(new Vec<Bytes>());
        for (let next = iterator.next(); next !== null; next = iterator.next()) linesBefore.push(next);
        const bytes = linesBefore.length > 0 ? linesBefore.pop() : null;
        const lineText2 = bytes ?? NOTHING;
        if (location.column > 0 && lineText2.length !== 0) {
          let lineOffsetForSecondLine: usize = widthBefore(lineText2, (location.column - 1) | 0);
          const gutter = i32DigitCount(location.line);
          const from = (location.line - linesBefore.length) | 0;
          const bytess = linesBefore.all();
          const count = bytess.length;
          for (let i = 0; i < count; i++) {
            const line = from + i;
            const text = bytess[i];
            const how = Formatter.with(671088672, gutter, null);
            if (
              writeStr(
                to,
                tinted(enableAnsiColors, c => `${c.d}${how.number(String(line))} | ${c.r}`),
              ) === null
            )
              return null;
            if (
              writeStr(
                to,
                `${displayed(fmtJavascript(printable(text).bytes(), new HighlighterOptions(enableAnsiColors, true, redactSensitiveInformation)))}\n`,
              ) === null
            )
              return null;
          }
          if (location.line > -1) {
            const bold = kind === Kind0.Err || kind === Kind0.Warn;
            // bold the line number for error but dim for the attached note
            if (bold) {
              const x = enableAnsiColors ? writeStr(to, `\u001b[1m${location.line} | \u001b[0m`) : writeStr(to, `${location.line} | `);
              if (x === null) return null;
            } else {
              const x = enableAnsiColors ? writeStr(to, `\u001b[2m${location.line} | \u001b[0m`) : writeStr(to, `${location.line} | `);
              if (x === null) return null;
            }
            lineOffsetForSecondLine += i32DigitCount(location.line) + " | ".length;
          }
          if (
            writeStr(
              to,
              `${displayed(fmtJavascript(printable(lineText2).bytes(), new HighlighterOptions(enableAnsiColors, true, redactSensitiveInformation)))}\n`,
            ) === null
          )
            return null;
          if (writeNBytes(to, ch(" "), lineOffsetForSecondLine, writeStr) === null) return null;
          if (enableAnsiColors) {
            if (writeStr(to, messageColor) === null) return null;
            if (writeStr(to, colorName) === null) return null;
            // always bold the ^
            if (writeStr(to, ANSI_BOLD) === null) return null;
            if (writeStr(to, utf8Of(ch("^"))) === null) return null;
            if (writeStr(to, "\u001b[0m\n") === null) return null;
          } else {
            if (writeStr(to, "^\n") === null) return null;
          }
        }
      }
    }
    if (enableAnsiColors) {
      if (writeStr(to, colorName) === null) return null;
    }
    if (writeStr(to, asUtf8(label.word)) === null) return null;
    const x = enableAnsiColors ? writeStr(to, "\u001b[0m\u001b[2m: \u001b[0m") : writeStr(to, ": ");
    if (x === null) return null;
    if (enableAnsiColors) {
      if (writeStr(to, messageColor) === null) return null;
    }
    const x2 = enableAnsiColors
      ? writeStr(to, `${asUtf8(cowDeref_U8s(this.text))}\u001b[0m`)
      : writeStr(to, asUtf8(cowDeref_U8s(this.text)));
    if (x2 === null) return null;
    const location2 = this.location;
    if (location2 !== null) {
      if (location2.writePlace(to, kind, enableAnsiColors, writeStr) === null) return null;
    }
    return true;
  }

  /** Laid out like a message of `kind`, under another label. */
  writeLabeledAim<ENABLE_ANSI_COLORS extends Exact<boolean>>(
    to: Aim<string>,
    kind: Kind0,
    label: Label,
    redactSensitiveInformation: boolean,
    enableAnsiColors: ENABLE_ANSI_COLORS,
  ): true | null {
    if (cowDeref_U8s(this.text).length === 0) return true;
    // Local wrapper around `prettyFmt!` so the const-generic
    // `ENABLE_ANSI_COLORS` selects the right compile-time template at each call
    // site (the macro pattern-matches a literal `true`/`false` token).
    const { textColor: messageColor, color: colorName } = label;
    const location = this.location;
    if (location !== null) {
      const lineText_ = location.lineText;
      if (lineText_ !== null) {
        const lineTextRightTrimmed = trimRight(lineText_, letters(" \r\n\t"));
        const lineText = trimLeft(lineTextRightTrimmed, letters("\n\r"));
        // The creator of the location may have included the lines preceding its own line.
        const iterator = split(lineText, letters("\n"));
        const linesBefore = pinned(new Vec<Bytes>());
        for (let next = iterator.next(); next !== null; next = iterator.next()) linesBefore.push(next);
        const bytes = linesBefore.length > 0 ? linesBefore.pop() : null;
        const lineText2 = bytes ?? NOTHING;
        if (location.column > 0 && lineText2.length !== 0) {
          let lineOffsetForSecondLine: usize = widthBefore(lineText2, (location.column - 1) | 0);
          const gutter = i32DigitCount(location.line);
          const from = (location.line - linesBefore.length) | 0;
          const bytess = linesBefore.all();
          const count = bytess.length;
          for (let i = 0; i < count; i++) {
            const line = from + i;
            const text = bytess[i];
            const how = Formatter.with(671088672, gutter, null);
            aim<string>(to, aimed<string>(to) + tinted(enableAnsiColors, c => `${c.d}${how.number(String(line))} | ${c.r}`));
            if (true === null) return null;
            aim<string>(
              to,
              aimed<string>(to) +
                `${displayed(fmtJavascript(printable(text).bytes(), new HighlighterOptions(enableAnsiColors, true, redactSensitiveInformation)))}\n`,
            );
          }
          if (location.line > -1) {
            const bold = kind === Kind0.Err || kind === Kind0.Warn;
            // bold the line number for error but dim for the attached note
            if (bold) {
              aim<string>(to, aimed<string>(to) + tinted(enableAnsiColors, c => `${c.b}${location.line} | ${c.r}`));
              if (true === null) return null;
            } else {
              aim<string>(to, aimed<string>(to) + tinted(enableAnsiColors, c => `${c.d}${location.line} | ${c.r}`));
              if (true === null) return null;
            }
            lineOffsetForSecondLine += i32DigitCount(location.line) + " | ".length;
          }
          aim<string>(
            to,
            aimed<string>(to) +
              `${displayed(fmtJavascript(printable(lineText2).bytes(), new HighlighterOptions(enableAnsiColors, true, redactSensitiveInformation)))}\n`,
          );
          if (writeNBytes_MutString(to, ch(" "), lineOffsetForSecondLine) === null) return null;
          if (enableAnsiColors) {
            aim<string>(to, aimed<string>(to) + messageColor);
            aim<string>(to, aimed<string>(to) + colorName);
            // always bold the ^
            aim<string>(to, aimed<string>(to) + ANSI_BOLD);
            aim<string>(to, aimed<string>(to) + utf8Of(ch("^")));
            aim<string>(to, aimed<string>(to) + "\u001b[0m\n");
          } else {
            aim<string>(to, aimed<string>(to) + "^\n");
          }
        }
      }
    }
    if (enableAnsiColors) aim<string>(to, aimed<string>(to) + colorName);
    aim<string>(to, aimed<string>(to) + asUtf8(label.word));
    aim<string>(to, aimed<string>(to) + tinted(enableAnsiColors, c => `${c.r}${c.d}: ${c.r}`));
    if (true === null) return null;
    if (enableAnsiColors) aim<string>(to, aimed<string>(to) + messageColor);
    aim<string>(to, aimed<string>(to) + tinted(enableAnsiColors, c => `${asUtf8(cowDeref_U8s(this.text))}${c.r}`));
    if (true === null) return null;
    const location2 = this.location;
    if (location2 !== null) {
      if (location2.writePlaceAim(to, kind, enableAnsiColors) === null) return null;
    }
    return true;
  }

  /** Laid out like a message of `kind`, under another label. */
  writeLabeledString<ENABLE_ANSI_COLORS extends Exact<boolean>>(
    to: Ref<string>,
    kind: Kind0,
    label: Label,
    redactSensitiveInformation: boolean,
    enableAnsiColors: ENABLE_ANSI_COLORS,
  ): true | null {
    if (cowDeref_U8s(this.text).length === 0) return true;
    // Local wrapper around `prettyFmt!` so the const-generic
    // `ENABLE_ANSI_COLORS` selects the right compile-time template at each call
    // site (the macro pattern-matches a literal `true`/`false` token).
    const { textColor: messageColor, color: colorName } = label;
    const location = this.location;
    if (location !== null) {
      const lineText_ = location.lineText;
      if (lineText_ !== null) {
        const lineTextRightTrimmed = trimRight(lineText_, letters(" \r\n\t"));
        const lineText = trimLeft(lineTextRightTrimmed, letters("\n\r"));
        // The creator of the location may have included the lines preceding its own line.
        const iterator = split(lineText, letters("\n"));
        const linesBefore = pinned(new Vec<Bytes>());
        for (let next = iterator.next(); next !== null; next = iterator.next()) linesBefore.push(next);
        const bytes = linesBefore.length > 0 ? linesBefore.pop() : null;
        const lineText2 = bytes ?? NOTHING;
        if (location.column > 0 && lineText2.length !== 0) {
          let lineOffsetForSecondLine: usize = widthBefore(lineText2, (location.column - 1) | 0);
          const gutter = i32DigitCount(location.line);
          const from = (location.line - linesBefore.length) | 0;
          const bytess = linesBefore.all();
          const count = bytess.length;
          for (let i = 0; i < count; i++) {
            const line = from + i;
            const text = bytess[i];
            const how = Formatter.with(671088672, gutter, null);
            to.value = to.value + tinted(enableAnsiColors, c => `${c.d}${how.number(String(line))} | ${c.r}`);
            if (true === null) return null;
            to.value =
              to.value +
              `${displayed(fmtJavascript(printable(text).bytes(), new HighlighterOptions(enableAnsiColors, true, redactSensitiveInformation)))}\n`;
          }
          if (location.line > -1) {
            const bold = kind === Kind0.Err || kind === Kind0.Warn;
            // bold the line number for error but dim for the attached note
            if (bold) {
              to.value = to.value + tinted(enableAnsiColors, c => `${c.b}${location.line} | ${c.r}`);
              if (true === null) return null;
            } else {
              to.value = to.value + tinted(enableAnsiColors, c => `${c.d}${location.line} | ${c.r}`);
              if (true === null) return null;
            }
            lineOffsetForSecondLine += i32DigitCount(location.line) + " | ".length;
          }
          to.value =
            to.value +
            `${displayed(fmtJavascript(printable(lineText2).bytes(), new HighlighterOptions(enableAnsiColors, true, redactSensitiveInformation)))}\n`;
          if (writeNBytes_String(to, ch(" "), lineOffsetForSecondLine) === null) return null;
          if (enableAnsiColors) {
            to.value = to.value + messageColor;
            to.value = to.value + colorName;
            // always bold the ^
            to.value = to.value + ANSI_BOLD;
            to.value = to.value + utf8Of(ch("^"));
            to.value = to.value + "\u001b[0m\n";
          } else {
            to.value = to.value + "^\n";
          }
        }
      }
    }
    if (enableAnsiColors) to.value = to.value + colorName;
    to.value = to.value + `${asUtf8(label.word)}`;
    to.value = to.value + tinted(enableAnsiColors, c => `${c.r}${c.d}: ${c.r}`);
    if (true === null) return null;
    if (enableAnsiColors) to.value = to.value + messageColor;
    to.value = to.value + tinted(enableAnsiColors, c => `${asUtf8(cowDeref_U8s(this.text))}${c.r}`);
    if (true === null) return null;
    const location2 = this.location;
    if (location2 !== null) {
      if (location2.writePlaceString(to, kind, enableAnsiColors) === null) return null;
    }
    return true;
  }

  /** Laid out like a message of `kind`, under another label. */
  writeLabeled_5<ENABLE_ANSI_COLORS extends Exact<boolean>>(
    to: Pinned<Buf>,
    kind: Kind0,
    label: Label,
    redactSensitiveInformation: boolean,
    enableAnsiColors: ENABLE_ANSI_COLORS,
  ): true | null {
    if (cowDeref_U8s(this.text).length === 0) return true;
    // Local wrapper around `prettyFmt!` so the const-generic
    // `ENABLE_ANSI_COLORS` selects the right compile-time template at each call
    // site (the macro pattern-matches a literal `true`/`false` token).
    const { textColor: messageColor, color: colorName } = label;
    const location = this.location;
    if (location !== null) {
      const lineText_ = location.lineText;
      if (lineText_ !== null) {
        const lineTextRightTrimmed = trimRight(lineText_, letters(" \r\n\t"));
        const lineText = trimLeft(lineTextRightTrimmed, letters("\n\r"));
        // The creator of the location may have included the lines preceding its own line.
        const iterator = split(lineText, letters("\n"));
        const linesBefore = pinned(new Vec<Bytes>());
        for (let next = iterator.next(); next !== null; next = iterator.next()) linesBefore.push(next);
        const bytes = linesBefore.length > 0 ? linesBefore.pop() : null;
        const lineText2 = bytes ?? NOTHING;
        if (location.column > 0 && lineText2.length !== 0) {
          let lineOffsetForSecondLine: usize = widthBefore(lineText2, (location.column - 1) | 0);
          const gutter = i32DigitCount(location.line);
          const from = (location.line - linesBefore.length) | 0;
          const bytess = linesBefore.all();
          const count = bytess.length;
          for (let i = 0; i < count; i++) {
            const line = from + i;
            const text = bytess[i];
            const how = Formatter.with(671088672, gutter, null);
            if (
              writeBytesWriteStr(
                to,
                tinted(enableAnsiColors, c => `${c.d}${how.number(String(line))} | ${c.r}`),
              ) === null
            )
              return null;
            if (
              writeBytesWriteStr(
                to,
                `${displayed(fmtJavascript(printable(text).bytes(), new HighlighterOptions(enableAnsiColors, true, redactSensitiveInformation)))}\n`,
              ) === null
            )
              return null;
          }
          if (location.line > -1) {
            const bold = kind === Kind0.Err || kind === Kind0.Warn;
            // bold the line number for error but dim for the attached note
            if (bold) {
              const x = enableAnsiColors
                ? writeBytesWriteStr(to, `\u001b[1m${location.line} | \u001b[0m`)
                : writeBytesWriteStr(to, `${location.line} | `);
              if (x === null) return null;
            } else {
              const x = enableAnsiColors
                ? writeBytesWriteStr(to, `\u001b[2m${location.line} | \u001b[0m`)
                : writeBytesWriteStr(to, `${location.line} | `);
              if (x === null) return null;
            }
            lineOffsetForSecondLine += i32DigitCount(location.line) + " | ".length;
          }
          if (
            writeBytesWriteStr(
              to,
              `${displayed(fmtJavascript(printable(lineText2).bytes(), new HighlighterOptions(enableAnsiColors, true, redactSensitiveInformation)))}\n`,
            ) === null
          )
            return null;
          if (writeNBytes_VecWriter(to, ch(" "), lineOffsetForSecondLine) === null) return null;
          if (enableAnsiColors) {
            if (writeBytesWriteStr(to, messageColor) === null) return null;
            if (writeBytesWriteStr(to, colorName) === null) return null;
            // always bold the ^
            if (writeBytesWriteStr(to, ANSI_BOLD) === null) return null;
            if (writeBytesWriteStr(to, utf8Of(ch("^"))) === null) return null;
            if (writeBytesWriteStr(to, "\u001b[0m\n") === null) return null;
          } else {
            if (writeBytesWriteStr(to, "^\n") === null) return null;
          }
        }
      }
    }
    if (enableAnsiColors) {
      if (writeBytesWriteStr(to, colorName) === null) return null;
    }
    if (writeBytesWriteStr(to, asUtf8(label.word)) === null) return null;
    const x = enableAnsiColors ? writeBytesWriteStr(to, "\u001b[0m\u001b[2m: \u001b[0m") : writeBytesWriteStr(to, ": ");
    if (x === null) return null;
    if (enableAnsiColors) {
      if (writeBytesWriteStr(to, messageColor) === null) return null;
    }
    const x2 = enableAnsiColors
      ? writeBytesWriteStr(to, `${asUtf8(cowDeref_U8s(this.text))}\u001b[0m`)
      : writeBytesWriteStr(to, asUtf8(cowDeref_U8s(this.text)));
    if (x2 === null) return null;
    const location2 = this.location;
    if (location2 !== null) {
      if (location2.writePlace_5(to, kind, enableAnsiColors) === null) return null;
    }
    return true;
  }
}

/**
 * Returns a source line as it is shown in a diagnostic: control characters other than tabs are
 * written as escape sequences such as `\x1b`.
 */
function printable(line: Bytes): Buf {
  const printed = pinned(new Buf(line.length));
  // NUL bytes are copied through unescaped because a terminal ignores them.
  const iterator = split(line, letters("\u0000"));
  let count = 0;
  for (let part = iterator.iteratorNext(); part !== null; part = iterator.iteratorNext()) {
    const i = count++;
    if (i > 0) printed.push(0);
    const part2 = part;
    printed.addText(formatted(f => escapeControlCharsMultilineFmt(part2, f)));
  }
  return printed.moved();
}

/**
 * Width in terminal columns of the first `units` UTF-16 code units of `line`, as `printable`
 * renders them. A tab counts as one column.
 */
function widthBefore(line: Bytes, units: usize): usize {
  const before = line.subarray(0, wtf8OffsetOfUtf16Index(line, units >>> 0));
  const pastTheEnd = Math.max(units - wtf8LenUtf16(before), 0);
  const before2 = pinned(printable(before));
  if (isAllAscii(line)) return before2.length + pastTheEnd;
  // The width of a tab is 0 there.
  const tabs = immutableCountChar(before2.bytes(), 9);
  return widthOfUtf8(before2.bytes()) + tabs + pastTheEnd;
}

function writeNBytes_Appender(to: Pinned<Buf>, b: u8, n: usize): true | null {
  for (let i = 0; i < n; i++) if (appenderWriteChar(to, b) === null) return null;
  return true;
}

function writeNBytes<U>(to: U, b: u8, n: usize, writeStr: (asFmt: U, s: string) => true | null): true | null {
  for (let i = 0; i < n; i++) if (writeStr(to, utf8Of(b)) === null) return null;
  return true;
}

function writeNBytes_MutString(to: Aim<string>, b: u8, n: usize): true | null {
  "use inline";
  for (let i = 0; i < n; i++) aim<string>(to, aimed<string>(to) + utf8Of(b));
  return true;
}

function writeNBytes_String(to: Ref<string>, b: u8, n: usize): true | null {
  "use inline";
  for (let i = 0; i < n; i++) to.value = to.value + utf8Of(b);
  return true;
}

function writeNBytes_VecWriter(to: Pinned<Buf>, b: u8, n: usize): true | null {
  "use inline";
  for (let i = 0; i < n; i++) if (writeBytesWriteStr(to, utf8Of(b)) === null) return null;
  return true;
}

type BabyString = u32;

function newBabyString(offset: u16, len: u16): BabyString {
  "use inline";
  // LSB-first packing: offset = low 16 bits, len = high 16.
  return (offset | (len << 16)) >>> 0;
}

function babyStringLen(self: BabyString): u16 {
  return self >>> 16;
}

/**
 * Locates `substring` inside `container` (the string later passed to
 * `BabyString.slice`) and records its offset and length.
 */
export function babyStringIn(container: Bytes, substring: Bytes): BabyString {
  "use inline";
  // Not found for `import ""`, or for a non-UTF-8 specifier that was formatted lossily.
  const off = indexOf(container, substring);
  if (off === null) return newBabyString(0, 0);
  // @truncate
  return newBabyString(off & 0xffff, substring.length & 0xffff);
}

export function babyStringSlice(self: BabyString, container: Bytes): Bytes {
  "use inline";
  const off = self & 0xffff;
  return container.subarray(off, off + babyStringLen(self));
}

export class Msg {
  constructor(
    public kind: Kind0,
    public data: Data,
    public metadata: Metadata,
    public notes: Lasting<Data[]>,
    public redactSensitiveInformation: boolean,
  ) {}

  clone(): Msg {
    return new Msg(
      this.kind,
      this.data.clone(),
      this.metadata,
      this.notes.map(x => x.clone()),
      this.redactSensitiveInformation,
    );
  }

  writeFormat_2<ENABLE_ANSI_COLORS extends Exact<boolean>>(to: Pinned<Buf>, enableAnsiColors: ENABLE_ANSI_COLORS): true | null {
    if (this.data.writeFormat_2(to, this.kind, this.redactSensitiveInformation, enableAnsiColors) === null) return null;
    if (this.notes.length !== 0) {
      if (writeBytesWriteStr(to, "\n") === null) return null;
    }
    for (const note of this.notes) {
      if (writeBytesWriteStr(to, "\n") === null) return null;
      if (note.writeFormat_2(to, Kind0.Note, this.redactSensitiveInformation, enableAnsiColors) === null) return null;
    }
    return true;
  }

  writeFormat<ENABLE_ANSI_COLORS extends Exact<boolean>, U>(
    to: U,
    enableAnsiColors: ENABLE_ANSI_COLORS,
    writeStr: (asFmt: U, s: string) => true | null,
  ): true | null {
    if (this.data.writeFormat(to, this.kind, this.redactSensitiveInformation, enableAnsiColors, writeStr) === null) return null;
    if (this.notes.length !== 0) {
      if (writeStr(to, "\n") === null) return null;
    }
    for (const note of this.notes) {
      if (writeStr(to, "\n") === null) return null;
      if (note.writeFormat(to, Kind0.Note, this.redactSensitiveInformation, enableAnsiColors, writeStr) === null) return null;
    }
    return true;
  }

  writeFormatAim<ENABLE_ANSI_COLORS extends Exact<boolean>>(to: Aim<string>, enableAnsiColors: ENABLE_ANSI_COLORS): true | null {
    if (this.data.writeFormatAim(to, this.kind, this.redactSensitiveInformation, enableAnsiColors) === null) return null;
    if (this.notes.length !== 0) aim<string>(to, aimed<string>(to) + "\n");
    for (const note of this.notes) {
      aim<string>(to, aimed<string>(to) + "\n");
      if (note.writeFormatAim(to, Kind0.Note, this.redactSensitiveInformation, enableAnsiColors) === null) return null;
    }
    return true;
  }

  writeFormatString<ENABLE_ANSI_COLORS extends Exact<boolean>>(to: Ref<string>, enableAnsiColors: ENABLE_ANSI_COLORS): true | null {
    if (this.data.writeFormatString(to, this.kind, this.redactSensitiveInformation, enableAnsiColors) === null) return null;
    if (this.notes.length !== 0) to.value = to.value + "\n";
    for (const note of this.notes) {
      to.value = to.value + "\n";
      if (note.writeFormatString(to, Kind0.Note, this.redactSensitiveInformation, enableAnsiColors) === null) return null;
    }
    return true;
  }

  writeFormat_5<ENABLE_ANSI_COLORS extends Exact<boolean>>(to: Pinned<Buf>, enableAnsiColors: ENABLE_ANSI_COLORS): true | null {
    if (this.data.writeFormat_5(to, this.kind, this.redactSensitiveInformation, enableAnsiColors) === null) return null;
    if (this.notes.length !== 0) {
      if (writeBytesWriteStr(to, "\n") === null) return null;
    }
    for (const note of this.notes) {
      if (writeBytesWriteStr(to, "\n") === null) return null;
      if (note.writeFormat_5(to, Kind0.Note, this.redactSensitiveInformation, enableAnsiColors) === null) return null;
    }
    return true;
  }
}

export const enum MetadataKind {
  Build,
  Resolve,
  /** An error of TypeScript's, by its code: `TS2322`. */
  TypeScript,
}
export type Metadata =
  | { readonly kind: MetadataKind.Build }
  | { readonly kind: MetadataKind.Resolve; readonly value: MetadataResolve }
  | { readonly kind: MetadataKind.TypeScript };

export class MetadataResolve implements Value {
  constructor(
    readonly specifier: BabyString,
    readonly importKind: ImportKind,
  ) {}
}

export class Range implements Value {
  constructor(
    readonly loc: Loc,
    readonly len: i32,
  ) {}

  withLen(value: i32): Range {
    "use inline";
    return new Range(this.loc, value);
  }

  withLoc(value: Loc): Range {
    "use inline";
    return new Range(value, this.len);
  }

  static default(): Range {
    return new Range(LOC_EMPTY, 0);
  }

  isEmpty(): boolean {
    "use inline";
    return this.len === 0 && this.loc === LOC_EMPTY;
  }

  end(): Loc {
    return (this.loc + this.len) | 0;
  }

  endI(): usize {
    "use inline";
    // Saturates negatives to 0.
    return Math.max((this.loc + this.len) | 0, 0);
  }
}

/**
 * Was `rangeOfIdentifier`.
 * Moved into logger to break logger→js_parser. Includes the full Unicode
 * `isIdentifierStart/Continue` tables (via `identifier`) and
 * `\u{...}` escape skipping.
 */
function rangeOfIdentifier(contents: Bytes, loc: Loc): Range {
  if (loc < 0 || usizeOfInt(loc) >= contents.length) return RANGE_NONE;
  const text = contents.subarray(usizeOfInt(loc));
  let r: Range = new Range(loc, 0);
  if (text.length === 0) return r;
  const end = text.length >>> 0;
  const iter = NewCodePointIterator.init(text);
  let cursor = Cursor.default();
  const ref = new Ref<Cursor>(cursor);
  const result = iter.next(ref);
  cursor = ref.value;
  if (!result) return r;
  // Handle private names
  if (cursor.c === 35) {
    const ref = new Ref<Cursor>(cursor);
    const result = iter.next(ref);
    cursor = ref.value;
    if (!result) {
      r = r.withLen(1);
      return r;
    }
  }
  const skipBracketedEscape = (cursor: Ref<Cursor>): void => {
    // Skip over bracketed unicode escapes such as "\u{10000}". The cursor is
    // positioned on a `\`; advance `cursor.i` one past the closing `}` and
    // zero `cursor.width` so the next decode starts exactly there (the manual
    // advance already consumed the backslash's width — leaving `width` set
    // would skip the byte after `}`).
    if ((cursor.value.i + 2) >>> 0 < end && text[cursor.value.i + 1] === ch("u") && text[cursor.value.i + 2] === ch("{")) {
      cursor.value = cursor.value.withI((cursor.value.i + 2) >>> 0);
      while (cursor.value.i < end) {
        if (text[cursor.value.i] === ch("}")) {
          cursor.value = cursor.value.withI((cursor.value.i + 1) >>> 0);
          break;
        }
        cursor.value = cursor.value.withI((cursor.value.i + 1) >>> 0);
      }
      cursor.value = cursor.value.withWidth(0);
      return;
    }
  };
  if (isIdentifierStart(cursor.c) || cursor.c === 92) {
    // An identifier may *start* with an escape (e.g. `\u{61}bc`); skip it
    // here too, or the loop below reads the `u`/`{` as ordinary codepoints
    // and truncates the range at the `{`.
    if (cursor.c === 92) {
      const ref = new Ref<Cursor>(cursor);
      skipBracketedEscape(ref);
      cursor = ref.value;
    }
    for (;;) {
      const ref = new Ref<Cursor>(cursor);
      const result = iter.next(ref);
      cursor = ref.value;
      if (!result) break;
      if (cursor.c === 92) {
        const ref = new Ref<Cursor>(cursor);
        skipBracketedEscape(ref);
        cursor = ref.value;
      } else if (!isIdentifierContinue(cursor.c)) {
        r = r.withLen(cursor.i);
        return r;
      }
    }
    // EOF inside the identifier: the cursor holds the *start* offset and
    // width of the last codepoint read — include that codepoint.
    const x = (cursor.i + cursor.width) >>> 0;
    r = r.withLen(x);
  }
  return r;
}

export const RANGE_NONE: Range = new Range(LOC_EMPTY, 0);

/** Deprecated: use `NONE` */
export const RANGE_None: Range = RANGE_NONE;

export class Log {
  constructor(
    public warnings: u32,
    public errors: u32,
    public msgs: Pinned<Vec<Msg>>,
    public level: Level,
    /**
     * Incremental line/column scanner for the messages this log creates, so
     * a flood of diagnostics against one source doesn't rescan it from byte
     * 0 for every message; see `LineColumnTracker`. Boxed and allocated
     * lazily by the first located diagnostic: most logs never report
     * anything, and `Log` is embedded by value in types that are sensitive
     * to its size (e.g. `TaskError` in the isolated installer).
     */
    public lineColumnTracker: Pinned<LineColumnTracker> | null,
  ) {}

  become(other: Log): void {
    this.warnings = other.warnings;
    this.errors = other.errors;
    this.msgs = other.msgs;
    this.level = other.level;
    this.lineColumnTracker = other.lineColumnTracker;
  }

  moved(): Log {
    return new Log(this.warnings, this.errors, this.msgs, this.level, this.lineColumnTracker);
  }

  static default(): Log {
    return Log.default2();
  }

  static default2(): Log {
    "use inline";
    return new Log(/* warnings */ 0, /* errors */ 0, new Vec<Msg>(), Level.Warn, /* lineColumnTracker */ null);
  }

  /**
   * `rangeData`, but with the line/column computed through this log's
   * `LineColumnTracker` so successive diagnostics against the same
   * source resume the previous scan instead of restarting from byte 0.
   */
  trackedRangeData<U extends IntoTextIntoText>(source: Pinned<Source> | null, r: Range, text: U): Data {
    let location: Location | null;
    if (source !== null) {
      if (this.lineColumnTracker === null) this.lineColumnTracker = LineColumnTracker.default();
      location = Location.initOrNullTracked(source, r, this.lineColumnTracker);
    } else {
      location = Location.initOrNull(source, r);
    }
    return new Data(intoTextIntoText(text), location);
  }

  hasErrors(): boolean {
    return this.errors > 0;
  }

  reset(): void {
    "use inline";
    this.msgs.length = 0;
    this.warnings = 0;
    this.errors = 0;
    // Drop the per-source scan cache with the messages it was built for;
    // its identity check is pointer-based, so don't let it outlive the
    // logical reuse boundary.
    this.lineColumnTracker = null;
  }

  hasAny(): boolean {
    "use inline";
    return (this.warnings + this.errors) >>> 0 > 0;
  }

  static init(): Log {
    "use inline";
    const level = DEFAULT_LOG_LEVEL.value;
    return new Log(/* warnings */ 0, /* errors */ 0, new Vec<Msg>(), level, /* lineColumnTracker */ null);
  }

  /** Alias of `Log.init`. */
  static new(): Log {
    return Log.init();
  }

  addDebugFmt(source: Pinned<Source> | null, l: Loc, args: string): void {
    if (!kindShouldPrint(Kind0.Debug, this.level)) return;
    const text = allocPrint(args);
    this.addFormattedMsg(Kind0.Debug, source, new Range(l, 0), text, [], false);
  }

  clearAndFree(): void {
    "use inline";
    this.msgs.length = 0;
    // self.warnings = 0;
    // self.errors = 0;
    // See `reset` — the scan cache goes with the messages.
    this.lineColumnTracker = null;
  }

  /**
   * Shared, non-generic tail for the `add*Fmt` family. The public wrappers
   * are `inline` and only do the per-call-site formatting; the
   * rest (counter bump, rangeData, cloneLineText, addMsg) lives here so it
   * isn't re-stamped for every distinct format string. ~165 callers of
   * `addErrorFmt` alone used to duplicate this body.
   */
  addFormattedMsg(
    kind: Kind0,
    source: Pinned<Source> | null,
    r: Range,
    text: Cow<Bytes, Pinned<Buf>>,
    notes: Lasting<Data[]>,
    redactSensitiveInformation: boolean,
  ): void {
    "use cold";
    if (kind === Kind0.Err) this.errors = (this.errors + 1) >>> 0;
    else if (kind === Kind0.Warn) this.warnings = (this.warnings + 1) >>> 0;
    const data = this.trackedRangeData(source, r, text);
    this.addMsg(new Msg(kind, data, { kind: MetadataKind.Build }, notes, redactSensitiveInformation));
  }

  addResolveError(
    source: Pinned<Source> | null,
    r: Range,
    args: string,
    specifierArg: Bytes,
    importKind: ImportKind,
    err: AstErrorError,
  ): void {
    "use cold";
    const text = allocPrint(args);
    // TODO: fix this. this is stupid, the specifier should be returned by
    // `allocPrint`. `fmt::Arguments` is opaque, so callers must pass
    // `specifierArg` explicitly.
    const specifier = babyStringIn(cowDeref_U8s(text), specifierArg);
    this.errors = (this.errors + 1) >>> 0;
    const data = this.trackedRangeData(source, r, text);
    const msg = new Msg(
      Kind0.Err,
      data,
      { kind: MetadataKind.Resolve, value: new MetadataResolve(specifier, importKind) },
      /* notes */ [],
      /* redactSensitiveInformation */ false,
    );
    this.addMsg(msg);
  }

  addResolveErrorWithTextDupe(source: Pinned<Source> | null, r: Range, args: string, specifierArg: Bytes, importKind: ImportKind): void {
    "use cold";
    this.addResolveError(source, r, args, specifierArg, importKind, { kind: ErrorKind.ModuleNotFound });
  }

  addRangeError(source: Pinned<Source> | null, r: Range, text: Bytes): void {
    "use cold";
    this.errors = (this.errors + 1) >>> 0;
    const data = this.trackedRangeData(source, r, text);
    this.addMsg(new Msg(Kind0.Err, data, { kind: MetadataKind.Build }, /* notes */ [], /* redactSensitiveInformation */ false));
  }

  addRangeErrorFmt(source: Pinned<Source> | null, r: Range, args: string): void {
    "use inline";
    const text = allocPrint(args);
    this.addFormattedMsg(Kind0.Err, source, r, text, [], false);
  }

  addRangeErrorFmtWithNotes(source: Pinned<Source> | null, r: Range, notes: Lasting<Data[]>, args: string): void {
    "use inline";
    const text = allocPrint(args);
    this.addFormattedMsg(Kind0.Err, source, r, text, notes, false);
  }

  addErrorFmt<U extends Pinned<Source> | null>(source: U, l: Loc, args: string): void {
    const text = allocPrint(args);
    this.addFormattedMsg(Kind0.Err, source, new Range(l, 0), text, [], false);
  }

  addErrorFmtOpts(args: string, opts: AddErrorOptions): void {
    const text = allocPrint(args);
    this.addFormattedMsg(Kind0.Err, opts.source, new Range(opts.loc, opts.len), text, [], opts.redactSensitiveInformation);
  }

  /** Use a bun.sys.Error's message in addition to some extra context. */
  addSysError(e: Pinned<SysErrorError>, args: string): void {
    const errorCodeTagName = e.getErrorCodeTagName();
    if (errorCodeTagName === null) {
      this.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, args);
      return;
    }
    const [tagName, sysErrno] = errorCodeTagName;
    const prefix = coreutilsErrorMapGet(sysErrno) ?? tagName;
    this.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `${prefix}: ${args}`);
  }

  addZigErrorWithNote(errName: string, noteArgs: string): void {
    "use cold";
    this.errors = (this.errors + 1) >>> 0;
    const all: Lasting<Data[]> = [rangeData(null, RANGE_NONE, allocPrint(noteArgs))];
    const data = this.trackedRangeData(null, RANGE_NONE, bytesNear(errName));
    this.addMsg(new Msg(Kind0.Err, data, { kind: MetadataKind.Build }, all, /* redactSensitiveInformation */ false));
  }

  addRangeWarning(source: Pinned<Source> | null, r: Range, text: Bytes): void {
    "use cold";
    if (!kindShouldPrint(Kind0.Warn, this.level)) return;
    this.warnings = (this.warnings + 1) >>> 0;
    const data = this.trackedRangeData(source, r, text);
    this.addMsg(new Msg(Kind0.Warn, data, { kind: MetadataKind.Build }, /* notes */ [], /* redactSensitiveInformation */ false));
  }

  addWarningFmt(source: Pinned<Source> | null, l: Loc, args: string): void {
    if (!kindShouldPrint(Kind0.Warn, this.level)) return;
    const text = allocPrint(args);
    this.addFormattedMsg(Kind0.Warn, source, new Range(l, 0), text, [], false);
  }

  /** A warning at `loc` that never prints the source line, which may hold a secret the redactor cannot recognise. */
  addWarningFmtNoExcerpt(source: Pinned<Source>, loc: Loc, args: string): void {
    "use cold";
    if (!kindShouldPrint(Kind0.Warn, this.level)) return;
    const range = new Range(loc, 1);
    const text = allocPrint(args);
    this.addFormattedMsg(Kind0.Warn, source, range, text, [], false);
    const last = this.msgs.length - 1;
    if (this.msgs.length > 0) {
      const m = this.msgs.room[last];
      const location = m.data.location;
      if (location !== null) location.lineText = null;
    }
  }

  addWarningFmtLineCol(filepath: Bytes, line: u32, col: u32, args: string): void {
    "use cold";
    this.addWarningFmtLineColWithNotes(filepath, line, col, args, []);
  }

  addWarningFmtLineColWithNotes(filepath: Bytes, line: u32, col: u32, args: string, notes: Lasting<Data[]>): void {
    "use cold";
    if (!kindShouldPrint(Kind0.Warn, this.level)) return;
    this.warnings = (this.warnings + 1) >>> 0;
    // TODO: do this properly
    const data = new Data(
      allocPrint(args),
      new Location(kept(filepath), /* namespace */ letters("file"), /* lineText */ null, /* length */ 0, /* offset */ 0, line, col),
    );
    this.addMsg(new Msg(Kind0.Warn, data, { kind: MetadataKind.Build }, notes, /* redactSensitiveInformation */ false));
  }

  addRangeWarningFmt(source: Pinned<Source> | null, r: Range, args: string): void {
    if (!kindShouldPrint(Kind0.Warn, this.level)) return;
    const text = allocPrint(args);
    this.addFormattedMsg(Kind0.Warn, source, r, text, [], false);
  }

  addRangeWarningFmtWithNote(source: Pinned<Source> | null, r: Range, args: string, noteArgs: string, noteRange: Range): void {
    "use cold";
    if (!kindShouldPrint(Kind0.Warn, this.level)) return;
    this.warnings = (this.warnings + 1) >>> 0;
    const all: Lasting<Data[]> = [this.trackedRangeData(source, noteRange, allocPrint(noteArgs))];
    const data = this.trackedRangeData(source, r, allocPrint(args));
    this.addMsg(new Msg(Kind0.Warn, data, { kind: MetadataKind.Build }, all, /* redactSensitiveInformation */ false));
  }

  addRangeWarningFmtWithNotes(source: Pinned<Source> | null, r: Range, notes: Lasting<Data[]>, args: string): void {
    "use inline";
    const text = allocPrint(args);
    this.addFormattedMsg(Kind0.Warn, source, r, text, notes, false);
  }

  addRangeErrorFmtWithNote(source: Pinned<Source> | null, r: Range, args: string, noteArgs: string, noteRange: Range): void {
    "use cold";
    if (!kindShouldPrint(Kind0.Err, this.level)) return;
    this.errors = (this.errors + 1) >>> 0;
    const all: Lasting<Data[]> = [this.trackedRangeData(source, noteRange, allocPrint(noteArgs))];
    const data = this.trackedRangeData(source, r, allocPrint(args));
    this.addMsg(new Msg(Kind0.Err, data, { kind: MetadataKind.Build }, all, /* redactSensitiveInformation */ false));
  }

  addWarning(source: Pinned<Source> | null, l: Loc, text: Bytes): void {
    "use cold";
    if (!kindShouldPrint(Kind0.Warn, this.level)) return;
    this.warnings = (this.warnings + 1) >>> 0;
    const data = this.trackedRangeData(source, new Range(l, 0), text);
    this.addMsg(new Msg(Kind0.Warn, data, { kind: MetadataKind.Build }, /* notes */ [], /* redactSensitiveInformation */ false));
  }

  addWarningWithNote(source: Pinned<Source> | null, l: Loc, warn: Bytes, noteArgs: string): void {
    "use cold";
    if (!kindShouldPrint(Kind0.Warn, this.level)) return;
    this.warnings = (this.warnings + 1) >>> 0;
    const all: Lasting<Data[]> = [this.trackedRangeData(source, new Range(l, 0), allocPrint(noteArgs))];
    const data = this.trackedRangeData(null, RANGE_NONE, warn);
    this.addMsg(new Msg(Kind0.Warn, data, { kind: MetadataKind.Build }, all, /* redactSensitiveInformation */ false));
  }

  addRangeDebug(source: Pinned<Source> | null, r: Range, text: Bytes): void {
    "use cold";
    if (!kindShouldPrint(Kind0.Debug, this.level)) return;
    const data = this.trackedRangeData(source, r, text);
    this.addMsg(new Msg(Kind0.Debug, data, { kind: MetadataKind.Build }, /* notes */ [], /* redactSensitiveInformation */ false));
  }

  addRangeErrorWithNotes<U extends IntoTextIntoText>(source: Pinned<Source> | null, r: Range, text: U, notes: Lasting<Data[]>): void {
    this.addRangeErrorWithNotesText(source, r, intoTextIntoText(text), notes);
  }

  addRangeErrorWithNotesText(source: Pinned<Source> | null, r: Range, text: Cow<Bytes, Pinned<Buf>>, notes: Lasting<Data[]>): void {
    "use cold";
    this.errors = (this.errors + 1) >>> 0;
    const data = this.trackedRangeData(source, r, text);
    this.addMsg(new Msg(Kind0.Err, data, { kind: MetadataKind.Build }, notes, /* redactSensitiveInformation */ false));
  }

  addMsg(msg: Msg): void {
    this.msgs.push(msg);
  }

  /**
   * Generic only over the text conversion; the body is shared so each
   * `&[u8; N]` literal length does not get its own copy.
   */
  addError<U extends IntoTextIntoText>(source: Pinned<Source> | null, loc: Loc, text: U): void {
    this.addErrorText(source, loc, intoTextIntoText(text));
  }

  addErrorText(source: Pinned<Source> | null, loc: Loc, text: Cow<Bytes, Pinned<Buf>>): void {
    "use cold";
    this.errors = (this.errors + 1) >>> 0;
    const data = this.trackedRangeData(source, new Range(loc, 0), text);
    this.addMsg(new Msg(Kind0.Err, data, { kind: MetadataKind.Build }, /* notes */ [], /* redactSensitiveInformation */ false));
  }

  addErrorOpts(text: Bytes, opts: AddErrorOptions): void {
    "use cold";
    this.errors = (this.errors + 1) >>> 0;
    const data = this.trackedRangeData(opts.source, new Range(opts.loc, opts.len), text);
    this.addMsg(new Msg(Kind0.Err, data, { kind: MetadataKind.Build }, /* notes */ [], opts.redactSensitiveInformation));
  }

  addSymbolAlreadyDeclaredError(source: Pinned<Source>, name: Bytes, newLoc: Loc, oldLoc: Loc): void {
    const noteText = allocPrint(`"${asUtf8(name)}" was originally declared here`);
    const all: Lasting<Data[]> = [this.trackedRangeData(source, source.rangeOfIdentifier(oldLoc), noteText)];
    this.addRangeErrorFmtWithNotes(source, source.rangeOfIdentifier(newLoc), all, `"${asUtf8(name)}" has already been declared`);
  }

  print(to: Pinned<Writer>): true | null {
    if (ENABLE_ANSI_COLORS_STDERR[0]) {
      const ref = new Ref<Pinned<Writer>>(to);
      const result = this.printWithEnableAnsiColors(ref, true);
      to = ref.value;
      return result;
    }
    const ref = new Ref<Pinned<Writer>>(to);
    const result = this.printWithEnableAnsiColors(ref, false);
    to = ref.value;
    return result;
  }

  printAim(to: Aim<string>): true | null {
    "use inline";
    if (ENABLE_ANSI_COLORS_STDERR[0]) return this.printWithEnableAnsiColorsAim(to, true);
    return this.printWithEnableAnsiColorsAim(to, false);
  }

  printWithEnableAnsiColors<ENABLE_ANSI_COLORS extends Exact<boolean>>(
    to: Ref<Pinned<Writer>>,
    enableAnsiColors: ENABLE_ANSI_COLORS,
  ): true | null {
    let needsNewline: boolean = false;
    if (this.warnings > 0 && this.errors > 0) {
      // Print warnings at the top
      // errors at the bottom
      // This is so if you're reading from a terminal
      // and there are a bunch of warnings
      // You can more easily see where the errors are
      for (const msg of this.msgs.all()) {
        if (msg.kind !== Kind0.Err) {
          if (kindShouldPrint(msg.kind, this.level)) {
            if (needsNewline) {
              if (ioWriterWriteStr(to, "\n\n") === null) return null;
            }
            if (msg.writeFormat(to, enableAnsiColors, ioWriterWriteStr) === null) return null;
            needsNewline = true;
          }
        }
      }
      for (const msg of this.msgs.all()) {
        if (msg.kind === Kind0.Err) {
          if (kindShouldPrint(msg.kind, this.level)) {
            if (needsNewline) {
              if (ioWriterWriteStr(to, "\n\n") === null) return null;
            }
            if (msg.writeFormat(to, enableAnsiColors, ioWriterWriteStr) === null) return null;
            needsNewline = true;
          }
        }
      }
    } else {
      for (const msg of this.msgs.all()) {
        if (kindShouldPrint(msg.kind, this.level)) {
          if (needsNewline) {
            if (ioWriterWriteStr(to, "\n\n") === null) return null;
          }
          if (msg.writeFormat(to, enableAnsiColors, ioWriterWriteStr) === null) return null;
          needsNewline = true;
        }
      }
    }
    if (needsNewline) {
      if (ioWriterWriteStr(to, "\n") === null) return null;
    }
    return true;
  }

  printWithEnableAnsiColorsAim<ENABLE_ANSI_COLORS extends Exact<boolean>>(
    to: Aim<string>,
    enableAnsiColors: ENABLE_ANSI_COLORS,
  ): true | null {
    let needsNewline: boolean = false;
    if (this.warnings > 0 && this.errors > 0) {
      // Print warnings at the top
      // errors at the bottom
      // This is so if you're reading from a terminal
      // and there are a bunch of warnings
      // You can more easily see where the errors are
      for (const msg of this.msgs.all()) {
        if (msg.kind !== Kind0.Err) {
          if (kindShouldPrint(msg.kind, this.level)) {
            if (needsNewline) aim<string>(to, aimed<string>(to) + "\n\n");
            if (msg.writeFormatAim(to, enableAnsiColors) === null) return null;
            needsNewline = true;
          }
        }
      }
      for (const msg of this.msgs.all()) {
        if (msg.kind === Kind0.Err) {
          if (kindShouldPrint(msg.kind, this.level)) {
            if (needsNewline) aim<string>(to, aimed<string>(to) + "\n\n");
            if (msg.writeFormatAim(to, enableAnsiColors) === null) return null;
            needsNewline = true;
          }
        }
      }
    } else {
      for (const msg of this.msgs.all()) {
        if (kindShouldPrint(msg.kind, this.level)) {
          if (needsNewline) aim<string>(to, aimed<string>(to) + "\n\n");
          if (msg.writeFormatAim(to, enableAnsiColors) === null) return null;
          needsNewline = true;
        }
      }
    }
    if (needsNewline) aim<string>(to, aimed<string>(to) + "\n");
    return true;
  }
}

export function levelAtLeast(self: Level, other: Level): boolean {
  "use inline";
  return (self << 24) >> 24 <= (other << 24) >> 24;
}

export const DEFAULT_LOG_LEVEL: Gc<Ref<Level>> = new Ref<Level>(newAtomicCell<Level>(Level.Warn));

export class AddErrorOptions implements Value {
  constructor(
    readonly source: Pinned<Source> | null,
    readonly loc: Loc,
    readonly len: i32,
    readonly redactSensitiveInformation: boolean,
  ) {}

  static default(): AddErrorOptions {
    return new AddErrorOptions(/* source */ null, locDefault(), /* len */ 0, /* redactSensitiveInformation */ false);
  }
}

export function allocPrint(args: string): Cow<Bytes, Pinned<Buf>> {
  "use noinline";
  // Markup conversion happens over the *format-string literal only*;
  // interpolated values are never inspected for `<..>` markup.
  // With `fmt::Arguments` the literal is opaque, so callers that need markup
  // conversion must go through `allocPrint!` above (which does the rewrite
  // at the macro call site). The function form here
  // renders `args` verbatim: do NOT run a runtime markup pass over the
  // rendered bytes, or user-supplied argument values containing `<`
  // (`<stdin>`, `Array<string>`, JSX/HTML snippets) get mangled.
  const v = pinned(new Buf());
  v.addText(args);
  // `Cow.Owned`: the `Log` takes ownership via `Data.text` and `Data`'s
  // `Drop` frees it.
  return { kind: CowKind.Owned, value: v };
}

/** In range for every position in a source that passed `Source.checkParseableLen`. */
export function usize2loc(loc: usize): Loc {
  return loc;
}

export class Source implements Value {
  constructor(
    readonly path: Inline<Pinned<Path>>,
    /** `Owned` when the `Source` read the file itself (`sourceFromFile`). */
    public contents: Cow<Bytes, Pinned<Buf>>,
    /**
     * Lazily-generated human-readable identifier name that is non-unique
     * Avoid accessing this directly most of the  time
     *
     */
    public identifierName: Cow<Bytes, Pinned<Buf>>,
    public index: Index,
  ) {}

  moved(): Source {
    return new Source(this.path.copy(), this.contents, this.identifierName, this.index);
  }

  become(this: Pinned<Source>, other: Source): void {
    this.path.become(other.path);
    this.contents = other.contents;
    this.identifierName = other.identifierName;
    this.index = other.index;
  }

  swapWith(this: Pinned<Source>, other: Pinned<Source>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  clone(this: Pinned<Source>): Source {
    const contents = this.contents;
    const cow: Cow<Bytes, Pinned<Buf>> = contents.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: contents.value }
      : { kind: CowKind.Owned, value: pinned(Buf.of(contents.value.bytes())) };
    const identifierName = this.identifierName;
    const identifierNameCow: Cow<Bytes, Pinned<Buf>> = identifierName.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: identifierName.value }
      : { kind: CowKind.Owned, value: pinned(Buf.of(identifierName.value.bytes())) };
    return new Source(this.path.copy(), /* contents */ cow, identifierNameCow, this.index);
  }

  static default(): Source {
    "use inline";
    return new Source(
      Path.default(),
      /* contents */ { kind: CowKind.Borrowed, value: NOTHING },
      /* identifierName */ { kind: CowKind.Borrowed, value: NOTHING },
      i32IntoIndexInt(0),
    );
  }

  /** # Safety: what `self` borrows must outlive every read through the result. */
  intoStatic(this: Pinned<Source>): Source {
    return this.moved();
  }

  /**
   * Borrowed view of the source bytes. Provided as a method so callers that
   * were written against a future owning-`contents` shape (`Vec<u8>`/`Cow`)
   * don't need to change when the field type flips.
   */
  getContents(this: Pinned<Source>): Bytes {
    "use inline";
    return cowDeref_U8s(this.contents);
  }

  /** Parsers call this before reading a source, whichever way it reached them. */
  checkParseableLen(this: Pinned<Source>, log: Log, what: string): void {
    if (cowDeref_U8s(this.contents).length <= SOURCE_MAX_PARSEABLE_LEN) return;
    // Without a position: finding the line of one would scan the oversized source.
    log.addErrorFmt<Pinned<Source> | null>(this, LOC_EMPTY, `${what} is too large to parse (2 GiB maximum)`);
    throw new ThrownSourceTooLarge(true);
  }

  fmtIdentifier(this: Pinned<Source>): FormatValidIdentifier {
    "use inline";
    return this.path.getName().fmtIdentifier();
  }

  rangeOfIdentifier(this: Pinned<Source>, loc: Loc): Range {
    "use inline";
    // Scan from `loc` while bytes are JS identifier-part.
    return rangeOfIdentifier(cowDeref_U8s(this.contents), loc);
  }

  isWebAssembly(this: Pinned<Source>): boolean {
    if (cowDeref_U8s(this.contents).length < 4) return false;
    const bytes = load32(cowDeref_U8s(this.contents), 0);
    // "\0asm"
    return bytes === 0x6d736100;
  }

  static initEmptyFile(filepath: Bytes): Source {
    const path = pinned(Path.init(filepath));
    return new Source(
      path.copy(),
      /* contents */ { kind: CowKind.Borrowed, value: NOTHING },
      /* identifierName */ { kind: CowKind.Borrowed, value: NOTHING },
      i32IntoIndexInt(0),
    );
  }

  static initPathStringString(pathString: string, contents: Bytes): Source {
    const path = pinned(Path.init(bytesNear(pathString)));
    return new Source(
      path.copy(),
      { kind: CowKind.Borrowed, value: contents },
      /* identifierName */ { kind: CowKind.Borrowed, value: NOTHING },
      i32IntoIndexInt(0),
    );
  }

  static initPathString(pathString: Bytes, contents: Bytes): Source {
    const path = pinned(Path.init(pathString));
    return new Source(
      path.copy(),
      { kind: CowKind.Borrowed, value: contents },
      /* identifierName */ { kind: CowKind.Borrowed, value: NOTHING },
      i32IntoIndexInt(0),
    );
  }

  /**
   * `initPathString` with heap-owned contents — used by `sourceFromFile`
   * so the read buffer is dropped with the `Source` instead of leaked.
   */
  static initPathStringOwned(pathString: Bytes, contents: Pinned<Buf>): Source {
    const path = pinned(Path.init(pathString));
    return new Source(
      path.copy(),
      { kind: CowKind.Owned, value: contents },
      /* identifierName */ { kind: CowKind.Borrowed, value: NOTHING },
      i32IntoIndexInt(0),
    );
  }

  /** A copy that owns nothing, to be put in `arena`, which drops nothing. */
  cloneIn(this: Pinned<Source>): Source {
    const bytes = this.contents;
    const contents: Cow<Bytes, Pinned<Buf>> = bytes.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: bytes.value }
      : { kind: CowKind.Borrowed, value: allocSliceCopy2(bytes.value.bytes()) };
    const bytes2 = this.identifierName;
    const identifierName: Cow<Bytes, Pinned<Buf>> = bytes2.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: bytes2.value }
      : { kind: CowKind.Borrowed, value: allocSliceCopy2(bytes2.value.bytes()) };
    return new Source(this.path.copy(), contents, identifierName, this.index);
  }

  textForRange(this: Pinned<Source>, r: Range): Bytes {
    return cowDeref_U8s(this.contents).subarray(locI(r.loc), r.endI());
  }

  rangeOfOperatorBefore(this: Pinned<Source>, loc: Loc, op: Bytes): Range {
    const text = cowDeref_U8s(this.contents).subarray(0, locI(loc));
    const index = lastIndexOf(text, op);
    if (index !== null) return new Range(usize2loc(index), op.length);
    return new Range(loc, 0);
  }

  rangeOfString(this: Pinned<Source>, loc: Loc): Range {
    if (loc < 0) return RANGE_NONE;
    const text = cowDeref_U8s(this.contents).subarray(locI(loc));
    if (text.length === 0) return RANGE_NONE;
    const quote = text[0];
    if (quote === ch('"') || quote === ch("'")) {
      let i: usize = 1;
      let c: u8;
      while (i < text.length) {
        c = text[i];
        if (c === quote) return new Range(loc, i + 1);
        if (c === ch("\\")) i++;
        i++;
      }
    }
    return new Range(loc, 0);
  }

  initErrorPosition(this: Pinned<Source>, offsetLoc: Loc): ErrorPosition {
    const contents = cowDeref_U8s(this.contents);
    const offset = clampErrorOffset(contents, offsetLoc);
    let state = ErrorPositionState.default();
    const ref = new Ref<ErrorPositionState>(state);
    errorPositionStateAdvance(ref, contents, 0, offset);
    state = ref.value;
    // Scan to the end of the line (or end of file if this is the last line)
    return state.toErrorPosition(scanLineEnd(contents, offset));
  }

  /**
   * Byte offset of 1-based (`line`, `col`) in `sourceContents`, resuming the
   * scan from (`startLine`, `startCol`). Columns count UTF-16 code units,
   * the convention of JSC stack traces and source-map mappings.
   */
  static lineColToByteOffset(sourceContents: Bytes, startLine: u64, startCol: u64, line: u64, col: u64): usize | null {
    const iter_ = NewCodePointIterator.init(sourceContents);
    let iter = Cursor.default();
    let lineCount = startLine;
    let columnNumber = startCol;
    const ref = new Ref<Cursor>(iter);
    iter_.next(ref);
    iter = ref.value;
    for (;;) {
      const c = iter.c;
      const ref = new Ref<Cursor>(iter);
      const result = iter_.next(ref);
      iter = ref.value;
      if (!result) break;
      switch (c) {
        case 10:
          // '\n'
          columnNumber = 1n;
          lineCount = wrapU64(lineCount + 1n);
          break;
        case 13:
          // '\r'
          columnNumber = 1n;
          lineCount = wrapU64(lineCount + 1n);
          if (iter.c === 10) {
            const ref = new Ref<Cursor>(iter);
            iter_.next(ref);
            iter = ref.value;
          }
          break;
        case 8232:
        case 8233:
          lineCount = wrapU64(lineCount + 1n);
          columnNumber = 1n;
          break;
        default:
          columnNumber = wrapU64(columnNumber + (c > 0xffff ? 2n : 1n));
      }
      if (lineCount === line && columnNumber === col) return iter.i;
      if (lineCount > line) return null;
    }
    return null;
  }
}

class ErrorPosition implements Value {
  constructor(
    readonly lineStart: usize,
    readonly lineEnd: usize,
    readonly columnCount: usize,
    readonly lineCount: usize,
  ) {}
}

/**
 * Scanner state shared by `Source.initErrorPosition` and
 * `LineColumnTracker` — the loop locals of the error-position scan,
 * captured after consuming every codepoint before some byte offset.
 */
class ErrorPositionState implements Value {
  constructor(
    readonly lineStart: usize,
    readonly lineCount: usize,
    readonly columnNumber: usize,
    readonly prevCodePoint: i32,
  ) {}

  withColumnNumber(value: usize): ErrorPositionState {
    "use inline";
    return new ErrorPositionState(this.lineStart, this.lineCount, /* columnNumber */ value, this.prevCodePoint);
  }

  withLineStart(value: usize): ErrorPositionState {
    "use inline";
    return new ErrorPositionState(/* lineStart */ value, this.lineCount, this.columnNumber, this.prevCodePoint);
  }

  withLineCount(value: usize): ErrorPositionState {
    "use inline";
    return new ErrorPositionState(this.lineStart, /* lineCount */ value, this.columnNumber, this.prevCodePoint);
  }

  withPrevCodePoint(value: i32): ErrorPositionState {
    "use inline";
    return new ErrorPositionState(this.lineStart, this.lineCount, this.columnNumber, /* prevCodePoint */ value);
  }

  static default(): ErrorPositionState {
    return new ErrorPositionState(/* lineStart */ 0, /* lineCount */ 1, /* columnNumber */ 1, /* prevCodePoint */ 0);
  }

  toErrorPosition(lineEnd: usize): ErrorPosition {
    "use inline";
    return new ErrorPosition(
      this.lineStart > 0 ? this.lineStart - 1 : this.lineStart,
      lineEnd,
      /* columnCount */ this.columnNumber,
      this.lineCount,
    );
  }
}

/**
 * Consume the codepoints of `contents[from..to]`, updating line/column
 * exactly the way `Source.initErrorPosition` always has (`\r` resets
 * the column to 0, `\r\n` counts as a single line break, U+2028/U+2029
 * are line breaks). Returns `true` if a line break was crossed.
 */
function errorPositionStateAdvance(self: Ref<ErrorPositionState>, contents: Bytes, from: usize, to: usize): boolean {
  const iter_ = NewCodePointIterator.init(contents.subarray(from, to));
  let iter = Cursor.default();
  let crossedLineBreak: boolean = false;
  for (;;) {
    const ref = new Ref<Cursor>(iter);
    const result = iter_.next(ref);
    iter = ref.value;
    if (!result) break;
    switch (iter.c) {
      case 10:
        // '\n'
        self.value = self.value.withColumnNumber(1);
        self.value = self.value.withLineStart(from + iter.width + iter.i);
        if (self.value.prevCodePoint !== 13) self.value = self.value.withLineCount(self.value.lineCount + 1);
        crossedLineBreak = true;
        break;
      case 13:
        // Columns count UTF-16 code units (JSC/V8 stack traces, the
        // source-map spec, and the CSS logger all agree on this).
        self.value = self.value.withColumnNumber(0);
        self.value = self.value.withLineStart(from + iter.width + iter.i);
        self.value = self.value.withLineCount(self.value.lineCount + 1);
        crossedLineBreak = true;
        break;
      case 8232:
      case 8233:
        // '\r'
        self.value = self.value.withLineStart(from + iter.width + iter.i);
        self.value = self.value.withLineCount(self.value.lineCount + 1);
        self.value = self.value.withColumnNumber(1);
        crossedLineBreak = true;
        break;
      default:
        // These take three bytes to encode in UTF-8
        self.value = self.value.withColumnNumber(self.value.columnNumber + (1 + bitOf(iter.c > 0xffff)));
    }
    self.value = self.value.withPrevCodePoint(iter.c);
  }
  return crossedLineBreak;
}

/**
 * Byte offset of the line break at or after `offset` (the end of the line
 * containing `offset`), or the end of the file if this is the last line.
 */
function scanLineEnd(contents: Bytes, offset: usize): usize {
  const iter_ = NewCodePointIterator.init(contents.subarray(offset));
  let iter = Cursor.default();
  for (;;) {
    const ref = new Ref<Cursor>(iter);
    const result = iter_.next(ref);
    iter = ref.value;
    if (!result) break;
    if (iter.c === 13 || iter.c === 10 || iter.c === 8232 || iter.c === 8233) return offset + iter.i;
  }
  return contents.length;
}

/**
 * Clamp a diagnostic `Loc` into `contents` the way `initErrorPosition`
 * always has.
 */
function clampErrorOffset(contents: Bytes, offsetLoc: Loc): usize {
  "use inline";
  return Math.min(offsetLoc, Math.max(contents.length, 1) - 1);
}

/**
 * Incremental line/column scanner for diagnostics (the esbuild
 * `LineColumnTracker` approach). `Source.initErrorPosition` walks the
 * source from byte 0 on every call, so a parse that reports many diagnostics
 * against one file pays O(diagnostics × file size) just computing their
 * positions — a few hundred KB of malformed JSONC that errors on nearly
 * every token used to take minutes. The `Log` owns one of these:
 * diagnostics for the same source at non-decreasing offsets resume the
 * previous scan, so N diagnostics cost O(file size + N) in total. Results
 * are identical to `Source.initErrorPosition`.
 */
class LineColumnTracker implements Value {
  constructor(
    /**
     * Identity of the tracked source (`contents` and `path.text` pointers +
     * lengths, stored as `usize` so the tracker stays `Send`). A diagnostic
     * for a different source resets the scan.
     */
    public contentsPtr: usize,
    public contentsLen: usize,
    public pathPtr: usize,
    public pathLen: usize,
    readonly cursors: Inline<Lasting<Pinned<ScanCursor>[]>, 4>,
  ) {}

  become(this: Pinned<LineColumnTracker>, other: LineColumnTracker): void {
    this.contentsPtr = other.contentsPtr;
    this.contentsLen = other.contentsLen;
    this.pathPtr = other.pathPtr;
    this.pathLen = other.pathLen;
    copyOver(
      this.cursors,
      0,
      other.cursors.map(x => pinned(x.copy())),
    );
  }

  static default(): LineColumnTracker {
    const scanCursor: [Pinned<ScanCursor>, Pinned<ScanCursor>, Pinned<ScanCursor>, Pinned<ScanCursor>] = [
      pinned(ScanCursor.default()),
      pinned(ScanCursor.default()),
      pinned(ScanCursor.default()),
      pinned(ScanCursor.default()),
    ];
    return new LineColumnTracker(
      /* contentsPtr */ 0,
      /* contentsLen */ 0,
      /* pathPtr */ 0,
      /* pathLen */ 0,
      /* cursors */ [scanCursor[0].copy(), scanCursor[1].copy(), scanCursor[2].copy(), scanCursor[3].copy()],
    );
  }

  matches(this: Pinned<LineColumnTracker>, source: Pinned<Source>): boolean {
    const all = cowDeref_U8s(source.contents);
    return (
      this.contentsPtr === addressOfBytes(all) &&
      this.contentsLen === cowDeref_U8s(source.contents).length &&
      this.pathPtr === addressOfBytes(source.path.text) &&
      this.pathLen === source.path.text.length
    );
  }

  resetFor(this: Pinned<LineColumnTracker>, source: Pinned<Source>): void {
    const all = cowDeref_U8s(source.contents);
    const scanCursor: [Pinned<ScanCursor>, Pinned<ScanCursor>, Pinned<ScanCursor>, Pinned<ScanCursor>] = [
      pinned(ScanCursor.default()),
      pinned(ScanCursor.default()),
      pinned(ScanCursor.default()),
      pinned(ScanCursor.default()),
    ];
    this.become(
      new LineColumnTracker(
        /* contentsPtr */ addressOfBytes(all),
        cowDeref_U8s(source.contents).length,
        addressOfBytes(source.path.text),
        source.path.text.length,
        /* cursors */ [scanCursor[0].copy(), scanCursor[1].copy(), scanCursor[2].copy(), scanCursor[3].copy()],
      ),
    );
  }

  /**
   * `Source.initErrorPosition`, resuming from the previous call's
   * offset when possible instead of rescanning from the start.
   */
  errorPosition(this: Pinned<LineColumnTracker>, source: Pinned<Source>, offsetLoc: Loc): ErrorPosition {
    const contents = cowDeref_U8s(source.contents);
    const offset = clampErrorOffset(contents, offsetLoc);
    if (!this.matches(source)) this.resetFor(source);
    if (offset < contents.length && (contents[offset] & 192) === 128) return source.initErrorPosition(offsetLoc);
    const all = this.cursors;
    const index = positionFrom(0, 4, i => all[i].offset <= offset);
    if (index === null) return source.initErrorPosition(offsetLoc);
    const cursor = this.cursors[index];
    const ref = new Ref<ErrorPositionState>(cursor.state);
    const result = errorPositionStateAdvance(ref, contents, cursor.offset, offset);
    cursor.state = ref.value;
    if (result) cursor.lineEnd = null as usize | null;
    cursor.offset = offset;
    const lineEnd = cursor.lineEnd;
    let lineEnd2: usize;
    if (lineEnd !== null) {
      lineEnd2 = lineEnd;
    } else {
      const lineEnd = scanLineEnd(contents, offset);
      cursor.lineEnd = lineEnd;
      lineEnd2 = lineEnd;
    }
    return cursor.state.toErrorPosition(lineEnd2);
  }
}

class ScanCursor implements Value {
  constructor(
    public offset: usize,
    public state: ErrorPositionState,
    public lineEnd: usize | null,
  ) {}

  copy(): ScanCursor {
    return new ScanCursor(this.offset, this.state, this.lineEnd);
  }

  static default(): ScanCursor {
    return new ScanCursor(0, ErrorPositionState.default(), null);
  }
}

/** Positions are `i32` `Loc`s, so no parser can take a longer source. */
export const SOURCE_MAX_PARSEABLE_LEN: usize = 0x7fffffff;

export function rangeData<U extends IntoTextIntoText>(source: Pinned<Source> | null, r: Range, text: U): Data {
  return rangeDataText(source, r, intoTextIntoText(text));
}

function rangeDataText(source: Pinned<Source> | null, r: Range, text: Cow<Bytes, Pinned<Buf>>): Data {
  return new Data(text, Location.initOrNull(source, r));
}

/**
 * Read `path` (rooted at cwd) into memory and wrap it in a `Source`.
 *
 * MOVE_DOWN from `File.toSource` (T1 cannot name T2).
 */
export function sourceFromFile(path: Bytes, opts: boolean): Source {
  return sourceFromFileAt(fdCwd(), path, opts);
}

/**
 * Read `path` (relative to `dirFd`) into memory and wrap it in a `Source`.
 *
 * MOVE_DOWN from `File.to_source_at` (T1 cannot name T2).
 */
function sourceFromFileAt(dirFd: Fd, path: Bytes, opts: boolean): Source {
  let bytes: Pinned<Buf> = File.readFromFd(dirFd, path);
  if (opts) {
    const bom = bomDetect(bytes.bytes());
    if (bom !== null) bytes = bomRemoveAndConvertToUtf8AndFree(bom, bytes);
  }
  return Source.initPathStringOwned(path, bytes);
}

/** `sourceFromFileAt` rooted at the process CWD. */
export function toSource(path: Bytes, opts: boolean): Source {
  return sourceFromFile(path, opts);
}

export const enum Property {
  IsComputed,
  IsMethod,
  IsStatic,
  WasShorthand,
  IsSpread,
  /** The value is a function that returns the value. See `defer_requires.rs` in the parser. */
  IsDeferredRequire,
}

export const PROPERTY_NONE: u8 = 0;

export const enum FlagsFunction {
  IsAsync,
  IsGenerator,
  HasRestArg,
  HasIfScope,
  IsForwardDeclaration,
  /** This is true if the function is a method */
  IsUniqueFormalParameters,
  /** Only applicable to function statements. */
  IsExport,
  /**
   * A `// eslint-disable… react-hooks/…` comment was scanned at or before
   * this function's body close. The React Compiler skips such functions.
   */
  HasReactHooksSuppression,
}

export const FUNCTION_NONE: u8 = 0;

/**
 * Detected indentation of a `Source` (tab vs N-space). The JSON/TOML lexers
 * record this so a `package.json` round-trip preserves the user's formatting;
 * `Options.indent` consumes it. Default: 2 spaces.
 */
export class Indentation implements Value {
  constructor(
    readonly scalar: usize,
    readonly count: usize,
    readonly character: IndentationCharacter,
  ) {}

  withCount(value: usize): Indentation {
    "use inline";
    return new Indentation(this.scalar, value, this.character);
  }

  static default(): Indentation {
    return new Indentation(2, 0, IndentationCharacter.Space);
  }
}

export const enum IndentationCharacter {
  Tab,
  Space,
}

let DATA_STORE_OVERRIDE_HERE: PerThread<Gc<Ref<true | null>> | null> = null;

function DATA_STORE_OVERRIDE(): Gc<Ref<true | null>> {
  return (DATA_STORE_OVERRIDE_HERE ??= boxed(null));
}

/**
 * Copy `bytes` into the active AST arena so the slice shares the same
 * lifetime as the `StoreRef`-backed `Expr` nodes that reference it
 * (bulk-freed on Store reset). Callers
 * building an `EString` from a scratch buffer must intern the bytes here, not
 * into a function-local bump, or `EString.data` dangles when that bump drops.
 * The lifetime is erased per the `StoreStr` convention — arena ownership, not
 * a leak.
 */
export function dataStoreDupeStr(bytes: Bytes): Bytes {
  const mine = DATA_STORE_OVERRIDE();
  const ov = mine.value;
  if (ov !== null) {
    const dup: Bytes | null = allocSliceCopy2(bytes);
    return dup;
  }
  // No override arena: allocate in the thread-local AST heap (`AstAlloc`),
  // which is reset alongside the Expr/Stmt stores. `AstAlloc` is a `'static`
  // ZST, so `Vec.leak` already yields `&'static mut [u8]` — no `transmute`
  // needed. Storage lives until `store_ast_alloc_heap::reset()`; callers must
  // not hold the slice across that boundary (same contract as every
  // `StoreRef`/`StoreStr`).
  const v = pinned(astAllocVec_U8());
  v.add(bytes);
  return v.bytes();
}

export function newStoreAstAllocHeap(): void {
  "use inline";
}

export function newStoreResetGuard(): void {
  "use inline";
}

export class ThrownMsg {
  constructor(readonly error: Msg) {}
}

export class OfU64 {
  static hashOne(self: AstRef): u64 {
    "use inline";
    return partsHashOne<u64>(self, refHash);
  }

  static eq(astRef: AstRef, other: AstRef): boolean {
    "use inline";
    return refEq(astRef, other);
  }

  static lt(self: u64, other: u64): boolean {
    "use inline";
    return reverseU64Lt(self, other);
  }

  static le(self: u64, other: u64): boolean {
    "use inline";
    return reverseU64Le(self, other);
  }

  static MIN_I128(): Wide {
    "use inline";
    return u64MINI128();
  }

  static MAX_I128(): Wide {
    "use inline";
    return u64MAXI128();
  }

  static fromI32(self: i32): u64 {
    "use inline";
    return u64FromI32(self);
  }

  static fromF64(self: number): u64 {
    "use inline";
    return u64FromF64(self);
  }
}
