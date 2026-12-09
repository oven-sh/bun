"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefix, trimAsciiEnd } from "../../rust/buf.ts";
import { type Bytes, bytesNear, cut, endsWithText, isSame, isText, kept } from "../../rust/bytes.ts";
import { Ref, failureOf, isSomeAnd, unreachable } from "../../rust/core.ts";
import { displayed, saturatingAddUsize } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { ThrownUsize } from "../../rust/lists.ts";
import { Vec, only, pinned, searchBy } from "../../rust/vec.ts";
import { Relaxed, ch, i64, letters, subarray, u64 } from "dough";
import { LOCKFILE_REAL_SCRIPTS_NAMES_AT_HAND, ToActiveLifecycleScriptsOfPackageManager } from "../ahead.ts";
import { type CStringList, cStrRefFromSliceWithNul, newCStrList } from "../bun-core/c-str-list.ts";
import { IS_MAC } from "../bun-core/env.ts";
import { ThrownErrorError } from "../bun-core/error.ts";
import { quote } from "../bun-core/fmt.ts";
import { LIFECYCLE_SCRIPTS, intoRaw_LifecycleScriptSubprocess, take } from "../bun-core/global.ts";
import {
  CommandArgvKind,
  Destination,
  command,
  disableBufferingScope,
  enableAnsiColorsStderr,
  errGeneric,
  printTintedTo,
} from "../bun-core/output.ts";
import {
  type SplitAnyIterator,
  containsChar,
  eqlComptime,
  hasPrefixComptime,
  immutableIndexOfChar,
  indexOfAny,
  isNonEmptyField,
  split,
  splitAny,
} from "../bun-core/string/immutable.ts";
import { type Fd, Timespec, TimespecMockMode, zBoxAsBytes, zStrFromSliceWithNul } from "../bun-core/util.ts";
import { dropLifecycleScriptSubprocess, dropPosixBufferedReader, dropProcessHandle, dropSpawnResult } from "../common/members.ts";
import { EXEC_TABLE } from "../common/tables.ts";
import {
  type InstallErrorError,
  ThrownInstallErrorError,
  errorFromErrorError,
  errorFromSpawnErrorError,
  errorFromSysErrorError,
  errorName,
} from "./error.ts";
import { CompleteState, type Installer } from "./isolated-install/installer.ts";
import { multiArrayListItemsStep, newIdGet } from "./isolated-install/store.ts";
import type { List } from "./lockfile/package/scripts.ts";
import { removePlacedPackage } from "./package-installer.ts";
import { verboseInstall } from "./package-manager.ts";
import { LogLevel, logLevelIsVerbose } from "./package-manager/package-manager-options.ts";
import type { PackageManager } from "./package-manager/process-dependency-list.ts";
import { PROGRESS_STRINGS_SCRIPT_EMOJI, setNodeName } from "./package-manager/progress-strings.ts";
import { IntrusiveField, intrusiveInsert, intrusiveRemove } from "../io/index.ts";
import { Kind } from "../io/max-buf.ts";
import { type IoEvent, Owner, PollTag } from "../io/owner.ts";
import {
  PosixBufferedReader,
  READER_FLAGS_CLOSED_WITHOUT_REPORTING,
  READER_FLAGS_MEMFD,
  READER_FLAGS_NONBLOCKING,
  READER_FLAGS_RECEIVED_EOF,
  READER_FLAGS_SOCKET,
  type ReadResult,
  ReadResultKind,
} from "../io/pipe-reader.ts";
import type { Rc } from "../model/alloc/rcs/rc.ts";
import { exit as coreExit, raiseIgnoringPanicHandlerRaw } from "../model/core.ts";
import { errorWriter, flush } from "../model/core/output.ts";
import { selfExePath } from "../model/core/util.ts";
import type { EventLoopHandle } from "../model/event-loop/any-event-loop.ts";
import { startTask } from "../model/install/isolated-install/installer.ts";
import type { Rusage } from "../model/libc/unix.ts";
import { DELIMITER, basename, dirname } from "../paths/index.ts";
import { BackRef } from "../ptr/index.ts";
import { SpawnOptions, SpawnProcessStdioKind, type SpawnResult } from "../spawn-sys/spawn-process.ts";
import { ThrownSpawnErrorError } from "../spawn/error.ts";
import { ProcessExit, ProcessExitKind } from "../spawn/index.ts";
import {
  Process,
  type ProcessHandle,
  type Status,
  StatusKind,
  cloneStatus,
  spawnProcess,
  spawnResultToProcessHandle,
} from "../spawn/process.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import type { File } from "../sys/file.ts";
import { setNonblocking } from "../sys/index.ts";
import { SIGNAL_CODE_SIGKILL, signalCodeFmt } from "../sys/signal-code.ts";

