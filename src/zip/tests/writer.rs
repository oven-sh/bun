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
    let last = i64::from(i32::MAX) * 1000 + 999;
    let (year_1601, far) = (-11_644_473_600_000, i64::MAX / 10_000 - 11_644_473_600_000);
    let cases = [
        (0, 9, Some(0)),
        (last, 9, Some(last - 999)),
        (-1, 36, Some(-1)),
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

    let full = Raw::stored("a", "").with(|it| it.central.extra = field(99, &[0; 65531]));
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
    let summary = field(0x4453, &[9, 0, 0, 0]);
    let original = Raw::stored(b"\x94", "").with(|it| {
        (it.made_by, it.disk, it.attributes) = (11 << 8 | 20, u16::MAX, 0x21);
        (it.central.flags, it.central.time, it.central.date) = (DEFERRED | 6, 0xffff, 0);
        let known = bytes![field(1, &[0; 4]), field(0x6c78, b"-")];
        it.central.extra = bytes![first, known, second, summary, "\x01\0\x09\0-"];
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
        (it.disk, it.central.flags, it.central.extra) = (0, 6, bytes![first, second, summary]);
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
        (UNIX, file.clone(), symlink),
        (20, vec![], 0o777 << 16 | 0x21),
        (20, field(0x000d, b"times, ownera"), symlink),
        (20, bytes![field(0x000d, b"times, ownera"), file], symlink),
    ] {
        let with = |attributes| {
            let entry = Raw::stored("a", "").with(|it| it.central.extra = extra.clone());
            entry.with(|it| (it.made_by, it.attributes) = (made_by, attributes))
        };
        let header = with(symlink).central_header(0);
        let expected = with(attributes).central_header(0);
        assert_eq!(written(&member(&header), 0)[2][38..42], expected[38..42]);
    }
    let link = field(0x756e, &bytes![0u32, 0o120777u16]);
    let header = Raw::stored("a", "").with(|it| {
        (it.made_by, it.attributes, it.central.extra) = (UNIX, 0o100644 << 16, link);
    });
    let header = header.central_header(0);
    assert_eq!(written(&member(&header), 0)[2][38..42], header[38..42]);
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
        let classic = end(u16::MAX, WIDE as usize, 5, b"");
        let wide = bytes![end64(count, len, 5, b""), locator(5 + len), classic];
        assert_eq!(
            directory.finish(5, b"", b"").unwrap()[len as usize..],
            made_here(wide)
        );
    }
}

#[test]
fn copy_keeps_a_mode_of_the_same_type() {
    for (mode, len) in [(0o100755u16, 10), (0o120755, 0)] {
        let extra = field(0x756e, &bytes![0u32, mode]);
        let entry = Raw::stored("a", "").with(|it| it.central.extra = extra);
        let [local, _, central] = written(&member(&entry.central_header(0)), 0);
        assert_eq!([local.len(), central.len()], [31 + len, 47 + len]);
    }
    let link = Raw::stored("a", "").with(|it| {
        it.central.extra = field(0x756e, &bytes![0u32, 0o120755u16]);
        it.attributes = 0o120755 << 16;
    });
    let [local, _, central] = written(&member(&link.central_header(0)), 0);
    assert_eq!([local.len(), central.len()], [31, 47]);
}

#[test]
fn copy_has_the_target_of_the_central_header_in_both() {
    let [none, b, c] = ["", "b", "c"].map(|target| field(0x000d, &bytes![vec![0; 12], target]));
    for (local, central, expected) in [(&b, &b, &b), (&c, &b, &b), (&c, &none, &c), (&none, &b, &b)]
    {
        let entry = Raw::stored("a", "").with(|it| it.central.extra = central.clone());
        let header = entry.central_header(0);
        let member = Member {
            local_extra: local,
            ..member(&header)
        };
        let [local, _, listed] = written(&member, 0);
        assert_eq!([&local[31..], &listed[47..]], [expected, central]);
    }
}

