"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, failureOf, unreachable } from "../../rust/core.ts";
import { saturatingAddUsize } from "../../rust/formatting.ts";
import { maxU64, minU64, saturatingMulU64, usizeOf } from "../../rust/integers.ts";
import { Expanding } from "../../rust/zlib.ts";
import { int, u64, wrapU64 } from "dough";
import {
  CODE_LEN,
  CipherKind,
  EncryptionKind,
  ThrownErrorFailure,
  cipherDecrypt,
  copyEncryption,
  encryptionHeaderLen,
  failureFromZipErrorError,
  newCipher,
  viewInMemory,
  viewMAXREAD,
  viewReadInto,
} from "../ahead.ts";
import type { InputView } from "../archive/input.ts";
import { crc32 } from "../model/highway/checksums.ts";
import { Inflater } from "../model/zlib/inflate.ts";
import { decoderResetSession, decoderStepGrowing, newDecoder } from "../model/zstd-decoder/stream.ts";
import { Deflate64, LOOKAHEAD } from "./deflate64.ts";
import {
  Kind,
  type Problem,
  ProblemKind,
  ThrownErrorProblem,
  ThrownZipErrorError,
  ZipErrorError,
  problemFrom,
  problemKind as zipErrorProblemKind,
} from "./error.ts";
import {
  ANY_ENCRYPTION,
  DEFLATE64,
  EMPTY_STREAM_LEN,
  LOCAL_RECORD_LEN,
  METHOD_DEFLATE,
  METHOD_ZSTD,
  PATCH_DATA,
  STORE,
  ZSTD_DEPRECATED,
} from "./format.ts";
import { readAt_InputView } from "./source.ts";
import { ErrorKind, ThrownZlibErrorError, type ZlibErrorError } from "../zlib/error.ts";
import { Container, SPARE_CAPACITY, Status as ZlibInflateStatus } from "../zlib/inflate/index.ts";
import { ThrownZstdDecoderErrorError, ZstdDecoderErrorError } from "../zstd/decoder/error.ts";
import { Status as DecoderStreamStatus } from "../zstd/decoder/stream.ts";
import { pinned } from "../../rust/vec.ts";
import type { Cipher, Encryption } from "./cipher.ts";

/** All it takes to read an entry. */
export class Contents implements Value {
  constructor(
    public method: u16,
    /** Those that are set in either header. */
    readonly flags: u16,
    readonly crc32: u32,
    readonly size: u64,
    /** The contents may be longer by a multiple of it. */
    public sizeStep: u64,
    readonly compressedSize: u64,
    /** Where the compressed bytes are. */
    public offset: u64,
    /** What it adds to the compressed bytes is around them. */
    readonly encryption: Encryption | null,
  ) {}

  copy(): Contents {
    return new Contents(
      this.method,
      this.flags,
      this.crc32,
      this.size,
      this.sizeStep,
      this.compressedSize,
      this.offset,
      this.encryption === null ? null : copyEncryption(this.encryption),
    );
  }

  moved(): Contents {
    return new Contents(
      this.method,
      this.flags,
      this.crc32,
      this.size,
      this.sizeStep,
      this.compressedSize,
      this.offset,
      this.encryption === null ? null : copyEncryption(this.encryption),
    );
  }

  /** What can be told without a look at the compressed bytes. */
  check(this: Pinned<Contents>): void {
    this.codec();
  }

  /** For another archive, in which an empty entry is written as all readers take it. */
  forCopy(this: Pinned<Contents>): Pinned<Contents> {
    const holds =
      this.size === 0n && this.crc32 === 0 && !(failureOf(() => this.check(), ThrownErrorProblem) instanceof ThrownErrorProblem);
    const isEmpty = holds && (this.compressedSize === 0n || (this.method === STORE && this.compressedSize <= 5n));
    if (isEmpty)
      return new Contents(
        /* method */ STORE,
        this.flags,
        this.crc32,
        this.size,
        this.sizeStep,
        /* compressedSize */ 0n,
        this.offset,
        this.encryption === null ? null : copyEncryption(this.encryption),
      );
    return this.copy();
  }

