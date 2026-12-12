//! A zstd layer (RFC 8878) around a tarball. The codec itself is in `bun_zstd_decoder`.

use crate::error::{Error, Result};
use crate::gzip::Progress;
use bun_zstd_decoder::Status;
use bun_zstd_decoder::format::FRAME_MAGIC;

pub(crate) const MAGIC: [u8; 4] = FRAME_MAGIC.to_le_bytes();
/// Of a frame that holds no data, as `pzstd` puts in front of each of its frames. The low 4 bits are free.
const SKIPPABLE_MAGIC: u32 = 0x184D_2A50;
const SKIPPABLE_HEADER_LEN: usize = 8;
/// How far the first frame with data is looked for: as much as the format of an archive is told by.
const LOOKAHEAD: usize = 512;
/// What a frame inside another layer may ask for, 8 MiB. Bun writes no more, and each layer holds its own.
const INNER_WINDOW_LOG_MAX: i32 = 23;
/// `ZSTD_d_windowLogMax`
const WINDOW_LOG_MAX_KEY: u32 = 100;

/// Whether `data` starts with a zstd frame, behind skippable frames or not.
pub fn starts_like_frame(data: &[u8]) -> bool {
    let mut rest = data.get(..LOOKAHEAD).unwrap_or(data);
    loop {
        let Some((&magic, behind)) = rest.split_first_chunk::<4>() else {
            return false;
        };
        if magic == MAGIC {
            return true;
        }
        let Some((&len, behind)) = behind.split_first_chunk::<4>() else {
            return false;
        };
        if u32::from_le_bytes(magic) & !0xf != SKIPPABLE_MAGIC {
            return false;
        }
        debug_assert_eq!(
            rest.len(),
            behind.len().saturating_add(SKIPPABLE_HEADER_LEN)
        );
        rest = behind
            .get(u32::from_le_bytes(len) as usize..)
            .unwrap_or_default();
    }
}

#[derive(Clone, Copy)]
enum State {
    BetweenFrames,
    InFrame,
    Done,
    Failed(Error),
}

/// Decompresses a sequence of zstd frames, skippable ones among them, with the same contract as [`crate::gzip::Decoder`].
/// Unlike gzip, what follows the last frame is an error, as it is to `zstd` and to libarchive.
pub struct Decoder {
    codec: bun_zstd_decoder::Decoder,
    state: State,
    is_inner: bool,
    /// What it has put out, and may. A block of 128 KiB takes 4 bytes, which is 32 times what gzip makes of them.
    made: usize,
    most: usize,
}

impl Decoder {
    /// For the archive as it is given. It puts out `most` bytes and no more.
    pub fn outermost(most: usize) -> Self {
        Self {
            codec: bun_zstd_decoder::Decoder::new(),
            state: State::BetweenFrames,
            is_inner: false,
            made: 0,
            most,
        }
    }

    /// For what another layer puts out. The reader counts the output of these layers together.
    pub fn inner() -> Self {
        let mut this = Self::outermost(usize::MAX);
        // It only refuses this in the middle of a frame.
        let _ = (this.codec).set_parameter(WINDOW_LOG_MAX_KEY, INNER_WINDOW_LOG_MAX);
        this.is_inner = true;
        this
    }

    fn of_codec(&self, error: bun_zstd_decoder::Error) -> Error {
        match error {
            bun_zstd_decoder::Error::MemoryAllocation => Error::Alloc(bun_alloc::AllocError),
            bun_zstd_decoder::Error::WindowTooLarge if self.is_inner => {
                Error::InnerZstdWindowTooLarge
            }
            bun_zstd_decoder::Error::WindowTooLarge => Error::ZstdWindowTooLarge,
            bun_zstd_decoder::Error::ChecksumWrong => Error::ZstdChecksumMismatch,
            _ => Error::ZstdDecompressionFailed,
        }
    }

    /// Fills `out` up to `limit` bytes. A call that fails appends nothing, and every later one fails too.
    pub fn decode(
        &mut self,
        input: &[u8],
        eof: bool,
        out: &mut Vec<u8>,
        limit: usize,
    ) -> Result<(usize, Progress)> {
        let before = out.len();
        let mut pos = 0usize;
        loop {
            let rest = input.get(pos..).unwrap_or_default();
            let mut used = 0usize;
            let step = self.step(rest, eof, out, limit, &mut used);
            pos = pos.saturating_add(used);
            let failure = match step {
                Ok(None) => continue,
                Ok(Some(progress)) => {
                    let produced = out.len().saturating_sub(before);
                    self.made = self.made.saturating_add(produced);
                    if self.made <= self.most {
                        return Ok((pos, progress));
                    }
                    Error::ZstdLayerTooLarge { limit: self.most }
                }
                Err(error) => error,
            };
            self.state = State::Failed(failure);
            out.truncate(before);
            return Err(failure);
        }
    }

    fn step(
        &mut self,
        input: &[u8],
        eof: bool,
        out: &mut Vec<u8>,
        limit: usize,
        used: &mut usize,
    ) -> Result<Option<Progress>> {
        match self.state {
            State::Failed(error) => Err(error),
            State::Done => Ok(Some(Progress::Done)),

            State::BetweenFrames if input.is_empty() => {
                if eof {
                    self.state = State::Done;
                    return Ok(Some(Progress::Done));
                }
                Ok(Some(Progress::NeedInput))
            }
            // The codec tells what does not start a frame, and keeps the start of a header until the rest is there.
            State::BetweenFrames => {
                self.state = State::InFrame;
                Ok(None)
            }

            State::InFrame => {
                let room = limit.saturating_sub(out.len());
                if room == 0 {
                    return Ok(Some(Progress::OutputFull));
                }
                let start = out.len();
                let (consumed, status) = self.codec.step_growing(input, out, room);
                *used = consumed;
                if status.map_err(|error| self.of_codec(error))? == Status::Complete {
                    self.state = State::BetweenFrames;
                    return Ok(None);
                }
                if out.len() >= limit {
                    return Ok(Some(Progress::OutputFull));
                }
                if consumed < input.len() {
                    // The codec takes all of its input unless the output is full.
                    return match consumed == 0 && out.len() == start {
                        true => Err(Error::ZstdDecompressionFailed),
                        false => Ok(None),
                    };
                }
                if eof {
                    return Err(Error::TruncatedZstd);
                }
                Ok(Some(Progress::NeedInput))
            }
        }
    }
}
