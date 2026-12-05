//! Decompresses an entry, to no more than its headers announce.

use core::sync::atomic::{AtomicU64, Ordering};

use bun_zlib::{Inflater, inflate};

use crate::cipher::{CODE_LEN, Cipher};
use crate::deflate64::{self, Deflate64};
use crate::format::{EMPTY_STREAM_LEN, LocalRecord, flag, method};
use crate::source::read_at;
use crate::{Encryption, Error, Kind, Problem, Source};

/// All it takes to read an entry.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Contents {
    pub method: u16,
    /// Those that are set in either header.
    pub flags: u16,
    pub crc32: u32,
    pub size: u64,
    /// The contents may be longer by a multiple of it.
    pub size_step: u64,
    pub compressed_size: u64,
    /// Where the compressed bytes are.
    pub offset: u64,
    /// What it adds to the compressed bytes is around them.
    pub encryption: Option<Encryption>,
}

/// How much the entries that are read can come to, all together.
pub struct Limit {
    left: AtomicU64,
    otherwise: Problem,
}

impl Limit {
    pub fn new(len: u64, otherwise: Problem) -> Self {
        Self {
            left: AtomicU64::new(len),
            otherwise,
        }
    }

    pub fn take(&self, len: u64) -> Result<(), Problem> {
        // It says nothing about other memory.
        let order = Ordering::Relaxed;
        let taken = (self.left).try_update(order, order, |left| left.checked_sub(len));
        taken.map(drop).map_err(|_| self.otherwise)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Checksum {
    Verify,
    Ignore,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Progress {
    /// What has been read so far may yet turn out to be damaged.
    More,
    Done,
}

#[derive(Clone, Copy)]
enum Codec {
    Store,
    Deflate,
    Deflate64,
    Zstd,
}

impl Contents {
    /// What can be told without a look at the compressed bytes.
    pub fn check(&self) -> Result<(), Problem> {
        self.codec().map(drop)
    }

    /// For another archive, in which an empty entry is written as all readers take it.
    pub fn for_copy(self) -> Self {
        let is_empty = (self.size, self.crc32) == (0, 0)
            && self.check().is_ok()
            && matches!(
                (self.method, self.compressed_size),
                (_, 0) | (method::STORE, ..=EMPTY_STREAM_LEN)
            );
        match is_empty {
            true => Self {
                method: method::STORE,
                compressed_size: 0,
                ..self
            },
            false => self,
        }
    }

    fn codec(&self) -> Result<Codec, Problem> {
        if self.flags & flag::ANY_ENCRYPTION != 0 {
            return Err(Problem::Encrypted);
        }
        if self.flags & flag::PATCH_DATA != 0 {
            return Err(Problem::PatchData);
        }
        let codec = match self.method {
            // .NET changes the method of an empty entry, and leaves the rest.
            method::STORE if self.size == 0 && self.compressed_size <= EMPTY_STREAM_LEN => {
                Codec::Deflate
            }
            method::STORE => Codec::Store,
            method::DEFLATE => Codec::Deflate,
            method::DEFLATE64 => Codec::Deflate64,
            method::ZSTD | method::ZSTD_DEPRECATED => Codec::Zstd,
            other => return Err(Problem::UnknownMethod(other)),
        };
        // Some writers leave out the stream for an empty file.
        Ok(match self.compressed_size {
            0 => Codec::Store,
            _ => codec,
        })
    }
}

struct Decoders {
    inflater: Inflater,
    deflate64: Option<Box<Deflate64>>,
    zstd: Option<bun_zstd::Decoder>,
}

/// `node:zlib` has other words for a wrong size in each case.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Pace {
    InPieces,
    AtOnce,
}

impl Pace {
    fn wrong_size(self, produced: u64, expected: u64) -> Problem {
        match self {
            Self::AtOnce => Problem::WrongSize { produced, expected },
            Self::InPieces if produced < expected => Problem::Truncated { produced, expected },
            Self::InPieces => Problem::InflatesBeyond(expected),
        }
    }
}

/// Compressed bytes of a source that does not have them in memory.
#[derive(Default)]
struct ReadAhead {
    bytes: Vec<u8>,
    consumed: usize,
    cipher: Option<Cipher>,
}

fn decrypt_from(start: usize, bytes: &mut [u8], cipher: &mut Option<Cipher>) {
    if let Some(cipher) = cipher {
        cipher.decrypt(bytes.split_at_mut(start).1);
    }
}

impl ReadAhead {
    /// With nothing held
    fn unlock<S: Source + ?Sized>(
        &mut self,
        source: &S,
        contents: &Contents,
        password: Option<&[u8]>,
    ) -> Result<(), S::Error> {
        let Some(encryption) = contents.encryption else {
            return Ok(());
        };
        let password = password.ok_or_else(|| Error::from(Problem::MissingPassword))?;
        let len = encryption.header_len();
        self.bytes.clear();
        self.consumed = 0;
        source.read_into(contents.offset - len as u64, len, &mut self.bytes)?;
        self.consumed = len;
        let cipher = Cipher::new(encryption, password, &mut self.bytes);
        self.cipher = Some(cipher.map_err(Error::from)?);
        Ok(())
    }

    /// At the end of the stream
    fn authenticate<S: Source + ?Sized>(
        &mut self,
        source: &S,
        position: &Position,
    ) -> Result<(), S::Error> {
        let Some(Cipher::Aes(counter)) = self.cipher.take() else {
            return Ok(());
        };
        let (contents, start) = (&position.contents, self.bytes.len());
        let read = position.consumed + (start - self.consumed) as u64;
        let len = (contents.compressed_size - read) as usize + CODE_LEN;
        source.read_into(contents.offset + read, len, &mut self.bytes)?;
        Ok((counter.finish(self.bytes.split_at(start).1)).map_err(Error::from)?)
    }

    /// Enough to get on with of the `left` bytes at `offset`, which is as far as they have been consumed.
    fn fill<'a, S: Source + ?Sized>(
        &'a mut self,
        source: &'a S,
        offset: u64,
        left: u64,
    ) -> Result<&'a [u8], S::Error> {
        const { assert!(deflate64::LOOKAHEAD <= S::MAX_READ) };
        if source.in_memory().is_some() && self.cipher.is_none() {
            return read_at(source, offset, left as usize, &mut self.bytes);
        }
        let held = self.bytes.len() - self.consumed;
        let len = (left - held as u64).min(S::MAX_READ as u64) as usize;
        if held < deflate64::LOOKAHEAD && len != 0 {
            self.bytes.drain(..core::mem::take(&mut self.consumed));
            source.read_into(offset + held as u64, len, &mut self.bytes)?;
            decrypt_from(held, &mut self.bytes, &mut self.cipher);
        }
        Ok(self.bytes.split_at(self.consumed).1)
    }

