use bun_zip::{
    Archive, Directory, DosTime, EntryKind, Header, Member, Modified, NewEntry, Problem, Sizes,
    method,
};

use crate::build::*;
use crate::kernels::crc32;

pub(crate) fn new_entry(name: &str) -> NewEntry<'_> {
    NewEntry {
        name: name.as_bytes(),
        comment: b"",
        kind: EntryKind::File,
        permissions: 0o644,
        modified: DosTime::from_local_seconds(0),
        modified_precisely: None,
    }
}

fn header_of(entry: &NewEntry<'_>) -> Vec<u8> {
    let mut out = Vec::new();
    entry.write_header(&mut out).unwrap();
    out
}

pub(crate) fn member(header: &[u8]) -> Member<'_> {
    let header = Header::take(&mut &header[..]).unwrap();
    Member {
        header,
        local_extra: header.extra(),
        method: header.method(),
        crc32: header.crc32(),
        size: 0,
        compressed_size: 0,
        sizes: Sizes::InHeader,
        size_limit: 0,
    }
}

/// The local header, the descriptor, and the central header.
fn written(member: &Member<'_>, offset: u64) -> [Vec<u8>; 3] {
    let (mut local, mut descriptor, mut directory) = (Vec::new(), Vec::new(), Directory::default());
    member.write_local_header(&mut local).unwrap();
    member.write_descriptor(&mut descriptor).unwrap();
    directory.add(member, offset).unwrap();
    let rest = directory.finish(0, b"", b"").unwrap();
    [local, descriptor, rest[..rest.len() - 22].to_vec()]
}

#[test]
fn byte_for_byte() {
    let header = header_of(&NewEntry {
        comment: b"note",
        modified: DosTime::from_local_seconds(1_000_000_000),
        modified_precisely: Some(1_000_000_001_999),
        ..new_entry("ö")
    });
    let member = Member {
        method: method::DEFLATE,
        crc32: 0x1122_3344,
        size: 9,
        compressed_size: 7,
        ..member(&header)
    };
    let fields = bytes![
        20u16,
        UTF8,
        8u16,
        0x0dd4u16,
        0x2b29u16,
        0x1122_3344u32,
        7u32,
        9u32,
        2u16,
        9u16
    ];
    let variable = bytes!["ö", field(0x5455, &bytes![1u8, 1_000_000_001u32])];
    let rest = bytes![4u16, 0u16, 0u16, 0o100644u32 << 16, 5u32];
    let central = bytes![CENTRAL, 3u16 << 8 | 20, fields, rest, variable, "note"];
    assert_eq!(
        written(&member, 5),
        [bytes![LOCAL, fields, variable], vec![], central]
    );
}

#[test]
fn kinds_and_permissions() {
    let cases = [
        (EntryKind::File, 0o177644, 0o107644 << 16),
        (EntryKind::Directory, 0o755, 0o040755 << 16 | 0x10),
        (EntryKind::Symlink, 0o777, 0o120777u32 << 16),
    ];
    for (kind, permissions, attributes) in cases {
        let header = header_of(&NewEntry {
            kind,
            permissions,
            ..new_entry("a")
        });
        assert_eq!(header[38..42], attributes.to_le_bytes());
    }
}

