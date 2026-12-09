"use on demand";
import { Buf, utf8Of } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf } from "../../rust/bytes.ts";
import { Formatter } from "../../rust/formatting.ts";
import { checkedAddUsize } from "../../rust/integers.ts";
import { type Aim, aim, aimed, loadedAll } from "../../rust/pointers.ts";
import { pinned } from "../../rust/vec.ts";
import { latin1 } from "dough";
import { FormatterAsWrite_2, StringAsWrite_2, loadNpmPackage } from "../ahead.ts";
import { ErrorTag, ThrownErrorError } from "../bun-core/error.ts";
import { strUtf8 } from "../bun-core/string/immutable.ts";
import { Write as UtilWrite, flush, splatByteAll, writeByte, writtenLen } from "../bun-core/util.ts";
import { type ExternalSlice, loadExternalSlice } from "../install-types/resolver-hooks.ts";
import type { NpmPackage } from "../install/npm.ts";
import { Write as FmtWrite } from "../model/core/fmt.ts";
import { type Utf8Chunk, Utf8Chunks } from "../model/core/str/lossy.ts";
import type { ExternalString } from "../semver/index.ts";

export class AsFmtAsWrite_2 extends FmtWrite {
  constructor(readonly it: Pinned<AsFmt>) {
    super();
  }

  writeStr(a: string): true | null {
    return this.it.writeStr(a);
  }

  writeChar(a: u32): true | null {
    return this.it.writeStr(utf8Of(a));
  }

  writeFmt(a: string): true | null {
    return this.it.writeStr(a);
  }
}

export class FmtAdapterAsFmtAsWrite<
  OfThis extends { writeAll(writeFmtAdapter: Pinned<U>, buf: Bytes): void; writeFmt(writeFmtAdapter: Pinned<U>, args: string): void },
  U,
> extends UtilWrite {
  constructor(
    readonly it: Pinned<U>,
    readonly ofThis: OfThis,
  ) {
    super();
  }

  writeAll(a: Bytes): void {
    this.ofThis.writeAll(this.it, a);
  }

  flush(): void {
    flush(this.it);
  }

  writtenLen(): usize {
    return writtenLen<Pinned<U>>(this.it);
  }

  writeByte(a: u8): void {
    writeByte(this.it, a, this.ofThis.writeAll);
  }

  splatByteAll(a: u8, b: usize): void {
    splatByteAll<Pinned<U>>(this.it, a, b, this.ofThis.writeAll);
  }

  writeFmt(a: string): void {
    this.ofThis.writeFmt(this.it, a);
  }
}

/** Discards all bytes written to it but tracks how many were written. */
export class DiscardingWriter implements Value {
  constructor(
    /** Total bytes "written" (discarded) so far. */
    public count: usize,
  ) {}

  static new(): Pinned<DiscardingWriter> {
    return new DiscardingWriter(0);
  }

  writeAll(this: Pinned<DiscardingWriter>, buf: Bytes): void {
    this.count += buf.length;
  }
}

/**
 * A seekable cursor over a byte
 * buffer that can act as both a reader (when `B: AsRef<[u8]>`) and a writer
 * (when `B: AsMut<[u8]>`). `pos` and `buffer` are public.
 */
export class FixedBufferStream implements Value {
  constructor(
    public buffer: Bytes,
    public pos: usize,
  ) {}

  /** Construct a stream over `buffer` starting at position 0. */
  static new(buffer: Bytes): Pinned<FixedBufferStream> {
    return new FixedBufferStream(buffer, 0);
  }

  /** Convenience constructor for a writable borrowed slice. */
  static newMut(buffer: Bytes): Pinned<FixedBufferStream> {
    return new FixedBufferStream(buffer, 0);
  }

  /** Bytes written so far (the slice `[0..pos]`). */
  getWritten(this: Pinned<FixedBufferStream>): Bytes {
    return this.buffer.subarray(0, this.pos);
  }

