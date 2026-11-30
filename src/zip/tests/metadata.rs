use bun_zip::{DosTime, EntryKind, Header, Modified, decode_comment};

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
        (UTF8, b"a\x80b\xe2\x82", "a\u{fffd}b\u{fffd}"),
        (UTF8, b"\xed\xa0\x80z", "\u{fffd}\u{fffd}\u{fffd}z"),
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
fn unicode_path_is_for_the_name_it_was_written_for() {
    let valid = unicode_path(b"n", b"\xc3\xb6\xff");
    assert_eq!(text(0, b"n", &valid), ("ö\u{fffd}".into(), "n".into()));
    let mut other_version = valid.clone();
    other_version[4] = 2;
    let ignored = [
        other_version,
        unicode_path(b"m", b"x"),
        unicode_path(b"n", b""),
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

    let renamed = Raw::stored("a", "").both(|it| it.extra = unicode_path(b"a", b"b/"));
    let archive = located(&archive(&[renamed])[..]).unwrap();
    assert_eq!(archive.entry(0).unwrap().kind(), Directory);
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
    let last = Modified::Utc(1_833_029_933_770_955);
    assert_eq!(modified(0, b"", &ntfs(u64::MAX)), last);
}

#[test]
fn fields_without_a_time() {
    let useless = [
        ntfs(0),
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
        assert_eq!(in_year(2037), Modified::Utc(-1000));
        assert_eq!(in_year(2038), Modified::Utc(4_294_967_295_000));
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
