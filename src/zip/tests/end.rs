use bun_zip::{Archive, Problem};

use crate::build::*;

const AMBIGUOUS: Result<String, Problem> = Err(Problem::AmbiguousEnd);

fn named(name: &str) -> [Raw; 1] {
    [Raw::stored(name, "contents")]
}

fn ok(names: &str) -> Result<String, Problem> {
    Ok(names.into())
}

fn zeros(len: usize) -> Vec<u8> {
    vec![0; len]
}

#[test]
fn nothing_that_ends_an_archive() {
    let empty = end(0, 0, 0, b"");
    assert_eq!(names(&empty), ok(""));
    for len in 0..empty.len() {
        assert_eq!(names(&empty[..len]), Err(Problem::NoEnd));
    }
    assert_eq!(names(&zeros(100_000)), Err(Problem::NoEnd));
}

#[test]
fn comment() {
    for len in [0, 1, 65535] {
        let (comment, entries) = (vec![b'c'; len], named("a"));
        let bytes = commented(&entries, &comment);
        assert!(Archive::open(&bytes[..]).unwrap().comment() == comment);
        let padded = bytes![bytes, "padding"];
        assert!(Archive::open(&padded[..]).unwrap().comment() == comment);
    }
    let bytes = commented(&named("a"), b"comment");
    assert_eq!(names(&bytes[..bytes.len() - 1]), Err(Problem::NoEnd));
}

#[test]
fn how_far_from_the_end() {
    let most = 56 + 20 + 65535 + 4096;
    for bytes in [archive(&named("a")), archive64(&named("a"), b"")] {
        assert_eq!(names(&bytes![bytes, zeros(most)]), ok("a"));
        assert_eq!(names(&bytes![bytes, zeros(most + 1)]), Err(Problem::NoEnd));
    }
}

#[test]
fn signature_that_leads_nowhere() {
    let nowhere = bytes![END, " is followed by text here"];
    assert_eq!(names(&commented(&named("a"), &nowhere)), ok("a"));
    assert_eq!(names(&bytes![archive(&named("a")), nowhere]), ok("a"));
    assert_eq!(names(&bytes![nowhere, archive(&named("a"))]), ok("a"));
    for len in 4..22 {
        let short = &end(0, 0, 0, b"")[..len];
        assert_eq!(names(&commented(&named("a"), short)), ok("a"));
    }

    let outside = end(1, 1000, 1000, b"");
    assert_eq!(names(&outside), Err(Problem::DirectoryDoesNotFit));
    let last_disk = patched(&outside, 18, 1u16);
    assert_eq!(names(&bytes![outside, last_disk]), Err(Problem::MultiDisk));
    assert_eq!(names(&bytes![last_disk, outside]), names(&outside));
}

#[test]
fn record_in_the_comment_is_not_passed_over_if_it_can_be_followed() {
    let outside = end(1, 1000, 1000, b"");
    for record in [end(1, 46, 1000, b""), end(1, 1000, 0, b""), outside] {
        let bytes = commented(&named("a"), &record);
        assert_eq!(names(&bytes), Err(Problem::DirectoryDoesNotFit));
    }
    for (len, offset, expected) in [
        (46, 1000, Err(Problem::MultiDisk)),
        (1000, 0, Err(Problem::MultiDisk)),
        (1000, 1000, ok("a")),
    ] {
        let without_zeros = patched(&end(1, len, offset, b""), 18, &bytes![1u16, 1u16]);
        assert_eq!(names(&commented(&named("a"), &without_zeros)), expected);
    }
    let with_locator = bytes![locator(1000), end(1, 1000, 1000, b"")];
    let bytes = commented(&named("a"), &with_locator);
    assert_eq!(names(&bytes), Err(Problem::DirectoryDoesNotFit));
    assert_eq!(
        names(&commented(&named("a"), &end(0, 0, 0, b""))),
        AMBIGUOUS
    );
}

