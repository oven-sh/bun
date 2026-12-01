//! What is read: an archive, or what goes into one.

use std::sync::Arc;

use bun_core::vec::append_with;
use bun_sys::{E, Fd, File, MaybeOwnedFile, O, S, Stat, Tag};
use bun_zip::{PART_LEN, Problem, Source};

use crate::Failure;

pub(crate) type Result<T> = core::result::Result<T, Failure>;

pub type SharedBytes = Arc<dyn AsRef<[u8]> + Send + Sync>;

#[derive(Clone)]
pub enum Location {
    Path(Box<[u8]>),
    Fd(Fd),
}

/// Up to `max_len` bytes from `offset` on.
#[derive(Clone)]
pub struct FileRange {
    pub location: Location,
    pub offset: u64,
    pub max_len: u64,
}

impl FileRange {
    fn with_path(&self, err: &bun_sys::Error) -> bun_sys::Error {
        match &self.location {
            Location::Path(path) => err.with_path(path),
            Location::Fd(fd) => err.with_fd(*fd),
        }
    }

    /// For an error in reading the file.
    pub fn name_in(&self, error: Failure) -> Failure {
        match error {
            Failure::Read(err) => Failure::Read(self.with_path(&err)),
            error => error,
        }
    }

    fn stat(&self) -> bun_sys::Result<Stat> {
        let stat = match &self.location {
            Location::Path(path) => bun_sys::stat(&bun_paths::Path::from(&**path)),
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
        #[cfg(unix)]
        const FLAGS: i32 = O::RDONLY | O::NONBLOCK | O::NOCTTY;
        #[cfg(windows)]
        const FLAGS: i32 = O::RDONLY;
        let file = match &self.location {
            Location::Path(path) => {
                let mut path = bun_paths::Path::from(&**path);
                path.add_current_drive();
                let file = File::openat(Fd::cwd(), &path, FLAGS, 0);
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
    pub(crate) fn parts(&self) -> u64 {
        self.view().size().div_ceil(PART_LEN as u64).max(1)
    }

    /// What is read at once is taken as it is. Otherwise, the size has been counted on.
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
