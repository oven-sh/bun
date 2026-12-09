"use on demand";
import type { Inbox } from "../../install/package-manager.ts";
import { byFirstThread } from "../threading.ts";

/** What a task looks at lies next to the number of tasks. */
export function wake(it: Pinned<Inbox>): void {
  byFirstThread(() => {
    it.wake();
  });
}