    fn consume(&mut self, len: usize) {
        self.consumed += len.min(self.bytes.len() - self.consumed);
    }
}

struct Position {
    contents: Contents,
    codec: Codec,
    checksum: Checksum,
    pace: Pace,
    consumed: u64,
    produced: u64,
    expected: u64,
    crc32: u32,
}

/// Reads one entry after the other, with the memory of the one before.
pub struct Reader<'a> {
    decoders: Decoders,
    ahead: ReadAhead,
    position: Option<Position>,
    password: Option<&'a [u8]>,
    limit: Option<&'a Limit>,
}

impl Default for Reader<'_> {
    fn default() -> Self {
        Self {
            decoders: Decoders {
                inflater: Inflater::new(inflate::Container::Raw),
                deflate64: None,
                zstd: None,
            },
            ahead: ReadAhead::default(),
            position: None,
            password: None,
            limit: None,
        }
    }
}

impl<'a> Reader<'a> {
    /// It takes from `limit` what is more than [`Contents::size`].
    pub fn new(password: Option<&'a [u8]>, limit: &'a Limit) -> Self {
        Self {
            password,
            limit: Some(limit),
            ..Self::default()
        }
    }

    /// As far as it can be told without a look at the compressed bytes. It ends the entry that is being read.
    pub fn check_password<S: Source + ?Sized>(
        &mut self,
        source: &S,
        contents: &Contents,
    ) -> Result<(), S::Error> {
        self.stop();
        self.ahead.unlock(source, contents, self.password)
    }

