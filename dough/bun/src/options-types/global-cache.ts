"use on demand";
import { type Bytes, isText } from "../../rust/bytes.ts";

export const enum GlobalCache {
  allow_install,
  read_only,
  auto,
  force,
  fallback,
  disable,
}

const VALUES_MAP: [GlobalCache, GlobalCache, GlobalCache, GlobalCache] = [
  GlobalCache.auto,
  GlobalCache.force,
  GlobalCache.disable,
  GlobalCache.fallback,
];

const GET_TABLE_3: Lasting<GlobalCache[]> = [VALUES_MAP[0], VALUES_MAP[1], VALUES_MAP[2], VALUES_MAP[3]];

export function globalCacheCanUse(self: GlobalCache, hasANodeModulesFolder: boolean): boolean {
  // When there is a node_modules folder, we default to false
  // When there is NOT a node_modules folder, we default to true
  // That is the difference between these two branches.
  if (hasANodeModulesFolder) {
    switch (self) {
      case GlobalCache.fallback:
      case GlobalCache.allow_install:
      case GlobalCache.force:
        return true;
      default:
        return false;
    }
  } else {
    switch (self) {
      case GlobalCache.read_only:
      case GlobalCache.fallback:
      case GlobalCache.allow_install:
      case GlobalCache.auto:
      case GlobalCache.force:
        return true;
      default:
        return false;
    }
  }
}

export function globalCacheIsEnabled(self: GlobalCache): boolean {
  return self !== GlobalCache.disable;
}

export function mapGet(globalCacheComptimeStringMapMAP: true, key: Bytes): GlobalCache | null {
  "use inline";
  const at = mapKeyIndex(key);
  return at < 4 ? GET_TABLE_3[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function mapKeyIndex(key: Bytes): u32 {
  "use inline";
  switch (key.length) {
    case 4:
      if (isText(key, "auto")) return 0;
      return 0xffffffff;
    case 5:
      if (isText(key, "force")) return 1;
      return 0xffffffff;
    case 7:
      if (isText(key, "disable")) return 2;
      return 0xffffffff;
    case 8:
      if (isText(key, "fallback")) return 3;
      return 0xffffffff;
    default:
      return 0xffffffff;
  }
}