#[test]
fn what_could_be_taken_for_an_end_record() {
    const CLASSIC: Result<[usize; 2], Problem> = Ok([0, 22]);
    const SIGNPOSTED: Result<[usize; 2], Problem> = Ok([81, 22]);
    const ZIP64: Result<[usize; 2], Problem> = Ok([0, 98]);
    // How much is added to the last header, and behind it.
    let added_at = |offset: u64, name: &[u8], comment: &[u8], in_front: &[u8]| {
        let header = Raw::stored(name, "").with(|it| it.comment = comment.to_vec());
        let (header, mut directory) = (header.central_header(0), Directory::default());
        directory.add(&member(&header), 0).unwrap();
        let mut rest = directory.finish(offset, in_front, b"")?;
        let extra_len = Header::take(&mut rest)?.extra().len();
        Ok([extra_len, rest.len()])
    };
    let added =
        |name: &[u8], comment: &[u8], in_front: &[u8]| added_at(1 << 20, name, comment, in_front);
    assert_eq!(added(b"a", b"", b""), CLASSIC);
    for (signature, in_front, in_comment) in [
        (END, CLASSIC, CLASSIC),
        (END64, SIGNPOSTED, ZIP64),
        (LOCATOR, SIGNPOSTED, ZIP64),
    ] {
        let around = bytes!["-", signature, " is followed by text"];
        assert_eq!(added(b"a", b"", &around), in_front);
        assert_eq!(added(&around, b"", b""), in_front);
        assert_eq!(added(b"a", &around, b""), in_comment);
    }
    for comment in [&[][..], &[0; 1000]] {
        let most = Directory::LOOKBEHIND - 47 - comment.len() - 4;
        let at = |distance| added(b"a", comment, &bytes![LOCATOR, vec![0; distance]]);
        assert_eq!([at(most), at(most + 1)], [SIGNPOSTED, CLASSIC]);
    }
    let room = 65535 - 47 - 81;
    assert_eq!(added(b"a", &vec![0; room], LOCATOR), SIGNPOSTED);
    assert_eq!(added(b"a", &vec![0; room + 1], LOCATOR), ZIP64);
    for signature in [*b"PK\x06\x06", *b"PK\x06\x07"] {
        let spelled = u64::from(u32::from_le_bytes(signature));
        assert_eq!(added_at(spelled - 47, b"a", b"", LOCATOR), SIGNPOSTED);
        assert_eq!(added_at(spelled - 47 - 4, b"a", b"", LOCATOR), ZIP64);
    }

    let without_entries = |in_front| {
        Directory::default()
            .finish(9, in_front, b"")
            .map(<[u8]>::len)
    };
    assert_eq!(without_entries(LOCATOR), Ok(98));
    let more_than_there_is = Directory::default().finish(3, END, b"").map(<[u8]>::len);
    assert_eq!(more_than_there_is, Ok(22));
}

#[test]
fn signpost() {
    let inner = archive64(&[Raw::stored("inner", "")], b"");
    let last = Raw::stored("b", inner).with(|it| {
        (it.central.extra, it.comment) = (field(0xcafe, b"-"), b"note".to_vec());
    });
    let entries = [Raw::stored("a", ""), last];
    let (front, headers) = halves(&entries, 0);
    let write = |headers: [&[u8]; 2]| {
        let mut directory = Directory::default();
        directory.add(&member(headers[0]), 0).unwrap();
        directory.add(&member(headers[1]), 31).unwrap();
        directory
    };
    let listed = |entry: &Raw| {
        let entry = entry.clone().with(|it| it.central.size = 0);
        (entry.with(|it| it.central.compressed_size = 0)).central_header(31)
    };
    let mut directory = write([&headers[..47], &headers[47..]]);
    let (offset, at) = (front.len() as u64, 47 + 47 + 5 + 4);
    let mut records = bytes![end64(2, at, offset, b""), locator(offset + at), 0u8];
    records[12] = 45;
    let signposted =
        (entries[1].clone()).with(|it| it.central.extra.extend(field(0x6e42, &records)));
    let both = bytes![&headers[..47], listed(&signposted)];
    let expected = bytes![both, end(2, both.len(), front.len(), b"")];
    for _ in 0..2 {
        assert_eq!(directory.finish(offset, &front, b""), Ok(&expected[..]));
    }
    assert!(Archive::open(&bytes![front, expected][..]).is_ok());

    let long = Raw::stored("a", "").with(|it| it.comment = vec![0; 40_000]);
    let mut behind_long = write([&long.central_header(0), &headers[47..]]);
    let rest = behind_long.finish(offset, &front, b"").unwrap();
    assert_eq!(rest.len(), expected.len() + 40_000);

    let plain = bytes![&headers[..47], listed(&entries[1])];
    let plain = bytes![plain, end(2, plain.len(), front.len(), b"")];
    assert_eq!(directory.finish(offset, b"", b""), Ok(&plain[..]));
    let mut copy = write([&both[..47], &both[47..]]);
    assert_eq!(copy.finish(offset, b"", b""), Ok(&plain[..]));
    directory.finish(offset, &front, b"").unwrap();
    directory.add(&member(&headers[..47]), 0).unwrap();
    let more = directory.finish(offset, b"", b"").unwrap();
    assert_eq!(more[..plain.len() - 22], plain[..plain.len() - 22]);
}

