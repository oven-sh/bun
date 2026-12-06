use bun_zip::{Archive, DosTime, EntryKind, Header, Modified, decode_comment};

use crate::build::*;

fn text(flags: u16, name: &[u8], extra: &[u8]) -> (String, String) {
    let entry = Raw::stored(name, "").with(|it| {
        (it.central.flags, it.central.extra) = (flags, extra.to_vec());
        it.comment = name.to_vec();
    });
    let bytes = entry.central_header(0);
    let header = Header::take(&mut &bytes[..]).unwrap();
    assert_eq!((header.raw_name(), header.extra()), (name, extra));
    let [name, comment] = [header.name(), header.comment()].map(Result::unwrap);
    let text = |it: &[u8]| std::str::from_utf8(it).unwrap().to_owned();
    (text(&name), text(&comment))
}

#[test]
fn encodings() {
    let cases: [(u16, &[u8], &str); 8] = [
        (0, b"", ""),
        (0, b"plain", "plain"),
        (0, "ö€😀".as_bytes(), "ö€😀"),
        (0, b"a\x80\x94\xb0\xfe\xff\x7f\x01", "aÇö░■\u{a0}\x7f\x01"),
        (0, b"\xc3\xb6\xc3", "├╢├"),
        (UTF8, "ö€😀".as_bytes(), "ö€😀"),
        (UTF8, b"a\x80b\xe2\x82", "aÇbΓé"),
        (UTF8, b"\xed\xa0\x80z", "φáÇz"),
    ];
    for (flags, bytes, expected) in cases {
        assert_eq!(text(flags, bytes, b""), (expected.into(), expected.into()));
    }
    assert_eq!(&*decode_comment(b"\x94").unwrap(), "ö".as_bytes());

    let high: Vec<u8> = (0x80..=0xff).collect();
    let decoded = decode_comment(&high).unwrap();
    assert_eq!(crate::kernels::crc32(&decoded), 0x3f4f_c2b3);
}

#[test]
fn names_in_other_code_pages() {
    let cases: [(&[u8], &str); 11] = [
        (b"a/\x95\\.txt", "a/ò＼.txt"),
        (b"a/\x95\\\\b\\c", "a/ò＼\\b\\c"),
        (b"\x95\\\x95\\/\x95\\", "ò＼ò＼/ò＼"),
        (b"\x81\\\xfe\\/", "ü＼■＼/"),
        (b"\x80\\\xff\\/", "Ç\\\u{a0}\\/"),
        (b"\x95\\.txt", "ò\\.txt"),
        (b"Men\x81\\a\\", "Menü\\a\\"),
        (b"\x95/a\x95", "ò/aò"),
        (b"\xcd\xbc\xc6\xac/\xd5\xd5", "ͼƬ/╒╒"),
        (b"\xcd\xbc\xc6\xac\\\xd5\xd5", "ͼƬ\\╒╒"),
        (b"\xe6\x97\xa5\\\xd5//", "日\\╒//"),
    ];
    for (name, expected) in cases {
        for flags in [0, UTF8] {
            assert_eq!(text(flags, name, b"").0, expected);
        }
    }
    assert_eq!(text(0, b"\xc3\xb6/\x95\\", b"").1, "├╢/ò\\");
    let long = text(0, &bytes!["/", b"\x95\\".repeat(32767)], b"").0;
    assert!(long[1..] == "ò＼".repeat(32767));
}

#[test]
fn unicode_path_is_for_the_name_it_was_written_for() {
    let valid = unicode_path(b"n", "ö".as_bytes());
    assert_eq!(text(0, b"n", &valid), ("ö".into(), "n".into()));
    let mut other_version = valid.clone();
    other_version[4] = 2;
    let ignored = [
        other_version,
        unicode_path(b"m", b"x"),
        unicode_path(b"n", b""),
        unicode_path(b"n", b"\xc3\xb6\xff"),
        field(0x7075, b""),
        field(0x7075, b"\x01123"),
        field(0x6375, &valid[4..]),
        valid[..valid.len() - 1].to_vec(),
    ];
    for extra in ignored {
        assert_eq!(text(0, b"n", &extra).0, "n");
    }
}

