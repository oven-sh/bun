//! Resumable, non-blocking tarball extractor for `bun install`.
//!
//! The HTTP thread hands each body chunk to `on_chunk`, which appends to a
//! small pending buffer and (if not already running) schedules
//! `drain_task` on `THREAD_POOL`. The drain task feeds
//! whatever is available to a `bun_tar::Decoder`, writing files as their
//! data arrives, until the decoder has consumed everything that is
//! buffered. At that point the drain task returns and the worker is
//! released. The next HTTP chunk reschedules the drain task, which resumes
//! exactly where it left off because the decoder and the `TreeWriter`
//! live on the heap in this struct.
//!
//! This lets `bun install` overlap download and extraction on the normal
//! resolve thread pool without a worker ever waiting for the network, and
//! without holding the full compressed or decompressed tarball in memory.
//!
//! Only decompression has to be serial. Idle workers take hashing and
//! writing the files off the drain task.

use std::sync::Arc;

use bun_archive::TreeWriter;
use bun_archive::tar::{self, Event};
#[cfg(windows)]
use bun_core::strings;
use bun_core::{self, Output, env_var, fmt as bun_fmt};
use bun_paths::{self, OSPathChar};
use bun_ptr::Unique;
use bun_sys::{self, File, FileKind, O};
use bun_threading::serial_queue::{Consumer, SerialQueue};
use bun_threading::{Guarded, thread_pool};

use crate::NetworkTask;
use crate::bun_fs::FileSystem;
use crate::cache_publish::UnfinishedEntry;
use crate::integrity::{self, Integrity};
use crate::package_manager_real::{INBOX, PackageManager, THREAD_POOL};

impl Consumer for integrity::Streaming {
    type Item = Arc<Vec<u8>>;
    type Error = core::convert::Infallible;

    fn consume(&mut self, bytes: Self::Item) -> Result<(), Self::Error> {
        self.update(&bytes);
        Ok(())
    }
}

struct BodyHasher {
    queue: SerialQueue<integrity::Streaming>,
    has_digest: bool,
}

impl BodyHasher {
    /// Less than this piles up when the drain task keeps up with the download.
    const MIN_LEN_TO_SHARE: usize = 512 * 1024;
    const MAX_WAITING_BUFFERS: usize = 2;

    fn new(hasher: integrity::Streaming) -> Self {
        Self {
            has_digest: !matches!(hasher.hasher, integrity::Hasher::None),
            queue: SerialQueue::new(&THREAD_POOL, Self::MAX_WAITING_BUFFERS, hasher),
        }
    }

    fn update(&mut self, bytes: &Arc<Vec<u8>>) {
        let is_slow = self.has_digest && bytes.len() >= Self::MIN_LEN_TO_SHARE;
        if self.queue.should_push(is_slow) {
            let Ok(()) = self.queue.push(Arc::clone(bytes));
        } else {
            self.with(|hasher| hasher.update(bytes));
        }
    }

    fn with<R>(&mut self, f: impl FnOnce(&mut integrity::Streaming) -> R) -> R {
        let Ok(result) = self.queue.with_consumer(|hasher| Ok(f(hasher)));
        result
    }
}

// Crosses threads via `drain_task` and frees itself in `finish()`, so it cannot borrow its tasks.
pub struct TarballStream {
    incoming: Guarded<Incoming>,

    /// Cached response status (metadata only arrives on the first callback).
    pub(crate) status_code: u32,

    // ---------------------------------------------------------------------
    // Drain-side state (touched only by one drain task at a time)
    // ---------------------------------------------------------------------
    /// Bytes currently being decoded. Populated by swapping with `pending`
    /// under the mutex so the HTTP thread can keep appending while the
    /// decoder works without the lock held.
    reading: Arc<Vec<u8>>,
    read_pos: usize,

    decoder: Option<tar::Decoder>,
    extraction: Extraction,

    /// Incremental SHA over the *compressed* bytes, matching
    /// `Integrity.verify` / `Integrity.forBytes` in the buffered path.
    hasher: BodyHasher,

    /// `Content-Length` of the response, when the server sent one.
    pub(crate) content_length: Option<usize>,
    fail: Option<crate::Error>,

    /// Thread-pool task that runs `drain`. Re-enqueued whenever new data
    /// arrives and no drain is currently in flight.
    drain_task: thread_pool::Task,

