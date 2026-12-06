#![no_main]

use bun_brotli::EncodeError::{InvalidOperation, OutOfMemory};
use bun_brotli::EncodeStatus::{Done, NeedsOutput};
use bun_brotli::Operation::{self, EmitMetadata, Finish, Flush, Process};
use bun_brotli::{DecodeStatus, Decoder, Encoder, SpareMemory, max_compressed_size};
use bun_core::vec::append_with;
use fuzz_compression::allocator::{fill_new_memory, place_new_memory, unguarded, with_allocations};
use fuzz_compression::brotli::{MAX_LEN, Pieces, Program, Random, print_hash, reference, texts};
use fuzz_compression::{Choices, assert_written, dump, exact, fuzz, race};
use std::sync::LazyLock;

fuzz!(run);

const QUALITY: usize = 1;
const WINDOW_BITS: usize = 2;
const LARGE_WINDOW: usize = 6;
const STREAM_OFFSET: usize = 9;
/// Most qualities work on a copy of short input.
const COPIED_UP_TO: usize = 1 << 16;

/// `FUZZ_QUALITIES=0,1,5`
static QUALITIES: LazyLock<Vec<u32>> = LazyLock::new(|| match std::env::var("FUZZ_QUALITIES") {
    Ok(list) => list.split(',').map(|it| it.parse().unwrap()).collect(),
    Err(_) => (0..12).chain([12, u32::MAX - 1, 5, 9]).collect(),
});

#[derive(Clone)]
struct Options {
    driver: u8,
    parameters: [Option<u32>; 10],
    dictionary_parts: u8,
    allocations: usize,
    /// In sixteenths, for each operation but the first.
    shares: [u8; 2],
    /// After so many calls, the caller loses interest, or changes its mind about the operation.
    calls: isize,
    inputs: Pieces,
    outputs: Pieces,
}

impl Options {
    fn new(choices: &mut Choices<'_>) -> Self {
        let [mut driver, mut flags, set, shares] = [(); 4].map(|()| choices.byte());
        if *race::IS_ON && shares >= 32 {
            (driver, flags) = (driver & !7, 0);
        }
        let quality = Some(choices.pick(&QUALITIES));
        let mut bit = 0;
        let mut maybe = |value: fn(&mut Choices<'_>) -> usize| {
            bit += 1;
            (set >> (bit - 1) & 1 != 0).then(|| value(choices) as u32)
        };
        let parameters = [
            maybe(|it| it.below(4)),
            quality,
            maybe(|it| {
                it.pick(&[
                    0, 10, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 23, 24, 25, 27, 30, 31,
                ])
            }),
            maybe(|it| it.pick(&[0, 15, 16, 17, 18, 19, 20, 24, 25, usize::MAX - 1])),
            maybe(|it| it.below(2)),
            maybe(|it| it.len(32) - 1),
            maybe(|it| it.below(3) / 2),
            maybe(|it| it.below(5)),
            maybe(|it| it.below(17) << it.below(4)),
            (flags % 8 == 7).then(|| choices.len(MAX_LEN.ilog2() as usize + 7).min(1 << 30) as u32),
        ];
        Self {
            driver,
            parameters,
            dictionary_parts: (flags / 8 % 8).saturating_sub(4),
            allocations: if flags / 64 == 3 {
                choices.len(6) - 1
            } else {
                usize::MAX
            },
            shares: [shares % 16, (shares / 16).saturating_sub(10)],
            calls: if flags / 64 == 2 {
                choices.len(6) as isize
            } else {
                isize::MAX
            },
            inputs: Pieces::new(choices),
            outputs: Pieces::new(choices),
        }
    }

    fn quality(&self) -> i32 {
        (self.parameters[QUALITY].unwrap() as i32).clamp(0, 11)
    }

    fn is_large(&self) -> bool {
        self.parameters[LARGE_WINDOW] == Some(1) && self.quality() > 2
    }

