"use on demand";
import { Buf, stripSuffix } from "../../rust/buf.ts";
import { type Bytes, bytesOf, isAsciiHexDigit, startsWithText } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { decodeAlloc, decodeLen, encodeAppend, encodeLen } from "../base64/index.ts";
import { trim, trimRight } from "../bun-alloc/index.ts";
import { hexByteUpper, hexPairValue } from "../bun-core/fmt.ts";
import { eqlCaseInsensitiveAsciiCheckLength, wtf8ByteSequenceLength } from "../bun-core/index.ts";
import { contains, immutableIndexOfChar, isValidUtf8 } from "../bun-core/string/immutable.ts";
import { jsWhitespaceLen, trimJsWhitespace } from "../bun-core/string/immutable/whitespace.ts";
import { ThrownParseDataURLError } from "../common/records.ts";
import { MimeType } from "../http-types/mime-type.ts";

function dataUrlBufAppendSlice<T extends DataUrlBufAppendSlice>(self: T, slice: Bytes): void {
  "use inline";
  if (self instanceof Buf) return vecAppendSlice(self, slice);
  return self.appendSlice(slice);
}

type DataUrlBufAppendSlice = Buf | CountingBuf;

function dataUrlBufAppend<T extends DataUrlBufAppend>(self: T, given: u8): void {
  "use inline";
  if (self instanceof Buf) return vecAppend(self, given);
  return self.append(given);
}

type DataUrlBufAppend = Buf | CountingBuf;

/** possible errors for decode and encode */
const enum EncodeError {
  InvalidCharacter,
  OutOfMemory,
}

function strFromParseDataURLError(): string {
  return "InvalidDataURL";
}

/** Returns the error name string. */
export function parseDataURLErrorName(): string {
  return strFromParseDataURLError();
}

function strFromDecodeDataError(decodeDataError: DecodeDataError): string {
  "use inline";
  switch (decodeDataError) {
    case DecodeDataError.InvalidCharacter:
      return "InvalidCharacter";
    case DecodeDataError.OutOfMemory:
      return "OutOfMemory";
    default:
      return "Base64DecodeError";
  }
}

/** Error set of [`DataURL.decodeData`]: `EncodeError || error{Base64DecodeError}`. */
const enum DecodeDataError {
  InvalidCharacter,
  OutOfMemory,
  Base64DecodeError,
}

/** Returns the error name string. */
export function decodeDataErrorName(self: DecodeDataError): string {
  "use inline";
  return strFromDecodeDataError(self);
}

function decodeDataErrorFrom(e: EncodeError): DecodeDataError {
  "use inline";
  if (e === EncodeError.InvalidCharacter) return DecodeDataError.InvalidCharacter;
  return DecodeDataError.OutOfMemory;
}

/** returns true if str starts with a valid path character or a percent encoded octet */
function percentEncodingIsPchar(str: Bytes): boolean {
  switch (str[0]) {
    case ch("a"):
    case ch("b"):
    case ch("c"):
    case ch("d"):
    case ch("e"):
    case ch("f"):
    case ch("g"):
    case ch("h"):
    case ch("i"):
    case ch("j"):
    case ch("k"):
    case ch("l"):
    case ch("m"):
    case ch("n"):
    case ch("o"):
    case ch("p"):
    case ch("q"):
    case ch("r"):
    case ch("s"):
    case ch("t"):
    case ch("u"):
    case ch("v"):
    case ch("w"):
    case ch("x"):
    case ch("y"):
    case ch("z"):
    case ch("A"):
    case ch("B"):
    case ch("C"):
    case ch("D"):
    case ch("E"):
    case ch("F"):
    case ch("G"):
    case ch("H"):
    case ch("I"):
    case ch("J"):
    case ch("K"):
    case ch("L"):
    case ch("M"):
    case ch("N"):
    case ch("O"):
    case ch("P"):
    case ch("Q"):
    case ch("R"):
    case ch("S"):
    case ch("T"):
    case ch("U"):
    case ch("V"):
    case ch("W"):
    case ch("X"):
    case ch("Y"):
    case ch("Z"):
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
    case ch("-"):
    case ch("."):
    case ch("_"):
    case ch("~"):
    case ch("!"):
    case ch("$"):
    case ch("&"):
    case ch("'"):
    case ch("("):
    case ch(")"):
    case ch("*"):
    case ch("+"):
    case ch(","):
    case ch(";"):
    case ch("="):
    case ch(":"):
    case ch("@"):
      return true;
    case ch("%"):
      return str.length >= 3 && isAsciiHexDigit(str[1]) && isAsciiHexDigit(str[2]);
    default:
      return false;
  }
}

