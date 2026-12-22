//! Qualities 0 to 9 look up one candidate for a position, and choose among the matches that overlap.

use std::sync::LazyLock;

use bun_highway::brotli_quick::{
    self, Compressor, Format, Input, MAX_META_BLOCK_SIZE, MAX_WORD_ADDRESS, MIN_BEFORE,
    PADDING_AFTER, PADDING_BEFORE, Ready, Settings, UNKNOWN_DISTANCES, Words, looks_binary,
};

use super::Operation;
use super::bit_stream::{MetaBlockKind, write_empty_last, write_header, write_uncompressed};
use super::bit_writer::BitWriter;
use super::params::Params;
use super::quick_words;
use crate::context::{ContextLut, ContextMode};
use crate::dictionary;
use crate::format::{DistanceParams, INITIAL_DISTANCES};
use crate::memory::{self, AllocError, Result};

static FORMAT: LazyLock<Format> = LazyLock::new(|| {
    let contexts = [ContextMode::Utf8, ContextMode::Signed].map(ContextLut::tables);
    let words = Words::shared(quick_words::fill);
    Format::new(words, &dictionary::WORDS, &contexts)
});

/// A meta-block of up to this size is stored as is.
const MAX_ALWAYS_STORED: usize = 2;
/// What `max_compressed_size` allows a header for.
const MIN_STORED: usize = 1 << 14;
/// Offsets have 31 bits.
const MAX_HISTORY: usize = 1 << 29;
/// What qualities 0 and 1 keep of the input so far.
const EAGER_HISTORY: usize = 1 << 12;
/// `Prepared::kShortest`
const SHORTEST_PREPARED_MATCH: usize = 12;
/// Streams of these sizes are not copied if they come in one piece.
const BORROWED_SIZES: core::ops::Range<usize> = 1 << 16..1 << 25;

/// For one position of the dictionary in three.
fn prepared_bits(params: &Params, dictionary_size: usize) -> u32 {
    if params.quality < 5 || dictionary_size < SHORTEST_PREPARED_MATCH {
        return 0;
    }
    let usable = dictionary_size.min(params.distance.max_distance);
    (usable / 2).bit_width().min(26)
}

