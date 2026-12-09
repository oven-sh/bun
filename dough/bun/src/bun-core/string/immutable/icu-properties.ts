"use on demand";
import { isAsciiAlphanumeric, isAsciiLetter } from "../../../../rust/bytes.ts";
import { isAsciiCode } from "../../../../rust/formatting.ts";
import { callInternal } from "../../../../rust/script.ts";
import { ch } from "dough";
import { boolTaken, u32Given } from "../../../model/outside.ts";

/** `ID_Start` */
export function isIdStart(codePoint: u32): boolean {
  "use inline";
  if (codePoint <= 255 && isAsciiCode(codePoint)) return isAsciiLetter(codePoint);
  return boolTaken(callInternal("Bun__isIDStart", [u32Given(codePoint)]));
}

/** `ID_Continue` */
export function isIdContinue(codePoint: u32): boolean {
  "use inline";
  if (codePoint <= 255 && isAsciiCode(codePoint)) return isAsciiAlphanumeric(codePoint) || codePoint === ch("_");
  return boolTaken(callInternal("Bun__isIDContinue", [u32Given(codePoint)]));
}
