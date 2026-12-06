//! A zstd layer (RFC 8878) around a tarball. The codec itself is in `bun_zstd_decoder`.

use crate::error::{Error, Result};
use crate::gzip::Progress;
use bun_zstd_decoder::format::FRAME_MAGIC;
use bun_zstd_decoder::{Status, may_start_frame};

pub(crate) const MAGIC: [u8; 4] = FRAME_MAGIC.to_le_bytes();

/// Whether `data` starts with a zstd frame. A skippable frame in front is not one, as to GNU tar.
pub fn starts_like_frame(data: &[u8]) -> bool {
    data.starts_with(&MAGIC)
}

/// What one layer can make of an archive of `len` bytes, a block of 128 KiB of 4 bytes, but not less than 64 MiB.
pub fn most_output_of(len: usize) -> usize {
    len.saturating_mul(32768).max(64 * 1024 * 1024)
}

fn of_codec(error: bun_zstd_decoder::Error) -> Error {
    match error {
        bun_zstd_decoder::Error::MemoryAllocation => Error::Alloc(bun_alloc::AllocError),
        bun_zstd_decoder::Error::WindowTooLarge => Error::ZstdWindowTooLarge,
        _ => Error::ZstdDecompressionFailed,
    }
}

#[derive(Clone, Copy)]
enum State {
    /// With the start of a magic number that the input ended in.
    BetweenFrames {
        magic: [u8; MAGIC.len()],
        len: usize,
    },
    InFrame,
    Done,
    Failed(Error),
}

const NO_MAGIC: State = State::BetweenFrames {
    magic: [0; MAGIC.len()],
    len: 0,
};

/// Decompresses a sequence of zstd frames, skippable ones among them, with the same contract as [`crate::gzip::Decoder`].
pub struct Decoder {
    codec: bun_zstd_decoder::Decoder,
    state: State,
}

impl Decoder {
    pub fn new() -> Self {
        Self {
            codec: bun_zstd_decoder::Decoder::new(),
            state: NO_MAGIC,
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
            match step {
                Ok(None) => {}
                Ok(Some(progress)) => return Ok((pos, progress)),
                Err(error) => {
                    self.state = State::Failed(error);
                    out.truncate(before);
                    return Err(error);
                }
            }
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

            // What does not start a frame is not zstd, and is left alone.
            State::BetweenFrames { len: 0, .. } if input.len() >= MAGIC.len() => {
                self.state = if may_start_frame(input) {
                    State::InFrame
                } else {
                    State::Done
                };
                Ok(None)
            }
            State::BetweenFrames { mut magic, len } => {
                let take = MAGIC.len().saturating_sub(len).min(input.len());
                let end = len.saturating_add(take);
                if let (Some(dest), Some(src)) = (magic.get_mut(len..end), input.get(..take)) {
                    dest.copy_from_slice(src);
                }
                *used = take;
                if end < MAGIC.len() {
                    // A magic number that the input ends in the middle of is not one.
                    let (state, progress) = match eof {
                        true => (State::Done, Progress::Done),
                        false => (
                            State::BetweenFrames { magic, len: end },
                            Progress::NeedInput,
                        ),
                    };
                    self.state = state;
                    return Ok(Some(progress));
                }
                if !may_start_frame(&magic) {
                    self.state = State::Done;
                    return Ok(None);
                }
                // The codec keeps the start of a header until the rest is there.
                let (_, status) = self.codec.step_growing(&magic, out, 0);
                status.map_err(of_codec)?;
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
                if status.map_err(of_codec)? == Status::Complete {
                    self.state = NO_MAGIC;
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
