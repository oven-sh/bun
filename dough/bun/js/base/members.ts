// The names that a scope declares
"use on demand";
import { fixed, load32, load64, mulHigh, u64, wrapU64 } from "dough";
import { isSame } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { NO_REF } from "./ref.ts";
import type { SymbolRef } from "./ref.ts";

export class Member implements Value {
  constructor(
    readonly ref: SymbolRef,
    readonly loc: i32,
  ) {}

  withRef(ref: SymbolRef): Member {
    return new Member(ref, this.loc);
  }
}

/** Both ends of a name. With the length, that is all of it if it has no more than 16 bytes. */
export class NameKey implements Value {
  constructor(
    readonly first: u64,
    readonly last: u64,
    readonly hash: u32,
  ) {}
}

const mixed = (a: u64, b: u64): u64 => wrapU64(a * b) ^ mulHigh(a, b);

export function keyOfName(name: Uint8Array): NameKey {
  const n = name.length;
  let first: u64 = 0n;
  let last: u64 = 0n;
  let state = u64(n) ^ 0x2d358dccaa6c78a5n;
  if (n >= 8) {
    first = load64(name, 0);
    last = load64(name, n - 8);
    for (let i = 8; i + 8 < n; i += 8) state = mixed(state ^ load64(name, i), 0x8bb84b93962eacc9n);
  } else if (n >= 4) {
    first = u64(load32(name, 0));
    last = u64(load32(name, n - 4));
  } else if (n > 0) first = u64(name[0] | (name[n >>> 1] << 8) | (name[n - 1] << 16));
  const hash = mixed(first ^ 0x4b33a62ed433d4a3n, last ^ state);
  return new NameKey(first, last, Number((hash ^ (hash >> 32n)) & 0xffffffffn) >>> 0);
}

export class MemberEntry {
  member: Member = new Member(NO_REF, -1);
  next: MemberEntry | null = null;
  /** Whether it was there before it was last asked for */
  found = false;

  constructor(
    readonly name: Bytes,
    readonly first: u64,
    readonly last: u64,
    readonly hash: u32,
  ) {}

  isFor(first: u64, last: u64, name: Uint8Array): boolean {
    "use inline";
    if (this.first !== first || this.last !== last || this.name.length !== name.length) return false;
    return name.length <= 16 || isSame(this.name, name);
  }
}

const FEW = 8;
const NO_TABLE = fixed<MemberEntry | null>(0, null);

export class Members implements Value {
  first: MemberEntry | null = null;
  private last: MemberEntry | null = null;
  private table: Fixed<MemberEntry | null> = NO_TABLE;
  /** A bit for each value that the upper six bits of the hashes have */
  private seen: u64 = 0n;
  size: u32 = 0;

  private search(first: u64, last: u64, hash: u32, name: Uint8Array): MemberEntry | null {
    const table = this.table;
    if (table.length === 0) {
      for (let e = this.first; e !== null; e = e.next) if (e.isFor(first, last, name)) return e;
      return null;
    }
    const mask = table.length - 1;
    for (let at = hash & mask; ; at = (at + 1) & mask) {
      const e = table[at];
      if (e === null || e.isFor(first, last, name)) return e;
    }
  }

  private find(first: u64, last: u64, hash: u32, name: Uint8Array): MemberEntry | null {
    "use inline";
    return ((this.seen >> u64(hash >>> 26)) & 1n) === 0n ? null : this.search(first, last, hash, name);
  }

  getHashed(key: NameKey, name: Uint8Array): Member | null {
    "use inline";
    const e = this.find(key.first, key.last, key.hash, name);
    return e === null ? null : e.member;
  }

  get(name: Uint8Array): Member | null {
    return this.getHashed(keyOfName(name), name);
  }

  private enter(e: MemberEntry): void {
    const table = this.table;
    const mask = table.length - 1;
    let at = e.hash & mask;
    while (table[at] !== null) at = (at + 1) & mask;
    table[at] = e;
  }

  private grow(): void {
    "use noinline";
    this.table = fixed<MemberEntry | null>(Math.max(this.table.length * 4, 64), null);
    for (let e = this.first; e !== null; e = e.next) this.enter(e);
  }

  getOrPut(key: NameKey, name: Bytes): MemberEntry {
    "use inline";
    return this.entryFor(key.first, key.last, key.hash, name);
  }

  private entryFor(first: u64, last: u64, hash: u32, name: Bytes): MemberEntry {
    const known = this.find(first, last, hash, name);
    if (known !== null) {
      known.found = true;
      return known;
    }
    const e = new MemberEntry(name, first, last, hash);
    const before = this.last;
    if (before === null) this.first = e;
    else before.next = e;
    this.last = e;
    this.seen |= 1n << u64(hash >>> 26);
    this.size++;
    if (this.size * 2 <= this.table.length) this.enter(e);
    else if (this.size > FEW) this.grow();
    return e;
  }

  put(name: Bytes, member: Member): void {
    this.getOrPut(keyOfName(name), name).member = member;
  }
}
