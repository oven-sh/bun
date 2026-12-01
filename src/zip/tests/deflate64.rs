use bun_zip::{Problem, method};
use bun_zlib::Damage;

use crate::build::*;
use crate::contents::{contents, decode};

/// Writes a stream, and what it stands for.
#[derive(Default, Clone)]
struct Writer {
    bytes: Vec<u8>,
    bits: usize,
    /// Literals and lengths, and distances.
    codes: [Vec<(usize, u8)>; 2],
    data: Vec<u8>,
}

fn codes(lens: &[u8]) -> Vec<(usize, u8)> {
    let (mut codes, mut next) = (vec![(0, 0); lens.len()], 0u16);
    for len in 1..16 {
        for symbol in (0..lens.len()).filter(|&it| lens[it] == len) {
            codes[symbol] = (usize::from(next.reverse_bits() >> (16 - len)), len);
            next = next.wrapping_add(1);
        }
        next <<= 1;
    }
    codes
}

/// With these for some symbols, and none for the rest.
fn lens(count: usize, some: impl IntoIterator<Item = (usize, u8)>) -> Vec<u8> {
    let mut lens = vec![0; count];
    some.into_iter()
        .for_each(|(symbol, len)| lens[symbol] = len);
    lens
}

impl Writer {
    fn put(&mut self, value: usize, count: u8) -> &mut Self {
        for shift in 0..count {
            self.bytes.resize(self.bits / 8 + 1, 0);
            self.bytes[self.bits / 8] |= ((value >> shift & 1) << (self.bits % 8)) as u8;
            self.bits += 1;
        }
        self
    }

    fn stored(&mut self, is_last: bool, bytes: &[u8]) -> &mut Self {
        self.put(is_last.into(), 3);
        self.bytes
            .extend(bytes![bytes.len() as u16, !(bytes.len() as u16), bytes]);
        self.data.extend(bytes);
        self.bits = 8 * self.bytes.len();
        self
    }

    fn fixed(&mut self, is_last: bool) -> &mut Self {
        let runs = [(8, 144), (9, 112), (7, 24), (8, 8)];
        let lengths = runs.map(|(len, count)| vec![len; count]).concat();
        self.codes = [codes(&lengths), codes(&[5; 32])];
        self.put(usize::from(is_last) | 1 << 1, 3)
    }

    /// `lens` are those of the code for code lengths.
    fn dynamic_start(&mut self, lengths: usize, distances: usize, lens: &[u8]) -> &mut Self {
        const ORDER: [usize; 19] = [
            16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
        ];
        self.put(1 | 2 << 1, 3)
            .put(lengths - 257, 5)
            .put(distances - 1, 5)
            .put(19 - 4, 4);
        self.codes[0] = codes(lens);
        ORDER
            .iter()
            .fold(self, |it, &symbol| it.put(lens[symbol].into(), 3))
    }

    /// The last block.
    fn dynamic(&mut self, lengths: &[u8], distances: &[u8]) -> &mut Self {
        let four_bits = lens(19, (0..16).map(|symbol| (symbol, 4)));
        self.dynamic_start(lengths.len(), distances.len(), &four_bits);
        for &len in lengths.iter().chain(distances) {
            self.symbol(len.into());
        }
        self.codes = [codes(lengths), codes(distances)];
        self
    }

    fn symbol(&mut self, symbol: usize) -> &mut Self {
        let (code, len) = self.codes[0][symbol];
        self.put(code, len)
    }

    fn literal(&mut self, byte: u8) -> &mut Self {
        self.data.push(byte);
        self.symbol(byte.into())
    }

    /// Each is a symbol, the least value that it stands for, its extra bits, and the value.
    fn copy(
        &mut self,
        len: (usize, usize, u8, usize),
        distance: (usize, usize, u8, usize),
    ) -> &mut Self {
        self.symbol(len.0).put(len.3 - len.1, len.2);
        let (code, code_len) = self.codes[1][distance.0];
        self.put(code, code_len)
            .put(distance.3 - distance.1, distance.2);
        for _ in 0..len.3 {
            let byte = self
                .data
                .len()
                .checked_sub(distance.3)
                .map_or(0, |at| self.data[at]);
            self.data.push(byte);
        }
        self
    }

    #[track_caller]
    fn result(&self) -> Result<(), Problem> {
        let contents = contents(method::DEFLATE64, &self.bytes, &self.data);
        let [all, pieces] = decode(contents, &self.bytes);
        assert!(all == pieces);
        all.map(|all| assert!(all == self.data))
    }
}

fn damaged(damage: Damage) -> Result<(), Problem> {
    Err(Problem::Inflate(damage.into()))
}

/// Symbol, least value and extra bits, for values that go on where those of the symbol before end.
fn table(first: usize, mut least: usize, extra_bits: &[u8]) -> Vec<(usize, usize, u8)> {
    let rows = extra_bits.iter().enumerate().map(|(at, &bits)| {
        least += 1 << bits;
        (first + at, least - (1 << bits), bits)
    });
    rows.collect()
}