#[test]
fn end_of_another_archive_that_nobody_follows() {
    const FAR: usize = Directory::LOOKBEHIND;
    let padding = |first: &Raw, start: u64, is_kept: bool, comment: &[u8], data: &[u8]| {
        let (mut directory, header) = (Directory::default(), first.central_header(0));
        match is_kept {
            true => directory.keep(&member(&header), start).unwrap(),
            false => directory.add(&member(&header), start).unwrap(),
        }
        directory.add(&member(&header), 1000).unwrap();
        let rest = directory.finish(1 << 20, data, comment).unwrap();
        assert_eq!(rest[rest.len() - comment.len() - 12], 2);
        rest.iter().take_while(|&&it| it == 0).count()
    };
    let (usual, classic) = (Raw::stored("a", ""), end(1, 1000, (1 << 20) - 1022, b""));
    let apart = end(1, 46, 5, b"");
    for data in [
        archive64(&[Raw::stored("inner", "")], b""),
        classic.clone(),
        apart.clone(),
        end(0, 0, 5, b""),
    ] {
        assert_eq!(padding(&usual, 0, false, b"", &data), 0);
        assert_eq!(padding(&usual, 1, false, b"", &data), FAR);
        assert_eq!(padding(&usual, 0, true, b"", &data), FAR);
        assert_eq!(padding(&usual, 0, false, b"-", &data), FAR);
        let with_field = |len| {
            usual
                .clone()
                .both(|it| it.extra = field(0x7875, &vec![0; len]))
        };
        assert_eq!(padding(&with_field(41), 0, false, b"", &data), 0);
        assert_eq!(padding(&with_field(42), 0, false, b"", &data), FAR);
        let named = |len| Raw::stored(vec![0x82; len], "");
        let with_path = |len| named(len).both(|it| it.extra = unicode_path(&it.name, b"a"));
        assert_eq!(padding(&named(300), 0, false, b"", &data), 0);
        assert_eq!(padding(&with_path(35), 0, false, b"", &data), 0);
        assert_eq!(padding(&with_path(36), 0, false, b"", &data), FAR);
    }
    let into_the_directory = patched(&classic, 2, 1u16);
    assert_eq!(padding(&usual, 0, false, b"", &into_the_directory), FAR);

    let flagged = |name: &[u8], comment: &[u8], flags| {
        let entry = Raw::stored(name, "").with(|it| it.comment = comment.to_vec());
        entry.both(|it| it.flags = flags)
    };
    for (first, expected) in [
        (flagged("ö\t\n\r \x7f".as_bytes(), b"-", UTF8), 0),
        (flagged(b"\x1f\xff", b"\x1f\xff", 0), 0),
        (flagged(b"\x1f", b"", UTF8), FAR),
        (flagged(b"\xff", b"", UTF8), FAR),
        (flagged(b"a", b"\x01", UTF8), FAR),
        (usual.both(|it| it.method = 99), FAR),
    ] {
        assert_eq!(padding(&first, 0, false, b"", &apart), expected);
    }
    let odd = flagged(b"\x1f", b"", UTF8);
    for (data, expected) in [
        (end(1, 46, 1 << 21, b""), 0),
        (patched(&apart, 18, 1u16), 0),
        (patched(&classic, 18, 1u16), FAR),
        (end(0, 46, 1 << 21, b""), FAR),
        (bytes![locator(1 << 21), patched(&apart, 18, 1u16)], FAR),
    ] {
        assert_eq!(padding(&odd, 0, false, b"", &data), expected);
    }
}

