"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../rust/core.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { storedAll } from "../../rust/pointers.ts";
import { pinned } from "../../rust/vec.ts";
import { letters, load64, store64, u64 } from "dough";
import { LOC_EMPTY, Log, type Source } from "../ast/index.ts";
import { handleOom2 } from "../bun-core/global.ts";
import { MutableString } from "../bun-core/string/mutable-string.ts";
import { fdCwd } from "../bun-core/util.ts";
import { ThrownHttpErrorError } from "../http/error.ts";
import {
  ErrorKind,
  type InstallErrorError,
  ThrownInstallErrorError,
  errorFromHttpErrorError,
  errorFromSysErrorError,
  errorName,
} from "./error.ts";
import type { ExtractTarball } from "./extract-tarball.ts";
import { type Finalize, finalizeRun } from "./git-runner.ts";
import type { ExtractData } from "./index.ts";
import type { Lockfile } from "./lockfile.ts";
import { dropFinalize } from "./members.ts";
import { CallbackKind, type NetworkTask, withLoadedManifestOfCallback } from "./network-task.ts";
import { type PackageManifest, type PackageVersionResponse, PackageVersionResponseKind, getPackageMetadata } from "./npm.ts";
import { INBOX } from "./package-manager.ts";
import { type TemporaryDirectory, pinsTarballs } from "./package-manager/package-manager-directories.ts";
import type { PackageManager } from "./package-manager/process-dependency-list.ts";
import { type Callback, type PatchTask, callbackApplyMut } from "./patch-install.ts";
import type { ResolutionType } from "./resolution.ts";
import { appendTo } from "../model/ast.ts";
import { errorWriter, flush } from "../model/core/output.ts";
import { wake } from "../model/install/package-manager-real.ts";
import { inflated as installPackageManagerTaskInflated } from "../model/install/package-manager-task.ts";
import { bunThreadingAfterTasks } from "../model/threading.ts";
import { unboundedQueuePush } from "../model/threading/unbounded-queue.ts";
import { update } from "../model/wyhash.ts";
import { uniqueFromRaw } from "../ptr/index.ts";
import { FileSystem } from "../resolver/index.ts";
import type { VersionType } from "../semver/version.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import { Task as ThreadingThreadPoolTask } from "../threading/thread-pool.ts";
import { Wyhash11 } from "../wyhash/index.ts";

export function getNetworkOfJob(job: Job): Pinned<NetworkTask> {
  switch (job.kind) {
    case JobKind.PackageManifest:
      return job.network;
    default:
      unreachable();
  }
}

export function getSourceOfJob(job: Job): TarballSource {
  switch (job.kind) {
    case JobKind.Extract:
      return job.source;
    default:
      unreachable();
  }
}

export function getValueOfTarballSource(tarballSource: TarballSource): Pinned<NetworkTask> | null {
  switch (tarballSource.kind) {
    case TarballSourceKind.Network:
      return tarballSource.value;
    default:
      unreachable();
  }
}

export function withDataOfJob(job: Job, value: Pinned<ExtractData> | null): Job {
  switch (job.kind) {
    case JobKind.Extract:
      return { kind: JobKind.Extract, tarball: job.tarball, source: job.source, data: value };
    case JobKind.GitCheckout:
      return { kind: JobKind.GitCheckout, request: job.request, data: value };
    default:
      unreachable();
  }
}

export function withManifestOfJob(job: Job, value: Pinned<PackageManifest> | null): Job {
  switch (job.kind) {
    case JobKind.PackageManifest:
      return { kind: JobKind.PackageManifest, name: job.name, network: job.network, tempDir: job.tempDir, manifest: value };
    default:
      unreachable();
  }
}

export function withSourceOfJob(job: Job, value: TarballSource): Job {
  switch (job.kind) {
    case JobKind.Extract:
      return { kind: JobKind.Extract, tarball: job.tarball, source: value, data: job.data };
    default:
      unreachable();
  }
}

