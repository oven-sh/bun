"use dough";
import { Datagrams, Descriptor, isWithThreads, load32, store32, sys } from "dough";
import type { Errno } from "dough";
import { Address, Family } from "./address.ts";
import { Ready, Watched } from "./poller.ts";

export const enum Binding {
  ReusesPort = 4,
  Only6 = 8,
  ReusesAddress = 16,
  HearsOfErrors = 128,
}

const AGAIN = -11;
const INVALID = -22;
const CANNOT_CUT = -5;
const MOST_READS = 32;
const NOTHING = new Uint8Array(0);
const DATAGRAMS = 0o4002;
class Room {
  readonly all = new Datagrams();
}
/** What is sent while others are handed out needs a room of its own. */
let incoming: Room | null = null;
let outgoing: Room | null = null;

export abstract class Receiver {
  abstract received(payload: Uint8Array, sender: Uint8Array): void;
  /** After those that have come together */
  paused(mayGoOn: boolean): void {}
  abstract drained(): void;
  abstract failed(error: int, isAboutWhatWasSent: boolean): void;
}

/** 0 if it is for them */
export function unfitForDatagrams(fd: Descriptor): int {
  const type = new Uint8Array(4);
  const family = Address.local(fd)?.family;
  return sys.getOption(fd, 1, 3, type) || (type[0] === 2 && (family === Family.V4 || family === Family.V6) ? 0 : INVALID);
}

export class DatagramSocket extends Watched {
  /** With others waiting for the same datagrams, it takes one at a time. */
  isShared = false;
  private sendsJoined = false;
  private getsJoined = false;
  /** The kernel knows nothing of it, and what it sends gets lost. */
  private pretended: Address | null = null;

  private constructor(
    fd: Own<Descriptor>,
    private readonly owner: Receiver,
  ) {
    super(fd);
  }

  static adopting(fd: Own<Descriptor>, owner: Receiver): DatagramSocket | Errno {
    const made = new DatagramSocket(fd, owner);
    const result = made.want(Ready.ToRead);
    if (result === 0) return made;
    made.release()?.release();
    return result as Errno;
  }

  static bound(address: Address, how: u32, owner: Receiver): DatagramSocket | Errno {
    const fd = sys.socket(address.family === Family.V6 ? Family.V6 : Family.V4, DATAGRAMS);
    if (typeof fd === "number") return fd;
    if ((how & Binding.ReusesAddress) !== 0) sys.setOption(fd, 1, 2, 1);
    if ((how & Binding.ReusesPort) !== 0) sys.setOption(fd, 1, 15, 1);
    const refusal = address.family === Family.V6 ? sys.setOption(fd, 41, 26, (how & Binding.Only6) !== 0 ? 1 : 0) : 0;
    if ((how & Binding.HearsOfErrors) !== 0) sys.setOption(fd, 0, 11, 1);
    if ((how & Binding.HearsOfErrors) !== 0 && address.family === Family.V6) sys.setOption(fd, 41, 25, 1);
    const bound = refusal || sys.bind(fd, address.bytes);
    const made = new DatagramSocket(fd, owner);
    const result = bound || made.want(Ready.ToRead);
    if (result === 0) return made;
    made.close();
    return result as Errno;
  }

  /** It has to be told to `listen`. */
  static unbound(family: Family, owner: Receiver): DatagramSocket | Errno {
    const fd = sys.socket(family, DATAGRAMS);
    return typeof fd === "number" ? fd : new DatagramSocket(fd, owner);
  }

  listen(): int {
    return this.want(Ready.ToRead);
  }

  askForRoom(): void {
    if (this.pretended === null) this.want(Ready.ToRead | Ready.ToWrite);
  }

  /** Datagrams are not split on their way, and those in a row pass the kernel as one. */
  prepareForBulk(): void {
    this.with(fd => sys.setOption(fd, 0, 10, 3));
    this.with(fd => sys.setOption(fd, 41, 23, 3));
    this.sendsJoined = this.with(fd => sys.setOption(fd, 17, 103, 0)) === 0;
    this.getsJoined = this.with(fd => sys.setOption(fd, 17, 104, 1)) === 0;
  }