#[test]
fn text_in_the_comment_of_a_large_archive() {
    const START: u64 = 1 << 31;
    let (front, directory) = halves(&named("a"), START as usize);
    let offset = START as usize + front.len();
    let open = |comment: &[u8], behind: &str, elsewhere: Option<u64>| {
        let end = end(1, directory.len(), offset, comment);
        let mut pieces = Vec::from_iter(elsewhere.map(|at| (at, CENTRAL.to_vec())));
        pieces.push((START, bytes![front, directory, end, behind]));
        let archive = Archive::open(&<Sparse>::new(pieces));
        archive.map(|it| it.entry_count()).map_err(Failure::problem)
    };
    let text = bytes![END, " is followed by text here"];
    assert_eq!(open(&text, "", None), Ok(1));
    assert_eq!(open(&bytes![text, text], "", None), Ok(1));
    assert_eq!(open(&text, "-", None), Err(Problem::NoEnd));

    let number = |at: usize| u64::from(u32::from_le_bytes(text[at..at + 4].try_into().unwrap()));
    let adjoining = (offset + directory.len() + 22) as u64 - number(12);
    for at in [adjoining, number(16)] {
        assert_eq!(open(&text, "", Some(at)), Err(Problem::NoEnd));
    }

    for at in [12, 16] {
        let with = |number: u32| patched(&text, text.len() - at, number);
        assert_eq!(open(&with(1 << 24), "", None), Ok(1));
        assert_eq!(open(&with((1 << 24) - 1), "", None), Err(Problem::NoEnd));
    }
    let with_locator = bytes![locator(0), text];
    assert_eq!(open(&with_locator, "", None), Err(Problem::NoEnd));
    let exact = patched(&text, text.len() - 20, (text.len() - 22) as u16);
    assert_eq!(open(&exact, "", None), Err(Problem::MultiDisk));

    // It starts in front of the comment.
    let overlapping = bytes![zeros(20), 0x4b50u16, &text[2..]];
    let overlapping = bytes![
        END,
        &overlapping[4..],
        zeros(0x4b50 + 22 - overlapping.len())
    ];
    let source = <Sparse>::new(vec![(START, overlapping)]);
    let error = Archive::open(&source).err().map(Failure::problem);
    assert_eq!(error, Some(Problem::NoEnd));
}

#[test]
fn bytes_in_front() {
    let stub = zeros(100);
    assert_eq!(names(&bytes![stub, archive(&named("a"))]), ok("a"));
    assert_eq!(names(&bytes![stub, end(0, 0, 0, b"")]), ok(""));
    assert_eq!(names(&bytes![stub, end(0, 0, 100, b"")]), ok(""));

    let (front, directory) = halves(&named("a"), stub.len());
    let end = end(1, directory.len(), stub.len() + front.len(), b"");
    assert_eq!(names(&bytes![stub, front, directory, end]), ok("a"));
    // What is left of an entry that was deleted.
    let deleted = bytes![LOCAL, zeros(96)];
    assert_eq!(names(&bytes![deleted, front, directory, end]), ok("a"));
    assert_eq!(names(&bytes![deleted, archive(&named("a"))]), AMBIGUOUS);
}

#[test]
fn bytes_on_both_sides() {
    let is_embedded = |bytes: Vec<u8>| Archive::open(&bytes[..]).unwrap().is_embedded();
    let alone = commented(&named("a"), b"comment");
    assert!(is_embedded(bytes![zeros(17), alone, "-"]));
    assert!(!is_embedded(bytes![zeros(16), alone, "-"]));
    let adjusted = bytes![moved(&named("a"), 129), "-"];
    for bytes in [
        bytes![zeros(129), alone],
        bytes![alone, "-"],
        alone,
        adjusted,
    ] {
        assert!(!is_embedded(bytes));
    }
}

#[test]
fn bytes_around_the_directory() {
    let (front, directory) = halves(&named("a"), 0);
    let gap = zeros(directory.len());
    let at = |offset| end(1, directory.len(), offset, b"");
    let (after_gap, before_gap) = (at(front.len() + gap.len()), at(front.len()));
    assert_eq!(names(&bytes![front, gap, directory, after_gap]), ok("a"));
    for gap in [&gap[..], b"-"] {
        assert_eq!(names(&bytes![front, directory, gap, before_gap]), AMBIGUOUS);
    }
    let none = end(0, 0, front.len(), b"");
    assert_eq!(names(&bytes!["-", &front[1..], gap, none]), ok(""));
    assert_eq!(names(&bytes!["-", &front[1..], directory, none]), AMBIGUOUS);
    let nothing = end(0, 0, 0, b"");
    let (front_behind, directory_behind) = halves(&named("a"), nothing.len());
    let last = end(1, directory.len(), nothing.len() + front.len(), b"");
    assert_eq!(
        names(&bytes![nothing, front_behind, directory_behind, last]),
        AMBIGUOUS
    );
    assert_eq!(
        names(&bytes![front, directory, directory, before_gap]),
        AMBIGUOUS
    );
    assert_eq!(
        names(&bytes![front, directory, at(front.len() + 1)]),
        Err(Problem::DirectoryDoesNotFit)
    );
    assert_eq!(
        names(&bytes!["-", &front[1..], gap, gap, before_gap]),
        Err(Problem::CentralSignature)
    );
}

