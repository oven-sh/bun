"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../../rust/bytes.ts";
import { nanoseconds } from "../../../../rust/system.ts";
import { isInTask } from "../../../../rust/threads.ts";
import { only, pinned } from "../../../../rust/vec.ts";
import { Relaxed, u64, wrapU64 } from "dough";
import { BUN_DEBUG_TEST_CHECK_PROGRESS_DELAY_MS } from "../../../bun-core/env-var.ts";
import { isAiAgent, isStderrTty } from "../../../bun-core/output.ts";
import { fdStderr } from "../../../bun-core/util.ts";
import { ThrownU64 } from "../../../common/records.ts";
import { borrow } from "../../sys/file.ts";
import { Destination, type Paths, runQuietly, runQuietly_U8AndSemaDriverReportFn, styleFor } from "../../../runtime/cli/check-command.ts";
import type { CompilerOption } from "../../../sema/driver/compile.ts";
import { ERASE_LINE, Layout, Style, writeProgress } from "../../../sema/driver/format.ts";
import type { Provided } from "../../../sema/driver/host.ts";
import { Progress, type Report } from "../../../sema/driver/index.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";

const PROGRESS: Pinned<Progress> = new Progress(
  /* toCheck */ 0,
  /* checked */ 0,
  /* bytesToCheck */ 0,
  /* bytesChecked */ 0,
  /* errors */ 0,
);

const DUE: Lasting<u64[]> = only<u64>(0xffffffffffffffffn);
const TICK: Lasting<usize[]> = only<usize>(0);
const WIDTH: Lasting<usize[]> = only<usize>(0);
const COLOR: Lasting<boolean[]> = only<boolean>(false);

function write(line: Bytes): void {
  let result: true | ThrownSysErrorError;
  try {
    borrow(fdStderr()).writeAll(line);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    result = e;
  }
}

/** There is no thread for it. The line is drawn by whoever begins or is done with a file. */
export function showProgress(): void {
  const due = isInTask() ? 0xffffffffffffffffn : DUE[0];
  if (due === 0xffffffffffffffffn) return;
  const now = nanoseconds(true);
  if (now >= due) {
    const old = Relaxed.compareExchange(DUE, 0, due, wrapU64(now + 0x4c4b400n));
    if (!((old === due ? old : new ThrownU64(old)) instanceof ThrownU64)) {
      const color = COLOR[0];
      const width = WIDTH[0];
      const style = new Style(
        Layout.Pretty,
        color,
        /* cwd */ NOTHING,
        /* isCaseSensitive */ true,
        /* githubAnnotations */ false,
        width,
        /* showAll */ false,
      );
      const line = pinned(new Buf());
      let was: usize = TICK[0];
      let isDone = false;
      while (!isDone) {
        const old = Relaxed.compareExchange(TICK, 0, was, was + 1);
        isDone = old === was;
        was = old;
      }
      writeProgress(line, PROGRESS, style, was);
      write(line.bytes());
    }
  }
}

export function run(
  cwd: Bytes,
  project: Bytes | null,
  paths: Paths,
  options: Lasting<CompilerOption[]>,
  threads: usize,
  provided: Pinned<Provided>,
  then: (a: Pinned<Report>) => Pinned<Report>,
): Report {
  if (!isStderrTty() || isAiAgent()) return runQuietly(cwd, project, paths, options, threads, null, provided, then);
  const style = styleFor(cwd, true, Destination.stderr(), false);
  const all: Lasting<Lasting<usize[]>[]> = [
    PROGRESS.toCheckAt,
    PROGRESS.checkedAt,
    PROGRESS.bytesToCheckAt,
    PROGRESS.bytesCheckedAt,
    PROGRESS.errorsAt,
    TICK,
  ];
  for (let i = 0; i < all.length; i++) all[i][0] = 0;
  const given = style.width;
  WIDTH[0] = given;
  const styleGiven = style.color;
  COLOR[0] = styleGiven;
  const given2 = wrapU64(nanoseconds(true) + wrapU64((BUN_DEBUG_TEST_CHECK_PROGRESS_DELAY_MS.get() ?? 300n) * 0xf4240n));
  DUE[0] = given2;
  showProgress();
  const beforeRead = provided.beforeRead;
  provided.beforeRead = null as ((a: Bytes) => void) | null;
  provided.beforeRead = (path: Bytes): void => {
    showProgress();
    if (beforeRead !== null) {
      beforeRead(path);
      return;
    }
  };
  return runQuietly(cwd, project, paths, options, threads, PROGRESS, provided, report => {
    DUE[0] = 0xffffffffffffffffn;
    if (TICK[0] > 0) write(ERASE_LINE);
    return then(report);
  });
}

export function run_U8AndSemaDriverReportFn(
  cwd: Bytes,
  project: Bytes | null,
  paths: Paths,
  options: Lasting<CompilerOption[]>,
  threads: usize,
  provided: Pinned<Provided>,
  then: (a: Pinned<Report>) => [u8, Pinned<Report>],
): [u8, Pinned<Report>] {
  if (!isStderrTty() || isAiAgent()) return runQuietly_U8AndSemaDriverReportFn(cwd, project, paths, options, threads, null, provided, then);
  const style = styleFor(cwd, true, Destination.stderr(), false);
  const all: Lasting<Lasting<usize[]>[]> = [
    PROGRESS.toCheckAt,
    PROGRESS.checkedAt,
    PROGRESS.bytesToCheckAt,
    PROGRESS.bytesCheckedAt,
    PROGRESS.errorsAt,
    TICK,
  ];
  for (let i = 0; i < all.length; i++) all[i][0] = 0;
  const given = style.width;
  WIDTH[0] = given;
  const styleGiven = style.color;
  COLOR[0] = styleGiven;
  const given2 = wrapU64(nanoseconds(true) + wrapU64((BUN_DEBUG_TEST_CHECK_PROGRESS_DELAY_MS.get() ?? 300n) * 0xf4240n));
  DUE[0] = given2;
  showProgress();
  const beforeRead = provided.beforeRead;
  provided.beforeRead = null as ((a: Bytes) => void) | null;
  provided.beforeRead = (path: Bytes): void => {
    showProgress();
    if (beforeRead !== null) {
      beforeRead(path);
      return;
    }
  };
  return runQuietly_U8AndSemaDriverReportFn(cwd, project, paths, options, threads, PROGRESS, provided, report => {
    DUE[0] = 0xffffffffffffffffn;
    if (TICK[0] > 0) write(ERASE_LINE);
    return then(report);
  });
}