  codec(this: Pinned<Contents>): Codec {
    if ((this.flags & ANY_ENCRYPTION) !== 0) throw new ThrownErrorProblem({ kind: ProblemKind.Encrypted });
    if ((this.flags & PATCH_DATA) !== 0) throw new ThrownErrorProblem({ kind: ProblemKind.PatchData });
    let codec: Codec;
    switch (this.method) {
      case STORE:
        if (this.size === 0n && this.compressedSize <= EMPTY_STREAM_LEN) {
          // .NET changes the method of an empty entry, and leaves the rest.
          codec = Codec.Deflate;
          break;
        }
        codec = Codec.Store;
        break;
      case METHOD_DEFLATE:
        codec = Codec.Deflate;
        break;
      case DEFLATE64:
        codec = Codec.Deflate64;
        break;
      case METHOD_ZSTD:
      case ZSTD_DEPRECATED:
        codec = Codec.Zstd;
        break;
      default:
        throw new ThrownErrorProblem({ kind: ProblemKind.UnknownMethod, value: this.method });
    }
    // Some writers leave out the stream for an empty file.
    return this.compressedSize === 0n ? Codec.Store : codec;
  }
}

export const enum Checksum {
  Verify,
  Ignore,
}

export const enum Progress {
  /** What has been read so far may yet turn out to be damaged. */
  More,
  Done,
}

const enum Codec {
  Store,
  Deflate,
  Deflate64,
  Zstd,
}

class Decoders implements Value {
  constructor(
    readonly inflater: Inline<Pinned<Inflater>>,
    public deflate64: Deflate64 | null,
    public zstd: Expanding | null,
  ) {}
}

/** `node:zlib` has other words for a wrong size in each case. */
const enum Pace {
  InPieces,
  AtOnce,
}

function paceWrongSize(self: Pace, produced: u64, expected: u64): Problem {
  "use inline";
  switch (self) {
    case Pace.AtOnce:
      return { kind: ProblemKind.WrongSize, produced, expected };
    default:
      if (produced < expected) return { kind: ProblemKind.Truncated, produced, expected };
      return { kind: ProblemKind.InflatesBeyond, value: expected };
  }
}

/** Compressed bytes of a source that does not have them in memory. */
class ReadAhead implements Value {
  constructor(
    readonly bytes: Inline<Pinned<Buf>>,
    public consumed: usize,
    public cipher: Cipher | null,
  ) {}

  moved(): ReadAhead {
    return new ReadAhead(this.bytes.moved(), this.consumed, this.cipher);
  }

  static default(): Pinned<ReadAhead> {
    return new ReadAhead(new Buf(), 0, null);
  }

  /** With nothing held */
  unlock(this: Pinned<ReadAhead>, source: InputView, contents: Pinned<Contents>, password: Bytes | null): void {
    const encryption = contents.encryption;
    if (encryption === null) return;
    const encryption2 = copyEncryption(encryption);
    let password2: Bytes;
    try {
      if (password === null) {
        throw new ThrownZipErrorError(ZipErrorError.from({ kind: ProblemKind.MissingPassword }));
      }
      password2 = password;
    } catch (e) {
      if (!(e instanceof ThrownZipErrorError)) throw e;
      throw new ThrownErrorFailure(failureFromZipErrorError(e.error));
    }
    const len = encryptionHeaderLen(encryption2);
    this.bytes.length = 0;
    this.consumed = 0;
    viewReadInto(source, wrapU64(contents.offset - u64(len)), len, this.bytes);
    this.consumed = len;
    let cipher: Cipher | ThrownErrorProblem;
    try {
      cipher = newCipher(encryption2, password2, this.bytes.bytes());
    } catch (e) {
      if (!(e instanceof ThrownErrorProblem)) throw e;
      cipher = e;
    }
    let cipher2: Cipher;
    try {
      try {
        const cipher3 = cipher as Cipher | ThrownErrorProblem;
        if (cipher3 instanceof ThrownErrorProblem) throw cipher3;
        cipher2 = cipher3;
      } catch (e) {
        if (!(e instanceof ThrownErrorProblem)) throw e;
        throw new ThrownZipErrorError(ZipErrorError.from(e.error));
      }
    } catch (e) {
      if (!(e instanceof ThrownZipErrorError)) throw e;
      throw new ThrownErrorFailure(failureFromZipErrorError(e.error));
    }
    this.cipher = cipher2 as Cipher | null;
  }

