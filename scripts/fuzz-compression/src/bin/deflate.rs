//! zlib inflates what `bun_zlib::Deflater` and `bun_zlib::one_shot` write, as soon as it is written.
#![no_main]
#![feature(core_io_borrowed_buf)]

use std::cell::RefCell;
use std::hash::{Hash, Hasher};

use bun_core::vec::BorrowedBuf;
use bun_deflate::free_spare_memory;
use bun_zlib::deflate::{self, Container, Flush, Level, Options, Status, Strategy};
use bun_zlib::one_shot::{self, Compressor, Output, compress_bound, compress_to_vec};
use bun_zlib::{Deflater, Error};
use fuzz_compression::allocator::{
    REFUSES, fill_new_memory, place_new_memory, unguarded, with_refusals,
};
use fuzz_compression::deflate::{data, near, threads, zlib};
use fuzz_compression::race::{self, Rhythm};
use fuzz_compression::{Choices, IS_COMPARED, Trace, dump, exact, fuzz, print_for_comparison};

fuzz!(run);

const MAX_INPUT: usize = 300_000;
const LENS: &[usize] = &[
    0, 6, 16, 100, 128, 256, 400, 512, 1024, 2048, 6656, 8192, 8480, 16384, 16960, 32768, 65535,
];
const FLUSHES: [Flush; 6] = [
    Flush::None,
    Flush::Block,
    Flush::Partial,
    Flush::Sync,
    Flush::Full,
    Flush::Finish,
];

thread_local! {
    static INFLATED: RefCell<Vec<u8>> = RefCell::new(vec![0; MAX_INPUT + 1]);
}

fn assert_inflates(mut stream: &[u8], window_bits: i32, dictionary: &[u8], expected: &[u8]) {
    INFLATED.with_borrow_mut(|out| {
        let mut reference = zlib::Inflater::new(window_bits).unwrap();
        if window_bits < 0 {
            reference.set_dictionary(dictionary);
        }
        let mut result = reference.inflate_strictly(&mut stream, out, 0);
        if result.0 == zlib::NEED_DICT {
            assert_eq!(reference.set_dictionary(dictionary), 0);
            result = reference.inflate_strictly(&mut stream, out, 0);
        }
        assert_eq!(
            (result, stream.len()),
            ((zlib::STREAM_END, expected.len()), 0)
        );
        assert!(out.starts_with(expected));
    });
}

/// For raw blocks, in which no match goes further back than the window.
fn strict_reference(window_bits: u8, dictionary: &[u8]) -> zlib::Inflater {
    let mut reference = zlib::Inflater::new(15).unwrap();
    reference.ignore_checksums();
    // 9 bits have to do for a peer that has 8.
    let header = zlib::header(
        if window_bits == 9 {
            8
        } else {
            window_bits.into()
        },
        dictionary,
    );
    if reference.inflate(&mut &header[..], &mut [], 0).0 == zlib::NEED_DICT {
        assert_eq!(reference.set_dictionary(dictionary), 0);
    }
    reference
}

#[derive(Clone, Copy, Debug)]
struct Call {
    thread: usize,
    kind: usize,
    input_len: usize,
    room: usize,
    flush: Flush,
    /// Although the last call has asked for the same again.
    changes_flush: bool,
    params: Option<(Level, Strategy)>,
    times: usize,
    before: u8,
    granted: usize,
    refusals: usize,
    race: Rhythm,
}

fn params(choices: &mut Choices<'_>) -> (Level, Strategy) {
    let (level, strategy) = (
        choices.below(11) as i32 - 1,
        choices.pick(&[0, 0, 0, 0, 1, 2, 3, 4]),
    );
    (level.try_into().unwrap(), strategy.try_into().unwrap())
}

impl Call {
    fn new(choices: &mut Choices<'_>) -> Self {
        let mut all_or_near = |log| match choices.below(3) {
            0 => usize::MAX,
            _ => near(choices, LENS, log),
        };
        let (input_len, room) = (all_or_near(16), all_or_near(16));
        Self {
            input_len,
            room,
            kind: choices.below(5),
            flush: FLUSHES[choices.pick(&[5, 0, 0, 0, 0, 0, 1, 2, 3, 3, 4])],
            changes_flush: choices.below(8) == 1,
            params: (choices.below(4) == 1).then(|| params(choices)),
            times: choices.len(6),
            thread: choices.below(threads::COUNT),
            before: choices.byte(),
            granted: choices.below(12),
            refusals: choices.pick(&[0, 0, 1, 2, 99]),
            race: Rhythm::new(choices),
        }
    }
}