#[test]
fn directory_that_is_shorter_than_it_says() {
    let entries = [Raw::stored("a", zeros(200)), Raw::stored("b", "")];
    let (front, directory) = halves(&entries, 0);
    let (offset, len) = (front.len(), directory.len());
    let classic =
        |front: &[u8], count, more| bytes![front, directory, end(count, len + more, offset, b"")];
    let wide = |front: &[u8], more, last: Vec<u8>| {
        let record = end64(2, (len + more) as u64, offset as u64, b"");
        bytes![
            front,
            directory,
            record,
            locator((offset + len) as u64),
            last
        ]
    };
    for more in [1, 63, 98, offset, offset + 1, 1 << 30] {
        assert_eq!(names(&classic(&front, 2, more)), ok("a b"));
        assert_eq!(names(&classic(&front, 1, more)), Err(Problem::WrongCount));
        assert_eq!(names(&wide(&front, more, end_for_zip64())), ok("a b"));
        let both = end(2, len + more, offset, b"");
        assert_eq!(names(&wide(&front, more, both)), ok("a b"));
    }

    let decoy = patched(&front, 98, CENTRAL);
    let opens = |bytes: Vec<u8>| Archive::open(&bytes[..]).map(drop).map_err(|it| it.problem);
    let ambiguous = Err(Problem::AmbiguousEnd);
    assert_eq!(opens(classic(&decoy, 2, 98)), ambiguous);
    assert_eq!(opens(classic(&decoy, 2, 97)), Ok(()));
    for (more, expected) in [(98, ambiguous), (98 + 76, ambiguous), (98 + 75, Ok(()))] {
        let both = end(2, len + more, offset, b"");
        assert_eq!(opens(wide(&decoy, more, both)), expected);
    }

    let nested = [Raw::stored("b.zip", archive(&named("inner")))];
    let bytes = archive(&nested);
    assert_eq!(names(&patched(&bytes, 10, 52u32)), AMBIGUOUS);
}

#[test]
fn archive_that_was_only_appended_to() {
    let [a, b] = ["a", "b"].map(|name| Raw::stored(name, "contents"));
    for (first, stub) in [
        (archive(&named("a")), 0),
        (archive64(&named("a"), b""), 0),
        (moved(&named("a"), 100), 100),
    ] {
        let (added, listed) = halves(&[b.clone()], first.len());
        let with = |directory: &[u8], count, behind: &str| {
            let last = end(count, directory.len(), first.len() + added.len(), b"");
            let record = end64(
                count.into(),
                directory.len() as u64,
                (first.len() + added.len()) as u64,
                b"",
            );
            let at = first.len() + added.len() + directory.len();
            match first.ends_with(&end_for_zip64()) {
                true => bytes![
                    first,
                    added,
                    directory,
                    record,
                    locator(at as u64),
                    end_for_zip64(),
                    behind
                ],
                false => bytes![first, added, directory, last, behind],
            }
        };
        let both = bytes![a.central_header(stub), listed];
        assert_eq!(names(&with(&both, 2, "")), ok("a b"));
        assert_eq!(names(&with(&a.central_header(stub), 1, "")), ok("a"));
        assert_eq!(names(&with(&listed, 1, "")), AMBIGUOUS);
        assert_eq!(names(&with(&both, 2, "-")), AMBIGUOUS);
    }

    let first = archive(&named("a"));
    let again = |comment_len: u16| {
        let last = end(1, 47, first.len(), b"");
        bytes![patched(&first, 2, comment_len), a.central_header(0), last]
    };
    assert_eq!(names(&again(0)), ok("a"));
    assert_eq!(names(&again(1)), AMBIGUOUS);
}

/// With zeros in front, which the offsets count.
fn moved(entries: &[Raw], by: usize) -> Vec<u8> {
    let (front, directory) = halves(entries, by);
    let last = end(entries.len() as u16, directory.len(), by + front.len(), b"");
    bytes![zeros(by), front, directory, last]
}

