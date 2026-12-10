use core::cell::Cell;

use crate::{Error, Problem, append};

/// Where an archive is read from.
pub trait Source {
    type Error: From<Error>;

    /// How much of a long stream is worth reading at once.
    const MAX_READ: usize = 256 * 1024;

    fn size(&self) -> u64;

    /// Appends the `len` bytes at `offset` to `out`. [`Problem::UnexpectedEnd`] if there are fewer.
    fn read_into(&self, offset: u64, len: usize, out: &mut Vec<u8>) -> Result<(), Self::Error>;

    /// All of it, if that takes no reading.
    fn in_memory(&self) -> Option<&[u8]> {
        None
    }
}

fn part(bytes: &[u8], offset: u64, len: usize) -> Result<&[u8], Error> {
    let rest = usize::try_from(offset).ok().and_then(|at| bytes.get(at..));
    let part = rest.and_then(|rest| rest.get(..len));
    Ok(part.ok_or(Problem::UnexpectedEnd)?)
}

impl Source for [u8] {
    type Error = Error;

    fn size(&self) -> u64 {
        self.len() as u64
    }

    fn read_into(&self, offset: u64, len: usize, out: &mut Vec<u8>) -> Result<(), Error> {
        Ok(append(out, part(self, offset, len)?)?)
    }

    fn in_memory(&self) -> Option<&[u8]> {
        Some(self)
    }
}

/// What reads the headers is compiled once, for this one.
pub(crate) struct AnySource<'a> {
    pub(crate) size: u64,
    pub(crate) in_memory: Option<&'a [u8]>,
    pub(crate) read_into: &'a dyn Fn(u64, usize, &mut Vec<u8>) -> Result<(), Error>,
}

impl Source for AnySource<'_> {
    type Error = Error;

    /// What reads streams does not compile with it.
    const MAX_READ: usize = 0;

    fn size(&self) -> u64 {
        self.size
    }

    fn read_into(&self, offset: u64, len: usize, out: &mut Vec<u8>) -> Result<(), Error> {
        (self.read_into)(offset, len, out)
    }

    fn in_memory(&self) -> Option<&[u8]> {
        self.in_memory
    }
}

/// `run` has to give up at the first error in reading.
pub(crate) fn with_any<S: Source + ?Sized, T>(
    source: &S,
    run: impl FnOnce(&AnySource<'_>) -> Result<T, Error>,
) -> Result<T, S::Error> {
    let failure = Cell::new(None);
    let result = run(&AnySource {
        size: source.size(),
        in_memory: source.in_memory(),
        read_into: &|offset, len, out| {
            source.read_into(offset, len, out).map_err(|error| {
                failure.set(Some(error));
                Problem::UnexpectedEnd.into()
            })
        },
    });
    let failure = failure.take();
    debug_assert!(failure.is_some() <= result.is_err());
    result.map_err(|error| failure.unwrap_or_else(|| error.into()))
}

/// The `len` bytes at `offset`, in `buffer` unless they are in memory already.
pub(crate) fn read_at<'a, S: Source + ?Sized>(
    source: &'a S,
    offset: u64,
    len: usize,
    buffer: &'a mut Vec<u8>,
) -> Result<&'a [u8], S::Error> {
    if let Some(bytes) = source.in_memory() {
        return Ok(part(bytes, offset, len)?);
    }
    buffer.clear();
    source.read_into(offset, len, buffer)?;
    Ok(buffer)
}
