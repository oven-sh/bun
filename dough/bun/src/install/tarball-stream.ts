"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, cut, startsWith } from "../../rust/bytes.ts";
import { Ref, caught, failureOf, unreachable } from "../../rust/core.ts";
import { Formatter, displayed, formatted } from "../../rust/formatting.ts";
import { usizeOf } from "../../rust/integers.ts";
import { type Aim, aimed } from "../../rust/pointers.ts";
import { pinned } from "../../rust/vec.ts";
import { i64, lastingOf, letters } from "dough";
import {
  EntryWriter,
  WriteStrategy,
  directoryMode,
  firstPathComponent,
  osPath,
  skipPathComponents,
  unrootedEntryDestination,
} from "../archive/index.ts";
import { npmEntryDestination } from "../archive/npm-path.ts";
import { LOC_EMPTY, type Log, type Source } from "../ast/index.ts";
import { BUN_INSTALL_STREAMING_DRAIN_THRESHOLD, BUN_INSTALL_STREAMING_MIN_SIZE } from "../bun-core/env-var.ts";
import {
  PathFormatOptions,
  escapeControlCharsFmt_BStr,
  escapeControlCharsFmt_RedactedBStr,
  fmtOsPath,
  forTerminal,
  size,
  sizeFormatterOptionsDefault,
} from "../bun-core/fmt.ts";
import { Destination, printTintedTo } from "../bun-core/output.ts";
import { MutableString } from "../bun-core/string/mutable-string.ts";
import { type Fd, FileKind, zStrFromSliceWithNul, zStrIsEmpty } from "../bun-core/util.ts";
import { vecDrainFront } from "../collections/vec-ext.ts";
import { StrAsDisplay } from "../common/behind.ts";
import { dropEntryWriter, dropTarballStream, dropUnfinishedEntry } from "../common/members.ts";
import { READ_TAR_TABLE } from "../common/tables.ts";
import { SystemErrno, ThrownSystemErrno } from "../errno/linux-errno.ts";
import { newUnfinishedEntry, unfinishedEntryFinish_ResultExtractDataInstallErrorErrorFn } from "./cache-publish.ts";
import { isSafeInstallFolderName } from "./dependency.ts";
import {
  ErrorKind as InstallErrorErrorKind,
  type InstallErrorError,
  ThrownInstallErrorError,
  errorFromResolverErrorError,
  errorFromSysErrorError,
  errorFromSystemErrno,
  errorName,
  installErrorErrorFromAllocError,
} from "./error.ts";
import type { ExtractTarball } from "./extract-tarball.ts";
import type { ExtractData } from "./index.ts";
import { Integrity, Streaming, tagIsSupported } from "./integrity.ts";
import type { NetworkTask } from "./network-task.ts";
import { INBOX, THREAD_POOL, verboseInstall } from "./package-manager.ts";
import {
  JobKind,
  Status,
  type TarballSource,
  TarballSourceKind,
  type Task as InstallPackageManagerTaskTask,
  withDataOfJob,
  withSourceOfJob,
} from "./package-manager-task.ts";
import { TAG_Github, TAG_LocalTarball, TAG_RemoteTarball, tagIsGit } from "./resolution.ts";
import { VecDeque } from "../model/alloc/collections/vec-deque.ts";
import { Display } from "../model/core/fmt.ts";
import { flush } from "../model/core/output.ts";
import { fastRandom } from "../model/core/util.ts";
import { wake } from "../model/install/package-manager-real.ts";
import { Batch, threadPoolSchedule } from "../model/threading/thread-pool.ts";
import { unboundedQueuePush } from "../model/threading/unbounded-queue.ts";
import { dirname } from "../paths/index.ts";
import type { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { pathBufferPoolGet } from "../paths/path-buffer-pool.ts";
import { parentRefAsMutPtr, parentRefFromRawMut, parentRefGet, uniqueFromRaw } from "../ptr/index.ts";
import { ThrownResolverErrorError } from "../resolver/error.ts";
import { FileSystem, dirnameStoreAppend } from "../resolver/index.ts";
import { type Dir, OpenDirOptions, fdMakePath } from "../sys/dir.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import { CREAT, NOFOLLOW, type RemoveOnDrop, TRUNC, WRONLY, makeOpenPath, mkdiratZ, openat, unlinkat } from "../sys/index.ts";
import { Decoder } from "../tar/decoder.ts";
import { ErrorKind as TarErrorErrorKind, type TarErrorError, ThrownTarErrorError, errorFmt } from "../tar/error.ts";
import { Dialect, type Entry, EventKind, Options } from "../tar/reader.ts";
import { GuardedBy } from "../threading/guarded.ts";
import { Task as ThreadingThreadPoolTask } from "../threading/thread-pool.ts";

class UsizeAsDisplay extends Display {
  constructor(readonly it: Aim<usize>) {
    super();
  }

  fmt(a: Formatter): true | null {
    a.pad(String(aimed<usize>(this.it)));
    return true;
  }
}

export class TarballStream {
  constructor(
    readonly incoming: Inline<Pinned<GuardedBy<Pinned<Incoming>, Incoming>>>,
    /** Cached response status (metadata only arrives on the first callback). */
    public statusCode: u32,
    /**
     * Bytes currently being decoded. Populated by swapping with `pending`
     * under the mutex so the HTTP thread can keep appending while the
     * decoder works without the lock held.
     */
    readonly reading: Inline<Pinned<Buf>>,
    public readPos: usize,
    public decoder: Pinned<Decoder> | null,
    readonly extraction: Inline<Pinned<Extraction>>,
    /**
     * Incremental SHA over the *compressed* bytes, matching
     * `Integrity.verify` / `Integrity.forBytes` in the buffered path.
     */
    readonly hasher: Inline<Pinned<Streaming>>,
    /** `Content-Length` of the response, when the server sent one. */
    public contentLength: usize | null,
    public fail: InstallErrorError | null,
    /**
     * Thread-pool task that runs `drain`. Re-enqueued whenever new data
     * arrives and no drain is currently in flight.
     */
    readonly drainTask: Inline<Pinned<ThreadingThreadPoolTask>>,
    readonly networkTask: Pinned<NetworkTask> | null,
  ) {}

  /**
   * Minimum Content-Length for which the streaming path is used. Below
   * this the whole body is buffered as before; the resumable
   * state machine is only worth its per-chunk overhead for tarballs that
   * would otherwise consume a noticeable amount of memory.
   */
  static minSize(): usize {
    "use inline";
    // env_var.get() returns Option<u64> even when a default
    // is configured; the var has a 2 MiB
    // default so unwrap is infallible here.
    return usizeOf(BUN_INSTALL_STREAMING_MIN_SIZE.get()!);
  }

  /**
   * Compressed bytes to buffer in `pending` before the HTTP thread
   * schedules a drain; without this each body chunk re-wakes a worker
   * once the drain has yielded. See `BUN_INSTALL_STREAMING_DRAIN_THRESHOLD`.
   */
  static drainThreshold(): usize {
    return usizeOf(BUN_INSTALL_STREAMING_DRAIN_THRESHOLD.get()!);
  }

  static init(extractTask: InstallPackageManagerTaskTask | null, networkTask: Pinned<NetworkTask> | null): TarballStream {
    // Caller guarantees `extractTask` is live for the lifetime of this
    // stream (it is published back to the main thread only in `finish()`).
    const extractTask2 = extractTask!;
    const extractTask3 = parentRefFromRawMut(extractTask2);
    const tarball = parentRefGet(extractTask3).tarball();
    // For GitHub/URL/local tarballs we need a SHA-512 to record in the
    // lockfile even when there is no expected value to verify against,
    // matching `ExtractTarball.run`.
    const computeIfMissing =
      !tagIsSupported(tarball.integrity.tag) &&
      (tarball.resolution.tag === TAG_Github ||
        tarball.resolution.tag === TAG_RemoteTarball ||
        tarball.resolution.tag === TAG_LocalTarball);
    const npmMode = tarball.resolution.tag !== TAG_Github;
    // An existing lockfile bun-tag keys the cache lookup; prefer it over the root dir name.
    const resolvedGithubDirname = tarball.githubResolved;
    const wantFirstDirname = tarball.resolution.tag === TAG_Github && resolvedGithubDirname.length === 0;
    const hasher = pinned(Streaming.init(tarball.skipVerify ? Integrity.default() : tarball.integrity.copy(), computeIfMissing));
    return new TarballStream(
      GuardedBy.default<Pinned<Incoming>, Incoming>(Incoming.default).moved(),
      /* statusCode */ 0,
      /* reading */ new Buf(),
      /* readPos */ 0,
      /* decoder */ null,
      new Extraction(
        /* done */ false,
        /* out */ null,
        WriteStrategy.default().moved(),
        /* dest */ null,
        /* staging */ null,
        resolvedGithubDirname,
        wantFirstDirname,
        npmMode,
        /* bytesConsumed */ 0,
        /* entryCount */ 0,
        /* failDetail */ new Buf(),
        /* invalidName */ false,
        extractTask3,
      ),
      hasher.moved(),
      /* contentLength */ null,
      /* fail */ null,
      /* drainTask */ new ThreadingThreadPoolTask(drainCallback),
      networkTask,
    );
  }

  static scheduleDrain(this_: TarballStream | null): void {
    // `&raw mut` (not `&mut (*this).drain_task`) so the raw
    // pointer inherits `this`'s full-struct provenance: the
    // thread-pool callback recovers the parent `*mut TarballStream`
    // via `offsetOf!`, which is OOB for a
    // pointer whose provenance is limited to the `drainTask` field
    // bytes. See ThreadPool.rs:442 for the same pattern.
    THREAD_POOL.derefTrue();
    this_!.drainTask.owner = this_!;
    threadPoolSchedule(Batch.from(this_!.drainTask));
  }

  /**
   * Feed whatever compressed bytes are available to the decoder, writing
   * entries to disk, until it is out of input (yield) or in a terminal
   * state (EOF / error — finish).
   */
  static drain(this_: TarballStream | null): void {
    // unsafe
    for (;;) {
      if (this_!.fail === null && !this_!.extraction.done) {
        // Only pull bytes into `reading` while the decoder is still
        // going to consume them. After EOF/failure `step()` is
        // never called again, so appending here would let
        // `reading` grow by one HTTP chunk per wakeup for the
        // remainder of the download.
        const more = TarballStream.takePending(this_);
        const result = TarballStream.step(this_);
        if (result instanceof ThrownInstallErrorError) {
          const err = result.error;
          // If the body was cut short by a transport error,
          // that is the failure; the decoder's complaint about
          // the truncated input is just its symptom.
          const made = this_!.incoming.lock();
          let httpErr: InstallErrorError | null;
          try {
            httpErr = made.unsynchronizedValue.httpErr;
          } finally {
            made.drop();
          }
          const error: InstallErrorError = err.kind === InstallErrorErrorKind.Fail && httpErr !== null ? httpErr : err;
          this_!.fail = error as InstallErrorError | null;
          const old = this_!.extraction.out;
          if (old !== null) dropEntryWriter(old);
          this_!.extraction.out = null as Pinned<EntryWriter> | null;
        }
        if (this_!.fail === null && !this_!.extraction.done) {
          if (more) continue;
          using incoming = this_!.incoming.lock();
          if (incoming.unsynchronizedValue.pending.length === 0 && !incoming.unsynchronizedValue.closed) {
            incoming.unsynchronizedValue.draining = false;
            return;
          }
          continue;
        }
      }
      // Terminal: archive finished or extraction failed. The decoder
      // will not be called again, so `reading` is dead — drop it
      // now rather than carrying its capacity until `finish()`.
      // `reading` is drain-local, so this needs no lock.
      this_!.reading.become(new Buf());
      this_!.readPos = 0;
      // The decoder consumed everything we had. Yield the
      // worker until the HTTP thread delivers the next
      // chunk.
      const incoming = this_!.incoming.lock();
      let incomingLives = true;
      try {
        // Hash any bytes that arrived after the decoder hit
        // end-of-archive so the integrity digest covers the full
        // response (tar zero-padding, gzip footer). Skip this once
        // an error is recorded — the digest won't be checked anyway.
        if (this_!.fail === null && incoming.unsynchronizedValue.pending.length !== 0)
          this_!.hasher.update(incoming.unsynchronizedValue.pending.bytes());
        // After EOF/failure we stop feeding the decoder but must keep
        // consuming (and discarding) chunks until the HTTP thread
        // closes the stream; freeing ourselves earlier would let the
        // next `notify` dereference a dead pointer.
        incoming.unsynchronizedValue.pending.length = 0;
        const closed = incoming.unsynchronizedValue.closed;
        incomingLives = false;
        incoming.drop();
        if (closed) {
          TarballStream.finish(this_);
          // `this` is freed; nothing below may touch it.
          return;
        }
        // Archive is done (or failed) but the HTTP response has not
        // finished yet. Yield; the next `onChunk` will reschedule us
        // to discard the new bytes and eventually observe `closed`.
        using incoming2 = this_!.incoming.lock();
        if (incoming2.unsynchronizedValue.pending.length === 0 && !incoming2.unsynchronizedValue.closed) {
          incoming2.unsynchronizedValue.draining = false;
          return;
        }
      } finally {
        if (incomingLives) incoming.drop();
      }
    }
  }

  /**
   * Move any bytes still sitting in `pending` into `reading` for `step()`.
   * Returns true if new bytes were added or the stream is now closed.
   */
  static takePending(this_: TarballStream | null): boolean {
    // unsafe
    using incoming = this_!.incoming.lock();
    if (incoming.unsynchronizedValue.pending.length === 0) return incoming.unsynchronizedValue.closed;
    // Hash before the decoder sees the bytes so integrity covers exactly
    // what came off the socket.
    this_!.hasher.update(incoming.unsynchronizedValue.pending.bytes());
    if (this_!.reading.length === this_!.readPos) {
      // Previous buffer fully consumed — swap so the HTTP thread can
      // reuse its capacity without reallocating.
      this_!.reading.length = 0;
      const old = pinned(this_!.reading.moved());
      this_!.reading.become(incoming.unsynchronizedValue.pending.moved());
      incoming.unsynchronizedValue.pending.become(old);
      this_!.readPos = 0;
    } else {
      // Keep the unconsumed tail in front of the new bytes.
      const readPos = this_!.readPos;
      vecDrainFront(this_!.reading, readPos);
      this_!.readPos = 0;
      this_!.reading.add(incoming.unsynchronizedValue.pending.bytes());
      incoming.unsynchronizedValue.pending.length = 0;
    }
    return true;
  }

  /** Run the decoder until it needs more input or hits a terminal state. */
  static step(this_: TarballStream | null): true | ThrownInstallErrorError {
    const incoming = this_!.incoming.lock();
    let incomingLives = true;
    try {
      // Nothing follows `reading` once the body has ended and all of it was taken.
      const eof = incoming.unsynchronizedValue.closed && incoming.unsynchronizedValue.pending.length === 0;
      incomingLives = false;
      incoming.drop();
      if (this_!.decoder === null) {
        const head = this_!.reading.bytes();
        if (head.length < 2 && !eof) return true;
        // Plain tar is what a .tgz sent with `Content-Encoding: gzip` arrives as,
        // because the HTTP client has already decompressed it.
        const gzip = startsWith(head, READ_TAR_TABLE);
        const dialect = this_!.extraction.npmMode ? Dialect.Npm : Dialect.General;
        const decoder = Decoder.new(Options.forHost(dialect), gzip);
        if (decoder instanceof ThrownTarErrorError) return new ThrownInstallErrorError({ kind: InstallErrorErrorKind.Alloc });
        this_!.decoder = decoder;
      }
      // References to single drain-local fields, never to the whole struct.
      const extraction = this_!.extraction;
      if (extraction.dest === null) {
        const result = extraction.openDestination();
        if (result instanceof ThrownInstallErrorError) return result;
      }
      const decoder = this_!.decoder;
      if (decoder === null) return true;
      const ref = new Ref<usize>(this_!.readPos);
      const result = extraction.run(decoder, this_!.reading.bytes(), ref, eof);
      this_!.readPos = ref.value;
      if (result instanceof ThrownInstallErrorError) return result;
      // Telling gzip from tar takes two bytes.
      return true;
    } finally {
      if (incomingLives) incoming.drop();
    }
  }

  static finish(this_: TarballStream | null): void {
    // unsafe
    // Fields are already raw pointers (see the struct-level note), so copying
    // them out before the stream is dropped is just a pointer copy — no
    // reborrow of `&mut Task` is ever materialised from a stored `&mut`.
    const task = parentRefAsMutPtr(this_!.extraction.extractTask);
    const network = this_!.networkTask;
    const old = this_!.extraction.out;
    if (old !== null) dropEntryWriter(old);
    this_!.extraction.out = null as Pinned<EntryWriter> | null;
    // The HTTP thread has delivered the final `has_more=false` chunk
    // (that's the only way `closed` gets set) and `notify()` does not
    // touch `responseBuffer` again after that hand-off, so we own it
    // now. The main thread reads only `streamingCommitted` when it
    // later processes the NetworkTask, so freeing the buffer here is
    // safe and matches the `defer buffer.deinit()` in the buffered
    // `.extract` arm of `Task.callback`.
    network!.responseBuffer.become(MutableString.default());
    const job = task!.job;
    if (job.kind !== JobKind.Extract) unreachable();
    const tarball = job.tarball;
    let source = job.source;
    let data = job.data;
    const extracted = this_!.populateResult(tarball, task!.log);
    if (!(extracted instanceof ThrownInstallErrorError)) {
      data = extracted;
      task!.job = withDataOfJob(task!.job, data);
      task!.err = null as InstallErrorError | null;
      task!.status = Status.Success;
    } else {
      const err = extracted.error;
      task!.err = err;
      task!.status = Status.Fail as Status;
    }
    const err = task!.err;
    if (err !== null && err.kind === InstallErrorErrorKind.Http) {
      const err2 = err.value;
      if (task!.status !== Status.Success) {
        // The connection died before the body was complete: a failed
        // download, not a failed extraction. Hand the NetworkTask back
        // to `runTasks` the way `notify()` does for one that failed
        // before the body started, so it is retried/reported there. The
        // extract Task stays with the NetworkTask for the next attempt.
        network!.response.fail = err2;
        network!.streamingCommitted = false;
        const old = network!.tarballStream;
        network!.tarballStream = null as TarballStream | null;
        if (old !== null) dropTarballStream(old);
        unboundedQueuePush(INBOX.networkTasks, uniqueFromRaw(network));
        wake(INBOX);
        return;
      }
    }
    // The `Box<TarballStream>` lives in `(*network).tarball_stream`
    // (`generateNetworkTaskForTarball` stores `Some(init(..))` there). Take
    // it out via the Option and drop the Box — this both frees it and
    // leaves `tarball_stream = None` so `HiveArray.put`'s
    // `drop_in_place<NetworkTask>` (1e76047) does not double-free a
    // dangling Box. Before 1e76047 the dangling `Some` was harmless
    // (overwritten on next `get()`); now it use-after-frees.
    const oldTarballStream = network!.tarballStream;
    network!.tarballStream = null as TarballStream | null;
    if (oldTarballStream !== null) dropTarballStream(oldTarballStream);
    const next: TarballSource = { kind: TarballSourceKind.Network, value: uniqueFromRaw<Pinned<NetworkTask>>(network) };
    source = next;
    task!.job = withSourceOfJob(task!.job, source);
    // Publish last: once the task is on `resolveTasks` the main
    // thread may immediately recycle it *and* the NetworkTask it
    // references, so nothing below this line may touch either.
    unboundedQueuePush(INBOX.resolveTasks, uniqueFromRaw(task));
    wake(INBOX);
  }

  populateResult(tarball: Pinned<ExtractTarball>, log: Log): Pinned<ExtractData> | ThrownInstallErrorError {
    const err = this.fail;
    if (err !== null) {
      if (err.kind !== InstallErrorErrorKind.Http) {
        if (this.extraction.invalidName) {
          // Reported (or retried) by `runTasks`; see `finish()`.
          log.addErrorFmt<Pinned<Source> | null>(
            null,
            LOC_EMPTY,
            `Refusing to install package with invalid name "${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(tarball.nameAndBasename()[0]), f))}"`,
          );
        } else {
          const contentLength = this.contentLength;
          const formatter = new Formatter();
          escapeControlCharsFmt_RedactedBStr(forTerminal(tarball.name), formatter);
          const formatter2 = new Formatter();
          escapeControlCharsFmt_BStr(this.extraction.failDetail.bytes(), formatter2);
          const formatter3 = new Formatter();
          (contentLength !== null ? new UsizeAsDisplay(lastingOf<usize>(1, contentLength)) : new StrAsDisplay(lastingOf(1, "unknown"))).fmt(
            formatter3,
          );
          log.addErrorFmt<Pinned<Source> | null>(
            null,
            LOC_EMPTY,
            `${errorName(err)} extracting tarball for "${formatter.text}"${this.extraction.failDetail.length === 0 ? "" : ": "}${formatter2.text} (at byte ${this.extraction.bytesConsumed} of ${formatter3.text})`,
          );
        }
      }
      return new ThrownInstallErrorError(err);
    }
    if (!tarball.skipVerify && tagIsSupported(tarball.integrity.tag)) {
      if (!this.hasher.verify()) {
        // The decoder found the end-of-archive marker but the
        // body still ended early (gzip trailer, tar padding):
        // the same failed download as above.
        const httpErr = this.incoming.getMut().httpErr;
        if (httpErr !== null) return new ThrownInstallErrorError(httpErr);
        log.addErrorFmt<Pinned<Source> | null>(
          null,
          LOC_EMPTY,
          `Integrity check failed for tarball: ${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(tarball.name), f))}`,
        );
        return new ThrownInstallErrorError({ kind: InstallErrorErrorKind.IntegrityCheckFailed });
      }
    }
    const decoder = this.decoder;
    if (decoder !== null && decoder.skippedHeader()) tarball.warnAboutSkippedHeader(log);
    if (tarball.resolution.tag === TAG_Github) {
      if (this.extraction.resolvedGithubDirname.length !== 0) {
        const dest = this.extraction.dest!.handle;
        let result: true | ThrownSysErrorError;
        try {
          const openat = pinned(File.openat(dest, Z, WRONLY | CREAT | TRUNC | NOFOLLOW, 436));
          const f = (f2: Pinned<File>): void => {
            try {
              f2.writeAll(this.extraction.resolvedGithubDirname);
              return;
            } finally {
              f2.drop();
            }
          };
          f(openat);
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          result = e;
        }
        if (result instanceof ThrownSysErrorError) {
          failureOf(() => unlinkat(dest, zStrFromSliceWithNul(letters(".bun-tag\u0000"))), ThrownSysErrorError);
        }
      }
    }
    // Close the temp dir handle before renaming so Windows can move it.
    const old = this.extraction.dest;
    if (old !== null) old.drop();
    this.extraction.dest = null;
    const [name, basename] = tarball.nameAndBasename();
    const integrity = pinned(tarball.lockfileIntegrity(() => this.hasher.final()));
    const oldStaging = this.extraction.staging;
    this.extraction.staging = null;
    const staging = oldStaging!;
    const result = unfinishedEntryFinish_ResultExtractDataInstallErrorErrorFn(staging, staged => {
      const resolved = this.extraction.resolvedGithubDirname;
      const moveToCacheDirectory = tarball.moveToCacheDirectory(log, staged, name, basename, resolved, integrity);
      if (moveToCacheDirectory instanceof ThrownInstallErrorError) return moveToCacheDirectory;
      return moveToCacheDirectory;
    });
    if (result instanceof ThrownInstallErrorError) return result;
    result.integrity.become(integrity);
    if (verboseInstall()) {
      const p = forTerminal(name);
      const p2 = size(this.incoming.getMut().bytesReceived, sizeFormatterOptionsDefault());
      const p3 = this.extraction.entryCount;
      printTintedTo(
        Destination.Stderr,
        c =>
          `[${formatted(f => escapeControlCharsFmt_RedactedBStr(p, f))}] Streamed ${displayed(p2)} tarball \xe2\x86\x92 ${p3} entries${c.r}\n`,
      );
      flush();
    }
    return result;
  }

  /**
   * Prepare this stream for another HTTP attempt after a failed request
   * that never scheduled a drain.
   */
  resetForRetry(): void {
    const incoming = this.incoming.getMut();
    incoming.pending.length = 0;
    incoming.closed = false;
    incoming.httpErr = null;
    incoming.bytesReceived = 0;
    this.statusCode = 0;
    this.contentLength = null;
  }
}

/** What the HTTP thread hands to the drain task. */
class Incoming implements Value {
  constructor(
    /** Compressed .tgz bytes that have not yet been moved to `reading`. */
    readonly pending: Inline<Pinned<Buf>>,
    readonly ready: Inline<Pinned<VecDeque<Bytes>>>,
    /** True once the HTTP thread has delivered the final chunk (or an error). */
    public closed: boolean,
    /** The request failed mid-stream, which is the failure unless the archive is whole and verifies. */
    public httpErr: InstallErrorError | null,
    public bytesReceived: usize,
    /** A drain task is queued or running. Whoever doesn't own it is done with the stream on unlock. */
    public draining: boolean,
  ) {}

  moved(): Incoming {
    return new Incoming(this.pending.moved(), this.ready.moved(), this.closed, this.httpErr, this.bytesReceived, this.draining);
  }

  static default(): Pinned<Incoming> {
    return Incoming.default2();
  }

  static default2(): Incoming {
    "use inline";
    return new Incoming(
      /* pending */ new Buf(),
      /* ready */ VecDeque.default(),
      /* closed */ false,
      /* httpErr */ null,
      /* bytesReceived */ 0,
      /* draining */ false,
    );
  }
}

/**
 * What the decoder's events are applied to. Nothing in here is touched by the HTTP thread, so the
 * drain task can hold `&mut` to it for as long as it likes.
 */
export class Extraction implements Value {
  constructor(
    /** The decoder reached the end of the archive. */
    public done: boolean,
    /**
     * Output file for the entry currently being written. `null` while
     * between entries or when the current entry is being skipped.
     */
    public out: Pinned<EntryWriter> | null,
    readonly writeStrategy: Inline<Pinned<WriteStrategy>>,
    /**
     * Temp directory files are written into before being renamed into the
     * cache. Lazily opened on the first drain so the HTTP thread never
     * touches the filesystem.
     */
    public dest: Pinned<File> | null,
    /** After `dest`: Windows can't remove a directory that is open. */
    public staging: Pinned<RemoveOnDrop<Bytes, Fd>> | null,
    /**
     * Resolved first-directory name for GitHub tarballs (written to
     * `.bun-tag` and used for the cache folder name).
     */
    public resolvedGithubDirname: Bytes,
    public wantFirstDirname: boolean,
    public npmMode: boolean,
    /** Compressed bytes the decoder has consumed so far. */
    public bytesConsumed: usize,
    public entryCount: u32,
    /** The decoder's message for `fail == Some(Fail)`. */
    readonly failDetail: Inline<Pinned<Buf>>,
    public invalidName: boolean,
    /**
     * Completion task that carries the final result back to the main
     * thread. Populated by `finish()` and pushed onto `resolveTasks` there.
     * BACKREF — `*mut Task` constructed via `ParentRef::fromRawMut` so the
     * read-only `tarball()` accessor in `openDestination` goes
     * through safe `Deref`; `finish()` recovers the raw via `as_mut_ptr()`.
     */
    public extractTask: InstallPackageManagerTaskTask,
  ) {}

  run(
    this: Pinned<Extraction>,
    decoder: Pinned<Decoder>,
    reading: Bytes,
    readPos: Ref<usize>,
    eof: boolean,
  ): true | ThrownInstallErrorError {
    for (;;) {
      const next = decoder.next(cut(reading, readPos.value), eof);
      if (next instanceof ThrownTarErrorError) {
        if (next instanceof ThrownTarErrorError && next.error.kind === TarErrorErrorKind.Alloc)
          return new ThrownInstallErrorError(installErrorErrorFromAllocError());
        if (!(next instanceof ThrownTarErrorError)) unreachable();
        const err: TarErrorError = next.error;
        this.failDetail.become(Buf.ofText(formatted(f => errorFmt(err, f))));
        return new ThrownInstallErrorError({ kind: InstallErrorErrorKind.Fail });
      }
      const [used, event] = next;
      readPos.value += used;
      this.bytesConsumed += used;
      switch (event.kind) {
        case EventKind.NeedInput:
          return true;
        case EventKind.Entry: {
          const entry = event.value;
          const beginEntry = this.beginEntry(entry);
          if (beginEntry instanceof ThrownInstallErrorError) return beginEntry;
          if (this.out === null) decoder.skipEntry();
          break;
        }
        case EventKind.Data: {
          const writeBlock = this.writeBlock(event.offset, event.bytes);
          if (writeBlock instanceof ThrownInstallErrorError) return writeBlock;
          break;
        }
        case EventKind.EndOfEntry: {
          const finishOutputFile = this.finishOutputFile(event.size);
          if (finishOutputFile instanceof ThrownInstallErrorError) return finishOutputFile;
          break;
        }
        case EventKind.EndOfArchive:
          // A body that is not an archive also ends here, because the tar
          // reader skips every block that is not a valid header.
          if (this.entryCount === 0) {
            this.failDetail.become(Buf.ofText("archive is empty"));
            return new ThrownInstallErrorError({ kind: InstallErrorErrorKind.Fail });
          }
          this.done = true;
          return true;
      }
    }
  }

  openDestination(this: Pinned<Extraction>): true | ThrownInstallErrorError {
    // BACKREF: `extractTask` is live until `finish()` publishes it.
    const tarball = parentRefGet(this.extractTask).tarball();
    const basename = tarball.nameAndBasename()[1];
    const truncatedBasename = cut(basename, 0, Math.min(basename.length, 32));
    let tmpnameSuffix: Bytes;
    if (isSafeInstallFolderName(truncatedBasename)) {
      tmpnameSuffix = truncatedBasename;
    } else if (tagIsGit(tarball.resolution.tag) || tarball.resolution.tag === TAG_LocalTarball) {
      tmpnameSuffix = letters("package");
    } else {
      this.invalidName = true;
      return new ThrownInstallErrorError({ kind: InstallErrorErrorKind.InstallFailed });
    }
    using buf = pinned(pathBufferPoolGet());
    let tmpname: Bytes;
    try {
      tmpname = FileSystem.tmpname(tmpnameSuffix, buf.buf, fastRandom());
    } catch (e) {
      if (!(e instanceof ThrownResolverErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromResolverErrorError(e.error));
    }
    const tmpdir = tarball.tempDir.handle;
    const next = pinned(newUnfinishedEntry(tmpdir.fd, tmpname));
    const old = this.staging;
    if (old !== null) dropUnfinishedEntry(old);
    this.staging = next;
    let dest: Pinned<Dir>;
    try {
      dest = makeOpenPath(tmpdir, tmpname, OpenDirOptions.default());
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
    }
    const nextFromFd = pinned(File.fromFd(dest.intoRaw()));
    const oldDest = this.dest;
    if (oldDest !== null) oldDest.drop();
    this.dest = nextFromFd;
    return true;
  }

  /** The entry's data ended at `end`, so the output file is set to that length. */
  finishOutputFile(this: Pinned<Extraction>, end: i64): true | ThrownInstallErrorError {
    const out2 = this.out;
    this.out = null;
    if (out2 === null) return true;
    using out: Pinned<EntryWriter> = out2;
    try {
      out2.finish(end);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromSystemErrno(e.error.toZigErr()));
    }
    return true;
  }

  writeBlock(this: Pinned<Extraction>, offset: i64, bytes: Bytes): true | ThrownInstallErrorError {
    const out = this.out;
    if (out === null) return true;
    try {
      out.write(this.writeStrategy, offset, bytes);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromSystemErrno(e.error.toZigErr()));
    }
    return true;
  }

  /**
   * Process one entry header. Opens the output file (or creates the
   * directory). With `out` left empty, the entry's data is skipped.
   */
  beginEntry(this: Pinned<Extraction>, entry: Pinned<Entry>): true | ThrownInstallErrorError {
    const osPathBuf = pinned(new Buf());
    const pathname = osPath(entry, osPathBuf);
    if (this.wantFirstDirname) {
      this.wantFirstDirname = false;
      // GitHub's first entry is the folder `repo-sha/`. A mirror's may be `repo-sha/file`.
      const root = firstPathComponent(pathname);
      // bun.asByteSlice(root) — on posix OSPathChar==u8, so this is a no-op cast.
      FileSystem.get().dirnameStore;
      this.resolvedGithubDirname = dirnameStoreAppend(true, root);
    }
    const kind = entry.kind();
    if (this.npmMode && kind !== FileKind.File) return true;
    // Strip the leading `package/` (or `<repo>-<sha>/` for GitHub) and
    // normalise. Same transformation as Archiver.extractToDir so both
    // paths produce identical on-disk layouts.
    const rest = skipPathComponents(pathname, 1);
    if (rest === null) return true;
    let destination: Pinned<GenericPath<Pinned<HeapBackend>>> | null;
    if (this.npmMode) {
      try {
        destination = npmEntryDestination(entry);
      } catch (e) {
        if (!(e instanceof ThrownSystemErrno)) throw e;
        return new ThrownInstallErrorError(errorFromSystemErrno(e.error));
      }
    } else {
      destination = unrootedEntryDestination(rest);
    }
    if (destination === null) {
      const p = fmtOsPath(rest, PathFormatOptions.default());
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.yellow}warn${c.r}${c.d}:${c.r} Skipping entry with a path longer than the maximum path length: ${formatted(f => p.fmt2(f))}\n`,
      );
      flush();
      // npm tarballs only contain files; like Archiver.extractToDir
      // we skip everything else.
      return true;
    }
    if (zStrIsEmpty(destination.asSlice())) return true;
    const pathSlice = destination.asSlice();
    const dest = this.dest!.handle;
    if (kind === FileKind.Directory) {
      makeDirectory(entry, dest, pathSlice, pathSlice);
    } else if (kind === FileKind.File) {
      // Mask to permission bits so setuid/setgid/sticky bits from the
      // archive never reach `openat`'s mode argument.
      const mode = (entry.perm() & 0x1ff) | 438;
      const result = openOutputFile(dest, pathSlice, pathSlice, mode);
      if (result instanceof ThrownInstallErrorError) return result;
      const file = pinned(File.fromFd(result));
      let fileLives = true;
      try {
        this.entryCount = (this.entryCount + 1) >>> 0;
        fileLives = false;
        const next = EntryWriter.new(file);
        const old = this.out;
        if (old !== null) dropEntryWriter(old);
        this.out = next;
      } finally {
        if (fileLives) file.drop();
      }
    }
    return true;
  }
}

const Z: Bytes = zStrFromSliceWithNul(letters(".bun-tag\u0000"));

function drainCallback(task: Pinned<ThreadingThreadPoolTask> | null): void {
  "use inline";
  const this_: TarballStream | null = task!.owner as TarballStream;
  TarballStream.drain(this_);
}

function openOutputFile(destFd: Fd, path: Bytes, pathSlice: Bytes, mode: u32): Fd | ThrownInstallErrorError {
  const flags = WRONLY | CREAT | TRUNC;
  const fd = caught(() => openat(destFd, path, flags, mode), ThrownSysErrorError);
  if (!(fd instanceof ThrownSysErrorError)) return fd;
  const e = fd.error;
  const errno = e.getErrno();
  if (errno === SystemErrno.EACCES || errno === SystemErrno.ENOENT) {
    const dir = dirname(pathSlice);
    if (dir === null) return new ThrownInstallErrorError(errorFromSystemErrno(e.toZigErr()));
    failureOf(() => fdMakePath(destFd, dir), ThrownSysErrorError);
    try {
      return openat(destFd, path, flags, mode);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromSystemErrno(e.error.toZigErr()));
    }
  } else {
    return new ThrownInstallErrorError(errorFromSystemErrno(e.toZigErr()));
  }
}

function makeDirectory(entry: Pinned<Entry>, destFd: Fd, path: Bytes, pathSlice: Bytes): void {
  const result = failureOf(() => mkdiratZ(destFd, path, directoryMode(entry.perm())), ThrownSysErrorError);
  if (!(result instanceof ThrownSysErrorError)) return;
  const errno = result.error.getErrno();
  if (errno === SystemErrno.EEXIST || errno === SystemErrno.ENOTDIR) return;
  const dir = dirname(pathSlice);
  if (dir === null) return;
  failureOf(() => fdMakePath(destFd, dir), ThrownSysErrorError);
  failureOf(() => mkdiratZ(destFd, path, 0x1ff), ThrownSysErrorError);
}