const LONG: (usize, usize, u8) = (285, 3, 16);

fn long(len: usize) -> (usize, usize, u8, usize) {
    (LONG.0, LONG.1, LONG.2, len)
}

#[test]
fn every_length_and_distance() {
    let length_bits = [[0; 4], [0; 4], [1; 4], [2; 4], [3; 4], [4; 4], [5; 4]].concat();
    let distance_bits: Vec<u8> = (0..32).map(|it: u8| (it / 2).saturating_sub(1)).collect();
    let ends = |(symbol, least, bits): (usize, usize, u8)| {
        [least, least + (1 << bits) - 1].map(|value| (symbol, least, bits, value))
    };
    let (mut writer, mut random) = (Writer::default(), Random(1));
    writer
        .stored(false, &random.bytes(65535))
        .fixed(true)
        .literal(200);
    let lengths = table(257, 3, &length_bits).into_iter().chain([LONG]);
    let distances = table(0, 1, &distance_bits).into_iter().flat_map(ends);
    for (len, distance) in lengths.flat_map(ends).cycle().zip(distances.rev()) {
        writer.copy(len, distance).literal(random.below(256) as u8);
    }
    assert_eq!(writer.symbol(256).result(), Ok(()));
}

#[test]
fn window_slides() {
    let (mut writer, mut random) = (Writer::default(), Random(1));
    for _ in 0..6 {
        writer
            .stored(false, &random.bytes(65535))
            .fixed(false)
            .literal(1);
        writer.copy(long(65538), (31, 49153, 14, 65536)).symbol(256);
    }
    assert_eq!(writer.stored(true, b"").result(), Ok(()));
}

#[test]
fn codes_of_any_length() {
    let steps = |first| {
        (1..15)
            .chain([15, 15])
            .enumerate()
            .map(move |(at, len)| (first + at, len))
    };
    let lengths = lens(286, steps(243).take(14).chain([(257, 15), (285, 15)]));
    let mut writer = Writer::default();
    writer
        .stored(false, &Random(1).bytes(65535))
        .dynamic(&lengths, &lens(32, steps(16)));
    for _ in 0..200 {
        (243..=255).for_each(|byte| _ = writer.literal(byte));
        writer.copy(long(4), (31, 49153, 14, 65000));
        writer.copy((257, 3, 0, 3), (16, 257, 7, 300));
    }
    assert_eq!(writer.symbol(256).result(), Ok(()));
}

#[test]
fn many_headers() {
    let mut writer = Writer::default();
    for byte in 0..=255 {
        writer
            .fixed(false)
            .literal(byte)
            .symbol(256)
            .stored(false, &[byte; 7]);
    }
    let lengths = lens(286, (0..286).map(|it| (it, if it < 226 { 8 } else { 9 })));
    assert_eq!(
        writer.dynamic(&lengths, &[5; 32]).symbol(256).result(),
        Ok(())
    );
}

#[test]
fn fixed_codes_come_back() {
    let mut writer = Writer::default();
    writer.fixed(false).literal(1).symbol(256);
    let header_at = writer.bits;
    writer.dynamic(&lens(257, [(2, 1), (256, 1)]), &[0]);
    writer.bytes[header_at / 8] &= !(1 << (header_at % 8));
    writer.literal(2).symbol(256);
    writer.fixed(false).literal(3).symbol(256);
    assert_eq!(writer.fixed(true).literal(4).symbol(256).result(), Ok(()));
}

#[test]
fn longest_header_wherever_the_input_pauses() {
    let seven_bits = [0, 5, 8, 9].map(|symbol| (symbol, 7));
    let code = lens(
        19,
        (1..5)
            .map(|it| (it, it as u8))
            .chain([(6, 5)])
            .chain(seven_bits),
    );
    let lengths = lens(286, (0..286).map(|it| (it, if it < 226 { 8 } else { 9 })));
    for len in 290..330 {
        let mut writer = Writer::default();
        writer.stored(false, &vec![1; len]).fixed(false);
        // It starts at the last bit of a byte.
        (200..205).for_each(|byte| _ = writer.literal(byte));
        writer.symbol(256).dynamic_start(286, 32, &code);
        for &len in lengths.iter().chain(&[5; 32]) {
            writer.symbol(len.into());
        }
        writer.codes[0] = codes(&lengths);
        (0..=255).for_each(|byte| _ = writer.literal(byte));
        assert_eq!(writer.symbol(256).result(), Ok(()));
    }
}

