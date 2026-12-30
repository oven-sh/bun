#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("Fail")]
    Fail,
    #[error(transparent)]
    Sys(#[from] bun_errno::SystemErrno),
    #[error(transparent)]
    Alloc(#[from] bun_alloc::AllocError),
}

/// Why the contents of an entry did not reach the file.
#[derive(Debug, thiserror::Error)]
pub enum ReadDataError {
    #[error(transparent)]
    Archive(#[from] bun_tar::Error),
    #[error("{0}")]
    Sys(bun_sys::Error),
}

impl From<bun_sys::Error> for ReadDataError {
    fn from(e: bun_sys::Error) -> Self {
        Self::Sys(e)
    }
}

/// What [`extract`](crate::extract), [`input`](crate::input), [`pack`](crate::pack) and [`zip`](crate::zip) have to tell.
#[derive(Debug, thiserror::Error)]
pub enum Failure {
    #[error(transparent)]
    Tar(bun_tar::Error),
    #[error(transparent)]
    Zip(bun_zip::Error),
    /// Of the archive, or of what goes into it.
    #[error("{0}")]
    Read(bun_sys::Error),
    /// Of the archive, or of what comes out of it. Only `bun_sys::beneath` answers `EXDEV`: a symlink is absolute or leads out of the destination.
    #[error("{0}")]
    Write(bun_sys::Error),
    /// With the name of the entry.
    #[error("The file for {} became shorter while it was being read", bun_core::fmt::quote(.0))]
    Shrank(Box<[u8]>),
    #[error("The archive became shorter while it was being read")]
    ArchiveShrank,
    #[error("The archive can be read as a tarball and as a zip archive")]
    TarOrZip,
    #[error("The {0} option is for zip archives, and this is a tarball")]
    OptionForZip(&'static str),
    #[error("The archive has too many symlinks")]
    TooManySymlinks,
    #[error("The archive has too many directories")]
    TooManyDirectories,
    /// With the limit of the caller. See [`Budget`](crate::extract::Budget).
    #[error(
        "The selected files of the archive hold more than the {0} bytes that maxExtractedSize allows"
    )]
    ContentsTooLarge(u64),
    /// With the name of the entry and the size in its header. Without Zip64, the header of a file of 4 GiB or more has only a part of its size, which is then all that the limit of the caller was asked for.
    #[error(
        "{}, and maxExtractedSize allows no more than that",
        bun_zip::Problem::InflatesBeyond(*.1).of(.0)
    )]
    LongerThanHeader(Vec<u8>, u64),
    #[error(transparent)]
    Alloc(#[from] bun_alloc::AllocError),
}

impl From<bun_tar::Error> for Failure {
    fn from(e: bun_tar::Error) -> Self {
        match e {
            bun_tar::Error::Alloc(e) => Self::Alloc(e),
            e => Self::Tar(e),
        }
    }
}

impl From<bun_zip::Error> for Failure {
    #[cold]
    fn from(e: bun_zip::Error) -> Self {
        match e.problem {
            bun_zip::Problem::Alloc(e) => Self::Alloc(e),
            _ => Self::Zip(e),
        }
    }
}

impl From<bun_zip::Problem> for Failure {
    #[cold]
    fn from(problem: bun_zip::Problem) -> Self {
        bun_zip::Error::from(problem).into()
    }
}

impl From<std::collections::TryReserveError> for Failure {
    fn from(_: std::collections::TryReserveError) -> Self {
        Self::Alloc(bun_alloc::AllocError)
    }
}

impl Error {
    pub(crate) fn name(&self) -> &'static str {
        match self {
            Self::Fail => "Fail",
            Self::Sys(e) => <&'static str>::from(e),
            Self::Alloc(_) => "OutOfMemory",
        }
    }
}

impl bun_core::output::ErrName for Error {
    fn name(&self) -> &[u8] {
        (*self).name().as_bytes()
    }
}

impl From<bun_tar::Error> for Error {
    fn from(e: bun_tar::Error) -> Self {
        match e {
            bun_tar::Error::Alloc(e) => Self::Alloc(e),
            _ => Self::Fail,
        }
    }
}

impl From<ReadDataError> for Error {
    fn from(e: ReadDataError) -> Self {
        match e {
            ReadDataError::Archive(e) => e.into(),
            ReadDataError::Sys(e) => e.into(),
        }
    }
}

impl From<bun_sys::Error> for Error {
    fn from(e: bun_sys::Error) -> Self {
        Self::Sys(e.into())
    }
}

pub type Result<T, E = Error> = core::result::Result<T, E>;
