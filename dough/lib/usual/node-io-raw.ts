// What the plain modules of processes and sockets stand on. They have looked at the arguments. What is negative is an error.
import { Descriptor, load32, sys } from "dough";
import { Address } from "../../bun/net/address.ts";
import { Buffer } from "./bytes.ts";
import { $watchFor } from "./watching.ts";

type List = Gc<unknown[]>;

const STREAM = 0o2000001, WITHOUT_WAITING = 0o4000, AGAIN = -11;
const room = new Uint8Array(524288);

function addressOf(host: string, port: number): Address | null {
  return port < 0 ? Address.unix(host) : Address.parse(host, port & 65535);
}

export function watch(fd: i32, isForWriting: boolean, run: unknown): unknown {
  return $watchFor(fd, isForWriting, () => void $call0(run, undefined));
}

/** It has been inherited. */
export function adopt(fd: i32): void {
  const made = Descriptor.adopt(fd);
  check(typeof made !== "number");
  if (typeof made !== "number") made.toNumber();
}

export function close(fd: i32): number {
  return Descriptor.close(fd);
}

/** It is empty at the end. */
export function receive(fd: i32): Buffer | number {
  const count = Descriptor.lend(fd, it => sys.receive(it, room, 0x40));
  return count < 0 ? count : Buffer.$of(room.slice(0, count));
}

export function send(fd: i32, bytes: Buffer): number {
  const count = Descriptor.lend(fd, it => sys.send(it, bytes.$items, 0x4040));
  return count === AGAIN ? 0 : count;
}

export function shut(fd: i32): number {
  return Descriptor.lend(fd, it => sys.shutdown(it, 1));
}

export function option(fd: i32, level: i32, name: i32, value: i32): number {
  return Descriptor.lend(fd, it => sys.setOption(it, level & 255, name & 255, value));
}

export function failure(fd: i32): number {
  const found = new Uint8Array(4);
  return Descriptor.lend(fd, it => sys.getOption(it, 1, 4, found)) || 0 - load32(found, 0);
}

function opened(address: Address | null, use: (fd: Descriptor, bytes: Uint8Array) => int): number {
  if (address === null) return -22;
  const made = sys.socket(address.family === 1 ? 1 : address.family === 2 ? 2 : 10, STREAM | WITHOUT_WAITING);
  if (typeof made === "number") return made;
  const fd = made.toNumber(), result = Descriptor.lend(fd, it => use(it, address.bytes));
  if (result < 0) Descriptor.close(fd);
  return result < 0 ? result : fd;
}

/** `port` is negative for a path. */
export function connect(host: string, port: number): number {
  return opened(addressOf(host, port), (fd, bytes) => {
    const result = sys.connect(fd, bytes);
    return result === -115 ? 0 : result;
  });
}

export function listen(host: string, port: number, backlog: i32, isOnly6: boolean): number {
  return opened(addressOf(host, port), (fd, bytes) => {
    if (port >= 0) sys.setOption(fd, 1, 2, 1);
    if (host.includes(":") && port >= 0) sys.setOption(fd, 41, 26, isOnly6 ? 1 : 0);
    return sys.bind(fd, bytes) || sys.listen(fd, backlog);
  });
}

export function accept(fd: i32): number {
  return Descriptor.lend(fd, it => {
    const made = sys.accept(it, new Uint8Array(0), 0o2004000);
    return typeof made === "number" ? made : made.toNumber();
  });
}

export function placeOf(fd: i32, isRemote: boolean): Address | null {
  const found: Address[] = [];
  Descriptor.lend(fd, it => {
    const at = isRemote ? Address.remote(it) : Address.local(it);
    if (at !== null && at.family !== 1) found.push(at);
    return 0;
  });
  return found.pop() ?? null;
}

export function address(fd: i32, isRemote: boolean): List {
  const at = placeOf(fd, isRemote);
  return at === null ? [] : [at.ip, at.family === 2 ? "IPv4" : "IPv6", at.port];
}

/** It can be read once the process has ended. */
export function follow(pid: i32): number {
  const made = sys.openProcess(pid);
  return typeof made === "number" ? made : made.toNumber();
}

export function statusOf(pid: i32): number {
  const status = new Int32Array(1), result = sys.waitForNumber(pid, status, 0, new BigInt64Array(18));
  return result < 0 ? result : status[0];
}

export function kill(pid: i32, signal: i32): number {
  return sys.kill(pid, signal & 127);
}

/** Descriptors and what is asked of them take turns. What comes back has the answers. */
export function poll(asked: List, ms: i32): List {
  const rows = new Int32Array(asked.map(it => (it as number) | 0)), all: List = [];
  sys.pollNumbers(rows, ms);
  for (let i = 1; i < rows.length; i += 2) all.push(rows[i] >>> 16);
  return all;
}