  /**
   * Read exactly `out.len()` bytes from the current position, advancing it.
   * Errors with `EndOfStream` if fewer bytes remain.
   */
  readExact(this: Pinned<FixedBufferStream>, out: Bytes): void {
    const buf = this.buffer;
    const end = checkedAddUsize(this.pos, out.length);
    if (end === null) throw new ThrownErrorError({ kind: ErrorTag.EndOfStream });
    if (end > buf.length) throw new ThrownErrorError({ kind: ErrorTag.EndOfStream });
    out.set(buf.subarray(this.pos, end));
    this.pos = end;
  }

  /** Read a little-endian integer. */
  readIntLe<I>(this: Pinned<FixedBufferStream>, default2: () => Bytes, fromLeBytes: (bytes: Bytes) => I): I {
    "use inline";
    const bytes2 = default2();
    this.readExact(bytes2);
    return fromLeBytes(bytes2);
  }

  /** Read a POD struct. */
  readStruct(this: Pinned<FixedBufferStream>): ExternalSlice<ExternalString> {
    const rest = this.pos <= this.buffer.length ? this.buffer.subarray(this.pos) : NOTHING;
    if (rest.length < 8) throw new ThrownErrorError({ kind: ErrorTag.EndOfStream });
    const out = loadedAll(rest.subarray(0, 8), 8, (from: Bytes, at: usize): ExternalSlice<ExternalString> =>
      loadExternalSlice(from, at),
    )[0];
    this.pos += 8;
    return out;
  }

  /** Read a POD struct. */
  readStructNpmPackage(this: Pinned<FixedBufferStream>): Pinned<NpmPackage> {
    const rest = this.pos <= this.buffer.length ? this.buffer.subarray(this.pos) : NOTHING;
    if (rest.length < 120) throw new ThrownErrorError({ kind: ErrorTag.EndOfStream });
    const out = loadedAll(rest.subarray(0, 120), 120, (from, at): Pinned<NpmPackage> => loadNpmPackage(from, at))[0];
    this.pos += 120;
    return out.copy();
  }

  writeAll(this: Pinned<FixedBufferStream>, src: Bytes): void {
    const buf = this.buffer;
    const end = checkedAddUsize(this.pos, src.length);
    if (end === null) throw new ThrownErrorError({ kind: ErrorTag.NoSpaceLeft });
    if (end > buf.length) throw new ThrownErrorError({ kind: ErrorTag.NoSpaceLeft });
    buf.set(src, this.pos);
    this.pos = end;
  }
}

/**
 * A seekable cursor over a byte
 * buffer that can act as both a reader (when `B: AsRef<[u8]>`) and a writer
 * (when `B: AsMut<[u8]>`). `pos` and `buffer` are public.
 */
export class FixedBufferStreamVecU8 implements Value {
  constructor(
    readonly buffer: Inline<Pinned<Buf>>,
    public pos: usize,
  ) {}

  /** Construct a stream over `buffer` starting at position 0. */
  static new(buffer: Pinned<Buf>): Pinned<FixedBufferStreamVecU8> {
    return new FixedBufferStreamVecU8(buffer.moved(), 0);
  }

  /**
   * Read up to `out.len()` bytes from the current position, advancing it.
   * Returns the number of bytes read (may be `< out.len()` at EOF).
   */
  readAll(this: Pinned<FixedBufferStreamVecU8>, out: Bytes): usize {
    const buf = this.buffer.bytes();
    const avail = Math.max(buf.length - this.pos, 0);
    const n = Math.min(avail, out.length);
    out.set(buf.subarray(this.pos, this.pos + n));
    this.pos += n;
    return n;
  }

