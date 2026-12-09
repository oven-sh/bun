"use on demand";
import { Buf } from "../../../../../rust/buf.ts";
import { type Bytes, NOTHING, kept } from "../../../../../rust/bytes.ts";
import { Ref, caught, failureOf, orNull, orderOf, unreachable } from "../../../../../rust/core.ts";
import { Formatter, formatted } from "../../../../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../../../../rust/highway.ts";
import { maxU64, saturatingSubU64 } from "../../../../../rust/integers.ts";
import { anyFrom, positionFrom } from "../../../../../rust/lists.ts";
import { type Aim, aim, aimed } from "../../../../../rust/pointers.ts";
import { Vec, filled, only, pinned, vecOf } from "../../../../../rust/vec.ts";
import { Ordered, bytesInPage, ch, i64, int, letters, u64, wrapI64, wrapU64 } from "dough";
import { ThrownErrorError } from "../../../../bun-core/error.ts";
import { ThrownParseIntError, parseInt } from "../../../../bun-core/fmt.ts";
import { SignalCode, handleOom, handleOom2 } from "../../../../bun-core/global.ts";
import { Destination, err, isGithubAction, printTintedTo, printTo } from "../../../../bun-core/output.ts";
import { endsWithChar, immutableLastIndexOfChar, split } from "../../../../bun-core/string/immutable.ts";
import { NS_PER_MS, Timespec, fdCwd, milliTimestamp } from "../../../../bun-core/util.ts";
import type { GetOrPutResult, StringArrayHashMap } from "../../../../collections/array-hash-map.ts";
import { i64TryFromTryFrom, i64TryFromWide, u64TryFromTryFrom, u64TryFromWide } from "../../../../common/answers.ts";
import { cowDeref_U8s } from "../../../../model/alloc/borrow.ts";
import { exit } from "../../../../model/core.ts";
import { errorWriter, flush } from "../../../../model/core/output.ts";
import type { Guard } from "../../../../model/runtime/cli/test/parallel.ts";
import { kill } from "../../../../model/spawn-sys/ffi.ts";
import { FileSystem } from "../../../../paths/index.ts";
import { GenericPath } from "../../../../paths/path.ts";
import type { HeapBackend } from "../../../../paths/path-backend.ts";
import { cellWithTaken3 } from "../../../../ptr/index.ts";
import { addRefusedChange, logFirstTimeInTestRun } from "../../run-compiled.ts";
import type { CommandLineReporter } from "../../test-command.ts";
import { type Frame, Kind, type Reader, counters } from "./frame.ts";
import type { SpawnContext, Worker } from "./worker.ts";
import type { Timings } from "../timings.ts";
import { ThrownRuntimeErrorError, errorErrNameName } from "../../../error.ts";
import { MergedReport, decode } from "../../../../sourcemap-jsc/code-coverage.ts";
import { type Status, StatusKind, statusSignalCode } from "../../../../spawn/process.ts";
import { Dir } from "../../../../sys/dir.ts";
import { ThrownSysErrorError } from "../../../../sys/error.ts";
import { File } from "../../../../sys/file.ts";
import { iterate } from "../../../../sys/index.ts";
import { signalCodeName, signalCodeToExitCode } from "../../../../sys/signal-code.ts";
import { type Free, NextKind, type Phase, PhaseKind, type Schedule, phaseFile, phaseRunning } from "../../../../test-schedule/index.ts";
import { NOW_NS_UNKNOWN } from "../../../../uws-sys/loop.ts";

export class Coordinator implements Value {
  constructor(
    readonly reporter: Pinned<CommandLineReporter>,
    /** `reporter.timings`, until `drive` returns. */
    public timings: Pinned<Timings> | null,
    /** Its slots are those of `workers`. */
    readonly schedule: Inline<Pinned<Schedule>>,
    readonly spawn: Inline<Pinned<SpawnContext>>,
    readonly workers: Lasting<Worker[]>,
    /**
     * Per file index, when a structured reporter (JUnit) is configured: the
     * `TestDone` records received for it, replayed in file order at the end
     * so the document matches a serial run. Empty otherwise.
     */
    readonly testRecords: Inline<Pinned<Vec<Pinned<FileTestRecords>>>>,
    /** Per source path: coverage folded across every worker that loaded it. */
    readonly coverageFiles: Inline<Pinned<StringArrayHashMap<Pinned<MergedReport>>>>,
    /**
     * File index whose `path:` header was most recently written. Result lines
     * from concurrent workers interleave; whenever the source file changes the
     * header is re-emitted so every line has visible context. None at start.
     */
    public lastHeaderIdx: usize | null,
    readonly frame: Inline<Pinned<Frame>>,
    /** A compiled run with `--update-timings`. */
    public childrenOfWorkers: Pinned<ChildrenOfWorkers> | null,
    public maxWorkerPeakRssMb: u32,
    readonly scaleUpAfterMs: i64,
    public spawnedCount: usize,
    public aborted: u32 | null,
    public stopReason: StopReason | null,
  ) {}

  /** Until the last one is reaped, which aborts the files that are still queued. */
  hasLiveWorkers(this: Pinned<Coordinator>): boolean {
    return this.workers.some(x => x.process !== null);
  }

