"use on demand";
import { Buf, zeros } from "../../../../../rust/buf.ts";
import type { Bytes } from "../../../../../rust/bytes.ts";
import { Ref, caught, failureOf, unreachable } from "../../../../../rust/core.ts";
import { u32OfFloat } from "../../../../../rust/formatting.ts";
import { Vec, pinned } from "../../../../../rust/vec.ts";
import { bitOf, i64 } from "dough";
import type { CStringList } from "../../../../bun-core/c-str-list.ts";
import { errSys } from "../../../../bun-core/output.ts";
import { type Fd, fdIsValid } from "../../../../bun-core/util.ts";
import { dropPosixBufferedReader, dropProcessHandle, dropSpawnResult } from "../../../../common/members.ts";
import { Kind as IoMaxBufKind } from "../../../../io/max-buf.ts";
import { type IoEvent, Owner, PollTag } from "../../../../io/owner.ts";
import { PosixBufferedReader, type ReadResult } from "../../../../io/pipe-reader.ts";
import { ChunkKind } from "../../../../io/pipes.ts";
import type { VirtualMachine } from "../../../../jsc/virtual-machine.ts";
import type { EventLoopHandle } from "../../../../model/event-loop/any-event-loop.ts";
import { Pollfd, type Rusage } from "../../../../model/libc/unix.ts";
import { ScopeGuard, guard } from "../../../../model/scopeguard.ts";
import { Channel } from "./channel.ts";
import { type Frame, Kind as TestParallelFrameKind } from "./frame.ts";
import { ErrorKind, ThrownRuntimeErrorError, viaSpawnError } from "../../../error.ts";
import {
  SpawnOptions,
  SpawnProcessStdioKind,
  type SpawnResult,
  type Stdio,
  extraPipeIntoOwned,
  rusageMaxrss,
} from "../../../../spawn-sys/spawn-process.ts";
import { ProcessExit, ProcessExitKind } from "../../../../spawn/index.ts";
import {
  Process,
  type ProcessHandle,
  type Status,
  cloneStatus,
  spawnProcess,
  spawnResultToProcessHandle,
} from "../../../../spawn/process.ts";
import { ThrownSysErrorError } from "../../../../sys/error.ts";
import type { File } from "../../../../sys/file.ts";
import { POLL_IN, poll, read } from "../../../../sys/index.ts";

export class Worker {
  constructor(
    readonly eventLoop: EventLoopHandle,
    readonly idx: u32,
    public process: Pinned<ProcessHandle> | null,
    /**
     * Bidirectional IPC over fd 3. POSIX: usockets adopted from a socketpair.
     * Windows: the parent end of a duplex pipe.
     * Commands and results both flow through this channel; backpressure is
     * handled by the loop, so a busy worker writing thousands of `test_done`
     * frames never truncates and the coordinator never blocks.
     */
    public ipc: Channel,
    readonly out: Inline<Pinned<PosixBufferedReader>>,
    readonly err: Inline<Pinned<PosixBufferedReader>>,
    /**
     * Worker stdout+stderr since the last `test_done`. Flushed atomically
     * under the right file header so concurrent files don't interleave.
     */
    readonly captured: Inline<Pinned<Buf>>,
    public alive: boolean,
    /** Highest peak RSS among this slot's exited processes. */
    public peakRssMb: u32,
    /**
     * Consecutive (re)spawns of this slot that exited before `.ready`;
     * reset on `.ready`. Bounds the respawn loop in `reapWorker`.
     */
    public startupFailures: u8,
    /** `runner::firstLoads` as of the last file that ran in this slot. The next process of the slot starts from there, as one process that ran all of them would. */
    readonly firstLoads: Inline<Pinned<Buf>>,
  ) {}

  static get KIND(): ProcessExitKind {
    return WORKER_KIND;
  }

