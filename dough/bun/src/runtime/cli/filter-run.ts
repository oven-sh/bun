"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, kept } from "../../../rust/bytes.ts";
import { Ref, failureOf, unreachable } from "../../../rust/core.ts";
import { Formatter, formatted, shownFloat64 } from "../../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../../rust/highway.ts";
import { saturatingSubU64 } from "../../../rust/integers.ts";
import { nanoseconds } from "../../../rust/system.ts";
import { Vec, only, pinned, roomy } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { Ordered, ch, i64, letters, storeLatin1 } from "dough";
import { escapeControlCharsFmt_BStr } from "../../bun-core/fmt.ts";
import {
  Destination,
  SYNCHRONIZED_END,
  SYNCHRONIZED_START,
  enableAnsiColorsStdout,
  errGeneric,
  fileFrom,
  printTintedTo,
} from "../../bun-core/output.ts";
import { fileWinsize } from "../../bun-core/progress.ts";
import { immutableIndexOfChar, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { FD_INVALID, fdStdout, zStrFromSliceWithNul } from "../../bun-core/util.ts";
import type { Transpiler } from "../../bundler/transpiler.ts";
import { StringHashMap } from "../../collections/array-hash-map.ts";
import { vecUsizeDefault } from "../../common/answers.ts";
import { OfBytes3 } from "../../common/manuals.ts";
import { dropPosixBufferedReader, dropProcessHandle, dropSpawnResult } from "../../common/members.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import type { Loader } from "../../dotenv/env-loader.ts";
import { initGlobal } from "../../event-loop/event-loop-timer.ts";
import { ThrownInstallErrorError } from "../../install/error.ts";
import { newScriptArgv, scriptArgvAsList } from "../../install/lifecycle-script-runner.ts";
import { quotePatterns } from "../../install/package-manager/workspace-selection.ts";
import { Kind } from "../../io/max-buf.ts";
import { type IoEvent, Owner, PollTag } from "../../io/owner.ts";
import { PosixBufferedReader, type ReadResult } from "../../io/pipe-reader.ts";
import { ChunkKind } from "../../io/pipes.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { exit } from "../../model/core.ts";
import type { MiniEventLoop } from "../../model/event-loop.ts";
import { eventLoopHandleInitMini } from "../../model/event-loop/any-event-loop.ts";
import type { Rusage } from "../../model/libc/unix.ts";
import { install } from "../../model/runtime/cli/filter-run.ts";
import { guard } from "../../model/scopeguard.ts";
import type { Instant } from "../../model/std/time.ts";
import { borrow } from "../../model/sys/file.ts";
import type { ContextData } from "../../options-types/context.ts";
import { dirnameOrRoot, withoutTrailingSep } from "../../paths/index.ts";
import type { BackRef } from "../../ptr/index.ts";
import type { DirInfo } from "../../resolver/dir-info.ts";
import { FileSystem } from "../../resolver/index.ts";
import { selectPackages } from "./filter-arg.ts";
import { cliDupe } from "./index.ts";
import {
  ConfigureEnvOptions,
  runCommandConfigureEnvForRun,
  runCommandFindShell,
  runCommandPathForRun,
  runCommandReplacePackageManagerRun,
} from "./run-command.ts";
import { withPackageScript } from "./script-or-command.ts";
import {
  ErrorKind,
  ThrownRuntimeErrorError,
  errorFromInstallErrorError,
  errorFromSysErrorError,
  errorName,
  viaResolverError,
  viaSpawnError,
} from "../error.ts";
import { stringSlice } from "../../semver/index.ts";
import { escape8bit, needsEscapeUtf8AsciiLatin1 } from "../../shell-parser/parse.ts";
import { SpawnOptions, SpawnProcessStdioKind, type SpawnResult, type Stdio } from "../../spawn-sys/spawn-process.ts";
import { ProcessExit, ProcessExitKind } from "../../spawn/index.ts";
import {
  Process,
  type ProcessHandle as ProcessProcessHandle,
  type Status,
  StatusKind,
  spawnProcess,
  spawnResultToProcessHandle,
} from "../../spawn/process.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import type { File } from "../../sys/file.ts";
import { setNonblocking } from "../../sys/index.ts";
import { SIGNAL_CODE_SIGINT, signalCodeName, signalCodeToExitCode } from "../../sys/signal-code.ts";

class ScriptConfig implements Value {
  constructor(
    readonly packageJsonPath: Bytes,
    readonly packageName: Bytes,
    readonly scriptName: Bytes,
    readonly scriptContent: Bytes,
    readonly combined: Bytes,
    readonly deps: Inline<Pinned<Vec<Bytes>>>,
    readonly PATH: Bytes,
    readonly elideCount: usize | null,
  ) {}
}

class ProcessInfo implements Value {
  constructor(
    readonly process: Inline<Pinned<ProcessProcessHandle>>,
    public status: Status,
    readonly startTime: Instant,
    /** Set together with `status` when the exit arrives. */
    public endTime: Instant | null,
  ) {}

  dropSelf(this: Pinned<ProcessInfo>): void {
    dropProcessHandle(this.process);
  }
}

/** What the callbacks of every script need. */
class FilterRunShared implements Value {
  constructor(
    readonly eventLoop: Pinned<MiniEventLoop>,
    readonly prettyOutput: boolean,
    /** Buffer for batched output, unless `prettyOutput`. */
    readonly printBuf: Inline<Pinned<Buf>>,
    /** There is output that `State.redraw` has not drawn. */
    public needsRedraw: boolean,
    /** A process has exited since `State.finishExited` last looked. */
    public hasExits: boolean,
  ) {}

  /** `buf` was taken out of `printBuf`. */
  print(this: Pinned<FilterRunShared>, buf: Pinned<Buf>): void {
    "use inline";
    writeToStdout(buf.bytes());
    buf.length = 0;
    this.printBuf.become(buf);
  }
}

export function bunDispatchProcessExitFilterRunHandleOnProcessExit(this_: ProcessHandle | null, status: Status, rusage: Rusage): void {
  "use inline";
  const info = this_!.process!;
  info.status = status;
  info.endTime = nanoseconds(true);
  this_!.output.shared.hasExits = true;
}

function writeToStdout(bytes: Bytes): void {
  let result: true | ThrownSysErrorError;
  try {
    borrow(fdStdout()).writeAll(bytes);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    result = e;
  }
}

/** Where both readers of a script deliver. */
class ScriptOutput implements Value {
  constructor(
    readonly shared: Pinned<FilterRunShared>,
    readonly config: Pinned<ScriptConfig>,
    readonly buffer: Inline<Pinned<Buf>>,
  ) {}

  moved(): ScriptOutput {
    return new ScriptOutput(this.shared, this.config, this.buffer.moved());
  }

  readChunk(this: Pinned<ScriptOutput>, chunk: Bytes): void {
    if (this.shared.prettyOutput) {
      this.buffer.add(chunk);
      this.shared.needsRedraw = true;
      return;
    }
    const buf = pinned(this.shared.printBuf.taken());
    let content = chunk;
    for (;;) {
      const i = indexOfCharUsize(content, 10);
      if (i === null) break;
      const at = i + 1;
      const lhs = content.subarray(0, at);
      const contentLhs = content.subarray(at);
      let line = lhs;
      content = contentLhs;
      if (this.buffer.length !== 0) {
        this.buffer.add(line);
        line = this.buffer.bytes();
      }
      const formatter = new Formatter();
      escapeControlCharsFmt_BStr(this.config.packageName, formatter);
      const formatter2 = new Formatter();
      escapeControlCharsFmt_BStr(this.config.scriptName, formatter2);
      buf.addText(formatter.text);
      buf.push(32);
      buf.addText(formatter2.text);
      buf.addShort(0x203an, 2);
      addAsUtf8(buf, line);
      this.buffer.length = 0;
    }
    this.buffer.add(content);
    this.shared.print(buf);
  }
}

export class ProcessHandle {
  constructor(
    readonly stdout: Inline<Pinned<PosixBufferedReader>>,
    readonly stderr: Inline<Pinned<PosixBufferedReader>>,
    readonly output: Inline<Pinned<ScriptOutput>>,
    /** Counted out of `remainingScripts`, or skipped. */
    public finished: boolean,
    public process: Pinned<ProcessInfo> | null,
    readonly options: Inline<Pinned<SpawnOptions>>,
    public remainingDependencies: usize,
    /** Indices into `State.handles`. */
    readonly dependents: Inline<Pinned<Vec<usize>>>,
    public visitState: VisitState,
    /**
     * True if the previous handle is the script that runs right before this one in the same
     * package's `pre`/main/`post` chain.
     */
    public followsPrevious: boolean,
    /** True if the previous script in the chain failed or was skipped, so this one never runs. */
    public skipped: boolean,
  ) {}

  dropSelf(): void {
    dropPosixBufferedReader(this.stdout);
    dropPosixBufferedReader(this.stderr);
    const process2 = this.process;
    if (process2 !== null) process2.dropSelf();
  }

  start(shellBin: Bytes | null, env: Pinned<Loader>): void {
    const scriptArgv = newScriptArgv(shellBin, this.output.config.combined);
    let e: ThrownInstallErrorError;
    if (scriptArgv instanceof ThrownInstallErrorError) {
      e = scriptArgv;
      throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
    }
    const startTime = nanoseconds(true);
    // `env` drops here (or on `?` above), restoring PATH.
    let spawned: Pinned<SpawnResult>;
    block: {
      // Get the envp with the PATH configured
      // There's probably a more optimal way to do this where you have a Vec shared
      // instead of creating a new one for each process
      // Copy to owned — `originalPath` borrows env.map which is
      // mutated by put() below.
      const originalPath = kept(env.map.get(letters("PATH")) ?? NOTHING);
      env.map.put(letters("PATH"), this.output.config.PATH);
      // Restores PATH unconditionally at block exit (success OR error).
      // Keep the guard armed for the whole block so `?` early-returns also
      // restore.
      const env2 = pinned(
        guard<Pinned<Loader>>(env, env3 => {
          env3.map.put(letters("PATH"), originalPath);
        }),
      );
      try {
        const env = env2.value;
        if (env === null) unreachable();
        const envp = withPackageScript(
          env,
          this.output.config.scriptName,
          withoutTrailingSep(dirnameOrRoot(this.output.config.packageJsonPath)),
          env => env.map.toEnvp(),
        );
        try {
          const via$runtimeErrorErrorFromSpawnErrorError$ThrownSpawnErrorError2: Pinned<SpawnResult> | ThrownSysErrorError = viaSpawnError(
            () => spawnProcess(this.options, scriptArgvAsList(scriptArgv), envp.asList()),
          );
          if (via$runtimeErrorErrorFromSpawnErrorError$ThrownSpawnErrorError2 instanceof ThrownSysErrorError)
            throw via$runtimeErrorErrorFromSpawnErrorError$ThrownSpawnErrorError2;
          spawned = via$runtimeErrorErrorFromSpawnErrorError$ThrownSpawnErrorError2;
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          throw new ThrownRuntimeErrorError(errorFromSysErrorError(e.error));
        }
        break block;
      } finally {
        env2.drop();
      }
    }
    let x2Lives = true;
    try {
      const stdoutPipe = spawned.stdout;
      spawned.stdout = null;
      const stderrPipe = spawned.stderr;
      spawned.stderr = null;
      let oldLives = true;
      try {
        let old2Lives = true;
        try {
          x2Lives = false;
          const process = spawnResultToProcessHandle(spawned, eventLoopHandleInitMini(this.output.shared.eventLoop));
          let processLives = true;
          try {
            for (const kind of [Kind.Stdout, Kind.Stderr] as const) {
              const owner = Owner.withKind(PollTag.FilterRunHandle, kind, this);
              this.reader(kind).setOwner(owner);
            }
            oldLives = false;
            old2Lives = false;
            const posixBufferedReaders: Lasting<[Pinned<PosixBufferedReader>, Pinned<File> | null][]> = [
              [this.stdout, stdoutPipe],
              [this.stderr, stderrPipe],
            ];
            for (const [reader, pipe] of posixBufferedReaders) {
              let pipeLives = true;
              try {
                if (pipe !== null) {
                  pipeLives = false;
                  let pipeLives2 = true;
                  try {
                    failureOf(() => setNonblocking(pipe.handle), ThrownSysErrorError);
                    let readResult: ReadResult;
                    try {
                      pipeLives2 = false;
                      readResult = reader.startExclusivePipe(pipe);
                    } catch (e) {
                      if (!(e instanceof ThrownSysErrorError)) throw e;
                      throw new ThrownRuntimeErrorError(errorFromSysErrorError(e.error));
                    }
                  } finally {
                    if (pipeLives2) pipe.drop();
                  }
                }
              } finally {
                if (pipeLives && pipe !== null) pipe.drop();
              }
            }
            processLives = false;
            const next = pinned(new ProcessInfo(process.moved(), { kind: StatusKind.Running }, startTime, /* endTime */ null));
            const old = this.process;
            if (old !== null) old.dropSelf();
            this.process = next;
            const handlePtr: ProcessHandle | null = this;
            const process2 = this.process.process;
            process2.value.value.setExitHandler(ProcessExit.new<ProcessHandle>(ProcessExitKind.FilterRunHandle, handlePtr));
            const rusage: Gc<Ref<i64>> = new Ref<i64>(0n);
            const exit = Process.watchOrExit(process2.value, rusage);
            if (exit !== null) exit.dispatch(rusage.value);
            return;
          } finally {
            if (processLives) dropProcessHandle(process);
          }
        } finally {
          if (old2Lives && stderrPipe !== null) stderrPipe.drop();
        }
      } finally {
        if (oldLives && stdoutPipe !== null) stdoutPipe.drop();
      }
      unreachable();
    } finally {
      if (x2Lives) dropSpawnResult(spawned);
    }
    unreachable();
  }

  reader(kind: Kind): Pinned<PosixBufferedReader> {
    "use inline";
    if (kind === Kind.Stdout) return this.stdout;
    return this.stderr;
  }

  read(kind: Kind, event: IoEvent | null): void {
    const reader = kind === Kind.Stdout ? this.stdout : this.stderr;
    // Ignored: `onProcessExit` ends the script.
    reader.readChunks(event, (chunk, given) => {
      let result: true | ThrownRuntimeErrorError;
      try {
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
        this.output.readChunk(bytes);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownRuntimeErrorError)) throw e;
        result = e;
      }
      return true;
    });
  }

  /** After the exit: a leftover child may hold the pipes open, so their EOF may never come. */
  drainAndClosePipes(): void {
    for (const kind of [Kind.Stdout, Kind.Stderr] as const) {
      if (!this.reader(kind).isDone() && this.reader(kind).getFd() !== FD_INVALID) this.read(kind, null);
      if (!this.reader(kind).isDone()) this.reader(kind).deinit();
    }
  }
}

