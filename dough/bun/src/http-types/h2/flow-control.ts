"use on demand";
import { Ref } from "../../../rust/core.ts";
import { maxI64, minI64, usizeOf } from "../../../rust/integers.ts";
import { i64, int, wrapI64, wrapU64 } from "dough";
import { ERROR_CODE_FLOW_CONTROL_ERROR, ThrownErrorCode } from "./frame.ts";

export const DEFAULT_WINDOW_SIZE: u32 = 0xffff;
export const MAX_WINDOW_SIZE: u32 = 0x7fffffff;

/** How much DATA we may still send. Negative after the peer lowers SETTINGS_INITIAL_WINDOW_SIZE (§6.9.2). */
export type SendWindow = i64;

export function newSendWindow(initial: u32): SendWindow {
  return i64(initial);
}

export function sendWindowAvailable(self: SendWindow): usize {
  "use inline";
  return usizeOf(wrapU64(maxI64(self, 0n)));
}

export function sendWindowConsume(self: SendWindow, octets: usize): SendWindow {
  "use inline";
  self = wrapI64(self - i64(octets));
  return self;
}

/** Applies a WINDOW_UPDATE. A window past 2^31-1 is a FLOW_CONTROL_ERROR and stays as it was (§6.9.1). */
export function sendWindowIncrease(self: Ref<SendWindow>, increment: u32): void {
  "use inline";
  sendWindowShift(self, i64(increment));
}

/** Applies a change of the peer's SETTINGS_INITIAL_WINDOW_SIZE, under the same limit (§6.9.2). */
export function sendWindowShift(self: Ref<SendWindow>, delta: i64): void {
  "use inline";
  const next = wrapI64(self.value + delta);
  if (next > i64(MAX_WINDOW_SIZE)) throw new ThrownErrorCode(ERROR_CODE_FLOW_CONTROL_ERROR);
  self.value = next;
}

/** How much DATA the peer may still send: the advertised size and what it has used of it. */
export class RecvWindow implements Value {
  constructor(
    readonly size: i64,
    readonly consumed: i64,
  ) {}

  withConsumed(value: i64): RecvWindow {
    "use inline";
    return new RecvWindow(this.size, value);
  }

  static new(initial: u32): RecvWindow {
    return new RecvWindow(i64(initial), 0n);
  }

  onData(octets: usize): RecvWindow {
    "use inline";
    let self: RecvWindow = this;
    self = self.withConsumed(wrapI64(self.consumed + i64(octets)));
    return self;
  }

  /** Returns true if the peer overran the window. `floor` is a larger size it may still go by (§6.5.3). */
  isOverflowed(floor: u32): boolean {
    "use inline";
    return this.consumed > maxI64(this.size, i64(floor));
  }

  /** Returns true once half the window is used. */
  needsUpdate(): boolean {
    "use inline";
    return this.consumed > 0n && this.consumed >= this.size / 2n;
  }
}

/** The increment of the next WINDOW_UPDATE, or 0. Gives those octets back to the peer. */
export function recvWindowTakeUpdate(self: Ref<RecvWindow>): u32 {
  "use inline";
  const increment = minI64(maxI64(self.value.consumed, 0n), i64(MAX_WINDOW_SIZE));
  self.value = self.value.withConsumed(wrapI64(self.value.consumed - increment));
  return int(increment & 0xffffffffn);
}