struct Case {
    container: Container,
    options: Options,
    one_shot_level: Option<i32>,
    is_raced: bool,
    changes_threads: bool,
    refuses: bool,
    plays_twice: bool,
    dictionary: Vec<u8>,
    data: Vec<u8>,
    calls: Vec<Call>,
}

/// Leaves traces of another stream that is much like this one.
fn compress_another(case: &Case, how: u8) {
    let other = &case.data[case.data.len().min(how.into())..];
    let other = &other[..other.len().min(500 << (how % 6))];
    let level = i32::from(how % 9 + 1).try_into().unwrap();
    for _ in 0..1 + how % 5 / 4 * 9 {
        deflate::compress(
            other,
            &mut vec![],
            Container::Raw,
            Options {
                level,
                ..case.options
            },
        )
        .ok();
    }
}

struct Stream<'a> {
    input: &'a [u8],
    read: usize,
    out: Vec<u8>,
    reference: zlib::Inflater,
    /// Of the output and of the input.
    checked: [usize; 2],
}

impl<'a> Stream<'a> {
    fn new(case: &Case, deflater: &mut Deflater, input: &'a [u8]) -> Self {
        let (dictionary, refusals) = (exact(&case.dictionary), case.refuses.into());
        let set = with_refusals(case.calls[0].granted, refusals, || {
            deflater.set_dictionary(&dictionary)
        });
        let is_set = set.0.is_ok() || (set.1 && deflater.set_dictionary(&dictionary).is_ok());
        assert_eq!(is_set, case.container != Container::Gzip);
        assert!(dictionary.is_empty() || deflater.set_dictionary(&dictionary).is_err());
        let header_len = match case.container {
            Container::Raw => 0,
            Container::Zlib => zlib::header(15, &case.dictionary).len(),
            Container::Gzip => 10,
        };
        let dictionary = if is_set { &case.dictionary[..] } else { &[] };
        let reference = strict_reference(case.options.window_bits.max(9), dictionary);
        Self {
            input,
            read: 0,
            out: vec![],
            reference,
            checked: [header_len, 0],
        }
    }

    fn check(&mut self) {
        INFLATED.with_borrow_mut(|out| {
            let mut new = self.out.get(self.checked[0]..).unwrap_or_default();
            self.checked[0] += new.len();
            let (code, len) = self.reference.inflate_strictly(&mut new, out, 0);
            assert!(code != zlib::DATA_ERROR, "{}", self.reference.message());
            assert!(self.input[self.checked[1]..self.read].starts_with(&out[..len]));
            self.checked[1] += len;
        });
    }
}

fn step(
    deflater: &mut Deflater,
    call: Call,
    input: &mut &[u8],
    out: &mut Vec<u8>,
) -> (Result<Status, Error>, usize) {
    let complete = |()| {
        if call.flush == Flush::Finish {
            Status::StreamEnd
        } else {
            Status::NeedsInput
        }
    };
    let result = match call.kind {
        0 | 1 => {
            let mut buf = BorrowedBuf::from(&mut out[..]);
            return (
                deflater.deflate(input, buf.unfilled(), call.flush),
                buf.len(),
            );
        }
        2 => deflater.deflate_limited(input, out, call.room, call.flush),
        3 => deflater
            .deflate_to_vec(std::mem::take(input), out, call.flush)
            .map(complete),
        _ => deflater
            .deflate_whole(std::mem::take(input), out)
            .map(complete),
    };
    (result, out.len())
}

