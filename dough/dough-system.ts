// What the system calls of lib/calls.ts, and the values that they take, mean as JavaScript. A negative result is an error number.
import { cc, dlopen, ptr, read } from "bun:ffi";
import { readFileSync } from "node:fs";
import { getSystemErrorMap } from "node:util";
import { workerData } from "node:worker_threads";

export type Errno = Int<-4095, -1>;
let compiled: Record<string, (...args: unknown[]) => number | bigint> | undefined;
const native = () =>
  (compiled ??= cc({
    source: import.meta.dir + "/dough-system.c",
    symbols: {
      call: { args: Array(7).fill("i64"), returns: "i64_fast" },
      launch: { args: "ptr i32 ptr ptr ptr ptr i32 i32 i32".split(" "), returns: "i32" },
    },
  }).symbols);
/** For a build without a C compiler */
let inLibrary: ((all: unknown[]) => number | bigint) | undefined;
function fromLibrary(): (all: unknown[]) => number | bigint {
  try {
    if (process.platform !== "linux" || process.arch !== "x64") return () => -38;
    const { syscall, __errno_location } = dlopen("libc.so.6", { syscall: { args: Array(7).fill("i64"), returns: "i64_fast" }, __errno_location: { args: [], returns: "ptr" } }).symbols;
    const errno: number = __errno_location();
    return all => {
      const result = syscall(...all);
      return result === -1 ? -read.i32(errno, 0) : result;
    };
  } catch {
    return () => -38;
  }
}
const call = (...registers: unknown[]) => {
  const all = [...registers, ...Array(7 - registers.length).fill(0)];
  try {
    if (inLibrary === undefined) return native().call(...all);
  } catch (e: any) {
    if (!e.message.includes("is not available in this build")) throw e;
  }
  return (inLibrary ??= fromLibrary())(all);
};
const at = (a: ArrayBufferView) => (a.byteLength === 0 ? 0 : ptr(a));
const terminated = (s: string, isLatin1 = false) =>
  (isLatin1 ? Uint8Array.from(s + "\0", c => c.charCodeAt(0)) : new TextEncoder().encode(s + "\0"));
export const owned: Uint8Array = workerData?.owned ?? new Uint8Array(new SharedArrayBuffer(1 << 20));
const numbered = new Set<number>();
const own = (n: number): Descriptor => ((owned[n] = 1), new (Descriptor as any)(n));

/** An open file, socket or the like, which is closed exactly once. */
export class Descriptor implements Resource {
  private constructor(readonly number: Int<0, 2147483647>) {}

  /** If so, `closeSync` traps. */
  static isOwned(number: i32): boolean {
    return (owned[number] ?? 0) !== 0;
  }

  /** Takes over what has only been a number so far. */
  static adopt(number: i32): Descriptor | Errno {
    return Descriptor.isOwned(number) ? -17 : number < 0 || call(72, number, 1) < 0 ? -9 : own(number);
  }

  /** Leaves it open, for whoever gets the number. */
  release(this: Own<Descriptor>): Int<0, 2147483647> {
    owned[this.number] = 0;
    return this.number;
  }

  /** It stays with this isolate, and goes by its number: `lend` and `close` take that, and give -9 for any other. */
  toNumber(this: Own<Descriptor>): Int<0, 2147483647> {
    numbered.add(this.number);
    return this.number;
  }

  /** The other way round */
  static fromNumber(number: i32): Descriptor | Errno {
    return numbered.delete(number) ? new (Descriptor as any)(number) : -9;
  }

  static isNumbered(number: i32): boolean {
    return numbered.has(number);
  }

  static lend(number: i32, use: (fd: Descriptor) => int): int {
    return numbered.has(number) ? use(new (Descriptor as any)(number)) : -9;
  }

  static close(number: i32): int {
    if (!numbered.delete(number)) return -9;
    new (Descriptor as any)(number)[Symbol.dispose]();
    return 0;
  }

  /** What has only been a number so far */
  static closeUnowned(number: i32): int {
    return number < 0 || Descriptor.isOwned(number) || call(3, number) === -9 ? -9 : 0;
  }

