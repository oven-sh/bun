"use dough";
import { asciiLower, textPlus } from "dough";

/** What comes before the first `separator`, or all. */
export function before(text: string, separator: string): string {
  const at = text.indexOf(separator);
  return at < 0 ? text : text.slice(0, at);
}

/** Spaces and tabs at the ends */
export function withoutBlanks(text: string): string {
  const isBlank = (at: int): boolean => text[at] === " " || text[at] === "\t";
  let start = 0, end = text.length;
  while (start < end && isBlank(start)) start++;
  while (start < end && isBlank(end - 1)) end--;
  return text.slice(start, end);
}

/** Only A to Z change. */
export function lowered(text: string): string {
  const quick = asciiLower(text);
  if (quick !== null) return quick;
  let all = "";
  for (const c of text) all = textPlus(all, asciiLower(c) ?? c);
  return all;
}
