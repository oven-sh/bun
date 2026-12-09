// What isolates, ports and shared bytes mean as JavaScript.
import { writeSync } from "node:fs";
import { BroadcastChannel, MessageChannel, receiveMessageOnPort, threadId, Worker, workerData } from "node:worker_threads";
import type { MessagePort } from "node:worker_threads";
import { Filling, owned, sys } from "./dough-system.ts";
import type { Descriptor, Errno } from "./dough-system.ts";

const ended: Int32Array = workerData?.ended ?? new Int32Array(new SharedArrayBuffer(4 << 16));
const words: Uint32Array = workerData?.words ?? new Uint32Array(new SharedArrayBuffer(4 << 17));
const started = new Map<number, Worker>();
let ownBell = -1;

export function bell(): Descriptor | Errno {
  if (ownBell < 0) ownBell = (sys.newEvent(0, 0o4000) as Descriptor).number;
  return sys.duplicate(ownBell, 1030, 3);
}

export const ring = (): void => void (ownBell >= 0 && writeSync(ownBell, new Uint8Array([1, 0, 0, 0, 0, 0, 0, 0]), 0, 8, null));

/** Of each end. */
const enum End {
  News,
  Waiting,
  IsClosed,
  Holder,
  Bell,
  Child,
  Size,
}
type Parts = { port: MessagePort; state: Int32Array; side: number };

function withoutTickets(v: any, ports: MessagePort[]): any {
  if (v instanceof Ticket) return ports.push(v.parts.port), { "a ticket": v.parts };
  if (v instanceof Filling) return { "a filling": { ...v } };
  return rebuilt(v, part => withoutTickets(part, ports));
}

function withTickets(v: any): any {
  if (v?.["a filling"]) return Object.assign(new Filling(0), v["a filling"]);
  return v?.["a ticket"] ? new Ticket(v["a ticket"]) : rebuilt(v, withTickets);
}

/** Nobody will read it. */
function lose(v: any): any {
  return v instanceof Ticket ? (v.port().close(), v) : rebuilt(v, lose);
}

function rebuilt(v: any, each: (part: any) => any): any {
  if (typeof v !== "object" || v === null || ArrayBuffer.isView(v)) return v;
  if (Array.isArray(v)) return v.map(each);
  if (v instanceof Map) return new Map([...v].map(each));
  return v instanceof Set ? v : Object.fromEntries(Object.entries(v).map(([name, part]) => [name, each(part)]));
}

export class Port<Out, In> implements Resource {
  private readonly mine: number;
  private readonly other: number;

  constructor(private readonly parts: Parts) {
    this.mine = parts.side * End.Size;
    this.other = End.Size - this.mine;
    Atomics.store(parts.state, this.mine + End.Holder, threadId + 1);
  }

  private get isAlone(): boolean {
    const state = this.parts.state;
    return Atomics.load(state, this.other + End.IsClosed) !== 0 || Atomics.load(ended, Atomics.load(state, this.other + End.Holder)) !== 0;
  }

  private tell(): void {
    const state = this.parts.state;
    Atomics.add(state, this.other + End.News, 1);
    Atomics.notify(state, this.other + End.News);
    const number = Atomics.exchange(state, this.other + End.Bell, 0) - 1;
    if (number >= 0) writeSync(number, new Uint8Array([1, 0, 0, 0, 0, 0, 0, 0]), 0, 8, null);
  }

  send(message: Own<Out>): boolean {
    if (this.isAlone) return lose(message), false;
    const ports: MessagePort[] = [];
    this.parts.port.postMessage(withoutTickets(message, ports), ports);
    Atomics.add(this.parts.state, this.other + End.Waiting, 1);
    this.tell();
    return true;
  }

  poll(): In | null {
    const found = receiveMessageOnPort(this.parts.port);
    if (found === undefined) return null;
    Atomics.sub(this.parts.state, this.mine + End.Waiting, 1);
    return withTickets(found.message);
  }

  expect(): void {
    Atomics.store(this.parts.state, this.mine + End.Bell, ownBell + 1);
  }

  get hasNews(): boolean {
    return this.isAlone || Atomics.load(this.parts.state, this.mine + End.Waiting) > 0;
  }

  get since(): u32 {
    return 0;
  }

  get leftAt(): u32 {
    return 0;
  }

  doze(time: BigInt64Array): void {
    const at = this.mine + End.News, news = Atomics.load(this.parts.state, at);
    if (!this.hasNews) Atomics.wait(this.parts.state, at, news, Number(time[0]) * 1e3 + Number(time[1]) / 1e6);
  }

