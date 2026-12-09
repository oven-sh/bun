"use dough";
import { createHash } from "node:crypto";
import { log } from "./log.ts";

declare const performance: { now(): number };

export type Hit = { readonly word: string; readonly distance: int };

function distance(a: string, b: string, row: Int32Array, most: int): int {
  for (let j = 0; j <= b.length; j++) row[j] = j;
  for (let i = 1; i <= a.length; i++) {
    let corner = row[0], least = i;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j];
      row[j] = Math.min(above + 1, row[j - 1] + 1, corner + (a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1));
      corner = above;
      least = Math.min(least, row[j]);
    }
    if (least > most) return least;
  }
  return row[b.length];
}

export class Index {
  private readonly words: string[] = [];
  private readonly counts = new Map<string, int>();
  private readonly row = new Int32Array(65);

  add(word: string): void {
    if (word.length > 64) return;
    const count = this.counts.get(word) ?? 0;
    if (count === 0) this.words.push(word);
    this.counts.set(word, count + 1);
  }

  count(word: string): int {
    return this.counts.get(word) ?? 0;
  }

  near(wanted: string, most: Int<0, 8>): Hit[] {
    const start = performance.now(), hits: Hit[] = [];
    for (const word of this.words) {
      if (Math.abs(word.length - wanted.length) > most) continue;
      const d = distance(wanted, word, this.row, most);
      if (d <= most) hits.push({ word, distance: d });
    }
    hits.sort((a, b) => a.distance - b.distance || (a.word < b.word ? -1 : 1));
    log("near", wanted, performance.now() - start);
    return hits;
  }

  fingerprint(): string {
    return createHash("sha256").update(this.words.join("\n")).digest("hex") as string;
  }
}
