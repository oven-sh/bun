//! Resumable, non-blocking tarball extractor for `bun install`.
//!
//! The HTTP thread hands each body chunk to `Producer`, which appends to a
//! small pending buffer and (if not already running) schedules
//! `drain_task` on `THREAD_POOL`. The drain task feeds
//! whatever is available to a `bun_tar::Decoder`, writing files as their
//! data arrives, until the decoder has consumed everything that is
//! buffered. At that point the drain task returns and the worker is
//! released. The next HTTP chunk reschedules the drain task, which resumes
//! exactly where it left off because the decoder and the open output
//! `bun.FD` live on the heap in this struct.
//!
//! This lets `bun install` overlap download and extraction on the normal
//! resolve thread pool without ever parking a worker on a condvar, and
//! without holding the full compressed or decompressed tarball in memory.

use bun_archive::tar::{self, Event};
use bun_collections::VecExt;
#[cfg(windows)]
use bun_core::strings;
use bun_core::{self, Output, env_var, fmt as bun_fmt};
use bun_paths::{self, OSPathChar, OSPathSliceZ};
use bun_ptr::Unique;
#[cfg(windows)]
use bun_sys::Dir;
#[cfg(not(windows))]
use bun_sys::FdDirExt;
use bun_sys::{self, Fd, File, FileKind, Mode, O};
use bun_threading::guarded::GuardedLock;
use bun_threading::{Guarded, Mutex, thread_pool};

use crate::NetworkTask;
use crate::bun_fs::FileSystem;
use crate::cache_publish::UnfinishedEntry;
use crate::integrity::{self, Integrity};
use crate::network_task::Streaming;
use crate::package_manager_real::{INBOX, PackageManager, THREAD_POOL};

type OSPathZ<'a> = &'a OSPathSliceZ;

/// After `commit`, `Incoming::draining` grants exclusive access to every field except `incoming`.
pub struct TarballStream {
    incoming: Guarded<Incoming>,

    /// Cached response status (metadata only arrives on the first callback).
    pub(crate) status_code: u32,
    /// `Content-Length` of the response, when the server sent one.
    pub(crate) content_length: Option<usize>,

    drain: DrainState,
    /// Carries the final result back to the main thread.
    pub(crate) extract_task: Unique<Task>,
    /// Re-enqueued whenever new data arrives and no drain is currently in flight.
    drain_task: thread_pool::Task,
}

/// The HTTP thread's handle to a committed stream. The stream is not freed before [`Self::close`].
pub(crate) struct Producer(*mut TarballStream);

struct DrainState {
    /// Bytes currently being decoded. Populated by swapping with `pending`
    /// under the mutex so the HTTP thread can keep appending while the
    /// decoder works without the lock held.
    reading: Vec<u8>,
    read_pos: usize,

    decoder: Option<tar::Decoder>,
    extraction: Extraction,

    /// Incremental SHA over the *compressed* bytes, matching
    /// `Integrity.verify` / `Integrity.forBytes` in the buffered path.
    hasher: integrity::Streaming,
    bytes_received: usize,

    fail: Option<crate::Error>,
}

/// What the HTTP thread hands to the drain task.
#[derive(Default)]
struct Incoming {
    /// Compressed .tgz bytes that have not yet been moved to `reading`.
    pending: Vec<u8>,
    /// Set with the final chunk (or an error).
    closed: Option<Unique<NetworkTask>>,
    /// The request failed mid-stream, which is the failure unless the archive is whole and verifies.
    http_err: Option<crate::Error>,
    /// A drain task is queued or running. Whoever doesn't own it is done with the stream on unlock.
    draining: bool,
}

/// What the decoder's events are applied to. Nothing in here is touched by the HTTP thread, so the
/// drain task can hold `&mut` to it for as long as it likes.
struct Extraction {
    /// The decoder reached the end of the archive.
    done: bool,

    /// Output file for the entry currently being written. `None` while
    /// between entries or when the current entry is being skipped.
    out: Option<bun_archive::EntryWriter>,
    write_strategy: bun_archive::WriteStrategy,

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
    /// The decoder's message for `fail == Some(Fail)`.
    fail_detail: Vec<u8>,
    invalid_name: bool,
}