    fn stop(&mut self) {
        self.position = None;
        self.ahead.consume(usize::MAX);
        self.ahead.cipher = None;
    }

    pub fn start(&mut self, contents: Contents, checksum: Checksum) -> Result<(), Problem> {
        self.start_at(Pace::InPieces, contents, checksum)
    }

    fn start_at(
        &mut self,
        pace: Pace,
        contents: Contents,
        checksum: Checksum,
    ) -> Result<(), Problem> {
        self.stop();
        let codec = contents.codec()?;
        match codec {
            Codec::Store if contents.compressed_size != contents.size => {
                return Err(pace.wrong_size(contents.compressed_size, contents.size));
            }
            Codec::Store => {}
            Codec::Deflate => self.decoders.inflater.reset(),
            Codec::Deflate64 => self.decoders.deflate64 = Some(Deflate64::new()?),
            Codec::Zstd => (self.decoders.zstd)
                .get_or_insert_with(bun_zstd::Decoder::new)
                .reset_session(),
        }
        self.position = Some(Position {
            contents,
            codec,
            checksum: match contents.encryption {
                Some(Encryption::Aes { has_crc32, .. }) if !has_crc32 => Checksum::Ignore,
                _ => checksum,
            },
            pace,
            consumed: 0,
            produced: 0,
            expected: contents.size,
            crc32: 0,
        });
        Ok(())
    }

    /// Appends up to `max` bytes to `out`, or one more at a step, and at least one unless it is done. An error ends the entry.
    pub fn read<S: Source + ?Sized>(
        &mut self,
        source: &S,
        out: &mut Vec<u8>,
        max: usize,
    ) -> Result<Progress, S::Error> {
        const MAX_OVER_LIMIT: usize = 1 << 20;
        let Some(mut position) = self.position.take() else {
            return Ok(Progress::Done);
        };
        if self.ahead.cipher.is_none() {
            (self.ahead).unlock(source, &position.contents, self.password)?;
        }
        let end = out.len().saturating_add(max.max(1));
        let reserved = out.try_reserve_exact(position.room_for(max));
        reserved.map_err(|refused| Error::from(Problem::from(refused)))?;
        loop {
            let (start, missing) = (out.len(), position.expected - position.produced);
            let left = end.saturating_sub(start);
            let mut room = match missing {
                // One byte more tells that there is too much.
                _ if missing <= left as u64 => missing as usize + 1,
                _ if left == 0 => break,
                _ => left,
            };
            // Left to itself, `out` would grow to up to twice the size. Zstandard can know it better.
            if !matches!(position.codec, Codec::Zstd) {
                if out.capacity() - start <= inflate::SPARE_CAPACITY {
                    let reserved = out.try_reserve_exact(position.room_for(left));
                    reserved.map_err(|refused| Error::from(Problem::from(refused)))?;
                }
                room = room.min(out.capacity() - start - inflate::SPARE_CAPACITY + 1);
            }
            if position.produced > position.contents.size {
                room = room.min(MAX_OVER_LIMIT);
            }
            let (used, has_ended) =
                position.decode(&mut self.decoders, source, &mut self.ahead, out, room)?;
            let progress = position.advance(used, out.split_at(start).1, has_ended, self.limit);
            if progress.map_err(|it| position.error(it))? == Progress::Done {
                self.ahead.authenticate(source, &position)?;
                return Ok(Progress::Done);
            }
        }
        self.position = Some(position);
        Ok(Progress::More)
    }

    /// Appends all of an entry, or nothing.
    pub fn read_all<S: Source + ?Sized>(
        &mut self,
        source: &S,
        contents: Contents,
        checksum: Checksum,
        out: &mut Vec<u8>,
    ) -> Result<(), S::Error> {
        (self.start_at(Pace::AtOnce, contents, checksum)).map_err(Error::from)?;
        let start = out.len();
        let read = self.read(source, out, usize::MAX);
        read.map(drop).inspect_err(|_| out.truncate(start))
    }
}

impl Position {
    #[cold]
    fn error(&self, problem: Problem) -> Error {
        match (self.contents.encryption, problem.kind()) {
            // One in 128 gets past the check.
            (Some(Encryption::Traditional { .. }), Kind::CorruptEntry) => {
                Problem::DamagedOrWrongPassword.into()
            }
            _ => problem.into(),
        }
    }

