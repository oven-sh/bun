use bun_zip::{Checksum, Contents, Limit, Problem, Progress, Reader, Source, ZstdStream, method};
use bun_zlib::Damage;
use bun_zlib::deflate::Container;
use bun_zlib::inflate::free_spare_memory;
use bun_zlib::one_shot::{Level, compress_to_vec};

use crate::build::*;
use crate::kernels::crc32;
use crate::lane_kernels::IS_SUPPORTED;

pub(crate) fn contents(method: u16, compressed: &[u8], data: &[u8]) -> Contents {
    Contents {
        method,
        flags: 0,
        crc32: crc32(data),
        size: data.len() as u64,
        size_step: 0,
        compressed_size: compressed.len() as u64,
        offset: 0,
        encryption: None,
    }
}

/// With the kernels that inflate, and without.
pub(crate) fn on_any_cpu<T>(run: impl Fn() -> T) -> [T; 2] {
    [false, true].map(|is_supported| {
        IS_SUPPORTED.set(is_supported);
        free_spare_memory();
        run()
    })
}

fn deflated(data: &[u8]) -> Vec<u8> {
    compress_to_vec(data, Container::Raw, Level::DEFAULT).unwrap()
}

fn zstd(data: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    bun_zstd::compress_append(&mut out, data, 3).unwrap();
    out
}

/// A frame that does not say how long it is.
fn zstd_stream(data: &[u8]) -> Vec<u8> {
    let (mut stream, mut out) = (ZstdStream::new(3, None), Vec::new());
    stream.write(data, &mut out).unwrap();
    stream.finish(&mut out).unwrap();
    out
}

/// `data` has no matches long enough for the two kinds of DEFLATE to differ.
pub(crate) fn each_method(data: &[u8]) -> [(u16, Vec<u8>); 7] {
    let (first, second) = data.split_at(data.len() / 3);
    let skippable = bytes![0x184D_2A50u32, 3u32, "abc"];
    let frames = bytes![skippable, zstd(first), zstd_stream(second), skippable];
    [
        (method::STORE, data.to_vec()),
        (method::DEFLATE, deflated(data)),
        (method::DEFLATE64, deflated(data)),
        (method::ZSTD, zstd(data)),
        (method::ZSTD, zstd_stream(data)),
        (method::ZSTD, frames),
        (method::ZSTD_DEPRECATED, zstd(data)),
    ]
}

pub(crate) fn in_pieces<S: Source + ?Sized>(
    reader: &mut Reader<'_>,
    source: &S,
    contents: Contents,
    max: usize,
) -> Result<Vec<u8>, S::Error> {
    let started = reader.start(contents, Checksum::Verify);
    started.map_err(bun_zip::Error::from)?;
    let mut out = Vec::new();
    loop {
        let before = out.len();
        let progress = reader.read(source, &mut out, max)?;
        assert!(out.len() - before <= max.max(1));
        if progress == Progress::Done {
            return Ok(out);
        }
        assert!(out.len() - before == max.max(1) && (out.len() as u64) < contents.size);
    }
}

/// At once, and in pieces, which agree however small they are.
pub(crate) fn decode(contents: Contents, source: &[u8]) -> [Result<Vec<u8>, Problem>; 2] {
    let [without, with] = on_any_cpu(|| decode_here(contents, source));
    assert!(without == with);
    with
}

fn decode_here(contents: Contents, source: &[u8]) -> [Result<Vec<u8>, Problem>; 2] {
    let (mut reader, mut out) = (Reader::default(), b"-".to_vec());
    let all = reader.read_all(source, contents, Checksum::Verify, &mut out);
    assert!(all.is_ok() || out == b"-");
    let all = all.map(|()| out.split_off(1)).map_err(|it| it.problem);

    let file = Sparse::<600>::of(source);
    let from_file = reader.read_all(&file, contents, Checksum::Verify, &mut Vec::new());
    assert_eq!(from_file.err().map(Failure::problem), all.clone().err());
    let pieces = in_pieces(&mut reader, source, contents, 1000).map_err(|it| it.problem);
    for max in [77, usize::MAX] {
        let from_file = in_pieces(&mut reader, &file, contents, max);
        assert!(from_file.map_err(Failure::problem) == pieces);
    }
    [all, pieces]
}