export class Task {
  constructor(
    public job: Job,
    /** default: `Status.Waiting` */
    public status: Status,
    /** default: `thread_pool::Task { callback: Task::callback }` */
    readonly threadpoolTask: Inline<Pinned<ThreadingThreadPoolTask>>,
    readonly log: Log,
    readonly id: Id,
    /** default: `null` */
    public err: InstallErrorError | null,
    /** The filesystem tail of a clone or checkout task; `callback` runs it. default: `null` */
    public gitFinalize: Finalize | null,
  ) {}

  /** In a slot of `manager.preallocated_resolve_tasks`. */
  static create(manager: PackageManager, id: Id, job: Job): Task {
    const task = new Task(
      job,
      Status.Waiting,
      new ThreadingThreadPoolTask(taskCallback),
      Log.init(),
      id,
      /* err */ null,
      /* gitFinalize */ null,
    );
    return uniqueFromRaw<Task>(task);
  }

  tarball(): Pinned<ExtractTarball> {
    "use inline";
    const job = this.job;
    if (job.kind === JobKind.Extract) return job.tarball;
    unreachable();
  }

  requestGitClone(): GitCloneRequest {
    "use inline";
    const job = this.job;
    if (job.kind === JobKind.GitClone) return job.request;
    unreachable();
  }

  requestGitCommit(): GitCommitRequest {
    "use inline";
    const job = this.job;
    if (job.kind === JobKind.GitCommit) return job.request;
    unreachable();
  }

  requestGitCheckout(): Pinned<GitCheckoutRequest> {
    "use inline";
    const job = this.job;
    if (job.kind === JobKind.GitCheckout) return job.request;
    unreachable();
  }
}

/** An ID that lets us register a callback without keeping the same pointer around */
export type Id = u64;

export function idForNpmPackage(packageName: Bytes, version: VersionType<u64>): Id {
  const hasher = Wyhash11.init(0n);
  update(hasher, letters("npm-package:"));
  update(hasher, packageName);
  update(hasher, letters("@"));
  // Not the bytes of `version`: the offset of a long tag moves when the lockfile is cleaned.
  const major = version.major;
  const minor = version.minor;
  const patch = version.patch;
  const hash = version.tag.pre.hash;
  const versionHash = version.tag.build.hash;
  update(
    hasher,
    storedAll<[u64, u64, u64, u64, u64]>([[major, minor, patch, hash, versionHash]], 40, (bytes, to, at) => {
      store64(to, at, load64(to, at) | bytes[0]);
      store64(to, at + 8, load64(to, at + 8) | bytes[1]);
      store64(to, at + 16, load64(to, at + 16) | bytes[2]);
      store64(to, at + 24, load64(to, at + 24) | bytes[3]);
      store64(to, at + 32, load64(to, at + 32) | bytes[4]);
    }),
  );
  return hasher.final();
}

export function idForManifest(name: Bytes): Id {
  const hasher = Wyhash11.init(0n);
  update(hasher, letters("manifest:"));
  update(hasher, name);
  return hasher.final();
}

export function idForTarball(url: Bytes): Id {
  const hasher = Wyhash11.init(0n);
  update(hasher, letters("tarball:"));
  update(hasher, url);
  return hasher.final();
}

export function idForGitClone(url: Bytes): Id {
  const hasher = Wyhash11.init(0n);
  update(hasher, url);
  // @truncate to u61 then widen to u64 — keep low 61 bits
  return 0x8000000000000000n | (hasher.final() & 0x1fffffffffffffffn);
}

export function idForGitCheckout(url: Bytes, resolved: Bytes): Id {
  const hasher = Wyhash11.init(0n);
  update(hasher, url);
  update(hasher, letters("@"));
  update(hasher, resolved);
  return 0xa000000000000000n | (hasher.final() & 0x1fffffffffffffffn);
}

/** Not persisted: only keys the in-memory `gitCommits` cache and `taskQueue`. */
export function idForGitCommit(url: Bytes, committish: Bytes): Id {
  const hasher = Wyhash11.init(0n);
  update(hasher, url);
  update(hasher, letters("#"));
  update(hasher, committish);
  return 0xc000000000000000n | (hasher.final() & 0x1fffffffffffffffn);
}