#[test]
fn precise_times() {
    let (first, last) = (i64::from(i32::MIN) * 1000, i64::from(i32::MAX) * 1000 + 999);
    let (year_1601, far) = (-11_644_473_600_000, i64::MAX / 10_000 - 11_644_473_600_000);
    let cases = [
        (0, 9, Some(0)),
        (-1, 9, Some(-1000)),
        (first, 9, Some(first)),
        (last, 9, Some(last - 999)),
        (first - 1, 36, Some(first - 1)),
        (last + 1, 36, Some(last + 1)),
        (year_1601 + 1, 36, Some(year_1601 + 1)),
        (far, 36, Some(far)),
        (far + 1, 0, None),
        (year_1601 - 1, 0, None),
        (i64::MIN, 0, None),
        (i64::MAX, 0, None),
    ];
    for (milliseconds, len, expected) in cases {
        let entry = NewEntry {
            modified_precisely: Some(milliseconds),
            ..new_entry("a")
        };
        let header = header_of(&entry);
        let header = member(&header).header;
        let expected = expected.map_or(Modified::Local(entry.modified), Modified::Utc);
        assert_eq!(
            (header.extra().len(), header.modified(b"")),
            (len, expected)
        );
    }
    let header = header_of(&NewEntry {
        modified_precisely: Some(last + 1),
        ..new_entry("a")
    });
    let ticks = 137_919_572_480_000_000u64;
    let times = field(1, &bytes![ticks, ticks, ticks]);
    assert_eq!(header[47..], field(0x0a, &bytes![0u32, times]));
}

#[test]
fn too_long() {
    let (fits, too_long) = ("-".repeat(65535), "-".repeat(65536));
    let write = |entry: NewEntry<'_>| entry.write_header(&mut Vec::new());
    assert_eq!(
        write(NewEntry {
            comment: fits.as_bytes(),
            ..new_entry(&fits)
        }),
        Ok(())
    );
    assert_eq!(write(new_entry(&too_long)), Err(Problem::NameTooLong));
    let commented = NewEntry {
        comment: too_long.as_bytes(),
        ..new_entry("a")
    };
    assert_eq!(write(commented), Err(Problem::EntryCommentTooLong));

    assert!(Directory::default().finish(0, b"", fits.as_bytes()).is_ok());
    let finished = Directory::default()
        .finish(0, b"", too_long.as_bytes())
        .err();
    assert_eq!(finished, Some(Problem::CommentTooLong));

    let full = Raw::stored("a", "").with(|it| it.central.extra = field(9, &[0; 65531]));
    let header = full.central_header(0);
    for (size, expected) in [(0, Ok(())), (4 * GIB, Err(Problem::ExtraTooLong))] {
        let member = Member {
            size,
            ..member(&header)
        };
        assert_eq!(member.write_local_header(&mut Vec::new()), expected);
        assert_eq!(Directory::default().add(&member, 0), expected);
    }
}

#[test]
fn zip64_where_32_bits_are_too_few() {
    let (header, most) = (header_of(&new_entry("a")), 0xffff_fffe);
    for wide in (0..8).map(|bits| [1, 2, 4].map(|bit| bits & bit != 0)) {
        let values = wide.map(|it| most + u64::from(it));
        let [size, compressed_size, offset] = values;
        let member = Member {
            method: method::DEFLATE,
            size,
            compressed_size,
            ..member(&header)
        };
        let [local, _, central] = written(&member, offset);
        let version = |is_wide| if is_wide { 45 } else { 20 };

        let (is_wide, narrow) = (wide[0] || wide[1], bytes![most as u32, most as u32]);
        assert_eq!(local[4], version(is_wide));
        match is_wide {
            true => assert!(local[18..26] == [0xff; 8] && local[31..] == zip64(&values[..2])),
            false => assert!(local[18..26] == narrow && local.len() == 31),
        }
        let in_field: Vec<u64> = values.into_iter().filter(|&it| it > most).collect();
        let extra = if in_field.is_empty() {
            vec![]
        } else {
            zip64(&in_field)
        };
        assert_eq!([central[4], central[6]], [version(!extra.is_empty()); 2]);
        assert_eq!(central[20..28], bytes![compressed_size as u32, size as u32]);
        assert!(central[42..46] == bytes![offset as u32] && central[47..] == extra);

        let mut directory = Directory::default();
        directory.add(&member, offset).unwrap();
        let rest = directory.finish(9 * GIB, b"", b"").unwrap().to_vec();
        let source = <Sparse>::new(vec![(offset, local), (9 * GIB, rest)]);
        let contents = located(&source)
            .unwrap()
            .entry(0)
            .unwrap()
            .contents()
            .unwrap();
        assert_eq!(
            (contents.size, contents.compressed_size),
            (size, compressed_size)
        );
    }
}

