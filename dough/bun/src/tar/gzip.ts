"use on demand";
import { Buf, bytesOf32 } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, startsWith } from "../../rust/bytes.ts";
import { Ref, USIZE_MAX, orderOf, unreachable } from "../../rust/core.ts";
import { saturatingAddUsize } from "../../rust/formatting.ts";
import { pinned } from "../../rust/vec.ts";
import { Deflating } from "../../rust/zlib.ts";
import { int, load16, load32, store16, store32 } from "dough";
import { immutableIndexOfNotChar, indexOfCharUsize } from "../bun-core/string/immutable.ts";
import { OF_TEXT_TABLE } from "../common/tables.ts";
import {
  HAS_COMMENT,
  HAS_EXTRA,
  HAS_HEADER_CRC,
  HAS_NAME,
  HEADER_LEN,
  MAGIC_AND_METHOD,
  RESERVED,
  TRAILER_LEN,
  UNKNOWN_SYSTEM,
  plainHeader,
  trailerFor,
} from "../deflate/gzip.ts";
import { crc32 } from "../model/highway/checksums.ts";
import { deflaterDeflateLimited, newDeflater } from "../model/zlib/deflate.ts";
import { Inflater } from "../model/zlib/inflate.ts";
import { ErrorKind as TarErrorErrorKind, type TarErrorError, ThrownTarErrorError } from "./error.ts";
import { vecWrite, write } from "./output.ts";
import { Dialect } from "./reader.ts";
import {
  Container as ZlibDeflateContainer,
  Flush,
  type Level,
  Options,
  Status as ZlibDeflateStatus,
  Strategy,
  levelTryFrom,
} from "../zlib/deflate/index.ts";
import { ErrorKind as ZlibErrorErrorKind, ThrownZlibErrorError, type ZlibErrorError } from "../zlib/error.ts";
import { GZIP_ID, MAX_WINDOW_BITS } from "../zlib/format.ts";
import { Container as ZlibInflateContainer, Status as ZlibInflateStatus } from "../zlib/inflate/index.ts";

function put10(to: Uint8Array, at: usize, from: Uint8Array): void {
  "use inline";
  store16(to, at + 8, load16(from, 8));
  store32(to, at + 4, load32(from, 4));
  store32(to, at + 0, load32(from, 0));
}

const FLAGS: usize = 3;

/** The length of the extra field, and the CRC-16 of the header. */
const SHORT_SIZE: usize = 2;

function fixedHeaderFlags(fixed: Bytes): u8 | null {
  "use inline";
  const flags = fixed[FLAGS];
  return startsWith(fixed, MAGIC_AND_METHOD) && (flags & RESERVED) === 0 ? flags : null;
}

/** All that npm looks at. */
export function startsWithId(data: Bytes): boolean {
  return startsWith(data, GZIP_ID);
}

/** Whether `data` starts like a gzip header. The optional fields are not looked at. */
export function startsLikeHeader(data: Bytes): boolean {
  if (data.length < 10) return false;
  const fixed = cut(data, 0, 10);
  return fixedHeaderFlags(fixed) !== null;
}

function isZero(bytes: Bytes): boolean {
  "use inline";
  return immutableIndexOfNotChar(bytes, 0) === null;
}

/** Only for a header that goes on past the piece of input it starts in. */
const SPILLED_HEADER_LIMIT: usize = 0x400 * 0x400;

function fieldCmp(self: Field, other: Field): int {
  return orderOf(self, other);
}

/** In the order they appear in. */
const enum Field {
  Extra,
  Name,
  Comment,
  HeaderCrc,
  Body,
}

const enum StateKind {
  Fixed,
  ExtraLength,
  Extra,
  Name,
  Comment,
  HeaderCrc,
  Body,
  Trailer,
  /** Zeros behind a member. */
  Padding,
  Done,
  Failed,
}
type State =
  | { readonly kind: StateKind.Fixed }
  | { readonly kind: StateKind.ExtraLength }
  | { readonly kind: StateKind.Extra; readonly value: u16 }
  | { readonly kind: StateKind.Name }
  | { readonly kind: StateKind.Comment }
  | { readonly kind: StateKind.HeaderCrc }
  | { readonly kind: StateKind.Body }
  | { readonly kind: StateKind.Trailer }
  | { readonly kind: StateKind.Padding }
  | { readonly kind: StateKind.Done }
  | { readonly kind: StateKind.Failed; readonly value: TarErrorError };