const SORTED_TABLE: Lasting<Bytes[]> = [
  letters("access"),
  letters("add"),
  letters("audit"),
  letters("autoclean"),
  letters("bin"),
  letters("cache"),
  letters("check"),
  letters("config"),
  letters("create"),
  letters("dedupe"),
  letters("dlx"),
  letters("exec"),
  letters("explain"),
  letters("generate-lock-entry"),
  letters("generateLockEntry"),
  letters("global"),
  letters("help"),
  letters("import"),
  letters("info"),
  letters("init"),
  letters("install"),
  letters("licenses"),
  letters("link"),
  letters("list"),
  letters("login"),
  letters("logout"),
  letters("node"),
  letters("npm"),
  letters("outdated"),
  letters("owner"),
  letters("pack"),
  letters("patch"),
  letters("plugin"),
  letters("policies"),
  letters("publish"),
  letters("rebuild"),
  letters("remove"),
  letters("run"),
  letters("set"),
  letters("tag"),
  letters("team"),
  letters("unlink"),
  letters("unplug"),
  letters("up"),
  letters("upgrade"),
  letters("upgrade-interactive"),
  letters("upgradeInteractive"),
  letters("version"),
  letters("versions"),
  letters("why"),
  letters("workspace"),
  letters("workspaces"),
];

const BUN_BIN_NAME: Bytes = ((): Bytes => {
  if (IS_MAC) return letters("bun-debug");
  return letters("bun");
})();

const YARN_COMMANDS_SORTED: Lasting<Bytes[]> = SORTED_TABLE;

export function bunDispatchProcessExitLifecycleScriptOnProcessExit(
  this_: LifecycleScriptSubprocess | null,
  status: Status,
  rusage: Rusage,
): void {
  lifecycleScriptSubprocessMaybeFinished(this_);
}

function yarnCommandsHas(cmd: Bytes): boolean {
  "use inline";
  return !(searchBy(YARN_COMMANDS_SORTED, x => orderOfBytes(x, cmd)) instanceof ThrownUsize);
}

/** Removes the `node_modules/.bin` entries from a `PATH`. */
export function stripBinDirs(path: Bytes): Buf {
  const result = pinned(new Buf(path.length));
  const iterator = split(path, EXEC_TABLE);
  for (let entry = iterator.iteratorNext(); entry !== null; entry = iterator.iteratorNext()) {
    const isBinDir = isText(basename(entry), ".bin") && isSomeAnd(dirname(entry), dirname2 => isText(basename(dirname2), "node_modules"));
    if (!isBinDir) {
      if (result.length !== 0) result.push(DELIMITER);
      result.add(entry);
    }
  }
  return result.moved();
}

/**
 * Look for invocations of any: `yarn run` / `yarn $cmd` / `pnpm run` /
 * `pnpm dlx` / `pnpx` / `npm run` / `npx` and replace them with `bun run`
 * / `bun x` so that lifecycle scripts re-enter Bun instead of spawning
 * another package manager.
 *
 * `#[cold]`: only reached when actually executing a package.json script /
 * lifecycle script — never on plain `bun foo.js` startup. Forcing it into
 * `.text.unlikely.*` keeps the byte-scanning loop out of the hot
 * fault-around windows the startup/dot benches page in (belt-and-suspenders
 * alongside `startup.order` regen — survives mangling-hash drift).
 */
export function replacePackageManagerRun(copyScript: Pinned<Buf>, script: Bytes): true | ThrownInstallErrorError {
  "use cold";
  let entryI: usize = 0;
  let delimiter: u8 = ch(" ");
  while (entryI < script.length) {
    const start = entryI;
    switch (script[entryI]) {
      case ch("y"):
        if (delimiter > 0) {
          const remainder = cut(script, start);
          if (hasPrefixComptime(remainder, letters("yarn "))) {
            const next = cut(remainder, 5);
            // We have yarn
            // Find the next space
            const space = immutableIndexOfChar(next, ch(" "));
            if (space !== null) {
              const yarnCmd = cut(next, 0, space);
              if (eqlComptime(yarnCmd, letters("run"))) {
                appendBunRun(copyScript);
                entryI += 8;
                continue;
              }
              // yarn npm is a yarn 2 subcommand
              if (eqlComptime(yarnCmd, letters("npm"))) {
                entryI += 9;
                copyScript.addText("yarn npm ");
                continue;
              }
              if (yarnCmd.length > 0 && yarnCmd[0] === ch("-")) {
                // Skip the rest of the command
                entryI += 5 + yarnCmd.length;
                copyScript.addShort(0x206e726179n, 5);
                copyScript.add(yarnCmd);
                continue;
              }
              // implicit yarn commands
              if (!yarnCommandsHas(yarnCmd)) {
                appendBunRun(copyScript);
                copyScript.push(ch(" "));
                copyScript.add(yarnCmd);
                entryI += 5 + yarnCmd.length;
                delimiter = 0;
                continue;
              }
            }
          }
        }
        delimiter = 0;
        break;
      case ch(" "):
        delimiter = ch(" ");
        break;
      case ch('"'):
        delimiter = ch('"');
        break;
      case ch("'"):
        delimiter = ch("'");
        break;
      case ch("n"):
        if (delimiter > 0) {
          if (hasPrefixComptime(cut(script, start), letters("npm run "))) {
            appendBunRun(copyScript);
            entryI += 8;
            const rewritten = appendNpmRunInWorkspaces(copyScript, cut(script, entryI));
            if (rewritten === 0) copyScript.push(ch(" "));
            entryI += rewritten;
            delimiter = 0;
            continue;
          }
          if (hasPrefixComptime(cut(script, start), letters("npx "))) {
            appendBunX(copyScript);
            entryI += 4;
            delimiter = 0;
            continue;
          }
        }
        delimiter = 0;
        break;
      case ch("p"):
        if (delimiter > 0) {
          if (hasPrefixComptime(cut(script, start), letters("pnpm run "))) {
            appendBunRun(copyScript);
            copyScript.push(ch(" "));
            entryI += 9;
            delimiter = 0;
            continue;
          }
          if (hasPrefixComptime(cut(script, start), letters("pnpm dlx "))) {
            appendBunX(copyScript);
            entryI += 9;
            delimiter = 0;
            continue;
          }
          if (hasPrefixComptime(cut(script, start), letters("pnpx "))) {
            appendBunX(copyScript);
            entryI += 5;
            delimiter = 0;
            continue;
          }
        }
        delimiter = 0;
        break;
      default:
        delimiter = 0;
    }
    copyScript.push(script[entryI]);
    entryI++;
  }
  return true;
}

