// What vectors mean as JavaScript: typed arrays that nothing writes to once they are made. A block is 128 bits.
import { existsSync, readFileSync } from "node:fs";

type Feature = "avx2" | "avx3" | "avx512" | "aes" | "sha";
type Any = any;
type Integers = Uint8Array | Int8Array | Uint16Array | Int16Array | Uint32Array | Int32Array | BigUint64Array | BigInt64Array;
type Of<L, W extends Width> = L extends 8 ? U8<W> : L extends 16 ? U16<W> : L extends 32 ? U32<W> : U64<W>;
type Lanes<A, W extends Width> = A extends Uint8Array | Int8Array ? U8<W> : A extends Uint16Array | Int16Array ? U16<W> : A extends Uint32Array | Int32Array ? U32<W> : U64<W>;
type Lane<V extends Vector> = V["lane"] extends 64 ? u64 : number;
type Half<V extends Vector> = Of<V["lane"], V["bits"] extends 512 ? 256 : 128>;

/** The processor has vectors of `W` bits, and what `F` names. */
export interface Cpu<W extends Width, F extends Feature = never> {
  readonly bytes: int;
  readonly width?: W;
  readonly has: { [K in F | (F extends "avx512" ? "avx3" : never)]: true };
}
/** As `CPU_n` in nucleus/simd.h, in the words of Linux */
const PARTS: { [name: string]: string } = {
  avx2: "avx2 fma bmi1 bmi2 abm movbe",
  avx3: "avx512f avx512bw avx512dq avx512vl avx512cd",
  avx512: "avx512vbmi avx512_vbmi2 avx512ifma avx512_bitalg avx512_vpopcntdq avx512_vnni",
  aes: "aes pclmulqdq",
  wide: "vaes vpclmulqdq",
  sha: "sha_ni",
};
if (process.arch === "arm64") Object.assign(PARTS, { avx2: "asimd", aes: "aes pmull", sha: "sha1 sha2" });
let flags: string[] | undefined;
const isMissing = (name: string): boolean => {
  flags ??= existsSync("/proc/cpuinfo") ? readFileSync("/proc/cpuinfo", "utf8").split(/\s+/) : Object.values(PARTS).join(" ").split(" ");
  return process.env.DOUGH_CPU_WITHOUT?.includes(name === "avx3" ? "avx512" : name === "avx512" ? "vbmi" : name) || PARTS[name].split(" ").some(part => !flags!.includes(part));
};
const cpu = (bytes: int, names: string): Any =>
  names.split(" ").some(isMissing) ? null : { bytes, has: Object.fromEntries(names.split(" ").map(n => [n, true])) };
export const simd128 = (): Cpu<128> => ({ bytes: 16, has: {} });
export const simd256 = (): Cpu<256, "avx2"> | null => cpu(32, "avx2");
export const simd512 = (): Cpu<512, "avx2" | "avx512"> | null => cpu(64, "avx2 avx3 avx512");
export const early512 = (): Cpu<512, "avx2" | "avx3"> | null => cpu(64, "avx2 avx3");
export const aes128 = (): Cpu<128, "aes"> | null => cpu(16, "aes");
export const aes256 = (): Cpu<256, "avx2" | "aes"> | null => cpu(32, "aes avx2 wide");
export const aes512 = (): Cpu<512, "avx2" | "avx512" | "aes"> | null => cpu(64, "aes avx2 avx3 avx512 wide");
export const sha128 = (): Cpu<128, "sha"> | null => cpu(16, "sha");
export const at128 = <F extends Feature>(d: Cpu<Width, F>): Cpu<128, F> => ({ bytes: 16, has: d.has });
export const at256 = <F extends Feature>(d: Cpu<512, F>): Cpu<256, F> => ({ bytes: 32, has: d.has });
type Run<R> = <W extends Width = 128>(d: Cpu<W>) => R;
export const widest = <R>(run: Run<R>): R => run((simd512() ?? simd256() ?? simd128()) as Any);
/** The first processors with vectors of 512 bits slow down for a while after using them. */
export const wideFor = <R>(length: int, run: Run<R>): R => run(((length >= 1024 || simd512() ? early512() : null) ?? simd256() ?? simd128()) as Any);
export const widestFor = <R>(length: int, run: Run<R>): R => (simd512() ? widest(run) : wideFor(length, run));
export const widestAes = <R>(run: Run<R>): R => run((aes512() ?? aes256() ?? aes128() ?? simd128()) as Any);
/** Like a test of the processor, these may say no. Native code goes by the type of `d`, and leaves out the other case. */
export const withAes = <W extends Width>(d: Cpu<W>): Cpu<W, "aes"> | null => ((d.has as Any).aes ? (d as Any) : null);
export const withAvx2 = <W extends Width>(d: Cpu<W>): Cpu<W, "avx2"> | null => ((d.has as Any).avx2 ? (d as Any) : null);
export const withAvx3 = <W extends Width>(d: Cpu<W>): Cpu<W, "avx3"> | null => ((d.has as Any).avx3 ? (d as Any) : null);
export const withAvx512 = <W extends Width>(d: Cpu<W>): Cpu<W, "avx512"> | null => ((d.has as Any).avx512 ? (d as Any) : null);

