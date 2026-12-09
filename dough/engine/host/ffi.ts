"use dough";
// The natives of bun:ffi and Bun.mmap. They are outside of the guarantee: nucleus/README.md, "Foreign code".
import { addressOf, addressOfElement, atomicExchange, atomicLoad, bitsOf, bitsOf32, contact, EMPTY, floatOf, floatOf32, int, load16, load32, load64 } from "dough";
import { errorOf, getenv, hasTools, heldAsInt32, isArm64, Path, pathOfProgram, popcount64, rawOf, store32, store64, sys, truncated, u64, wrapI64, wrapU64 } from "dough";
import { answerWith, callForeign, callForeignWith, callReals, callWords, foreignBytes, foreignPlace, foreignView, forgetForeign, mayBeForeign } from "dough/foreign";
import { isMainThread } from "node:worker_threads";
import { AT_DESCRIPTION, AT_FORMER, AT_NUMBER, AT_ROOM_TO_START, BYTES_IN_COMMON, Common, VARIABLE } from "../../bun/cc/own/common.ts";
import { soon, Task } from "../../bun/net/poller.ts";
import { indexOf } from "../../bun/simd/scan.ts";
import * as Disk from "../../bun/sys/disk.ts";
import * as E from "../index.ts";
import { Args, Block, JSBigInt, JSObject, Loose, O, P, realm } from "../index.ts";
import type { JS } from "../index.ts";
import { Direct, foreignWords as words, markForeign, openWayBack, Passed, Reading } from "../plait/natives.ts";
import { Compiled, compiledFrom, Complaint, Export, How, Live, runAlone, serve } from "./c-files.ts";
import { dataAt, fromEntered, Held, heldAt, isInside } from "./carried.ts";
import { Alarm } from "./loop.ts";
import { FileFacts } from "./net/blob.ts";
import { EnvOfFile, executeAll, exposeAddons, filesOfC, offerNames, putOffNames, registeredBy } from "./napi/index.ts";
import { newUint8Array, refuse, utf8 } from "./net/shared.ts";
import { Handle, handleOf, succeeded } from "./processes.ts";
import { bytesOf, dirname, expose, text, typeError, whenCollected } from "./system.ts";

const enum Type {
  Char,
  I8,
  U8,
  I16,
  U16,
  I32,
  U32,
  I64,
  U64,
  F64,
  F32,
  Bool,
  Pointer,
  Void,
  Text,
  I64Fast,
  U64Fast,
  Function,
  NapiEnv,
  NapiValue,
  Buffer,
  BufferLength,
}

const NAMES = "char i8 u8 i16 u16 i32 u32 i64 u64 f64 f32 bool ptr void cstring i64_fast u64_fast function".split(" ");
const SAFE = 9007199254740991n;
const FLOATS = 6;
const STACK = 14;
/** arm64 has more registers for integers. They stand for the first words on the stack. */
const MORE = isArm64() ? 2 : 0;
const PAGE = isArm64() ? 65536 : 4096;
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
/** What foreign code has been given the address of */
let texts: Uint8Array[] = [];
let depth = 0;
let thrown: JS | Empty = EMPTY;
/** A callback has thrown, or there is a box for mail. */
let hasNews = false;

function addressOfText(s: string): u64 {
  texts.push(utf8(s + "\0"));
  return u64(addressOf(texts[texts.length - 1]));
}

function call(address: u64, a: u64, b: u64 = 0n, c: u64 = 0n, d: u64 = 0n, e: u64 = 0n, f: u64 = 0n): u64 {
  words.set([a, b, c, d, e, f]);
  return callForeign(address, words, 0);
}

const symbolIn = (library: u64, name: string): u64 => call(foreignPlace(0), library, addressOfText(name));
const known = new Map<string, u64>();

function libc(name: string): u64 {
  if (!known.has(name)) known.set(name, symbolIn(0n, name));
  return known.get(name)!;
}

const lengthAt = (address: u64): usize => int(call(libc("strlen"), address) & 0xffffffffffn);

function textAt(address: u64, length: usize): string {
  if (length > E.MAX_STRING_LENGTH) E.throwRange("Out of memory");
  return decoder.decode(foreignView(address, length));
}

class CString extends E.Builtin {
  constructor() {
    super(realm.functionShape, realm);
    this.flags |= O.Constructor;
  }

  ownName(): string {
    return "CString";
  }

  addOwnProperties(): void {
    this.append("length", 3, P.Configurable);
    this.append("name", "CString", P.Configurable);
  }

  call(self: JS, args: Args): JS {
    if (!E.toBoolean(args.at(0))) return "";
    const length = args.at(2);
    const address = startIn(args.at(0), E.toBoolean(args.at(1)) ? args.at(1) : 0);
    return textAt(address, lengthIn(address, heldAsInt32(length) || (typeof length === "number" && Number.isSafeInteger(length)) ? length : undefined));
  }

  construct(args: Args, newTarget: JSObject): JSObject {
    return new E.Bare(this.call(undefined, args));
  }
}

// ── values ──

const cut = (n: number): i64 => truncated(rawOf(bitsOf(n)));
const wordOf = (n: int): u64 => wrapU64(BigInt(n));
const wholeOf = (n: number): u64 => (Number.isSafeInteger(n) ? wordOf((n + 0) as int) : u64(Math.trunc(n)));
const isInteger = (type: u8): boolean => type <= Type.U32;
const isFloat = (type: u8): boolean => type === Type.F64 || type === Type.F32;
const isPointer = (type: u8): boolean => type === Type.Pointer || type === Type.Text || type === Type.Function;
const isBuffer = (v: JS): boolean => v instanceof E.BufferView || v instanceof E.BufferObject;
const cannot = (type: u8): never => E.throwType("bun:ffi cannot convert argument to '" + NAMES[type] + "'");

/** All that can run a script */
function simplified(type: u8, v: JS, runsGetters = true): JS {
  if (!(v instanceof JSObject)) return v;
  if (isInteger(type) || isFloat(type)) return E.toNumber(v);
  if (!isPointer(type) || isBuffer(v) || v instanceof Callback) return v;
  const inner = runsGetters ? v.getProp("ptr") : v.getOwn("ptr").value;
  return typeof inner === "number" || inner instanceof JSBigInt ? inner : cannot(type);
}

function narrowed(type: u8, n: i32): u64 {
  if (type === Type.I32) return wordOf(n);
  if (type === Type.U32) return u64(n >>> 0);
  if (type <= Type.I8) return wordOf((n << 24) >> 24);
  return type === Type.U8 ? u64(n & 255) : type === Type.I16 ? wordOf((n << 16) >> 16) : u64(n & 65535);
}

const NOWHERE = new Uint8Array(16);

function placeOf(v: JS): u64 {
  "use inline";
  return addressOfElement(bytesOf(v, ""), 0) || addressOfElement(NOWHERE, 0);
}

function pointerFrom(type: u8, v: JS): u64 {
  if (typeof v === "number") return Math.abs(v) < 9223372036854775808 ? E.bigFromNumber(Math.trunc(v)).low64() : 0x8000000000000000n;
  if (isBuffer(v)) return placeOf(v);
  if (v instanceof Callback) return v.isClosed ? E.throwType("bun:ffi: the JSFFICallback has been closed") : v.address;
  if (typeof v === "string") return type === Type.Text ? addressOfText(v) : E.throwType("To convert a string to a pointer, encode it as a buffer");
  if (v != null) return cannot(type);
  return type !== Type.Function ? 0n : E.throwType("bun:ffi: expected a callback (a JSCallback or an FFI function) but got undefined/null");
}

