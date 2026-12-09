// Made by tools/from-rust/bun.sh.
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { Buf } from "../../rust/buf.ts";
import { pinned } from "../../rust/vec.ts";
import { Output } from "./records-2.ts";

export function outputResumeRing(cpu: D, ring: Pinned<Buf>, position: usize, end: usize): Pinned<Output> {
  const end2 = Math.min(end, ring.room.length);
  ring.lengthen(end2);
  return pinned(new Output(ring.room.subarray(0, end2), position));
}

export function outputAppend(cpu: D, output: Pinned<Output>, bytes: Bytes): usize {
  const len = Math.min(bytes.length, output.bytes.length - output.position);
  output.bytes.set(bytes.subarray(0, len), output.position);
  output.position += len;
  return len;
}

export function outputLend(cpu: D, output: Pinned<Output>, len: usize): Bytes {
  const end = output.position + Math.min(len, output.bytes.length - output.position);
  return output.bytes.subarray(0, end);
}
