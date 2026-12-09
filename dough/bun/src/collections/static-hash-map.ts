"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { log64, usizeOf } from "../../rust/integers.ts";
import { type Aim, Ptr, aim, aimed } from "../../rust/pointers.ts";
import { filled } from "../../rust/vec.ts";
import { u64 } from "dough";
import { GetOrPutResult } from "./index.ts";
import { boxU8sDefault } from "../common/answers.ts";
import { TrustedDepHashCtx } from "../install/lockfile.ts";

class ToLenOfStaticHashMap extends Ptr<usize> {
  constructor(private readonly it: Pinned<StaticHashMap>) {
    super();
  }

  get(): usize {
    return this.it.len;
  }

  set(x: usize): void {
    this.it.len = x;
  }
}

const EMPTY_HASH: u64 = 0xffffffffffffffffn;

export class Entry implements Value {
  constructor(
    readonly hash: u64,
    readonly key: Bytes,
    readonly value: true,
  ) {}

  isEmpty(): boolean {
    return this.hash === EMPTY_HASH;
  }

  static empty(): Entry {
    "use inline";
    // Key/value of an empty entry (hash == EMPTY_HASH) are never read.
    // `mem::zeroed()` cannot be used here: K may be `&[u8]` (or any `Copy`
    // type with a niche), for which all-zero bytes violate the validity
    // invariant regardless of whether the value is later read. Use
    // `Default` for the unread placeholder instead.
    const key = boxU8sDefault();
    return new Entry(EMPTY_HASH, key, true);
  }
}

function computeShift(capacity: u64): u8 {
  "use inline";
  return (((63 - log64(capacity)) >>> 0) + 1) & 255;
}

/** Checked u64→usize narrowing for table indices. */
function toIdx(x: u64): usize {
  return usizeOf(x);
}

export class StaticHashMap implements Value {
  constructor(
    public entries: Lasting<Entry[]>,
    public len: usize,
    /** Hash shift; always < 64, stored as u8. */
    readonly shift: u8,
  ) {}

  lenMut(this: Pinned<StaticHashMap>): Aim<usize> {
    return new ToLenOfStaticHashMap(this);
  }

  hashMapMixinShift(this: Pinned<StaticHashMap>): u8 {
    return this.shift;
  }

  static default(): StaticHashMap {
    "use inline";
    return new StaticHashMap(filled(632, Entry.empty()), 0, computeShift(u64(0x200)));
  }

  storage(this: Pinned<StaticHashMap>): Lasting<Entry[]> {
    return this.entries;
  }

  storageMut(this: Pinned<StaticHashMap>): Lasting<Entry[]> {
    return this.entries;
  }
}

export function getOrPutAssumeCapacity(self: Pinned<StaticHashMap>, key: Bytes): GetOrPutResult<true, true> {
  // `value` is never read until the caller writes via `valuePtr`. Use
  // `Default` for the placeholder — V may not be zero-valid.
  const hash = TrustedDepHashCtx.ctxHash(key);
  let it: Entry = new Entry(hash, key, true);
  const shift = self.hashMapMixinShift();
  let i: usize = toIdx(it.hash >> u64(shift));
  let insertedAt: usize | null = null;
  for (;;) {
    // Copy the entry out, drop the borrow, re-borrow mutably for
    // write/return.
    const entry = self.storage()[i];
    if (entry.hash >= it.hash) {
      if (TrustedDepHashCtx.ctxEql(entry.key, key)) return new GetOrPutResult<true, true>(true, self.storageMut()[i].value);
      const next = it;
      self.storageMut()[i] = next;
      if (entry.isEmpty()) {
        const to = self.lenMut();
        aim<usize>(to, aimed<usize>(to) + 1);
        const idx = insertedAt ?? i;
        return new GetOrPutResult<true, true>(false, self.storageMut()[idx].value);
      }
      if (insertedAt === null) insertedAt = i;
      it = entry;
    }
    i++;
  }
}

export function hasWithHash(self: Pinned<StaticHashMap>, keyHash: u64): boolean {
  const all = self.storage();
  const from = toIdx(keyHash >> u64(self.hashMapMixinShift()));
  for (let i = from; i < all.length; i++) {
    const entry = all[i];
    if (entry.hash >= keyHash) return entry.hash === keyHash;
  }
  return false;
}

// From src/collections/StaticHashMap.rs:
// https://github.com/lithdew/rheia/blob/162293d0f0e8d6572a8954c0add83f13f76b3cc6/hash_map.zig
// Apache License 2.0