    network_task: *mut NetworkTask,
}

/// What the HTTP thread hands to the drain task.
#[derive(Default)]
struct Incoming {
    /// Compressed .tgz bytes that have not yet been moved to `reading`.
    pending: Vec<u8>,
    /// True once the HTTP thread has delivered the final chunk (or an error).
    closed: bool,
    /// The request failed mid-stream, which is the failure unless the archive is whole and verifies.
    http_err: Option<crate::Error>,
    bytes_received: usize,
    /// A drain task is queued or running. Whoever doesn't own it is done with the stream on unlock.
    draining: bool,
}

/// What the decoder's events are applied to. Nothing in here is touched by the HTTP thread, so the
/// drain task can hold `&mut` to it for as long as it likes.
struct Extraction {
    /// The decoder reached the end of the archive.
    done: bool,

    /// Writes into `dest`, from other threads too, so it is dropped before `dest` is.
    writer: Option<TreeWriter>,

    /// Temp directory files are written into before being renamed into the
    /// cache. Lazily opened on the first drain so the HTTP thread never
    /// touches the filesystem.
    // Not a `Dir`, which closes 0-2: auto-install can run after script has closed one of them.
    dest: Option<File>,
    /// After `dest`: Windows can't remove a directory that is open.
    staging: Option<UnfinishedEntry>,

    /// Resolved first-directory name for GitHub tarballs (written to
    /// `.bun-tag` and used for the cache folder name).
    resolved_github_dirname: &'static [u8],
    want_first_dirname: bool,
    npm_mode: bool,

    /// Compressed bytes the decoder has consumed so far.
    bytes_consumed: usize,
    entry_count: u32,
    /// The decoder's message for `fail == Some(Fail)`, or the file that could not be written.
    fail_detail: Vec<u8>,
    invalid_name: bool,

    /// Completion task that carries the final result back to the main
    /// thread. Populated by `finish()` and pushed onto `resolve_tasks` there.
    /// BACKREF — `*mut Task` constructed via `ParentRef::from_raw_mut` so the
    /// read-only `tarball()` accessor in `open_destination` goes
    /// through safe `Deref`; `finish()` recovers the raw via `as_mut_ptr()`.
    extract_task: bun_ptr::ParentRef<Task, bun_ptr::Mut>,
}

impl TarballStream {
    /// Minimum Content-Length for which the streaming path is used. Below
    /// this the whole body is buffered as before; the resumable
    /// state machine is only worth its per-chunk overhead for tarballs that
    /// would otherwise consume a noticeable amount of memory.
    pub(crate) fn min_size() -> usize {
        // env_var.get() returns Option<u64> even when a default
        // is configured; the var has a 2 MiB
        // default so unwrap is infallible here.
        usize::try_from(env_var::BUN_INSTALL_STREAMING_MIN_SIZE.get().unwrap()).expect("int cast")
    }

    /// Compressed bytes to buffer in `pending` before the HTTP thread
    /// schedules a drain; without this each body chunk re-wakes a worker
    /// once the drain has yielded. See `BUN_INSTALL_STREAMING_DRAIN_THRESHOLD`.
    fn drain_threshold() -> usize {
        usize::try_from(
            env_var::BUN_INSTALL_STREAMING_DRAIN_THRESHOLD
                .get()
                .unwrap(),
        )
        .expect("int cast")
    }

