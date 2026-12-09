"use on demand";
import { u64 } from "dough";

/**
 * A `now_ns` the caller has no reading to share for. The JS park hook takes its own only if
 * it reaches the idle sweep, so passing this costs nothing on the paths that never park.
 */
export const NOW_NS_UNKNOWN: u64 = 0n;