function toWord(type: u8, v: JS): u64 {
  if (type === Type.Bool) return E.toBoolean(v) ? 1n : 0n;
  if (type >= Type.Buffer) {
    const name = type === Type.Buffer ? "buffer" : "buffer_length";
    if (!(v instanceof E.BufferView)) E.throwType("bun:ffi '" + name + "' argument must be a TypedArray or DataView");
    return type === Type.Buffer ? placeOf(v) : u64(bytesOf(v, "").length);
  }
  if (isInteger(type) || isFloat(type)) {
    if (typeof v === "string" || v instanceof E.JSSymbol) cannot(type);
    if (isInteger(type)) return narrowed(type, v instanceof JSBigInt ? int(v.low64() & 0xffffffffn) | 0 : E.toInt32(v));
    const n = v instanceof JSBigInt ? v.toNumber() : E.toNumber(v);
    return type === Type.F64 ? bitsOf(n) : u64(bitsOf32(Math.fround(n)));
  }
  if (v instanceof JSBigInt) return v.low64();
  if (isPointer(type)) return typeof v === "number" && Number.isSafeInteger(v) ? wordOf((v + 0) as int) : pointerFrom(type, v);
  if (typeof v !== "number") return cannot(type);
  return Number.isSafeInteger(v) ? wordOf((v + 0) as int) : Number.isFinite(v) ? E.bigFromNumber(Math.trunc(v)).low64() : 0n;
}

function toValue(type: u8, w: u64): JS {
  const low = int(w & 0xffffffffn);
  switch (type) {
    case Type.Char:
    case Type.I8:
      return (low << 24) >> 24;
    case Type.U8:
      return low & 255;
    case Type.I16:
      return (low << 16) >> 16;
    case Type.U16:
      return low & 65535;
    case Type.I32:
      return low | 0;
    case Type.U32:
      return low;
    case Type.I64:
      return E.bigFromI64(w);
    case Type.U64:
      return E.bigFromU64(w);
    case Type.F64:
      return floatOf(w);
    case Type.F32:
      return floatOf32(low);
    case Type.Bool:
      return (low & 255) !== 0;
    case Type.Void:
      return undefined;
    case Type.Text:
      return w === 0n ? null : textAt(w, lengthAt(w));
    case Type.I64Fast:
      return w <= SAFE ? Number(w) : wrapU64(-w) <= SAFE ? 0 - Number(wrapU64(-w)) : E.bigFromI64(w);
    case Type.U64Fast:
      return w < SAFE ? Number(w) : E.bigFromU64(w);
    default:
      return w === 0n ? null : w <= SAFE ? Number(w) : E.bigFromU64(w);
  }
}

class Signature {
  /** Of each argument, among the words */
  readonly places: u8[] = [];
  onStack = 0;
  /** As `callForeign` has it */
  readonly how: Int<0, 3>;
  /** Four words at most, and no floats */
  readonly isBrief: boolean;
  runsGetters = true;

  constructor(
    readonly types: u8[],
    readonly result: u8,
  ) {
    let integers = 0;
    let floats = 0;
    let others = MORE;
    for (const type of this.types) {
      const isInRegister = isFloat(type) ? floats < 8 : integers < 6 + MORE;
      const place = !isInRegister ? STACK + others++ : isFloat(type) ? FLOATS + floats++ : integers + (integers++ < 6 ? 0 : STACK - 6);
      if (place >= STACK) this.onStack = others;
      this.places.push(place & 63);
    }
    this.how = isFloat(this.result) ? (this.onStack > 0 ? 3 : 1) : this.onStack > 0 ? 2 : 0;
    this.isBrief = this.how === 0 && floats === 0 && integers <= 4;
  }
}

function signatureFrom(types: JS, result: JS, complaint: string): Signature {
  const [of, all] = [E.toInt32(result) & 31, E.listFrom(types).map<u8>(given => E.toInt32(given) & 31)];
  if (all.length > 32 || all.includes(Type.Void)) E.throwType(complaint);
  return new Signature(all, of);
}

/** A number or a BigInt */
function addressIn(v: JS): u64 {
  if (v instanceof JSBigInt) return v.low64();
  return typeof v !== "number" || !(v >= 1) ? 0n : v < 2 ** 53 ? wrapU64(cut(v)) : v < 18446744073709551616 ? wholeOf(v) : 0xffffffffffffffffn;
}

function putNumbers(s: Signature, args: Args): boolean {
  "use inline";
  const { types, places } = s;
  for (let i = 0; i < types.length; i++) {
    const v = args.at(i), type = types[i];
    if (typeof v !== "number") return false;
    words[places[i]] = type === Type.F64 ? bitsOf(v) : type === Type.I32 ? wordOf(v | 0) : toWord(type, v);
  }
  return true;
}

function putAnything(s: Signature, args: Args): void {
  const { types, places } = s;
  let plain: JS[] | null = null;
  for (let i = 0; i < types.length && plain === null; i++) {
    const v = args.at(i);
    if (v instanceof JSObject && (!isBuffer(v) || !isPointer(types[i]))) plain = types.map<JS>((type, j) => simplified(type, args.at(j), s.runsGetters));
  }
  if (depth === 0 && texts.length > 64) texts = [];
  for (let i = 0; i < types.length; i++) words[places[i]] = toWord(types[i], plain === null ? args.at(i) : plain[i]);
}

function hear(): void {
  "use cold";
  const failure = thrown;
  mail?.look();
  thrown = EMPTY;
  hasNews = mail !== null;
  if (failure !== EMPTY) throw failure;
}

function enter(target: u64, s: Signature): u64 {
  "use inline";
  const result = s.isBrief ? callForeignWith(target, words[0], words[1], words[2], words[3]) : callForeign(target, words, s.how);
  if (hasNews) hear();
  return result;
}

function enterWithTexts(target: u64, s: Signature): u64 {
  depth++;
  const result = callForeign(target, words, s.how);
  depth--;
  if (hasNews) hear();
  return result;
}

function callWith(target: u64, s: Signature, args: Args): JS {
  const result = putNumbers(s, args) ? enter(target, s) : (putAnything(s, args), enterWithTexts(target, s));
  return s.result === Type.F64 ? floatOf(result) : toValue(s.result, result);
}

const isWide = (type: u8): boolean => type === Type.I64 || type === Type.U64 || type === Type.I64Fast || type === Type.U64Fast;

function taking(type: u8): Passed {
  if (type === Type.I32 || type === Type.U32 || type === Type.F64) return type === Type.F64 ? Passed.Real : Passed.Int;
  return isWide(type) ? Passed.Whole : isPointer(type) ? Passed.WholeOrPlace : type === Type.Buffer ? Passed.Place : Passed.Otherwise;
}

const giving = (type: u8): Passed =>
  type <= Type.I32 ? Passed.Int : type === Type.U32 || isFloat(type) ? Passed.Real : type === Type.Void ? Passed.Nothing : Passed.Otherwise;

/** `rdi` is called with the words at `rsi`. Ahead of it the registers for floats are loaded, from the last on. */
const WITH_WORDS = "56 4989fb 488b3e 488b5610 488b4e18 4c8b4620 4c8b4e28 488b7608 b008 41ffd3 59";
/** By type: what puts the result in the first word as plaits want it */
const FOR_PLAITS = "0fbec0488901 0fbec0488901 0fb6c0488901 0fbfc0488901 0fb7c0488901 488901 89c0f2480f2ac0f20f1101 488901 488901 f20f1101 f30f5ac0f20f1101 488901".split(" ");
const WITH_WORDS_ON_ARM64 = "e17bbfa9 e90300aa 241442a9 220c41a9 200440a9 20013fd6 e17bc1a8";
const FOR_PLAITS_ON_ARM64 = "001c0013200000f9 001c0013200000f9 001c0053200000f9 003c0013200000f9 003c0053200000f9 200000f9 0000631e200000fd 200000f9 200000f9 200000fd 00c0221e200000fd 200000f9".split(" ");
let ways: u64 | null = null;