export const enum Progress {
  /** All of the input was consumed and more is wanted. */
  NeedInput,
  /** `out` has reached `limit`. */
  OutputFull,
  /** The last member has ended. What follows it, if anything, is not gzip and is left alone. */
  Done,
}

/** Decompresses a sequence of gzip members, checking the CRCs and the size of each. */
export class Decoder implements Value {
  constructor(
    public state: State,
    readonly inflater: Inline<Pinned<Inflater>>,
    public flags: u8,
    readonly small: Inline<Bytes, 10>,
    public smallLen: usize,
    /** How much of the current header is behind us. */
    public headerLen: usize,
    /** Of the current header, up to its CRC-16. */
    public headerCrc: u32,
    /** The current header started in an earlier piece of input. */
    public headerSpilled: boolean,
    public npm: boolean,
    /** Something other than zeros was found behind the last member. */
    public leftData: boolean,
    public crc: u32,
    /** Modulo 2^32, like the field it is compared with. */
    public size: u32,
  ) {}

  moved(): Decoder {
    return new Decoder(
      this.state,
      this.inflater.moved(),
      this.flags,
      this.small.slice(),
      this.smallLen,
      this.headerLen,
      this.headerCrc,
      this.headerSpilled,
      this.npm,
      this.leftData,
      this.crc,
      this.size,
    );
  }

  become(this: Pinned<Decoder>, other: Decoder): void {
    this.state = other.state;
    this.inflater.become(other.inflater);
    this.flags = other.flags;
    put10(this.small, 0, other.small);
    this.smallLen = other.smallLen;
    this.headerLen = other.headerLen;
    this.headerCrc = other.headerCrc;
    this.headerSpilled = other.headerSpilled;
    this.npm = other.npm;
    this.leftData = other.leftData;
    this.crc = other.crc;
    this.size = other.size;
  }

  static new(dialect: Dialect): Decoder {
    "use inline";
    return new Decoder(
      { kind: StateKind.Fixed },
      Inflater.new(ZlibInflateContainer.Raw),
      /* flags */ 0,
      /* small */ new Uint8Array(10),
      /* smallLen */ 0,
      /* headerLen */ 0,
      /* headerCrc */ 0,
      /* headerSpilled */ false,
      dialect === Dialect.Npm,
      /* leftData */ false,
      /* crc */ 0,
      /* size */ 0,
    );
  }

  /** After [`Progress.Done`]: npm may find more to decompress. Always `false` in the other dialect. */
  leftDataForNpm(this: Pinned<Decoder>): boolean {
    return this.npm && this.leftData;
  }

  /** Gathers `want` bytes in `small`. `false` when `input` ran out first. */
  gather(this: Pinned<Decoder>, want: usize, input: Bytes, used: Ref<usize>): boolean {
    const take = Math.min(Math.max(want - this.smallLen, 0), input.length);
    const to = saturatingAddUsize(this.smallLen, take);
    if (this.smallLen <= to && to <= 10 && take <= input.length) {
      const dest = cut(this.small, this.smallLen, to);
      const src = cut(input, 0, take);
      dest.set(src);
    }
    this.smallLen = saturatingAddUsize(this.smallLen, take);
    used.value = take;
    if (this.smallLen < want) return false;
    this.smallLen = 0;
    return true;
  }

  /** Moves to the first optional field at or behind `from` that the flags announce. */
  nextHeaderField(this: Pinned<Decoder>, from: Field): void {
    const has = (flag: u8): boolean => (this.flags & flag) !== 0;
    let state: State;
    if (fieldCmp(from, Field.Extra) <= 0 && has(HAS_EXTRA)) {
      state = { kind: StateKind.ExtraLength };
    } else if (fieldCmp(from, Field.Name) <= 0 && has(HAS_NAME)) {
      state = { kind: StateKind.Name };
    } else if (fieldCmp(from, Field.Comment) <= 0 && has(HAS_COMMENT)) {
      state = { kind: StateKind.Comment };
    } else if (fieldCmp(from, Field.HeaderCrc) <= 0 && has(HAS_HEADER_CRC)) {
      state = { kind: StateKind.HeaderCrc };
    } else {
      this.crc = 0;
      this.size = 0;
      this.leftData = false;
      state = { kind: StateKind.Body };
    }
    this.state = state as State;
  }

