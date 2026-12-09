"use on demand";
import type { Any } from "../../../../../bun/rust/script.ts";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, endsWithText, isSame, startsWith, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, failureOf } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { checkedAddUsize, usizeOfInt } from "../../../../rust/integers.ts";
import { type Aim, aim, aimed } from "../../../../rust/pointers.ts";
import { pinned, roomy } from "../../../../rust/vec.ts";
import { addressOfBytes, ch, letters, subarray } from "dough";
import { vecIntoBumpSlice } from "../../../bun-alloc/mimalloc-arena.ts";
import { IS_MAC } from "../../../bun-core/env.ts";
import { ErrorTag, ThrownErrorError } from "../../../bun-core/error.ts";
import { parseHexToU64 } from "../../../bun-core/fmt.ts";
import { handleOom, handleOom2 } from "../../../bun-core/global.ts";
import { withoutTrailingSlash } from "../../../bun-core/index.ts";
import { Destination, enableAnsiColorsStderr, flushGuard, printTintedTo } from "../../../bun-core/output.ts";
import { hasPrefixComptime, indexOfCharPos, isValidUtf8 } from "../../../bun-core/string/immutable.ts";
import { CoreString, STRING_OR_VIEW_EMPTY, stringOrViewFromBytes } from "../../../bun-core/string/index.ts";
import {
  ORDINAL_INVALID,
  Write,
  i32FromLeBytes,
  i32ToLeBytes,
  ordinalFromOneBased,
  ordinalFromZeroBased,
  ordinalOneBased,
  splatByteAll_IoWriterCellU8s,
  u32FromLeBytes,
  u32ToLeBytes,
  vecWriteAll,
  writeByte_IoWriterCellU8s,
  writeFmt_IoWriterCellU8s,
  writeIntLe,
  writtenLen,
} from "../../../bun-core/util.ts";
import {
  ArrayHashMap,
  AutoContext,
  type GetOrPutResult,
  autoContextEql_SourceMapStoreKey,
  autoContextHash_SourceMapStoreKey,
} from "../../../collections/array-hash-map.ts";
import { u8s4Default } from "../../../common/answers.ts";
import { OfMaybeSourceMapStoreGetResult } from "../../../common/manuals.ts";
import { type MimeType, OTHER } from "../../../http-types/mime-type.ts";
import { FixedBufferStream } from "../../../io/write.ts";
import { ThrownJscErrorError } from "../../../jsc/error.ts";
import { ZigStackFrame } from "../../../jsc/zig-stack-frame.ts";
import { ZIG_STACK_FRAME_CODE_NONE } from "../../../jsc/zig-stack-frame-code.ts";
import { ZIG_STACK_FRAME_POSITION_INVALID, ZigStackFramePosition } from "../../../jsc/zig-stack-frame-position.ts";
import { allocSliceCopy2 } from "../../../model/alloc/mimalloc-arena.ts";
import { errorWriterBuffered, flush as coreOutputFlush } from "../../../model/core/output.ts";
import type { Writer } from "../../../model/core/util/io.ts";
import { ZigException } from "../../../model/jsc/zig-exception.ts";
import { ZigStackTrace } from "../../../model/jsc/zig-stack-trace.ts";
import { virtualMachinePrintExternallyRemappedZigException } from "../../../model/runtime/test-runner.ts";
import type { Body, Reply } from "../../../model/uws-sys/response.ts";
import { GenericPath } from "../../../paths/path.ts";
import { BackRef } from "../../../ptr/index.ts";
import { CLIENT_PREFIX, vm as bakeDevServerVm } from "./index.ts";
import { decodeJsEscapeSequences } from "./js-escape.ts";
import { sharedGet } from "./packed-map.ts";
import type { DevServer } from "./render.ts";
import { relativePath } from "./router-glue.ts";
import { type GetResult, type Key, keyInit } from "./source-map-store.ts";
import { ThrownRuntimeErrorError, errorFromErrorError, viaError, via_uwsSysErrorErrorFrom_ThrownRuntimeErrorError } from "../../error.ts";
import { PendingRequest } from "../../server/pending-request.ts";
import { InitFromBytesOptions, StaticRoute } from "../../server/static-route.ts";
import { anyFromOwnedSlice } from "../../webcore/blob.ts";
import { originFromSlice } from "../../../url/index.ts";
import { BodyReaderMixin } from "../../../uws-sys/body-reader-mixin.ts";