/** Replaces percent encoded entities within `path` without throwing an error if other URL unsafe characters are present */
function percentEncodingDecodeUnstrict(path: Bytes): Pinned<Buf> | null {
  return percentEncodingDecode(path, false);
}

function percentEncodingDecode(path: Bytes, strict: boolean): Pinned<Buf> | null {
  let ret: Pinned<Buf> | null = null;
  // errdefer: `ret` is a Vec — drops automatically on `?` error path
  let retIndex: usize = 0;
  let i: usize = 0;
  while (i < path.length) {
    if (path[i] === ch("%") && path.length - i >= 3 && isAsciiHexDigit(path[i + 1]) && isAsciiHexDigit(path[i + 2])) {
      if (ret === null) {
        const buf = pinned(Buf.filled(path.length, 0));
        buf.room.set(path.subarray(0, i));
        ret = buf;
        retIndex = i;
      }
      // charToDigit can't fail because the chars are validated earlier
      ret.room[retIndex] = hexPairValue(path[i + 1], path[i + 2])!;
      retIndex++;
      i += 2;
    } else {
      if (path[i] !== ch("/") && !percentEncodingIsPchar(path.subarray(i)) && strict)
        throw new ThrownEncodeError(EncodeError.InvalidCharacter);
      if (ret !== null) {
        ret.room[retIndex] = path[i];
        retIndex++;
      }
    }
    i++;
  }
  if (ret !== null) {
    ret.truncate(retIndex);
    return ret;
  }
  return null;
}

/** TAB, LF, FF, CR, SPACE (https://infra.spec.whatwg.org/#ascii-whitespace) */
const ASCII_WHITESPACE: Bytes = bytesOf("\t\n\f\r ");

/** Data: URL processor step 11: `;`, optional spaces, case-insensitive `base64`. */
function stripBase64Marker(mimeType: Bytes): Bytes | null {
  if (mimeType.length < MARKER.length) return null;
  const at = mimeType.length - MARKER.length;
  const rest = mimeType.subarray(0, at);
  const marker = mimeType.subarray(at);
  if (!eqlCaseInsensitiveAsciiCheckLength(marker, MARKER)) return null;
  return stripSuffix(trimRight(rest, letters(" ")), ";");
}

const MARKER: Bytes = bytesOf("base64");

export class DataURL implements Value {
  constructor(
    public mimeType: Bytes,
    readonly data: Bytes,
    public isBase64: boolean,
  ) {}

  moved(): DataURL {
    return new DataURL(this.mimeType, this.data, this.isBase64);
  }

  static parse(url: Bytes): Pinned<DataURL> | null {
    "use inline";
    if (!startsWithText(url, "data:")) return null;
    return DataURL.parseWithoutCheck(url);
  }

  /** https://fetch.spec.whatwg.org/#data-url-processor */
  static parseWithoutCheck(url: Bytes): DataURL {
    const comma = immutableIndexOfChar(url, ch(","));
    if (comma === null) throw new ThrownParseDataURLError(true);
    const parsed = pinned(new DataURL(trim(url.subarray(5, comma), ASCII_WHITESPACE), url.subarray(comma + 1), false));
    const mimeType = stripBase64Marker(parsed.mimeType);
    if (mimeType !== null) {
      parsed.mimeType = mimeType;
      parsed.isBase64 = true;
    }
    return parsed.moved();
  }

