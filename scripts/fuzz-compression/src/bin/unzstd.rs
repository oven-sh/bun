//! All ways to decode, against a model and the C library.
#![no_main]

use std::mem::MaybeUninit;

use bun_zstd::{Decoder, Error, Output, SpareTables, Status, StreamingDecoder, ZstdError};
use bun_zstd_decoder::{ContentSize, Dictionary, FrameLen};
use fuzz_compression::allocator::{
    fill_new_memory, largest_allocation, place_new_memory, renew, unguarded, with_allocations,
};
use fuzz_compression::zstd::model::{self, Decoded, Flaw};
use fuzz_compression::zstd::{Noise, fill_stack, frames, race_twice, reference};
use fuzz_compression::{Choices, dump, exact, fuzz, print_for_comparison, race};

fuzz!(run);

const WINDOW_LOG_MAX: u32 = 100;
const WINDOW_MAX_DEFAULT: u64 = (1 << 27) + 1;

struct Case<'a> {
    input: &'a [u8],
    dictionary: &'a [u8],
    expected: Decoded,
    /// About as much as the content can be.
    len_max: usize,
    spare: SpareTables,
    /// How many allocations are left.
    granted: usize,
    noise: Noise,
}

/// What the C library does not always notice.
fn may_slip_through(flaw: Flaw) -> bool {
    match flaw {
        // Its quick loops and those for two symbols at once do not check where a stream ends.
        Flaw::Surplus | Flaw::Shortage => true,
        // The bit position wraps around at the end of the input.
        Flaw::TruncatedCounts => true,
        // Only checked in a stream.
        Flaw::LongContentOfBlock => true,
        // Not checked in a stream, the latter if the last block is empty or there is a larger buffer.
        Flaw::EmptyBlock | Flaw::ContentSize => true,
        _ => false,
    }
}

fn run(mut choices: Choices<'_>) {
    place_new_memory(0);
    let (kind, ways, seed) = (choices.byte(), choices.byte(), choices.below(1 << 15));
    let granted = if kind % 16 == 15 {
        choices.below(12)
    } else {
        usize::MAX
    };
    let len_max = 1
        << choices.pick(&[
            13, 13, 13, 13, 13, 13, 15, 15, 15, 18, 18, 18, 18, 20, 22, 25,
        ]);
    let (input, dictionary, expected) = unguarded(|| {
        let mut dictionary = frames::dictionary(&mut choices, len_max);
        if !is_valid(&dictionary) {
            dictionary.clear();
        }
        let parsed = model::Dictionary::new(&dictionary).unwrap();
        let mut input = match kind {
            ..32 => choices.rest().to_vec(),
            _ => frames::frames(&mut choices, &parsed, len_max),
        };
        let expected = model::decode(&mut input, &parsed, 2 * len_max, kind % 16 != 0);
        (input, dictionary, expected)
    });
    dump(
        &[&input, &dictionary],
        &(expected.flaw, expected.content.len()),
    );
    place_new_memory(seed as u64 % 2 * seed as u64);
    fill_new_memory(seed as u8, expected.content.len() + (24 << 10));
    let mut case = Case {
        input: &exact(&input),
        dictionary: &exact(&dictionary),
        expected,
        len_max: 2 * len_max,
        spare: SpareTables::default(),
        granted,
        noise: Noise::new(seed),
    };
    if *race::IS_ON {
        return case.racing(ways);
    }
    case.headers();
    if case.expected.flaw == Some(Flaw::TooMuch) {
        return case.bomb();
    }
    for way in [ways % 16, ways / 16] {
        match way {
            0..3 => case.at_once_into_slice(),
            3..5 => case.at_once_into_vec(),
            5..9 => case.in_step_with_reference(),
            9..11 => case.growing(),
            11 => case.whole(),
            _ if !dictionary.is_empty() => case.with_prefix(),
            12 | 13 => case.body(),
            14 => case.allocated(),
            _ => case.frame_by_frame(),
        }
    }
}

