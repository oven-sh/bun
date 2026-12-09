"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, twoBytes, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, isSame, isText, kept, startsWith } from "../../rust/bytes.ts";
import { Ref, caught, failureOf, holdsFor, unreachable } from "../../rust/core.ts";
import { displayed, formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { ThrownUsize, positionFrom } from "../../rust/lists.ts";
import { type Aim, Ptr, ToPlace, untilNul } from "../../rust/pointers.ts";
import { Records } from "../../rust/records.ts";
import { Vec, pinned, reversePart, roomy, searchBy, sortPart, vecOf } from "../../rust/vec.ts";
import { Relaxed, ch, i64, letters } from "dough";
import { LOC_EMPTY, Log, Source } from "../ast/index.ts";
import { trim } from "../bun-alloc/index.ts";
import { newCStrList } from "../bun-core/c-str-list.ts";
import { ThrownErrorError } from "../bun-core/error.ts";
import {
  escapeControlCharsFmt_BStr,
  escapeControlCharsFmt_RedactedBStr,
  escapeControlCharsMultilineFmt_RedactedBStr,
  forTerminal,
  hexIntLower,
} from "../bun-core/fmt.ts";
import { GIT_DEPENDENCIES } from "../bun-core/global.ts";
import { Destination, enableColorFor, printTintedTo, printTo } from "../bun-core/output.ts";
import { contains, containsChar, immutableLastIndexOfChar, split, splitOnceChar } from "../bun-core/string/immutable.ts";
import {
  type Fd,
  FileKind,
  getThreadCount,
  kindFromMode,
  zBoxAsBytes,
  zBoxAsZstr,
  zBoxFromBytes,
  zStrFromSliceWithNul,
} from "../bun-core/util.ts";
import {
  dropCacheStaging,
  dropGitRunnerStep,
  dropProcessHandle,
  dropSpawnResult,
  dropTmpfileZStrDir,
  dropUnfinishedEntry,
} from "../common/members.ts";
import { ThrownNulError } from "../common/records.ts";
import { ownDrop_3 } from "../common/traits.ts";
import { SystemErrno, ThrownSystemErrno } from "../errno/linux-errno.ts";
import {
  ThrownRenameError,
  newUnfinishedEntry,
  stagedEntryPublishAndOpen,
  unfinishedEntryFinish,
  unfinishedEntryName,
  unfinishedEntryParent,
} from "./cache-publish.ts";
import {
  ErrorKind,
  type InstallErrorError,
  ThrownInstallErrorError,
  errorFromSpawnErrorError,
  errorFromSysErrorError,
  errorFromSystemErrno,
} from "./error.ts";
import { ExtractData, ExtractDataJson } from "./index.ts";
import { Integrity } from "./integrity.ts";
import { dropFinalize } from "./members.ts";
import { INBOX, THREAD_POOL } from "./package-manager.ts";
import {
  type GitCheckoutRequest,
  type GitCloneRequest,
  type Id,
  type Job,
  JobKind,
  Status as InstallPackageManagerTaskStatus,
  type Task,
  idForGitClone,
  withDataOfJob,
} from "./package-manager-task.ts";
import {
  type CacheDirectory,
  cacheDirectoryIfOpen,
  cachedGitFolderNamePrint,
  packageManagerGetCacheDirectory,
} from "./package-manager/package-manager-directories.ts";
import { OfflineMode, logLevelIsSilent } from "./package-manager/package-manager-options.ts";
import type { PackageManager } from "./package-manager/process-dependency-list.ts";
import { incrementPendingTasks, isNetworkTaskRequired } from "./package-manager/run-tasks.ts";
import { GIT_ENV_CONFIG_QUERY, GitEnv, isSafeResolvedTag, repositoryTryHttps, repositoryTrySsh } from "./repository.ts";
import { Kind } from "../io/max-buf.ts";
import { type IoEvent, Owner, PollTag } from "../io/owner.ts";
import { PosixBufferedReader, READER_FLAGS_NONBLOCKING, READER_FLAGS_SOCKET, type ReadResult, ReadResultKind } from "../io/pipe-reader.ts";
import { newCString, newCString_VecU8 } from "../model/alloc/ffi/c-str.ts";
import { errorWriter, flush } from "../model/core/output.ts";
import { fastRandom } from "../model/core/util.ts";
import type { EventLoopHandle } from "../model/event-loop/any-event-loop.ts";
import { wake } from "../model/install/package-manager-real.ts";
import { intoBatch } from "../model/install/package-manager-task.ts";
import type { Rusage } from "../model/libc/unix.ts";
import type { Stat } from "../model/libc/unix/linux-like/linux.ts";
import { borrow as sysDirBorrow } from "../model/sys/dir.ts";
import { borrow as sysFileBorrow } from "../model/sys/file.ts";
import { threadPoolSchedule } from "../model/threading/thread-pool.ts";
import { unboundedQueuePush } from "../model/threading/unbounded-queue.ts";
import { ThrownParsersErrorError } from "../parsers/error.ts";
import { parsedJsonParsePackageJson } from "../parsers/json.ts";
import { FileSystem as PathsFileSystem } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import {
  BackRef,
  RefPtr,
  deref,
  destroy_GitSubprocess,
  newJsCell,
  newJsCell2,
  newJsCell_GitRunnerStep,
  uniqueFromRaw,
  uniqueIntoRaw,
} from "../ptr/index.ts";
import { FileSystem as ResolverFileSystem, dirnameStoreAppend } from "../resolver/index.ts";
import { SpawnOptions, SpawnProcessStdioKind, type SpawnResult } from "../spawn-sys/spawn-process.ts";
import { ThrownSpawnErrorError } from "../spawn/error.ts";
import { ProcessExitKind } from "../spawn/index.ts";
import {
  Process,
  type ProcessHandle,
  type Status as SpawnProcessStatus,
  StatusKind,
  spawnProcess,
  spawnResultToProcessHandle,
} from "../spawn/process.ts";
import type { Dir } from "../sys/dir.ts";
import { SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import {
  CREAT,
  EXCL,
  NOFOLLOW,
  O_CLOEXEC,
  RDONLY,
  type RemoveOnDrop,
  TAG_open,
  TRUNC,
  Tmpfile,
  WRONLY,
  copyFile,
  existsAt,
  existsAtType,
  iterateDir,
  lstatat,
  setNonblocking,
  unlinkat,
} from "../sys/index.ts";
import { SIGNAL_CODE_SIGKILL } from "../sys/signal-code.ts";

const SPAWN_WITH_TABLE: Lasting<Bytes[]> = [
  letters("-c"),
  letters("core.hooksPath=/dev/null"),
  letters("-c"),
  letters("submodule.recurse=false"),
];

class ToRefCountOfGitSubprocess extends Ptr<u32> {
  constructor(private readonly it: GitSubprocess) {
    super();
  }

  get(): u32 {
    return this.it.refCount;
  }

  set(x: u32): void {
    this.it.refCount = x;
  }
}

/** Queues a git task; it counts as pending from now on. */
export function enqueueGitTask(self: PackageManager, task: Task): void {
  "use inline";
  incrementPendingTasks(self, 1);
  self.gitTasks.all.push(task);
}

/** Called from `scheduleTasks`; a finished task does not start the next one itself. */
export function startGitTasks(self: PackageManager): void {
  const max = getThreadCount();
  while (self.runningGitTasksAt[0] < max) {
    // The first task works out the environment that every git task shares. No other task
    // starts until that is done.
    if (!hasGitEnv(self) && self.runningGitTasksAt[0] > 0) break;
    const task = self.gitTasks.popFrontVec();
    if (task === null) break;
    GitSubprocess.start(self, task);
  }
}

const GIT_SUBPROCESS_KIND: ProcessExitKind = ProcessExitKind.InstallGit;

export function bunDispatchProcessExitInstallGitOnProcessExit(
  this_: GitSubprocess | null,
  status: SpawnProcessStatus,
  rusage: Rusage,
): void {
  const made = RefPtr.initRef(this_, GitSubprocess);
  try {
    GitSubprocess.onProcessExit(made, status, rusage);
    return;
  } finally {
    made.drop(GitSubprocess);
  }
}

function hasGitEnv(self: PackageManager): boolean {
  "use inline";
  const gitEnv = self.gitEnv;
  return gitEnv !== null && gitEnv.isSettled;
}

/** The command the running child is. */
export const enum StepKind {
  /** `git` with `GitEnv.CONFIG_QUERY`. The first task runs it before its own commands. */
  Config,
  /** `git fetch <url>` in this cached bare repository (clone task). */
  Fetch,
  /**
   * `git clone --bare <url> <tmp>` (clone task). `replaces` is true when the new clone takes
   * the place of a cached clone that git cannot use.
   */
  Clone,
  /** `git log -1 <committish>` (commit task). */
  Log,
  /**
   * `git ls-tree -r -z <resolved>` in the bare repository (checkout task). Holds the
   * `--git-dir=<path>` argument that names that repository.
   */
  ListTree,
  /**
   * `git restore --source=<resolved>` from the bare repository into `<tmp>` (checkout task).
   * Holds the output of the `ListTree` step.
   */
  Checkout,
}
export type Step =
  | { readonly kind: StepKind.Config }
  | { readonly kind: StepKind.Fetch; readonly repo: Pinned<Dir>; readonly url: Pinned<Buf>; readonly isRetry: boolean }
  | { readonly kind: StepKind.Clone; readonly url: Pinned<Buf>; readonly replaces: boolean }
  | { readonly kind: StepKind.Log }
  | { readonly kind: StepKind.ListTree; readonly value: Pinned<Buf> }
  | { readonly kind: StepKind.Checkout; readonly value: Pinned<Buf> };

/** The filesystem tail of a clone or checkout task; `Task.callback` runs it on a pool worker. */
export const enum FinalizeKind {
  /** The bare repository exists (a cache hit, or `git fetch` refreshed it). */
  Repo,
  /** A fresh bare clone to move into the cache, its URL, and the `replaces` of `Step.Clone`. */
  PublishRepo,
  /** The result of `readPackageJsonIn` for a checkout that is already in the cache. */
  CachedCheckout,
  /** A fresh checkout, to strip and move into the cache. */
  PublishCheckout,
  Failed,
}
export type Finalize =
  | { readonly kind: FinalizeKind.Repo }
  | { readonly kind: FinalizeKind.PublishRepo; readonly first: CacheStaging; readonly second: Pinned<Buf>; readonly third: boolean }
  | { readonly kind: FinalizeKind.CachedCheckout; readonly value: Pinned<Buf> | ThrownSysErrorError }
  | { readonly kind: FinalizeKind.PublishCheckout; readonly first: CacheStaging; readonly second: Pinned<Buf> }
  | { readonly kind: FinalizeKind.Failed; readonly staging: CacheStaging | null; readonly err: InstallErrorError };

/** Completes `task` from its `gitFinalize`. Thread-pool side. */
export function finalizeRun(task: Task): void {
  const old = task.gitFinalize;
  task.gitFinalize = null;
  const finalize = old!;
  const { log, job: x } = task;
  let result: true | ThrownInstallErrorError;
  if (finalize.kind === FinalizeKind.Repo && x.kind === JobKind.GitClone) {
    const rest: [Finalize, Aim<Job>] = [
      finalize,
      new ToPlace<Job>(
        () => x,
        job => {
          task.job = job;
        },
      ),
    ];
    try {
      result = true;
    } finally {
      dropFinalize(rest[0]);
    }
  } else if (finalize.kind === FinalizeKind.PublishRepo && x.kind === JobKind.GitClone) {
    const { first: staging, second: url, third: replaces } = finalize;
    const request = x.request;
    let stagingLives = true;
    try {
      const id = task.id;
      stagingLives = false;
      result = finishClone(id, request, log, staging, url.bytes(), replaces);
    } finally {
      if (stagingLives) dropCacheStaging(staging);
    }
  } else if (finalize.kind === FinalizeKind.CachedCheckout && x.kind === JobKind.GitCheckout) {
    const json = finalize.value;
    const request = x.request;
    let data = x.data;
    const rest: [Finalize, Aim<Job>] = [
      finalize,
      new ToPlace<Job>(
        () => x,
        job => {
          task.job = job;
        },
      ),
    ];
    try {
      const read = readPackageJson(request, log, json);
      let e: ThrownInstallErrorError;
      if (read instanceof ThrownInstallErrorError) {
        e = read;
        result = e;
      } else {
        data = read as Pinned<ExtractData> | null;
        task.job = withDataOfJob(task.job, data);
        result = true;
      }
    } finally {
      dropFinalize(rest[0]);
    }
  } else if (finalize.kind === FinalizeKind.PublishCheckout && x.kind === JobKind.GitCheckout) {
    const { first: staging, second: tree } = finalize;
    const request = x.request;
    let data = x.data;
    const read = finishCheckout(request, log, staging, tree.bytes());
    let e: ThrownInstallErrorError;
    if (read instanceof ThrownInstallErrorError) {
      e = read;
      result = e;
    } else {
      data = read as Pinned<ExtractData> | null;
      task.job = withDataOfJob(task.job, data);
      result = true;
    }
  } else if (finalize.kind === FinalizeKind.Failed) {
    const { staging, err } = finalize;
    if (staging !== null) dropCacheStaging(staging);
    result = new ThrownInstallErrorError(err);
  } else {
    const rest: [Finalize, Aim<Job>] = [
      finalize,
      new ToPlace<Job>(
        () => x,
        job => {
          task.job = job;
        },
      ),
    ];
    try {
      unreachable();
    } finally {
      dropFinalize(rest[0]);
    }
    unreachable();
  }
  task.status = !(result instanceof ThrownInstallErrorError)
    ? InstallPackageManagerTaskStatus.Success
    : InstallPackageManagerTaskStatus.Fail;
  let e: ThrownInstallErrorError;
  let err: InstallErrorError | null;
  if (result instanceof ThrownInstallErrorError) {
    e = result;
    err = e.error;
  } else {
    err = null;
  }
  task.err = err;
}

/** Strips the fresh checkout in `staging`, moves it into the cache, and reads its `package.json`. */
function finishCheckout(
  req: Pinned<GitCheckoutRequest>,
  log: Log,
  staging: CacheStaging,
  tree: Bytes,
): Pinned<ExtractData> | ThrownInstallErrorError {
  let stagingLives = true;
  try {
    const { name, resolved } = req;
    let dir: Pinned<Dir>;
    try {
      dir = sysDirBorrow(unfinishedEntryParent(staging.entry)).openAt(unfinishedEntryName(staging.entry));
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
    }
    let xLives = true;
    try {
      let result: true | ThrownSysErrorError;
      try {
        dir.deleteTree(letters(".git"));
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      // `.bun-tag` is the cache-hit marker; a checked-in one is replaced.
      let result2: true | ThrownSysErrorError;
      try {
        dir.deleteTree(letters(".bun-tag"));
        result2 = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result2 = e;
      }
      let prepared: true | ThrownStrAndSysErrorError;
      try {
        try {
          copyLinkedFiles(dir, tree);
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          throw new ThrownStrAndSysErrorError(["replacing links", e.error]);
        }
        try {
          stripNodeModules(dir);
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          throw new ThrownStrAndSysErrorError(['cleaning "node_modules"', e.error]);
        }
        try {
          const openat = pinned(
            File.openat(dir.fd, zStrFromSliceWithNul(letters(".bun-tag\u0000")), WRONLY | CREAT | EXCL | NOFOLLOW, 436),
          );
          const f = (f2: Pinned<File>): void => {
            try {
              f2.writeAll(resolved);
              return;
            } finally {
              f2.drop();
            }
          };
          f(openat);
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          throw new ThrownStrAndSysErrorError(['writing ".bun-tag"', e.error]);
        }
        prepared = true;
      } catch (e) {
        if (!(e instanceof ThrownStrAndSysErrorError)) throw e;
        prepared = e;
      }
      // Windows cannot rename a directory with an open handle inside it.
      xLives = false;
      dir.drop();
      if (prepared instanceof ThrownStrAndSysErrorError) {
        const what = prepared.error[0];
        const err = prepared.error[1];
        log.addErrorFmt<Pinned<Source> | null>(
          null,
          LOC_EMPTY,
          `${what} for "${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(name), f))}" failed: ${asUtf8(err.getName())}`,
        );
        return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
      }
      const folderName = pinned(checkoutFolderName(resolved));
      stagingLives = false;
      const packageDir = staging.publish(log, name, folderName.bytes(), isUsableCheckout);
      if (packageDir instanceof ThrownInstallErrorError) return packageDir;
      try {
        const result = caught((): Pinned<Buf> => readPackageJsonIn(packageDir), ThrownSysErrorError);
        const packageJson = readPackageJson(req, log, result);
        if (packageJson instanceof ThrownInstallErrorError) return packageJson;
        return packageJson;
      } finally {
        packageDir.drop();
      }
    } finally {
      if (xLives) dir.drop();
    }
  } finally {
    if (stagingLives) dropCacheStaging(staging);
  }
  unreachable();
}

/**
 * git was told to check out each symlink as a plain file. This replaces it with a copy of its
 * target, or removes it. Targets are resolved in `tree` (`git ls-tree -r -z`), never on disk.
 */
function copyLinkedFiles(checkout: Pinned<Dir>, tree: Bytes): void {
  const iterator = split(tree, letters("\u0000"));
  let found: boolean = false;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (startsWith(next, LINK)) {
      found = true;
      break;
    }
  }
  if (!found) return;
  const iterator2 = split(tree, letters("\u0000"));
  const entries = pinned(new Vec<[Bytes, Bytes]>());
  for (let next = iterator2.iteratorNext(); next !== null; next = iterator2.iteratorNext()) {
    const parts = splitOnceChar(next, 9);
    if (parts === null) continue;
    const head = parts[0];
    entries.push([parts[1], cut(head, 0, Math.min(head.length, LINK.length))]);
  }
  sortPart(entries.room, 0, entries.length, (x, y) => orderOfBytes(x[0], y[0]) || orderOfBytes(x[1], y[1]));
  // Read every symlink's target before replacing any, because a symlink can point to another
  // symlink. `null` marks an entry that is not a symlink, or one that git wrote no file for.
  const targets = pinned(roomy<Pinned<Buf> | null>(entries.length));
  const bytess = entries.all();
  for (const [path, mode] of bytess) {
    if (!isSame(mode, LINK) || !staysInCheckout(path)) {
      targets.push(null);
      // A listed file can be missing, because `finishCheckout` deletes a checked-in
      // `.bun-tag`.
      continue;
    }
    let target: Pinned<Buf> | ThrownSysErrorError;
    try {
      const openFile = checkout.openFile(path, RDONLY | O_CLOEXEC | NOFOLLOW, 0);
      const f = (file: Pinned<File>): Pinned<Buf> => {
        try {
          return file.readToEnd();
        } finally {
          file.drop();
        }
      };
      target = f(openFile);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      target = e;
    }
    let buf: Pinned<Buf> | null;
    if (!(target instanceof ThrownSysErrorError)) {
      buf = target;
    } else {
      done2: {
        if (target instanceof ThrownSysErrorError) {
          const err = target.error;
          const errno = err.getErrno();
          if (errno === SystemErrno.ENOENT || errno === SystemErrno.EISDIR) {
            buf = null;
            break done2;
          }
        }
        if (!(target instanceof ThrownSysErrorError)) unreachable();
        const err = target.error;
        throw new ThrownSysErrorError(err);
      }
    }
    targets.push(buf);
  }
  const ends = pinned(linkEnds(entries.all(), targets.all()));
  const linkEnds2 = ends.all();
  for (let link = 0; link < linkEnds2.length; link++) {
    const end = linkEnds2[link];
    if (targets.room[link] === null) continue;
    const path = entries.room[link][0];
    unlinkat(checkout.fd, zBoxAsZstr(zBoxFromBytes(path)));
    if (!(end.kind === LinkEndKind.At && end.value !== null)) continue;
    const end2 = end.value;
    const file = searchBy(entries.all(), ([listed]) => {
      return orderOfBytes(listed, end2.bytes());
    });
    if (!!(file instanceof ThrownUsize)) continue;
    const [from, mode] = entries.room[file];
    // git itself creates executable and regular files with these modes, before the umask.
    let mode2: u32;
    if (isText(mode, "100755")) mode2 = 0x1ff;
    else if (isText(mode, "100644")) mode2 = 438;
    else continue;
    if (!staysInCheckout(from)) continue;
    const fromCaught = caught(() => checkout.openFile(from, RDONLY | O_CLOEXEC | NOFOLLOW, 0), ThrownSysErrorError);
    if (fromCaught instanceof ThrownSysErrorError) {
      const err = fromCaught.error;
      if (err.getErrno() === SystemErrno.ENOENT) continue;
    }
    const from2 = fromCaught;
    let resultLives = true;
    let from3: Pinned<File>;
    try {
      resultLives = false;
      if (fromCaught instanceof ThrownSysErrorError) throw fromCaught;
      from3 = fromCaught;
    } finally {
      if (resultLives) {
        if (!(from2 instanceof ThrownSysErrorError)) from2.drop();
      }
    }
    using from4: Pinned<File> = from3;
    using to = checkout.openFile(path, WRONLY | CREAT | EXCL | O_CLOEXEC, mode2);
    copyFile(from3.handle, to.handle);
  }
}

const LINK: Bytes = bytesOf("120000");

/**
 * Returns true if a path from git's listing stays inside the folder that it's opened from. git
 * doesn't write a file for a path that leaves it.
 */
function staysInCheckout(path: Bytes): boolean {
  if (!(path.length !== 0 && path[0] !== ch("/") && !containsChar(path, 0))) return false;
  const iterator = split(path, letters("/"));
  let found: boolean = false;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (isText(next, "..")) {
      found = true;
      break;
    }
  }
  return !found;
}

const enum LinkEndKind {
  Unknown,
  /** Being resolved right now. Reaching this link again means that the links form a loop. */
  Walking,
  /**
   * The final path, relative to the repository root, with every symlink in it resolved.
   * `null` if the link leaves the repository or is part of a loop.
   */
  At,
}
type LinkEnd =
  | { readonly kind: LinkEndKind.Unknown }
  | { readonly kind: LinkEndKind.Walking }
  | { readonly kind: LinkEndKind.At; readonly value: Pinned<Buf> | null };

/**
 * Works out where each symlink in `entries` finally leads, following links through other links.
 * It uses only the target text in `targets`, never the disk. `entries` must be sorted by path.
 */
function linkEnds(entries: Lasting<[Bytes, Bytes][]>, targets: Lasting<(Pinned<Buf> | null)[]>): Vec<LinkEnd> {
  const ends = pinned(new Vec<LinkEnd>());
  ends.reserve(targets.length);
  for (const target of targets) {
    ends.push(
      target !== null && !(target.length > 0 && target.room[0] === ch("/"))
        ? { kind: LinkEndKind.Unknown }
        : { kind: LinkEndKind.At, value: null },
    );
  }
  // An explicit stack instead of recursion, because a chain of links can be arbitrarily long.
  const walks = pinned(new Records<Walk>());
  const end = ends.length;
  for (let first = 0; first < end; first++) {
    if (ends.room[first].kind !== LinkEndKind.Unknown) continue;
    ends.room[first] = { kind: LinkEndKind.Walking } as LinkEnd;
    const path = entries[first][0];
    const target = targets[first];
    let bytess: Pinned<Vec<Bytes>> | null;
    if (target !== null) {
      const target2 = target.bytes();
      const iterator = split(target2, letters("/"));
      const vec = pinned(new Vec<Bytes>());
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) vec.push(next);
      bytess = vec;
    } else {
      bytess = null;
    }
    const rest = bytess ?? pinned(new Vec<Bytes>());
    reversePart(rest.room, 0, rest.length);
    walks.push(new Walk(first, Buf.of(cut(path, 0, immutableLastIndexOfChar(path, ch("/")) ?? 0)), rest.moved()));
    for (;;) {
      const last = walks.length - 1;
      if (walks.length === 0) break;
      const walk = walks.room[last];
      const part = walk.rest.length > 0 ? walk.rest.pop() : null;
      let end: Pinned<Buf> | null;
      if (part === null) {
        end = pinned(walk.at.taken());
      } else {
        if (part !== null && (part.length === 0 || (part.length === 1 && part[0] === ch(".")))) continue;
        if (part !== null && isText(part, "..") && walk.at.length === 0) {
          end = null;
        } else {
          if (part !== null && isText(part, "..")) {
            const parent = immutableLastIndexOfChar(walk.at.bytes(), ch("/")) ?? 0;
            walk.at.truncate(parent);
            continue;
          }
          if (part === null) unreachable();
          const parent = walk.at.length;
          if (parent > 0) walk.at.push(ch("/"));
          walk.at.add(part);
          const link = searchBy(entries, ([listed]) => {
            return orderOfBytes(listed, walk.at.bytes());
          });
          if (!(!(link instanceof ThrownUsize) && targets[link] !== null)) continue;
          const endsEnd = ends.room[link];
          switch (endsEnd.kind) {
            case LinkEndKind.At:
              if (endsEnd.value !== null) {
                const end = endsEnd.value;
                walk.at.become(end.clone());
                continue;
              }
              if (endsEnd.value === null) {
                end = null;
                break;
              }
              unreachable();
            case LinkEndKind.Walking:
              end = null;
              break;
            case LinkEndKind.Unknown: {
              // Resolve that link first, then process this component again.
              walk.at.truncate(parent);
              walk.rest.push(part);
              ends.room[link] = { kind: LinkEndKind.Walking } as LinkEnd;
              const path = entries[link][0];
              const target = targets[link];
              let bytess: Pinned<Vec<Bytes>> | null;
              if (target !== null) {
                const target2 = target.bytes();
                const iterator = split(target2, letters("/"));
                const vec = pinned(new Vec<Bytes>());
                for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) vec.push(next);
                bytess = vec;
              } else {
                bytess = null;
              }
              const rest = bytess ?? pinned(new Vec<Bytes>());
              reversePart(rest.room, 0, rest.length);
              walks.push(new Walk(link, Buf.of(cut(path, 0, immutableLastIndexOfChar(path, ch("/")) ?? 0)), rest.moved()));
              continue;
            }
          }
        }
      }
      ends.room[walk.link] = { kind: LinkEndKind.At, value: end } as LinkEnd;
      walks.length > 0 ? pinned(walks.pop()) : null;
    }
  }
  return ends.moved();
}

