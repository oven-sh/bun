use core::convert::Infallible;

use bun_core::env_var::feature_flag;
use bun_core::vec::append_with;
use bun_core::{ZStr, strings};
use bun_jsc::job::{CancelTokens, OwnedJob, Running};
use bun_jsc::{JSPromiseStrong, JSValue, Job, JsResult, JsThread, SystemError};
use bun_ptr::RefPtr;
use bun_sys::windows::{self as w, Win32Error, named_pipe};
use bun_sys::windows_format::wtf16;
use bun_sys::{self as sys, E, Mode, O, Tag, Win32ErrorExt as _};

use super::blocking::{BlockingIo, run_and_finish};
use super::job_file::{JobFile, Target, create_parent_dirs, strip_error_context};
use crate::webcore::blob::{MAX_SIZE, SizeType, Store};

pub(crate) struct CopyFile {
    source: Target,
    destination: Target,
    /// In the source.
    offset: SizeType,
    max_length: SizeType,
    mkdirp_if_not_exists: bool,
    destination_mode: Option<Mode>,
    result: sys::Result<SizeType>,
}

impl OwnedJob for CopyFile {
    type OffThread = Self;
    type Js = JSPromiseStrong;
    type Shared = CancelTokens;
    type Resume = Infallible;
    const OUTLIVES_SCRIPT: bool = false;
    /// See `WriteFile`.
    const SHOULD_RUN_DURING_TEARDOWN: bool = true;

    fn run(mut job: Running<Self>) {
        let this = job.off();
        if let Some(result) = this.try_copy_file() {
            this.result = result;
            return job.finish();
        }
        let transfer = this.open();
        let can_block = (transfer.as_ref())
            .is_ok_and(|transfer| transfer.source_can_block || transfer.destination_can_block);
        run_and_finish(job, can_block, |this, io| {
            this.result = transfer.and_then(|transfer| transfer.run(io));
        });
    }

    fn resume(_: Running<Self>, with: Infallible) {
        match with {}
    }

    fn then(this: Self, mut promise: Self::Js, cx: &JsThread<'_>) -> JsResult<()> {
        let promise = promise.swap();
        let global = cx.global();
        match this.result {
            Ok(copied) => {
                this.destination.note_written();
                promise.resolve(global, JSValue::js_number_from_uint64(copied))
            }
            Err(err) => {
                let err = SystemError::from(err.to_system_error());
                let err = err.to_error_instance_with_async_stack(global, promise);
                promise.reject(global, Ok(err))
            }
        }
    }
}

impl CopyFile {
    /// Returns the promise.
    pub(crate) fn create(
        destination_store: RefPtr<Store>,
        source_store: RefPtr<Store>,
        offset: SizeType,
        max_length: SizeType,
        cx: &JsThread<'_>,
        mkdirp_if_not_exists: bool,
        destination_mode: Option<Mode>,
    ) -> JSValue {
        let [source, destination] = [source_store, destination_store]
            .map(|store| Target::new(&store.data.as_file().pathlike));
        source.mark_busy();
        destination.mark_busy();
        let copy = CopyFile {
            source,
            destination,
            offset,
            max_length,
            mkdirp_if_not_exists,
            destination_mode,
            result: Ok(0),
        };
        let promise = JSPromiseStrong::init(cx.global());
        let value = promise.value();
        Job::<Self>::schedule(cx, copy, promise);
        value
    }

    /// `None` if the copy needs the read/write loop.
    fn try_copy_file(&self) -> Option<sys::Result<SizeType>> {
        if self.offset > 0 {
            return None;
        }
        let [from, to] = [&self.source, &self.destination].map(|target| match target {
            Target::Path {
                resolved_path: Ok(resolved_path),
                original_path,
            } if can_use_copy_file(resolved_path.as_bytes()) => {
                Some((resolved_path.as_zstr(), &**original_path))
            }
            _ => None,
        });
        // Lets tests force the read/write loop.
        if feature_flag::BUN_FEATURE_FLAG_DISABLE_UV_FS_COPYFILE.get() == Some(true) {
            return None;
        }
        let to = to?;
        let source = match &self.source {
            Target::Fd(source) if w::is_disk_file(*source) && self.max_length == MAX_SIZE => {
                sys::File::borrow(source)
            }
            _ => return Some(self.copy_file(from?, to, None)),
        };
        let stat = (source.stat().ok()).filter(|stat| sys::S::ISREG(stat.st_mode as _))?;
        let is_source = |path| sys::stat(path).is_ok_and(|other| other.is_same_file(&stat));
        let mut path = sys::get_fd_path_owned(source.fd()).ok()?;
        path.make_long_path();
        let has_path =
            || w::is_delete_pending(source.fd().native()) == Some(false) && is_source(&path);
        // `CopyFileW` refuses streams, and needs two different files.
        if !has_path() || !stream_name(path.as_bytes()).is_empty() || is_source(to.0) {
            return None;
        }
        let result = self.copy_file((&path, path.as_bytes()), to, Some(&stat));
        // The descriptor still works if the file has been renamed or deleted meanwhile.
        let is_final = |err: &sys::Error| err.get_errno() != E::ECANCELED && has_path();
        Some(result).filter(|result| result.as_ref().err().is_none_or(is_final))
    }

