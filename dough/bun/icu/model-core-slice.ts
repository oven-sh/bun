// Made by tools/from-rust/bun.sh.
import { subarray } from "dough";
import { SplitNU16Fn, SplitU16Fn } from "./records-9.ts";

export function splitNNext_U16Fn(splitN: Pinned<SplitNU16Fn>): Lasting<u16[]> | null {
  if (!(splitN.second >= 1)) return null;
  splitN.second = splitN.second - 1;
  if (splitN.second > 0) return splitNext_U16Fn(splitN.first);
  const old = splitN.first.isDone;
  splitN.first.isDone = true as boolean;
  return !old ? splitN.first.rest : null;
}

export function splitNext_U16Fn(split: Pinned<SplitU16Fn>): Lasting<u16[]> | null {
  if (split.isDone) return null;
  const all: Lasting<u16[]> = split.rest;
  const end = all.length;
  for (let i = 0; i < end; i++) {
    if (split.pred(all[i])) {
      split.rest = subarray(all, i + 1);
      return subarray(all, 0, i);
    }
  }
  split.isDone = true as boolean;
  return all;
}
