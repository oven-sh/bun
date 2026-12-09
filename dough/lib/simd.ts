// What is declared here is an instruction: a macro `P_v_name` in nucleus/simd.h. ../simd.ts says what each one means. Vectors may be secret.

import { $cycles, $elementsOf, $offBy, $typedApart, $typedSub } from "./primitives.ts";

export class Cpu<W, F> implements Value {}

declare function $has<C>(): boolean;
declare function $load<V, A>(a: Blind<A>, at: int, lanes: u8): V;
declare function $store<V, A>(a: Writes<Blind<A>>, at: int, lanes: u8, v: V): void;
declare function $loadBlock<W>(bytes: Blind<Uint8Array>, at: int): U8<W>;
declare function $loadSplat32<W, A>(a: Blind<A>, at: int, count: u8): U32<W>;
declare function $prefetch<W, A>(a: Blind<A>, offset: int): void;
declare function $loadPart<W>(bytes: Blind<Uint8Array>, at: int, count: u8): U8<W>;
declare function $storePart<W>(bytes: Writes<Blind<Uint8Array>>, at: int, count: u8, v: U8<W>): void;

function detect<W, F>(): Cpu<W, F> | null {
  "use inline";
  return $has<Cpu<W, F>>() ? new Cpu<W, F>() : null;
}

export function simd128(): Cpu<128> {
  return new Cpu<128, never>();
}
export function simd256(): Cpu<256> | null {
  return detect<256, "avx2">();
}
export function simd512(): Cpu<512, "avx512"> | null {
  return detect<512, "avx2" | "avx3" | "avx512">();
}
export function early512(): Cpu<512> | null {
  return detect<512, "avx2" | "avx3">();
}
export function $half<W>(d: Cpu<W, "avx2">): Cpu<256> {
  return new Cpu<256, "avx2">();
}
export function aes128(): Cpu<128, "aes"> | null {
  return detect<128, "aes">();
}
export function aes256(): Cpu<256, "aes"> | null {
  return detect<256, "avx2" | "aes">();
}
export function aes512(): Cpu<512, "avx512" | "aes"> | null {
  return detect<512, "avx2" | "avx3" | "avx512" | "aes">();
}
export function sha128(): Cpu<128, "sha"> | null {
  return detect<128, "sha">();
}
export function at128<W, F>(d: Cpu<W, F>): Cpu<128, F> {
  return new Cpu<128, F>();
}
export function at256<F>(d: Cpu<512, F>): Cpu<256, F> {
  return new Cpu<256, F>();
}

export function widest<R>(run: <W = 128>(d: Cpu<W>) => R): R {
  "use inline";
  const most = simd512();
  if (most !== null) return run(most);
  const more = simd256();
  return more !== null ? run(more) : run(simd128());
}

/** In cycles: three times what long runs have taken, less all the time that has passed */
let lead: Cache<Int<-1048576, 131072>> = 0;
let lookedAt: Cache<u64> = 0n;
const LONG = 8192;
/** What runs in the meantime loses about as much as so many win. */
const BEHIND = 1048576;
const AHEAD = 131072;

function passed(): Int<0, 1048576> {
  "use inline";
  const now = $cycles(), since = wrapU64(now - lookedAt);
  lookedAt = now;
  return since < 0x100000n ? int(since & 0xfffffn) : BEHIND;
}

function beginRun(): boolean {
  "use noinline";
  const was = lead, left = was - passed();
  lead = was > 0 && left <= 0 ? -BEHIND : Math.max(left, -BEHIND);
  return left > 0;
}

function endRun(): void {
  "use noinline";
  lead = Math.min(lead + 2 * passed(), AHEAD);
}

export function wideFor<R>(length: int, run: <W = 128>(d: Cpu<W>) => R): R {
  "use inline";
  const some = early512(), more = simd256(), isTimed = length >= LONG && some !== null && simd512() === null;
  const most = (isTimed ? beginRun() : simd512() !== null) ? some : null;
  const result = most !== null ? run(most) : more !== null ? run(more) : run(simd128());
  if (isTimed) endRun();
  return result;
}
export function widestFor<R>(length: int, run: <W = 128>(d: Cpu<W>) => R): R {
  "use inline";
  const most = simd512();
  return most !== null ? run(most) : wideFor(length, run);
}
/** With the instructions for AES if `withAes` finds them. */
export function widestAes<R>(run: <W = 128>(d: Cpu<W>) => R): R {
  "use inline";
  const most = aes512();
  if (most !== null) return run(most);
  const more = aes256();
  if (more !== null) return run(more);
  const roomier = detect<128, "avx2" | "avx3" | "aes">();
  if (roomier !== null) return run(roomier);
  const newer = detect<128, "avx2" | "aes">();
  if (newer !== null) return run(newer);
  const some = aes128();
  return some !== null ? run(some) : run(simd128());
}
export declare function withAes<W, F>(d: Cpu<W, F>): Cpu<W, "aes"> | null;
export declare function withAvx2<W, F>(d: Cpu<W, F>): Cpu<W, "avx2"> | null;
export declare function withAvx3<W, F>(d: Cpu<W, F>): Cpu<W, "avx3"> | null;
export declare function withAvx512<W, F>(d: Cpu<W, F>): Cpu<W, "avx512"> | null;

