"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut } from "../../rust/bytes.ts";
import { failureOf } from "../../rust/core.ts";
import { saturatingAddU32 } from "../../rust/integers.ts";
import type { ListLike, SliceOf } from "../../rust/vec.ts";
import { ch, letters } from "dough";
import { indexIsValid } from "../ast/base.ts";
import type { ImportRecord } from "../ast/import-record.ts";
import { type AstRef, ImportKind, refEq, refHash } from "../ast/index.ts";
import type { AstSymbolMap } from "../ast/symbol.ts";
import { ErrorTag, ThrownErrorError } from "../bun-core/error.ts";
import { immutableCountChar, immutableIndexOfChar, immutableLastIndexOfChar, indexOfAny } from "../bun-core/string/immutable.ts";
import type { Write } from "../bun-core/util.ts";
import type { ArrayHashMap } from "../collections/array-hash-map.ts";
import { ThrownPrintErr } from "../common/records.ts";
import type { CssModule } from "./css-modules.ts";
import { serializeIdentifier_Printer, serializeName_Printer, serializeString_Printer } from "./css-parser.ts";
import { Err, PrinterErrorKind, ThrownErrPrinterErrorKind } from "./error.ts";
import { Location, type VendorPrefix, internalBitFlagsDefault } from "./index.ts";
import type { GenericSelector } from "./selectors/parser.ts";
import { Targets, featuresDefault } from "./targets.ts";
import { type IdentOrRef, IdentOrRefKind } from "./values/ident.ts";
import { allocSliceCopy2, allocSliceFillCopy_U8 } from "../model/alloc/mimalloc-arena.ts";

/** Options that control how CSS is serialized to a string. */
export class PrinterOptions implements Value {
  constructor(
    /** Whether to minify the CSS, i.e. remove white space. */
    readonly minify: boolean,
    /** An optional project root path, used to generate relative paths for sources used in CSS module hashes. */
    readonly projectRoot: Bytes | null,
    /** Targets to output the CSS for. */
    readonly targets: Inline<Pinned<Targets>>,
    /**
     * A mapping of pseudo classes to replace with class names that can be applied
     * from JavaScript. Useful for polyfills, for example.
     */
    readonly pseudoClasses: Pinned<PseudoClasses> | null,
    /** The indent of the output, for text that goes inside a block. */
    readonly indent: u32,
  ) {}

  static default(): PrinterOptions {
    return PrinterOptions.defaultWithMinify(false);
  }

  static defaultWithMinify(minify: boolean): PrinterOptions {
    "use inline";
    return new PrinterOptions(
      minify,
      /* projectRoot */ null,
      new Targets(null, featuresDefault(), featuresDefault()),
      /* pseudoClasses */ null,
      /* indent */ 0,
    );
  }

  static defaultDefault(): PrinterOptions {
    return PrinterOptions.default();
  }
}

/**
 * A mapping of user action pseudo classes to replace with class names.
 *
 * See [PrinterOptions](PrinterOptions).
 */
class PseudoClasses implements Value {
  constructor(
    /** The class name to replace `:hover` with. */
    public hover: Bytes | null,
    /** The class name to replace `:active` with. */
    readonly active: Bytes | null,
    /** The class name to replace `:focus` with. */
    readonly focus: Bytes | null,
    /** The class name to replace `:focus-visible` with. */
    readonly focusVisible: Bytes | null,
    /** The class name to replace `:focus-within` with. */
    readonly focusWithin: Bytes | null,
  ) {}
}

export class ImportInfo implements Value {
  constructor(
    readonly importRecords: Lasting<Pinned<ImportRecord>[]>,
    /** bundle_v2.graph.ast.items(.url_for_css) */
    readonly astUrlsForCss: Lasting<Bytes[]>,
    /** bundle_v2.graph.input_files.items(.unique_key_for_additional_file) */
    readonly astUniqueKeyForAdditionalFile: Lasting<Bytes[]>,
  ) {}