#[test]
fn signature_in_the_numbers_of_zip64() {
    let spelled = u64::from(u32::from_le_bytes(*b"PK\x05\x06"));
    let header = Raw::stored("a", "").central_header(0);
    let open = |offset: u64, extension: &[u8], behind: &str| {
        let len = header.len() as u64;
        let record = end64(1, len, offset, extension);
        let tail = bytes![
            header,
            record,
            locator(offset + len),
            end_for_zip64(),
            behind
        ];
        let source = <Sparse>::new(vec![(0, LOCAL.to_vec()), (offset, tail)]);
        let is_fit_to_write = Archive::check_end(&source).is_ok();
        (Archive::open(&source).is_ok(), is_fit_to_write)
    };
    assert_eq!(open(spelled + 1, b"", ""), (true, true));
    for offset in [spelled, spelled << 8, spelled - 47, (spelled << 8) - 47] {
        assert!(open(offset, b"", "").0);
    }
    assert_eq!(open(spelled, b"", ""), (true, false));
    assert_eq!(open(spelled, b"", "-"), (false, false));
    assert_eq!(open(1000, &end(0, 0, 0, b""), ""), (false, false));
}

#[test]
fn directory_in_front_of_the_entries() {
    let entries = [Raw::stored("a", "1"), Raw::stored("b", "2")];
    let len = halves(&entries, 0).1.len();
    let end = end(2, len, 4, b"");
    let (rest, directory) = halves(&entries, 4 + len + end.len());
    let bytes = bytes![0u32, directory, end, rest, end];
    assert_eq!(names(&bytes), ok("a b"));
    assert_eq!(Archive::open(&bytes[..]).unwrap().append_offset(), None);
    let other = patched(&end, 14, &bytes![1u16, 1u16]);
    assert_eq!(names(&bytes![0u32, directory, other, rest, end]), AMBIGUOUS);
    let (further, moved) = halves(&entries, 4 + len + 1 + end.len());
    assert_eq!(
        names(&bytes![0u32, moved, "-", end, further, end]),
        AMBIGUOUS
    );

    let (rest, directory) = halves(&entries, 4 + len);
    assert_eq!(names(&bytes![0u32, directory, rest, end]), ok("a b"));
    assert_eq!(
        names(&bytes![0u32, directory, rest, directory, end]),
        AMBIGUOUS
    );
    let (rest, directory) = halves(&entries, 4 + len + 4);
    assert_eq!(
        names(&bytes![0u32, directory, CENTRAL, rest, end]),
        AMBIGUOUS
    );

    let too_long = entries.map(|it| it.both(|it| it.compressed_size += 1));
    let (rest, directory) = halves(&too_long[..1], 4 + len / 2);
    let end = crate::build::end(1, len / 2, 4, b"");
    let bytes = bytes![0u32, directory, rest, end];
    assert_eq!(names(&bytes), Err(Problem::Overlap));
}

#[test]
fn archive_in_an_entry() {
    for inner in [
        archive(&named("inner")),
        archive(&[]),
        archive64(&named("inner"), b""),
    ] {
        let entries = [Raw::stored("a", "1"), Raw::stored("b.zip", inner)];
        let outer = archive(&entries);
        assert_eq!(names(&outer), ok("a b.zip"));
        assert_eq!(names(&archive64(&entries, b"")), ok("a b.zip"));
        assert_eq!(names(&bytes!["stub", outer]), ok("a b.zip"));
        assert_eq!(names(&bytes![outer, zeros(512)]), ok("a b.zip"));
        assert_eq!(names(&bytes!["stub", outer, zeros(512)]), ok("a b.zip"));

        let (front, directory) = halves(&entries, 0);
        let last = end(2, directory.len(), front.len(), b"");
        assert_eq!(names(&bytes![front, directory, "-", last]), AMBIGUOUS);

        // With padding, there has to be nothing else unusual about it.
        assert_eq!(names(&bytes![front, directory, "-", last, "-"]), AMBIGUOUS);
        assert_eq!(names(&bytes![archive64(&entries, b""), "-"]), AMBIGUOUS);
        let (front, directory) = halves(&entries, 4);
        let last = end(2, directory.len(), 4 + front.len(), b"");
        assert_eq!(
            names(&bytes!["stub", front, directory, last]),
            ok("a b.zip")
        );
        assert_eq!(
            names(&bytes!["stub", front, directory, last, "-"]),
            AMBIGUOUS
        );
        let none = end(0, 0, 4 + front.len(), b"");
        assert_eq!(names(&bytes![LOCAL, front, none]), ok(""));
        assert_eq!(names(&bytes![LOCAL, front, none, "-"]), AMBIGUOUS);

        // All that is left of the outer one is its start.
        assert_eq!(names(&halves(&entries, 0).0), AMBIGUOUS);
    }
}

