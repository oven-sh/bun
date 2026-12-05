//! `bun_zlib::Inflater` and zlib get the same calls.
#![no_main]
#![feature(core_io_borrowed_buf)]

use std::cell::RefCell;
use std::hash::{Hash, Hasher};
use std::sync::LazyLock;

use bun_core::vec::BorrowedBuf;
use bun_zlib::inflate::{
    Container, SPARE_CAPACITY, Status, free_spare_memory, has_zlib_header, reserve_for,
};
use bun_zlib::{Error, Inflater};
use fuzz_compression::allocator::{fill_new_memory, place_new_memory, unguarded, with_refusals};
use fuzz_compression::deflate::{Random, data, near, streams, threads, zlib};
use fuzz_compression::race::{self, Rhythm};
use fuzz_compression::{Choices, IS_COMPARED, Trace, dump, exact, fuzz, hash, print_for_mutants};

fuzz!(run);

const MAX_OUTPUT: usize = 6 << 20;
const LENS: &[usize] = &[
    0, 16, 32, 64, 256, 352, 384, 600, 784, 1024, 1300, 1600, 2100, 4096, 6144, 16384, 24000,
    32768, 33152, 33472, 65536, 98304,
];

thread_local! {
    static EXPECTED: RefCell<Vec<u8>> = RefCell::new(vec![0; MAX_OUTPUT]);
}

struct Stream {
    bytes: Box<[u8]>,
    dictionary: Box<[u8]>,
    /// No more comes of it.
    max_output: usize,
}

fn gzip_header(choices: &mut Choices<'_>) -> Vec<u8> {
    let flags = choices.byte() & choices.pick(&[0, 0, 31, 31, 31, 31, 31, 255]);
    let (mut header, mut random) = (vec![0x1F, 0x8B, 8, flags], Random::from(choices));
    header.extend((0..6).map(|_| random.next() as u8));
    if flags & 4 != 0 {
        let len = choices.len(16) - 1;
        header.extend((len as u16).to_le_bytes());
        header.extend((0..len).map(|_| random.next() as u8));
    }
    for _ in 0..(flags & 24).count_ones() {
        header.extend(
            (1..choices.len(9))
                .map(|_| 1 | random.next() as u8)
                .chain([0]),
        );
    }
    if flags & 2 != 0 {
        header.extend((zlib::crc32(0, &header) as u16).to_le_bytes());
    }
    header
}

fn wrap(raw: &[u8], header: Vec<u8>, dictionary: &[u8]) -> Stream {
    EXPECTED.with_borrow_mut(|expected| {
        let (mut reference, mut rest) = (zlib::Inflater::new(-15).unwrap(), raw);
        reference.set_dictionary(dictionary);
        let max_output = reference.inflate(&mut rest, expected, 0).1;
        let data = &expected[..max_output];
        let trailer = match header.len() {
            0 => vec![],
            1..10 => zlib::adler32(1, data).to_be_bytes().to_vec(),
            _ => [zlib::crc32(0, data), data.len() as u32]
                .map(u32::to_le_bytes)
                .concat(),
        };
        let bytes = [&header, &raw[..raw.len() - rest.len()], &trailer, rest]
            .concat()
            .into();
        Stream {
            bytes,
            dictionary: dictionary.into(),
            max_output,
        }
    })
}

fn damage(bytes: &mut Vec<u8>, choices: &mut Choices<'_>) {
    for _ in 0..choices.pick(&[0, 0, 0, 0, 0, 1, 1, 3]) {
        let back = near(choices, LENS, 17) % bytes.len().max(1);
        let at = choices.pick(&[back, bytes.len().saturating_sub(1 + back)]);
        match (choices.below(10), bytes.get_mut(at)) {
            (bit @ ..8, Some(byte)) => *byte ^= 1 << bit,
            (8, _) => bytes.truncate(at),
            _ => bytes.extend_from_within(at..),
        }
    }
}