fn stream(case: &Case, world: usize, trace: &mut Trace) {
    let mut deflater = Deflater::new(case.container, case.options).unwrap();
    if let (how @ 240.., 1) = (case.calls[0].before, world) {
        let other = &case.data[..case.data.len().min(9 << (how % 16))];
        deflater
            .deflate_to_vec(other, &mut vec![], Flush::Sync)
            .unwrap();
        deflater.reset();
    }
    let mut stream = Stream::new(case, &mut deflater, &case.data);
    let (mut unfinished, mut is_flushed, mut may_have_ended, mut was_refused) =
        (None, true, false, false);
    let compresses = Ok(case.options.level) != 0.try_into();
    let (mut is_plain, mut has_own_params) = (compresses, true);
    let mut budget: isize = if cfg!(guard_pages) { 1 << 19 } else { 1 << 21 };
    let calls = case
        .calls
        .iter()
        .flat_map(|&it| std::iter::repeat_n(it, it.times));
    for (index, mut call) in calls.cycle().enumerate() {
        call.thread *= usize::from(case.changes_threads) * world;
        call.refusals *= usize::from(case.refuses && budget >= 0);
        call.race.seed += 256 * index as u64;
        if budget < 0 {
            (call.input_len, call.room, call.flush, call.before) =
                (usize::MAX, usize::MAX, Flush::Finish, 0);
        } else if let (Some(flush), false) = (unfinished, call.changes_flush) {
            call.flush = flush;
        }
        match call.before {
            190..232 if world == 1 => {
                threads::on(call.thread, || compress_another(case, call.before))
            }
            232..236 if world == 0 => free_spare_memory(),
            236 => assert!(stream.out.is_empty() || deflater.set_dictionary(b"late").is_err()),
            _ => {}
        }
        budget -= if call.before >= 190 { 50_000 } else { 0 };
        if let Some((level, strategy)) = call.params {
            match with_refusals(call.granted / 4, call.refusals, || {
                deflater.set_params(level, strategy)
            }) {
                (Ok(is_set), _) => assert!(is_set || !is_flushed),
                (Err(Error::Alloc(_)), true) => {}
                (Err(error), _) => assert!(may_have_ended && error == Error::InvalidState),
            }
        }

        let rest = &stream.input[stream.read..];
        let mut piece = exact(&rest[..call.input_len.min(rest.len())]);
        call.room = call.room.min(2 * piece.len() + 70_000);
        call.kind = call
            .kind
            .min(if call.flush == Flush::Finish { 4 } else { 3 });
        let mut out = match call.kind {
            0 | 1 => vec![0xA5; call.room],
            _ => Vec::with_capacity(call.room % 300),
        };
        let (((result, written), is_refused), unread) = threads::on(call.thread, || {
            let (raced, mut input) = (&raw mut *piece, &*piece);
            let mut step = || step(&mut deflater, call, &mut input, &mut out);
            let result = with_refusals(call.granted, call.refusals, || match case.is_raced {
                true => call.race.while_changing(raced, step),
                false => step(),
            });
            (result, input.len())
        });
        dump(&[], &(call, piece.len(), unread, written, result));
        assert!(written <= call.room || call.kind >= 3);
        // With what it has scribbled.
        (&out[..out.len().min(written + 999)], written, unread).hash(trace);
        budget -= (3000 + piece.len() / 4 + out.len() / 8) as isize;
        has_own_params &= call.params.is_none();
        is_plain &= has_own_params
            && (call.flush == Flush::None
                || (call.flush == Flush::Finish && piece.len() == rest.len()));
        may_have_ended |= call.flush == Flush::Finish;
        was_refused |= is_refused;

        let must_reset = match result {
            // These calls do not tell how far they have got.
            Err(Error::Alloc(_)) => {
                assert!(was_refused);
                call.kind >= 3 || !is_refused
            }
            Err(Error::InvalidState) => {
                assert!(may_have_ended && call.flush != Flush::Finish && written == 0);
                unfinished = Some(Flush::Finish);
                continue;
            }
            Err(error) => {
                assert!(
                    may_have_ended && !piece.is_empty() && error == Error::InputAfterFinish,
                    "{error:?}"
                );
                stream.input = &stream.input[..stream.read];
                false
            }
            Ok(_) => call.before == 236,
        };
        stream.read = stream.input.len().min(stream.read + piece.len() - unread);
        stream.out.extend(&out[..written]);
        if result.is_ok() && !case.is_raced && (written != 0 || !was_refused) {
            stream.check();
        }
        unfinished = Some(call.flush);
        is_flushed &= unread == piece.len();
        match result {
            Ok(Status::NeedsOutput) => assert_eq!(written, call.room),
            Ok(Status::NeedsInput) => {
                assert!(unread == 0 && call.flush != Flush::Finish);
                assert!(
                    call.flush < Flush::Partial
                        || stream.checked[1] == stream.read
                        || case.is_raced
                );
                assert!(call.flush < Flush::Sync || stream.out.ends_with(&[0, 0, 0xFF, 0xFF]));
                if call.flush == Flush::Full {
                    stream.reference = strict_reference(case.options.window_bits.max(9), &[]);
                }
                (unfinished, is_flushed) = (None, is_flushed || call.flush != Flush::None);
                budget = if stream.read == stream.input.len() {
                    budget.min(20_000)
                } else {
                    budget
                };
            }
            Ok(Status::StreamEnd) => {
                assert_eq!(unread, 0);
                if !case.is_raced {
                    let window_bits =
                        [-15, case.options.window_bits.max(9).into(), 31][case.container as usize];
                    assert_inflates(
                        &stream.out,
                        window_bits,
                        &case.dictionary,
                        &stream.input[..stream.read],
                    );
                }
                if is_plain && !case.is_raced {
                    let (mut whole, mut out) =
                        (Deflater::new(case.container, case.options).unwrap(), vec![]);
                    _ = whole.set_dictionary(&case.dictionary);
                    whole
                        .deflate_whole(&stream.input[..stream.read], &mut out)
                        .unwrap();
                    assert!(out == stream.out, "it depends on the pieces");
                }
                let mut out = vec![];
                let again = deflater.deflate_limited(&mut &[][..], &mut out, 9, Flush::Finish);
                assert_eq!((again, out.len()), (Ok(Status::StreamEnd), 0));
            }
            Err(_) => {}
        }
        if must_reset || result == Ok(Status::StreamEnd) {
            let rest = &case.data
                [stream.input.as_ptr().addr() - case.data.as_ptr().addr() + stream.read..];
            if rest.is_empty() || budget < 0 {
                return;
            }
            match call.times % 4 {
                0 => deflater = Deflater::new(case.container, case.options).unwrap(),
                _ => deflater.reset(),
            }
            has_own_params |= call.times % 4 == 0;
            is_plain = compresses;
            stream = Stream::new(case, &mut deflater, rest);
            (unfinished, is_flushed, may_have_ended, was_refused) = (None, true, false, false);
        }
    }
}

