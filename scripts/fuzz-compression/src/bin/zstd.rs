//! All ways to encode. A model and the C library decode.
#![no_main]

use std::sync::LazyLock;

use bun_zstd::{Encoder, EndDirective, Error, Output, Spare, Status, compress_bound};
use fuzz_compression::allocator::{
    fill_new_memory, grant_all_below, place_new_memory, unguarded, with_allocations,
};
use fuzz_compression::zstd::model::{self, Dictionary, FRAME_MAGIC, Flaw};
use fuzz_compression::zstd::{Noise, fill_stack, frames, inputs, race_twice, reference};
use fuzz_compression::{Choices, dump, exact, fuzz, print_for_comparison, race};

fuzz!(run);

const FORMAT: u32 = 10;
const LEVEL: u32 = 100;
const WINDOW_LOG: u32 = 101;
const CONTENT_SIZE: u32 = 200;
const CHECKSUM: u32 = 201;
const DICTIONARY_ID: u32 = 202;
const WORKERS: u32 = 400;
/// With the number of values to try. Larger tables take too long.
const PARAMETERS: [(u32, usize); 24] = [
    (WINDOW_LOG, 20),
    (WINDOW_LOG, 29),
    (107, 11),
    (107, 11),
    (LEVEL, 25),
    (102, 23),
    (103, 23),
    (104, 32),
    (105, 9),
    (106, 1000),
    (130, 9000),
    (160, 4),
    (161, 21),
    (162, 200),
    (163, 10),
    (164, 27),
    (CONTENT_SIZE, 2),
    (CHECKSUM, 2),
    (DICTIONARY_ID, 2),
    (FORMAT, 3),
    (WORKERS, 4),
    (401, 3),
    (402, 11),
    (99, 2),
];

static MIN_LEVEL: LazyLock<Option<i32>> =
    LazyLock::new(|| Some(std::env::var("FUZZ_MIN_LEVEL").ok()?.parse().unwrap()));

struct Case<'a> {
    input: &'a [u8],
    dictionary: Option<Dictionary<'a>>,
    dictionary_bytes: &'a [u8],
    level: i32,
    /// For the first frame, and what changes for the second one.
    parameters: [Vec<(u32, i32)>; 2],
    seed: usize,
}

fn run(mut choices: Choices<'_>) {
    place_new_memory(0);
    let (way, seed, level) = (
        choices.byte(),
        choices.below(1 << 15),
        i32::from(choices.byte()),
    );
    let level = match level {
        _ if let Some(min) = *MIN_LEVEL => min + level % (23 - min),
        ..120 => 1 + level % 5,
        ..230 => 1 + level % 22,
        ..250 => 230 - level,
        _ => [i32::MIN, -131_072, -1000, 23, i32::MAX, -100][level as usize - 250],
    };
    let len_max = 1
        << choices.pick(&[
            11, 11, 11, 13, 13, 13, 15, 15, 15, 16, 17, 17, 18, 18, 20, 22,
        ]);
    let (mut parameters, dictionary, input) = unguarded(|| {
        let parameters = [7, 3].map(|most| {
            Vec::from_iter((0..choices.below(most)).map(|_| {
                let (key, count) = choices.pick(&PARAMETERS);
                let value = choices.below(count + 1);
                (
                    key,
                    if value < count && value % 128 != 127 {
                        value as i32
                    } else {
                        choices.pick(&[-1, 4096, 4097, 131_072, 131_073])
                    },
                )
            }))
        });
        let dictionary = if way % 4 == 0 {
            Vec::new()
        } else {
            frames::dictionary(&mut choices, len_max)
        };
        let parsed = Dictionary::new(&dictionary).unwrap_or(Dictionary::raw(&dictionary));
        let input = inputs::input(&mut choices, &parsed, len_max);
        (parameters, exact(&dictionary), input)
    });
    if cfg!(thread_sanitizer) {
        parameters[0].push((WORKERS, 2 + seed as i32 % 3));
    }
    dump(&[&input, &dictionary], &(way, level, &parameters));
    place_new_memory(seed as u64 % 8 / 7 * seed as u64);
    let case = Case {
        input: &exact(&input),
        dictionary: unguarded(|| Dictionary::new(&dictionary).ok()),
        dictionary_bytes: &dictionary,
        level,
        parameters,
        seed,
    };
    if *race::IS_ON {
        return case.racing();
    }
    let has_threads = case.parameters.iter().flatten().any(|it| it.0 == WORKERS);
    grant_all_below(if has_threads { 128 } else { 0 });
    let mut granted = if way / 4 % 16 == 15 {
        seed % 32
    } else {
        usize::MAX
    };
    if way % 64 == 7 {
        return case.erratic();
    }
    let encode = |spare, granted: &mut usize| match way % 4 {
        0 => case.at_once(spare, granted),
        _ => case.streamed(spare, granted),
    };
    fill_new_memory(0, 1 << 20);
    fill_stack(0);
    let first = encode(None, &mut { usize::MAX });
    if way >= 128 || granted != usize::MAX {
        fill_new_memory(1 + way % 128, 1 << 20);
        let spare = case.used_memory();
        fill_stack(way);
        let second = encode(Some(spare), &mut granted);
        assert!(second == first || granted == 0);
    }
    print_for_comparison(format_args!(
        "{:x} {:x}",
        reference::hash(&input),
        reference::hash(&first)
    ));
}

