"use on demand";
import { Ref, caught } from "../../../../rust/core.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { Shrinking } from "../../../../rust/zlib.ts";
import { u64, wrapU64 } from "dough";
import { ThrownErrorFailure } from "../../../archive/error.ts";
import { type Compressed, type OpenEntry, type Scratch, compress as zipWriteCompress } from "../../../archive/zip/write.ts";
import { dropInputInput } from "../../../common/members.ts";
import { GuardedBy } from "../../../threading/guarded.ts";

/** How many parts of an entry */
export const ENDED: Pinned<GuardedBy<Pinned<Vec<[Pinned<OpenEntry>, u64]>>, never>> = GuardedBy.new<
  Pinned<Vec<[Pinned<OpenEntry>, u64]>>,
  never
>(pinned(new Vec<[Pinned<OpenEntry>, u64]>()));

function endsLast(entry: Pinned<OpenEntry>): boolean {
  const all = ENDED.lock();
  let allLives = true;
  try {
    const openEntrys = all.unsynchronizedValue.all();
    const position = positionFrom(0, openEntrys.length, i => openEntrys[i][0] === entry);
    let at: usize;
    if (position !== null) {
      at = position;
    } else {
      all.unsynchronizedValue.push([entry, 0n]);
      at = all.unsynchronizedValue.length - 1;
    }
    all.unsynchronizedValue.room[at] = [all.unsynchronizedValue.room[at][0], wrapU64(all.unsynchronizedValue.room[at][1] + 1n)];
    return all.unsynchronizedValue.room[at][1] === entry.outline.parts && all.unsynchronizedValue.swapRemove(at)[1] > 0n;
  } finally {
    if (allLives) all.drop();
  }
}

/** Nobody counts the owners of the entry. */
export function compress(entry: Pinned<OpenEntry>, part: u64, zstd: Gc<Ref<Shrinking>> | null, scratch: Pinned<Scratch>): Compressed {
  const done = caught(() => zipWriteCompress(entry, part, zstd, scratch), ThrownErrorFailure);
  if (entry.outline.parts === 1n || endsLast(entry)) dropInputInput(entry.input);
  if (done instanceof ThrownErrorFailure) throw done;
  return done;
}