  /**
   * Only safe to use when outside the bundler. As in, the import records
   * were not resolved to source indices. This will out-of-bounds otherwise.
   */
  static initOutsideOfBundler(records: Lasting<Pinned<ImportRecord>[]>): ImportInfo {
    return new ImportInfo(records, [], []);
  }
}

/**
 * A `Printer` represents a destination to output serialized CSS, as used in
 * the [ToCss](super::traits::ToCss) trait. It can wrap any destination that
 * implements [std::fmt::Write](std::fmt::Write), such as a [String](String).
 *
 * A `Printer` keeps track of the current line and column position, and uses
 * this to generate a source map if provided in the options.
 *
 * `Printer` also includes helper functions that assist with writing output
 * that respects options such as `minify`, and `cssModules`.
 */
export class Printer implements Value {
  constructor(
    readonly dest: Write,
    readonly loc: Location,
    public indentAmt: u32,
    public line: u32,
    public col: u32,
    readonly minify: boolean,
    readonly targets: Inline<Pinned<Targets>>,
    public vendorPrefix: VendorPrefix,
    /**
     * True while nested rules are being re-serialized for a non-final vendor
     * prefix pass of an ancestor style rule (when nesting is compiled away).
     * Nested style rules that carry their own vendor prefixes override
     * `vendorPrefix`, so their output is identical in every ancestor pass;
     * they are skipped while this is set and emitted once in the final pass,
     * keeping the output linear in nesting depth instead of exponential.
     */
    public skipPrefixedNestedRules: boolean,
    /** The last thing printed is a nested declaration with no `;` yet. */
    public pendingSemicolon: boolean,
    public inCalc: boolean,
    public cssModule: CssModule | null,
    /**
     * A mapping of pseudo classes to replace with class names that can be applied
     * from JavaScript. Useful for polyfills, for example.
     */
    readonly pseudoClasses: Pinned<PseudoClasses> | null,
    /**
     * Number of parent-selector substitutions performed for `&` while
     * serializing the current rule prelude with compiled nesting (targets
     * without CSS nesting support). Reset per prelude (in
     * `StyleRule.toCssBase` and `ScopeRule.toCss`) and bounded in
     * `serialize::serializeNesting` so deeply nested rules with multiple
     * `&` references per level cannot expand exponentially.
     */
    public nestingExpansions: u32,
    /** In the `<scope-end>` or the block of an `@scope` rule. */
    public inScopeRule: boolean,
    /**
     * Running total of bytes emitted by duplicate vendor-prefix passes. A rule
     * whose selector list carries more than one vendor prefix (e.g. a list
     * mixing `:-webkit-autofill` with an unprefixed pseudo-class, or a single
     * pseudo downleveled to several prefixes) is serialized once per prefix,
     * and every pass after the first re-serializes the rule's whole body —
     * declarations, nested rules, and everything under them. Nesting such
     * rules repeats that body once per prefix at every level, so the output
     * grows by (prefix count)^depth. The bytes written by each such duplicate
     * pass are measured and accumulated here (across the whole stylesheet,
     * never reset) and bounded in `StyleRule.toCss`, so a few kilobytes of
     * deeply nested input cannot expand into gigabytes — regardless of whether
     * the duplicated payload is nested rules or a large declaration block. The
     * original (first) pass of each rule, and any single-prefix output (which
     * has no passes after the first), emit nothing here. A flat multi-prefix
     * rule's later passes do count, but without nesting to compound them that
     * stays linear in the input.
     */
    public prefixExpansionBytes: usize,
    readonly scratchbuf: Inline<Pinned<Buf>>,
    public errorKind: Err<PrinterErrorKind> | null,
    readonly importInfo: ImportInfo | null,
    readonly symbols: Pinned<AstSymbolMap>,
    readonly localNames: Pinned<ArrayHashMap<AstRef, Bytes>> | null,
  ) {}

