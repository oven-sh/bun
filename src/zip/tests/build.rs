//! Archives that no writer would produce, and sources to read them from.

use std::cell::Cell;

use bun_zip::{Archive, Checksum, Error, Problem, Reader, Source};

use crate::kernels::crc32;

pub(crate) const LOCAL: &[u8] = b"PK\x03\x04";
pub(crate) const CENTRAL: &[u8] = b"PK\x01\x02";
pub(crate) const END: &[u8] = b"PK\x05\x06";
pub(crate) const END64: &[u8] = b"PK\x06\x06";
pub(crate) const LOCATOR: &[u8] = b"PK\x06\x07";
pub(crate) const WIDE: u32 = u32::MAX;
pub(crate) const GIB: u64 = 1 << 30;

pub(crate) const ENCRYPTED: u16 = 1;
pub(crate) const DEFERRED: u16 = 1 << 3;
pub(crate) const UTF8: u16 = 1 << 11;
pub(crate) const UNIX: u16 = 3 << 8 | 30;

macro_rules! bytes {
    ($($part:expr),* $(,)?) => {{
        let mut all = Vec::<u8>::new();
        $($crate::build::Part::append_to(&$part, &mut all);)*
        all
    }};
}
pub(crate) use bytes;

pub(crate) trait Part {
    fn append_to(&self, all: &mut Vec<u8>);
}

macro_rules! parts {
    ($($type:ty: $it:ident => $bytes:expr),*) => {$(
        impl Part for $type {
            fn append_to(&self, all: &mut Vec<u8>) {
                let $it = self;
                all.extend_from_slice($bytes);
            }
        }
    )*};
}
parts!(u8: it => &[*it], u16: it => &it.to_le_bytes(), u32: it => &it.to_le_bytes(), u64: it => &it.to_le_bytes());
parts!(&[u8]: it => it, Vec<u8>: it => it, &Vec<u8>: it => it, &str: it => it.as_bytes());

pub(crate) fn field(id: u16, body: &[u8]) -> Vec<u8> {
    bytes![id, body.len() as u16, body]
}

pub(crate) fn zip64(values: &[u64]) -> Vec<u8> {
    let body: Vec<u8> = values.iter().flat_map(|it| it.to_le_bytes()).collect();
    field(1, &body)
}

pub(crate) fn unicode_path(name: &[u8], path: &[u8]) -> Vec<u8> {
    field(0x7075, &bytes![1u8, crc32(name), path])
}

/// What both headers have.
#[derive(Clone)]
pub(crate) struct Fields {
    pub(crate) flags: u16,
    pub(crate) method: u16,
    pub(crate) time: u16,
    pub(crate) date: u16,
    pub(crate) crc32: u32,
    pub(crate) compressed_size: u32,
    pub(crate) size: u32,
    pub(crate) name: Vec<u8>,
    pub(crate) extra: Vec<u8>,
}

impl Part for Fields {
    fn append_to(&self, all: &mut Vec<u8>) {
        all.extend(bytes![10u16, self.flags, self.method, self.time, self.date]);
        all.extend(bytes![self.crc32, self.compressed_size, self.size]);
        all.extend(bytes![self.name.len() as u16, self.extra.len() as u16]);
    }
}

#[derive(Clone)]
pub(crate) struct Raw {
    pub(crate) local: Fields,
    pub(crate) central: Fields,
    pub(crate) made_by: u16,
    pub(crate) comment: Vec<u8>,
    pub(crate) disk: u16,
    pub(crate) attributes: u32,
    /// In the place of the right one.
    pub(crate) offset: Option<u32>,
    pub(crate) data: Vec<u8>,
}

impl Raw {
    pub(crate) fn stored(name: impl AsRef<[u8]>, data: impl AsRef<[u8]>) -> Self {
        let data = data.as_ref().to_vec();
        let fields = Fields {
            flags: 0,
            method: 0,
            time: 0,
            date: 0x21,
            crc32: crc32(&data),
            compressed_size: data.len() as u32,
            size: data.len() as u32,
            name: name.as_ref().to_vec(),
            extra: Vec::new(),
        };
        Self {
            local: fields.clone(),
            central: fields,
            made_by: UNIX,
            comment: Vec::new(),
            disk: 0,
            attributes: 0,
            offset: None,
            data,
        }
    }

