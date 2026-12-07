//! What is read: an archive, or what goes into one.

use std::sync::Arc;

use bun_core::ZStr;
use bun_core::vec::append_with;
use bun_paths::Path;
use bun_sys::{E, Fd, File, MaybeOwnedFile, O, S, Stat, Tag};
use bun_zip::{PART_LEN, Problem, Source};

use crate::Failure;

pub(crate) type Result<T> = core::result::Result<T, Failure>;

pub type SharedBytes = Arc<dyn AsRef<[u8]> + Send + Sync>;

pub(crate) fn share(bytes: &SharedBytes) -> SharedBytes {
    Arc::clone(bytes)
}

#[derive(Clone)]
pub enum Location {
    Path(FilePath),
    Fd(Fd),
}

#[derive(Clone)]
pub struct FilePath {
    given: Arc<[u8]>,
    pinned: Option<Arc<bun_sys::Result<Box<[u8]>>>>,
}

impl FilePath {
    pub fn new(given: &[u8]) -> Self {
        Self {
            given: given.into(),
            pinned: None,
        }
    }

    pub fn given(&self) -> &[u8] {
        &self.given
    }

    #[cfg(unix)]
    fn resolve(&self) -> bun_sys::Result<Path> {
        Ok(Path::from(self.given()))
    }

    #[cfg(windows)]
    fn resolve(&self) -> bun_sys::Result<Path> {
        let given = self.given();
        let mut path = Path::from(given);
        if bun_paths::has_leading_sep(given) {
            path.add_current_drive();
        } else if bun_paths::is_absolute(given) {
            path.make_long_path();
            if given.ends_with(b"\\") {
                path.push_trailing_sep();
            }
        }
        let full = bun_sys::windows::verbatim_path(&path).map_err(|err| err.with_path(given))?;
        path.set(full.as_bytes());
        Ok(path)
    }

    /// As `Bun.file()` and `Bun.write()` hand it to the system.
    #[optimize(size)]
    pub fn resolved(&self) -> bun_sys::Result<Path> {
        match self.pinned.as_deref() {
            Some(pinned) => pinned.as_deref().map(Path::from).map_err(Clone::clone),
            None => self.resolve(),
        }
    }

    /// What it has been pinned to, if it stands for something else by now.
    pub fn left_behind(&self) -> Option<&[u8]> {
        let pinned = self.pinned.as_deref()?.as_deref().ok()?;
        (!self.resolve().is_ok_and(|now| now.as_bytes() == pinned)).then_some(pinned)
    }
}

/// By its name: to ask about a pipe is to connect to it.
#[cfg(windows)]
pub fn is_device(path: &ZStr) -> bool {
    bun_paths::has_leading_sep(path) && bun_sys::windows::is_device_path(path)
}

fn stat(path: &ZStr) -> bun_sys::Result<Stat> {
    #[cfg(windows)]
    if is_device(path) {
        let st_mode = S::IFCHR.into();
        return Ok(Stat {
            st_mode,
            ..Stat::default()
        });
    }
    bun_sys::stat(path)
}

#[cfg(unix)]
fn open(path: &ZStr) -> bun_sys::Result<File> {
    File::open(path, O::RDONLY | O::NONBLOCK | O::NOCTTY, 0)
}

#[cfg(windows)]
fn open(path: &ZStr) -> bun_sys::Result<File> {
    if is_device(path) {
        return Err(bun_sys::Error::from_code(E::ENODEV, Tag::open));
    }
    // Of a descriptor of the C runtime, the position is put back after every read.
    bun_sys::dup(File::open(path, O::RDONLY, 0)?.fd()).map(File::from_fd)
}

/// Up to `max_len` bytes from `offset` on.
#[derive(Clone)]
pub struct FileRange {
    pub location: Location,
    pub offset: u64,
    pub max_len: u64,
}

impl FileRange {
    pub fn path(&self) -> Option<&FilePath> {
        match &self.location {
            Location::Path(path) => Some(path),
            Location::Fd(_) => None,
        }
    }