  lookupSymbol(this: Pinned<Printer>, ref_: AstRef): Bytes {
    const symbols = this.symbols;
    const finalRef = symbols.follow(ref_);
    const localNames = this.localNames;
    if (localNames !== null) {
      // `local_names: &'a LocalsResultsMap` → `&'a Box<[u8]>` → `&'a [u8]`.
      const localName = localNames.get(finalRef, refHash, refEq);
      if (localName !== null) return localName;
    }
    // `originalName` is `StoreStr` (arena-erased); `.slice()` yields `&'a [u8]`.
    return symbols.getConst(finalRef)!.originalName;
  }

  static getWrittenAmt(writer: Write): usize {
    "use inline";
    return writer.writtenLen();
  }

  /**
   * Total number of bytes written to the destination so far. Used to measure
   * how much output a duplicate vendor-prefix pass emits (see
   * `prefixExpansionBytes`).
   */
  bytesWritten(this: Pinned<Printer>): usize {
    "use inline";
    return Printer.getWrittenAmt(this.dest);
  }

  /** Returns an error of the given kind. */
  newError(this: Pinned<Printer>, kind: PrinterErrorKind): true | ThrownPrintErr {
    "use inline";
    this.errorKind = new Err<PrinterErrorKind>(kind, null);
    return new ThrownPrintErr(true);
  }

  /** If `importRecords` is null, then the printer will error when it encounters code that relies on import records (urls()) */
  static new(
    scratchbuf: Pinned<Buf>,
    dest: Write,
    options: Pinned<PrinterOptions>,
    importInfo: ImportInfo | null,
    localNames: Pinned<ArrayHashMap<AstRef, Bytes>> | null,
    symbols: Pinned<AstSymbolMap>,
  ): Printer {
    "use inline";
    return new Printer(
      dest,
      new Location(0, 0, 1),
      options.indent,
      /* line */ 0,
      /* col */ 0,
      options.minify,
      options.targets.copy(),
      /* vendorPrefix */ internalBitFlagsDefault(),
      /* skipPrefixedNestedRules */ false,
      /* pendingSemicolon */ false,
      /* inCalc */ false,
      /* cssModule */ null,
      options.pseudoClasses,
      /* nestingExpansions */ 0,
      /* inScopeRule */ false,
      /* prefixExpansionBytes */ 0,
      scratchbuf.moved(),
      /* errorKind */ null,
      importInfo,
      symbols,
      localNames,
    );
  }

  importRecord(this: Pinned<Printer>, importRecordIdx: u32): Pinned<ImportRecord> | ThrownPrintErr {
    "use inline";
    const info = this.importInfo;
    if (info !== null) return info.importRecords[importRecordIdx];
    this.errorKind = new Err<PrinterErrorKind>(PrinterErrorKind.no_import_records, null);
    return new ThrownPrintErr(true);
  }

  /**
   * The second value tells whether the URL is a placeholder, which the bundler replaces with
   * the path of the copied file after printing.
   */
  getImportRecordUrl(this: Pinned<Printer>, importRecordIdx: u32): [Bytes, boolean] | ThrownPrintErr {
    const importInfo = this.importInfo;
    if (importInfo === null) {
      this.errorKind = new Err<PrinterErrorKind>(PrinterErrorKind.no_import_records, null);
      return new ThrownPrintErr(true);
    }
    const record = importInfo.importRecords[importRecordIdx];
    if (indexIsValid(record.sourceIndex)) {
      // A `url()`'s `?query`/`#fragment` (e.g. `url(sprites.svg#icon)`) is
      // stripped by the resolver to find the file; re-append it to the
      // rewritten reference so the fragment still addresses the element.
      let suffix: Bytes;
      if (record.kind === ImportKind.Url) {
        const i = indexOfAny(record.originalPath, letters("?#"));
        if (i !== null) suffix = cut(record.originalPath, i);
        else suffix = NOTHING;
      } else {
        suffix = NOTHING;
      }
      // It has an inlined data: URL for CSS. A `?query` here lands in the
      // base64 body and fails decoding, so keep only the `#fragment`.
      const urlsForCss = importInfo.astUrlsForCss[record.sourceIndex];
      if (urlsForCss.length !== 0) {
        const i = immutableIndexOfChar(suffix, ch("#"));
        const fragment = i !== null ? cut(suffix, i) : NOTHING;
        const f = (url: Bytes, suffix: Bytes): Bytes => {
          if (suffix.length === 0) return url;
          const buf = allocSliceFillCopy_U8(url.length + suffix.length, 0);
          buf.set(url);
          buf.set(suffix, url.length);
          return buf;
        };
        return [f(urlsForCss, fragment), false];
      }
      // It is a chunk URL (copied asset): keep the full `?query#fragment`.
      const uniqueKeyForAdditionalFile = importInfo.astUniqueKeyForAdditionalFile[record.sourceIndex];
      if (uniqueKeyForAdditionalFile.length !== 0) {
        const f = (url: Bytes, suffix: Bytes): Bytes => {
          if (suffix.length === 0) return url;
          const buf = allocSliceFillCopy_U8(url.length + suffix.length, 0);
          buf.set(url);
          buf.set(suffix, url.length);
          return buf;
        };
        return [f(uniqueKeyForAdditionalFile, suffix), true];
      }
    }
    // External URL stays as-is
    return [record.path.text, false];
  }