    fn copy_file(
        &self,
        (from, original_from): (&ZStr, &[u8]),
        (to, original_to): (&ZStr, &[u8]),
        expected_source: Option<&sys::Stat>,
    ) -> sys::Result<SizeType> {
        let copy_error =
            |errno: E, path| sys::Error::from_code(errno, Tag::copyfile).with_path(path);
        let encode_error = |err, path| copy_error(Win32Error::from(err).to_node_errno(), path);
        let mut from_buf = bun_paths::w_path_buffer_pool::get();
        let from_w = wtf16::encode(from.as_bytes(), &mut from_buf[..])
            .map_err(|err| encode_error(err, original_from))?;
        let mut to_buf = bun_paths::w_path_buffer_pool::get();
        let to_w = wtf16::encode(to.as_bytes(), &mut to_buf[..])
            .map_err(|err| encode_error(err, original_to))?;

        let mut mkdirp = self.mkdirp_if_not_exists;
        let copy = || match expected_source {
            Some(expected_source) => w::copy_expected_file(from_w, to_w, expected_source),
            None => w::CopyFileW(from_w, to_w, false),
        };
        let mut is_copy = true;
        while let Err(err) = copy() {
            match err.to_node_errno() {
                E::EBUSY
                    if expected_source.is_none()
                        && let Ok(source) = sys::stat(from)
                        && let Ok(destination) = sys::stat(to)
                        && source.is_same_file(&destination) =>
                {
                    is_copy = false;
                    break;
                }
                E::ENOENT
                    if let Err(err) = sys::access(from, 0)
                        && err.get_errno() == E::ENOENT =>
                {
                    return Err(copy_error(E::ENOENT, original_from));
                }
                E::ENOENT if core::mem::take(&mut mkdirp) => create_parent_dirs(to, original_to)?,
                // https://github.com/oven-sh/bun/issues/6336
                E::EPERM => return Err(copy_error(E::ENOENT, original_to)),
                errno => return Err(copy_error(errno, original_to)),
            }
        }

        let with_path = |err: sys::Error| err.with_path(original_to);
        let mut size = sys::stat(to).map_err(with_path)?.st_size;
        if size > self.max_length && self.max_length != MAX_SIZE {
            size = self.max_length;
            // The copy of a read-only file is read-only. `chmod` would change a symlink to it.
            if is_copy {
                sys::File::open(to, O::RDONLY, 0)
                    .and_then(|file| sys::fchmod(file.fd(), 0o666))
                    .map_err(with_path)?;
            }
            sys::File::open(to, O::WRONLY, 0)
                .and_then(|file| sys::ftruncate(file.fd(), size as i64))
                .map_err(with_path)?;
        }
        if let Some(mode) = self.destination_mode {
            sys::chmod(to, mode).map_err(with_path)?;
        }
        Ok(size)
    }

