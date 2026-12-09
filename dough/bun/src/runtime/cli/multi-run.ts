"use on demand";
import { Buf, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isText, kept } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, unreachable } from "../../../rust/core.ts";
import { Formatter, displayed, shownFloat64 } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { saturatingSubU64 } from "../../../rust/integers.ts";
import { nanoseconds } from "../../../rust/system.ts";
import { Vec, mappedList, only, pinned, roomy } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { Ordered, ch, i64, letters, subarray } from "dough";
import { loaderCanBeRunByBun } from "../../ast/loader.ts";
import type { CStringList } from "../../bun-core/c-str-list.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { escapeControlCharsFmt_BStr, quote } from "../../bun-core/fmt.ts";
import { resultUnwrapOrOom_UnitAllocError } from "../../bun-core/global.ts";
import { Destination, enableAnsiColorsStderr, printTintedTo } from "../../bun-core/output.ts";
import { containsChar, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { FD_INVALID, writerWriteFmt, zStrFromSliceWithNul } from "../../bun-core/util.ts";
import { ANSI_BLUE, ANSI_CYAN, ANSI_GREEN, ANSI_MAGENTA, ANSI_RESET, ANSI_YELLOW, RED } from "../../bun-output-tags/index.ts";
import { defaultLoadersGet } from "../../bundler/options.ts";
import type { Transpiler } from "../../bundler/transpiler.ts";
import { StringArrayHashMap } from "../../collections/array-hash-map.ts";
import { sortSliceBy } from "../../collections/index-sort.ts";
import { vecDrainFront } from "../../collections/vec-ext.ts";
import { dropPosixBufferedReader, dropProcessHandle, dropSpawnResult } from "../../common/members.ts";
import type { Loader as DotenvEnvLoaderLoader } from "../../dotenv/env-loader.ts";
import { initGlobal } from "../../event-loop/event-loop-timer.ts";
import { ThrownInstallErrorError } from "../../install/error.ts";
import { newScriptArgv, scriptArgvAsList } from "../../install/lifecycle-script-runner.ts";
import { quotePatterns } from "../../install/package-manager/workspace-selection.ts";
import { type IoEvent, Owner, PollTag } from "../../io/owner.ts";
import { PosixBufferedReader, type ReadResult } from "../../io/pipe-reader.ts";
import { ChunkKind } from "../../io/pipes.ts";
import { exit } from "../../model/core.ts";
import { errorWriter, writer } from "../../model/core/output.ts";
import { selfExePath } from "../../model/core/util.ts";
import type { Writer } from "../../model/core/util/io.ts";
import type { MiniEventLoop } from "../../model/event-loop.ts";
import { eventLoopHandleInitMini } from "../../model/event-loop/any-event-loop.ts";
import type { Rusage } from "../../model/libc/unix.ts";
import { install } from "../../model/runtime/cli/multi-run.ts";
import { guard } from "../../model/scopeguard.ts";
import type { Instant } from "../../model/std/time.ts";
import type { ContextData } from "../../options-types/context.ts";
import { extension, isSep } from "../../paths/index.ts";
import type { BackRef } from "../../ptr/index.ts";
import type { DirInfo } from "../../resolver/dir-info.ts";
import { ThrownResolverErrorError } from "../../resolver/error.ts";
import { FileSystem } from "../../resolver/index.ts";
import { selectPackages } from "./filter-arg.ts";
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
  errorFromErrorError,
  errorFromInstallErrorError,
  errorFromSpawnErrorError,
  errorFromSysErrorError,
  errorName,
  viaError,
  viaResolverError,
} from "../error.ts";
import { SpawnOptions, SpawnProcessStdioKind, type SpawnResult } from "../../spawn-sys/spawn-process.ts";
import { ThrownSpawnErrorError } from "../../spawn/error.ts";
import { ProcessExit, ProcessExitKind } from "../../spawn/index.ts";
import {
  Process,
  type ProcessHandle as ProcessProcessHandle,
  type Status,
  StatusKind,
  spawnProcess,
  spawnResultToProcessHandle,
  statusIsOk,
} from "../../spawn/process.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import type { File } from "../../sys/file.ts";
import { setNonblocking } from "../../sys/index.ts";
import { SIGNAL_CODE_SIGINT, signalCodeName, signalCodeToExitCode } from "../../sys/signal-code.ts";