    /// As in the reference, the two lowest qualities announce 18.
    fn window_bits(&self) -> u32 {
        let is_first = self.parameters[STREAM_OFFSET].is_none();
        let min = if self.quality() < 2 && is_first {
            18
        } else {
            10
        };
        self.parameters[WINDOW_BITS]
            .unwrap_or(22)
            .clamp(min, if self.is_large() { 30 } else { 24 })
    }

    /// The start of the stream that this one continues, and what it stands for.
    fn earlier_stream(&self) -> [Vec<u8>; 2] {
        let Some(len) = self.parameters[STREAM_OFFSET] else {
            return Default::default();
        };
        let mut random = Random(len.into());
        let mut text = vec![0; len as usize];
        text.iter_mut()
            .rev()
            .take(4096)
            .for_each(|it| *it = random.below(4) as u8 * 64);
        let mut encoder = Encoder::with_quality(3);
        assert!(encoder.set_parameter(WINDOW_BITS as u32, self.window_bits()));
        assert!(encoder.set_parameter(LARGE_WINDOW as u32, self.is_large().into()));
        let mut out = Vec::with_capacity(text.len() / 64 + 4200);
        assert!(
            append_with(&mut out, usize::MAX, |out| encoder.compress(
                Flush,
                &mut &text[..],
                out
            )) == Ok(Done)
        );
        [out, text]
    }
}

fn run(mut choices: Choices<'_>) {
    let plan = if cfg!(racing_loads) {
        choices.below(1 << 39) as u64
    } else {
        0
    };
    place_new_memory(choices.byte().saturating_sub(128).into());
    let streams = 1 + choices.byte() / 112;
    let all: Vec<_> = (0..streams)
        .map(|_| (Options::new(&mut choices), choices.len(8)))
        .collect();
    let (mut rest, mut spare) = (choices.rest(), SpareMemory::default());
    for (index, (options, len)) in (1..).zip(all) {
        let len = if index == streams {
            rest.len()
        } else {
            rest.len().min(len)
        };
        let (dictionary, text) = unguarded(|| expand(rest.split_off(..len).unwrap(), &options));
        dump(&[&text, &dictionary], &options.parameters);
        fill_new_memory(options.driver, 4 << 20);
        race::plan(plan);
        let Some(out) = encode(&dictionary, &text, options.clone(), &mut spare) else {
            continue;
        };
        print_hash(&out);
        let is_repeatable = !*race::IS_ON || cfg!(racing_loads) && options.driver % 8 < 3;
        if is_repeatable && options.calls == isize::MAX && (index > 1 || options.driver >= 128) {
            fill_new_memory(!options.driver, 4 << 20);
            race::plan(plan);
            let again = Options {
                allocations: usize::MAX,
                outputs: options.inputs.clone(),
                ..options
            };
            assert!(encode(&dictionary, &text, again, &mut SpareMemory::default()).unwrap() == out);
        }
    }
}

fn expand(program: &[u8], options: &Options) -> (Vec<u8>, Vec<u8>) {
    let (mut program, mut both) = (Program(program), Vec::new());
    let max = *MAX_LEN >> options.quality() / 10;
    for _ in 0..options.dictionary_parts {
        texts::append_part(&mut program, &mut both, max / 2);
    }
    let dictionary_len = both.len();
    while !program.0.is_empty() {
        texts::append_part(&mut program, &mut both, dictionary_len + max);
    }
    while *race::IS_ON && options.driver % 8 == 0 && both.len() <= COPIED_UP_TO {
        both.push(0);
        both.extend_from_within(both.len() / 3..);
    }
    let text = both.split_off(dictionary_len);
    (both, text)
}

/// Decodes while the encoder is at work.
struct Listener<'a> {
    reference: reference::Decoder<'a>,
    stream: Vec<u8>,
    status: DecodeStatus,
    sent: Vec<u8>,
    decoded: Vec<u8>,
}