  /** Fills `out` up to `limit` bytes. A call that fails appends nothing, and every later one fails too. */
  decode(this: Pinned<Decoder>, input: Bytes, eof: boolean, out: Pinned<Buf>, limit: usize): [usize, Progress] | ThrownTarErrorError {
    const before = out.length;
    let pos: usize = 0;
    for (;;) {
      const rest = pos <= input.length ? cut(input, pos) : NOTHING;
      let used: usize = 0;
      const state = this.state;
      const inHeader = !(state.kind === StateKind.Body || state.kind === StateKind.Trailer);
      const state2 = this.state;
      let beforeHeaderCrc: boolean;
      switch (state2.kind) {
        case StateKind.Fixed:
        case StateKind.ExtraLength:
        case StateKind.Extra:
        case StateKind.Name:
        case StateKind.Comment:
          beforeHeaderCrc = true;
          break;
        default:
          beforeHeaderCrc = false;
      }
      let step: Progress | null | ThrownTarErrorError;
      {
        const ref = new Ref<usize>(used);
        const step2 = this.step(rest, eof, out, limit, ref);
        used = ref.value;
        step = step2;
      }
      pos = saturatingAddUsize(pos, used);
      if (beforeHeaderCrc) {
        const header = used <= rest.length ? cut(rest, 0, used) : NOTHING;
        this.headerCrc = crc32(this.headerCrc, header);
      }
      if (inHeader) {
        this.headerLen = saturatingAddUsize(this.headerLen, used);
        if (!(step instanceof ThrownTarErrorError) && step !== null && step === Progress.NeedInput) this.headerSpilled = this.headerLen > 0;
      }
      if (!(!(step instanceof ThrownTarErrorError) && step === null)) {
        if (!(step instanceof ThrownTarErrorError) && step !== null) return [pos, step];
        if (!(step instanceof ThrownTarErrorError)) unreachable();
        const error = step.error;
        this.state = { kind: StateKind.Failed, value: error } as State;
        out.truncate(before);
        return new ThrownTarErrorError(error);
      }
    }
  }