fn stream(mut choices: Choices<'_>, window_bits: i32) -> Stream {
    let mut options = Choices::new(choices.split_off(40));
    let (source, is_gzip) = (
        options.below(8),
        window_bits >= 16 && (window_bits < 32 || options.flag()),
    );
    let most = match window_bits.abs() % 16 {
        0 => 15,
        bits => bits,
    };
    let announced = (most + options.pick(&[0, 0, 0, 0, 0, -1, -3, -7, 1])).max(8);
    let dictionary = match options.below(4) {
        1 if !is_gzip => data::expand(Choices::new(options.split_off(10)), 70_000),
        _ => vec![],
    };
    let mut raw = match source {
        0 | 1 => choices.rest().to_vec(),
        2 => {
            let [level, memory, strategy, flush] = [10, 9, 5, 6].map(|it| options.below(it) as i32);
            let flush = if flush == zlib::FINISH { 0 } else { flush };
            let data = data::expand(choices, 150_000);
            zlib::compress(
                &data,
                [level.min(6), 1 + memory, strategy, flush],
                16 * options.len(14),
            )
        }
        _ => streams::write(
            choices,
            dictionary.len(),
            1 << options.pick(&[announced.min(15), 15]),
        ),
    };
    damage(&mut raw, &mut options);
    let header = match window_bits {
        _ if source == 1 => vec![],
        ..0 => vec![],
        _ if is_gzip != (options.byte() == 255) => gzip_header(&mut options),
        _ => zlib::header(announced, &dictionary),
    };
    let mut stream = wrap(&raw, header, &dictionary);
    if source == 1 || options.below(8) == 1 {
        let mut bytes = stream.bytes.into_vec();
        damage(&mut bytes, &mut options);
        (stream.bytes, stream.max_output) = (bytes.into(), MAX_OUTPUT);
    }
    stream
}

#[derive(Clone, Copy, Debug)]
struct Call {
    job: usize,
    thread: usize,
    kind: usize,
    input_len: usize,
    room: usize,
    capacity: usize,
    times: usize,
    before: u8,
    granted: usize,
    refusals: usize,
    race: Rhythm,
}

impl Call {
    fn new(choices: &mut Choices<'_>) -> Self {
        let mut all_or_near = |log| match choices.below(3) {
            0 => usize::MAX,
            _ => near(choices, LENS, log),
        };
        let (input_len, room) = (all_or_near(16), all_or_near(18));
        Self {
            input_len,
            room,
            kind: choices.below(8),
            capacity: near(choices, LENS, 17),
            times: choices.len(6),
            job: choices.below(4) / 3,
            thread: choices.below(threads::COUNT),
            before: choices.byte(),
            granted: choices.below(4),
            refusals: choices.pick(&[0, 0, 1, 2, 99]),
            race: Rhythm::new(choices),
        }
    }
}

struct Case {
    window_bits: i32,
    ignores_adler32: bool,
    ends_with_flush: bool,
    is_strict: bool,
    is_raced: bool,
    changes_threads: bool,
    refuses: bool,
    plays_twice: bool,
    streams: Vec<Stream>,
    calls: Vec<Call>,
}

struct Job<'a> {
    case: &'a Case,
    inflater: Box<Inflater>,
    reference: zlib::Inflater,
    streams: &'a [Stream],
    read: usize,
    written: usize,
    kept: Vec<u8>,
    has_nothing_pending: bool,
}

impl<'a> Job<'a> {
    fn inflater(case: &Case) -> Box<Inflater> {
        let mut inflater = Inflater::from_zlib_window_bits(case.window_bits).unwrap();
        if case.ignores_adler32 {
            inflater.ignore_adler32();
        }
        if case.ends_with_flush {
            inflater.end_with_flush();
        }
        Box::new(inflater)
    }

    fn new(case: &'a Case, streams: &'a [Stream], mut inflater: Box<Inflater>) -> Self {
        let mut reference = zlib::Inflater::new(case.window_bits).unwrap();
        if case.ignores_adler32 {
            reference.ignore_checksums();
        }
        if case.is_strict {
            inflater.keep_to_window();
        }
        for piece in streams
            .first()
            .map_or(&[][..], |it| &it.dictionary)
            .chunks(40_000)
        {
            let is_set = inflater.set_dictionary(piece).is_ok();
            assert_eq!(is_set, reference.set_dictionary(piece) == 0);
        }
        let (kept, has_nothing_pending) = (vec![], false);
        Self {
            case,
            inflater,
            reference,
            streams,
            read: 0,
            written: 0,
            kept,
            has_nothing_pending,
        }
    }

    fn next_stream(mut self, how: usize) -> Self {
        match how % 4 {
            0 | 1 => self.inflater.reset(),
            2 => self.inflater.reset_and_wait(),
            _ => self.inflater = Self::inflater(self.case),
        }
        Self::new(self.case, &self.streams[1..], self.inflater)
    }