function putCode(at: u64, text: string): void {
  const digits = text.replaceAll(" ", "");
  for (let i = 0; i < digits.length; i += 2) foreignView(at, PAGE)[i >> 1] = parseInt(digits.slice(i, i + 2), 16) & 255;
}

/** Of a page. Who may not run what he has written may still run what is in a file. */
function makeCodeOf(at: u64): boolean {
  if (call(libc("mprotect"), at, u64(PAGE), 5n) === 0n) return true;
  const made = sys.newMemoryFile(Path.of("ffi")!, 1);
  if (typeof made === "number") return false;
  using fd = made;
  Disk.writeAll(fd, foreignView(at, PAGE));
  return call(libc("mmap"), at, u64(PAGE), 5n, 0x12n, u64(fd.number)) === at;
}

function newWays(): u64 {
  const at = call(libc("mmap"), 0n, u64(PAGE), 3n, 0x22n, 0xffffffffffffffffn);
  if (at >> 48n !== 0n) return 0n;
  const load = (n: int): string => (isArm64() ? `2${n}${((FLOATS + n) * 4).toString(16)}40fd` : "f30f7e" + (0x46 + n * 8).toString(16) + ((FLOATS + n) * 8).toString(16));
  const [first, end] = [[7, 6, 5, 4, 3, 2, 1, 0].map(load).join("") + (isArm64() ? WITH_WORDS_ON_ARM64 : WITH_WORDS), isArm64() ? "c0035fd6" : "c3"];
  (isArm64() ? FOR_PLAITS_ON_ARM64 : FOR_PLAITS).forEach((last, type) => putCode(at + u64(type * 128), first + last + end));
  return makeCodeOf(at) ? at : 0n;
}

const BITS: i8[] = [-8, -8, 8, -16, 16, -32, 32, 0, 0, 0, 0, 1];

class InPlaits extends Direct {
  private way: u64 = 0n;

  constructor(
    private readonly name: string,
    private target: u64,
    private readonly s: Signature,
  ) {
    super(s.places.slice(), s.types.map<Passed>(taking), giving(s.result), s.isBrief, BITS.at(s.result) ?? 0);
    this.findWay();
    this.isLeaf = this.way !== 0n && target !== 0n;
    this.isOfReals = s.result === Type.F64 && s.types.length > 0 && s.types.length <= 2 && s.types.every(type => type === Type.F64);
  }

  private findWay(): void {
    const start = (ways ??= newWays());
    if (start !== 0n) this.way = start + u64(Math.min(this.s.result, Type.Bool) * 128 + (8 - Math.min(this.s.types.filter(isFloat).length, 8)) * (isArm64() ? 4 : 5));
  }

  put(i: u16, v: JS): boolean {
    const type = this.s.types[i];
    if (v instanceof JSBigInt && type > Type.U32 && !isFloat(type) && type !== Type.Bool && type < Type.NapiEnv) {
      words[this.places[i]] = v.low64();
      return true;
    }
    if (typeof v === "number" ? type >= Type.Buffer : !(v instanceof E.BufferView && (isPointer(type) || type >= Type.Buffer))) return false;
    words[this.places[i]] = toWord(type, v);
    return true;
  }

  result(): JS {
    return this.resultOf(words[0]);
  }

  resultOf(word: u64): JS {
    const type = this.s.result;
    if (type === Type.Pointer && wrapU64(word - 1n) < SAFE) return Number(word & SAFE);
    return word < 0x80000000n && type >= Type.I64Fast && type <= Type.U64Fast ? int(word & 0x7fffffffn) : toValue(type, word);
  }

  close(): void {
    this.target = this.way = 0n;
    this.isLeaf = false;
  }

  private refuse(): never {
    "use cold";
    return E.throwType(`bun:ffi: cannot call '${this.name}' because its library was closed`);
  }

  call(args: Args): JS {
    return this.target === 0n ? this.refuse() : callWith(this.target, this.s, args);
  }

  enterWith(a: u64, b: u64): u64 {
    if (this.target === 0n) this.refuse();
    const result = callForeignWith(this.target, a, b, words[2], words[3]);
    if (hasNews) hear();
    return result;
  }

  enter(): void {
    if (this.way === 0n) return this.enterWithoutWay();
    callForeignWith(this.way, this.target, addressOfElement(words, 0), 0n, 0n);
    if (hasNews) hear();
  }

  enterLeafWith(a: u64, b: u64): u64 {
    return callWords(this.target, a, b, words[2], words[3]);
  }

  enterLeafWithReals(a: u64, b: u64): u64 {
    return callReals(this.target, a, b);
  }

  enterLeaf(): void {
    callWords(this.way, this.target, addressOfElement(words, 0), 0n, 0n);
  }

  private enterWithoutWay(): void {
    "use cold";
    if (this.target === 0n) this.refuse();
    const [result, type] = [enter(this.target, this.s), this.s.result];
    const low = int(result & 0xffffffffn);
    if (type < Type.I32) words[0] = narrowed(type, low | 0);
    else words[0] = type === Type.U32 ? bitsOf(low) : type === Type.F32 ? bitsOf(floatOf32(low)) : result;
  }
}

function newFunction(args: Args): JS {
  const s = signatureFrom(args.at(1), args.at(2), "bun:ffi: unsupported signature");
  const owner = args.at(4);
  return functionAt(text(args.at(0), "name"), s, addressIn(args.at(3)), owner instanceof Closable ? owner : null);
}

function functionAt(name: string, s: Signature, target: u64, owner: Closable | null = null): JS {
  const it = new InPlaits(name, target, s);
  const f = E.newNative(name, s.types.length & 63, (self, given) => it.call(given));
  if (s.onStack === 0) markForeign(f, it);
  s.runsGetters = owner === null;
  owner?.functions.push(it);
  f.append("ptr", toValue(Type.Pointer, target), 0);
  f.append("native", f, 0);
  return f;
}

// ── callbacks ──

const ENTRIES = 248;
/** Saves the registers of the arguments, calls `r10[2](r10[0], registers, stack, r10[1])` and returns the result both ways. */
const COMMON =
  "55 4889e5 4883ec70 48893c24 4889742408 4889542410 48894c2418 4c89442420 4c894c2428 f20f11442430 f20f114c2438 f20f11542440 f20f115c2448 " +
  "f20f11642450 f20f116c2458 f20f11742460 f20f117c2468 498b3a 4889e6 488d5510 498b4a08 41ff5210 66480f6ec0 c9 c3";
/** With `x9` */
const COMMON_ON_ARM64: u32[] = [
  0xa9bf1fe6, 0xa9b87bfd, 0x910003fd, 0xa90107e0, 0xa9020fe2, 0xa90317e4, 0x6d0407e0, 0x6d050fe2, 0x6d0617e4, 0x6d071fe6, 0xa9400d20, 0xf9400929,
  0x910043e1, 0x910203e2, 0xd63f0120, 0x9e670000, 0xa8c97bfd, 0xd65f03c0,
];
const pages: u64[] = [];
const callbacks: (Answerer | null)[] = [];
const unused: u32[] = [];

/** A page of code, and two with what each entry finds in `r10` */
function newPage(): u64 {
  const at = call(libc("mmap"), 0n, u64(3 * PAGE), 3n, 0x22n, 0xffffffffffffffffn);
  if (at >> 48n !== 0n) E.throwRange("Out of memory");
  (isArm64() ? writeForArm64 : writeForX64)(at);
  if (!makeCodeOf(at)) E.throwType("bun:ffi: this process cannot create executable memory");
  return at;
}

