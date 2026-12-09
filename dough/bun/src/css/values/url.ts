"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, isSame } from "../../../rust/bytes.ts";
import { failureOf } from "../../../rust/core.ts";
import { pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { FLAGS_IS_INTERNAL } from "../../ast/import-record.ts";
import { ImportKind } from "../../ast/index.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { vecWriteAll } from "../../bun-core/util.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { type Parser, serializeString, serializeUnquotedUrl } from "../css-parser.ts";
import { Err, PrinterErrorKind } from "../error.ts";
import type { Printer } from "../printer.ts";
import type { Wyhash } from "../../wyhash/index.ts";

/** A CSS [url()](https://www.w3.org/TR/css-values-4/#urls) value. */
export class CssUrl implements Value {
  constructor(
    /** The url as written. */
    readonly text: Bytes,
    /** The import record of this `url()`. */
    readonly importRecordIdx: u32,
  ) {}

  static new(text: Bytes, importRecordIdx: u32): CssUrl {
    return new CssUrl(text, importRecordIdx);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const importRecord = dest.importRecord(this.importRecordIdx);
    if (importRecord instanceof ThrownPrintErr) return importRecord;
    const isInternal = (importRecord.flags & FLAGS_IS_INTERNAL) !== 0;
    const importRecordUrl = dest.getImportRecordUrl(this.importRecordIdx);
    if (importRecordUrl instanceof ThrownPrintErr) return importRecordUrl;
    const [url, isPlaceholder] = importRecordUrl;
    // The path that replaces a placeholder can hold a space or a parenthesis: keep the quotes.
    if (dest.minify && !isInternal && !isPlaceholder) {
      const buf = pinned(new Buf());
      // PERF(alloc) we could use stack fallback here?
      let result: true | ThrownErrorError;
      try {
        vecWriteAll(buf, letters("url("));
        serializeUnquotedUrl(url, buf, vecWriteAll);
        vecWriteAll(buf, letters(")"));
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        result = e;
      }
      if (result instanceof ThrownErrorError) {
        dest.errorKind = new Err<PrinterErrorKind>(PrinterErrorKind.fmt_error, null);
        return new ThrownPrintErr(true);
      }
      // If the unquoted url is longer than it would be quoted (e.g. `url("...")`)
      // then serialize as a string and choose the shorter version.
      if (buf.length > url.length + 7) {
        const buf2 = pinned(new Buf());
        // PERF(alloc) we could use stack fallback here?
        // `Vec<u8>: WriteAll<Error = Infallible>` — cannot fail.
        failureOf(() => serializeString(url, buf2, vecWriteAll), ThrownErrorError);
        if (buf2.length + 5 < buf.length) {
          const writeStrString = dest.writeStrString("url(");
          if (writeStrString instanceof ThrownPrintErr) return writeStrString;
          const writeStrBuf = dest.writeStrBuf(buf2);
          if (writeStrBuf instanceof ThrownPrintErr) return writeStrBuf;
          return dest.writeChar(ch(")"));
        }
      }
      const writeStrBuf = dest.writeStrBuf(buf);
      if (writeStrBuf instanceof ThrownPrintErr) return writeStrBuf;
    } else {
      const writeStrString = dest.writeStrString("url(");
      if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      const destSerializeString = dest.serializeString(url);
      if (destSerializeString instanceof ThrownPrintErr) return destSerializeString;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
    }
    return true;
  }

  deepClone(): CssUrl {
    return this;
  }

  /** Each `url()` has its own import record, so the text decides. */
  eql(other: CssUrl): boolean {
    return isSame(this.text, other.text);
  }

  hash(hasher: Pinned<Wyhash>): void {
    hasher.update(this.text);
  }

  eqlUrlUrl(other: CssUrl): boolean {
    return this.eql(other);
  }

  hashWyhash(hasher: Pinned<Wyhash>): void {
    this.hash(hasher);
  }

  deepCloneDeepClone(): CssUrl {
    return this.deepClone();
  }
}

export function urlParse(input: Pinned<Parser>): CssUrl {
  const startPos = input.input.tokenizer.position;
  const url = input.expectUrl();
  const endPos = input.input.tokenizer.position;
  const importRecordIdx = input.addImportRecord(url, startPos, endPos, ImportKind.Url);
  return CssUrl.new(url, importRecordIdx);
}
