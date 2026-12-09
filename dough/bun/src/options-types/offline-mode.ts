"use on demand";
import { type Bytes, isText } from "../../rust/bytes.ts";

export const enum OfflineMode {
  Online,
  Latest,
  Offline,
}

const VALUES_PREFER: [OfflineMode, OfflineMode, OfflineMode] = [OfflineMode.Offline, OfflineMode.Latest, OfflineMode.Online];

export function preferGet(key: Bytes): OfflineMode | null {
  "use inline";
  const all: Lasting<OfflineMode[]> = [VALUES_PREFER[0], VALUES_PREFER[1], VALUES_PREFER[2]];
  const at = preferKeyIndex(key);
  return at < 3 ? all[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function preferKeyIndex(key: Bytes): u32 {
  "use inline";
  const x = key.length;
  if (x === 6) {
    if (isText(key, "latest")) return 1;
    if (isText(key, "online")) return 2;
    return 0xffffffff;
  }
  if (x === 7) {
    if (isText(key, "offline")) return 0;
    return 0xffffffff;
  }
  return 0xffffffff;
}