class IoWriterCellU8sAsWrite extends Write {
  constructor(readonly it: Gc<Ref<Pinned<Writer>>>) {
    super();
  }

  writeAll(a: Bytes): void {
    this.it.value.writeAll(a);
  }

  flush(): void {
    this.it.value.flush();
  }

  writtenLen(): usize {
    return writtenLen<Pinned<Writer>>(this.it.value);
  }

  writeByte(a: u8): void {
    writeByte_IoWriterCellU8s(this.it, a);
  }

  splatByteAll(a: u8, b: usize): void {
    splatByteAll_IoWriterCellU8s(this.it, a, b);
  }

  writeFmt(a: string): void {
    writeFmt_IoWriterCellU8s(this.it, a);
  }
}

const MIME_TYPE_OTHER_KEPT: MimeType = OTHER();

export class ErrorReportRequest implements Value {
  constructor(readonly dev: Pinned<PendingRequest<BackRef<DevServer, DevServer>>>) {}

  onBody(body: Bytes, resp: Pinned<Reply>): void {
    via_uwsSysErrorErrorFrom_ThrownRuntimeErrorError(() => this.runWithBody(body, resp));
  }

  static run(dev: DevServer, req: Ref<Any>, resp: Pinned<Body>): void {
    const dev2 = PendingRequest.new(BackRef.new(dev));
    BodyReaderMixin.readBody(new ErrorReportRequest(dev2), resp);
  }