    pub(crate) fn init(
        extract_task: *mut Task,
        network_task: *mut NetworkTask,
    ) -> Box<TarballStream> {
        // Caller guarantees `extract_task` is live for the lifetime of this
        // stream (it is published back to the main thread only in `finish()`).
        let extract_task =
            core::ptr::NonNull::new(extract_task).expect("extract_task non-null (Zig *Task)");
        // SAFETY: `extract_task` is the caller's live task pointer.
        let extract_task = unsafe {
            bun_ptr::ParentRef::<Task, bun_ptr::Mut>::from_raw_mut(extract_task.as_ptr())
        };
        let tarball = extract_task.tarball();

        // For GitHub/URL/local tarballs we need a SHA-512 to record in the
        // lockfile even when there is no expected value to verify against,
        // matching `ExtractTarball.run`.
        let compute_if_missing = !tarball.integrity.tag.is_supported()
            && matches!(
                tarball.resolution.tag,
                ResolutionTag::Github | ResolutionTag::RemoteTarball | ResolutionTag::LocalTarball
            );

        let npm_mode = tarball.resolution.tag != ResolutionTag::Github;
        // An existing lockfile bun-tag keys the cache lookup; prefer it over the root dir name.
        let resolved_github_dirname = tarball.github_resolved;
        let want_first_dirname =
            tarball.resolution.tag == ResolutionTag::Github && resolved_github_dirname.is_empty();
        let hasher = integrity::Streaming::init(
            &if tarball.skip_verify {
                Integrity::default()
            } else {
                tarball.integrity
            },
            compute_if_missing,
        );

        Box::new(TarballStream {
            incoming: Guarded::default(),
            status_code: 0,
            reading: Arc::default(),
            read_pos: 0,
            decoder: None,
            extraction: Extraction {
                done: false,
                writer: None,
                dest: None,
                staging: None,
                resolved_github_dirname,
                want_first_dirname,
                npm_mode,
                bytes_consumed: 0,
                entry_count: 0,
                fail_detail: Vec::new(),
                invalid_name: false,
                extract_task,
            },
            hasher: BodyHasher::new(hasher),
            content_length: None,
            fail: None,
            drain_task: thread_pool::Task {
                node: thread_pool::Node::default(),
                callback: drain_callback,
            },
            network_task,
        })
    }

    /// Called from the HTTP thread for each response-body chunk. Returns
    /// without touching the filesystem or the decoder; actual processing is
    /// deferred to `drain` on a worker so the HTTP event loop stays
    /// responsive.
    ///
    /// # Safety
    /// `this` must point to the live stream that `init()` boxed. Runs on the
    /// HTTP thread concurrently with `drain()` on a worker, so this never
    /// materialises `&mut TarballStream` — all access is via raw-ptr field
    /// projection.
    pub(crate) unsafe fn on_chunk(
        this: *mut Self,
        chunk: &[u8],
        is_last: bool,
        err: Option<crate::Error>,
    ) {
        let drain_threshold = Self::drain_threshold();
        // SAFETY: see fn-level # Safety — `this` is live, raw-ptr field
        // projection only (no `&mut TarballStream` formed).
        unsafe {
            let schedule = {
                let mut incoming = (*this).incoming.lock();
                if !chunk.is_empty() {
                    incoming.pending.extend_from_slice(chunk);
                    incoming.bytes_received += chunk.len();
                }
                if is_last {
                    incoming.closed = true;
                }
                if let Some(e) = err {
                    incoming.http_err = Some(e);
                }
                // One wakeup per batch of small chunks. `finish()` never waits on the threshold.
                (is_last || err.is_some() || incoming.pending.len() >= drain_threshold)
                    && !core::mem::replace(&mut incoming.draining, true)
            };

            if schedule {
                Self::schedule_drain(this);
            }
        }
    }

    /// # Safety
    /// `this` must be live and the caller must have just taken `draining`
    /// (false -> true) with `incoming` locked, so no worker is inside `drain()`.
    /// Never forms `&mut TarballStream`.
    unsafe fn schedule_drain(this: *mut Self) {
        // SAFETY: see fn-level # Safety — `this` is live. Field
        // projections via raw ptr — no `&mut TarballStream` is formed.
        unsafe {
            // `&raw mut` (not `&mut (*this).drain_task`) so the raw
            // pointer inherits `this`'s full-struct provenance: the
            // thread-pool callback recovers the parent `*mut TarballStream`
            // via `offset_of!`, which is OOB for a
            // pointer whose provenance is limited to the `drain_task` field
            // bytes. See ThreadPool.rs:442 for the same pattern.
            THREAD_POOL.schedule(thread_pool::Batch::from(&raw mut (*this).drain_task));
        }
    }