impl TarballStream {
    /// Minimum Content-Length for which the streaming path is used. Below
    /// this the whole body is buffered as before; the resumable
    /// state machine is only worth its per-chunk overhead for tarballs that
    /// would otherwise consume a noticeable amount of memory.
    fn min_size() -> usize {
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

    pub(crate) fn init(extract_task: Unique<Task>) -> Box<TarballStream> {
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
            content_length: None,
            drain: DrainState {
                reading: Vec::new(),
                read_pos: 0,
                decoder: None,
                extraction: Extraction {
                    done: false,
                    out: None,
                    write_strategy: bun_archive::WriteStrategy::default(),
                    dest: None,
                    staging: None,
                    resolved_github_dirname,
                    want_first_dirname,
                    npm_mode,
                    bytes_consumed: 0,
                    entry_count: 0,
                    fail_detail: Vec::new(),
                    invalid_name: false,
                },
                hasher,
                bytes_received: 0,
                fail: None,
            },
            extract_task,
            drain_task: thread_pool::Task {
                node: thread_pool::Node::default(),
                callback: drain_callback,
            },
        })
    }

    /// A 2xx status, and large enough to be worth the overhead.
    pub(crate) fn should_stream(&self, result: &bun_http::HTTPClientResult<'_>) -> bool {
        (200..=299).contains(&self.status_code)
            && result.fail.is_none()
            && match result.body_size {
                bun_http::BodySize::ContentLength(len) => len >= Self::min_size(),
                // Chunked encoding: streaming avoids an unbounded buffer.
                _ => true,
            }
    }

    pub(crate) fn commit(self: Box<Self>, first_chunk: &[u8]) -> Producer {
        let producer = Producer(bun_core::heap::into_raw(self));
        producer.push(first_chunk);
        producer
    }
}

impl Producer {
    pub(crate) fn push(&self, chunk: &[u8]) {
        // One wakeup per batch of small chunks.
        let threshold = TarballStream::drain_threshold();
        self.write(chunk, |incoming| incoming.pending.len() >= threshold);
    }

    pub(crate) fn close(self, chunk: &[u8], err: Option<crate::Error>, task: Unique<NetworkTask>) {
        self.write(chunk, |incoming| {
            incoming.http_err = err;
            incoming.closed = Some(task);
            true
        });
    }

    /// Touches neither the filesystem nor the decoder.
    fn write(&self, chunk: &[u8], should_schedule: impl FnOnce(&mut Incoming) -> bool) {
        let write = |incoming: &mut GuardedLock<'_, Incoming, Mutex>| {
            incoming.pending.extend_from_slice(chunk);
            should_schedule(incoming) && !core::mem::replace(&mut incoming.draining, true)
        };
        // SAFETY: only a drain task that read `closed` under the lock frees the stream, and none is running if this
        // call set `draining`.
        unsafe {
            if Guarded::with_lock_raw(&raw const (*self.0).incoming, write) {
                THREAD_POOL.schedule(thread_pool::Batch::from(&raw mut (*self.0).drain_task));
            }
        }
    }
}

impl DrainState {
    /// Decodes and writes to disk until input runs out. Returns `Some` once the stream is closed and processed.
    fn run(
        &mut self,
        incoming: &Guarded<Incoming>,
        tarball: &crate::ExtractTarball,
    ) -> Option<Unique<NetworkTask>> {
        loop {
            if self.fail.is_none() && !self.extraction.done {
                // Skipped after EOF or a failure: `reading` would grow for the rest of the download.
                let more = self.take_pending(incoming);

                if let Err(err) = self.step(incoming, tarball) {
                    // A transport error is the failure; truncated input is just its symptom.
                    let http_err = incoming.lock().http_err;
                    self.fail = Some(match (err, http_err) {
                        (crate::Error::Fail, Some(http_err)) => http_err,
                        (err, _) => err,
                    });
                    self.extraction.out = None;
                }

                if self.fail.is_none() && !self.extraction.done {
                    if more {
                        continue;
                    }
                    // Yield the worker until the HTTP thread delivers the next chunk.
                    return None;
                }
            }

            // The archive is finished or has failed: the decoder will not be called again.
            self.reading = Vec::new();
            self.read_pos = 0;

            let mut incoming = incoming.lock();
            // The integrity digest covers the full response (tar zero-padding, gzip footer).
            if self.fail.is_none() && !incoming.pending.is_empty() {
                self.hasher.update(&incoming.pending);
            }
            self.bytes_received += incoming.pending.len();
            // Chunks are discarded until the HTTP thread closes the stream.
            incoming.pending.clear();
            return incoming.closed.take();
        }
    }