#[test]
fn versions() {
    let cases = [
        (20, 10, method::STORE, 0, [20, 10]),
        (10, 10, method::ZSTD, 0, [63, 63]),
        (10, 10, method::ZSTD, 4 * GIB, [63, 63]),
        (
            11 << 8 | 63,
            3 << 8 | 20,
            method::DEFLATE,
            4 * GIB,
            [11 << 8 | 63, 3 << 8 | 45],
        ),
        (19 << 8 | 20, 51, 99, 4 * GIB, [19 << 8 | 51, 51]),
    ];
    for (made_by, needed, method, size, expected) in cases {
        let mut header = Raw::stored("a", "")
            .with(|it| it.made_by = made_by)
            .central_header(0);
        header[6..8].copy_from_slice(&u16::to_le_bytes(needed));
        let [local, _, central] = written(
            &Member {
                method,
                size,
                ..member(&header)
            },
            0,
        );
        assert_eq!(
            central[4..8],
            bytes![expected[0] as u16, expected[1] as u16]
        );
        assert_eq!(local[4..6], central[6..8]);
    }
}

#[test]
fn descriptors() {
    let header = header_of(&new_entry("a"));
    let member = |sizes, size, size_limit| Member {
        crc32: 1,
        size,
        compressed_size: 2,
        sizes,
        size_limit,
        ..member(&header)
    };
    let (flags, signature) = (bytes![UTF8 | DEFERRED], "PK\x07\x08");
    let narrow = bytes![signature, 1u32, 2u32, 3u32];
    let [local, descriptor, central] = written(&member(Sizes::InDescriptor, 3, 0), 0);
    assert!(local[6..8] == flags && local[14..26] == [0; 12] && local.len() == 31);
    assert!(descriptor == narrow && central[8..10] == flags && central[16..28] == narrow[4..]);

    let [local, descriptor, central] = written(&member(Sizes::InBoth, 3, 0), 0);
    assert!(local[6..8] == flags && local[14..26] == narrow[4..]);
    assert!(descriptor == narrow && central[8..10] == flags);

    let [local, descriptor, central] = written(&member(Sizes::InDescriptor, 3, 4 * GIB), 0);
    assert!(local[14..26] == bytes![0u32, WIDE, WIDE] && local[31..] == zip64(&[0, 0]));
    assert_eq!(descriptor, bytes![signature, 1u32, 2u64, 3u64]);
    assert!(local[4] == 45 && central[6] == 45 && central.len() == 47);

    let stays = Member {
        sizes: Sizes::InDescriptor,
        ..crate::writer::member(&central)
    };
    assert_eq!(written(&stays, 0)[2][8..10], flags);

    let descriptor = &written(&member(Sizes::InDescriptor, 4 * GIB, 0), 0)[1];
    assert_eq!(*descriptor, bytes![signature, 1u32, 2u64, 4 * GIB]);
}

#[test]
fn local_header_can_be_written_again() {
    let header = header_of(&new_entry("a"));
    for (size_limit, len) in [(0xffff_fffe, 31), (0xffff_ffff, 51)] {
        for size in [0, size_limit] {
            let member = Member {
                size,
                compressed_size: size,
                size_limit,
                ..member(&header)
            };
            assert_eq!(written(&member, 0)[0].len(), len);
        }
    }
}