class Walk implements Value {
  constructor(
    public link: usize,
    /** The path resolved so far. */
    readonly at: Inline<Pinned<Buf>>,
    /**
     * The path components that still have to be resolved, in reverse order, so the next one is
     * last.
     */
    readonly rest: Inline<Pinned<Vec<Bytes>>>,
  ) {}

  moved(): Walk {
    return new Walk(this.link, this.at.moved(), this.rest.moved());
  }

  become(this: Pinned<Walk>, other: Walk): void {
    this.link = other.link;
    this.at.become(other.at);
    this.rest.become(other.rest);
  }
}

/**
 * Removes a checked-in `node_modules`, as npm and pnpm do, unless the package bundles
 * dependencies.
 */
function stripNodeModules(checkout: Pinned<Dir>): void {
  // Most repositories have no `node_modules`, and this call also removes one that is a file.
  const result = failureOf(() => checkout.deleteFileZ(zStrFromSliceWithNul(letters("node_modules\u0000"))), ThrownSysErrorError);
  if (!(result instanceof ThrownSysErrorError)) return;
  if (result instanceof ThrownSysErrorError) {
    const err = result.error;
    if (err.getErrno() === SystemErrno.ENOENT) return;
  }
  if (bundlesDependencies(checkout)) return;
  checkout.deleteTree(letters("node_modules"));
}