const kinds: Any = { 1: Uint8Array, 2: Uint16Array, 4: Uint32Array, 8: BigUint64Array };
const size = (v: Any): int => v.BYTES_PER_ELEMENT;
const bytesOf = (v: Any) => new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
const like = (v: Any, bytes: Uint8Array): Any => new kinds[size(v)](bytes.buffer);
const count = (v: Any, n: int): Any => (size(v) === 8 ? BigInt(n & 63) : n & (size(v) * 8 - 1));
const signed = (v: Any, x: Any): Any => (size(v) === 8 ? BigInt.asIntN(64, x) : (x << (32 - size(v) * 8)) >> (32 - size(v) * 8));
const ones = (v: Any, yes: boolean): Any => (size(v) === 8 ? (yes ? -1n : 0n) : yes ? -1 : 0);
const make = (kind: Any, bytes: int, each: (i: int) => Any): Any => kind.from({ length: bytes / kind.BYTES_PER_ELEMENT }, (_: Any, i: int) => each(i));
const each = (a: Any, f: (x: Any, i: int) => Any): Any => a.map(f);
const both = (f: (x: Any, y: Any, v: Any) => Any) => (a: Any, b: Any) => a.map((x: Any, i: int) => f(x, b[i], a));
const bitsWhere = (a: Any, test: (x: Any, i: int) => boolean): u64 => a.reduce((all: u64, x: Any, i: int) => (test(x, i) ? all | (1n << BigInt(i)) : all), 0n);
const isSet = (bits: u64, i: int) => ((bits >> BigInt(i)) & 1n) === 1n;
const blocks = (v: Any): Uint8Array[] => Array.from({ length: v.byteLength / 16 }, (_, i) => bytesOf(v).slice(i * 16, i * 16 + 16));
const joined = (v: Any, parts: Uint8Array[]): Any => like(v, Uint8Array.from(parts.flatMap(p => [...p])));
/** `f` gets the lanes of one block of each, and gives those of the result. */
const byBlock = (kind: Any, a: Any, b: Any, f: (x: Any[], y: Any[]) => Any[]): Any =>
  kind.from(blocks(a).flatMap((x, i) => f([...like(a, x)], [...like(b, blocks(b)[i])])));
function part(a: Any, at: int, bytes: int): Uint8Array {
  if (!(at >= 0 && bytes >= 0 && at * size(a) + bytes <= a.byteLength)) throw new RangeError("out of bounds");
  return bytesOf(a).subarray(at * size(a), at * size(a) + bytes);
}

export const load = <W extends Width, A extends Integers>(d: Cpu<W>, a: A, at: int): Lanes<A, W> => like(a, part(a, at, d.bytes).slice());
export const store = (a: Integers, at: int, v: Vector): void => part(a, at, bytesOf(v).length).set(bytesOf(v));
type FromList<T, L> = <W extends Width>(d: Cpu<W>, a: Lasting<T[]>, at: int) => Of<L, W>;
type ToList<T, L> = <W extends Width>(d: Cpu<W>, a: Lasting<T[]>, at: int, v: Of<L, W>) => void;
const isIn = (a: Any, at: int, count: int) => part(new Uint8Array(a.length), at, count);
const fromList = (kind: Any, as: Any) => (d: Any, a: Any, at: int) => (isIn(a, at, d.bytes / size(kind)), as(make(kind, d.bytes, i => a[at + i])));
const toList = (kind: Any) => (d: Any, a: Any, at: int, v: Any) => (isIn(a, at, v.length), new kind(v.buffer).forEach((x: Any, i: int) => (a[at + i] = x)));
export const loadU16s: FromList<u16, 16> = fromList(Uint16Array, (v: Any) => as16(v));
export const storeU16s: ToList<u16, 16> = toList(Uint16Array);
export const loadI16s: FromList<i16, 16> = fromList(Int16Array, (v: Any) => as16(v));
export const storeI16s: ToList<i16, 16> = toList(Int16Array);
export const loadU32s: FromList<u32, 32> = fromList(Uint32Array, (v: Any) => as32(v));
export const storeU32s: ToList<u32, 32> = toList(Uint32Array);
export const loadI32s: FromList<i32, 32> = fromList(Int32Array, (v: Any) => as32(v));
export const storeI32s: ToList<i32, 32> = toList(Int32Array);
export const loadU64s: FromList<u64, 64> = fromList(BigUint64Array, (v: Any) => as64(v));
export const storeU64s: ToList<u64, 64> = toList(BigUint64Array);
export const loadI64s: FromList<i64, 64> = fromList(BigInt64Array, (v: Any) => as64(v));
export const storeI64s: ToList<i64, 64> = toList(BigInt64Array);
/** Their bits */
export const loadF32s: FromList<f32, 32> = fromList(Float32Array, (v: Any) => as32(v));
/** 16 bytes, in each block. */
export const loadSplat32 = <W extends Width>(d: Cpu<W>, bytes: Uint8Array, at: int): U32<W> => splat32(d, new Uint32Array(part(bytes, at, 4).slice().buffer)[0]);
export const prefetch = <W extends Width>(d: Cpu<W>, bytes: Uint8Array, at: int): void => {};
export const prefetchU32s = <W extends Width>(d: Cpu<W>, a: Uint32Array, at: u32): void => {};
export const prefetchU64s = <W extends Width>(d: Cpu<W>, a: Lasting<u64[]>, at: u32): void => {};
export const splatOfU32s = <W extends Width>(d: Cpu<W>, a: Lasting<u32[]>, at: int): U32<W> => (isIn(a, at, 1), splat32(d, a[at]));
export const splatOfI32s = <W extends Width>(d: Cpu<W>, a: Lasting<i32[]>, at: int): U32<W> => (isIn(a, at, 1), splat32(d, a[at] >>> 0));
export const loadBlock = <W extends Width>(d: Cpu<W>, bytes: Uint8Array, at: int): U8<W> => repeat(d, part(bytes, at, 16).slice() as Any) as Any;
/** Zeros come after them. */
/** How far it is to where vectors do not cross lines of the cache. Less than `d.bytes` */
export const toAligned = <W extends Width>(d: Cpu<W>, bytes: Uint8Array): int => -bytes.byteOffset & (d.bytes - 1);
export function loadPart<W extends Width>(d: Cpu<W>, bytes: Uint8Array, at: int, count: int): U8<W> {
  const v = new Uint8Array(d.bytes);
  v.set(part(bytes, at, count));
  return v as Any;
}
export function storePart(bytes: Uint8Array, at: int, v: U8<Width>, count: int): void {
  part(v, 0, count);
  part(bytes, at, count).set(bytesOf(v).subarray(0, count));
}