  /**
   * Takes in what the worker has written to its output so far, without waiting for the event loop to find it. What a worker
   * reports and what it prints come by different pipes, so a report can be read before the text that was written ahead of it,
   * and the text would then be printed under no file, or under the next one.
   */
  readOutputWrittenSoFar(): void {
    const all: Lasting<i32[]> = [this.out.getFd(), this.err.getFd()];
    for (const descriptor of all) {
      if (!fdIsValid(descriptor)) continue;
      const chunk = zeros(16384);
      for (;;) {
        const asked: Lasting<Pollfd[]> = [new Pollfd(descriptor, POLL_IN, 0)];
        const result = caught(() => poll(asked, 0), ThrownSysErrorError);
        const isReadable = !(result instanceof ThrownSysErrorError) && result > 0 && (asked[0].revents & POLL_IN) !== 0;
        if (!isReadable) break;
        const result2 = caught(() => read(descriptor, chunk), ThrownSysErrorError);
        if (!(result2 instanceof ThrownSysErrorError)) {
          const count = result2 as usize;
          if (count > 0) {
            this.captured.add(chunk.subarray(0, count));
            continue;
          }
        }
        break;
      }
    }
  }

  resetPipes(): void {
    const next = Channel.default();
    this.ipc.drop();
    this.ipc.become(next);
    const nextInit = PosixBufferedReader.init();
    dropPosixBufferedReader(this.out);
    this.out.become(nextInit);
    const next2 = PosixBufferedReader.init();
    dropPosixBufferedReader(this.err);
    this.err.become(next2);
  }