/** The caller must initialize an AST store on this thread first. */
export function bundlesDependencies(packageDir: Pinned<Dir>): boolean {
  const contents = caught((): Pinned<Buf> => readPackageJsonIn(packageDir), ThrownSysErrorError);
  if (!!(contents instanceof ThrownSysErrorError)) return false;
  const source = pinned(Source.initPathStringString("package.json", contents.bytes()));
  // Either `true` or a non-empty list of names. `asArray` returns `null` for `[]`.
  const packageJson = parsedJsonParsePackageJson(source, Log.init());
  if (packageJson instanceof ThrownParsersErrorError) return false;
  const root = packageJson.root;
  const field = root.get(letters("bundleDependencies")) ?? root.get(letters("bundledDependencies"));
  return field !== null && (field.asBool() === true || field.asArray() !== null);
}

/** Reads the `package.json` in a package's folder, without following a symlink. */
export function readPackageJsonIn(packageDir: Pinned<Dir>): Buf {
  using made = packageDir.openFile(letters("package.json"), RDONLY | O_CLOEXEC | NOFOLLOW, 0);
  return made.readToEnd();
}

/** `json` is the result of `readPackageJsonIn` for the checkout in the cache. */
function readPackageJson(
  req: Pinned<GitCheckoutRequest>,
  log: Log,
  json: Pinned<Buf> | ThrownSysErrorError,
): Pinned<ExtractData> | ThrownInstallErrorError {
  const name = req.name;
  const url = kept(req.url);
  const resolved = kept(req.resolved);
  if (json instanceof ThrownSysErrorError) {
    const err = json.error;
    // allow git dependencies without package.json
    if (err.getErrno() === SystemErrno.ENOENT) return new ExtractData(url, resolved, /* json */ null, Integrity.default());
    log.addErrorFmt<Pinned<Source> | null>(
      null,
      LOC_EMPTY,
      `could not open the package.json of "${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(name), f))}": ${asUtf8(err.getName())}`,
    );
    return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
  }
  const jsonBuf = json;
  const cache = cacheDirectoryIfOpen()!;
  const jsonPath = pinned(GenericPath.fromParts([zBoxAsZstr(cache.path), checkoutFolderName(resolved).bytes(), letters("package.json")]));
  ResolverFileSystem.get().dirnameStore;
  const path = dirnameStoreAppend(true, jsonPath.asSlice());
  return new ExtractData(url, resolved, new ExtractDataJson(kept(path), jsonBuf), Integrity.default());
}