    pub fn needs_pin(&self) -> bool {
        cfg!(windows) && (self.path()).is_some_and(|it| !bun_paths::is_fully_qualified(it.given()))
    }

    /// On Windows, `Bun.file()` and `Bun.write()` go by the working directory at the time of the call.
    pub fn pin(&mut self) {
        if self.needs_pin()
            && let Location::Path(path) = &mut self.location
        {
            path.pinned = Some(Arc::new(path.resolve().map(|it| it.as_bytes().into())));
        }
    }

    #[cold]
    fn with_path(&self, err: &bun_sys::Error) -> bun_sys::Error {
        match &self.location {
            Location::Path(path) => err.with_path(path.given()),
            Location::Fd(fd) => err.with_fd(*fd),
        }
    }

    /// For an error in reading the file.
    #[cold]
    pub fn name_in(&self, error: Failure) -> Failure {
        match error {
            Failure::Read(err) => Failure::Read(self.with_path(&err)),
            error => error,
        }
    }

    #[optimize(size)]
    fn stat(&self) -> bun_sys::Result<Stat> {
        let stat = match &self.location {
            Location::Path(path) => path.resolved().and_then(|it| stat(&it)),
            Location::Fd(fd) => bun_sys::fstat(*fd),
        };
        stat.map_err(|err| self.with_path(&err))
    }

    /// Neither a regular file nor a directory. Opening a pipe to find out is not without effect on the other end.
    pub fn is_stream(&self) -> bun_sys::Result<bool> {
        let mode = self.stat()?.st_mode;
        Ok(!(S::ISREG(mode as _) || S::ISDIR(mode as _)))
    }

    /// Whether it is all of what is at a path, and `other` is somewhere else.
    pub fn is_whole_file_besides(&self, other: Option<&Self>) -> bool {
        let (Location::Path(_), 0, Ok(stat)) = (&self.location, self.offset, self.stat()) else {
            return false;
        };
        let is_same = |other: Stat| (other.st_dev, other.st_ino) == (stat.st_dev, stat.st_ino);
        (1..=self.max_len).contains(&(stat.st_size as u64))
            && !other.is_some_and(|other| other.stat().is_ok_and(is_same))
    }

    /// Only a regular file: a thread could wait for anything else forever.
    fn open_file(&self) -> bun_sys::Result<(MaybeOwnedFile, Stat)> {
        let file = match &self.location {
            Location::Path(path) => {
                let file = path.resolved().and_then(|it| open(&it));
                file.map_err(|err| self.with_path(&err))?.into()
            }
            Location::Fd(fd) => MaybeOwnedFile::Borrowed(*fd),
        };
        let stat = file.stat().map_err(|err| self.with_path(&err))?;
        if !S::ISREG(stat.st_mode as _) {
            let errno = match S::ISDIR(stat.st_mode as _) {
                true => E::EISDIR,
                false => E::ENODEV,
            };
            return Err(self.with_path(&bun_sys::Error::from_code(errno, Tag::read)));
        }
        Ok((file, stat))
    }

    #[optimize(size)]
    pub fn open(&self) -> Result<(Input, Stat)> {
        let (file, stat) = self.open_file().map_err(Failure::Read)?;
        let (start, size) = (self.offset, stat.st_size as u64);
        if size != 0 {
            let size = size.saturating_sub(start).min(self.max_len);
            return Ok((Input::File { file, start, size }, stat));
        }
        // What is in /proc and /sys has no size until it is read, and some of it has no end to speak of.
        const MAX_LEN: u64 = 64 * PART_LEN as u64;
        let mut all = Vec::new();
        loop {
            let done = all.len() as u64;
            if done > MAX_LEN {
                let too_long = bun_sys::Error::from_code(E::EFBIG, Tag::read);
                return Err(Failure::Read(self.with_path(&too_long)));
            }
            let len = (self.max_len - done).min(done.clamp(64, MAX_LEN / 8)) as usize;
            let read = append_from(&file, start + done, len, &mut all);
            if read.map_err(|error| self.name_in(error))? < len.max(1) {
                return Ok((Input::Memory(Arc::new(all)), stat));
            }
        }
    }
}

