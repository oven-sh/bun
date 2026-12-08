#![no_main]

use bun_brotli::DecodeError::{BlockLength1, BlockLength2};
use bun_brotli::DecodeStatus::{self, Finished, NeedsInput, NeedsOutput};
use bun_brotli::{DecodeError, Decoder, Error, SpareTables, StreamingDecoder};
use bun_core::vec::append_with;
use fuzz_compression::allocator::{
    fill_new_memory_with, place_new_memory, unguarded, with_allocations,
};
use fuzz_compression::brotli::streams::{MadeUp, UNUSED_BYTE, make_up};
use fuzz_compression::brotli::{MAX_LEN, Pieces, Program, Random, print_hash, reference, texts};
use fuzz_compression::{Choices, dump, exact, fuzz, race};

fuzz!(run);

type Outcome = Result<DecodeStatus, i32>;

struct Options {
    source: u8,
    driver: u8,
    parameters: [u32; 2],
    dictionary_len: usize,
    allocations: usize,
    /// Of the vector to append to.
    len_and_room: [usize; 2],
    max: usize,
    inputs: Pieces,
    outputs: Pieces,
}

impl Options {
    fn new(choices: &mut Choices<'_>) -> Self {
        let [source, driver, flags] = [(); 3].map(|()| choices.byte());
        let mut len_if = |bit: u8, log| (flags >> bit & 1 != 0).then(|| choices.len(log));
        Self {
            source,
            driver,
            parameters: [u32::from(flags % 8 == 7), u32::from(flags % 8 != 1)],
            dictionary_len: len_if(3, MAX_LEN.ilog2() as usize - 3).unwrap_or(0),
            len_and_room: [len_if(4, 10).unwrap_or(0), len_if(5, 19).unwrap_or(0)],
            max: len_if(6, 21).map_or(usize::MAX, |it| it - 1),
            allocations: len_if(7, 7).map_or(usize::MAX, |it| it - 1),
            inputs: Pieces::new(choices),
            outputs: Pieces::new(choices),
        }
    }
}

fn run(mut choices: Choices<'_>) {
    if cfg!(racing_loads) {
        race::plan(choices.below(1 << 39) as u64);
    }
    place_new_memory(choices.byte().saturating_sub(128).into());
    fill_new_memory_with(UNUSED_BYTE);
    let streams = 1 + choices.byte() / 112;
    let all: Vec<_> = (0..streams)
        .map(|_| (Options::new(&mut choices), choices.len(10)))
        .collect();
    let (mut rest, mut spare) = (choices.rest(), SpareTables::default());
    for (index, (options, len)) in (1..).zip(all) {
        let len = if index == streams {
            rest.len()
        } else {
            rest.len().min(len)
        };
        decode(rest.split_off(..len).unwrap(), options, &mut spare);
    }
}

struct Case<'a> {
    stream: &'a MadeUp,
    dictionary: &'a [u8],
    options: Options,
    /// What the reference makes of all input at once, and how much it reads.
    expected: (Outcome, Vec<u8>, usize),
}

fn decode(program: &[u8], mut options: Options, spare: &mut SpareTables) {
    if options.driver % 4 == 3 {
        (options.dictionary_len, options.parameters) = (0, [0; 2]);
    }
    let is_sealed = *race::IS_ON && options.source % 4 == 2;
    let (dictionary, stream) = unguarded(|| {
        let mut random = Random(options.dictionary_len as u64);
        let dictionary: Vec<_> = (0..options.dictionary_len)
            .map(|_| random.below(128) as u8)
            .collect();
        let bytes = match options.source % 4 {
            0 => program.to_vec(),
            1 => compress(program),
            _ => {
                let stream = make_up(program, &dictionary, is_sealed);
                let last_commands = if is_sealed { stream.last_commands } else { 0 };
                return (
                    dictionary,
                    MadeUp {
                        last_commands,
                        ..stream
                    },
                );
            }
        };
        (
            dictionary,
            MadeUp {
                bytes,
                last_commands: 0,
            },
        )
    });
    let expected = unguarded(|| {
        let (mut rest, mut out) = (&stream.bytes[..], Vec::new());
        let outcome = reference::Decoder::new(&dictionary, options.parameters)
            .drain(&mut rest, &mut out, *MAX_LEN);
        (outcome, out, stream.bytes.len() - rest.len())
    });
    dump(
        &[&stream.bytes, &dictionary],
        &(
            options.source % 4,
            options.parameters,
            expected.0,
            expected.1.len(),
        ),
    );
    let dictionary = exact(&dictionary);
    let Some(mut decoder) = with_allocations(&mut options.allocations, || {
        Decoder::with_dictionary(&dictionary)
    }) else {
        return assert!(options.allocations == 0);
    };
    assert!(
        (0..)
            .zip(options.parameters)
            .all(|(key, value)| decoder.set_parameter(key, value))
    );
    assert!(!decoder.set_parameter(2, 0));
    decoder.swap_tables(spare);
    let mut case = Case {
        stream: &stream,
        dictionary: &dictionary,
        options,
        expected,
    };
    let out = match case.options.driver % 4 {
        0 => case.in_steps(&mut decoder, spare),
        1 => case
            .whole(&mut decoder)
            .unwrap_or_else(|| case.in_steps(&mut decoder, spare)),
        2 => case.appending(|input, out, max, _| drain(&mut decoder, input, out, max)),
        _ => {
            let mut body = StreamingDecoder::default();
            case.appending(|input, out, max, is_done| {
                read_body(&mut body, input, out, max, is_done)
            })
        }
    };
    decoder.swap_tables(spare);
    assert!(!is_sealed || !out.contains(&UNUSED_BYTE));
    print_hash(&out);
}