    pub(crate) fn with(mut self, change: impl FnOnce(&mut Self)) -> Self {
        change(&mut self);
        self
    }

    pub(crate) fn both(mut self, change: impl Fn(&mut Fields)) -> Self {
        change(&mut self.local);
        change(&mut self.central);
        self
    }

    pub(crate) fn local_header(&self) -> Vec<u8> {
        bytes![LOCAL, self.local, self.local.name, self.local.extra]
    }

    pub(crate) fn central_header(&self, offset: usize) -> Vec<u8> {
        let (fields, offset) = (&self.central, self.offset.unwrap_or(offset as u32));
        let rest = bytes![self.comment.len() as u16, self.disk, 0u16, self.attributes];
        let variable = bytes![fields.name, fields.extra, self.comment];
        bytes![CENTRAL, self.made_by, *fields, rest, offset, variable]
    }
}

/// What is in front of the directory, and the directory, for entries that start at `offset`.
pub(crate) fn halves(entries: &[Raw], offset: usize) -> (Vec<u8>, Vec<u8>) {
    let (mut front, mut directory) = (Vec::new(), Vec::new());
    for entry in entries {
        directory.extend(entry.central_header(offset + front.len()));
        front.extend(bytes![entry.local_header(), entry.data]);
    }
    (front, directory)
}

pub(crate) fn end(count: u16, len: usize, offset: usize, comment: &[u8]) -> Vec<u8> {
    let fixed = bytes![END, 0u32, count, count, len as u32, offset as u32];
    bytes![fixed, comment.len() as u16, comment]
}

pub(crate) fn end64(count: u64, len: u64, offset: u64, extension: &[u8]) -> Vec<u8> {
    let start = bytes![END64, 44 + extension.len() as u64, UNIX, 45u16];
    bytes![start, 0u64, count, count, len, offset, extension]
}

pub(crate) fn locator(offset: u64) -> Vec<u8> {
    bytes![LOCATOR, 0u32, offset, 1u32]
}

/// With nothing but placeholders.
pub(crate) fn end_for_zip64() -> Vec<u8> {
    end(u16::MAX, WIDE as usize, WIDE as usize, b"")
}

pub(crate) fn archive(entries: &[Raw]) -> Vec<u8> {
    commented(entries, b"")
}

pub(crate) fn commented(entries: &[Raw], comment: &[u8]) -> Vec<u8> {
    let (front, directory) = halves(entries, 0);
    let end = end(entries.len() as u16, directory.len(), front.len(), comment);
    bytes![front, directory, end]
}

pub(crate) fn archive64(entries: &[Raw], extension: &[u8]) -> Vec<u8> {
    let (front, directory) = halves(entries, 0);
    let (offset, len) = (front.len() as u64, directory.len() as u64);
    let record = end64(entries.len() as u64, len, offset, extension);
    let locator = locator(offset + len);
    bytes![front, directory, record, locator, end_for_zip64()]
}

/// With `new` at `back` bytes from the end.
pub(crate) fn patched(bytes: &[u8], back: usize, new: impl Part + Copy) -> Vec<u8> {
    let (mut bytes, new) = (bytes.to_vec(), bytes![new]);
    let at = bytes.len() - back;
    bytes[at..at + new.len()].copy_from_slice(&new);
    bytes
}

/// Like a file: zeros but for `pieces`.
pub(crate) struct Sparse<const MAX_READ: usize = 4096> {
    pub(crate) size: u64,
    pub(crate) pieces: Vec<(u64, Vec<u8>)>,
    pub(crate) reads: Cell<usize>,
    pub(crate) bytes_read: Cell<usize>,
    /// How many reads succeed.
    pub(crate) lasts_for: usize,
}

#[derive(Debug, PartialEq)]
pub(crate) enum Failure {
    Zip(Error),
    Io,
}

impl From<Error> for Failure {
    fn from(error: Error) -> Self {
        Self::Zip(error)
    }
}

impl Failure {
    pub(crate) fn problem(self) -> Problem {
        match self {
            Self::Zip(error) => error.problem,
            Self::Io => panic!("failed to read"),
        }
    }
}

impl<const MAX_READ: usize> Sparse<MAX_READ> {
    /// It ends with the last piece.
    pub(crate) fn new(pieces: Vec<(u64, Vec<u8>)>) -> Self {
        let last = pieces.last().unwrap();
        Self {
            size: last.0 + last.1.len() as u64,
            pieces,
            reads: Cell::new(0),
            bytes_read: Cell::new(0),
            lasts_for: usize::MAX,
        }
    }