  /** Enough to get on with of the `left` bytes at `offset`, which is as far as they have been consumed. */
  fill(this: Pinned<ReadAhead>, source: InputView, offset: u64, left: u64): Bytes {
    if (viewInMemory(source) !== null && this.cipher === null) return readAt_InputView(source, offset, usizeOf(left), this.bytes);
    const held = this.bytes.length - this.consumed;
    const len = int(minU64(wrapU64(left - u64(held)), u64(viewMAXREAD())));
    if (held < LOOKAHEAD && len !== 0) {
      const old = this.consumed;
      this.consumed = 0;
      this.bytes.cut(0, old);
      viewReadInto(source, wrapU64(offset + u64(held)), len, this.bytes);
      const ref = new Ref<Cipher | null>(this.cipher);
      decryptFrom(held, this.bytes.bytes(), ref);
      this.cipher = ref.value;
    }
    const at = this.consumed;
    return this.bytes.room.subarray(at, this.bytes.length);
  }

  consume(this: Pinned<ReadAhead>, len: usize): void {
    "use inline";
    this.consumed += Math.min(len, this.bytes.length - this.consumed);
  }

  /** At the end of the stream */
  authenticate(this: Pinned<ReadAhead>, source: InputView, position: Pinned<Position>): void {
    const old = this.cipher;
    this.cipher = null;
    if (!(old !== null && old.kind === CipherKind.Aes)) return;
    const counter = old.value;
    const start = this.bytes.length;
    const contents = position.contents;
    const read = wrapU64(position.consumed + u64(start - this.consumed));
    const len = usizeOf(wrapU64(contents.compressedSize - read)) + CODE_LEN;
    viewReadInto(source, wrapU64(contents.offset + read), len, this.bytes);
    try {
      try {
        counter.finish(this.bytes.room.subarray(start, this.bytes.length));
      } catch (e) {
        if (!(e instanceof ThrownErrorProblem)) throw e;
        throw new ThrownZipErrorError(ZipErrorError.from(e.error));
      }
    } catch (e) {
      if (!(e instanceof ThrownZipErrorError)) throw e;
      throw new ThrownErrorFailure(failureFromZipErrorError(e.error));
    }
  }
}

function decryptFrom(start: usize, bytes: Bytes, cipher: Ref<Cipher | null>): void {
  "use inline";
  const cipher2 = cipher.value;
  if (cipher2 !== null) {
    const ref = new Ref<Cipher>(cipher.value!);
    cipherDecrypt(ref, bytes.subarray(start));
    cipher.value = ref.value;
  }
}

class Position implements Value {
  constructor(
    readonly contents: Inline<Pinned<Contents>>,
    readonly codec: Codec,
    readonly checksum: Checksum,
    readonly pace: Pace,
    public consumed: u64,
    public produced: u64,
    public expected: u64,
    public crc32: u32,
  ) {}

  roomFor(this: Pinned<Position>, max: usize): usize {
    const missing = wrapU64(this.expected - this.produced);
    const plausible =
      missing / 8n <= this.produced ? missing : maxU64(saturatingMulU64(this.contents.compressedSize, PLAUSIBLE_RATIO), this.produced);
    return Math.min(usizeOf(minU64(plausible, missing)), max) + SPARE_CAPACITY;
  }

