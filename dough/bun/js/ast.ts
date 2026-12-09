import { ch, latin1 } from "dough";
import { Cursor, NOTHING } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Path } from "./base/path.ts";
import { isCharBoundary, isIdentifierStart, lastIndexOfText, trimLeft } from "./base/text.ts";
import { isIdentifierContinue } from "./ast-lexer-tables.ts";
import type { SourceIndex } from "./ast-base.ts";

export const enum ImportKind {
  /** An entry point provided to `bun run` or `bun` */
  EntryPointRun = 0,
  /** An entry point provided to `bun build` or `Bun.build` */
  EntryPointBuild = 1,
  /** An ES6 import or re-export statement */
  Stmt = 2,
  /** A call to "require()" */
  Require = 3,
  /** An "import()" expression with a string argument */
  Dynamic = 4,
  /** A call to "require.resolve()" */
  RequireResolve = 5,
  /** A CSS "@import" rule */
  At = 6,
  /** A CSS "@import" rule with import conditions */
  AtConditional = 7,
  /** A CSS "url(...)" token */
  Url = 8,
  /** A CSS "composes" property */
  Composes = 9,
  HtmlManifest = 10,
  Internal = 11,
}

export function importKindIsCommonJs(importKind: ImportKind): boolean {
  "use inline";
  if (importKind === ImportKind.Require || importKind === ImportKind.RequireResolve) return true;
  return false;
}

export const enum MsgKind {
  Err = 0,
  Warn = 1,
  Note = 2,
  Debug = 3,
  Verbose = 4,
}

export function msgKindShouldPrint(msgKind: MsgKind, other: LogLevel): boolean {
  switch (other) {
    case LogLevel.Err:
      if (msgKind === MsgKind.Err || msgKind === MsgKind.Note) return true;
      return false;
    case LogLevel.Warn:
      if (msgKind === MsgKind.Err || msgKind === MsgKind.Warn || msgKind === MsgKind.Note) return true;
      return false;
    case LogLevel.Info:
    case LogLevel.Debug:
      return msgKind !== MsgKind.Verbose;
    case LogLevel.Verbose:
      return true;
  }
}

export type Loc = i32;

export function locDefault(): Loc {
  return -1;
}

export function locToNullable(loc: Loc): Loc | null {
  "use inline";
  if (loc === -1) return null;
  return loc;
}

export function locToUsize(loc: Loc): usize {
  "use inline";
  return locI(loc);
}

export function locI(loc: Loc): usize {
  "use inline";
  return Math.max(loc, 0);
}

/** Owns its bytes: a diagnostic outlives the [`Source`] it describes. */
export class Location {
  constructor(
    readonly file: Bytes,
    readonly namespace: Bytes,
    /**
     * Text on the line, avoiding the need to refetch the source code. It may be prefixed by the
     * preceding lines, which are printed too.
     */
    readonly lineText: Bytes | null,
    /**
     * Number of bytes this location should highlight.
     * 0 to just point at a single character
     */
    readonly length: usize,
    readonly offset: usize,
    /**
     * 1-based line number.
     * Line <= 0 means there is no line and column information.
     */
    readonly line: i32,
    readonly column: i32,
  ) {}

  static initOrNull(source: Source | null, r: SourceRange): Location | null {
    return Location.initOrNullImpl(source, r, null);
  }

  /**
   * `init_or_null`, but computing the line/column through a
   * [`LineColumnTracker`] so repeated diagnostics against the same source
   * don't rescan it from the start for every message.
   */
  static initOrNullTracked(source: Source | null, r: SourceRange, tracker: LineColumnTracker): Location | null {
    return Location.initOrNullImpl(source, r, tracker);
  }

  static initOrNullImpl(source: Source | null, r: SourceRange, tracker: LineColumnTracker | null): Location | null {
    if (source !== null) {
      const { text: file, namespace } = source.path;
      if (r.isEmpty()) return new Location(file, namespace, NOTHING, 0, 0, -1, -1);
      const data = tracker !== null ? tracker.errorPosition(source, r.loc) : source.initErrorPosition(r.loc);
      let fullLine: Bytes = source.contents.subarray(data.lineStart, data.lineEnd);
      // Window a long line to ~120 bytes around the error. Bounds are
      // BYTE offsets; the gate keeps the original shape (no left trim for
      // an error in the last 80 bytes) so `write_format`'s caret aligns.
      const offsetInLine = Math.min(Math.max(clampErrorOffset(source.contents, r.loc) - data.lineStart, 0), fullLine.length);
      if (fullLine.length > 80 + offsetInLine) {
        let lo: usize = Math.max(offsetInLine - 40, 0);
        let hi: usize = Math.min(offsetInLine + 80, fullLine.length);
        while (lo > 0 && !isCharBoundary(fullLine[lo])) lo--;
        while (hi < fullLine.length && !isCharBoundary(fullLine[hi])) hi++;
        fullLine = fullLine.subarray(lo, hi);
      }
      return new Location(
        file,
        namespace,
        trimLeft(fullLine, "\n\r"),
        r.len > -1 ? r.len : 1,
        Math.max(r.loc, 0),
        usize2loc(data.lineCount),
        usize2loc(data.columnCount),
      );
    }
    return null;
  }
}