export function load<W, F, A>(d: Cpu<W, F>, a: A, at: int): Lanes<A, W> {
  "use inline";
  requires(at >= 0 && at + $lanes(d, a) <= a.length);
  return $load<Lanes<A, W>, A>(a, at, $lanes(d, a));
}

export function store<V extends Vector, A>(a: A, at: int, v: V): void {
  "use inline";
  requires(at >= 0 && at + $lanes(v, a) <= a.length);
  $store<V, A>(a, at, $lanes(v, a), v);
}

export function loadU16s<W, F>(d: Cpu<W, F>, a: Lasting<u16[]>, at: int): U16<W> {
  "use inline";
  requires(at >= 0 && at + (d.bytes >> 1) <= a.length);
  return $load<U16<W>, Lasting<u16[]>>(a, at, d.bytes >> 1);
}

export function storeU16s<W, F>(d: Cpu<W, F>, a: Lasting<u16[]>, at: int, v: U16<W>): void {
  "use inline";
  requires(at >= 0 && at + (d.bytes >> 1) <= a.length);
  $store<U16<W>, Lasting<u16[]>>(a, at, d.bytes >> 1, v);
}

export function loadI16s<W, F>(d: Cpu<W, F>, a: Lasting<i16[]>, at: int): U16<W> {
  "use inline";
  requires(at >= 0 && at + (d.bytes >> 1) <= a.length);
  return $load<U16<W>, Lasting<i16[]>>(a, at, d.bytes >> 1);
}

export function storeI16s<W, F>(d: Cpu<W, F>, a: Lasting<i16[]>, at: int, v: U16<W>): void {
  "use inline";
  requires(at >= 0 && at + (d.bytes >> 1) <= a.length);
  $store<U16<W>, Lasting<i16[]>>(a, at, d.bytes >> 1, v);
}

export function loadU32s<W, F>(d: Cpu<W, F>, a: Lasting<u32[]>, at: int): U32<W> {
  "use inline";
  requires(at >= 0 && at + (d.bytes >> 2) <= a.length);
  return $load<U32<W>, Lasting<u32[]>>(a, at, d.bytes >> 2);
}

export function storeU32s<W, F>(d: Cpu<W, F>, a: Lasting<u32[]>, at: int, v: U32<W>): void {
  "use inline";
  requires(at >= 0 && at + (d.bytes >> 2) <= a.length);
  $store<U32<W>, Lasting<u32[]>>(a, at, d.bytes >> 2, v);
}

export function loadI32s<W, F>(d: Cpu<W, F>, a: Lasting<i32[]>, at: int): U32<W> {
  "use inline";
  requires(at >= 0 && at + (d.bytes >> 2) <= a.length);
  return $load<U32<W>, Lasting<i32[]>>(a, at, d.bytes >> 2);
}

export function storeI32s<W, F>(d: Cpu<W, F>, a: Lasting<i32[]>, at: int, v: U32<W>): void {
  "use inline";
  requires(at >= 0 && at + (d.bytes >> 2) <= a.length);
  $store<U32<W>, Lasting<i32[]>>(a, at, d.bytes >> 2, v);
}

export function loadU64s<W, F>(d: Cpu<W, F>, a: Lasting<u64[]>, at: int): U64<W> {
  "use inline";
  requires(at >= 0 && at + (d.bytes >> 3) <= a.length);
  return $load<U64<W>, Lasting<u64[]>>(a, at, d.bytes >> 3);
}

export function storeU64s<W, F>(d: Cpu<W, F>, a: Lasting<u64[]>, at: int, v: U64<W>): void {
  "use inline";
  requires(at >= 0 && at + (d.bytes >> 3) <= a.length);
  $store<U64<W>, Lasting<u64[]>>(a, at, d.bytes >> 3, v);
}

export function loadI64s<W, F>(d: Cpu<W, F>, a: Lasting<i64[]>, at: int): U64<W> {
  "use inline";
  requires(at >= 0 && at + (d.bytes >> 3) <= a.length);
  return $load<U64<W>, Lasting<i64[]>>(a, at, d.bytes >> 3);
}

export function storeI64s<W, F>(d: Cpu<W, F>, a: Lasting<i64[]>, at: int, v: U64<W>): void {
  "use inline";
  requires(at >= 0 && at + (d.bytes >> 3) <= a.length);
  $store<U64<W>, Lasting<i64[]>>(a, at, d.bytes >> 3, v);
}

export function loadF32s<W, F>(d: Cpu<W, F>, a: Lasting<f32[]>, at: int): U32<W> {
  "use inline";
  requires(at >= 0 && at + (d.bytes >> 2) <= a.length);
  return $load<U32<W>, Lasting<f32[]>>(a, at, d.bytes >> 2);
}

export function loadBlock<W, F>(d: Cpu<W, F>, bytes: Uint8Array, at: int): U8<W> {
  "use inline";
  requires(at >= 0 && at + 16 <= bytes.length);
  return $loadBlock<W>(bytes, at);
}

export function loadSplat32<W, F>(d: Cpu<W, F>, bytes: Uint8Array, at: int): U32<W> {
  "use inline";
  requires(at >= 0 && at + 4 <= bytes.length);
  return $loadSplat32<W, Uint8Array>(bytes, at, 4);
}