export const splat8 = <W extends Width>(d: Cpu<W>, x: u8): U8<W> => make(Uint8Array, d.bytes, () => x);
export const splat16 = <W extends Width>(d: Cpu<W>, x: u16): U16<W> => make(Uint16Array, d.bytes, () => x);
export const splat32 = <W extends Width>(d: Cpu<W>, x: u32): U32<W> => make(Uint32Array, d.bytes, () => x);
export const splat64 = <W extends Width>(d: Cpu<W>, x: u64): U64<W> => make(BigUint64Array, d.bytes, () => x);
type Four<T> = [T, T, T, T];
export const u8x16 = (...x: [...Four<u8>, ...Four<u8>, ...Four<u8>, ...Four<u8>]): u8x16 => Uint8Array.from(x) as Any;
export const u16x8 = (...x: [...Four<u16>, ...Four<u16>]): u16x8 => Uint16Array.from(x) as Any;
export const u32x4 = (...x: Four<u32>): u32x4 => Uint32Array.from(x) as Any;
export const u64x2 = (a: u64, b: u64): u64x2 => BigUint64Array.of(a, b) as Any;
export const as8 = <W extends Width>(a: Bits<W>): U8<W> => new Uint8Array((a as Any).buffer) as Any;
export const as16 = <W extends Width>(a: Bits<W>): U16<W> => new Uint16Array((a as Any).buffer) as Any;
export const as32 = <W extends Width>(a: Bits<W>): U32<W> => new Uint32Array((a as Any).buffer) as Any;
export const as64 = <W extends Width>(a: Bits<W>): U64<W> => new BigUint64Array((a as Any).buffer) as Any;
export const lane = <V extends Vector>(a: V, i: u8): Lane<V> => (a as Any)[i & ((a as Any).length - 1)];
export const withLane = <V extends Vector>(a: V, i: u8, x: Lane<V>): V => (a as Any).with(i & ((a as Any).length - 1), x);
/** `repeat(d, u8x16(...))`, which is a constant if the bytes are. */
export const inEachBlock = <W extends Width>(d: Cpu<W>, ...all: Parameters<typeof u8x16>): U8<W> => make(Uint8Array, d.bytes, i => all[i & 15]);
export const repeat = <W extends Width, L>(d: Cpu<W>, a: Bits<128> & { lane: L }): Of<L, W> => joined(a, Array(d.bytes / 16).fill(bytesOf(a)));
export const block = <L>(a: Vector & { lane: L }, i: u8): Of<L, 128> => like(a, blocks(a)[i & (blocks(a).length - 1)]);
export const low = <V extends Vector>(a: V): Half<V> => (a as Any).slice(0, (a as Any).length / 2);
export const high = <V extends Vector>(a: V): Half<V> => (a as Any).slice((a as Any).length / 2);
export const join = <W extends Width, V extends Vector>(d: Cpu<W>, a: V, b: V): Of<V["lane"], W> => joined(a, [bytesOf(a), bytesOf(b)]);