#[test]
fn any_length() {
    let text = Random(1).text(400_000);
    for len in [0, 1, 2, 76, 77, 78, 154, 1000, 1001, 70_000, text.len()] {
        for (method, compressed) in each_method(&text[..len]) {
            let results = decode(contents(method, &compressed, &text[..len]), &compressed);
            assert!(results.iter().all(|it| it.as_deref() == Ok(&text[..len])));
        }
    }
}

#[test]
fn byte_by_byte() {
    let (text, mut reader) = (Random(1).text(2000), Reader::default());
    for (method, compressed) in each_method(&text) {
        let source = bytes!["before", compressed, "behind"];
        let contents = Contents {
            offset: 6,
            ..contents(method, &compressed, &text)
        };
        for max in [0, 1] {
            assert!(in_pieces(&mut reader, &source[..], contents, max).unwrap() == text);
        }
    }
}

#[test]
fn what_is_not_supported() {
    let plain = contents(method::STORE, b"", b"");
    for bit in 0..16 {
        let expected = match bit {
            0 | 6 | 13 => Err(Problem::Encrypted),
            5 => Err(Problem::PatchData),
            _ => Ok(vec![]),
        };
        let flagged = Contents {
            flags: 1 << bit,
            ..plain
        };
        assert_eq!(flagged.check(), expected.clone().map(drop));
        assert_eq!(decode(flagged, b""), [expected.clone(), expected]);
    }
    for method in [1, 6, 12, 14, 95, 98, 99] {
        let unknown = Err(Problem::UnknownMethod(method));
        assert_eq!(
            decode(Contents { method, ..plain }, b""),
            [unknown.clone(), unknown]
        );
    }
}

#[test]
fn nothing_at_all_for_an_empty_file() {
    for (method, _) in each_method(b"") {
        assert_eq!(
            decode(contents(method, b"", b""), b""),
            [Ok(vec![]), Ok(vec![])]
        );
        let (produced, expected) = (0, 1);
        let missing = [
            Err(Problem::WrongSize { produced, expected }),
            Err(Problem::Truncated { produced, expected }),
        ];
        assert_eq!(decode(contents(method, b"", b"-"), b""), missing);
    }
}

#[test]
fn other_size_than_announced() {
    let text = Random(1).text(3000);
    for (method, compressed) in each_method(&text) {
        let (right, produced) = (contents(method, &compressed, &text), 3000);
        for expected in [3001, 1 << 40, (1 << 53) - 1] {
            let too_little = [
                Err(Problem::WrongSize { produced, expected }),
                Err(Problem::Truncated { produced, expected }),
            ];
            assert_eq!(
                decode(
                    Contents {
                        size: expected,
                        ..right
                    },
                    &compressed
                ),
                too_little
            );
        }
        for expected in [0, 1, 2000, 2999] {
            let too_much = match method {
                method::STORE => [
                    Problem::WrongSize { produced, expected },
                    Problem::InflatesBeyond(expected),
                ],
                method::DEFLATE | method::DEFLATE64 => [Problem::InflatesBeyond(expected); 2],
                _ => [Problem::DecompressesBeyond(expected); 2],
            };
            assert_eq!(
                decode(
                    Contents {
                        size: expected,
                        ..right
                    },
                    &compressed
                ),
                too_much.map(Err)
            );
        }
    }
}

#[test]
fn no_more_memory_than_announced() {
    let zeros = vec![0; 10 << 20];
    for (method, compressed) in [
        (method::DEFLATE, deflated(&zeros)),
        (method::ZSTD, zstd(&zeros)),
    ] {
        let contents = contents(method, &compressed, &zeros[..100]);
        on_any_cpu(|| {
            let (mut reader, mut out) = (Reader::default(), Vec::new());
            let read = reader.read_all(&compressed[..], contents, Checksum::Ignore, &mut out);
            assert!(read.is_err() && out.capacity() < 100_000);
        });
    }
}

#[test]
fn room_for_what_is_announced_and_no_more() {
    for (text, len) in [(0, (1 << 20) + 1), (0, 3 << 20), (50_000, 3 << 20)] {
        let mut data = Random(1).text(text);
        data.resize(len, 0);
        let compressed = deflated(&data);
        let contents = contents(method::DEFLATE, &compressed, &data);
        let inflated = Contents {
            size: 1 << 40,
            ..contents
        };
        on_any_cpu(|| {
            let [mut out, mut other] = [Vec::new(), Vec::new()];
            let mut reader = Reader::default();
            let read = reader.read_all(&compressed[..], contents, Checksum::Verify, &mut out);
            assert!(read.is_ok() && out.capacity() < len + 1000);
            let read = reader.read_all(&compressed[..], inflated, Checksum::Verify, &mut other);
            assert!(read.is_err() && other.capacity() < 3 * len);
        });
    }
}

