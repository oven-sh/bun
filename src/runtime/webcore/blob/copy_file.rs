//! blocking, but off the main thread

use crate::node::fs as node_fs;
use crate::webcore::blob::MAX_SIZE;
use crate::webcore::blob::creating_parents;
use crate::webcore::blob::write_file::{note_written, settle};
use crate::webcore::blob::{SizeType, Store};
use crate::webcore::node_types::PathOrFileDescriptor;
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
    /// Where the copy starts in the source.
    offset: SizeType,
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

    /// Whether a `slice()` bounds the copy.
    fn has_window(&self) -> bool {
        self.offset > 0 || self.max_length != MAX_SIZE
    }

    fn opens_destination(&self) -> bool {
        !self.destination.data.as_file().pathlike.is_fd()
    }

    fn copy(&mut self) -> Result<SizeType, Box<SystemError>> {
        let source_file = &self.source.data.as_file().pathlike;
        let destination_file = &self.destination.data.as_file().pathlike;

        // clonefile() is the fastest way to copy a file, so it goes first.
        #[cfg(target_os = "macos")]
        if let (PathOrFileDescriptor::Path(from), PathOrFileDescriptor::Path(to)) =
            (source_file, destination_file)
            && !self.has_window()
        {
            let from = &Path::from(from.slice());
            let stat = bun_sys::stat(from)?;
            if bun_sys::S::ISREG(stat.st_mode as u32) {
                let to = &Path::from(to.slice());
                // The destination may exist or be on a network volume: then go on to fcopyfile.
                let clone = || bun_sys::clonefile(from, to);
                if creating_parents(&mut self.mkdirp, to.as_bytes(), clone).is_ok() {
                    // clonefile() copies the permissions of the source.
                    if let Some(mode) = self.new_mode {
                        bun_sys::chmod(to, mode)?;
                    }
                    return Ok(size_of_file(&stat));
                }
            }
        }

        // Source first: if it fails, the destination is left as it is.
        let source = match source_file {
            PathOrFileDescriptor::Fd(fd) => MaybeOwnedFile::Borrowed(*fd),
            PathOrFileDescriptor::Path(path) => {
                File::open(&Path::from(path.slice()), OPEN_SOURCE_FLAGS, 0)?.into()
            }
        };
        let stat = bun_sys::fstat(source.fd())?;
        if bun_sys::S::ISDIR(stat.st_mode as Mode) {
            return Err(unsupported_directory_error());
        }
        #[cfg(any(target_os = "linux", target_os = "android"))]
        let syscall = self.kernel_copy(stat.st_mode as Mode)?;

        let destination = match destination_file {
            PathOrFileDescriptor::Fd(fd) => MaybeOwnedFile::Borrowed(*fd),
            PathOrFileDescriptor::Path(path) => {
                let path = &Path::from(path.slice());
                let mode = self.new_mode.unwrap_or(node_fs::DEFAULT_PERMISSION);
                let open = || File::open(path, OPEN_DESTINATION_FLAGS, mode);
                creating_parents(&mut self.mkdirp, path.as_bytes(), open)?.into()
            }
        };

        let mut is_source_file = false;
        if self.opens_destination() {
            let existing = bun_sys::fstat(destination.fd())?;
            if bun_sys::S::ISREG(existing.st_mode as Mode) {
                is_source_file = (existing.st_dev, existing.st_ino) == (stat.st_dev, stat.st_ino);
                // Not O_TRUNC, which would empty the source too if it is this file.
                if !is_source_file && existing.st_size > 0 {
                    bun_sys::ftruncate(destination.fd(), 0)?;
                }
            }
        }

        let copied = if is_source_file {
            self.copy_within(source.fd(), destination.fd(), &stat)?
        } else {
            self.copy_opened(
                source.fd(),
                destination.fd(),
                &stat,
                #[cfg(any(target_os = "linux", target_os = "android"))]
                syscall,
            )?
        };
        // open() sets the mode of a new file only.
        if let Some(mode) = self.new_mode {
            bun_sys::fchmod(destination.fd(), mode)?;
        }
        Ok(copied)
    }

    /// Both descriptors are of one file, which is cut down to the copied part.
    fn copy_within(&self, src: Fd, dest: Fd, stat: &Stat) -> bun_sys::Result<SizeType> {
        let size = size_of_file(stat);
        let mut copied = size.min(self.max_length);
        if self.offset > 0 {
            copied = 0;
            bun_sys::set_file_offset(src, self.offset)?;
            // The writes stay behind the reads.
            read_write_loop_capped(src, dest, self.max_length, &mut copied)?;
        }
        if copied < size {
            bun_sys::ftruncate(dest, copied as i64)?;
        }
        Ok(copied)
    }

    #[cfg(any(target_os = "linux", target_os = "android"))]
    fn kernel_copy(&self, mode: Mode) -> Result<TryWith, Box<SystemError>> {
        use bun_sys::S::{ISCHR, ISFIFO, ISREG, ISSOCK};
        let dest_mode = self.destination_cached_mode;
        if ISREG(mode) && (ISREG(dest_mode) || dest_mode == 0) {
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

    fn copy_opened(
        &self,
        src: Fd,
        dest: Fd,
        stat: &Stat,
        #[cfg(any(target_os = "linux", target_os = "android"))] syscall: TryWith,
    ) -> Result<SizeType, Box<SystemError>> {
        let mode = stat.st_mode as Mode;
        let mut max_length = self.max_length;
        if max_length == 0 {
            return Ok(0);
        }
        if self.offset > 0 {
            match bun_sys::set_file_offset(src, self.offset) {
                Err(err) if bun_sys::S::ISREG(mode) => return Err(err.into()),
                // A pipe cannot seek, and is read anyway.
                _ => {}
            }
        }
        // BSD fstat on a pipe reports bytes currently buffered in st_size;
        // only a regular-file st_size is a length.
        if stat.st_size > 0 && bun_sys::S::ISREG(mode) {
            max_length = (size_of_file(stat).saturating_sub(self.offset)).min(max_length);
            if max_length == 0 {
                return Ok(0);
            }

            #[cfg(any(target_os = "linux", target_os = "android"))]
            if self.opens_destination() && max_length > PREALLOCATE_LENGTH && max_length != MAX_SIZE
            {
                let _ = bun_sys::preallocate_file(dest.native(), 0, max_length as i64);
            }
        }

        #[cfg(any(target_os = "linux", target_os = "android"))]
        {
            let copied = self.copy_in_kernel(syscall, src, dest, max_length)?;
            // A descriptor may be past its start, and the destination is preallocated.
            if self.opens_destination() && copied < max_length {
                let _ = bun_sys::ftruncate(dest, copied as i64);
            }
            Ok(copied)
        }

        #[cfg(any(target_os = "macos", target_os = "freebsd"))]
        {
            let mut copied = 0;
            // The other ways copy the whole file.
            if !self.opens_destination() || self.has_window() {
                read_write_loop_capped(src, dest, max_length, &mut copied)?;
                return Ok(copied);
            }

            #[cfg(target_os = "macos")]
            {
                let size = size_of_file(stat);
                let data = bun_sys::darwin::COPYFILE {
                    data: true,
                    ..Default::default()
                };
                match bun_sys::fcopyfile(src, dest, data.bits()) {
                    // A descriptor may be past its start.
                    Ok(()) => {
                        copied = match bun_sys::fstat(dest) {
                            Ok(stat) if bun_sys::S::ISREG(stat.st_mode as Mode) => {
                                size_of_file(&stat)
                            }
                            _ => size,
                        }
                    }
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

    // TODO: this should use non-blocking I/O.
    #[cfg(any(target_os = "linux", target_os = "android"))]
    fn copy_in_kernel(
        &self,
        syscall: TryWith,
        src: Fd,
        dest: Fd,
        max_length: SizeType,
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
        let mut may_clear_append = self.destination_is_atty;

        // Without copy_file_range(), sendfile() and splice() are probably missing too.
        let mut supported = bun_sys::copy_file::can_use_copy_file_range_syscall();
        while supported {
            let (from, to) = (src.native(), dest.native());
            let written: isize = match syscall {
                TryWith::CopyFileRange => linux::copy_file_range(from, to, None, remain, 0),
                TryWith::Sendfile => linux::sendfile(to, from, None, remain),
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
                // eCryptfs, for one, or a descriptor that the syscall does not work with.
                E::EINVAL if copied == 0 => supported = false,
                errno => return Err(bun_sys::Error::from_code(errno, syscall.tag())),
            }
        }

        if self.opens_destination() && !self.has_window() {
            let size = if unknown_size { 0 } else { remain };
            read_write_loop(src, dest, size, &mut copied)?;
        } else {
            let cap = if unknown_size {
                MAX_SIZE
            } else {
                remain as SizeType
            };
            read_write_loop_capped(src, dest, cap, &mut copied)?;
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

#[inline(never)] // 64 KB stack buffer
fn read_write_loop_capped(
    src_fd: Fd,
    dest_fd: Fd,
    cap: SizeType,
    total: &mut u64,
) -> bun_sys::Result<()> {
    let mut stack_buf = [const { core::mem::MaybeUninit::uninit() }; 64 * 1024];
    let mut remaining = cap;
    while remaining > 0 {
        let want = (stack_buf.len() as SizeType).min(remaining) as usize;
        let mut buf = bun_core::vec::BorrowedBuf::from(&mut stack_buf[..want]);
        let amt = bun_sys::read_buf(src_fd, buf.unfilled())?;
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

const OPEN_DESTINATION_FLAGS: i32 = bun_sys::O::CLOEXEC | bun_sys::O::CREAT | bun_sys::O::WRONLY;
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
