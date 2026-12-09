"use dough";
// Datagrams go out many at a time
import { NOTHING } from "../crypto/reader.ts";
import type { Bytes } from "../crypto/reader.ts";
import { Address, Family } from "../net/address.ts";
import type { DatagramSocket } from "../net/datagram.ts";
import { Outlet } from "./link.ts";

const SLOT = 1536;
const SLOTS = 32;

class Letter implements Value {
  constructor(
    readonly bytes: Bytes,
    readonly to: Address,
  ) {}
}

let box: Bytes = NOTHING;
let sender: Socket | null = null;

export function flush(): void {
  sender?.sendAll();
  sender = null;
}

export class Socket extends Outlet {
  private letters: Letter[] = [];
  private isFull = false;
  private packets: int = 0;
  private bytes: int = 0;

  constructor(
    private readonly udp: DatagramSocket,
    private readonly tell: (packets: int, bytes: int) => void,
  ) {
    super(new Address(udp.local!.bytes.slice(0, udp.local!.family === Family.V4 ? 16 : 28)));
    udp.prepareForBulk();
  }

  get hasUnread(): boolean {
    return this.udp.hasUnread;
  }

  room(size: int): Bytes {
    if (sender !== this || this.letters.length === SLOTS) flush();
    if (this.isFull) return NOTHING;
    if (box.length === 0) box = new Uint8Array(SLOT * SLOTS);
    sender = this;
    return box.subarray(SLOT * this.letters.length, SLOT * this.letters.length + Math.min(size, SLOT));
  }

  send(size: int, to: Address): void {
    this.letters.push(new Letter(box.subarray(SLOT * this.letters.length, SLOT * this.letters.length + size), to));
  }

  /** What the kernel refuses for another reason than lack of room counts as lost on the way. */
  sendAll(): void {
    let at = 0;
    while (at < this.letters.length) {
      const from = at;
      const count = this.udp.sendMany(this.letters.length - from, (i, add) => add(this.letters[from + i].bytes, this.letters[from + i].to.bytes));
      if (count === 0) break;
      at += Math.max(count, 1);
    }
    for (let i = 0; i < at; i++) this.bytes += this.letters[i].bytes.length;
    this.packets += at;
    this.isFull = at < this.letters.length;
    this.letters = this.letters.slice(at).map(each => new Letter(each.bytes.slice(), each.to));
  }

  drained(): void {
    this.sendAll();
  }

  /** How much has gone since the last time */
  report(): void {
    if (this.packets > 0) this.tell(this.packets, this.bytes);
    this.packets = this.bytes = 0;
  }

  close(): void {
    this.udp.close();
    this.letters = [];
    this.isFull = false;
  }
}