const COLORS: Lasting<Bytes[]> = [
  bytesOf(ANSI_CYAN),
  bytesOf(ANSI_YELLOW),
  bytesOf(ANSI_MAGENTA),
  bytesOf(ANSI_GREEN),
  bytesOf(ANSI_BLUE),
  bytesOf(RED),
];

const COLORS_AT_HAND: Inline<Lasting<Bytes[]>, 6> = COLORS.slice();

class ScriptConfig implements Value {
  constructor(
    public label: Bytes,
    /** Of the script in package.json. Empty: it is not one. */
    readonly name: Bytes,
    readonly command: Bytes,
    readonly cwd: Bytes,
    /** PATH env var value for this script */
    readonly path: Bytes,
    /** Index of its group: pre, main and post scripts run in turn and share a color. */
    readonly group: usize,
  ) {}
}

/** What the callbacks of every script need. */
class MultiRunShared implements Value {
  constructor(
    public eventLoop: Pinned<MiniEventLoop>,
    readonly maxLabelLen: usize,
    readonly useColors: boolean,
    /** A process has exited since `State.finishExited` last looked. */
    public hasExits: boolean,
    public hasFailure: boolean,
  ) {}

  writePrefix(this: Pinned<MultiRunShared>, config: Pinned<ScriptConfig>, writer: Pinned<Writer>): void {
    if (this.useColors) viaError(() => writer.writeAll(COLORS_AT_HAND[config.group % 6]));
    viaError(() => writer.writeAll(config.label));
    const padding = Math.max(this.maxLabelLen - config.label.length, 0);
    for (let i = 0; i < padding; i++) viaError(() => writer.writeAll(letters(" ")));
    if (this.useColors) viaError(() => writer.writeAll(RESET));
    viaError(() => writer.writeAll(letters(" | ")));
  }
}

export function bunDispatchProcessExitMultiRunHandleOnProcessExit(this_: ProcessHandle | null, status: Status, rusage: Rusage): void {
  const slot = this_!.process!;
  const shared = this_!.shared;
  if (!statusIsOk(status)) shared.hasFailure = true;
  shared.hasExits = true;
  slot.status = status;
  slot.endTime = nanoseconds(true);
}

/** Prints what a script writes to stdout or to stderr, line by line. */
class ScriptOutput implements Value {
  constructor(
    readonly shared: Pinned<MultiRunShared>,
    readonly config: Pinned<ScriptConfig>,
    readonly isStderr: boolean,
    readonly lineBuffer: Inline<Pinned<Buf>>,
  ) {}

  /** Child stdout -> parent stdout, child stderr -> parent stderr */
  writer(this: Pinned<ScriptOutput>): Pinned<Writer> {
    "use inline";
    if (this.isStderr) return errorWriter();
    return writer();
  }

  readChunk(this: Pinned<ScriptOutput>, chunk: Bytes): void {
    this.lineBuffer.add(chunk);
    const writer = this.writer();
    // Process complete lines
    for (;;) {
      const newlinePos = indexOfCharUsize(this.lineBuffer.bytes(), 10);
      if (newlinePos === null) break;
      this.shared.writePrefix(this.config, writer);
      viaError(() => writer.writeAll(this.lineBuffer.room.subarray(0, newlinePos + 1)));
      // Remove processed line from buffer
      vecDrainFront(this.lineBuffer, newlinePos + 1);
    }
  }

  flush(this: Pinned<ScriptOutput>): void {
    if (this.lineBuffer.length > 0) {
      const last = this.lineBuffer.room[this.lineBuffer.length - 1];
      const writer = this.writer();
      this.shared.writePrefix(this.config, writer);
      viaError(() => writer.writeAll(this.lineBuffer.bytes()));
      if (last !== 10) failureOf(() => writer.writeAll(letters("\n")), ThrownErrorError);
      this.lineBuffer.length = 0;
    }
  }
}

export class PipeReader {
  constructor(
    readonly reader: Inline<Pinned<PosixBufferedReader>>,
    readonly output: Inline<Pinned<ScriptOutput>>,
  ) {}

  dropSelf(): void {
    dropPosixBufferedReader(this.reader);
  }

  static new(shared: Pinned<MultiRunShared>, config: Pinned<ScriptConfig>, isStderr: boolean): PipeReader {
    return new PipeReader(PosixBufferedReader.init().moved(), new ScriptOutput(shared, config, isStderr, new Buf()));
  }