fn is_valid(dictionary: &[u8]) -> bool {
    let (flaw, ours) = (
        model::Dictionary::new(dictionary).err(),
        Dictionary::new(&exact(dictionary)).err(),
    );
    assert_eq!(ours, flaw.map(|_| Error::DictionaryCorrupted), "{flaw:?}");
    let is_accepted = reference::Decoder::new(dictionary, false).is_ok();
    assert!(
        flaw.map_or(is_accepted, |it| !is_accepted || may_slip_through(it)),
        "{flaw:?}"
    );
    flaw.is_none()
}

impl Case<'_> {
    fn headers(&self) {
        let size = |size| match size {
            ContentSize::Known(size) => size,
            ContentSize::Unknown => u64::MAX,
            ContentSize::Invalid => u64::MAX - 1,
        };
        let total = reference::decompressed_size(self.input);
        assert_eq!(size(bun_zstd_decoder::decompressed_size(self.input)), total);
        assert_eq!(
            bun_zstd::declared_len(self.input),
            (total < u64::MAX - 1).then_some(total)
        );
        assert_eq!(
            size(bun_zstd_decoder::frame_content_size(self.input)),
            reference::frame_content_size(self.input)
        );
        let len = match bun_zstd_decoder::frame_len(self.input) {
            Ok(FrameLen::Complete(len)) => Ok(len),
            Ok(FrameLen::AtLeast(len)) if len > self.input.len() => Err(Error::SrcSizeWrong as u8),
            other => Err(other.unwrap_err() as u8),
        };
        assert_eq!(len, reference::frame_len(self.input));
        let is_garbage =
            self.expected.frame_ends.is_empty() && self.expected.flaw == Some(Flaw::Magic);
        assert_eq!(
            bun_zstd::may_start_frame(self.input),
            !is_garbage && !self.input.is_empty()
        );
    }

    fn racing(&mut self, way: u8) {
        let (room, seed, dictionary) = (
            self.room(),
            self.noise.word(),
            Dictionary::new(self.dictionary).unwrap(),
        );
        let (mut out, granted) = (Vec::with_capacity(room), self.granted);
        race_twice(self.input, seed, |mut input| {
            (self.noise, self.granted) = (Noise::new(seed as usize / 2), granted);
            let (mut decoder, mut input_len) = (self.decoders().0, self.piece_lens(input.len()));
            renew(out.spare_capacity_mut());
            let mut grown = Vec::new();
            match way % 4 {
                0 => {
                    _ = bun_zstd_decoder::decompress(
                        input,
                        &mut Output::spare_capacity(&mut out, room),
                        Some(&dictionary),
                    )
                }
                1 => _ = decoder.decompress_whole(input, &mut grown, room),
                2 if input.len() < 999 => {
                    grown = bun_zstd::decompress_alloc(input).unwrap_or_default()
                }
                _ => {
                    while !input.is_empty()
                        && out.len() < room
                        && let piece = &input[..input_len().min(input.len())]
                        && let (consumed, Ok(_)) =
                            decoder.step(piece, &mut Output::spare_capacity(&mut out, room / 3 + 1))
                    {
                        input = &input[consumed..];
                    }
                }
            }
            grown.append(&mut out);
            reference::hash(&grown)
        });
    }

    fn bomb(&mut self) {
        let ((mut decoder, _, window_max), max) = (self.decoders(), self.noise.below(self.len_max));
        let (mut out, mut rest, dictionary) = (
            Vec::new(),
            self.input,
            Dictionary::new(self.dictionary).unwrap(),
        );
        assert!(
            bun_zstd_decoder::decompress(
                rest,
                &mut Output::slice(&mut vec![0; max]),
                Some(&dictionary)
            )
            .is_err()
        );
        assert!(decoder.decompress_whole(rest, &mut out, max).is_none() && out.len() <= max);
        out.clear();
        decoder.reset_session();
        while let room @ 1.. = max - out.len()
            && let (consumed, Ok(_)) = decoder.step_growing(rest, &mut out, room)
            && consumed != rest.len()
        {
            rest = &rest[consumed..];
        }
        assert!(out.iter().zip(&self.expected.content).all(|(a, b)| a == b));
        let may_fail = self.expected.exceeds_window || self.expected.largest_window > window_max;
        assert!(out.len() >= max.min(self.expected.content.len()) || may_fail);
    }

    fn room(&mut self) -> usize {
        let (len, slack) = (
            self.expected.content.len(),
            self.noise.len(18) % self.len_max,
        );
        self.noise.pick(&[
            len,
            len + slack % 80,
            len + slack,
            len + self.len_max.min(1 << 18),
            len.saturating_sub(slack),
        ])
    }

    fn ran_out(&self, error: Option<Error>) -> bool {
        self.granted == 0 && error == Some(Error::MemoryAllocation)
    }

    fn compare_errors(&self, ours: Error, theirs: u8) {
        let flaw = self.expected.flaw;
        print_for_comparison(format_args!("{ours} {:?}", ours.name()));
        assert_eq!(ours.message(), reference::message(ours as u8));
        // It depends on which of its loops runs, and on the buffer that earlier frames left.
        let is_about_room = [ours as u8, theirs].contains(&(Error::DstSizeTooSmall as u8));
        let is_arbitrary = (flaw.is_some() && is_about_room) || self.expected.exceeds_window;
        assert!(
            ours as u8 == theirs || is_arbitrary || flaw.is_some_and(may_slip_through),
            "{flaw:?} {ours:?} {theirs}"
        );
    }

    fn check_at_once(&self, ours: Result<&[u8], Error>, room: usize) {
        if self.ran_out(ours.err()) {
            return;
        }
        let (flaw, content) = (self.expected.flaw, &self.expected.content[..]);
        assert!(
            ours.ok() == (flaw.is_none() && content.len() <= room).then_some(content),
            "{flaw:?} {:?}",
            ours.err()
        );
        let theirs = || {
            reference::Decoder::new(self.dictionary, false)
                .unwrap()
                .decompress(self.input, room)
        };
        match (ours, unguarded(theirs)) {
            (Ok(_), theirs) => assert!(theirs.as_deref() == Ok(content), "{:?}", theirs.err()),
            (Err(_), Ok(_)) => assert!(flaw.is_some_and(may_slip_through), "{flaw:?}"),
            (Err(ours), Err(theirs)) => self.compare_errors(ours, theirs),
        }
    }

    /// Beside the dictionary or not. All of it is visible, so nothing in it may depend on what memory held.
    fn at_once_into_slice(&mut self) {
        let (room, order) = (self.room(), self.noise.below(3));
        let [before, behind] = [1, 2].map(|it| if it == order { self.dictionary } else { &[] });
        let mut all = vec![0; before.len() + room + behind.len()];
        let (before, rest) = all.split_at_mut(before.len());
        let (slice, behind) = rest.split_at_mut(room);
        before.copy_from_slice(&self.dictionary[..before.len()]);
        behind.copy_from_slice(&self.dictionary[..behind.len()]);
        let dictionary = Dictionary::new([self.dictionary, before, behind][order]).unwrap();
        let mut hashes = [0; 2];
        for (round, hash) in hashes.iter_mut().enumerate() {
            slice.fill(0x55);
            fill_stack(0xFF * round as u8);
            let mut out = Output::slice(slice);
            let decode = || {
                bun_zstd_decoder::decompress_with(
                    &mut self.spare,
                    self.input,
                    &mut out,
                    Some(&dictionary),
                )
            };
            let result = with_allocations(&mut self.granted, decode);
            let written = out.written();
            drop(out);
            assert!(result.is_ok() || written == 0);
            self.check_at_once(result.map(|()| &slice[..written]), room);
            *hash = reference::hash(slice);
        }
        assert!(hashes[0] == hashes[1] || self.granted == 0);
        assert!(self.dictionary.starts_with(before) && self.dictionary.starts_with(behind));
    }

    fn vec(&mut self, spare: usize) -> Vec<u8> {
        let len = self.noise.below(2) * self.noise.len(12);
        let mut vec = Vec::with_capacity(len + spare);
        vec.resize(len, 0x33);
        vec
    }

    fn at_once_into_vec(&mut self) {
        let (room, slack) = (self.room(), self.noise.len(8));
        let mut vec = self.vec(room + slack);
        let (start, dictionary) = (vec.len(), Dictionary::new(self.dictionary).unwrap());
        let mut out = Output::spare_capacity(&mut vec, room);
        let decode = || bun_zstd_decoder::decompress(self.input, &mut out, Some(&dictionary));
        let result = with_allocations(&mut self.granted, decode);
        drop(out);
        assert!(
            vec[..start].iter().all(|&it| it == 0x33) && (result.is_ok() || vec.len() == start)
        );
        self.check_at_once(result.map(|()| &vec[start..]), room);
    }

    /// Returns the largest window that it accepts, too.
    fn decoders(&mut self) -> (Box<Decoder>, reference::Decoder, u64) {
        let (mut ours, mut theirs) = (
            Box::new(Decoder::new()),
            reference::Decoder::new(self.dictionary, false).unwrap(),
        );
        ours.swap_tables(&mut self.spare);
        if !self.dictionary.is_empty() {
            let result =
                with_allocations(&mut self.granted, || ours.load_dictionary(self.dictionary));
            assert!(
                result.is_ok()
                    || self.ran_out(result.err()) && ours.load_dictionary(self.dictionary).is_ok()
            );
        }
        let mut window_max = WINDOW_MAX_DEFAULT;
        if self.noise.below(4) == 0 {
            let (key, log) = (
                WINDOW_LOG_MAX + u32::from(self.noise.below(16) == 0),
                self.noise.below(34) as i32 - 1,
            );
            let log = self.noise.pick(&[
                log,
                (self.expected.largest_window | 1).ilog2() as i32 + log % 2,
            ]);
            let result = ours.set_parameter(key, log);
            assert_eq!(
                result.map_err(|it| it as u8),
                theirs.set_parameter(key, log)
            );
            if result.is_ok() {
                window_max = 1 << if log == 0 { 27 } else { log };
            }
        }
        (ours, theirs, window_max)
    }

    /// For so many bytes, and not too many steps.
    fn piece_lens(&mut self, total: usize) -> impl FnMut() -> usize + use<> {
        let (log, least, mut noise) = (
            self.noise.below(24),
            total / 128 + 1,
            Noise::new(self.noise.below(1 << 20)),
        );
        move || match (log, noise.below(16)) {
            (19.., _) => total + noise.len(8),
            (_, 0) | (18, ..14) => 0,
            (_, 1..4) => noise.len(5),
            _ => least + noise.below(1 << log),
        }
    }

    /// A stream came to `out` and `error`, or used up the input.
    fn check_stream(&self, out: &[u8], error: Option<Error>, is_complete: bool, window_max: u64) {
        let (expected, flaw) = (&self.expected, self.expected.flaw);
        assert!(expected.content.starts_with(out));
        let is_cut_off = matches!(flaw, Some(Flaw::Truncated | Flaw::SkippableLen));
        match error {
            None => {
                assert!(
                    out.len() == expected.content.len() && (flaw.is_none() || is_cut_off),
                    "{flaw:?}"
                );
                assert!(is_complete == flaw.is_none() || self.input.is_empty());
            }
            Some(Error::MemoryAllocation) => assert!(self.granted == 0),
            Some(Error::WindowTooLarge) if expected.largest_window > window_max => {}
            Some(Error::CorruptionDetected) if expected.exceeds_window => {}
            Some(error) => assert!(
                flaw.is_some() && !is_cut_off && error != Error::Internal,
                "{flaw:?} {error:?}"
            ),
        }
    }

    /// And once more after a reset.
    fn in_step_with_reference(&mut self) {
        let (mut ours, mut theirs, window_max) = self.decoders();
        for round in 0..1 + self.noise.below(2) {
            let (mut input_len, mut room) = (
                self.piece_lens(self.input.len()),
                self.piece_lens(self.expected.content.len()),
            );
            let steps_max = if round == 0 && self.noise.below(8) == 0 {
                self.noise.len(7)
            } else {
                usize::MAX
            };
            let (mut all, mut theirs_out) =
                unguarded(|| (Vec::with_capacity(self.expected.content.len()), Vec::new()));
            let (mut rest, mut is_in_step, mut is_complete) = (self.input, true, false);
            for _ in 0..steps_max {
                let (piece, room) = (exact(&rest[..input_len().min(rest.len())]), room());
                let (mut vec, is_slice) = (
                    Vec::with_capacity(room + self.noise.below(2) * 40),
                    self.noise.below(2),
                );
                vec.resize(room * is_slice, 0);
                let mut out = if is_slice == 1 {
                    Output::slice(&mut vec)
                } else {
                    Output::spare_capacity(&mut vec, room)
                };
                let (consumed, status) =
                    with_allocations(&mut self.granted, || ours.step(&piece, &mut out));
                let written = out.written();
                drop(out);
                unguarded(|| all.extend_from_slice(&vec[..written]));
                rest = &rest[consumed..];

                theirs_out.clear();
                is_in_step &= !self.ran_out(status.err());
                match (
                    status,
                    is_in_step.then(|| unguarded(|| theirs.step(&piece, &mut theirs_out, room))),
                ) {
                    (_, None) => {}
                    // The caller is to give up.
                    (Ok(_), Some(theirs))
                        if ours.idle_steps() >= 16 && (room == 0 || piece.is_empty()) =>
                    {
                        assert!(matches!(theirs, Err(80 | 82)));
                        is_in_step = false;
                    }
                    (Ok(status), Some(theirs)) => {
                        is_in_step = theirs == Ok((consumed, status == Status::Complete))
                            && theirs_out == vec[..written];
                        assert!(
                            is_in_step || self.expected.exceeds_window,
                            "{status:?} {consumed} {written} {theirs:?}"
                        );
                    }
                    (Err(ours), Some(Err(theirs))) => self.compare_errors(ours, theirs),
                    (Err(ours), Some(Ok(_))) => {
                        let flaw = self.expected.flaw;
                        assert!(
                            self.expected.exceeds_window || flaw.is_some_and(may_slip_through),
                            "{flaw:?} {ours:?}"
                        );
                    }
                }
                if consumed + written != 0 {
                    is_complete = status == Ok(Status::Complete);
                    assert!(!is_complete || self.is_end_of_frame(rest));
                }
                if status.is_err() || rest.is_empty() && (written < room || is_complete) {
                    self.check_stream(&all, status.err(), is_complete, window_max);
                    if let Err(error) = status {
                        assert_eq!(ours.step(rest, &mut Output::slice(&mut vec)), (0, status));
                        assert_eq!(ours.load_dictionary(&[]), Err(error));
                    } else if status == Ok(Status::Pending) {
                        assert_eq!(
                            ours.set_parameter(WINDOW_LOG_MAX, 10),
                            Err(Error::StageWrong)
                        );
                    }
                    break;
                }
            }
            assert!(self.expected.content.starts_with(&all));
            ours.reset_session();
            theirs.reset_session();
        }
        ours.swap_tables(&mut self.spare);
    }

    fn is_end_of_frame(&self, rest: &[u8]) -> bool {
        self.expected
            .frame_ends
            .contains(&(self.input.len() - rest.len()))
    }

    fn growing(&mut self) {
        let (mut ours, _, window_max) = self.decoders();
        let (mut input_len, mut room) = (
            self.piece_lens(self.input.len()),
            self.piece_lens(self.len_max),
        );
        let (capacity, no_limit) = (
            self.noise.below(2) * self.room(),
            self.noise.below(8) / 7 << 40,
        );
        let (mut out, loses_tables) = (self.vec(capacity), self.noise.below(16) == 0);
        let (start, mut rest, mut is_complete) = (out.len(), self.input, false);
        loop {
            let (piece, room, before) = (
                exact(&rest[..input_len().min(rest.len())]),
                room() + no_limit,
                out.len(),
            );
            let (consumed, status) = with_allocations(&mut self.granted, || {
                ours.step_growing(&piece, &mut out, room)
            });
            let written = out.len() - before;
            assert!(written <= room);
            rest = &rest[consumed..];
            if consumed + written != 0 {
                is_complete = status == Ok(Status::Complete);
                assert!(!is_complete || self.is_end_of_frame(rest));
            }
            if loses_tables
                && matches!(
                    status,
                    Err(Error::CorruptionDetected | Error::DictionaryCorrupted)
                )
            {
                return assert!(self.expected.content.starts_with(&out[start..]));
            }
            if status.is_err() || rest.is_empty() && (written < room || is_complete) {
                ours.swap_tables(&mut self.spare);
                assert!(
                    out.capacity()
                        <= 2 * (start + capacity + (17 << 20) + 9 * self.expected.content.len())
                );
                let needed = self
                    .expected
                    .largest_window
                    .min(reference::frame_content_size(self.input));
                let is_alone = self.expected.frame_ends == [self.input.len()];
                assert!(status.is_err() || !is_alone || capacity != 0 || needed <= window_max);
                return self.check_stream(&out[start..], status.err(), is_complete, window_max);
            }
            if loses_tables {
                ours.swap_tables(&mut self.spare);
            }
        }
    }

    fn whole(&mut self) {
        let (mut ours, _, window_max) = self.decoders();
        let (max, capacity) = (self.room(), self.noise.below(2) * self.room());
        let mut out = self.vec(capacity);
        let (start, expected) = (out.len(), &self.expected);
        let result = with_allocations(&mut self.granted, || {
            ours.decompress_whole(self.input, &mut out, max)
        });
        let is_fine = expected.flaw.is_none()
            && expected.content.len() <= max
            && expected.largest_window <= window_max;
        assert!(out.len() - start <= max);
        if result.is_none() {
            assert!(
                !is_fine || expected.exceeds_window || self.input.is_empty() || self.granted == 0
            );
            // It leaves nothing behind.
            let mut fresh = Box::new(Decoder::new());
            fresh.load_dictionary(self.dictionary).unwrap();
            ours.reset_session();
            let [a, b] = [ours, fresh].map(|mut it| {
                it.set_parameter(WINDOW_LOG_MAX, 20).unwrap();
                it.step(self.input, &mut Output::slice(&mut vec![0; max]))
            });
            return assert!(
                a.1.is_err() == b.1.is_err() || expected.exceeds_window && b.1.is_err()
            );
        }
        assert!(is_fine && out[start..] == expected.content);
        let (mut rest, mut little) = (self.input, vec![0; 1 + max / 64]);
        while expected.exceeds_window && !rest.is_empty() {
            let (consumed, status) = ours.step(rest, &mut Output::slice(&mut little));
            status.unwrap();
            rest = &rest[consumed..];
        }
    }

    fn check_allocated(
        &self,
        result: Result<Vec<u8>, ZstdError>,
        expected: &Decoded,
        may_fail: bool,
    ) {
        match result {
            Ok(out) => assert!(expected.flaw.is_none() && out == expected.content),
            Err(ZstdError::OutOfMemory) => assert!(self.granted == 0),
            Err(error) => assert!(expected.flaw.is_some() || may_fail, "{error:?}"),
        }
    }

    fn with_prefix(&mut self) {
        let prefix = model::Dictionary::raw(self.dictionary);
        let expected =
            unguarded(|| model::decode(&mut self.input.to_vec(), &prefix, 17 << 20, false));
        let decode = || bun_zstd::decompress_alloc_with_prefix(self.input, self.dictionary);
        largest_allocation();
        let result = with_allocations(&mut self.granted, decode);
        assert!(largest_allocation() <= 17 << 20);
        self.check_allocated(
            result,
            &expected,
            bun_zstd::declared_len(self.input).is_none_or(|it| it > 16 << 20),
        );
    }

    fn allocated(&mut self) {
        let window = self.expected.largest_window.min(WINDOW_MAX_DEFAULT) as usize;
        let decode = || match self.noise.below(4) {
            0 => bun_zstd::decompress_alloc(self.input),
            _ => bun_zstd::decompress_alloc_with(&mut self.spare, self.input),
        };
        largest_allocation();
        let result = with_allocations(&mut self.granted, decode);
        assert!(
            largest_allocation() <= window + 2 * ((17 << 20) + 9 * self.expected.content.len())
        );
        let may_fail =
            self.expected.exceeds_window || self.expected.largest_window > WINDOW_MAX_DEFAULT;
        self.check_allocated(result, &self.expected, may_fail);
    }

    /// As HTTP does.
    fn body(&mut self) {
        let (mut input_len, mut room) = (
            self.piece_lens(self.input.len()),
            self.piece_lens(self.len_max),
        );
        let (mut decoder, mut out, mut rest) =
            (Box::new(StreamingDecoder::new()), Vec::new(), self.input);
        let (mut all, [takes_output, ends_late]) =
            (Vec::new(), [2, 4].map(|it| self.noise.below(it) == 0));
        let result = loop {
            let piece = exact(&rest[..input_len().min(rest.len())]);
            let (max, is_done) = (
                out.len() + room(),
                piece.len() == rest.len() && (rest.is_empty() || !ends_late),
            );
            let result = with_allocations(&mut self.granted, || {
                decoder.decompress(&piece, &mut out, max, is_done)
            });
            assert!(out.len() <= max);
            rest = match result {
                Ok(consumed) => &rest[consumed..],
                Err(ZstdError::ShortRead) if !is_done => &rest[piece.len()..],
                Err(error) => break Err(error),
            };
            // It holds nothing back for which there is room.
            let len = out.len();
            assert!(
                len == max
                    || decoder.decompress(&[], &mut out, max, false) == Ok(0) && out.len() == len
            );
            assert!(len == max || piece.is_empty() || result.is_err() == decoder.is_inflating());
            let ready = self
                .expected
                .block_ends
                .iter()
                .rfind(|it| it[0] >= rest.len());
            assert!(len == max || ready.is_none_or(|it| it[1] <= all.len() + len));
            if is_done && rest.is_empty() && !decoder.is_inflating() {
                break Ok(());
            } else if takes_output {
                unguarded(|| all.append(&mut out));
            }
        };
        assert_eq!(
            decoder.decompress(rest, &mut Vec::new(), 9, true),
            Ok(rest.len())
        );
        unguarded(|| all.append(&mut out));
        assert!(self.expected.content.starts_with(&all));
        let may_fail =
            self.expected.exceeds_window || self.expected.largest_window > WINDOW_MAX_DEFAULT;
        self.check_allocated(result.map(|()| all), &self.expected, may_fail);
    }

    fn frame_by_frame(&mut self) {
        let (mut rest, mut content) = (self.input, &self.expected.content[..]);
        for &end in &self.expected.frame_ends {
            let frame;
            (frame, rest) = bun_zstd::split_first_frame(rest).unwrap();
            assert!(rest.len() == self.input.len() - end);
            let Some(size) = bun_zstd::decompressed_size(frame) else {
                return assert_eq!(reference::frame_content_size(frame), u64::MAX);
            };
            let mut out = vec![MaybeUninit::uninit(); size + usize::from(self.noise.below(8) == 0)];
            assert_eq!(
                bun_zstd::decompress_exact(&mut out, frame),
                out.len() == size
            );
            // SAFETY: it promises to initialize them.
            assert!(
                unsafe { out.assume_init_ref() }.starts_with(content.split_off(..size).unwrap())
            );
        }
        assert_eq!(
            bun_zstd::split_first_frame(rest).map(|it| it.0.len()),
            reference::frame_len(rest).ok()
        );
        assert_eq!(
            bun_zstd::decompress_exact(&mut Box::new_uninit_slice(content.len()), rest),
            rest.is_empty()
        );
    }
}