export function taskCallback(task: Pinned<ThreadingThreadPoolTask> | null): void {
  const task2 = uniqueFromRaw(task!.owner as Task);
  const base = Log.init();
  const copy_ = new Task(
    task2.job,
    task2.status,
    new ThreadingThreadPoolTask(taskCallback),
    new Log(base.warnings, base.errors, base.msgs, task2.log.level, base.lineColumnTracker),
    task2.id,
    task2.err,
    task2.gitFinalize,
  );
  let copyPartLives = true;
  let copyLives = true;
  try {
    // Body of the switch; arms exit via `break 'body;` so the
    // trailing block (patch + push + wake) and `Output.flush()` run
    // unconditionally afterwards.
    block: {
      const job = copy_.job;
      matched: {
        switch (job.kind) {
          case JobKind.PackageManifest: {
            const name = job.name;
            const network = job.network;
            const tempDir = job.tempDir;
            let manifest = job.manifest;
            // Take ownership so the
            // multi-MB manifest buffer drops on every exit of this arm
            // instead of staying live on the NetworkTask until recycle.
            const body: Pinned<MutableString> | null = network.responseBuffer;
            bunThreadingAfterTasks(() => {
              const old = pinned(body!.moved());
              body!.become(MutableString.default());
            });
            const metadata = network.response.metadata;
            if (metadata === null) {
              // Handle the case when metadata is null (e.g., network failure before receiving headers)
              const source = network.response.fail;
              const err: InstallErrorError = source !== null ? errorFromHttpErrorError(source) : { kind: ErrorKind.HTTPError };
              copy_.log.addErrorFmt<Pinned<Source> | null>(
                null,
                LOC_EMPTY,
                `${errorName(err)} downloading package manifest ${asUtf8(name)}`,
              );
              copy_.err = err;
              copy_.status = Status.Fail;
              break block;
            }
            const result = caught(() => installPackageManagerTaskInflated(metadata, body.slice()), ThrownHttpErrorError);
            if (result instanceof ThrownHttpErrorError) {
              const err = result.error;
              bunThreadingAfterTasks(() => {
                const job = task2.job;
                if (job.kind !== JobKind.PackageManifest) unreachable();
                const network = job.network;
                network.response.fail = err;
                unboundedQueuePush(INBOX.networkTasks, network);
              });
              wake(INBOX);
              return;
            }
            const inflated = result;
            const networkCallback = network.callback;
            if (networkCallback.kind !== CallbackKind.PackageManifest) unreachable();
            let loadedManifest = networkCallback.loadedManifest;
            const isExtendedManifest = networkCallback.isExtendedManifest;
            const registry = networkCallback.registry;
            bunThreadingAfterTasks(() => {
              loadedManifest = null;
              network.callback = withLoadedManifestOfCallback(network.callback, loadedManifest);
            });
            let packageVersionResponse: PackageVersionResponse | ThrownInstallErrorError;
            const bytes: Bytes | null = inflated !== null ? inflated.bytes() : null;
            const bytes2: Bytes = body.slice();
            packageVersionResponse = getPackageMetadata(
              registry,
              metadata,
              bytes ?? bytes2,
              copy_.log,
              name,
              loadedManifest,
              tempDir,
              isExtendedManifest,
            );
            if (packageVersionResponse instanceof ThrownInstallErrorError) {
              const err = packageVersionResponse.error;
              copy_.err = err;
              copy_.status = Status.Fail;
              break block;
            }
            const v = packageVersionResponse;
            const packageManifest = v;
            if (packageManifest.kind === PackageVersionResponseKind.Fresh || packageManifest.kind === PackageVersionResponseKind.Cached) {
              const result = packageManifest.value;
              copy_.status = Status.Success;
              manifest = result;
              copy_.job = withManifestOfJob(copy_.job, manifest);
              break block;
            }
            copy_.log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `404 - GET ${asUtf8(name)}`);
            copy_.status = Status.Fail;
            break block;
          }
          case JobKind.Extract: {
            const source = job.source;
            switch (source.kind) {
              case TarballSourceKind.Network:
                if (source.value !== null) {
                  const tarball = job.tarball;
                  let data = job.data;
                  // Streaming extraction never reaches this callback: the
                  // HTTP thread drives `TarballStream.drainTask`, which
                  // fills in `data`/`this.status` and pushes to
                  // `resolveTasks` directly from `TarballStream.finish()`.
                  // This path is the buffered fallback — feature flag off,
                  // non-2xx status, or the whole body arrived in a single
                  // chunk before streaming could commit.
                  // Take ownership so the
                  // tarball body drops on every exit of this arm.
                  const buffer: Pinned<MutableString> | null = getValueOfTarballSource(getSourceOfJob(copy_.job))!.responseBuffer;
                  bunThreadingAfterTasks(() => {
                    const old = pinned(buffer!.moved());
                    buffer!.become(MutableString.default());
                  });
                  const buffer2 = buffer!;
                  // `path` and `normalize` are computed on the main thread when the
                  // task is enqueued. This callback runs on a ThreadPool worker and must not
                  // read `manager.lockfile.packages` / `manager.lockfile.buffers.stringBytes`:
                  // the main thread may reallocate those buffers concurrently while processing
                  // other dependencies.
                  const tarballRun: Pinned<ExtractData> | ThrownInstallErrorError = tarball.run(copy_.log, buffer2.slice());
                  if (tarballRun instanceof ThrownInstallErrorError) {
                    const err = tarballRun.error;
                    copy_.err = err;
                    copy_.status = Status.Fail;
                    break block;
                  }
                  const v = tarballRun as Pinned<ExtractData>;
                  data = v as Pinned<ExtractData> | null;
                  copy_.job = withDataOfJob(copy_.job, data);
                  copy_.status = Status.Success;
                  break matched;
                }
                if (source.value === null) unreachable();
                unreachable();
              case TarballSourceKind.Local: {
                const tarball = job.tarball;
                let data = job.data;
                const path = source.path;
                const normalize = source.normalize;
                const andExtract = readAndExtract(tarball, path, normalize, copy_.log);
                if (andExtract instanceof ThrownInstallErrorError) {
                  const err = andExtract.error;
                  copy_.err = err;
                  copy_.status = Status.Fail;
                  break block;
                }
                const v = andExtract as Pinned<ExtractData>;
                data = v as Pinned<ExtractData> | null;
                copy_.job = withDataOfJob(copy_.job, data);
                copy_.status = Status.Success;
                break matched;
              }
            }
            unreachable();
          }
          case JobKind.GitClone:
          case JobKind.GitCheckout:
            finalizeRun(copy_);
            break;
          case JobKind.GitCommit:
            unreachable();
        }
      }
    }
    // Runs after the switch on all paths.
    const status = copy_.status;
    const job = copy_.job as Job;
    if (status === Status.Success && job.kind === JobKind.GitCheckout) {
      const request = job.request;
      const pt = request.applyPatchTask;
      request.applyPatchTask = null;
      if (pt !== null) {
        // `defer pt.deinit()` → Box<PatchTask> drops at end of this block
        pt.getApply();
        handleOom2(true);
        // `defer pt.callback.apply.logger.deinit()` → `Log` drops with `pt`.
        const ref = new Ref<Callback>(pt.callback);
        const result = callbackApplyMut(ref);
        pt.callback = ref.value;
        result.logger.print(errorWriter());
      }
    }
    copyPartLives = false;
    bunThreadingAfterTasks(() => {
      const lhs = copy_.job as Job;
      const lhs2 = copy_.status as Status;
      const lhs3 = copy_.err;
      const lhs4 = copy_.gitFinalize;
      task2.job = lhs;
      task2.status = lhs2;
      task2.err = lhs3;
      task2.gitFinalize = lhs4;
      appendTo(copy_.log, task2.log);
      unboundedQueuePush(INBOX.resolveTasks, task2);
    });
    wake(INBOX);
    flush();
    return;
  } finally {
    if (copyLives) {
      if (copyPartLives) {
        if (copy_.gitFinalize !== null) dropFinalize(copy_.gitFinalize);
      }
    }
  }
}

