// See HAS_GROWN in engine/host/guests.ts
import * as C from "../calls.ts";
import { openSync, writeSync } from "../node-fs.ts";

declare function $pathOfLessons(): string;

export function $exitWith(code: int): never {
  const used = new BigInt64Array(18), line = new TextEncoder().encode("It has begun to compute:\n");
  C.usage(0, used);
  try {
    if (used[0] + used[2] > 0n || used[1] + used[3] > 100000n) writeSync(openSync($pathOfLessons(), 0o2406001), line, 0, line.length, null);
  } catch {}
  $exitAtOnce(code);
}
