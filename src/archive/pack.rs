//! Makes an archive of files.

use core::cell::Cell;
use std::sync::Arc;

use bun_deflate::gzip;
use bun_sys::{Fd, File, Mode};
use bun_tar::writer::{self, Names, Writer};
use bun_zip::{Compressor, PART_LEN, Source, Sum, ZstdStream};
use bun_zlib::one_shot::Level;

use crate::input::{FileRange, Input, Result, SharedBytes, View};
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
    #[inline(never)]
    pub(crate) fn open(&self) -> Result<Opened> {
        let range = match &self.origin {
            Origin::File(range) => range,
            Origin::Memory(bytes) => {
                return Ok(Opened {
                    input: Input::Memory(Arc::clone(bytes)),
                    permissions: self.permissions.unwrap_or(USUAL_PERMISSIONS),
                    modified: self.modified,
                });
            }
        };
        let (input, stat) = range.open()?;
        let of_file = match cfg!(windows) {
            // There it only tells whether the file is read-only.
            true => USUAL_PERMISSIONS & stat.st_mode as Mode,
            false => 0o777 & stat.st_mode as Mode,
        };
        let modified = bun_sys::stat_mtime(&stat);
        Ok(Opened {
            input,
            permissions: self.permissions.unwrap_or(of_file),
            modified: (modified.sec.saturating_mul(1000)).saturating_add(modified.nsec / 1_000_000),
        })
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

enum Sink {
    Memory,
    File { fd: Fd, written: u64 },
}

fn write_at(fd: Fd, offset: u64, bytes: &[u8]) -> Result<()> {
    (File::borrow(&fd).pwrite_all(bytes, offset as i64)).map_err(Failure::Write)
}

pub(crate) struct Output {
    sink: Sink,
    /// What is not in the file yet.
    buffer: Vec<u8>,
}

impl Output {
    pub(crate) fn len(&self) -> u64 {
        self.buffer.len() as u64
            + match self.sink {
                Sink::Memory => 0,
                Sink::File { written, .. } => written,
            }
    }

    #[optimize(size)]
    fn flush(&mut self) -> Result<()> {
        if let Sink::File { fd, written } = &mut self.sink {
            write_at(*fd, *written, &self.buffer)?;
            *written += self.buffer.len() as u64;
            self.buffer.clear();
        }
        Ok(())
    }

    #[inline(never)]
    pub(crate) fn append(&mut self, bytes: &[u8]) -> Result<()> {
        const BUFFER_LEN: usize = 256 * 1024;
        if self.buffer.len() + bytes.len() > BUFFER_LEN {
            self.flush()?;
        }
        match &mut self.sink {
            Sink::File { fd, written } if bytes.len() > BUFFER_LEN => {
                write_at(*fd, *written, bytes)?;
                *written += bytes.len() as u64;
            }
            _ => {
                self.buffer.try_reserve(bytes.len())?;
                self.buffer.extend_from_slice(bytes);
            }
        }
        Ok(())
    }

    #[optimize(size)]
    pub(crate) fn view(&mut self) -> Result<View<'_>> {
        self.flush()?;
        Ok(match &self.sink {
            Sink::Memory => View::Memory(&self.buffer),
            Sink::File { fd, written } => View::File {
                file: File::borrow(fd),
                start: 0,
                size: *written,
            },
        })
    }

    #[optimize(size)]
    pub(crate) fn overwrite(&mut self, offset: u64, bytes: &[u8]) -> Result<()> {
        self.flush()?;
        match self.sink {
            Sink::File { fd, .. } => write_at(fd, offset, bytes),
            Sink::Memory => {
                self.buffer[offset as usize..][..bytes.len()].copy_from_slice(bytes);
                Ok(())
            }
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

/// One frame however long the tarball is, with a checksum as gzip has one.
struct Zstd {
    stream: Box<ZstdStream>,
    compressed: Vec<u8>,
}

impl Zstd {
    fn start(level: u8, len: Option<u64>) -> Self {
        Self {
            stream: Box::new(ZstdStream::new(level.into(), len).with_checksum()),
            compressed: Vec::new(),
        }
    }

    fn write(&mut self, bytes: &[u8], output: &mut Output) -> Result<()> {
        self.compressed.clear();
        self.stream.write(bytes, &mut self.compressed)?;
        output.append(&self.compressed)
    }

    fn finish(mut self, output: &mut Output) -> Result<()> {
        self.compressed.clear();
        self.stream.finish(&mut self.compressed)?;
        output.append(&self.compressed)
    }
}

/// What goes around a tarball.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum TarCompression {
    Gzip(Level),
    /// With the level, which is 1 to 22.
    Zstd(u8),
}

#[expect(clippy::large_enum_variant, reason = "there is one for each archive")]
enum Layer {
    Plain,
    Gzip(Gzip),
    Zstd(Zstd),
}

impl Layer {
    fn start(compression: Option<TarCompression>, output: &mut Output) -> Result<Self> {
        Ok(match compression {
            None => Self::Plain,
            Some(TarCompression::Gzip(level)) => Self::Gzip(Gzip::start(level, output)?),
            Some(TarCompression::Zstd(level)) => Self::Zstd(Zstd::start(level, None)),
        })
    }

    fn write(&mut self, bytes: &[u8], output: &mut Output) -> Result<()> {
        match self {
            Self::Plain => output.append(bytes),
            Self::Gzip(gzip) => gzip.write(bytes, output),
            Self::Zstd(zstd) => zstd.write(bytes, output),
        }
    }

    fn finish(self, output: &mut Output) -> Result<()> {
        match self {
            Self::Plain => Ok(()),
            Self::Gzip(gzip) => gzip.finish(output),
            Self::Zstd(zstd) => zstd.finish(output),
        }
    }
}

#[optimize(size)]
fn write_tar(
    files: &[NewFile],
    compression: Option<TarCompression>,
    mut output: Output,
) -> Result<Output> {
    let mut layer = Layer::start(compression, &mut output)?;
    let failure = Cell::new(None);
    let put = |bytes: &[u8]| {
        let written = layer.write(bytes, &mut output);
        if let Err(error) = written {
            failure.set(Some(error));
        }
    };
    let mut writer = Writer::new(put, Names::for_host());
    let mut buffer = Vec::new();
    let mut add = |file: &NewFile| {
        let opened = file.open()?;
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
    layer.finish(&mut output)?;
    Ok(output)
}

#[derive(Clone, Copy)]
pub enum Recipe {
    Tar { compression: Option<TarCompression> },
    Zip(zip::Settings),
}

#[optimize(size)]
fn pack(files: Arc<[NewFile]>, recipe: Recipe, sink: Sink) -> Result<Output> {
    let buffer = Vec::new();
    let output = Output { sink, buffer };
    let mut output = match recipe {
        Recipe::Tar { compression } => write_tar(&files, compression, output)?,
        Recipe::Zip(settings) => zip::write(files, settings, output)?,
    };
    output.flush()?;
    Ok(output)
}

pub fn to_vec(files: Arc<[NewFile]>, recipe: Recipe) -> Result<Vec<u8>> {
    Ok(pack(files, recipe, Sink::Memory)?.buffer)
}

/// To a regular file that is empty, and open for reading too. Returns how long it is now.
pub fn to_file(files: Arc<[NewFile]>, recipe: Recipe, file: &File) -> Result<u64> {
    let (fd, written) = (file.fd(), 0);
    Ok(pack(files, recipe, Sink::File { fd, written })?.len())
}

/// A zstd frame around `tarball`, which is taken as it is.
#[optimize(size)]
fn wrap(tarball: &Input, level: u8, sink: Sink) -> Result<Output> {
    let (view, buffer) = (tarball.view(), Vec::new());
    let mut output = Output { sink, buffer };
    let mut zstd = Zstd::start(level, Some(view.size()));
    let (mut part, mut done) = (Vec::new(), 0);
    while done != view.size() {
        let bytes = view.read_up_to(done, PART_LEN as u64, &mut part)?;
        if bytes.is_empty() {
            return Err(Failure::ArchiveShrank);
        }
        zstd.write(bytes, &mut output)?;
        done += bytes.len() as u64;
    }
    zstd.finish(&mut output)?;
    output.flush()?;
    Ok(output)
}

pub fn wrap_to_vec(tarball: &Input, level: u8) -> Result<Vec<u8>> {
    Ok(wrap(tarball, level, Sink::Memory)?.buffer)
}

/// To a file like that of [`to_file`].
pub fn wrap_to_file(tarball: &Input, level: u8, file: &File) -> Result<u64> {
    let (fd, written) = (file.fd(), 0);
    Ok(wrap(tarball, level, Sink::File { fd, written })?.len())
}