#[test]
fn checksum() {
    let text = Random(1).text(3000);
    for (method, compressed) in each_method(&text) {
        let wrong = Contents {
            crc32: crc32(&text) ^ 1,
            ..contents(method, &compressed, &text)
        };
        assert_eq!(
            decode(wrong, &compressed),
            [Problem::WrongCrc32; 2].map(Err)
        );
        let mut out = Vec::new();
        let read = Reader::default().read_all(&compressed[..], wrong, Checksum::Ignore, &mut out);
        assert!(read.is_ok() && out == text);
    }
}

#[test]
fn stream_that_does_not_fill_its_place() {
    for len in [10, 3000] {
        let text = Random(1).text(len);
        for (method, compressed) in each_method(&text).into_iter().skip(1) {
            for missing in [1, 2, 3, 9, compressed.len() / 2, compressed.len() - 1] {
                let short = &compressed[..compressed.len() - missing];
                let results = decode(contents(method, short, &text), &compressed);
                assert_eq!(results, [Problem::IncompleteStream; 2].map(Err));
            }
            for more in [1, 4, 29, 30, 1000] {
                let long = bytes![compressed, vec![0; more]];
                let expected = match method {
                    method::DEFLATE | method::DEFLATE64 if more < 30 => Ok(text.clone()),
                    method::DEFLATE | method::DEFLATE64 => Err(Problem::DataBehindStream),
                    _ => Err(Problem::Decompress(bun_zstd::Error::PrefixUnknown)),
                };
                let results = decode(contents(method, &long, &text), &long);
                assert!(results == [expected.clone(), expected]);
            }
        }
    }
}

#[test]
fn nothing_in_all_its_forms() {
    let empty = |method, compressed: &[u8]| contents(method, compressed, b"");
    let stored = empty(method::STORE, b"");
    for stream in [&b""[..], b"\x03\0", b"\x01\0\0\xff\xff"] {
        for method in [method::STORE, method::DEFLATE] {
            assert_eq!(
                decode(empty(method, stream), stream),
                [Ok(vec![]), Ok(vec![])]
            );
        }
        assert_eq!(empty(method::STORE, stream).for_copy(), stored);
    }
    for method in [method::DEFLATE, method::ZSTD] {
        assert_eq!(empty(method, b"").for_copy(), stored);
    }
    for stream in [&b"\x4b\x04\0"[..], b"ab", b"\x03\0\0\0\0\0"] {
        assert!(
            decode(empty(method::STORE, stream), stream)
                .iter()
                .all(Result::is_err)
        );
    }
    let with = |change: fn(&mut Contents)| {
        let mut contents = empty(method::STORE, b"\x03\0");
        change(&mut contents);
        contents.for_copy() == contents
    };
    assert!(with(|it| it.size = 1) && with(|it| it.crc32 = 1) && with(|it| it.flags = 1));
    assert!(with(|it| it.compressed_size = 6) && with(|it| it.method = method::DEFLATE));
}

#[test]
fn size_that_has_lost_its_high_bits() {
    let text = Random(1).text(3500);
    let compressed = deflated(&text);
    let read = |size, size_step, max: usize| {
        let (mut reader, mut out) = (Reader::default(), Vec::new());
        let cut = Contents {
            size,
            size_step,
            ..contents(method::DEFLATE, &compressed, &text)
        };
        reader.start(cut, Checksum::Verify)?;
        loop {
            let before = out.len();
            let progress = reader.read(&compressed[..], &mut out, max);
            assert!(out.len() - before <= max.saturating_add(1));
            if progress.map_err(|it| it.problem)? == Progress::Done {
                return Ok(out == text);
            }
        }
    };
    for max in [1, 499, 500, 501, 1000, usize::MAX] {
        on_any_cpu(|| {
            for size in [500, 1500, 3500] {
                assert_eq!(read(size, 1000, max), Ok(true));
            }
            assert_eq!(read(0, 500, max), Ok(true));
            for (size, step) in [(500, 0), (499, 1000), (501, 1000), (3499, 1000)] {
                assert_eq!(read(size, step, max), Err(Problem::InflatesBeyond(size)));
            }
            let (produced, expected) = (3500, 4500);
            let truncated = Problem::Truncated { produced, expected };
            assert_eq!(read(expected, 1000, max), Err(truncated));
        });
    }
}