type Two = <V extends Vector>(a: V, b: V) => V;
type Bytes = <W extends Width>(a: U8<W>, b: U8<W>) => U8<W>;
type Shift = <V extends Vector>(a: V, n: u8) => V;
export const add: Two = both((x, y) => x + y);
export const sub: Two = both((x, y) => x - y);
export const mul: Two = both((x, y, v) => (size(v) === 8 ? x * y : Math.imul(x, y)));
export const and: Two = both((x, y) => x & y);
export const or: Two = both((x, y) => x | y);
export const xor: Two = both((x, y) => x ^ y);
export const andNot: Two = both((x, y) => x & ~y);
export const xor3 = <V extends Vector>(a: V, b: V, c: V): V => xor(xor(a, b), c);
/** Each bit from `a` where `mask` has it, and from `b` where not. */
export const choose = <V extends Vector>(mask: V, a: V, b: V): V => or(and(a, mask), andNot(b, mask));
/** The count is taken modulo the bits of a lane. */
export const shl: Shift = (a, n) => each(a, x => x << count(a, n));
export const shr: Shift = (a, n) => each(a, x => (size(a) === 8 ? x >> count(a, n) : x >>> count(a, n)));
export const shrSigned: Shift = (a, n) => each(a, x => signed(a, x) >> count(a, n));
export const rotl32s = <W extends Width>(a: U32<W>, n: u8): U32<W> => each(a, x => rotl32(x, n));
export const rotl64s = <W extends Width>(a: U64<W>, n: u8): U64<W> => each(a, x => rotl64(x, n));
/** All ones where it holds. */
export const eq: Two = both((x, y, v) => ones(v, x === y));
export const gt: Two = both((x, y, v) => ones(v, x > y));
export const gtSigned: Two = both((x, y, v) => ones(v, signed(v, x) > signed(v, y)));
export const min8: Bytes = both((x, y) => Math.min(x, y));
export const max8: Bytes = both((x, y) => Math.max(x, y));
type Halves = <W extends Width>(a: U16<W>, b: U16<W>) => U16<W>;
type Words = <W extends Width>(a: U32<W>, b: U32<W>) => U32<W>;
export const min16: Halves = both((x, y) => Math.min(x, y));
export const max16: Halves = both((x, y) => Math.max(x, y));
export const min32: Words = both((x, y) => Math.min(x, y));
export const max32: Words = both((x, y) => Math.max(x, y));
const bothSigned = (f: (x: int, y: int) => int) => both((x, y, v) => f(signed(v, x), signed(v, y)));
export const minSigned8: Bytes = bothSigned(Math.min);
export const minSigned16: Halves = bothSigned(Math.min);
export const maxSigned16: Halves = bothSigned(Math.max);
export const minSigned32: Words = bothSigned(Math.min);
export const maxSigned32: Words = bothSigned(Math.max);
export const addSaturatedSigned: Bytes = bothSigned((x, y) => clamp(x + y, -128, 127));
export const subSaturatedSigned: Bytes = bothSigned((x, y) => clamp(x - y, -128, 127));
export const addSaturatedSigned16: Halves = bothSigned((x, y) => clamp(x + y, -32768, 32767));
export const subSaturatedSigned16: Halves = bothSigned((x, y) => clamp(x - y, -32768, 32767));
export const addSaturated16: Halves = both((x, y) => Math.min(x + y, 65535));
export const subSaturated16: Halves = both((x, y) => Math.max(x - y, 0));
/** Of the nearest number with single precision, the lanes being signed */
export const floatBits = <W extends Width>(a: U32<W>): U32<W> => new Uint32Array(Float32Array.from(a as Any, (x: int) => x | 0).buffer) as Any;
const onFloats = (f: (x: number, y: number) => number) => (a: Any, b: Any): Any => as32(both(f)(new Float32Array(a.buffer), new Float32Array(b.buffer)));
/** On the bits of numbers with single precision. Those of a NaN are left open. */
export const addFloats: Words = onFloats((x, y) => x + y);
export const mulFloats: Words = onFloats((x, y) => x * y);
type OnFloats = (a: u32x4, b: u32x4) => u32x4;
type OnDoubles = (a: u64x2, b: u64x2) => u64x2;
const floats = (a: Any) => new Float32Array(a.buffer);
const doubles = (a: Any) => new Float64Array(a.buffer);
const onDoubles = (f: (x: number, y: number) => number) => (a: Any, b: Any): Any => as64(both(f)(doubles(a), doubles(b)));
const where = (view: (a: Any) => Any, f: (x: number, y: number) => boolean) => (a: Any, b: Any): Any => each(a, (_, i) => ones(a, f(view(a)[i], view(b)[i])));
const picked = (view: (a: Any) => Any, f: (x: number, y: number) => boolean) => (a: Any, b: Any): Any => each(a, (x, i) => (f(view(a)[i], view(b)[i]) ? x : b[i]));
export const subFloats: OnFloats = onFloats((x, y) => x - y);
export const divFloats: OnFloats = onFloats((x, y) => x / y);
/** The second, unless the first is. */
export const lesserFloats: OnFloats = picked(floats, (x, y) => x < y);
export const greaterFloats: OnFloats = picked(floats, (x, y) => x > y);
export const eqFloats: OnFloats = where(floats, (x, y) => x === y);
export const ltFloats: OnFloats = where(floats, (x, y) => x < y);
export const leFloats: OnFloats = where(floats, (x, y) => x <= y);
export const addDoubles: OnDoubles = onDoubles((x, y) => x + y);
export const mulDoubles: OnDoubles = onDoubles((x, y) => x * y);
export const subDoubles: OnDoubles = onDoubles((x, y) => x - y);
export const divDoubles: OnDoubles = onDoubles((x, y) => x / y);
export const lesserDoubles: OnDoubles = picked(doubles, (x, y) => x < y);
export const greaterDoubles: OnDoubles = picked(doubles, (x, y) => x > y);
export const eqDoubles: OnDoubles = where(doubles, (x, y) => x === y);
export const ltDoubles: OnDoubles = where(doubles, (x, y) => x < y);
export const leDoubles: OnDoubles = where(doubles, (x, y) => x <= y);
export const sqrtFloats = (a: u32x4): u32x4 => onFloats(Math.sqrt)(a, a);
export const sqrtDoubles = (a: u64x2): u64x2 => onDoubles(Math.sqrt)(a, a);
const toEven = (x: number) => (Math.abs(x % 1) === 0.5 ? 2 * Math.round(x / 2) : Math.round(x));
/** To the nearest, down, up, towards zero. */
const ROUNDINGS = [toEven, Math.floor, Math.ceil, Math.trunc];
export const roundFloats = (a: u32x4, how: u8): u32x4 => onFloats(ROUNDINGS[how])(a, a);
export const roundDoubles = (a: u64x2, how: u8): u64x2 => onDoubles(ROUNDINGS[how])(a, a);
/** Towards zero. What does not fit gives the least. Lanes that are left over are zero. */
const whole = (x: number) => (x > -2147483649 && x < 2147483648 ? Math.trunc(x) : -2147483648);
export const intsOfFloats = <W extends Width>(a: U32<W>): U32<W> => Uint32Array.from(floats(a), whole) as Any;
export const intsOfDoubles = (a: u64x2): u32x4 => make(Uint32Array, 16, i => (i < 2 ? whole(doubles(a)[i]) : 0));
export const doublesOfInts = (a: u32x4): u64x2 => as64(make(Float64Array, 16, i => (a as Any)[i] | 0));
export const doublesOfFloats = (a: u32x4): u64x2 => as64(make(Float64Array, 16, i => floats(a)[i]));
export const floatsOfDoubles = (a: u64x2): u32x4 => as32(make(Float32Array, 16, i => (i < 2 ? doubles(a)[i] : 0)));
/** The lower half from `a`, the upper from `b`. */
export const mix32 = (a: u32x4, b: u32x4, i: u8, j: u8, k: u8, l: u8): u32x4 => byBlock(Uint32Array, a, b, (x, y) => [x[i], x[j], y[k], y[l]]);
export const average8: Bytes = both((x, y) => (x + y + 1) >> 1);
export const average16: Halves = both((x, y) => (x + y + 1) >> 1);
export const maxSigned8: Bytes = bothSigned(Math.max);
export const mulWideSigned32: <W extends Width>(a: U64<W>, b: U64<W>) => U64<W> = both((x, y) => BigInt.asIntN(32, x) * BigInt.asIntN(32, y));
export const topBits32 = (a: U32<Width>): u64 => bitsWhere(a, x => x >= 0x80000000);
export const addSaturated: Bytes = both((x, y) => Math.min(x + y, 255));
export const subSaturated: Bytes = both((x, y) => Math.max(x - y, 0));
export const mulHigh16: <W extends Width>(a: U16<W>, b: U16<W>) => U16<W> = both((x, y) => (x * y) >>> 16);
export const mulHighSigned16: <W extends Width>(a: U16<W>, b: U16<W>) => U16<W> = both((x, y) => (((x << 16) >> 16) * ((y << 16) >> 16)) >> 16);
export const magnitude16 = <W extends Width>(a: U16<W>): U16<W> => both((x, y) => Math.abs((x << 16) >> 16))(a, a);
/** Of signed fractions of 32768 */
export const mulRounded16: <W extends Width>(a: U16<W>, b: U16<W>) => U16<W> = both((x, y) => (((x << 16) >> 16) * ((y << 16) >> 16) + 16384) >> 15);
/** Of the lower halves. */
export const mulWide32: <W extends Width>(a: U64<W>, b: U64<W>) => U64<W> = both((x, y) => (x & 0xffffffffn) * (y & 0xffffffffn));
const clamp = (x: int, least: int, most: int) => Math.min(Math.max(x, least), most);
/** Sums of two products of neighbours, `b` being signed. They stop at the limits of an `i16`. */
export const mulAdd8 = <W extends Width>(a: U8<W>, b: U8<W>, x: Any = a, y: Any = b): U16<W> =>
  make(Uint16Array, x.length, i => clamp(x[2 * i] * signed(y, y[2 * i]) + x[2 * i + 1] * signed(y, y[2 * i + 1]), -32768, 32767));