    /// Feed whatever compressed bytes are available to the decoder, writing
    /// entries to disk, until it is out of input (yield) or in a terminal
    /// state (EOF / error — finish).
    ///
    /// # Safety
    /// `this` must point to the live stream that `init()` boxed. Runs on a
    /// worker thread; the HTTP thread may concurrently call `on_chunk()`
    /// touching the mutex-guarded producer fields, so this never holds a
    /// `&mut TarballStream` across those accesses. May free `*this` (via
    /// `finish`) — caller must not touch `this` after return.
    unsafe fn drain(this: *mut Self) {
        Output::Source::configure_thread();

        // SAFETY: see fn-level # Safety — `this` is live; raw-ptr field
        // projection only. The HTTP thread touches mutex-guarded producer
        // fields concurrently; everything else is drain-local. `finish` may
        // free `*this`; each `return` after it touches nothing.
        unsafe {
            loop {
                if (*this).fail.is_none() && !(*this).extraction.done {
                    // Only pull bytes into `reading` while the decoder is still
                    // going to consume them. After EOF/failure `step()` is
                    // never called again, so appending here would let
                    // `reading` grow by one HTTP chunk per wakeup for the
                    // remainder of the download.
                    let more = Self::take_pending(this);

                    if let Err(err) = Self::step(this) {
                        // The writer is behind the decoder, so its error is the first one.
                        let err = (*this).extraction.stop_writer().unwrap_or(err);
                        // If the body was cut short by a transport error,
                        // that is the failure; the decoder's complaint about
                        // the truncated input is just its symptom.
                        let http_err = (*this).incoming.lock().http_err;
                        (*this).fail = Some(match (err, http_err) {
                            (crate::Error::Fail, Some(http_err)) => http_err,
                            (err, _) => err,
                        });
                    }

                    if (*this).fail.is_none() && !(*this).extraction.done {
                        if more {
                            continue;
                        }
                        // The decoder consumed everything we had. Yield the
                        // worker until the HTTP thread delivers the next
                        // chunk.
                        let mut incoming = (*this).incoming.lock();
                        if incoming.pending.is_empty() && !incoming.closed {
                            incoming.draining = false;
                            return;
                        }
                        continue;
                    }
                }

                // Terminal: archive finished or extraction failed. The decoder
                // will not be called again, so `reading` is dead — drop it
                // now rather than carrying its capacity until `finish()`.
                // `reading` is drain-local, so this needs no lock.
                (*this).reading = Arc::default();
                (*this).read_pos = 0;

                // After EOF/failure we stop feeding the decoder but must keep
                // consuming (and discarding) chunks until the HTTP thread
                // closes the stream; freeing ourselves earlier would let the
                // next `notify` dereference a dead pointer.
                let mut incoming = (*this).incoming.lock();
                // Hash any bytes that arrived after the decoder hit
                // end-of-archive so the integrity digest covers the full
                // response (tar zero-padding, gzip footer). Skip this once
                // an error is recorded — the digest won't be checked anyway.
                let rest = ((*this).fail.is_none() && !incoming.pending.is_empty())
                    .then(|| core::mem::take(&mut incoming.pending));
                incoming.pending.clear();
                let closed = incoming.closed;
                drop(incoming);
                if let Some(rest) = rest {
                    (*this).hasher.update(&Arc::new(rest));
                }
                if closed {
                    Self::finish(this);
                    // `this` is freed; nothing below may touch it.
                    return;
                }

                // Archive is done (or failed) but the HTTP response has not
                // finished yet. Yield; the next `on_chunk` will reschedule us
                // to discard the new bytes and eventually observe `closed`.
                let mut incoming = (*this).incoming.lock();
                if incoming.pending.is_empty() && !incoming.closed {
                    incoming.draining = false;
                    return;
                }
            }
        } // unsafe
    }

    /// Move any bytes still sitting in `pending` into `reading` for `step()`.
    /// Returns true if new bytes were added or the stream is now closed.
    ///
    /// # Safety
    /// `this` must be live. The HTTP thread may be inside `on_chunk()`, so
    /// this must NOT materialise `&mut TarballStream` — all
    /// access is via raw-ptr field projection. Drain-side fields (`reading`/
    /// `read_pos`/`hasher`) are owned by the single active drain task.
    unsafe fn take_pending(this: *mut Self) -> bool {
        // SAFETY: see fn-level # Safety — raw-ptr field projection only.
        unsafe {
            let mut incoming = (*this).incoming.lock();

            if incoming.pending.is_empty() {
                return incoming.closed;
            }

            let unread = (&(*this).reading)[(*this).read_pos..].to_vec();
            (*this).read_pos = 0;
            // The HTTP thread reuses the previous buffer, unless that is still being hashed.
            let mut spare =
                Arc::into_inner(core::mem::take(&mut (*this).reading)).unwrap_or_default();
            spare.clear();
            let arrived = Arc::new(core::mem::replace(&mut incoming.pending, spare));
            // Every download stalls while the HTTP thread waits for this lock.
            drop(incoming);

            (*this).hasher.update(&arrived);
            (*this).reading = if unread.is_empty() {
                arrived
            } else {
                Arc::new([&unread[..], &arrived[..]].concat())
            };
            true
        } // unsafe
    }