function appendBunRun(out: Pinned<Buf>): void {
  "use inline";
  out.add(BUN_BIN_NAME);
  out.addShort(0x6e757220n, 4);
}

function appendBunX(out: Pinned<Buf>): void {
  "use inline";
  out.add(BUN_BIN_NAME);
  out.addShort(0x207820n, 3);
}

/** npm takes `-w` / `--workspaces` anywhere, `bun run` only in front. Returns the `args` consumed. */
function appendNpmRunInWorkspaces(out: Pinned<Buf>, args: Bytes): usize {
  const end = indexOfAny(args, letters(";&|\r\n")) ?? args.length;
  const command = trimAsciiEnd(cut(args, 0, end));
  if (indexOfAny(command, letters("'\"()$`\\#")) !== null) return 0;
  const flags = pinned(new Buf());
  const rest = pinned(new Buf());
  let selectsWorkspaces: boolean = false;
  const iterator: Pinned<SplitAnyIterator> = splitAny(command, letters(" \t"));
  const all = pinned(new Vec<Bytes>());
  for (let next: Bytes | null = iterator.next(); next !== null; next = iterator.next()) {
    if (!isNonEmptyField(next)) continue;
    all.push(next);
  }
  let tokens: Lasting<Bytes[]> = all.all();
  for (;;) {
    const left: Lasting<Bytes[]> = tokens;
    if (left.length > 0) tokens = subarray(left, 1);
    if (!(left.length > 0)) break;
    const token: Bytes = left[0];
    let workspace: Bytes | null;
    if (isText(token, "-w") || isText(token, "--workspace")) {
      const left: Lasting<Bytes[]> = tokens;
      if (left.length > 0) tokens = subarray(left, 1);
      workspace = left.length > 0 ? left[0] : null;
    } else {
      if (isText(token, "--workspaces") || isText(token, "--ws")) {
        selectsWorkspaces = true;
        flags.addText(" --workspaces");
        continue;
      }
      if (isText(token, "--if-present")) {
        flags.addText(" --if-present");
        continue;
      }
      if (isText(token, "--")) {
        for (const passedOn of [token] as const) {
          rest.push(ch(" "));
          rest.add(passedOn);
        }
        for (const passedOn of tokens) {
          rest.push(ch(" "));
          rest.add(passedOn);
        }
        break;
      }
      const workspace2: Bytes | null = stripPrefix(token, "--workspace=") ?? stripPrefix(token, "-w=");
      if (workspace2 !== null) {
        workspace = workspace2;
      } else {
        rest.push(ch(" "));
        rest.add(token);
        continue;
      }
    }
    // It must not be the next flag, or a word with a redirect attached to it.
    if (workspace === null) return 0;
    const workspace3: Bytes | null =
      workspace.length !== 0 && workspace[0] !== ch("-") && indexOfAny(workspace, letters("<>")) === null ? workspace : null;
    if (workspace3 === null) return 0;
    selectsWorkspaces = true;
    flags.addText(" --filter=");
    // npm also accepts the workspace's folder. `--filter` tells a path from a name by the
    // leading dot.
    if (containsChar(workspace3, ch("/"))) {
      const x = workspace3[0];
      if (!(x === 64 || x === 46 || x === 47)) flags.addShort(0x2f2en, 2);
    }
    flags.add(workspace3);
  }
  if (!selectsWorkspaces) return 0;
  out.add(flags.bytes());
  out.add(rest.bytes());
  return command.length;
}

/**
 * Without a POSIX shell, this runs `bun exec --no-env-file`. Like `sh`, it doesn't add any `.env*`
 * file to the environment.
 */
type ScriptArgv = [Bytes | null, Bytes | null, Bytes | null, Bytes | null, Bytes | null];