  [Symbol.dispose](this: Own<Descriptor>): void {
    call(3, this.release());
  }
}

function pair(make: (into: number) => unknown): [Descriptor, Descriptor] | Errno {
  const two = new Int32Array(2);
  const result = Number(make(ptr(two)));
  return result < 0 ? result : [own(two[0]), own(two[1])];
}
/** The end to read from is first. */
export const pipe = (flags: u32) => pair(into => call(293, into, (flags & 0o4000) | 0o2000000));
export const socketPair = (type: u32) => pair(into => call(53, 1, (type & 0o4003) | 0o2000000, 0, into));

export class Path implements Value {
  private constructor(private readonly bytes: Uint8Array) {}

  /** Null if it has a zero in it. `isLatin1`: each code unit stands for a byte. */
  static of(text: string, isLatin1: boolean = false): Path | null {
    return text.includes("\0") ? null : new Path(terminated(text, isLatin1));
  }

  static ofBytes(bytes: Uint8Array): Path | null {
    return bytes.includes(0) ? null : new Path(new Uint8Array([...bytes, 0]));
  }

  /** For `put` */
  static withRoom(size: u16): Path {
    return new Path(new Uint8Array(size + 1));
  }

  /** Ends with `part` from now on, or at a 0 before that, unless there is no room. */
  put(at: usize, part: Uint8Array): boolean {
    if (at + part.length >= this.bytes.length) return false;
    this.bytes.set(part, at);
    this.bytes[at + part.length] = 0;
    return true;
  }

  /** A code unit for each byte */
  text(): string {
    return String.fromCharCode(...this.bytes.subarray(0, this.bytes.length - 1));
  }
}

export class Strings implements Value {
  private readonly all: Uint8Array[];
  private readonly table: BigUint64Array;

  constructor(all: string[], isLatin1: boolean = false) {
    this.all = all.map(s => terminated(s, isLatin1));
    this.table = new BigUint64Array([...this.all.map(s => BigInt(ptr(s))), 0n]);
  }
}

/** Several datagrams at once, each with an address. The system is told of nothing but the memory in here. */
export class Datagrams implements Value {
  private readonly bytes = new Uint8Array(8 << 16);
  private readonly names = new Uint8Array(64 * 32);
  private readonly parts = new BigUint64Array(64 * 2);
  private readonly heads = new BigUint64Array(64 * 8);
  private readonly controls = new BigUint64Array(64 * 3);
  private readonly pieces = new Uint8Array(64);
  private count: Int<0, 64> = 0;
  private used: usize = 0;
  private start: usize = 0;
  private piece: usize = 0;

  private describe(i: Int<0, 63>, part: Uint8Array, nameLength: Int<0, 32>): void {
    this.parts[2 * i] = BigInt(at(part));
    this.parts[2 * i + 1] = BigInt(part.length);
    this.heads[8 * i] = nameLength === 0 ? 0n : BigInt(at(this.names.subarray(32 * i)));
    this.heads[8 * i + 1] = BigInt(nameLength);
    this.heads[8 * i + 2] = BigInt(at(this.parts)) + BigInt(16 * i);
    this.heads[8 * i + 3] = 1n;
    this.heads[8 * i + 4] = BigInt(at(this.controls)) + BigInt(24 * i);
    this.heads[8 * i + 5] = 0n;
  }

  /** How many have come. `mayBeJoined` if the socket has UDP_GRO. */
  receive(fd: Descriptor, most: Int<1, 8>, mayBeJoined: boolean): int {
    this.clear();
    for (let i = 0; i < most; i++) {
      this.describe(i, this.bytes.subarray(i << 16, (i + 1) << 16), 32);
      if (mayBeJoined) this.heads[8 * i + 5] = 20n;
    }
    const count = sys.$receiveMany(fd, this.heads.subarray(0, 8 * most), 0x40, 0);
    for (let i = 0; i < count; i++) if (this.isAbout(i, 0x100000001n)) own(Number(this.controls[3 * i + 2] & 0x7fffffffn))[Symbol.dispose]();
    return count;
  }

