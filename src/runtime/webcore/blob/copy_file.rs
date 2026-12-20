//! Off the main thread. It blocks one of the pool for a disk and for a pipe that is blocking.

use crate::node::fs as node_fs;
use crate::webcore::blob::creating_parents;
use crate::webcore::blob::fd_job::{FdJob, FdOp, Step};
use crate::webcore::blob::write_file::{note_written, settle};
use crate::webcore::blob::{MAX_SIZE, SizeType, Store};
use crate::webcore::node_types::PathOrFileDescriptor;
use bun_core::vec::{BorrowedCursor, append_with};
use bun_io::fd_wait::{self, Interest, JobFd};
use bun_jsc::{self as jsc, JSGlobalObject, JSValue, SystemError};
use bun_paths::Path;
use bun_ptr::RefPtr;
use bun_sys::{self, Fd, Mode};
use bun_sys::{File, MaybeOwnedFile, Stat};

// ───────────────────────────────────────────────────────────────────────────
// CopyFile (POSIX)
// ───────────────────────────────────────────────────────────────────────────

pub(crate) struct CopyFile {
    destination: RefPtr<Store>,
    source: RefPtr<Store>,
    /// What the store knew when the copy was asked for.
    #[cfg(any(target_os = "linux", target_os = "android"))]
    destination_cached_mode: Mode,
    #[cfg(any(target_os = "linux", target_os = "android"))]
    destination_is_atty: bool,
    /// Chosen before the destination is truncated. `None` if nothing is to be copied.
    #[cfg(any(target_os = "linux", target_os = "android"))]
    syscall: Option<TryWith>,
    /// In the source.
    offset: SizeType,
    /// `MAX_SIZE` for a whole file.
    max_length: SizeType,
    mkdirp: bool,
    new_mode: Option<Mode>,
    /// Set if the copy has had to wait.
    transfer: Option<Box<Transfer>>,
    copied: SizeType,
}

impl FdOp for CopyFile {
    /// Each step names its own.
    const INTEREST: Interest = Interest::Writable;
    /// With the global that the promise was made in.
    type Js = (jsc::JSPromiseStrong, bun_ptr::BackRef<JSGlobalObject>);

    fn open(&mut self) -> Result<(JobFd, Step), Box<SystemError>> {
        let step = self.start()?;
        Ok((JobFd::Borrowed(Fd::INVALID), step))
    }

    fn step(&mut self, _: Fd, ready: bool) -> Result<Step, Box<SystemError>> {
        let Some(mut transfer) = self.transfer.take() else {
            return Ok(Step::Done);
        };
        let step = self.advance(&mut transfer, ready);
        // Its files stay open until `close`: the kernel may still have one of them from a wait.
        self.transfer = Some(transfer);
        step
    }

    /// Here and not on the JS thread: closing a file on a network drive can take long.
    fn close(&mut self) {
        self.transfer = None;
    }

