//! One stream of more than 4 GiB for each test case, where positions and lengths go round.
#![no_main]

use bun_zlib::deflate::{self, Flush, Options};
use bun_zlib::{Deflater, Inflater, inflate, one_shot};
use fuzz_compression::deflate::{data, streams, zlib};
use fuzz_compression::{Choices, fuzz};

fuzz!(run);

const LEN: usize = 17 << 28;

fn run(mut choices: Choices<'_>) {
    choices.pick(&[in_pieces, at_once, one_block])(choices);
}

fn one_block(choices: Choices<'_>) {
    let [start, piece] = streams::endless(choices);
    let (mut inflater, mut reference) = (
        Inflater::new(inflate::Container::Raw),
        zlib::Inflater::new(-15).unwrap(),
    );
    inflater.set_dictionary(&[7; 32768]).unwrap();
    reference.set_dictionary(&[7; 32768]);
    let (mut out, mut expected) = (vec![], vec![0; 64 << 20]);
    assert!(piece.len() >= 256, "too short to get there");
    let (mut read, mut written) = (0, 0);
    while 8 * read < LEN || written < LEN {
        let input = if read == 0 { &start } else { &piece };
        out.clear();
        assert_eq!(
            inflater.inflate_to_vec(&mut &input[..], &mut out, usize::MAX),
            Ok(inflate::Status::NeedsInput)
        );
        let len = reference.inflate(&mut &input[..], &mut expected, 0).1;
        assert!(out == expected[..len] && len != 0);
        (read, written) = (read + input.len(), written + len);
    }
}

fn piece(choices: Choices<'_>) -> Vec<u8> {
    let mut piece = data::expand(choices, 1 << 20);
    piece.resize(piece.len().max(1), 0);
    piece.repeat((1usize << 16).div_ceil(piece.len()))
}

fn at_once(mut choices: Choices<'_>) {
    let (level, is_one_shot) = (choices.below(10) as i32, choices.flag());
    let (mut input, mut compressed, mut out) = (piece(choices), vec![], vec![]);
    let (period, container) = (input.len(), deflate::Container::Gzip);
    data::repeat(&mut input, period, LEN);
    if is_one_shot {
        compressed =
            one_shot::compress_to_vec(&input, container, one_shot::Level::new(level).unwrap())
                .unwrap();
    } else {
        let options = Options {
            level: level.try_into().unwrap(),
            ..Options::default()
        };
        deflate::compress(&input, &mut compressed, container, options).unwrap();
    }
    let status = Inflater::new(inflate::Container::Gzip).inflate_to_vec(
        &mut &compressed[..],
        &mut out,
        usize::MAX,
    );
    assert!(status == Ok(inflate::Status::StreamEnd) && out == input);
    let (mut reference, mut code) = (zlib::Inflater::new(31).unwrap(), 0);
    for mut piece in compressed.chunks(1 << 16) {
        code = reference.inflate(&mut piece, &mut out[..1 << 27], 0).0;
    }
    assert_eq!(code, zlib::STREAM_END);
}

fn in_pieces(mut choices: Choices<'_>) {
    let (level, strategy) = (choices.below(10) as i32, choices.below(5) as i32);
    let (level, strategy) = (level.try_into().unwrap(), strategy.try_into().unwrap());
    let options = Options {
        level,
        strategy,
        window_bits: 15 - choices.byte() % 7,
        memory_level: 8,
    };
    let (flush, piece) = (choices.pick(&[Flush::None, Flush::Sync]), piece(choices));
    let mut deflater = Deflater::new(deflate::Container::Gzip, options).unwrap();
    let (mut inflater, mut reference) = (
        Inflater::new(inflate::Container::Gzip),
        zlib::Inflater::new(31).unwrap(),
    );
    let (mut compressed, mut out, mut expected) = (vec![], vec![], vec![0; 8 << 20]);
    let mut sums = [0; 2];
    for left in (0..LEN.div_ceil(piece.len())).rev() {
        compressed.clear();
        out.clear();
        deflater
            .deflate_to_vec(
                &piece,
                &mut compressed,
                if left == 0 { Flush::Finish } else { flush },
            )
            .unwrap();
        let status = inflater
            .inflate_to_vec(&mut &compressed[..], &mut out, usize::MAX)
            .unwrap();
        let (code, len) = reference.inflate(&mut &compressed[..], &mut expected, 0);
        assert!(out == expected[..len]);
        assert_eq!(
            [
                status == inflate::Status::StreamEnd,
                code == zlib::STREAM_END
            ],
            [left == 0; 2]
        );
        sums = [zlib::adler32(sums[0], &piece), zlib::adler32(sums[1], &out)];
    }
    assert_eq!(sums[0], sums[1]);
}