#[test]
fn end_of_another_archive() {
    const FAR: usize = Directory::LOOKBEHIND;
    let text = bytes![END, " is followed by text here"];
    let padding_with = |text: &[u8], entry: Raw, start: u64, known: usize| {
        let (front, header) = halves(&[entry], 0);
        let (mut directory, offset) = (Directory::default(), start + front.len() as u64);
        directory.add(&member(&header), start).unwrap();
        let in_front = &front[front.len().saturating_sub(known)..];
        let rest = directory.finish(offset, in_front, text)?.to_vec();
        if start < 1000 && known == usize::MAX {
            let all = bytes![vec![0; start as usize], front, rest];
            assert_eq!(Archive::open(&all[..]).unwrap().comment(), text);
        }
        assert_eq!(directory.finish(offset, in_front, text), Ok(&rest[..]));
        let padding = rest.iter().take_while(|&&it| it == 0).count();
        directory.add(&member(&header), start).unwrap();
        let more = directory.finish(1 << 20, b"", b"").unwrap();
        assert_eq!(more[..header.len()], more[header.len()..][..header.len()]);
        assert!(more.len() <= directory.memory_cost());
        Ok(padding)
    };
    let padding = |entry, start, known| padding_with(&text, entry, start, known);
    let inner = [Raw::stored("inner", "")];
    for start in [0, 100, 1 << 29] {
        let if_unknown = if start == 0 { 0 } else { FAR };
        for (nested, expected) in [
            (archive(&inner), if_unknown),
            (archive(&[]), FAR),
            (archive64(&inner, b""), FAR),
        ] {
            let padding = padding(Raw::stored("a", nested), start, usize::MAX);
            assert_eq!(padding, Ok(expected));
        }

        let at = start as usize + 31;
        let (front, directory) = halves(&inner, at);
        let (offset, len) = (at + front.len(), directory.len());
        let classic = bytes![front, directory, end(1, len, offset, b"")];
        let record = end64(1, len as u64, offset as u64, b"");
        let locator = locator((offset + len) as u64);
        let wide = bytes![front, directory, record, locator, end_for_zip64()];
        let elsewhere = patched(&classic, len + 22, 0u32);
        let one = archive(&inner);
        let reaching = |added: &[usize]| -> Vec<u8> {
            let behind = |i: usize| (added.len() - 1 - i) * one.len() + 47 + 22 + text.len();
            let each = added.iter().enumerate();
            (each.flat_map(|(i, added)| patched(&one, 2, (behind(i) + added) as u16))).collect()
        };
        for (data, known, expected) in [
            (&classic, usize::MAX, FAR),
            (&classic, 22, FAR),
            (&classic, 21, 0),
            (&elsewhere, len + 22, 0),
            (&elsewhere, len + 21, FAR),
            (&wide, usize::MAX, FAR),
            (&reaching(&[0, 81]), usize::MAX, if_unknown),
            (&reaching(&[0, 76]), usize::MAX, if_unknown),
            (&reaching(&[0, 76, 81]), usize::MAX, FAR),
        ] {
            assert_eq!(padding(Raw::stored("a", data), start, known), Ok(expected));
        }

        let commented = |comment| Raw::stored("a", "").with(|it| it.comment = comment);
        let nth = |i: usize| end(1, 47 + 22 * i + 81 * (i % 2), at + FAR * (i / 2), b"");
        let ends = |count: usize| (0..count).flat_map(nth);
        for (count, expected) in [
            (1, Ok(0)),
            (2, Ok(FAR)),
            (4, Ok(2 * FAR)),
            (6, Err(Problem::AmbiguousEnd)),
        ] {
            let entry = || commented(ends(count).collect());
            let refused = Err(Problem::AmbiguousEnd);
            assert_eq!(padding(entry(), start, usize::MAX), refused);
            let expected = if start == 0 { expected } else { refused };
            assert_eq!(padding_with(b"", entry(), start, usize::MAX), expected);
        }
    }

    let in_record = u64::from(u32::from_le_bytes(*b"PK\x05\x06")) - 35;
    let needs_zip64 = Raw::stored("a", "1234").with(|it| it.comment = LOCATOR.to_vec());
    assert_eq!(padding(needs_zip64.clone(), in_record, usize::MAX), Ok(FAR));
    assert_eq!(padding(needs_zip64, in_record - 51, usize::MAX), Ok(FAR));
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
        END64.to_vec(),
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
    let padded = Ok(Directory::LOOKBEHIND + 22);
    for signature in [*b"PK\x05\x06", *b"PK\x06\x06", *b"PK\x06\x07"] {
        let [low, high] = [[signature[0], signature[1]], [signature[2], signature[3]]];
        let [low, high] = [low, high].map(u16::from_le_bytes);
        let in_offset = u32::from_le_bytes(signature);
        let with_length = len_at(u32::from(low) << 16, &vec![0; high.into()]);
        assert_eq!(with_length, padded);
        assert_eq!(len_at(in_offset, &[0; 20]), padded);
        assert_eq!(len_at(in_offset + 1, &[0; 20]), Ok(22));
        let with_start = bytes![high, vec![0; usize::from(low) - 2]];
        assert_eq!(len_at(0, &with_start), Err(Problem::EndInComment));
    }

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