    fn then(
        self,
        result: Result<(), Box<SystemError>>,
        (mut promise, global_this): Self::Js,
    ) -> jsc::JsResult<()> {
        let copied = match result {
            Ok(()) => {
                note_written(&self.destination);
                Ok(self.copied)
            }
            Err(mut err) => {
                if let PathOrFileDescriptor::Path(path) = &self.source.data.as_file().pathlike
                    && err.path.is_empty()
                {
                    err.path = bun_core::String::clone_utf8(path.slice());
                }
                Err(err)
            }
        };
        drop(self);
        settle(promise.swap(), &global_this, copied)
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
            #[cfg(any(target_os = "linux", target_os = "android"))]
            syscall: None,
            destination,
            source,
            offset,
            max_length,
            mkdirp,
            new_mode,
            transfer: None,
            copied: 0,
        };
        let promise = jsc::JSPromiseStrong::init(cx.global());
        let value = promise.value();
        FdJob::schedule(copy, (promise, bun_ptr::BackRef::new(cx.global())), cx);
        value
    }

    fn opens_destination(&self) -> bool {
        !self.destination.data.as_file().pathlike.is_fd()
    }

    /// Opens both files, and takes the first step.
    fn start(&mut self) -> Result<Step, Box<SystemError>> {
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
                        self.copied = self.finish_clone(to, &stat)?;
                        return Ok(Step::Done);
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
        #[cfg(any(target_os = "linux", target_os = "android"))]
        if self.max_length > 0 {
            self.syscall = Some(self.syscall_for(&stat)?);
        }
        // A slice as the destination gives the number of bytes.
        let length = self.max_length.min(size_of_file(&stat));
        #[cfg(any(target_os = "linux", target_os = "android"))]
        let is_cut_afterwards = self.is_cut_afterwards(&stat);
        #[cfg(not(any(target_os = "linux", target_os = "android")))]
        let is_cut_afterwards = false;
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
                    let replaced = bun_sys::stat(path).ok();
                    if replaced.is_some_and(is_source) {
                        let file = File::open(path, bun_sys::O::CLOEXEC | bun_sys::O::WRONLY, 0)?;
                        // The path may lead to another file by now.
                        if bun_sys::fstat(file.fd()).is_ok_and(is_source) {
                            return Ok((file, true));
                        }
                    }
                    // The end of a longer file would be left behind what is copied if the process dies.
                    let flags = match replaced {
                        Some(it) if is_cut_afterwards && size_of_file(&it) <= length => {
                            OPEN_DESTINATION_FLAGS & !bun_sys::O::TRUNC
                        }
                        _ => OPEN_DESTINATION_FLAGS,
                    };
                    Ok((File::open(path, flags, mode)?, false))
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

        if is_same_file {
            self.copied = self.copy_onto_itself(source.fd(), destination.fd(), &stat)?;
            self.set_new_mode(destination.fd())?;
            return Ok(Step::Done);
        }
        self.copy_opened(source, destination, &stat)
    }

    /// open() sets the mode of a new file only.
    fn set_new_mode(&self, destination: Fd) -> bun_sys::Result<()> {
        match self.new_mode {
            Some(mode) => bun_sys::fchmod(destination, mode),
            None => Ok(()),
        }
    }

    fn advance(&mut self, transfer: &mut Transfer, ready: bool) -> Result<Step, Box<SystemError>> {
        let step = transfer.step(ready);
        if !matches!(step, Ok(Step::Done) | Err(_)) {
            return Ok(step?);
        }
        transfer.cut_destination();
        step?;
        transfer.leave_behind_slice();
        self.copied = transfer.copied;
        self.set_new_mode(transfer.destination.fd())?;
        Ok(Step::Done)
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

    fn copy_opened(
        &mut self,
        source: MaybeOwnedFile,
        destination: MaybeOwnedFile,
        stat: &Stat,
    ) -> Result<Step, Box<SystemError>> {
        let (src, dest) = (source.fd(), destination.fd());
        let is_regular = bun_sys::S::ISREG(stat.st_mode as Mode);
        let mut max_length = self.max_length;
        // BSD fstat on a pipe reports bytes currently buffered in st_size;
        // only a regular-file st_size is a length.
        if stat.st_size > 0 && is_regular {
            max_length = max_length.min(size_of_file(stat).saturating_sub(self.offset));
        }
        if max_length == 0 {
            self.set_new_mode(dest)?;
            return Ok(Step::Done);
        }

        #[cfg(any(target_os = "linux", target_os = "android"))]
        let is_preallocated = {
            let is_large = is_regular && stat.st_size > 0 && max_length > PREALLOCATE_LENGTH;
            let preallocates = self.opens_destination() && is_large && max_length != MAX_SIZE;
            if preallocates {
                let _ = bun_sys::preallocate_file(dest.native(), 0, max_length as i64);
            }
            preallocates
        };

        #[cfg(target_os = "macos")]
        if !is_read_to_its_end(src, stat.st_mode as Mode) && self.copies_all_to_empty_path(dest) {
            // It copies from where the source stands. A path has just been opened.
            let start = match self.source.data.as_file().pathlike.is_fd() {
                true => bun_sys::lseek(src, 0, libc::SEEK_CUR).unwrap_or(0) as SizeType,
                false => 0,
            };
            let data = bun_sys::darwin::COPYFILE {
                data: true,
                ..Default::default()
            };
            match bun_sys::fcopyfile(src, dest, data.bits()) {
                Ok(()) => self.copied = size_of_file(stat).saturating_sub(start),
                // The file cannot seek: `bun test bun-write.test | xargs echo`
                Err(err) if err.get_errno() == bun_sys::E::EBADF => {
                    read_write_loop(src, dest, 0, &mut self.copied)?
                }
                // /dev/null. A device that has bytes, such as /dev/zero, may have no end.
                Err(err)
                    if err.get_errno() == bun_sys::E::ENOTSUP
                        && bun_sys::S::ISCHR(stat.st_mode as Mode)
                        && matches!(bun_sys::read(src, &mut [0]), Ok(0)) => {}
                Err(err) => return Err(err.into()),
            }
            self.set_new_mode(dest)?;
            return Ok(Step::Done);
        }
        #[cfg(target_os = "freebsd")]
        if !is_read_to_its_end(src, stat.st_mode as Mode) && self.copies_all_to_empty_path(dest) {
            read_write_loop(src, dest, 0, &mut self.copied)?;
            self.set_new_mode(dest)?;
            return Ok(Step::Done);
        }

        // Other slices of the file may be read at the same time, so a slice isn't read from the position of the descriptor.
        let position = (self.offset > 0 && is_regular).then_some(self.offset as i64);
        // A pipe cannot seek: the bytes in front of `offset` are read and dropped.
        let is_in_front = position.is_none()
            && self.offset > 0
            && bun_sys::set_file_offset(src, self.offset).is_err();
        let mut transfer = Transfer {
            #[cfg(any(target_os = "linux", target_os = "android"))]
            syscall: self.syscall.filter(|_| !is_in_front),
            #[cfg(any(target_os = "linux", target_os = "android"))]
            may_clear_append: self.destination_is_atty,
            #[cfg(any(target_os = "linux", target_os = "android"))]
            is_preallocated,
            #[cfg(any(target_os = "linux", target_os = "android"))]
            is_cut_afterwards: self.opens_destination() && self.is_cut_afterwards(stat),
            #[cfg(any(target_os = "linux", target_os = "android"))]
            opens_destination: self.opens_destination(),
            #[cfg(any(target_os = "linux", target_os = "android"))]
            is_whole_file: is_regular && self.offset == 0 && self.max_length == MAX_SIZE,
            is_source_borrowed: self.source.data.as_file().pathlike.is_fd(),
            source,
            destination,
            could_block: !is_regular,
            position,
            to_skip: if is_in_front { self.offset } else { 0 },
            remain: max_length,
            copied: 0,
            unwritten: Vec::new(),
        };
        let step = self.advance(&mut transfer, false)?;
        if !matches!(step, Step::Done) {
            self.transfer = Some(Box::new(transfer));
        }
        Ok(step)
    }

    /// The other ways read the source from its start to its end, and fcopyfile() cuts the destination to the size of the source.
    /// /dev/stdout keeps what it holds when it is opened.
    #[cfg(any(target_os = "macos", target_os = "freebsd"))]
    fn copies_all_to_empty_path(&self, dest: Fd) -> bool {
        self.opens_destination()
            && self.offset == 0
            && self.max_length == MAX_SIZE
            && bun_sys::fstat(dest).is_ok_and(|stat| stat.st_size == 0)
    }

    /// Whether a path is opened without `O_TRUNC` if the file there is not longer: on XFS that flag keeps open() waiting until what was
    /// written to the file just before is on the disk. A clone writes nothing, and a large copy could be left half old.
    #[cfg(any(target_os = "linux", target_os = "android"))]
    fn is_cut_afterwards(&self, stat: &Stat) -> bool {
        matches!(self.syscall, Some(TryWith::Sendfile))
            && self.offset == 0
            && bun_sys::S::ISREG(stat.st_mode as Mode)
            && (1..=bun_sys::copy_file::MOST_IN_ONE_BLOCK).contains(&size_of_file(stat))
    }

    /// Fails if a source like this can't be copied.
    #[cfg(any(target_os = "linux", target_os = "android"))]
    fn syscall_for(&self, stat: &Stat) -> Result<TryWith, Box<SystemError>> {
        use bun_sys::S::{ISCHR, ISFIFO, ISREG, ISSOCK};
        let mode = stat.st_mode as Mode;
        let dest_mode = self.destination_cached_mode;
        let mut part = *stat;
        part.st_size = size_of_file(stat).saturating_sub(self.offset) as i64;
        // Some kernels copy nothing of a file in /proc, whose size is always 0.
        let has_size = self.offset == 0 || stat.st_size > 0;
        if ISREG(mode)
            && (ISREG(dest_mode) || dest_mode == 0)
            && has_size
            && bun_sys::copy_file::is_worth_cloning(&part)
        {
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
}

/// What is left of a copy. It can stop where a pipe, a socket or a terminal is not ready, and go on there.
struct Transfer {
    source: MaybeOwnedFile,
    destination: MaybeOwnedFile,
    #[cfg(any(target_os = "linux", target_os = "android"))]
    opens_destination: bool,
    #[cfg(any(target_os = "linux", target_os = "android"))]
    is_whole_file: bool,
    is_source_borrowed: bool,
    /// `None`: read() and write().
    #[cfg(any(target_os = "linux", target_os = "android"))]
    syscall: Option<TryWith>,
    #[cfg(any(target_os = "linux", target_os = "android"))]
    may_clear_append: bool,
    #[cfg(any(target_os = "linux", target_os = "android"))]
    is_preallocated: bool,
    /// The destination can have been opened without `O_TRUNC`.
    #[cfg(any(target_os = "linux", target_os = "android"))]
    is_cut_afterwards: bool,
    /// Whether the source can be a while without bytes.
    could_block: bool,
    /// Where the source is read next. `None`: at the position of its descriptor.
    position: Option<i64>,
    /// How many bytes to read and drop first.
    to_skip: SizeType,
    /// `MAX_SIZE`: until the source ends.
    remain: SizeType,
    copied: SizeType,
    /// Has been read, and the destination had no room for it.
    unwritten: Vec<u8>,
}

impl Transfer {
    /// `ready`: the wait for what the last step named has ended.
    fn step(&mut self, ready: bool) -> bun_sys::Result<Step> {
        #[cfg(any(target_os = "linux", target_os = "android"))]
        if let Some(syscall) = self.syscall {
            if let Some(step) = self.copy_in_kernel(syscall)? {
                return Ok(step);
            }
            self.syscall = None;
            // This one reads ahead, and goes on until the source ends.
            if self.opens_destination && self.is_whole_file && self.remain != MAX_SIZE {
                let (src, dest) = (self.source.fd(), self.destination.fd());
                read_write_loop(src, dest, self.remain as usize, &mut self.copied)?;
                return Ok(Step::Done);
            }
            return self.read_and_write(false);
        }
        self.read_and_write(ready)
    }

    /// `None`: the kernel can't copy between these two.
    #[cfg(any(target_os = "linux", target_os = "android"))]
    fn copy_in_kernel(&mut self, syscall: TryWith) -> bun_sys::Result<Option<Step>> {
        use bun_sys::{E, linux};

        // Without copy_file_range(), sendfile() and splice() are probably missing too.
        while bun_sys::copy_file::can_use_copy_file_range_syscall() {
            let (src, dest) = (self.source.fd(), self.destination.fd());
            let (from, to) = (src.native(), dest.native());
            // fstat() on a FIFO, a character device or a socket reports 0: copy chunks until EOF.
            let max = match self.remain {
                MAX_SIZE => 64 * 1024,
                remain => remain as usize,
            };
            let written: isize = match syscall {
                TryWith::CopyFileRange => match self.position.as_mut() {
                    Some(position) => linux::copy_file_range_from(from, position, to, max),
                    None => linux::copy_file_range(from, to, None, max, 0),
                },
                TryWith::Sendfile => linux::sendfile(to, from, self.position.as_mut(), max),
                TryWith::Splice => linux::splice(from, to, max),
            };

            match bun_sys::get_errno(written) {
                // Some kernels say so of files that aren't empty, such as those in /proc. read() knows.
                E::SUCCESS
                    if written == 0
                        && self.copied == 0
                        && matches!(syscall, TryWith::CopyFileRange) =>
                {
                    return Ok(None);
                }
                E::SUCCESS => {
                    self.count_read(written as SizeType);
                    self.copied += written as SizeType;
                    if written == 0 || self.remain == 0 {
                        return Ok(Some(Step::Done));
                    }
                }
                E::ENOSYS | E::EXDEV | E::ENOTSUP => return Ok(None),
                // `process.stdout` makes its descriptor non-blocking, and so may the program.
                E::EAGAIN => return Ok(Some(self.wait_for_kernel())),
                // make sets O_APPEND on stdout, which sendfile() refuses: https://kylelaker.com/2018/08/31/stdout-oappend.html
                E::EINVAL if core::mem::take(&mut self.may_clear_append) && clear_append(dest) => {}
                // eCryptfs, for one, or a descriptor that the syscall does not work with: copy_file_range() refuses O_APPEND.
                // EOVERFLOW: a slice begins behind the largest file that the file system can have. A read gets nothing there.
                E::EINVAL | E::EBADF | E::EOVERFLOW if self.copied == 0 => return Ok(None),
                errno => return Err(bun_sys::Error::from_code(errno, syscall.tag())),
            }
        }
        Ok(None)
    }

    /// The kernel doesn't say which side isn't ready.
    #[cfg(any(target_os = "linux", target_os = "android"))]
    fn wait_for_kernel(&self) -> Step {
        let (src, dest) = (self.source.fd(), self.destination.fd());
        if self.could_block && bun_core::is_writable(dest) != bun_core::Pollable::NotReady {
            return Step::WaitFor(Interest::Readable, src);
        }
        Step::WaitFor(Interest::Writable, dest)
    }

    #[inline(never)] // 64 KB stack buffer
    fn read_and_write(&mut self, ready: bool) -> bun_sys::Result<Step> {
        let unwritten = core::mem::take(&mut self.unwritten);
        if let Some(step) = self.write(&unwritten)? {
            return Ok(step);
        }
        let src = self.source.fd();
        // Otherwise the destination is ready.
        let is_source_ready = ready && unwritten.is_empty();
        let mut stack_buf = [const { core::mem::MaybeUninit::uninit() }; 64 * 1024];
        let mut has_read = false;
        while self.remain > 0 {
            if self.could_block {
                // It may never end.
                if has_read {
                    return Ok(Step::Again);
                }
                if !is_source_ready && !fd_wait::is_readable(src) {
                    return Ok(Step::WaitFor(Interest::Readable, src));
                }
            }

            let max = match self.to_skip {
                0 => self.remain,
                to_skip => to_skip,
            };
            let len = max.min(stack_buf.len() as SizeType) as usize;
            let mut buf = bun_core::vec::BorrowedBuf::from(&mut stack_buf[..len]);
            let read = match self.position {
                Some(position) => bun_sys::pread_buf(src, buf.unfilled(), position),
                None => bun_sys::read_buf(src, buf.unfilled()),
            };
            has_read = true;
            match read {
                Ok(0) => break,
                Ok(count) if self.to_skip > 0 => self.to_skip -= count as SizeType,
                Ok(count) => {
                    self.count_read(count as SizeType);
                    if let Some(position) = &mut self.position {
                        *position += count as i64;
                    }
                    if let Some(step) = self.write(buf.filled())? {
                        return Ok(step);
                    }
                }
                Err(err) if err.is_retry() => {
                    self.could_block = true;
                    return Ok(Step::WaitFor(Interest::Readable, src));
                }
                Err(err) => return Err(err),
            }
        }
        Ok(Step::Done)
    }

    /// `None`: all of `chunk` is written.
    fn write(&mut self, mut chunk: &[u8]) -> bun_sys::Result<Option<Step>> {
        let dest = self.destination.fd();
        while !chunk.is_empty() {
            match bun_sys::write(dest, chunk) {
                Ok(0) => return Ok(Some(Step::Done)),
                Ok(wrote) => {
                    self.copied += wrote as SizeType;
                    chunk = &chunk[wrote..];
                }
                Err(err) if err.is_retry() => {
                    self.unwritten = chunk.to_vec();
                    return Ok(Some(Step::WaitFor(Interest::Writable, dest)));
                }
                Err(err) => return Err(err),
            }
        }
        Ok(None)
    }

    fn count_read(&mut self, count: SizeType) {
        if self.remain != MAX_SIZE {
            self.remain = self.remain.saturating_sub(count);
        }
    }

    /// Sets the descriptor of the program to where read() would have left it.
    fn leave_behind_slice(&self) {
        if self.is_source_borrowed
            && let Some(position) = self.position
        {
            let _ = bun_sys::set_file_offset(self.source.fd(), position as u64);
        }
    }

    /// After a copy that ended early, the file can be longer than what was copied. After a whole one it isn't, and a cut could take
    /// away what somebody else is writing.
    fn cut_destination(&self) {
        #[cfg(any(target_os = "linux", target_os = "android"))]
        if ((self.is_cut_afterwards || self.is_preallocated) && self.remain > 0)
            || (self.opens_destination && self.syscall.is_none())
        {
            bun_sys::cut_to_length(self.destination.fd(), self.copied);
        }
    }
}

/// fcopyfile() can't copy these. Other devices may have no end.
#[cfg(any(target_os = "macos", target_os = "freebsd"))]
fn is_read_to_its_end(src: Fd, mode: Mode) -> bool {
    use bun_sys::S::{ISCHR, ISFIFO, ISSOCK};
    ISFIFO(mode) || ISSOCK(mode) || (ISCHR(mode) && bun_sys::isatty(src))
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
