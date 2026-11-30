use bun_deflate::Level;
use bun_zip::{Compression, Compressor, PART_LEN, Sum, ZstdStream, method, size_limit};

use crate::build::*;
use crate::contents::{contents, decode};
use crate::kernels::crc32;

#[track_caller]
fn decodes_to(method: u16, compressed: &[u8], data: &[u8]) {
    let results = decode(contents(method, compressed, data), compressed);
    assert!(results.iter().all(|it| it.as_deref() == Ok(data)));
}

#[test]
fn sums_add_up() {
    let data = Random(1).bytes(70_000);
    let whole = Sum::of(&data);
    assert_eq!((whole.crc32, whole.size), (crc32(&data), 70_000));
    for at in [0, 1, 2, 3, 4, 5, 255, 256, 4464, 65_536, 69_999, 70_000] {
        let (front, back) = data.split_at(at);
        assert_eq!(Sum::of(front).and(Sum::of(back)), whole);
    }
    let parts = data.chunks(999).map(Sum::of);
    assert_eq!(parts.fold(Sum::default(), Sum::and), whole);

    // Of 8 GiB of zeros
    let zeros = (0..33).fold(Sum::of(&[0]), |sum, _| sum.and(sum));
    assert_eq!((zeros.crc32, zeros.size), (0x41d9_12ff, 8 * GIB));
    assert_eq!(Sum::of(b"a").and(zeros).crc32, 0xb654_7805);
}

#[test]
fn stored_unless_it_shrinks() {
    let (mut compressor, mut random) = (Compressor::default(), Random(1));
    let cases = [
        (Compression::Store, method::STORE),
        (Compression::Deflate(Level::DEFAULT), method::DEFLATE),
        (Compression::Zstd(3), method::ZSTD),
    ];
    for (compression, method) in cases {
        assert_eq!(compression.method(), method);
        let mut out = b"-".to_vec();
        for data in [vec![], vec![1], random.bytes(5000)] {
            assert_eq!(
                compressor.whole(&data, compression, &mut out),
                Ok(method::STORE)
            );
            assert_eq!(out, b"-");
        }
        let text = random.text(5000);
        assert_eq!(compressor.whole(&text, compression, &mut out), Ok(method));
        if method != method::STORE {
            decodes_to(method, &out[1..], &text);
        }
    }

    // Both take 31 bytes.
    let best = Compression::Deflate(Level::new(12).unwrap());
    for (repeated, method) in [("abcde", method::STORE), ("abcdef", method::DEFLATE)] {
        let text = bytes!["abcdefghijklmnopqrst", repeated, "UVWXYZ"];
        assert_eq!(compressor.whole(&text, best, &mut vec![0; 9]), Ok(method));
    }
}

#[test]
fn parts() {
    let (mut compressor, mut random) = (Compressor::default(), Random(1));
    let data = bytes![random.text(50_000), random.bytes(50_000)];
    for len in [0, 10, 90_000, data.len()] {
        let (mut out, (parts, last)) = (Vec::new(), data[..len].as_chunks::<30_000>());
        for part in parts {
            (compressor.part(part, Level::DEFAULT, false, &mut out)).unwrap();
        }
        (compressor.part(last, Level::DEFAULT, true, &mut out)).unwrap();
        decodes_to(method::DEFLATE, &out, &data[..len]);
    }
}

#[test]
fn zstd_stream() {
    let mut random = Random(1);
    let data = bytes![random.bytes(400_000), random.text(300_000)];
    for (len, piece, is_known) in [
        (0, 1, true),
        (10, 1, false),
        (10, 1, true),
        (data.len(), 1000, false),
        (data.len(), data.len(), true),
    ] {
        let known = is_known.then_some(len as u64);
        let (mut stream, mut out) = (ZstdStream::new(1, known), Vec::new());
        for piece in data[..len].chunks(piece).chain([&[][..]]) {
            stream.write(piece, &mut out).unwrap();
        }
        stream.finish(&mut out).unwrap();
        decodes_to(method::ZSTD, &out, &data[..len]);
        // Either bit says that the frame header has the length.
        assert_eq!(out[4] & 0xe0 != 0, is_known);
        let (used, status) = bun_zstd::Decoder::new().step_growing(&out, &mut Vec::new(), len + 1);
        assert_eq!((used, status), (out.len(), Ok(bun_zstd::Status::Complete)));
    }
}

#[test]
fn zstd_window() {
    for (level, log) in [(16, 22), (19, 23), (20, 23), (22, 23)] {
        let (mut stream, mut out) = (ZstdStream::new(level, Some(1 << 24)), Vec::new());
        stream.write(&vec![0; 1 << 18], &mut out).unwrap();
        assert_eq!(out[5], (log - 10) << 3);
    }
}

#[test]
fn limit_holds_for_what_does_not_shrink() {
    let data = Random(1).bytes(PART_LEN + 1);
    for len in [0, 1, 5001, data.len()] {
        let bound =
            |part: &[u8]| bun_deflate::compress_bound(part.len(), bun_deflate::Format::RawPart);
        let parts: usize = data[..len].chunks(PART_LEN).map(bound).sum();
        assert!((parts + bound(&[])) as u64 <= size_limit(len as u64));

        let (mut stream, mut out) = (ZstdStream::new(1, None), Vec::new());
        stream.write(&data[..len], &mut out).unwrap();
        stream.finish(&mut out).unwrap();
        assert!(out.len() as u64 <= size_limit(len as u64));
    }
    assert_eq!(size_limit(1 << 32), (1 << 32) + (1 << 25) + 1024);
    assert_eq!(size_limit(u64::MAX), u64::MAX);
}
