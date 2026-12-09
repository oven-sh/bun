"use on demand";
import { allFrom } from "../../../rust/lists.ts";
import { isSameList, pinned } from "../../../rust/vec.ts";
import { u64, wrapU64 } from "dough";
import { FEATURE_ALL } from "../../ahead.ts";
import { copied8U64 } from "../members.ts";
import { Room8U64 } from "../records.ts";
import type { Feature } from "./index.ts";

function filled8U64(x: u64): Lasting<u64[]> {
  "use inline";
  return pinned(new Room8U64(new Array<u64>(8).fill(x))).all;
}

const WORD_BITS: usize = 64;

function wordPosition(feature: Feature): usize {
  return Math.trunc(feature / WORD_BITS);
}

function wordMask(feature: Feature): u64 {
  "use inline";
  return wrapU64(1n << u64(feature % WORD_BITS));
}

export const FEATURE_SET_EMPTY: Lasting<u64[]> = filled8U64(0n);

export function featureSetFromFeatures(features: Lasting<Feature[]>): Lasting<u64[]> {
  const words = filled8U64(0n);
  let position: usize = 0;
  while (position < features.length) {
    words[wordPosition(features[position])] |= wordMask(features[position]);
    position++;
  }
  return copied8U64(words);
}

export function featureSetAll(): Lasting<u64[]> {
  return featureSetFromFeatures(FEATURE_ALL);
}

export function featureSetInsert(self: Lasting<u64[]>, feature: Feature): void {
  self[wordPosition(feature)] |= wordMask(feature);
}

export function featureSetContains(self: Lasting<u64[]>, feature: Feature): boolean {
  "use inline";
  return (self[wordPosition(feature)] & wordMask(feature)) !== 0n;
}

export function featureSetUnionWith(self: Lasting<u64[]>, other: Lasting<u64[]>): void {
  "use inline";
  for (let i = 0; i < 8; i++) {
    const otherWord = other[i];
    self[i] |= otherWord;
  }
}

export function featureSetSubtract(self: Lasting<u64[]>, other: Lasting<u64[]>): void {
  "use inline";
  for (let i = 0; i < 8; i++) {
    const otherWord = other[i];
    self[i] &= wrapU64(~otherWord);
  }
}

export function featureSetIsSubsetOf(self: Lasting<u64[]>, other: Lasting<u64[]>): boolean {
  "use inline";
  return allFrom(0, 8, i => (self[i] & wrapU64(~other[i])) === 0n);
}

export function featureSetIsEmpty(self: Lasting<u64[]>): boolean {
  "use inline";
  return isSameList<u64>(self, FEATURE_SET_EMPTY, (x, y) => x === y);
}