  writeAll(this: Pinned<Printer>, buf: Bytes): void {
    "use inline";
    if (this.writeStr(buf) instanceof ThrownPrintErr) throw new ThrownErrorError({ kind: ErrorTag.WriteFailed });
  }

  writeByte(this: Pinned<Printer>, b: u8): void {
    "use inline";
    if (this.writeChar(b) instanceof ThrownPrintErr) throw new ThrownErrorError({ kind: ErrorTag.WriteFailed });
  }

  /**
   * Serialize a CSS identifier through this printer.
   *
   * Thin wrapper over `css::serializer::serializeIdentifier`. The
   * serializer returns `Result<()>`; `writeStr`/`writeChar` have
   * already recorded `add_fmt_error()` on failure, so the error payload is
   * just remapped to `PrintErr::CSSPrintError`.
   */
  serializeIdentifier(this: Pinned<Printer>, v: Bytes): true | ThrownPrintErr {
    "use inline";
    try {
      serializeIdentifier_Printer(v, this);
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownPrintErr(true);
    }
    return true;
  }

  /**
   * Serialize a quoted CSS string through this printer. See
   * `Printer.serializeIdentifier` for the error-mapping rationale.
   */
  serializeString(this: Pinned<Printer>, v: Bytes): true | ThrownPrintErr {
    "use inline";
    try {
      serializeString_Printer(v, this);
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownPrintErr(true);
    }
    return true;
  }

  /**
   * Serialize a CSS name (identifier-tail escaping) through this printer.
   * See `Printer.serializeIdentifier` for the error-mapping rationale.
   */
  serializeName(this: Pinned<Printer>, v: Bytes): true | ThrownPrintErr {
    "use inline";
    try {
      serializeName_Printer(v, this);
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownPrintErr(true);
    }
    return true;
  }

  writeComment(this: Pinned<Printer>, comment: Bytes): true | ThrownPrintErr {
    if (failureOf(() => this.dest.writeAll(comment), ThrownErrorError) instanceof ThrownErrorError) {
      this.errorKind = new Err<PrinterErrorKind>(PrinterErrorKind.fmt_error, null);
      return new ThrownPrintErr(true);
    }
    const newLines = immutableCountChar(comment, 10);
    this.line = (this.line + newLines) >>> 0;
    this.col = 0;
    const lastLineStart = comment.length - (immutableLastIndexOfChar(comment, 10) ?? comment.length);
    this.col = (this.col + lastLineStart) >>> 0;
    return true;
  }

  /**
   * Writes a raw string to the underlying destination.
   *
   * NOTE: Is is assumed that the string does not contain any newline characters.
   * If such a string is written, it will break source maps.
   */
  writeStrString(this: Pinned<Printer>, s: string): true | ThrownPrintErr {
    this.col = (this.col + s.length) >>> 0;
    if (failureOf(() => this.dest.writeAll(bytesNear(s)), ThrownErrorError) instanceof ThrownErrorError) {
      this.errorKind = new Err<PrinterErrorKind>(PrinterErrorKind.fmt_error, null);
      return new ThrownPrintErr(true);
    }
    return true;
  }

