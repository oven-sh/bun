"use dough";
// The names of fields come again and again.
import { atom, fixed, hasLatin1, latin1 } from "dough";

const LONGEST = 32;
/** Two for each place */
const known = fixed<string>(512, "");

export function spelledAt(bytes: Uint8Array, at: usize, end: usize): string {
  const count = end - at;
  if (count < 2 || count > LONGEST) return latin1(bytes.subarray(at, end));
  const place = ((count * 37 + bytes[at] * 7 + bytes[end - 1] * 3 + bytes[end - 2] * 11 + bytes[at + (count >> 1)]) & 255) * 2;
  for (let i = place; i < place + 2; i++) if (known[i].length === count && hasLatin1(bytes, at, known[i])) return known[i];
  known[place + 1] = known[place];
  return (known[place] = atom(latin1(bytes.subarray(at, end))));
}
