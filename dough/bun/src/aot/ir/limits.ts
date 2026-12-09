"use on demand";
"use among threads";
import { u64 } from "dough";
import { Architecture, type LimitId, limitIdValueOnArm64, limitIdValueOnX8664 } from "../../codegen/aot-schema-interface.ts";

export function limitIdValue(self: LimitId, architecture: Architecture): u64 {
  "use inline";
  if (architecture === Architecture.ARM64) return limitIdValueOnArm64(self);
  return limitIdValueOnX8664(self);
}