  decodeMimeType(this: Pinned<DataURL>): MimeType {
    return MimeType.init(this.mimeType);
  }

  /** Decodes the data from the data URL. Always returns an owned slice. */
  decodeData(this: Pinned<DataURL>): Buf {
    "use inline";
    // `import` and the bundler also take the URL-safe alphabet.
    return this.decodeDataWith(base64 => {
      const decoded = pinned(decodeAlloc(base64));
      return decoded.length === decodeLen(base64) ? decoded : null;
    });
  }

  decodeDataWith(this: Pinned<DataURL>, decodeBase64: (a: Bytes) => Pinned<Buf> | null): Buf {
    const percentDecodedOwned = viaEncodeError(() => percentEncodingDecodeUnstrict(this.data));
    const percentDecoded = percentDecodedOwned !== null ? percentDecodedOwned.bytes() : this.data;
    if (this.isBase64) {
      const buf = decodeBase64(percentDecoded);
      if (buf === null) throw new ThrownDecodeDataError(DecodeDataError.Base64DecodeError);
      return buf.moved();
    }
    return Buf.of(percentDecoded);
  }

  /** Returns the shorter of either a base64-encoded or percent-escaped data URL */
  static encodeStringAsShortestDataUrl(mimeType: Bytes, text: Bytes): Buf {
    // Calculate base64 version
    const base64EncodeLen2 = encodeLen(text);
    const totalBase64EncodeLen = 5 + mimeType.length + 8 + base64EncodeLen2;
    const counter = pinned(new CountingBuf(0));
    const success = DataURL.encodeStringAsPercentEscapedDataUrl(counter, mimeType, text);
    if (success) {
      if (counter.len <= totalBase64EncodeLen) {
        const buf = pinned(new Buf());
        // errdefer: `buf` drops automatically
        const success = DataURL.encodeStringAsPercentEscapedDataUrl(buf, mimeType, text);
        if (success) return buf.moved();
      }
    }
    return DataURL.encodeAsBase64DataUrl(mimeType, text);
  }

  static encodeAsBase64DataUrl(mimeType: Bytes, bytes: Bytes): Buf {
    const url = pinned(new Buf(5 + mimeType.length + 8 + encodeLen(bytes)));
    url.addShort(0x3a61746164n, 5);
    url.add(mimeType);
    url.addShort(0x2c3436657361623bn, 8);
    encodeAppend(url, bytes);
    return url.moved();
  }

  /** Vite's `svgToDataURL`, except that invalid UTF-8 is base64-encoded instead of replaced with U+FFFD. */
  static encodeSvgAsDataUrl(svg: Bytes): Buf {
    let holds: boolean = !isValidUtf8(svg) || contains(svg, letters("<text")) || contains(svg, letters("<foreignObject"));
    if (!holds) {
      block: {
        // Vite's `/"[^"']*'[^"]*"|'[^'"]*"[^']*'/`, i.e. a quote, then the other kind, then the first kind again.
        const all = pinned(new Vec<u8>());
        for (const item of svg) {
          if (!(item === 34 || item === 39)) continue;
          all.push(item);
        }
        let quotes = all.all();
        const left = quotes;
        if (left.length > 0) quotes = subarray(left, 1);
        let previous: u8 | null = left.length > 0 ? left[0] : null;
        for (;;) {
          const left = quotes;
          if (left.length > 0) quotes = subarray(left, 1);
          if (left.length === 0) break;
          const quote = left[0];
          if (previous !== null && previous !== quote) {
            const ref: Gc<Ref<Lasting<u8[]>>> = new Ref<Lasting<u8[]>>(quotes);
            let found: boolean = false;
            for (;;) {
              const left = ref.value;
              if (left.length === 0) break;
              ref.value = subarray(left, 1);
              if (left[0] !== quote) {
                found = true;
                break;
              }
            }
            if (found) {
              holds = true;
              break block;
            }
          }
          previous = quote;
        }
        holds = false;
      }
    }
    if (holds) return DataURL.encodeAsBase64DataUrl(MIME_TYPE, svg);
    const text = trimJsWhitespace(svg);
    const url = pinned(new Buf(6 + MIME_TYPE.length + text.length * 2));
    url.addShort(0x3a61746164n, 5);
    url.add(MIME_TYPE);
    url.push(ch(","));
    let at: usize = 0;
    while (at < text.length) {
      let end: usize = at;
      for (;;) {
        const len = jsWhitespaceLen(text.subarray(end));
        if (len < 1) break;
        end += len;
      }
      if (end > at) {
        if (!(text[at - 1] === ch(">") && text[end] === ch("<"))) url.addShort(0x303225n, 3);
        at = end;
        continue;
      }
      const byte = text[at];
      switch (byte) {
        case ch('"'):
          url.push(ch("'"));
          break;
        case ch("%"):
          url.addShort(0x353225n, 3);
          break;
        case ch("#"):
          url.addShort(0x333225n, 3);
          break;
        case ch("<"):
          url.addShort(0x633325n, 3);
          break;
        case ch(">"):
          url.addShort(0x653325n, 3);
          break;
        default:
          url.push(byte);
      }
      at++;
    }
    return url.moved();
  }