  runWithBody(body: Bytes, r: Pinned<Reply>): void {
    const reader = FixedBufferStream.new(body);
    const dev = this.dev.value.get<DevServer>();
    // Read payload, assemble ZigException
    const name = sanitizeForTerminal(readString32(reader));
    const message = sanitizeForTerminal(readString32(reader));
    const browserUrl = sanitizeForTerminal(readString32(reader));
    // does not support more than 255
    const via$runtimeErrorErrorFromErrorError$ThrownErrorError2: u32 = viaError(() => reader.readIntLe<u32>(u8s4Default, u32FromLeBytes));
    const stackCount = Math.min(via$runtimeErrorErrorFromErrorError$ThrownErrorError2, 255);
    const frames = pinned(roomy<Pinned<ZigStackFrame>>(stackCount));
    for (let i = 0; i < stackCount; i++) {
      const line: i32 = viaError(() => reader.readIntLe<i32>(u8s4Default, i32FromLeBytes));
      const column: i32 = viaError(() => reader.readIntLe<i32>(u8s4Default, i32FromLeBytes));
      const functionName = sanitizeForTerminal(readString32(reader));
      const fileName = sanitizeForTerminal(readString32(reader));
      frames.push(
        new ZigStackFrame(
          stringOrViewFromBytes(functionName),
          /* sourceUrl */ stringOrViewFromBytes(fileName),
          line > 0
            ? new ZigStackFramePosition(ordinalFromOneBased(line), column < 1 ? ORDINAL_INVALID : ordinalFromOneBased(column), 0)
            : new ZigStackFramePosition(ORDINAL_INVALID, ORDINAL_INVALID, 0),
          /* codeType */ ZIG_STACK_FRAME_CODE_NONE,
          /* isAsync */ false,
          /* remapped */ false,
        ),
      );
    }
    const browserUrlOrigin = originFromSlice(browserUrl) ?? browserUrl;
    // All files that DevServer could provide a source map fit the pattern:
    // `/_bun/client/<label>-{u64}.js`
    // Where the u64 is a unique identifier pointing into sourcemaps.
    //
    // HMR chunks use this too, but currently do not host their JS code.
    const parsedSourceMaps = pinned(ArrayHashMap.new<Key, GetResult | null, AutoContext, typeof AutoContext>(AutoContext));
    parsedSourceMaps.ensureTotalCapacity(4);
    handleOom2(true);
    // Note: `defer for (parsed_source_maps.values()) |*v| v.deinit()` deleted —
    // `GetResult` drops its owned `mappings` automatically.
    let runtimeLines: [Bytes, Bytes, Bytes, Bytes, Bytes] | null = null;
    let firstLineOfInterest: usize = 0;
    let topFramePosition = ZIG_STACK_FRAME_POSITION_INVALID;
    let regionOfInterestLine: u32 = 0;
    for (const frame of frames.all()) {
      // Every `sourceUrl` here is `Tag.EncodedSlice` (built via
      // `StringOrView::fromBytes`), so `byteSlice()` is the right view.
      const sourceUrl = frame.sourceUrl.byteSlice();
      // The browser code strips "http://localhost:3000" when the string
      // has /_bun/client. It's done because JS can refer to `location`
      const id = parseId(sourceUrl, browserUrlOrigin);
      if (id === null) continue;
      // Get and cache the parsed source map
      const gop = handleOom<Pinned<GetOrPutResult<Key, GetResult | null, Aim<Key>, Aim<GetResult | null>>>>(
        pinned(
          parsedSourceMaps.getOrPutVec(
            id,
            OfMaybeSourceMapStoreGetResult,
            autoContextHash_SourceMapStoreKey,
            autoContextEql_SourceMapStoreKey,
          ),
        ),
      );
      if (!gop.foundExisting) {
        const psm = dev.sourceMaps.getParsedSourceMap(id);
        if (psm === null) {
          if (IS_MAC) {
            printTintedTo(
              Destination.Stderr,
              c => `${c.yellow}debug warn${c.r}${c.d}:${c.r} Failed to find mapping for ${asUtf8(sourceUrl)}, ${id}\n`,
            );
            coreOutputFlush();
          }
          aim<GetResult | null>(gop.valuePtr, null);
          continue;
        }
        aim<GetResult | null>(gop.valuePtr, psm);
      }
      const result = aimed<GetResult | null>(gop.valuePtr);
      if (result === null) continue;
      // When before the first generated line, remap to the HMR runtime.
      //
      // Reminder that the HMR runtime is *not* sourcemapped. And appears
      // first in the bundle. This means that the mappings usually looks like
      // this:
      //
      // AAAA;;;;;;;;;;;ICGA,qCAA4B;
      // ^              ^ generated_mappings[1], actual code
      // ^
      // ^ generated_mappings[0], we always start it with this
      //
      // So we can know if the frame is inside the HMR runtime if
      // `frame.position.line < generated_mappings[1].lines`.
      const generatedMappings = result.mappings.generated();
      if (generatedMappings.length <= 1 || frame.position.line < generatedMappings[1].lines) {
        // matches value in source map
        frame.sourceUrl.become(CoreString.from(CoreString.static(RUNTIME_NAME)));
        frame.position = ZIG_STACK_FRAME_POSITION_INVALID;
        continue;
      }
      // Remap the frame
      const remapped = result.mappings.find(frame.position.line, frame.position.column);
      if (remapped !== null) {
        frame.position = new ZigStackFramePosition(
          ordinalFromZeroBased(remapped.originalLine()),
          ordinalFromZeroBased(remapped.originalColumn()),
          0,
        );
        const index = remapped.sourceIndex;
        if (index >= 1 && usizeOfInt(index) - 1 < result.filePaths.length) {
          const absPath = result.filePaths[usizeOfInt(index) - 1];
          frame.sourceUrl.become(stringOrViewFromBytes(absPath));
          const relativePathBuf = pinned(GenericPath.new());
          const relPath = relativePath(dev, relativePathBuf, absPath);
          if (isSame(frame.functionName.byteSlice(), relPath)) frame.functionName.become(STRING_OR_VIEW_EMPTY());
          frame.remapped = true;
          if (runtimeLines === null) {
            const file = result.entryFiles[usizeOfInt(index) - 1];
            const sourceMap = sharedGet(file);
            if (sourceMap !== null) {
              const jsonEncodedSourceCode = sourceMap.escapedSource;
              // First line of interest is two above the target line.
              const targetLine = usizeOfInt(frame.position.line);
              firstLineOfInterest = Math.max(targetLine - 2, 0);
              regionOfInterestLine = (targetLine - firstLineOfInterest) >>> 0;
              runtimeLines = extractJsonEncodedSourceCode(jsonEncodedSourceCode, firstLineOfInterest >>> 0);
              topFramePosition = frame.position;
            }
          }
        } else if (index === 0) {
          // Should be picked up by above but just in case.
          frame.sourceUrl.become(CoreString.from(CoreString.static(RUNTIME_NAME)));
          frame.position = ZIG_STACK_FRAME_POSITION_INVALID;
        }
      }
    }
    // Stack traces can often end with random runtime frames that are not relevant.
    // Ensure that trimming will not remove ALL frames.
    let allRuntime: boolean = true;
    for (const frame of frames.all()) {
      // Pointer-identity check on the borrowed RUNTIME_NAME slice.
      const isRuntime = frame.position.isInvalid() && addressOfBytes(frame.sourceUrl.byteSlice()) === addressOfBytes(RUNTIME_NAME);
      if (!isRuntime) {
        allRuntime = false;
        break;
      }
    }
    if (!allRuntime) {
      // Move all frames up.
      frames.retain(frame => {
        return !(frame.position.isInvalid() && addressOfBytes(frame.sourceUrl.byteSlice()) === addressOfBytes(RUNTIME_NAME));
      });
    }
    const exception = pinned(
      new ZigException(
        stringOrViewFromBytes(name),
        stringOrViewFromBytes(message),
        ZigStackTrace.fromFrames(frames.all()),
        stringOrViewFromBytes(browserUrl),
      ),
    );
    const ref: Gc<Ref<Pinned<Writer>>> = new Ref<Pinned<Writer>>(errorWriterBuffered());
    {
      using flush = flushGuard();
      // `print_externally_remapped_zig_exception` takes a runtime
      // `allowAnsiColor` flag.
      const ansiColors = enableAnsiColorsStderr();
      const vm = bakeDevServerVm(dev);
      failureOf(
        () => virtualMachinePrintExternallyRemappedZigException(vm, exception, null, new IoWriterCellU8sAsWrite(ref), true, ansiColors),
        ThrownJscErrorError,
      );
    }
    const out = pinned(new Buf());
    failureOf(() => writeIntLe<Pinned<Buf>, u32>(out, exception.stack.framesLen, vecWriteAll, u32ToLeBytes), ThrownErrorError);
    for (const frame of exception.stack.frames) {
      failureOf(() => writeIntLe<Pinned<Buf>, i32>(out, ordinalOneBased(frame.position.line), vecWriteAll, i32ToLeBytes), ThrownErrorError);
      failureOf(
        () => writeIntLe<Pinned<Buf>, i32>(out, ordinalOneBased(frame.position.column), vecWriteAll, i32ToLeBytes),
        ThrownErrorError,
      );
      const functionName = frame.functionName.byteSlice();
      failureOf(() => writeIntLe<Pinned<Buf>, u32>(out, functionName.length >>> 0, vecWriteAll, u32ToLeBytes), ThrownErrorError);
      out.add(functionName);
      const srcToWrite = frame.sourceUrl.byteSlice();
      if (hasPrefixComptime(srcToWrite, letters("/"))) {
        const relativePathBuf = pinned(GenericPath.new());
        const file = relativePath(dev, relativePathBuf, srcToWrite);
        failureOf(() => writeIntLe<Pinned<Buf>, u32>(out, file.length >>> 0, vecWriteAll, u32ToLeBytes), ThrownErrorError);
        out.add(file);
      } else {
        failureOf(() => writeIntLe<Pinned<Buf>, u32>(out, srcToWrite.length >>> 0, vecWriteAll, u32ToLeBytes), ThrownErrorError);
        out.add(srcToWrite);
      }
    }
    if (runtimeLines !== null) {
      const lines2: Lasting<Bytes[]> = [runtimeLines[0], runtimeLines[1], runtimeLines[2], runtimeLines[3], runtimeLines[4]];
      // trim empty lines
      let adjustedLines = lines2;
      while (adjustedLines.length !== 0 && adjustedLines[0].length === 0) {
        adjustedLines = subarray(adjustedLines, 1);
        regionOfInterestLine = Math.max(regionOfInterestLine - 1, 0);
        firstLineOfInterest++;
      }
      while (adjustedLines.length !== 0 && adjustedLines[adjustedLines.length - 1].length === 0) {
        const newLen = adjustedLines.length - 1;
        adjustedLines = subarray(adjustedLines, 0, newLen);
      }
      out.push(adjustedLines.length & 255);
      let result: true | ThrownErrorError;
      try {
        writeIntLe<Pinned<Buf>, u32>(out, regionOfInterestLine, vecWriteAll, u32ToLeBytes);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        result = e;
      }
      let result2: true | ThrownErrorError;
      try {
        writeIntLe<Pinned<Buf>, u32>(out, (firstLineOfInterest + 1) >>> 0, vecWriteAll, u32ToLeBytes);
        result2 = true;
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        result2 = e;
      }
      let result3: true | ThrownErrorError;
      try {
        writeIntLe<Pinned<Buf>, u32>(out, ordinalOneBased(topFramePosition.column) >>> 0, vecWriteAll, u32ToLeBytes);
        result3 = true;
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        result3 = e;
      }
      for (const line of adjustedLines) {
        failureOf(() => writeIntLe<Pinned<Buf>, u32>(out, line.length >>> 0, vecWriteAll, u32ToLeBytes), ThrownErrorError);
        out.add(line);
      }
    } else {
      out.push(0);
    }
    StaticRoute.sendBlobThenDeinit(r, anyFromOwnedSlice(out), new InitFromBytesOptions(dev.server, MIME_TYPE_OTHER_KEPT, 200));
  }
}