    /// Run the decoder until it needs more input or hits a terminal state.
    ///
    /// # Safety
    /// `this` must be live, and the caller the one active drain task. The
    /// HTTP thread may be inside `on_chunk()`.
    unsafe fn step(this: *mut Self) -> crate::Result<()> {
        // SAFETY: see fn-level # Safety. Everything but `incoming` is drain-local.
        unsafe {
            let incoming = (*this).incoming.lock();
            // Nothing follows `reading` once the body has ended and all of it was taken.
            let eof = incoming.closed && incoming.pending.is_empty();
            drop(incoming);

            if (*this).decoder.is_none() {
                let head: &[u8] = &(*this).reading;
                if head.len() < 2 && !eof {
                    // Telling gzip from tar takes two bytes.
                    return Ok(());
                }
                // Plain tar is what a .tgz sent with `Content-Encoding: gzip` arrives as,
                // because the HTTP client has already decompressed it.
                let gzip = head.starts_with(&[0x1f, 0x8b]);
                let dialect = if (*this).extraction.npm_mode {
                    tar::Dialect::Npm
                } else {
                    tar::Dialect::General
                };
                (*this).decoder = Some(
                    tar::Decoder::new(tar::Options::for_host(dialect), gzip)
                        .map_err(|_| crate::Error::Alloc(bun_alloc::AllocError))?,
                );
            }
            // References to single drain-local fields, never to the whole struct.
            let extraction = &mut (*this).extraction;
            if extraction.dest.is_none() {
                extraction.open_destination()?;
            }
            let Some(decoder) = (*this).decoder.as_mut() else {
                return Ok(());
            };
            extraction.run(decoder, &(*this).reading, &mut (*this).read_pos, eof)
        }
    }
}

impl Extraction {
    fn run(
        &mut self,
        decoder: &mut tar::Decoder,
        reading: &[u8],
        read_pos: &mut usize,
        eof: bool,
    ) -> crate::Result<()> {
        loop {
            let (used, event) = match decoder.next(&reading[*read_pos..], eof) {
                Ok(next) => next,
                Err(tar::Error::Alloc(err)) => return Err(err.into()),
                Err(err) => {
                    self.fail_detail = err.to_string().into_bytes();
                    return Err(crate::Error::Fail);
                }
            };
            *read_pos += used;
            self.bytes_consumed += used;
            match event {
                Event::NeedInput => return Ok(()),
                Event::Entry(entry) => {
                    if !self.begin_entry(entry)? {
                        decoder.skip_entry();
                    }
                }
                Event::Data { offset, bytes } => self.writer().write(offset, bytes)?,
                Event::EndOfEntry { size } => self.writer().close(size)?,
                Event::EndOfArchive => {
                    // A body that is not an archive also ends here, because the tar
                    // reader skips every block that is not a valid header.
                    if self.entry_count == 0 {
                        self.fail_detail = b"archive is empty".to_vec();
                        return Err(crate::Error::Fail);
                    }
                    self.writer().flush()?;
                    self.done = true;
                    return Ok(());
                }
            }
        }
    }

    fn open_destination(&mut self) -> crate::Result<()> {
        // BACKREF: `extract_task` is live until `finish()` publishes it.
        let tarball = self.extract_task.tarball();
        let (_, basename) = tarball.name_and_basename();
        let truncated_basename = &basename[0..basename.len().min(32)];
        let tmpname_suffix: &[u8] =
            if crate::dependency::is_safe_install_folder_name(truncated_basename) {
                truncated_basename
            } else if tarball.resolution.tag.is_git()
                || tarball.resolution.tag == ResolutionTag::LocalTarball
            {
                b"package"
            } else {
                self.invalid_name = true;
                return Err(crate::Error::InstallFailed);
            };
        let mut buf = bun_paths::path_buffer_pool::get();
        let tmpname = FileSystem::tmpname(tmpname_suffix, &mut buf[..], bun_core::fast_random())?;
        let tmpdir = &tarball.temp_dir.handle;
        self.staging = Some(UnfinishedEntry::new(tmpdir.fd(), tmpname.as_bytes()));

        let dest =
            bun_sys::make_path::make_open_path(tmpdir, tmpname.as_bytes(), Default::default())?;
        self.writer = Some(TreeWriter::new(dest.fd(), &THREAD_POOL));
        self.dest = Some(File::from_fd(dest.into_raw()));
        Ok(())
    }