  /**
   * Writes a raw string to the underlying destination.
   *
   * NOTE: Is is assumed that the string does not contain any newline characters.
   * If such a string is written, it will break source maps.
   */
  writeStr(this: Pinned<Printer>, s: Bytes): true | ThrownPrintErr {
    this.col = (this.col + s.length) >>> 0;
    if (failureOf(() => this.dest.writeAll(s), ThrownErrorError) instanceof ThrownErrorError) {
      this.errorKind = new Err<PrinterErrorKind>(PrinterErrorKind.fmt_error, null);
      return new ThrownPrintErr(true);
    }
    return true;
  }

  /**
   * Writes a raw string to the underlying destination.
   *
   * NOTE: Is is assumed that the string does not contain any newline characters.
   * If such a string is written, it will break source maps.
   */
  writeStrBuf(this: Pinned<Printer>, s: Pinned<Buf>): true | ThrownPrintErr {
    const s2 = s.bytes();
    this.col = (this.col + s2.length) >>> 0;
    if (failureOf(() => this.dest.writeAll(s2), ThrownErrorError) instanceof ThrownErrorError) {
      this.errorKind = new Err<PrinterErrorKind>(PrinterErrorKind.fmt_error, null);
      return new ThrownPrintErr(true);
    }
    return true;
  }

  /**
   * `write_str(&self.scratchbuf[range])` with the field borrows split so
   * callers can fill `scratchbuf` and flush it through the same `&mut self`.
   */
  writeScratchbuf(this: Pinned<Printer>, range: [usize, usize]): true | ThrownPrintErr {
    const s = cut(this.scratchbuf.room, range[0], range[1]);
    this.col = (this.col + s.length) >>> 0;
    if (failureOf(() => this.dest.writeAll(s), ThrownErrorError) instanceof ThrownErrorError) {
      this.errorKind = new Err<PrinterErrorKind>(PrinterErrorKind.fmt_error, null);
      return new ThrownPrintErr(true);
    }
    return true;
  }

  /**
   * Like `writeStr`, but newline-containing byte content is permitted:
   * `line`/`col` are tracked across newlines (matching `writeChar` applied
   * byte-by-byte), whereas `writeStr` debug-asserts that no newlines are
   * present. Used for raw token round-trip content (whitespace tokens,
   * comments, unparsed contents).
   */
  writeBytes(this: Pinned<Printer>, s: Bytes): true | ThrownPrintErr {
    // Unlike `writeStr`, newlines are allowed here; track line/col across them
    // (matching `writeChar` applied byte-by-byte) so source maps stay correct.
    const lastNewline = immutableLastIndexOfChar(s, 10);
    if (lastNewline !== null) {
      const newLines = immutableCountChar(s, 10);
      this.line = (this.line + newLines) >>> 0;
      this.col = s.length - lastNewline - 1;
    } else {
      this.col = (this.col + s.length) >>> 0;
    }
    if (failureOf(() => this.dest.writeAll(s), ThrownErrorError) instanceof ThrownErrorError) {
      this.errorKind = new Err<PrinterErrorKind>(PrinterErrorKind.fmt_error, null);
      return new ThrownPrintErr(true);
    }
    return true;
  }

  /**
   * Writes a formatted string to the underlying destination.
   *
   * NOTE: Is is assumed that the formatted string does not contain any newline characters.
   * If such a string is written, it will break source maps.
   */
  writeFmt(this: Pinned<Printer>, args: string): true | ThrownPrintErr {
    // assuming the writer comes from an ArrayList
    const start = Printer.getWrittenAmt(this.dest);
    if (failureOf(() => this.dest.writeFmt(args), ThrownErrorError) instanceof ThrownErrorError) {
      this.errorKind = new Err<PrinterErrorKind>(PrinterErrorKind.fmt_error, null);
      return new ThrownPrintErr(true);
    }
    const written = Printer.getWrittenAmt(this.dest) - start;
    this.col = (this.col + written) >>> 0;
    return true;
  }