const RUNTIME_NAME: Bytes = bytesOf("Bun HMR Runtime");

function parseId(sourceUrl: Bytes, browserUrl: Bytes): Key | null {
  if (!startsWith(sourceUrl, browserUrl)) return null;
  const afterHost = sourceUrl.subarray(withoutTrailingSlash(browserUrl).length);
  if (!startsWithText(afterHost, CLIENT_PREFIX)) return null;
  const at = CLIENT_PREFIX.length;
  if (!(at < afterHost.length && afterHost[at] === ch("/"))) return null;
  const afterPrefix = afterHost.subarray(CLIENT_PREFIX.length + 1);
  // Extract the ID
  if (!endsWithText(afterPrefix, ".js")) return null;
  if (afterPrefix.length < MIN_LEN) return null;
  const hex = afterPrefix.subarray(afterPrefix.length - MIN_LEN, afterPrefix.length - MIN_LEN + 16);
  const hexToU64 = parseHexToU64(hex);
  if (hexToU64 === null) return null;
  return keyInit(hexToU64);
}

const MIN_LEN: usize = 19;

/** Instead of decoding the entire file, just decode the desired section. */
function extractJsonEncodedSourceCode(contents: Bytes, targetLine: u32): [Bytes, Bytes, Bytes, Bytes, Bytes] | null {
  let line: usize = 0;
  let prev: usize = 0;
  let indexOfFirstLine: usize;
  if (targetLine === 0) {
    // no iteration needed
    indexOfFirstLine = 0;
  } else {
    for (;;) {
      const i = indexOfCharPos(contents, ch("\\"), prev);
      if (i !== null) {
        if (i >= contents.length - 2) return null;
        // Bun's JSON printer will not use a sillier encoding for newline.
        if (contents[i + 1] === ch("n")) {
          line++;
          if (line === targetLine) {
            indexOfFirstLine = i + 2;
            break;
          }
        }
        prev = i + 2;
      } else {
        return null;
      }
    }
  }
  let rest = contents.subarray(indexOfFirstLine);
  const result: Lasting<Bytes[]> = [NOTHING, NOTHING, NOTHING, NOTHING, NOTHING];
  for (let i = 0; i < 5; i++) {
    let hasExtraEscapes: boolean = false;
    prev = 0;
    // Locate the line slice
    let endOfLine: usize;
    for (;;) {
      const i2 = indexOfCharPos(rest, ch("\\"), prev);
      if (i2 !== null) {
        if (i2 >= rest.length - 1) return null;
        if (rest[i2 + 1] === ch("n")) {
          endOfLine = i2;
          break;
        }
        hasExtraEscapes = true;
        prev = i2 + 2;
      } else {
        endOfLine = rest.length;
        break;
      }
    }
    const encodedLine = rest.subarray(0, endOfLine);
    // Decode JSON escapes straight to UTF-8.
    if (hasExtraEscapes) {
      const bytes = pinned(new Buf(encodedLine.length));
      decodeJsEscapeSequences(encodedLine, bytes);
      const next = vecIntoBumpSlice(bytes);
      result[i] = next;
    } else {
      result[i] = encodedLine;
    }
    if (endOfLine + 2 >= rest.length) break;
    rest = rest.subarray(endOfLine + 2);
  }
  return [result[0], result[1], result[2], result[3], result[4]];
}