#[test]
fn more_than_the_size_is_taken_from_what_all_share() {
    let text = Random(1).text(2500);
    let compressed = deflated(&text);
    let cut = Contents {
        size: 500,
        size_step: 1000,
        ..contents(method::DEFLATE, &compressed, &text)
    };
    let over = Problem::ContentsOverLimit(0);
    for (left, expected) in [
        (4000, [Ok(()), Ok(())]),
        (3999, [Ok(()), Err(over)]),
        (1999, [Err(over), Err(over)]),
    ] {
        let limit = Limit::new(left, over);
        let results = [(); 2].map(|()| {
            let mut reader = Reader::new(None, &limit);
            let read = reader.read_all(&compressed[..], cut, Checksum::Verify, &mut Vec::new());
            read.map_err(|it| it.problem)
        });
        assert_eq!(results, expected);
    }

    let (wrong, limit) = (Contents { size: 2499, ..cut }, Limit::new(1, over));
    let mut reader = Reader::new(None, &limit);
    let read = reader.read_all(&compressed[..], wrong, Checksum::Verify, &mut Vec::new());
    assert_eq!(
        read.map_err(|it| it.problem),
        Err(Problem::InflatesBeyond(2499))
    );
}

#[test]
fn limit_is_not_passed_by_far() {
    let text = Random(1).text(4 << 20);
    let compressed = deflated(&text);
    let cut = Contents {
        size: 0,
        size_step: text.len() as u64,
        ..contents(method::DEFLATE, &compressed, &text)
    };
    let over = Problem::ContentsOverLimit(0);
    let limit = Limit::new(1, over);
    let (mut reader, mut out) = (Reader::new(None, &limit), Vec::new());
    reader.start(cut, Checksum::Verify).unwrap();
    let read = reader.read(&compressed[..], &mut out, usize::MAX);
    assert_eq!(read.map_err(|it| it.problem), Err(over));
    assert!(out.len() <= (1 << 20) + 1);
}

#[test]
fn damage() {
    let expected = Problem::Inflate(Damage::BlockType.into());
    assert_eq!(
        decode(contents(method::DEFLATE, &[7], b"-"), &[7]),
        [expected; 2].map(Err)
    );
}

#[test]
fn error_ends_the_entry() {
    let (mut reader, mut out) = (Reader::default(), Vec::new());
    assert_eq!(reader.read(&b""[..], &mut out, 1), Ok(Progress::Done));
    let text = Random(1).text(3000);
    for (method, compressed) in each_method(&text) {
        let contents = contents(method, &compressed, &text);
        let mut source = Sparse::<600>::of(&compressed);
        source.lasts_for = 1;
        reader.start(contents, Checksum::Verify).unwrap();
        let failure = (0..).find_map(|_| reader.read(&source, &mut out, 100).err());
        assert_eq!(failure, Some(Failure::Io));
        assert_eq!(reader.read(&source, &mut out, 1), Ok(Progress::Done));

        reader.start(contents, Checksum::Verify).unwrap();
        let encrypted = Contents {
            flags: 1,
            ..contents
        };
        assert!(reader.start(encrypted, Checksum::Verify).is_err());
        assert_eq!(reader.read(&source, &mut out, 1), Ok(Progress::Done));

        let short = &compressed[..compressed.len() - 1];
        let read = reader.read_all(short, contents, Checksum::Verify, &mut out);
        assert_eq!(read, Err(Problem::UnexpectedEnd.into()));
    }
}

#[test]
fn nothing_is_read_twice() {
    let mut random = Random(1);
    let data = bytes![
        random.bytes(300_000),
        vec![0; 1_000_000],
        random.text(700_000)
    ];
    for (method, compressed) in [
        (method::DEFLATE, deflated(&data)),
        (method::ZSTD, zstd(&data)),
    ] {
        let (contents, source) = (
            contents(method, &compressed, &data),
            Sparse::<65536>::of(&compressed),
        );
        for max in [1000, 65536, usize::MAX] {
            on_any_cpu(|| {
                let read = in_pieces(&mut Reader::default(), &source, contents, max);
                assert!(read.unwrap() == data);
                assert_eq!(source.bytes_read.take(), compressed.len());
                assert_eq!(source.reads.take(), compressed.len().div_ceil(65536));
            });
        }
    }
}