  static encodeStringAsPercentEscapedDataUrl<U extends DataUrlBufAppendSlice & DataUrlBufAppend>(
    buf: U,
    mimeType: Bytes,
    text: Bytes,
  ): boolean {
    dataUrlBufAppendSlice(buf, letters("data:"));
    dataUrlBufAppendSlice(buf, mimeType);
    dataUrlBufAppend(buf, ch(","));
    // Scan for trailing characters that need to be escaped
    let trailingStart: usize = text.length;
    while (trailingStart > 0) {
      const c = text[trailingStart - 1];
      if (c > 32 || c === 9 || c === 10 || c === 13) break;
      trailingStart--;
    }
    if (!isValidUtf8(text)) return false;
    let i: usize = 0;
    let runStart: usize = 0;
    // TODO: vectorize this
    while (i < text.length) {
      const firstByte = text[i];
      // Check if we need to escape this character
      const needsEscape =
        firstByte === 9 ||
        firstByte === 10 ||
        firstByte === 13 ||
        firstByte === ch("#") ||
        i >= trailingStart ||
        (firstByte === ch("%") && i + 2 < text.length && isAsciiHexDigit(text[i + 1]) && isAsciiHexDigit(text[i + 2]));
      if (needsEscape) {
        if (runStart < i) dataUrlBufAppendSlice(buf, text.subarray(runStart, i));
        const [hi, lo]: Bytes = hexByteUpper(firstByte);
        dataUrlBufAppend(buf, ch("%"));
        dataUrlBufAppend(buf, hi);
        dataUrlBufAppend(buf, lo);
        runStart = i + 1;
      }
      i += wtf8ByteSequenceLength(firstByte);
    }
    if (runStart < text.length) dataUrlBufAppendSlice(buf, text.subarray(runStart));
    return true;
  }
}

const MIME_TYPE: Bytes = bytesOf("image/svg+xml");

function vecAppendSlice(self: Pinned<Buf>, slice: Bytes): void {
  self.add(slice);
}

function vecAppend(self: Pinned<Buf>, c: u8): void {
  self.push(c);
}

class CountingBuf implements Value {
  constructor(public len: usize) {}

  appendSlice(this: Pinned<CountingBuf>, slice: Bytes): void {
    this.len += slice.length;
  }

  append(this: Pinned<CountingBuf>, given: u8): void {
    this.len++;
  }
}

export class ThrownDecodeDataError {
  constructor(readonly error: DecodeDataError) {}
}

class ThrownEncodeError {
  constructor(readonly error: EncodeError) {}
}

function viaEncodeError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownEncodeError)) throw e;
    throw new ThrownDecodeDataError(decodeDataErrorFrom(e.error));
  }
}