    pub(crate) fn of(bytes: &[u8]) -> Self {
        Self::new(vec![(0, bytes.to_vec())])
    }
}

impl<const MAX_READ: usize> Source for Sparse<MAX_READ> {
    type Error = Failure;
    const MAX_READ: usize = MAX_READ;

    fn size(&self) -> u64 {
        self.size
    }

    fn read_into(&self, offset: u64, len: usize, out: &mut Vec<u8>) -> Result<(), Failure> {
        if self.reads.replace(self.reads.get() + 1) == self.lasts_for {
            return Err(Failure::Io);
        }
        self.bytes_read.update(|it| it + len);
        let end = offset + len as u64;
        if end > self.size {
            return Err(Error::from(Problem::UnexpectedEnd).into());
        }
        let refused = |it| Error::from(Problem::from(it));
        out.try_reserve(len).map_err(refused)?;
        let start = out.len();
        out.resize(start + len, 0);
        for (at, piece) in &self.pieces {
            let (from, to) = (offset.max(*at), end.min(at + piece.len() as u64));
            if from < to {
                let piece = &piece[(from - at) as usize..(to - at) as usize];
                out[start + (from - offset) as usize..][..piece.len()].copy_from_slice(piece);
            }
        }
        Ok(())
    }
}

pub(crate) fn located<S: Source + ?Sized>(source: &S) -> Result<Archive, S::Error> {
    let mut archive = Archive::open(source)?;
    archive.locate(source, &|_| true)?;
    Ok(archive)
}

pub(crate) type Listing = Vec<(String, Result<Vec<u8>, Problem>)>;

fn list<S: Source + ?Sized>(
    source: &S,
    problem: fn(S::Error) -> Problem,
) -> Result<Listing, Problem> {
    let (archive, mut reader) = (located(source).map_err(problem)?, Reader::default());
    let entries = archive.entries().map(|entry| {
        let name = str::from_utf8(&entry.header.name().unwrap())
            .unwrap()
            .into();
        let contents = entry.contents().and_then(|contents| {
            let mut out = Vec::new();
            let read = reader.read_all(source, contents, Checksum::Verify, &mut out);
            read.map(|()| out).map_err(problem)
        });
        (name, contents)
    });
    Ok(entries.collect())
}

/// The same from memory and from a file.
#[track_caller]
pub(crate) fn read(bytes: &[u8]) -> Result<Listing, Problem> {
    let listing = list(bytes, |error| error.problem);
    assert!(listing == list(&<Sparse>::of(bytes), Failure::problem));
    listing
}

/// Of entries that are all readable.
#[track_caller]
pub(crate) fn names(bytes: &[u8]) -> Result<String, Problem> {
    let listing = read(bytes)?;
    assert!(listing.iter().all(|it| it.1.is_ok()), "{listing:?}");
    let names: Vec<String> = listing.into_iter().map(|it| it.0).collect();
    Ok(names.join(" "))
}

/// What became of the local header of the only entry.
#[track_caller]
pub(crate) fn verdict(entry: Raw) -> Result<(), Problem> {
    let archive = located(&archive(&[entry])[..]).unwrap();
    archive.entry(0).unwrap().contents().map(drop)
}

pub(crate) struct Random(pub(crate) u64);

impl Random {
    pub(crate) fn below(&mut self, end: usize) -> usize {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mixed = (self.0 ^ self.0 >> 32).wrapping_mul(0xd6e8_feb8_6659_fd93);
        let mixed = (mixed ^ mixed >> 32).wrapping_mul(0xd6e8_feb8_6659_fd93);
        (((mixed >> 32) * end as u64) >> 32) as usize
    }

    pub(crate) fn bytes(&mut self, len: usize) -> Vec<u8> {
        (0..len).map(|_| self.below(256) as u8).collect()
    }

    /// Words of very different frequency, none of which repeat for long.
    pub(crate) fn text(&mut self, len: usize) -> Vec<u8> {
        let words: Vec<Vec<u8>> = (0..3000).map(|at| self.bytes(2 + at % 9)).collect();
        let mut text = Vec::new();
        while text.len() < len {
            let most = 1 + self.below(words.len());
            text.extend(&words[self.below(most)]);
        }
        text.truncate(len);
        text
    }
}