  private isAbout(i: Int<0, 7>, what: u64): boolean {
    return this.heads[8 * i + 5] >= 20n && this.controls[3 * i + 1] === what;
  }

  /** The payload consists of datagrams of this size, but for the last. 0 if it is one. */
  pieceSize(i: Int<0, 7>): Int<0, 65535> {
    return this.isAbout(i, 0x6800000011n) ? Number(this.controls[3 * i + 2] & 0xffffn) : 0;
  }

  payload(i: Int<0, 7>): View<Uint8Array> {
    return this.bytes.subarray(i << 16, (i << 16) + Number(this.heads[8 * i + 7] & 0xffffn));
  }

  sender(i: Int<0, 7>): View<Uint8Array> {
    return this.names.subarray(32 * i, 32 * i + 28);
  }

  /** False if there is no room. `mayJoin` if the socket knows of UDP_SEGMENT. */
  add(payload: Uint8Array, address: Uint8Array, mayJoin: boolean): boolean {
    const { count, used } = this, last = count - 1;
    if (payload.length > this.bytes.length - used || address.length > 32) return false;
    const fits = payload.length > 0 && payload.length <= this.piece && used + payload.length - this.start <= 65507;
    const joins = mayJoin && fits && this.heads[8 * last + 1] === BigInt(address.length) && address.every((b, k) => b === this.names[32 * last + k]);
    if (!joins && count === 64) return false;
    this.bytes.set(payload, used);
    this.used = used + payload.length;
    if (joins) {
      this.parts[2 * last + 1] = BigInt(this.used - this.start);
      this.controls.set([18n, 0x6700000011n, BigInt(this.piece)], 3 * last);
      this.heads[8 * last + 5] = 24n;
      if (++this.pieces[last] === 64 || payload.length < this.piece) this.piece = 0;
      return true;
    }
    this.names.set(address, 32 * count);
    this.describe(count, this.bytes.subarray(used, this.used), address.length);
    this.pieces[count] = 1;
    this.count = count + 1;
    this.start = used;
    this.piece = payload.length;
    return true;
  }

  clear(): void {
    this.count = this.used = this.piece = 0;
  }

  /** How many have gone. The others are forgotten. */
  send(fd: Descriptor): int {
    const count = this.count;
    this.clear();
    const messages = sys.$sendMany(fd, this.heads.subarray(0, 8 * count), 0x4040);
    return messages < 0 ? messages : this.pieces.subarray(0, messages).reduce((sum, n) => sum + n, 0);
  }
}

export const dieOf = (signal: int, target: i32): never => process.exit(128 + signal);
export const handOver = (path: string, args: string[], environment: string[], areBytes: boolean = false): int => -38;
export const replaceProcess = (path: string, args: string[], environment: string[], kept: int[] = [], areBytes: boolean = false, closesInherited: boolean = true): int => -38;

/** Bytes that may bring a descriptor along */
export class Parcel implements Value {
  private readonly bytes = new Uint8Array(65536);
  private readonly part = new BigUint64Array(2);
  private readonly control = new BigUint64Array(3);
  private readonly head = new BigUint64Array(8);

  private describe(length: usize): void {
    this.part.set([BigInt(at(this.bytes)), BigInt(length)]);
    this.head.set([BigInt(at(this.part)), 1n, BigInt(at(this.control)), 20n], 2);
  }

  private outcome(result: int): int {
    if (result <= 0) this.head[5] = 0n;
    return result <= 0 ? result : Number(this.head[7] & 0x1ffffn);
  }

  /** How much has gone */
  send(to: Descriptor, payload: Uint8Array, along: Descriptor): int {
    const part = payload.subarray(0, this.bytes.length);
    this.bytes.set(part);
    this.control.set([20n, 0x100000001n, BigInt(along.number)]);
    this.describe(part.length);
    const sent = this.outcome(sys.$sendMany(to, this.head, 0x4040));
    this.head[5] = 0n;
    return sent;
  }