export function newScriptArgv(shell: Bytes | null, script: Bytes): ScriptArgv | ThrownInstallErrorError {
  const script2: Bytes | null = script;
  if (shell !== null) {
    return [shell, letters("-c"), script2, null, null];
  }
  let string_: Bytes;
  try {
    string_ = selfExePath();
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  return [string_, letters("exec"), letters("--no-env-file"), script2, null];
}

export function scriptArgvAsList(self: ScriptArgv): Lasting<(Bytes | null)[]> {
  return newCStrList([self[0], self[1], self[2], self[3], self[4]]);
}

/** A `Box` between scripts. While one runs, its process, the readers and the heap point at it. */
export class LifecycleScriptSubprocess {
  constructor(
    readonly packageName: Bytes,
    readonly scripts: Inline<Pinned<List>>,
    public currentScriptIndex: u8,
    public remainingFds: i8,
    /** `None` between scripts (`reset_polls`). */
    public process: Pinned<ProcessHandle> | null,
    readonly stdout: Inline<Pinned<PosixBufferedReader>>,
    readonly stderr: Inline<Pinned<PosixBufferedReader>>,
    /** `BackRef`, not `&'a`: the install loop holds `&mut PackageManager` while scripts run. */
    readonly manager: BackRef<PackageManager, PackageManager>,
    /**
     * Owned by this
     * struct so the `K=V\0` strings stay alive across every async
     * `spawn_next_script` for the script chain; freed with it.
     */
    readonly envp: CStringList,
    readonly shellBin: Bytes | null,
    readonly foreground: boolean,
    readonly optional: boolean,
    public startedAt: u64,
    public ctx: InstallCtx | null,
    readonly heap: Inline<Pinned<IntrusiveField>>,
  ) {}

  heapNodeHeap(): Pinned<IntrusiveField> {
    return this.heap;
  }

  less(other: LifecycleScriptSubprocess): boolean {
    return this.startedAt < other.startedAt;
  }

  getManager(): PackageManager {
    "use inline";
    // `manager` is non-null and outlives every subprocess (the
    // `PackageManager` is the singleton install-loop owner).
    return this.manager.get<PackageManager>();
  }

  scriptName(): Bytes {
    return bytesNear(LOCKFILE_REAL_SCRIPTS_NAMES_AT_HAND[this.currentScriptIndex]);
  }

  eventLoop(): EventLoopHandle {
    "use inline";
    return this.getManager().eventLoop;
  }

  /** `true` if the reader has ended. */
  noteReadResult(result: ReadResult): boolean {
    switch (result.kind) {
      case ReadResultKind.Pending:
        return false;
      case ReadResultKind.Done:
        break;
      case ReadResultKind.Err: {
        const err = result.value;
        const all = this.scriptName();
        const p3 = err.getName();
        const p2 = this.packageName;
        const errP = err.errno;
        printTintedTo(
          Destination.Stderr,
          c =>
            `${c.r}${c.red}error${c.r}: Failed to read the output of the ${c.b}${asUtf8(all)}${c.r} script of "${c.b}${asUtf8(p2)}${c.r}": ${c.b}${errP} ${asUtf8(p3)}${c.r}\n`,
        );
        flush();
        break;
      }
    }
    this.remainingFds = ((this.remainingFds - 1) << 24) >> 24;
    return true;
  }

  reader(kind: Kind): Pinned<PosixBufferedReader> {
    "use inline";
    if (kind === Kind.Stdout) return this.stdout;
    return this.stderr;
  }

  /** `true` if the reader has ended. */
  read(kind: Kind, event: IoEvent): boolean {
    this.eventLoop();
    return this.noteReadResult(this.reader(kind).read(event));
  }

  /**
   * # Safety
   * `this` is what [`Self::watch`] handed out. It may be freed.
   */
  static onIo(this_: LifecycleScriptSubprocess | null, kind: Kind, event: IoEvent): void {
    "use inline";
    if (this_!.read(kind, event)) {
      lifecycleScriptSubprocessMaybeFinished(this_);
    }
  }

  /** Re-prime a recycled reader for a fresh socket fd. */
  static resetOutputFlags(output: Pinned<PosixBufferedReader>, fd: Fd): void {
    output.updateFlags(f => {
      f.value |= READER_FLAGS_NONBLOCKING | READER_FLAGS_SOCKET;
      f.value &= ~(READER_FLAGS_MEMFD | READER_FLAGS_RECEIVED_EOF | READER_FLAGS_CLOSED_WITHOUT_REPORTING) & 0xffff;
    });
  }

  /**
   * Used to be called from multiple threads during isolated installs; now single-threaded
   * TODO: re-evaluate whether some variables still need to be atomic
   */
  static spawnNextScript(self: LifecycleScriptSubprocess, nextScriptIndex: u8): void {
    let selfLives = true;
    try {
      let was: usize = LIFECYCLE_SCRIPTS[0];
      let isDone = false;
      while (!isDone) {
        const old = Relaxed.compareExchange(LIFECYCLE_SCRIPTS, 0, was, was + 1);
        isDone = old === was;
        was = old;
      }
      // Relaxed is enough, because it's only read and written on the main thread.
      let was2: usize = ALIVE_COUNT[0];
      let isDone2 = false;
      while (!isDone2) {
        const old = Relaxed.compareExchange(ALIVE_COUNT, 0, was2, was2 + 1);
        isDone2 = old === was2;
        was2 = old;
      }
      self.currentScriptIndex = nextScriptIndex;
      const spawned = self.spawn();
      if (!(spawned instanceof ThrownInstallErrorError)) {
        selfLives = false;
        LifecycleScriptSubprocess.watch(self, spawned);
        return;
      }
      const err = spawned.error;
      self.exitWithError(err);
    } finally {
      if (selfLives) dropLifecycleScriptSubprocess(self);
    }
    unreachable();
  }

  exitWithError(err: InstallErrorError): never {
    "use inline";
    errGeneric("Failed to run script <b>{}<r>: <b>{}<r>", [asUtf8(this.scriptName()), errorName(err)]);
    this.discardPackagesWithUnfinishedScripts();
    coreExit(1);
  }

  spawn(): Pinned<SpawnResult> | ThrownInstallErrorError {
    const originalScript = this.scripts.items[this.currentScriptIndex]!;
    const copyScript = pinned(new Buf(originalScript.length + 1));
    const result = replacePackageManagerRun(copyScript, originalScript);
    if (result instanceof ThrownInstallErrorError) return result;
    copyScript.push(0);
    const combinedScript = zStrFromSliceWithNul(copyScript.bytes());
    const argv = newScriptArgv(this.shellBin, combinedScript);
    if (argv instanceof ThrownInstallErrorError) return argv;
    const logLevel = this.getManager().options.logLevel;
    const foreground = this.foreground;
    if (foreground && logLevel !== LogLevel.Silent) {
      command({ kind: CommandArgvKind.Single, value: combinedScript });
    } else {
      const scriptsNode = this.getManager().scriptsNode;
      if (scriptsNode !== null) {
        const manager = this.getManager();
        setNodeName(manager, scriptsNode, this.packageName, bytesNear(PROGRESS_STRINGS_SCRIPT_EMOJI));
        // .monotonic is okay: only hoisted installs use this, and only on the main thread.
        if (manager.finishedInstallingAt[0]) {
          manager.progress.activate(scriptsNode);
          manager.progress.refresh();
        }
      }
    }
    // The kernel kills the child when bun dies, so no script outlives the install.
    const spawnOptions = pinned(
      new SpawnOptions(
        /* stdin */ foreground ? { kind: SpawnProcessStdioKind.Inherit } : { kind: SpawnProcessStdioKind.Ignore },
        /* stdout */ logLevel === LogLevel.Silent
          ? { kind: SpawnProcessStdioKind.Ignore }
          : logLevelIsVerbose(logLevel) || foreground
            ? { kind: SpawnProcessStdioKind.Inherit }
            : { kind: SpawnProcessStdioKind.Buffer },
        /* stderr */ logLevel === LogLevel.Silent
          ? { kind: SpawnProcessStdioKind.Ignore }
          : logLevelIsVerbose(logLevel) || foreground
            ? { kind: SpawnProcessStdioKind.Inherit }
            : { kind: SpawnProcessStdioKind.Buffer },
        /* ipc */ null,
        /* extraFds */ [],
        kept(zBoxAsBytes(this.scripts.cwd)),
        /* detached */ false,
        /* uid */ null,
        /* gid */ null,
        /* argv0 */ null,
        /* stream */ false,
        /* sync */ false,
        /* canBlockEntireThreadToReduceCpuUsageInFastPath */ false,
        /* noSigpipe */ true,
        /* newProcessGroup */ false,
        /* ptySlaveFd */ -1,
        /* linuxPdeathsig */ SIGNAL_CODE_SIGKILL,
        /* cgroupFd */ null,
      ),
    );
    this.startedAt = Timespec.now(TimespecMockMode.AllowMockedTime).ns();
    // `envp` is shared by the whole chain. These two variables differ per script.
    const lifecycleEvent = pinned(concat(letters("npm_lifecycle_event="), this.scriptName(), letters("\u0000")));
    const lifecycleScript = pinned(concat(letters("npm_lifecycle_script="), originalScript, letters("\u0000")));
    const scriptEnvp = cStrRefFromSliceWithNul(lifecycleEvent.bytes());
    const scriptEnvp2 = cStrRefFromSliceWithNul(lifecycleScript.bytes());
    const envp2 = pinned(new Vec<Bytes | null>());
    envp2.add(this.envp.unterminated());
    envp2.pushAll(scriptEnvp, scriptEnvp2);
    envp2.pushAll(null);
    const envp: Lasting<(Bytes | null)[]> | null = newCStrList(envp2.all());
    try {
      let spawnResult: Pinned<SpawnResult> | ThrownSysErrorError;
      try {
        spawnResult = spawnProcess(spawnOptions, scriptArgvAsList(argv), envp);
      } catch (e) {
        if (!(e instanceof ThrownSpawnErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromSpawnErrorError(e.error));
      }
      if (spawnResult instanceof ThrownSysErrorError) throw spawnResult;
      return spawnResult;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
    }
  }

  startReaders(spawned: Pinned<SpawnResult>): void {
    const old = spawned.stdout;
    spawned.stdout = null;
    const oldStderr = spawned.stderr;
    spawned.stderr = null;
    const all: Lasting<[Kind, Pinned<File> | null][]> = [
      [Kind.Stdout, old],
      [Kind.Stderr, oldStderr],
    ];
    for (const [kind, stdio] of all) {
      let stdioLives = true;
      try {
        if (stdio === null) continue;
        stdioLives = false;
        let stdioLives2 = true;
        try {
          if (spawned.memfds[kind + 1]) {
            const reader = this.reader(kind);
            stdioLives2 = false;
            reader.startMemfd(stdio);
            continue;
          }
          failureOf(() => setNonblocking(stdio.handle), ThrownSysErrorError);
          this.remainingFds = ((this.remainingFds + 1) << 24) >> 24;
          LifecycleScriptSubprocess.resetOutputFlags(this.reader(kind), stdio.handle);
          this.eventLoop();
          let readResult: ReadResult | ThrownSysErrorError;
          try {
            const reader = this.reader(kind);
            stdioLives2 = false;
            readResult = reader.startExclusivePipe(stdio);
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            readResult = e;
          }
          if (!(readResult instanceof ThrownSysErrorError)) {
            this.noteReadResult(readResult);
          } else {
            const err = readResult.error;
            this.exitWithError(errorFromSysErrorError(err));
          }
        } finally {
          if (stdioLives2) stdio.drop();
        }
      } finally {
        if (stdioLives) {
          if (stdio !== null) stdio.drop();
        }
      }
    }
  }

  /** Leaves `self` to the process and the readers until [`Self::maybe_finished`]. */
  static watch(self: LifecycleScriptSubprocess, spawned: Pinned<SpawnResult>): void {
    let selfLives = true;
    try {
      let spawnedLives = true;
      try {
        selfLives = false;
        const this_ = intoRaw_LifecycleScriptSubprocess(self);
        for (const kind of [Kind.Stdout, Kind.Stderr] as const) {
          const owner = Owner.withKind(PollTag.LifecycleScript, kind, this_);
          this_!.reader(kind).setOwner(owner);
        }
        const packagemanager = this_!.manager.get<PackageManager>();
        intrusiveInsert(new ToActiveLifecycleScriptsOfPackageManager(packagemanager), this_);
        this_!.startReaders(spawned);
        const eventLoop = this_!.eventLoop();
        spawnedLives = false;
        this_!.process = spawnResultToProcessHandle(spawned, eventLoop);
        const process = this_!.process;
        process.value.value.setExitHandler(ProcessExit.new<LifecycleScriptSubprocess>(ProcessExitKind.LifecycleScript, this_));
        const rusage: Gc<Ref<i64>> = new Ref<i64>(0n);
        const exit = Process.watchOrExit(process.value, rusage);
        if (exit !== null) {
          exit.dispatch(rusage.value);
          return;
        }
        return;
      } finally {
        if (spawnedLives) dropSpawnResult(spawned);
      }
    } finally {
      if (selfLives) dropLifecycleScriptSubprocess(self);
    }
  }

  printOutput(): void {
    if (!logLevelIsVerbose(this.getManager().options.logLevel)) {
      // Reuse the memory
      // Reshaped for borrowck — evaluate
      // the stderr-capacity check first (immutable), then take the
      // disjoint `stdout` mutable borrow, so `core::mem::take` only fires
      // when all three clauses
      // (`stdout.len==0 && stdout.cap>0 && stderr.buffer().cap==0`)
      // hold — otherwise stdout's buffer is left
      // in place for the `stdout.items.len +| stderr.items.len` check.
      if (this.stderr.getBuffer().room.length === 0) {
        const stdout = this.stdout.finalBuffer();
        if (stdout.length === 0 && stdout.room.length > 0) {
          const buf = pinned(stdout.taken());
          this.stderr.getBuffer().become(buf);
        }
      }
      const stdoutLen = this.stdout.finalBuffer().length;
      const stderrLen = this.stderr.finalBuffer().length;
      if (saturatingAddUsize(stdoutLen, stderrLen) === 0) return;
      using unbuffered = disableBufferingScope();
      flush();
      if (stdoutLen > 0) {
        const stdout = this.stdout.finalBuffer();
        // Write the raw bytes. Formatting them would replace invalid UTF-8 with U+FFFD.
        let result: true | ThrownErrorError;
        try {
          errorWriter().writeAll(stdout.bytes());
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          result = e;
        }
        let result2: true | ThrownErrorError;
        try {
          errorWriter().writeAll(letters("\n"));
          result2 = true;
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          result2 = e;
        }
        stdout.length = 0;
      }
      if (stderrLen > 0) {
        const stderr = this.stderr.finalBuffer();
        let result: true | ThrownErrorError;
        try {
          errorWriter().writeAll(stderr.bytes());
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          result = e;
        }
        let result2: true | ThrownErrorError;
        try {
          errorWriter().writeAll(letters("\n"));
          result2 = true;
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          result2 = e;
        }
        stderr.length = 0;
      }
    }
  }

  static handleExit(self: LifecycleScriptSubprocess, status: Status): void {
    let selfLives = true;
    try {
      // Relaxed is enough, because it's only read and written on the main thread.
      let was: usize = ALIVE_COUNT[0];
      let isDone = false;
      while (!isDone) {
        const old = Relaxed.compareExchange(ALIVE_COUNT, 0, was, was - 1);
        isDone = old === was;
        was = old;
      }
      switch (status.kind) {
        case StatusKind.Exited: {
          const exit = status.value;
          if (exit.code > 0) {
            if (self.optional) {
              self.discardFailedOptionalPackage();
              return;
            }
            self.printOutput();
            const p = self.scriptName();
            const p2 = self.packageName;
            const exitP = exit.code;
            printTintedTo(
              Destination.Stderr,
              c =>
                `${c.r}${c.red}error${c.r}${c.d}:${c.r} ${c.b}${asUtf8(p)}${c.r} script from "${c.b}${asUtf8(p2)}${c.r}" exited with ${exitP}${c.r}\n`,
            );
            // Git dependencies are the only dependencies whose `prepare` scripts run.
            if (self.scripts.isDependency && endsWithText(self.scriptName(), "prepare")) {
              printTintedTo(
                Destination.Stderr,
                c => `${c.blue}note${c.r}${c.d}:${c.r} devDependencies of a git dependency are not installed before its prepare scripts\n`,
              );
            }
            self.discardPackagesWithUnfinishedScripts();
            selfLives = false;
            dropLifecycleScriptSubprocess(self);
            flush();
            coreExit(exit.code);
          }
          if (!self.foreground) {
            const scriptsNode = self.getManager().scriptsNode;
            if (scriptsNode !== null) {
              const progress = self.getManager().progress;
              // .monotonic is okay because because this value is only used by hoisted
              // installs, which only use this type on the main thread.
              const packagemanager = self.getManager();
              if (packagemanager.finishedInstallingAt[0]) {
                progress.completeOne(scriptsNode);
              } else {
                // As `complete_one`, but it is not shown yet.
                const node = progress.node(scriptsNode);
                node.completedItems += 1;
              }
            }
          }
          const installCtx = self.ctx;
          const installer = installCtx !== null ? installCtxIsolated(installCtx) : null;
          if (installer !== null) {
            const [entryId, installer2] = installer;
            // preinstall
            if (self.currentScriptIndex === 0) {
              const at = newIdGet(entryId);
              const previousStep = Relaxed.exchange(multiArrayListItemsStep(installer2.store.entries), at, 5);
              startTask(installer2, entryId);
              return;
            }
          }
          const from = self.currentScriptIndex + 1;
          for (let newScriptIndex = from; newScriptIndex < 6; newScriptIndex++) {
            if (self.scripts.items[newScriptIndex] !== null) {
              self.resetPolls();
              selfLives = false;
              LifecycleScriptSubprocess.spawnNextScript(self, newScriptIndex);
              return;
            }
          }
          if (verboseInstall()) {
            const p = quote(self.packageName);
            printTintedTo(Destination.Stderr, c => `${c.r}${c.d}[Scripts]${c.r} Finished scripts for ${c.b}${displayed(p)}${c.r}\n`);
          }
          const ctx = self.ctx;
          const installer2 = ctx !== null ? installCtxIsolated(ctx) : null;
          if (installer2 !== null) {
            const [entryId, installer] = installer2;
            const at = newIdGet(entryId);
            const previousStep = Relaxed.exchange(multiArrayListItemsStep(installer.store.entries), at, 7);
            installer.onTaskComplete(entryId, CompleteState.Success);
          }
          // the last script finished
          self.forgetUnfinishedScripts();
          return;
        }
        case StatusKind.Signaled: {
          const signal = status.value;
          self.printOutput();
          const all = self.scriptName();
          const p = signalCodeFmt(signal, enableAnsiColorsStderr());
          const p3 = self.packageName;
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.r}${c.red}error${c.r}${c.d}:${c.r} ${c.b}${asUtf8(all)}${c.r} script from "${c.b}${asUtf8(p3)}${c.r}" terminated by ${displayed(p)}${c.r}\n`,
          );
          self.discardPackagesWithUnfinishedScripts();
          raiseIgnoringPanicHandlerRaw(signal);
        }
        case StatusKind.Err: {
          const err = status.value;
          if (self.optional) {
            self.discardFailedOptionalPackage();
            return;
          }
          const p = self.scriptName();
          const p2 = self.packageName;
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.r}${c.red}error${c.r}: Failed to run the ${c.b}${asUtf8(p)}${c.r} script of "${c.b}${asUtf8(p2)}${c.r}":\n${displayed(err)}\n`,
          );
          self.discardPackagesWithUnfinishedScripts();
          selfLives = false;
          dropLifecycleScriptSubprocess(self);
          flush();
          coreExit(1);
        }
        default:
          unreachable();
      }
    } finally {
      if (selfLives) dropLifecycleScriptSubprocess(self);
    }
  }

  resetPolls(): void {
    const old = this.process;
    if (old !== null) dropProcessHandle(old);
    this.process = null;
    const next = PosixBufferedReader.init();
    dropPosixBufferedReader(this.stdout);
    this.stdout.become(next);
    const nextInit = PosixBufferedReader.init();
    dropPosixBufferedReader(this.stderr);
    this.stderr.become(nextInit);
  }

  forgetUnfinishedScripts(): void {
    const ctx = this.ctx;
    if (ctx !== null && ctx.kind === InstallCtxKind.Hoisted) {
      const treeId = ctx.treeId;
      ctx.unfinished.it.value.retain(([tree, folderName]) => {
        return tree !== treeId || !isSame(folderName, this.packageName);
      });
    }
  }

  /**
   * Both linkers treat a package that's at its final path as installed. Removing these packages
   * makes the next install run their scripts.
   */
  discardPackagesWithUnfinishedScripts(): void {
    flush();
    const ctx = this.ctx;
    if (ctx !== null && ctx.kind === InstallCtxKind.Hoisted) {
      const all = ctx.unfinished.it.value.all();
      for (const [treeId, folderName] of all) {
        removePlacedPackage(this.getManager().lockfile, treeId, folderName);
      }
      return;
    }
    const installCtx = this.ctx;
    const installer = installCtx !== null ? installCtxIsolated(installCtx) : null;
    if (installer !== null) {
      const [entryId, installer2] = installer;
      installer2.discardEntriesWithUnfinishedScripts(entryId);
    }
  }

  discardFailedOptionalPackage(): void {
    this.forgetUnfinishedScripts();
    const ctx = this.ctx;
    this.ctx = null;
    let deleted: boolean;
    if (ctx !== null && ctx.kind === InstallCtxKind.Hoisted) {
      const treeId = ctx.treeId;
      removePlacedPackage(this.getManager().lockfile, treeId, this.packageName);
      deleted = true;
    } else if (ctx !== null) {
      const installer = installCtxIsolated(ctx);
      deleted = installer !== null && installer[1].leaveOutEntry(installer[0]);
    } else {
      deleted = false;
    }
    if (logLevelIsVerbose(this.getManager().options.logLevel)) {
      const p = deleted ? "deleting" : "skipping";
      const all = this.scriptName();
      const p2 = this.packageName;
      printTintedTo(
        Destination.Stderr,
        c => `${c.yellow}warn${c.r}${c.d}:${c.r} ${p} optional dependency '${asUtf8(p2)}' due to failed '${asUtf8(all)}' script\n`,
      );
      flush();
    }
  }

  static spawnPackageScripts(
    manager: PackageManager,
    list: Pinned<List>,
    envp: CStringList,
    shellBin: Bytes | null,
    optional: boolean,
    logLevel: LogLevel,
    foreground: boolean,
    ctx: InstallCtx | null,
  ): void {
    const packageName = kept(list.packageName);
    // defaults:
    const manager2 = BackRef.new(manager);
    const stdout = PosixBufferedReader.init();
    const stderr = PosixBufferedReader.init();
    const heap = IntrusiveField.default();
    const lss = new LifecycleScriptSubprocess(
      packageName,
      /* scripts */ list.moved(),
      /* currentScriptIndex */ 0,
      /* remainingFds */ 0,
      /* process */ null,
      stdout.moved(),
      stderr.moved(),
      manager2,
      envp,
      shellBin,
      foreground,
      optional,
      /* startedAt */ 0n,
      ctx,
      heap.moved(),
    );
    let lssLives = true;
    try {
      if (logLevelIsVerbose(logLevel)) {
        const p = lss.scripts.packageName;
        printTintedTo(Destination.Stderr, c => `${c.d}[Scripts]${c.r} Starting scripts for ${c.b}"${asUtf8(p)}"${c.r}\n`);
      }
      lss.incrementPendingScriptTasks();
      const firstIndex = lss.scripts.firstIndex;
      lssLives = false;
      LifecycleScriptSubprocess.spawnNextScript(lss, firstIndex);
      return;
    } finally {
      if (lssLives) dropLifecycleScriptSubprocess(lss);
    }
  }

  incrementPendingScriptTasks(): void {
    "use inline";
    // .monotonic is okay because this is just used for progress. Other threads
    // don't rely on side effects of tasks based on this value. (And in the case
    // of hoisted installs it's single-threaded.)
    const packagemanager = this.getManager();
    const old = Relaxed.add(packagemanager.pendingLifecycleScriptTasksAt, 0, 1);
  }

  dropSelf(): void {
    "use inline";
    // .monotonic is okay because this is just used for progress (see
    // `increment_pending_script_tasks`).
    const packagemanager = this.getManager();
    const old = Relaxed.sub(packagemanager.pendingLifecycleScriptTasksAt, 0, 1);
  }
}