/** All signed. */
export const mulAdd16 = <W extends Width>(a: U16<W>, b: U16<W>, x: Any = a, y: Any = b): U32<W> =>
  make(Uint32Array, x.byteLength, i => signed(x, x[2 * i]) * signed(y, y[2 * i]) + signed(x, x[2 * i + 1]) * signed(y, y[2 * i + 1]));
export const sum8 = <W extends Width>(a: U8<W>, x: Any = a): U64<W> => make(BigUint64Array, x.length, i => BigInt(x.subarray(8 * i, 8 * i + 8).reduce((s: int, b: u8) => s + b)));
/** The sum of how far they are apart, for each eight */
export const distance8 = <W extends Width>(a: U8<W>, b: U8<W>): U64<W> => sum8(or(subSaturated(a, b), subSaturated(b, a)));
/** A bit for each lane, the first one lowest. */
export const topBits = (a: U8<Width>): u64 => bitsWhere(a, x => x >= 128);
export const equalBits = <W extends Width>(a: U8<W>, b: U8<W>): u64 => topBits(eq(a, b));
export const least16 = (a: u16x8): u16 => Math.min(...(a as Any));
export const isZero = (a: Vector): boolean => bytesOf(a).every(x => x === 0);

/** Within each block. An index from 128 on gives 0. */
export const shuffle: Bytes = (table, index) => byBlock(Uint8Array, table, index, (t, k) => k.map(i => (i >= 128 ? 0 : t[i & 15])));
/** Within each block: the 16 bytes from `n` on of `a` and then `b`. */
export const slide = <W extends Width>(a: U8<W>, b: U8<W>, n: u8): U8<W> => byBlock(Uint8Array, a, b, (x, y) => [...x, ...y].slice(n, n + 16));
export const pick32 = <W extends Width>(a: U32<W>, i: u8, j: u8, k: u8, l: u8): U32<W> => byBlock(Uint32Array, a, a, x => [x[i], x[j], x[k], x[l]]);
export const zipLow: Two = (a, b) => byBlock(kinds[size(a)], a, b, (x, y) => x.slice(0, x.length / 2).flatMap((e, i) => [e, y[i]]));
export const zipHigh: Two = (a, b) => byBlock(kinds[size(a)], a, b, (x, y) => x.slice(x.length / 2).flatMap((e, i) => [e, y[i + x.length / 2]]));
/** Within each block. The lanes are signed, and what does not fit stops at the limits. */
export const pack16 = <W extends Width>(a: U16<W>, b: U16<W>): U8<W> => byBlock(Uint8Array, a, b, (x, y) => [...x, ...y].map(e => clamp(signed(a, e), 0, 255)));
export const pack32 = <W extends Width>(a: U32<W>, b: U32<W>): U16<W> => byBlock(Uint16Array, a, b, (x, y) => [...x, ...y].map(e => clamp(e | 0, 0, 65535)));
export const packSigned16 = <W extends Width>(a: U16<W>, b: U16<W>): U8<W> => byBlock(Uint8Array, a, b, (x, y) => [...x, ...y].map(e => clamp(signed(a, e), -128, 127)));
export const packSigned32 = <W extends Width>(a: U32<W>, b: U32<W>): U16<W> => byBlock(Uint16Array, a, b, (x, y) => [...x, ...y].map(e => clamp(e | 0, -32768, 32767)));
/** Within each block */
export const evens32: Words = (a, b) => byBlock(Uint32Array, a, b, (x, y) => [x[0], x[2], y[0], y[2]]);
export const odds32: Words = (a, b) => byBlock(Uint32Array, a, b, (x, y) => [x[1], x[3], y[1], y[3]]);
export const widenLow8 = <W extends Width>(a: U8<W>): U16<W> => Uint16Array.from(low(a) as Any) as Any;
export const widenHigh8 = <W extends Width>(a: U8<W>): U16<W> => Uint16Array.from(high(a) as Any) as Any;
export const widenLow16 = <W extends Width>(a: U16<W>): U32<W> => Uint32Array.from(low(a) as Any) as Any;
export const widenHigh16 = <W extends Width>(a: U16<W>): U32<W> => Uint32Array.from(high(a) as Any) as Any;
export const widenLowSigned16 = <W extends Width>(a: U16<W>): U32<W> => Uint32Array.from(Int16Array.from(low(a) as Any)) as Any;
export const widenHighSigned16 = <W extends Width>(a: U16<W>): U32<W> => Uint32Array.from(Int16Array.from(high(a) as Any)) as Any;
/** As many of the first bytes as there are lanes */
export const widenTwice = <W extends Width>(d: Cpu<W>, a: u8x16): U32<W> => make(Uint32Array, d.bytes, i => lane(a, i));
const even = <T>(x: T[]) => x.filter((_, i) => i % 2 === 0);
const odd = <T>(x: T[]) => x.filter((_, i) => i % 2 === 1);
/** The first halves of all blocks, then the second ones. */
export const unzip64 = <V extends Vector>(a: V, x: u64[] = [...(as64(a) as Any)]): V => like(a, bytesOf(BigUint64Array.from([...even(x), ...odd(x)])));
export const evenBlocks: Two = (a, b) => joined(a, even([...blocks(a), ...blocks(b)]));
export const oddBlocks: Two = (a, b) => joined(a, odd([...blocks(a), ...blocks(b)]));
/** The last block of `a`, and all but the last one of `b`. */
export const blocksBefore: Two = (a, b) => joined(a, [blocks(a).at(-1)!, ...blocks(b).slice(0, -1)]);
/** Each lane by its own count. Nothing is left if that is as large as the lane. */
export const shlEach32 = <W extends Width>(d: Cpu<W, "avx2">, a: U32<W>, n: U32<W>): U32<W> => both((x, y) => (y > 31 ? 0 : x << y))(a, n);
export const shrEach32 = <W extends Width>(d: Cpu<W, "avx2">, a: U32<W>, n: U32<W>): U32<W> => both((x, y) => (y > 31 ? 0 : x >>> y))(a, n);
export const shlEach64 = <W extends Width>(d: Cpu<W, "avx2">, a: U64<W>, n: U64<W>): U64<W> => both((x, y) => (y > 63n ? 0n : x << y))(a, n);
export const shrEach64 = <W extends Width>(d: Cpu<W, "avx2">, a: U64<W>, n: U64<W>): U64<W> => both((x, y) => (y > 63n ? 0n : x >> y))(a, n);
/** From `b` where a lane has its bit. They are the same for every eight lanes. */
export const blend32 = <W extends Width>(d: Cpu<W, "avx2">, a: U32<W>, b: U32<W>, bits: u8): U32<W> => each(a, (x, i) => ((bits >> (i & 7)) & 1 ? lane(b, i) : x));
export const permute32 = <W extends Width>(d: Cpu<W, "avx2">, a: U32<W>, index: U32<W>): U32<W> => each(index, i => lane(a, i & 255));