#[test]
fn archive_in_an_entry_that_counts_from_the_start_of_the_file() {
    let start = Raw::stored("b.zip", "").local_header().len();
    let (front, directory) = halves(&named("inner"), start);
    let (offset, len) = (start + front.len(), directory.len());
    let classic = bytes![front, directory, end(1, len, offset, b"")];
    let around = archive(&[Raw::stored("b.zip", classic)]);
    assert_eq!(names(&around), ok("b.zip"));
    assert!(Archive::check_end(&around[..]).is_ok());
    assert_eq!(names(&bytes![around, "-"]), AMBIGUOUS);

    let locator = locator((offset + len) as u64);
    for extension in ["", "extension"] {
        let record = end64(1, len as u64, offset as u64, extension.as_bytes());
        let wide = bytes![front, directory, record, locator, end_for_zip64()];
        let longer = bytes![front, directory, record, "-", locator, end_for_zip64()];
        let [wide, longer] = [wide, longer].map(|it| [Raw::stored("b.zip", it)]);
        assert_eq!(names(&archive(&wide)), AMBIGUOUS);
        assert_eq!(names(&archive64(&wide, b"")), ok("b.zip"));
        assert_eq!(names(&archive64(&longer, b"")), ok("b.zip"));
        assert!(Archive::check_end(&archive(&wide)[..]).is_err());
    }
    for offset in [0, 55, 56] {
        let tight = bytes![zeros(55), crate::build::locator(start as u64 + offset)];
        let tight = bytes![tight, end_for_zip64()];
        assert_eq!(names(&archive(&[Raw::stored("b.zip", tight)])), ok("b.zip"));
    }
}

#[test]
fn archive_in_an_entry_whose_offsets_fit_another() {
    let start = Raw::stored("a.zip", "").local_header().len();
    let (short, long) = ([Raw::stored("x", "")], [Raw::stored("x", zeros(start))]);
    let both = |first, second| [Raw::stored("a.zip", first), Raw::stored("b.zip", second)];
    let classic = both(archive(&short), archive(&long));
    assert_eq!(names(&archive(&classic)), ok("a.zip b.zip"));
    let wide = both(archive64(&short, b""), archive64(&long, b""));
    assert_eq!(names(&archive64(&wide, b"")), ok("a.zip b.zip"));
    assert_eq!(names(&archive(&wide)), AMBIGUOUS);

    let (front, directory) = halves(&named("first"), 0);
    let first = bytes![
        front,
        directory,
        "-",
        end(1, directory.len(), front.len(), b"")
    ];
    let first = bytes!["-", &first[1..]];
    assert_eq!(names(&bytes![first, archive(&named("second"))]), AMBIGUOUS);
}

#[test]
fn archive_in_front_of_or_around_another() {
    let (first, second) = (archive(&named("first")), archive(&named("other")));
    assert_eq!(names(&bytes![first, second]), AMBIGUOUS);
    for first in [first, archive(&[]), archive64(&named("first"), b"")] {
        assert_eq!(names(&bytes!["stub", first, second]), AMBIGUOUS);
        let around = patched(&first, 2, second.len() as u16);
        assert_eq!(names(&bytes!["stub", around, second]), AMBIGUOUS);
    }

    // The comment that the inner one says it has reaches as far as the end of the outer one.
    let inner = archive(&named("inner"));
    let behind = Raw::stored("b.zip", "").central_header(0).len();
    let reaching = |len| archive(&[Raw::stored("b.zip", patched(&inner, 2, len as u16))]);
    for len in [behind, behind + 1, behind + 21, behind + 23, 65535] {
        assert_eq!(names(&reaching(len)), ok("b.zip"));
    }
    assert_eq!(names(&reaching(behind + 22)), AMBIGUOUS);
    for len in [behind, behind + 24] {
        assert_eq!(names(&bytes![reaching(len), "-"]), ok("b.zip"));
    }
    for len in [behind + 1, behind + 22, behind + 23] {
        assert_eq!(names(&bytes![reaching(len), "-"]), AMBIGUOUS);
    }

    let overrunning = [Raw::stored("b.zip", patched(&inner, 2, u16::MAX))];
    assert_eq!(
        names(&bytes![archive64(&overrunning, b""), "-"]),
        ok("b.zip")
    );

    let extended = |record: &[u8]| archive64(&named("a"), record);
    assert_eq!(names(&extended(&end(0, 0, 0, b""))), AMBIGUOUS);
    for len in 4..=22 {
        let last = named("a").map(|it| it.with(|it| it.comment = end(0, 0, 0, b"")[..len].into()));
        assert_eq!(names(&archive(&last)), ok("a"));
        assert_eq!(names(&archive64(&last, b"")), ok("a"));
    }

    let unrelated = bytes![zeros(200), end(1, 46, 7, b"")];
    assert_eq!(names(&bytes![unrelated, second]), ok("other"));
    let longer_than_what_is_there = bytes!["-", end(1, 46, 7, b"")];
    assert_eq!(
        names(&bytes![longer_than_what_is_there, second]),
        ok("other")
    );
}

