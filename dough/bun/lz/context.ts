"use dough";
// What node:zlib asks of a format. From runtime/node/node_zlib_binding.rs

import { reserveSparsely, weak } from "dough";

export const enum Mode {
  None,
  Deflate,
  Inflate,
  Gzip,
  Gunzip,
  DeflateRaw,
  InflateRaw,
  Unzip,
  BrotliDecode,
  BrotliEncode,
  ZstdCompress,
  ZstdDecompress,
}

export abstract class Coder {
  /** By the last `work` or `all` */
  read: usize = 0;
  written: usize = 0;
  /** What has gone wrong */
  message = "";
  errno: int = 0;
  code = "";

  abstract work(input: Uint8Array, out: Uint8Array, flush: int): boolean;
  /** It gives back its memory. */
  abstract free(): void;

  /** `work` for a stream, whose tables fill slowly, if ever */
  proceed(input: Uint8Array, out: Uint8Array, flush: int): boolean {
    reserveSparsely(!isOneOfFew(this));
    const isWell = this.work(input, out, flush);
    reserveSparsely(false);
    return isWell;
  }

  /** After `work` that had room to spare */
  leavesJunk(input: Uint8Array, isLast: boolean): boolean {
    return this.read < input.length;
  }

  lacksMemory(): false {
    return this.fail("Out of memory", -4, "Z_MEM_ERROR");
  }

  protected fail(message: string, errno: int, code: string): false {
    this.message = message;
    this.errno = errno;
    this.code = code;
    return false;
  }
}

/** Large pages are quicker, and there is room for these in one. */
const few = weak<Coder>(3);

function isOneOfFew(coder: Coder): boolean {
  for (let i = 0; i < 3; i++) if ((few[i] ??= coder) === coder) return true;
  return false;
}

export abstract class Context extends Coder {
  /** Nobody else can write to it. */
  isInputOurs = false;
  abstract get isEncoder(): boolean;
  /** So much is not worth another thread. */
  abstract get quickLength(): int;
  abstract get mostFlush(): int;
  /** These three follow each other, and say whether all is well. */
  abstract init(dictionary: Uint8Array): boolean;
  abstract set(key: u32, value: i32): boolean;
  abstract start(): boolean;
  abstract canDoAll(length: int): boolean;
  abstract announcedLength(input: Uint8Array): int;
  /** Null if that takes a stream, which it is ready for then */
  abstract all(input: Uint8Array, most: int): Uint8Array | null;
  abstract reset(): boolean;

  /** The one that ends the stream */
  get lastFlush(): int {
    return 2;
  }

  /** So much would just be copied, unless it is flushed. */
  get roomAside(): int {
    return 0;
  }

  /** The same, if it had been shown so much more */
  roomAsideAfter(unseen: int): int {
    return this.roomAside - unseen;
  }

  onlyCopies(length: int, room: int, flush: int): boolean {
    return flush === 0 && length > 0 && length <= this.roomAside;
  }

  /** It may go on for long when the output is full. */
  runsOver(input: Uint8Array, room: int): boolean {
    return false;
  }

  /** `reset` would fail. */
  get isInFrame(): boolean {
    return false;
  }

  /** It has come to an end, and holds next to nothing. */
  get isSpent(): boolean {
    return false;
  }

  /** Others could use what it works with. */
  stepAside(): void {}

  failToReset(): void {}

  /** How long the input is going to be */
  pledge(length: int): void {}

  /** Before `work` that nobody waits for */
  mayPutAside(length: int, flush: int): void {}

  protected endsEarly(): false {
    return this.fail("unexpected end of file", -5, "Z_BUF_ERROR");
  }
}
