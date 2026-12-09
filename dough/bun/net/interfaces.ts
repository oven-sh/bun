"use dough";
"use on demand";
// What the kernel says of its interfaces
import { load16, load32, store16, store32, sys } from "dough";

export const enum Listing {
  Links = 18,
  Addresses = 22,
}

/** `each` gets a message without its head. Negative if it fails */
export function list(kind: Listing, each: (body: Uint8Array) => void): int {
  const opened = sys.routingSocket(16, 3, 0);
  if (typeof opened === "number") return opened;
  using fd = opened;
  const request = new Uint8Array(32);
  store32(request, 0, 32);
  store16(request, 4, kind);
  store16(request, 6, 0x301);
  const sent = sys.send(fd, request, 0), reply = new Uint8Array(65536);
  if (sent < 0) return sent;
  for (;;) {
    const count = sys.receive(fd, reply, 0);
    if (count <= 0) return count;
    for (let at = 0; at + 16 <= count; ) {
      const length = load32(reply, at);
      if (load16(reply, at + 4) <= 3 || length < 32 || at + length > count) return 0;
      each(reply.subarray(at + 16, at + length));
      at += (length + 3) & ~3;
    }
  }
}

export function attribute(body: Uint8Array, from: int, kind: u16): Uint8Array | null {
  for (let at = from; at + 4 <= body.length; ) {
    const length = load16(body, at);
    if (length < 4 || at + length > body.length) break;
    if (load16(body, at + 2) === kind) return body.slice(at + 4, at + length);
    at += (length + 3) & ~3;
  }
  return null;
}

export class Configured {
  hasFour = false;
  hasSix = false;
  /** How many bits of an address of IPv4 are the network's */
  readonly prefixes = new Map<u32, u8>();

  /** What everybody has does not count. */
  constructor() {
    const result = list(Listing.Addresses, body => {
      const ip = attribute(body, 8, 2) ?? attribute(body, 8, 1);
      if (ip?.length === 4) this.prefixes.set(load32(ip, 0), body[1]);
      if (ip?.length === 4 && load32(ip, 0) !== 0x0100007f) this.hasFour = true;
      if (ip?.length === 16 && !ip.every((byte, i) => byte === (i === 15 ? 1 : 0))) this.hasSix = true;
    });
    if (result < 0) this.hasFour = this.hasSix = true;
  }
}

let last: Configured | null = null;
let until: number = 0;

/** Or a second ago */
export function configuredNow(): Configured {
  const now = performance.now();
  if (last !== null && now < until) return last;
  until = now + 1000;
  return (last = new Configured());
}
