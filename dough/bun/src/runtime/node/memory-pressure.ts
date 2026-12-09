"use on demand";
import type { OwnedFilePoll } from "../../model/io/posix-event-loop.ts";
import type { CloseOnDrop } from "../../sys/index.ts";

export function optionMemoryPressureWatcherDefault(): MemoryPressureWatcher | null {
  return null;
}

/** `poll` is `null` without an OS backend: `isInstalled` still reflects listener presence. */
export class MemoryPressureWatcher implements Value {
  constructor(
    readonly poll: Pinned<OwnedFilePoll<false>> | null,
    /** After `poll`, which watches it. */
    readonly psi: Pinned<CloseOnDrop> | null,
  ) {}
}