  step(
    this: Pinned<Decoder>,
    input: Bytes,
    eof: boolean,
    out: Pinned<Buf>,
    limit: usize,
    used: Ref<usize>,
  ): Progress | null | ThrownTarErrorError {
    // A header that the input ends in the middle of is not one: the stream ended before it.
    const starved = (this_: Pinned<Decoder>): Progress | null => {
      if (eof) {
        this_.state = { kind: StateKind.Done } as State;
        return Progress.Done;
      }
      return Progress.NeedInput;
    };
    const state = this.state;
    switch (state.kind) {
      case StateKind.Failed: {
        const error = state.value;
        return new ThrownTarErrorError(error);
      }
      case StateKind.Done:
        return Progress.Done;
      case StateKind.Fixed: {
        const gathered = this.gather(HEADER_LEN, input, used);
        const more = !isZero(used.value <= input.length ? cut(input, 0, used.value) : NOTHING);
        this.leftData ||= more;
        if (!gathered) return starved(this);
        const flags = fixedHeaderFlags(this.small);
        if (flags === null) {
          this.state = this.npm ? { kind: StateKind.Padding } : { kind: StateKind.Done };
          return null;
        }
        this.flags = flags;
        this.nextHeaderField(Field.Extra);
        return null;
      }
      case StateKind.ExtraLength:
        if (!this.gather(SHORT_SIZE, input, used)) return starved(this);
        this.state = { kind: StateKind.Extra, value: load16(this.small, 0) } as State;
        return null;
      case StateKind.Extra: {
        const left = state.value;
        const take = Math.min(left, input.length);
        used.value = take;
        const left2 = Math.max(left - take, 0);
        if (left2 > 0) {
          this.state = { kind: StateKind.Extra, value: left2 } as State;
          if (eof && (this.flags & (HAS_NAME | HAS_COMMENT | HAS_HEADER_CRC)) === 0) {
            return new ThrownTarErrorError({ kind: TarErrorErrorKind.TruncatedGzip });
          }
          return starved(this);
        }
        this.nextHeaderField(Field.Name);
        return null;
      }
      case StateKind.Name:
      case StateKind.Comment: {
        const notAHeader = (this_: Pinned<Decoder>): Progress | null | ThrownTarErrorError => {
          this_.state = { kind: StateKind.Done } as State;
          return Progress.Done;
        };
        const headerLimit = this.npm ? USIZE_MAX : SPILLED_HEADER_LIMIT;
        let lookedAt: Bytes;
        if (this.headerSpilled) {
          const to = Math.min(Math.max(saturatingAddUsize(headerLimit, 1) - this.headerLen, 0), input.length);
          lookedAt = to <= input.length ? cut(input, 0, to) : NOTHING;
        } else {
          lookedAt = input;
        }
        const end = indexOfCharUsize(lookedAt, 0);
        if (end === null) {
          used.value = lookedAt.length;
          if (lookedAt.length < input.length || saturatingAddUsize(this.headerLen, input.length) > headerLimit) {
            const result = notAHeader(this);
            if (result instanceof ThrownTarErrorError) return result;
            return result;
          }
          return starved(this);
        }
        used.value = saturatingAddUsize(end, 1);
        this.nextHeaderField(this.state.kind === StateKind.Name ? Field.Comment : Field.HeaderCrc);
        return null;
      }
      case StateKind.HeaderCrc:
        if (!this.gather(SHORT_SIZE, input, used)) return starved(this);
        if (!isSame(cut(this.small, 0, SHORT_SIZE), cut(bytesOf32(this.headerCrc), 0, SHORT_SIZE))) {
          return new ThrownTarErrorError({ kind: TarErrorErrorKind.GzipHeaderMismatch });
        }
        this.nextHeaderField(Field.Body);
        return null;
      case StateKind.Body: {
        const room = Math.max(limit - out.length, 0);
        if (room === 0) return Progress.OutputFull;
        if (input.length === 0) {
          if (eof) return new ThrownTarErrorError({ kind: TarErrorErrorKind.TruncatedGzip });
          return Progress.NeedInput;
        }
        out.reserve(room);
        const start = out.length;
        let rest = input;
        let status: ZlibInflateStatus | ThrownZlibErrorError;
        try {
          const ref = new Ref<Bytes>(rest);
          try {
            status = this.inflater.inflateToVec(ref, out, room);
          } finally {
            rest = ref.value;
          }
        } catch (e) {
          if (!(e instanceof ThrownZlibErrorError)) throw e;
          status = e;
        }
        used.value = Math.max(input.length - rest.length, 0);
        const produced = start <= out.length ? cut(out.room, start, out.length) : NOTHING;
        this.crc = crc32(this.crc, produced);
        this.size = (this.size + (produced.length >>> 0)) >>> 0;
        if (!(status instanceof ThrownZlibErrorError) && status === ZlibInflateStatus.StreamEnd) {
          this.inflater.reset();
          this.state = { kind: StateKind.Trailer } as State;
          return null;
        }
        if (!(status instanceof ThrownZlibErrorError)) return null;
        if (status instanceof ThrownZlibErrorError && status.error.kind === ZlibErrorErrorKind.Alloc) {
          return new ThrownTarErrorError({ kind: TarErrorErrorKind.Alloc });
        }
        return new ThrownTarErrorError({ kind: TarErrorErrorKind.GzipDecompressionFailed });
      }
      case StateKind.Trailer:
        if (!this.gather(TRAILER_LEN, input, used)) {
          if (eof) return new ThrownTarErrorError({ kind: TarErrorErrorKind.TruncatedGzip });
          return Progress.NeedInput;
        }
        if (!startsWith(this.small, trailerFor(this.crc, this.size))) {
          return new ThrownTarErrorError({ kind: TarErrorErrorKind.GzipTrailerMismatch });
        }
        this.state = { kind: StateKind.Fixed } as State;
        this.headerLen = 0;
        this.headerCrc = 0;
        this.headerSpilled = false;
        // What follows a member is not looked at for a block that is already full.
        return out.length >= limit ? Progress.OutputFull : null;
      case StateKind.Padding: {
        const more = !isZero(input);
        this.leftData ||= more;
        if (this.leftData) {
          this.state = { kind: StateKind.Done } as State;
          return null;
        }
        used.value = input.length;
        return starved(this);
      }
    }
  }
}

