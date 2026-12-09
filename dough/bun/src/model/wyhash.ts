"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import type { Wyhash11 } from "../wyhash/index.ts";

/** What it is given is short. */
export function update(it: Pinned<Wyhash11>, b: Bytes): void {
  while (it.bufLen + b.length >= 32) {
    const at = 32 - it.bufLen;
    const some = b.subarray(0, at);
    const rest = b.subarray(at);
    it.buf.set(some, it.bufLen);
    it.state = it.state.round(it.buf);
    it.state = it.state.withMsgLen(it.state.msgLen + 32);
    it.bufLen = 0;
    b = rest;
  }
  it.buf.set(b, it.bufLen);
  it.bufLen += b.length;
}