impl Listener<'_> {
    fn note(&mut self, sent: &[u8], mut out: &[u8]) {
        assert_written(out);
        self.sent.extend_from_slice(sent);
        self.stream.extend_from_slice(out);
        if !*race::IS_ON && !out.is_empty() {
            let before = self.decoded.len();
            self.status = self
                .reference
                .drain(&mut out, &mut self.decoded, self.sent.len() + 1)
                .unwrap();
            assert!(out.is_empty() && self.sent[before..].starts_with(&self.decoded[before..]));
        }
    }

    fn check(&self, done: Operation) {
        if !*race::IS_ON && done != Process {
            assert_eq!(self.decoded.len(), self.sent.len());
            assert!(done != Finish || self.status == DecodeStatus::Finished);
        }
    }
}

fn encode(
    dictionary: &[u8],
    text: &[u8],
    mut options: Options,
    spare: &mut SpareMemory,
) -> Option<Vec<u8>> {
    let is_plain = options.driver % 8 == 1;
    let dictionary = exact(if is_plain { &[] } else { dictionary });
    let mut encoder = Encoder::with_quality(options.parameters[QUALITY].unwrap() as i32);
    if is_plain {
        options.parameters =
            std::array::from_fn(|key| options.parameters[key].filter(|_| key == QUALITY));
    } else {
        let made = with_allocations(&mut options.allocations, || {
            Encoder::with_dictionary(&dictionary)
        });
        assert!(made.is_some() || options.allocations == 0);
        encoder = made?;
        assert!(
            (0..)
                .zip(options.parameters)
                .all(|(key, it)| it.is_none_or(|it| encoder.set_parameter(key, it)))
        );
        assert!(
            [(4, 2), (9, (1 << 30) + 1), (10, 0)]
                .iter()
                .all(|it| !encoder.set_parameter(it.0, it.1))
        );
    }
    encoder.swap_memory(spare);
    let mut listener = Listener {
        reference: reference::Decoder::new(&dictionary, [0, options.is_large().into()]),
        stream: Vec::new(),
        status: DecodeStatus::NeedsInput,
        sent: Vec::new(),
        decoded: Vec::new(),
    };
    unguarded(|| {
        let [stream, text] = options.earlier_stream();
        listener.note(&text, &stream);
    });
    let is_complete = match options.driver % 8 {
        0..3 => at_once(&mut encoder, text, &mut options, &mut listener),
        _ => in_steps(&mut encoder, text, &mut options, &mut listener),
    };
    encoder.swap_memory(spare);
    if !is_complete || *race::IS_ON {
        return is_complete.then_some(listener.stream);
    }
    assert!(announced_window_bits(&listener.stream) <= options.window_bits());
    let (mut decoder, mut out) = (Decoder::with_dictionary(&dictionary).unwrap(), Vec::new());
    decoder.set_parameter(1, options.is_large().into());
    assert!(
        decoder.decompress_whole(&listener.stream, &mut out, usize::MAX)
            == Some(listener.stream.len())
    );
    assert!(out == listener.sent);
    Some(listener.stream)
}

fn announced_window_bits(stream: &[u8]) -> u32 {
    match u32::from(stream[0]) {
        0x11 => u32::from(stream[1] % 64),
        bits if bits % 2 == 0 => 16,
        bits if bits % 16 != 1 || bits % 128 == 1 => 17 + bits / 2 % 8,
        bits => 8 + bits / 16 % 8,
    }
}

