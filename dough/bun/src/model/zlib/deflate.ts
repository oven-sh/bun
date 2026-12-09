"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Deflating, deflateInto, newDeflating, readByDeflating } from "../../../rust/zlib.ts";
import { type Container, Flush, type Options, Status } from "../../zlib/deflate/index.ts";
import { ErrorKind, ThrownZlibErrorError } from "../../zlib/error.ts";

const DEFLATE_LIMITED_TABLE: Inline<Bytes, 6> = new Uint8Array([0, 5, 1, 2, 3, 4]);

export function compress(input: Bytes, out: Pinned<Buf>, container: Container, options: Options): void {
  const stream = newDeflater(container, options);
  for (;;) {
    const ref = new Ref<Bytes>(input);
    let given: Status;
    try {
      given = deflaterDeflateLimited(stream, ref, out, 0x10000, Flush.Finish);
    } finally {
      input = ref.value;
    }
    if (given !== Status.NeedsOutput) break;
  }
}

export function newDeflater(container: Container, options: Options): Gc<Ref<Deflating>> {
  const { level, strategy, windowBits, memoryLevel } = options;
  if (!(windowBits >= 8 && windowBits <= 15) || !(memoryLevel >= 1 && memoryLevel <= 9)) {
    throw new ThrownZlibErrorError({ kind: ErrorKind.InvalidParameter });
  }
  return boxed<Deflating>(newDeflating(container, level, strategy, windowBits, memoryLevel));
}

export function deflaterDeflateLimited(self: Ref<Deflating>, input: Ref<Bytes>, out: Pinned<Buf>, room: usize, flush: Flush): Status {
  const number = DEFLATE_LIMITED_TABLE[flush];
  const status = deflateInto(self.value, input.value, out, room, number);
  input.value = input.value.subarray(readByDeflating(self.value));
  switch (status) {
    case 0:
      return Status.NeedsInput;
    case 1:
      return Status.NeedsOutput;
    case 2:
      return Status.StreamEnd;
    case 3:
      throw new ThrownZlibErrorError({ kind: ErrorKind.InvalidState });
    default:
      throw new ThrownZlibErrorError({ kind: ErrorKind.InputAfterFinish });
  }
}