  /** Returns how much it consumed, and whether that was the end of the stream. */
  decode(
    this: Pinned<Position>,
    decoders: Pinned<Decoders>,
    source: InputView,
    ahead: Pinned<ReadAhead>,
    out: Pinned<Buf>,
    room: usize,
  ): [usize, boolean] {
    const compressedSize = this.contents.compressedSize;
    const offset = wrapU64(this.contents.offset + this.consumed);
    const left = wrapU64(compressedSize - this.consumed);
    if (this.codec === Codec.Store) {
      const start = out.length;
      const len = int(minU64(left, u64(room)));
      viewReadInto(source, offset, len, out);
      const ref = new Ref<Cipher | null>(ahead.cipher);
      decryptFrom(start, out.bytes(), ref);
      ahead.cipher = ref.value;
      return [len, u64(len) === left];
    }
    const all = ahead.fill(source, offset, left);
    const isLast = u64(all.length) === left;
    let input: Bytes = all;
    const codec = this.codec as Codec;
    const { deflate64: inflater, zstd: decoder } = decoders;
    let hasEnded: boolean | ThrownErrorProblem;
    if (codec === Codec.Deflate64 && inflater !== null) {
      try {
        const ref = new Ref<Bytes>(input);
        try {
          hasEnded = inflater.inflate(ref, isLast, out, room);
        } finally {
          input = ref.value;
        }
      } catch (e) {
        if (!(e instanceof ThrownErrorProblem)) throw e;
        hasEnded = e;
      }
    } else if (codec === Codec.Zstd && decoder !== null) {
      const ref = new Ref<Expanding>(decoders.zstd!);
      const result = decoderStepGrowing(ref, input, out, room);
      decoders.zstd = ref.value;
      const [used, status] = result;
      input = input.subarray(used);
      if (!(status instanceof ThrownZstdDecoderErrorError)) {
        // Another frame may follow.
        hasEnded = status === DecoderStreamStatus.Complete && u64(used) === left;
      } else if (status instanceof ThrownZstdDecoderErrorError && status.error === ZstdDecoderErrorError.MemoryAllocation) {
        hasEnded = new ThrownErrorProblem(problemFrom());
      } else {
        if (!(status instanceof ThrownZstdDecoderErrorError)) unreachable();
        hasEnded = new ThrownErrorProblem({ kind: ProblemKind.Decompress, value: status.error });
      }
    } else {
      let status: ZlibInflateStatus | ThrownZlibErrorError;
      try {
        const ref = new Ref<Bytes>(input);
        try {
          status = decoders.inflater.inflateToVec(ref, out, room);
        } finally {
          input = ref.value;
        }
      } catch (e) {
        if (!(e instanceof ThrownZlibErrorError)) throw e;
        status = e;
      }
      if (!(status instanceof ThrownZlibErrorError)) {
        hasEnded = status === ZlibInflateStatus.StreamEnd;
      } else if (status instanceof ThrownZlibErrorError && status.error.kind === ErrorKind.Alloc) {
        hasEnded = new ThrownErrorProblem(problemFrom());
      } else {
        if (!(status instanceof ThrownZlibErrorError)) unreachable();
        const error: ZlibErrorError = status.error;
        hasEnded = new ThrownErrorProblem({ kind: ProblemKind.Inflate, value: error });
      }
    }
    const used = all.length - input.length;
    ahead.consume(used);
    let holds: boolean;
    try {
      try {
        if (hasEnded instanceof ThrownErrorProblem) throw hasEnded;
        holds = hasEnded;
      } catch (e) {
        if (!(e instanceof ThrownErrorProblem)) throw e;
        throw new ThrownZipErrorError(this.error(e.error));
      }
    } catch (e) {
      if (!(e instanceof ThrownZipErrorError)) throw e;
      throw new ThrownErrorFailure(failureFromZipErrorError(e.error));
    }
    return [used, holds];
  }

