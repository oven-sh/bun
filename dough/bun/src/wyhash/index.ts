"use on demand";
import { wyhash, wyhash11 } from "../../hash/wyhash.ts";
import { zeros } from "../../rust/buf.ts";
import { type Bytes, kept, lower } from "../../rust/bytes.ts";
import { Ref, unreachable } from "../../rust/core.ts";
import { Wide } from "../../rust/wide.ts";
import { copyOver, int, load16, load64, store16, u64, wrapU64 } from "dough";
import { put1, put4, put8 } from "../common/members.ts";
import { update } from "../model/wyhash.ts";

function put2(to: Uint8Array, at: usize, from: Uint8Array): void {
  store16(to, at + 0, load16(from, 0));
}

const PRIMES: [u64, u64, u64, u64, u64] = [
  0xa0761d6478bd642fn,
  0xe7037ed1a0b428dbn,
  0x8ebc6af09c88c6e3n,
  0x589965cc75374cc3n,
  0x1d8e4e27c47d124fn,
];

function readBytes_1(data: Bytes): u64 {
  "use inline";
  const bytes = zeros(8);
  if (data.length < 1) unreachable();
  if (8 < 1) unreachable();
  put1(bytes, 0, data.subarray(0, 1));
  return load64(bytes, 0);
}

function readBytes_2(data: Bytes): u64 {
  "use inline";
  const bytes = zeros(8);
  if (data.length < 2) unreachable();
  if (8 < 2) unreachable();
  put2(bytes, 0, data.subarray(0, 2));
  return load64(bytes, 0);
}

function readBytes(data: Bytes): u64 {
  "use inline";
  const bytes = zeros(8);
  if (data.length < 4) unreachable();
  if (8 < 4) unreachable();
  put4(bytes, 0, data.subarray(0, 4));
  return load64(bytes, 0);
}

function readBytes_8(data: Bytes): u64 {
  "use inline";
  const bytes = zeros(8);
  if (data.length < 8) unreachable();
  if (8 < 8) unreachable();
  put8(bytes, 0, data.subarray(0, 8));
  return load64(bytes, 0);
}

function read8bytesSwapped(data: Bytes): u64 {
  "use inline";
  return wrapU64(readBytes(data) << 32n) | readBytes(data.subarray(4));
}

function mum(a: u64, b: u64): u64 {
  "use inline";
  let r: Wide = new Wide(a, 0n).mul(new Wide(b, 0n));
  r = r.shr(64).xor(r);
  return r.low;
}

function mix0(a: u64, b: u64, seed: u64): u64 {
  "use inline";
  return mum(a ^ seed ^ PRIMES[0], b ^ seed ^ PRIMES[1]);
}

function mix1(a: u64, b: u64, seed: u64): u64 {
  "use inline";
  return mum(a ^ seed ^ PRIMES[2], b ^ seed ^ PRIMES[3]);
}

/**
 * Cold tail of `WyhashStateless.final_` — the `17..=31`-byte remainder
 * arms. Split out (and marked `#[cold] #[inline(never)]`) so the common
 * short-key path (`0..=16`, which covers virtually every identifier/path key
 * the parser/resolver/module-registry hash through `StringHashMap`) stays
 * small enough to inline into the hashbrown probe loop. `key.len()` is in
 * `17..=31`; `seed` is the running `WyhashStateless.seed`.
 */
