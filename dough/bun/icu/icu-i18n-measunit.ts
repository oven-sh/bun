// Made by tools/from-rust/bun.sh.
import { ch } from "dough";
import { wrappingSub } from "../rust/core.ts";
import { cut, isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { pinned } from "../rust/vec.ts";
import { MeasureUnitKind } from "./records-7.ts";
import type { MeasureUnit } from "./records-7.ts";
import { BYTES_CONCENTR_2F_PERCENT } from "./literals.ts";
import { BUILT_IN_KEYS } from "./tables-4.ts";
import { packedStrsAt_2393915 } from "./icu-common-packed-strs.ts";
import { measunitExtraParserParse } from "./icu-i18n-measunit-extra.ts";
import { measureUnitImplSerialize } from "./icu-i18n-measunit-extra-2.ts";

export function hasSubtype(key: Bytes, identifier: Bytes): boolean {
  "use inline";
  const at = wrappingSub(key.length, identifier.length);
  const parts: [Bytes, Bytes] | null = at <= key.length ? [cut(key, 0, at), cut(key, at)] : null;
  if (parts !== null && parts[0].length >= 1 && parts[0][parts[0].length - 1] === ch("/")) {
    const subtype = parts[1];
    if (isSame(subtype, identifier)) return true;
  }
  return false;
}

export function MEASURE_UNIT_PERCENT(): MeasureUnit {
  return { kind: MeasureUnitKind.Named, value: BYTES_CONCENTR_2F_PERCENT };
}

/** Takes "meter", "meter-per-second" or "byte-per-day". Fails if the data of the units have been trimmed. */
export function measureUnitForIdentifier(identifier: Bytes): MeasureUnit {
  "use inline";
  return measureUnitParse(identifier);
}

export function measureUnitParse(identifier: Bytes): MeasureUnit {
  "use cold";
  const parsed = pinned(measunitExtraParserParse(identifier));
  measureUnitImplSerialize(parsed);
  let found: Bytes | null = null;
  for (let i = 0; i < 238; i++) {
    const item: Bytes = packedStrsAt_2393915(BUILT_IN_KEYS, i);
    if (hasSubtype(item, parsed.identifier.bytes())) {
      found = item;
      break;
    }
  }
  const result: Bytes | null = found;
  if (result !== null) {
    return { kind: MeasureUnitKind.Named, value: result };
  }
  return { kind: MeasureUnitKind.Parsed, value: parsed };
}