  /**
   * Read exactly `out.len()` bytes from the current position, advancing it.
   * Errors with `EndOfStream` if fewer bytes remain.
   */
  readExact(this: Pinned<FixedBufferStreamVecU8>, out: Bytes): void {
    const buf = this.buffer.bytes();
    const end = checkedAddUsize(this.pos, out.length);
    if (end === null) throw new ThrownErrorError({ kind: ErrorTag.EndOfStream });
    if (end > buf.length) throw new ThrownErrorError({ kind: ErrorTag.EndOfStream });
    out.set(buf.subarray(this.pos, end));
    this.pos = end;
  }

  /** Read a little-endian integer. */
  readIntLe<I>(this: Pinned<FixedBufferStreamVecU8>, default2: () => Bytes, fromLeBytes: (bytes: Bytes) => I): I {
    "use inline";
    const bytes2 = default2();
    this.readExact(bytes2);
    return fromLeBytes(bytes2);
  }
}

/**
 * Wrap a `core::fmt::Write` sink (typically `&mut core::fmt::Formatter`) so it
 * can be passed where a byte-level `Write` is expected.
 *
 * Bytes are routed through `writeStr` after a UTF-8 check; non-UTF-8 input is
 * lossily decoded — it never fails on encoding, only on the underlying writer.
 */
export class FmtAdapterAsFmt implements Value {
  constructor(public inner: Pinned<AsFmt>) {}

  static new(inner: Pinned<AsFmt>): Pinned<FmtAdapterAsFmt> {
    return new FmtAdapterAsFmt(inner);
  }

  writeAll(this: Pinned<FmtAdapterAsFmt>, buf: Bytes): void {
    // Fast path: valid UTF-8 (overwhelmingly the case for our printers).
    const s = strUtf8(buf);
    const r = s !== null ? this.inner.writeStr(s) : writeLossy(new AsFmtAsWrite_2(this.inner), buf);
    if (r === null) throw new ThrownErrorError({ kind: ErrorTag.FmtError });
  }

  writeFmt(this: Pinned<FmtAdapterAsFmt>, args: string): void {
    "use inline";
    // Skip the byte round-trip entirely when we already have a fmt sink.
    if (this.inner.writeStr(args) === null) throw new ThrownErrorError({ kind: ErrorTag.FmtError });
  }
}

/**
 * Wrap a `core::fmt::Write` sink (typically `&mut core::fmt::Formatter`) so it
 * can be passed where a byte-level `Write` is expected.
 *
 * Bytes are routed through `writeStr` after a UTF-8 check; non-UTF-8 input is
 * lossily decoded — it never fails on encoding, only on the underlying writer.
 */
export class FmtAdapter<W, U> implements Value {
  unused: u8 = 0;

  constructor(readonly inner: U) {}

  static new<W, U>(inner: U): Pinned<FmtAdapter<W, U>> {
    return new FmtAdapter<W, U>(inner);
  }

  writeAll(this: Pinned<FmtAdapter<Formatter, Formatter>>, buf: Bytes): void {
    // Fast path: valid UTF-8 (overwhelmingly the case for our printers).
    const s = strUtf8(buf);
    let r: true | null;
    if (s !== null) {
      this.inner.add(s);
      r = true;
    } else {
      r = writeLossy(new FormatterAsWrite_2(this.inner), buf);
    }
    if (r === null) throw new ThrownErrorError({ kind: ErrorTag.FmtError });
  }

  writeAll_2(this: Pinned<FmtAdapter<W, Aim<string>>>, buf: Bytes): void {
    // Fast path: valid UTF-8 (overwhelmingly the case for our printers).
    const s = strUtf8(buf);
    let r: true | null;
    if (s !== null) {
      const to = this.inner;
      aim<string>(to, aimed<string>(to) + s);
      r = true;
    } else {
      r = writeLossy(new StringAsWrite_2(this.inner), buf);
    }
    if (r === null) throw new ThrownErrorError({ kind: ErrorTag.FmtError });
  }

  writeFmt(this: Pinned<FmtAdapter<Formatter, Formatter>>, args: string): void {
    "use inline";
    // Skip the byte round-trip entirely when we already have a fmt sink.
    this.inner.add(args);
  }

