"use on demand";
import { normalizeInto } from "../../../../../rust/texts.ts";
import { subarray } from "dough";

export function Bun__normalizeUTF16(form: u8, text: Lasting<u16[]>, len: usize, out: Lasting<u16[]>, capacity: usize): i32 {
  "use inline";
  return normalizeInto(form, subarray(text, 0, len), subarray(out, 0, capacity)) | 0;
}
