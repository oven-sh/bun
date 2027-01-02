// How a saved profile knows a position: by its chunk, the text of its line, and its column. Digits and indentation do not count.

import { lastUpTo, lineStarts } from "../origins";
import { chunkAt, chunks, startOf, withoutDigits } from "./chunks";

/** The first line of a chunk is 0, whatever it says. */
export type Anchor = [slot: number, line: number, column: number];
/** Further on in a line, as of a minifier, every character counts. */
const MAX_COLUMN = 4000;

export class Anchors {
  #known = new Map<number, { starts: number[]; keys: number[] }>();
  constructor(private source: string) {}

  #linesOf(chunk: number) {
    return this.#known.getOrInsertComputed(chunk, () => {
      const text = this.source.slice(chunks.cuts[chunk], chunks.cuts[chunk + 1]);
      const [starts, seen] = [lineStarts(text), new Map<number, number>()];
      const keys = starts.map((start, n) => {
        const hash = n && Bun.hash.crc32(withoutDigits(text.slice(start, starts[n + 1]).trim())) >>> 2;
        return hash + seen.set(hash, (seen.get(hash) ?? -1) + 1).get(hash)!;
      });
      return { starts: starts.map(start => start + chunks.cuts[chunk]), keys };
    });
  }
  #counts(position: number) {
    const c = this.source.charCodeAt(position);
    return +(c > 57 || (c > 32 && c < 48));
  }
  lineAt(position: number) {
    const { starts, keys } = this.#linesOf(chunkAt(position));
    return keys[lastUpTo(starts, position)];
  }
  at(position: number): Anchor {
    const { starts, keys } = this.#linesOf(chunkAt(position));
    const line = lastUpTo(starts, position);
    let column = position - starts[line];
    for (let at = column < MAX_COLUMN ? starts[line] : position; at < position; at++) column -= 1 - this.#counts(at);
    return [chunks.slots[chunkAt(position)], keys[line], column];
  }
  positionOf([slot, line, column]: Anchor) {
    if (startOf(slot) < 0) return;
    const chunk = chunkAt(startOf(slot));
    const [{ starts, keys }, end] = [this.#linesOf(chunk), chunks.cuts[chunk + 1]];
    let at = starts[keys.indexOf(line)];
    if (column >= MAX_COLUMN) at += column;
    else while (at < end && (column -= this.#counts(at)) >= 0) at++;
    return at < end ? at : undefined;
  }
}