fn compress(program: &[u8]) -> Vec<u8> {
    let (mut program, mut text) = (Program(program), Vec::new());
    let [quality, window_bits, mode] = [
        program.byte() % 12,
        10 + program.byte() % 13,
        program.byte() % 3,
    ];
    while !program.0.is_empty() {
        texts::append_part(&mut program, &mut text, *MAX_LEN >> (2 + quality / 2));
    }
    reference::compress(quality, window_bits, mode, &text)
}

const OUT_OF_MEMORY: Outcome = Err(DecodeError::AllocRingBuffer1 as i32);
const ANY_ERROR: Outcome = Err(0);

fn outcome(result: Result<DecodeStatus, DecodeError>) -> Outcome {
    assert!(
        !result.is_err_and(|it| it.code().to_bytes()[4..] != *reference::error_name(it as i32))
    );
    match result {
        Err(error) if error.is_out_of_memory() => OUT_OF_MEMORY,
        _ => result.map_err(|error| error as i32),
    }
}

/// Which of the two depends on when output is flushed.
fn is_about_length(outcome: Outcome) -> bool {
    [BlockLength1, BlockLength2]
        .map(|it| Err(it as i32))
        .contains(&outcome)
}

/// As `DecompressionStream` does.
fn drain(decoder: &mut Decoder, input: &mut &[u8], out: &mut Vec<u8>, max: usize) -> Outcome {
    loop {
        let before = (input.len(), out.len());
        let status = outcome(decoder.decompress_appending(input, out, max))?;
        if status != NeedsOutput && !decoder.has_more_output() {
            return Ok(status);
        }
        if out.len() >= max {
            return Ok(NeedsOutput);
        }
        assert!(before != (input.len(), out.len()));
    }
}

/// As `fetch` does.
fn read_body(
    body: &mut StreamingDecoder,
    input: &mut &[u8],
    out: &mut Vec<u8>,
    max: usize,
    is_done: bool,
) -> Outcome {
    let is_full = out.len() >= max;
    let (read, outcome) = match body.decompress(input, out, max, is_done) {
        Ok(read) if is_full || body.is_inflating() => (read, Ok(NeedsOutput)),
        Ok(read) => (read, Ok(Finished)),
        Err(Error::ShortRead) => (input.len(), Ok(NeedsInput)),
        Err(error) => {
            assert!(
                !body.is_inflating()
                    && body.decompress(input, out, usize::MAX, false) == Err(error)
            );
            (
                0,
                if error == Error::OutOfMemory {
                    OUT_OF_MEMORY
                } else {
                    ANY_ERROR
                },
            )
        }
    };
    assert!(outcome != Ok(NeedsInput) || !is_done);
    assert!(outcome != Ok(NeedsOutput) || out.len() >= max);
    assert!(outcome != Ok(Finished) || body.decompress(input, out, 0, false) == Ok(input.len()));
    *input = &input[read..];
    outcome
}

