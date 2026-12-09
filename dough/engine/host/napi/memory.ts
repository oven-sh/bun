"use dough";
// Foreign memory. Nothing here needs the context of an isolate.
import { atomicAdd, atomicExchange, atomicLoad, bitsOf, compareExchange, int, load32, load64, store32, store64, u64, wrapU64 } from "dough";
import { callLeaf, foreignView } from "dough/foreign";

export function at(address: u64, offset: u32): u64 {
  "use inline";
  return wrapU64(address + u64(offset));
}

export function peek(address: u64, offset: u32 = 0): u64 {
  "use inline";
  return load64(foreignView(at(address, offset), 8), 0);
}

export function peek32(address: u64, offset: u32 = 0): u32 {
  "use inline";
  return load32(foreignView(at(address, offset), 4), 0);
}

export function peek8(address: u64, offset: u32 = 0): u8 {
  "use inline";
  return foreignView(at(address, offset), 1)[0];
}

export function poke(address: u64, offset: u32, value: u64): void {
  "use inline";
  store64(foreignView(at(address, offset), 8), 0, value);
}

export function poke32(address: u64, offset: u32, value: u32): void {
  "use inline";
  store32(foreignView(at(address, offset), 4), 0, value);
}

export function poke8(address: u64, offset: u32, value: u8): void {
  "use inline";
  foreignView(at(address, offset), 1)[0] = value;
}

export function latest(address: u64, offset: u32): u64 {
  return atomicLoad(foreignView(at(address, offset), 8), 0, 3);
}

export function swap(address: u64, offset: u32, value: u64): u64 {
  return atomicExchange(foreignView(at(address, offset), 8), 0, 3, value);
}

/** What it was */
export function add(address: u64, offset: u32, more: u64): u64 {
  return atomicAdd(foreignView(at(address, offset), 8), 0, 3, more);
}

/** What it was */
export function replace(address: u64, offset: u32, old: u64, value: u64): u64 {
  return compareExchange(foreignView(at(address, offset), 8), 0, 3, old, value);
}

export function low(word: u64): u32 {
  "use inline";
  return int(word & 0xffffffffn);
}

export function size(word: u64): usize {
  "use inline";
  return int(word & 0x7fffffffffffn);
}

/** Of the registers that a stub has saved, and of the stack above them */
export const enum Word {
  Second = 8,
  Third = 16,
  Fourth = 24,
  Fifth = 32,
  Sixth = 40,
  Float = 48,
  OtherFloat = 56,
  Seventh = 80,
}

/** `rest` comes with a call of N-API. It has the bits of the pointer to the stack and, above them, the number of the function. */
export function numberIn(rest: raw64): u32 {
  "use inline";
  return low(bitsOf(rest) >> 48n);
}

/** The seventh argument is the first. */
export function onStack(rest: raw64, index: u8 = 0): u64 {
  return peek(bitsOf(rest) & 0xffffffffffffn, 8 + index * 8);
}


/** What all threads share */
export const enum Common {
  Lock = 0,
  Wanted = 64,
  First = 128,
  Last = 136,
  Queued = 144,
  Idle = 152,
  Threads = 160,
  MostThreads = 168,
  Modules = 176,
  Living = 184,
  MainThread = 192,
  /** How far before this the first stub is */
  Stubs = 200,
  /** Where the offsets of the names are */
  Names = 208,
  One = 216,
  NodeVersion = 224,
  MinusOne = 248,
  /** Under which a thread has its `v8::Isolate` */
  Key = 252,
  Libc = 256,
  Texts = 768,
  /** Where the rows of the errors of libuv are: the number, and the offsets of two texts */
  Errors = 1024,
  IsResetting = 1032,
  /** One more than the number of the descriptor */
  Terminal = 1040,
  Settings = 1472,
  /** The virtual functions of what counts the owners of a `BackingStore` */
  OfStores = 1080,
  MainBox = 1120,
  End = 1536,
}

/** Where the `v8::Isolate` of a thread has what is said if the process ends abnormally */
export const DOING = 1096;

export const enum C {
  Calloc,
  Free,
  Realloc,
  Lock,
  Unlock,
  Wait,
  Signal,
  Broadcast,
  StartThread,
  DetachThread,
  Write,
  Abort,
  Length,
  Errno,
  Clock,
  Yield,
  Control,
  Directory,
  Print,
  Once,
  Process,
  Parent,
  TryLock,
  NewLock,
  DestroyLock,
  NewAttributes,
  SetType,
  Thread,
  SignalThread,
  GetLocal,
  SetLocal,
}

export const enum Text {
  Panic,
  PanicOfMain,
  Fatal,
  Space,
  Napi,
  FatalError,
  Crashed,
  Unsupported,
  TriedToCall,
  Progress,
  Close,
  Version,
  AsText,
  Unknown,
  /** Of the statuses */
  Messages,
  Handles = Messages + 23,
  Requests = Handles + 17,
}

export function libc(common: u64, which: C, a: u64 = 0n, b: u64 = 0n, c: u64 = 0n, d: u64 = 0n): u64 {
  return callLeaf(peek(common, Common.Libc + which * 8), a, b, c, d);
}

export function textAt(common: u64, which: u8): u64 {
  return at(common, peek32(common, Common.Texts + which * 4));
}

export function stubAt(common: u64, number: u32): u64 {
  return wrapU64(common - peek(common, Common.Stubs) + u64(number) * 16n);
}

export function allocate(common: u64, bytes: u64): u64 {
  const made = libc(common, C.Calloc, 1n, bytes);
  if (made === 0n) libc(common, C.Abort);
  return made;
}

export function lock(common: u64, address: u64, offset: u32): void {
  libc(common, C.Lock, at(address, offset));
}

export function unlock(common: u64, address: u64, offset: u32): void {
  libc(common, C.Unlock, at(address, offset));
}