/** `@G@<resolved>`: the cache folder of a checkout. */
function checkoutFolderName(resolved: Bytes): Buf {
  "use inline";
  const buf = zeros(512);
  return Buf.of(cachedGitFolderNamePrint(buf, resolved, null));
}

/** A cache folder, built under a temporary name and renamed once complete. */
export class CacheStaging implements Value {
  constructor(
    readonly entry: Pinned<RemoveOnDrop<Bytes, Fd>>,
    /** `<cache dir>/<name of the entry>` */
    readonly tmpPath: Pinned<Buf>,
  ) {}

  static new(cacheDir: Fd, cacheDirPath: Bytes): CacheStaging | ThrownInstallErrorError {
    const tmpNameBuf = zeros(64);
    let tmpName: Bytes;
    try {
      tmpName = PathsFileSystem.tmpname(letters("tmp"), tmpNameBuf, fastRandom());
    } catch (e) {
      if (!(e instanceof ThrownSystemErrno)) throw e;
      return new ThrownInstallErrorError(errorFromSystemErrno(e.error));
    }
    const self = pinned(GenericPath.resolve([cacheDirPath, tmpName]));
    const tmpPath = pinned(Buf.of(self.asSlice()));
    return new CacheStaging(newUnfinishedEntry(cacheDir, tmpName), tmpPath);
  }

  create(): void {
    sysDirBorrow(unfinishedEntryParent(this.entry)).makePath(unfinishedEntryName(this.entry));
  }

  /**
   * Opens `folderName`, which is either the staging folder renamed into place, or a folder that
   * already exists and passes `isComplete`.
   */
  publish(log: Log, name: Bytes, folderName: Bytes, isComplete: (a: Pinned<Dir>) => boolean): Pinned<Dir> | ThrownInstallErrorError {
    let cacheStagingPartLives = true;
    try {
      const cacheDir = unfinishedEntryParent(this.entry);
      const folderName2 = zBoxFromBytes(folderName);
      let result: Pinned<Dir>;
      try {
        cacheStagingPartLives = false;
        result = unfinishedEntryFinish(this.entry, staged => {
          return stagedEntryPublishAndOpen(staged, cacheDir, zBoxAsZstr(folderName2), isComplete);
        });
      } catch (e) {
        if (!(e instanceof ThrownRenameError)) throw e;
        const err = e.error;
        log.addErrorFmt<Pinned<Source> | null>(
          null,
          LOC_EMPTY,
          `could not move "${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(name), f))}" to the cache directory: ${displayed(err)}`,
        );
        return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
      }
      return result;
    } finally {
      if (cacheStagingPartLives) dropUnfinishedEntry(this.entry);
    }
  }
}

/** `.bun-tag` is written last, so a checkout that has it is complete. */
function isTaggedCheckout(dir: Pinned<Dir>): boolean {
  return existsAt(dir.fd, zStrFromSliceWithNul(letters(".bun-tag\u0000")));
}

/**
 * Returns true if `readPackageJsonIn` failed because `package.json` is a symlink. Only older
 * versions of Bun cached such a checkout. It isn't used, and the commit is checked out again.
 */
function isLink(json: Pinned<Buf> | ThrownSysErrorError): boolean {
  if (json instanceof ThrownSysErrorError) {
    const err = json.error;
    if (err.getErrno() === SystemErrno.ELOOP) return true;
  }
  return false;
}

function isUsableCheckout(dir: Pinned<Dir>): boolean {
  return isTaggedCheckout(dir) && !isLink(caught((): Pinned<Buf> => readPackageJsonIn(dir), ThrownSysErrorError));
}

/** Returns the forms of `url` to clone from. The last one is tried first, so https before ssh. */
function cloneUrls(url: Bytes): Vec<Pinned<Buf>> {
  const urls = pinned(new Vec<Pinned<Buf>>());
  const ssh = repositoryTrySsh(url);
  if (ssh !== null) urls.push(ssh);
  const https = repositoryTryHttps(url);
  if (https !== null) urls.push(https);
  // Any other `url` is passed to git unchanged, but only if it has a scheme. git would read
  // anything else as a path relative to the project.
  if (urls.length === 0 && contains(url, letters("://"))) urls.push(Buf.of(url));
  return urls.moved();
}

/**
 * Builds the whole `config` file of a cached clone. From `old`, the previous `config`, it keeps
 * only the object and ref storage formats, which git needs to read the repository.
 */
function cloneConfig(url: Bytes, old: Bytes): Buf {
  const quoted = pinned(new Buf(url.length));
  for (const byte of url) {
    if (byte === ch("\\") || byte === ch('"')) quoted.add(twoBytes(ch("\\"), byte));
    else if (byte === 10) quoted.addShort(0x6e5cn, 2);
    else quoted.push(byte);
  }
  const extensions = pinned(new Buf());
  for (const line of [letters("\tobjectformat = sha256\n"), letters("\trefstorage = reftable\n")] as const) {
    if (contains(old, line)) extensions.add(line);
  }
  const version = extensions.length === 0 ? letters("0\n\tbare = true\n") : letters("1\n\tbare = true\n[extensions]\n");
  return concat(
    letters("[core]\n\trepositoryformatversion = "),
    version,
    extensions.bytes(),
    letters('[remote "origin"]\n\turl = "'),
    quoted.bytes(),
    letters('"\n'),
  );
}

/** Reads the clone's `config` file. Returns an empty buffer if it is missing or is a symlink. */
function readCloneConfig(repo: Pinned<Dir>): Buf {
  let config: Pinned<Buf> | ThrownSysErrorError;
  try {
    const openFile = repo.openFile(letters("config"), RDONLY | O_CLOEXEC | NOFOLLOW, 0);
    const f = (file: Pinned<File>): Pinned<Buf> => {
      try {
        return file.readToEnd();
      } finally {
        file.drop();
      }
    };
    config = f(openFile);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    config = e;
  }
  if (config instanceof ThrownSysErrorError) {
    const err = config.error;
    const errno = err.getErrno();
    if (errno === SystemErrno.ENOENT || errno === SystemErrno.ELOOP) return new Buf();
  }
  if (config instanceof ThrownSysErrorError) throw config;
  return config.moved();
}

/** Overwrites the `config` file of the clone in `repo` with the output of `cloneConfig`. */
function writeCloneConfig(repo: Pinned<Dir>, url: Bytes): void {
  const old = pinned(readCloneConfig(repo));
  const config = pinned(cloneConfig(url, old.bytes()));
  if (isSame(config.bytes(), old.bytes())) return;
  // Write a temporary file and rename it, so another install never reads a half-written `config`.
  const tmpNameBuf = zeros(64);
  let tmpName: Bytes;
  try {
    tmpName = PathsFileSystem.tmpname(letters("tmp"), tmpNameBuf, fastRandom());
  } catch (e) {
    if (!(e instanceof ThrownSystemErrno)) throw e;
    throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.ENOSPC, TAG_open));
  }
  const tmp = Tmpfile.openDir(repo, tmpName, WRONLY | CREAT | TRUNC, 436);
  let tmpLives = true;
  try {
    sysFileBorrow(tmp.file.value).writeAll(config.bytes());
    tmpLives = false;
    tmp.close(ownDrop_3).renameToBytes(repo, zStrFromSliceWithNul(letters("config\u0000")));
    return;
  } finally {
    if (tmpLives) dropTmpfileZStrDir(tmp);
  }
}

/** Moves the URL that the clone's `config` records to the end of `urls`, so it is tried first. */
function tryLastUrlFirst(repo: Pinned<Dir>, urls: Pinned<Vec<Pinned<Buf>>>): void {
  let config: Pinned<Buf>;
  try {
    config = readCloneConfig(repo);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    config = new Buf();
  }
  const all = urls.all();
  const last = positionFrom(0, all.length, i => {
    const buffer = pinned(cloneConfig(all[i].bytes(), config.bytes()));
    return isSame(buffer.bytes(), config.bytes());
  });
  if (last !== null) {
    const url = urls.remove(last);
    urls.push(url);
  }
}

/**
 * Returns whether `repo` is a self-contained bare clone. Given the `config` from `cloneConfig`,
 * git then reads only the refs and objects stored in this folder.
 */
function isOwnClone(repo: Pinned<Dir>): boolean {
  // git itself requires the first three before it accepts a folder as a repository. `refs` can
  // be missing if the cache was copied by a tool that skips empty folders.
  const result = caught(() => existsAtType(repo.fd, zStrFromSliceWithNul(letters("HEAD\u0000"))), ThrownSysErrorError);
  const holds =
    !(result instanceof ThrownSysErrorError) &&
    holdsFor(
      caught(() => existsAtType(repo.fd, zStrFromSliceWithNul(letters("objects\u0000"))), ThrownSysErrorError),
      result => !(result instanceof ThrownSysErrorError),
    );
  const holds2 =
    holds &&
    holdsFor(
      caught(() => existsAtType(repo.fd, zStrFromSliceWithNul(letters("refs\u0000"))), ThrownSysErrorError),
      result => !(result instanceof ThrownSysErrorError),
    );
  const holds3 =
    holds2 &&
    holdsFor(
      caught(() => existsAtType(repo.fd, zStrFromSliceWithNul(letters("commondir\u0000"))), ThrownSysErrorError),
      result => !!(result instanceof ThrownSysErrorError),
    );
  const holds4 =
    holds3 &&
    holdsFor(
      caught(() => existsAtType(repo.fd, zStrFromSliceWithNul(letters("modules\u0000"))), ThrownSysErrorError),
      result => !!(result instanceof ThrownSysErrorError),
    );
  const holds5 =
    holds4 &&
    holdsFor(
      caught(() => existsAtType(repo.fd, zStrFromSliceWithNul(letters("worktrees\u0000"))), ThrownSysErrorError),
      result => !!(result instanceof ThrownSysErrorError),
    );
  const holds6 =
    holds5 &&
    holdsFor(
      caught(() => existsAtType(repo.fd, zStrFromSliceWithNul(letters("objects/info/alternates\u0000"))), ThrownSysErrorError),
      result => !!(result instanceof ThrownSysErrorError),
    );
  const holds7 =
    holds6 &&
    holdsFor(
      caught(() => existsAtType(repo.fd, zStrFromSliceWithNul(letters("objects/info/http-alternates\u0000"))), ThrownSysErrorError),
      result => !!(result instanceof ThrownSysErrorError),
    );
  return holds7 && hasNoLinks(repo);
}