fn at_once(case: &Case, first_level: i32, world: usize, trace: &mut Trace) {
    let (container, mut rest) = (case.container, &case.data[..]);
    let window_bits = [-15, 15, 31][container as usize];
    let mut compressor = Compressor::default();
    for (index, call) in (0..).zip(&case.calls) {
        let level = (first_level + index * call.times as i32) % 13;
        let most = if level > 9 { 70_000 } else { MAX_INPUT };
        let level = one_shot::Level::new(level).unwrap();
        let mut input = exact(
            rest.split_off(..call.input_len.min(rest.len()).min(most))
                .unwrap(),
        );
        let (bound, raced) = (compress_bound(input.len(), container), &raw mut *input);
        let room = call.room.min(bound);
        match world {
            0 => compressor = Compressor::default(),
            _ => compress_another(case, call.before),
        }
        let mut out = match call.kind {
            0 | 1 => vec![0xA5; room],
            2 => vec![],
            _ => vec![0xA5; call.times],
        };
        let start = if call.kind < 2 { 0 } else { out.len() };
        let mut compress = || match call.kind {
            0 | 1 => compressor.compress(&input, container, level, Output::Slice(&mut out)),
            2 => compress_to_vec(&input, container, level)
                .map(|it| out = it)
                .map(|()| out.len()),
            _ => compressor.compress(
                &input,
                container,
                level,
                Output::Vec {
                    vec: &mut out,
                    limit: room,
                },
            ),
        };
        let refusals = call.refusals * usize::from(case.refuses);
        let result = with_refusals(
            call.granted + (call.times - 1) % 16,
            refusals,
            || match case.is_raced {
                true => call.race.while_changing(raced, compress),
                false => compress(),
            },
        );
        dump(&[], &(call, level, input.len(), room, result));
        out.hash(trace);
        assert!(result.0.unwrap_or(0) <= if call.kind == 2 { bound } else { room });
        assert!(call.kind < 2 || out.len() == start + result.0.unwrap_or(0));
        assert!(out[..start].iter().all(|&it| it == 0xA5));
        match result {
            (Ok(len), _) if !case.is_raced => {
                assert_inflates(&out[start..][..len], window_bits, &[], &input)
            }
            (Ok(_), _) | (Err(one_shot::Error::Alloc(_)), true) => {}
            (Err(error), _) => {
                assert!(
                    room < bound
                        && call.kind != 2
                        && matches!(error, one_shot::Error::InsufficientSpace)
                );
                let needed = compress_to_vec(&input, container, level).unwrap().len();
                assert!(room < needed + 8 || case.is_raced);
            }
        }
    }
}