  static replaceDots(s: Bytes): Bytes {
    "use inline";
    const str_ = allocSliceCopy2(s);
    for (let i = 0; i < str_.length; i++) if (str_[i] === ch(".")) str_[i] = ch("-");
    return str_;
  }

  /** An `Ident` prints as written. A `Ref` is a local name of a CSS module and prints hashed. */
  writeIdentOrRef(this: Pinned<Printer>, ident: IdentOrRef): true | ThrownPrintErr {
    if (ident.kind === IdentOrRefKind.Ident) {
      const identifier = ident.value;
      return this.serializeIdentifier(identifier);
    }
    const ref2 = ident.value;
    if (this.localNames === null) {
      const ref_ = this.symbols.follow(ref2);
      const symbol = this.symbols.getConst(ref_);
      if (symbol === null) {
        this.errorKind = new Err<PrinterErrorKind>(PrinterErrorKind.fmt_error, null);
        return new ThrownPrintErr(true);
      }
      return this.writeIdent(symbol.originalName, true);
    }
    const name = this.lookupSymbol(ref2);
    return this.serializeIdentifier(name);
  }

  /**
   * Writes a CSS identifier to the underlying destination, escaping it
   * as appropriate. If the `cssModules` option was enabled, then a hash
   * is added.
   */
  writeIdent(this: Pinned<Printer>, ident: Bytes, handleCssModule: boolean): true | ThrownPrintErr {
    if (handleCssModule) {
      if (this.cssModule !== null) {
        // Copy the `'a`-lifetime references out of `cssModule` up front so
        // the closure can hold the sole `&mut self`.
        const sourceIndex = this.loc.sourceIndex;
        const m = this.cssModule;
        const all = m.sources.room[sourceIndex];
        const config = m.config;
        const hash = m.hashes.room[sourceIndex];
        let first: boolean = true;
        let err: true | null = null as true | null;
        config.pattern.write(hash, all, ident, (s, replaceDots) => {
          if (err !== null) return;
          // PERF: stack fallback?
          const s2 = !replaceDots ? s : Printer.replaceDots(s);
          this.col = (this.col + s2.length) >>> 0;
          let r: true | ThrownErrorError;
          if (first) {
            first = false;
            r = failureOf(() => serializeIdentifier_Printer(s2, this), ThrownErrorError);
          } else {
            r = failureOf(() => serializeName_Printer(s2, this), ThrownErrorError);
          }
          if (r instanceof ThrownErrorError) {
            err = true as true | null;
            return;
          }
        });
        if (err !== null) return new ThrownPrintErr(true);
        return true;
      }
    }
    return this.serializeIdentifier(ident);
  }

  writeDashedIdent(this: Pinned<Printer>, ident: Bytes): true | ThrownPrintErr {
    const result = this.writeStr(letters("--"));
    if (result instanceof ThrownPrintErr) return result;
    const m = this.cssModule;
    const dashedIdents = m !== null && m.config.dashedIdents;
    if (dashedIdents) {
      const sourceIndex = this.loc.sourceIndex;
      const m = this.cssModule!;
      const all = m.sources.room[sourceIndex];
      const config = m.config;
      const hash = m.hashes.room[sourceIndex];
      let err: true | null = null as true | null;
      config.pattern.write(hash, all, cut(ident, 2), (s, replaceDots) => {
        if (err !== null) return;
        const s2 = !replaceDots ? s : Printer.replaceDots(s);
        this.col = (this.col + s2.length) >>> 0;
        const result = failureOf(() => serializeName_Printer(s2, this), ThrownErrorError);
        if (result instanceof ThrownErrorError) {
          err = true as true | null;
          return;
        }
      });
      if (err !== null) return new ThrownPrintErr(true);
    }
    return this.serializeName(cut(ident, 2));
  }