    fn writer(&mut self) -> &mut TreeWriter {
        self.writer.as_mut().expect("`open_destination` has run")
    }

    /// Returns the error that the writer ran into, if any.
    fn stop_writer(&mut self) -> Option<crate::Error> {
        let err = self.writer.take()?.flush().err()?;
        let path = bun_fmt::fmt_os_path(&err.path, Default::default());
        self.fail_detail = path.to_string().into_bytes();
        Some(err.into())
    }

    /// Process one entry header. Opens the output file (or creates the
    /// directory). Returns whether the entry's data is wanted.
    fn begin_entry(&mut self, entry: &tar::Entry) -> crate::Result<bool> {
        let mut os_path_buf: Vec<OSPathChar> = Vec::new();
        let pathname: &[OSPathChar] = bun_archive::os_path(entry, &mut os_path_buf)?;

        if self.want_first_dirname {
            self.want_first_dirname = false;
            // GitHub's first entry is the folder `repo-sha/`. A mirror's may be `repo-sha/file`.
            let root = bun_archive::first_path_component(pathname);
            #[cfg(windows)]
            {
                let result = strings::to_utf8_list_with_type(Vec::new(), root)?;
                self.resolved_github_dirname = FileSystem::get()
                    .dirname_store()
                    .append(&result)
                    .expect("unreachable");
            }
            #[cfg(not(windows))]
            {
                // bun.asByteSlice(root) — on posix OSPathChar==u8, so this is a no-op cast.
                self.resolved_github_dirname = FileSystem::get()
                    .dirname_store()
                    .append(root)
                    .expect("unreachable");
            }
        }

        let kind = entry.kind();

        if self.npm_mode && kind != FileKind::File {
            // npm tarballs only contain files; like `extract_npm_package`
            // we skip everything else.
            return Ok(false);
        }

        // Strip the leading `package/` (or `<repo>-<sha>/` for GitHub) and
        // normalise. Same transformation as `extract_npm_package` (`extract_to_dir`
        // for GitHub) so both paths produce identical on-disk layouts.
        let Some(rest) = bun_archive::skip_path_components(pathname, 1) else {
            return Ok(false);
        };
        let destination = if self.npm_mode {
            bun_archive::npm_entry_destination(entry)?
        } else {
            bun_archive::unrooted_entry_destination(rest)
        };
        let Some(path) = destination else {
            bun_core::warn!(
                "Skipping entry with a path longer than the maximum path length: {}\n",
                bun_fmt::EscapeControlChars(bun_fmt::fmt_os_path(rest, Default::default())),
            );
            return Ok(false);
        };
        if path.is_empty() {
            return Ok(false);
        }

        match kind {
            FileKind::Directory => {
                self.writer().make_directory(path, entry.perm())?;
                Ok(false)
            }
            FileKind::File => {
                self.writer().create(path, entry.perm())?;
                self.entry_count += 1;
                Ok(true)
            }
            _ => Ok(false),
        }
    }
}