fn at_once(
    encoder: &mut Encoder,
    text: &[u8],
    options: &mut Options,
    listener: &mut Listener<'_>,
) -> bool {
    let input = exact(text);
    let (mut out, before) = match options.driver % 8 {
        0 => (Vec::new(), 0),
        1 => (Vec::with_capacity(max_compressed_size(text.len())), 0),
        _ => (vec![1; 5], 5),
    };
    let compress = || match options.driver % 8 {
        1 => append_with(&mut out, usize::MAX, |out| {
            encoder.compress(Finish, &mut &input[..], out)
        }),
        _ => encoder.compress_whole(&input, &mut out).map(|()| Done),
    };
    let result = race::while_changing(&*input, || {
        with_allocations(&mut options.allocations, compress)
    });
    if result == Err(OutOfMemory) && options.allocations == 0 {
        return false;
    }
    assert!(result == Ok(Done) && out[..before].iter().all(|&it| it == 1));
    unguarded(|| listener.note(text, &out[before..]));
    listener.check(Finish);
    true
}

fn in_steps(
    encoder: &mut Encoder,
    mut text: &[u8],
    options: &mut Options,
    listener: &mut Listener<'_>,
) -> bool {
    let (mut random, mut is_busy) = (Random(options.driver.into()), false);
    loop {
        let piece = exact(
            text.split_off(..options.inputs.next(text.len()).min(text.len()))
                .unwrap(),
        );
        let operation = match random.below(16) as u8 {
            _ if text.is_empty() && (piece.is_empty() || options.driver % 8 < 6) => Finish,
            it if it < options.shares[0] => Flush,
            it if 15 - it < options.shares[1] => EmitMetadata,
            _ => Process,
        };
        let (mut input, so_far) = (&piece[..], listener.stream.len());
        loop {
            options.calls -= 1;
            let asked = match options.driver / 8 % 8 {
                _ if options.calls != 0 => operation,
                other @ ..4 => [Process, Flush, Finish, EmitMetadata][usize::from(other)],
                _ => return false,
            };
            if options.calls == 0 && options.driver / 64 == 1 {
                input = &input[input.len() / 2..];
            }
            let room = options.outputs.next(input.len() + 4096);
            let (mut out, before) = (Vec::with_capacity(room), input);
            let step = || {
                append_with(&mut out, room, |out| {
                    encoder.compress(asked, &mut input, out)
                })
            };
            let result =
                race::while_changing(before, || with_allocations(&mut options.allocations, step));
            let sent = if asked == EmitMetadata {
                0
            } else {
                before.len() - input.len()
            };
            unguarded(|| listener.note(&before[..sent], &out));
            assert!(result != Err(InvalidOperation) || is_busy || before.len() > 1 << 24);
            is_busy |= result == Ok(NeedsOutput) && asked != Process;
            is_busy &= result != Ok(Done) || options.calls <= 0;
            match result {
                Ok(Done) => {
                    assert!(input.is_empty() && !encoder.set_parameter(0, 0));
                    listener.check(asked);
                    // They keep nothing back but the bits of a byte that is not full.
                    if options.quality() < 2 && options.calls > 0 {
                        assert!(encoder.room_in_block() == 0);
                        assert!(!piece.is_empty() || listener.stream.len() <= so_far + 2);
                    }
                    if asked == Finish {
                        let mut again = |mut input| {
                            append_with(&mut out, 0, |it| encoder.compress(Flush, &mut input, it))
                        };
                        assert!(again(&[]) == Ok(Done) && again(&[0]) == Err(InvalidOperation));
                        return true;
                    }
                    if asked == operation {
                        break;
                    }
                }
                Ok(NeedsOutput) => assert!(out.len() == room),
                Err(InvalidOperation) if asked != operation => assert!(out.is_empty() && sent == 0),
                // What was asked in between has begun.
                Err(InvalidOperation) => {
                    assert!(options.calls <= 0 && out.is_empty() && sent == 0);
                    return false;
                }
                Err(OutOfMemory) => {
                    assert!(options.allocations == 0);
                    let has_begun = !encoder.set_parameter(0, 0);
                    let again =
                        append_with(&mut out, 0, |out| encoder.compress(asked, &mut input, out));
                    assert!(!has_begun || again == Err(OutOfMemory));
                    return false;
                }
            }
        }
    }
}