type Early = Cpu<Width, "avx3">;
type Late = Cpu<Width, "avx512">;
/** The lanes that have their bit, and then zeros. */
export function compress<V extends Vector>(d: Late, a: V, bits: u64): V {
  const kept = (a as Any).filter((_: Any, i: int) => isSet(bits, i));
  return each(a, (_, i) => kept[i] ?? ones(a, false));
}
export const compress32 = <W extends Width>(d: Cpu<W, "avx3">, a: U32<W>, bits: u64): U32<W> => compress(d as Any, a, bits);
export function expand<V extends Vector>(d: Late, a: V, bits: u64): V {
  let next = 0;
  return each(a, (_, i) => (isSet(bits, i) ? (a as Any)[next++] : ones(a, false)));
}
export const lessBits = <V extends Vector>(d: Early, a: V, b: V): u64 => bitsWhere(a, (x, i) => x < (b as Any)[i]);
export const sameBits = <V extends Vector>(d: Early, a: V, b: V): u64 => bitsWhere(a, (x, i) => x === (b as Any)[i]);
export const chooseBits = <V extends Vector>(d: Early, bits: u64, a: V, b: V): V => each(a, (x, i) => (isSet(bits, i) ? x : (b as Any)[i]));
export const permute8 = <W extends Width>(d: Cpu<W, "avx512">, table: U8<W>, index: U8<W>): U8<W> => each(index, i => lane(table, i));
export const permute8x2 = <W extends Width>(d: Cpu<W, "avx512">, a: U8<W>, b: U8<W>, index: U8<W>): U8<W> => each(index, i => lane(i & d.bytes ? b : a, i));
/** For each byte, the eight bits of its lane of `a` from the offset on, around the end. */
export const multiShift = <W extends Width>(d: Cpu<W, "avx512">, a: U64<W>, offsets: U8<W>): U8<W> => each(offsets, (n, i) => Number(rotl64(lane(a, i >> 3), -n & 63) & 255n));
const LOW52 = (1n << 52n) - 1n;
type Ifma = <W extends Width>(d: Cpu<W, "avx512">, sum: U64<W>, a: U64<W>, b: U64<W>) => U64<W>;
/** Adds the lower or upper 52 bits of the product of the lower 52 bits. */
export const mulAdd52Low: Ifma = (d, sum, a, b) => each(sum, (x, i) => x + (((lane(a, i) & LOW52) * (lane(b, i) & LOW52)) & LOW52));
export const mulAdd52High: Ifma = (d, sum, a, b) => each(sum, (x, i) => x + (((lane(a, i) & LOW52) * (lane(b, i) & LOW52)) >> 52n));
/** The lanes from `n` on of `a` and then `b`. */
export const permute32x2 = <W extends Width>(d: Cpu<W, "avx3">, a: U32<W>, b: U32<W>, index: U32<W>, both: Any = [...(a as Any), ...(b as Any)]): U32<W> =>
  Uint32Array.from(index as Any, (i: u32) => both[i % both.length]) as Any;
export const dot16 = <W extends Width>(d: Cpu<W, "avx512">, sum: U32<W>, a: U16<W>, b: U16<W>): U32<W> => add(sum, mulAdd16(a, b));
/** Adds four products of neighbours to each lane, `b` being signed. */
export const dot8 = <W extends Width>(d: Cpu<W, "avx512">, sum: U32<W>, a: U8<W>, b: U8<W>, x: Any = a, y: Any = b): U32<W> =>
  each(sum, (s, i) => [0, 1, 2, 3].reduce((all, k) => all + x[4 * i + k] * signed(y, y[4 * i + k]), s));