#[test]
fn kinds_and_modes() {
    use EntryKind::{Directory, File, Symlink};
    let cases = [
        ("a", UNIX, 0o100644 << 16, [File, File]),
        ("a", UNIX, 0, [File, File]),
        ("a", UNIX, 0o010644 << 16, [File, File]),
        ("a", UNIX, 0o120777 << 16, [Symlink, Symlink]),
        ("a", 19 << 8, 0o120777 << 16, [Symlink, Symlink]),
        ("a", 20, 0o120777 << 16, [File, File]),
        ("a", 11 << 8, 0o040755 << 16, [File, File]),
        ("a", UNIX, 0o040755 << 16, [Directory, File]),
        ("a", UNIX, 0o000755 << 16 | 0x10, [Directory, File]),
        ("a", UNIX, 0o100644 << 16 | 0x10, [File, File]),
        ("a", 20, 0x10, [Directory, File]),
        ("a", 20, 0x20, [File, File]),
        ("a", 20, 0o666, [File, File]),
        ("a", UNIX, 0o664, [File, File]),
        ("a", UNIX, 0o040755 << 16 | 0o755, [Directory, File]),
        ("a", UNIX, 0o040755, [Directory, File]),
        ("a", 20, 0o040775, [Directory, File]),
        ("a", 20, 0o100775, [File, File]),
        ("a", 20, 0o520, [File, File]),
        ("a", 20, 0x110, [Directory, File]),
        ("a", 20, 0x90, [Directory, File]),
        ("a", 20, 0x4020, [File, File]),
        ("a/", 20, 0, [Directory, Directory]),
        ("a/", UNIX, 0o120777 << 16, [Directory, Directory]),
        ("a\\", 20, 0, [Directory, File]),
        ("", 20, 0, [File, File]),
    ];
    for (name, made_by, attributes, kinds) in cases {
        for (data, kind) in ["", "-"].into_iter().zip(kinds) {
            let entry = Raw::stored(name, data);
            let entry = entry.with(|it| (it.made_by, it.attributes) = (made_by, attributes));
            let archive = located(&archive(&[entry])[..]).unwrap();
            let entry = archive.entry(0).unwrap();
            assert_eq!(entry.kind(), kind, "{name} {attributes:o} {data}");
            let has_mode = matches!(made_by >> 8, 3 | 19);
            let mode = if has_mode { attributes >> 16 } else { 0 };
            assert_eq!(entry.header.unix_mode(), mode);
        }
    }

    for (attributes, is_read_only) in [(0x20, false), (0x121, true), (0o755, false)] {
        let header = Raw::stored("a", "").with(|it| it.attributes = attributes);
        let header = header.central_header(0);
        let header = Header::take(&mut &header[..]).unwrap();
        assert_eq!(header.is_read_only(), is_read_only);
    }

    let renamed = Raw::stored("a", "").both(|it| it.extra = unicode_path(b"a", b"b/"));
    let archive = located(&archive(&[renamed])[..]).unwrap();
    assert_eq!(archive.entry(0).unwrap().kind(), Directory);

    for (name, kind) in [(&b"a/\x95\\"[..], File), (b"\x95\\", Directory)] {
        let archive = located(&crate::build::archive(&[Raw::stored(name, "")])[..]).unwrap();
        assert_eq!(archive.entry(0).unwrap().kind(), kind);
    }
}