#[test]
fn several_disks() {
    let classic = archive(&named("a"));
    for back in [18, 16, 14] {
        assert_eq!(
            names(&patched(&classic, back, 2u16)),
            Err(Problem::MultiDisk)
        );
    }
    let wide = archive64(&named("a"), b"");
    for back in [26, 38, 82, 78, 74] {
        assert_eq!(names(&patched(&wide, back, 2u32)), Err(Problem::MultiDisk));
    }
    assert_eq!(names(&patched(&wide, 26, 0u32)), ok("a"));
}

#[test]
fn zip64_record() {
    let decoy = bytes![END64, zeros(60)];
    for extension in [&b""[..], b"extension", &decoy, END64] {
        let bytes = archive64(&named("a"), extension);
        assert_eq!(names(&bytes), ok("a"));
        assert_eq!(names(&bytes!["stub", bytes]), ok("a"));
    }
    let long_stub = bytes![zeros(200_000), archive64(&named("a"), b"-")];
    assert_eq!(names(&long_stub), ok("a"));
    let far = archive64(&named("a"), &zeros(200_000));
    assert_eq!(names(&far), ok("a"));
    assert_eq!(names(&bytes!["stub", far]), Err(Problem::NoZip64End));

    // Its length only matters to the search for it.
    let wrong_len = patched(&archive64(&named("a"), b""), 94, 45u64);
    assert_eq!(names(&wrong_len), ok("a"));
    assert_eq!(names(&bytes!["stub", wrong_len]), Err(Problem::NoZip64End));

    let twice = archive64(&named("a"), &end64(0, 0, 0, b""));
    assert_eq!(names(&twice), AMBIGUOUS);
}

#[test]
fn locator_without_a_record() {
    let with = |locator: Vec<u8>| {
        archive(&named("a").map(|it| it.with(|it| it.comment = locator.clone())))
    };
    let size = with(locator(0)).len() as u64;
    for offset in [0, size - 1] {
        assert_eq!(names(&with(locator(offset))), Err(Problem::NoZip64End));
        assert_eq!(names(&with(patched(&locator(offset), 4, 2u32))), ok("a"));
        assert_eq!(names(&with(patched(&locator(offset), 16, 1u32))), ok("a"));
    }
    for offset in [size, 1 << 40, u64::MAX] {
        let entries = named("a").map(|it| it.with(|it| it.comment = locator(offset)));
        let bytes = archive(&entries);
        assert_eq!(names(&bytes), ok("a"));
        for back in [18, 16, 14, 12] {
            let missing = patched(&bytes, back, u16::MAX);
            assert_eq!(names(&missing), Err(Problem::NoZip64End));
        }
        for back in [10, 6] {
            assert_eq!(
                names(&patched(&bytes, back, WIDE)),
                Err(Problem::NoZip64End)
            );
        }
    }
    let alone = bytes![locator(0), end_for_zip64()];
    assert_eq!(names(&alone), Err(Problem::NoZip64End));
}

