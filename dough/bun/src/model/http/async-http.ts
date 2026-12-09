"use on demand";
import { dropAsyncHTTP } from "../../common/members.ts";
import type { SyncResultSlot } from "../../http/async-http.ts";
import { HTTPClientResultCallback } from "../http.ts";
import { threadPoolRunUntil } from "../threading/thread-pool.ts";

export function noopCallback(): HTTPClientResultCallback {
  return new HTTPClientResultCallback((given, given2) => {
    try {
      return;
    } finally {
      if (given !== null) dropAsyncHTTP(given);
    }
  }, false);
}

export function wait(slot: Pinned<SyncResultSlot>): void {
  threadPoolRunUntil(() => {
    using made = slot.slot.lock();
    return made.unsynchronizedValue !== null;
  });
}
