"use dough";
// What the process was given need not be UTF-8. Here each character is a byte.
import { environment, latin1, sys, withUtf8 } from "dough";
import { readFileSync } from "node:fs";
import { bytesOf, display } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";

export const isInexact = (text: string): boolean => text.includes("�");

function wordsIn(path: string): string[] {
  try {
    return latin1(readFileSync(path)).split("\0").slice(0, -1);
  } catch {
    return [];
  }
}

/** `texts` stand for the last words in that file. */
export function exactly(texts: string[], path: string): string[] {
  const words = texts.some(isInexact) ? wordsIn(path) : [], first = words.length - texts.length;
  const isThere = (i: int): boolean => first >= 0 && isInexact(texts[i]) && display(bytesOf(words[first + i])) === texts[i];
  return texts.map((text, i) => (isThere(i) ? words[first + i] : withUtf8(text, bytes => latin1(bytes))));
}

/** What the process has given itself since */
export const addedVariables: string[] = [];

export const exactVariables = (): string[] => exactly(environment(), "/proc/self/environ").concat(addedVariables);

export function exactDirectory(): Bytes {
  const into = new Uint8Array(4096);
  return into.slice(0, Math.max(sys.workingDirectory(into) - 1, 0));
}