    /// Whether the stream goes on.
    fn step(&mut self, call: Call, trace: &mut Trace, budget: &mut isize) -> bool {
        let (stream, is_raced) = (&self.streams[0], self.case.is_raced);
        let rest = &stream.bytes[self.read..];
        let input_len = if self.has_nothing_pending {
            0
        } else {
            call.input_len.min(rest.len())
        };
        let mut piece = exact(&rest[..input_len]);
        let left = match stream.max_output {
            MAX_OUTPUT => call.capacity,
            max => max.saturating_sub(self.written) + call.capacity % 1000,
        };
        let room = match call.room {
            usize::MAX if call.kind < 4 => left.max(1),
            usize::MAX if is_raced || stream.max_output == MAX_OUTPUT => MAX_OUTPUT,
            room => room.max(self.has_nothing_pending.into()),
        };
        let mut out = match call.kind {
            0 => Vec::with_capacity(room),
            1..4 => vec![0xA5; room],
            4 => Vec::new(),
            5 => Vec::with_capacity(call.capacity),
            6 => Vec::with_capacity(left),
            _ => std::mem::take(&mut self.kept),
        };
        let start = if call.kind < 4 { 0 } else { out.len() };
        let before = zlib::adler32(1, &out[..start]);

        let (inflater, mut unread) = (&mut *self.inflater, piece.len());
        let ((result, written), was_refused) = threads::on(call.thread, || {
            let raced: *mut [u8] = if call.kind == 1 {
                &raw mut *out
            } else {
                &raw mut *piece
            };
            let mut input = &*piece;
            let mut inflate = || {
                let mut buf = match call.kind {
                    0 => BorrowedBuf::from(out.spare_capacity_mut()),
                    1..4 => BorrowedBuf::from(&mut out[..]),
                    _ => {
                        if call.before % 8 == 1 {
                            let most = start + room.min(256 << 20) + SPARE_CAPACITY.max(64);
                            let most = most.max(out.capacity());
                            _ = reserve_for(input, call.before % 16 == 1, &mut out, room);
                            assert!(out.capacity() <= most && out.len() == start);
                        }
                        let result = match call.times % 2 {
                            0 => inflater.inflate_to_vec_and_wait(&mut input, &mut out, room),
                            _ => inflater.inflate_to_vec(&mut input, &mut out, room),
                        };
                        return (result, out.len() - start);
                    }
                };
                let result = match call.kind {
                    3 => inflater.inflate_block(&mut input, buf.unfilled()),
                    _ => inflater.inflate(&mut input, buf.unfilled()),
                };
                let written = buf.len();
                // SAFETY: "`out` is zeroed first".
                unsafe { out.set_len(room) };
                (result, written)
            };
            let result = with_refusals(call.granted, call.refusals, || match is_raced {
                true => call.race.while_changing(raced, inflate),
                false => inflate(),
            });
            unread = input.len();
            result
        });
        dump(
            &[],
            &(
                call,
                self.read,
                piece.len(),
                unread,
                self.written,
                room,
                written,
                result,
            ),
        );
        if self.case.plays_twice || cfg!(memory_sanitizer) || *IS_COMPARED {
            // With what it has scribbled and reserved, which depends on the kernel.
            (&out[start..], out.capacity(), written, unread).hash(trace);
        }
        if *IS_COMPARED && !self.case.refuses && !is_raced {
            println!(
                "{:x} {:?}",
                hash(&out[start..][..written]),
                result.map(|it| (it, unread))
            );
        }
        assert_eq!(before, zlib::adler32(1, &out[..start]));
        assert!(written <= room);
        assert!(!self.has_nothing_pending || written == 0);
        match result {
            Ok(Status::NeedsInput) => assert_eq!(unread, 0),
            Ok(Status::NeedsOutput) => assert_eq!(written, room),
            Err(Error::Alloc(_)) => assert!(was_refused),
            Err(error) => assert!(matches!(error, Error::Damaged(_)), "{error:?}"),
            _ => {}
        }
        if !is_raced {
            self.compare(
                &piece,
                room,
                call.kind == 3,
                &out[start..][..written],
                unread,
                result,
            );
        }
        *budget -= (600 + piece.len() + out.len() / 4) as isize;
        (self.read, self.written) = (self.read + piece.len() - unread, self.written + written);
        self.has_nothing_pending =
            !self.has_nothing_pending && result == Ok(Status::NeedsInput) && written == room;
        if call.kind == 7 && out.len() < 100_000 {
            self.kept = out;
        }

        match result {
            Ok(Status::NeedsDictionary) => {
                let dictionary = &stream.dictionary[..];
                let set = || self.inflater.set_dictionary(dictionary);
                let (set, was_refused) = with_refusals(call.granted, call.refusals, set);
                let code = self.reference.set_dictionary(dictionary);
                assert!(is_raced || was_refused || set.is_ok() == (code == 0));
                set.is_ok()
            }
            Ok(Status::NeedsInput) => self.read < stream.bytes.len() || self.has_nothing_pending,
            Ok(Status::NeedsOutput | Status::BlockEnd) => self.written < MAX_OUTPUT,
            Ok(Status::StreamEnd) | Err(_) => {
                let (mut input, mut out) = (&stream.bytes[..], vec![]);
                assert_eq!(
                    result,
                    self.inflater.inflate_to_vec(&mut input, &mut out, 99)
                );
                assert_eq!((input.len(), out.len()), (stream.bytes.len(), 0));
                assert_eq!(
                    self.inflater.set_dictionary(b"late"),
                    Err(Error::InvalidState)
                );
                false
            }
        }
    }