/// `size` is that of the dictionary and of the stream, as far as it is known.
fn settings(params: &Params, dictionary_size: usize, size: usize, next: &[u8]) -> Settings {
    // The shortcuts need a window that is larger than what they look at in one step.
    let quality = params.quality.max(2 * u32::from(params.window_bits < 14));
    let history = size.min(params.max_backward_distance() + dictionary_size);
    let is_small = history < 8 << 10;
    let is_binary = size >= 600 && quality > 1 && looks_binary(&next[..next.len().min(1 << 20)]);
    let (table_count, max_bits) = match quality {
        _ if is_small => (1, 13),
        ..4 => (1, 15),
        4 | 5 => (1, 16),
        6 => (1, 17),
        7 => (if history > 30_000 { 2 } else { 1 }, 17),
        8 => (2, 18),
        _ => (if history > 50_000 { 3 } else { 2 }, 18),
    };
    // Short meta-blocks gain nothing from contexts, and the search is a small part of what they take.
    let is_short = next.len() < 8 << 10;
    let table_count = 3.min(table_count + u32::from(is_short && !is_small && quality > 4));
    let is_sparse = quality < 5
        && !is_short
        && !is_binary
        && dictionary_size == 0
        && params.window_bits > 14
        && history
            > if quality == 4 && next[0] == b'<' {
                50_000
            } else {
                32_000
            };
    let is_large = history > 200_000 && table_count == 1;
    let gram = 5 + u32::from(is_large)
        - u32::from(is_small)
        - u32::from(is_binary && (quality > 3 || is_large));
    let gram = gram - u32::from(is_short && table_count == 3 && !is_binary);
    // Zeros tell little about a place.
    let sample = next.iter().step_by((next.len() / 256) | 1);
    let is_thin = || sample.len() * 7 < 10 * sample.filter(|&&byte| byte == 0).count();
    let gram = if is_binary && quality > 4 && table_count == 1 && !is_small && is_thin() {
        7
    } else {
        gram
    };
    let growth = (history >> 23).bit_width() / 2;
    let growth = match quality {
        5 | 6 if dictionary_size > 0 => growth,
        2..=6 => growth.max((history >> 19).bit_width().min(19 - max_bits)),
        _ => growth,
    };
    let max_bits = max_bits + growth;
    let bits = (history - 1).bit_width().clamp(8, max_bits);
    let distances = match params.distance {
        given if given.postfix_bits + given.direct_codes != 0 || quality < 2 => [given; 3],
        _ => [u32::from(history > 100_000), 2, 0]
            .map(|postfix_bits| DistanceParams::new(postfix_bits, 0, params.large_window)),
    };
    let may_go_on = size > 2 * next.len();
    let reach = if may_go_on {
        params.max_backward_distance() + dictionary_size
    } else {
        history
    };
    let has_contexts = !params.disable_literal_context_modeling && (quality > 3 || is_sparse);
    let usual = Settings {
        table_bits: [bits.min(17 + max_bits.saturating_sub(18)), bits, bits],
        grams: [gram, gram + 6 - table_count, gram + 9],
        table_count,
        landmark_bits: match reach.bit_width() {
            bits if size >> 16 != 0 => bits.max(12) - 8,
            _ => 0,
        },
        seam_bits: if size < 6 << 10 || quality < 3 + u32::from(is_binary) {
            0
        } else {
            (bits - 4).min(13)
        },
        prepared_bits: prepared_bits(params, dictionary_size),
        radius: is_sparse.into(),
        few_matches: if quality < 5 { 64 } else { 8 },
        repeat_gain: match quality {
            3 | 4 if size < 600 => 32,
            ..5 => 0,
            5 => 10,
            _ => 32,
        },
        word_toll: match quality {
            _ if is_short => 32,
            ..7 => 400,
            _ => 120,
        },
        join_toll: match quality {
            ..4 => 24,
            4 => 12,
            _ => 6,
        },
        position_bits: (dictionary_size
            + (params.max_backward_distance() << u32::from(dictionary_size != 0)))
        .bit_width()
        .clamp(22, 30),
        max_backward: params.max_backward_distance() as u32,
        first_word: dictionary_size as u32 + 1,
        postfix_bits: distances.map(|it| it.postfix_bits),
        direct_codes: params.distance.direct_codes,
        distance_symbols: distances.map(|it| it.alphabet.size),
        distance_symbol_bits: distances.map(|it| it.alphabet.symbol_bits),
        max_trees: if has_contexts { 8 } else { 1 },
        min_insert: if quality > 4 || is_sparse {
            4 * u32::from(quality == 2)
        } else {
            12
        },
        haste: match quality {
            0 => 300,
            1 | 2 => 200,
            3 | 4 => 40,
            _ => 20,
        },
        max_size: if quality < 5 { 785 } else { 790 },
        shortcuts: u32::from(quality < 5) + u32::from(quality < 2),
    };
    if quality > 1 {
        return usual;
    }
    Settings {
        table_bits: [((history - 1).bit_width() - 1).clamp(8, 14 + quality); 3],
        grams: [
            4 + u32::from(history > 8 << 10) + u32::from(history > 50_000),
            5,
            8,
        ],
        radius: 3 - quality,
        landmark_bits: 0,
        seam_bits: 0,
        max_trees: 1,
        max_size: 780,
        ..usual
    }
}

#[derive(Default)]
pub(super) struct Spare {
    compressor: brotli_quick::Spare,
    window: Vec<u8>,
}

impl Spare {
    pub(super) fn size(&self) -> usize {
        self.compressor.size() + self.window.capacity()
    }
}

pub(super) struct Quick {
    compressor: Compressor,
    /// The recent input, after the dictionary, with padding at both ends.
    window: Vec<u8>,
    origin: usize,
    dictionary_end: usize,
    base: u64,
    dictionary_size: usize,
    stream_offset: u32,
    /// Up to which size of the stream the settings are good.
    configured_for: usize,
    /// Offsets in the window.
    processed: usize,
    written: usize,
    /// How much of what counts as written waits to be stored as is, along with what follows if that does not shrink either.
    deferred: usize,
    /// A stream that continues another one does not know the context of its first two bytes, and stores them as is.
    bytes_without_context: Option<usize>,
}