export function splatOfU32s<W, F>(d: Cpu<W, F>, a: Lasting<u32[]>, at: int): U32<W> {
  "use inline";
  requires(at >= 0 && at + 1 <= a.length);
  return $loadSplat32<W, Lasting<u32[]>>(a, at, 1);
}

export function splatOfI32s<W, F>(d: Cpu<W, F>, a: Lasting<i32[]>, at: int): U32<W> {
  "use inline";
  requires(at >= 0 && at + 1 <= a.length);
  return $loadSplat32<W, Lasting<i32[]>>(a, at, 1);
}

/** A hint, which reads nothing, so that `at` may be anywhere */
export function prefetch<W, F>(d: Cpu<W, F>, bytes: Uint8Array, at: int): void {
  "use inline";
  $prefetch<W, Uint8Array>(bytes, at);
}

export function prefetchU32s<W, F>(d: Cpu<W, F>, a: Uint32Array, at: u32): void {
  "use inline";
  $prefetch<W, Uint32Array>(a, at * 4);
}

export function prefetchU64s<W, F>(d: Cpu<W, F>, a: Lasting<u64[]>, at: u32): void {
  "use inline";
  $prefetch<W, Lasting<u64[]>>(a, at * 8);
}

export function toAligned<W, F>(d: Cpu<W, F>, bytes: Uint8Array): Int<0, 63> {
  "use inline";
  return -$offBy(bytes) & (d.bytes - 1);
}

export function loadPart<W, F>(d: Cpu<W, F>, bytes: Uint8Array, at: int, count: int): U8<W> {
  "use inline";
  requires(at >= 0 && count >= 0 && count <= d.bytes && at + count <= bytes.length);
  return $loadPart<W>(bytes, at, count);
}

export function storePart<W>(bytes: Uint8Array, at: int, v: U8<W>, count: int): void {
  "use inline";
  requires(at >= 0 && count >= 0 && count <= $lanes(v, bytes) && at + count <= bytes.length);
  $storePart<W>(bytes, at, count, v);
}

declare function $lanes<X, A>(x: X, a: A): u8;
declare function $splatFloat(x: number): $f64x2;
declare function $div(a: $f64x2, b: $f64x2): $f64x2;

export declare function splat8<W>(d: Cpu<W>, x: Blind<u8>): U8<W>;
export declare function splat16<W>(d: Cpu<W>, x: Blind<u16>): U16<W>;
export declare function splat32<W>(d: Cpu<W>, x: Blind<u32>): U32<W>;
export declare function splat64<W>(d: Cpu<W>, x: Blind<u64>): U64<W>;
export declare function u8x16(a: Blind<u8>, b: Blind<u8>, c: Blind<u8>, d: Blind<u8>, e: Blind<u8>, f: Blind<u8>, g: Blind<u8>, h: Blind<u8>, i: Blind<u8>, j: Blind<u8>, k: Blind<u8>, l: Blind<u8>, m: Blind<u8>, n: Blind<u8>, o: Blind<u8>, p: Blind<u8>): u8x16;
export declare function inEachBlock<W>(d: Cpu<W>, a: u8, b: u8, c: u8, e: u8, f: u8, g: u8, h: u8, i: u8, j: u8, k: u8, l: u8, m: u8, n: u8, o: u8, p: u8, q: u8): U8<W>;
export declare function u16x8(a: Blind<u16>, b: Blind<u16>, c: Blind<u16>, d: Blind<u16>, e: Blind<u16>, f: Blind<u16>, g: Blind<u16>, h: Blind<u16>): u16x8;
export declare function u32x4(a: Blind<u32>, b: Blind<u32>, c: Blind<u32>, d: Blind<u32>): u32x4;
export declare function u64x2(a: Blind<u64>, b: Blind<u64>): u64x2;
export declare function as8<V extends Vector>(a: V): As<V, 8>;
export declare function as16<V extends Vector>(a: V): As<V, 16>;
export declare function as32<V extends Vector>(a: V): As<V, 32>;
export declare function as64<V extends Vector>(a: V): As<V, 64>;
export declare function lane<V extends Vector>(a: V, i: u8): Lane<V>;
export declare function withLane<V extends Vector>(a: V, i: u8, x: Blind<Lane<V>>): V;
export declare function repeat<W, V extends Vector>(d: Cpu<W>, a: Resized<V, 128>): Resized<V, W>;
export declare function block<V extends Vector>(a: V, i: Const<Int<0, 3>>): Resized<V, 128>;
export declare function low<V extends Vector>(a: V): Half<V>;
export declare function high<V extends Vector>(a: V): Half<V>;
export declare function join<W, V extends Vector>(d: Cpu<W>, a: Half<Resized<V, W>>, b: Half<Resized<V, W>>): Resized<V, W>;