    fn compare(
        &mut self,
        mut input: &[u8],
        room: usize,
        stops_at_block: bool,
        out: &[u8],
        unread: usize,
        result: Result<Status, Error>,
    ) {
        EXPECTED.with_borrow_mut(|expected| {
            let flush = if stops_at_block { zlib::BLOCK } else { 0 };
            let space = &mut expected[..room.min(MAX_OUTPUT)];
            let (code, len) = match self.case.is_strict {
                true => self.reference.inflate_strictly(&mut input, space, flush),
                false => self.reference.inflate(&mut input, space, flush),
            };
            if let Err(Error::Alloc(_)) = result {
                return assert!(expected[..len].starts_with(out));
            }
            assert_eq!(out.len(), len, "{result:?} {code}");
            assert!(
                *out == expected[..len],
                "{:?}",
                out.iter().zip(expected).position(|(a, b)| a != b)
            );
            let has_ended = self.case.ends_with_flush && self.reference.is_at_sync_point();
            match (result, if has_ended { zlib::STREAM_END } else { code }) {
                (Err(Error::Damaged(damage)), zlib::DATA_ERROR) => {
                    return assert_eq!(damage.message(), self.reference.message());
                }
                (Ok(Status::StreamEnd), zlib::STREAM_END)
                | (Ok(Status::NeedsDictionary), zlib::NEED_DICT) => {}
                (
                    Ok(status @ (Status::BlockEnd | Status::NeedsInput | Status::NeedsOutput)),
                    0 | -5,
                ) => {
                    assert_eq!(
                        status == Status::BlockEnd,
                        stops_at_block && self.reference.is_at_block_end()
                    );
                }
                other => panic!("{other:?}"),
            }
            assert_eq!(unread, input.len(), "{result:?}");
        });
    }
}

/// For each container.
static SECRETS: LazyLock<Vec<[Stream; 3]>> = LazyLock::new(|| {
    let headers = || {
        [
            vec![],
            zlib::header(15, &[]),
            gzip_header(&mut Choices::new(&[])),
        ]
    };
    let all = (0..8).map(|it| streams::secret(20 + 90 * (it / 4), it % 4));
    all.map(|raw| headers().map(|header| wrap(&raw, header, &[])))
        .collect()
});

/// Leaves traces of another stream, which differs from one `world` to the other.
fn inflate_secret(inflater: &mut Inflater, world: usize, kind: u8) {
    let container = (inflater.container() as usize).min(2);
    let mut input = &*SECRETS[4 * world + usize::from(kind % 4)][container].bytes;
    let room = if kind & 4 == 0 { usize::MAX } else { 5000 };
    while inflater.inflate_to_vec(&mut input, &mut vec![], room) == Ok(Status::NeedsOutput) {}
    inflater.reset();
}