    fn open(&self) -> sys::Result<Transfer> {
        let is_destination_fd = matches!(self.destination, Target::Fd(_));
        let open_destination = |flags| {
            let mkdirp = self.mkdirp_if_not_exists;
            let file = JobFile::open_destination(&self.destination, flags, mkdirp)?;
            file.can_block().map(|can_block| (file, can_block))
        };
        let borrowed_destination = is_destination_fd.then(|| open_destination(0)).transpose()?;

        let source = JobFile::open_source(&self.source)?;
        let source_can_block = source.can_block()?;
        // `stat` fails on a volume.
        let source_stat = (!source_can_block).then(|| source.stat().ok()).flatten();
        if source_stat.is_some_and(|stat| sys::S::ISDIR(stat.st_mode as _)) {
            return Err(sys::Error::from_code(E::EISDIR, Tag::read));
        }

        let (destination, destination_can_block) = match borrowed_destination {
            Some(borrowed) => borrowed,
            // The destination may be the source, so it is truncated after the copy.
            None if source_stat.is_some() => open_destination(0)?,
            None => match open_destination(O::TRUNC) {
                // https://github.com/oven-sh/bun/issues/6820
                Err(err) if err.get_errno() == E::EPERM => {
                    let (file, can_block) = open_destination(0)?;
                    sys::ftruncate(file.fd(), 0).map_err(|_| err)?;
                    (file, can_block)
                }
                opened => opened?,
            },
        };
        let destination_stat = (source_stat.is_some() && !destination_can_block)
            .then(|| destination.stat().ok())
            .flatten();
        if destination_stat.is_some_and(|stat| sys::S::ISDIR(stat.st_mode as _)) {
            let err = sys::Error::from_code(E::EISDIR, Tag::open);
            return Err(self.destination.attach_path(err));
        }

        // An image or a snapshot of a volume has its serial number and file ids, and FAT reuses ids.
        let is_same_stream = |has_links| {
            let paths = [&source, &destination].map(|file| w::device_path(file.fd().native()));
            let [Some(source), Some(destination)] = paths else {
                return false;
            };
            source == destination
                || has_links
                    && volume_name(&source).eq(volume_name(&destination))
                    && stream_name(&source) == stream_name(&destination)
        };

        Ok(Transfer {
            offset: self.offset,
            should_read_at_offset: source_stat.is_some()
                && (self.offset > 0
                    || source.is_borrowed()
                        && !(destination.is_borrowed() && destination_can_block)),
            is_same_file: source_stat
                .zip(destination_stat)
                .is_some_and(|(source, destination)| {
                    source.is_same_file(&destination) && is_same_stream(source.st_nlink > 1)
                }),
            source_size: source_stat.map_or(0, |stat| stat.st_size),
            destination_size: match (source_stat, destination_stat) {
                (None, _) => 0,
                (Some(_), stat) => stat.map_or(u64::MAX, |stat| stat.st_size),
            },
            source,
            source_can_block,
            destination,
            destination_can_block,
            max_length: self.max_length,
            mode: self.destination_mode,
        })
    }
}

/// `CopyFileW` on a pipe or a console would block a work pool thread.
fn can_use_copy_file(path: &[u8]) -> bool {
    let Some(path) = path.strip_prefix(b"\\\\?\\") else {
        return false;
    };
    let mut components = strings::split(path, b"\\");
    let (name, device_names): (_, &[&[u8]]) = match components.next() {
        Some(unc) if unc.eq_ignore_ascii_case(b"unc") => (components.nth(1), &[b"pipe"]),
        name => (name, &[b"con", b"conin$", b"conout$", b"pipe"]),
    };
    !name.is_some_and(|name| strings::eql_any_case_insensitive_ascii(name, device_names))
}

/// The components of `\Device\HarddiskVolume1` or `\Device\Mup\server\share`.
fn volume_name(device_path: &[u8]) -> impl Iterator<Item = &[u8]> {
    let is_share = device_path.starts_with(b"\\Device\\Mup\\");
    strings::split(device_path, b"\\").take(if is_share { 5 } else { 3 })
}

/// `:name` for an alternate data stream, otherwise empty.
fn stream_name(path: &[u8]) -> &[u8] {
    let name = bun_paths::basename(path);
    &name[strings::index_of_char_usize(name, b':').unwrap_or(name.len())..]
}

/// A copy through the read/write loop.
struct Transfer {
    source: JobFile,
    source_can_block: bool,
    /// 0 if unknown.
    source_size: u64,
    /// In the source.
    offset: SizeType,
    /// The file position of the source is neither used nor moved.
    should_read_at_offset: bool,
    destination: JobFile,
    destination_can_block: bool,
    /// `u64::MAX` if unknown.
    destination_size: u64,
    is_same_file: bool,
    max_length: SizeType,
    mode: Option<Mode>,
}

impl Transfer {
    fn run(self, blocking_io: &BlockingIo) -> sys::Result<SizeType> {
        self.run_inner(blocking_io)
            .map_err(|err| strip_error_context(&err))
    }