#[test]
fn target_of_a_symlink_in_the_header() {
    use EntryKind::{File, Symlink};
    let with = |made_by, mode: u32, data: &str, body: &[u8]| {
        let entry = Raw::stored("a", data).with(|it| {
            (it.made_by, it.attributes) = (made_by, mode << 16);
            it.central.extra = bytes![field(0x99, b"-"), field(0x0d, body)];
        });
        let archive = located(&archive(&[entry])[..]).unwrap();
        let entry = archive.entry(0).unwrap();
        let target = entry.link_target().map(<[u8]>::to_vec);
        (entry.kind(), entry.has_one_type(), target)
    };
    let (body, target) = (bytes![vec![1; 12], "b"], Some(b"b".to_vec()));
    for made_by in [UNIX, 65] {
        let link = with(made_by, 0o120777, "", &body);
        assert_eq!(link, (Symlink, true, target.clone()));
        let hard = with(made_by, 0o100644, "", &body);
        assert_eq!(hard, (File, true, target.clone()));
    }
    let has_one_type = |mode: u32, local: &[&str], central: &[&str]| {
        let fields = |targets: &[&str]| -> Vec<u8> {
            (targets.iter())
                .flat_map(|it| field(0x0d, &bytes![vec![1; 12], *it]))
                .collect()
        };
        let entry = Raw::stored("a", "").with(|it| {
            (it.local.extra, it.central.extra) = (fields(local), fields(central));
            it.attributes = mode << 16;
        });
        let archive = located(&archive(&[entry])[..]).unwrap();
        let entry = archive.entry(0).unwrap();
        assert!(entry.link_target() == Some(b"b"));
        entry.has_one_type()
    };
    assert!(has_one_type(0o120777, &["b", ""], &["", "b", "b"]));
    assert!(has_one_type(0o120777, &["b"], &[]));
    let differing: [[&[&str]; 2]; 3] = [[&["c"], &["b"]], [&["b", "c"], &[]], [&[], &["b", "c"]]];
    for [local, central] in differing {
        assert!(!has_one_type(0o120777, local, central));
        assert!(has_one_type(0o100644, local, central));
    }
    let long = field(0x0d, &[1; 4097]);
    for (mode, central, expected) in [
        (0o120777, &b""[..], false),
        (0o120777, &long, true),
        (0o100644, b"", true),
    ] {
        let entry = Raw::stored("a", "").with(|it| {
            (it.local.extra, it.central.extra) = (long.clone(), central.to_vec());
            it.attributes = mode << 16;
        });
        let archive = located(&archive(&[entry])[..]).unwrap();
        assert_eq!(archive.entry(0).unwrap().has_one_type(), expected);
    }
    let in_local_header = Raw::stored("a/", "").with(|it| {
        (it.attributes, it.local.extra) = (0o120777 << 16, field(0x0d, &body));
    });
    let located_link = located(&archive(&[in_local_header])[..]).unwrap();
    assert!(!located_link.entry(0).unwrap().has_one_type());
    for (made_by, name, attributes) in [
        (65, "a", 0x10),
        (65, "a/", 0),
        (UNIX, "a/", 0),
        (UNIX, "a/.", 0),
    ] {
        let entry = Raw::stored(name, "").with(|it| {
            (it.made_by, it.attributes) = (made_by, 0o120777 << 16 | attributes);
            it.central.extra = field(0x0d, &body);
        });
        let archive = located(&archive(&[entry])[..]).unwrap();
        assert!(!archive.entry(0).unwrap().has_one_type());
    }
    assert_eq!(with(65, 0o120777, "c", &body), (File, false, target));
    for len in [0, 11, 12] {
        assert_eq!(with(65, 0o120777, "", &body[..len]), (File, false, None));
    }
}