function finalLong(seed: u64, key: Bytes): u64 {
  "use cold";
  const x = key.length;
  let tail: u64;
  switch (x) {
    case 17:
      tail = mix1(readBytes_1(key.subarray(16)), PRIMES[4], seed);
      break;
    case 18:
      tail = mix1(readBytes_2(key.subarray(16)), PRIMES[4], seed);
      break;
    case 19:
      tail = mix1(wrapU64(readBytes_2(key.subarray(16)) << 8n) | readBytes_1(key.subarray(18)), PRIMES[4], seed);
      break;
    case 20:
      tail = mix1(readBytes(key.subarray(16)), PRIMES[4], seed);
      break;
    case 21:
      tail = mix1(wrapU64(readBytes(key.subarray(16)) << 8n) | readBytes_1(key.subarray(20)), PRIMES[4], seed);
      break;
    case 22:
      tail = mix1(wrapU64(readBytes(key.subarray(16)) << 16n) | readBytes_2(key.subarray(20)), PRIMES[4], seed);
      break;
    case 23:
      tail = mix1(
        wrapU64(readBytes(key.subarray(16)) << 24n) | wrapU64(readBytes_2(key.subarray(20)) << 8n) | readBytes_1(key.subarray(22)),
        PRIMES[4],
        seed,
      );
      break;
    case 24:
      tail = mix1(read8bytesSwapped(key.subarray(16)), PRIMES[4], seed);
      break;
    case 25:
      tail = mix1(read8bytesSwapped(key.subarray(16)), readBytes_1(key.subarray(24)), seed);
      break;
    case 26:
      tail = mix1(read8bytesSwapped(key.subarray(16)), readBytes_2(key.subarray(24)), seed);
      break;
    case 27:
      tail = mix1(read8bytesSwapped(key.subarray(16)), wrapU64(readBytes_2(key.subarray(24)) << 8n) | readBytes_1(key.subarray(26)), seed);
      break;
    case 28:
      tail = mix1(read8bytesSwapped(key.subarray(16)), readBytes(key.subarray(24)), seed);
      break;
    case 29:
      tail = mix1(read8bytesSwapped(key.subarray(16)), wrapU64(readBytes(key.subarray(24)) << 8n) | readBytes_1(key.subarray(28)), seed);
      break;
    case 30:
      tail = mix1(read8bytesSwapped(key.subarray(16)), wrapU64(readBytes(key.subarray(24)) << 16n) | readBytes_2(key.subarray(28)), seed);
      break;
    case 31:
      tail = mix1(
        read8bytesSwapped(key.subarray(16)),
        wrapU64(readBytes(key.subarray(24)) << 24n) | wrapU64(readBytes_2(key.subarray(28)) << 8n) | readBytes_1(key.subarray(30)),
        seed,
      );
      break;
    default:
      unreachable();
  }
  // After the `match`, which proves the length.
  const head = mix0(read8bytesSwapped(key), read8bytesSwapped(key.subarray(8)), seed);
  return head ^ tail;
}

class WyhashStateless implements Value {
  constructor(
    readonly seed: u64,
    readonly msgLen: usize,
  ) {}

  withMsgLen(value: usize): WyhashStateless {
    "use inline";
    return new WyhashStateless(this.seed, value);
  }

  withSeed(value: u64): WyhashStateless {
    "use inline";
    return new WyhashStateless(value, this.msgLen);
  }

  static init(seed: u64): WyhashStateless {
    "use inline";
    return new WyhashStateless(seed, 0);
  }

  round(b: Bytes): WyhashStateless {
    "use inline";
    let self: WyhashStateless = this;
    self = self.withSeed(
      mix0(readBytes_8(b.subarray(0, 32)), readBytes_8(b.subarray(8, 32)), self.seed) ^
        mix1(readBytes_8(b.subarray(16, 32)), readBytes_8(b.subarray(24, 32)), self.seed),
    );
    return self;
  }
}