  advance(this: Pinned<Position>, used: usize, new_: Bytes, hasEnded: boolean): Progress {
    const size = this.contents.size;
    const tooLong: Problem =
      this.codec === Codec.Zstd ? { kind: ProblemKind.DecompressesBeyond, value: size } : { kind: ProblemKind.InflatesBeyond, value: size };
    this.consumed = wrapU64(this.consumed + u64(used));
    this.produced = wrapU64(this.produced + u64(new_.length));
    if (this.produced > this.expected) this.expected = wrapU64(this.expected + this.contents.sizeStep);
    if (this.produced > this.expected) throw new ThrownErrorProblem(tooLong);
    if (this.checksum === Checksum.Verify) this.crc32 = crc32(this.crc32, new_);
    if (!hasEnded) {
      const isStuck = used === 0 && new_.length === 0;
      if (isStuck) throw new ThrownErrorProblem({ kind: ProblemKind.IncompleteStream });
      return Progress.More;
    }
    // Some writers leave the checksum of zlib or of gzip there.
    if (wrapU64(this.contents.compressedSize - this.consumed) >= u64(LOCAL_RECORD_LEN)) {
      throw new ThrownErrorProblem({ kind: ProblemKind.DataBehindStream });
    }
    if (this.produced !== this.expected) {
      throw new ThrownErrorProblem(this.produced < size ? paceWrongSize(this.pace, this.produced, size) : tooLong);
    }
    if (this.checksum === Checksum.Verify && this.crc32 !== this.contents.crc32) {
      throw new ThrownErrorProblem({ kind: ProblemKind.WrongCrc32 });
    }
    return Progress.Done;
  }

  error(this: Pinned<Position>, problem: Problem): Pinned<ZipErrorError> {
    "use cold";
    const encryption = this.contents.encryption;
    const problemKind = zipErrorProblemKind(problem);
    if (encryption !== null && problemKind === Kind.CorruptEntry) {
      return ZipErrorError.from({ kind: ProblemKind.DamagedOrWrongPassword });
    }
    return ZipErrorError.from(problem);
  }
}

/** Reads one entry after the other, with the memory of the one before. */
export class Reader implements Value {
  constructor(
    readonly decoders: Inline<Pinned<Decoders>>,
    readonly ahead: Inline<Pinned<ReadAhead>>,
    public position: Pinned<Position> | null,
    readonly password: Bytes | null,
  ) {}

  static default(): Pinned<Reader> {
    "use inline";
    return new Reader(
      new Decoders(Inflater.new(Container.Raw), null, null),
      ReadAhead.default().moved(),
      /* position */ null,
      /* password */ null,
    );
  }

  static new(password: Bytes | null): Pinned<Reader> {
    "use inline";
    return new Reader(new Decoders(Inflater.new(Container.Raw), null, null), ReadAhead.default().moved(), /* position */ null, password);
  }

  /** As far as it can be told without a look at the compressed bytes. It ends the entry that is being read. */
  checkPassword(this: Pinned<Reader>, source: InputView, contents: Pinned<Contents>): void {
    this.stop();
    this.ahead.unlock(source, contents, this.password);
  }

  stop(this: Pinned<Reader>): void {
    "use inline";
    this.position = null;
    this.ahead.consume(USIZE_MAX);
    this.ahead.cipher = null;
  }

  start(this: Pinned<Reader>, contents: Pinned<Contents>, checksum: Checksum): void {
    this.startAt(Pace.InPieces, contents.copy(), checksum);
  }

  startAt(this: Pinned<Reader>, pace: Pace, contents: Pinned<Contents>, checksum: Checksum): void {
    this.stop();
    const codec = contents.codec();
    switch (codec) {
      case Codec.Store:
        if (contents.compressedSize !== contents.size)
          throw new ThrownErrorProblem(paceWrongSize(pace, contents.compressedSize, contents.size));
        break;
      case Codec.Deflate:
        this.decoders.inflater.reset();
        break;
      case Codec.Deflate64:
        this.decoders.deflate64 = Deflate64.new();
        break;
      default: {
        if (this.decoders.zstd === null) this.decoders.zstd = newDecoder();
        const ref = new Ref<Expanding>(this.decoders.zstd);
        decoderResetSession(ref);
        this.decoders.zstd = ref.value;
        break;
      }
    }
    const x = pinned(contents.copy());
    const encryption = contents.encryption;
    const checksum2: Checksum =
      encryption !== null && encryption.kind === EncryptionKind.Aes && !encryption.hasCrc32 ? Checksum.Ignore : checksum;
    this.position = new Position(
      /* contents */ x.moved(),
      codec,
      checksum2,
      pace,
      /* consumed */ 0n,
      /* produced */ 0n,
      /* expected */ contents.size,
      /* crc32 */ 0,
    );
  }

