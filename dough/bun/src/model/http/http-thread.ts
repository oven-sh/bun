"use on demand";
import { failureOf } from "../../../rust/core.ts";
import { later } from "../../../rust/script.ts";
import { beforeLoopWaits, chooseRoots } from "../../../rust/sockets.ts";
import { Relaxed, int } from "dough";
import {
  ACTIVE_REQUESTS_COUNT,
  HTTP_THREAD,
  HTTP_THREAD_INIT,
  HttpThread,
  IDLE_TIMEOUT_SECONDS,
  MAX_SIMULTANEOUS_REQUESTS,
  httpThread,
} from "../../ahead.ts";
import {
  BUN_CONFIG_DISABLE_IOCTL_FICLONERANGE,
  BUN_CONFIG_DISABLE_COPY_FILE_RANGE,
  BUN_CONFIG_HTTP_IDLE_TIMEOUT,
  BUN_FEATURE_FLAG_DISABLE_INSTALL_INDEX,
} from "../../bun-core/env-var.ts";
import { caStoreFlag } from "../../bun-core/global.ts";
import { zStrIsEmpty } from "../../bun-core/util.ts";
import type { InitOpts } from "../../http/httpthread.ts";
import { ThrownInitError } from "../../http/init-error.ts";
import { flush } from "../core/output.ts";
import { byFirstThread } from "../threading.ts";

function drain(): void {
  httpThread().drainEvents();
  httpThread().freeDeadSslContexts();
  flush();
}

/** What the tasks of the installer find filled does not stop them. */
function lookAtVariables(): void {
  "use inline";
  BUN_FEATURE_FLAG_DISABLE_INSTALL_INDEX.get();
  BUN_CONFIG_DISABLE_COPY_FILE_RANGE.get();
  BUN_CONFIG_DISABLE_IOCTL_FICLONERANGE.get();
}

export function requestBodySendBufferCapacity(estimatedSize: usize): usize {
  "use inline";
  if (estimatedSize >= 0x8000) return 0x80000;
  return estimatedSize + 0x400;
}

export function init(options: Pinned<InitOpts>): void {
  lookAtVariables();
  if (Relaxed.exchange(HTTP_THREAD_INIT, 0, true)) return;
  const storeFlag = caStoreFlag();
  let x: true | null;
  if (storeFlag !== null) {
    chooseRoots(storeFlag);
    x = true;
  } else {
    x = null;
  }
  HTTP_THREAD.value = HttpThread.new();
  const thread = HTTP_THREAD.value;
  const seconds = BUN_CONFIG_HTTP_IDLE_TIMEOUT.get() ?? 300n;
  const given = seconds <= 0xffffffffn ? int(seconds) : 0xffffffff;
  IDLE_TIMEOUT_SECONDS[0] = given;
  if (zStrIsEmpty(options.absCaFileName) && options.ca.length === 0) {
    thread.lazyHttpsInit = options.clone();
  } else {
    const result = failureOf(() => thread.httpsContext.initWithThreadOpts(options), ThrownInitError);
    if (result instanceof ThrownInitError) {
      const err = result.error;
      options.onInitError(err, options);
    }
  }
  beforeLoopWaits(() => {
    if (ACTIVE_REQUESTS_COUNT[0] < MAX_SIMULTANEOUS_REQUESTS[0] && httpThread().hasUnstartedTasks()) {
      later(drain);
      return;
    }
  });
}

export function wakeup(): void {
  "use inline";
  byFirstThread(() => {
    later(drain);
  });
}