  writeFmt_2(this: Pinned<FmtAdapter<W, Aim<string>>>, args: string): void {
    "use inline";
    // Skip the byte round-trip entirely when we already have a fmt sink.
    const to = this.inner;
    aim<string>(to, aimed<string>(to) + args);
  }
}

/**
 * Invalid UTF-8 cannot enter a `fmt::Write` sink losslessly; replacement chars
 * are the price of bridging (same output as from_utf8_lossy, without the
 * allocation).
 */
function writeLossy(sink: FmtWrite, buf: Bytes): true | null {
  "use cold";
  const iterator = pinned(new Utf8Chunks(buf));
  let found: boolean = true;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const f = (chunk: Utf8Chunk): true | null => {
      if (sink.writeStr(latin1(chunk.valid)) === null) return null;
      if (chunk.invalid.length === 0) return true;
      return sink.writeStr("\xef\xbf\xbd");
    };
    if (f(next) === null) {
      found = false;
      break;
    }
  }
  return found ? true : null;
}

/**
 * View a byte sink (`W: bun_io::Write`) as a `core::fmt::Write`.
 *
 * Inverse of `FmtAdapter`. Use this when a callee is typed against
 * `impl core::fmt::Write` (e.g. `Display`, const-generic colour formatters,
 * `Msg.writeFormat`) but you hold a `Write` byte sink — `Vec<u8>`,
 * `&bun_core::io::Writer`, `&mut dyn Write`, etc.
 *
 * `writeStr` routes through `writeAll(s.asBytes())`.
 *
 * Erased to `dyn Write` (not generic over `W`) so this type does not pair
 * with `FmtAdapter`'s `impl Write` to form an infinite
 * `FmtAdapter<AsFmt<…>>` tower (E0275) — see the note on that impl.
 */
export class AsFmt implements Value {
  unused: u8 = 0;

  constructor(readonly sink: UtilWrite) {}

  /**
   * Wrap any `Write` sink. Takes `&mut dyn Write` directly so the
   * unsize coercion happens at the call site (where the concrete `W` is
   * known) rather than inside a `?Sized` generic — that lets both `&mut Vec`
   * (auto-coerced) and an existing `&mut dyn Write` pass with one signature.
   */
  static new(sink: UtilWrite): Pinned<AsFmt> {
    return new AsFmt(sink);
  }

  writeStr(this: Pinned<AsFmt>, s: string): true | null {
    "use inline";
    try {
      this.sink.writeAll(bytesOf(s));
      return true;
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return null;
    }
  }
}

export class OfWriteFmtAdapterAsFmtAsWrite {
  static writeAll(writeFmtAdapter: Pinned<FmtAdapterAsFmt>, buf: Bytes): void {
    "use inline";
    return writeFmtAdapter.writeAll(buf);
  }

  static writeFmt(writeFmtAdapter: Pinned<FmtAdapterAsFmt>, args: string): void {
    "use inline";
    return writeFmtAdapter.writeFmt(args);
  }
}

export class OfWriteFmtAdapterFormatterAsWrite {
  static writeAll(writeFmtAdapter: Pinned<FmtAdapter<Formatter, Formatter>>, buf: Bytes): void {
    "use inline";
    return writeFmtAdapter.writeAll(buf);
  }

  static writeFmt(writeFmtAdapter: Pinned<FmtAdapter<Formatter, Formatter>>, args: string): void {
    "use inline";
    return writeFmtAdapter.writeFmt(args);
  }
}

export class OfWriteFmtAdapterStringAsWrite {
  static writeAll(writeFmtAdapter: Pinned<FmtAdapter<string, Aim<string>>>, buf: Bytes): void {
    "use inline";
    return writeFmtAdapter.writeAll_2(buf);
  }

  static writeFmt(writeFmtAdapter: Pinned<FmtAdapter<string, Aim<string>>>, args: string): void {
    "use inline";
    return writeFmtAdapter.writeFmt_2(args);
  }
}