  /** Appends up to `max` bytes to `out`, or one more at a step, and at least one unless it is done. An error ends the entry. */
  read(this: Pinned<Reader>, source: InputView, out: Pinned<Buf>, max: usize): Progress {
    const position = this.position;
    this.position = null as Pinned<Position> | null;
    if (position === null) return Progress.Done;
    if (this.ahead.cipher === null) this.ahead.unlock(source, position.contents, this.password);
    const end = saturatingAddUsize(out.length, Math.max(max, 1));
    out.reserveExactly(position.roomFor(max));
    try {
    } catch (e) {
      if (!(e instanceof ThrownZipErrorError)) throw e;
      throw new ThrownErrorFailure(failureFromZipErrorError(e.error));
    }
    for (;;) {
      const start = out.length;
      const missing = wrapU64(position.expected - position.produced);
      const left = Math.max(end - start, 0);
      let x: usize;
      if (missing <= u64(left)) {
        // One byte more tells that there is too much.
        x = usizeOf(missing) + 1;
      } else {
        if (left === 0) break;
        x = left;
      }
      let room: usize = x;
      // Left to itself, `out` would grow to up to twice the size. Zstandard can know it better.
      if (position.codec !== Codec.Zstd) {
        if (out.room.length - start <= SPARE_CAPACITY) {
          out.reserveExactly(position.roomFor(left));
          try {
          } catch (e) {
            if (!(e instanceof ThrownZipErrorError)) throw e;
            throw new ThrownErrorFailure(failureFromZipErrorError(e.error));
          }
        }
        room = Math.min(room, out.room.length - start - SPARE_CAPACITY + 1);
      }
      const [used, hasEnded]: [usize, boolean] = position.decode(this.decoders, source, this.ahead, out, room);
      const progress = caught(() => position.advance(used, out.room.subarray(start, out.length), hasEnded), ThrownErrorProblem);
      let progress2: Progress;
      try {
        try {
          if (progress instanceof ThrownErrorProblem) throw progress;
          progress2 = progress;
        } catch (e) {
          if (!(e instanceof ThrownErrorProblem)) throw e;
          throw new ThrownZipErrorError(position.error(e.error));
        }
      } catch (e) {
        if (!(e instanceof ThrownZipErrorError)) throw e;
        throw new ThrownErrorFailure(failureFromZipErrorError(e.error));
      }
      if (progress2 === Progress.Done) {
        this.ahead.authenticate(source, position);
        return Progress.Done;
      }
    }
    this.position = position as Pinned<Position> | null;
    return Progress.More;
  }

  /** Appends all of an entry, or nothing. */
  readAll(this: Pinned<Reader>, source: InputView, contents: Pinned<Contents>, checksum: Checksum, out: Pinned<Buf>): void {
    try {
      try {
        this.startAt(Pace.AtOnce, contents.copy(), checksum);
      } catch (e) {
        if (!(e instanceof ThrownErrorProblem)) throw e;
        throw new ThrownZipErrorError(ZipErrorError.from(e.error));
      }
    } catch (e) {
      if (!(e instanceof ThrownZipErrorError)) throw e;
      throw new ThrownErrorFailure(failureFromZipErrorError(e.error));
    }
    const start = out.length;
    const read = caught(() => this.read(source, out, USIZE_MAX), ThrownErrorFailure);
    try {
      if (read instanceof ThrownErrorFailure) throw read;
    } catch (e) {
      if (!(e instanceof ThrownErrorFailure)) throw e;
      out.truncate(start);
      throw new ThrownErrorFailure(e.error);
    }
  }
}

/** A size that promises more is believed as it comes true. */
const PLAUSIBLE_RATIO: u64 = 16n;