function readAndExtract(
  tarball: Pinned<ExtractTarball>,
  tarballPath: Bytes,
  normalize: boolean,
  log: Log,
): Pinned<ExtractData> | ThrownInstallErrorError {
  let bytes: Pinned<Buf>;
  if (normalize) {
    // Resolves
    // a user-provided relative path against `bun.fs.FileSystem.instance.top_level_dir`
    // (the absolute project root cached at startup — NOT the live process cwd).
    // `File.readFromUserInput` takes that base
    // explicitly (T1 `bun_sys` cannot depend on T5 `fs`), so thread it
    // through here from the install crate's `FileSystem` shim.
    try {
      bytes = File.readFromUserInput(fdCwd(), FileSystem.get().topLevelDir(), tarballPath);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
    }
  } else {
    try {
      bytes = File.readFromFd(fdCwd(), tarballPath);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
    }
  }
  // `defer allocator.free(bytes)` → Vec<u8> drops at scope exit
  const result = tarball.run(log, bytes.bytes());
  if (result instanceof ThrownInstallErrorError) return result;
  return result;
}

export const enum Status {
  Waiting,
  Success,
  Fail,
}

/** What to do. The last field of each variant is the result, set if the task succeeds. */
export const enum JobKind {
  PackageManifest,
  Extract,
  GitClone,
  /** `git log`: resolve a committish of a cloned repository to a commit SHA. */
  GitCommit,
  GitCheckout,
}
export type Job =
  | {
      readonly kind: JobKind.PackageManifest;
      readonly name: Bytes;
      readonly network: Pinned<NetworkTask>;
      readonly tempDir: TemporaryDirectory | null;
      readonly manifest: Pinned<PackageManifest> | null;
    }
  | {
      readonly kind: JobKind.Extract;
      readonly tarball: Pinned<ExtractTarball>;
      readonly source: TarballSource;
      readonly data: Pinned<ExtractData> | null;
    }
  | { readonly kind: JobKind.GitClone; readonly request: GitCloneRequest }
  | { readonly kind: JobKind.GitCommit; readonly request: GitCommitRequest; readonly sha: Pinned<Buf> }
  | { readonly kind: JobKind.GitCheckout; readonly request: Pinned<GitCheckoutRequest>; readonly data: Pinned<ExtractData> | null };