  /** Write a single character to the underlying destination. */
  writeChar(this: Pinned<Printer>, char_: u8): true | ThrownPrintErr {
    if (char_ === 10) {
      this.line = (this.line + 1) >>> 0;
      this.col = 0;
    } else {
      this.col = (this.col + 1) >>> 0;
    }
    if (failureOf(() => this.dest.writeByte(char_), ThrownErrorError) instanceof ThrownErrorError) {
      this.errorKind = new Err<PrinterErrorKind>(PrinterErrorKind.fmt_error, null);
      return new ThrownPrintErr(true);
    }
    return true;
  }

  /**
   * Writes a newline character followed by indentation.
   * If the `minify` option is enabled, then nothing is printed.
   */
  newline(this: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    if (this.minify) return true;
    const result = this.writeChar(10);
    if (result instanceof ThrownPrintErr) return result;
    return this.writeIndent();
  }

  /**
   * Writes a delimiter character, followed by whitespace (depending on the `minify` option).
   * If `wsBefore` is true, then whitespace is also written before the delimiter.
   */
  delim(this: Pinned<Printer>, delim_: u8, wsBefore: boolean): true | ThrownPrintErr {
    if (wsBefore) {
      const result = this.whitespace();
      if (result instanceof ThrownPrintErr) return result;
    }
    const result = this.writeChar(delim_);
    if (result instanceof ThrownPrintErr) return result;
    return this.whitespace();
  }

  /**
   * Writes a single whitespace character, unless the `minify` option is enabled.
   *
   * Use `writeChar` instead if you wish to force a space character to be written,
   * regardless of the `minify` option.
   */
  whitespace(this: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    if (this.minify) return true;
    return this.writeChar(ch(" "));
  }

  /** Ends the output with `newline()`; returns the recorded error if printing failed. */
  finish(this: Pinned<Printer>, printed: true | ThrownPrintErr): void {
    let e: ThrownPrintErr;
    let result: true | ThrownPrintErr;
    tried: {
      if (printed instanceof ThrownPrintErr) {
        e = printed;
      } else {
        const newline = this.newline();
        if (newline instanceof ThrownPrintErr) {
          e = newline;
        } else {
          result = newline;
          break tried;
        }
      }
      result = e;
    }
    if (!(result instanceof ThrownPrintErr)) return;
    throw new ThrownErrPrinterErrorKind(this.errorKind!);
  }

  /**
   * Writes a `{ ... }` block envelope: optional leading whitespace, `{`,
   * indent, the caller-supplied body, dedent, trailing newline, `}`.
   *
   * This is the shared shape used by every nested-rule at-rule printer
   * (`@media`, `@supports`, `@container`, `@layer`, `@starting-style`,
   * `@-moz-document`, unknown at-rules). The body closure is responsible
   * for its own leading `newline()` if it wants one — per-item printers
   * (e.g. `@font-face`, `@keyframes`) interleave newlines differently.
   */
  block(this: Pinned<Printer>, f: (a: Pinned<Printer>) => true | ThrownPrintErr): true | ThrownPrintErr {
    const result = this.whitespace();
    if (result instanceof ThrownPrintErr) return result;
    const writeChar = this.writeChar(ch("{"));
    if (writeChar instanceof ThrownPrintErr) return writeChar;
    this.indent();
    const f2 = f(this);
    if (f2 instanceof ThrownPrintErr) return f2;
    this.pendingSemicolon = false;
    this.dedent();
    const newline = this.newline();
    if (newline instanceof ThrownPrintErr) return newline;
    return this.writeChar(ch("}"));
  }

