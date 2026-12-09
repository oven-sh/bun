// Made by tools/from-rust/bun.sh.
import type { Bytes } from "../rust/bytes.ts";
import { SmallChars } from "./records-9.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_TERRITORY } from "./literals-2.ts";
import { findReplacement } from "./icu-common-locresdata.ts";
import { regionLookUp } from "./icu-i18n-region.ts";
import { deferOom_Bool } from "./icu-common-memory.ts";

/** Resolves an alias or a deprecated code. Without a successor the result is `None`, `code`, or no code of a region. */
export function getRegion(code: Bytes): Pinned<SmallChars> | null {
  let result: boolean | ThrownUErrorCode;
  try {
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  const x: boolean | null = deferOom_Bool(result);
  if (x === null) return null;
  if (x) return regionLookUp(code);
  return findReplacement(BYTES_TERRITORY, code);
}
