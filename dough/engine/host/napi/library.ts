"use dough";
// The library that has the names which addons expect of the executable
import { addressOf, isArm64, store16, store32, store64, storeLatin1, u64 } from "dough";
import { callLeaf, foreignPlace } from "dough/foreign";
import * as E from "../../index.ts";
import { builtin } from "../builtins.ts";
import { privateName } from "../diagnostics.ts";
import { variable } from "../net/shared.ts";
import { decode, Encoding } from "../text.ts";
import { Name } from "./shared.ts";
import { Common, low } from "./memory.ts";

const LIBC =
  "calloc free realloc pthread_mutex_lock pthread_mutex_unlock pthread_cond_wait pthread_cond_signal pthread_cond_broadcast pthread_create " +
  "pthread_detach write abort strlen __errno_location clock_gettime sched_yield ioctl getcwd snprintf pthread_once getpid getppid " +
  "pthread_mutex_trylock pthread_mutex_init pthread_mutex_destroy pthread_mutexattr_init pthread_mutexattr_settype pthread_self pthread_kill " +
  "pthread_getspecific pthread_setspecific";
const TYPES =
  "async check fs_event fs_poll handle idle pipe poll prepare process stream tcp timer tty udp signal file " +
  "req connect write shutdown udp_send fs work getaddrinfo getnameinfo random";
const TEXTS = [
  "panic: ",
  "panic(main thread): ",
  "NAPI FATAL ERROR: ",
  " ",
  "napi: ",
  "fatal error",
  "\noh no: Bun has crashed. This indicates a bug in Bun, not your code.\n\n",
  "unsupported uv function: ",
  "Bun encountered a crash when running a NAPI module that tried to call\nthe ",
  " libuv function.\n\nBun is actively working on supporting all libuv functions, please see\nthis issue to track our progress:\n\n" +
    "https://github.com/oven-sh/bun/issues/18546\n\n",
  "uv_close",
  "1.51.0",
  "%s",
  "Unknown system error %d",
  "Invalid argument",
  "An object was expected",
  "A string was expected",
  "A string or symbol was expected",
  "A function was expected",
  "A number was expected",
  "A boolean was expected",
  "An array was expected",
  "Unknown failure",
  "An exception is pending",
  "The async work item was cancelled",
  "napi_escape_handle already called on scope",
  "Invalid handle scope usage",
  "Invalid callback scope usage",
  "Thread-safe function queue is full",
  "Thread-safe function handle is closing",
  "A bigint was expected",
  "A date was expected",
  "An arraybuffer was expected",
  "A detachable arraybuffer was expected",
  "Main thread would deadlock",
  "External buffers are not allowed",
  "Cannot run JavaScript",
];
/** Saves the registers, calls `entry(eax, registers, common)` and takes those back that may be part of the result. */
const SAVE = "4883ec48 48893c24 4889742408 4889542410 48894c2418 4c89442420 4c894c2428 f20f11442430 f20f114c2438 89c7 4889e6";
const RETURN = "488b542410 f20f10442430 f20f104c2438 4883c448 c3";
/** Goes to `entry` with `eax << 48 | rsp` in xmm1. */
const KEEP = "48c1e030 4809e0 66480f6ec8 48b8";
/** The same with `w9`. The two arguments that x86-64 has on the stack are put there, and `x8` below the registers. Each ends with the place for `entry`. */
const SAVE_ON_ARM64: u32[] = [
  0xa9bf1fe6, 0xa9bf7bfd, 0xa9bc07e0, 0xa9010fe2, 0xa90217e4, 0x6d0307e0, 0x910003e1, 0xf81f0fe8, 0x10000002, 0x2a0903e0, 0x580000c9, 0xd63f0120,
  0x6d4407e0, 0xa9457bfd, 0x9101c3ff, 0xd65f03c0,
];
const KEEP_ON_ARM64: u32[] = [0xa9bf1fe6, 0xa9bf7bfd, 0x910023ea, 0xaa09c14a, 0x9e670141, 0x580000a9, 0xd63f0120, 0xa8c27bfd, 0xd65f03c0, 0];
const COMMON = "dough_common";
const PAGE = isArm64() ? 65536 : 4096;
const HEADERS = 64 + 4 * 56;

let kept: Uint8Array[] = [];

export function addressOfText(s: string): u64 {
  kept.push(new TextEncoder().encode(s + "\0"));
  return u64(addressOf(kept[kept.length - 1]));
}