  /**
   * Writes each item via `f`, calling `sep` *between* items (not before the
   * first, not after the last). All errors short-circuit via `?`.
   *
   * This is the canonical replacement for the open-coded
   * `let mut first = true; for x in iter { if !first { <sep>? } first = false; <body>? }`
   * loop that pervades `toCss` impls.
   *
   * `sep` is a closure — not a `u8` — because the dominant separator in CSS
   * printing is `delim` (minify-aware whitespace around a byte),
   * and several sites need a multi-statement or `minify`-conditional separator.
   */
  writeSeparated<I extends SliceOf<U>, U>(
    this: Pinned<Printer>,
    iter: I,
    sep: (a: Pinned<Printer>) => true | ThrownPrintErr,
    f: (a: Pinned<Printer>, b: U) => true | ThrownPrintErr,
  ): true | ThrownPrintErr {
    let first: boolean = true;
    for (const item of iter) {
      if (first) {
        first = false;
      } else {
        const result = sep(this);
        if (result instanceof ThrownPrintErr) return result;
      }
      const result = f(this, item);
      if (result instanceof ThrownPrintErr) return result;
    }
    return true;
  }

  /**
   * Writes each item via `f`, calling `sep` *between* items (not before the
   * first, not after the last). All errors short-circuit via `?`.
   *
   * This is the canonical replacement for the open-coded
   * `let mut first = true; for x in iter { if !first { <sep>? } first = false; <body>? }`
   * loop that pervades `toCss` impls.
   *
   * `sep` is a closure — not a `u8` — because the dominant separator in CSS
   * printing is `delim` (minify-aware whitespace around a byte),
   * and several sites need a multi-statement or `minify`-conditional separator.
   */
  writeSeparated_2<I extends ListLike<U>, U, V>(
    this: Pinned<Printer>,
    iter: I,
    sep: (a: Pinned<Printer>) => true | ThrownPrintErr,
    f: (a: Pinned<Printer>, b: U) => true | ThrownPrintErr,
  ): true | ThrownPrintErr {
    let first: boolean = true;
    for (const item of iter.all()) {
      if (first) {
        first = false;
      } else {
        const result = sep(this);
        if (result instanceof ThrownPrintErr) return result;
      }
      const result = f(this, item);
      if (result instanceof ThrownPrintErr) return result;
    }
    return true;
  }

  /**
   * `writeSeparated` with the most common separator,
   * `delim(b',', false)`.
   */
  writeCommaSeparatedLasting(
    this: Pinned<Printer>,
    iter: Lasting<Pinned<GenericSelector>[]>,
    f: (a: Pinned<Printer>, b: Pinned<GenericSelector>) => true | ThrownPrintErr,
  ): true | ThrownPrintErr {
    "use inline";
    return this.writeSeparated(
      iter,
      d => {
        const delim = d.delim(ch(","), false);
        if (delim instanceof ThrownPrintErr) return delim;
        return true;
      },
      f,
    );
  }

  /**
   * `writeSeparated` with the most common separator,
   * `delim(b',', false)`.
   */
  writeCommaSeparated<I extends ListLike<U>, U, V>(
    this: Pinned<Printer>,
    iter: I,
    f: (a: Pinned<Printer>, b: U) => true | ThrownPrintErr,
  ): true | ThrownPrintErr {
    "use inline";
    return this.writeSeparated_2<I, U, V>(
      iter,
      d => {
        const delim = d.delim(ch(","), false);
        if (delim instanceof ThrownPrintErr) return delim;
        return true;
      },
      f,
    );
  }

  /** Increases the current indent level. */
  indent(this: Pinned<Printer>): void {
    this.indentAmt = saturatingAddU32(this.indentAmt, 2);
  }

  /** Decreases the current indent level. */
  dedent(this: Pinned<Printer>): void {
    this.indentAmt = Math.max(this.indentAmt - 2, 0);
  }

  writeIndent(this: Pinned<Printer>): true | ThrownPrintErr {
    if (this.indentAmt > 0) {
      // try this.writeStr(this.getIndent(this.ident));
      if (failureOf(() => this.dest.splatByteAll(ch(" "), this.indentAmt), ThrownErrorError) instanceof ThrownErrorError) {
        this.errorKind = new Err<PrinterErrorKind>(PrinterErrorKind.fmt_error, null);
        return new ThrownPrintErr(true);
      }
    }
    return true;
  }
}