  rouse(): void {
    Atomics.notify(this.parts.state, this.other + End.News);
  }

  wait(): void {
    const at = this.mine + End.News;
    for (let news = Atomics.load(this.parts.state, at); !this.hasNews; news = Atomics.load(this.parts.state, at)) Atomics.wait(this.parts.state, at, news, 10);
  }

  receive(): In | null {
    for (;;) {
      const news = Atomics.load(this.parts.state, this.mine + End.News);
      const isOver = this.isOver;
      const message = this.poll();
      if (message !== null || isOver) return message;
      Atomics.wait(this.parts.state, this.mine + End.News, news, 10);
    }
  }

  get isLeft(): boolean {
    return this.isAlone;
  }

  get isOver(): boolean {
    return this.isAlone && Atomics.load(this.parts.state, this.mine + End.Waiting) <= 0;
  }

  terminate(): void {
    const child = Atomics.load(this.parts.state, this.mine + End.Child), worker = started.get(child);
    if (child === 0 || Atomics.load(ended, child) !== 0) return;
    if (worker === undefined) throw new Error("As JavaScript, only the isolate that has started another can terminate it");
    Atomics.store(ended, child, 1);
    void worker.terminate();
  }

  ticket(this: Own<Port<Out, In>>): Ticket<Out, In> {
    Atomics.store(this.parts.state, this.mine + End.Holder, 0);
    return new Ticket(this.parts);
  }

  close(this: Own<Port<Out, In>>): void {
    Atomics.store(this.parts.state, this.mine + End.IsClosed, 1);
    this.tell();
    while (Atomics.load(this.parts.state, this.mine + End.Waiting) > 0) lose(this.poll());
  }

  [Symbol.dispose](this: Own<Port<Out, In>>): void {
    this.close();
  }
}

export class Ticket<Out, In> implements Value {
  constructor(readonly parts: Parts) {}

  port(this: Own<Ticket<Out, In>>): Port<Out, In> {
    return new Port(this.parts);
  }
}

function pair(): [Parts, Parts] {
  const { port1, port2 } = new MessageChannel();
  const state = new Int32Array(new SharedArrayBuffer(End.Size * 8));
  return [{ port: port1, state, side: 0 }, { port: port2, state, side: 1 }];
}

export function isCrowded(): boolean {
  return false;
}

export function stamp(): u32 {
  return 0;
}

export function channel<A, B>(): [Port<A, B>, Port<B, A>] {
  const [a, b] = pair();
  return [new Port(a), new Port(b)];
}

/** JavaScript finds out when its event loop turns. */
export class Broadcast<T> implements Resource {
  private readonly channel: any;
  private readonly arrived: T[] = [];

  constructor(name: string) {
    this.channel = new BroadcastChannel(name);
    this.channel.onmessage = (event: { data: T }) => this.arrived.push(event.data);
    this.channel.unref();
  }

  send(make: () => T): void {
    this.channel.postMessage(make());
  }

  poll(): T | null {
    return this.arrived.shift() ?? null;
  }

  expect(): void {}

  get hasNews(): boolean {
    return this.arrived.length > 0;
  }

  get since(): u32 {
    return 0;
  }

  ticket(this: Own<Broadcast<T>>): Ticket<T, T> {
    const [near, far] = pair(), onward = new Port<T, T>(far);
    far.state[End.Size + End.IsClosed] = 1;
    for (const each of this.arrived) onward.send(each);
    this.channel.onmessage = (event: { data: T }) => onward.send(event.data) || this.channel.close();
    return new Ticket(near);
  }

  close(this: Own<Broadcast<T>>): void {
    this.channel.close();
  }

  [Symbol.dispose](this: Own<Broadcast<T>>): void {
    this.close();
  }
}

export function isolate<Out, In>(entry: (parent: Own<Port<In, Out>>) => void): Port<Out, In> {
  const [mine, parent] = pair();
  const worker = new Worker(import.meta.dir + "/dough-worker.ts", { workerData: { entry, parent, ended, owned, words }, transferList: [parent.port] });
  worker.on("error", (error: Error) => console.error(error));
  const child = worker.threadId + 1;
  parent.state[End.Size + End.Holder] = mine.state[mine.side * End.Size + End.Child] = child;
  started.set(child, worker);
  worker.once("exit", () => (Atomics.store(ended, child, 1), started.delete(child)));
  return new Port(mine);
}

