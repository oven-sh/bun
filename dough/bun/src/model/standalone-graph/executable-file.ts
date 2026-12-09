"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { Vec } from "../../../rust/vec.ts";
import { addressOfBytes, u64 } from "dough";
import { type ReadOnce, ThrownMappedFileReadOnce } from "../../exe-format/mapped-file.ts";
import { isUnread } from "../exe-format/mapped-file.ts";
import { UntouchedPages } from "../../standalone-graph/executable-file.ts";
import type { File } from "../../sys/file.ts";

export function fillBehindEnd(given: Pinned<File>, bytes: Pinned<ReadOnce>, given2: u64): void {
  throw new ThrownMappedFileReadOnce(bytes);
}

export function UntouchedPagesOf(addresses: [usize, usize]): UntouchedPages | null {
  return new UntouchedPages(addresses, 0x1000, new Vec<boolean>());
}

export function UntouchedPagesHold(it: UntouchedPages, bytes: Bytes): boolean {
  "use inline";
  return isUnread(addressOfBytes(bytes) - it.addresses[0], bytes.length);
}