#[test]
fn locator_that_leads_to_another_record() {
    let (wide, other) = (archive64(&named("a"), b""), end64(0, 0, 0, b""));
    let commented = |comment: &[u8]| bytes![patched(&wide, 2, comment.len() as u16), comment];
    let forward = patched(&commented(&other), other.len() + 34, wide.len() as u64);
    assert_eq!(names(&commented(&other)), ok("a"));
    assert_eq!(names(&forward), AMBIGUOUS);

    let second = |offset| commented(&bytes![other, locator(offset)]);
    assert_eq!(names(&second(wide.len() as u64)), AMBIGUOUS);
    assert_eq!(names(&second(wide.len() as u64 + 1)), ok("a"));
    assert_eq!(names(&commented(&locator(0)[..19])), ok("a"));

    let start = Raw::stored("a", "").local_header().len() as u64;
    let stored = |offset| archive(&[Raw::stored("a", bytes![other, locator(offset)])]);
    assert_eq!(names(&stored(start)), AMBIGUOUS);
    assert_eq!(names(&stored(start + 1)), ok("a"));

    let signposted = |count, len, offset| {
        let records = bytes![end64(count, len, offset, b""), locator(31 + 47), "-"];
        names(&archive(&[
            Raw::stored("a", "").with(|it| it.comment = records)
        ]))
    };
    assert_eq!(signposted(1, 47, 31), ok("a"));
    for (count, len, offset) in [(0, 47, 31), (1, 46, 31), (1, 79, 31), (1, 47, 30)] {
        assert_eq!(signposted(count, len, offset), AMBIGUOUS);
    }
    let records = bytes![end64(1, 47, 1 + 31, b""), locator(1 + 31 + 47), "-"];
    let moved = archive(&[Raw::stored("a", "").with(|it| it.comment = records)]);
    assert_eq!(names(&bytes!["-", moved]), AMBIGUOUS);
    let records = |len| bytes![end64(2, len, 62, b""), locator(62 + len), "-"];
    let [a, b] = ["a", "b"].map(|name| Raw::stored(name, ""));
    let in_comment = |entry: &Raw, len| entry.clone().with(|it| it.comment = records(len));
    assert_eq!(names(&archive(&[a.clone(), in_comment(&b, 94)])), ok("a b"));
    assert_eq!(names(&archive(&[in_comment(&a, 47), b])), AMBIGUOUS);
    let name = bytes![end64(2, 93, 138, b""), locator(138 + 93), "-"];
    assert_eq!(names(&archive(&[a, Raw::stored(name, "")])), AMBIGUOUS);
    let empty = archive64(&[], b"");
    assert_eq!(
        names(&bytes![patched(&empty, 2, 20u16), locator(0)]),
        ok("")
    );
    let cut_off = commented(&bytes![locator(wide.len() as u64 + 20), END64]);
    assert_eq!(names(&cut_off), AMBIGUOUS);
}

#[test]
fn directory_for_those_who_pass_over_zip64() {
    let with_both = |comment: &[u8], extension: &[u8]| {
        let entries = named("a").map(|it| it.with(|it| it.comment = comment.to_vec()));
        let (front, directory) = halves(&entries, 0);
        let wide = archive64(&entries, extension);
        let classic = end(1, directory.len(), front.len(), b"");
        (bytes![&wide[..wide.len() - 22], classic], wide)
    };
    for (at, expected) in [(28, ok("a")), (29, AMBIGUOUS), (30, AMBIGUOUS)] {
        let (both, wide) = with_both(&bytes![zeros(at), CENTRAL, zeros(80)], b"");
        assert_eq!(names(&both), expected);
        assert_eq!(names(&wide), ok("a"));
    }
    let (both, _) = with_both(b"", &bytes![CENTRAL, zeros(23)]);
    assert_eq!(names(&both), AMBIGUOUS);
    let (both, _) = with_both(b"", &bytes![CENTRAL, zeros(24)]);
    assert_eq!(names(&both), ok("a"));
    let (both, _) = with_both(b"", b"");
    assert_eq!(names(&patched(&both, 94, 45u64)), AMBIGUOUS);

    for len in [30, 40] {
        let entries = ["a".repeat(len), "b".repeat(len)].map(|name| Raw::stored(name, ""));
        let (front, directory) = halves(&entries, 0);
        let wide = archive64(&entries, b"");
        let classic = end(2, directory.len(), front.len(), b"");
        assert!(names(&bytes![&wide[..wide.len() - 22], classic]).is_ok());
    }
}

#[test]
fn both_records_say_the_same() {
    let (front, directory) = halves(&named("a"), 0);
    let wide = archive64(&named("a"), b"");
    let classic = end(1, directory.len(), front.len(), b"");
    let both = bytes![&wide[..wide.len() - 22], classic];
    assert_eq!(names(&both), ok("a"));
    for back in [18, 16, 14, 12, 10, 6] {
        assert_eq!(
            names(&patched(&both, back, 7u16)),
            Err(Problem::EndsDisagree)
        );
    }
    for back in [18, 16, 14] {
        assert_eq!(names(&patched(&both, back, u16::MAX)), ok("a"));
    }
}