impl Quick {
    pub(super) fn new(
        params: &Params,
        dictionary: &[u8],
        first_input: &[u8],
        spare: Spare,
    ) -> Result<Self> {
        let continues = params.stream_offset != 0;
        let distances = if continues {
            UNKNOWN_DISTANCES
        } else {
            INITIAL_DISTANCES
        };
        let past_window = params.distance.max_distance - params.max_backward_distance();
        // Much of the static dictionary is HTML.
        let is_markup = first_input.first() == Some(&b'<');
        let first_input = first_input.len();
        let tries_words = params.quality
            + u32::from(first_input < 2 << 10 || is_markup || params.window_bits < 13)
            + u32::from(first_input < 600)
            > 4
            && dictionary.len() + MAX_WORD_ADDRESS + 512 <= past_window;
        let usable = dictionary
            .len()
            .min(past_window - PADDING_BEFORE)
            .min(MAX_HISTORY);
        let start = PADDING_BEFORE + usable;
        let mut window = spare.window;
        if usable != 0 {
            window = memory::empty(start + first_input.min(params.block_size()) + PADDING_AFTER)?;
            window.extend([0; PADDING_BEFORE]);
            window.extend_from_slice(&dictionary[dictionary.len() - usable..]);
            window.extend([0; PADDING_AFTER]);
        }
        Ok(Self {
            compressor: Compressor::new(&FORMAT, distances, tries_words, spare.compressor),
            window,
            origin: PADDING_BEFORE,
            dictionary_end: if usable == 0 { 0 } else { start },
            base: (start as u64).wrapping_neg(),
            dictionary_size: dictionary.len(),
            stream_offset: params.stream_offset as u32,
            configured_for: 0,
            processed: start,
            written: start,
            deferred: 0,
            bytes_without_context: continues.then_some(2),
        })
    }

    pub(super) fn into_spare(mut self) -> Spare {
        self.window.clear();
        Spare {
            compressor: self.compressor.into_spare(),
            window: self.window,
        }
    }

    fn received(&self) -> usize {
        self.window.len().max(PADDING_BEFORE + PADDING_AFTER) - PADDING_AFTER
    }

    pub(super) fn unprocessed(&self) -> usize {
        self.received() - self.processed
    }

    pub(super) fn room_in_block(&self, params: &Params) -> usize {
        let room = params.block_size() - self.unprocessed();
        room.min(self.bytes_without_context.unwrap_or(room))
    }

    pub(super) fn waits(&self, params: &Params) -> bool {
        if params.is_eager() {
            self.unprocessed() == 0
        } else {
            self.room_in_block(params) != 0
        }
    }

    fn history(params: &Params) -> usize {
        let most = if params.is_eager() {
            params.block_size().min(EAGER_HISTORY)
        } else {
            MAX_HISTORY
        };
        most.min(1 << params.window_bits)
    }

    /// How far the window is filled before it moves.
    fn max_processed(&self, params: &Params) -> usize {
        let history = Self::history(params);
        if params.is_eager() {
            return PADDING_BEFORE + 2 * history;
        }
        self.origin.max(self.dictionary_end)
            + history
            + history.max(self.dictionary_end).clamp(1 << 17, MAX_HISTORY)
    }

    /// `input` fits in the block.
    pub(super) fn add_input(&mut self, params: &Params, input: &[u8]) -> Result<()> {
        if let Some(left) = &mut self.bytes_without_context {
            *left -= input.len();
        }
        let received = self.received();
        let needed = received + input.len() + PADDING_AFTER;
        if needed > self.window.capacity() {
            let capacity = if params.is_eager() {
                needed + received.min(self.max_processed(params).saturating_sub(received))
            } else if needed < params.block_size().min(1 << 16) {
                needed.max(2 * self.window.capacity())
            } else {
                self.max_processed(params) + params.block_size() + PADDING_AFTER
            };
            memory::try_reserve_total(&mut self.window, capacity)?;
        }
        memory::resize(&mut self.window, received, 0);
        memory::extend(&mut self.window, input);
        self.window.extend([0; PADDING_AFTER]);
        Ok(())
    }

    /// How much of the input is for `compress_borrowed`.
    pub(super) fn borrowed(&self, params: &Params, operation: Operation, size: usize) -> usize {
        let (is_last, least) = (operation == Operation::Finish, BORROWED_SIZES.start);
        if self.bytes_without_context.is_some() || self.unprocessed() != 0 {
            0
        } else if params.is_eager() {
            let is_long = (least..size).contains(&params.block_size());
            usize::from(is_long) * size.min(least.max(1 << params.window_bits))
        } else if is_last && self.window.is_empty() && BORROWED_SIZES.contains(&size) {
            size
        } else {
            0
        }
    }

    /// Between meta-blocks.
    pub(super) fn shrink(&mut self) {
        self.compressor.shrink();
    }

