//! Makes an archive of files.

use core::cell::Cell;
use std::sync::Arc;

use bun_deflate::gzip;
use bun_sys::{Fd, File, Mode, Stat};
use bun_tar::writer::{self, Names, Writer};
use bun_zip::{Compressor, Directory, PART_LEN, Source, Sum};
use bun_zlib::one_shot::Level;

use crate::extract::{Identity, identity};
use crate::input::{FileRange, Input, Result, SharedBytes};
use crate::{Failure, zip};

#[derive(Clone)]
pub enum Origin {
    Memory(SharedBytes),
    File(FileRange),
}

#[derive(Clone)]
pub struct NewFile {
    /// That of a directory ends with `/`.
    pub name: Box<[u8]>,
    pub origin: Origin,
    /// Otherwise those of the file that it is read from, if any.
    pub permissions: Option<Mode>,
    /// In milliseconds since 1970, unless it is read from a file.
    pub modified: i64,
}

pub(crate) struct Opened {
    pub(crate) input: Input,
    pub(crate) permissions: Mode,
    pub(crate) modified: i64,
}

pub fn is_directory(name: &[u8]) -> bool {
    name.last() == Some(&b'/')
}

pub const USUAL_PERMISSIONS: Mode = 0o644;

impl NewFile {
    /// `None` if it is the file that is being written.
    #[inline(never)]
    pub(crate) fn open(&self, output: Option<Identity>) -> Result<Option<Opened>> {
        let range = match &self.origin {
            Origin::File(range) => range,
            Origin::Memory(bytes) => {
                return Ok(Some(Opened {
                    input: Input::Memory(Arc::clone(bytes)),
                    permissions: self.permissions.unwrap_or(USUAL_PERMISSIONS),
                    modified: self.modified,
                }));
            }
        };
        let (file, stat) = range.open_file().map_err(Failure::Read)?;
        if output.is_some() && output == identity(&stat) {
            return Ok(None);
        }
        let of_file = match cfg!(windows) {
            // There it only tells whether the file is read-only.
            true => USUAL_PERMISSIONS & stat.st_mode as Mode,
            false => 0o777 & stat.st_mode as Mode,
        };
        let modified = bun_sys::stat_mtime(&stat);
        Ok(Some(Opened {
            input: range.of(file, &stat)?,
            permissions: self.permissions.unwrap_or(of_file),
            modified: (modified.sec.saturating_mul(1000)).saturating_add(modified.nsec / 1_000_000),
        }))
    }

    #[cold]
    pub(crate) fn with_path(&self, error: Failure) -> Failure {
        match (&self.origin, error) {
            (_, Failure::Shrank(_)) => Failure::Shrank(self.name.clone()),
            (Origin::File(range), error) => range.name_in(error),
            (Origin::Memory(_), error) => error,
        }
    }
}

pub(crate) const HEAD_LEN: usize = 512;

/// Is not read: neither does every file system allow that, nor everybody who allows writing.
struct Sink {
    fd: Fd,
    identity: Option<Identity>,
    written: u64,
    head: [u8; HEAD_LEN],
}

impl Sink {
    fn remember(&mut self, offset: u64, bytes: &[u8]) {
        let head = self.head.iter_mut().skip(offset as usize);
        head.zip(bytes).for_each(|(kept, &byte)| *kept = byte);
    }

    fn append(&mut self, bytes: &[u8]) -> Result<()> {
        self.remember(self.written, bytes);
        self.written += bytes.len() as u64;
        (File::borrow(&self.fd).write_all(bytes)).map_err(Failure::Write)
    }

    fn overwrite(&mut self, offset: u64, bytes: &[u8]) -> bun_sys::Result<()> {
        self.remember(offset, bytes);
        let file = File::borrow(&self.fd);
        file.pwrite_all(bytes, offset as i64)?;
        match cfg!(windows) {
            true => file.seek_to(self.written),
            false => Ok(()),
        }
    }
}

pub(crate) struct Output {
    sink: Option<Sink>,
    /// What is not in the file yet.
    buffer: Vec<u8>,
}

impl Output {
    fn written(&self) -> u64 {
        self.sink.as_ref().map_or(0, |sink| sink.written)
    }

    pub(crate) fn identity(&self) -> Option<Identity> {
        self.sink.as_ref()?.identity
    }

    pub(crate) fn len(&self) -> u64 {
        self.written() + self.buffer.len() as u64
    }

    /// [`HEAD_LEN`] bytes or more, or all there is.
    pub(crate) fn head(&self) -> &[u8] {
        match &self.sink {
            Some(sink) if sink.written != 0 => &sink.head,
            _ => &self.buffer,
        }
    }

    /// [`Directory::LOOKBEHIND`] bytes or more, or all there is.
    pub(crate) fn tail(&self) -> &[u8] {
        &self.buffer
    }

    #[inline(never)]
    pub(crate) fn append(&mut self, mut bytes: &[u8]) -> Result<()> {
        const BUFFER_LEN: usize = 256 * 1024;
        let len = self.buffer.len() + bytes.len();
        if len > BUFFER_LEN
            && let Some(sink) = &mut self.sink
        {
            let due = len - Directory::LOOKBEHIND;
            let buffered = due.min(self.buffer.len());
            sink.append(&self.buffer[..buffered])?;
            self.buffer.drain(..buffered);
            let (now, later) = bytes.split_at(due - buffered);
            sink.append(now)?;
            bytes = later;
        }
        self.buffer.try_reserve(bytes.len())?;
        self.buffer.extend_from_slice(bytes);
        Ok(())
    }