fn play(case: &Case, world: usize) -> u64 {
    fill_new_memory(
        99 * world as u8,
        if case.plays_twice { 1 << 20 } else { 1 << 14 },
    );
    for thread in 0..if case.changes_threads {
        threads::COUNT
    } else {
        1
    } {
        threads::on(thread, free_spare_memory);
    }
    let mut trace = Trace::default();
    match case.one_shot_level {
        Some(level) => at_once(case, level, world, &mut trace),
        None => stream(case, world, &mut trace),
    }
    trace.finish()
}

fn case(mut choices: Choices<'_>) -> Option<Case> {
    let mut chosen = Choices::new(choices.split_off(20));
    let container = chosen.pick(&[Container::Raw, Container::Zlib, Container::Gzip]);
    let (level, strategy) = params(&mut chosen);
    let window_bits = chosen.pick(&[15, 15, 15, 15, 14, 13, 12, 11, 10, 9, 9, 8]);
    let memory_level = chosen.pick(&[8, 8, 8, 1, 2, 3, 4, 5, 6, 7, 9]);
    let mut options = Options {
        level,
        strategy,
        window_bits,
        memory_level,
    };
    match chosen.byte() {
        249 => options = Options::default(),
        250 if REFUSES => assert!(
            with_refusals(0, 1, || Deflater::new(container, Options::default()))
                .0
                .is_err()
        ),
        251 => options.window_bits = 7,
        252 => options.window_bits = 16,
        253 => options.memory_level = 0,
        254 => options.memory_level = 10,
        255 => assert!(
            [-2, 10].map(Level::try_from).iter().all(Result::is_err)
                && Strategy::try_from(5).is_err()
        ),
        _ => {}
    }
    let least = if container == Container::Zlib { 8 } else { 9 };
    if !(least..16).contains(&options.window_bits) || !(1..10).contains(&options.memory_level) {
        assert!(
            Deflater::new(container, options).is_err()
                && [-1, 13].map(one_shot::Level::new) == [None; 2]
        );
        return None;
    }
    let one_shot_level = (chosen.below(4) == 1).then(|| chosen.below(13) as i32);
    let mut rarely = || chosen.below(8) == 1;
    let (is_raced, changes_threads, refuses) = (*race::IS_ON, rarely(), rarely() && !*IS_COMPARED);
    let plays_twice = (rarely() | rarely()) && !refuses && !*race::HAS_THREAD;
    let (has_dictionary, is_program) = (rarely() | rarely(), rarely() | chosen.flag());
    place_new_memory(chosen.byte().saturating_sub(200).into());
    let calls =
        (0..1 + chosen.below(6)).map(|_| Call::new(&mut Choices::new(choices.split_off(32))));
    let calls = calls.collect();
    let mut data = if is_program {
        data::expand(choices, MAX_INPUT)
    } else {
        choices.rest().to_vec()
    };
    let dictionary_len = near(&mut chosen, LENS, 16).min(data.len()) * usize::from(has_dictionary);
    let dictionary = data.drain(..dictionary_len).collect();
    Some(Case {
        container,
        options,
        one_shot_level,
        is_raced,
        changes_threads,
        refuses,
        plays_twice,
        dictionary,
        data,
        calls,
    })
}

fn run(choices: Choices<'_>) {
    fill_new_memory(0, 0);
    let Some(case) = unguarded(|| case(choices)) else {
        return;
    };
    let Options {
        level,
        strategy,
        window_bits,
        memory_level,
    } = case.options;
    dump(
        &[],
        &(
            case.container,
            level,
            strategy,
            window_bits,
            memory_level,
            case.dictionary.len(),
        ),
    );
    let trace = play(&case, 1);
    assert_ne!(trace, 0, "MemorySanitizer looks at it");
    if case.plays_twice {
        assert_eq!(trace, play(&case, 0), "it depends on what was in memory");
    }
    print_for_comparison(format_args!("{trace:016x}"));
}