impl TarballStream {
    /// # Safety
    /// `this` must point to the live stream that `init()` boxed. Frees `*this`
    /// — caller must not touch it after return. Takes a raw pointer (not
    /// `&mut self`) so no Rust reference dangles across the drop of the
    /// `Box` in `network_task.tarball_stream`.
    unsafe fn finish(this: *mut Self) {
        // SAFETY: see fn-level # Safety — `this`/`task`/`network`
        // are live raw pointers; this fn is the sole owner. After
        // `tarball_stream.take()` is dropped nothing touches `this`.
        unsafe {
            // Fields are already raw pointers (see the struct-level note), so copying
            // them out before the stream is dropped is just a pointer copy — no
            // reborrow of `&mut Task` is ever materialised from a stored `&mut`.
            let task: *mut Task = (*this).extraction.extract_task.as_mut_ptr();
            let network: *mut NetworkTask = (*this).network_task;

            (*this).extraction.writer = None;

            // The HTTP thread has delivered the final `has_more=false` chunk
            // (that's the only way `closed` gets set) and `notify()` does not
            // touch `response_buffer` again after that hand-off, so we own it
            // now. The main thread reads only `streaming_committed` when it
            // later processes the NetworkTask, so freeing the buffer here is
            // safe and matches the `defer buffer.deinit()` in the buffered
            // `.extract` arm of `Task.callback`.
            // SAFETY: see comment above; network_task is live until published below.
            (*network).response_buffer = Default::default();

            // SAFETY: `task` is live until pushed onto `resolve_tasks` below.
            // `(*this).extraction.extract_task` is a raw `*mut Task` (not `&mut`), so this
            // is the only writer — no aliasing with a stored reference.
            // `populate_result` does not touch `(*this).extraction.extract_task`.
            let Job::Extract {
                tarball,
                source,
                data,
            } = &mut (*task).job
            else {
                unreachable!("`create_extract_task_for_streaming` built it");
            };
            match (*this).populate_result(tarball, &mut (*task).log) {
                Ok(extracted) => {
                    *data = Some(extracted);
                    (*task).err = None;
                    (*task).status = TaskStatus::Success;
                }
                Err(err) => {
                    (*task).err = Some(err);
                    (*task).status = TaskStatus::Fail;
                }
            }

            if let Some(crate::Error::Http(err)) = (*task).err
                && (*task).status != TaskStatus::Success
            {
                // The connection died before the body was complete: a failed
                // download, not a failed extraction. Hand the NetworkTask back
                // to `run_tasks` the way `notify()` does for one that failed
                // before the body started, so it is retried/reported there. The
                // extract Task stays with the NetworkTask for the next attempt.
                (*network).response.fail = Some(err);
                (*network).streaming_committed = false;
                drop((*network).tarball_stream.take());
                (INBOX.network_tasks).push(Unique::from_raw(network));
                INBOX.wake();
                return;
            }

            // The `Box<TarballStream>` lives in `(*network).tarball_stream`
            // (`generate_network_task_for_tarball` stores `Some(init(..))` there). Take
            // it out via the Option and drop the Box — this both frees it and
            // leaves `tarball_stream = None` so `HiveArray::put`'s
            // `drop_in_place<NetworkTask>` (1e76047) does not double-free a
            // dangling Box. Before 1e76047 the dangling `Some` was harmless
            // (overwritten on next `get()`); now it use-after-frees.
            debug_assert!(
                (*network).tarball_stream.as_deref().map(std::ptr::from_ref)
                    == Some(this.cast_const()),
                "TarballStream::finish: network.tarball_stream != this",
            );
            drop((*network).tarball_stream.take());
            *source = TarballSource::Network(Some(Unique::from_raw(network)));

            // Publish last: once the task is on `resolve_tasks` the main
            // thread may immediately recycle it *and* the NetworkTask it
            // references, so nothing below this line may touch either.
            (INBOX.resolve_tasks).push(Unique::from_raw(task));
            INBOX.wake();
        } // unsafe
    }

