//! Compresses a whole input at once, with the levels of libdeflate.

mod bit_writer;
mod block;
mod output;
mod wrapping;

use bun_core::round_trip::Written;
use bun_deflate::encoder::{
    AllowedCodes, Block, Effort, InputEnd, Method, Parser, Scratch, Window,
};
pub use bun_deflate::{Error, Result};
use bun_deflate::{copy_prefix, gzip};

use crate::deflate::{Container, round_trip};
use crate::format::{MAX_STORED_LEN, MAX_WINDOW_BITS};
use bit_writer::SLACK;
use block::Stream;
pub use output::Output;
use output::Sink;
use wrapping::{ZLIB_HEADER_LEN, gzip_header, gzip_trailer, zlib_header, zlib_trailer};

/// From 0, which only stores, to [`Level::MAX`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Level(u8);

impl Level {
    pub const STORE: Self = Self(0);
    pub const DEFAULT: Self = Self(6);
    pub const MAX: u8 = 12;

    pub fn new(level: i32) -> Option<Self> {
        let level = u8::try_from(level).ok()?;
        (level <= Self::MAX).then_some(Self(level))
    }
}

/// The last block may be shorter.
const MIN_BLOCK_LEN: usize = 5000;

/// An output length with which [`Compressor::compress`] succeeds.
pub fn compress_bound(input_len: usize, container: Container) -> usize {
    const { assert!(gzip::TRAILER_LEN <= SLACK) };
    let header_len = match container {
        Container::Raw => 0,
        Container::Zlib => ZLIB_HEADER_LEN,
        Container::Gzip => gzip::HEADER_LEN,
    };
    let blocks = input_len.div_ceil(MIN_BLOCK_LEN).max(1);
    input_len.saturating_add(header_len + 5 * blocks + SLACK)
}

/// The same for a raw stream at [`Level::STORE`], or a part of one, which ends with an empty block.
pub fn stored_bound(input_len: usize) -> usize {
    input_len.saturating_add(5 * (input_len / MAX_STORED_LEN + 2) + SLACK)
}

pub fn compress_to_vec(input: &[u8], container: Container, level: Level) -> Result<Vec<u8>> {
    let limit = compress_bound(input.len(), container);
    let mut vec = Vec::new();
    vec.try_reserve_exact(limit)?;
    let output = Output::Vec {
        vec: &mut vec,
        limit,
    };
    Compressor::default().compress(input, container, level, output)?;
    Ok(vec)
}

/// Memory that is kept from one input to the next.
#[derive(Default)]
pub struct Compressor {
    window: Window,
    parser: Parser,
    block: Block,
}

impl Compressor {
    /// Returns how many bytes it wrote. It may take up to 8 bytes more room than that.
    pub fn compress(
        &mut self,
        input: &[u8],
        container: Container,
        level: Level,
        output: Output<'_>,
    ) -> Result<usize> {
        self.write(input, container, level, output, Written::Whole)
    }

    /// The same for a raw stream that has not ended: more blocks can follow its last, empty one, whose 5 bytes [`compress_bound`] does not count.
    pub fn compress_part(
        &mut self,
        input: &[u8],
        level: Level,
        output: Output<'_>,
    ) -> Result<usize> {
        self.write(input, Container::Raw, level, output, Written::Flushed)
    }

    #[inline(never)]
    fn write(
        &mut self,
        input: &[u8],
        container: Container,
        Level(level): Level,
        output: Output<'_>,
        extent: Written,
    ) -> Result<usize> {
        bun_removable_features::removable_definition!(LibdeflateCompressor, Self::write);
        let mut sink = Sink::new(output);
        let mut wrap = |header: &[u8], trailer: &[u8]| {
            sink.write(0, header)?;
            let is_whole = extent == Written::Whole;
            let mut stream = Stream::new(&mut sink, header.len(), is_whole);
            self.deflate(level, input, &mut stream)?;
            if !is_whole {
                stream.write_stored(&[], false)?;
            }
            let end = stream.end();
            sink.write(end, trailer)?;
            Ok(end + trailer.len())
        };
        let written = match container {
            Container::Raw => wrap(&[], &[]),
            Container::Zlib => wrap(&zlib_header(level), &zlib_trailer(input)),
            Container::Gzip => wrap(&gzip_header(level), &gzip_trailer(input)),
        };
        if let Some(stream) = written.ok().and_then(|len| sink.bytes().get(..len)) {
            round_trip(container, MAX_WINDOW_BITS, &[]).check(input, stream, extent);
        }
        sink.finish(written.unwrap_or(0));
        written
    }

    fn deflate(&mut self, level: u8, input: &[u8], stream: &mut Stream<'_, '_>) -> Result<()> {
        // The higher the level, the more it is worth trying with very little.
        if level == 0 || input.len() <= usize::from(55 - 4 * level) {
            return stream.write_stored(input, true);
        }

        let effort = match level {
            1 => Effort::LowerInText,
            2..=4 => Effort::Low,
            5..=6 => Effort::Medium,
            7 => Effort::High,
            8..=9 => Effort::Highest,
            _ => Effort::Thorough(level - 9),
        };
        let min_len = if level == 1 { 4 } else { 3 };
        let method = Method::Matches { effort, min_len };
        let codes = AllowedCodes::FixedOrDynamic;
        let (window, block) = (&mut self.window, &mut self.block);
        window.size = 1 << 15;
        window.clear();
        block.clear();
        self.parser.clear();
        let parser = &mut self.parser;
        let (mut unread, mut unwritten) = (input, input);
        Scratch::lend(|scratch| {
            if Scratch::has_memory_for(method, input.len()) {
                scratch.lend_memory(window, parser, block);
                copy_prefix(window.extend(input.len()), input);
                let result =
                    match parser.parse(method, window, InputEnd::Reached, codes, scratch, block) {
                        Some(()) => stream.write_tokens(input, block, scratch, true),
                        None => Err(Error::InsufficientSpace),
                    };
                scratch.take_memory(window, parser, block);
                return result;
            }
            window.try_reserve(input.len())?;
            block.try_reserve(usize::MAX, input.len())?;
            parser.try_reserve(method, window)?;
            loop {
                let (wanted, read);
                if !window.has_room_for_batch() {
                    window.drop_what_is_too_far();
                }
                wanted = Parser::wanted(window);
                (read, unread) = unread.split_at(wanted.min(unread.len()));
                copy_prefix(window.extend(read.len()), read);
                let start = window.position;
                if start == window.end {
                    return stream.write_tokens(unwritten, block, scratch, true);
                }
                if block.has_room(window.lookahead()) {
                    let input_end = match unread {
                        [] => InputEnd::Reached,
                        _ => InputEnd::Ahead,
                    };
                    parser
                        .parse(method, window, input_end, codes, scratch, block)
                        .ok_or(Error::InsufficientSpace)?;
                    if !block.has_ended() {
                        continue;
                    }
                }
                let data;
                let len = (i64::from(start) - window.block_start) as usize;
                (data, unwritten) = unwritten.split_at(len.min(unwritten.len()));
                window.block_start = start.into();
                stream.write_tokens(data, block, scratch, false)?;
            }
        })?
    }
}