    fn run_inner(&self, blocking_io: &BlockingIo) -> sys::Result<SizeType> {
        let copied = if self.is_same_file && self.offset == 0 {
            self.source_size.min(self.max_length)
        } else {
            self.copy(blocking_io)?
        };
        if self.destination.is_borrowed() || self.destination_can_block {
            return Ok(copied);
        }
        if self.destination_size > copied {
            sys::ftruncate(self.destination.fd(), copied as i64)?;
        }
        if let Some(mode) = self.mode {
            sys::fchmod(self.destination.fd(), mode)?;
        }
        Ok(copied)
    }

    fn copy(&self, blocking_io: &BlockingIo) -> sys::Result<SizeType> {
        const CHUNK_SIZE: SizeType = 256 * 1024;
        const MAX_SECTOR_SIZE: SizeType = 4096;
        let limit = match self.source_size {
            0 if self.is_same_file => 0,
            0 => self.max_length,
            size => size.saturating_sub(self.offset).min(self.max_length),
        };
        // Only a move towards the end of the file overwrites parts that have not been read. The caller's file may be at any position,
        // and reading moves it if it's both the source and the destination.
        let overwrites_source = || {
            let target = sys::lseek(self.destination.fd(), 0, libc::SEEK_CUR);
            self.source.is_borrowed()
                || target.map_or(true, |target| {
                    let target = target as u64;
                    self.offset < target && target < self.offset + limit
                })
        };
        let reads_all_first =
            self.is_same_file && self.destination.is_borrowed() && overwrites_source();
        let chunk_size = match reads_all_first {
            true => limit,
            false => limit.min(CHUNK_SIZE),
        };
        let mut buf = Vec::new();
        if buf.try_reserve_exact(chunk_size as usize).is_err() {
            return Err(sys::Error::oom());
        }
        let mut source = ReopenableFile::new(&self.source, O::RDONLY);
        let mut destination = ReopenableFile::new(&self.destination, O::WRONLY);
        let source_io = self.source_can_block.then_some(blocking_io);
        let destination_io = self.destination_can_block.then_some(blocking_io);
        let max_read_len = source_io.map_or(usize::MAX, |_| {
            named_pipe::max_transfer_len(self.source.fd().native())
        });
        let mut copied = 0;
        while copied < limit {
            buf.clear();
            let read_len = max_read_len.min((limit - copied) as usize);
            let bytes_read = source.run(|source| {
                let fd = source.fd();
                append_with(&mut buf, read_len, |spare| match source_io {
                    Some(io) => io.read(fd, spare, None),
                    None if self.should_read_at_offset => {
                        sys::pread_buf(fd, spare, (self.offset + copied) as i64)
                    }
                    None => sys::read_buf(fd, spare),
                })
            })?;
            if bytes_read == 0 {
                break;
            }
            destination.run(|destination| destination.write_all(&buf, destination_io))?;
            copied += bytes_read as u64;
        }
        source.update_position(|end| end.next_multiple_of(MAX_SECTOR_SIZE));
        // Another process may have moved the position back.
        destination.update_position(|end| end.saturating_sub(copied));
        Ok(copied)
    }
}

/// Continues on a handle of its own once the caller's file refuses a transfer because of how it was opened.
struct ReopenableFile<'a> {
    file: &'a JobFile,
    flags: i32,
    reopened: Option<JobFile>,
}

impl<'a> ReopenableFile<'a> {
    fn new(file: &'a JobFile, flags: i32) -> Self {
        Self {
            file,
            flags,
            reopened: None,
        }
    }

    fn run<T>(&mut self, mut transfer: impl FnMut(&JobFile) -> sys::Result<T>) -> sys::Result<T> {
        if let Some(reopened) = &self.reopened {
            return transfer(reopened);
        }
        match transfer(self.file) {
            Err(err)
                if err.get_errno() == E::EINVAL
                    && sys::windows::is_disk_file(self.file.fd())
                    && let Some(fd) =
                        sys::windows::reopen_buffered(self.file.fd(), self.flags)? =>
            {
                transfer(
                    self.reopened
                        .insert(JobFile::Opened(sys::File::from_fd(fd))),
                )
            }
            result => result,
        }
    }

    /// An unbuffered file accepts only a multiple of the sector size, which `align` returns.
    fn update_position(self, align: impl FnOnce(u64) -> u64) {
        if let Some(reopened) = self.reopened
            && let Ok(position) = sys::lseek(reopened.fd(), 0, libc::SEEK_CUR)
            && sys::set_file_offset(self.file.fd(), position as u64).is_err()
        {
            let _ = sys::set_file_offset(self.file.fd(), align(position as u64));
        }
    }
}
