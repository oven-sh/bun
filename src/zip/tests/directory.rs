use bun_zip::{Archive, Contents, Header, Problem, Source};

use crate::build::*;

fn two() -> [Raw; 2] {
    [Raw::stored("a", "first"), Raw::stored("b", "other")]
}

#[test]
fn what_an_entry_tells() {
    let entries = two().map(|it| {
        it.with(|it| {
            it.local.extra = field(0x7875, &it.local.name);
            (it.local.flags, it.central.flags) = (2, 4);
        })
    });
    let bytes = archive(&entries);
    let mut archive = Archive::open(&bytes[..]).unwrap();
    assert!(archive.entry_count() == 2 && archive.entry(2).is_none());
    assert_eq!(archive.append_offset(), Some(82));

    archive.locate(&bytes[..], |index| index == 1).unwrap();
    let [first, second] = [0, 1].map(|index| archive.entry(index).unwrap());
    assert_eq!((first.local_flags(), first.local_extra()), (None, &[][..]));
    assert_eq!(first.contents(), Err(Problem::InvalidLocalHeader));
    assert_eq!(second.local_offset(), 41);
    assert_eq!((second.size(), second.compressed_size()), (5, 5));
    assert_eq!(second.local_flags(), Some(2));
    let contents = Contents {
        method: 0,
        flags: 6,
        crc32: entries[1].central.crc32,
        size: 5,
        compressed_size: 5,
        offset: 77,
    };
    assert_eq!(second.contents(), Ok(contents));

    let before = archive.memory_cost();
    archive.locate(&bytes[..], |_| true).unwrap();
    assert_eq!(archive.entry(1).unwrap().contents(), Ok(contents));
    let extras: Vec<_> = archive.entries().map(|it| it.local_extra()).collect();
    assert_eq!(extras, [b"ux\x01\0a", b"ux\x01\0b"]);
    assert!((before + 1..before + 20).contains(&archive.memory_cost()));
    assert!(before > halves(&entries, 0).1.len() + 5 + 2 * 40);
    let empty = Archive::open(&end(0, 0, 0, b"")[..]).unwrap();
    assert_eq!(empty.entry_count(), 0);
}

#[test]
fn header_that_is_not_all_there() {
    let entry = Raw::stored("name", "").with(|it| {
        it.central.extra = field(0x99, b"extra");
        it.comment = b"comment".to_vec();
    });
    let header = entry.central_header(0);
    for len in 0..header.len() {
        let taken = Header::take(&mut &header[..len]);
        assert_eq!(taken.err(), Some(Problem::CentralOutOfBounds));
    }
    let (mut rest, other) = (&bytes![header, "rest"][..], bytes!["-", header]);
    let taken = Header::take(&mut rest).unwrap();
    assert_eq!((taken.raw_name(), rest), (&b"name"[..], &b"rest"[..]));
    let taken = Header::take(&mut &other[..46]);
    assert_eq!(taken.err(), Some(Problem::CentralSignature));

    let (front, directory) = halves(&two(), 0);
    let last = end(2, directory.len() + 1, front.len(), b"");
    let bytes = bytes![front, directory, "-", last];
    assert_eq!(names(&bytes), Err(Problem::CentralOutOfBounds));
}

#[test]
fn entry_on_another_disk() {
    let on = |disk, extra: Vec<u8>| {
        names(&archive(&[Raw::stored("a", "").with(|it| {
            (it.disk, it.central.extra) = (disk, extra);
        })]))
    };
    assert_eq!(on(1, vec![]), Err(Problem::MultiDisk));
    assert_eq!(on(u16::MAX, vec![]), Err(Problem::MultiDisk));
    assert_eq!(
        on(u16::MAX, field(1, &bytes![1u32])),
        Err(Problem::MultiDisk)
    );
    assert_eq!(on(u16::MAX, field(1, &bytes![0u32])), Ok("a".into()));
    let all = |disk: u32| field(1, &bytes![1u64, 1u64, 1u64, disk]);
    assert_eq!(on(u16::MAX, all(0)), Ok("a".into()));
    assert_eq!(on(u16::MAX, all(1)), Err(Problem::MultiDisk));
    let short = on(u16::MAX, field(1, &bytes![0u16]));
    assert_eq!(short, Err(Problem::TruncatedZip64Extra));
}