  /** How much has come */
  receive(from: Descriptor): int {
    this.describe(this.bytes.length);
    return this.outcome(sys.$receiveWithDescriptor(from, this.head, 0x40000040, 0));
  }

  payload(length: usize): View<Uint8Array> {
    return this.bytes.subarray(0, length);
  }

  /** What has come along with the last bytes */
  take(): Descriptor | null {
    const hasOne = this.head[5] >= 20n && this.control[1] === 0x100000001n;
    this.head[5] = 0n;
    return hasOne ? own(Number(this.control[2] & 0x7fffffffn)) : null;
  }
}

/** A negative number leaves it as it is. */
export type Identity = { readonly isDetached: boolean; readonly user: i32; readonly group: i32 };

/** What it takes to start a program. The descriptors of the new process are listed in order, from 0 on. */
export class Launch implements Resource {
  leadsGroup = false;
  takesTerminal = false;
  /** What it gets when the thread that has started it ends, or 0 */
  lastSignal: u8 = 0;
  private readonly sources: i32[] = [];
  private readonly given: Descriptor[] = [];

  static useLastSignal(signal: u8): void {}

  give(fd: Own<Descriptor>): void {
    this.given.push(fd);
    this.sources.push(fd.number);
  }

  /** -1 for none */
  couldNotJoin = false;

  join(members: Own<Descriptor>): void {
    members[Symbol.dispose]();
  }

  share(number: i32): void {
    this.sources.push(number);
  }

  /** The number of the process. `directory` may be empty. */
  start(path: string, args: string[], environment: string[], directory: string, who: Identity, isLatin1: boolean = false): i32 {
    if ([path, directory, ...args, ...environment].some(s => s.includes("\0"))) return -22;
    const lists: any[] = [new Strings(args, isLatin1), new Strings(environment, isLatin1)];
    const sources = new Int32Array([...this.sources, -1]);
    const pid = native().launch(
      sources,
      this.sources.length,
      terminated(path, isLatin1),
      lists[0].table,
      lists[1].table,
      terminated(directory, isLatin1),
      +who.isDetached,
      who.user,
      who.group,
    );
    return lists.length && Number(pid);
  }

  [Symbol.dispose](this: Own<Launch>): void {
    for (const fd of this.given) fd[Symbol.dispose]();
  }
}

/** `kept` is for what has to live until the call is over. */
function registersFor(kind: string, numbers: number[], v: any, kept: ArrayBufferView[]): unknown[] {
  const copy = (a: ArrayBufferView) => (kept.push(a), ptr(a));
  if (kind === "Struct" && v.length < numbers[0]) throw new Error("check failed");
  if (kind === "Descriptor") return [v.number];
  if (kind === "Path") return [ptr(v.bytes)];
  if (kind === "Bits") return [((v & numbers[0]) | (numbers[1] ?? 0)) >>> 0];
  if (kind === "Struct") return [at(v)];
  if (kind === "Rows") return [at(v), Math.floor(v.length / numbers[0])];
  if (kind === "Uint8Array") return [at(v), v.length];
  if (kind === "Counted") return [at(v), copy(Uint32Array.of(v.length))];
  if (kind === "Cell") return [copy(Int32Array.of(v)), 4];
  return [v];
}

