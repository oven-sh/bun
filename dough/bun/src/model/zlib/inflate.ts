"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { Inflating, inflateInto, newInflating, readByInflating, resetInflating } from "../../../rust/zlib.ts";
import { Damage, ErrorKind, ThrownZlibErrorError } from "../../zlib/error.ts";
import { type Container, Status } from "../../zlib/inflate/index.ts";

export class Inflater implements Value {
  constructor(
    public first: Inflating,
    public second: Container,
  ) {}

  moved(): Inflater {
    return new Inflater(this.first, this.second);
  }

  become(this: Pinned<Inflater>, other: Inflater): void {
    this.first = other.first;
    this.second = other.second;
  }

  static new(container: Container): Inflater {
    return new Inflater(newInflating(container), container);
  }

  reset(this: Pinned<Inflater>): void {
    resetInflating(this.first);
  }

  inflateToVec(this: Pinned<Inflater>, input: Ref<Bytes>, out: Pinned<Buf>, max: usize): Status {
    const status = inflateInto(this.first, input.value, out, max);
    input.value = input.value.subarray(readByInflating(this.first));
    switch (status) {
      case 0:
        return Status.NeedsInput;
      case 1:
        return Status.NeedsOutput;
      case 2:
        return Status.NeedsDictionary;
      case 4:
        return Status.StreamEnd;
      default:
        throw new ThrownZlibErrorError({ kind: ErrorKind.Damaged, value: Damage.BlockType });
    }
  }
}
