"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import type { EngineModuleId } from "../../model/aot-interface/engine/shared.ts";
import { bunAotEntryModuleIds, bunAotImage, bunAotImageMutAndSymbols } from "../../model/aot-interface/linked.ts";
import type { DynAny_3 } from "../../model/core/any.ts";

export function engineResultImage(self: DynAny_3): Bytes | null {
  return bunAotImage(self);
}

export function engineResultImageMutAndSymbols(self: DynAny_3): [Bytes | null, Bytes] {
  "use inline";
  return bunAotImageMutAndSymbols(self);
}

export function engineResultEntryModuleIds(self: DynAny_3): Lasting<EngineModuleId[]> {
  return bunAotEntryModuleIds(self);
}
