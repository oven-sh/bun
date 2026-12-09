"use on demand";
import type { Bytes } from "../../../../../rust/bytes.ts";
import { systemMemoryFile } from "../../../../../rust/calls.ts";
import { i64, u64 } from "dough";
import { checked } from "../../unix.ts";

export function memfdCreate(name: Bytes, flags: u32): i32 {
  "use inline";
  return checked(systemMemoryFile(name, flags)) | 0;
}

export class GnuTimespec implements Value {
  constructor(
    readonly tvSec: i64,
    readonly tvNsec: i64,
  ) {}
}

export class Stat implements Value {
  constructor(
    public stDev: u64,
    public stIno: u64,
    public stNlink: u64,
    public stMode: u32,
    public stUid: u32,
    public stGid: u32,
    public stSize: i64,
    public stBlksize: i64,
    public stBlocks: i64,
    public stAtime: i64,
    public stAtimeNsec: i64,
    public stMtime: i64,
    public stMtimeNsec: i64,
    public stCtime: i64,
    public stCtimeNsec: i64,
  ) {}

  copy(): Stat {
    return new Stat(
      this.stDev,
      this.stIno,
      this.stNlink,
      this.stMode,
      this.stUid,
      this.stGid,
      this.stSize,
      this.stBlksize,
      this.stBlocks,
      this.stAtime,
      this.stAtimeNsec,
      this.stMtime,
      this.stMtimeNsec,
      this.stCtime,
      this.stCtimeNsec,
    );
  }

  moved(): Stat {
    return new Stat(
      this.stDev,
      this.stIno,
      this.stNlink,
      this.stMode,
      this.stUid,
      this.stGid,
      this.stSize,
      this.stBlksize,
      this.stBlocks,
      this.stAtime,
      this.stAtimeNsec,
      this.stMtime,
      this.stMtimeNsec,
      this.stCtime,
      this.stCtimeNsec,
    );
  }
}
