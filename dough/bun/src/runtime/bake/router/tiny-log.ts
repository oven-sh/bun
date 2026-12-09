"use on demand";
import { Buf, zeros } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../../rust/core.ts";
import { ch, letters, storeLatin1 } from "dough";
import { boundedArrayAlignedDefault2 } from "../../../bun-core/bounded-array.ts";
import { ThrownErrorError } from "../../../bun-core/error.ts";
import { TABLE_SYMBOLS_UNICODE, tableSymbolsHorizontalEdge, tableSymbolsTopColumnSep } from "../../../bun-core/fmt.ts";
import { Destination, enableAnsiColorsStderr, errGeneric, printTintedTo } from "../../../bun-core/output.ts";
import { splatByteAll_IoWriterCellU8s } from "../../../bun-core/util.ts";
import { ThrownOverflowError } from "../../../common/records.ts";
import type { BoundedArrayAligned } from "../../../model/core/bounded-array.ts";
import { errorWriterBuffered, flush } from "../../../model/core/output.ts";
import type { Writer } from "../../../model/core/util/io.ts";
import { ThrownRuntimeErrorError, viaError } from "../../error.ts";
import { asUtf8 } from "../../../../rust/highway.ts";

const TINY_LOG_CAP: usize = 0x1200;

/**
 * Non-allocating single message log, specialized for the messages from the route pattern parsers.
 * DevServer uses this to special-case the printing of these messages to highlight the offending part of the filename
 */
export class TinyLog implements Value {
  constructor(
    readonly msg: Inline<Pinned<BoundedArrayAligned<u8, 4608, Buf>>>,
    public cursorAt: u32,
    public cursorLen: u32,
  ) {}

  static empty(): Pinned<TinyLog> {
    "use inline";
    return new TinyLog(boundedArrayAlignedDefault2(4608).moved(), 0xffffffff, 0);
  }

  fail(this: Pinned<TinyLog>, args: string, cursorAt: usize, cursorLen: usize): void {
    "use inline";
    this.write(args);
    this.cursorAt = cursorAt;
    this.cursorLen = cursorLen;
  }

  write(this: Pinned<TinyLog>, args: string): void {
    // Note: BoundedArray exposes no `buffer_mut()`; format into a stack
    // scratch buffer (same capacity) and copy into the BoundedArray.
    const buf = zeros(4608);
    let cursor = buf;
    const bytes = bytesOf(args);
    const fits = Math.min(bytes.length, cursor.length);
    cursor.set(bytes.subarray(0, fits));
    cursor = cursor.subarray(fits);
    let len: usize;
    if (fits === bytes.length) {
      len = TINY_LOG_CAP - cursor.length;
    } else {
      // truncation should never happen because the buffer is HUGE. handle it anyways
      storeLatin1(buf, TINY_LOG_CAP - 3, "...");
      len = TINY_LOG_CAP;
    }
    this.msg.clear();
    try {
      this.msg.resizeU8(len);
    } catch (e) {
      if (!(e instanceof ThrownOverflowError)) throw e;
      unreachable();
    }
    this.msg.sliceU8().set(buf.subarray(0, len));
  }

  print(this: Pinned<TinyLog>, relPath: Bytes): void {
    const { cursorAt, cursorLen } = this;
    const after = relPath.subarray(cursorAt);
    errGeneric('"{}<blue>{}<r>{}" is not a valid route', [
      asUtf8(relPath.subarray(0, cursorAt)),
      asUtf8(after.subarray(0, Math.min(cursorLen, after.length))),
      asUtf8(after.subarray(Math.min(cursorLen, after.length))),
    ]);
    let w = errorWriterBuffered();
    let result: true | ThrownErrorError;
    try {
      const ref = new Ref<Pinned<Writer>>(w);
      try {
        splatByteAll_IoWriterCellU8s(ref, ch(" "), 'error: "'.length + cursorAt);
      } finally {
        w = ref.value;
      }
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      result = e;
    }
    if (result instanceof ThrownErrorError) return;
    if (enableAnsiColorsStderr()) {
      const symbols = TABLE_SYMBOLS_UNICODE;
      const p = tableSymbolsTopColumnSep(symbols);
      printTintedTo(Destination.Stderr, c => `${c.blue}${p}`);
      if (cursorLen > 1) {
        let result: true | ThrownRuntimeErrorError;
        try {
          writerSplatBytesAll(w, tableSymbolsHorizontalEdge(symbols), cursorLen - 1);
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownRuntimeErrorError)) throw e;
          result = e;
        }
        if (result instanceof ThrownRuntimeErrorError) return;
      }
    } else if (cursorLen <= 1) {
      let result: true | ThrownErrorError;
      try {
        w.writeAll(letters("|"));
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        result = e;
      }
      if (result instanceof ThrownErrorError) return;
    } else {
      let result: true | ThrownErrorError;
      try {
        const ref = new Ref<Pinned<Writer>>(w);
        try {
          splatByteAll_IoWriterCellU8s(ref, ch("-"), cursorLen - 1);
        } finally {
          w = ref.value;
        }
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        result = e;
      }
      if (result instanceof ThrownErrorError) return;
    }
    let result2: true | ThrownErrorError;
    try {
      w.writeAll(letters("\n"));
      result2 = true;
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      result2 = e;
    }
    if (result2 instanceof ThrownErrorError) return;
    let result3: true | ThrownErrorError;
    try {
      const ref = new Ref<Pinned<Writer>>(w);
      try {
        splatByteAll_IoWriterCellU8s(ref, ch(" "), 'error: "'.length + cursorAt);
      } finally {
        w = ref.value;
      }
      result3 = true;
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      result3 = e;
    }
    if (result3 instanceof ThrownErrorError) return;
    let result4: true | ThrownErrorError;
    try {
      w.writeAll(this.msg.constSliceU8());
      result4 = true;
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      result4 = e;
    }
    if (result4 instanceof ThrownErrorError) return;
    printTintedTo(Destination.Stderr, c => `${c.r}\n`);
    flush();
  }
}

function writerSplatBytesAll(w: Pinned<Writer>, bytes: string, n: usize): void {
  for (let i = 0; i < n; i++) viaError(() => w.writeAll(bytesOf(bytes)));
}