impl Case<'_> {
    fn reference(&self) -> reference::Decoder<'_> {
        reference::Decoder::new(self.dictionary, self.options.parameters)
    }

    /// `input` starts at `offset` in the stream.
    fn call<T>(&mut self, input: &[u8], offset: usize, call: impl FnOnce() -> T) -> T {
        let changing = input.get(self.stream.last_commands.saturating_sub(offset)..);
        race::while_changing(changing.unwrap_or_default(), || {
            with_allocations(&mut self.options.allocations, call)
        })
    }

    fn vector(&self) -> Vec<u8> {
        let [len, room] = self.options.len_and_room;
        let mut out = Vec::with_capacity(len + room);
        out.resize(len, UNUSED_BYTE);
        out
    }

    /// The reference lets out the most if it gets one byte at a time, and all the room.
    fn check_start(&self, out: &[u8]) {
        if *race::IS_ON || self.expected.1.starts_with(out) {
            return;
        }
        let (mut reference, mut most) = (self.reference(), Vec::new());
        let step = if out.len() <= self.expected_end().1 {
            usize::MAX
        } else {
            1
        };
        let goes_on = |mut byte| {
            let room = out.len() - most.len();
            reference.step(&mut byte, &mut most, room) == Ok(NeedsInput) && most.len() < out.len()
        };
        unguarded(|| self.stream.bytes.chunks(step).all(goes_on));
        assert!(most == out, "{} {}", most.len(), out.len());
    }

    /// With how much it writes and reads, also beyond `MAX_LEN`, as far as a decoder may hold output back.
    fn expected_end(&self) -> (Outcome, usize, usize) {
        let (mut outcome, mut rest) = (self.expected.0, &self.stream.bytes[..]);
        if outcome != Ok(NeedsOutput) {
            return (outcome, self.expected.1.len(), self.expected.2);
        }
        let (mut reference, mut out, mut len) = (self.reference(), Vec::new(), 0);
        while outcome == Ok(NeedsOutput) && len <= *MAX_LEN + (1 << 30) {
            out.clear();
            outcome = unguarded(|| reference.drain(&mut rest, &mut out, 1 << 20));
            len += out.len();
        }
        (outcome, len, self.stream.bytes.len() - rest.len())
    }

    fn check_end(&self, outcome: Outcome, out: &[u8], read: usize) {
        assert!(outcome != Err(DecodeError::Unreachable as i32));
        self.check_start(out);
        if outcome == OUT_OF_MEMORY || *race::IS_ON {
            return assert!(outcome != OUT_OF_MEMORY || self.options.allocations == 0);
        }
        let (expected, expected_len, expected_read) = self.expected_end();
        match outcome {
            ANY_ERROR => assert!(
                expected.is_err() || expected == Ok(NeedsInput) && self.options.driver >= 64
            ),
            Err(_) => assert!(
                outcome == expected || [expected, outcome].map(is_about_length) == [true; 2],
                "{outcome:?}"
            ),
            Ok(_) => {
                assert_eq!((outcome, out.len()), (expected, expected_len));
                assert!(read == expected_read || self.options.driver % 4 == 3);
            }
        }
    }

    /// As the streams of `node:zlib` do. Each call does the same as the reference's.
    fn in_steps(&mut self, decoder: &mut Decoder, spare: &mut SpareTables) -> Vec<u8> {
        let (stream, dictionary) = (&self.stream.bytes[..], self.dictionary);
        let mut reference = reference::Decoder::new(dictionary, self.options.parameters);
        let (mut all, mut expected, mut read) = (Vec::new(), Vec::new(), 0);
        let last = 'all: loop {
            let left = stream.len() - read;
            let piece = exact(&stream[read..][..self.options.inputs.next(left).min(left)]);
            let (mut input, mut for_reference) = (&piece[..], &piece[..]);
            loop {
                let room = self
                    .options
                    .outputs
                    .next(self.expected.1.len().saturating_sub(all.len()) + 64);
                let (mut out, before) = (Vec::with_capacity(room), input);
                let step =
                    || append_with(&mut out, room, |out| decoder.decompress(&mut input, out));
                let result = outcome(self.call(before, read, step));
                read += before.len() - input.len();
                unguarded(|| all.extend_from_slice(&out));
                if !*race::IS_ON && result != OUT_OF_MEMORY {
                    let mut expected_result =
                        unguarded(|| reference.step(&mut for_reference, &mut expected, room));
                    // It also flushes when it has used up the input that it kept from the call before.
                    if result.is_err() && read != before.len() - input.len() {
                        expected.truncate(all.len());
                        if [expected_result, result]
                            == [Err(BlockLength1 as i32), Err(BlockLength2 as i32)]
                        {
                            expected_result = result;
                        }
                    }
                    assert_eq!((result, all.len()), (expected_result, expected.len()));
                    assert!(expected.ends_with(&out));
                    assert!(result.is_err() || input.len() == for_reference.len());
                    assert!(decoder.has_more_output() == reference.has_more_output());
                }
                assert!(result != Ok(NeedsInput) || input.is_empty());
                assert!(
                    result != Ok(NeedsOutput) || out.len() == room && decoder.has_more_output()
                );
                if self.options.driver >= 128 {
                    decoder.swap_tables(spare);
                }
                match result {
                    _ if all.len() > *MAX_LEN => return all,
                    Ok(NeedsInput | NeedsOutput) if decoder.has_more_output() => {}
                    Ok(NeedsInput) if read < stream.len() => break,
                    _ => break 'all result,
                }
            }
        };
        let (mut rest, mut out) = (&stream[read..], Vec::with_capacity(64));
        assert!(
            outcome(append_with(&mut out, 64, |out| decoder.decompress(&mut rest, out))) == last
        );
        assert!(out.is_empty() && rest.len() == stream.len() - read);
        assert!(last == Ok(NeedsInput) || !decoder.set_parameter(0, 0));
        assert!(
            read == 0 && last.is_ok() || decoder.decompress_whole(stream, &mut out, 9).is_none()
        );
        self.check_end(last, &all, read);
        all
    }

    fn whole(&mut self, decoder: &mut Decoder) -> Option<Vec<u8>> {
        let (input, mut out) = (exact(&self.stream.bytes), self.vector());
        let near = self
            .expected
            .1
            .len()
            .saturating_add_signed(isize::from(self.options.driver / 4 % 4) - 1);
        let max = if self.options.driver % 32 < 16 {
            near
        } else {
            self.options.max.min(*MAX_LEN)
        };
        let read = self.call(&input, 0, || {
            decoder.decompress_whole(&input, &mut out, max)
        });
        let (before, out) = out.split_at(self.options.len_and_room[0]);
        assert!(before.iter().all(|&it| it == UNUSED_BYTE));
        let Some(read) = read else {
            let fits = self.expected.0 == Ok(Finished) && self.expected.1.len() <= max;
            assert!(!fits || *race::IS_ON || self.options.allocations == 0);
            return None;
        };
        assert!(out.len() <= max);
        self.check_end(Ok(Finished), out, read);
        Some(unguarded(|| out.to_vec()))
    }

    fn appending(
        &mut self,
        mut append: impl FnMut(&mut &[u8], &mut Vec<u8>, usize, bool) -> Outcome,
    ) -> Vec<u8> {
        let (stream, mut out) = (&self.stream.bytes[..], self.vector());
        let (mut all, mut taken, mut read) = (Vec::new(), out.len(), 0);
        let mut max = self.options.max.min(taken + *MAX_LEN);
        let last = 'all: loop {
            let left = stream.len() - read;
            let piece = exact(&stream[read..][..self.options.inputs.next(left).min(left)]);
            let (mut input, is_done) =
                (&piece[..], piece.len() == left && self.options.driver >= 64);
            loop {
                let before = input;
                let result = self.call(before, read, || append(&mut input, &mut out, max, is_done));
                read += before.len() - input.len();
                assert!(out.len() <= max.max(taken));
                assert!(!all.is_empty() || out[..taken].iter().all(|&it| it == UNUSED_BYTE));
                unguarded(|| all.extend_from_slice(&out[taken..]));
                match self.options.driver / 4 % 4 {
                    0 => out.clear(),
                    1 => out = Vec::new(),
                    _ => {}
                }
                taken = out.len();
                if taken >= max || self.options.driver / 4 % 4 != 2 {
                    max = taken
                        + self
                            .options
                            .outputs
                            .next(self.expected.1.len().saturating_sub(all.len()) + 64);
                }
                match result {
                    _ if all.len() > *MAX_LEN => {
                        self.check_start(&all);
                        return all;
                    }
                    Ok(NeedsOutput) => {}
                    Ok(NeedsInput) if read < stream.len() => break,
                    _ => break 'all result,
                }
            }
        };
        assert!(all.ends_with(&out) || out.ends_with(&all));
        self.check_end(last, &all, read);
        all
    }
}