function writeForArm64(at: u64): void {
  const code = foreignView(at, PAGE);
  COMMON_ON_ARM64.forEach((word, i) => store32(code, i * 4, word));
  for (let i = 0, e = 128; i < ENTRIES; i++, e += 16) {
    store32(code, e, 0x10000009 | ((PAGE + i * 32 - e) << 3));
    store32(code, e + 4, 0x18000000 - ((e + 4) >> 2));
  }
}

function writeForX64(at: u64): void {
  const code = foreignView(at, PAGE);
  putCode(at, COMMON);
  for (let i = 0, e = 128; i < ENTRIES; i++, e += 16) {
    code.set([0x4c, 0x8d, 0x15], e);
    store32(code, e + 3, (PAGE + i * 32 - (e + 7)) >>> 0);
    code[e + 7] = 0xe9;
    store32(code, e + 8, (0 - (e + 12)) >>> 0);
  }
}

class Answerer {
  /** Until it is closed */
  kept: JSObject | null = null;

  constructor(
    private readonly f: JS,
    private readonly s: Signature,
  ) {}

  run(registers: u64, stack: u64): u64 {
    const { types, places, result } = this.s;
    const wordAt = (place: u8): u64 => load64(foreignView(wrapU64(place < STACK ? registers + u64(place * 8) : stack + u64((place - STACK) * 8)), 8), 0);
    const value = E.callWith(this.f, undefined, types.map<JS>((type, i) => toValue(type, wordAt(places[i]))));
    return result === Type.Void ? 0n : toWord(result, simplified(result, value));
  }
}

class Callback extends Loose {
  isClosed = false;

  constructor(
    readonly address: u64,
    readonly answerer: Answerer,
  ) {
    super(realm.objectShape);
  }
}

function answer(who: u64, registers: u64, stack: u64): u64 {
  const to = callbacks.at(int(who & 0xffffffffn)) ?? null;
  if (to === null || thrown !== EMPTY) return 0n;
  depth++;
  const result = E.attempt<u64>(
    () => to.run(registers, stack),
    e => ((thrown = e), (hasNews = true), 0n),
  );
  depth--;
  return result;
}

class Delivery extends Task {
  run(): void {
    mail?.deliver();
  }
}

/** The calls of callbacks that wait for the loop */
class Mail extends Alarm {
  readonly box: u64 = call(libc("calloc"), 2n, 8n);
  private readonly bell = handleOf(sys.newEvent(0, 0o4000), "eventfd") as Handle;
  private readonly free: u64 = libc("free");
  private isDue = false;

  constructor() {
    super();
    const forWriters = sys.duplicate(this.bell.waiting.descriptor()!.number, 1030, 3);
    store64(foreignView(this.box, 16), 8, wordOf(typeof forWriters === "number" ? -1 : forWriters.release()));
    this.bell.waiting.reference(false);
    this.bell.waiting.once(false, this);
  }

  look(): void {
    if (this.isDue || atomicLoad(foreignView(this.box, 8), 0, 3) === 0n) return;
    this.isDue = true;
    soon(new Delivery());
  }

  ring(): void {
    sys.read(this.bell.waiting.descriptor()!, new Uint8Array(8));
    this.bell.waiting.once(false, this);
    this.deliver();
  }

  deliver(): void {
    const calls: u64[] = [];
    this.isDue = false;
    for (let at = atomicExchange(foreignView(this.box, 8), 0, 3, 0n); at !== 0n; at = load64(foreignView(at, 8), 0)) calls.push(at);
    for (const at of calls.reverse()) {
      const to = callbacks.at(load32(foreignView(at, 16), 8)) ?? null;
      E.attempt(
        () => void to?.run(wrapU64(at + 16n), wrapU64(at + 128n)),
        e => E.host.report(e),
      );
      call(this.free, at);
    }
  }
}

let mail: Mail | null = null;

function newCallback(args: Args): JS {
  const s = signatureFrom(args.at(1), args.at(2), "bun:ffi: unsupported callback signature");
  const isForLater = args.at(3) === true;
  openWayBack();
  const number = unused.pop() ?? callbacks.push(null) - 1;
  while (pages.length * ENTRIES <= number) pages.push(newPage());
  const page = pages[Math.trunc(number / ENTRIES)];
  const extra = isForLater ? (mail ??= new Mail()).box : foreignPlace(3);
  hasNews ||= isForLater;
  const data = foreignView(wrapU64(page + u64(PAGE + (number % ENTRIES) * 32)), 24);
  store64(data, 0, u64(number) | wrapU64(u64(s.onStack) << 32n));
  store64(data, 8, extra);
  store64(data, 16, foreignPlace(isForLater ? 2 : 1));
  const answerer = (callbacks[number] = new Answerer(args.at(0), s));
  const made = new Callback(wrapU64(page + u64(128 + (number % ENTRIES) * 16)), answerer);
  answerer.kept = made;
  made.append("ptr", Number(made.address), 0);
  made.append("threadsafe", isForLater, 0);
  whenCollected(made, () => {
    callbacks[number] = null;
    if (!isForLater) unused.push(number);
  });
  return made;
}

/** Whether it is one */
function closeCallback(v: JS): boolean {
  if (!(v instanceof Callback) || v.isClosed) return v instanceof Callback;
  v.isClosed = true;
  v.answerer.kept = null;
  const slot = v.shape.find("ptr");
  v.setFlags(slot, P.Writable);
  v.overwrite(slot, null);
  v.setFlags(slot, 0);
  return true;
}

// ── memory ──

class ForeignBlock extends Block {
  isOurs(): boolean {
    return false;
  }

  staysIfPinned(): boolean {
    return false;
  }

  readonly token: JSObject = new Loose(E.NO_SHAPE);

  take(): Uint8Array {
    const copy = this.bytes.slice();
    if (this.lent === 0) forgetForeign(super.take());
    return copy;
  }
}

/** `release(a, b)` is called when it is collected. */
function blockAt(address: u64, length: int, release: u64, a: u64, b: u64): Block {
  if (length > 4294967296) E.throwRange("Out of memory");
  const block = new ForeignBlock(foreignBytes(address, length), length, -1);
  block.isForeign = true;
  if (release !== 0n) whenCollected(block.token, () => void call(release, a, b));
  return block;
}

function moved(address: u64, by: number): u64 {
  const size = Math.abs(by) < 9223372036854775808 ? wholeOf(Math.abs(by)) : 0x8000000000000000n;
  if (!(by >= 0)) return size < address ? address - size : 0n;
  return size < 0xffffffffffffffffn - address ? address + size : 0xffffffffffffffffn;
}

const isAddress = (v: JS): boolean => v instanceof JSBigInt && !v.isNegative && v.bitLength() <= 64;
const isPoisoned = (address: u64): boolean => address === 0xdeadbeefn || address === 0xaaaaaaaan;
const ZERO = "ptr cannot be zero, that would segfault Bun :(";
const POISONED = "ptr to invalid memory, that would segfault Bun :(";

function startIn(v: JS, offset: JS): u64 {
  if (typeof v === "number" && v >= 2 ** 33 && v < 2 ** 53 && heldAsInt32(offset)) return wrapU64(wrapI64(cut(v) + BigInt(offset)));
  if (v instanceof JSBigInt && !isAddress(v)) refuse("ptr is out of range.");
  if (!(v instanceof JSBigInt) && (typeof v !== "number" || v < 0 || v > 18446744073709551616)) refuse("ptr must be a number.");
  if (addressIn(v) === 0n) refuse(ZERO);
  if (offset != null && typeof offset !== "number") refuse("Expected number for byteOffset");
  const address = moved(addressIn(v), offset ?? 0);
  if (address === 0n) refuse(ZERO);
  if (!Number.isFinite(offset ?? 0)) refuse("ptr must be a finite number.");
  return isPoisoned(address) ? refuse(POISONED) : address;
}