  read(event: IoEvent | null): void {
    // Ignored: `onProcessExit` ends the script.
    this.reader.readChunks(event, (chunk, given) => {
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

  /** After the exit: a leftover child may hold the pipe open, so its EOF may never come. */
  drainAndClose(): void {
    if (!this.reader.isDone() && this.reader.getFd() !== FD_INVALID) this.read(null);
    if (!this.reader.isDone()) this.reader.deinit();
  }
}

class ProcessSlot implements Value {
  constructor(
    readonly process: Inline<Pinned<ProcessProcessHandle>>,
    public status: Status,
    readonly startTime: Instant,
    /** Set together with `status` when the exit arrives. */
    public endTime: Instant | null,
  ) {}

  dropSelf(this: Pinned<ProcessSlot>): void {
    dropProcessHandle(this.process);
  }
}

export class ProcessHandle {
  constructor(
    readonly config: Pinned<ScriptConfig>,
    readonly shared: Pinned<MultiRunShared>,
    public stdoutReader: PipeReader,
    public stderrReader: PipeReader,
    public process: Pinned<ProcessSlot> | null,
    readonly options: Inline<Pinned<SpawnOptions>>,
    /** Counted out of `remainingScripts`. */
    public finished: boolean,
  ) {}

  dropSelf(): void {
    this.stdoutReader.dropSelf();
    this.stderrReader.dropSelf();
    const process2 = this.process;
    if (process2 !== null) process2.dropSelf();
  }

  start(shellBin: Bytes | null, env: Pinned<DotenvEnvLoaderLoader>): void {
    const scriptArgv = newScriptArgv(shellBin, zStrFromSliceWithNul(this.config.command));
    let e: ThrownInstallErrorError;
    if (scriptArgv instanceof ThrownInstallErrorError) {
      e = scriptArgv;
      throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
    }
    const startTime = nanoseconds(true);
    const envLetters = env.map.get(letters("PATH"));
    const originalPath = envLetters !== null ? kept(envLetters) : NOTHING;
    env.map.put(letters("PATH"), this.config.path);
    const env2 = pinned(
      guard<Pinned<DotenvEnvLoaderLoader>>(env, env3 => {
        env3.map.put(letters("PATH"), originalPath);
      }),
    );
    let envp: CStringList;
    let spawned: Pinned<SpawnResult>;
    try {
      const env = env2.value;
      if (env === null) unreachable();
      envp = withPackageScript(env, this.config.name, this.config.cwd, env => env.map.toEnvp());
      try {
        let spawnResult: Pinned<SpawnResult> | ThrownSysErrorError;
        try {
          spawnResult = spawnProcess(this.options, scriptArgvAsList(scriptArgv), envp.asList());
        } catch (e) {
          if (!(e instanceof ThrownSpawnErrorError)) throw e;
          throw new ThrownRuntimeErrorError(errorFromSpawnErrorError(e.error));
        }
        if (spawnResult instanceof ThrownSysErrorError) throw spawnResult;
        spawned = spawnResult;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownRuntimeErrorError(errorFromSysErrorError(e.error));
      }
    } finally {
      env2.drop();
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
          const process = spawnResultToProcessHandle(spawned, eventLoopHandleInitMini(this.shared.eventLoop));
          let processLives = true;
          try {
            const all: Lasting<PipeReader[]> = [this.stdoutReader, this.stderrReader];
            for (const pipe of all) {
              const owner = Owner.new(PollTag.MultiRunPipeReader, pipe);
              pipe.reader.setOwner(owner);
            }
            oldLives = false;
            old2Lives = false;
            const pipeReaders: Lasting<[PipeReader, Pinned<File> | null][]> = [
              [this.stdoutReader, stdoutPipe],
              [this.stderrReader, stderrPipe],
            ];
            for (const [pipe, file] of pipeReaders) {
              let fileLives = true;
              try {
                if (file !== null) {
                  fileLives = false;
                  let fileLives2 = true;
                  try {
                    failureOf(() => setNonblocking(file.handle), ThrownSysErrorError);
                    let readResult: ReadResult;
                    try {
                      fileLives2 = false;
                      readResult = pipe.reader.startExclusivePipe(file);
                    } catch (e) {
                      if (!(e instanceof ThrownSysErrorError)) throw e;
                      throw new ThrownRuntimeErrorError(errorFromSysErrorError(e.error));
                    }
                  } finally {
                    if (fileLives2) file.drop();
                  }
                }
              } finally {
                if (fileLives && file !== null) file.drop();
              }
            }
            processLives = false;
            const next = pinned(new ProcessSlot(process.moved(), { kind: StatusKind.Running }, startTime, /* endTime */ null));
            const old = this.process;
            if (old !== null) old.dropSelf();
            this.process = next;
            const selfPtr: ProcessHandle | null = this;
            const process2 = this.process.process;
            process2.value.value.setExitHandler(ProcessExit.new<ProcessHandle>(ProcessExitKind.MultiRunHandle, selfPtr));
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
}

const RESET: Bytes = bytesOf(ANSI_RESET);

class State implements Value {
  constructor(
    public handles: Lasting<ProcessHandle[]>,
    readonly shared: Pinned<MultiRunShared>,
    public remainingScripts: usize,
    /** The POSIX shell that the scripts run under. `null` on Windows (see `ScriptArgv`). */
    readonly shellBin: Bytes | null,
    public aborted: boolean,
    readonly noExitOnError: boolean,
    readonly sequential: boolean,
    readonly env: Pinned<DotenvEnvLoaderLoader> | null,
  ) {}

  dropSelf(this: Pinned<State>): void {
    for (const handle of this.handles) handle.dropSelf();
  }

  isDone(this: Pinned<State>): boolean {
    return this.remainingScripts === 0;
  }

  start(this: Pinned<State>, index: usize): void {
    this.remainingScripts++;
    const env = this.env!;
    const result = failureOf(() => this.handles[index].start(this.shellBin, env), ThrownRuntimeErrorError);
    if (result instanceof ThrownRuntimeErrorError) {
      const err = result.error;
      const all = this.handles[index].config.label;
      const errName = errorName(err);
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: Failed to start ${c.b}${asUtf8(all)}${c.r}: ${errName}\n`);
      exit(1);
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
      if (this.mustAbort()) this.abort();
    }
  }

  mustAbort(this: Pinned<State>): boolean {
    return this.shared.hasFailure && !this.noExitOnError;
  }

  maybeFinish(this: Pinned<State>, index: usize): void {
    const handle = this.handles[index];
    const p = handle.process;
    const exited = p !== null && p.status.kind !== StatusKind.Running;
    if (handle.finished || !exited) return;
    handle.finished = true;
    this.remainingScripts--;
    // Aborted runs finish on exit alone; their pending output is dropped.
    if (!this.aborted) {
      handle.stdoutReader.drainAndClose();
      handle.stderrReader.drainAndClose();
    }
    // Flush remaining buffers (stdout first, then stderr)
    handle.stdoutReader.output.flush();
    handle.stderrReader.output.flush();
    // Print exit status to stderr (status messages always go to stderr)
    const writer = errorWriter();
    this.shared.writePrefix(handle.config, writer);
    const slot = handle.process!;
    const status = slot.status;
    if (status.kind === StatusKind.Exited) {
      const exited = status.value;
      if (exited.code !== 0) {
        viaError(() => writerWriteFmt(writer, `Exited with code ${exited.code}\n`));
      } else {
        const end = slot.endTime;
        if (end !== null) {
          const duration = saturatingSubU64(end, slot.startTime);
          const ms: number = new Wide(duration, 0n).number() / 1000000;
          if (ms > 1000) {
            try {
              const how = Formatter.with(1879048224, null, 2);
              writerWriteFmt(writer, `Done in ${how.number(shownFloat64(ms / 1000, how.precision))}s\n`);
            } catch (e) {
              if (!(e instanceof ThrownErrorError)) throw e;
              throw new ThrownRuntimeErrorError(errorFromErrorError(e.error));
            }
          } else {
            try {
              const how = Formatter.with(1879048224, null, 0);
              writerWriteFmt(writer, `Done in ${how.number(shownFloat64(ms, how.precision))}ms\n`);
            } catch (e) {
              if (!(e instanceof ThrownErrorError)) throw e;
              throw new ThrownRuntimeErrorError(errorFromErrorError(e.error));
            }
          }
        } else {
          viaError(() => writer.writeAll(letters("Done\n")));
        }
      }
    } else if (status.kind === StatusKind.Signaled) {
      const signal = status.value;
      const name = signalCodeName(signal) ?? "unknown";
      viaError(() => writerWriteFmt(writer, `Signaled: ${name}\n`));
    } else {
      viaError(() => writer.writeAll(letters("Error\n")));
    }
    const failed = !statusIsOk(slot.status);
    if (!this.aborted && !this.mustAbort()) this.startNext(index, failed);
  }

  /** Starts the script that waits for the one at `index`. */
  startNext(this: Pinned<State>, index: usize, failed: boolean): void {
    const group = this.handles[index].config.group;
    const inGroup = (handle: ProcessHandle): boolean => handle.config.group === group;
    const rest = subarray(this.handles, index + 1);
    // A failure ends the pre->main->post chain, even with --no-exit-on-error.
    let skipped: usize;
    if (failed) {
      let count = 0;
      for (const item of rest) {
        if (!inGroup(item)) break;
        count++;
      }
      skipped = count;
    } else {
      skipped = 0;
    }
    if (skipped < rest.length && (this.sequential || inGroup(rest[skipped]))) this.start(index + 1 + skipped);
  }

  abort(this: Pinned<State>): void {
    if (this.aborted) return;
    this.aborted = true;
    for (const proc of this.handles) {
      const proc2 = proc.process;
      if (proc2 === null) continue;
      if (proc2.status.kind === StatusKind.Running) {
        failureOf(() => proc2.process.value.value.kill(SIGNAL_CODE_SIGINT), ThrownSysErrorError);
      }
    }
  }

  finalize(this: Pinned<State>): u8 {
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

export const SHOULD_ABORT: Lasting<boolean[]> = only<boolean>(false);

/** Simple glob matching: `*` matches any sequence of characters. */
function matchesGlob(pattern: Bytes, name: Bytes): boolean {
  let pi: usize = 0;
  let ni: usize = 0;
  let starPi: usize = 0;
  let starNi: usize = 0;
  let haveStar: boolean = false;
  while (ni < name.length || pi < pattern.length) {
    if (pi < pattern.length && pattern[pi] === ch("*")) {
      haveStar = true;
      starPi = pi;
      starNi = ni;
      pi++;
    } else if (pi < pattern.length && ni < name.length && pattern[pi] === name[ni]) {
      pi++;
      ni++;
    } else if (haveStar) {
      pi = starPi + 1;
      starNi++;
      ni = starNi;
      if (ni > name.length) return false;
    } else {
      return false;
    }
  }
  return true;
}

/**
 * Add configs for a single script name (with pre/post handling).
 * When `labelPrefix` is non-null, labels become "{prefix}:{name}" (for workspace runs).
 *
 * Generic over the scripts map value type so both the single-package path
 * (values borrow the process-lifetime DirInfo-cached package.json) and the
 * workspace path (values are owned `Box<[u8]>` copies, see `MatchedPackage`)
 * can share this code. The script bytes are only ever read here, never stored.
 */
function addScriptConfigs(
  configs: Pinned<Vec<Pinned<ScriptConfig>>>,
  rawName: Bytes,
  scriptsMap: Pinned<StringArrayHashMap<Bytes>> | null,
  cwd: Bytes,
  path: Bytes,
  labelPrefix: Bytes | null,
): void {
  const group = configs.length > 0 ? configs.room[configs.length - 1].group + 1 : 0;
  let label: Bytes;
  if (labelPrefix !== null) {
    const v = pinned(new Buf(labelPrefix.length + 1 + rawName.length));
    v.add(labelPrefix);
    v.push(ch(":"));
    v.add(rawName);
    label = v.bytes();
  } else {
    label = kept(rawName);
  }
  // The label is only ever printed, never used to look up a script, so escaping it is safe.
  const formatter = new Formatter();
  escapeControlCharsFmt_BStr(label, formatter);
  const buffer = pinned(Buf.ofText(formatter.text));
  const bufferLabel = buffer.bytes();
  const scriptContent = scriptsMap !== null ? scriptsMap.get(rawName) : null;
  if (scriptContent !== null) {
    // It's a package.json script - check for pre/post
    const v = pinned(new Buf(3 + rawName.length));
    v.addShort(0x657270n, 3);
    v.add(rawName);
    const v2 = pinned(new Buf(4 + rawName.length));
    v2.addShort(0x74736f70n, 4);
    v2.add(rawName);
    const preContent = scriptsMap !== null ? scriptsMap.get(v.bytes()) : null;
    const postContent = scriptsMap !== null ? scriptsMap.get(v2.bytes()) : null;
    if (preContent !== null) {
      const cmdBuf = pinned(new Buf(preContent.length + 1));
      runCommandReplacePackageManagerRun(cmdBuf, preContent);
      cmdBuf.push(0);
      configs.push(new ScriptConfig(kept(bufferLabel), /* name */ v.bytes(), /* command */ cmdBuf.bytes(), kept(cwd), kept(path), group));
    }
    // Main script
    const cmdBuf = pinned(new Buf(scriptContent.length + 1));
    runCommandReplacePackageManagerRun(cmdBuf, scriptContent);
    cmdBuf.push(0);
    configs.push(new ScriptConfig(kept(bufferLabel), kept(rawName), /* command */ cmdBuf.bytes(), kept(cwd), kept(path), group));
    if (postContent !== null) {
      const cmdBuf2 = pinned(new Buf(postContent.length + 1));
      runCommandReplacePackageManagerRun(cmdBuf2, postContent);
      cmdBuf2.push(0);
      configs.push(new ScriptConfig(bufferLabel, /* name */ v2.bytes(), /* command */ cmdBuf2.bytes(), kept(cwd), kept(path), group));
    }
  } else {
    // Not a package.json script - run as a raw command
    // If it looks like a file path, prefix with bun executable
    const isFile = rawName.length !== 0 && (rawName[0] === ch(".") || isSep(rawName[0]) || hasRunnableExtension(rawName));
    let commandZ: Bytes;
    if (isFile) {
      let bunPath: Bytes;
      try {
        bunPath = selfExePath();
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        bunPath = letters("bun");
      }
      // Quote the bun path so that backslashes on Windows are not
      // interpreted as escape characters by `bun exec` (Bun's shell).
      const v = pinned(new Buf(bunPath.length + rawName.length + 4));
      v.push(ch('"'));
      v.add(bunPath);
      v.addShort(0x2022n, 2);
      v.add(rawName);
      v.push(0);
      commandZ = v.bytes();
    } else {
      // allocator.dupeZ
      const v = pinned(new Buf(rawName.length + 1));
      v.add(rawName);
      v.push(0);
      commandZ = v.bytes();
    }
    configs.push(new ScriptConfig(bufferLabel, /* name */ NOTHING, commandZ, kept(cwd), kept(path), group));
  }
}

export function run(ctx: ContextData): never {
  // Validate flags
  if (ctx.parallel && ctx.sequential) {
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: --parallel and --sequential cannot be used together\n`);
    exit(1);
  }
  // Collect script names from positionals + passthrough
  // For RunCommand: positionals[0] is "run", skip it. For AutoCommand: no "run" prefix.
  // Cloned to owned so the &mut ctx borrow below doesn't conflict.
  const scriptNames = pinned(new Vec<Bytes>());
  let positionals = ctx.positionals.all();
  if (positionals.length !== 0 && (isText(positionals[0], "run") || isText(positionals[0], "r"))) positionals = subarray(positionals, 1);
  for (const pos of positionals) if (pos.length !== 0) scriptNames.push(kept(pos));
  for (const pt of ctx.passthrough.all()) if (pt.length !== 0) scriptNames.push(kept(pt));
  if (scriptNames.length === 0) {
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: --parallel/--sequential requires at least one script name\n`);
    exit(1);
  }
  // Set up the transpiler/environment
  viaResolverError(() => FileSystem.init(null));
  let thisTranspilerSlot: Transpiler | null = null as Transpiler | null;
  const ref = new Ref<Transpiler | null>(thisTranspilerSlot);
  let given: [Transpiler, BackRef<Pinned<DirInfo>, Pinned<DirInfo>>];
  try {
    given = runCommandConfigureEnvForRun(ctx, ref, undefined, new ConfigureEnvOptions(true, false));
  } finally {
    thisTranspilerSlot = ref.value;
  }
  const thisTranspiler = given[0];
  const cwd = FileSystem.get().topLevelDir();
  const envPtr = thisTranspiler.env;
  const eventLoop = initGlobal(envPtr!);
  // Windows: recursive kill-on-close Job so cmd.exe/.cmd-shim grandchildren
  // (which escape the spawn's SILENT_BREAKAWAY job) die with us. POSIX: no-op.
  // --no-orphans: register the macOS kqueue parent watch on this MiniEventLoop
  // (the VirtualMachine.init path is never reached for --parallel). Linux is
  // already covered by prctl in enable() + linux_pdeathsig on each spawn.
  const pathEnv = envPtr!.get(letters("PATH")) ?? NOTHING;
  const shellBin = runCommandFindShell(pathEnv, cwd);
  if (shellBin === null) throw new ThrownRuntimeErrorError({ kind: ErrorKind.MissingShell });
  // Build ScriptConfigs and ProcessHandles
  // Each script name can produce up to 3 handles (pre, main, post)
  const configs = pinned(new Vec<Pinned<ScriptConfig>>());
  if (ctx.filters.length !== 0 || ctx.workspaces) {
    // Workspace-aware mode: iterate over matching workspace packages
    const selected = selectPackages(ctx, thisTranspiler.resolver, cwd);
    const resolveRoot = selected.rootDir;
    // Phase 1: collect packages; `scripts` is deep-copied so MatchedPackage sorts independently of `selected`.
    const matchedPackages = pinned(new Vec<MatchedPackage>());
    for (const package_ of selected.packages.all()) {
      const pkgScripts = package_.json.scripts;
      if (pkgScripts === null) continue;
      const ownedScripts = pinned(StringArrayHashMap.withCapacity<Bytes>(pkgScripts.inner.count()));
      const bytess = pkgScripts.inner.keys.all();
      const pkgScriptsBytess = pkgScripts.inner.values.all();
      const count = Math.min(bytess.length, pkgScriptsBytess.length);
      for (let i = 0; i < count; i++) {
        const key = bytess[i];
        ownedScripts.put(key, kept(pkgScriptsBytess[i]));
        resultUnwrapOrOom_UnitAllocError(true);
      }
      const runInBun = ctx.debug.runInBun;
      const pkgPathEnv = pinned(runCommandPathForRun(thisTranspiler.env!, package_.dir, null, package_.dir, runInBun));
      const pkgName = package_.displayName(resolveRoot);
      matchedPackages.push(new MatchedPackage(pkgName, kept(package_.dir), ownedScripts, pkgPathEnv.bytes()));
    }
    // Phase 2: Sort by package name, then by path as tiebreaker for deterministic ordering
    sortSliceBy(matchedPackages.all(), (a, b) => {
      const nameOrder = orderOfBytes(a.name, b.name);
      if (nameOrder !== 0) return nameOrder;
      return orderOfBytes(a.dirpath, b.dirpath);
    });
    // Phase 3: Build configs from sorted packages
    for (const pkg of matchedPackages.all()) {
      for (const rawName of scriptNames.all()) {
        if (containsChar(rawName, ch("*"))) {
          // Glob: expand against this package's scripts
          const matches = pinned(new Vec<Bytes>());
          for (const key of pkg.scripts.inner.getKeys()) if (matchesGlob(rawName, key)) matches.push(key);
          sortSliceBy<Bytes>(matches.all(), (a, b) => orderOfBytes(a, b));
          for (const matchedName of matches.all()) addScriptConfigs(configs, matchedName, pkg.scripts, pkg.dirpath, pkg.path, pkg.name);
        } else if (pkg.scripts.get(rawName) !== null) {
          addScriptConfigs(configs, rawName, pkg.scripts, pkg.dirpath, pkg.path, pkg.name);
        } else if (ctx.workspaces && !ctx.ifPresent) {
          const pkgP = pkg.name;
          printTintedTo(
            Destination.Stderr,
            c => `${c.r}${c.red}error${c.r}: Missing "${asUtf8(rawName)}" script in package "${asUtf8(pkgP)}"\n`,
          );
          exit(1);
        }
      }
    }
    if (configs.length === 0) {
      if (ctx.ifPresent) exit(0);
      const names = mappedList<Bytes, Bytes>(scriptNames.all(), item => item);
      selected.errorScriptNotFound(ctx, quotePatterns(names.all()).bytes());
    }
  } else {
    // Single-package mode: use the root package.json
    const runInBun = ctx.debug.runInBun;
    const pathEnv = pinned(runCommandPathForRun(thisTranspiler.env!, NOTHING, null, cwd, runInBun));
    // Load package.json scripts
    const info = caught(() => thisTranspiler.resolver.readDirInfo(cwd), ThrownResolverErrorError);
    if (!(!(info instanceof ThrownResolverErrorError) && info !== null)) {
      const p = quote(cwd);
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: Failed to read the directory ${displayed(p)}\n`);
      exit(1);
    }
    const packageJson = info.get<Pinned<DirInfo>>().enclosingPackageJson;
    const scriptsMap = packageJson !== null ? packageJson.scripts : null;
    for (const rawName of scriptNames.all()) {
      // Check if this is a glob pattern
      if (containsChar(rawName, ch("*"))) {
        if (scriptsMap !== null) {
          // Collect matching script names
          const matches = pinned(new Vec<Bytes>());
          for (const key of scriptsMap.inner.getKeys()) if (matchesGlob(rawName, key)) matches.push(key);
          // Sort alphabetically
          sortSliceBy<Bytes>(matches.all(), (a, b) => orderOfBytes(a, b));
          if (matches.length === 0) {
            printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: No scripts match pattern "${asUtf8(rawName)}"\n`);
            exit(1);
          }
          for (const matchedName of matches.all()) addScriptConfigs(configs, matchedName, scriptsMap, cwd, pathEnv.bytes(), null);
        } else {
          printTintedTo(
            Destination.Stderr,
            c => `${c.r}${c.red}error${c.r}: Cannot use glob pattern "${asUtf8(rawName)}" without package.json scripts\n`,
          );
          exit(1);
        }
      } else {
        addScriptConfigs(configs, rawName, scriptsMap, cwd, pathEnv.bytes(), null);
      }
    }
  }
  if (configs.length === 0) {
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: No scripts to run\n`);
    exit(1);
  }
  // Compute max label width
  let maxLabelLen: usize = 0;
  for (const config of configs.all()) if (config.label.length > maxLabelLen) maxLabelLen = config.label.length;
  const shared = pinned(
    new MultiRunShared(eventLoop, maxLabelLen, /* useColors */ enableAnsiColorsStderr(), /* hasExits */ false, /* hasFailure */ false),
  );
  // Initialize handles
  const handles = pinned(roomy<ProcessHandle>(configs.length));
  let handlesLives = true;
  try {
    for (const config of configs.all()) {
      handles.push(
        new ProcessHandle(
          config,
          shared,
          /* stdoutReader */ PipeReader.new(shared, config, false),
          /* stderrReader */ PipeReader.new(shared, config, true),
          /* process */ null,
          new SpawnOptions(
            /* stdin */ { kind: SpawnProcessStdioKind.Ignore },
            /* stdout */ { kind: SpawnProcessStdioKind.Buffer },
            /* stderr */ { kind: SpawnProcessStdioKind.Buffer },
            /* ipc */ null,
            /* extraFds */ [],
            kept(config.cwd),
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
          /* finished */ false,
        ),
      );
    }
    handlesLives = false;
    const state = pinned(
      new State(handles.all(), shared, /* remainingScripts */ 0, shellBin, /* aborted */ false, ctx.noExitOnError, ctx.sequential, envPtr),
    );
    try {
      state.start(0);
      if (!ctx.sequential) {
        const end = configs.length;
        for (let index = 1; index < end; index++) if (configs.room[index].group !== configs.room[index - 1].group) state.start(index);
      }
      install();
      for (;;) {
        state.finishExited();
        if (state.isDone()) break;
        if (Ordered.load(SHOULD_ABORT, 0) && !state.aborted) state.abort();
        eventLoop.tickOnce(null);
      }
      const status = state.finalize();
      return exit(status);
    } finally {
      state.dropSelf();
    }
  } finally {
    if (handlesLives) {
      for (const handle of handles.all()) handle.dropSelf();
    }
  }
}

class MatchedPackage implements Value {
  constructor(
    readonly name: Bytes,
    readonly dirpath: Bytes,
    readonly scripts: Pinned<StringArrayHashMap<Bytes>>,
    readonly path: Bytes,
  ) {}
}

function hasRunnableExtension(name: Bytes): boolean {
  const ext = extension(name);
  const loader = defaultLoadersGet(ext);
  if (loader === null) return false;
  return loaderCanBeRunByBun(loader);
}