export declare function add<V extends Vector>(a: V, b: V): V;
export declare function sub<V extends Vector>(a: V, b: V): V;
export declare function mul<V extends Vector>(a: V, b: V): V;
export declare function and<V extends Vector>(a: V, b: V): V;
export declare function or<V extends Vector>(a: V, b: V): V;
export declare function xor<V extends Vector>(a: V, b: V): V;
export declare function andNot<V extends Vector>(a: V, b: V): V;
export declare function xor3<V extends Vector>(a: V, b: V, c: V): V;
export declare function choose<V extends Vector>(mask: V, a: V, b: V): V;
export declare function shl<V extends Vector>(a: V, n: u8): V;
export declare function shr<V extends Vector>(a: V, n: u8): V;
export declare function shrSigned<V extends Vector>(a: V, n: u8): V;
export declare function rotl32s<W>(a: U32<W>, n: Const<Int<0, 31>>): U32<W>;
export declare function rotl64s<W>(a: U64<W>, n: Const<Int<0, 63>>): U64<W>;
export declare function eq<V extends Vector>(a: V, b: V): V;
export declare function gt<V extends Vector>(a: V, b: V): V;
export declare function gtSigned<V extends Vector>(a: V, b: V): V;
export declare function min8<W>(a: U8<W>, b: U8<W>): U8<W>;
export declare function max8<W>(a: U8<W>, b: U8<W>): U8<W>;
export declare function min16<W>(a: U16<W>, b: U16<W>): U16<W>;
export declare function max16<W>(a: U16<W>, b: U16<W>): U16<W>;
export declare function min32<W>(a: U32<W>, b: U32<W>): U32<W>;
export declare function max32<W>(a: U32<W>, b: U32<W>): U32<W>;
export declare function minSigned8<W>(a: U8<W>, b: U8<W>): U8<W>;
export declare function minSigned16<W>(a: U16<W>, b: U16<W>): U16<W>;
export declare function maxSigned16<W>(a: U16<W>, b: U16<W>): U16<W>;
export declare function minSigned32<W>(a: U32<W>, b: U32<W>): U32<W>;
export declare function maxSigned32<W>(a: U32<W>, b: U32<W>): U32<W>;
export declare function addSaturatedSigned<W>(a: U8<W>, b: U8<W>): U8<W>;
export declare function subSaturatedSigned<W>(a: U8<W>, b: U8<W>): U8<W>;
export declare function addSaturatedSigned16<W>(a: U16<W>, b: U16<W>): U16<W>;
export declare function subSaturatedSigned16<W>(a: U16<W>, b: U16<W>): U16<W>;
export declare function addSaturated16<W>(a: U16<W>, b: U16<W>): U16<W>;
export declare function subSaturated16<W>(a: U16<W>, b: U16<W>): U16<W>;
export declare function floatBits<W>(a: U32<W>): U32<W>;
export declare function addFloats<W>(a: U32<W>, b: U32<W>): U32<W>;
export declare function mulFloats<W>(a: U32<W>, b: U32<W>): U32<W>;
export declare function subFloats(a: u32x4, b: u32x4): u32x4;
export declare function divFloats(a: u32x4, b: u32x4): u32x4;
export declare function lesserFloats(a: u32x4, b: u32x4): u32x4;
export declare function greaterFloats(a: u32x4, b: u32x4): u32x4;
export declare function eqFloats(a: u32x4, b: u32x4): u32x4;
export declare function ltFloats(a: u32x4, b: u32x4): u32x4;
export declare function leFloats(a: u32x4, b: u32x4): u32x4;
export declare function addDoubles(a: u64x2, b: u64x2): u64x2;
export declare function mulDoubles(a: u64x2, b: u64x2): u64x2;
export declare function subDoubles(a: u64x2, b: u64x2): u64x2;
export declare function divDoubles(a: u64x2, b: u64x2): u64x2;
export declare function lesserDoubles(a: u64x2, b: u64x2): u64x2;
export declare function greaterDoubles(a: u64x2, b: u64x2): u64x2;
export declare function eqDoubles(a: u64x2, b: u64x2): u64x2;
export declare function ltDoubles(a: u64x2, b: u64x2): u64x2;
export declare function leDoubles(a: u64x2, b: u64x2): u64x2;
export declare function sqrtFloats(a: u32x4): u32x4;
export declare function sqrtDoubles(a: u64x2): u64x2;
export declare function roundFloats(a: u32x4, how: Const<Int<0, 3>>): u32x4;
export declare function roundDoubles(a: u64x2, how: Const<Int<0, 3>>): u64x2;
export declare function intsOfFloats<W>(a: U32<W>): U32<W>;
export declare function intsOfDoubles(a: u64x2): u32x4;
export declare function doublesOfInts(a: u32x4): u64x2;
export declare function doublesOfFloats(a: u32x4): u64x2;
export declare function floatsOfDoubles(a: u64x2): u32x4;
export declare function mix32(a: u32x4, b: u32x4, i: Const<Int<0, 3>>, j: Const<Int<0, 3>>, k: Const<Int<0, 3>>, l: Const<Int<0, 3>>): u32x4;
export declare function average8<W>(a: U8<W>, b: U8<W>): U8<W>;
export declare function average16<W>(a: U16<W>, b: U16<W>): U16<W>;
export declare function maxSigned8<W>(a: U8<W>, b: U8<W>): U8<W>;
export declare function mulWideSigned32<W>(a: U64<W>, b: U64<W>): U64<W>;
export declare function topBits32<W>(a: U32<W>): u64;
export declare function addSaturated<W>(a: U8<W>, b: U8<W>): U8<W>;
export declare function subSaturated<W>(a: U8<W>, b: U8<W>): U8<W>;
export declare function mulHigh16<W>(a: U16<W>, b: U16<W>): U16<W>;
export declare function mulHighSigned16<W>(a: U16<W>, b: U16<W>): U16<W>;
export declare function magnitude16<W>(a: U16<W>): U16<W>;
export declare function mulRounded16<W>(a: U16<W>, b: U16<W>): U16<W>;
export declare function mulWide32<W>(a: U64<W>, b: U64<W>): U64<W>;
export declare function mulAdd8<W>(a: U8<W>, b: U8<W>): U16<W>;
export declare function mulAdd16<W>(a: U16<W>, b: U16<W>): U32<W>;
export declare function sum8<W>(a: U8<W>): U64<W>;
export declare function distance8<W>(a: U8<W>, b: U8<W>): U64<W>;
export declare function topBits<W>(a: U8<W>): u64;
export declare function equalBits<W>(a: U8<W>, b: U8<W>): u64;
export declare function least16(a: u16x8): u16;
export declare function isZero<V extends Vector>(a: V): boolean;