function lengthIn(address: u64, length: JS): usize {
  if (heldAsInt32(length) && length > 0) return length;
  if (length == null) return lengthAt(address);
  if (typeof length !== "number") refuse("length must be a number.");
  if (!(length >= 1)) refuse("length must be > 0. This usually means a bug in your code.");
  if (length >= 72057594037927936) refuse("length exceeds max addressable memory. This usually means a bug in your code.");
  return 0 + (Math.min(Math.trunc(length), 9007199254740991) as usize);
}

function blockFrom(args: Args): Block {
  const address = startIn(args.at(0), args.at(1));
  const length = lengthIn(address, args.at(2));
  const pointer = (v: JS): u64 => (typeof v === "number" || isAddress(v) ? addressIn(v) : 0n);
  const release = args.at(args.length > 4 ? 4 : 3);
  const context = args.length > 4 && pointer(release) !== 0n ? args.at(3) : undefined;
  if (release != null && pointer(release) === 0n) refuse("Expected callback to be a C pointer (number or BigInt)");
  if (context != null && pointer(context) === 0n) refuse("Expected user data to be a C pointer (number or BigInt)");
  return blockAt(address, length, pointer(release), address, pointer(context));
}

function kindOf(v: JS): int {
  if (v instanceof JSObject) return v instanceof E.JSArray ? 48 : v instanceof E.JSFunction ? 37 : 35;
  return typeof v === "string" ? 2 : v instanceof JSBigInt ? 3 : v instanceof E.JSSymbol ? 4 : 0;
}

/** It returns its errors. */
function ptr(args: Args): JS {
  const [v, offset] = [args.at(0), args.at(1)];
  if (args.length === 0) return null;
  if (!isBuffer(v)) return typeError("Expected ArrayBufferView but received JSType(" + kindOf(v) + ")");
  const bytes = bytesOf(v, "");
  if (bytes.length === 0) return typeError("ArrayBufferView must have a length > 0. A pointer to empty memory doesn't work");
  if (offset == null) return addressOf(bytes);
  if (typeof offset !== "number") return typeError("Expected number for byteOffset");
  if (Math.trunc(offset) > bytes.length) return typeError("byteOffset out of bounds");
  const address = moved(u64(addressOf(bytes)), offset);
  return address === 0n ? typeError("Pointer must not be 0") : isPoisoned(address) ? typeError(POISONED) : Number(address);
}

function wordAt(address: u64, size: u8): u64 {
  const bytes = foreignView(address, 8);
  return size === 1 ? u64(bytes[0]) : size === 2 ? u64(load16(bytes, 0)) : size === 4 ? u64(load32(bytes, 0)) : load64(bytes, 0);
}

class Reader extends Reading {
  constructor(
    private readonly size: u8,
    private readonly type: u8,
  ) {
    super(BITS.at(type) ?? 0);
  }

  wordAt(address: u64): u64 {
    return wordAt(address, this.size);
  }

  realAt(address: u64): number {
    const word = wordAt(address, this.size);
    return this.type === Type.F64 ? floatOf(word) : this.type === Type.F32 ? floatOf32(int(word & 0xffffffffn)) : Number(word);
  }
}

function readers(): JSObject {
  const all = new Loose(realm.objectShape);
  const reader = (name: Atom, size: u8, convert: Own<(w: u64) => JS>): void =>
    expose(all, name, 2, (self, args) => {
      const [v, offset] = [args.at(0), args.at(1)];
      if (typeof v !== "number" && !(isAddress(v) && addressIn(v) !== 0n)) refuse("Expected a pointer");
      if (offset != null && typeof offset !== "number") refuse("Expected number for byteOffset");
      if (!Number.isFinite(offset ?? 0)) refuse("byteOffset must be a finite number");
      const address = moved(addressIn(v), offset ?? 0);
      if (address === 0n) refuse(ZERO);
      return convert(wordAt(address, size));
    });
  const inPlaits = (name: Atom, size: u8, type: u8): void => markForeign(all.getProp(name) as E.NativeFunction, new Reader(size, type));
  reader("u8", 1, w => toValue(Type.U8, w));
  reader("u16", 2, w => toValue(Type.U16, w));
  reader("u32", 4, w => toValue(Type.U32, w));
  reader("ptr", 8, w => Number(w));
  reader("i8", 1, w => toValue(Type.I8, w));
  reader("i16", 2, w => toValue(Type.I16, w));
  reader("i32", 4, w => toValue(Type.I32, w));
  reader("i64", 8, w => toValue(Type.I64, w));
  reader("u64", 8, w => toValue(Type.U64, w));
  reader("intptr", 8, w => E.bigFromI64(w).toNumber());
  reader("f32", 4, w => toValue(Type.F32, w));
  reader("f64", 8, w => toValue(Type.F64, w));
  inPlaits("u8", 1, Type.U8), inPlaits("u16", 2, Type.U16), inPlaits("u32", 4, Type.U32), inPlaits("ptr", 8, Type.Pointer);
  inPlaits("i8", 1, Type.I8), inPlaits("i16", 2, Type.I16), inPlaits("i32", 4, Type.I32), inPlaits("f32", 4, Type.F32), inPlaits("f64", 8, Type.F64);
  return all;
}

function mmap(given: string, flags: i32, most: number, offset: number): JS {
  const path = fromEntered(given), inside = isInside(path) ? dataAt(path)?.bytes : undefined;
  if (isInside(path) && heldAt(path) === Held.Directory) return succeeded(-21, "open", path);
  if (inside !== undefined) {
    const from = Math.min(offset, inside.length) as usize, to = Math.min(from + most, inside.length) as usize;
    return from === to ? succeeded(-22, "mmap") : newUint8Array(inside.slice(from, to));
  }
  const opened = Disk.open(path, 2, 0);
  if (typeof opened === "number") return succeeded(opened, "open", path);
  using fd = opened;
  const size = 0 + (Math.min(Math.max((FileFacts.of(fd)?.size ?? 0) - offset, 0), most) as usize);
  if (size > 4294967296) E.throwRange("Out of memory");
  if (size === 0) return succeeded(-22, "mmap");
  const before = addressIn(offset) & u64(PAGE - 1);
  const errno = call(libc("__errno_location"), 0n);
  const at = call(libc("mmap"), 0n, u64(size) + before, 3n, wordOf(flags), u64(fd.number), addressIn(offset) - before);
  if (at >> 48n !== 0n) return succeeded(0 - (load32(foreignView(errno, 4), 0) & 4095), "mmap");
  return E.newBytes(blockAt(at + before, size, libc("munmap"), at, u64(size) + before));
}

/** The handle, or what is wrong */
function openLibrary(path: string, how: u64 = 1n): JS {
  // Looking them up later would free the message.
  for (const name of ["dlerror", "strlen"]) libc(name);
  const library = call(libc("dlopen"), addressOfText(path), how);
  return library !== 0n ? E.bigFromU64(library) : toValue(Type.Text, call(libc("dlerror"), 0n));
}

/** Few want the names that are for addons. The loader tells before it runs anything. */
function openForScript(path: string): JS {
  putOffNames();
  const library = openLibrary(path, AT_ONCE);
  if (library instanceof JSBigInt || !E.toStr(library).includes("undefined symbol: ")) return library;
  offerNames();
  return openLibrary(path);
}