const enum VisitState {
  Unvisited,
  Visiting,
  Visited,
}

class State implements Value {
  constructor(
    readonly handles: Lasting<ProcessHandle[]>,
    readonly shared: Pinned<FilterRunShared>,
    public remainingScripts: usize,
    readonly drawBuf: Inline<Pinned<Buf>>,
    public lastLinesWritten: usize,
    /** The POSIX shell that the scripts run under. `null` on Windows (see `ScriptArgv`). */
    readonly shellBin: Bytes | null,
    public aborted: boolean,
    readonly env: Pinned<Loader> | null,
  ) {}

  isDone(this: Pinned<State>): boolean {
    return this.remainingScripts === 0;
  }

  start(this: Pinned<State>, index: usize): void {
    this.remainingScripts++;
    const env = this.env!;
    const result = failureOf(() => this.handles[index].start(this.shellBin, env), ThrownRuntimeErrorError);
    if (result instanceof ThrownRuntimeErrorError) {
      const err = result.error;
      if (this.shared.needsRedraw) failureOf(() => this.redraw(false), ThrownRuntimeErrorError);
      const config = this.handles[index].output.config;
      const p = config.scriptName;
      const p2 = config.packageName;
      const all = errorName(err);
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.r}${c.red}error${c.r}: Failed to start ${c.b}${formatted(f => escapeControlCharsFmt_BStr(p, f))}${c.r} in ${formatted(f => escapeControlCharsFmt_BStr(p2, f))}: ${all}\n`,
      );
      exit(1);
    }
  }

  /**
   * Marks a script as finished and starts the scripts that were waiting only on it. If it failed
   * or was skipped, the next script in its `pre`/main/`post` chain is skipped too, like
   * `bun run` without `--filter`. Scripts in other packages that were waiting on it still run.
   */
  finish(this: Pinned<State>, index: usize): void {
    const handle = this.handles[index];
    handle.finished = true;
    if (this.aborted) return;
    const handleProcess = handle.process;
    const succeeded = handleProcess !== null && handleProcess.status.kind === StatusKind.Exited && handleProcess.status.value.code === 0;
    for (const dependentIndex of handle.dependents.taken().all()) {
      const isNext = dependentIndex === index + 1;
      const dependent = this.handles[dependentIndex];
      dependent.remainingDependencies--;
      dependent.skipped ||= !succeeded && isNext && dependent.followsPrevious;
      if (dependent.remainingDependencies !== 0) continue;
      if (dependent.skipped) {
        if (!this.shared.prettyOutput) {
          const buf = pinned(this.shared.printBuf.taken());
          const formatter = new Formatter();
          escapeControlCharsFmt_BStr(dependent.output.config.packageName, formatter);
          const formatter2 = new Formatter();
          escapeControlCharsFmt_BStr(dependent.output.config.scriptName, formatter2);
          buf.addText(formatter.text);
          buf.push(32);
          buf.addText(formatter2.text);
          buf.addText(": Skipped\n");
          this.shared.print(buf);
        }
        this.finish(dependentIndex);
      } else {
        this.start(dependentIndex);
      }
    }
  }

  finishExited(this: Pinned<State>): void {
    // A script that is started here can have exited by the time it is watched.
    for (;;) {
      const old = this.shared.hasExits;
      this.shared.hasExits = false;
      if (!old) break;
      const end = this.handles.length;
      for (let index = 0; index < end; index++) {
        let result: true | ThrownRuntimeErrorError;
        try {
          this.maybeFinish(index);
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownRuntimeErrorError)) throw e;
          result = e;
        }
      }
    }
  }

  maybeFinish(this: Pinned<State>, index: usize): void {
    const handle = this.handles[index];
    const p = handle.process;
    const exited = p !== null && p.status.kind !== StatusKind.Running;
    if (handle.finished || !exited) return;
    // Aborted runs finish on exit alone; their pending output is dropped.
    if (!this.aborted) handle.drainAndClosePipes();
    if (!this.shared.prettyOutput) {
      const buf = pinned(this.shared.printBuf.taken());
      // flush any remaining buffer
      if (handle.output.buffer.length !== 0) {
        buf.addText(formatted(f => escapeControlCharsFmt_BStr(handle.output.config.packageName, f)));
        buf.addShort(0x203an, 2);
        addAsUtf8(buf, handle.output.buffer.bytes());
        buf.push(10);
        handle.output.buffer.length = 0;
      }
      // print exit status
      const status = handle.process!.status;
      if (status.kind === StatusKind.Exited) {
        const exited = status.value;
        const formatter = new Formatter();
        escapeControlCharsFmt_BStr(handle.output.config.packageName, formatter);
        const formatter2 = new Formatter();
        escapeControlCharsFmt_BStr(handle.output.config.scriptName, formatter2);
        buf.addText(formatter.text);
        buf.push(32);
        buf.addText(formatter2.text);
        buf.addText(": Exited with code ");
        buf.addDigits(exited.code);
        buf.push(10);
      } else if (status.kind === StatusKind.Signaled) {
        const signal = status.value;
        const formatter = new Formatter();
        escapeControlCharsFmt_BStr(handle.output.config.packageName, formatter);
        const formatter2 = new Formatter();
        escapeControlCharsFmt_BStr(handle.output.config.scriptName, formatter2);
        buf.addText(formatter.text);
        buf.push(32);
        buf.addText(formatter2.text);
        buf.addText(": Signaled with code ");
        buf.addText(signalCodeName(signal) ?? "UNKNOWN");
        buf.push(10);
      }
      this.shared.print(buf);
    }
    // `start` incremented this. Skipped scripts never start, so `finish` doesn't decrement it.
    this.remainingScripts--;
    this.finish(index);
    // On abort, `finalize` draws the last frame. Drawing it here too would print everything
    // twice once it no longer fits on the screen.
    if (this.shared.prettyOutput && !this.aborted) failureOf(() => this.redraw(false), ThrownRuntimeErrorError);
  }

  static elide(data_: Bytes, maxLines: usize | null): ElideResult {
    let data = data_;
    if (data.length === 0) return new ElideResult(OF_TEXT_TABLE, 0);
    if (data[data.length - 1] === 10) data = data.subarray(0, data.length - 1);
    if (maxLines === null) return new ElideResult(data, 0);
    if (maxLines === 0) return new ElideResult(data, 0);
    let i: usize = data.length;
    let lines: usize = 0;
    while (i > 0) {
      if (data[i - 1] === 10) {
        lines++;
        if (lines >= maxLines) break;
      }
      i--;
    }
    const content: Bytes = i >= data.length ? OF_TEXT_TABLE : data.subarray(i);
    let elided: usize = 0;
    while (i > 0) {
      if (data[i - 1] === 10) elided++;
      i--;
    }
    return new ElideResult(content, elided);
  }

  redraw(this: Pinned<State>, isAbort: boolean): void {
    if (!this.shared.prettyOutput) return;
    this.shared.needsRedraw = false;
    this.drawBuf.length = 0;
    this.drawBuf.addText(SYNCHRONIZED_START);
    if (this.lastLinesWritten > 0) {
      // move cursor to the beginning of the line and clear it
      this.drawBuf.addShort(0x4b5b1b47305b1bn, 7);
      const end = this.lastLinesWritten;
      for (let i = 0; i < end; i++) {
        // move cursor up and clear the line
        this.drawBuf.addShort(0x4b5b1b41315b1bn, 7);
      }
    }
    // While scripts are running new output redraws the whole frame, so cap
    // it to the terminal: each script shows the tail of its output. The
    // final frame (and abort, to aid debugging) prints everything unless
    // --elide-lines says otherwise.
    const finalFrame = isAbort || this.isDone();
    const winsize2 = fileWinsize(fileFrom(fdStdout()));
    const rows = winsize2 !== null && winsize2.row > 0 ? winsize2.row : 24;
    const perScriptCap = Math.max(Math.max(Math.trunc(Math.max(rows - 1, 0) / Math.max(this.handles.length, 1)) - 3, 0), 1);
    const end = this.handles.length;
    for (let idx = 0; idx < end; idx++) {
      const handle = this.handles[idx];
      const elideCount = handle.output.config.elideCount;
      const userCap = elideCount !== null && elideCount > 0 ? elideCount : null;
      const elideLines = isAbort ? null : finalFrame ? userCap : userCap !== null ? Math.min(userCap, perScriptCap) : perScriptCap;
      const e = State.elide(handle.output.buffer.bytes(), elideLines);
      const formatter = new Formatter();
      escapeControlCharsFmt_BStr(handle.output.config.packageName, formatter);
      const formatter2 = new Formatter();
      escapeControlCharsFmt_BStr(handle.output.config.scriptName, formatter2);
      const formatter3 = new Formatter();
      escapeControlCharsFmt_BStr(handle.output.config.scriptContent, formatter3);
      const out = this.drawBuf;
      out.addShort(0x6d315b1bn, 4);
      out.addText(formatter.text);
      out.addShort(0x206d305b1bn, 5);
      out.addText(formatter2.text);
      out.addShort(0x6d325b1b202420n, 7);
      out.addText(formatter3.text);
      out.addShort(0xa6d305b1bn, 5);
      if (e.elidedCount > 0) {
        const out = this.drawBuf;
        out.addText("\u001b[36m\xe2\x94\x82\u001b[0m \u001b[2m[");
        out.addDigits(e.elidedCount);
        out.addText(" lines elided]\u001b[0m\n");
      }
      let content = e.content;
      for (;;) {
        const i = immutableIndexOfChar(content, 10);
        if (i === null) break;
        const line = content.subarray(0, i + 1);
        this.drawBuf.addText("\u001b[36m\xe2\x94\x82\u001b[0m ");
        this.drawBuf.add(line);
        content = content.subarray(i + 1);
      }
      if (content.length !== 0) {
        this.drawBuf.addText("\u001b[36m\xe2\x94\x82\u001b[0m ");
        this.drawBuf.add(content);
        this.drawBuf.push(10);
      }
      this.drawBuf.addText("\u001b[36m\xe2\x94\x94\xe2\x94\x80\u001b[0m ");
      const proc = handle.process;
      if (proc !== null) {
        const status = proc.status;
        switch (status.kind) {
          case StatusKind.Running:
            this.drawBuf.addText("\u001b[36mRunning...\u001b[0m\n");
            break;
          case StatusKind.Exited: {
            const exited = status.value;
            if (exited.code === 0) {
              const end = proc.endTime;
              if (end !== null) {
                const duration = saturatingSubU64(end, proc.startTime);
                const ms: number = new Wide(duration, 0n).number() / 1000000;
                if (ms > 1000) {
                  const how = Formatter.with(1879048224, null, 2);
                  const out = this.drawBuf;
                  out.addText("\u001b[36mDone in ");
                  out.addText(how.number(shownFloat64(ms / 1000, how.precision)));
                  out.addShort(0xa6d305b1b7320n, 7);
                } else {
                  const how = Formatter.with(1879048224, null, 0);
                  const out = this.drawBuf;
                  out.addText("\u001b[36mDone in ");
                  out.addText(how.number(shownFloat64(ms, how.precision)));
                  out.addShort(0xa6d305b1b736d20n, 8);
                }
              } else {
                this.drawBuf.addText("\u001b[36mDone\u001b[0m\n");
              }
            } else {
              const out = this.drawBuf;
              out.addText("\u001b[31mExited with code ");
              out.addDigits(exited.code);
              out.addShort(0xa6d305b1bn, 5);
            }
            break;
          }
          case StatusKind.Signaled: {
            const code = status.value;
            if (code === SIGNAL_CODE_SIGINT) {
              this.drawBuf.addText("\u001b[31mInterrupted\u001b[0m\n");
            } else {
              const out = this.drawBuf;
              out.addText("\u001b[31mSignaled with code ");
              out.addText(signalCodeName(code) ?? "UNKNOWN");
              out.addShort(0xa6d305b1bn, 5);
            }
            break;
          }
          case StatusKind.Err:
            this.drawBuf.addText("\u001b[31mError\u001b[0m\n");
            break;
        }
      } else if (handle.skipped) {
        this.drawBuf.addText("\u001b[2mSkipped\u001b[0m\n");
      } else {
        const out = this.drawBuf;
        out.addText("\u001b[36m\u001b[2mWaiting for ");
        out.addDigits(handle.remainingDependencies);
        out.addText(" other script(s)\u001b[0m\n");
      }
    }
    this.drawBuf.addText(SYNCHRONIZED_END);
    this.lastLinesWritten = 0;
    for (const c of this.drawBuf.bytes()) if (c === 10) this.lastLinesWritten++;
    writeToStdout(this.drawBuf.bytes());
  }

  abort(this: Pinned<State>): void {
    if (this.aborted) return;
    // we perform an abort by sending SIGINT to all processes
    this.aborted = true;
    for (const proc of this.handles) {
      const proc2 = proc.process;
      if (proc2 === null) continue;
      // if we get an error here we simply ignore it
      failureOf(() => proc2.process.value.value.kill(SIGNAL_CODE_SIGINT), ThrownSysErrorError);
    }
  }

  finalize(this: Pinned<State>): u8 {
    if (this.aborted) failureOf(() => this.redraw(true), ThrownRuntimeErrorError);
    for (const handle of this.handles) {
      const proc = handle.process;
      if (proc !== null) {
        const status = proc.status;
        if (status.kind === StatusKind.Exited) {
          const exited = status.value;
          if (exited.code !== 0) return exited.code;
        } else {
          if (status.kind === StatusKind.Signaled) {
            const signal = status.value;
            return signalCodeToExitCode(signal);
          }
          return 1;
        }
      }
    }
    return 0;
  }
}

class ElideResult implements Value {
  constructor(
    readonly content: Bytes,
    readonly elidedCount: usize,
  ) {}
}

export const SHOULD_ABORT: Lasting<boolean[]> = only<boolean>(false);

export function runScriptsWithFilter(ctx: ContextData): never {
  // Never returns normally; Result<Infallible, _> keeps `?` support.
  // Own the slice — `ctx` is reborrowed `&mut` for
  // `configure_env_for_run` below while `script_name` is still live.
  let scriptNameOwned: Bytes;
  if (ctx.positionals.length > 1) {
    scriptNameOwned = kept(ctx.positionals.room[1]);
  } else if (ctx.positionals.length > 0) {
    scriptNameOwned = kept(ctx.positionals.room[0]);
  } else {
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: No script name provided\n`);
    exit(1);
  }
  const buffer = pinned(Buf.filled(scriptNameOwned.length + 3, 0));
  const preScriptName = buffer.bytes();
  storeLatin1(preScriptName, 0, "pre");
  preScriptName.set(scriptNameOwned, 3);
  const buffer2 = pinned(Buf.filled(scriptNameOwned.length + 4, 0));
  const postScriptName = buffer2.bytes();
  storeLatin1(postScriptName, 0, "post");
  postScriptName.set(scriptNameOwned, 4);
  viaResolverError(() => FileSystem.init(null));
  const fsinstance = FileSystem.get();
  let transpilerSlot: Transpiler | null = null as Transpiler | null;
  const ref = new Ref<Transpiler | null>(transpilerSlot);
  let given: [Transpiler, BackRef<Pinned<DirInfo>, Pinned<DirInfo>>];
  try {
    given = runCommandConfigureEnvForRun(ctx, ref, undefined, new ConfigureEnvOptions(true, false));
  } finally {
    transpilerSlot = ref.value;
  }
  const thisTranspiler = given[0];
  const selected = selectPackages(ctx, thisTranspiler.resolver, fsinstance.topLevelDir());
  const scripts = pinned(new Vec<Pinned<ScriptConfig>>());
  for (const package_ of selected.packages.all()) {
    const path = package_.dir;
    const pkgscripts = package_.json.scripts;
    if (pkgscripts === null) continue;
    const runInBun = ctx.debug.runInBun;
    const pathVar = pinned(runCommandPathForRun(thisTranspiler.env!, path, null, path, runInBun));
    const bytess: Lasting<Bytes[]> = [preScriptName, scriptNameOwned, postScriptName];
    for (let i = 0; i < 3; i++) {
      const name = bytess[i];
      const originalContent = pkgscripts.get(name);
      if (originalContent === null) {
        if (i === 1 && ctx.workspaces && !ctx.ifPresent) {
          errGeneric("Missing '{s}' script at '{s}'", [asUtf8(scriptNameOwned), asUtf8(path)]);
          exit(1);
        }
        continue;
      }
      let copyScriptCapacity: usize = originalContent.length;
      for (const part of ctx.passthrough.all()) copyScriptCapacity += 1 + part.length;
      // we leak this
      const copyScript = pinned(new Buf(copyScriptCapacity));
      runCommandReplacePackageManagerRun(copyScript, originalContent);
      const lenCommandOnly = copyScript.length;
      for (const part of ctx.passthrough.all()) {
        copyScript.push(ch(" "));
        if (needsEscapeUtf8AsciiLatin1(part)) escape8bit(part, copyScript);
        else copyScript.add(part);
      }
      copyScript.push(0);
      // Route through the process-lifetime CLI arena
      // and derive the `ZStr` from the arena slice.
      const interned = cliDupe(copyScript.bytes());
      const combined = zStrFromSliceWithNul(interned);
      const depSourceBuf = cowDeref_U8s(package_.json.dependencies.sourceBuf);
      const keys = package_.json.dependencies.map.getKeys();
      const deps = pinned(new Vec<Bytes>());
      deps.reserve(keys.length);
      for (const key of keys) deps.push(kept(stringSlice(key, depSourceBuf)));
      scripts.push(
        new ScriptConfig(
          kept(package_.packageJsonPath),
          kept(package_.json.name),
          kept(name),
          /* scriptContent */ kept(interned.subarray(0, lenCommandOnly)),
          combined,
          deps.moved(),
          kept(pathVar.bytes()),
          /* elideCount */ ctx.bundlerOptions.elideLines,
        ),
      );
    }
  }
  if (scripts.length === 0) {
    if (ctx.ifPresent) {
      // Exit silently with success when --if-present is set
      exit(0);
    }
    const quoted = pinned(quotePatterns([scriptNameOwned]));
    selected.errorScriptNotFound(ctx, quoted.bytes());
  }
  const envPtr = thisTranspiler.env;
  const eventLoop = initGlobal(envPtr!);
  // Windows: recursive kill-on-close Job so cmd.exe/.cmd-shim grandchildren
  // (which escape the spawn's SILENT_BREAKAWAY job) die with us. POSIX: no-op.
  // --no-orphans: register the macOS kqueue parent watch on this MiniEventLoop
  // (the VirtualMachine.init path is never reached for --filter). Linux is
  // already covered by prctl in enable() + linux_pdeathsig on each spawn.
  const path = envPtr!.get(letters("PATH")) ?? NOTHING;
  const topLevelDir = fsinstance.topLevelDir();
  const shellBin = runCommandFindShell(path, topLevelDir);
  if (shellBin === null) throw new ThrownRuntimeErrorError({ kind: ErrorKind.MissingShell });
  const shared = pinned(
    new FilterRunShared(eventLoop, /* prettyOutput */ enableAnsiColorsStdout(), new Buf(), /* needsRedraw */ false, /* hasExits */ false),
  );
  // initialize the handles
  const handles = pinned(roomy<ProcessHandle>(scripts.length));
  let handlesLives = true;
  try {
    const map = pinned(StringHashMap.default2<Pinned<Vec<usize>>, typeof OfBytes3>(OfBytes3));
    for (const script of scripts.all()) {
      const init = PosixBufferedReader.init();
      const init2 = PosixBufferedReader.init();
      const scriptOutput = pinned(new ScriptOutput(shared, script, new Buf()));
      const stdin: Stdio = { kind: SpawnProcessStdioKind.Ignore };
      const stdout: Stdio = { kind: SpawnProcessStdioKind.Buffer };
      const stderr: Stdio = { kind: SpawnProcessStdioKind.Buffer };
      const cwd = kept(withoutTrailingSep(dirnameOrRoot(script.packageJsonPath)));
      handles.push(
        new ProcessHandle(
          /* stdout */ init.moved(),
          /* stderr */ init2.moved(),
          scriptOutput.moved(),
          /* finished */ false,
          /* process */ null,
          new SpawnOptions(
            stdin,
            stdout,
            stderr,
            /* ipc */ null,
            /* extraFds */ [],
            cwd,
            /* detached */ false,
            /* uid */ null,
            /* gid */ null,
            /* argv0 */ null,
            /* stream */ true,
            /* sync */ false,
            /* canBlockEntireThreadToReduceCpuUsageInFastPath */ false,
            /* noSigpipe */ true,
            /* newProcessGroup */ false,
            /* ptySlaveFd */ -1,
            /* linuxPdeathsig */ null,
            /* cgroupFd */ null,
          ),
          /* remainingDependencies */ 0,
          /* dependents */ new Vec<usize>(),
          VisitState.Unvisited,
          /* followsPrevious */ false,
          /* skipped */ false,
        ),
      );
    }
    handlesLives = false;
    const state = pinned(
      new State(
        handles.all(),
        shared,
        /* remainingScripts */ 0,
        new Buf(),
        /* lastLinesWritten */ 0,
        shellBin,
        /* aborted */ false,
        envPtr,
      ),
    );
    let statePartLives = true;
    let stateLives = true;
    try {
      const scriptConfigs = scripts.all();
      for (let i = 0; i < scriptConfigs.length; i++) {
        const script = scriptConfigs[i];
        map.getOrPut<typeof OfBytes3>(script.packageName, vecUsizeDefault).valuePtr.push(i);
      }
      // compute dependencies (TODO: maybe we should do this only in a workspace?)
      const scriptsScriptConfigs = scripts.all();
      for (let i = 0; i < scriptsScriptConfigs.length; i++) {
        const script = scriptsScriptConfigs[i];
        for (const name of script.deps.all()) {
          // is it a workspace dependency?
          const pkgs = map.inner.get(name);
          if (pkgs !== null) {
            for (const dep of pkgs.all()) state.handles[dep].dependents.push(i);
            state.handles[i].remainingDependencies += pkgs.length;
          }
        }
      }
      // check if there is a dependency cycle
      const hasCycleFlag = state.handles.some(x => hasCycle(state.handles, x));
      // if there is, we ignore dependency order completely
      if (hasCycleFlag) {
        for (const handle of state.handles) {
          handle.dependents.length = 0;
          handle.remainingDependencies = 0;
        }
      }
      // set up dependencies between pre/post scripts
      // this is done after the cycle check because we don't want these to be removed if there is a cycle
      const count = Math.max(scripts.length + 1 - 2, 0);
      for (let i = 0; i < count; i++) {
        const script = scripts.room[i];
        const next = scripts.room[i + 1];
        if (isSame(script.packageName, next.packageName)) {
          state.handles[i].dependents.push(i + 1);
          state.handles[i + 1].remainingDependencies++;
          // Compare paths, because package names can be missing or duplicated.
          state.handles[i + 1].followsPrevious = isSame(script.packageJsonPath, next.packageJsonPath);
        }
      }
      const end = state.handles.length;
      for (let i = 0; i < end; i++) if (state.handles[i].remainingDependencies === 0) state.start(i);
      install();
      for (;;) {
        if (shared.needsRedraw) failureOf(() => state.redraw(false), ThrownRuntimeErrorError);
        state.finishExited();
        if (state.isDone()) break;
        // We uninstall the custom abort handler so that if the user presses Ctrl+C again,
        // the process is aborted immediately and doesn't wait for the event loop to tick.
        // This can be useful if one of the processes is stuck and doesn't react to SIGINT.
        if (Ordered.load(SHOULD_ABORT, 0) && !state.aborted) state.abort();
        eventLoop.tickOnce(null);
      }
      const status = state.finalize();
      return exit(status);
    } finally {
      if (stateLives && statePartLives) {
        for (const handle of state.handles) handle.dropSelf();
      }
    }
  } finally {
    if (handlesLives) {
      for (const handle of handles.all()) handle.dropSelf();
    }
  }
}

function hasCycle(handles: Lasting<ProcessHandle[]>, current: ProcessHandle): boolean {
  current.visitState = VisitState.Visiting;
  for (const dep of current.dependents.all()) {
    const handlesDep = handles[dep];
    switch (handlesDep.visitState) {
      case VisitState.Visiting:
        return true;
      case VisitState.Unvisited:
        if (hasCycle(handles, handlesDep)) return true;
        break;
      default:
        break;
    }
  }
  current.visitState = VisitState.Visited;
  return false;
}
