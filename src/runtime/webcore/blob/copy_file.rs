//! blocking, but off the main thread

use crate::node::fs as node_fs;
use crate::webcore::blob::creating_parents;
use crate::webcore::blob::write_file::{note_written, settle};
use crate::webcore::blob::{MAX_SIZE, SizeType, Store};
use crate::webcore::node_types::PathOrFileDescriptor;
use bun_core::vec::{BorrowedCursor, append_with};
use bun_jsc::SystemError;
use bun_jsc::{self as jsc, JSValue};
use bun_paths::Path;
use bun_ptr::RefPtr;
use bun_sys::{self, Fd, Mode};
use bun_sys::{File, MaybeOwnedFile, Stat};

// ───────────────────────────────────────────────────────────────────────────
// CopyFile (POSIX, blocking off-thread)
// ───────────────────────────────────────────────────────────────────────────

pub(crate) struct CopyFile {
    destination: RefPtr<Store>,
    source: RefPtr<Store>,
    /// What the store knew when the copy was asked for.
    #[cfg(any(target_os = "linux", target_os = "android"))]
    destination_cached_mode: Mode,
    #[cfg(any(target_os = "linux", target_os = "android"))]
    destination_is_atty: bool,
    /// In the source.
    offset: SizeType,
    /// `MAX_SIZE` for a whole file.
    max_length: SizeType,
    mkdirp: bool,
    new_mode: Option<Mode>,
    copied: Result<SizeType, Box<SystemError>>,
}

impl jsc::JobContext for CopyFile {
    type OffThread = Self;
    type Js = jsc::JSPromiseStrong;

    fn run(this: &mut Self, done: bun_jsc::Completion<Self>) -> Option<bun_jsc::Completion<Self>> {
        this.copied = this.copy();
        Some(done)
    }

    fn then(
        this: Self,
        mut promise: jsc::JSPromiseStrong,
        cx: &jsc::JsThread<'_>,
    ) -> jsc::JsResult<()> {
        let copied = this.copied.map_err(|mut err| {
            if let PathOrFileDescriptor::Path(path) = &this.source.data.as_file().pathlike
                && err.path.is_empty()
            {
                err.path = bun_core::String::clone_utf8(path.slice());
            }
            err
        });
        if copied.is_ok() {
            note_written(&this.destination);
        }
        settle(promise.swap(), cx.global(), copied)
    }
}

impl CopyFile {
    /// Schedule the copy on the work pool; returns its promise.
    pub(crate) fn create(
        destination: RefPtr<Store>,
        source: RefPtr<Store>,
        offset: SizeType,
        max_length: SizeType,
        cx: &bun_jsc::JsThread<'_>,
        mkdirp: bool,
        new_mode: Option<Mode>,
    ) -> JSValue {
        let copy = CopyFile {
            #[cfg(any(target_os = "linux", target_os = "android"))]
            destination_cached_mode: destination.data.as_file().mode(),
            #[cfg(any(target_os = "linux", target_os = "android"))]
            destination_is_atty: destination.data.as_file().is_atty(),
            destination,
            source,
            offset,
            max_length,
            mkdirp,
            new_mode,
            copied: Ok(0),
        };
        let promise = jsc::JSPromiseStrong::init(cx.global());
        let value = promise.value();
        jsc::Job::<CopyFile>::schedule(cx, copy, promise);
        value
    }