pub enum Input {
    Memory(SharedBytes),
    File {
        file: MaybeOwnedFile,
        start: u64,
        size: u64,
    },
}

impl Input {
    /// For threads that are done before `self` drops.
    pub(crate) fn lend(&self) -> Self {
        match *self {
            Self::Memory(ref bytes) => Self::Memory(share(bytes)),
            Self::File {
                ref file,
                start,
                size,
            } => Self::File {
                file: MaybeOwnedFile::Borrowed(file.fd()),
                start,
                size,
            },
        }
    }

    pub(crate) fn parts(&self) -> u64 {
        self.view().size().div_ceil(PART_LEN as u64).max(1)
    }

    /// What is read at once is taken as it is. Otherwise, the size has been counted on.
    #[inline(never)]
    pub(crate) fn read_part<'a>(&'a self, part: u64, buffer: &'a mut Vec<u8>) -> Result<&'a [u8]> {
        let (view, len) = (self.view(), PART_LEN as u64);
        let bytes = view.read_up_to(part * len, len, buffer)?;
        let is_whole = part * len + bytes.len() as u64 == view.size().min((part + 1) * len);
        match is_whole || self.parts() == 1 {
            true => Ok(bytes),
            false => Err(Failure::Shrank(Box::default())),
        }
    }

    /// Returns how much that was.
    #[optimize(size)]
    pub fn copy_to(&self, file: &File) -> Result<u64> {
        let (mut buffer, mut done) = (Vec::new(), 0);
        loop {
            let bytes = self.view().read_up_to(done, PART_LEN as u64, &mut buffer)?;
            if bytes.is_empty() {
                return match done == self.view().size() {
                    true => Ok(done),
                    false => Err(Failure::ArchiveShrank),
                };
            }
            file.write_all(bytes).map_err(Failure::Write)?;
            done += bytes.len() as u64;
        }
    }

    pub fn view(&self) -> View<'_> {
        match self {
            Self::Memory(bytes) => View::Memory((**bytes).as_ref()),
            Self::File { file, start, size } => View::File {
                file,
                start: *start,
                size: *size,
            },
        }
    }
}

#[derive(Clone, Copy)]
pub enum View<'a> {
    Memory(&'a [u8]),
    File {
        file: &'a File,
        start: u64,
        size: u64,
    },
}

impl<'a> View<'a> {
    /// Fewer than `len` bytes at the end, also of a file that has shrunk. In `buffer` unless they are in memory already.
    pub fn read_up_to(self, offset: u64, len: u64, buffer: &'a mut Vec<u8>) -> Result<&'a [u8]> {
        let len = len.min(self.size().saturating_sub(offset)) as usize;
        match self {
            Self::Memory(bytes) => Ok(&bytes[(offset as usize).min(bytes.len())..][..len]),
            Self::File { file, start, .. } => {
                buffer.clear();
                append_from(file, start + offset, len, buffer)?;
                Ok(buffer)
            }
        }
    }
}

fn append_from(file: &File, offset: u64, len: usize, out: &mut Vec<u8>) -> Result<usize> {
    out.try_reserve(len)?;
    append_with(out, len, |spare| file.pread_all_buf(spare, offset)).map_err(Failure::Read)
}

impl Source for View<'_> {
    type Error = Failure;

    fn size(&self) -> u64 {
        match self {
            Self::Memory(bytes) => bytes.len() as u64,
            Self::File { size, .. } => *size,
        }
    }

    fn read_into(&self, offset: u64, len: usize, out: &mut Vec<u8>) -> Result<()> {
        match *self {
            Self::Memory(bytes) => Ok(bytes.read_into(offset, len, out)?),
            Self::File { file, start, size } => {
                let is_there = offset.saturating_add(len as u64) <= size
                    && append_from(file, start + offset, len, out)? == len;
                is_there.ok_or_else(|| Problem::UnexpectedEnd.into())
            }
        }
    }

    fn in_memory(&self) -> Option<&[u8]> {
        match self {
            Self::Memory(bytes) => Some(bytes),
            Self::File { .. } => None,
        }
    }
}