/** One gzip member with no name and no time, so the same input always gives the same bytes. */
export class EncoderMutFn implements Value {
  constructor(
    public out: (a: Bytes) => void,
    readonly deflater: Gc<Ref<Deflating>>,
    readonly buffer: Inline<Pinned<Buf>>,
    public crc: u32,
    public size: u32,
  ) {}

  moved(): EncoderMutFn {
    return new EncoderMutFn(this.out, this.deflater, this.buffer.moved(), this.crc, this.size);
  }

  /** `level` is 0 to 9. */
  static new(out: (a: Bytes) => void, level: u8): Pinned<EncoderMutFn> | ThrownTarErrorError {
    let result: Level;
    try {
      result = levelTryFrom(level);
    } catch (e) {
      if (!(e instanceof ThrownZlibErrorError)) throw e;
      return new ThrownTarErrorError(compressionError(e.error));
    }
    const options = new Options(/* level */ result, Strategy.Default, MAX_WINDOW_BITS, /* memoryLevel */ 8);
    const buffer = pinned(new Buf());
    buffer.reserveExactly(ENCODER_BUFFER);
    const extraFlags = level === 9 ? 2 : level === 1 ? 4 : 0;
    buffer.add(plainHeader(extraFlags, UNKNOWN_SYSTEM));
    let deflater: Gc<Ref<Deflating>>;
    try {
      deflater = newDeflater(ZlibDeflateContainer.Raw, options);
    } catch (e) {
      if (!(e instanceof ThrownZlibErrorError)) throw e;
      return new ThrownTarErrorError(compressionError(e.error));
    }
    return new EncoderMutFn(out, deflater, buffer.moved(), /* crc */ 0, /* size */ 0);
  }

  drive(this: Pinned<EncoderMutFn>, input: Bytes, finishing: boolean): true | ThrownTarErrorError {
    for (;;) {
      if (this.buffer.length >= ENCODER_BUFFER) {
        const result = write(this.out, this.buffer.bytes());
        if (result instanceof ThrownTarErrorError) return result;
        this.buffer.length = 0;
      }
      if (!finishing && input.length === 0) return true;
      const room = Math.max(ENCODER_BUFFER - this.buffer.length, 0);
      const flush = finishing ? Flush.Finish : Flush.None;
      let status: ZlibDeflateStatus;
      try {
        const box = this.deflater;
        const ref = new Ref<Bytes>(input);
        try {
          status = deflaterDeflateLimited(box, ref, this.buffer, room, flush);
        } finally {
          input = ref.value;
        }
      } catch (e) {
        if (!(e instanceof ThrownZlibErrorError)) throw e;
        return new ThrownTarErrorError(compressionError(e.error));
      }
      if (status === ZlibDeflateStatus.StreamEnd) return true;
    }
  }

  finish(this: Pinned<EncoderMutFn>): ((a: Bytes) => void) | ThrownTarErrorError {
    const result = this.drive(OF_TEXT_TABLE, true);
    if (result instanceof ThrownTarErrorError) return result;
    const write2 = write(this.out, this.buffer.bytes());
    if (write2 instanceof ThrownTarErrorError) return write2;
    const write3 = write(this.out, trailerFor(this.crc, this.size));
    if (write3 instanceof ThrownTarErrorError) return write3;
    return this.out;
  }

  write(this: Pinned<EncoderMutFn>, bytes: Bytes): true | ThrownTarErrorError {
    this.crc = crc32(this.crc, bytes);
    this.size = (this.size + (bytes.length >>> 0)) >>> 0;
    return this.drive(bytes, false);
  }
}