export function symbolIn(library: u64, name: string): u64 {
  const found = callLeaf(foreignPlace(0), library, addressOfText(name), 0n, 0n);
  kept = [];
  return found;
}

function hashOf(name: string): u32 {
  let h: u32 = 0;
  for (let i = 0; i < name.length; i++) {
    h = ((h << 4) + name.charCodeAt(i)) >>> 0;
    h = ((h ^ ((h & 0xf0000000) >>> 24)) & 0x0fffffff) >>> 0;
  }
  return h;
}

export function putCode(file: Uint8Array, at: int, digits: string): int {
  const all = digits.replaceAll(" ", "");
  for (let i = 0; i < all.length; i += 2) file[at + (i >> 1)] = parseInt(all.slice(i, i + 2), 16) & 255;
  return at + (all.length >> 1);
}

function putWords(file: Uint8Array, at: int, words: int[]): void {
  words.forEach((word, i) => store64(file, at + i * 8, u64(word)));
}

class Failure {
  constructor(
    readonly number: i32,
    readonly name: string,
    readonly message: string,
  ) {}
}

function errorsOfLibuv(): Failure[] {
  const all = E.iterableToList(E.invoke0(E.getV(builtin("constants"), privateName("groups")), "errorMap"));
  return all.map(row => new Failure(E.toInt32(E.getV(row, 0)), E.toStr(E.getV(E.getV(row, 1), 0)), E.toStr(E.getV(E.getV(row, 1), 1))));
}

const aligned = (n: int, to: int): int => n + ((to - (n % to)) % to);
const lengthOf = (texts: string[]): int => texts.reduce<int>((sum, text) => sum + text.length + 1, 0);

function putStub(file: Uint8Array, stub: int, number: u32, to: int): void {
  if (isArm64()) {
    store32(file, stub, 0x52800009 | (number << 5));
    store32(file, stub + 4, 0x14000000 | ((to - (stub + 4)) >> 2));
    return;
  }
  file[stub] = 0xb8;
  store32(file, stub + 1, number);
  file[stub + 5] = 0xe9;
  store32(file, stub + 6, to - (stub + 10));
}

function putShared(file: Uint8Array, shared: int, common: int): void {
  if (isArm64()) {
    SAVE_ON_ARM64.forEach((word, i) => store32(file, shared + i * 4, word));
    store32(file, shared + 32, 0x10000002 | ((common - (shared + 32)) << 3));
    store64(file, shared + 64, foreignPlace(4));
    KEEP_ON_ARM64.forEach((word, i) => store32(file, shared + 128 + i * 4, word));
    store64(file, shared + 168, foreignPlace(5));
    return;
  }
  const saved = putCode(file, shared, SAVE + "488d15 00000000 48b8");
  store32(file, saved - 6, common - (saved - 2));
  store64(file, saved, foreignPlace(4));
  putCode(file, saved + 8, "ffd0" + RETURN);
  const kept = putCode(file, shared + 128, KEEP);
  store64(file, kept, foreignPlace(5));
  putCode(file, kept + 8, "ffe0");
}