export declare function shuffle<W>(table: U8<W>, index: U8<W>): U8<W>;
export declare function slide<W>(a: U8<W>, b: U8<W>, n: Const<Int<0, 16>>): U8<W>;
export declare function pick32<W>(a: U32<W>, i: Const<Int<0, 3>>, j: Const<Int<0, 3>>, k: Const<Int<0, 3>>, l: Const<Int<0, 3>>): U32<W>;
export declare function zipLow<V extends Vector>(a: V, b: V): V;
export declare function zipHigh<V extends Vector>(a: V, b: V): V;
export declare function pack16<W>(a: U16<W>, b: U16<W>): U8<W>;
export declare function pack32<W>(a: U32<W>, b: U32<W>): U16<W>;
export declare function packSigned16<W>(a: U16<W>, b: U16<W>): U8<W>;
export declare function packSigned32<W>(a: U32<W>, b: U32<W>): U16<W>;
export declare function evens32<W>(a: U32<W>, b: U32<W>): U32<W>;
export declare function odds32<W>(a: U32<W>, b: U32<W>): U32<W>;
export declare function widenLow8<W>(a: U8<W>): U16<W>;
export declare function widenHigh8<W>(a: U8<W>): U16<W>;
export declare function widenLow16<W>(a: U16<W>): U32<W>;
export declare function widenHigh16<W>(a: U16<W>): U32<W>;
export declare function widenLowSigned16<W>(a: U16<W>): U32<W>;
export declare function widenHighSigned16<W>(a: U16<W>): U32<W>;
export declare function widenTwice<W>(d: Cpu<W>, a: u8x16): U32<W>;
export declare function unzip64<V extends Vector>(a: V): V;
export declare function evenBlocks<V extends Vector>(a: V, b: V): V;
export declare function oddBlocks<V extends Vector>(a: V, b: V): V;
export declare function blocksBefore<V extends Vector>(a: V, b: V): V;
export declare function shlEach32<W>(d: Cpu<W, "avx2">, a: U32<W>, n: U32<W>): U32<W>;
export declare function shrEach32<W>(d: Cpu<W, "avx2">, a: U32<W>, n: U32<W>): U32<W>;
export declare function shlEach64<W>(d: Cpu<W, "avx2">, a: U64<W>, n: U64<W>): U64<W>;
export declare function shrEach64<W>(d: Cpu<W, "avx2">, a: U64<W>, n: U64<W>): U64<W>;
export declare function fused<W>(d: Cpu<W, "avx2">, a: number, b: number, c: number): number;
export declare function fusedFloats<W>(d: Cpu<W, "avx2">, a: U32<W>, b: U32<W>, c: U32<W>): U32<W>;
export declare function blend32<W>(d: Cpu<W, "avx2">, a: U32<W>, b: U32<W>, bits: Const<u8>): U32<W>;
export declare function permute32<W>(d: Cpu<W, "avx2">, a: U32<W>, index: U32<W>): U32<W>;

export declare function compress32<W>(d: Cpu<W, "avx3">, a: U32<W>, bits: u64): U32<W>;
export declare function compress<V extends Vector, W>(d: Cpu<W, "avx512">, a: V, bits: u64): V;
export declare function expand<V extends Vector, W>(d: Cpu<W, "avx512">, a: V, bits: u64): V;
export declare function lessBits<V extends Vector, W>(d: Cpu<W, "avx3">, a: V, b: V): u64;
export declare function sameBits<V extends Vector, W>(d: Cpu<W, "avx3">, a: V, b: V): u64;
export declare function chooseBits<V extends Vector, W>(d: Cpu<W, "avx3">, bits: Blind<u64>, a: V, b: V): V;
export declare function permute32x2<W>(d: Cpu<W, "avx3">, a: U32<W>, b: U32<W>, index: U32<W>): U32<W>;
export declare function permute8<W>(d: Cpu<W, "avx512">, table: U8<W>, index: U8<W>): U8<W>;
export declare function permute8x2<W>(d: Cpu<W, "avx512">, a: U8<W>, b: U8<W>, index: U8<W>): U8<W>;
export declare function multiShift<W>(d: Cpu<W, "avx512">, a: U64<W>, offsets: U8<W>): U8<W>;
export declare function mulAdd52Low<W>(d: Cpu<W, "avx512">, sum: U64<W>, a: U64<W>, b: U64<W>): U64<W>;
export declare function mulAdd52High<W>(d: Cpu<W, "avx512">, sum: U64<W>, a: U64<W>, b: U64<W>): U64<W>;
export declare function dot8<W>(d: Cpu<W, "avx512">, sum: U32<W>, a: U8<W>, b: U8<W>): U32<W>;
export declare function dot16<W>(d: Cpu<W, "avx512">, sum: U32<W>, a: U16<W>, b: U16<W>): U32<W>;
export declare function slide64<W>(d: Cpu<W, "avx3">, a: U64<W>, b: U64<W>, n: Const<Int<0, 7>>): U64<W>;