/**
 * Returns whether `dir` contains no symlink at any depth. `dir` must be a handle that has not
 * been listed before, because a listing continues where the previous one on the handle stopped.
 */
function hasNoLinks(dir: Pinned<Dir>): boolean {
  const folders = pinned(vecOf<Pinned<Buf>>([new Buf()]));
  // The folders still to list, as paths relative to `dir`. This is a work list instead of
  // recursion because folders can be nested arbitrarily deep.
  while (folders.length > 0) {
    const folder = folders.pop();
    let opened: Pinned<Dir> | null;
    if (folder.length === 0) {
      opened = null;
    } else {
      const opened2 = caught(() => dir.openAtWith(folder.bytes(), RDONLY | O_CLOEXEC | NOFOLLOW), ThrownSysErrorError);
      if (!(opened2 instanceof ThrownSysErrorError)) {
        // Another install's git may be running here, and git removes folders it empties.
        opened = opened2;
      } else {
        if (opened2 instanceof ThrownSysErrorError) {
          const err = opened2.error;
          if (err.getErrno() === SystemErrno.ENOENT) continue;
        }
        return false;
      }
    }
    try {
      const fd = (opened ?? dir).fd;
      const entries = pinned(iterateDir(fd));
      for (;;) {
        const result = caught(() => entries.next(), ThrownSysErrorError);
        if (!(!(result instanceof ThrownSysErrorError) && result !== null)) {
          if (!(result instanceof ThrownSysErrorError) && result === null) break;
          return false;
        }
        const entry = result;
        const name = entry.name;
        const known = entry.kind;
        let kind: FileKind;
        if (known === FileKind.Unknown) {
          const result = caught((): Pinned<Stat> => lstatat(fd, entry.name), ThrownSysErrorError);
          if (!(result instanceof ThrownSysErrorError)) {
            const stat = pinned(result.copy());
            kind = kindFromMode(stat.stMode);
          } else {
            return false;
          }
        } else {
          kind = known;
        }
        switch (kind) {
          case FileKind.SymLink:
            return false;
          case FileKind.Directory:
            if (folder.length === 0) {
              folders.push(Buf.of(name));
              break;
            }
            folders.push(concat(folder.bytes(), letters("/"), name));
            break;
        }
      }
    } finally {
      if (opened !== null) opened.drop();
    }
  }
  return true;
}

/**
 * Moves the clone of `url` from `staging` into the cache. A usable clone that is already in the
 * cache is kept instead, unless `replaces` is set.
 */
function finishClone(
  id: Id,
  req: GitCloneRequest,
  log: Log,
  staging: CacheStaging,
  url: Bytes,
  replaces: boolean,
): true | ThrownInstallErrorError {
  const name = req.name;
  const result = staging.publish(log, name, bareRepoFolderName(id).bytes(), repo => !replaces && isOwnClone(repo));
  if (result instanceof ThrownInstallErrorError) return result;
  const repo = result;
  try {
    const result = failureOf(() => writeCloneConfig(repo, url), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      log.addErrorFmt<Pinned<Source> | null>(
        null,
        LOC_EMPTY,
        `writing "config" for "${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(name), f))}" failed: ${asUtf8(err.getName())}`,
      );
      return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
    }
    return true;
  } finally {
    repo.drop();
  }
}

/** `<hex(clone task id)>.git`: the cache folder of a bare clone. */
export function bareRepoFolderName(cloneId: Id): Buf {
  return Buf.ofText(`${displayed(hexIntLower(cloneId))}.git`);
}

export class GitSubprocess {
  constructor(
    public refCount: u32,
    /** Held until `release`. */
    public owner: Pinned<RefPtr<GitSubprocess>> | null,
    readonly manager: BackRef<PackageManager, PackageManager>,
    /** Ours alone until `release` hands it on. */
    readonly task: Task | null,
    readonly name: Bytes,
    readonly eventLoop: EventLoopHandle,
    readonly cacheDir: CacheDirectory,
    public step: Step,
    /** Clone URLs still to try, last first (https before ssh). */
    readonly urls: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** Every URL tried so far, each with git's stderr. Printed only after the last URL has failed. */
    readonly cloneOutput: Inline<Pinned<Buf>>,
    public readError: Pinned<SysErrorError> | null,
    public process: Pinned<ProcessHandle> | null,
    public exitStatus: SpawnProcessStatus | null,
    readonly stdout: Inline<Pinned<PosixBufferedReader>>,
    readonly stderr: Inline<Pinned<PosixBufferedReader>>,
    public remainingFds: i8,
    /** Moves into the task's `Finalize`. */
    public staging: CacheStaging | null,
  ) {}

  static get KIND(): ProcessExitKind {
    return GIT_SUBPROCESS_KIND;
  }

  static refCountRaw(self: GitSubprocess | null): Aim<u32> {
    return new ToRefCountOfGitSubprocess(self!);
  }

  static rcDeref(this_: GitSubprocess | null): void {
    "use inline";
    deref<GitSubprocess, typeof GitSubprocess>(this_, GitSubprocess, destroy_GitSubprocess);
  }

  static rcRef(this_: GitSubprocess | null): void {
    this_!.refCount = (this_!.refCount + 1) >>> 0;
  }

  dropSelf(): void {
    "use inline";
    const packagemanager = this.getManager();
    const old = Relaxed.sub(packagemanager.runningGitTasksAt, 0, 1);
  }

  static start(manager: PackageManager, task: Task): void {
    const cacheDir = packageManagerGetCacheDirectory(manager);
    const eventLoop = manager.eventLoop;
    const job = task.job;
    let name: Bytes;
    switch (job.kind) {
      case JobKind.GitClone:
        name = job.request.name;
        break;
      case JobKind.GitCommit:
        name = job.request.name;
        break;
      case JobKind.GitCheckout:
        name = job.request.name;
        break;
      default:
        unreachable();
    }
    const old = Relaxed.add(manager.runningGitTasksAt, 0, 1);
    const manager2 = BackRef.newMut(manager);
    const name2 = kept(name);
    const task2 = uniqueIntoRaw(task);
    const step = newJsCell_GitRunnerStep({ kind: StepKind.Config });
    const urls = pinned(newJsCell2<Pinned<Vec<Pinned<Buf>>>>(new Vec<Pinned<Buf>>()));
    const cloneOutput = pinned(newJsCell2<Pinned<Buf>>(new Buf()));
    const staging = null;
    const readError = newJsCell<Pinned<SysErrorError> | null>(null);
    const process = null;
    const exitStatus = newJsCell<SpawnProcessStatus | null>(null);
    const stdout = PosixBufferedReader.init();
    const stderr = PosixBufferedReader.init();
    const this_ = RefPtr.newGitSubprocess(
      new GitSubprocess(
        /* refCount */ 1,
        /* owner */ null,
        manager2,
        task2,
        name2,
        eventLoop,
        cacheDir,
        step,
        urls.moved(),
        cloneOutput.moved(),
        readError,
        process,
        exitStatus,
        stdout.moved(),
        stderr.moved(),
        /* remainingFds */ 0,
        staging,
      ),
    );
    try {
      for (const kind of [Kind.Stdout, Kind.Stderr] as const) {
        const owner = Owner.withKind(PollTag.InstallGit, kind, this_.asPtr());
        this_.value.reader(kind).setOwner(owner);
      }
      const next = this_.clone(GitSubprocess);
      const old = this_.value.owner;
      this_.value.owner = next;
      if (old !== null) old.drop(GitSubprocess);
      let result: true | ThrownInstallErrorError;
      if (hasGitEnv(this_.value.getManager())) {
        result = GitSubprocess.begin(this_);
      } else {
        const packagemanager = this_.value.getManager();
        packagemanager.gitEnv = GitEnv.new(null);
        const step: Step = { kind: StepKind.Config };
        const old = this_.value.step;
        this_.value.step = step;
        dropGitRunnerStep(old);
        result = GitSubprocess.spawn(this_, GIT_ENV_CONFIG_QUERY);
      }
      if (result instanceof ThrownInstallErrorError) {
        const err = result.error;
        this_.value.fail(err);
        return;
      }
      return;
    } finally {
      this_.drop(GitSubprocess);
    }
  }

  static begin(self: Pinned<RefPtr<GitSubprocess>>): true | ThrownInstallErrorError {
    switch (self.value.task!.job.kind) {
      case JobKind.GitClone:
        return GitSubprocess.beginClone(self);
      case JobKind.GitCommit:
        return GitSubprocess.beginCommit(self);
      case JobKind.GitCheckout:
        return GitSubprocess.beginCheckout(self);
      default:
        unreachable();
    }
  }

  getManager(): PackageManager {
    return this.manager.get<PackageManager>();
  }

  /** A clone or commit lookup that only optional dependencies wait for fails with warnings. */
  isRequired(): boolean {
    const task = this.task!;
    return task.job.kind === JobKind.GitCheckout || isNetworkTaskRequired(this.getManager(), task.id);
  }