function wyhashStatelessFinal(self: Ref<WyhashStateless>, b: Bytes): u64 {
  "use inline";
  const seed = self.value.seed;
  const remLen = b.length;
  const remKey = b.subarray(0, remLen);
  let x: u64;
  switch (remLen) {
    case 0:
      x = seed;
      break;
    case 1:
      x = mix0(readBytes_1(remKey), PRIMES[4], seed);
      break;
    case 2:
      x = mix0(readBytes_2(remKey), PRIMES[4], seed);
      break;
    case 3:
      x = mix0(wrapU64(readBytes_2(remKey) << 8n) | readBytes_1(remKey.subarray(2)), PRIMES[4], seed);
      break;
    case 4:
      x = mix0(readBytes(remKey), PRIMES[4], seed);
      break;
    case 5:
      x = mix0(wrapU64(readBytes(remKey) << 8n) | readBytes_1(remKey.subarray(4)), PRIMES[4], seed);
      break;
    case 6:
      x = mix0(wrapU64(readBytes(remKey) << 16n) | readBytes_2(remKey.subarray(4)), PRIMES[4], seed);
      break;
    case 7:
      x = mix0(
        wrapU64(readBytes(remKey) << 24n) | wrapU64(readBytes_2(remKey.subarray(4)) << 8n) | readBytes_1(remKey.subarray(6)),
        PRIMES[4],
        seed,
      );
      break;
    case 8:
      x = mix0(read8bytesSwapped(remKey), PRIMES[4], seed);
      break;
    case 9:
      x = mix0(read8bytesSwapped(remKey), readBytes_1(remKey.subarray(8)), seed);
      break;
    case 10:
      x = mix0(read8bytesSwapped(remKey), readBytes_2(remKey.subarray(8)), seed);
      break;
    case 11:
      x = mix0(read8bytesSwapped(remKey), wrapU64(readBytes_2(remKey.subarray(8)) << 8n) | readBytes_1(remKey.subarray(10)), seed);
      break;
    case 12:
      x = mix0(read8bytesSwapped(remKey), readBytes(remKey.subarray(8)), seed);
      break;
    case 13:
      x = mix0(read8bytesSwapped(remKey), wrapU64(readBytes(remKey.subarray(8)) << 8n) | readBytes_1(remKey.subarray(12)), seed);
      break;
    case 14:
      x = mix0(read8bytesSwapped(remKey), wrapU64(readBytes(remKey.subarray(8)) << 16n) | readBytes_2(remKey.subarray(12)), seed);
      break;
    case 15:
      x = mix0(
        read8bytesSwapped(remKey),
        wrapU64(readBytes(remKey.subarray(8)) << 24n) | wrapU64(readBytes_2(remKey.subarray(12)) << 8n) | readBytes_1(remKey.subarray(14)),
        seed,
      );
      break;
    case 16:
      x = mix0(read8bytesSwapped(remKey), read8bytesSwapped(remKey.subarray(8)), seed);
      break;
    default:
      // Keys ≥17B are rare among identifier/path keys; keep this tail out
      // of line so the `0..=16` arms above inline into every caller.
      x = finalLong(seed, remKey);
  }
  self.value = self.value.withSeed(x);
  self.value = self.value.withMsgLen(self.value.msgLen + b.length);
  return mum(self.value.seed ^ u64(self.value.msgLen), PRIMES[4]);
}

/**
 * Fast non-cryptographic 64bit hash function.
 * See https://github.com/wangyi-fudan/wyhash
 */
export class Wyhash11 implements Value {
  constructor(
    public state: WyhashStateless,
    readonly buf: Inline<Bytes, 32>,
    public bufLen: usize,
  ) {}

  static init(seed: u64): Pinned<Wyhash11> {
    return new Wyhash11(WyhashStateless.init(seed), new Uint8Array(32), 0);
  }

  final(this: Pinned<Wyhash11>): u64 {
    "use inline";
    const remKey = this.buf.subarray(0, this.bufLen);
    const ref = new Ref<WyhashStateless>(this.state);
    const result = wyhashStatelessFinal(ref, remKey);
    this.state = ref.value;
    return result;
  }

  write(this: Pinned<Wyhash11>, bytes: Bytes): void {
    update(this, bytes);
  }

  finish(this: Pinned<Wyhash11>): u64 {
    // `final_` mutates `state`; clone so `Hasher.finish(&self)` stays
    // semantically pure (matches std contract).
    let s = this.state;
    const ref = new Ref<WyhashStateless>(s);
    const result = wyhashStatelessFinal(ref, this.buf.subarray(0, this.bufLen));
    s = ref.value;
    return result;
  }
}

/**
 * The wyhash final4 variant. Used by `bun.hash()`,
 * `RuntimeTranspilerCache`, and the router.
 *
 * NOT interchangeable with `Wyhash11`.
 */
export class Wyhash implements Value {
  constructor(
    public a: u64,
    public b: u64,
    readonly state: Inline<Lasting<u64[]>, 3>,
    public totalLen: usize,
    readonly buf: Inline<Bytes, 48>,
    public bufLen: usize,
  ) {}