export declare function aesRound<W>(d: Cpu<W, "aes">, state: U8<W>, key: U8<W>): U8<W>;
export declare function aesLast<W>(d: Cpu<W, "aes">, state: U8<W>, key: U8<W>): U8<W>;
export declare function aesInverseRound<W>(d: Cpu<W, "aes">, state: U8<W>, key: U8<W>): U8<W>;
export declare function aesInverseLast<W>(d: Cpu<W, "aes">, state: U8<W>, key: U8<W>): U8<W>;
export declare function clmul<W>(d: Cpu<W, "aes">, a: U64<W>, i: Const<Int<0, 1>>, b: U64<W>, j: Const<Int<0, 1>>): U64<W>;
export declare function sha1Rounds(d: Cpu<128, "sha">, abcd: u32x4, words: u32x4, f: Const<Int<0, 3>>): u32x4;
export declare function sha1Next(d: Cpu<128, "sha">, abcd: u32x4, words: u32x4): u32x4;
export declare function sha1Message1(d: Cpu<128, "sha">, a: u32x4, b: u32x4): u32x4;
export declare function sha1Message2(d: Cpu<128, "sha">, a: u32x4, b: u32x4): u32x4;
export declare function sha256Rounds(d: Cpu<128, "sha">, cdgh: u32x4, abef: u32x4, words: u32x4): u32x4;
export declare function sha256Message1(d: Cpu<128, "sha">, a: u32x4, b: u32x4): u32x4;
export declare function sha256Message2(d: Cpu<128, "sha">, a: u32x4, b: u32x4): u32x4;

export declare function crc32c8(crc: Blind<u32>, x: Blind<u8>): u32;
export declare function crc32c64(crc: Blind<u32>, x: Blind<u64>): u32;
export declare function popcount64(x: Blind<u64>): Int<0, 64>;
export declare function rotl32(x: Blind<u32>, n: u8): u32;
export declare function rotl64(x: Blind<u64>, n: u8): u64;
export declare function either(isFirst: boolean, a: Blind<u32>, b: Blind<u32>): u32;
export declare function either64(isFirst: boolean, a: Blind<u64>, b: Blind<u64>): u64;
export declare function swap32(x: Blind<u32>): u32;
export declare function swap64(x: Blind<u64>): u64;
export declare function wide(x: Blind<u64>): u128;
export declare function join128(low: Blind<u64>, high: Blind<u64>): u128;
export declare function low64(x: u128): u64;
export declare function shr128(x: u128, n: Const<Int<1, 64>>): u64;
export declare function mulWide(a: Blind<u64>, b: Blind<u64>): u128;
export declare function mulWideSigned(a: Blind<u64>, b: Blind<u64>): u128;
export declare function add128(a: u128, b: u128): u128;
export declare function addCarry(a: Blind<u64>, b: Blind<u64>, carry: Blind<u64>): [u64, u64];
export declare function subBorrow(a: Blind<u64>, b: Blind<u64>, borrow: Blind<u64>): [u64, u64];

