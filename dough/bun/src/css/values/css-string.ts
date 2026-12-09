"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import type { Printer } from "../printer.ts";

export function cssStringFnsToCss(this_: Bytes, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return dest.serializeString(this_);
}
