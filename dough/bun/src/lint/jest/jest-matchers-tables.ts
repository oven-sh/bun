"use on demand";
"use among threads";
import { INLINE_SNAPSHOT_MATCHERS_BITS } from "./tables.ts";

export const MAY_HAVE_SNAPSHOT_TABLE: Lasting<u32[]> = [INLINE_SNAPSHOT_MATCHERS_BITS[0], INLINE_SNAPSHOT_MATCHERS_BITS[1]];