    /// On this thread, for the static tier.
    #[cfg(all(target_os = "linux", target_env = "gnu"))]
    pub(crate) fn without_engine(
        files: [PathOrFileDescriptor<'static>; 2],
        [offset, max_length]: [SizeType; 2],
        mkdirp: bool,
        new_mode: Option<Mode>,
        cached_mode: Mode,
    ) -> Result<SizeType, Box<SystemError>> {
        use crate::webcore::blob::store::StoreExt as _;
        // `Bun.stdout` and `Bun.stderr` know what they are.
        let output = match files[0] {
            PathOrFileDescriptor::Fd(fd) if matches!(fd.native(), 1 | 2) => Some(fd),
            _ => None,
        };
        let status = output.and_then(|fd| bun_sys::fstat(fd).ok());
        let [destination, source] =
            files.map(|it| bun_core::handle_oom(Store::init_file(it, None)));
        CopyFile {
            destination_cached_mode: status.map_or(cached_mode, |it| it.st_mode as Mode),
            destination_is_atty: output.is_some_and(bun_sys::isatty),
            destination,
            source,
            offset,
            max_length: max_length.min(MAX_SIZE),
            mkdirp,
            new_mode,
            copied: Ok(0),
        }
        .copy()
    }

    fn opens_destination(&self) -> bool {
        !self.destination.data.as_file().pathlike.is_fd()
    }

    fn copy(&mut self) -> Result<SizeType, Box<SystemError>> {
        let source_file = &self.source.data.as_file().pathlike;
        let destination_file = &self.destination.data.as_file().pathlike;

        #[cfg(not(target_os = "macos"))]
        let known_stat: Option<Stat> = None;
        // clonefile() is the fastest way to copy a file, so it goes first.
        #[cfg(target_os = "macos")]
        let known_stat = match (source_file, destination_file) {
            (PathOrFileDescriptor::Path(from), PathOrFileDescriptor::Path(to))
                if self.offset == 0 =>
            {
                let from = &Path::from(from.slice());
                let stat = bun_sys::stat(from)?;
                if bun_sys::S::ISDIR(stat.st_mode as u32) {
                    return Err(unsupported_directory_error());
                }
                if bun_sys::S::ISREG(stat.st_mode as u32) {
                    let to = &Path::from(to.slice());
                    // The destination may exist or be on a network volume: then go on to fcopyfile.
                    let clone = || bun_sys::clonefile(from, to);
                    if creating_parents(&mut self.mkdirp, to.as_bytes(), clone).is_ok() {
                        return Ok(self.finish_clone(to, &stat)?);
                    }
                }
                Some(stat)
            }
            _ => None,
        };

        // Source first: if it fails, no destination file is left behind.
        let source = match source_file {
            PathOrFileDescriptor::Fd(fd) => MaybeOwnedFile::Borrowed(*fd),
            PathOrFileDescriptor::Path(path) => {
                File::open(&Path::from(path.slice()), OPEN_SOURCE_FLAGS, 0)?.into()
            }
        };
        let stat = known_stat.map_or_else(|| bun_sys::fstat(source.fd()), Ok)?;
        if bun_sys::S::ISDIR(stat.st_mode as u32) {
            return Err(unsupported_directory_error());
        }
        // Before the destination is truncated.
        #[cfg(any(target_os = "linux", target_os = "android"))]
        if self.max_length > 0 {
            self.syscall_for(&stat)?;
        }
        let is_source = |other: Stat| {
            bun_sys::S::ISREG(stat.st_mode as u32)
                && (other.st_dev, other.st_ino) == (stat.st_dev, stat.st_ino)
        };
        let is_same_file;
        let destination = match destination_file {
            PathOrFileDescriptor::Fd(fd) => {
                is_same_file = bun_sys::fstat(*fd).is_ok_and(is_source);
                MaybeOwnedFile::Borrowed(*fd)
            }
            PathOrFileDescriptor::Path(path) => {
                let path = &Path::from(path.slice());
                let mode = self.new_mode.unwrap_or(node_fs::DEFAULT_PERMISSION);
                // `new/../source` leads to the source once `new` has been made, so each attempt looks again.
                let open = || {
                    // The source is not to be truncated before it is read.
                    if bun_sys::stat(path).is_ok_and(is_source) {
                        let file = File::open(path, bun_sys::O::CLOEXEC | bun_sys::O::WRONLY, 0)?;
                        // The path may lead to another file by now.
                        if bun_sys::fstat(file.fd()).is_ok_and(is_source) {
                            return Ok((file, true));
                        }
                    }
                    Ok((File::open(path, OPEN_DESTINATION_FLAGS, mode)?, false))
                };
                let (file, is_source_file) =
                    creating_parents(&mut self.mkdirp, path.as_bytes(), open)?;
                // Opening /dev/stdout gives the descriptor of the program, and stat() of that path has another st_dev.
                #[cfg(any(target_os = "macos", target_os = "freebsd"))]
                let is_source_file =
                    is_source_file || bun_sys::fstat(file.fd()).is_ok_and(is_source);
                is_same_file = is_source_file;
                file.into()
            }
        };

        let (from, to) = (source.fd(), destination.fd());
        let copied = match is_same_file {
            true => self.copy_onto_itself(from, to, &stat)?,
            false => self.copy_opened(from, to, &stat)?,
        };
        // open() sets the mode of a new file only.
        if let Some(mode) = self.new_mode {
            bun_sys::fchmod(to, mode)?;
        }
        Ok(copied)
    }

    /// `src` and `dest` are one regular file.
    fn copy_onto_itself(&self, src: Fd, dest: Fd, stat: &Stat) -> bun_sys::Result<SizeType> {
        const CHUNK_SIZE: SizeType = 256 * 1024;
        let size = size_of_file(stat);
        let start = match self.offset {
            0 if self.source.data.as_file().pathlike.is_fd() => {
                bun_sys::lseek(src, 0, libc::SEEK_CUR)? as SizeType
            }
            offset => offset,
        };
        let length = self.max_length.min(size.saturating_sub(start));
        let target = match bun_sys::get_fcntl_flags(dest)? as i32 & bun_sys::O::APPEND {
            0 => bun_sys::lseek(dest, 0, libc::SEEK_CUR)? as SizeType,
            _ => size,
        };
        // Opening /dev/stdout gives the descriptor of the program on some systems, which may be at any position.
        let replaces_file = self.opens_destination() && target == 0;
        if replaces_file && start == 0 {
            if length < size {
                bun_sys::ftruncate(dest, length as i64)?;
            }
            return Ok(length);
        }

        // Only a move towards the end of the file overwrites parts that have not been read.
        let chunk_size = match start < target && target < start + length {
            true => length,
            false => CHUNK_SIZE.min(length),
        };
        let mut chunk = Vec::new();
        if chunk.try_reserve_exact(chunk_size as usize).is_err() {
            return Err(bun_sys::Error::oom());
        }
        let mut copied = 0;
        while copied < length {
            chunk.clear();
            let wanted = chunk_size.min(length - copied);
            while (chunk.len() as SizeType) < wanted {
                let max = wanted as usize - chunk.len();
                let position = (start + copied) as i64 + chunk.len() as i64;
                let read = |spare: BorrowedCursor<'_, u8>| bun_sys::pread_buf(src, spare, position);
                if append_with(&mut chunk, max, read)? == 0 {
                    break;
                }
            }
            if chunk.is_empty() {
                break;
            }
            File::borrow(&dest).write_all(&chunk)?;
            copied += chunk.len() as SizeType;
        }
        if replaces_file {
            bun_sys::ftruncate(dest, copied as i64)?;
        }
        Ok(copied)
    }

    #[cfg(target_os = "macos")]
    fn finish_clone(&self, to: &bun_core::ZStr, stat: &Stat) -> bun_sys::Result<SizeType> {
        let size = size_of_file(stat);
        let copied = if self.max_length != MAX_SIZE && self.max_length < size {
            let _ = bun_sys::truncate(to, self.max_length as i64);
            self.max_length
        } else {
            size
        };
        // clonefile() copies the permissions of the source.
        if let Some(mode) = self.new_mode {
            bun_sys::chmod(to, mode)?;
        }
        Ok(copied)
    }

    fn copy_opened(&self, src: Fd, dest: Fd, stat: &Stat) -> Result<SizeType, Box<SystemError>> {
        let mode = stat.st_mode as Mode;
        let mut max_length = self.max_length;
        if max_length == 0 {
            return Ok(0);
        }
        #[cfg(any(target_os = "linux", target_os = "android"))]
        let mut is_preallocated = false;
        // BSD fstat on a pipe reports bytes currently buffered in st_size;
        // only a regular-file st_size is a length.
        if stat.st_size > 0 && bun_sys::S::ISREG(mode) {
            max_length = max_length.min(size_of_file(stat).saturating_sub(self.offset));
            if max_length == 0 {
                return Ok(0);
            }

            #[cfg(any(target_os = "linux", target_os = "android"))]
            if self.opens_destination() && max_length > PREALLOCATE_LENGTH && max_length != MAX_SIZE
            {
                let _ = bun_sys::preallocate_file(dest.native(), 0, max_length as i64);
                is_preallocated = true;
            }
        }
        #[cfg(any(target_os = "linux", target_os = "android"))]
        {
            let syscall = self.syscall_for(stat)?;
            let start = self.start_of_slice(src, stat)?;
            let copied = self.copy_in_kernel(syscall, src, dest, max_length, start)?;
            // A descriptor that is not at its start, or a file that shrinks, has less.
            if is_preallocated && copied < max_length {
                // Fails for a pipe or a device, where nothing was allocated.
                let _ = bun_sys::ftruncate(dest, copied as i64);
            }
            self.leave_behind_slice(src, start, copied);
            Ok(copied)
        }

        #[cfg(any(target_os = "macos", target_os = "freebsd"))]
        {
            let start = self.start_of_slice(src, stat)?;
            let mut copied = 0;
            // The other ways read the source from its start to its end, and fcopyfile() cuts the destination to the size of the
            // source. /dev/stdout keeps what it holds when it is opened.
            let is_empty = || bun_sys::fstat(dest).is_ok_and(|stat| stat.st_size == 0);
            if !self.opens_destination()
                || self.offset > 0
                || self.max_length != MAX_SIZE
                || !is_empty()
            {
                read_write_loop_capped(src, dest, max_length, start, &mut copied)?;
                self.leave_behind_slice(src, start, copied);
                return Ok(copied);
            }

            #[cfg(target_os = "macos")]
            {
                // It copies from where the source stands. A path has just been opened.
                let start = match self.source.data.as_file().pathlike.is_fd() {
                    true => bun_sys::lseek(src, 0, libc::SEEK_CUR).unwrap_or(0) as SizeType,
                    false => 0,
                };
                let size = size_of_file(stat).saturating_sub(start);
                let data = bun_sys::darwin::COPYFILE {
                    data: true,
                    ..Default::default()
                };
                match bun_sys::fcopyfile(src, dest, data.bits()) {
                    Ok(()) => copied = size,
                    // The file cannot seek: `bun test bun-write.test | xargs echo`
                    Err(err) if err.get_errno() == bun_sys::E::EBADF => {
                        read_write_loop(src, dest, 0, &mut copied)?
                    }
                    Err(err) => return Err(err.into()),
                }
            }
            #[cfg(target_os = "freebsd")]
            read_write_loop(src, dest, 0, &mut copied)?;
            Ok(copied)
        }
    }

    /// Where a slice of a regular file begins, for reads that don't use the position of the descriptor: other slices of it may be read at
    /// the same time. `None` if `src` is read from its position, which is set then.
    fn start_of_slice(&self, src: Fd, stat: &Stat) -> bun_sys::Result<Option<i64>> {
        if self.offset > 0 && bun_sys::S::ISREG(stat.st_mode as Mode) {
            return Ok(Some(self.offset as i64));
        }
        seek_or_skip(src, self.offset)?;
        Ok(None)
    }

    /// Sets the descriptor of the program to where read() would have left it.
    fn leave_behind_slice(&self, src: Fd, start: Option<i64>, copied: SizeType) {
        if start.is_some() && self.source.data.as_file().pathlike.is_fd() {
            let _ = bun_sys::set_file_offset(src, self.offset + copied);
        }
    }

    /// Fails if a source with this mode can't be copied.
    #[cfg(any(target_os = "linux", target_os = "android"))]
    fn syscall_for(&self, stat: &Stat) -> Result<TryWith, Box<SystemError>> {
        use bun_sys::S::{ISCHR, ISFIFO, ISREG, ISSOCK};
        let mode = stat.st_mode as Mode;
        // Some kernels copy nothing of a file in /proc, whose size is always 0.
        let has_size = self.offset == 0 || stat.st_size > 0;
        let dest_mode = self.destination_cached_mode;
        if ISREG(mode) && (ISREG(dest_mode) || dest_mode == 0) && has_size {
            // Bun.write(Bun.file("a"), Bun.file("b"))
            Ok(TryWith::CopyFileRange)
        } else if ISFIFO(mode) && ISFIFO(dest_mode) {
            // $ bun run foo.js | bun run bar.js
            Ok(TryWith::Splice)
        } else if ISREG(mode) || ISCHR(mode) || ISSOCK(mode) {
            Ok(TryWith::Sendfile)
        } else {
            Err(unsupported_non_regular_file_error())
        }
    }

    // TODO: this should use non-blocking I/O.
    #[cfg(any(target_os = "linux", target_os = "android"))]
    fn copy_in_kernel(
        &self,
        syscall: TryWith,
        src: Fd,
        dest: Fd,
        max_length: SizeType,
        start: Option<i64>,
    ) -> bun_sys::Result<SizeType> {
        use bun_sys::{E, linux};

        // fstat() on a FIFO, a character device or a socket reports 0: copy chunks until EOF.
        let unknown_size = max_length == MAX_SIZE || max_length == 0;
        let mut remain = if unknown_size {
            64 * 1024
        } else {
            max_length as usize
        };
        let mut copied: SizeType = 0;
        let mut position = start;
        let mut may_clear_append = self.destination_is_atty;

        // Without copy_file_range(), sendfile() and splice() are probably missing too.
        let mut supported = bun_sys::copy_file::can_use_copy_file_range_syscall();
        while supported {
            let (from, to) = (src.native(), dest.native());
            let written: isize = match syscall {
                TryWith::CopyFileRange => match position.as_mut() {
                    Some(position) => linux::copy_file_range_from(from, position, to, remain),
                    None => linux::copy_file_range(from, to, None, remain, 0),
                },
                TryWith::Sendfile => linux::sendfile(to, from, position.as_mut(), remain),
                TryWith::Splice => linux::splice(from, to, remain),
            };

            match bun_sys::get_errno(written) {
                E::SUCCESS => {
                    copied += written as SizeType;
                    if !unknown_size {
                        remain = remain.saturating_sub(written as usize);
                    }
                    if written == 0 || remain == 0 {
                        return Ok(copied);
                    }
                }
                E::ENOSYS | E::EXDEV | E::ENOTSUP => supported = false,
                // make sets O_APPEND on stdout, which sendfile() refuses: https://kylelaker.com/2018/08/31/stdout-oappend.html
                E::EINVAL if core::mem::take(&mut may_clear_append) && clear_append(dest) => {}
                // eCryptfs, for one, or a descriptor that the syscall does not work with: copy_file_range() refuses O_APPEND.
                // EOVERFLOW: a slice begins behind the largest file that the file system can have. A read gets nothing there.
                E::EINVAL | E::EBADF | E::EOVERFLOW if copied == 0 => supported = false,
                errno => return Err(bun_sys::Error::from_code(errno, syscall.tag())),
            }
        }

        if self.opens_destination() && self.max_length == MAX_SIZE && start.is_none() {
            let size = if unknown_size { 0 } else { remain };
            read_write_loop(src, dest, size, &mut copied)?;
        } else {
            let cap = if unknown_size {
                MAX_SIZE
            } else {
                remain as SizeType
            };
            let position = start.map(|start| start + copied as i64);
            read_write_loop_capped(src, dest, cap, position, &mut copied)?;
        }
        if self.opens_destination() {
            let _ = bun_sys::ftruncate(dest, copied as i64);
        }
        Ok(copied)
    }
}

fn size_of_file(stat: &Stat) -> SizeType {
    stat.st_size.max(0) as SizeType
}

/// Whether it was set.
#[cfg(any(target_os = "linux", target_os = "android"))]
fn clear_append(fd: Fd) -> bool {
    let flags = bun_sys::get_fcntl_flags(fd).unwrap_or(0) as i32;
    if flags & bun_sys::O::APPEND == 0 {
        return false;
    }
    // SAFETY: F_SETFL takes an integer.
    unsafe { libc::fcntl(fd.native(), libc::F_SETFL, flags ^ bun_sys::O::APPEND) };
    true
}

fn read_write_loop(src: Fd, dest: Fd, size: usize, total: &mut u64) -> bun_sys::Result<()> {
    let no_path = bun_core::ZStr::EMPTY;
    node_fs::NodeFS::copy_file_using_read_write_loop(no_path, no_path, src, dest, size, total)
}

/// A pipe cannot seek: the bytes in front of `offset` are read and dropped.
fn seek_or_skip(src: Fd, offset: SizeType) -> bun_sys::Result<()> {
    if offset > 0 && bun_sys::set_file_offset(src, offset).is_err() {
        return skip_bytes(src, offset);
    }
    Ok(())
}

#[inline(never)] // 64 KB stack buffer
fn skip_bytes(src: Fd, count: SizeType) -> bun_sys::Result<()> {
    let mut stack_buf = [const { core::mem::MaybeUninit::uninit() }; 64 * 1024];
    let mut remaining = count;
    while remaining > 0 {
        let want = (stack_buf.len() as SizeType).min(remaining) as usize;
        let mut buf = bun_core::vec::BorrowedBuf::from(&mut stack_buf[..want]);
        match bun_sys::read_buf(src, buf.unfilled())? {
            0 => break,
            amt => remaining -= amt as SizeType,
        }
    }
    Ok(())
}

#[inline(never)] // 64 KB stack buffer
fn read_write_loop_capped(
    src_fd: Fd,
    dest_fd: Fd,
    cap: SizeType,
    mut position: Option<i64>,
    total: &mut u64,
) -> bun_sys::Result<()> {
    let mut stack_buf = [const { core::mem::MaybeUninit::uninit() }; 64 * 1024];
    let mut remaining = cap;
    while remaining > 0 {
        let want = (stack_buf.len() as SizeType).min(remaining) as usize;
        let mut buf = bun_core::vec::BorrowedBuf::from(&mut stack_buf[..want]);
        let amt = match &mut position {
            Some(position) => {
                let amt = bun_sys::pread_buf(src_fd, buf.unfilled(), *position)?;
                *position += amt as i64;
                amt
            }
            None => bun_sys::read_buf(src_fd, buf.unfilled())?,
        };
        if amt == 0 {
            break;
        }
        remaining -= amt as SizeType;
        let mut slice = buf.filled();
        while !slice.is_empty() {
            match bun_sys::write(dest_fd, slice)? {
                0 => return Ok(()),
                n => {
                    *total += n as u64;
                    slice = &slice[n..];
                }
            }
        }
    }
    Ok(())
}

#[cfg(any(target_os = "linux", target_os = "android"))]
const PREALLOCATE_LENGTH: SizeType = 2048 * 1024;

const OPEN_DESTINATION_FLAGS: i32 =
    bun_sys::O::CLOEXEC | bun_sys::O::CREAT | bun_sys::O::WRONLY | bun_sys::O::TRUNC;
const OPEN_SOURCE_FLAGS: i32 = bun_sys::O::CLOEXEC | bun_sys::O::RDONLY;

#[derive(Clone, Copy)]
#[cfg(any(target_os = "linux", target_os = "android"))]
enum TryWith {
    Sendfile,
    CopyFileRange,
    Splice,
}

#[cfg(any(target_os = "linux", target_os = "android"))]
impl TryWith {
    const fn tag(self) -> bun_sys::Tag {
        match self {
            TryWith::Sendfile => bun_sys::Tag::sendfile,
            TryWith::CopyFileRange => bun_sys::Tag::copy_file_range,
            TryWith::Splice => bun_sys::Tag::splice,
        }
    }
}

// ───────────────────────────────────────────────────────────────────────────
// Module-level constants
// ───────────────────────────────────────────────────────────────────────────

fn unsupported_directory_error() -> Box<SystemError> {
    Box::new(SystemError {
        errno: bun_sys::SystemErrno::EISDIR as i32,
        message: bun_core::String::static_("That doesn't work on folders"),
        syscall: bun_core::String::static_("fstat"),
        ..SystemError::default()
    })
}

#[cfg(any(target_os = "linux", target_os = "android"))]
fn unsupported_non_regular_file_error() -> Box<SystemError> {
    Box::new(SystemError {
        errno: bun_sys::SystemErrno::ENOTSUP as i32,
        message: bun_core::String::static_("Non-regular files aren't supported yet"),
        syscall: bun_core::String::static_("fstat"),
        ..SystemError::default()
    })
}