/// Size, compressed size and offset of an entry in 8 GiB, which has a placeholder for each that is `wanted`.
fn widened(wanted: [bool; 3], extra: Vec<u8>) -> Result<[u64; 3], Problem> {
    let [size, compressed_size, offset] = wanted.map(|it| if it { WIDE } else { 5 });
    let header = Raw::stored("a", "").with(|it| {
        (it.central.size, it.central.compressed_size) = (size, compressed_size);
        (it.offset, it.central.extra) = (Some(offset), extra);
    });
    let (header, start) = (header.central_header(0), 8 * GIB);
    let len = header.len() as u64;
    let record = end64(1, len, start, b"");
    let tail = bytes![header, record, locator(start + len), end_for_zip64()];
    let source = <Sparse>::new(vec![(100, LOCAL.to_vec()), (start, tail)]);
    let archive = Archive::open(&source).map_err(Failure::problem)?;
    let entry = archive.entry(0).unwrap();
    Ok([entry.size(), entry.compressed_size(), entry.local_offset()])
}

#[test]
fn zip64_field_has_what_is_missing() {
    for wanted in (0..8).map(|bits| [1, 2, 4].map(|bit| bits & bit != 0)) {
        let values = [11, 22, 33];
        let expected = [0, 1, 2].map(|at| if wanted[at] { values[at] } else { 5 });
        let only: Vec<u64> = expected.into_iter().filter(|&it| it != 5).collect();
        assert_eq!(widened(wanted, zip64(&only)), Ok(expected));
        let of_all = match wanted {
            [false, true, _] => Err(Problem::AmbiguousZip64Extra),
            _ => Ok(expected),
        };
        assert_eq!(widened(wanted, zip64(&values)), of_all);
        let with_disk = field(1, &bytes![11u64, 22u64, 33u64, 7u32]);
        assert_eq!(widened(wanted, with_disk), of_all);
        let others = bytes![field(2, b"-"), zip64(&only), field(3, b""), zip64(&only)];
        assert_eq!(widened(wanted, others), Ok(expected));
        let padded = [&zip64(&only)[4..], b"-"].concat();
        let is_clear = wanted != [false, true, true];
        let of_padded = is_clear.then_some(expected);
        assert_eq!(widened(wanted, field(1, &padded)).ok(), of_padded);
        if let Some((_, fewer)) = only.split_last() {
            let short = widened(wanted, zip64(fewer));
            assert_eq!(short, Err(Problem::TruncatedZip64Extra));
        }
    }
    let both_sizes = zip64(&[9 * GIB, 22]);
    let compressed_size = widened([false, true, false], both_sizes.clone());
    assert_eq!(compressed_size, Ok([5, 22, 5]));
    let offset = widened([false, false, true], both_sizes);
    assert_eq!(offset, Err(Problem::TruncatedZip64Extra));
}

#[test]
fn zip64_field_that_is_missing_or_off() {
    let size = [true, false, false];
    let literal = Ok([WIDE.into(), 5, 5]);
    assert_eq!(widened(size, vec![]), literal);
    assert_eq!(widened(size, field(2, b"-")), literal);
    assert_eq!(widened(size, vec![0; 3]), literal);
    let overlong = bytes![1u16, 9u16, 0u64];
    assert_eq!(
        widened(size, overlong.clone()),
        Err(Problem::MalformedExtra)
    );
    assert_eq!(
        widened(size, bytes![2u16, 1u16]),
        Err(Problem::MalformedExtra)
    );
    assert_eq!(widened([false; 3], overlong), Ok([5; 3]));

    let twice = bytes![zip64(&[1]), zip64(&[2])];
    let ambiguous = Err(Problem::AmbiguousZip64Extra);
    assert_eq!(widened(size, twice.clone()), ambiguous);
    assert_eq!(widened([false; 3], twice), Ok([5; 3]));

    let most = (1 << 53) - 1;
    assert_eq!(widened(size, zip64(&[most])), Ok([most, 5, 5]));
    for wanted in [size, [false, true, false], [false, false, true]] {
        let unsafe_integer = widened(wanted, zip64(&[most + 1]));
        assert_eq!(unsafe_integer, Err(Problem::UnsafeInteger));
    }
    let outside = widened([false, true, true], zip64(&[most, most]));
    assert_eq!(outside, Err(Problem::OutOfBounds));
}