export class SourceRange implements Value {
  constructor(
    readonly loc: Loc,
    readonly len: i32,
  ) {}

  static initial(): SourceRange {
    return new SourceRange(-1, 0);
  }

  isEmpty(): boolean {
    return this.len === 0 && this.loc === -1;
  }

  end(): Loc {
    return this.loc + this.len;
  }

  endI(): usize {
    return Math.max(this.loc + this.len, 0);
  }

  withLen(len: i32): SourceRange {
    return new SourceRange(this.loc, len);
  }

  withLoc(loc: Loc): SourceRange {
    return new SourceRange(loc, this.len);
  }
}

/**
 * Was `bun_js_parser::lexer::rangeOfIdentifier`.
 * Moved into logger to break logger→js_parser. Includes the full Unicode
 * `isIdentifierStart/Continue` tables (via `bun_core::identifier`) and
 * `\u{...}` escape skipping.
 */
export function rangeOfIdentifier(contents: Uint8Array, loc: Loc): SourceRange {
  if (loc < 0 || loc >= contents.length) return SOURCE_RANGE_NONE;
  const text = contents.subarray(loc);
  let r: SourceRange = new SourceRange(loc, 0);
  if (text.length === 0) return r;
  const end = text.length >>> 0;
  const iter = text;
  const cursor = new Cursor();
  if (!cursor.advance(iter)) return r;
  // Handle private names
  if (cursor.c === ch("#")) {
    if (!cursor.advance(iter)) {
      r = r.withLen(1);
      return r;
    }
  }
  // Skip over bracketed unicode escapes such as "\u{10000}". The cursor is
  // positioned on a `\`; advance `cursor.i` one past the closing `}` and
  // zero `cursor.width` so the next decode starts exactly there (the manual
  // advance already consumed the backslash's width — leaving `width` set
  // would skip the byte after `}`).
  const skipBracketedEscape = (cursor2: Cursor): void => {
    if (cursor2.i + 2 >= end || text[cursor2.i + 1] !== ch("u") || text[cursor2.i + 2] !== ch("{")) return;
    cursor2.i += 2;
    while (cursor2.i < end) {
      if (text[cursor2.i] === ch("}")) {
        cursor2.i++;
        break;
      }
      cursor2.i++;
    }
    cursor2.width = 0;
  };
  if (isIdentifierStart(cursor.c) || cursor.c === ch("\\")) {
    // An identifier may *start* with an escape (e.g. `\u{61}bc`); skip it
    // here too, or the loop below reads the `u`/`{` as ordinary codepoints
    // and truncates the range at the `{`.
    if (cursor.c === ch("\\")) skipBracketedEscape(cursor);
    while (cursor.advance(iter)) {
      if (cursor.c === ch("\\")) {
        skipBracketedEscape(cursor);
      } else if (!isIdentifierContinue(cursor.c)) {
        r = r.withLen(cursor.i);
        return r;
      }
    }
    // EOF inside the identifier: the cursor holds the *start* offset and
    // width of the last codepoint read — include that codepoint.
    r = r.withLen(cursor.i + cursor.width);
  }
  return r;
}

export const SOURCE_RANGE_NONE: SourceRange = new SourceRange(-1, 0);

export const enum LogLevel {
  Verbose,
  Debug,
  Info,
  Warn,
  Err,
}

/** In range for every position in a source that passed [`Source::check_parseable_len`]. */
export function usize2loc(loc: usize): Loc {
  "use inline";
  return loc;
}

export class Source {
  constructor(
    readonly path: Path,
    /** `Owned` when the `Source` read the file itself ([`source_from_file`]). */
    readonly contents: Bytes,
    /**
     * Lazily-generated human-readable identifier name that is non-unique
     * Avoid accessing this directly most of the  time
     *
     */
    readonly identifierName: Bytes,
    readonly index: SourceIndex,
  ) {}

  rangeOfIdentifier(loc: Loc): SourceRange {
    return rangeOfIdentifier(this.contents, loc);
  }