#[test]
fn numbers_that_scripts_cannot_hold() {
    let (most, fits) = ((1 << 53) - 1, Err(Problem::DirectoryDoesNotFit));
    let cases = [
        ([most, 0, 0], Err(Problem::WrongCount)),
        ([0, most, 0], fits.clone()),
        ([0, 0, most], fits.clone()),
        ([0, most, most], fits),
        ([most + 1, 0, 0], Err(Problem::UnsafeInteger)),
        ([0, most + 1, 0], Err(Problem::UnsafeInteger)),
        ([0, 0, most + 1], Err(Problem::UnsafeInteger)),
    ];
    for ([count, len, offset], expected) in cases {
        let bytes = bytes![end64(count, len, offset, b""), locator(0), end_for_zip64()];
        assert_eq!(names(&bytes), expected);
    }
}

#[test]
fn count() {
    let entries = ["a", "b"].map(|name| Raw::stored(name, "").with(|it| it.comment = zeros(23)));
    let (front, directory) = halves(&entries, 0);
    for count in [0, 1, 3, 4, u16::MAX] {
        let end = end(count, directory.len(), front.len(), b"");
        assert_eq!(
            names(&bytes![front, directory, end]),
            Err(Problem::WrongCount)
        );
        let wide = patched(
            &archive64(&entries, b""),
            74,
            &bytes![u64::from(count), u64::from(count)],
        );
        assert_eq!(names(&wide), Err(Problem::WrongCount));
    }
    assert_eq!(names(&end(1, 0, 0, b"")), Err(Problem::WrongCount));
    let absurd = bytes![1u64 << 50, 1u64 << 50];
    let absurd = patched(&archive64(&entries, b""), 74, &absurd);
    assert_eq!(names(&absurd), Err(Problem::WrongCount));
}

#[test]
fn count_that_does_not_fit() {
    let entries = vec![Raw::stored("a", ""); 65537];
    for count in [65535, 65536, 65537] {
        let bytes = archive(&entries[..count]);
        for bytes in [patched(&bytes, 14, u32::MAX), bytes] {
            assert_eq!(Archive::open(&bytes[..]).unwrap().entry_count(), count);
        }
    }
    let commented = vec![Raw::stored("a", "").with(|it| it.comment = zeros(1)); 65534];
    let one_less = patched(&archive(&commented), 14, u32::MAX);
    assert_eq!(names(&one_less), Err(Problem::WrongCount));
    let wide = patched(&archive64(&entries, b""), 74, &bytes![1u64, 1u64]);
    let error = Archive::open(&wide[..]).err().unwrap();
    assert_eq!(error.problem, Problem::WrongCount);
}

#[test]
fn any_read_can_fail() {
    let inner = [archive(&named("x")), archive64(&named("y"), b"")].concat();
    let long = Raw::stored("n".repeat(600), inner);
    let wide = Raw::stored("b", "2").with(|it| {
        it.offset = Some(WIDE);
        it.central.extra = zip64(&[1, 1, 0]);
    });
    let entries = [wide, long];
    let padded = bytes!["stub", archive(&entries), "-"];
    let extended = bytes!["stub", archive64(&entries, b"-")];
    let len = halves(&entries, 0).1.len();
    let (rest, directory) = halves(&entries[1..], 4 + len);
    let last = end(1, directory.len(), 4, b"");
    let gap = zeros(len - directory.len());
    let far = bytes![0u32, directory, gap, rest, zeros(70_000), last];
    let unrelated = bytes![zeros(200), end(1, 46, 7, b""), archive(&entries)];
    let (front, directory) = halves(&entries, 68);
    let last = end(2, directory.len(), 68 + front.len(), b"");
    let adjusted = bytes![zeros(46), end(1, 46, 0, b""), front, directory, last];
    let wide = archive64(&entries, b"-");
    let text = commented(&entries, &bytes![END, " is followed by text here"]);
    let empty = Raw::stored("a", "").both(|it| (it.method, it.flags) = (8, DEFERRED));
    let too_long = patched(&archive(&[empty]), 10, 48u32);
    let small = [padded, extended, wide, far, unrelated, adjusted, too_long];
    let small = small.map(|it| <Sparse>::of(&it));
    let large = Sparse::new(vec![(1 << 31, text)]);
    for mut source in small.into_iter().chain([large]) {
        assert!(located(&source).is_ok());
        for reads in 0..source.reads.take() {
            source.lasts_for = reads;
            assert_eq!(located(&source).err(), Some(Failure::Io));
            source.reads.set(0);
        }
    }
}
