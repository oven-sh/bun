"use on demand";
import { type Bytes, bytesOf, isText } from "../../rust/bytes.ts";

export const ANSI_RESET: string = "\u001b[0m";
export const ANSI_BOLD: string = "\u001b[1m";
export const ANSI_DIM: string = "\u001b[2m";
const ANSI_ITALIC: string = "\u001b[3m";
const ANSI_UNDERLINE: string = "\u001b[4m";
const ANSI_STRIKETHROUGH: string = "\u001b[9m";
const BLACK: string = "\u001b[30m";
export const RED: string = "\u001b[31m";
export const ANSI_GREEN: string = "\u001b[32m";
export const ANSI_YELLOW: string = "\u001b[33m";
export const ANSI_BLUE: string = "\u001b[34m";
export const ANSI_MAGENTA: string = "\u001b[35m";
export const ANSI_CYAN: string = "\u001b[36m";
const ANSI_WHITE: string = "\u001b[37m";
export const BRIGHT_WHITE: string = "\u001b[97m";
const BG_RED: string = "\u001b[41m";
const BG_GREEN: string = "\u001b[42m";
export const ANSI_B_RESET: Bytes = bytesOf(ANSI_RESET);
export const ANSI_B_BOLD: Bytes = bytesOf(ANSI_BOLD);
export const ANSI_B_DIM: Bytes = bytesOf(ANSI_DIM);
export const ANSI_B_ITALIC: Bytes = bytesOf(ANSI_ITALIC);
export const ANSI_B_UNDERLINE: Bytes = bytesOf(ANSI_UNDERLINE);
export const ANSI_B_STRIKETHROUGH: Bytes = bytesOf(ANSI_STRIKETHROUGH);
export const ANSI_B_GREEN: Bytes = bytesOf(ANSI_GREEN);
export const ANSI_B_YELLOW: Bytes = bytesOf(ANSI_YELLOW);
export const ANSI_B_BLUE: Bytes = bytesOf(ANSI_BLUE);
export const ANSI_B_MAGENTA: Bytes = bytesOf(ANSI_MAGENTA);
export const ANSI_B_CYAN: Bytes = bytesOf(ANSI_CYAN);
export const ANSI_B_WHITE: Bytes = bytesOf(ANSI_WHITE);

/**
 * `(tag, ansi_escape)` pairs. 14 entries — linear scan in `color_for` is
 * intentional; this is only hit on `<tag>` markers in diagnostic-output paths.
 */
const COLOR_TABLE: Lasting<[string, string][]> = [
  ["b", ANSI_BOLD],
  ["d", ANSI_DIM],
  ["i", ANSI_ITALIC],
  ["u", ANSI_UNDERLINE],
  ["black", BLACK],
  ["red", RED],
  ["green", ANSI_GREEN],
  ["yellow", ANSI_YELLOW],
  ["blue", ANSI_BLUE],
  ["magenta", ANSI_MAGENTA],
  ["cyan", ANSI_CYAN],
  ["white", ANSI_WHITE],
  ["bgred", BG_RED],
  ["bggreen", BG_GREEN],
];

/** Byte-slice form of `color_for` for callers working over `&[u8]` templates. */
export function colorForBytes(name: Bytes): string | null {
  "use inline";
  for (const [k, v] of COLOR_TABLE) if (isText(name, k)) return v;
  return null;
}
