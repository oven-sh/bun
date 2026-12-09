// Made by tools/from-rust/bun.sh.
import { subarray } from "dough";
import { unreachable } from "../../rust/core.ts";
import type { D } from "../../highway/lanes.ts";
import { Vec } from "../../rust/vec.ts";
import { ToItem } from "../../rust/pointers.ts";
import type { Aim } from "../../rust/pointers.ts";
import { Candidate } from "./records.ts";
import { ThrownCandidate, ThrownU32s3 } from "./records-3.ts";

export function pushWithinCapacity_Candidate(cpu: D, all: Pinned<Vec<Candidate>>, item: Candidate): Aim<Candidate> {
  if (all.length === all.capacity()) throw new ThrownCandidate(item);
  all.push(item);
  const last = all.length - 1;
  if (!(all.length > 0)) unreachable();
  return new ToItem<Candidate>(all, last);
}

export function pushWithinCapacity_U32s3(cpu: D, all: Pinned<Vec<u32>>, item: Lasting<u32[]>): Lasting<u32[]> {
  if (Math.trunc(all.length / 3) === Math.trunc(all.capacity() / 3)) throw new ThrownU32s3(item.slice());
  all.add(item);
  const to = Math.trunc(all.length / 3);
  const last = to - 1;
  if (!(to > 0)) unreachable();
  return subarray(all.room, last * 3, last * 3 + 3);
}
