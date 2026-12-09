"use on demand";
import { lockOutOthers } from "../../../rust/threads.ts";
import type { Files } from "../../sema/program.ts";
import { NO_CELL, RELEASING_RIPE_CELLS, TASKS, moduleCellKeepWhatIsHere } from "../../sema/program/retire.ts";
import { rwLockWriteGuardDrop } from "../../threading/index.ts";

export function watchNoMore(it: Files): void {
  lockOutOthers(RELEASING_RIPE_CELLS);
  const noThreadIsReleasing = RELEASING_RIPE_CELLS;
  try {
    using made = TASKS.lock();
    made.unsynchronizedValue.unripe.retain(entry => {
      return !it.modules.all().some(x => x.erased() === entry[1]);
    });
  } finally {
    rwLockWriteGuardDrop(noThreadIsReleasing);
  }
  for (const module of it.modules.all()) {
    module.stopAwaitingCommit();
    module.awaitedAt[0] = 0;
    module.componentAt[0] = NO_CELL;
    module.nextInComponentAt[0] = NO_CELL;
    moduleCellKeepWhatIsHere(module);
  }
}