#[test]
fn contents_without_a_file() {
    let has = |name: &[u8], made_by, attributes, sizes: (u32, usize)| {
        let entry = Raw::stored(name, vec![0; sizes.1]);
        let entry = entry.both(|it| (it.size, it.crc32) = (sizes.0, 0));
        let entry = entry.with(|it| (it.made_by, it.attributes) = (made_by, attributes));
        let archive = Archive::open(&archive(&[entry])[..]).unwrap();
        archive.entry(0).unwrap().has_contents_without_file()
    };
    let by_size = |name: &[u8], made_by, attributes| {
        [(0, 0), (0, 5), (0, 6), (1, 1)].map(|sizes| has(name, made_by, attributes, sizes))
    };
    for name in ["a", "a/b", "a.", "..a", "a/..."] {
        assert_eq!(by_size(name.as_bytes(), UNIX, 0), [false; 4]);
    }
    assert_eq!(by_size(b"a/", UNIX, 0), [false, false, false, true]);
    assert!(!has(b"a/", UNIX, 0, (0, 30)) && has(b"a/", UNIX, 0, (0, 31)));
    assert!(!has(b"a/", UNIX, 0, (4096, 0)));
    let to_some = [false, false, true, true];
    for name in ["", ".", "..", "a/.", "a\\..", "a\\", "ö\\"] {
        assert_eq!(by_size(name.as_bytes(), UNIX, 0), to_some);
    }
    for name in [b"\x81\\", b"\xfe\\"] {
        assert_eq!(by_size(name, 0, 0), [false, false, true, false]);
    }
    for made_by in [0, 10 << 8, UNIX] {
        assert!(has(b"a", made_by, 0o40700, (0, 6)) && !has(b"a", made_by, 0o40700, (0, 5)));
    }
    let link = |made_by, stream: &[u8]| {
        let entry = Raw::stored("a", stream).both(|it| (it.size, it.crc32) = (0, 0));
        let entry = entry.with(|it| {
            (it.made_by, it.attributes) = (made_by, 0o120777 << 16);
            it.central.extra = field(0x0d, &bytes![vec![1; 12], "b"]);
        });
        let archive = located(&archive(&[entry])[..]).unwrap();
        let entry = archive.entry(0).unwrap();
        [entry.has_contents_without_file(), entry.has_one_type()]
    };
    assert_eq!([0, UNIX].map(|it| link(it, b"\x03\0")), [[false, true]; 2]);
    assert_eq!(
        [0, UNIX].map(|it| link(it, b"\x4b\x04\0")),
        [[false; 2], [false, true]]
    );
    assert_eq!(
        [0, UNIX].map(|it| link(it, &[0; 6])),
        [[true; 2], [false, true]]
    );
    for name in [&b"\x95a\\"[..], b"\x80\\", b"\xff\\", b"\x95\\.."] {
        assert_eq!(by_size(name, 0, 0), to_some);
    }
    assert!(has(b"a\\", 0, 0, (4096, 0)) && has(b"a", 0, 0x10, (4096, 0)));
    let summed = |len: usize| {
        let entry = Raw::stored("a/", vec![0; len]).both(|it| (it.size, it.crc32) = (0, 1));
        let archive = Archive::open(&archive(&[entry])[..]).unwrap();
        archive.entry(0).unwrap().has_contents_without_file()
    };
    assert!(!summed(0) && summed(2));
    for (made_by, attributes) in [(0, 0x10), (0, 0x08), (UNIX, 0x10), (UNIX, 0o40000 << 16)] {
        assert_eq!(by_size(b"a", made_by, attributes), to_some);
    }
    assert_eq!(by_size(b"a", UNIX, 0o40000 << 16 | 0o755), to_some);
    assert_eq!(by_size(b"a", UNIX, 0o100000 << 16 | 0x18), [false; 4]);
    for permissions in [0o666, 0o755, 0o100777] {
        assert_eq!(by_size(b"a", UNIX, permissions), [false; 4]);
        assert_eq!(by_size(b"a", 0, permissions), to_some);
    }
}

#[test]
fn file_without_contents() {
    let is_empty = |change: fn(&mut Raw)| {
        let archive = located(&archive(&[Raw::stored("a", "").with(change)])[..]).unwrap();
        archive.entry(0).unwrap().is_empty_file()
    };
    fn fill(it: &mut Raw, size: u32, len: u32) {
        [it.local.size, it.central.size] = [size; 2];
        [it.local.compressed_size, it.central.compressed_size] = [len; 2];
        it.data = vec![3, 0, 0, 0, 0, 0];
    }
    assert!(is_empty(|_| {}) && is_empty(|it| fill(it, 0, 5)));
    assert!(!is_empty(|it| fill(it, 0, 6)) && !is_empty(|it| fill(it, 1, 1)));
    assert!(!is_empty(|it| it.local.crc32 = 1));
    assert!(!is_empty(|it| it.attributes = 0x10));
    assert!(!is_empty(
        |it| (it.made_by, it.attributes) = (0, 0o120777 << 16)
    ));
    assert!(!is_empty(|it| it.local.name = b"b".to_vec()));
    fn encrypt(it: &mut Raw, len: u32) {
        [it.local.flags, it.central.flags] = [ENCRYPTED; 2];
        [it.local.compressed_size, it.central.compressed_size] = [len; 2];
        it.data = vec![0; len as usize];
    }
    assert!(is_empty(|it| encrypt(it, 0)) && is_empty(|it| encrypt(it, 12)));
    assert!(!is_empty(|it| encrypt(it, 5)) && !is_empty(|it| encrypt(it, 13)));
    assert!(!is_empty(
        |it| [it.local.flags, it.central.flags] = [ENCRYPTED | 0x40; 2]
    ));
}

