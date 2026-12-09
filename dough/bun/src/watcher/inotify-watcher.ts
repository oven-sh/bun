"use on demand";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { positionFrom } from "../../rust/lists.ts";
import { loadedAll } from "../../rust/pointers.ts";
import { Vec, filled, pinned } from "../../rust/vec.ts";
import { i64, int, load32, subarray } from "dough";
import { BUN_INOTIFY_COALESCE_INTERVAL } from "../bun-core/env-var.ts";
import { sliceToNul } from "../bun-core/index.ts";
import { flushGuard } from "../bun-core/output.ts";
import { FD_INVALID, fdFromNative } from "../bun-core/util.ts";
import { sortSliceUnstableBy } from "../collections/index-sort.ts";
import { SystemErrno, i32GetErrno, isizeGetErrno } from "../errno/linux-errno.ts";
import { Pollfd } from "../model/libc/unix.ts";
import { GnuTimespec } from "../model/libc/unix/linux-like/linux.ts";
import { eventfd } from "../model/sys.ts";
import { borrow } from "../model/sys/file.ts";
import { inotifyAddWatch, inotifyInit1, ppoll, read } from "../model/sys/linux.ts";
import { SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import {
  CREATE,
  CloseOnDrop,
  DELETE,
  DELETE_SELF,
  EXCL_UNLINK,
  IN_CLOEXEC,
  MODIFY,
  MOVED_TO,
  MOVE_SELF,
  ONLYDIR,
  TAG_read,
  TAG_watch,
  lastErrno,
} from "../sys/index.ts";
import { ErrorKind, ThrownWatcherErrorError, viaSysError } from "./error.ts";
import {
  MAX_COUNT,
  OP_CREATE,
  OP_DELETE,
  OP_MOVE_TO,
  OP_RENAME,
  OP_WRITE,
  type Op,
  WatchEvent,
  type WatcherImplWatcher,
  type WatcherThread,
  multiArrayListItemsEventlistIndex,
} from "./watcher.ts";

export const EVENTLIST_BYTES_SIZE: usize = 0x40400;

export class INotifyWatcher implements Value {
  constructor(
    readonly fd: Pinned<CloseOnDrop>,
    /** Readable from `Watcher.wake` on. */
    readonly eventfd: Pinned<CloseOnDrop>,
    /** nanoseconds */
    readonly coalesceInterval: int,
  ) {}

  watchPath(pathname: Bytes): i32 {
    const watchFileMask = EXCL_UNLINK | MOVE_SELF | DELETE_SELF | MOVED_TO | MODIFY;
    const rc = inotifyAddWatch(borrow(this.fd.value).handle, pathname, watchFileMask);
    if (rc < 0) throw new ThrownSysErrorError(SysErrorError.fromCodeInt(lastErrno(), TAG_watch).withPath(pathname));
    return rc;
  }

  watchDir(pathname: Bytes): i32 {
    const watchDirMask = EXCL_UNLINK | DELETE | DELETE_SELF | CREATE | MOVE_SELF | ONLYDIR | MOVED_TO | MODIFY;
    const rc = inotifyAddWatch(borrow(this.fd.value).handle, pathname, watchDirMask);
    if (rc < 0) throw new ThrownSysErrorError(SysErrorError.fromCodeInt(lastErrno(), TAG_watch).withPath(pathname));
    return rc;
  }

  static new(root: Bytes): INotifyWatcher {
    const raw = inotifyInit1(IN_CLOEXEC);
    const errno = i32GetErrno(raw);
    if (errno !== SystemErrno.SUCCESS) {
      // Surface the errno name (e.g. EMFILE) instead of a generic
      // init-failed tag.
      throw new ThrownWatcherErrorError({ kind: ErrorKind.Sys, value: errno });
    }
    const fd = pinned(CloseOnDrop.new(fdFromNative(raw)));
    const via$watcherErrorErrorFromSysErrorError$ThrownSysErrorError2 = pinned(CloseOnDrop.new(viaSysError(() => eventfd(0, 0x80000))));
    const x = BUN_INOTIFY_COALESCE_INTERVAL.get();
    const x2 = x !== null ? (x <= 0x1fffffffffffffn ? int(x) : null) : null;
    return new INotifyWatcher(fd, via$watcherErrorErrorFromSysErrorError$ThrownSysErrorError2, x2 ?? 0x186a0);
  }

  /** Returns how many bytes it read. */
  read(bytes: Bytes): usize {
    // This is what replit does as of Jaunary 2023.
    // 1) CREATE .http.ts.3491171321~
    // 2) OPEN .http.ts.3491171321~
    // 3) ATTRIB .http.ts.3491171321~
    // 4) MODIFY .http.ts.3491171321~
    // 5) CLOSE_WRITE,CLOSE .http.ts.3491171321~
    // 6) MOVED_FROM .http.ts.3491171321~
    // 7) MOVED_TO http.ts
    // We still don't correctly handle MOVED_FROM && MOVED_TO it seems.
    for (;;) {
      const rc = read(borrow(this.fd.value).handle, bytes);
      const errno = isizeGetErrno(rc);
      switch (errno) {
        case SystemErrno.SUCCESS:
          if (rc === 0) return 0;
          // IN_MODIFY is very noisy
          // we do a 0.1ms sleep to try to coalesce events better
          if (rc < DOUBLE_READ_THRESHOLD) {
            const fds: Lasting<Pollfd[]> = [new Pollfd(borrow(this.fd.value).handle, 1 | 8, 0)];
            const timespec: GnuTimespec = new GnuTimespec(0n, i64(this.coalesceInterval));
            const pollN = ppoll(fds, timespec);
            if (pollN > 0) {
              for (;;) {
                const rest = bytes.subarray(rc);
                const newRc = read(borrow(this.fd.value).handle, rest);
                const e = isizeGetErrno(newRc);
                if (e === SystemErrno.SUCCESS) return rc + newRc;
                if (e === SystemErrno.EAGAIN || e === SystemErrno.EINTR) continue;
                throw new ThrownSysErrorError(
                  new SysErrorError(/* errno */ e, FD_INVALID, /* path */ NOTHING, /* syscall */ TAG_read, /* dest */ NOTHING),
                );
              }
            }
          }
          return rc;
        case SystemErrno.EAGAIN:
        case SystemErrno.EINTR:
          continue;
        case SystemErrno.EINVAL:
          throw new ThrownSysErrorError(
            new SysErrorError(errno, FD_INVALID, /* path */ NOTHING, /* syscall */ TAG_read, /* dest */ NOTHING),
          );
        default:
          throw new ThrownSysErrorError(
            new SysErrorError(errno, FD_INVALID, /* path */ NOTHING, /* syscall */ TAG_read, /* dest */ NOTHING),
          );
      }
    }
  }
}

/** An `inotify_event`. */
class Event implements Value {
  constructor(
    readonly watchDescriptor: i32,
    readonly mask: u32,
    readonly paddedName: Bytes,
  ) {}

  /** Only an event for a file inside a watched directory has one. */
  getName(): Bytes | null {
    "use inline";
    return this.paddedName.length !== 0 ? sliceToNul(this.paddedName) : null;
  }
}

const EVENT_HEADER_SIZE: usize = 16;

/** The events in the bytes read from an inotify descriptor. */
export class EventIterator implements Value {
  constructor(public value: Bytes) {}

  next(this: Pinned<EventIterator>): Event | null {
    const bytes = this.value;
    this.value = NOTHING;
    if (bytes.length < 16) return null;
    const [wd, mask, , nameLen]: [u32, u32, u32, u32] = loadedAll(bytes.subarray(0, 16), 16, (from, at): [u32, u32, u32, u32] => [
      load32(from, at),
      load32(from, at + 4),
      load32(from, at + 8),
      load32(from, at + 12),
    ])[0];
    if (nameLen > bytes.length - EVENT_HEADER_SIZE) return null;
    const paddedName = bytes.subarray(EVENT_HEADER_SIZE, EVENT_HEADER_SIZE + nameLen);
    const rest = bytes.subarray(EVENT_HEADER_SIZE + nameLen);
    this.value = rest;
    return new Event(wd | 0, mask, paddedName);
  }
}

const DOUBLE_READ_THRESHOLD: usize = 0x40400;

export function processInotifyEventBatch(
  this_: Pinned<WatcherImplWatcher>,
  thread: Pinned<WatcherThread>,
  events: Pinned<EventIterator>,
  eventlistIndexScratch: Pinned<Vec<i32>>,
): void {
  using flush = flushGuard();
  eventlistIndexScratch.length = 0;
  {
    using made = this_.state.lock();
    eventlistIndexScratch.add(multiArrayListItemsEventlistIndex(made.unsynchronizedValue.watchlist));
  }
  let eventCount: usize = 0;
  const tempNameList = filled(128, NOTHING);
  let tempNameOff: u8 = 0;
  let count = 0;
  while (count < MAX_COUNT) {
    const event = events.next();
    if (event === null) break;
    count++;
    const all = eventlistIndexScratch.all();
    const idx = positionFrom(0, all.length, i => all[i] === event.watchDescriptor);
    if (idx === null) continue;
    thread.watchEvents[eventCount] = watchEventFromInotifyEvent(event, idx);
    thread.watchEvents[eventCount] = thread.watchEvents[eventCount].withNameOff(tempNameOff);
    const name = event.getName();
    if (name !== null) {
      tempNameList[tempNameOff] = name;
      thread.watchEvents[eventCount] = thread.watchEvents[eventCount].withNameLen(1);
      tempNameOff = (tempNameOff + 1) & 255;
    }
    eventCount++;
  }
  if (eventCount === 0) return;
  const changedFilepaths = filled(128, NOTHING);
  let nameOff: u8 = 0;
  const watchEvents = subarray(thread.watchEvents, 0, eventCount);
  sortSliceUnstableBy(watchEvents, (a, b) => WatchEvent.sortByIndex(a, b));
  let lastEventIndex: usize = 0;
  let lastEventId: u32 = 0xffffffff;
  const end = watchEvents.length;
  for (let i = 0; i < end; i++) {
    if (watchEvents[i].nameLen > 0) {
      changedFilepaths[nameOff] = tempNameList[watchEvents[i].nameOff];
      watchEvents[i] = watchEvents[i].withNameOff(nameOff);
      nameOff = (nameOff + 1) & 255;
    }
    if (watchEvents[i].index === lastEventId) {
      const head = subarray(watchEvents, 0, i);
      const tail = subarray(watchEvents, i);
      head[lastEventIndex] = head[lastEventIndex].merge(tail[0]);
      continue;
    }
    lastEventIndex = i;
    lastEventId = watchEvents[i].index;
  }
  this_.dispatchFileUpdates(thread, lastEventIndex + 1, subarray(changedFilepaths, 0, nameOff));
}

function watchEventFromInotifyEvent(event: Event, index: u32): WatchEvent {
  let op: Op = 0;
  if ((event.mask & DELETE_SELF) >>> 0 > 0 || (event.mask & DELETE) >>> 0 > 0) op |= OP_DELETE;
  if ((event.mask & MOVE_SELF) >>> 0 > 0) op |= OP_RENAME;
  if ((event.mask & MOVED_TO) >>> 0 > 0) op |= OP_MOVE_TO;
  if ((event.mask & MODIFY) >>> 0 > 0) op |= OP_WRITE;
  if ((event.mask & CREATE) >>> 0 > 0) op |= OP_CREATE;
  return new WatchEvent(index, op, /* nameOff */ 0, /* nameLen */ 0);
}