export const slide64 = <W extends Width>(d: Cpu<W, "avx3">, a: U64<W>, b: U64<W>, n: u8): U64<W> => each(a, (_, i) => [...(a as Any), ...(b as Any)][i + (n & (d.bytes / 8 - 1))]);

const times = (a: u8, b: u8): u8 => (b === 0 ? 0 : (b & 1 ? a : 0) ^ times((a << 1) ^ (a & 128 ? 0x11b : 0), b >> 1));
let boxes: u8[][] | undefined;
function box(isInverse: boolean): u8[] {
  if (boxes === undefined) {
    const all = Array.from({ length: 256 }, (_, i) => i);
    const forward = all.map(x => all.find(y => times(x, y) === 1) ?? 0).map(x => [0, 1, 2, 3, 4].reduce((s, n) => s ^ (((x << n) | (x >> (8 - n))) & 255), 0x63));
    boxes = [forward, all.map(x => forward.indexOf(x))];
  }
  return boxes[+isInverse];
}
const substituted = (s: u8[], isInverse: boolean) => s.map((_, i) => box(isInverse)[s[(i + (isInverse ? 12 : 4) * (i & 3)) & 15]]);
const mixed = (s: u8[], by: u8[]) => s.map((_, i) => by.reduce((sum, c, k) => sum ^ times(s[(i & 12) | ((i + k) & 3)], c), 0));
type Round = <W extends Width>(d: Cpu<W, "aes">, state: U8<W>, key: U8<W>) => U8<W>;
const round = (f: (s: u8[]) => u8[]): Round => (d, state, key) => xor(byBlock(Uint8Array, state, key, f), key);
export const aesRound = round(s => mixed(substituted(s, false), [2, 3, 1, 1]));
export const aesLast = round(s => substituted(s, false));
export const aesInverseRound = round(s => mixed(substituted(s, true), [14, 11, 13, 9]));
export const aesInverseLast = round(s => substituted(s, true));
/** Within each block: the product without carries of lane `i` of `a` and lane `j` of `b`. */
export const clmul = <W extends Width>(d: Cpu<W, "aes">, a: U64<W>, i: 0 | 1, b: U64<W>, j: 0 | 1): U64<W> =>
  byBlock(BigUint64Array, a, b, (x, y) => {
    let product = 0n;
    for (let k = 0; k < 64; k++) if (isSet(y[j], k)) product ^= x[i] << BigInt(k);
    return [product, product >> 64n];
  });

type Sha = Cpu<128, "sha">;
const words = (...x: number[]): u32x4 => Uint32Array.from(x) as Any;
const choice = (x: u32, y: u32, z: u32) => (x & y) ^ (~x & z);
const majority = (x: u32, y: u32, z: u32) => (x & y) ^ (x & z) ^ (y & z);
const spun = (x: u32, a: u8, b: u8, c: u8) => rotl32(x, 32 - a) ^ rotl32(x, 32 - b) ^ rotl32(x, 32 - c);
const spread = (x: u32, a: u8, b: u8, c: u8) => rotl32(x, 32 - a) ^ rotl32(x, 32 - b) ^ (x >>> c);
/** Four rounds. The first of each is in the last lane, and `e` has been added to the first word. */
export function sha1Rounds(cpu: Sha, abcd: u32x4, w: u32x4, f: 0 | 1 | 2 | 3): u32x4 {
  let [d, c, b, a, e] = [...(abcd as Any), 0];
  for (const i of [3, 2, 1, 0]) {
    const mix = f === 0 ? choice(b, c, d) : f === 2 ? majority(b, c, d) : b ^ c ^ d;
    [a, b, c, d, e] = [(mix + rotl32(a, 5) + lane(w, i) + e + [0x5a827999, 0x6ed9eba1, 0x8f1bbcdc, 0xca62c1d6][f]) >>> 0, a, rotl32(b, 30), c, d];
  }
  return words(d, c, b, a);
}
export const sha1Next = (d: Sha, abcd: u32x4, w: u32x4): u32x4 => withLane(w, 3, (lane(w, 3) + rotl32(lane(abcd, 3), 30)) >>> 0);
export const sha1Message1 = (d: Sha, a: u32x4, b: u32x4): u32x4 => xor(a, words(lane(b, 2), lane(b, 3), lane(a, 0), lane(a, 1)));
export function sha1Message2(d: Sha, a: u32x4, b: u32x4): u32x4 {
  const first = rotl32(lane(a, 3) ^ lane(b, 2), 1);
  return words(rotl32(lane(a, 0) ^ first, 1), rotl32(lane(a, 1) ^ lane(b, 0), 1), rotl32(lane(a, 2) ^ lane(b, 1), 1), first);
}
/** Two rounds, with the first two words, to which the constants have been added. Gives the new `abef`. */
export function sha256Rounds(cpu: Sha, cdgh: u32x4, abef: u32x4, w: u32x4): u32x4 {
  let [h, g, d, c, f, e, b, a] = [...(cdgh as Any), ...(abef as Any)];
  for (const i of [0, 1]) {
    const t = h + spun(e, 6, 11, 25) + choice(e, f, g) + lane(w, i);
    [a, b, c, d, e, f, g, h] = [(t + spun(a, 2, 13, 22) + majority(a, b, c)) >>> 0, a, b, c, (d + t) >>> 0, e, f, g];
  }
  return words(f, e, b, a);
}
export const sha256Message1 = (d: Sha, a: u32x4, b: u32x4): u32x4 => each(a, (x, i) => x + spread(i < 3 ? lane(a, i + 1) : lane(b, 0), 7, 18, 3));
export function sha256Message2(d: Sha, a: u32x4, b: u32x4): u32x4 {
  const w = [lane(b, 2), lane(b, 3)];
  for (const i of [0, 1, 2, 3]) w.push((lane(a, i) + spread(w[i], 17, 19, 10)) >>> 0);
  return words(...w.slice(2));
}