#[test]
fn types_in_other_places() {
    let (file, symlink, directory) = (0o100644u16, 0o120777u16, 0o40755u16);
    let with_data = |data: &str, made_by, mode: u16, local: &[u8], central: &[u8]| {
        let entry = Raw::stored("a", data).with(|it| {
            (it.made_by, it.attributes) = (made_by, u32::from(mode) << 16);
            (it.local.extra, it.central.extra) = (local.to_vec(), central.to_vec());
        });
        let archive = located(&archive(&[entry])[..]).unwrap();
        archive.entry(0).unwrap().has_one_type()
    };
    let has_one =
        |made_by, mode, local: &[u8], central: &[u8]| with_data("b", made_by, mode, local, central);
    for (made_by, expected) in [(UNIX, true), (19 << 8, true), (0, false), (11 << 8, false)] {
        assert!(has_one(made_by, file, b"", b""));
        assert_eq!(has_one(made_by, symlink, b"", b""), expected);
        assert!(!has_one(made_by, directory, b"", b""));
    }
    let fields = |mode: u16| {
        [
            field(0x756e, &bytes![0u32, mode]),
            field(0x6c78, &bytes![4u8, 0u16, mode]),
            field(0x6c78, &bytes![5u8, UNIX, 0u16, mode]),
            field(0x6c78, &bytes![7u8, UNIX, 0u16, 0u16, mode]),
            field(0x6c78, &bytes![0x84u8, 0x80u8, 0u8, 0u16, mode]),
        ]
    };
    for (mode, other) in [(file, symlink), (symlink, file), (file, directory)] {
        for (same, other) in fields(mode).iter().zip(fields(other)) {
            assert!(has_one(UNIX, mode, same, same));
            assert!(!has_one(UNIX, mode, &other, b""));
            assert!(!has_one(UNIX, mode, same, &other));
            let short = field(0x6c78, &other[4..other.len() - 1]);
            assert!(has_one(UNIX, mode, &short, b""));
        }
    }
    let sized = Raw::stored("a/", "").both(|it| it.size = 4096);
    let sized = sized.with(|it| it.attributes = u32::from(directory) << 16);
    let sized = located(&archive(&[sized])[..]).unwrap();
    assert!(sized.entry(0).unwrap().has_one_type());
    assert!(with_data("", UNIX, file, &fields(directory)[0], b""));
    assert!(!with_data("", UNIX, symlink, &fields(directory)[0], b""));
    let without = field(0x6c78, &bytes![3u8, UNIX, 0u16, 0u16, symlink]);
    assert!(has_one(UNIX, file, &without, b""));
}

fn modified(date: u16, local: &[u8], central: &[u8]) -> Modified {
    let entry = Raw::stored("a", "").with(|it| {
        (it.central.date, it.central.time) = (date, 0xffff);
        (it.local.extra, it.central.extra) = (local.to_vec(), central.to_vec());
    });
    let archive = located(&archive(&[entry])[..]).unwrap();
    archive.entry(0).unwrap().modified()
}

fn ntfs(ticks: u64) -> Vec<u8> {
    let times = field(1, &bytes![ticks, 1u64, 2u64]);
    field(0x0a, &bytes![0u32, field(2, b"-"), times])
}