#[test]
fn incomplete_codes() {
    let block = |lengths: &[(usize, u8)], distances: &[u8]| {
        let lengths = lens(258, lengths.iter().copied());
        Writer::default().dynamic(&lengths, distances).clone()
    };
    let complete = [(b'a'.into(), 1), (256, 2), (257, 2)];
    assert_eq!(block(&[(256, 1)], &[0]).symbol(256).result(), Ok(()));
    for distances in [&[1][..], &[2], &[15, 3]] {
        let mut writer = block(&complete, distances);
        writer.literal(b'a').copy((257, 3, 0, 3), (0, 1, 0, 1));
        assert_eq!(writer.symbol(256).result(), Ok(()));
    }

    let unused = block(&[(256, 1)], &[0]).put(0xffff, 16).result();
    assert_eq!(unused, damaged(Damage::LiteralLengthCode));
    for distances in [[0], [1], [2], [15]] {
        let mut writer = block(&complete, &distances);
        writer
            .literal(b'a')
            .symbol(257)
            .put(0xffff, 16)
            .data
            .extend(b"aaa");
        assert_eq!(writer.result(), damaged(Damage::DistanceCode));
    }

    let lengths = damaged(Damage::LiteralLengthsSet);
    assert_eq!(block(&[(256, 2)], &[0]).result(), lengths);
    assert_eq!(block(&[(0, 1), (1, 1), (256, 1)], &[0]).result(), lengths);
    assert_eq!(
        block(&complete, &[1; 3]).result(),
        damaged(Damage::DistancesSet)
    );
    let missing = block(&[(0, 1), (1, 1)], &[0]).result();
    assert_eq!(missing, damaged(Damage::MissingEndOfBlock));
}

#[test]
fn repeated_lengths() {
    let code = lens(
        19,
        [(0, 3), (1, 3), (8, 3), (9, 3), (16, 2), (17, 3), (18, 3)],
    );
    let start = || Writer::default().dynamic_start(257, 9, &code).clone();

    let mut writer = start();
    writer
        .symbol(1)
        .symbol(18)
        .put(127, 7)
        .symbol(18)
        .put(96, 7)
        .symbol(17)
        .put(7, 3);
    writer
        .symbol(1)
        .symbol(0)
        .symbol(16)
        .put(2, 2)
        .symbol(17)
        .put(0, 3);
    writer.codes[0] = codes(&lens(257, [(0, 1), (256, 1)]));
    assert_eq!(writer.literal(0).symbol(256).result(), Ok(()));

    let repeat = damaged(Damage::BitLengthRepeat);
    assert_eq!(start().symbol(16).put(0, 9).result(), repeat);
    assert_eq!(
        start()
            .symbol(18)
            .put(127, 7)
            .symbol(18)
            .put(118, 7)
            .result(),
        repeat
    );
    for lens in [
        lens(19, []),
        lens(19, [(0, 1)]),
        lens(19, [(0, 1), (1, 1), (2, 1)]),
    ] {
        let result = Writer::default().dynamic_start(257, 1, &lens).result();
        assert_eq!(result, damaged(Damage::CodeLengthsSet));
    }
}

#[test]
fn symbols_that_stand_for_nothing() {
    let lengths = lens(288, [(b'a'.into(), 2), (256, 2), (286, 2), (287, 2)]);
    let block = || Writer::default().dynamic(&lengths, &[1; 2]).clone();
    assert_eq!(block().literal(b'a').symbol(256).result(), Ok(()));
    for symbol in [286, 287] {
        let used = block().symbol(symbol).put(0, 32).result();
        assert_eq!(used, damaged(Damage::LiteralLengthCode));
    }
}

#[test]
fn other_damage() {
    assert_eq!(
        Writer::default().put(7, 3).result(),
        damaged(Damage::BlockType)
    );
    let stored = Writer::default().put(1, 8).put(1, 16).put(1, 16).result();
    assert_eq!(stored, damaged(Damage::StoredLengths));
    let stored = Writer::default()
        .put(1, 8)
        .put(1, 16)
        .put(0xffff, 16)
        .result();
    assert_eq!(stored, damaged(Damage::StoredLengths));
    for symbol in [286, 287] {
        let result = Writer::default().fixed(true).symbol(symbol).result();
        assert_eq!(result, damaged(Damage::LiteralLengthCode));
    }
    let far = Writer::default()
        .fixed(true)
        .literal(1)
        .copy(long(3), (1, 2, 0, 2))
        .result();
    assert_eq!(far, damaged(Damage::DistanceTooFarBack));
}

#[test]
fn any_end_but_the_right_one() {
    let mut writer = Writer::default();
    writer
        .stored(false, b"abc")
        .fixed(false)
        .literal(1)
        .copy(long(900), (2, 3, 0, 3))
        .symbol(256);
    let lengths = lens(257, [(0, 1), (256, 1)]);
    writer.dynamic(&lengths, &[0]).literal(0).symbol(256);
    assert_eq!(writer.result(), Ok(()));
    while writer.bytes.len() > 1 {
        writer.bytes.pop();
        assert_eq!(writer.result(), Err(Problem::IncompleteStream));
    }
}

#[test]
fn written_by_7_zip() {
    let listing = read(include_bytes!("deflate64.bin")).unwrap();
    assert_eq!(listing[0].1.as_ref().map(Vec::len), Ok(130_300));
}