/** One gzip member with no name and no time, so the same input always gives the same bytes. */
export class EncoderVecU8 implements Value {
  constructor(
    readonly out: Inline<Pinned<Buf>>,
    readonly deflater: Gc<Ref<Deflating>>,
    readonly buffer: Inline<Pinned<Buf>>,
    public crc: u32,
    public size: u32,
  ) {}

  moved(): EncoderVecU8 {
    return new EncoderVecU8(this.out.moved(), this.deflater, this.buffer.moved(), this.crc, this.size);
  }

  /** `level` is 0 to 9. */
  static new(out: Pinned<Buf>, level: u8): Pinned<EncoderVecU8> | ThrownTarErrorError {
    let result: Level;
    try {
      result = levelTryFrom(level);
    } catch (e) {
      if (!(e instanceof ThrownZlibErrorError)) throw e;
      return new ThrownTarErrorError(compressionError(e.error));
    }
    const options = new Options(/* level */ result, Strategy.Default, MAX_WINDOW_BITS, /* memoryLevel */ 8);
    const buffer = pinned(new Buf());
    buffer.reserveExactly(ENCODER_BUFFER);
    const extraFlags = level === 9 ? 2 : level === 1 ? 4 : 0;
    buffer.add(plainHeader(extraFlags, UNKNOWN_SYSTEM));
    let deflater: Gc<Ref<Deflating>>;
    try {
      deflater = newDeflater(ZlibDeflateContainer.Raw, options);
    } catch (e) {
      if (!(e instanceof ThrownZlibErrorError)) throw e;
      return new ThrownTarErrorError(compressionError(e.error));
    }
    return new EncoderVecU8(out.moved(), deflater, buffer.moved(), /* crc */ 0, /* size */ 0);
  }

  drive(this: Pinned<EncoderVecU8>, input: Bytes, finishing: boolean): true | ThrownTarErrorError {
    for (;;) {
      if (this.buffer.length >= ENCODER_BUFFER) {
        const result = vecWrite(this.out, this.buffer.bytes());
        if (result instanceof ThrownTarErrorError) return result;
        this.buffer.length = 0;
      }
      if (!finishing && input.length === 0) return true;
      const room = Math.max(ENCODER_BUFFER - this.buffer.length, 0);
      const flush = finishing ? Flush.Finish : Flush.None;
      let status: ZlibDeflateStatus;
      try {
        const box = this.deflater;
        const ref = new Ref<Bytes>(input);
        try {
          status = deflaterDeflateLimited(box, ref, this.buffer, room, flush);
        } finally {
          input = ref.value;
        }
      } catch (e) {
        if (!(e instanceof ThrownZlibErrorError)) throw e;
        return new ThrownTarErrorError(compressionError(e.error));
      }
      if (status === ZlibDeflateStatus.StreamEnd) return true;
    }
  }

  finish(this: Pinned<EncoderVecU8>): Pinned<Buf> | ThrownTarErrorError {
    const result = this.drive(OF_TEXT_TABLE, true);
    if (result instanceof ThrownTarErrorError) return result;
    const write2 = vecWrite(this.out, this.buffer.bytes());
    if (write2 instanceof ThrownTarErrorError) return write2;
    const write3 = vecWrite(this.out, trailerFor(this.crc, this.size));
    if (write3 instanceof ThrownTarErrorError) return write3;
    return this.out;
  }

  write(this: Pinned<EncoderVecU8>, bytes: Bytes): true | ThrownTarErrorError {
    this.crc = crc32(this.crc, bytes);
    this.size = (this.size + (bytes.length >>> 0)) >>> 0;
    return this.drive(bytes, false);
  }
}

/** At level 0 the room `deflate()` is shown decides where a stored block ends. */
const ENCODER_BUFFER: usize = 61440;

function compressionError(error: ZlibErrorError): TarErrorError {
  "use inline";
  if (error.kind === ZlibErrorErrorKind.Alloc) return { kind: TarErrorErrorKind.Alloc };
  return { kind: TarErrorErrorKind.GzipCompressionFailed };
}