    /// On its own.
    pub(super) fn compress_borrowed(
        &mut self,
        params: &Params,
        input: &[u8],
        is_last: bool,
        writer: &mut BitWriter,
    ) -> Result<()> {
        let end = input.len();
        self.base = self.base.wrapping_add(self.processed as u64);
        [
            self.origin,
            self.processed,
            self.written,
            self.configured_for,
        ] = [0; 4];
        writer.try_reserve(end + (1 << 17))?;
        self.prepare(params, input, end, end)?;
        self.parse(input, end - PADDING_AFTER, writer)?;
        self.close(input, end, is_last, writer)?;
        self.compressor.pause();
        if !is_last {
            self.configured_for = 0;
            self.store_deferred(input, end, writer)?;
            self.base = (self.base + end as u64).wrapping_sub(PADDING_BEFORE as u64);
            [self.origin, self.processed, self.written] = [PADDING_BEFORE; 3];
            self.window.clear();
        }
        Ok(())
    }

    /// Processes the input, and writes the meta-blocks that are ready.
    pub(super) fn end_block(
        &mut self,
        params: &Params,
        operation: Operation,
        writer: &mut BitWriter,
    ) -> Result<()> {
        let is_last = operation == Operation::Finish;
        let has_context_now = self.bytes_without_context.take_if(|n| *n == 0).is_some();
        let end = self.received();
        let moves = end >= self.max_processed(params);
        let goes_on =
            operation == Operation::Process && !(params.is_eager() || has_context_now || moves);
        let mut window = core::mem::take(&mut self.window);
        if self.compressor.is_paused() && end - self.written <= MAX_ALWAYS_STORED {
            let is_compressible = false;
            self.write(
                &window,
                &Ready {
                    end,
                    is_compressible,
                },
                is_last,
                writer,
            )?;
        } else {
            let most = match self.processed - self.origin {
                _ if !params.is_eager() => 1 << 30,
                0 => end - self.origin,
                _ => (end - self.processed + Self::history(params)).next_power_of_two() / 2,
            };
            let size = (self.base.wrapping_add(end as u64)).min(most as u64) as usize;
            if size > self.configured_for && !self.compressor.is_paused() {
                self.close(&window, self.processed, false, writer)?;
                self.compressor.pause();
            }
            if self.compressor.is_paused() {
                let expected = match operation {
                    Operation::Finish => size,
                    _ if size <= self.configured_for => size,
                    _ if params.is_eager() && self.processed == self.origin => size,
                    _ if params.is_eager() => size.max((4 * size).min(Self::history(params))),
                    _ => params.size_hint.max(4 * size),
                };
                let limit = if goes_on { usize::MAX } else { end };
                self.prepare(params, &window, expected, limit)?;
            }
            self.parse(&window, end, writer)?;
            if !goes_on {
                self.close(&window, end, is_last, writer)?;
                self.compressor.pause();
                if operation == Operation::Flush {
                    self.compressor.shrink();
                }
            }
        }
        if !goes_on {
            self.store_deferred(&window, end, writer)?;
        }
        self.processed = end;
        if moves {
            let kept = match prepared_bits(params, self.dictionary_size) {
                0 => 0,
                _ => self.dictionary_end,
            };
            let dropped = end - Self::history(params) - PADDING_BEFORE - kept;
            window.copy_within(kept + dropped.., kept);
            window.truncate(window.len() - dropped);
            if kept == 0 {
                (self.origin, self.dictionary_end) = (0, 0);
            }
            self.base = self.base.wrapping_add(dropped as u64);
            self.processed -= dropped;
            self.written -= dropped;
        }
        self.window = window;
        Ok(())
    }

