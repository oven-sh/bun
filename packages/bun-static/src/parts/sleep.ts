// Tells the runtime which objects may sleep. See sleep.h.

import type { Image } from "../image";
import { RUNTIME } from "../runtime";
import { decoyShape } from "./annotations";
import type { Proven } from "./facts";
import { allStructs } from "./packing";

/** Returns the address of the SleepRules, or 0 if no object may sleep. */
export function placeSleepRules(
  image: Image,
  proven: Proven | undefined,
  { withAttic, withRecords }: { withAttic?: boolean; withRecords?: boolean },
) {
  const lastHeader = (allStructs().length + RUNTIME.STRUCT_BIAS) * 2 ** RUNTIME.STRUCT_SHIFT;
  if (!withAttic || withRecords || lastHeader >= RUNTIME.IS_ASLEEP) return 0;
  // See the end of "write_facts" in solver/facts.h.
  const hashes = Uint32Array.from(new Set(proven?.words.subarray(-1 - proven.words.at(-1)!, -1))).sort();
  return image.array([...decoyShape(), ...decoyShape(), hashes.length, ...hashes]);
}
