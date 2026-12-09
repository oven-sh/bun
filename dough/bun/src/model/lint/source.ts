"use on demand";
import { bytesNear } from "../../../rust/bytes.ts";
import { mappedList } from "../../../rust/vec.ts";
import { mentionBit } from "../../sema/hir.ts";

export function bitOfName(text: string): u32 {
  return mentionBit(bytesNear(text));
}

export function bitsOfNames(texts: Lasting<string[]>): Lasting<u32[]> {
  "use inline";
  return mappedList<string, u32>(texts, item => bitOfName(item)).all();
}
