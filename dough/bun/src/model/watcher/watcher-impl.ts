"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { forgetReadable, whenReadable } from "../io/posix-event-loop.ts";
import { borrow } from "../sys/file.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { fdClose } from "../../sys/fd.ts";
import { EVENTLIST_BYTES_SIZE, EventIterator, processInotifyEventBatch } from "../../watcher/inotify-watcher.ts";
import type { WatcherImplWatcher, WatcherThread } from "../../watcher/watcher.ts";

/** The loop waits for it. */
export function start(this_: Pinned<WatcherImplWatcher>): void {
  const made = this_.state.lock();
  let watcherThread: Pinned<WatcherThread>;
  try {
    const old = made.unsynchronizedValue.thread;
    made.unsynchronizedValue.thread = null;
    watcherThread = old!;
  } finally {
    made.drop();
  }
  const thread = watcherThread;
  const bytes = pinned(Buf.filled(EVENTLIST_BYTES_SIZE, 0));
  const scratch = pinned(new Vec<i32>());
  let isReading: boolean = false;
  whenReadable(borrow(this_.platform.fd.value).handle, (): void => {
    const old = isReading;
    isReading = true;
    if (old) return;
    let length: usize;
    try {
      length = this_.platform.read(bytes.bytes());
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      length = 0;
    }
    const events = pinned(new EventIterator(bytes.room.subarray(0, length)));
    while (events.value.length !== 0 && this_.running) processInotifyEventBatch(this_, thread, events, scratch);
    isReading = false;
  });
}

export function wake(this_: Pinned<WatcherImplWatcher>): void {
  forgetReadable(borrow(this_.platform.fd.value).handle);
  {
    using made = this_.state.lock();
    made.unsynchronizedValue.watchlist.filePath.length = 0;
    made.unsynchronizedValue.watchlist.hash.length = 0;
    for (const item of made.unsynchronizedValue.watchlist.file.all()) if (item !== null) item.drop();
    made.unsynchronizedValue.watchlist.file.length = 0;
    made.unsynchronizedValue.watchlist.parentHash.length = 0;
    made.unsynchronizedValue.watchlist.kind.length = 0;
    made.unsynchronizedValue.watchlist.eventlistIndex.length = 0;
    made.unsynchronizedValue.watchlist.len = 0;
  }
  const all: Lasting<i32[]> = [borrow(this_.platform.fd.value).handle, borrow(this_.platform.eventfd.value).handle];
  for (const item of all) fdClose(item);
}