#[test]
fn zip64_field_that_can_be_read_in_two_ways() {
    let offset = [false, false, true];
    let ambiguous = Err(Problem::AmbiguousZip64Extra);
    assert_eq!(widened(offset, zip64(&[100, 0, 200])), ambiguous);
    assert_eq!(widened(offset, zip64(&[100, 0, 200, 0])), Ok([5, 5, 100]));
    assert_eq!(widened(offset, zip64(&[200, 0, 100, 0])), ambiguous);
    assert_eq!(widened(offset, zip64(&[100, 0, 100])), Ok([5, 5, 100]));
    assert_eq!(widened(offset, zip64(&[101, 0, 200])), Ok([5, 5, 200]));
    assert_eq!(widened(offset, zip64(&[u64::MAX, 0, 200])), Ok([5, 5, 200]));

    // The size of an empty file is where the first entry starts.
    let empty = Raw::stored("b", "").with(|it| {
        (it.offset, it.central.extra) = (Some(WIDE), zip64(&[0, 0, 31]));
    });
    let bytes = archive(&[Raw::stored("a", ""), empty]);
    assert_eq!(names(&bytes), Ok("a b".into()));
    let empty = Raw::stored("c", "").with(|it| {
        (it.offset, it.central.extra) = (Some(WIDE), zip64(&[31, 0, 62]));
    });
    let bytes = archive(&[Raw::stored("a", ""), Raw::stored("b", ""), empty]);
    assert_eq!(names(&bytes), Err(Problem::AmbiguousZip64Extra));

    let compressed_size = [false, true, false];
    assert_eq!(widened(compressed_size, zip64(&[1, 2])), ambiguous);
    assert_eq!(widened(compressed_size, zip64(&[2, 2])), Ok([5, 2, 5]));
}

#[test]
fn entries_in_any_order() {
    let (front, directory) = halves(&two(), 0);
    let swapped = bytes![&directory[47..], &directory[..47]];
    let last = end(2, swapped.len(), front.len(), b"");
    assert_eq!(names(&bytes![front, swapped, last]), Ok("b a".into()));
}

#[test]
fn entries_keep_to_themselves() {
    let opened = |entries: &[Raw]| {
        Archive::open(&archive(entries)[..])
            .err()
            .map(|it| it.problem)
    };
    let [a, b] = two();
    let at = |offset| b.clone().with(|it| it.offset = Some(offset));
    // The first one ends at 36, the second one at 72, the directory at 166 and the input at 188.
    for offset in [0, 34, 38, 72, 73, 153] {
        assert_eq!(opened(&[a.clone(), at(offset)]), Some(Problem::Overlap));
    }
    for offset in [154, 166, 188, WIDE] {
        assert_eq!(opened(&[a.clone(), at(offset)]), Some(Problem::OutOfBounds));
    }
    // Only the local header tells how long it is.
    assert_eq!(opened(&[a.clone(), at(35)]), None);
    assert_eq!(read(&archive(&[a.clone(), at(35)])), Err(Problem::Overlap));

    let longer = |it: &Raw| it.clone().both(|it| it.compressed_size += 1);
    for entries in [[longer(&a), b.clone()], [a.clone(), longer(&b)]] {
        assert_eq!(opened(&entries), None);
        assert_eq!(read(&archive(&entries)), Err(Problem::Overlap));
    }
    let mut bytes = archive(&two());
    bytes[28..30].fill(0xff);
    assert_eq!(read(&bytes), Err(Problem::OutOfBounds));

    let in_comment = at(94 + 22);
    let (data, directory) = halves(&[in_comment], 0);
    let last = end(1, directory.len(), 47, &data);
    assert_eq!(
        read(&bytes![vec![0; 47], directory, last]),
        Err(Problem::Overlap)
    );
}