    fn room_for(&self, max: usize) -> usize {
        /// A size that promises more is believed as it comes true.
        const PLAUSIBLE_RATIO: u64 = 16;
        let missing = self.expected - self.produced;
        let plausible = match missing / 8 <= self.produced {
            true => missing,
            false => (self.contents.compressed_size)
                .saturating_mul(PLAUSIBLE_RATIO)
                .max(self.produced),
        };
        (plausible.min(missing) as usize).min(max) + inflate::SPARE_CAPACITY
    }

    /// Returns how much it consumed, and whether that was the end of the stream.
    fn decode<S: Source + ?Sized>(
        &self,
        decoders: &mut Decoders,
        source: &S,
        ahead: &mut ReadAhead,
        out: &mut Vec<u8>,
        room: usize,
    ) -> Result<(usize, bool), S::Error> {
        let Contents {
            compressed_size,
            offset,
            ..
        } = self.contents;
        let (offset, left) = (offset + self.consumed, compressed_size - self.consumed);
        if let Codec::Store = self.codec {
            let (start, len) = (out.len(), left.min(room as u64) as usize);
            source.read_into(offset, len, out)?;
            decrypt_from(start, out, &mut ahead.cipher);
            return Ok((len, len as u64 == left));
        }

        let all = ahead.fill(source, offset, left)?;
        let (mut input, is_last) = (all, all.len() as u64 == left);
        let has_ended = match (self.codec, &mut decoders.deflate64, &mut decoders.zstd) {
            (Codec::Deflate64, Some(inflater), _) => {
                inflater.inflate(&mut input, is_last, out, room)
            }
            (Codec::Zstd, _, Some(decoder)) => {
                let (used, status) = decoder.step_growing(input, out, room);
                input = input.split_at(used).1;
                match status {
                    // Another frame may follow.
                    Ok(status) => Ok(status == bun_zstd::Status::Complete && used as u64 == left),
                    Err(bun_zstd::Error::MemoryAllocation) => Err(bun_alloc::AllocError.into()),
                    Err(error) => Err(Problem::Decompress(error)),
                }
            }
            _ => match decoders.inflater.inflate_to_vec(&mut input, out, room) {
                Ok(status) => Ok(status == inflate::Status::StreamEnd),
                Err(bun_zlib::Error::Alloc(refused)) => Err(refused.into()),
                Err(error) => Err(Problem::Inflate(error)),
            },
        };
        let used = all.len() - input.len();
        ahead.consume(used);
        Ok((used, has_ended.map_err(|it| self.error(it))?))
    }

    fn advance(
        &mut self,
        used: usize,
        new: &[u8],
        has_ended: bool,
        limit: Option<&Limit>,
    ) -> Result<Progress, Problem> {
        let size = self.contents.size;
        let too_long = match self.codec {
            Codec::Zstd => Problem::DecompressesBeyond(size),
            _ => Problem::InflatesBeyond(size),
        };
        let counted = self.produced.max(size);
        self.consumed += used as u64;
        self.produced += new.len() as u64;
        if self.produced > self.expected {
            self.expected += self.contents.size_step;
        }
        if self.produced > self.expected {
            return Err(too_long);
        }
        if let Some(limit) = limit.filter(|_| self.produced > counted) {
            limit.take(self.produced - counted)?;
        }
        if self.checksum == Checksum::Verify {
            self.crc32 = bun_highway::crc32(self.crc32, new);
        }

        if !has_ended {
            let is_stuck = used == 0 && new.is_empty();
            return (!is_stuck)
                .then_some(Progress::More)
                .ok_or(Problem::IncompleteStream);
        }
        // Some writers leave the checksum of zlib or of gzip there.
        if self.contents.compressed_size - self.consumed >= LocalRecord::LEN as u64 {
            return Err(Problem::DataBehindStream);
        }
        if self.produced != self.expected {
            return Err(match self.produced < size {
                true => self.pace.wrong_size(self.produced, size),
                false => too_long,
            });
        }
        if self.checksum == Checksum::Verify && self.crc32 != self.contents.crc32 {
            return Err(Problem::WrongCrc32);
        }
        Ok(Progress::Done)
    }
}