#[test]
fn most_precise_time_there_is() {
    let by_precision = [
        ntfs(116_444_736_000_000_000 + 12_349_999),
        field(0x5455, &bytes![7u8, 2u32, 8u32, 9u32]),
        field(0x5855, &bytes![9u32, 3u32]),
    ];
    for (skipped, expected) in [1234, 2000, 3000].into_iter().enumerate() {
        let (best, rest) = by_precision[skipped..].split_first().unwrap();
        let (all, expected) = (bytes![rest.concat(), best], Modified::Utc(expected));
        assert_eq!(modified(0, b"", &all), expected);
        assert_eq!(modified(0, &all, b""), expected);
        assert_eq!(modified(0, best, &rest.concat()), expected);
    }
    let pkware = field(0x0d, &bytes![9u32, 4u32, 0u32]);
    assert_eq!(modified(0, &by_precision[2], &pkware), Modified::Utc(4000));
    assert_eq!(
        modified(0, b"", &ntfs(1)),
        Modified::Utc(-11_644_473_600_000)
    );
    let last = Modified::Utc(910_692_730_085_477);
    assert_eq!(modified(0, b"", &ntfs(u64::MAX >> 1)), last);
}

#[test]
fn fields_without_a_time() {
    let useless = [
        ntfs(0),
        ntfs(1 << 63),
        field(0x0a, b"123"),
        field(0x0a, &bytes![0u32, field(2, &[1; 24])]),
        field(0x0a, &bytes![0u32, field(1, &[1; 7])]),
        field(0x5455, b""),
        field(0x5455, &bytes![6u8, 1u32, 1u32]),
        field(0x5455, &bytes![1u8, 1u16]),
        field(0x5855, b"123"),
        field(0x5855, b"1234567"),
        field(0x7875, &[1; 11]),
    ];
    for extra in useless {
        let Modified::Local(time) = modified(0, &extra, &extra) else {
            panic!("{extra:?}");
        };
        assert_eq!(time.fields(), [1980, 1, 1, 31, 63, 62]);
        let usable = field(0x5855, &bytes![0u32, 5u32]);
        assert_eq!(modified(0, &usable, &extra), Modified::Utc(5000));
    }
}

#[test]
fn highest_bit_of_a_unix_time() {
    for extra in [
        field(0x5455, &bytes![1u8, WIDE]),
        field(0x5855, &bytes![0u32, WIDE]),
    ] {
        let in_year = |year: u16| modified((year - 1980) << 9, b"", &extra);
        for year in [1980, 2038, 2097, 2104] {
            assert_eq!(in_year(year), Modified::Utc(-1000));
        }
        for year in [2105, 2106, 2107] {
            assert_eq!(in_year(year), Modified::Utc(4_294_967_295_000));
        }
    }
}

#[test]
fn every_day_that_dos_knows() {
    let mut seconds = 315_532_800;
    for year in 1980..=2107u16 {
        let is_leap = year % 4 == 0 && year != 2100;
        let lens = [
            31,
            28 + u16::from(is_leap),
            31,
            30,
            31,
            30,
            31,
            31,
            30,
            31,
            30,
            31,
        ];
        for (month, len) in (1..).zip(lens) {
            for day in 1..=len {
                let [first, last] = [0, 86399].map(|it| DosTime::from_local_seconds(seconds + it));
                assert_eq!(first.fields(), [year, month, day, 0, 0, 0]);
                assert_eq!(last.fields(), [year, month, day, 23, 59, 58]);
                assert_eq!(
                    [first, last].map(DosTime::local_seconds),
                    [seconds, seconds + 86398]
                );
                seconds += 86400;
            }
        }
    }
    let fields = |seconds| DosTime::from_local_seconds(seconds).fields();
    assert_eq!(fields(1_000_000_003), [2001, 9, 9, 1, 46, 42]);
    for early in [i64::MIN, -1, 0, 315_532_799] {
        assert_eq!(fields(early), [1980, 1, 1, 0, 0, 0]);
    }
    for late in [seconds, i64::MAX] {
        assert_eq!(fields(late), [2107, 12, 31, 23, 59, 58]);
    }
}