  moved(): Wyhash {
    return new Wyhash(this.a, this.b, this.state.slice(), this.totalLen, this.buf.slice(), this.bufLen);
  }

  become(this: Pinned<Wyhash>, other: Wyhash): void {
    this.a = other.a;
    this.b = other.b;
    copyOver(this.state, 0, other.state);
    this.totalLen = other.totalLen;
    this.buf.set(other.buf);
    this.bufLen = other.bufLen;
  }

  copy(): Wyhash {
    return new Wyhash(this.a, this.b, this.state.slice(), this.totalLen, this.buf.slice(), this.bufLen);
  }

  static init(seed: u64): Pinned<Wyhash> {
    const s: u64 = seed ^ Wyhash.mix(seed ^ WYHASH_SECRET[0], WYHASH_SECRET[1]);
    return new Wyhash(/* a */ 0n, /* b */ 0n, /* state */ [s, s, s], /* totalLen */ 0, /* buf */ new Uint8Array(48), /* bufLen */ 0);
  }

  update(this: Pinned<Wyhash>, input: Bytes): void {
    this.totalLen += input.length;
    if (input.length <= 48 - this.bufLen) {
      this.buf.set(input, this.bufLen);
      this.bufLen += input.length;
      return;
    }
    let i: usize = 0;
    if (this.bufLen > 0) {
      i = 48 - this.bufLen;
      this.buf.set(input.subarray(0, i), this.bufLen);
      const buf = kept(this.buf);
      this.round(buf);
      this.bufLen = 0;
    }
    while (i + 48 < input.length) {
      const to = i + 48;
      this.round(input.subarray(i, to));
      i += 48;
    }
    const remainingBytes = input.subarray(i);
    if (remainingBytes.length < 16 && i >= 48) {
      const rem = 16 - remainingBytes.length;
      // self.buf[self.buf.len - rem ..] = input[i - rem .. i]
      this.buf.set(input.subarray(i - rem, i), 48 - rem);
    }
    this.buf.set(remainingBytes);
    this.bufLen = remainingBytes.length;
  }

  final(this: Pinned<Wyhash>): u64 {
    "use inline";
    const input = this.buf.subarray(0, this.bufLen);
    // ensure idempotency
    const newSelf = this.shallowCopy();
    if (this.totalLen <= 16) {
      newSelf.smallKey(input);
    } else {
      const scratch = zeros(16);
      let input2: Bytes;
      let offset: usize;
      if (this.bufLen < 16) {
        const rem = 16 - this.bufLen;
        scratch.set(this.buf.subarray(48 - rem, 48));
        scratch.set(this.buf.subarray(0, this.bufLen), rem);
        // Same as input but with additional bytes preceding start in case of a short buffer
        input2 = scratch;
        offset = rem;
      } else {
        input2 = input;
        offset = 0;
      }
      newSelf.final0();
      newSelf.final1(input2, input2.subarray(offset));
    }
    return newSelf.final2();
  }

  shallowCopy(this: Pinned<Wyhash>): Pinned<Wyhash> {
    "use inline";
    return new Wyhash(this.a, this.b, this.state.slice(), this.totalLen, /* buf */ new Uint8Array(48), /* bufLen */ 0);
  }

  smallKey(this: Pinned<Wyhash>, input: Bytes): void {
    "use inline";
    if (input.length >= 4) {
      const quarter = int(u64(input.length) >> 3n) * 4;
      const head = input.subarray(0, quarter + 4);
      const tail = input.subarray(input.length - head.length);
      this.a = wrapU64(readBytes(head) << 32n) | readBytes(head.subarray(quarter));
      this.b = wrapU64(readBytes(tail.subarray(quarter)) << 32n) | readBytes(tail);
      return;
    }
    if (input.length !== 0) {
      this.a = wrapU64(u64(input[0]) << 16n) | wrapU64(u64(input[int(u64(input.length) >> 1n)]) << 8n) | u64(input[input.length - 1]);
      this.b = 0n;
      return;
    }
    this.a = 0n;
    this.b = 0n;
  }