function symbolForScript(library: u64, name: string): u64 {
  const found = symbolIn(library, name);
  if (found !== 0n) return found;
  offerNames();
  return symbolIn(library, name);
}

// ── C files ──

/** By `ValueType` */
const TYPES_OF_C: u8[] = [13, 11, 1, 2, 3, 4, 5, 6, 15, 16, 10, 9, 12, 14, 18, 19, 12];
const CALLBACK = "poq";
const AT_ONCE = 2n;
const IF_LOADED = 6n;
const FOR_ALL = 0x102n;

function whyNot(letters: string): string {
  const other = " a struct, a union, a long double or a 128-bit integer";
  if (letters.endsWith(".")) return "it takes a variable number of arguments";
  if (letters.length > 33) return "it has more than 32 parameters";
  if (letters.includes("r")) return (letters.startsWith("r") ? "it returns" : "it takes") + other;
  if (letters.startsWith("o")) return "it returns a napi_env";
  return letters.includes("q", 1) && letters !== CALLBACK ? "it takes a napi_callback_info, and is not a napi_callback" : "";
}

/** The script does not pass the environment. */
function functionWithEnv(name: string, s: Signature, target: u64, env: EnvOfFile): JS {
  const convert = s.result === Type.NapiValue ? null : (word: u64): JS => toValue(s.result, word);
  return E.newNative(name, s.types.filter(type => type !== Type.NapiEnv).length & 63, (self, args) => {
    let next = 0;
    const plain = s.types.map<JS>(type => (type === Type.NapiEnv ? null : type === Type.NapiValue ? args.at(next++) : simplified(type, args.at(next++))));
    return env.inScope(handleOf => {
      if (depth === 0 && texts.length > 64) texts = [];
      s.types.forEach((type, i) => {
        words[s.places[i]] = type === Type.NapiEnv ? env.address : type === Type.NapiValue ? handleOf(plain[i]) : toWord(type, plain[i]);
      });
      return enterWithTexts(target, s);
    }, convert);
  });
}

function fromMemory(compiled: Compiled): JS {
  const loaded = openLibrary("/$bun/c/" + compiled.name, IF_LOADED);
  return loaded instanceof JSBigInt ? loaded : copyOf(compiled, compiled.name);
}

function copyOf(compiled: Compiled, name: string): JS {
  const made = sys.newMemoryFile(Path.of("c")!, 1);
  if (typeof made === "number") return errorOf(made, "memfd_create", "").message;
  using fd = made;
  Disk.writeAll(fd, compiled.bytes);
  // The loader takes a path that it has seen for the same library, so the path spells the name.
  const spelled = name.split("").map(digit => "./" + "/".repeat(parseInt(digit, 16) & 15));
  return openLibrary("/proc/self/fd/" + spelled.join("") + "./" + fd.number, AT_ONCE);
}

const askSystem = (what: u64, a: u64, b: u64 = 0n, c: u64 = 0n, d: u64 = 0n): u64 => call(libc("syscall"), what, a, b, c, d);
const hasFailed = (result: u64): boolean => result >> 47n !== 0n;

class InCommon extends Common {
  private readonly time = new Uint8Array(16);

  constructor(
    private readonly at: u64,
    base: u64,
    processors: int,
    /** It cannot be sealed while somebody can write to it. */
    private readonly file: u64,
    private readonly parent: int,
    /** What answers in this process, or zero */
    private readonly answerer: u64 = 0n,
  ) {
    super(base, processors);
  }

  get bytes(): View<Uint8Array> {
    return foreignView(this.at, BYTES_IN_COMMON);
  }

  wait(word: u32, value: u32, ms: int): void {
    store64(this.time, 8, u64(ms) * 1000000n);
    askSystem(202n, this.at + u64(word), 0n, u64(value), u64(addressOf(this.time)));
  }

  wake(word: u32): void {
    askSystem(202n, this.at + u64(word), 1n, 0x7fffffffn);
  }

  hold(word: u32): void {
    const [head, entry] = [this.at + u64(word + 8), this.at + u64(word + 32)];
    store32(this.bytes, word, int(askSystem(186n, 0n) & 0x3fffffffn));
    [entry, wrapU64(-32n), 0n, head].forEach((it, i) => store64(this.bytes, word + 8 + i * 8, it));
    askSystem(273n, head, 24n);
  }

  isAlone(hasBegun: boolean): boolean {
    return hasBegun ? askSystem(72n, this.file, 1033n, 8n) === 0n : sys.parentNumber() !== this.parent;
  }

  answer(question: u32): u64 | null {
    return this.answerer === 0n ? null : call(this.answerer, this.base, u64(question));
  }
}

function processors(): int {
  const mask = new Uint8Array(128);
  askSystem(204n, 0n, 128n, u64(addressOf(mask)));
  let count = 0;
  for (let at = 0; at < 128; at += 8) count += popcount64(load64(mask, at));
  return count;
}

/** Two files, the addresses at which the program finds the first, and how this process gets at it */
class Room {
  readonly files: u64[];
  readonly base: u64 = (1n << 44n) + (u64(Math.floor(Math.random() * 2 ** 23)) << 21n);
  readonly isMade: boolean;

  /** `flags`: 1 if another program does not get them */
  constructor(flags: u64) {
    this.files = [BYTES_IN_COMMON, 4096].map(() => askSystem(319n, addressOfText("c"), 2n | flags));
    this.isMade = this.files.every((it, i) => !hasFailed(it) && askSystem(77n, it, u64(i === 0 ? BYTES_IN_COMMON : 4096)) === 0n);
  }

  close(): void {
    for (const it of this.files) askSystem(3n, it);
  }
}

const mapToWrite = (file: u64): u64 => call(libc("mmap"), 0n, u64(BYTES_IN_COMMON), 3n, 0x4001n, file);

class LiveHere extends Live {
  /** Of the launcher */
  start: u64 = 0n;

  private open(launcher: Compiled, how: u64): boolean {
    const library = this.start !== 0n ? null : openLibrary(how === IF_LOADED ? "/$bun/c/" + launcher.name : launcher.file, how);
    if (library instanceof JSBigInt) this.start = load64(foreignView(library.low64(), 8), 0);
    return this.start !== 0n;
  }

  private at(launcher: Compiled, name: string): u64 {
    return this.start + u64(launcher.export(name)!.place);
  }

  all(launcher: Compiled): [u64, string][] {
    const all: [u64, string][] = [];
    let base = this.open(launcher, IF_LOADED) ? call(this.at(launcher, "live_latest"), 0n) : 0n;
    for (; base !== 0n; base = load64(foreignView(base + u64(AT_FORMER), 8), 0))
      all.push([base, textAt(base + u64(AT_DESCRIPTION + 4), load32(foreignView(base + u64(AT_DESCRIPTION), 4), 0))]);
    return all;
  }

  add(launcher: Compiled, compile: (common: Common) => boolean): u64 {
    if (!this.open(launcher, AT_ONCE)) return 0n;
    const room = new Room(1n);
    const [memory, other] = room.files;
    const [from, size] = [room.base - 4096n, u64(BYTES_IN_COMMON + 4096)];
    const isFree = call(libc("mmap"), from, size, 0n, 0x104022n, 0xffffffffffffffffn) === from && askSystem(11n, from, size) === 0n;
    const at = room.isMade && isFree ? mapToWrite(memory) : 0xffffffffffffffffn;
    const isAdded =
      !hasFailed(at) &&
      (call(this.at(launcher, "live_open"), room.base, memory, other) & 1n) !== 0n &&
      compile(new InCommon(at, room.base, processors(), other, 0, this.at(launcher, "live_answer"))) &&
      (call(this.at(launcher, "live_complete"), room.base, memory) & 1n) !== 0n;
    if (!hasFailed(at)) askSystem(11n, at, u64(BYTES_IN_COMMON));
    if (isAdded) return call(this.at(launcher, "live_note"), room.base, memory, other), room.base;
    if (isFree) askSystem(11n, from, size);
    room.close();
    return 0n;
  }
}