declare function $add2(carry: Blind<u64>, a: Blind<u64>, b: Blind<u64>, x: Blind<u64>, y: Blind<u64>): [u64, u64, u64];
declare function $add3(carry: Blind<u64>, a: Blind<u64>, b: Blind<u64>, c: Blind<u64>, x: Blind<u64>, y: Blind<u64>, z: Blind<u64>): [u64, u64, u64, u64];
declare function $add4(carry: Blind<u64>, a: Blind<u64>, b: Blind<u64>, c: Blind<u64>, d: Blind<u64>, x: Blind<u64>, y: Blind<u64>, z: Blind<u64>, w: Blind<u64>): [u64, u64, u64, u64, u64];
declare function $sub2(carry: Blind<u64>, a: Blind<u64>, b: Blind<u64>, x: Blind<u64>, y: Blind<u64>): [u64, u64, u64];
declare function $sub3(carry: Blind<u64>, a: Blind<u64>, b: Blind<u64>, c: Blind<u64>, x: Blind<u64>, y: Blind<u64>, z: Blind<u64>): [u64, u64, u64, u64];
declare function $sub4(carry: Blind<u64>, a: Blind<u64>, b: Blind<u64>, c: Blind<u64>, d: Blind<u64>, x: Blind<u64>, y: Blind<u64>, z: Blind<u64>, w: Blind<u64>): [u64, u64, u64, u64, u64];
declare function $sum2(carry: Blind<u64>, a: Blind<u64>, b: Blind<u64>, v: Blind<u64>, w: Blind<u64>): [u64, u64];
declare function $sum3(carry: Blind<u64>, a: Blind<u64>, b: Blind<u64>, c: Blind<u64>, v: Blind<u64>, w: Blind<u64>, x: Blind<u64>): [u64, u64, u64];
declare function $sum4(carry: Blind<u64>, a: Blind<u64>, b: Blind<u64>, c: Blind<u64>, d: Blind<u64>, v: Blind<u64>, w: Blind<u64>, x: Blind<u64>, y: Blind<u64>): [u64, u64, u64, u64];
declare function $sum5(carry: Blind<u64>, a: Blind<u64>, b: Blind<u64>, c: Blind<u64>, d: Blind<u64>, e: Blind<u64>, v: Blind<u64>, w: Blind<u64>, x: Blind<u64>, y: Blind<u64>, z: Blind<u64>): [u64, u64, u64, u64, u64];
declare function $less2(carry: Blind<u64>, a: Blind<u64>, b: Blind<u64>, v: Blind<u64>, w: Blind<u64>): [u64, u64];
declare function $less3(carry: Blind<u64>, a: Blind<u64>, b: Blind<u64>, c: Blind<u64>, v: Blind<u64>, w: Blind<u64>, x: Blind<u64>): [u64, u64, u64];
declare function $less4(carry: Blind<u64>, a: Blind<u64>, b: Blind<u64>, c: Blind<u64>, d: Blind<u64>, v: Blind<u64>, w: Blind<u64>, x: Blind<u64>, y: Blind<u64>): [u64, u64, u64, u64];
declare function $less5(carry: Blind<u64>, a: Blind<u64>, b: Blind<u64>, c: Blind<u64>, d: Blind<u64>, e: Blind<u64>, v: Blind<u64>, w: Blind<u64>, x: Blind<u64>, y: Blind<u64>, z: Blind<u64>): [u64, u64, u64, u64, u64];
declare function $twice4(a: Blind<u64>, b: Blind<u64>, c: Blind<u64>, d: Blind<u64>): [u64, u64, u64, u64, u64];
declare function $twice6(a: Blind<u64>, b: Blind<u64>, c: Blind<u64>, d: Blind<u64>, e: Blind<u64>, f: Blind<u64>): [u64, u64, u64, u64, u64, u64, u64];
declare function $times2(x: Blind<u64>, a: Blind<u64>, b: Blind<u64>): [u64, u64, u64];
declare function $times3(x: Blind<u64>, a: Blind<u64>, b: Blind<u64>, c: Blind<u64>): [u64, u64, u64, u64];
declare function $times4(x: Blind<u64>, a: Blind<u64>, b: Blind<u64>, c: Blind<u64>, d: Blind<u64>): [u64, u64, u64, u64, u64];

/** Without the carry */
export function wrapAddWords<T extends u64[]>(a: T, b: T): T {
  "use inline";
  let p: u64 = 0n, q: u64 = 0n, r: u64 = 0n, s: u64 = 0n, t: u64 = 0n, carry: u64 = 0n;
  return a.map((x, i) => {
    if ((i & 3) !== 0) return (i & 3) === 1 ? q : (i & 3) === 2 ? r : s;
    if (i + 1 === a.length) return i === 0 ? wrapU64(x + b[0]) : t;
    if (i + 5 < a.length) [p, q, r, s, carry] = $add4(i === 0 ? 0n : carry, x, a[i + 1], a[i + 2], a[i + 3], b[i], b[i + 1], b[i + 2], b[i + 3]);
    else if (i + 5 === a.length) [p, q, r, s, t] = $sum5(i === 0 ? 0n : carry, x, a[i + 1], a[i + 2], a[i + 3], a[i + 4], b[i], b[i + 1], b[i + 2], b[i + 3], b[i + 4]);
    else if (i + 4 === a.length) [p, q, r, s] = $sum4(i === 0 ? 0n : carry, x, a[i + 1], a[i + 2], a[i + 3], b[i], b[i + 1], b[i + 2], b[i + 3]);
    else if (i + 3 === a.length) [p, q, r] = $sum3(i === 0 ? 0n : carry, x, a[i + 1], a[i + 2], b[i], b[i + 1], b[i + 2]);
    else [p, q] = $sum2(i === 0 ? 0n : carry, x, a[i + 1], b[i], b[i + 1]);
    return p;
  }) as T;
}

/** Without the borrow */
export function wrapSubWords<T extends u64[]>(a: T, b: T): T {
  "use inline";
  let p: u64 = 0n, q: u64 = 0n, r: u64 = 0n, s: u64 = 0n, t: u64 = 0n, carry: u64 = 0n;
  return a.map((x, i) => {
    if ((i & 3) !== 0) return (i & 3) === 1 ? q : (i & 3) === 2 ? r : s;
    if (i + 1 === a.length) return i === 0 ? wrapU64(x - b[0]) : t;
    if (i + 5 < a.length) [p, q, r, s, carry] = $sub4(i === 0 ? 0n : carry, x, a[i + 1], a[i + 2], a[i + 3], b[i], b[i + 1], b[i + 2], b[i + 3]);
    else if (i + 5 === a.length) [p, q, r, s, t] = $less5(i === 0 ? 0n : carry, x, a[i + 1], a[i + 2], a[i + 3], a[i + 4], b[i], b[i + 1], b[i + 2], b[i + 3], b[i + 4]);
    else if (i + 4 === a.length) [p, q, r, s] = $less4(i === 0 ? 0n : carry, x, a[i + 1], a[i + 2], a[i + 3], b[i], b[i + 1], b[i + 2], b[i + 3]);
    else if (i + 3 === a.length) [p, q, r] = $less3(i === 0 ? 0n : carry, x, a[i + 1], a[i + 2], b[i], b[i + 1], b[i + 2]);
    else [p, q] = $less2(i === 0 ? 0n : carry, x, a[i + 1], b[i], b[i + 1]);
    return p;
  }) as T;
}

