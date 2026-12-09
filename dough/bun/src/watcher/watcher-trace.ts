"use on demand";
import { type Bytes, bytesOf } from "../../rust/bytes.ts";
import { Ref, orNull } from "../../rust/core.ts";
import { displayed } from "../../rust/formatting.ts";
import { nanoseconds } from "../../rust/system.ts";
import { pinned } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { i64, letters, wrapI64 } from "dough";
import { BUN_WATCHER_TRACE } from "../bun-core/env-var.ts";
import { formatJsonStringUtf8, jsonFormatterUTF8OptionsDefault } from "../bun-core/fmt.ts";
import { err } from "../bun-core/output.ts";
import { fdCwd } from "../bun-core/util.ts";
import type { MultiArrayListWatchItem } from "../collections/index.ts";
import { ThrownSystemTimeError } from "../common/records.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { guard as scopeguardGuard } from "../model/scopeguard.ts";
import { UNIX_EPOCH } from "../model/std/time.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import { APPEND, CREAT, WRONLY, fileWriterWrite } from "../sys/index.ts";
import { GuardedBy2 } from "../threading/guarded.ts";
import { OP_NAMES, type WatchEvent, multiArrayListItemsFilePath } from "./watcher.ts";

/** Optional trace file for debugging watcher events. */
const TRACE_FILE: Pinned<GuardedBy2<Pinned<File> | null>> = GuardedBy2.new_2<Pinned<File> | null>(null);

/**
 * Initialize trace file if BUN_WATCHER_TRACE env var is set.
 * Only checks once on first call.
 */
export function init(): void {
  using slot = TRACE_FILE.lock();
  if (slot.unsynchronizedValue !== null) return;
  const tracePath = BUN_WATCHER_TRACE.get();
  if (tracePath !== null) {
    if (tracePath.length !== 0) {
      const flags = WRONLY | CREAT | APPEND;
      const mode = 420;
      // Silently ignore errors opening trace file
      const unsynchronizedValue: Pinned<File> | null = orNull(() => File.openat(fdCwd(), tracePath, flags, mode), ThrownSysErrorError);
      slot.unsynchronizedValue = unsynchronizedValue;
    }
  }
}

/**
 * Write trace events to the trace file if enabled.
 * This is called from the watcher thread, so no locking is needed.
 * Events are assumed to be already deduped by path.
 */