export function crc32c8(crc: u32, x: u8): u32 {
  crc ^= x;
  for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0x82f63b78 : 0);
  return crc >>> 0;
}
export const crc32c64 = (crc: u32, x: u64): u32 => bytesOf(BigUint64Array.of(x)).reduce(crc32c8, crc);
export const popcount64 = (x: u64): Int<0, 64> => x.toString(2).replaceAll("0", "").length;
export const rotl32 = (x: u32, n: u8): u32 => ((x << n) | (x >>> -n)) >>> 0;
export const rotl64 = (x: u64, n: u8): u64 => BigInt.asUintN(64, (x << BigInt(n & 63)) | (x >> BigInt(-n & 63)));
/** Both are there already, and there is no telling which it will be. */
export const either = (isFirst: boolean, a: u32, b: u32): u32 => (isFirst ? a : b);
export const either64 = (isFirst: boolean, a: u64, b: u64): u64 => (isFirst ? a : b);
export const swap32 = (x: u32): u32 => new DataView(Uint32Array.of(x).buffer).getUint32(0);
export const swap64 = (x: u64): u64 => new DataView(BigUint64Array.of(x).buffer).getBigUint64(0);
export const wide = (x: u64): u128 => x as Any;
export const join128 = (low: u64, high: u64): u128 => ((high << 64n) | low) as Any;
export const low64 = (x: u128): u64 => BigInt.asUintN(64, x as Any);
/** The lowest 64 bits of what is left. */
export const shr128 = (x: u128, n: u8): u64 => BigInt.asUintN(64, (x as Any) >> BigInt(n));
/** `x * 2 ** 1074` */
function scaled(x: number): bigint {
  const bits = new BigUint64Array(new Float64Array([Math.abs(x)]).buffer)[0];
  const whole = bits >> 52n === 0n ? bits : ((bits & 0xfffffffffffffn) | (1n << 52n)) << ((bits >> 52n) - 1n);
  return x < 0 ? -whole : whole;
}
/** `a * b + c`, rounded once. */
export function fused<W extends Width>(d: Cpu<W, "avx2">, a: number, b: number, c: number): number {
  if (!isFinite(a) || !isFinite(b) || a === 0 || b === 0) return a * b + c;
  if (!isFinite(c)) return c;
  const exact = scaled(a) * scaled(b) + (scaled(c) << 1074n);
  const size = exact < 0n ? -exact : exact;
  const drop = BigInt(Math.max(size.toString(2).length - 53, 1074));
  const [kept, rest, half] = [size >> drop, size & ((1n << drop) - 1n), 1n << (drop - 1n)];
  const near = Number(rest > half || (rest === half && (kept & 1n) === 1n) ? kept + 1n : kept);
  const exponent = Number(drop) - 2148;
  return (exact < 0n ? -near : near) * 2 ** (exponent >> 1) * 2 ** (exponent - (exponent >> 1));
}
/** The product is exact. The sum goes to the odd one of its neighbours, which can be rounded once more. */
function fusedSingle(a: number, b: number, c: number): number {
  const product = a * b, sum = new Float64Array([product + c]), back = sum[0] - product, lost = product - (sum[0] - back) + (c - back);
  const bits = new BigUint64Array(sum.buffer);
  if (isFinite(lost) && lost !== 0 && (bits[0] & 1n) === 0n) bits[0] += lost > 0 === sum[0] > 0 ? 1n : -1n;
  return sum[0];
}
export const fusedFloats = <W extends Width>(d: Cpu<W, "avx2">, a: U32<W>, b: U32<W>, c: U32<W>): U32<W> =>
  new Uint32Array(floats(a).map((x, i) => fusedSingle(x, floats(b)[i], floats(c)[i])).buffer) as Any;
export const mulWide = (a: u64, b: u64): u128 => (a * b) as Any;
/** Of numbers in two's complement */
export const mulWideSigned = (a: u64, b: u64): u128 => BigInt.asUintN(128, BigInt.asIntN(64, a) * BigInt.asIntN(64, b)) as Any;
export const add128 = (a: u128, b: u128): u128 => BigInt.asUintN(128, (a as Any) + b) as Any;
/** Only the lowest bit of the third one counts. */
export const addCarry = (a: u64, b: u64, carry: u64): [u64, u64] => [BigInt.asUintN(64, a + b + (carry & 1n)), (a + b + (carry & 1n)) >> 64n];
export const subBorrow = (a: u64, b: u64, borrow: u64): [u64, u64] => [BigInt.asUintN(64, a - b - (borrow & 1n)), a < b + (borrow & 1n) ? 1n : 0n];
function chained<T extends u64[]>(step: typeof addCarry, a: T, b: T): [T, u64] {
  let carry = 0n;
  return [a.map((x, i) => ([x, carry] = step(x, b[i], carry))[0]) as T, carry];
}
/** Of tuples, the least word first. */
export const addWords = <T extends u64[]>(a: T, b: T): [T, u64] => chained(addCarry, a, b);
export const subWords = <T extends u64[]>(a: T, b: T): [T, u64] => chained(subBorrow, a, b);
export const doubleWords = <T extends u64[]>(a: T): [T, u64] => addWords(a, a);
export const wrapAddWords = <T extends u64[]>(a: T, b: T): T => addWords(a, b)[0];
export const wrapSubWords = <T extends u64[]>(a: T, b: T): T => subWords(a, b)[0];
/** Of two to four words, and the word above them */
export function mulWords<T extends u64[]>(a: T, x: u64): [T, u64] {
  let carry = 0n;
  return [a.map(y => BigInt.asUintN(64, (carry = (carry >> 64n) + x * y))) as Any, (carry >> 64n) as Any];
}