/// Leaves traces of a stream that differs in its header or in what comes next, and is dropped when it has got as far.
fn inflate_twin(
    job: &Job<'_>,
    Call {
        before: kind,
        thread,
        ..
    }: Call,
) {
    let (mut twin, start) = (
        job.streams[0].bytes.to_vec(),
        if kind % 2 == 0 { job.read } else { 9 },
    );
    twin.iter_mut()
        .skip(start + usize::from(kind % 16))
        .step_by(37)
        .take(9)
        .for_each(|it| *it ^= 16);
    let (mut inflater, room) = (Job::inflater(job.case), job.written);
    _ = inflater.set_dictionary(&job.streams[0].dictionary);
    _ = threads::on(thread, move || {
        inflater.inflate_to_vec(&mut &twin[..], &mut vec![], room)
    });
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
    let mut jobs = [0, case.streams.len() - 1].map(|first| {
        let mut inflater = Job::inflater(case);
        if let kind @ 240.. = case.calls[0].before {
            inflate_secret(&mut inflater, world, kind);
        }
        Some(Job::new(case, &case.streams[first..], inflater))
    });
    let (mut trace, mut budget) = (
        Trace::default(),
        if cfg!(guard_pages) { 1 << 18 } else { 1 << 20 },
    );
    let calls = case
        .calls
        .iter()
        .flat_map(|&it| std::iter::repeat_n(it, it.times));
    for (index, mut call) in calls.cycle().enumerate() {
        call.thread *= usize::from(case.changes_threads);
        call.refusals *= usize::from(case.refuses);
        call.race.seed += 256 * index as u64;
        call.kind -= usize::from(call.kind == 3 && case.ends_with_flush);
        if budget < 0 {
            (call.job, call.input_len, call.room, call.before) = (0, usize::MAX, usize::MAX, 0);
            (call.kind, call.capacity) = (
                call.kind - usize::from(call.kind == 3),
                call.capacity + (1 << 19),
            );
        }
        match call.before {
            200..232 => {
                let inflater = &mut Inflater::new(Container::Raw);
                threads::on(call.thread, || inflate_secret(inflater, world, call.before));
                budget -= 40_000;
            }
            232..236 => threads::on(call.thread, free_spare_memory),
            _ => {}
        }
        if jobs[call.job].is_none() {
            call.job = 0;
        }
        let Some(mut job) = jobs[call.job].take() else {
            break;
        };
        if let 170..200 = call.before {
            inflate_twin(&job, call);
            budget -= 20_000 + job.written as isize / 4;
        }
        if !job.step(call, &mut trace, &mut budget)
            || call.before == 236
            || (case.is_raced && budget < -(1 << 22))
        {
            job = job.next_stream(call.capacity);
        }
        jobs[call.job] = Some(job).filter(|it| !it.streams.is_empty());
    }
    trace.finish()
}

fn case(mut choices: Choices<'_>) -> Option<Case> {
    let mut options = Choices::new(choices.split_off(14));
    let window_bits = match options.byte() {
        bits @ 180.. => i32::from(bits) - 200,
        other => [-15, 15, 31, 47][usize::from(other % 4)],
    };
    if zlib::Inflater::new(window_bits).is_none() {
        assert!(Inflater::from_zlib_window_bits(window_bits).is_err());
        return None;
    }
    let mut rarely = || options.below(8) == 1;
    let (ignores_adler32, is_raced) = (rarely() && window_bits < 16, rarely() || *race::IS_ON);
    let (changes_threads, refuses, plays_twice) = (rarely(), rarely(), rarely() | rarely());
    place_new_memory(options.byte().saturating_sub(200).into());
    let calls =
        (0..1 + options.below(6)).map(|_| Call::new(&mut Choices::new(choices.split_off(32))));
    let calls = calls.collect();
    let others = (0..options.pick(&[0, 0, 1, 2]))
        .map(|_| choices.split_off(40 + usize::from(options.byte())));
    let mut streams: Vec<_> = others
        .map(|it| stream(Choices::new(it), window_bits))
        .collect();
    streams.push(stream(choices, window_bits));
    let ends_with_flush = ignores_adler32 && window_bits < 0;
    for stream in streams.iter_mut().filter(|_| ends_with_flush) {
        if let Some(end) = stream
            .bytes
            .array_windows()
            .rposition(|it| *it == [0, 0, 0xFF, 0xFF])
        {
            stream.bytes = stream.bytes[..end + options.pick(&[0, 0, 0, 1, 4])].into();
        }
    }
    Some(Case {
        window_bits,
        ignores_adler32,
        ends_with_flush,
        // zlib only goes by its header.
        is_strict: matches!(window_bits, 0..=16 | 31 | 32 | 47) && options.flag(),
        is_raced,
        changes_threads,
        refuses,
        plays_twice,
        streams,
        calls,
    })
}

fn run(choices: Choices<'_>) {
    fill_new_memory(0, 0);
    let Some(case) = unguarded(|| case(choices)) else {
        return;
    };
    case.streams
        .iter()
        .for_each(|it| dump(&[&it.bytes, &it.dictionary], &case.window_bits));
    let header = &case.streams[0].bytes[..case.streams[0].bytes.len().min(2)];
    let code = zlib::Inflater::new(15)
        .unwrap()
        .inflate(&mut { header }, &mut [], 0)
        .0;
    assert_eq!(
        has_zlib_header(&case.streams[0].bytes),
        header.len() == 2 && code == 0
    );

    let trace = play(&case, 0);
    assert_ne!(trace, 0, "MemorySanitizer looks at it");
    if case.plays_twice && !*race::HAS_THREAD {
        assert_eq!(trace, play(&case, 1), "it depends on what was in memory");
    }
    print_for_mutants(|| trace);
}
