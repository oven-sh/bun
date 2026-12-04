//! The file a `ReadFile`, `WriteFile` or `CopyFile` job operates on.

use bun_core::{ZBox, ZStr};
use bun_sys::windows::named_pipe;
use bun_sys::{self as sys, E, Fd, File, FileKind, O, Tag};
use bun_threading::work_pool;

use super::blocking::BlockingIo;
use crate::node::fs::DEFAULT_PERMISSION;
use crate::node::types::PathLikeExt as _;
use crate::webcore::blob::mkdirp;
use crate::webcore::node_types::PathOrFileDescriptor;

/// What a job opens.
pub(super) enum Target {
    Fd(Fd),
    Path {
        resolved_path: sys::Result<ZBox>,
        /// Reported in errors.
        original_path: Box<[u8]>,
    },
}

impl Target {
    /// Resolves a path like `node:fs`.
    pub(super) fn new(pathlike: &PathOrFileDescriptor<'_>) -> Self {
        match pathlike {
            PathOrFileDescriptor::Fd(fd) => Self::Fd(*fd),
            PathOrFileDescriptor::Path(original_path) => {
                let mut buf = bun_paths::Path::new();
                Self::Path {
                    resolved_path: sys::windows::verbatim_path(original_path.slice_z(&mut buf)),
                    original_path: original_path.slice().into(),
                }
            }
        }
    }

    pub(super) fn for_pool(&self) -> work_pool::Target<'_> {
        match self {
            Self::Fd(fd) => work_pool::Target::Fd(*fd),
            Self::Path { original_path, .. } => work_pool::Target::Path(original_path),
        }
    }

    /// Call before another thread uses the target.
    pub(super) fn mark_busy(&self) {
        if let Self::Fd(fd) = *self {
            sys::windows::mark_concurrent_reader(fd);
        }
    }

    pub(super) fn attach_path(&self, err: sys::Error) -> sys::Error {
        match self {
            Self::Fd(_) => err,
            Self::Path { original_path, .. } => err.with_path(original_path),
        }
    }

    pub(super) fn attach_path_or_fd(&self, err: &sys::Error) -> sys::Error {
        match self {
            Self::Fd(fd) => err.with_fd(*fd),
            Self::Path { original_path, .. } => err.with_path(original_path),
        }
    }

    pub(super) fn note_written(&self) {
        if let Self::Path { original_path, .. } = self {
            crate::node::fs::note_opened_for_write(original_path, true);
        }
    }
}

pub(super) enum JobFile {
    Opened(File),
    Borrowed(Fd),
}

impl core::ops::Deref for JobFile {
    type Target = File;
    fn deref(&self) -> &File {
        match self {
            Self::Opened(file) => file,
            Self::Borrowed(fd) => File::borrow(fd),
        }
    }
}

impl JobFile {
    pub(super) fn open_source(target: &Target) -> sys::Result<Self> {
        match target {
            Target::Fd(fd) => Ok(Self::Borrowed(*fd)),
            Target::Path { resolved_path, .. } => (resolved_path.as_ref().map_err(Clone::clone))
                .and_then(|path| File::open(path.as_zstr(), O::RDONLY, 0))
                .map(Self::Opened)
                .map_err(|err| target.attach_path(err)),
        }
    }

    pub(super) fn open_destination(
        target: &Target,
        extra_flags: i32,
        mut should_mkdirp: bool,
    ) -> sys::Result<Self> {
        let (path, original_path) = match target {
            Target::Fd(fd) => return Ok(Self::Borrowed(*fd)),
            Target::Path {
                resolved_path: Ok(resolved_path),
                original_path,
            } => (resolved_path.as_zstr(), &**original_path),
            Target::Path {
                resolved_path: Err(err),
                original_path,
            } => return Err(err.with_path(original_path)),
        };
        loop {
            match File::open(path, O::WRONLY | O::CREAT | extra_flags, DEFAULT_PERMISSION) {
                Ok(file) => return Ok(Self::Opened(file)),
                Err(err) if err.get_errno() == E::ENOENT && core::mem::take(&mut should_mkdirp) => {
                    create_parent_dirs(path, original_path)?;
                }
                Err(err) => return Err(err.with_path(original_path)),
            }
        }
    }

    pub(super) fn is_borrowed(&self) -> bool {
        matches!(self, Self::Borrowed(_))
    }

    /// Whether this is a pipe, a console or another device.
    pub(super) fn can_block(&self) -> sys::Result<bool> {
        Ok(self.kind()? != FileKind::File)
    }

    pub(super) fn write_all(
        &self,
        mut bytes: &[u8],
        blocking_io: Option<&BlockingIo>,
    ) -> sys::Result<()> {
        while !bytes.is_empty() {
            let written = match blocking_io {
                Some(io) => io.write(self.fd(), bytes)?,
                None => sys::write(self.fd(), bytes)?,
            };
            if written == 0 {
                named_pipe::set_blocking(self.fd().native())
                    .map_err(|_| sys::Error::from_code(E::EAGAIN, Tag::write))?;
            }
            bytes = &bytes[written..];
        }
        Ok(())
    }
}

pub(super) fn create_parent_dirs(path: &ZStr, original_path: &[u8]) -> sys::Result<()> {
    let dirname = |path| bun_paths::dirname(path).unwrap_or(path);
    let path = match path.as_bytes() {
        // Files embedded in a compiled executable are looked up without the `\\?\` prefix.
        [b'\\', b'\\', b'?', b'\\', path @ ..] if matches!(path, [_, b':', b'\\', ..]) => path,
        path => path,
    };
    mkdirp(dirname(path)).map_err(|err| err.with_path(dirname(original_path)))
}

/// Drops the path, destination and descriptor.
pub(super) fn strip_error_context(err: &sys::Error) -> sys::Error {
    sys::Error::from_code(err.get_errno(), err.syscall)
}
