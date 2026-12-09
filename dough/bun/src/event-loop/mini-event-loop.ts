"use on demand";
import type { MiniEventLoop } from "../model/event-loop.ts";

export const AT_FIRST: Pinned<MiniEventLoop> | null = null;

/** Runs none of them, and may return without any. */
export function miniEventLoopWaitForTasks(self: Pinned<MiniEventLoop>): void {
  "use inline";
  if (!self.hasTasks()) self.loop_.tick();
}