/**
 * `DevServer.readString32` — local zero-copy variant over the body slice
 * reader.
 */
function readString32(r: Pinned<FixedBufferStream>): Bytes {
  const len: u32 = viaError(() => r.readIntLe(u8s4Default, u32FromLeBytes));
  const buf = r.buffer;
  let end: usize;
  try {
    const addUsize: usize | null = checkedAddUsize(r.pos, len);
    if (!(addUsize !== null && addUsize <= buf.length)) throw new ThrownErrorError({ kind: ErrorTag.EndOfStream });
    end = addUsize;
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    throw new ThrownRuntimeErrorError(errorFromErrorError(e.error));
  }
  const s = buf.subarray(r.pos, end);
  r.pos = end;
  return s;
}

/**
 * The report body is attacker-controlled: `/_bun/report_error` accepts a
 * CORS "simple request" POST from any origin, and these strings are printed
 * to the developer's terminal. Replace C0 control bytes (except `\t`/`\n`)
 * and DEL so the payload cannot inject ANSI/OSC escape sequences (cursor
 * movement, OSC 52 clipboard writes, hyperlinks). UTF-8-encoded C1 controls
 * (U+0080..=U+009F, i.e. `0xC2 0x80..=0x9F`) are also replaced: xterm-family
 * terminals decode them back to C1, so `0xC2 0x9B` would otherwise act as CSI.
 */