    #[optimize(size)]
    pub(crate) fn overwrite(&mut self, offset: u64, bytes: &[u8]) -> Result<()> {
        let written = self.written();
        let in_file = written.saturating_sub(offset) as usize;
        let (in_file, in_buffer) = bytes.split_at(in_file.min(bytes.len()));
        let at = offset.saturating_sub(written) as usize;
        self.buffer[at..][..in_buffer.len()].copy_from_slice(in_buffer);
        match &mut self.sink {
            Some(sink) => sink.overwrite(offset, in_file).map_err(Failure::Write),
            None => Ok(()),
        }
    }
}

struct Gzip {
    level: Level,
    compressor: Compressor,
    sum: Sum,
    part: Vec<u8>,
    compressed: Vec<u8>,
}

impl Gzip {
    fn start(level: Level, output: &mut Output) -> Result<Self> {
        output.append(&gzip::plain_header(0, gzip::UNKNOWN_SYSTEM))?;
        Ok(Self {
            level,
            compressor: Compressor::default(),
            sum: Sum::default(),
            part: Vec::new(),
            compressed: Vec::new(),
        })
    }

    fn flush(&mut self, is_last: bool, output: &mut Output) -> Result<()> {
        self.compressed.clear();
        (self.compressor).part(&self.part, self.level, is_last, &mut self.compressed)?;
        self.sum = self.sum.and(Sum::of(&self.part));
        self.part.clear();
        output.append(&self.compressed)
    }

    fn write(&mut self, bytes: &[u8], output: &mut Output) -> Result<()> {
        self.part.try_reserve(bytes.len())?;
        self.part.extend_from_slice(bytes);
        match self.part.len() >= PART_LEN {
            true => self.flush(false, output),
            false => Ok(()),
        }
    }

    fn finish(mut self, output: &mut Output) -> Result<()> {
        self.flush(true, output)?;
        output.append(&gzip::trailer_for(self.sum.crc32, self.sum.size as u32))
    }
}

#[optimize(size)]
fn write_tar(files: &[NewFile], gzip: Option<Level>, mut output: Output) -> Result<Output> {
    let mut gzip = (gzip.map(|level| Gzip::start(level, &mut output))).transpose()?;
    let (failure, identity) = (Cell::new(None), output.identity());
    let put = |bytes: &[u8]| {
        let written = match &mut gzip {
            Some(gzip) => gzip.write(bytes, &mut output),
            None => output.append(bytes),
        };
        if let Err(error) = written {
            failure.set(Some(error));
        }
    };
    let mut writer = Writer::new(put, Names::for_host());
    let mut buffer = Vec::new();
    let mut add = |file: &NewFile| {
        let Some(opened) = file.open(identity)? else {
            return Ok(());
        };
        let parts = opened.input.parts();
        for part in 0..parts {
            let bytes = opened.input.read_part(part, &mut buffer)?;
            if part == 0 {
                writer.header(&writer::File {
                    path: &file.name,
                    size: match parts {
                        1 => bytes.len() as u64,
                        _ => opened.input.view().size(),
                    },
                    perm: opened.permissions,
                    mtime: opened.modified.div_euclid(1000),
                })?;
            }
            writer.data(bytes)?;
            failure.take().map_or(Ok(()), Err)?;
        }
        Ok(())
    };
    (files.iter()).try_for_each(|file| add(file).map_err(|error| file.with_path(error)))?;
    drop(writer.finish(true)?);
    failure.take().map_or(Ok(()), Err)?;
    if let Some(gzip) = gzip {
        gzip.finish(&mut output)?;
    }
    Ok(output)
}

#[derive(Clone, Copy)]
pub enum Recipe {
    Tar { gzip: Option<Level> },
    Zip(zip::Settings),
}

#[optimize(size)]
fn pack(files: Arc<[NewFile]>, recipe: Recipe, sink: Option<Sink>) -> Result<Output> {
    let buffer = Vec::new();
    let output = Output { sink, buffer };
    let mut output = match recipe {
        Recipe::Tar { gzip } => write_tar(&files, gzip, output)?,
        Recipe::Zip(settings) => zip::write(files, settings, output)?,
    };
    if let Some(sink) = &mut output.sink {
        sink.append(&core::mem::take(&mut output.buffer))?;
    }
    Ok(output)
}

pub fn to_vec(files: Arc<[NewFile]>, recipe: Recipe) -> Result<Vec<u8>> {
    Ok(pack(files, recipe, None)?.buffer)
}

/// To a regular file that is empty. Returns how long it is now.
pub fn to_file(
    files: Arc<[NewFile]>,
    recipe: Recipe,
    file: &File,
    stat: Option<&Stat>,
) -> Result<u64> {
    let sink = Sink {
        fd: file.fd(),
        identity: stat.and_then(identity),
        written: 0,
        head: [0; HEAD_LEN],
    };
    Ok(pack(files, recipe, Some(sink))?.len())
}
