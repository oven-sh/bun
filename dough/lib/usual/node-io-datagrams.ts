// What plain/dgram.ts stands on. What is negative is an error.
import { Descriptor, load32, store32, sys } from "dough";
import { Address, Family } from "../../bun/net/address.ts";
import { Buffer } from "./bytes.ts";

type List = Gc<unknown[]>;

const DATAGRAMS = 0o2004002, INVALID = -22;
const room = new Uint8Array(65536);

export function bound(host: string, port: number, reusesAddress: boolean, reusesPort: boolean, isOnly6: boolean): number {
  const address = Address.parse(host, port & 65535);
  if (address === null) return INVALID;
  const is6 = address.family === Family.V6, made = sys.socket(is6 ? 10 : 2, DATAGRAMS);
  if (typeof made === "number") return made;
  if (reusesAddress) sys.setOption(made, 1, 2, 1);
  if (reusesPort) sys.setOption(made, 1, 15, 1);
  if (is6) sys.setOption(made, 41, 26, isOnly6 ? 1 : 0), sys.setOption(made, 41, 25, 1);
  sys.setOption(made, 0, 11, 1);
  const result = sys.bind(made, address.bytes), fd = made.toNumber();
  if (result < 0) Descriptor.close(fd);
  return result < 0 ? result : fd;
}

/** It parts if `host` is empty. */
export function join(fd: i32, host: string, port: number): number {
  const bytes = host === "" ? new Uint8Array(16) : Address.parse(host, port & 65535)?.bytes;
  return bytes === undefined ? INVALID : Descriptor.lend(fd, it => sys.connect(it, bytes));
}

/** To what it has joined if `host` is empty */
export function send(fd: i32, bytes: Buffer, host: string, port: number): number {
  if (host === "") return Descriptor.lend(fd, it => sys.send(it, bytes.$items, 0x4040));
  const to = Address.parse(host, port & 65535);
  return to === null ? INVALID : Descriptor.lend(fd, it => sys.sendTo(it, bytes.$items, 0x4040, to.bytes));
}

export function receive(fd: i32): List | number {
  const from = new Address(new Uint8Array(28)), count = Descriptor.lend(fd, it => sys.receiveFrom(it, room, 0x40, from.bytes));
  if (count < 0) return count;
  const found: List = [Buffer.$of(room.slice(0, count)), from.port, from.ip, from.family === Family.V6 ? "IPv6" : "IPv4"];
  return found;
}

/** What has come back about something that was sent, or 0 */
export function complaint(fd: i32): number {
  const found = new Uint8Array(4);
  return Descriptor.lend(fd, it => sys.getOption(it, 1, 4, found) || sys.receive(it, new Uint8Array(0), 0x2040)) < 0 ? 0 : 0 - (load32(found, 0) || 111);
}

export function optionOfEither(fd: i32, four: i32, six: i32, value: i32): number {
  const result = Descriptor.lend(fd, it => sys.setOption(it, 41, six & 255, value));
  return result === -92 || result === INVALID ? Descriptor.lend(fd, it => sys.setOption(it, 0, four & 255, value)) : result;
}

export function bufferSize(fd: i32, isForReceiving: boolean): number {
  const found = new Uint8Array(4);
  return Descriptor.lend(fd, it => sys.getOption(it, 1, isForReceiving ? 8 : 7, found)) || load32(found, 0);
}

export function sendThrough(fd: i32, host: string): number {
  const to = Address.parse(host, 0);
  if (to === null || (to.family === Family.V4 && to.bytes[4] >> 4 === 14)) return INVALID;
  return Descriptor.lend(fd, it => (to.family === Family.V6 ? sys.setOption(it, 41, 17, to.zone | 0) : sys.setMembership4(it, 0, 32, to.bytes.subarray(4, 8))));
}

/** `source` and `through` may be empty. */
export function membership(fd: i32, group: string, source: string, through: string, joins: boolean): number {
  const to = Address.parse(group, 0), from = Address.parse(source, 0), by = Address.parse(through, 0);
  if (to === null || (source !== "" && from?.family !== to.family) || (through !== "" && by?.family !== to.family)) return INVALID;
  const request = new Uint8Array(to.family === Family.V4 ? (from === null ? 8 : 12) : from === null ? 20 : 264);
  if (to.family === Family.V4) {
    request.set(to.bytes.subarray(4, 8));
    if (by !== null) request.set(by.bytes.subarray(4, 8), 4);
    if (from !== null) request.set(from.bytes.subarray(4, 8), 8);
    return Descriptor.lend(fd, it => sys.setMembership4(it, 0, from === null ? (joins ? 35 : 36) : joins ? 39 : 40, request));
  }
  store32(request, from === null ? 16 : 0, by?.zone ?? 0);
  request.set(from === null ? to.bytes.subarray(8, 24) : to.bytes, from === null ? 0 : 8);
  if (from === null) return Descriptor.lend(fd, it => sys.setMembership6(it, 41, joins ? 20 : 21, request));
  request.set(from.bytes, 136);
  return Descriptor.lend(fd, it => sys.setSource6(it, 41, joins ? 46 : 47, request));
}