  /** There is a route. Nothing is sent to find out. */
  static canReach(address: Address): boolean {
    const probe = sys.socket(address.family === Family.V6 ? Family.V6 : Family.V4, DATAGRAMS);
    if (typeof probe === "number") return false;
    using fd = probe;
    return sys.connect(fd, address.bytes) === 0;
  }

  static pretending(address: Address, owner: Receiver): DatagramSocket | Errno {
    const fd = sys.newEvent(0, 0o4000);
    const made = typeof fd === "number" ? fd : DatagramSocket.adopting(fd, owner);
    if (typeof made !== "number") made.pretended = Address.parse(address.ip, address.port || 39999);
    return made;
  }

  pretendToReceive(payload: Uint8Array, sender: Address): void {
    if (!this.isClosed) this.owner.received(payload, sender.bytes);
  }

  /** Runs `use` if it is open. */
  with(use: (fd: Descriptor) => int): int {
    const fd = this.descriptor();
    return fd === null ? -9 : this.pretended !== null ? 0 : use(fd);
  }

  get hasUnread(): boolean {
    return this.pretended === null && this.with(fd => sys.receive(fd, NOTHING, 0x42)) >= 0;
  }

  /** True if there were any. */
  private tellOfErrors(): boolean {
    const error = new Uint8Array(4);
    let found = false;
    while (this.with(fd => sys.getOption(fd, 1, 4, error) || sys.receive(fd, NOTHING, 0x2040)) >= 0) {
      found = true;
      this.owner.failed(0 - (load32(error, 0) || 111), true);
    }
    if (found || load32(error, 0) === 0) return found;
    this.owner.failed(0 - load32(error, 0), false);
    return true;
  }

  /** `Datagrams` are not for while there are threads. */
  private receiveSingly(): void {
    if (this.getsJoined) this.getsJoined = this.with(fd => sys.setOption(fd, 17, 104, 0)) !== 0;
    const payload = new Uint8Array(65536), sender = new Uint8Array(28);
    for (let reads = 1; reads <= MOST_READS && !this.isClosed; reads++) {
      const length = this.with(fd => sys.receiveFrom(fd, payload, 0x40, sender));
      if (length < 0 && length !== AGAIN) this.owner.failed(length, false);
      if (length < 0) break;
      this.owner.received(payload.subarray(0, length), sender);
    }
    this.owner.paused(false);
  }

  private sendSingly(count: int, each: (i: int, add: (payload: Uint8Array, to: Uint8Array) => boolean) => boolean): int {
    let result = 1;
    for (let sent = 0; sent < count; sent++) {
      each(sent, (payload, to) => (result = this.send(payload, to)) === 1);
      if (result !== 1) return sent > 0 ? sent : result;
    }
    return count;
  }

  private receive(): void {
    if (isWithThreads()) return this.receiveSingly();
    // A callback may wait for the loop.
    const room = incoming ?? new Room();
    incoming = null;
    for (let reads = 1; reads <= MOST_READS; reads++) {
      const count = this.with(fd => room.all.receive(fd, this.isShared ? 1 : 8, this.getsJoined));
      if (count < 0 && count !== AGAIN && !this.isClosed) this.owner.failed(count, false);
      for (let i = 0; i < count && i < 8; i++) {
        const payload = room.all.payload(i), piece = room.all.pieceSize(i) || 65536;
        for (let at = 0; (at === 0 || at < payload.length) && !this.isClosed; at += piece) {
          this.owner.received(payload.subarray(at, at + piece), room.all.sender(i));
        }
      }
      this.owner.paused(count === 8 && reads < MOST_READS && !this.isClosed);
      if (count < 8) break;
    }
    incoming = room;
  }

  ready(events: u32): void {
    const hasFailed = (events & Ready.Failed) !== 0 && this.tellOfErrors();
    if ((events & Ready.ToRead) !== 0 || (!hasFailed && events !== Ready.ToWrite)) this.receive();
    if ((events & Ready.ToWrite) === 0 || this.isClosed) return;
    this.want(Ready.ToRead);
    this.owner.drained();
  }

  /** 1, or 0 if it has to wait. `to` is empty if it is connected. */
  send(payload: Uint8Array, to: Uint8Array): int {
    const result = this.with(fd => (to.length === 0 ? sys.send(fd, payload, 0x40) : sys.sendTo(fd, payload, 0x40, to)));
    if (result !== AGAIN) return result < 0 ? result : 1;
    this.want(Ready.ToRead | Ready.ToWrite);
    return 0;
  }