    fn input<'a>(&self, bytes: &'a [u8]) -> Input<'a> {
        Input {
            bytes,
            origin: self.origin,
            dictionary_end: self.dictionary_end,
            base: self.base,
            stream_offset: self.stream_offset,
        }
    }

    fn prepare(&mut self, params: &Params, bytes: &[u8], size: usize, limit: usize) -> Result<()> {
        let grows = size > self.configured_for;
        if grows {
            let next = &bytes[self.processed..bytes.len() - PADDING_AFTER];
            let known = size + self.dictionary_end;
            let settings = settings(params, self.dictionary_size, known, next);
            self.compressor
                .configure(&settings)
                .map_err(|_| AllocError)?;
            self.configured_for = if size > 200_000 { usize::MAX } else { size };
        }
        (self.compressor.resume(self.written, limit)).map_err(|_| AllocError)?;
        let first = self.origin.max(MIN_BEFORE);
        if grows && first < self.processed {
            let input = self.input(bytes);
            self.compressor.index(&input, first..self.processed);
        }
        Ok(())
    }

    fn parse(&mut self, bytes: &[u8], end: usize, writer: &mut BitWriter) -> Result<()> {
        loop {
            let stop = end.min(self.written + MAX_META_BLOCK_SIZE - PADDING_AFTER);
            if let Some(ready) = self.compressor.parse(&self.input(bytes), stop) {
                self.write(bytes, &ready, false, writer)?;
            } else if stop == end {
                return Ok(());
            } else {
                self.close(bytes, stop, false, writer)?;
            }
        }
    }

    fn close(
        &mut self,
        bytes: &[u8],
        end: usize,
        is_last: bool,
        writer: &mut BitWriter,
    ) -> Result<()> {
        loop {
            let ready = self.compressor.close(&self.input(bytes), end);
            self.write(bytes, &ready, is_last && ready.end == end, writer)?;
            if ready.end == end {
                return Ok(());
            }
        }
    }

    fn write(
        &mut self,
        bytes: &[u8],
        ready: &Ready,
        is_last: bool,
        writer: &mut BitWriter,
    ) -> Result<()> {
        let start = core::mem::replace(&mut self.written, ready.end);
        let length = ready.end - start;
        if ready.is_compressible {
            let kind = if is_last {
                MetaBlockKind::LastCompressed
            } else {
                MetaBlockKind::Compressed
            };
            let (position, deferred) = (writer.position(), self.deferred);
            self.store_deferred(bytes, start, writer)?;
            writer.try_reserve(self.compressor.max_written())?;
            write_header(writer, kind, length);
            let after_header = writer.position();
            writer.write_with(|buffer, at| self.compressor.write(length, buffer, at));
            if writer.position() != after_header
                && writer.position() - position <= 8 * (deferred + length)
            {
                if is_last {
                    writer.align();
                }
                return Ok(());
            }
            writer.rewind(position);
            self.deferred = deferred;
            self.compressor.forget_distances();
        }
        self.deferred += length;
        if is_last || self.deferred >= MIN_STORED {
            self.store_deferred(bytes, ready.end, writer)?;
        }
        if is_last {
            write_empty_last(writer);
        }
        Ok(())
    }

    fn store_deferred(&mut self, bytes: &[u8], end: usize, writer: &mut BitWriter) -> Result<()> {
        let length = core::mem::take(&mut self.deferred);
        if length != 0 {
            writer.try_reserve(length)?;
            write_uncompressed(writer, [&bytes[end - length..end], &[]]);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::super::params::Requested;
    use super::*;

    fn params(quality: i32, window_bits: u32, stream_offset: u32) -> Params {
        let mut requested = Requested::with_quality(quality);
        assert!(requested.set(2, window_bits) && requested.set(9, stream_offset));
        Params::new(&requested)
    }

    #[test]
    fn a_continued_stream_stays_in_the_window() {
        for (quality, bits) in (0..2).flat_map(|it| (10..=24).map(move |bits| (it, bits))) {
            let [first, next] = [0, 1].map(|it| settings(&params(quality, bits, it), 0, 500, &[0]));
            assert_eq!(first.max_backward, (1 << bits.max(18)) - 16);
            assert_eq!(next.max_backward, (1 << bits) - 16);
            assert!(next.radius == 0 || next.max_backward >= 1 << 13);
            assert_eq!(next.shortcuts == 2, next.radius != 0);
        }
    }

    #[test]
    fn what_shrinks_by_three_percent_is_compressed() {
        assert!((0..10).all(|it| settings(&params(it, 22, 0), 0, 500, &[0]).max_size > 776));
    }

    #[test]
    fn input_waits_from_quality_2() -> Result<()> {
        for quality in 0..10 {
            let params = params(quality, 22, 0);
            let mut quick = Quick::new(&params, &[], &[], Spare::default())?;
            assert!(quick.waits(&params));
            let borrowed = quick.borrowed(&params, Operation::Process, 5 << 20);
            assert_eq!(borrowed, if quality < 2 { 4 << 20 } else { 0 });
            quick.add_input(&params, &[0])?;
            assert_eq!(quick.waits(&params), quality > 1);
        }
        Ok(())
    }

    #[test]
    fn eager_streams_keep_little() -> Result<()> {
        for (bits, most) in [(10, 4 << 10), (22, 25 << 10)] {
            let params = params(1, bits, 0);
            let mut quick = Quick::new(&params, &[], &[], Spare::default())?;
            while quick.processed < quick.max_processed(&params) {
                quick.add_input(&params, &[0; 100])?;
                quick.processed = quick.received();
            }
            let size = quick.room_in_block(&params).min(16 << 10);
            quick.add_input(&params, &[0; 16 << 10][..size])?;
            assert!(quick.window.capacity() <= most);
        }
        Ok(())
    }
}
