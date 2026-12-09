"use dough";
// Strings that have a character for each byte
import { latin1 } from "dough";

const encoder = new TextEncoder();

/** Of its UTF-8 */
export function bytewise(text: string): string {
  return latin1(encoder.encode(text));
}

export function bytesIn(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = text.charCodeAt(i) & 255;
  return bytes;
}
