import { load16, load32, store16, store32, sys } from "dough";
import { Buffer } from "./bytes.ts";

/** The messages in which the kernel lists what is of a kind, without their heads */
export function listedByKernel(kind: u16): Buffer[] {
  const opened = sys.routingSocket(16, 3, 0), all: Buffer[] = [], request = new Uint8Array(32), reply = new Uint8Array(65536);
  if (typeof opened === "number") return check(false), all;
  using fd = opened;
  store32(request, 0, 32);
  store16(request, 4, kind);
  store16(request, 6, 0x301);
  check(sys.send(fd, request, 0) === 32);
  for (let count = sys.receive(fd, reply, 0); count > 0; count = sys.receive(fd, reply, 0)) {
    for (let at = 0; at + 16 <= count; at += (load32(reply, at) + 3) & ~3) {
      if (load16(reply, at + 4) <= 3) return all;
      all.push(Buffer.from(reply.subarray(at + 16, at + load32(reply, at))));
    }
  }
  return check(false), all;
}