const live = new LiveHere();

class Loaded {
  private readonly base: u64;
  private env: EnvOfFile | null = null;

  constructor(
    private readonly path: string,
    private readonly compiled: Compiled,
    /** Or the function that starts it, if it is in none */
    private readonly library: u64,
  ) {
    this.base = compiled.base || load64(foreignView(library, 8), 0);
  }

  private at(place: int): u64 {
    return wrapU64(this.base + u64(place));
  }

  private ownEnv(): EnvOfFile {
    const version = this.compiled.export("node_api_module_get_api_version_v1");
    return (this.env ??= new EnvOfFile(this.path, version === null ? 0n : this.at(version.place)));
  }

  private functionFor({ name, place, letters, usesNapi }: Export): JS {
    const why = whyNot(letters);
    const refuse: E.Native = () => E.throwType("This C function cannot be called from JavaScript yet, because " + why);
    if (why !== "") return E.newNative(name, (letters.replace(".", "").length - 1) & 63, refuse);
    if (letters === CALLBACK) return this.ownEnv().callback(name, this.at(place));
    const [result, ...types] = letters.split("").map<u8>(letter => TYPES_OF_C[letter.charCodeAt(0) - 97]);
    const s = new Signature(types, result);
    return usesNapi ? functionWithEnv(name, s, this.at(place), this.ownEnv()) : functionAt(name, s, this.at(place));
  }

  /** One follows the other, and they stay. */
  private argumentsOf(all: string[]): u64 {
    const [bytes, ahead] = [utf8(all.join("\0") + "\0"), (all.length + 1) * 8];
    const at = call(libc("calloc"), u64(ahead + bytes.length), 1n);
    const room = foreignView(at, ahead + bytes.length);
    room.set(bytes, ahead);
    for (let i = 0, next = 0; i < all.length; i++, next = bytes.indexOf(0, next) + 1) store64(room, i * 8, wrapU64(at + u64(ahead + next)));
    return at;
  }

  /** `line` has the name of the program and its arguments, if it is one. */
  evaluate(exports: JSObject, line: string[] | null, reloads: int, setCode: (code: u8) => void): JS {
    const [toImport, toRun, isOpen] = [this.compiled.toImport, this.compiled.toRun, this.compiled.isOpen];
    const found = line === null || !isMainThread ? null : this.compiled.export("main");
    const main = found !== null && call(this.at(toRun), 0n, u64(reloads)) !== 0n ? found : null;
    const [count, list] = main === null ? [0n, 0n] : [u64(line!.length), this.argumentsOf(line!)];
    let result = 0n;
    const start = (): void => void (result = main === null ? call(this.at(toImport), 0n) : call(this.at(toRun), main.usesNapi ? 1n : 2n, count, list));
    if (this.compiled.base !== 0n) call(this.library, this.base);
    else if (!isOpen) start();
    const registered: u64[] = isOpen ? registeredBy(this.library, start) : [];
    const initialize = this.compiled.export("napi_register_module_v1");
    const isAddon = initialize !== null || registered.length > 0;
    for (const each of isAddon ? [] : this.compiled.exports) exports.create(E.keyOfString(each.name), this.functionFor(each));
    if (main?.usesNapi === true) {
      const status = E.callWith(this.functionFor(main), undefined, [Number(count), Number(list), Number(result), Number(list + count * 8n)]);
      result = typeof status === "number" ? wholeOf(status) : 0n;
    }
    if (main !== null && (result & 255n) !== 0n) setCode(int(result & 255n));
    if (!isAddon) return exports;
    return registered.length > 0 ? executeAll(registered, this.library) : this.ownEnv().initialize(this.at(initialize!.place));
  }
}

function load(path: string, compiled: Compiled): Loaded | string {
  if (compiled.base !== 0n) return new Loaded(path, compiled, live.start + u64(compiled.toImport));
  if (compiled.isOpen || !isMainThread) offerNames();
  const here = dirname(path.startsWith("/$bunfs/") ? pathOfProgram() : path) + "/";
  const lacking = compiled.beside.filter(name => ![here + name, name].some(each => openLibrary(each, FOR_ALL) instanceof JSBigInt));
  const fromFile = compiled.file === "" ? null : openLibrary(compiled.file, AT_ONCE);
  const library = fromFile instanceof JSBigInt ? fromFile : fromMemory(compiled);
  if (library instanceof JSBigInt) return new Loaded(path, compiled, library.low64());
  const wrong = E.toStr(fromFile ?? library);
  const missing = wrong.indexOf("undefined symbol: ");
  const names = lacking.map(name => (name.startsWith("lib") && name.endsWith(".so") ? name.slice(3, -3) : name));
  return missing < 0 ? wrong : `undefined symbol "${wrong.slice(missing + 18)}"` + names.map(it => `; could not load the library "${it}"`).join("");
}

function expectForeign(): void {
  contact();
  if (!mayBeForeign() || E.foresight.isWanted) E.throwType("bun:ffi: this build of Bun does not call native functions");
}

/** PR_GET_MDWE */
export function deniesCode(): boolean {
  expectForeign();
  return (call(libc("prctl"), 66n) & 0x80000001n) === 1n;
}

function expectC(): void {
  expectForeign();
  if (filesOfC.areLoaded) return;
  for (const name of ["stdout", "stderr"]) call(libc("setvbuf"), load64(foreignView(libc(name), 8), 0), 0n, 2n, 0n);
  for (const signal of [13n, 25n]) call(libc("signal"), signal, 1n);
  filesOfC.areLoaded = true;
}

/** What `cc` has made. The addresses are its properties. */
class Closable extends Loose {
  readonly functions: InPlaits[] = [];

  constructor(
    private readonly compiled: Compiled,
    base: u64,
    private readonly library: u64,
    /** For `__cxa_finalize` */
    private readonly handle: u64,
  ) {
    super(E.rootShape(null));
    for (const { name, place } of compiled.exports) this.create(E.keyOfString(name.slice(1)), toValue(Type.Pointer, wrapU64(base + u64(place))));
  }

  close(stays: boolean): void {
    for (const it of this.functions) it.close();
    // A call may return there.
    if (stays || depth > 0 || this.library === 0n) return;
    call(libc("__cxa_finalize"), this.handle);
    // Its handler may stand in front of those of the engine.
    if (indexOf(this.compiled.bytes, utf8("__sigaction"), 0) < 0) call(libc("dlclose"), this.library);
  }
}

let copies = 0;

function ownCopyOf(compiled: Compiled): Closable | string {
  if (compiled.base !== 0n) return call(live.start + u64(compiled.toImport), compiled.base), new Closable(compiled, compiled.base, 0n, 0n);
  for (const isFile of compiled.file === "" ? [false] : [true, false]) {
    const here = addressOfElement(words, 0).toString(16);
    const library = isFile ? openLibrary(compiled.file, AT_ONCE) : copyOf(compiled, compiled.name + here + (copies++).toString(16));
    if (!(library instanceof JSBigInt)) return E.toStr(library);
    const base = load64(foreignView(library.low64(), 8), 0);
    const handle = call(wrapU64(base + u64(compiled.toImport)), 1n);
    if (handle !== 0n) return new Closable(compiled, base, library.low64(), handle);
    call(libc("dlclose"), library.low64());
  }
  return "";
}