  round(this: Pinned<Wyhash>, input: Bytes): void {
    // Manually unrolled.
    const a = readBytes_8(input.subarray(0, 48));
    const b = readBytes_8(input.subarray(8, 48));
    this.state[0] = Wyhash.mix(a ^ WYHASH_SECRET[1], b ^ this.state[0]);
    const a2 = readBytes_8(input.subarray(16, 48));
    const b2 = readBytes_8(input.subarray(24, 48));
    this.state[1] = Wyhash.mix(a2 ^ WYHASH_SECRET[2], b2 ^ this.state[1]);
    const a3 = readBytes_8(input.subarray(32, 48));
    const b3 = readBytes_8(input.subarray(40, 48));
    this.state[2] = Wyhash.mix(a3 ^ WYHASH_SECRET[3], b3 ^ this.state[2]);
  }

  static mum(a: Ref<u64>, b: Ref<u64>): void {
    "use inline";
    const mul = new Wide(a.value, 0n).mul(new Wide(b.value, 0n));
    // @truncate
    a.value = mul.low;
    // @truncate
    b.value = mul.high;
  }

  static mix(a_: u64, b_: u64): u64 {
    "use inline";
    let a = a_;
    let b = b_;
    const ref = new Ref<u64>(a);
    const ref2 = new Ref<u64>(b);
    Wyhash.mum(ref, ref2);
    a = ref.value;
    b = ref2.value;
    return a ^ b;
  }

  final0(this: Pinned<Wyhash>): void {
    this.state[0] ^= this.state[1] ^ this.state[2];
  }

  final1(this: Pinned<Wyhash>, inputLb: Bytes, input: Bytes): void {
    while (input.length > 16) {
      this.state[0] = Wyhash.mix(readBytes_8(input) ^ WYHASH_SECRET[1], readBytes_8(input.subarray(8)) ^ this.state[0]);
      input = input.subarray(16);
    }
    this.a = readBytes_8(inputLb.subarray(inputLb.length - 16));
    this.b = readBytes_8(inputLb.subarray(inputLb.length - 8));
  }

  final2(this: Pinned<Wyhash>): u64 {
    "use inline";
    this.a ^= WYHASH_SECRET[1];
    this.b ^= this.state[0];
    const ref = new Ref<u64>(this.a);
    const ref2 = new Ref<u64>(this.b);
    Wyhash.mum(ref, ref2);
    this.a = ref.value;
    this.b = ref2.value;
    return Wyhash.mix(this.a ^ WYHASH_SECRET[0] ^ u64(this.totalLen), this.b ^ WYHASH_SECRET[1]);
  }

  write(this: Pinned<Wyhash>, bytes: Bytes): void {
    this.update(bytes);
  }

  static default(): Pinned<Wyhash> {
    return Wyhash.init(0n);
  }
}

const WYHASH_SECRET: [u64, u64, u64, u64] = [0xa0761d6478bd642fn, 0xe7037ed1a0b428dbn, 0x8ebc6af09c88c6e3n, 0x589965cc75374cc3n];

/**
 * One-shot `Hasher` for `std::collections::HashMap`. Unlike `Wyhash`'s
 * streaming `Hasher` impl (which buffers into a 48-byte scratch and re-zeroes
 * it on every `init`/`shallowCopy` — a measurable zero-fill cost), this folds
 * each `write` through the stateless one-shot path seeded by the running
 * hash: no buffering, no per-key allocation.
 *
 * Hash values are deterministic across runs (seed 0). Rust's `Hash for [T]`
 * prepends a length prefix; that's fine — these are in-memory tables only
 * (lockfile/on-disk hashes go through `Wyhash11` / `hash` directly).
 */
export class OneShotHasher implements Value {
  constructor(public hash: u64) {}

  static default(): Pinned<OneShotHasher> {
    return new OneShotHasher(0n);
  }