export function sanitizeForTerminal(s: Bytes): Bytes {
  const validUtf8 = isValidUtf8(s);
  let prev: u8 = 0;
  let found: boolean = false;
  for (const item of s) {
    const bad = isDisallowed(prev, item, validUtf8);
    prev = item;
    if (bad) {
      found = true;
      break;
    }
  }
  if (!found) return s;
  const copy_ = allocSliceCopy2(s);
  let prev2: u8 = 0;
  const end = copy_.length;
  for (let i = 0; i < end; i++) {
    const cur = copy_[i];
    if (isDisallowed(prev2, cur, validUtf8)) {
      copy_[i] = ch(" ");
      // For an encoded C1 control, blank the 0xC2 lead byte too so the
      // output stays valid UTF-8 instead of leaving a dangling lead byte.
      if (prev2 === 194 && i > 0) copy_[i - 1] = ch(" ");
    }
    prev2 = cur;
  }
  return copy_;
}

function isDisallowed(prev: u8, b: u8, validUtf8: boolean): boolean {
  "use inline";
  // In well-formed UTF-8, lone 0x80..=0x9F bytes are continuation bytes
  // of legitimate multi-byte characters and must not be blanked; only
  // the encoded C1 form (a 0xC2 lead byte followed by 0x80..=0x9F)
  // reaches the terminal as a control. The report body is raw bytes and
  // is never validated elsewhere, so when it is not valid UTF-8 that
  // assumption does not hold and every non-ASCII byte is blanked.
  return (b < 32 && b !== 9 && b !== 10) || b === 127 || (prev === 194 && b >= 128 && b <= 159) || (!validUtf8 && b >= 128);
}