#[test]
fn copy_keeps_what_it_does_not_know() {
    let (first, second) = (field(0xcafe, b""), field(0x7875, b"owner"));
    let original = Raw::stored(b"\x94", "").with(|it| {
        (it.made_by, it.disk, it.attributes) = (11 << 8 | 20, u16::MAX, 0x21);
        (it.central.flags, it.central.time, it.central.date) = (DEFERRED | 6, 0xffff, 0);
        let modes = bytes![field(0x6c78, b"-"), field(0x756e, b"-")];
        it.central.extra = bytes![first, field(1, &[0; 4]), modes, second, "\x01\0\x09\0-"];
        it.comment = b"\x94".to_vec();
    });
    let mut header = original.central_header(99);
    header[36] = 1;
    let in_detail = field(0x7875, b"owner and group");
    let local_extra = bytes![zip64(&[0, 0]), in_detail, "--"];
    let copy = Member {
        local_extra: &local_extra,
        ..member(&header)
    };

    let expected = original.with(|it| {
        (it.disk, it.central.flags, it.central.extra) = (0, 6, bytes![first, second]);
        it.local = Fields {
            extra: bytes![in_detail, first],
            ..it.central.clone()
        };
    });
    let mut central = expected.central_header(7);
    central[36] = 1;
    assert_eq!(
        written(&copy, 7),
        [expected.local_header(), vec![], central]
    );
}

#[test]
fn copy_is_a_symlink_to_all_or_to_none() {
    let symlink = 0o120777 << 16 | 0x21;
    let file = field(0x756e, &bytes![0u32, 0o100644u16]);
    for (made_by, extra, attributes) in [
        (UNIX, vec![], symlink),
        (UNIX, file, symlink),
        (20, vec![], 0x21),
    ] {
        let with = |attributes| {
            let entry = Raw::stored("a", "").with(|it| it.central.extra = extra.clone());
            entry.with(|it| (it.made_by, it.attributes) = (made_by, attributes))
        };
        let header = with(symlink).central_header(0);
        let expected = with(attributes).central_header(0);
        assert_eq!(written(&member(&header), 0)[2][38..42], expected[38..42]);
    }
}

#[test]
fn where_the_sizes_go() {
    use Sizes::{InBoth, InDescriptor, InHeader};
    let flags = [0, ENCRYPTED, DEFERRED, ENCRYPTED | DEFERRED, u16::MAX];
    assert_eq!(
        flags.map(Sizes::of_copy),
        [InHeader, InHeader, InHeader, InBoth, InBoth]
    );
    let existing = [InHeader, InHeader, InDescriptor, InDescriptor, InDescriptor];
    assert_eq!(flags.map(Sizes::of_existing), existing);
}

#[test]
fn end_records() {
    let (header, most) = (header_of(&new_entry("a")), 0xffff_fffe);
    let mut directory = Directory::default();
    assert_eq!(
        directory.finish(most, b"", b"-").unwrap(),
        end(0, 0, most as usize, b"-")
    );
    let wide = bytes![
        end64(0, 0, most + 1, b""),
        locator(most + 1),
        end(u16::MAX, WIDE as usize, WIDE as usize, b"-")
    ];
    let made_by = (3u16 << 8 | 45).to_le_bytes();
    let made_here = |mut records: Vec<u8>| {
        records[12..14].copy_from_slice(&made_by);
        records
    };
    assert_eq!(
        directory.finish(most + 1, b"", b"-").unwrap(),
        made_here(wide)
    );

    (0..65534).for_each(|_| directory.add(&member(&header), 0).unwrap());
    let len = 47 * 65534;
    assert_eq!(
        directory.finish(5, b"", b"").unwrap()[len..],
        end(65534, len, 5, b"")
    );
    for count in [65535, 65536] {
        directory.add(&member(&header), 0).unwrap();
        let len = 47 * count;
        let classic = end_for_zip64();
        let wide = bytes![end64(count, len, 5, b""), locator(5 + len), classic];
        assert_eq!(
            directory.finish(5, b"", b"").unwrap()[len as usize..],
            made_here(wide)
        );
    }
}