export function doubleWords<T extends u64[]>(a: T): [T, u64] {
  "use inline";
  if (a.length === 4) {
    const all = $twice4(a[0], a[1], a[2], a[3]);
    return [a.map((_, i) => all[i]) as T, all[4]];
  }
  if (a.length !== 6) return addWords(a, a);
  const all = $twice6(a[0], a[1], a[2], a[3], a[4], a[5]);
  return [a.map((_, i) => all[i]) as T, all[6]];
}

/** Of two to four words, and the word above them */
export function mulWords<T extends u64[]>(a: T, x: u64): [T, u64] {
  "use inline";
  let p: u64 = 0n, q: u64 = 0n, r: u64 = 0n, s: u64 = 0n, top: u64 = 0n;
  if (a.length === 4) [p, q, r, s, top] = $times4(x, a[0], a[1], a[2], a[3]);
  else if (a.length === 3) [p, q, r, top] = $times3(x, a[0], a[1], a[2]);
  else [p, q, top] = $times2(x, a[0], a[1]);
  return [a.map((_, i) => (i === 0 ? p : i === 1 ? q : i === 2 ? r : s)) as T, top];
}

export function addWords<T extends u64[]>(a: T, b: T): [T, u64] {
  "use inline";
  let p: u64 = 0n, q: u64 = 0n, r: u64 = 0n, s: u64 = 0n, carry: u64 = 0n;
  const all = a.map((x, i) => {
    if ((i & 3) !== 0) return (i & 3) === 1 ? q : (i & 3) === 2 ? r : s;
    if (i + 4 <= a.length) [p, q, r, s, carry] = $add4(i === 0 ? 0n : carry, x, a[i + 1], a[i + 2], a[i + 3], b[i], b[i + 1], b[i + 2], b[i + 3]);
    else if (i + 3 === a.length) [p, q, r, carry] = $add3(i === 0 ? 0n : carry, x, a[i + 1], a[i + 2], b[i], b[i + 1], b[i + 2]);
    else if (i + 2 === a.length) [p, q, carry] = $add2(i === 0 ? 0n : carry, x, a[i + 1], b[i], b[i + 1]);
    else [p, carry] = addCarry(x, b[i], carry);
    return p;
  }) as T;
  return [all, carry];
}

export function subWords<T extends u64[]>(a: T, b: T): [T, u64] {
  "use inline";
  let p: u64 = 0n, q: u64 = 0n, r: u64 = 0n, s: u64 = 0n, carry: u64 = 0n;
  const all = a.map((x, i) => {
    if ((i & 3) !== 0) return (i & 3) === 1 ? q : (i & 3) === 2 ? r : s;
    if (i + 4 <= a.length) [p, q, r, s, carry] = $sub4(i === 0 ? 0n : carry, x, a[i + 1], a[i + 2], a[i + 3], b[i], b[i + 1], b[i + 2], b[i + 3]);
    else if (i + 3 === a.length) [p, q, r, carry] = $sub3(i === 0 ? 0n : carry, x, a[i + 1], a[i + 2], b[i], b[i + 1], b[i + 2]);
    else if (i + 2 === a.length) [p, q, carry] = $sub2(i === 0 ? 0n : carry, x, a[i + 1], b[i], b[i + 1]);
    else [p, carry] = subBorrow(x, b[i], carry);
    return p;
  }) as T;
  return [all, carry];
}

function elements<T, A, V extends Vector>(a: A, v: V): void {
  const part = $typedSub<T, A>(a, 0, 0);
  if ($typedApart<T, A>(part, part)) $store<V, A>(part, 0, 0, sub(add($load<V, A>(part, 0, 0), v), v));
}

function bits<V extends Vector>(v: V): V {
  return xor(or(and(v, v), v), v);
}

/** This is never called. compiler/vectors.ts copies its instructions. There is no way from integers to floats. */
export function $formsOfLanes(d: Cpu<128>, a: Uint8Array, b: Uint16Array, c: Int16Array, e: Uint32Array, f: Int32Array, g: Float64Array, h: u32[], i: i32[], j: number[]): u64 {
  const words = shrSigned(shr(shl(mul(splat32(d, 0), u32x4(0, 0, 0, 0)), 0), 0), 0), floats = $splatFloat(0);
  elements<u8, Uint8Array, u8x16>(a, bits(splat8(d, 0)));
  elements<u16, Uint16Array, u16x8>(b, bits(splat16(d, 0)));
  elements<i16, Int16Array, u16x8>(c, splat16(d, 0));
  elements<u32, Uint32Array, u32x4>(e, bits(zipLow(words, words)));
  elements<i32, Int32Array, u32x4>(f, zipHigh(words, words));
  elements<number, Float64Array, $f64x2>(g, $div(mul(floats, floats), floats));
  elements<u32, $Elements<u32>, u32x4>($elementsOf(h), words);
  elements<i32, $Elements<i32>, u32x4>($elementsOf(i), words);
  elements<number, $Elements<number>, $f64x2>($elementsOf(j), floats);
  return lane(add(as64(words), splat64(d, 0n)), 0) | u64(lane(words, 0));
}