/** `names` go by the numbers of the stubs, and are empty for those that have none. */
function image(names: string[], data: Map<string, u32>, errors: Failure[], threads: int): Uint8Array {
  const known = [...TEXTS, ...TYPES.split(" ")];
  const symbols = ["", ...names.filter(name => name !== ""), ...data.keys()];
  const buckets = symbols.length >> 1;
  const table = aligned(HEADERS + (2 + buckets + symbols.length) * 4, 8);
  const strings = table + symbols.length * 24;
  const stubs = aligned(strings + lengthOf(symbols), 16);
  const shared = stubs + names.length * 16;
  const common = aligned(shared + 256, PAGE);
  const dynamic = common + Common.End;
  const offsets = dynamic + 6 * 16;
  const rows = offsets + names.length * 4;
  const texts = rows + errors.length * 12 + 4;
  const file = new Uint8Array(texts + lengthOf([...names, ...known, ...errors.flatMap(e => [e.name, e.message])]));
  putCode(file, 0, "7f454c46 02010100 00000000 00000000 0300" + (isArm64() ? "b7" : "3e") + "00 01000000");
  putWords(file, 32, [64]);
  putCode(file, 52, "4000 3800 0400 4000");
  const segment = (i: int, type: u32, flags: u32, from: int, to: int, alignment: int): void => {
    store32(file, 64 + i * 56, type);
    store32(file, 68 + i * 56, flags);
    putWords(file, 72 + i * 56, [from, from, from, to - from, to - from, alignment]);
  };
  segment(0, 1, 5, 0, common, PAGE);
  segment(1, 1, 6, common, file.length, PAGE);
  segment(2, 2, 6, dynamic, offsets, 8);
  segment(3, 0x6474e551, 6, 0, 0, 16);
  putWords(file, dynamic, [4, HEADERS, 5, strings, 6, table, 10, lengthOf(symbols), 11, 24]);
  const chains = new Uint32Array(2 + buckets + symbols.length);
  chains.set([buckets, symbols.length]);
  let [count, text] = [1, 1];
  const symbol = (name: string, type: u8, place: int): void => {
    const bucket = 2 + (hashOf(name) % buckets);
    chains[2 + buckets + count] = chains[bucket];
    chains[bucket] = count;
    store32(file, table + count * 24, text);
    store16(file, table + count * 24 + 4, 16 | type);
    store16(file, table + count * 24 + 6, 1);
    putWords(file, table + count++ * 24 + 8, [place, 8]);
    text = storeLatin1(file, strings + text, name) + 1 - strings;
  };
  let end = texts;
  const keep = (at: int, s: string): void => {
    store32(file, at, end - common);
    end = storeLatin1(file, end, s) + 1;
  };
  names.forEach((name, i) => {
    const stub = stubs + i * 16;
    if (name !== "") symbol(name, 2, stub);
    keep(offsets + i * 4, name);
    putStub(file, stub, i, i >= Name.OfIsolate && i < Name.OfV8 ? shared + 128 : shared);
  });
  for (const [name, offset] of data) symbol(name, 1, common + offset);
  for (let i = 0; i < chains.length; i++) store32(file, HEADERS + i * 4, chains[i]);
  putShared(file, shared, common);
  putWords(file, common + Common.MostThreads, [threads]);
  putWords(file, common + Common.Stubs, [common - stubs, offsets - common, 1]);
  store32(file, common + Common.MinusOne, 0xffffffff);
  call("pthread_key_create", u64(addressOf(file.subarray(common + Common.Key))));
  LIBC.split(" ").forEach((name, i) => store64(file, common + Common.Libc + i * 8, symbolIn(0n, name)));
  known.forEach((each, i) => keep(common + Common.Texts + i * 4, each));
  putWords(file, common + Common.Errors, [rows - common]);
  errors.forEach((e, i) => {
    store32(file, rows + i * 12, e.number >>> 0);
    keep(rows + i * 12 + 4, e.name);
    keep(rows + i * 12 + 8, e.message);
  });
  return file;
}

function call(name: string, a: u64, b: u64 = 0n, c: u64 = 0n): u64 {
  return callLeaf(symbolIn(0n, name), a, b, c, 0n);
}

function load(file: Uint8Array, fd: u64, path: string): boolean {
  if (low(fd) > 0x7fffffff) return false;
  const isLoaded = call("write", fd, u64(addressOf(file)), u64(file.length)) === u64(file.length) && openGlobally(path);
  call("close", fd);
  return isLoaded;
}

function openGlobally(path: string): boolean {
  const open = symbolIn(0n, "dlopen");
  return callLeaf(open, addressOfText(path), 0x102n, 0n, 0n) !== 0n;
}

function loadFromMemory(file: Uint8Array): boolean {
  const create = symbolIn(0n, "memfd_create");
  const fd = callLeaf(create, addressOfText("napi"), 1n, 0n, 0n);
  return load(file, fd, "/proc/self/fd/" + low(fd));
}

function loadFromDisk(file: Uint8Array): boolean {
  const path = new TextEncoder().encode((variable("TMPDIR") || "/tmp") + "/bun-napi-XXXXXX\0");
  const fd = call("mkostemp", u64(addressOf(path)), 0o2000000n);
  const isLoaded = load(file, fd, decode(path.subarray(0, path.length - 1), Encoding.Utf8));
  call("unlink", u64(addressOf(path)));
  return isLoaded;
}

export function isLibraryLoaded(): boolean {
  return symbolIn(0n, COMMON) !== 0n;
}

/** The address of what all threads share. If two isolates do this at once, all go by the library that is first. */
export function loadLibrary(names: string[], data: Map<string, u32>, threads: int): u64 {
  if (!isLibraryLoaded()) {
    const file = image(names, data.set(COMMON, 0), errorsOfLibuv(), threads);
    if (!loadFromMemory(file) && !loadFromDisk(file)) E.throwType("This process cannot load native code");
  }
  return symbolIn(0n, COMMON);
}