export function writeEvents(
  watchlist: Pinned<MultiArrayListWatchItem>,
  events: Lasting<WatchEvent[]>,
  changedFiles: Lasting<Bytes[]>,
): void {
  using guard = TRACE_FILE.lock();
  const file = guard.unsynchronizedValue;
  if (file === null) return;
  // `File.bufferedWriter()` wraps `std::io::BufWriter` which
  // owns its own heap buffer.
  const buffered = pinned(file.bufferedWriter());
  // `defer buffered.flush() catch |err| { Output.err(...) }`
  const writer = pinned(
    scopeguardGuard(buffered, w => {
      let rest = w.written.taken().bytes();
      while (rest.length > 0) {
        const ref = new Ref<i32>(w.to);
        const written = fileWriterWrite(ref, rest);
        w.to = ref.value;
        if (written === null) break;
        rest = rest.subarray(written);
      }
      if (rest.length !== 0) {
        const name = String(true);
        err(name, "Failed to flush watcher trace file");
        return;
      }
    }),
  );
  try {
    // Get current timestamp. `std::time` is not in the banned I/O set;
    // revisit if a `time` helper exists.
    let timestamp: i64;
    try {
      const falseNanoseconds = nanoseconds(false);
      if (!(falseNanoseconds >= UNIX_EPOCH)) throw new ThrownSystemTimeError(true);
      timestamp = wrapI64(new Wide((falseNanoseconds - UNIX_EPOCH) / 0xf4240n, 0n).low);
    } catch (e) {
      if (!(e instanceof ThrownSystemTimeError)) throw e;
      timestamp = 0n;
    }
    // Write: { "timestamp": number, "files": { ... } }
    let rest = letters('{"timestamp":');
    while (rest.length > 0) {
      writer.value!.written.add(rest);
      const written = rest.length;
      if (written === null) break;
      rest = rest.subarray(written);
    }
    if (rest.length !== 0) return;
    let rest2 = bytesOf(`${timestamp}`);
    while (rest2.length > 0) {
      writer.value!.written.add(rest2);
      const written = rest2.length;
      if (written === null) break;
      rest2 = rest2.subarray(written);
    }
    if (rest2.length !== 0) return;
    let rest3 = letters(',"files":{');
    while (rest3.length > 0) {
      writer.value!.written.add(rest3);
      const written = rest3.length;
      if (written === null) break;
      rest3 = rest3.subarray(written);
    }
    if (rest3.length !== 0) return;
    const filePaths = multiArrayListItemsFilePath(watchlist);
    let firstFile: boolean = true;
    for (const event of events) {
      const filePath = event.index < filePaths.length ? cowDeref_U8s(filePaths[event.index]) : letters("(unknown)");
      const names = event.names(changedFiles);
      if (!firstFile) {
        let rest = letters(",");
        while (rest.length > 0) {
          writer.value!.written.add(rest);
          const written = rest.length;
          if (written === null) break;
          rest = rest.subarray(written);
        }
        if (rest.length !== 0) return;
      }
      firstFile = false;
      // Write path as key
      let rest = bytesOf(displayed(formatJsonStringUtf8(filePath, jsonFormatterUTF8OptionsDefault())));
      while (rest.length > 0) {
        writer.value!.written.add(rest);
        const written = rest.length;
        if (written === null) break;
        rest = rest.subarray(written);
      }
      if (rest.length !== 0) return;
      let rest2 = letters(':{"events":[');
      while (rest2.length > 0) {
        writer.value!.written.add(rest2);
        const written = rest2.length;
        if (written === null) break;
        rest2 = rest2.subarray(written);
      }
      if (rest2.length !== 0) return;
      // Write array of event types.
      // bitflags `iter_names()` yields SCREAMING_CASE const names; use the
      // shared lowercase OP_NAMES table so trace JSON keys stay lowercase.
      let first: boolean = true;
      for (const [flag, name] of OP_NAMES) {
        if ((event.op & flag) !== flag) continue;
        if (!first) {
          let rest = letters(",");
          while (rest.length > 0) {
            writer.value!.written.add(rest);
            const written = rest.length;
            if (written === null) break;
            rest = rest.subarray(written);
          }
          if (rest.length !== 0) return;
        }
        let rest = bytesOf(`"${name}"`);
        while (rest.length > 0) {
          writer.value!.written.add(rest);
          const written = rest.length;
          if (written === null) break;
          rest = rest.subarray(written);
        }
        if (rest.length !== 0) return;
        first = false;
      }
      let rest3 = letters("]");
      while (rest3.length > 0) {
        writer.value!.written.add(rest3);
        const written = rest3.length;
        if (written === null) break;
        rest3 = rest3.subarray(written);
      }
      if (rest3.length !== 0) return;
      // Only write "changed" field if there are changed files
      if (names.length !== 0) {
        let rest = letters(',"changed":[');
        while (rest.length > 0) {
          writer.value!.written.add(rest);
          const written = rest.length;
          if (written === null) break;
          rest = rest.subarray(written);
        }
        if (rest.length !== 0) return;
        first = true;
        for (const name of names) {
          if (!first) {
            let rest = letters(",");
            while (rest.length > 0) {
              writer.value!.written.add(rest);
              const written = rest.length;
              if (written === null) break;
              rest = rest.subarray(written);
            }
            if (rest.length !== 0) return;
          }
          first = false;
          let rest = bytesOf(displayed(formatJsonStringUtf8(name, jsonFormatterUTF8OptionsDefault())));
          while (rest.length > 0) {
            writer.value!.written.add(rest);
            const written = rest.length;
            if (written === null) break;
            rest = rest.subarray(written);
          }
          if (rest.length !== 0) return;
        }
        let rest2 = letters("]");
        while (rest2.length > 0) {
          writer.value!.written.add(rest2);
          const written = rest2.length;
          if (written === null) break;
          rest2 = rest2.subarray(written);
        }
        if (rest2.length !== 0) return;
      }
      let rest4 = letters("}");
      while (rest4.length > 0) {
        writer.value!.written.add(rest4);
        const written = rest4.length;
        if (written === null) break;
        rest4 = rest4.subarray(written);
      }
      if (rest4.length !== 0) return;
    }
    let rest4 = letters("}}\n");
    while (rest4.length > 0) {
      writer.value!.written.add(rest4);
      const written = rest4.length;
      if (written === null) break;
      rest4 = rest4.subarray(written);
    }
    if (rest4.length !== 0) return;
    return;
  } finally {
    writer.drop();
  }
}
