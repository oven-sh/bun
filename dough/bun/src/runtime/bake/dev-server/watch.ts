"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { formatted } from "../../../../rust/formatting.ts";
import { nanoseconds } from "../../../../rust/system.ts";
import { pinned } from "../../../../rust/vec.ts";
import { IS_MAC } from "../../../bun-core/env.ts";
import { _LowerTagFmt, scopedUseAnsi } from "../../../bun-core/output.ts";
import type { MultiArrayListWatchItem } from "../../../collections/index.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import type { BoundedArrayAligned } from "../../../model/core/bounded-array.ts";
import { vmHandlePost_PendingReloadEvent } from "../../../model/jsc/vm-handle.ts";
import { guard as scopeguardGuard } from "../../../model/scopeguard.ts";
import type { PendingReloadEvent } from "./hot-reload-event.ts";
import { DevServer } from "./index.ts";
import {
  OP_DELETE,
  OP_RENAME,
  type WatchEvent,
  WatchItemKind,
  WatcherContext,
  multiArrayListItemsFilePath,
  multiArrayListItemsKind,
} from "../../../watcher/watcher.ts";

export class WatchContextAsWatcherContext extends WatcherContext {
  constructor(readonly it: Pinned<WatchContext>) {
    super();
  }

  onFileUpdate(
    a: Lasting<WatchEvent[]>,
    b: Lasting<Bytes[]>,
    c: Pinned<MultiArrayListWatchItem>,
    d: Pinned<BoundedArrayAligned<u32, 8096>>,
  ): void {
    this.it.onFileUpdate(a, b, c, d);
  }
}

export class WatchContext implements Value {
  constructor(public pendingReloadEvent: Pinned<PendingReloadEvent>) {}

  onFileUpdate(
    this: Pinned<WatchContext>,
    events: Lasting<WatchEvent[]>,
    changedFiles: Lasting<Bytes[]>,
    watchlist: Pinned<MultiArrayListWatchItem>,
    evictions: Pinned<BoundedArrayAligned<u32, 8096>>,
  ): void {
    const guard = pinned(
      scopeguardGuard<true>(true, given => {
        if (IS_MAC && DevServer.isVisible()) {
          if (scopedUseAnsi()) {
            DevServer.log(`\u001b[0m\u001b[2m[${formatted(f => _LowerTagFmt(DevServer.tagname, f))}]\u001b[0m onFileUpdate end\n`);
            return;
          }
          DevServer.log(`[${formatted(f => _LowerTagFmt(DevServer.tagname, f))}] onFileUpdate end\n`);
          return;
        }
      }),
    );
    try {
      const filePaths = multiArrayListItemsFilePath(watchlist);
      const kinds = multiArrayListItemsKind(watchlist);
      const pending = this.pendingReloadEvent.state.lock();
      let pendingLives = true;
      try {
        if (pending.unsynchronizedValue.event.isEmpty()) pending.unsynchronizedValue.timer = nanoseconds(true);
        for (const event of events) {
          // TODO: why does this out of bounds when you delete every file in the directory?
          if (event.index >= filePaths.length) continue;
          const filePath = filePaths[event.index];
          const kind = kinds[event.index];
          if (kind === WatchItemKind.File) {
            // TODO: audit this line heavily
            if ((event.op & OP_DELETE) === OP_DELETE || (event.op & OP_RENAME) !== 0) evictions.appendAssumeCapacity(event.index);
            pending.unsynchronizedValue.event.appendFile(cowDeref_U8s(filePath));
          } else {
            const names = event.names(changedFiles);
            if (names.length === 0) pending.unsynchronizedValue.event.appendDir(cowDeref_U8s(filePath), null);
            for (const subPath of names) pending.unsynchronizedValue.event.appendDir(cowDeref_U8s(filePath), subPath);
          }
        }
        if (!pending.unsynchronizedValue.event.isEmpty()) {
          const old = pending.unsynchronizedValue.scheduled;
          pending.unsynchronizedValue.scheduled = true;
          if (!old) {
            pendingLives = false;
            pending.drop();
            const event = this.pendingReloadEvent;
            vmHandlePost_PendingReloadEvent(event);
            return;
          }
        }
        return;
      } finally {
        if (pendingLives) pending.drop();
      }
    } finally {
      guard.drop_5();
    }
  }
}