  hasWorkToHandOut(this: Pinned<Coordinator>): boolean {
    "use inline";
    return this.stopReason === null && this.schedule.hasQueued();
  }

  mayScaleUp(this: Pinned<Coordinator>): boolean {
    return this.spawnedCount < this.workers.length && this.hasWorkToHandOut();
  }

  drive(this: Pinned<Coordinator>, abortGuard: Pinned<Guard>): void {
    this.spawnWorker();
    this.handleWorkerEvents();
    while (this.hasLiveWorkers()) {
      const signal = Ordered.load(ABORT_SIGNAL, 0);
      if (signal !== 0) {
        abortGuard.uninstall();
        this.abortAll(signal);
        return;
      }
      this.spawn.vm.eventLoop.tick();
      this.handleWorkerEvents();
      this.assignWorkToWaitingWorkers();
      const children = this.childrenOfWorkers;
      if (children !== null) children.look();
      this.maybeScaleUp();
      this.handleWorkerEvents();
      if (!this.hasLiveWorkers()) break;
      // Bound the wait so we wake to scale up, or to look at the workers' children, even if no I/O arrives.
      const x = this.mayScaleUp() ? this.scaleUpAfterMs : null;
      const longestWaitMs = this.childrenOfWorkers !== null ? CHILDREN_OF_WORKERS_MS_BETWEEN_LOOKS : null;
      let best: i64 | null = null;
      let top: i64 | null = null;
      for (const item of [x, longestWaitMs] as const) {
        if (item === null) continue;
        if (top === null || orderOf(item, top) < 0) {
          best = item;
          top = item;
        }
      }
      if (best !== null) {
        const ts: Timespec = new Timespec(best / MS_PER_S, wrapI64((best % MS_PER_S) * wrapI64(NS_PER_MS)));
        const loop_ = this.spawn.vm.eventLoop.usocketsLoop();
        loop_.tickWithTimeout(ts, NOW_NS_UNKNOWN);
      } else {
        this.spawn.vm.eventLoop.autoTick();
      }
      this.handleWorkerEvents();
    }
  }

  /**
   * SIGINT/SIGTERM: terminate every worker (and its descendants) and exit.
   * Workers run in their own process group, so kill(-pid, SIGTERM) reaches
   * everything they spawned. Kernel-level safety nets cover the case where
   * the coordinator can't run this (SIGKILL): PDEATHSIG on Linux,
   * kill-on-close Job Object on Windows. macOS has neither; the process
   * group kill here plus stdin EOF in the worker loop is the best effort.
   * Exits with 128 + `signal`, the status a shell reports for a signal death.
   */
  abortAll(this: Pinned<Coordinator>, signal: i32): void {
    const now = milliTimestamp();
    const all = this.schedule.slots.all();
    const running2 = pinned(new Vec<[usize, i64]>());
    for (const item of all) {
      const running3 = phaseRunning(item.phase);
      if (running3 === null) continue;
      running2.push([running3[0], wrapI64(now - running3[1])]);
    }
    const all2 = running2.all();
    for (const [file, ranMs] of all2) this.countUnfinished(file, ["(interrupted)", "interrupted while still running"], ranMs);
    for (const part of this.schedule.slots.all()) {
      const from = part.queue[0];
      const end = part.queue[1];
      for (let file = from; file < end; file++) {
        if (file < this.testRecords.length) {
          const records = this.testRecords.room[file];
          records.unfinished = ["(aborted)", "interrupted before it started"];
        }
      }
    }
    if (running2.length !== 0) {
      printTintedTo(Destination.Stderr, c => `${c.r}\n${c.red}Interrupted${c.r} while still running:\n`);
      const all = running2.all();
      for (const [idx, runningMs] of all) {
        const self = this.relPath(idx);
        const p0 = self.asSlice();
        const p: i64 = runningMs / 1000n;
        printTintedTo(Destination.Stderr, c => `  ${asUtf8(p0)} ${c.d}(${p}s)${c.r}\n`);
      }
      const slots = this.schedule.slots.all();
      let count = 0;
      for (const part of slots) {
        const from = part.queue[0];
        const end = part.queue[1];
        for (let item = from; item < end; item++) count++;
      }
      if (count > 0) {
        printTo(Destination.Stderr, `${count} file(s) had not started:\n`);
        for (const part of this.schedule.slots.all()) {
          const from = part.queue[0];
          const end = part.queue[1];
          for (let idx = from; idx < end; idx++) {
            const self = this.relPath(idx);
            const p0 = self.asSlice();
            printTo(Destination.Stderr, `  ${asUtf8(p0)}\n`);
          }
        }
      }
      flush();
    }
    for (const worker of this.workers) terminate(worker);
    this.aborted = signalCodeToExitCode(signal & 255);
  }

  spawnWorker(this: Pinned<Coordinator>): boolean {
    const result = failureOf(() => this.workers[this.spawnedCount].start(this.spawn), ThrownRuntimeErrorError);
    if (result instanceof ThrownRuntimeErrorError) {
      err(errorErrNameName(result.error), "failed to spawn test worker");
      if (!this.hasLiveWorkers()) exit(1);
      return false;
    }
    this.spawnedCount++;
    return true;
  }