  /** How many have gone. `each` gives one to `add`, and must not send anything itself. */
  sendMany(count: int, each: (i: int, add: (payload: Uint8Array, to: Uint8Array) => boolean) => boolean): int {
    if (this.pretended !== null) return count;
    if (isWithThreads()) return this.sendSingly(count, each);
    const room = (outgoing ??= new Room());
    let sent = 0, joins = this.sendsJoined;
    while (sent < count) {
      let end = sent;
      room.all.clear();
      while (end < count && each(end, (payload, to) => room.all.add(payload, to, joins))) end++;
      const result = end === sent ? -90 : this.with(fd => room.all.send(fd));
      if (result < 0 && result !== AGAIN && joins) {
        this.sendsJoined &&= result !== CANNOT_CUT;
        joins = false;
        continue;
      }
      if (result < 0 && result !== AGAIN) return sent > 0 ? sent : result;
      sent += Math.max(result, 0);
      if (sent === end) continue;
      this.want(Ready.ToRead | Ready.ToWrite);
      break;
    }
    return sent;
  }

  connect(to: Address[]): int {
    return to.some(address => this.with(fd => sys.connect(fd, address.bytes)) === 0) ? 0 : this.with(fd => sys.connect(fd, to[0].bytes));
  }

  disconnect(): int {
    return this.with(fd => sys.connect(fd, new Uint8Array(16)));
  }

  private setForEither(four: u8, six: u8, value: i32): int {
    const result = this.with(fd => sys.setOption(fd, 41, six, value));
    return result === -92 || result === INVALID ? this.with(fd => sys.setOption(fd, 0, four, value)) : result;
  }

  setBroadcast(yes: boolean): int {
    return this.with(fd => sys.setOption(fd, 1, 6, yes ? 1 : 0));
  }

  setLoopback(yes: boolean): int {
    return this.setForEither(34, 19, yes ? 1 : 0);
  }

  setHops(most: i32, isForGroups: boolean): int {
    return most < 1 || most > 255 ? INVALID : isForGroups ? this.setForEither(33, 18, most) : this.setForEither(2, 16, most);
  }

  setInterface(to: Address): int {
    if (to.family === Family.V6) return this.with(fd => sys.setOption(fd, 41, 17, load32(to.bytes, 24) | 0));
    return to.bytes[4] >> 4 === 14 ? INVALID : this.with(fd => sys.setMembership4(fd, 0, 32, to.bytes.subarray(4, 8)));
  }

  /** All have the same family. */
  setMembership(group: Address, source: Address | null, through: Address | null, joins: boolean): int {
    if (group.family === Family.V4) {
      const request = new Uint8Array(source === null ? 8 : 12);
      request.set(group.bytes.subarray(4, 8));
      if (through !== null) request.set(through.bytes.subarray(4, 8), 4);
      if (source !== null) request.set(source.bytes.subarray(4, 8), 8);
      return this.with(fd => sys.setMembership4(fd, 0, source === null ? (joins ? 35 : 36) : joins ? 39 : 40, request));
    }
    const request = new Uint8Array(source === null ? 20 : 264);
    store32(request, source === null ? 16 : 0, through === null ? 0 : load32(through.bytes, 24));
    if (source === null) {
      request.set(group.bytes.subarray(8, 24));
      return this.with(fd => sys.setMembership6(fd, 41, joins ? 20 : 21, request));
    }
    request.set(group.bytes, 8);
    request.set(source.bytes, 136);
    return this.with(fd => sys.setSource6(fd, 41, joins ? 46 : 47, request));
  }

  /** It only asks if `size` is 0. */
  bufferSize(size: i32, isForReceiving: boolean): int {
    const name = isForReceiving ? 8 : 7;
    if (size !== 0) return this.with(fd => sys.setOption(fd, 1, name, size)) || size;
    const value = new Uint8Array(4);
    return this.with(fd => sys.getOption(fd, 1, name, value)) || load32(value, 0);
  }

  get local(): Address | null {
    const fd = this.descriptor();
    return fd === null ? null : (this.pretended ?? Address.local(fd));
  }

  get remote(): Address | null {
    const fd = this.descriptor();
    return fd === null ? null : (this.pretended ?? Address.remote(fd));
  }

  close(): void {
    this.dispose();
  }
}