  /** On `Err` it has neither a process nor pipes. */
  start(coord: Pinned<SpawnContext>): void {
    const all: Lasting<[IoMaxBufKind, Pinned<PosixBufferedReader>][]> = [
      [IoMaxBufKind.Stdout, this.out],
      [IoMaxBufKind.Stderr, this.err],
    ];
    for (const [kind, reader] of all) {
      const owner = Owner.withKind(PollTag.TestParallelWorker, kind, this);
      reader.setOwner(owner);
    }
    // All resource cleanup on any error return — including watchOrReap
    // failure below. Each guard checks for null/unstarted so the order in
    // which fields are populated doesn't matter.
    const this_ = pinned(
      guard<Worker>(this, this_2 => {
        const p = this_2.process;
        this_2.process = null;
        if (p !== null) {
          using p2: Pinned<ProcessHandle> = p;
          if (!p.value.value.hasExited()) failureOf(() => p.value.value.kill(9), ThrownSysErrorError);
        }
        this_2.resetPipes();
      }),
    );
    let thisLives = true;
    try {
      const compiledProgram = coord.compiledProgram;
      const compiledProgram2: Stdio | null = compiledProgram !== null ? { kind: SpawnProcessStdioKind.Pipe, value: compiledProgram } : null;
      // Own pgrp so abortAll can kill(-pid, SIGTERM) the worker and
      // anything it spawned. PDEATHSIG is the SIGKILL safety net on
      // Linux for the worker itself.
      const stdin: Stdio = { kind: SpawnProcessStdioKind.Ignore };
      const stdout: Stdio = { kind: SpawnProcessStdioKind.Buffer };
      const stderr: Stdio = { kind: SpawnProcessStdioKind.Buffer };
      const stdios: Lasting<Stdio[]> = [{ kind: SpawnProcessStdioKind.Buffer }];
      const stdios2: Lasting<Stdio[]> = compiledProgram2 !== null ? [compiledProgram2] : [];
      const vec = pinned(new Vec<Stdio>());
      vec.add(stdios);
      vec.add(stdios2);
      const extraFds = vec.all();
      const buffer = pinned(Buf.of(coord.cwd));
      const options = pinned(
        new SpawnOptions(
          stdin,
          stdout,
          stderr,
          /* ipc */ null,
          extraFds,
          /* cwd */ buffer.bytes(),
          /* detached */ false,
          /* uid */ null,
          /* gid */ null,
          /* argv0 */ null,
          /* stream */ true,
          /* sync */ false,
          /* canBlockEntireThreadToReduceCpuUsageInFastPath */ false,
          /* noSigpipe */ true,
          /* newProcessGroup */ true,
          /* ptySlaveFd */ -1,
          /* linuxPdeathsig */ 9 & 255,
          /* cgroupFd */ null,
        ),
      );
      const envp = coord.envps[this_.value!.idx].asList();
      let spawned: Pinned<SpawnResult>;
      try {
        const via$runtimeErrorErrorFromSpawnErrorError$ThrownSpawnErrorError2: Pinned<SpawnResult> | ThrownSysErrorError = viaSpawnError(
          () => spawnProcess(options, coord.argv, envp),
        );
        if (via$runtimeErrorErrorFromSpawnErrorError$ThrownSpawnErrorError2 instanceof ThrownSysErrorError)
          throw via$runtimeErrorErrorFromSpawnErrorError$ThrownSpawnErrorError2;
        spawned = via$runtimeErrorErrorFromSpawnErrorError$ThrownSpawnErrorError2;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        errSys(e.error, "spawnProcess failed for test worker");
        throw new ThrownRuntimeErrorError({ kind: ErrorKind.SpawnFailed });
      }
      let result2Lives = true;
      try {
        const stdout = spawned.stdout;
        spawned.stdout = null;
        let oldLives = true;
        try {
          const stderr = spawned.stderr;
          spawned.stderr = null;
          let old2Lives = true;
          try {
            const ipcPipe = extraPipeIntoOwned(spawned.extraPipes.swapRemove(0));
            let ipcPipeLives = true;
            try {
              result2Lives = false;
              const next = spawnResultToProcessHandle(spawned, this_.value!.eventLoop);
              const worker2 = this_.value;
              if (worker2 === null) unreachable();
              const old = worker2.process;
              if (old !== null) dropProcessHandle(old);
              worker2.process = next;
              oldLives = false;
              old2Lives = false;
              const posixBufferedReaders: Lasting<[Pinned<PosixBufferedReader>, Pinned<File> | null][]> = [
                [this_.value!.out, stdout],
                [this_.value!.err, stderr],
              ];
              for (const [reader, pipe] of posixBufferedReaders) {
                let pipeLives = true;
                try {
                  if (pipe !== null) {
                    pipeLives = false;
                    let pipeLives2 = true;
                    try {
                      let readResult: ReadResult;
                      try {
                        pipeLives2 = false;
                        readResult = reader.startExclusivePipe(pipe);
                      } catch (e) {
                        if (!(e instanceof ThrownSysErrorError)) throw e;
                        throw new ThrownRuntimeErrorError({ kind: ErrorKind.PipeStartFailed });
                      }
                    } finally {
                      if (pipeLives2) pipe.drop();
                    }
                  }
                } finally {
                  if (pipeLives) {
                    if (pipe !== null) pipe.drop();
                  }
                }
              }
              const channel = this_.value!.ipc;
              ipcPipeLives = false;
              let holds: boolean;
              if (ipcPipe !== null) {
                const f = (end: Pinned<File>): boolean => {
                  return Channel.adoptExclusive(channel, coord.vm, end);
                };
                holds = f(ipcPipe);
              } else {
                holds = false;
              }
              if (!holds) throw new ThrownRuntimeErrorError({ kind: ErrorKind.ChannelAdoptFailed });
              const worker3 = this_.value;
              if (worker3 === null) unreachable();
              worker3.alive = true;
              const worker4 = this_.value;
              if (worker4 === null) unreachable();
              const worker: Worker | null = worker4;
              const process = this_.value!.process!;
              process.value.value.setExitHandler(ProcessExit.of<Worker, typeof Worker>(worker, Worker));
              const rusage: Gc<Ref<i64>> = new Ref<i64>(0n);
              const exit = caught(() => Process.watchOrReap(process.value, rusage), ThrownSysErrorError);
              if (!(!(exit instanceof ThrownSysErrorError) && exit === null)) {
                if (!(exit instanceof ThrownSysErrorError) && exit !== null) {
                  exit.dispatch(rusage.value);
                } else {
                  if (!(exit instanceof ThrownSysErrorError)) unreachable();
                  const e = exit.error;
                  // Resource cleanup is handled by the function-scope errdefer.
                  const worker = this_.value;
                  if (worker === null) unreachable();
                  worker.alive = false;
                  errSys(e, "watchOrReap failed for test worker");
                  throw new ThrownRuntimeErrorError({ kind: ErrorKind.ProcessWatchFailed });
                }
              }
              // Disarm the errdefer cleanup on success.
              thisLives = false;
              ScopeGuard.intoInner(this_);
              return;
            } finally {
              if (ipcPipeLives) {
                if (ipcPipe !== null) ipcPipe.drop();
              }
            }
          } finally {
            if (old2Lives) {
              if (stderr !== null) stderr.drop();
            }
          }
        } finally {
          if (oldLives) {
            if (stdout !== null) stdout.drop();
          }
        }
        unreachable();
      } finally {
        if (result2Lives) dropSpawnResult(spawned);
      }
      unreachable();
    } finally {
      if (thisLives) this_.drop_2();
    }
    unreachable();
  }