  /**
   * Once every live worker has been busy for at least `scaleUpAfterMs`,
   * spawn the remaining workers. A suite of trivially fast files therefore
   * runs on one worker with zero spawn overhead; the first slow file
   * triggers full scale-up so longer suites aren't staircased.
   */
  maybeScaleUp(this: Pinned<Coordinator>): void {
    if (!this.mayScaleUp()) return;
    const now = milliTimestamp();
    const isBusy = (slot: usize): boolean => {
      const running = phaseRunning(this.schedule.phase(slot));
      return running !== null && wrapI64(now - running[1]) >= this.scaleUpAfterMs;
    };
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, this.spawnedCount]);
    const from = ref.value[0];
    const end = ref.value[1];
    if (anyFrom(from, end, i => this.workers[i].alive && !isBusy(i))) return;
    const all = this.schedule.slots.all();
    let count = 0;
    for (const part of all) {
      const partFrom = part.queue[0];
      const end = part.queue[1];
      for (let item = partFrom; item < end; item++) count++;
    }
    const slots = this.schedule.slots.all();
    let count2 = 0;
    for (const slot of slots) {
      if (phaseRunning(slot.phase) === null) continue;
      count2++;
    }
    const filesLeft = count + count2;
    const want = Math.min(this.workers.length, filesLeft);
    while (this.spawnedCount < want) {
      // On failure, leave the slot unconsumed so the next drive() tick
      // can retry; don't loop here or a hard spawn error would spin.
      if (!this.spawnWorker()) break;
    }
  }

  /** A worker that found only heavy files, and no room for one, waits. It asks again and again: a heavy file may have ended. */
  assignWorkToWaitingWorkers(this: Pinned<Coordinator>): void {
    "use inline";
    const end = this.spawnedCount;
    for (let slot = 0; slot < end; slot++) {
      const free = this.schedule.askAgain(slot);
      if (free !== null) this.assignWork(free);
    }
  }

  assignWork(this: Pinned<Coordinator>, free: Free): void {
    const w = this.workers[free];
    // Its reap respawns the slot.
    if (!w.canTakeWork()) return;
    if (this.stopReason !== null) {
      w.shutdown(this.frame);
      return;
    }
    const now = milliTimestamp();
    const assign = this.schedule.assign(free, now);
    switch (assign.kind) {
      case NextKind.Run: {
        const idx = assign.value;
        const isGrowthWritten = this.childrenOfWorkers !== null;
        const file = this.schedule.path(idx);
        w.dispatch(this.frame, idx, file, isGrowthWritten);
        return;
      }
      case NextKind.Wait:
        return;
      case NextKind.ShutDown:
        w.shutdown(this.frame);
        return;
    }
  }

  bailOutIfDue(this: Pinned<Coordinator>): void {
    const bail = this.reporter.jest.bail;
    if (bail === 0 || this.reporter.summary().fail < bail || this.stopReason !== null) return;
    this.stopReason = StopReason.Bail;
    this.breakDots();
    const p = bail === 1 ? "" : "s";
    printTintedTo(Destination.Stderr, c => `\nBailed out after ${bail} failure${p}${c.r}\n`);
    flush();
    const all = this.workers;
    for (let slot = 0; slot < all.length; slot++) {
      const w = all[slot];
      if (w.alive && phaseFile(this.schedule.phase(slot)) === null) w.shutdown(this.frame);
    }
  }

  /** In megabytes, since this was last asked. From now on the worker's children are looked at. */
  takeHighestOfChildren(this: Pinned<Coordinator>, slot: usize): u32 {
    const process2 = this.workers[slot].process;
    const pid = process2 !== null ? process2.value.value.pid : null;
    const children = this.childrenOfWorkers;
    if (children !== null && pid !== null) return children.takeHighest(i64(pid));
    return 0;
  }

  relPath(this: Pinned<Coordinator>, fileIdx: usize): Pinned<GenericPath<Pinned<HeapBackend>>> {
    return GenericPath.relative(FileSystem.instance().getTopLevelDir(), this.schedule.path(fileIdx));
  }

  ensureHeader(this: Pinned<Coordinator>, fileIdx: usize): void {
    if (this.lastHeaderIdx === fileIdx) return;
    this.endGroup();
    this.lastHeaderIdx = fileIdx;
    const filePrefix = isGithubAction() ? letters("::group::") : NOTHING;
    const header = pinned(new Buf(64));
    const self = this.relPath(fileIdx);
    header.push(10);
    addAsUtf8(header, filePrefix);
    addAsUtf8(header, self.asSlice());
    header.addShort(0xa3an, 2);
    let result: true | ThrownErrorError;
    try {
      errorWriter().writeAll(header.bytes());
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      result = e;
    }
  }

  endGroup(this: Pinned<Coordinator>): void {
    const old = this.lastHeaderIdx;
    this.lastHeaderIdx = null;
    if (old !== null && isGithubAction()) {
      let result: true | ThrownErrorError;
      try {
        errorWriter().writeAll(letters("\n::endgroup::\n"));
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        result = e;
      }
    }
  }

  breakDots(this: Pinned<Coordinator>): void {
    const old = this.reporter.lastPrintedDot;
    this.reporter.lastPrintedDot = false;
    if (old) {
      let result: true | ThrownErrorError;
      try {
        errorWriter().writeAll(letters("\n"));
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        result = e;
      }
    }
  }

  /** Under the header of `fileIdx`, if any. */
  flushCaptured(this: Pinned<Coordinator>, slot: usize, fileIdx: usize | null): void {
    if (this.workers[slot].captured.length === 0) return;
    this.breakDots();
    if (fileIdx !== null) this.ensureHeader(fileIdx);
    const w = this.workers[slot];
    let result: true | ThrownErrorError;
    try {
      errorWriter().writeAll(w.captured.bytes());
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      result = e;
    }
    if (!endsWithChar(w.captured.bytes(), 10)) {
      let result: true | ThrownErrorError;
      try {
        errorWriter().writeAll(letters("\n"));
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        result = e;
      }
    }
    w.captured.length = 0;
  }

  /** fd 3 is writable from test JS, so `Ready`, `TestDone` and `FileDone` count only in the phase that expects them. */
  onFrame(this: Pinned<Coordinator>, slot: usize, kind: Kind, rd: Pinned<Reader>): void {
    switch (kind) {
      case Kind.Ready: {
        logFirstTimeInTestRun("the first worker is ready");
        // A worker that has exited stays `Starting`, so the exit counts in `startupFailures`.
        if (!this.workers[slot].canTakeWork()) return;
        const free = this.schedule.ready(slot);
        if (free !== null) {
          this.workers[slot].startupFailures = 0;
          this.takeHighestOfChildren(slot);
          this.assignWork(free);
          return;
        }
        if (!this.hasWorkToHandOut()) {
          // The slot is reaped only when every holder of its channel has gone.
          this.workers[slot].shutdown(this.frame);
          return;
        }
        return;
      }
      case Kind.FileStart:
        logFirstTimeInTestRun("the first test file has begun");
        return;
      case Kind.TestDone: {
        logFirstTimeInTestRun("the first result is there");
        const idx = rd.u32();
        const formatted = rd.str();
        if (phaseFile(this.schedule.phase(slot)) !== idx) return;
        if (idx < this.testRecords.length) {
          const file = this.testRecords.room[idx];
          file.tests.push(kept(rd.p));
        }
        this.flushCaptured(slot, idx);
        if (formatted.length === 0) return;
        // dots-mode failures print a full line (writeTestStatusLine);
        // dots themselves are unterminated.
        const isDot = this.reporter.reporters.dots && !endsWithChar(formatted, 10);
        if (!isDot) {
          this.breakDots();
          this.ensureHeader(idx);
        }
        let result: true | ThrownErrorError;
        try {
          errorWriter().writeAll(formatted);
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          result = e;
        }
        this.reporter.lastPrintedDot = isDot;
        flush();
        // e.g. pass under --only-failures
        return;
      }
      case Kind.FileDone:
        this.onFileDone(slot, rd);
        return;
      case Kind.RepeatBufs: {
        const all: Lasting<Pinned<Buf>[]> = [
          this.reporter.failuresToRepeatBuf,
          this.reporter.skipsToRepeatBuf,
          this.reporter.todosToRepeatBuf,
        ];
        for (const toRepeat of all) {
          cellWithTaken3(toRepeat, buf => {
            buf.add(rd.str());
          });
        }
        return;
      }
      case Kind.CoverageFile: {
        // fd 3 is writable from test JS, so a frame that doesn't
        // decode is dropped rather than trusted.
        const report = decode(rd.str());
        if (report !== null) {
          const merged = handleOom<Pinned<GetOrPutResult<Bytes, Pinned<MergedReport>, Aim<Bytes>, Pinned<MergedReport>>>>(
            this.coverageFiles.getOrPut(cowDeref_U8s(report.sourceUrl), MergedReport.default2),
          );
          merged.valuePtr.add(report);
          handleOom2(true);
          return;
        }
        return;
      }
      case Kind.RefusedChange:
        addRefusedChange(Buf.of(rd.str()));
        return;
      default:
        return;
    }
  }

  onFileDone(this: Pinned<Coordinator>, slot: usize, rd: Pinned<Reader>): void {
    const idx = rd.u32();
    const finish = this.schedule.finish(slot, idx);
    if (finish === null) return;
    const [free, sinceMs] = finish;
    this.reporter.updateSummary(summary => {
      const all = counters(summary);
      for (let i = 0; i < 8; i++) {
        const counter = all[i];
        const more = rd.u32();
        aim<u32>(counter, (aimed<u32>(counter) + more) >>> 0);
      }
    });
    const n = this.reporter.jest.unhandledErrorsBetweenTests;
    this.reporter.jest.unhandledErrorsBetweenTests = (n + rd.u32()) >>> 0;
    const elapsedNs = rd.u64();
    const growthOfWorker = rd.u32();
    const largestChild = rd.u32();
    this.maxWorkerPeakRssMb = Math.max(this.maxWorkerPeakRssMb, rd.u32());
    const list = this.workers[slot].firstLoads;
    list.length = 0;
    list.add(rd.str());
    // Of the two views of the children, one sees the short-lived and one sees those that run at once.
    const growth = (growthOfWorker + Math.max(largestChild, this.takeHighestOfChildren(slot))) >>> 0;
    if (idx < this.testRecords.length) {
      const file = this.testRecords.room[idx];
      file.ranUntilNow(elapsedNs);
    }
    this.workers[slot].readOutputWrittenSoFar();
    this.flushCaptured(slot, idx);
    if (this.lastHeaderIdx === idx) this.endGroup();
    const timings = this.timings;
    if (timings !== null) {
      timings.recordSince(this.schedule.path(idx), sinceMs);
      if (growth > 0) timings.recordGrowth(this.schedule.path(idx), growth);
    }
    this.bailOutIfDue();
    this.assignWork(free);
  }

  /** Acts on what the event loop has left in the workers. */
  handleWorkerEvents(this: Pinned<Coordinator>): void {
    const end = this.spawnedCount;
    for (let slot = 0; slot < end; slot++) {
      const w = this.workers[slot];
      const incoming = w.ipc.takeIncoming();
      if (incoming !== null) {
        // Once is enough: frames that arrive together are all of one file.
        w.readOutputWrittenSoFar();
        for (let item = incoming.nextFrame(); item !== null; item = incoming.nextFrame()) {
          const [kind, rd] = item;
          this.onFrame(slot, kind, rd);
        }
        this.workers[slot].ipc.restoreIncoming(incoming);
      }
    }
    // Only now: what a reap does depends on what the other workers have reported.
    const end2 = this.spawnedCount;
    for (let slot = 0; slot < end2; slot++) {
      const w = this.workers[slot];
      const old = w.ipc.killPending;
      w.ipc.killPending = false;
      if (old) {
        const p = w.process;
        if (p !== null) {
          // So that the exit accounts for the in-flight file and the slot can respawn.
          failureOf(() => p.value.value.kill(9), ThrownSysErrorError);
        }
      }
      const exit = w.takeExit();
      if (exit !== null) {
        const [pid, status] = exit;
        this.reapWorker(slot, pid, status);
      }
    }
  }

  reapWorker(this: Pinned<Coordinator>, slot: usize, pid: i32, status: Status): void {
    const children = this.childrenOfWorkers;
    if (children !== null) children.forget(i64(pid));
    const phase = this.schedule.vacate(slot);
    this.workers[slot].readOutputWrittenSoFar();
    this.flushCaptured(slot, phaseFile(phase));
    const panicked = isPanicStatus(status);
    const isAfterPanic = this.stopReason === StopReason.WorkerPanicked;
    switch (phase.kind) {
      case PhaseKind.Running: {
        const { file, sinceMs } = phase;
        // Never retried: a second attempt that passes would hide the crash.
        // The worker did not get to end what its test has started.
        terminateProcessGroup(pid);
        this.breakDots();
        this.ensureHeader(file);
        if (isAfterPanic && !panicked) {
          this.abortFile(file, "aborted: sibling worker panicked");
        } else {
          const timings = this.timings;
          if (timings !== null) timings.keep(this.schedule.path(file));
          // The status of a worker that was killed for it says nothing the user can act on.
          if (this.workers[slot].ipc.corruptFrame && !panicked) {
            const cause = "corrupt IPC frame, something wrote to fd 3";
            this.printUnfinished(file, `worker killed: ${cause}`);
          } else {
            const status2 = describeStatus(status);
            this.printUnfinished(file, `worker crashed: ${formatted(f => status2(f))}`);
          }
          const ranMs = wrapI64(milliTimestamp() - sinceMs);
          const message = "worker process crashed before reporting results";
          this.countUnfinished(file, ["(worker crashed)", message], ranMs);
          this.bailOutIfDue();
        }
        flush();
        if (panicked) this.abortOnWorkerPanic(phase, status);
        break;
      }
      case PhaseKind.Starting:
        this.workers[slot].startupFailures = (this.workers[slot].startupFailures + 1) & 255;
        if (panicked) this.abortOnWorkerPanic(phase, status);
        break;
      case PhaseKind.WaitingForRoom:
      case PhaseKind.Idle:
        if (panicked && !isAfterPanic) this.abortOnWorkerPanic(phase, status);
        break;
    }
    const startupFailures = this.workers[slot].startupFailures;
    const canRespawn = startupFailures < MAX_STARTUP_FAILURES && this.hasWorkToHandOut();
    if (phase.kind === PhaseKind.Starting && this.stopReason === null) {
      // A false `canRespawn` is benign when no work remains; only the
      // cap warrants the red error.
      this.breakDots();
      const desc = describeStatus(status);
      if (canRespawn) {
        const p = slot + 1;
        printTintedTo(
          Destination.Stderr,
          c => `${c.r}${c.yellow}warn${c.r}: test worker ${p} exited during startup (${formatted(f => desc(f))}), retrying\n`,
        );
      } else if (startupFailures >= MAX_STARTUP_FAILURES) {
        const p = slot + 1;
        printTintedTo(
          Destination.Stderr,
          c => `${c.r}${c.red}error${c.r}: test worker ${p} exited during startup (${formatted(f => desc(f))}) ${startupFailures} times\n`,
        );
      } else {
        const p = slot + 1;
        printTintedTo(Destination.Stderr, c => `${c.r}${c.d}test worker ${p} exited during startup (${formatted(f => desc(f))})${c.r}\n`);
      }
      flush();
    }
    const w = this.workers[slot];
    w.resetPipes();
    if (canRespawn) {
      const result = failureOf(() => w.start(this.spawn), ThrownRuntimeErrorError);
      if (!(result instanceof ThrownRuntimeErrorError)) return;
      err(errorErrNameName(result.error), "failed to respawn test worker");
    }
    w.captured.become(new Buf());
    if (this.stopReason === null && !this.hasLiveWorkers()) this.abortQueuedFiles("no live workers");
  }

  printUnfinished(this: Pinned<Coordinator>, fileIdx: usize, why: string): void {
    const self = this.relPath(fileIdx);
    const p = self.asSlice();
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}\xe2\x9c\x97${c.r} ${c.b}${asUtf8(p)}${c.r} ${c.d}(${why})${c.r}\n`);
  }

  countUnfinished(this: Pinned<Coordinator>, fileIdx: usize, testCase: [string, string], ranMs: i64 | null): void {
    this.reporter.countFailedFile();
    if (fileIdx < this.testRecords.length) {
      const file = this.testRecords.room[fileIdx];
      file.unfinished = testCase;
      if (ranMs !== null) file.ranUntilNow(wrapU64((ranMs >= 0n ? wrapU64(ranMs) : 0n) * NS_PER_MS));
    }
  }

  abortFile(this: Pinned<Coordinator>, fileIdx: usize, reason: string): void {
    "use inline";
    this.printUnfinished(fileIdx, `${reason}`);
    this.countUnfinished(fileIdx, ["(aborted)", reason], null);
  }

  /** Ends the run at once, also after `--bail`, so that what the crash printed is the last output that matters. */
  abortOnWorkerPanic(this: Pinned<Coordinator>, phase: Phase, status: Status): void {
    this.breakDots();
    const p = describeStatus(status);
    printTintedTo(
      Destination.Stderr,
      c => `\n${c.red}error${c.r}: a test worker process crashed with ${c.b}${formatted(f => p(f))}${c.r} `,
    );
    let sweepReason: string;
    switch (phase.kind) {
      case PhaseKind.Running: {
        const path = this.relPath(phase.file);
        const path2 = path.asSlice();
        printTintedTo(Destination.Stderr, c => `while running ${c.b}${asUtf8(path2)}${c.r}`);
        sweepReason = "aborted: worker panicked";
        break;
      }
      case PhaseKind.Starting:
        printTo(Destination.Stderr, "during startup");
        sweepReason = "aborted: worker panicked during startup";
        break;
      case PhaseKind.WaitingForRoom:
      case PhaseKind.Idle: {
        printTo(Destination.Stderr, "while it was not running a test file");
        // Every file may have passed already, so the crash is an error of its own.
        const old = this.reporter.jest.unhandledErrorsBetweenTests;
        this.reporter.jest.unhandledErrorsBetweenTests = (old + 1) >>> 0;
        sweepReason = "aborted: worker panicked between files";
        break;
      }
    }
    printTo(Destination.Stderr, ".\nThis indicates a bug in Bun or in a native addon, not in the test itself. Aborting.\n");
    flush();
    // `Shutdown` is read between files only.
    for (const worker of this.workers) {
      if (!worker.alive) continue;
      terminate(worker);
    }
    // The queued files are swept only where this is what stopped the run.
    const earlierStop = this.stopReason;
    this.stopReason = StopReason.WorkerPanicked;
    if (earlierStop === null) this.abortQueuedFiles(sweepReason);
  }

  abortQueuedFiles(this: Pinned<Coordinator>, reason: string): void {
    for (let idx: usize | null = this.schedule.giveUpQueued(); idx !== null; idx = this.schedule.giveUpQueued()) {
      this.abortFile(idx, reason);
    }
    flush();
  }
}

/**
 * What the processes that test files start hold. A worker leads a process group, and what it starts stays in the group. Five times a
 * second the coordinator adds up the memory of their own that the members of each group hold beside the worker, and keeps the highest
 * sum. What a process says when it has ended is no help where a test starts nine at once: that is its own highest size, and not even
 * that where it stayed smaller than the worker.
 */
export class ChildrenOfWorkers implements Value {
  constructor(
    readonly groups: Inline<Pinned<Vec<Pinned<GroupOfWorker>>>>,
    public lookedAtMs: i64,
  ) {}

  static default(): Pinned<ChildrenOfWorkers> {
    return new ChildrenOfWorkers(new Vec<Pinned<GroupOfWorker>>(), 0n);
  }

  look(this: Pinned<ChildrenOfWorkers>): void {
    const now = milliTimestamp();
    if (wrapI64(now - this.lookedAtMs) < CHILDREN_OF_WORKERS_MS_BETWEEN_LOOKS) return;
    this.lookedAtMs = now;
    const result = caught(() => Dir.open(letters("/proc")), ThrownSysErrorError);
    if (!!(result instanceof ThrownSysErrorError)) return;
    using processes = result;
    const sums = pinned(vecOf(filled(this.groups.length, 0n)));
    const number = (field: Bytes | null): i64 | null => {
      const x: i64 | null =
        field !== null ? orNull(() => parseInt<i64>(field, 10, i64TryFromTryFrom, i64TryFromWide), ThrownParseIntError) : null;
      return x;
    };
    const read = (pid: Bytes, file: Bytes): Pinned<Buf> | null => {
      const path = pinned(GenericPath.fromParts([letters("/proc"), pid, file]));
      return orNull(() => File.readFromFd(fdCwd(), path.asSlice()), ThrownSysErrorError);
    };
    const iterator = iterate(processes.fd);
    for (;;) {
      const entry = caught(() => iterator.next(), ThrownSysErrorError);
      if (!(!(entry instanceof ThrownSysErrorError) && entry !== null)) break;
      const name = entry.name;
      const pid = number(name);
      const stat = read(name, letters("stat"));
      if (!(pid !== null && stat !== null)) continue;
      // "pid (name) state parent group ..": the name may hold anything.
      const afterName = immutableLastIndexOfChar(stat.bytes(), ch(")"));
      if (afterName === null) continue;
      const left = split(stat.room.subarray(afterName + 1, stat.length), letters(" "));
      let found: Bytes | null = null;
      let count = 0;
      for (let next = left.iteratorNext(); next !== null; next = left.iteratorNext()) {
        if (next.length === 0) continue;
        if (!(count++ >= 2)) continue;
        found = next;
        break;
      }
      const group = number(found);
      const isItsGroup = (of: Pinned<GroupOfWorker>): boolean => group === of.leader && of.leader !== pid;
      const all = this.groups.all();
      const at = positionFrom(0, all.length, i => isItsGroup(all[i]));
      if (at === null) continue;
      // "session terminal foreground-group flags". Until a child starts its program, what it has is its parent's memory.
      let bytes: Bytes | null = null;
      let count2 = 0;
      for (let next = left.iteratorNext(); next !== null; next = left.iteratorNext()) {
        if (next.length === 0) continue;
        if (!(count2++ >= 3)) continue;
        bytes = next;
        break;
      }
      const bytesNumber = number(bytes);
      if (bytesNumber === null || (bytesNumber & FORKED_AND_NOT_YET_STARTED) !== 0n) continue;
      const statm = read(name, letters("statm"));
      if (statm === null) continue;
      const more = ownKilobytesIn(statm.bytes(), bytesInPage()) ?? 0n;
      sums.room[at] = wrapU64(sums.room[at] + more);
    }
    const all = this.groups.all();
    const sumsAll = sums.all();
    const count = Math.min(all.length, sumsAll.length);
    for (let i = 0; i < count; i++) {
      const group = all[i];
      const sum = sumsAll[i];
      group.highest = maxU64(group.highest, sum);
    }
  }

  /** In megabytes, since this was last asked for `leader`, whose group is looked at from now on. */
  takeHighest(this: Pinned<ChildrenOfWorkers>, leader: i64): u32 {
    const group = this.groups.all().find(item => item.leader === leader) ?? null;
    let kilobytes: u64;
    if (group !== null) {
      const old = group.highest;
      group.highest = 0n;
      kilobytes = old;
    } else {
      this.groups.push(new GroupOfWorker(leader, 0n));
      kilobytes = 0n;
    }
    const x = kilobytes / 0x400n;
    return x <= 0xffffffffn ? int(x) : 0xffffffff;
  }

  forget(this: Pinned<ChildrenOfWorkers>, leader: i64): void {
    "use inline";
    this.groups.retain(group => group.leader !== leader);
  }
}

class GroupOfWorker implements Value {
  constructor(
    /** The worker's process, which leads the group. */
    public leader: i64,
    /** The highest sum so far, in kilobytes. */
    public highest: u64,
  ) {}
}

/**
 * What a process holds and shares with nobody, out of its /proc/<pid>/statm: "size resident shared ..", counted in pages, which are 4, 16 or
 * 64 KB by the kernel.
 */
function ownKilobytesIn(statm: Bytes, pageSize: usize): u64 | null {
  const left = split(statm, letters(" "));
  let resident: u64 | null | undefined = undefined;
  let count = 0;
  for (;;) {
    const next = left.iteratorNext();
    if (next === null) break;
    const result: u64 | null = orNull(() => parseInt<u64>(next, 10, u64TryFromTryFrom, u64TryFromWide), ThrownParseIntError);
    if (!(count++ >= 1)) continue;
    resident = result;
    break;
  }
  if (resident === undefined) return null;
  if (resident === null) return null;
  let shared: u64 | null | undefined = undefined;
  for (;;) {
    const next = left.iteratorNext();
    if (next === null) break;
    shared = orNull(() => parseInt<u64>(next, 10, u64TryFromTryFrom, u64TryFromWide), ThrownParseIntError);
    break;
  }
  if (shared === undefined) return null;
  if (shared === null) return null;
  return wrapU64(saturatingSubU64(resident, shared) * (u64(pageSize) / 0x400n));
}

const CHILDREN_OF_WORKERS_MS_BETWEEN_LOOKS: i64 = 200n;

const FORKED_AND_NOT_YET_STARTED: i64 = 64n;

export class FileTestRecords implements Value {
  constructor(
    /** `TestDone` payloads past the formatted line; see `runner::decodeTestCase`. */
    readonly tests: Inline<Pinned<Vec<Bytes>>>,
    public elapsedNs: u64,
    public startedUnixMs: i64 | null,
    /** The name and message of the failing test case that stands for what the file didn't get to run. */
    public unfinished: [string, string] | null,
  ) {}

  static default(): Pinned<FileTestRecords> {
    return new FileTestRecords(/* tests */ new Vec<Bytes>(), /* elapsedNs */ 0n, /* startedUnixMs */ null, /* unfinished */ null);
  }

  ranUntilNow(this: Pinned<FileTestRecords>, elapsedNs: u64): void {
    "use inline";
    const elapsedMs = wrapI64(elapsedNs / NS_PER_MS);
    this.elapsedNs = elapsedNs;
    this.startedUnixMs = wrapI64(milliTimestamp() - elapsedMs);
  }
}

/**
 * Consecutive pre-`.ready` exits a worker slot tolerates before the slot
 * stops respawning.
 */
const MAX_STARTUP_FAILURES: u8 = 2;

/**
 * Why the run stopped dispatching files. A worker panic overrides `Bail`
 * (see `abortOnWorkerPanic`); nothing clears it.
 */
const enum StopReason {
  /** `--bail=N` reached: idle workers are shut down, inflight files finish. */
  Bail,
  /**
   * A worker died of a crash signal and every other worker was terminated,
   * so the siblings' inflight files are collateral, not crashes of their own.
   */
  WorkerPanicked,
}

const MS_PER_S: i64 = 1000n; // TIME_MS_PER_S

function terminate(worker: Worker): void {
  // TerminateProcess. Most other signals are ENOSYS.
  const process = worker.process;
  if (process !== null) terminateProcessGroup(process.value.value.pid);
}

/**
 * SIGTERM to the process group a worker leads: the worker and everything it
 * spawned. Safe after the worker exited: the pid stays reserved while any
 * member of the group lives, and an empty group gives ESRCH.
 */
function terminateProcessGroup(pid: i32): void {
  "use inline";
  kill(0 - pid, 15);
}

/**
 * Fatal signals that indicate Bun itself (or a native addon) crashed,
 * as opposed to the test calling process.exit() or being SIGKILL'd by
 * the OOM killer. Bun's panic handler re-raises the original fault
 * (SIGSEGV/SIGBUS/SIGFPE/SIGILL) or SIGABRT for panics; JSC/WTF
 * assertion failures abort() → SIGABRT.
 *
 * Windows delivers no signals: an unhandled exception or `__fastfail`
 * exits with the NTSTATUS as the exit code, so recognized fatal values of
 * `Exited.raw` (the untruncated code; `Exited.code` is `u8`) classify as
 * panics too. A fault Bun's crash handler catches still exits with code
 * 3, indistinguishable from process.exit(3), and stays a per-file
 * failure, recognizable only by its banner in stderr.
 */
function isPanicStatus(status: Status): boolean {
  const sig = statusSignalCode(status);
  if (sig !== null) {
    switch (sig) {
      case SignalCode.SIGILL:
      case SignalCode.SIGTRAP:
      case SignalCode.SIGABRT:
      case SignalCode.SIGBUS:
      case SignalCode.SIGFPE:
      case SignalCode.SIGSEGV:
      case SignalCode.SIGSYS:
        return true;
      default:
        return false;
    }
  }
  return false;
}

function describeStatus(status: Status): (a: Formatter) => true | null {
  return (f: Formatter): true | null => {
    switch (status.kind) {
      case StatusKind.Exited: {
        // Windows: report the untruncated code; NTSTATUS values print in
        // hex ("exit code 0xC0000409"), the form Windows tooling uses.
        const code = status.value.code;
        if (code >= 0x80000000) {
          const how = Formatter.with(1761607712, 8, null);
          f.add(`exit code 0x${how.number(code.toString(16).toUpperCase(), "0x")}`);
          return true;
        }
        f.add(`exit code ${code}`);
        return true;
      }
      case StatusKind.Signaled: {
        const sig = status.value;
        const name = signalCodeName(sig);
        if (name !== null) {
          f.add(name);
          return true;
        }
        f.add(`signal ${sig}`);
        return true;
      }
      case StatusKind.Err:
        f.add(asUtf8(status.value.getName()));
        return true;
      case StatusKind.Running:
        f.add("running");
        return true;
    }
    unreachable();
  };
}

/** The signal that asked for the abort, or 0. Windows console events count as SIGINT. */
export const ABORT_SIGNAL: Lasting<i32[]> = only<i32>(0);