export const enum TarballSourceKind {
  /** `null` while it is streamed, until `TarballStream.finish`. */
  Network,
  Local,
}
export type TarballSource =
  | { readonly kind: TarballSourceKind.Network; readonly value: Pinned<NetworkTask> | null }
  | { readonly kind: TarballSourceKind.Local; readonly path: Bytes; readonly normalize: boolean };

export class GitCloneRequest implements Value {
  constructor(
    readonly name: Bytes,
    readonly url: Bytes,
  ) {}
}

export class GitCommitRequest implements Value {
  constructor(
    /** The clone task whose bare repository is searched. */
    readonly cloneId: Id,
    readonly name: Bytes,
    readonly committish: Bytes,
  ) {}
}

/** What a fetch is for. */
export const enum SubjectKind {
  /** A URL, a file or a repository. What arrives becomes the package of the dependency. */
  Dependency,
  /** A package that the lockfile has. `reachedBy` may resolve to another package, or to none. */
  Package,
}
export type Subject =
  | { readonly kind: SubjectKind.Dependency; readonly value: u32 }
  | { readonly kind: SubjectKind.Package; readonly id: u32; readonly reachedBy: u32 };

export function subjectDependency(self: Subject): u32 {
  "use inline";
  const id = self.kind === SubjectKind.Dependency ? self.value : self.kind === SubjectKind.Package ? self.reachedBy : unreachable();
  return id;
}

export function subjectPackage(self: Subject, lockfile: Lockfile): u32 {
  "use inline";
  if (self.kind === SubjectKind.Dependency) {
    const id = self.value;
    return lockfile.buffers.resolutions.room[id];
  }
  return self.id;
}

export function subjectStaysUnpinned(self: Subject, manager: PackageManager): boolean {
  "use inline";
  return self.kind === SubjectKind.Package && !pinsTarballs(manager);
}

export class GitCheckoutRequest implements Value {
  constructor(
    readonly subject: Subject,
    readonly name: Bytes,
    readonly url: Bytes,
    readonly resolved: Bytes,
    readonly resolution: Inline<Pinned<ResolutionType<u64>>>,
    public applyPatchTask: PatchTask | null,
  ) {}
}

export class ThrownId implements Value {
  constructor(readonly error: u64) {}
}
