use bun_core::ZStr;
use bun_sys::{self, Fd, File, Mode};

// A sealed trait whose impls cover each accepted input type
// (`PathOrFileDescriptor` and zero-terminated path slices).
pub trait OpenForWritingInput {
    fn open_for_writing_result(
        &self,
        dir: Fd,
        input_flags: i32,
        mode: Mode,
        is_nonblocking: &mut bool,
        openat: &dyn Fn(Fd, &ZStr, i32, Mode) -> bun_sys::Result<Fd>,
    ) -> bun_sys::Result<Fd>;

    /// What is duplicated instead of opened.
    fn original(&self) -> Option<Fd> {
        None
    }
}

impl OpenForWritingInput for crate::PathOrFileDescriptor<'_> {
    fn open_for_writing_result(
        &self,
        dir: Fd,
        input_flags: i32,
        mode: Mode,
        is_nonblocking: &mut bool,
        _openat: &dyn Fn(Fd, &ZStr, i32, Mode) -> bun_sys::Result<Fd>,
    ) -> bun_sys::Result<Fd> {
        use crate::PathOrFileDescriptor::*;
        match self {
            Path(path) => {
                *is_nonblocking = true;
                bun_sys::openat_a(dir, path, input_flags, mode)
            }
            Fd(fd_) => bun_sys::dup(*fd_),
        }
    }

    fn original(&self) -> Option<Fd> {
        match self {
            crate::PathOrFileDescriptor::Path(_) => None,
            crate::PathOrFileDescriptor::Fd(fd) => Some(*fd),
        }
    }
}

impl OpenForWritingInput for &ZStr {
    fn open_for_writing_result(
        &self,
        dir: Fd,
        input_flags: i32,
        mode: Mode,
        _is_nonblocking: &mut bool,
        openat: &dyn Fn(Fd, &ZStr, i32, Mode) -> bun_sys::Result<Fd>,
    ) -> bun_sys::Result<Fd> {
        openat(dir, self, input_flags, mode)
    }
}

/// Not meaningful on Windows, where nothing reads it.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum WriteTarget {
    File,
    Pipe,
    Socket,
    Tty,
}

impl WriteTarget {
    pub fn is_pollable(self) -> bool {
        self != WriteTarget::File
    }
}

pub struct OpenedForWriting {
    pub file: File,
    pub target: WriteTarget,
    pub nonblocking: bool,
}

pub fn open_for_writing<P>(
    dir: Fd,
    input_path: &P,
    input_flags: i32,
    mode: Mode,
    force_sync: bool,
    is_pollable: fn(mode: Mode) -> bool,
) -> bun_sys::Result<OpenedForWriting>
where
    P: OpenForWritingInput,
{
    open_for_writing_impl(
        dir,
        input_path,
        input_flags,
        mode,
        force_sync,
        is_pollable,
        bun_sys::openat,
    )
}

pub fn open_for_writing_impl<P>(
    dir: Fd,
    input_path: &P,
    input_flags: i32,
    mode: Mode,
    force_sync: bool,
    is_pollable: fn(mode: Mode) -> bool,
    openat: fn(dir: Fd, path: &ZStr, flags: i32, mode: Mode) -> bun_sys::Result<Fd>,
) -> bun_sys::Result<OpenedForWriting>
where
    P: OpenForWritingInput,
{
    #[cfg(windows)]
    {
        let _ = is_pollable;
    }
    // TODO: this should be concurrent.
    let mut is_nonblocking = false;
    let result =
        input_path.open_for_writing_result(dir, input_flags, mode, &mut is_nonblocking, &openat);
    let file = File::from_fd(result?);
    let fd = file.fd();

    #[cfg(unix)]
    {
        let stat = bun_sys::fstat(fd)?;
        let target = if bun_sys::S::ISSOCK(stat.st_mode as Mode) {
            WriteTarget::Socket
        } else if is_pollable(stat.st_mode as Mode) {
            WriteTarget::Pipe
        } else if bun_sys::isatty(fd) {
            WriteTarget::Tty
        } else {
            WriteTarget::File
        };

        if force_sync || target == WriteTarget::Tty {
            // As in Node: https://github.com/nodejs/node/pull/1771#issuecomment-119351671
            let _ = bun_sys::update_nonblocking(fd, false);
            is_nonblocking = false;
        } else if !is_nonblocking {
            let flags = bun_sys::get_fcntl_flags(fd)?;
            is_nonblocking = (flags as i32 & bun_sys::O::NONBLOCK) != 0;

            if !is_nonblocking {
                let original = input_path.original().unwrap_or(fd);
                if bun_sys::set_duplicate_nonblocking(original, fd).is_ok() {
                    is_nonblocking = true;
                }
            }
        }

        return Ok(OpenedForWriting {
            file,
            target,
            nonblocking: is_nonblocking && target.is_pollable(),
        });
    }

    #[cfg(windows)]
    {
        let target =
            if (bun_sys::windows::GetFileType(fd.native()) & bun_sys::windows::FILE_TYPE_PIPE) != 0
                && !force_sync
            {
                WriteTarget::Pipe
            } else {
                WriteTarget::File
            };
        return Ok(OpenedForWriting {
            file,
            target,
            nonblocking: false,
        });
    }
}
