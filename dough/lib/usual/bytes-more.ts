// What few programs ask of buffers
import { $bytesOf, Buffer } from "./bytes.ts";
import { $CodedRangeError, $isOutOfRange, $mustBe } from "./coded.ts";
import { $Uint8Array, ArrayBuffer } from "./typed.ts";

function part(all: Buffer, encoding: string, from: int, to: int): string {
  if (from < 0 || to > all.$items.length) throw new $CodedRangeError("ERR_OUT_OF_RANGE", "Index out of range");
  return all.toString(encoding, from, to);
}

function put(all: Buffer, encoding: string, s: string, at: int, length: int | undefined): int {
  const room = all.$items.length - at, isCut = encoding !== "ascii" && encoding !== "latin1" && encoding !== "utf8";
  if (at < 0 || room < 0) throw new $CodedRangeError("ERR_BUFFER_OUT_OF_BOUNDS", '"offset" is outside of buffer bounds');
  if (length !== undefined && (length < 0 || (length > room && !isCut))) throw new $CodedRangeError("ERR_BUFFER_OUT_OF_BOUNDS", '"length" is outside of buffer bounds');
  return all.write(s, at, Math.min(length ?? room, room), encoding);
}

export abstract class Buffer$rare {
  static get poolSize(): number {
    return 8192;
  }

  static copyBytesFrom<T>(view: T, offset: int = 0, length?: int): Buffer {
    return $asMade(view, (it): Buffer => {
      if ($kindOf(it) !== $Kind.Typed) $mustBe("view", "of type TypedArray", it);
      if (offset < 0) $isOutOfRange("offset", ">= 0 && <= 9007199254740991", offset);
      if (length !== undefined && length < 0) $isOutOfRange("length", ">= 0 && <= 9007199254740991", length);
      return Buffer.$of(it.$all().slice(offset * it.BYTES_PER_ELEMENT, length === undefined ? it.byteLength : (offset + length) * it.BYTES_PER_ELEMENT));
    }, "Typed", (): Buffer => $mustBe("view", "of type TypedArray", view));
  }

  get offset(): int {
    return this.byteOffset;
  }

  get parent(): ArrayBuffer {
    return this.buffer;
  }

  inspect(): string {
    const p = new $Printer(0, 8);
    p.value(this);
    return p.out.finish();
  }

  toLocaleString(encoding: string = "utf8", from: int = 0, to: int = this.$items.length): string {
    return this.toString(encoding, from, to);
  }

  asciiSlice(from: int = 0, to: int = this.$items.length): string {
    return part(this, "ascii", from, to);
  }

  asciiWrite(s: string, at: int = 0, length?: int): int {
    return put(this, "ascii", s, at, length);
  }

  base64Slice(from: int = 0, to: int = this.$items.length): string {
    return part(this, "base64", from, to);
  }

  base64Write(s: string, at: int = 0, length?: int): int {
    return put(this, "base64", s, at, length);
  }

  base64urlSlice(from: int = 0, to: int = this.$items.length): string {
    return part(this, "base64url", from, to);
  }

  base64urlWrite(s: string, at: int = 0, length?: int): int {
    return put(this, "base64url", s, at, length);
  }

  hexSlice(from: int = 0, to: int = this.$items.length): string {
    return part(this, "hex", from, to);
  }

  hexWrite(s: string, at: int = 0, length?: int): int {
    return put(this, "hex", s, at, length);
  }

  latin1Slice(from: int = 0, to: int = this.$items.length): string {
    return part(this, "latin1", from, to);
  }

  latin1Write(s: string, at: int = 0, length?: int): int {
    return put(this, "latin1", s, at, length);
  }

  ucs2Slice(from: int = 0, to: int = this.$items.length): string {
    return part(this, "ucs2", from, to);
  }

  ucs2Write(s: string, at: int = 0, length?: int): int {
    return put(this, "ucs2", s, at, length);
  }

  utf16leSlice(from: int = 0, to: int = this.$items.length): string {
    return part(this, "utf16le", from, to);
  }

  utf16leWrite(s: string, at: int = 0, length?: int): int {
    return put(this, "utf16le", s, at, length);
  }

  utf8Slice(from: int = 0, to: int = this.$items.length): string {
    return part(this, "utf8", from, to);
  }

  utf8Write(s: string, at: int = 0, length?: int): int {
    return put(this, "utf8", s, at, length);
  }
}

export abstract class $Uint8Array$rare {
  setFromHex(s: string): $Placed<{ read: number; written: number }> {
    if (s.length % 2 !== 0) throw new SyntaxError("Uint8Array.prototype.setFromHex requires a string of even length");
    const some = s.slice(0, this.$items.length * 2), bytes = $bytesOf(some, "hex");
    this.$items.set(bytes);
    if (bytes.length * 2 < some.length || $hasWide($baseOf(s), $startOf(s), s.length)) throw new SyntaxError('Uint8Array.prototype.setFromHex requires a string containing only "0123456789abcdefABCDEF"');
    return { read: some.length, written: bytes.length };
  }

  /** It traps where it would have to leave a part of what it has read. */
  setFromBase64(s: string, options?): $Placed<{ read: number; written: number }> {
    let bytes: $Uint8Array;
    try {
      bytes = $Uint8Array.fromBase64(s, options);
    } catch {
      check(s.length <= 4);
      throw new SyntaxError("Uint8Array.prototype.setFromBase64 requires a valid base64 string");
    }
    const fits = bytes.$items.length <= this.$items.length, written = fits ? bytes.$items.length : this.$items.length - (this.$items.length % 3);
    check((fits && options === undefined) || ![" ", "\t", "\n", "\f", "\r"].some(blank => s.includes(blank)));
    this.$items.set(bytes.$items.subarray(0, written));
    return { read: fits && (s.length % 4 === 0 || written % 3 !== 0) ? s.length : Math.trunc(written / 3) * 4, written };
  }
}