function declared(): Record<string, (...args: any[]) => unknown> {
  let text = readFileSync(import.meta.dir + "/lib/calls.ts", "utf8");
  for (const [, name, meaning] of text.matchAll(/^type (\w+) = (Struct<.*>);$/gm))
    text = text.replaceAll(new RegExp(`\\b${name}\\b`, "g"), meaning);
  const all: ReturnType<typeof declared> = {};
  for (const [, name, parameters, number, result] of text.matchAll(/function ([\w$]+)\(([^;]*)\): Call<(\d+)(?:, (\w+))?>/g)) {
    const types = [...parameters.matchAll(/\w+: (?:Writes<)?(-?\w+)(?:<([^>]*)>)?/g)].map(m => [m[1], (m[2] ?? "").split(", ").map(Number).filter(n => n === n)] as const);
    all[name] = (...args) => {
      const kept: ArrayBufferView[] = [];
      const parts = args.filter((_, i) => types[i][0] === "Part");
      const registers = args.flatMap((v, i) => (types[i][0] === "Part" ? [] : registersFor(types[i][0], types[i][1], v, kept)));
      if (parts.length > 0) kept.push(new BigUint64Array(parts.flatMap(p => [BigInt(at(p)), BigInt(p.length)])));
      if (parts.length > 0) registers.push(ptr(kept.at(-1)!), parts.length);
      const r = call(Number(number), ...registers);
      kept.length = 0;
      if (result === "i64") return BigInt(r);
      return result === "Opened" && r >= 0 ? own(Number(r)) : Math.min(Number(r), args[types.findIndex(t => t[0] === "Uint8Array")]?.length ?? Infinity);
    };
  }
  return all;
}
let calls: ReturnType<typeof declared> | undefined;
export const sys = new Proxy({}, { get: (_, name: string) => (calls ??= declared())[name] }) as typeof import("./lib/calls.ts");

/** What `node:fs` throws. */
export function errorOf(errno: int, syscall: string, path: string, dest?: string): SystemError {
  const [code, text] = getSystemErrorMap().get(errno) ?? ["UNKNOWN", "unknown error"];
  const message =
    code + ": " + text + ", " + syscall + (path === "" ? "" : " '" + path + "'") + (dest === undefined ? "" : " -> '" + dest + "'");
  return Object.assign(new Error(message), { code, errno, syscall, path: path === "" ? undefined : path, dest });
}

export function staleBytes(size: usize): Uint8Array {
  return new Uint8Array(size);
}

export function setToSend(to: Uint8Array, from: Readonly<Uint8Array>): void {
  if (from.length > to.length) throw new Error("check failed");
  to.set(from);
}

export function shortened(bytes: Uint8Array, length: usize): Uint8Array {
  if (length > bytes.length) throw new Error("check failed");
  return bytes.slice(0, length);
}

export function readIntoText(fd: Descriptor, room: Uint8Array, at: int): int {
  const all = new Filling(room.length);
  for (let count = 1; count !== 0 && all.room > 0; ) if ((count = all.read(fd, at + all.length)) < 0 && count !== -4) return count;
  room.set(all.filled());
  return all.length;
}

export function readUtf8(fd: Descriptor, at: int, size: int, first: Uint8Array | null = null): string | int {
  const all = new Filling(size);
  for (let count = 1; count !== 0 && all.room > 0; ) if ((count = all.read(fd, at + all.length)) < 0 && count !== -4) return count;
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(all.filled());
}

/** New bytes that are written from the first to the last. They need not be cleared before. */
export class Filling implements Value {
  private readonly bytes: Uint8Array;
  constructor(size: usize) {
    this.bytes = new Uint8Array(size);
  }

  private used: usize = 0;

  get length(): usize {
    return this.used;
  }

  get room(): usize {
    return this.bytes.length - this.used;
  }

  add(part: Uint8Array): void {
    this.bytes.set(part, this.used);
    this.used += part.length;
  }

  /** As much as fits */
  addText(s: string): void {
    this.used += new TextEncoder().encodeInto(s, this.bytes.subarray(this.used)).written;
  }

  /** From where the file is if `at` is -1 */
  read(fd: Descriptor, at: int = -1, waits: boolean = true): int {
    const room = this.bytes.subarray(this.used);
    const n = !waits ? sys.readWithoutWaiting(fd, room, at, 0, 8) : at < 0 ? sys.read(fd, room) : sys.readAt(fd, room, at);
    if (n > 0) this.used += n;
    return n;
  }

  filled(): View<Uint8Array> {
    return this.bytes.subarray(0, this.used);
  }

  /** What has been written */
  take(this: Own<Filling>): Uint8Array {
    return this.bytes.slice(0, this.used);
  }
}