  textForRange(r: SourceRange): Bytes {
    return this.contents.subarray(locI(r.loc), r.endI());
  }

  rangeOfOperatorBefore(loc: Loc, op: Uint8Array): SourceRange {
    const text = this.contents.subarray(0, locI(loc));
    const index = lastIndexOfText(text, latin1(op));
    if (index >= 0) return new SourceRange(usize2loc(index), op.length);
    return new SourceRange(loc, 0);
  }

  rangeOfString(loc: Loc): SourceRange {
    if (loc < 0) return SOURCE_RANGE_NONE;
    const text = this.contents.subarray(locI(loc));
    if (text.length === 0) return SOURCE_RANGE_NONE;
    const quote = text[0];
    if (quote === ch('"') || quote === ch("'")) {
      let i: usize = 1;
      let c: u8;
      while (i < text.length) {
        c = text[i];
        if (c === quote) return new SourceRange(loc, i + 1);
        if (c === ch("\\")) i++;
        i++;
      }
    }
    return new SourceRange(loc, 0);
  }

  initErrorPosition(offsetLoc: Loc): ErrorPosition {
    // ── User bits (E::Identifier-family side flags) ──────────────────────
    // Three spare bits at 28..31, freed by narrowing `inner_index` to u28.
    // These ride along on the inline `pub ref_: Ref` field of identifier
    // expression nodes so the node fits in 8 bytes (the niche-free size of
    // every other inline `expr::Data` payload). They are masked out of
    const contents = this.contents;
    const offset = clampErrorOffset(contents, offsetLoc);
    const state = ErrorPositionState.initial();
    state.advance(contents, 0, offset);
    // Scan to the end of the line (or end of file if this is the last line)
    return state.toErrorPosition(scanLineEnd(contents, offset));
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
 * Scanner state shared by [`Source::init_error_position`] and
 * [`LineColumnTracker`] — the loop locals of the error-position scan,
 * captured after consuming every codepoint before some byte offset.
 */
class ErrorPositionState implements Value {
  constructor(
    public lineStart: usize,
    public lineCount: usize,
    public columnNumber: usize,
    public prevCodePoint: i32,
  ) {}

  static initial(): ErrorPositionState {
    return new ErrorPositionState(0, 1, 1, 0);
  }

  /**
   * Consume the codepoints of `contents[from..to]`, updating line/column
   * exactly the way `Source::init_error_position` always has (`\r` resets
   * the column to 0, `\r\n` counts as a single line break, U+2028/U+2029
   * are line breaks). Returns `true` if a line break was crossed.
   */
  advance(contents: Uint8Array, from: usize, to: usize): boolean {
    const iter = contents.subarray(from, to);
    const iter2 = new Cursor();
    let crossedLineBreak: boolean = false;
    while (iter2.advance(iter)) {
      switch (iter2.c) {
        case ch("\n"):
          // '\n'
          this.columnNumber = 1;
          this.lineStart = from + iter2.width + iter2.i;
          if (this.prevCodePoint !== ch("\r")) this.lineCount++;
          crossedLineBreak = true;
          break;
        case ch("\r"):
          // '\r'
          this.columnNumber = 0;
          this.lineStart = from + iter2.width + iter2.i;
          this.lineCount++;
          crossedLineBreak = true;
          break;
        case 0x2028:
        case 0x2029:
          // These take three bytes to encode in UTF-8
          this.lineStart = from + iter2.width + iter2.i;
          this.lineCount++;
          this.columnNumber = 1;
          crossedLineBreak = true;
          break;
        default:
          // Columns count UTF-16 code units (JSC/V8 stack traces, the
          // source-map spec, and the CSS logger all agree on this).
          this.columnNumber += 1 + (iter2.c > 0xffff ? 1 : 0);
      }
      this.prevCodePoint = iter2.c;
    }
    return crossedLineBreak;
  }

  toErrorPosition(lineEnd: usize): ErrorPosition {
    return new ErrorPosition(this.lineStart > 0 ? this.lineStart - 1 : this.lineStart, lineEnd, this.columnNumber, this.lineCount);
  }
}

/**
 * Byte offset of the line break at or after `offset` (the end of the line
 * containing `offset`), or the end of the file if this is the last line.
 */
function scanLineEnd(contents: Uint8Array, offset: usize): usize {
  const iter = contents.subarray(offset);
  const iter2 = new Cursor();
  while (iter2.advance(iter))
    if (iter2.c === ch("\r") || iter2.c === ch("\n") || iter2.c === 0x2028 || iter2.c === 0x2029) return offset + iter2.i;
  return contents.length;
}

/**
 * Clamp a diagnostic `Loc` into `contents` the way `init_error_position`
 * always has.
 */
function clampErrorOffset(contents: Uint8Array, offsetLoc: Loc): usize {
  "use inline";
  return Math.min(offsetLoc, Math.max(contents.length, 1) - 1);
}

/**
 * Incremental line/column scanner for diagnostics (the esbuild
 * `LineColumnTracker` approach). [`Source::init_error_position`] walks the
 * source from byte 0 on every call, so a parse that reports many diagnostics
 * against one file pays O(diagnostics × file size) just computing their
 * positions — a few hundred KB of malformed JSONC that errors on nearly
 * every token used to take minutes. The [`Log`] owns one of these:
 * diagnostics for the same source at non-decreasing offsets resume the
 * previous scan, so N diagnostics cost O(file size + N) in total. Results
 * are identical to `Source::init_error_position`.
 */
export class LineColumnTracker {
  constructor(
    /**
     * Identity of the tracked source (`contents` and `path.text` pointers +
     * lengths, stored as `usize` so the tracker stays `Send`). A diagnostic
     * for a different source resets the scan.
     */
    public source: Source | null,
    public cursors: ScanCursor[],
  ) {}

  static initial(): LineColumnTracker {
    return new LineColumnTracker(null, [ScanCursor.initial(), ScanCursor.initial(), ScanCursor.initial(), ScanCursor.initial()]);
  }

  matches(source: Source): boolean {
    return this.source === source;
  }

  resetFor(source: Source): void {
    this.source = source;
    this.cursors = [ScanCursor.initial(), ScanCursor.initial(), ScanCursor.initial(), ScanCursor.initial()];
  }

  /**
   * [`Source::init_error_position`], resuming from the previous call's
   * offset when possible instead of rescanning from the start.
   */
  errorPosition(source: Source, offsetLoc: Loc): ErrorPosition {
    // ── User bits (E::Identifier-family side flags) ──────────────────────
    // Three spare bits at 28..31, freed by narrowing `inner_index` to u28.
    // These ride along on the inline `pub ref_: Ref` field of identifier
    // expression nodes so the node fits in 8 bytes (the niche-free size of
    // every other inline `expr::Data` payload). They are masked out of
    const contents = source.contents;
    const offset = clampErrorOffset(contents, offsetLoc);
    if (!this.matches(source)) this.resetFor(source);
    if (offset < contents.length && (contents[offset] & 0xc0) === 0x80) return source.initErrorPosition(offsetLoc);
    const index = this.cursors.findIndex(c => c.offset <= offset);
    if (index < 0) return source.initErrorPosition(offsetLoc);
    const cursor = this.cursors[index];
    if (cursor.state.advance(contents, cursor.offset, offset)) cursor.lineEnd = null;
    cursor.offset = offset;
    let lineEnd: usize;
    const lineEnd2 = cursor.lineEnd;
    if (lineEnd2 !== null) {
      lineEnd = lineEnd2;
    } else {
      const lineEnd3 = scanLineEnd(contents, offset);
      cursor.lineEnd = lineEnd3;
      lineEnd = lineEnd3;
    }
    return cursor.state.toErrorPosition(lineEnd);
  }
}

class ScanCursor implements Value {
  constructor(
    public offset: usize,
    readonly state: ErrorPositionState,
    public lineEnd: usize | null,
  ) {}

  static initial(): ScanCursor {
    return new ScanCursor(0, ErrorPositionState.initial(), null);
  }
}

export const enum JSXElementFlag {
  IsKeyAfterSpread,
}

export const enum PropertyFlag {
  IsComputed,
  IsMethod,
  IsStatic,
  WasShorthand,
  IsSpread,
  /** The value is a function that returns the value. See `defer_requires.rs` in the parser. */
  IsDeferredRequire,
}

export const ENUM_SET_PROPERTY_NONE = 0;

export const enum FnFlag {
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

export const ENUM_SET_FUNCTION_NONE = 0;

/**
 * Detected indentation of a [`Source`] (tab vs N-space). The JSON/TOML lexers
 * record this so a `package.json` round-trip preserves the user's formatting;
 * `bun_js_printer::Options.indent` consumes it. Default: 2 spaces.
 */
export class Indentation implements Value {
  constructor(
    readonly scalar: usize,
    readonly count: usize,
    readonly character: IndentationCharacter,
  ) {}

  static initial(): Indentation {
    return new Indentation(2, 0, IndentationCharacter.Space);
  }

  withCount(count: usize): Indentation {
    return new Indentation(this.scalar, count, this.character);
  }
}

export const enum IndentationCharacter {
  Tab,
  Space,
}
