// What bun_sys has for directories.
import { Descriptor, load16, Path, staleBytes } from "dough";
import * as sys from "./calls.ts";
import { Err } from "../rust/core.ts";
import { display } from "../rust/bytes.ts";

export const ENOENT = 2;
export const ENOTDIR = 20;
const EINVAL = 22;
const ENAMETOOLONG = 36;

export class SysError {
  constructor(
    readonly errno: int,
    readonly syscall: string,
    readonly path: string,
  ) {}
}

export const failure = (errno: int, syscall: string, path: Uint8Array): Err<SysError> => new Err(new SysError(errno, syscall, display(path)));
export const nameTooLong = (path: Uint8Array): SysError => new SysError(ENAMETOOLONG, "open", display(path));

export const enum Kind {
  Unknown = 0,
  Directory = 4,
  File = 8,
  SymLink = 10,
}

export class Status implements Value {
  constructor(
    readonly stDev: i64,
    readonly stIno: i64,
    readonly mode: u32,
  ) {}

  get kind(): u8 {
    return (this.mode >> 12) & 15;
  }
}

const AS_DIRECTORY = 0o200000;
const status = new BigInt64Array(18);

export function openDirectory(path: Uint8Array): Descriptor | int {
  const made = Path.ofBytes(path);
  return made === null ? -EINVAL : sys.open(-100, made, AS_DIRECTORY, 0);
}

export function openDirectoryAt(at: Descriptor, path: Uint8Array): Descriptor | int {
  const made = Path.ofBytes(path);
  return made === null ? -EINVAL : sys.openAt(at, made, AS_DIRECTORY, 0);
}

function described(result: int): Status | int {
  return result < 0 ? result : new Status(status[0], status[1], Number(status[3] & 0xffffffffn) >>> 0);
}

export function statusAt(at: Descriptor, path: Uint8Array, follows: boolean): Status | int {
  const made = Path.ofBytes(path);
  return made === null ? -EINVAL : described(sys.describeAt(at, made, status, follows ? 0 : 0x100));
}

/** The entries of a directory, without `.` and `..` */
export class Entries implements Value {
  private readonly buffer: Uint8Array;
  private at: usize = 0;
  private endOfName: usize = 0;
  private following: usize = 0;
  private end: usize = 0;

  constructor(room: usize = 8192) {
    this.buffer = staleBytes(room);
  }

  /** 1 if there is another one, 0 if there is none. */
  advance(directory: Descriptor): int {
    for (;;) {
      if (this.following >= this.end) {
        const n = sys.entries(directory, this.buffer);
        if (n <= 0) return n === -ENOENT ? 0 : n;
        this.following = 0;
        this.end = n;
      }
      this.at = this.following;
      this.following += load16(this.buffer, this.at + 16);
      // Less than eight bytes fill up after the zero.
      this.endOfName = this.buffer.indexOf(0, Math.max(this.at + 19, this.following - 8));
      const name = this.name;
      if (name.length > 2 || name.some(c => c !== 0x2e)) return 1;
    }
  }

  get name(): View<Uint8Array> {
    return this.buffer.subarray(this.at + 19, this.endOfName);
  }

  get kind(): u8 {
    return this.buffer[this.at + 18];
  }
}

export function isExecutableFile(path: Uint8Array): boolean {
  const made = Path.ofBytes(path);
  return made !== null && sys.describePath(-100, made, status, 0) === 0 && (status[3] & 0o170100n) === 0o100100n;
}
