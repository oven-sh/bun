"use on demand";
import { MemoryCost } from "../../../../ahead.ts";
import type { DevServer } from "../../../../runtime/bake/dev-server/render.ts";

export function memoryCostDetailed(given: DevServer): MemoryCost {
  return MemoryCost.default();
}
