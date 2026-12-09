"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf, kept } from "../../../../rust/bytes.ts";
import { Ref, caught, orderOf } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { saturatingAddU64 } from "../../../../rust/integers.ts";
import { ToRef } from "../../../../rust/pointers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { Wide } from "../../../../rust/wide.ts";
import { letters, subarray, u64, wrapU64 } from "dough";
import { BuildRows, ExecutableSize, formatExecutableSize, writeBuildRows } from "../../../aot/report/build-rows.ts";
import { type ReportMessage, writeLines, writeMessages } from "../../../aot/report/message.ts";
import type { Data, Log } from "../../../ast/index.ts";
import { ThrownErrorError } from "../../../bun-core/error.ts";
import { Destination, enableAnsiColorsStderr, enableAnsiColorsStdout, errGeneric, printTo } from "../../../bun-core/output.ts";
import { isNonEmptyField, split } from "../../../bun-core/string/immutable.ts";
import { getcwd } from "../../../bun-core/util.ts";
import { writeHexadecimal } from "../../../crash-handler/build-id.ts";
import { exit } from "../../../model/core.ts";
import { errorWriter, flush, writer } from "../../../model/core/output.ts";
import type { Duration } from "../../../model/core/time.ts";
import type { CompileTarget } from "../../../options-types/compile-target.ts";
import { isAbsolute } from "../../../paths/index.ts";
import { GenericPath } from "../../../paths/path.ts";
import { pathBufferPoolGet } from "../../../paths/path-buffer-pool.ts";
import type { CompileOutcome, RequestOrigin } from "../compile-command.ts";
import { type CompileFailure, compileFailureWriteMessage } from "./failure.ts";
import { startTime } from "../index.ts";
import type { ExecutableDetails } from "../../../standalone-graph/executable-request.ts";

export function printLog(log: Log): void {
  const text: Gc<Ref<string>> = new Ref<string>("");
  log.printAim(new ToRef<string>(text));
  let result: true | ThrownErrorError;
  try {
    errorWriter().writeAll(bytesOf(text.value));
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    result = e;
  }
}

/** A report names a file of the program as the lines around it do: from the working directory. */
export function printReportMessages(messages: Pinned<Vec<Pinned<ReportMessage>>>): void {
  const buffer = pinned(pathBufferPoolGet());
  try {
    const directory = caught(() => getcwd(buffer.buf), ThrownErrorError);
    if (!(directory instanceof ThrownErrorError)) {
      const shorten = (data: Data): void => {
        const location = data.location;
        if (location !== null && isAbsolute(location.file)) {
          const shown = pinned(GenericPath.relative(directory, location.file));
          location.file = kept(shown.asSlice());
          return;
        }
      };
      for (const message of messages.all()) {
        const message2 = message.message;
        shorten(message2.data);
        for (const note of message2.notes) shorten(note);
      }
    }
    const text = pinned(new Buf());
    writeMessages(messages.all(), enableAnsiColorsStderr(), text);
    let result2: true | ThrownErrorError;
    try {
      errorWriter().writeAll(text.bytes());
      result2 = true;
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      result2 = e;
    }
    return;
  } finally {
    buffer.drop();
  }
}

export function printErrorAndNotes(message: Bytes): void {
  const iterator = split(message, letters("\n"));
  const all = pinned(new Vec<Bytes>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (!isNonEmptyField(next)) continue;
    all.push(next);
  }
  let lines = all.all();
  const left = lines;
  if (left.length > 0) lines = subarray(left, 1);
  if (left.length > 0) {
    const error = left[0];
    errGeneric("{}", [asUtf8(error)]);
  }
  for (const note of lines) {
    printTo(Destination.Stderr, `${asUtf8(note)}\n`);
  }
}

export function exitWithFailure(log: Log, origin: RequestOrigin, target: Pinned<CompileTarget>, failure: CompileFailure): never {
  "use cold";
  printFailure(log, origin, target, failure);
  exit(1);
}

export function printFailure(log: Log, origin: RequestOrigin, target: Pinned<CompileTarget>, failure: CompileFailure): void {
  printLog(log);
  const message = pinned(new Buf());
  compileFailureWriteMessage(failure, origin, target, message);
  printErrorAndNotes(message.bytes());
  flush();
}

function sizeOf(executable: Pinned<ExecutableDetails>): ExecutableSize {
  "use inline";
  const trimSummary = executable.trimSummary;
  return new ExecutableSize(executable.size, trimSummary !== null ? trimSummary.requestedCutBytes : null);
}

export function writeTrimmedSize(executable: Pinned<ExecutableDetails>, out: Pinned<Buf>): void {
  "use inline";
  if (executable.trimSummary !== null) {
    out.addShort(0x2020n, 2);
    out.addText(formatExecutableSize(sizeOf(executable)));
  }
}

export function timeSinceStart(timestamp: Wide): Duration {
  const nanoseconds = timestamp.saturatingSub(startTime());
  return !nanoseconds.isLess(new Wide(0n, 0n)) && !new Wide(0xffffffffffffffffn, 0n).isLess(nanoseconds) ? nanoseconds.low : 0n;
}

export function printOutcome(log: Log, outcome: Pinned<CompileOutcome>, outfile: Bytes, finished: Wide): never {
  printLog(log);
  const wholeBuild = timeSinceStart(finished);
  const duration = saturatingAddU64(timeSinceStart(outcome.compilerCalledAt), outcome.loadTime);
  const bundleTime = orderOf(wholeBuild, duration) < 0 ? wholeBuild : duration;
  const outcomeCheckTime = outcome.checkTime;
  const duration2 = wrapU64(wholeBuild - bundleTime);
  const checkTime = orderOf(duration2, outcomeCheckTime) < 0 ? duration2 : outcomeCheckTime;
  const executable = outcome.executable;
  const id = executable !== null ? executable.buildId : null;
  const buildId = id !== null ? writeHexadecimal(id) : null;
  const rows = pinned(new Buf());
  writeBuildRows(
    new BuildRows(
      bundleTime,
      checkTime,
      /* compileTime */ wrapU64(wrapU64(wholeBuild - bundleTime) - checkTime),
      u64(outcome.moduleCount),
      outcome.lineCount,
      outcome.untypedFileCount,
      outfile,
      executable !== null ? sizeOf(executable) : null,
      buildId,
    ),
    enableAnsiColorsStdout(),
    rows,
  );
  let result: true | ThrownErrorError;
  try {
    writer().writeAll(rows.bytes());
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    result = e;
  }
  flush();
  const jsonReports = pinned(new Buf());
  writeLines(outcome.reportMessages, true, jsonReports);
  let result2: true | ThrownErrorError;
  try {
    writer().writeAll(jsonReports.bytes());
    result2 = true;
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    result2 = e;
  }
  flush();
  const lines = pinned(new Buf());
  writeLines(outcome.reportMessages, false, lines);
  printReportMessages(outcome.reportMessages);
  for (const line of outcome.trimLogLines.all()) {
    lines.add(line.bytes());
    lines.push(10);
  }
  lines.add(outcome.summary.bytes());
  let result3: true | ThrownErrorError;
  try {
    errorWriter().writeAll(lines.bytes());
    result3 = true;
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    result3 = e;
  }
  flush();
  exit(0);
}