    fn populate_result(
        &mut self,
        tarball: &crate::ExtractTarball,
        log: &mut bun_ast::Log,
    ) -> Result<crate::ExtractData, crate::Error> {
        if let Some(err) = self.fail {
            if matches!(err, crate::Error::Http(_)) {
                // Reported (or retried) by `run_tasks`; see `finish()`.
            } else if self.extraction.invalid_name {
                log.add_error_fmt(
                    None,
                    bun_ast::Loc::EMPTY,
                    format_args!(
                        "Refusing to install package with invalid name \"{}\"",
                        bun_fmt::for_terminal(bstr::BStr::new(tarball.name_and_basename().0)),
                    ),
                );
            } else {
                log.add_error_fmt(
                    None,
                    bun_ast::Loc::EMPTY,
                    format_args!(
                        "{} extracting tarball for \"{}\"{}{} (at byte {} of {})",
                        err.name(),
                        bun_fmt::for_terminal(bstr::BStr::new(tarball.name.slice())),
                        if self.extraction.fail_detail.is_empty() {
                            ""
                        } else {
                            ": "
                        },
                        bun_fmt::EscapeControlChars(bstr::BStr::new(&self.extraction.fail_detail)),
                        self.extraction.bytes_consumed,
                        self.content_length
                            .as_ref()
                            .map_or(&"unknown" as &dyn core::fmt::Display, |n| n),
                    ),
                );
            }
            return Err(err);
        }

        if !tarball.skip_verify && tarball.integrity.tag.is_supported() {
            if !self.hasher.with(integrity::Streaming::verify) {
                if let Some(http_err) = self.incoming.get_mut().http_err {
                    // The decoder found the end-of-archive marker but the
                    // body still ended early (gzip trailer, tar padding):
                    // the same failed download as above.
                    return Err(http_err);
                }
                log.add_error_fmt(
                    None,
                    bun_ast::Loc::EMPTY,
                    format_args!(
                        "Integrity check failed for tarball: {}",
                        bun_fmt::for_terminal(bstr::BStr::new(tarball.name.slice())),
                    ),
                );
                return Err(crate::Error::IntegrityCheckFailed);
            }
        }

        if (self.decoder.as_ref()).is_some_and(tar::Decoder::skipped_header) {
            tarball.warn_about_skipped_header(log);
        }

        if tarball.resolution.tag == ResolutionTag::Github {
            'insert_tag: {
                if self.extraction.resolved_github_dirname.is_empty() {
                    break 'insert_tag;
                }
                let dest = self.extraction.dest.as_ref().unwrap().fd();
                if File::openat(
                    dest,
                    bun_core::zstr!(".bun-tag"),
                    O::WRONLY | O::CREAT | O::TRUNC | if cfg!(windows) { 0 } else { O::NOFOLLOW },
                    0o664,
                )
                .and_then(|f| f.write_all(self.extraction.resolved_github_dirname))
                .is_err()
                {
                    let _ = bun_sys::unlinkat(dest, bun_core::zstr!(".bun-tag"));
                }
            }
        }

        // Close the temp dir handle before renaming so Windows can move it.
        self.extraction.dest = None;

        let (name, basename) = tarball.name_and_basename();

        let integrity =
            tarball.lockfile_integrity(|| self.hasher.with(integrity::Streaming::final_));
        let staging = self.extraction.staging.take().unwrap();
        let mut result = staging.finish(|staged| {
            let resolved = self.extraction.resolved_github_dirname;
            tarball.move_to_cache_directory(log, staged, name, basename, resolved, &integrity)
        })?;
        result.integrity = integrity;

        if PackageManager::verbose_install() {
            bun_core::pretty_errorln!(
                "[{}] Streamed {} tarball → {} entries<r>",
                bun_fmt::for_terminal(bstr::BStr::new(name)),
                bun_fmt::size(self.incoming.get_mut().bytes_received, Default::default()),
                self.extraction.entry_count,
            );
            Output::flush();
        }

        Ok(result)
    }

    /// Prepare this stream for another HTTP attempt after a failed request
    /// that never scheduled a drain.
    pub(crate) fn reset_for_retry(&mut self) {
        let incoming = self.incoming.get_mut();
        incoming.pending.clear();
        incoming.closed = false;
        incoming.http_err = None;
        incoming.bytes_received = 0;
        self.status_code = 0;
        self.content_length = None;
    }
}

// Safe-fn: only ever invoked by `ThreadPool` via the `callback` fn-pointer
// with the `*mut Task` we registered in `init()` (`drain_task.callback =
// drain_callback`). The thread-pool contract — not the Rust caller —
// guarantees `task` is live and points at `TarballStream.drain_task`, so the
// preconditions of both unsafe ops below are discharged locally. Safe `fn`
// coerces to the `unsafe fn(*mut Task)` field type.
fn drain_callback(task: *mut thread_pool::Task) {
    // SAFETY: thread-pool callback contract — `task` points to
    // `TarballStream.drain_task`; recover the parent via offset_of.
    let this: *mut TarballStream =
        unsafe { bun_core::from_field_ptr!(TarballStream, drain_task, task) };
    // SAFETY: the thread pool guarantees `task` is live for the duration of
    // the callback, and only one drain runs at a time (see `draining` flag).
    // `drain` may free `this`; nothing touches it after this call.
    unsafe { TarballStream::drain(this) };
}

use crate::package_manager_task::{Job, Status as TaskStatus, TarballSource, Task};
use crate::resolution::Tag as ResolutionTag;