    /// Move any bytes still sitting in `pending` into `reading` for `step()`.
    /// Returns true if new bytes were added or the stream is now closed.
    fn take_pending(&mut self, incoming: &Guarded<Incoming>) -> bool {
        let mut incoming = incoming.lock();

        if incoming.pending.is_empty() {
            return incoming.closed.is_some();
        }

        // Integrity covers exactly what came off the socket.
        self.hasher.update(&incoming.pending);
        self.bytes_received += incoming.pending.len();

        if self.reading.len() == self.read_pos {
            // Fully consumed: swap, so the HTTP thread can reuse its capacity.
            self.reading.clear();
            core::mem::swap(&mut self.reading, &mut incoming.pending);
            self.read_pos = 0;
        } else {
            // Keep the unconsumed tail in front of the new bytes.
            let read_pos = self.read_pos;
            self.reading.drain_front(read_pos);
            self.read_pos = 0;
            self.reading.extend_from_slice(&incoming.pending);
            incoming.pending.clear();
        }
        true
    }

    /// Run the decoder until it needs more input or hits a terminal state.
    fn step(
        &mut self,
        incoming: &Guarded<Incoming>,
        tarball: &crate::ExtractTarball,
    ) -> crate::Result<()> {
        let incoming = incoming.lock();
        // Nothing follows `reading` once the body has ended and all of it was taken.
        let eof = incoming.closed.is_some() && incoming.pending.is_empty();
        drop(incoming);

        if self.decoder.is_none() {
            let head: &[u8] = &self.reading;
            if head.len() < 2 && !eof {
                // Telling gzip from tar takes two bytes.
                return Ok(());
            }
            // A .tgz sent with `Content-Encoding: gzip` arrives as plain tar.
            let gzip = head.starts_with(&[0x1f, 0x8b]);
            let dialect = if self.extraction.npm_mode {
                tar::Dialect::Npm
            } else {
                tar::Dialect::General
            };
            self.decoder = Some(
                tar::Decoder::new(tar::Options::for_host(dialect), gzip)
                    .map_err(|_| crate::Error::Alloc(bun_alloc::AllocError))?,
            );
        }
        let extraction = &mut self.extraction;
        if extraction.dest.is_none() {
            extraction.open_destination(tarball)?;
        }
        let Some(decoder) = self.decoder.as_mut() else {
            return Ok(());
        };
        extraction.run(decoder, &self.reading, &mut self.read_pos, eof)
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
                    self.begin_entry(entry)?;
                    if self.out.is_none() {
                        decoder.skip_entry();
                    }
                }
                Event::Data { offset, bytes } => self.write_block(offset, bytes)?,
                Event::EndOfEntry { size } => self.finish_output_file(size)?,
                Event::EndOfArchive => {
                    // A body that is not an archive also ends here, because the tar
                    // reader skips every block that is not a valid header.
                    if self.entry_count == 0 {
                        self.fail_detail = b"archive is empty".to_vec();
                        return Err(crate::Error::Fail);
                    }
                    self.done = true;
                    return Ok(());
                }
            }
        }
    }

    fn open_destination(&mut self, tarball: &crate::ExtractTarball) -> crate::Result<()> {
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
        self.dest = Some(File::from_fd(dest.into_raw()));
        Ok(())
    }

    /// The entry's data ended at `end`, so the output file is set to that length.
    fn finish_output_file(&mut self, end: i64) -> crate::Result<()> {
        let Some(mut out) = self.out.take() else {
            return Ok(());
        };
        out.finish(end).map_err(|e| e.to_zig_err().into())
    }

    fn write_block(&mut self, offset: i64, bytes: &[u8]) -> crate::Result<()> {
        let Some(out) = self.out.as_mut() else {
            return Ok(());
        };
        out.write(&mut self.write_strategy, offset, bytes)
            .map_err(|e| e.to_zig_err().into())
    }

    /// Process one entry header. Opens the output file (or creates the
    /// directory). With `out` left empty, the entry's data is skipped.
    fn begin_entry(&mut self, entry: &tar::Entry) -> crate::Result<()> {
        debug_assert!(self.out.is_none());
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
            // npm tarballs only contain files; like Archiver.extractToDir
            // we skip everything else.
            return Ok(());
        }

        // Strip the leading `package/` (or `<repo>-<sha>/` for GitHub) and
        // normalise. Same transformation as Archiver.extractToDir so both
        // paths produce identical on-disk layouts.
        let Some(rest) = bun_archive::skip_path_components(pathname, 1) else {
            return Ok(());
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
            return Ok(());
        };
        if path.is_empty() {
            return Ok(());
        }
        let path: OSPathZ = &path;
        let path_slice: &[OSPathChar] = &path[..];
        let dest = self.dest.as_ref().unwrap().fd();

        match kind {
            FileKind::Directory => {
                make_directory(entry, dest, path, path_slice);
            }
            FileKind::File => {
                #[cfg(windows)]
                let mode: Mode = 0;
                // Mask to permission bits so setuid/setgid/sticky bits from the
                // archive never reach `openat`'s mode argument.
                #[cfg(not(windows))]
                let mode: Mode = Mode::try_from((entry.perm() & 0o777) | 0o666).expect("int cast");
                let file = File::from_fd(open_output_file(dest, path, path_slice, mode)?);
                self.entry_count += 1;
                self.out = Some(bun_archive::EntryWriter::new(file));
            }
            _ => {}
        }
        Ok(())
    }
}