/// Returns the size of the window.
fn check(frame: &[u8], dictionary: &Dictionary<'_>, content: &[u8]) -> u64 {
    unguarded(|| {
        let decoded = model::decode(&mut frame.to_vec(), dictionary, content.len(), false);
        assert_eq!(
            (decoded.flaw, &decoded.frame_ends[..]),
            (None, &[frame.len()][..])
        );
        assert!(decoded.content == content);
        assert!(!decoded.exceeds_window && !decoded.is_unorthodox);
        decoded.largest_window
    })
}

impl Case<'_> {
    /// With tables that point at similar bytes, and at times with indices that are about to start over.
    fn used_memory(&self) -> Spare {
        static ZEROS: LazyLock<Vec<u8>> = LazyLock::new(|| vec![0; 16 << 20]);
        let (mut spare, mut noise, mut out) =
            (Spare::default(), Noise::new(self.seed + 1), Vec::new());
        if noise.below(16) == 0 {
            let zeros = &ZEROS[noise.below(3 * self.input.len() + (32 << 10)) % ZEROS.len()..];
            spare
                .compress(zeros, &mut Output::slice(&mut [0; 2048]), 1)
                .unwrap();
        }
        for _ in 0..1 + noise.below(2) {
            let (start, other) = (
                noise.len(16).min(self.input.len()),
                noise.below(14) as i32 - 1,
            );
            let level = noise.pick(&[self.level, other]);
            bun_zstd::compress_append_with(&mut spare, &mut out, &self.input[start..], level)
                .unwrap();
        }
        spare
    }

    /// Only what ends a frame is not copied first.
    fn racing(&self) {
        let (mut noise, mut out) = (
            Noise::new(self.seed),
            vec![0; compress_bound(self.input.len()).unwrap() + 99],
        );
        let start = noise.below(2) * noise.below(self.input.len() + 1) / 1024 * 1024;
        race_twice(self.input, noise.word(), |input| {
            out.fill(noise.word() as u8);
            let (mut encoder, mut room) = (Encoder::new(self.level), Output::slice(&mut out));
            encoder.load_dictionary(self.dictionary_bytes).unwrap();
            self.parameters[0]
                .iter()
                .for_each(|&(key, value)| _ = encoder.set_parameter(key, value));
            if start != 0 {
                _ = encoder.step(&self.input[..start], &mut room, EndDirective::Continue);
            }
            _ = encoder.step(&input[start..], &mut room, EndDirective::End);
            let written = room.written();
            drop(room);
            reference::hash(&out[..written])
        });
    }

    /// Asks for something else before it has got what it asked for, or for many frames.
    fn erratic(&self) {
        let (mut encoder, mut noise, mut rest) =
            (Encoder::new(self.level), Noise::new(self.seed), self.input);
        encoder.load_dictionary(self.dictionary_bytes).unwrap();
        self.parameters[0]
            .iter()
            .filter(|it| it.0 != FORMAT)
            .for_each(|&(key, value)| _ = encoder.set_parameter(key, value));
        let (logs, ends, mut all) = (
            [noise.below(19), noise.below(19)],
            noise.below(9),
            Vec::new(),
        );
        // It takes no more input, and may have been told of more than it got.
        let mut is_ending = false;
        let gives_up = |error, is_ending, all: &mut [u8]| {
            let Some(dictionary) = &self.dictionary else {
                return assert!(error == Error::DictionaryCorrupted && all.is_empty());
            };
            assert!(is_ending && matches!(error, Error::StageWrong | Error::SrcSizeWrong));
            let decoded = unguarded(|| model::decode(all, dictionary, self.input.len(), false));
            assert!(matches!(decoded.flaw, None | Some(Flaw::Truncated)));
            assert!(!decoded.exceeds_window && self.input.starts_with(&decoded.content));
        };
        for round in 0..noise.len(9) {
            let [len, room] = logs.map(|it| {
                if round == 0 {
                    rest.len() / 2
                } else {
                    noise.len(it)
                }
            });
            let directive = match noise.below(8) {
                it if it < ends => EndDirective::End,
                _ => noise.pick(&[EndDirective::Continue, EndDirective::Flush]),
            };
            let (piece, mut out) = (
                exact(&rest[..len.min(rest.len())]),
                Vec::with_capacity(room),
            );
            let (consumed, status) = encoder.step(
                &piece,
                &mut Output::spare_capacity(&mut out, room),
                directive,
            );
            if let Err(error) = status {
                return gives_up(error, is_ending, &mut all);
            }
            if directive == EndDirective::End {
                is_ending = status == Ok(Status::Pending);
            }
            unguarded(|| all.extend(&out));
            rest = &rest[consumed..];
        }
        if let Err(error) = encoder.compress_whole(&[], &mut all) {
            return gives_up(error, is_ending, &mut all);
        }
        encoder.compress_whole(rest, &mut all).unwrap();
        let dictionary = self.dictionary.as_ref().unwrap();
        let decoded = unguarded(|| model::decode(&mut all, dictionary, self.input.len(), false));
        assert!(decoded.flaw.is_none() && !decoded.exceeds_window && decoded.content == self.input);
    }

    fn at_once(&self, spare: Option<Spare>, granted: &mut usize) -> Vec<u8> {
        let (bound, mut noise) = (
            compress_bound(self.input.len()).unwrap(),
            Noise::new(self.seed),
        );
        assert_eq!(Some(bound), reference::compress_bound(self.input.len()));
        let mut out = vec![7; noise.below(3)];
        let start = out.len();
        let result = with_allocations(granted, || match spare {
            None => bun_zstd::compress_append(&mut out, self.input, self.level),
            Some(_) if self.seed % 5 == 0 => {
                bun_zstd::compress_append(&mut out, self.input, self.level)
            }
            Some(mut spare) if start == 0 => {
                bun_zstd::compress_append_with(&mut spare, &mut out, self.input, self.level)
            }
            Some(mut spare) => {
                let mut encoder = Encoder::new(self.level);
                encoder.swap_memory(&mut spare);
                encoder.compress_whole(self.input, &mut out)
            }
        });
        if result == Err(Error::MemoryAllocation) && *granted == 0 && out.len() == start {
            return out;
        }
        result.unwrap();
        check(&out[start..], &Dictionary::raw(&[]), self.input);
        let theirs = || {
            reference::Decoder::new(&[], true)
                .unwrap()
                .decompress(&out[start..], self.input.len())
        };
        assert!(unguarded(theirs).unwrap() == self.input);

        if noise.below(4) == 0 {
            let mut tight = vec![0; (out.len() + noise.len(10)).saturating_sub(noise.len(10))];
            let mut room = Output::slice(&mut tight);
            let (result, written) = (
                bun_zstd::compress(self.input, &mut room, self.level),
                room.written(),
            );
            drop(room);
            match result {
                Ok(()) => _ = check(&tight[..written], &Dictionary::raw(&[]), self.input),
                Err(error) => {
                    assert!((error, written) == (Error::DstSizeTooSmall, 0) && tight.len() < bound)
                }
            }
            out.extend(&tight[..written]);
        }
        out
    }

    fn streamed(&self, spare: Option<Spare>, granted: &mut usize) -> Vec<u8> {
        let (mut encoder, mut noise, mut all) = (
            Box::new(Encoder::new(self.level)),
            Noise::new(self.seed),
            Vec::new(),
        );
        let (is_first_run, mut spare) = (spare.is_none(), spare.unwrap_or_default());
        encoder.swap_memory(&mut spare);
        if let Err(error) =
            with_allocations(granted, || encoder.load_dictionary(self.dictionary_bytes))
        {
            assert_eq!((error, *granted), (Error::MemoryAllocation, 0));
            return all;
        }
        let mut values = [0; 403];
        [
            values[CONTENT_SIZE as usize],
            values[DICTIONARY_ID as usize],
        ] = [1; 2];
        let (first, second) = self
            .input
            .split_at(noise.below(2) * noise.below(self.input.len() + 1));
        for (parameters, content) in self.parameters.iter().zip([second, first]) {
            for &(key, value) in parameters {
                let result = encoder.set_parameter(key, value);
                // The library is built without threads.
                if key < WORKERS && is_first_run {
                    assert_eq!(
                        result.map_err(|it| it as u8),
                        reference::Encoder::default().set_parameter(key, value)
                    );
                }
                values[key as usize] = result.map_or(values[key as usize], |()| value);
            }
            if !is_first_run && self.seed % 4 == 0 {
                let directive = if self.seed % 8 == 0 {
                    EndDirective::Flush
                } else {
                    EndDirective::End
                };
                _ = encoder.step(
                    &content[content.len() / 2..],
                    &mut Output::slice(&mut [0; 99]),
                    directive,
                );
                encoder.reset_session();
            }
            let pledged = match noise.below(16) {
                0 => Some(content.len() + 1 + noise.len(40)),
                1 => Some(noise.below(content.len() + 1)),
                2..6 => Some(content.len()),
                _ => None,
            };
            encoder
                .set_pledged_len(pledged.map(|it| it as u64))
                .unwrap();
            let mut pieces = Noise::new(noise.below(1 << 20));
            match self.frame(
                &mut encoder,
                content,
                pledged,
                &values,
                &mut pieces,
                granted,
            ) {
                Ok(frame) => unguarded(|| all.extend(frame)),
                Err(error) => {
                    match error {
                        Error::MemoryAllocation => assert!(*granted == 0),
                        Error::SrcSizeWrong => {
                            assert!(pledged.is_some_and(|it| it != content.len()))
                        }
                        Error::DictionaryCorrupted => assert!(self.dictionary.is_none()),
                        error => panic!("{error:?}"),
                    }
                    let again =
                        encoder.step(content, &mut Output::slice(&mut [0; 99]), EndDirective::End);
                    assert_eq!(again, (0, Err(error)));
                    assert_eq!(
                        [
                            encoder.set_parameter(LEVEL, 1),
                            encoder.load_dictionary(&[])
                        ],
                        [Err(error); 2]
                    );
                    encoder.reset_session();
                }
            }
            if first.is_empty() {
                break;
            }
        }
        encoder.swap_memory(&mut spare);
        all
    }

    fn frame(
        &self,
        encoder: &mut Encoder,
        content: &[u8],
        mut pledged: Option<usize>,
        values: &[i32],
        noise: &mut Noise,
        granted: &mut usize,
    ) -> Result<Vec<u8>, Error> {
        let (input_log, output_log, flushes) = (
            noise.below(24),
            noise.below(24),
            noise.pick(&[0, 0, 1, 4, 16]),
        );
        let (least, mut rooms) = (content.len() / 256 + 1, Noise::new(noise.below(99)));
        let mut frame = FRAME_MAGIC[..4 * values[FORMAT as usize] as usize].to_vec();
        let (mut rest, mut decoder, mut decoded, mut fed) = (content, None, Vec::new(), 0);
        for round in 0.. {
            let len = match noise.below(16) {
                0 => noise.len(4),
                1 => noise.len(9),
                _ => least + noise.below(1 << input_log),
            };
            let piece = exact(rest.split_off(..len.min(rest.len())).unwrap());
            let directive = match noise.below(16) {
                4.. if rest.is_empty() => EndDirective::End,
                it if it < flushes => EndDirective::Flush,
                _ => EndDirective::Continue,
            };
            if round == 0 && directive == EndDirective::End {
                pledged = Some(content.len());
            }
            let mut left = &piece[..];
            loop {
                let bound = compress_bound(left.len()).unwrap();
                let room = match rooms.below(16) {
                    0 => rooms.len(5),
                    1 => bound + rooms.below(3) - 1,
                    _ => least + rooms.below(1 << output_log).min(bound + (160 << 10)),
                };
                let (mut vec, is_slice) = (Vec::with_capacity(room), rooms.below(2));
                vec.resize(room * is_slice, 0);
                let mut out = if is_slice == 1 {
                    Output::slice(&mut vec)
                } else {
                    Output::spare_capacity(&mut vec, room)
                };
                let (consumed, status) =
                    with_allocations(granted, || encoder.step(left, &mut out, directive));
                let written = out.written();
                drop(out);
                let status = status.inspect_err(|_| assert!(consumed + written == 0))?;
                unguarded(|| frame.extend(&vec[..written]));
                left = &left[consumed..];
                if left.is_empty()
                    && (status == Status::Complete || directive == EndDirective::Continue)
                {
                    break;
                }
                assert!(status == Status::Pending && written == room);
            }
            if directive != EndDirective::End {
                assert_eq!(encoder.set_pledged_len(None), Err(Error::StageWrong));
            }
            if directive == EndDirective::Continue {
                continue;
            }
            let (so_far, before) = (&content[..content.len() - rest.len()], decoded.len());
            let decoder = decoder.get_or_insert_with(|| {
                let mut decoder = reference::Decoder::new(self.dictionary_bytes, false).unwrap();
                decoder.set_parameter(100, 31).unwrap();
                decoder
            });
            let result =
                unguarded(|| decoder.step(&frame[fed..], &mut decoded, so_far.len() - before + 1));
            assert_eq!(
                result,
                Ok((frame.len() - fed, directive == EndDirective::End))
            );
            assert!(decoded[before..] == so_far[before..]);
            fed = frame.len();
            if directive == EndDirective::End {
                break;
            }
        }
        let dictionary = self.dictionary.as_ref().unwrap();
        let (window, window_log) = (
            check(&frame, dictionary, content),
            values[WINDOW_LOG as usize],
        );
        assert!(window <= 1 << if window_log == 0 { 27 } else { window_log });
        assert!(pledged.is_none_or(|it| it == content.len()));
        let size = pledged.filter(|_| values[CONTENT_SIZE as usize] != 0);
        assert_eq!(
            reference::frame_content_size(&frame),
            size.map_or(u64::MAX, |it| it as u64)
        );
        assert_eq!(frame[4] & 4 != 0, values[CHECKSUM as usize] != 0);
        assert_eq!(
            frame[4] & 3 != 0,
            values[DICTIONARY_ID as usize] != 0 && dictionary.id != 0
        );
        Ok(frame)
    }
}
