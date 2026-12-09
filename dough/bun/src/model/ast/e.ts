"use on demand";
import { bytesOfUnits, unitsOfBytes } from "../../../rust/units.ts";
import { bitOf, int, u64 } from "dough";
import { EString } from "../../ast/e.ts";

export function slice16(it: Pinned<EString>): Lasting<u16[]> {
  return unitsOfBytes(it.data);
}

export function slice16ForQuotes(it: Pinned<EString>): Lasting<u16[]> {
  "use inline";
  return unitsOfBytes(it.data.subarray(0, Math.min(it.data.length, 0x802)));
}

export function initUtf16(data: Lasting<u16[]>): EString {
  "use inline";
  return new EString(
    bytesOfUnits(data),
    /* next */ null,
    /* end */ null,
    /* ropeLen */ 0,
    /* preferTemplate */ false,
    /* isUtf16 */ true,
    /* tomlDatetime */ null,
  );
}

export function len(it: Pinned<EString>): usize {
  "use inline";
  if (it.ropeLen > 0) return it.ropeLen;
  return int(u64(it.data.length) >> u64(bitOf(it.isUtf16)));
}