/** JavaScript cannot promise that. */
export const countIsolates = (): int => 1;
const asked = new Set<number>();
export const isFirstTo = (what: Int<0, 15>): boolean => !asked.has(what) && asked.add(what).has(what);
export const tally = (mine: u32): int => mine;
export const wordOfAll = (i: number): u32 => Atomics.load(words, i);
export const swapWordOfAll = (i: number, expected: u32, value: u32): boolean => Atomics.compareExchange(words, i, expected, value) === expected;

export const atOnce = <T>(run: () => T): T => run();
export const isToEnd = (): boolean => false;

export const sharedBytes = (length: usize): Uint8Array => new Uint8Array(new SharedArrayBuffer(length));
/** JavaScript cannot do that. */
export const sharedInPlace = (bytes: Uint8Array): Uint8Array => bytes;
export const farBytes = (): Uint8Array => new Uint8Array(new SharedArrayBuffer(0, { maxByteLength: 2 ** 32 }), 0, 0);
export const isFar = (bytes: Uint8Array): boolean => isShared(bytes) && (bytes.buffer as SharedArrayBuffer).growable;
export const aimAt = (bytes: Uint8Array, fault: unknown): void => {};
export const isAimedAt = (bytes: Uint8Array, isNow: boolean): boolean => false;
export function moreOf(bytes: Uint8Array, length: usize): Uint8Array {
  if (!isFar(bytes) || length < bytes.length) throw new RangeError("not far");
  if (length > bytes.buffer.byteLength) (bytes.buffer as SharedArrayBuffer).grow(length);
  return new Uint8Array(bytes.buffer, 0, length);
}
export const isShared = (bytes: Uint8Array): boolean => bytes.buffer instanceof SharedArrayBuffer && bytes.byteOffset === 0;
export function alsoShared(bytes: Uint8Array): Uint8Array {
  if (!isShared(bytes)) throw new Error("not shared");
  return bytes.subarray(0);
}

type Log2 = Int<0, 3>;
const word = (bytes: Uint8Array, at: int, log2: Log2, kinds: any[] = [Uint8Array, Uint16Array, Uint32Array, BigUint64Array]): any =>
  new kinds[log2](bytes.buffer, bytes.subarray(at).byteOffset, at + (1 << log2) <= bytes.length ? 1 : -1);
const signed = (bytes: Uint8Array, at: int, log2: Log2) => word(bytes, at, log2, [null, null, Int32Array, BigInt64Array]);
const fitted = (value: u64, log2: Log2): any => (log2 === 3 ? value : Number(BigInt.asUintN(32, value)));

export const atomicLoad = (bytes: Uint8Array, at: int, log2: Log2): u64 => BigInt(Atomics.load(word(bytes, at, log2), 0));
export const atomicExchange = (bytes: Uint8Array, at: int, log2: Log2, value: u64): u64 =>
  BigInt(Atomics.exchange(word(bytes, at, log2), 0, fitted(value, log2)));
export const atomicAdd = (bytes: Uint8Array, at: int, log2: Log2, more: u64): u64 => BigInt(Atomics.add(word(bytes, at, log2), 0, fitted(more, log2)));
export const compareExchange = (bytes: Uint8Array, at: int, log2: Log2, old: u64, value: u64): u64 =>
  BigInt(Atomics.compareExchange(word(bytes, at, log2), 0, fitted(old, log2), fitted(value, log2)));
export const waitFor = (bytes: Uint8Array, at: int, log2: Int<2, 3>, expected: u64, ms: number): "ok" | "not-equal" | "timed-out" =>
  Atomics.wait(signed(bytes, at, log2), 0, fitted(expected, log2), ms);
export const notify = (bytes: Uint8Array, at: int, most: number): u32 =>
  isShared(bytes) ? Atomics.notify(signed(bytes, at, 2), 0, Math.max(most, 0)) : 0;

/** JavaScript finds out when its event loop turns, and cannot take it back. */
export class Waiting implements Resource {
  isWoken = false;

  static begin(bytes: Uint8Array, at: int, log2: Int<2, 3>, expected: u64): Waiting | null {
    const result = (Atomics as any).waitAsync(signed(bytes, at, log2), 0, fitted(expected, log2));
    if (!result.async) return null;
    const made = new Waiting();
    result.value.then(() => (made.isWoken = true));
    return made;
  }

  end(this: Own<Waiting>): boolean {
    return this.isWoken;
  }
}