impl TarballStream {
    fn finish(mut self: Box<Self>, mut network: Unique<NetworkTask>) {
        let http_err = self.incoming.get_mut().http_err;
        self.drain.extraction.out = None;
        network.response_buffer = Default::default();

        let task = &mut *self.extract_task;
        let Job::Extract {
            tarball,
            source,
            data,
        } = &mut task.job
        else {
            unreachable!("`create_extract_task_for_streaming` built it");
        };
        match self
            .drain
            .populate_result(http_err, self.content_length, tarball, &task.log)
        {
            Ok(extracted) => {
                *data = Some(extracted);
                task.err = None;
                task.status = TaskStatus::Success;
            }
            Err(err) => {
                task.err = Some(err);
                task.status = TaskStatus::Fail;
            }
        }

        // `{ self }` drops the other fields before the task is pushed to the main thread.
        if let Some(crate::Error::Http(err)) = task.err {
            // A failed download, not a failed extraction: `run_tasks` retries or reports it.
            network.response.fail = Some(err);
            network.streaming = Streaming::Failed({ self }.extract_task);
            INBOX.network_tasks.push(network);
        } else {
            *source = TarballSource::Network(Some(network));
            let task = { self }.extract_task;
            INBOX.resolve_tasks.push(task);
        }
        INBOX.wake();
    }

    pub(crate) fn reset_for_retry(&mut self) {
        self.status_code = 0;
        self.content_length = None;
    }
}

impl DrainState {
    fn populate_result(
        &mut self,
        http_err: Option<crate::Error>,
        content_length: Option<usize>,
        tarball: &crate::ExtractTarball,
        log: &bun_ast::Log,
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
                        content_length
                            .as_ref()
                            .map_or(&"unknown" as &dyn core::fmt::Display, |n| n),
                    ),
                );
            }
            return Err(err);
        }

        if !tarball.skip_verify && tarball.integrity.tag.is_supported() {
            if !self.hasher.verify() {
                if let Some(http_err) = http_err {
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

        let integrity = tarball.lockfile_integrity(|| self.hasher.final_());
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
                bun_fmt::size(self.bytes_received, Default::default()),
                self.extraction.entry_count,
            );
            Output::flush();
        }

        Ok(result)
    }
}