fn reads_to_locate(entries: &[Raw]) -> (usize, usize) {
    let source = <Sparse>::of(&archive(entries));
    let mut archive = Archive::open(&source).unwrap();
    let before = (source.reads.get(), source.bytes_read.get());
    archive.locate(&source, |_| true).unwrap();
    assert!(archive.entries().all(|it| it.contents().is_ok()));
    (
        source.reads.get() - before.0,
        source.bytes_read.get() - before.1,
    )
}

#[test]
fn local_headers_that_are_near_are_read_at_once() {
    let sized = |len: usize, count| vec![Raw::stored("a", vec![0; len - 31]); count];
    assert_eq!(reads_to_locate(&[]), (0, 0));
    assert_eq!(reads_to_locate(&sized(100, 3)), (1, 300));
    assert_eq!(reads_to_locate(&sized(4608, 3)), (1, 2 * 4608 + 512));
    assert_eq!(reads_to_locate(&sized(4609, 3)), (3, 3 * 512));
    assert_eq!(reads_to_locate(&sized(512, 512)), (1, 512 * 512));
    assert_eq!(reads_to_locate(&sized(512, 513)), (2, 513 * 512));

    let named = |len| [Raw::stored("n".repeat(len), "-")];
    assert_eq!(reads_to_locate(&named(482)), (1, 512));
    assert_eq!(reads_to_locate(&named(483)), (2, 512 + 483));
}

#[test]
fn directory_is_read_once() {
    for (count, reads) in [(1, 1), (2000, 2)] {
        let source = <Sparse>::of(&archive(&vec![Raw::stored("a", ""); count]));
        assert_eq!(Archive::open(&source).unwrap().entry_count(), count);
        assert_eq!(source.reads.get(), reads);
    }
}

#[test]
fn directory_is_not_read_beyond_its_headers() {
    const MIB: usize = 1 << 20;
    let header = Raw::stored("a", "").with(|it| it.comment = vec![0; 65535]);
    let header = header.central_header(0);
    for (headers, most) in [(0, MIB), (15, MIB), (16, 2 * MIB), (40, 4 * MIB)] {
        let last = end(1, GIB as usize, 0, b"");
        let source = <Sparse>::new(vec![(0, header.repeat(headers)), (GIB, last)]);
        let error = Archive::open(&source).err().map(Failure::problem);
        assert_eq!(error, Some(Problem::CentralSignature));
        assert!((most..most + MIB / 8).contains(&source.bytes_read.get()));
    }

    let entries = Vec::from_iter(
        (0..50).map(|it| Raw::stored(it.to_string(), "").with(|it| it.comment = vec![0; 65535])),
    );
    assert!(names(&archive(&entries)).unwrap().ends_with("48 49"));
}

#[test]
fn little_of_a_local_header_is_kept() {
    let kept = |extra: Vec<u8>| {
        let entry = Raw::stored("a", "").with(|it| it.local.extra = extra);
        let archive = located(&archive(&[entry])[..]).unwrap();
        archive.entry(0).unwrap().local_extra().to_vec()
    };
    for id in [0x000a, 0x000d, 0x5455, 0x5855, 0x7855, 0x7875] {
        let (fits, long) = (field(id, &[1; 48]), field(id, &[2; 49]));
        assert_eq!(kept(bytes![field(0x99, b"-"), long, fits]), fits);
        assert_eq!(kept(fits.repeat(7)), fits.repeat(6));
    }
}

#[test]
fn memory_has_an_end() {
    let (source, mut out) = (&b"abc"[..], b"-".to_vec());
    assert_eq!((source.size(), source.in_memory()), (3, Some(source)));
    assert_eq!(source.read_into(0, 3, &mut out), Ok(()));
    for (offset, len) in [(0, 4), (4, 0), (u64::MAX, usize::MAX)] {
        let unexpected = Some(Problem::UnexpectedEnd.into());
        assert_eq!(source.read_into(offset, len, &mut out).err(), unexpected);
    }
    assert_eq!(out, b"-abc");
}