  logFailure(args: string): void {
    "use inline";
    const isRequired = this.isRequired();
    const log = this.task!.log;
    if (isRequired) {
      log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, args);
      return;
    }
    log.addWarningFmt(null, LOC_EMPTY, args);
  }

  newStaging(): Pinned<Buf> | ThrownInstallErrorError {
    const staging = CacheStaging.new(this.cacheDir.handle.fd, zBoxAsZstr(this.cacheDir.path));
    if (staging instanceof ThrownInstallErrorError) return staging;
    let stagingLives = true;
    try {
      const tmpPath = pinned(staging.tmpPath.clone());
      stagingLives = false;
      const old = this.staging;
      this.staging = staging;
      if (old !== null) dropCacheStaging(old);
      return tmpPath;
    } finally {
      if (stagingLives) dropCacheStaging(staging);
    }
  }

  static beginClone(self: Pinned<RefPtr<GitSubprocess>>): true | ThrownInstallErrorError {
    let was: usize = GIT_DEPENDENCIES[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(GIT_DEPENDENCIES, 0, was, was + 1);
      isDone = old === was;
      was = old;
    }
    const urls = pinned(cloneUrls(self.value.task!.requestGitClone().url));
    const offline = self.value.getManager().options.offline === OfflineMode.Offline;
    const folderName = pinned(bareRepoFolderName(self.value.task!.id));
    // If anything other than a usable clone has this name, clone again. `publish` replaces it.
    const repo = caught(
      () => self.value.cacheDir.handle.openAtWith(folderName.bytes(), RDONLY | O_CLOEXEC | NOFOLLOW),
      ThrownSysErrorError,
    );
    if (!(repo instanceof ThrownSysErrorError)) {
      let repoLives = true;
      try {
        if (urls.length !== 0 && isOwnClone(repo)) {
          tryLastUrlFirst(repo, urls);
          const slot = self.value.urls;
          const old = pinned(slot.moved());
          slot.become(urls);
          // `--prefer-offline` still fetches, because a stale clone may not have the
          // pinned commit.
          if (!offline) {
            repoLives = false;
            const fetchNext = GitSubprocess.fetchNext(self, repo);
            if (fetchNext instanceof ThrownInstallErrorError) return fetchNext;
            return true;
          }
          try {
            if (self.value.urls.length === 0) unreachable();
            writeCloneConfig(repo, self.value.urls.room[self.value.urls.length - 1].bytes());
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
          }
          self.value.finishOnPool({ kind: FinalizeKind.Repo });
          return true;
        }
      } finally {
        if (repoLives) repo.drop();
      }
    } else {
      done2: {
        if (repo instanceof ThrownSysErrorError) {
          const err = repo.error;
          const errno = err.getErrno();
          if (errno === SystemErrno.ENOENT || errno === SystemErrno.ENOTDIR || errno === SystemErrno.ELOOP) break done2;
        }
        if (!(repo instanceof ThrownSysErrorError)) unreachable();
        const err = repo.error;
        return new ThrownInstallErrorError(errorFromSysErrorError(err));
      }
    }
    const slot = self.value.urls;
    const old = pinned(slot.moved());
    slot.become(urls);
    if (offline) {
      self.value.logFailure(
        `--offline: git repository for "${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(self.value.name), f))}" is not in the cache`,
      );
      return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
    }
    if (self.value.urls.length === 0) return new ThrownInstallErrorError({ kind: ErrorKind.RepositoryNotFound });
    return GitSubprocess.spawnClone(self, false);
  }

  /** Pops the next URL off `urls`, which must not be empty, and records it in `cloneOutput`. */
  nextUrl(command: string): Buf {
    const urls = this.urls;
    const url = (urls.length > 0 ? urls.pop() : null)!;
    const heading = `git ${command} ${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(url.bytes()), f))}\n`;
    this.cloneOutput.addText(heading);
    return url.moved();
  }

  /** Appends git's stderr for the URL that `nextUrl` last returned to `cloneOutput`. */
  holdOutput(stderr: Bytes): void {
    "use inline";
    const output = this.cloneOutput;
    output.add(stderr);
    if (!(output.length > 0 && output.room[output.length - 1] === 10)) output.push(10);
  }

  /** `urls` is not empty. */
  static fetchNext(self: Pinned<RefPtr<GitSubprocess>>, repo: Pinned<Dir>): true | ThrownInstallErrorError {
    let repoLives = true;
    try {
      const url = pinned(self.value.nextUrl("fetch"));
      // Each attempt records its URL in `config`, so the URL that works is the one that remains.
      try {
        writeCloneConfig(repo, url.bytes());
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
      }
      repoLives = false;
      const result = GitSubprocess.spawnFetch(self, repo, url.bytes(), false);
      if (result instanceof ThrownInstallErrorError) return result;
      return true;
    } finally {
      if (repoLives) repo.drop();
    }
  }

  /**
   * Builds `--git-dir=<bare clone>`. With `-C` instead, git would search the parent folders for
   * a repository if this folder turned out not to be one.
   */
  gitDirArg(cloneId: Id): Buf {
    const folderName = pinned(bareRepoFolderName(cloneId));
    const gitDir = pinned(GenericPath.resolve([zBoxAsZstr(this.cacheDir.path), folderName.bytes()]));
    return concat(letters("--git-dir="), gitDir.asSlice());
  }

  static spawnFetch(self: Pinned<RefPtr<GitSubprocess>>, repo: Pinned<Dir>, url: Bytes, isRetry: boolean): true | ThrownInstallErrorError {
    let repoLives = true;
    try {
      const gitDir = pinned(self.value.gitDirArg(self.value.task!.id));
      repoLives = false;
      const step: Step = { kind: StepKind.Fetch, repo, url: pinned(Buf.of(url)), isRetry };
      const old = self.value.step;
      self.value.step = step;
      dropGitRunnerStep(old);
      // `--prune` removes refs that were renamed or deleted upstream.
      // A glob, unlike a plain `HEAD`, is allowed to match nothing. That matters when
      // the remote's HEAD does not name an existing branch.
      const result = GitSubprocess.spawn(self, [
        gitDir.bytes(),
        letters("-c"),
        letters("core.longpaths=true"),
        letters("fetch"),
        letters("--quiet"),
        letters("--prune"),
        letters("--no-recurse-submodules"),
        letters("--"),
        url,
        letters("+HEAD*:refs/remotes/origin/HEAD*"),
        letters("+refs/heads/*:refs/heads/*"),
        letters("+refs/tags/*:refs/tags/*"),
      ]);
      if (result instanceof ThrownInstallErrorError) return result;
      return true;
    } finally {
      if (repoLives) repo.drop();
    }
  }

  /** `urls` is not empty. */
  static spawnClone(self: Pinned<RefPtr<GitSubprocess>>, replaces: boolean): true | ThrownInstallErrorError {
    const url = pinned(self.value.nextUrl("clone"));
    const tmpPath = self.value.newStaging();
    if (tmpPath instanceof ThrownInstallErrorError) return tmpPath;
    const step: Step = { kind: StepKind.Clone, url: pinned(url.clone()), replaces };
    const old = self.value.step;
    self.value.step = step;
    dropGitRunnerStep(old);
    return GitSubprocess.spawn(self, [
      letters("clone"),
      letters("-c"),
      letters("core.longpaths=true"),
      letters("--quiet"),
      letters("--bare"),
      letters("--template="),
      letters("--"),
      url.bytes(),
      tmpPath.bytes(),
    ]);
  }

  static beginCommit(self: Pinned<RefPtr<GitSubprocess>>): true | ThrownInstallErrorError {
    const req = self.value.task!.requestGitCommit();
    const committish = pinned(Buf.of(req.committish));
    const gitDir = pinned(self.value.gitDirArg(req.cloneId));
    const step: Step = { kind: StepKind.Log };
    const old = self.value.step;
    self.value.step = step;
    dropGitRunnerStep(old);
    if (committish.length === 0 || isText(committish.bytes(), "HEAD")) {
      // Prints the first of the two refs that resolves. The fetched `origin/HEAD` comes first
      // because a fetch never updates the clone's own `HEAD`.
      return GitSubprocess.spawn(self, [
        gitDir.bytes(),
        letters("log"),
        letters("--format=%H"),
        letters("-1"),
        letters("--no-walk=unsorted"),
        letters("--ignore-missing"),
        letters("refs/remotes/origin/HEAD"),
        letters("HEAD"),
      ]);
    }
    return GitSubprocess.spawn(self, [
      gitDir.bytes(),
      letters("log"),
      letters("--format=%H"),
      letters("-1"),
      letters("--end-of-options"),
      committish.bytes(),
    ]);
  }

  static beginCheckout(self: Pinned<RefPtr<GitSubprocess>>): true | ThrownInstallErrorError {
    let was: usize = GIT_DEPENDENCIES[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(GIT_DEPENDENCIES, 0, was, was + 1);
      isDone = old === was;
      was = old;
    }
    const req = self.value.task!.requestGitCheckout();
    const cloneId = idForGitClone(req.url);
    const resolved = pinned(Buf.of(req.resolved));
    if (!isSafeResolvedTag(resolved.bytes())) {
      self.value.logFailure(
        `invalid git commit "${formatted(f => escapeControlCharsFmt_BStr(resolved.bytes(), f))}" for "${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(self.value.name), f))}"`,
      );
      return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
    }
    const dir = caught(() => self.value.cacheDir.handle.openAt(checkoutFolderName(resolved.bytes()).bytes()), ThrownSysErrorError);
    if (!(dir instanceof ThrownSysErrorError)) {
      try {
        if (isTaggedCheckout(dir)) {
          const json = caught((): Pinned<Buf> => readPackageJsonIn(dir), ThrownSysErrorError);
          if (!isLink(json)) {
            self.value.finishOnPool({ kind: FinalizeKind.CachedCheckout, value: json });
            return true;
          }
        }
      } finally {
        dir.drop();
      }
    } else {
      if (!(dir instanceof ThrownSysErrorError) || dir.error.getErrno() !== SystemErrno.ENOENT) {
        if (!(dir instanceof ThrownSysErrorError)) unreachable();
        const err = dir.error;
        return new ThrownInstallErrorError(errorFromSysErrorError(err));
      }
    }
    const gitDir = pinned(self.value.gitDirArg(cloneId));
    const step: Step = { kind: StepKind.ListTree, value: pinned(gitDir.clone()) };
    const old = self.value.step;
    self.value.step = step;
    dropGitRunnerStep(old);
    // `isSafeResolvedTag` rejects a leading `-`, so git cannot read `resolved` as an option.
    return GitSubprocess.spawn(self, [gitDir.bytes(), letters("ls-tree"), letters("-r"), letters("-z"), resolved.bytes()]);
  }

  /** `tree` is the output of `git ls-tree -r -z`. */
  static spawnCheckout(self: Pinned<RefPtr<GitSubprocess>>, gitDir: Bytes, tree: Pinned<Buf>): true | ThrownInstallErrorError {
    const tmpPath = self.value.newStaging();
    if (tmpPath instanceof ThrownInstallErrorError) return tmpPath;
    const staging = self.value.staging;
    try {
      staging!.create();
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
    }
    // `git restore` fails when no path matches, so an empty tree skips it.
    if (tree.length === 0) {
      const old = self.value.staging;
      self.value.staging = null;
      const staging = old!;
      self.value.finishOnPool({ kind: FinalizeKind.PublishCheckout, first: staging, second: tree });
      return true;
    }
    // This `git restore` never writes an index file, but it does lock one. Each checkout gets
    // its own index path, so parallel checkouts of one repository do not contend for the lock.
    const index = pinned(concat(letters("GIT_INDEX_FILE="), tmpPath.bytes(), letters(".index")));
    let index2: Bytes;
    try {
      index2 = newCString_VecU8(index);
    } catch (e) {
      if (!(e instanceof ThrownNulError)) throw e;
      return new ThrownInstallErrorError({ kind: ErrorKind.InvalidCharacter });
    }
    const workTree = pinned(concat(letters("--work-tree="), tmpPath.bytes()));
    const resolved = self.value.task!.requestGitCheckout().resolved;
    const source = pinned(concat(letters("--source="), resolved));
    const step: Step = { kind: StepKind.Checkout, value: tree };
    const old = self.value.step;
    self.value.step = step;
    dropGitRunnerStep(old);
    // git writes each symlink as a plain file that holds its target, and
    // `copyLinkedFiles` processes those files afterwards.
    return GitSubprocess.spawnWith(
      self,
      [
        gitDir,
        workTree.bytes(),
        letters("-c"),
        letters("core.longpaths=true"),
        letters("-c"),
        letters("core.symlinks=false"),
        letters("restore"),
        letters("--quiet"),
        source.bytes(),
        letters("--worktree"),
        letters("--"),
        letters("."),
      ],
      untilNul(index2),
    );
  }

  /**
   * Spawns `git <args>` with stdout and stderr captured. On `Ok` the child
   * may already have exited.
   */
  static spawn(self: Pinned<RefPtr<GitSubprocess>>, args: Lasting<Bytes[]>): true | ThrownInstallErrorError {
    "use inline";
    return GitSubprocess.spawnWith(self, args, null);
  }

  /** `variable` is an extra `KEY=VALUE` environment entry for this child only. */
  static spawnWith(self: Pinned<RefPtr<GitSubprocess>>, args: Lasting<Bytes[]>, variable: Bytes | null): true | ThrownInstallErrorError {
    const packagemanager = self.value.getManager();
    const env = packagemanager.gitEnv;
    const env2 = env!;
    const git = env2.git;
    if (git === null) {
      self.value.logFailure(
        `"git" is not installed (needed for "${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(self.value.name), f))}")`,
      );
      return new ThrownInstallErrorError({ kind: ErrorKind.Sys, value: SystemErrno.ENOENT });
    }
    const argv = pinned(roomy<Bytes>(args.length + 5));
    // No git command that an install runs executes hooks or recurses into submodules.
    let result: Bytes;
    try {
      result = newCString(zBoxAsBytes(git));
    } catch (e) {
      if (!(e instanceof ThrownNulError)) throw e;
      return new ThrownInstallErrorError({ kind: ErrorKind.InvalidCharacter });
    }
    argv.push(result);
    for (const arg of SPAWN_WITH_TABLE) {
      let bytes: Bytes;
      try {
        bytes = newCString(arg);
      } catch (e) {
        if (!(e instanceof ThrownNulError)) throw e;
        return new ThrownInstallErrorError({ kind: ErrorKind.InvalidCharacter });
      }
      argv.push(bytes);
    }
    for (const arg of args) {
      let bytes: Bytes;
      try {
        bytes = newCString(arg);
      } catch (e) {
        if (!(e instanceof ThrownNulError)) throw e;
        return new ThrownInstallErrorError({ kind: ErrorKind.InvalidCharacter });
      }
      argv.push(bytes);
    }
    const all = argv.all();
    const argv2 = pinned(new Vec<Bytes | null>());
    for (const item of all) argv2.push(untilNul(item));
    for (const item of [null] as const) argv2.push(item);
    // Without `variable`, the list ends one place earlier.
    const envp = pinned(new Vec<Bytes | null>());
    envp.add(env2.envp.unterminated());
    envp.pushAll(variable !== null ? variable : null, null);
    self.value.readError = null;
    self.value.exitStatus = null;
    self.value.remainingFds = 0;
    // The kernel kills the child when bun dies, so no git outlives the install.
    const spawnOptions = pinned(
      new SpawnOptions(
        /* stdin */ { kind: SpawnProcessStdioKind.Ignore },
        /* stdout */ { kind: SpawnProcessStdioKind.Buffer },
        /* stderr */ { kind: SpawnProcessStdioKind.Buffer },
        /* ipc */ null,
        /* extraFds */ [],
        /* cwd */ NOTHING,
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
    const argv3 = newCStrList(argv2.all());
    const env3 = newCStrList(envp.all());
    const env4: Lasting<(Bytes | null)[]> | null = env3;
    let spawned: Pinned<SpawnResult>;
    try {
      let spawnResult: Pinned<SpawnResult> | ThrownSysErrorError;
      try {
        spawnResult = spawnProcess(spawnOptions, argv3, env4);
      } catch (e) {
        if (!(e instanceof ThrownSpawnErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromSpawnErrorError(e.error));
      }
      if (spawnResult instanceof ThrownSysErrorError) throw spawnResult;
      spawned = spawnResult;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
    }
    let xLives = true;
    try {
      // `envp` borrows from `gitEnv`. The exit handler, which may run below, replaces `gitEnv`
      // after `Step.Config`.
      const old = spawned.stdout;
      spawned.stdout = null;
      const x = spawned.memfds[1];
      const oldStderr = spawned.stderr;
      spawned.stderr = null;
      const posixBufferedReaders: Lasting<[Pinned<PosixBufferedReader>, Pinned<File> | null, boolean][]> = [
        [self.value.stdout, old, x],
        [self.value.stderr, oldStderr, spawned.memfds[2]],
      ];
      for (const [reader, pipe, isMemfd] of posixBufferedReaders) {
        let pipeLives = true;
        try {
          if (pipe === null) continue;
          pipeLives = false;
          let pipeLives2 = true;
          try {
            if (isMemfd) {
              pipeLives2 = false;
              reader.startMemfd(pipe);
              continue;
            }
            failureOf(() => setNonblocking(pipe.handle), ThrownSysErrorError);
            self.value.remainingFds = ((self.value.remainingFds + 1) << 24) >> 24;
            reader.updateFlags(f => {
              f.value |= READER_FLAGS_NONBLOCKING | READER_FLAGS_SOCKET;
            });
            let result: ReadResult;
            try {
              pipeLives2 = false;
              result = reader.startExclusivePipe(pipe);
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
            }
            self.value.noteReadResult(result);
          } finally {
            if (pipeLives2) pipe.drop();
          }
        } finally {
          if (pipeLives) {
            if (pipe !== null) pipe.drop();
          }
        }
      }
      xLives = false;
      const process = spawnResultToProcessHandle(spawned, self.value.eventLoop);
      let processLives = true;
      try {
        process.setExitOwner(self);
        const rusage: Gc<Ref<i64>> = new Ref<i64>(0n);
        const exit = Process.watchOrExit(process.value, rusage);
        if (exit !== null) {
          exit.dispatch(rusage.value);
        } else {
          processLives = false;
          const old = self.value.process;
          self.value.process = process;
          if (old !== null) dropProcessHandle(old);
        }
        return true;
      } finally {
        if (processLives) dropProcessHandle(process);
      }
    } finally {
      if (xLives) dropSpawnResult(spawned);
    }
  }

  /** The child has exited and both readers are done; ready for the next `spawn`. */
  resetPolls(): void {
    const old = this.process;
    this.process = null;
    if (old !== null) dropProcessHandle(old);
    this.stdout.reset();
    this.stderr.reset();
  }

  static onProcessExit(self: Pinned<RefPtr<GitSubprocess>>, status: SpawnProcessStatus, given: Rusage): void {
    "use inline";
    self.value.exitStatus = status;
    gitSubprocessMaybeFinished(self);
  }

  reader(kind: Kind): Pinned<PosixBufferedReader> {
    "use inline";
    if (kind === Kind.Stdout) return this.stdout;
    return this.stderr;
  }

  static onIo(self: Pinned<RefPtr<GitSubprocess>>, kind: Kind, event: IoEvent): void {
    "use inline";
    if (self.value.noteReadResult(self.value.reader(kind).read(event))) gitSubprocessMaybeFinished(self);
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
        if (this.readError === null) this.readError = err;
        break;
      }
    }
    this.remainingFds = ((this.remainingFds - 1) << 24) >> 24;
    return true;
  }

  /** The child has exited and its output is collected. */
  static onCommandExit(self: Pinned<RefPtr<GitSubprocess>>, status: SpawnProcessStatus, stdout: Bytes, stderr: Bytes): void {
    const ok = status.kind === StatusKind.Exited && status.value.code === 0 && self.value.readError === null;
    const value: Step = { kind: StepKind.Config };
    const step2 = self.value.step;
    self.value.step = value;
    const step = step2;
    let oldLives = true;
    try {
      // "remote: Repository not found." / "fatal: repository '<url>' does not exist"
      const notFound =
        !ok &&
        step2.kind === StepKind.Clone &&
        ((contains(stderr, letters("remote:")) && contains(stderr, letters("not")) && contains(stderr, letters("found"))) ||
          contains(stderr, letters("does not exist")));
      // `git fetch` exits with 1 when another install updated a ref first. A second fetch finds
      // that ref already up to date, so it has nothing to write.
      const lostARef = step2.kind === StepKind.Fetch && !step2.isRetry && status.kind === StatusKind.Exited && status.value.code === 1;
      // `Fetch` and `Clone` report later, because they hold on to git's output until the last URL
      // has failed.
      if (!ok) {
        if (step2.kind === StepKind.Log || step2.kind === StepKind.ListTree || step2.kind === StepKind.Checkout)
          self.value.reportFailure(status, stderr);
      }
      const name = forTerminal(self.value.name);
      switch (step2.kind) {
        case StepKind.Config: {
          // Exit code 1 means that neither setting is configured. Any other failure is
          // treated the same way.
          const configured = ok ? stdout : NOTHING;
          const env = GitEnv.new(configured);
          const packagemanager = self.value.getManager();
          packagemanager.gitEnv = env;
          self.value.resetPolls();
          const result = GitSubprocess.begin(self);
          if (result instanceof ThrownInstallErrorError) {
            const err = result.error;
            self.value.fail(err);
            return;
          }
          return;
        }
        case StepKind.Fetch: {
          const { repo, url } = step2;
          oldLives = false;
          let repoLives = true;
          try {
            if (ok) {
              self.value.finishOnPool({ kind: FinalizeKind.Repo });
              return;
            }
            self.value.resetPolls();
            if (!lostARef) self.value.holdOutput(stderr);
            // git exits with 128 when it cannot reach the remote. Any other code, or an error
            // message that names the clone's own folder, means the cached clone is damaged.
            const x = status.kind === StatusKind.Exited && !(status.value.code === 0 || status.value.code === 128);
            const isDamaged = x || contains(stderr, bareRepoFolderName(self.value.task!.id).bytes());
            let next: true | ThrownInstallErrorError;
            if (lostARef) {
              repoLives = false;
              next = GitSubprocess.spawnFetch(self, repo, url.bytes(), true);
            } else if (isDamaged) {
              repoLives = false;
              repo.drop();
              self.value.urls.push(url);
              next = GitSubprocess.spawnClone(self, true);
            } else if (self.value.urls.length !== 0) {
              repoLives = false;
              next = GitSubprocess.fetchNext(self, repo);
            } else {
              const value = pinned(new Buf());
              const slot = self.value.cloneOutput;
              const old = pinned(slot.moved());
              slot.become(value);
              self.value.reportFailure(status, old.bytes());
              self.value.logFailure(`"git fetch" for "${formatted(f => escapeControlCharsFmt_RedactedBStr(name, f))}" failed`);
              next = new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
            }
            if (next instanceof ThrownInstallErrorError) {
              const err = next.error;
              self.value.fail(err);
              return;
            }
            return;
          } finally {
            if (repoLives) repo.drop();
          }
        }
        case StepKind.Clone: {
          const { url, replaces } = step2;
          if (ok) {
            const old = self.value.staging;
            self.value.staging = null as CacheStaging | null;
            const staging = old!;
            self.value.finishOnPool({ kind: FinalizeKind.PublishRepo, first: staging, second: url, third: replaces });
            return;
          }
          self.value.holdOutput(stderr);
          if (self.value.urls.length !== 0) {
            // Try the next URL form (ssh after https), even after "not found": hosts also
            // say that about a private repository that the login cannot access.
            const old = self.value.staging;
            self.value.staging = null as CacheStaging | null;
            if (old !== null) dropCacheStaging(old);
            self.value.resetPolls();
            const result = GitSubprocess.spawnClone(self, replaces);
            if (result instanceof ThrownInstallErrorError) {
              const err = result.error;
              self.value.fail(err);
              return;
            }
            return;
          }
          const value = pinned(new Buf());
          const slot = self.value.cloneOutput;
          const old = pinned(slot.moved());
          slot.become(value);
          self.value.reportFailure(status, old.bytes());
          self.value.logFailure(`"git clone" for "${formatted(f => escapeControlCharsFmt_RedactedBStr(name, f))}" failed`);
          self.value.fail(notFound ? { kind: ErrorKind.RepositoryNotFound } : { kind: ErrorKind.InstallFailed });
          return;
        }
        case StepKind.Log: {
          const commit = trim(stdout, letters(" \t\r\n"));
          // With `--ignore-missing`, git prints nothing and exits with 0 if no HEAD resolves.
          self.value.finishCommit(ok && commit.length !== 0 ? Buf.of(commit) : null);
          return;
        }
        case StepKind.ListTree: {
          const gitDir = step2.value;
          if (ok) {
            self.value.resetPolls();
            const result = GitSubprocess.spawnCheckout(self, gitDir.bytes(), Buf.of(stdout));
            if (result instanceof ThrownInstallErrorError) {
              const err = result.error;
              self.value.fail(err);
              return;
            }
            return;
          }
          self.value.logFailure(`"git ls-tree" for "${formatted(f => escapeControlCharsFmt_RedactedBStr(name, f))}" failed`);
          self.value.fail({ kind: ErrorKind.InstallFailed });
          return;
        }
        case StepKind.Checkout: {
          const tree = step2.value;
          if (ok) {
            const old = self.value.staging;
            self.value.staging = null;
            const staging = old!;
            self.value.finishOnPool({ kind: FinalizeKind.PublishCheckout, first: staging, second: tree });
            return;
          }
          // An older git prints "git: 'restore' is not a git command."
          if (contains(stderr, letters("'restore'"))) {
            printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} git dependencies need git 2.24 or newer\n`);
          }
          self.value.logFailure(`"git restore" for "${formatted(f => escapeControlCharsFmt_RedactedBStr(name, f))}" failed`);
          self.value.fail({ kind: ErrorKind.InstallFailed });
          return;
        }
      }
      unreachable();
    } finally {
      if (oldLives) dropGitRunnerStep(step);
    }
    unreachable();
  }

  /** Mirrors git's stderr and termination kind, which name the cause. */
  reportFailure(status: SpawnProcessStatus, stderr: Bytes): void {
    const isRequired = this.isRequired();
    // `--silent` drops warnings.
    if (!isRequired && logLevelIsSilent(this.getManager().options.logLevel)) return;
    const err = this.readError;
    this.readError = null;
    let cause: string;
    if (err !== null) {
      cause = `reading the output of git failed: ${displayed(err)}`;
    } else if (status.kind === StatusKind.Exited && err === null) {
      const exit = status.value;
      cause = `git failed with exit code ${exit.code}`;
    } else if (status.kind === StatusKind.Signaled && err === null) {
      const sig = status.value;
      cause = `git failed with signal ${sig}`;
    } else if (status.kind === StatusKind.Err && err === null) {
      const statusErr = status.value;
      cause = `spawning git failed: ${displayed(statusErr)}`;
    } else {
      cause = "git failed with unknown status";
    }
    if (isRequired) {
      if (enableColorFor(Destination.Stderr)) {
        printTo(Destination.Stderr, `\u001b[0m\u001b[31merror\u001b[0m\u001b[2m:\u001b[0m ${cause}\n`);
      } else {
        printTo(Destination.Stderr, `error: ${cause}\n`);
      }
    } else {
      if (enableColorFor(Destination.Stderr)) {
        printTo(Destination.Stderr, `\u001b[33mwarn\u001b[0m\u001b[2m:\u001b[0m ${cause}\n`);
      } else {
        printTo(Destination.Stderr, `warn: ${cause}\n`);
      }
      flush();
    }
    if (stderr.length !== 0) {
      const ew = errorWriter();
      failureOf(() => ew.print(formatted(f => escapeControlCharsMultilineFmt_RedactedBStr(stderr, f))), ThrownErrorError);
      if (!(stderr.length > 0 && stderr[stderr.length - 1] === 10)) failureOf(() => ew.writeAll(letters("\n")), ThrownErrorError);
    }
    flush();
  }

  /** Fails the task with `err`. */
  fail(err: InstallErrorError): void {
    if (this.task!.job.kind === JobKind.GitCommit) {
      this.finishCommit(null);
      return;
    }
    const staging = this.staging;
    this.staging = null;
    this.finishOnPool({ kind: FinalizeKind.Failed, staging, err });
  }

  /**
   * Drops the owning ref: the process handle and readers are torn down on
   * this (the event loop's) thread, and the git slot is free again.
   */
  release(): Task {
    "use inline";
    const { task, owner: old } = this;
    this.owner = null;
    old!.drop(GitSubprocess);
    return uniqueFromRaw<Task>(task);
  }

  /**
   * Hands a clone or checkout task to the thread pool for `finalize`.
   * `Task.callback` pushes the task onto `resolveTasks`.
   */
  finishOnPool(finalize: Finalize): void {
    let finalizeLives = true;
    try {
      const task = this.release();
      finalizeLives = false;
      task.gitFinalize = finalize;
      THREAD_POOL.derefTrue();
      threadPoolSchedule(intoBatch(task));
      return;
    } finally {
      if (finalizeLives) dropFinalize(finalize);
    }
  }

  /** Hands the finished commit lookup to `resolveTasks`. */
  finishCommit(found: Pinned<Buf> | null): void {
    const task = this.release();
    const job = task.job;
    if (job.kind !== JobKind.GitCommit) unreachable();
    const sha = job.sha;
    if (found !== null) {
      sha.become(found);
      task.status = InstallPackageManagerTaskStatus.Success;
    } else {
      task.status = InstallPackageManagerTaskStatus.Fail;
    }
    unboundedQueuePush(INBOX.resolveTasks, task);
    wake(INBOX);
  }
}

function gitSubprocessMaybeFinished(self: Pinned<RefPtr<GitSubprocess>>): void {
  "use tool";
  if (self.value.remainingFds !== 0) return;
  const status = self.value.exitStatus;
  self.value.exitStatus = null;
  if (status === null) return;
  const stdout = pinned(self.value.stdout.takeFinalBuffer());
  const stderr = pinned(self.value.stderr.takeFinalBuffer());
  GitSubprocess.onCommandExit(self, status, stdout.bytes(), stderr.bytes());
}

class ThrownStrAndSysErrorError {
  constructor(readonly error: [string, Pinned<SysErrorError>]) {}
}