fn drain_callback(task: *mut thread_pool::Task) {
    Output::Source::configure_thread();
    let try_yield = |incoming: &mut GuardedLock<'_, Incoming, Mutex>| {
        incoming.draining = !incoming.pending.is_empty() || incoming.closed.is_some();
        !incoming.draining
    };
    // SAFETY: `Producer::write` set `draining` to schedule this task, and every borrow ends before it is cleared.
    // After publishing `closed`, `Producer` accesses the stream only if it set `draining`.
    unsafe {
        let this = bun_core::from_field_ptr!(TarballStream, drain_task, task);
        loop {
            let tarball = (*this).extract_task.tarball();
            if let Some(network) = (*this).drain.run(&(*this).incoming, tarball) {
                return bun_core::heap::take(this).finish(network);
            }
            if Guarded::with_lock_raw(&raw const (*this).incoming, try_yield) {
                return;
            }
        }
    }
}

fn open_output_file(
    dest_fd: Fd,
    path: OSPathZ,
    path_slice: &[OSPathChar],
    mode: Mode,
) -> crate::Result<Fd> {
    let flags = O::WRONLY | O::CREAT | O::TRUNC;
    #[cfg(windows)]
    {
        let _ = mode;
        return match bun_sys::openat_windows(dest_fd, path, flags, 0) {
            Ok(fd) => Ok(fd),
            Err(e) => match e.get_errno() {
                bun_sys::E::EPERM | bun_sys::E::ENOENT => 'brk: {
                    let Some(dir) = bun_paths::dirname(path_slice) else {
                        return Err(e.to_zig_err().into());
                    };
                    let _ = bun_sys::make_path::make_path(Dir::borrow(&dest_fd), dir);
                    break 'brk bun_sys::openat_windows(dest_fd, path, flags, 0)
                        .map_err(|e| e.to_zig_err().into());
                }
                _ => Err(e.to_zig_err().into()),
            },
        };
    }
    #[cfg(not(windows))]
    {
        match bun_sys::openat(dest_fd, path, flags, mode) {
            Ok(fd) => Ok(fd),
            Err(e) => match e.get_errno() {
                bun_sys::E::EACCES | bun_sys::E::ENOENT => 'brk: {
                    let Some(dir) = bun_paths::dirname(path_slice) else {
                        return Err(e.to_zig_err().into());
                    };
                    let _ = dest_fd.make_path(dir);
                    break 'brk bun_sys::openat(dest_fd, path, flags, mode)
                        .map_err(|e| e.to_zig_err().into());
                }
                _ => Err(e.to_zig_err().into()),
            },
        }
    }
}

fn make_directory(entry: &tar::Entry, dest_fd: Fd, path: OSPathZ, path_slice: &[OSPathChar]) {
    #[cfg(windows)]
    {
        let _ = bun_sys::make_path::make_path(Dir::borrow(&dest_fd), &path[..]);
        let _ = (entry, path_slice);
    }
    #[cfg(not(windows))]
    {
        match bun_sys::mkdirat_z(
            dest_fd,
            path,
            bun_archive::directory_mode(entry.perm() as Mode),
        ) {
            Ok(()) => {}
            Err(e) => match e.get_errno() {
                bun_sys::E::EEXIST | bun_sys::E::ENOTDIR => {}
                _ => {
                    let Some(dir) = bun_paths::dirname(path_slice) else {
                        return;
                    };
                    let _ = dest_fd.make_path(dir);
                    let _ = bun_sys::mkdirat_z(dest_fd, path, 0o777);
                }
            },
        }
    }
}

use crate::package_manager_task::{Job, Status as TaskStatus, TarballSource, Task};
use crate::resolution::Tag as ResolutionTag;