  write(this: Pinned<OneShotHasher>, bytes: Bytes): void {
    "use inline";
    // Each chunk re-seeds from the previous output, so multi-`write` keys
    // (e.g. `(&[u8], u32)`) still mix without buffering. For the
    // overwhelmingly common single-`write` case this is one stateless
    // wyhash over the slice.
    this.hash = wyhash11(this.hash, bytes);
  }

  writeU8(this: Pinned<OneShotHasher>, n: u8): void {
    "use inline";
    this.writeU64(u64(n));
  }

  writeU16(this: Pinned<OneShotHasher>, n: u16): void {
    "use inline";
    this.writeU64(u64(n));
  }

  writeU32(this: Pinned<OneShotHasher>, n: u32): void {
    "use inline";
    this.writeU64(u64(n));
  }

  writeU64(this: Pinned<OneShotHasher>, n: u64): void {
    "use inline";
    // Cheap diffusion for integer keys — one 128-bit multiply, same
    // primitive wyhash uses internally (`mum`).
    this.hash = mum(this.hash ^ n, PRIMES[4]);
  }

  writeUsize(this: Pinned<OneShotHasher>, n: usize): void {
    "use inline";
    this.writeU64(u64(n));
  }
}

/**
 * Hash any `K: Hash` through `OneShotHasher` — the `Hash` → wyhash thunk
 * shared by both auto-context map types. See the `OneShotHasher` doc-comment
 * for the length-prefix note.
 */
export function autoHash<K_>(key: K_, hashK_: (astRef: K_, state: Pinned<OneShotHasher>) => void): u64 {
  "use inline";
  const h = OneShotHasher.default();
  hashK_(key, h);
  return h.hash;
}

/**
 * Hash any `K: Hash` through `OneShotHasher` — the `Hash` → wyhash thunk
 * shared by both auto-context map types. See the `OneShotHasher` doc-comment
 * for the length-prefix note.
 */
export function autoHash2<K_>(key: K_, hashK_: (self: K_, other: Pinned<OneShotHasher>) => void): u64 {
  const h = OneShotHasher.default();
  hashK_(key, h);
  return h.hash;
}

/** `bun.hash(bytes)` — wyhash with seed 0. */
export function hash(bytes: Bytes): u64 {
  return wyhash(0n, bytes);
}

/** `bun.hashWithSeed(seed, bytes)` — wyhash with explicit seed. */
export function hashWithSeed(seed: u64, bytes: Bytes): u64 {
  return wyhash(seed, bytes);
}

/**
 * Wyhash over the ASCII-lowercased view of `bytes`, streamed
 * through a 48-byte stack scratch so no heap allocation occurs regardless of
 * input length. ASCII-only (`b'A'..=b'Z' → b'a'..=b'z'`); non-ASCII bytes
 * pass through unchanged.
 *
 * Chunk size and "copy unconditionally" vs "borrow if already lowercase" are
 * output-irrelevant — streaming Wyhash is chunk-invariant and the bytes fed
 * to the hasher are identical either way.
 */
export function hashAsciiLowercase(seed: u64, bytes: Bytes): u64 {
  const buf = zeros(48);
  if (bytes.length <= 48) {
    // Fast path: one-shot hash on the lowered copy — skips the streaming
    // `Wyhash` state's 48-byte buf zero-fill + `final_` shallow-copy.
    const dst = buf.subarray(0, bytes.length);
    const count = Math.min(dst.length, bytes.length);
    for (let i = 0; i < count; i++) {
      const s = bytes[i];
      dst[i] = lower(s);
    }
    return wyhash(seed, dst);
  }
  const h = Wyhash.init(seed);
  let remain = bytes;
  while (remain.length !== 0) {
    const n = Math.min(remain.length, 48);
    const dst = buf.subarray(0, n);
    const count = Math.min(dst.length, n);
    for (let i = 0; i < count; i++) {
      const s = remain[i];
      dst[i] = lower(s);
    }
    h.update(dst);
    remain = remain.subarray(n);
  }
  return h.final();
}

