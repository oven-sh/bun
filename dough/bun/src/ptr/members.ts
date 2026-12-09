"use on demand";
import { Process } from "../ahead.ts";
import type { ArrayHashMapRefPtrProcessUnitByAddress } from "../collections/array-hash-map.ts";

export function dropArrayHashMapRefPtrProcessUnitByAddress(arrayHashMap: Pinned<ArrayHashMapRefPtrProcessUnitByAddress>): void {
  for (const key of arrayHashMap.keys.all()) key.drop(Process);
}
