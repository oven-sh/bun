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
