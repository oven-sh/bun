"use on demand";
import { i64, u64, wrapU64 } from "dough";
import { Timespec } from "../bun-core/util.ts";
import type { Stat } from "../model/libc/unix/linux-like/linux.ts";

function i64ToU64(self: i64): u64 {
  return wrapU64(self);
}

function u64ToU64(self: u64): u64 {
  return self;
}

/**
 * POSIX-like stat structure with birthtime support for node:fs.
 * Mirrors libuv's `uv_stat_t` (all `uint64_t` fields) so the native → JS
 * conversion matches Node.js exactly.
 */
export class PosixStat implements Value {
  constructor(
    public ino: u64,
    readonly size: u64,
    /** Modification time */
    readonly mtim: Timespec,
    /** Change time (metadata) */
    readonly ctim: Timespec,
  ) {}

  /** Convert platform-specific bun.Stat to PosixStat */
  static init(stat_: Pinned<Stat>): Pinned<PosixStat> {
    "use inline";
    return new PosixStat(posixStatToU64(stat_.stIno, u64ToU64), posixStatToU64(stat_.stSize, i64ToU64), statMtime(stat_), statCtime(stat_));
  }
}

function posixStatToU64<T>(value: T, toU64: (self: T) => u64): u64 {
  return toU64(value);
}

/**
 * Platform-specific accessors over `libc::stat`:
 * atime / mtime / ctime / birthtime helpers.
 * Exported so callers (e.g. `bunx_command.rs`) can read times off the bare
 * `Stat` (= `libc::stat`) without re-deriving the per-platform field
 * names.
 */
export function statAtime(s: Pinned<Stat>): Timespec {
  return new Timespec(s.stAtime, s.stAtimeNsec);
}

export function statMtime(s: Pinned<Stat>): Timespec {
  return new Timespec(s.stMtime, s.stMtimeNsec);
}

function statCtime(s: Pinned<Stat>): Timespec {
  return new Timespec(s.stCtime, s.stCtimeNsec);
}