/**
 * The linker, not the script's cwd, determines what gets removed when an optional dependency's
 * script fails.
 */
export const enum InstallCtxKind {
  Isolated,
  /** The package is `node_modules/<package_name>` of this tree. */
  Hoisted,
}
export type InstallCtx =
  | { readonly kind: InstallCtxKind.Isolated; readonly entryId: u32; readonly installer: Installer | null }
  | {
      readonly kind: InstallCtxKind.Hoisted;
      readonly treeId: u32;
      readonly unfinished: Pinned<Rc<Pinned<Vec<[u32, Bytes]>>, Pinned<Vec<[u32, Bytes]>>>>;
    };

/**
 * BACKREF accessor — single `unsafe` deref for the set-once `installer`
 * pointer so call sites in `handle_exit` are safe.
 *
 * SAFETY (encapsulated): `installer` is non-null and outlives every
 * `LifecycleScriptSubprocess` (the `Installer` owns the script-spawn
 * loop). Exit-handler callbacks run single-threaded on the main install
 * loop, so no other `&`/`&mut Installer` overlaps the returned borrow.
 */
function installCtxIsolated(self: InstallCtx): [u32, Installer] | null {
  "use inline";
  if (self.kind !== InstallCtxKind.Isolated) return null;
  return [self.entryId, self.installer!];
}

export const ALIVE_COUNT: Lasting<usize[]> = only<usize>(0);

/**
 * # Safety
 * `this` is what [`Self::watch`] handed out. It may be freed.
 */
function lifecycleScriptSubprocessMaybeFinished(this_: LifecycleScriptSubprocess | null): void {
  "use tool";
  if (this_!.remainingFds !== 0) return;
  const process2 = this_!.process;
  const status2: Status | null = process2 !== null ? process2.value.value.getStatus() : null;
  if (status2 === null) return;
  const status = cloneStatus(status2);
  const packagemanager = this_!.manager.get<PackageManager>();
  intrusiveRemove(new ToActiveLifecycleScriptsOfPackageManager(packagemanager), this_);
  const this2 = take<LifecycleScriptSubprocess>(this_);
  LifecycleScriptSubprocess.handleExit(this2, status);
}