  onIo(kind: IoMaxBufKind, event: IoEvent): void {
    const reader = kind === IoMaxBufKind.Stdout ? this.out : this.err;
    // Ignored: `onProcessExit` ends the worker.
    reader.readChunks(event, (chunk, given) => {
      let bytes: Bytes;
      switch (chunk.kind) {
        case ChunkKind.Scratch:
          bytes = chunk.value;
          break;
        case ChunkKind.Buffer:
          bytes = chunk.value.bytes();
          break;
        case ChunkKind.Owned:
          bytes = chunk.value.bytes();
          break;
      }
      this.captured.add(bytes);
      return true;
    });
  }

  onProcessExit(rusage: Rusage): void {
    "use inline";
    this.alive = false;
    this.peakRssMb = Math.max(this.peakRssMb, u32OfFloat(rusageMaxrss(rusage) / (1024 * 1024)));
  }

  /** The end of the channel can arrive ahead of the exit. */
  canTakeWork(): boolean {
    return this.alive && !this.ipc.done;
  }

  /** Lets go of the process once it has exited and all that it sent has been read. */
  takeExit(): [i32, Status] | null {
    const process2 = this.process;
    if (process2 === null) return null;
    const status = process2.value.value.getStatus();
    if (!(status !== null && this.ipc.done)) return null;
    const exit = process2.value.value.pid;
    const exit2 = cloneStatus(status);
    const old = this.process;
    if (old !== null) dropProcessHandle(old);
    this.process = null;
    return [exit, exit2];
  }

  dispatch(f: Pinned<Frame>, fileIdx: usize, file: Bytes, isGrowthWritten: boolean): void {
    f.begin(TestParallelFrameKind.Run);
    f.u32(fileIdx >>> 0);
    f.str(file);
    f.str(this.firstLoads.bytes());
    f.u32(bitOf(isGrowthWritten));
    this.ipc.send(f.finish());
  }

  shutdown(f: Pinned<Frame>): void {
    f.begin(TestParallelFrameKind.Shutdown);
    // Leave the channel open so the reader drains trailing
    // repeat_bufs / coverage_file frames; the worker exits on
    // `.shutdown` and its exit closes the peer end.
    this.ipc.send(f.finish());
  }
}

/** What every `Worker.start` of a run needs. */
export class SpawnContext implements Value {
  constructor(
    readonly vm: VirtualMachine,
    public cwd: Bytes,
    readonly argv: Lasting<(Bytes | null)[]>,
    readonly envps: Lasting<CStringList[]>,
    /** Windows hands it over as an inherited handle, which the worker's arguments name. */
    readonly compiledProgram: Fd | null,
  ) {}

  moved(): SpawnContext {
    return new SpawnContext(this.vm, this.cwd, this.argv, this.envps, this.compiledProgram);
  }
}

const WORKER_KIND: ProcessExitKind = ProcessExitKind.TestParallelWorker;

export function bunDispatchProcessExitTestParallelWorkerOnProcessExit(this_: Worker | null, status: Status, rusage: Rusage): void {
  this_!.onProcessExit(rusage);
}