#[test]
fn what_could_be_taken_for_an_end_record() {
    let has_zip64 = |comment: &[u8], in_front: &[u8]| {
        let entry = NewEntry {
            comment,
            ..new_entry("a")
        };
        let mut directory = Directory::default();
        directory.add(&member(&header_of(&entry)), 0).unwrap();
        let rest = directory.finish(1 << 20, in_front, b"").unwrap();
        rest.ends_with(&end_for_zip64())
    };
    assert!(!has_zip64(b"", b""));
    for (signature, also_in_front) in [(END, false), (END64, true), (LOCATOR, true)] {
        let around = bytes!["-", signature, "-"];
        assert!(has_zip64(&around, b""));
        assert_eq!(has_zip64(b"", &around), also_in_front);
    }
    for comment in [&[][..], &[0; 1000]] {
        let most = Directory::LOOKBEHIND - 47 - comment.len() - 4;
        assert!(has_zip64(comment, &bytes![LOCATOR, vec![0; most]]));
        assert!(!has_zip64(comment, &bytes![LOCATOR, vec![0; most + 1]]));
    }
    let more_than_there_is = Directory::default().finish(3, END, b"").map(<[u8]>::len);
    assert_eq!(more_than_there_is, Ok(22));
}

#[test]
fn end_of_another_archive() {
    const FAR: usize = Directory::LOOKBEHIND;
    let text = bytes![END, " is followed by text here"];
    let padding = |entry: Raw, start: u64, known: usize| {
        let (front, header) = halves(&[entry], 0);
        let (mut directory, offset) = (Directory::default(), start + front.len() as u64);
        directory.add(&member(&header), start).unwrap();
        let in_front = &front[front.len().saturating_sub(known)..];
        let rest = directory.finish(offset, in_front, &text)?.to_vec();
        if start < 1000 && known == usize::MAX {
            let all = bytes![vec![0; start as usize], front, rest];
            assert_eq!(Archive::open(&all[..]).unwrap().comment(), text);
        }
        assert_eq!(directory.finish(offset, in_front, &text), Ok(&rest[..]));
        let padding = rest.iter().take_while(|&&it| it == 0).count();
        let first = &rest[padding..][..header.len()];
        directory.add(&member(&header), start).unwrap();
        let more = directory.finish(1 << 20, b"", b"").unwrap();
        assert!(more.starts_with(&bytes![first, first]));
        assert!(more.len() <= directory.memory_cost());
        Ok(padding)
    };
    let inner = [Raw::stored("inner", "")];
    for start in [0, 100, 1 << 29] {
        for nested in [archive(&inner), archive(&[])] {
            assert_eq!(padding(Raw::stored("a", nested), start, usize::MAX), Ok(0));
        }
        let points_at_unknown = Raw::stored("a", archive64(&inner, b""));
        let expected = if start == 0 { 0 } else { FAR };
        assert_eq!(padding(points_at_unknown, start, usize::MAX), Ok(expected));

        let at = start as usize + 31;
        let (front, directory) = halves(&inner, at);
        let (offset, len) = (at + front.len(), directory.len());
        let classic = bytes![front, directory, end(1, len, offset, b"")];
        let record = end64(1, len as u64, offset as u64, b"");
        let locator = locator((offset + len) as u64);
        let wide = bytes![front, directory, record, locator, end_for_zip64()];
        let elsewhere = patched(&classic, len + 22, 0u32);
        let reaching = patched(&archive(&inner), 2, (47 + 22 + text.len()) as u16);
        for (data, known, expected) in [
            (&classic, usize::MAX, FAR),
            (&classic, 22, FAR),
            (&classic, 21, 0),
            (&elsewhere, len + 22, 0),
            (&elsewhere, len + 21, FAR),
            (&wide, usize::MAX, FAR),
            (&reaching, usize::MAX, FAR),
        ] {
            assert_eq!(padding(Raw::stored("a", data), start, known), Ok(expected));
        }

        let commented = |comment| Raw::stored("a", "").with(|it| it.comment = comment);
        let ends = |count: usize| (0..count).flat_map(|i| end(1, 47 + 22 * i, at + FAR * i, b""));
        for (count, expected) in [
            (1, Ok(FAR)),
            (2, Ok(2 * FAR)),
            (3, Err(Problem::AmbiguousEnd)),
        ] {
            let entry = commented(ends(count).collect());
            assert_eq!(padding(entry, start, usize::MAX), expected);
        }
    }

    let in_record = u64::from(u32::from_le_bytes(*b"PK\x05\x06")) - 35;
    let needs_zip64 = Raw::stored("a", LOCATOR);
    assert_eq!(padding(needs_zip64, in_record, usize::MAX), Ok(FAR));
}

