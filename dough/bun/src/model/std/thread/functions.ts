"use on demand";
import { systemPoll } from "../../../../rust/calls.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { Wide } from "../../../../rust/wide.ts";
import { int } from "dough";
import type { Duration } from "../../core/time.ts";

export function sleep(time: Duration): void {
  "use inline";
  const room = pinned(new Vec<i16>());
  systemPoll(new Vec<i32>().all(), new Vec<i16>().all(), room.all(), int(new Wide(time / 0xf4240n, 0n).low & 0xffffffffn) | 0);
}
