"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { checkedAddUsize } from "../../../rust/integers.ts";
import { type Aim, aim, aimed } from "../../../rust/pointers.ts";
import { int } from "dough";
import { immutableIndexOfChar } from "../../bun-core/string/immutable.ts";
import { ThrownAnyMysqlErrorError, errorSHORTREAD } from "../mysql/protocol/any-my-sqlerror.ts";
import { ThrownAnyPostgresError, anyPostgresErrorSHORTREAD } from "../postgres/any-postgres-error.ts";

/**
 * Cursor over a borrowed wire buffer. `Cell`-based so copies share the
 * offset and callers can read the cursor back after a short read.
 */
export class StackReader implements Value {
  constructor(
    readonly buffer: Bytes,
    readonly offset: Aim<usize>,
    readonly messageStart: Aim<usize>,
  ) {}

  markMessageStart(): void {
    "use inline";
    aim<usize>(this.messageStart, aimed(this.offset));
  }

  ensureCapacity(length: usize): boolean {
    "use inline";
    const addUsize = checkedAddUsize(aimed(this.offset), length);
    return addUsize !== null && this.buffer.length >= addUsize;
  }

  peek(): Bytes {
    "use inline";
    const to = this.offset;
    return this.buffer.subarray(aimed<usize>(to));
  }

  /** Clamps to `[0, buffer.len()]` in both directions. */
  skip(count: int): void {
    const offset = aimed<usize>(this.offset);
    if (count < 0) {
      aim<usize>(this.offset, Math.max(offset - Math.abs(count), 0));
      return;
    }
    const ucount = Math.abs(count);
    if (offset + ucount > this.buffer.length) {
      aim<usize>(this.offset, this.buffer.length);
      return;
    }
    aim<usize>(this.offset, offset + ucount);
  }

  read(count: usize): Bytes {
    const offset = aimed<usize>(this.offset);
    if (!this.ensureCapacity(count)) throw new ThrownAnyMysqlErrorError(errorSHORTREAD());
    aim<usize>(this.offset, offset + count);
    return this.buffer.subarray(offset, offset + count);
  }

  readAnyPostgresError(count: usize): Bytes {
    const offset = aimed<usize>(this.offset);
    if (!this.ensureCapacity(count)) throw new ThrownAnyPostgresError(anyPostgresErrorSHORTREAD());
    aim<usize>(this.offset, offset + count);
    return this.buffer.subarray(offset, offset + count);
  }

  readZ(): Bytes {
    const remaining = this.peek();
    const zero = immutableIndexOfChar(remaining, 0);
    if (zero !== null) {
      this.skip(zero + 1);
      return remaining.subarray(0, zero);
    }
    throw new ThrownAnyMysqlErrorError(errorSHORTREAD());
  }

  readZAnyPostgresError(): Bytes {
    const remaining = this.peek();
    const zero = immutableIndexOfChar(remaining, 0);
    if (zero !== null) {
      this.skip(zero + 1);
      return remaining.subarray(0, zero);
    }
    throw new ThrownAnyPostgresError(anyPostgresErrorSHORTREAD());
  }
}