fn single(entry: &NewEntry<'_>, comment: &[u8]) -> Result<Vec<u8>, Problem> {
    let (header, mut directory) = (header_of(entry), Directory::default());
    let member = Member {
        crc32: crc32(b""),
        ..member(&header)
    };
    let local = written(&member, 0)[0].clone();
    directory.add(&member, 0)?;
    Ok(bytes![
        local,
        directory.finish(local.len() as u64, b"", comment)?
    ])
}

#[test]
fn what_is_written_can_be_read() {
    let (entry, nowhere) = (new_entry("a"), bytes![END, " is followed by text here"]);
    let short = &end(0, 0, 0, b"")[..21];
    for comment in [&nowhere[..], short] {
        let bytes = single(&entry, comment).unwrap();
        assert_eq!(Archive::open(&bytes[..]).unwrap().comment(), comment);
    }
    let size = 31 + 47 + 22 + 22;
    let wide = bytes![locator(0), end(1, 1000, 1000, b"")];
    for comment in [
        end(0, 0, 0, b""),
        end(1, size - 22, 1000, b""),
        end(1, 1000, size - 1, b""),
        end(1, 1000, size, b""),
        wide,
        locator(0),
    ] {
        assert_eq!(single(&entry, &comment), Err(Problem::EndInComment));
    }
    let on_disk_1 = |record: Vec<u8>| patched(&record, 18, 0x10001u32);
    for comment in [end(1, size - 21, 1000, b""), end(1, 1000, size, b"")].map(on_disk_1) {
        assert_eq!(names(&single(&entry, &comment).unwrap()), Ok("a".into()));
    }

    let len_at = |offset: u32, comment: &[u8]| {
        let mut directory = Directory::default();
        (directory.finish(offset.into(), b"", comment)).map(|rest| rest.len() - comment.len())
    };
    assert_eq!(len_at(1 << 31, &nowhere), Err(Problem::EndInComment));
    for signature in [*b"PK\x05\x06", *b"PK\x06\x07"] {
        let [low, high] = [[signature[0], signature[1]], [signature[2], signature[3]]];
        let [low, high] = [low, high].map(u16::from_le_bytes);
        let in_offset = u32::from_le_bytes(signature);
        let with_length = len_at(u32::from(low) << 16, &vec![0; high.into()]);
        assert_eq!(with_length, Ok(56 + 20 + 22));
        assert_eq!(len_at(in_offset + 1, &[0; 20]), Ok(22));
        let with_start = bytes![high, vec![0; usize::from(low) - 2]];
        assert_eq!(len_at(0, &with_start), Err(Problem::EndInComment));
    }
    let [end, locator_like] = [*b"PK\x05\x06", *b"PK\x06\x07"].map(u32::from_le_bytes);
    assert_eq!(len_at(end, &[0; 20]), Ok(Directory::LOOKBEHIND + 22));
    assert_eq!(len_at(locator_like, &[0; 20]), Ok(56 + 20 + 22));

    let mut last_disk = locator(0);
    last_disk[16] = 2;
    let comment = bytes![end64(0, 0, 0, b""), last_disk];
    let bytes = single(
        &NewEntry {
            comment: &comment,
            ..entry
        },
        b"",
    )
    .unwrap();
    assert_eq!(names(&bytes), Ok("a".into()));
}