function textOfComplaint({ message, path, line, column, lineText }: Complaint): string {
  const from = Math.max(column - 100, 0) | 0;
  return path === "" ? message : `${path}:${line}:${column}: ${message}\n${lineText.slice(from, from + 200).trimEnd()}`;
}

/** What is live is never given back. */
let mayBeLive = 8;

/** The addresses, or what is wrong */
function compileOwn(path: string, request: string): JS {
  expectC();
  if (!hasTools()) return "bun:ffi cc() is not available in this build";
  let wrong = "";
  for (const how of [How.Imported, How.Again]) {
    const compiled = compiledFrom(path, null, how, () => {}, mayBeLive > 0 ? live : null, request);
    if (compiled instanceof Complaint) return textOfComplaint(compiled);
    if (compiled.base !== 0n) mayBeLive--;
    const made = ownCopyOf(compiled);
    if (made instanceof Closable) return made;
    if (compiled.lacks !== null) return textOfComplaint(compiled.lacks);
    wrong = made;
  }
  return wrong;
}

export type Evaluate = (exports: JSObject, line: string[] | null, reloads: int, setCode: (code: u8) => void) => JS;

export function loadC(path: string, contents: Lasting<Uint8Array> | null, watch: (path: string) => void): [Compiled, Evaluate] | Complaint {
  "use gate";
  expectC();
  let wrong = "";
  for (const how of [How.Imported, How.Again]) {
    const compiled = compiledFrom(path, contents, how, watch, live);
    if (compiled instanceof Complaint) return compiled;
    const loaded = load(path, compiled);
    if (loaded instanceof Loaded) return [compiled, (exports, line, reloads, setCode) => loaded.evaluate(exports, line, reloads, setCode)];
    if (compiled.lacks !== null) return compiled.lacks;
    wrong = loaded;
  }
  return new Complaint(wrong);
}

/**
 * Another process goes on in this memory and on this stack, and its number is put at `rsi`. This one runs the program of the first three words at
 * `rdi`, or else ends the other and runs that of the next three.
 */
const CHANGE_PLACES =
  "4989f8 4889f2 bf00011000 31f6 b838000000 0f05 85c0 7f01 c3 4189c1 498b38 498b7008 498b5010 b83b000000 0f05 4489cf be09000000 b83e000000 " +
  "0f05 498b7818 498b7020 498b5028 b83b000000 0f05 bf7e000000 b8e7000000 0f05";

/** Where the collector does not get at it */
function putAside(bytes: Uint8Array): u64 {
  const at = call(libc("malloc"), u64(bytes.length));
  foreignView(at, bytes.length).set(bytes);
  return at;
}

function listAside(items: u64[]): u64 {
  const bytes = new Uint8Array(items.length * 8 + 8);
  items.forEach((it, i) => store64(bytes, i * 8, it));
  return putAside(bytes);
}

function commands(launcher: string, args: string[], forBun: int, room: Room): u64 {
  const text = (it: string): u64 => putAside(utf8(it + "\0"));
  const [variables, given]: u64[][] = [[], args.map<u64>(text)];
  for (let at = load64(foreignView(libc("environ"), 8), 0); load64(foreignView(at, 8), 0) !== 0n; at += 8n) variables.push(load64(foreignView(at, 8), 0));
  return listAside([
    text(launcher),
    listAside(given),
    listAside([...variables, text(`${VARIABLE}=${room.files[0]},${room.files[1]},${room.base},${forBun}`)]),
    given[0],
    listAside(given.filter((_, i) => i !== forBun)),
    listAside([...variables, text(VARIABLE + "=")]),
  ]);
}

/** True in the process that goes on */
function changePlaces(at: u64, room: Room, both: u64): boolean {
  putCode(at + u64(AT_ROOM_TO_START), CHANGE_PLACES);
  const code = call(libc("mmap"), 0n, u64(PAGE), 5n, 2n, room.files[0], u64(AT_ROOM_TO_START));
  if (hasFailed(code)) return false;
  const kept = listAside([wrapU64(~0x4c8n), 0n, 0n, 0n, 0n]);
  askSystem(131n, 0n, kept + 16n);
  askSystem(14n, 2n, kept, kept + 8n, 8n);
  // The system would clear the number of the thread, which the C library keeps.
  askSystem(218n, 0n);
  const result = call(code, both, at + u64(AT_NUMBER));
  askSystem(131n, kept + 16n, 0n);
  askSystem(14n, 2n, kept + 8n, 0n, 8n);
  return result === 0n;
}

function runLive(path: string, launcher: string, args: string[], forBun: int): void {
  const isSingle = libc("__libc_single_threaded");
  if (isSingle === 0n || foreignView(isSingle, 1)[0] === 0) return;
  const [room, program] = [new Room(0n), sys.processNumber()];
  const at = room.isMade ? mapToWrite(room.files[0]) : 0xffffffffffffffffn;
  if (hasFailed(at) || !changePlaces(at, room, commands(launcher, args, forBun, room))) return room.close();
  askSystem(112n, 0n);
  // Who reads what the program writes waits for all that could write.
  const other = askSystem(72n, room.files[1], 1030n, 3n);
  askSystem(436n, 0n, other - 1n);
  askSystem(436n, other + 1n, 0xffffffffn);
  for (let i = 0; i < 3; i++) askSystem(2n, addressOfText("/dev/null"), 2n);
  serve(path, "", false, new InCommon(at, room.base, processors(), other, program));
  process.exit(0);
}

/** `cc --go-on path base processors`, with the files as 3 and 4 */
export function goOnWithC([path, base, count, request]: string[]): int {
  expectForeign();
  const at = mapToWrite(3n);
  if (!hasFailed(at)) serve(path, request, true, new InCommon(at, u64(Number(base)), int(Number(count)), 4n, 0));
  return 0;
}

export function runC(path: string, words: string[]): void {
  contact();
  if (!mayBeForeign() || E.foresight.isWanted) return;
  const told = getenv(VARIABLE);
  if (told !== undefined) call(libc("unsetenv"), addressOfText(VARIABLE));
  runAlone(path, words, told?.split("\n") ?? null, runLive);
}

export function newForeign(): JSObject {
  expectForeign();
  answerWith(answer);
  putOffNames();
  const all = new Loose(E.rootShape(null));
  exposeAddons(all);
  expose(all, "newFunction", 4, (self, args) => newFunction(args));
  expose(all, "newCallback", 4, (self, args) => newCallback(args));
  expose(all, "closeCallback", 1, (self, args) => closeCallback(args.at(0)));
  expose(all, "openLibrary", 1, (self, args) => openForScript(text(args.at(0), "path")));
  expose(all, "closeLibrary", 1, (self, args) => void call(libc("dlclose"), addressIn(args.at(0))));
  expose(all, "compile", 2, (self, args) => (offerNames(), compileOwn(text(args.at(0), "path"), text(args.at(1), "request"))));
  expose(all, "closeOwn", 2, (self, args) => void (args.at(0) as Closable).close(E.toBoolean(args.at(1))));
  expose(all, "symbolIn", 2, (self, args) => toValue(Type.Pointer, symbolForScript(addressIn(args.at(0)), text(args.at(1), "name"))));
  expose(all, "ptr", 1, (self, args) => ptr(args));
  expose(all, "toArrayBuffer", 1, (self, args) => E.newBuffer(blockFrom(args)));
  all.append("CString", new CString(), P.All);
  expose(all, "mmap", 4, (self, args) => mmap(text(args.at(0), "path"), E.toInt32(args.at(1)), E.toNumber(args.at(2)), E.toNumber(args.at(3))));
  all.append("read", readers(), P.All);
  return all;
}