/**
 * `Wyhash.hash``(seed, input)` as a `const fn`.
 *
 * This is a parallel one-shot version of `Wyhash.hash` for compile-time
 * evaluation (e.g. `generated_symbol_name!` in `js_parser`, which needs the
 * hash at compile time). The runtime
 * `Wyhash.hash` is intentionally NOT `const fn` — its perf-tuned hot loop
 * indexes by range (trait call) and the streaming API uses
 * `copy_from_slice`, neither of which is const-compatible. Keep the two in
 * lock-step; `tests::hash_const_matches_runtime` guards drift.
 */
export function hashConst(seed: u64, input: Bytes): u64 {
  // ── wyhash final4 variant — const-fn re-implementation. ──
  const s: u64 = seed ^ mix(seed ^ SECRET[0], SECRET[1]);
  const state: Lasting<u64[]> = [s, s, s];
  const len = input.length;
  let a: u64;
  let b: u64;
  if (len <= 16) {
    // small_key
    if (len >= 4) {
      const end = len - 4;
      const quarter = int(u64(len) >> 3n) * 4;
      a = wrapU64(read4(input, 0) << 32n) | read4(input, quarter);
      b = wrapU64(read4(input, end) << 32n) | read4(input, end - quarter);
    } else if (len > 0) {
      a = wrapU64(u64(input[0]) << 16n) | wrapU64(u64(input[int(u64(len) >> 1n)]) << 8n) | u64(input[len - 1]);
      b = 0n;
    } else {
      a = 0n;
      b = 0n;
    }
  } else {
    let i: usize = 0;
    if (len >= 48) {
      while (i + 48 < len) {
        // round
        state[0] = mix(read8(input, i) ^ SECRET[1], read8(input, i + 8) ^ state[0]);
        state[1] = mix(read8(input, i + 16) ^ SECRET[2], read8(input, i + 24) ^ state[1]);
        state[2] = mix(read8(input, i + 32) ^ SECRET[3], read8(input, i + 40) ^ state[2]);
        i += 48;
      }
      // final0
      state[0] ^= state[1] ^ state[2];
    }
    // final1
    let j: usize = i;
    while (j + 16 < len) {
      state[0] = mix(read8(input, j) ^ SECRET[1], read8(input, j + 8) ^ state[0]);
      j += 16;
    }
    a = read8(input, len - 16);
    b = read8(input, len - 8);
  }
  // final2 (mum_ inlined)
  const mul = new Wide(a ^ SECRET[1], 0n).mul(new Wide(b ^ state[0], 0n));
  return mix(mul.low ^ SECRET[0] ^ u64(len), mul.high ^ SECRET[1]);
}

const SECRET: [u64, u64, u64, u64] = WYHASH_SECRET;

function mix(a: u64, b: u64): u64 {
  "use inline";
  const mul = new Wide(a, 0n).mul(new Wide(b, 0n));
  return mul.low ^ mul.high;
}

function read4(d: Bytes, o: usize): u64 {
  "use inline";
  return u64((d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0);
}

function read8(d: Bytes, o: usize): u64 {
  "use inline";
  return (
    wrapU64(u64(d[o]) << 0n) |
    wrapU64(u64(d[o + 1]) << 8n) |
    wrapU64(u64(d[o + 2]) << 16n) |
    wrapU64(u64(d[o + 3]) << 24n) |
    wrapU64(u64(d[o + 4]) << 32n) |
    wrapU64(u64(d[o + 5]) << 40n) |
    wrapU64(u64(d[o + 6]) << 48n) |
    wrapU64(u64(d[o + 7]) << 56n)
  );
}

/** Integer-to-integer hashing (same width in, same width out). */
export function bunWyhashHashInt(input: u32): u32 {
  "use inline";
  return HashIntHashInt(input);
}

function HashIntHashInt(self: u32): u32 {
  "use inline";
  let x: u32 = self;
  x = Math.imul((x ^ (x >>> 17)) >>> 0, 0xed5ad4bb) >>> 0;
  x = Math.imul((x ^ (x >>> 11)) >>> 0, 0xac4c1b51) >>> 0;
  x = Math.imul((x ^ (x >>> 15)) >>> 0, 0x31848bab) >>> 0;
  return (x ^ (x >>> 14)) >>> 0;
}
