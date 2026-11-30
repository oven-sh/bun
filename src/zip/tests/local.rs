use bun_zip::Problem;

use crate::build::*;

fn entry() -> Raw {
    Raw::stored("name", "12345")
}

fn local(change: impl FnOnce(&mut Fields)) -> Result<(), Problem> {
    verdict(entry().with(|it| change(&mut it.local)))
}

#[test]
fn one_entry_does_not_spoil_the_others() {
    let mut bytes = archive(&[Raw::stored("a", "1"), Raw::stored("b", "2")]);
    bytes[3] = 0;
    let expected = vec![
        ("a".into(), Err(Problem::InvalidLocalHeader)),
        ("b".into(), Ok(b"2".to_vec())),
    ];
    assert_eq!(read(&bytes), Ok(expected));
}

#[test]
fn method_and_flags() {
    assert_eq!(local(|it| it.method = 8), Err(Problem::MethodsDisagree));
    for bit in 0..16 {
        let expected = match bit {
            0 | 6 | 13 => Err(Problem::EncryptionDisagrees),
            5 => Err(Problem::PatchData),
            _ => Ok(()),
        };
        assert_eq!(local(|it| it.flags = 1 << bit), expected);
        assert_eq!(
            verdict(entry().with(|it| it.central.flags = 1 << bit)),
            expected
        );
        assert_eq!(verdict(entry().both(|it| it.flags = 1 << bit)), Ok(()));
    }
    assert_eq!(local(|it| (it.time, it.date) = (1, 2)), Ok(()));
}

#[test]
fn patch_data_is_not_read() {
    let patch = entry().both(|it| it.flags = 1 << 5);
    let expected = vec![("name".into(), Err(Problem::PatchData))];
    assert_eq!(read(&archive(&[patch])), Ok(expected));
}

#[test]
fn sizes_and_checksum() {
    let disagree = Err(Problem::SizesDisagree);
    let fields: [fn(&mut Fields) -> &mut u32; 3] = [
        |it| &mut it.crc32,
        |it| &mut it.size,
        |it| &mut it.compressed_size,
    ];
    for field in fields {
        let set = |flags, value| {
            local(|it| {
                it.flags = flags;
                *field(it) = value;
            })
        };
        assert_eq!([set(0, 0), set(0, 4), set(DEFERRED, 4)], [disagree; 3]);
        assert_eq!(set(DEFERRED, 0), Ok(()));
        let announced_too_late = entry().with(|it| {
            it.central.flags = DEFERRED;
            *field(&mut it.local) = 0;
        });
        assert_eq!(verdict(announced_too_late), disagree);
    }

    let encrypted = |flags| {
        let entry = entry().both(|it| it.flags = flags);
        verdict(entry.with(|it| it.local.crc32 = 0x1234_0000))
    };
    assert_eq!(encrypted(ENCRYPTED | DEFERRED), Ok(()));
    assert_eq!(encrypted(ENCRYPTED), disagree);
}

#[test]
fn stream_that_tells_the_sizes() {
    let empty = |method, flags| {
        verdict(Raw::stored("a", "").both(|it| (it.method, it.flags) = (method, flags)))
    };
    assert_eq!([empty(0, 0), empty(8, 0), empty(0, DEFERRED)], [Ok(()); 3]);
    assert_eq!(empty(8, DEFERRED), Err(Problem::SizesDisagree));
}

#[test]
fn sizes_in_a_zip64_field() {
    let wide = |flags, extra: Vec<u8>| {
        local(|it| (it.flags, it.size, it.compressed_size, it.extra) = (flags, WIDE, WIDE, extra))
    };
    let disagree = Err(Problem::SizesDisagree);
    assert_eq!(wide(0, zip64(&[5, 5])), Ok(()));
    assert_eq!(wide(DEFERRED, zip64(&[0, 0])), Ok(()));
    assert_eq!(wide(DEFERRED, zip64(&[5, 0])), Ok(()));
    assert_eq!(wide(DEFERRED, vec![]), Ok(()));
    assert_eq!(wide(0, vec![]), disagree);
    for values in [[0, 0], [5, 4], [4, 5]] {
        assert_eq!(wide(0, zip64(&values)), disagree);
    }
    assert_eq!(wide(DEFERRED, zip64(&[5, 4])), disagree);
    assert_eq!(wide(0, zip64(&[5])), Err(Problem::TruncatedZip64Extra));
    assert_eq!(wide(0, bytes![1u16, 1u16]), Err(Problem::MalformedExtra));

    let one = |extra| local(|it| (it.compressed_size, it.extra) = (WIDE, extra));
    assert_eq!(one(zip64(&[5])), Ok(()));
    assert_eq!(one(zip64(&[5, 5])), Ok(()));
    assert_eq!(one(zip64(&[9, 5])), Err(Problem::AmbiguousZip64Extra));

    for (size, expected) in [
        (0xffff_fffe, disagree),
        (0xffff_ffff, Ok(())),
        (1 << 32, Ok(())),
    ] {
        let entry = entry().both(|it| it.size = WIDE);
        let entry = entry.with(|it| it.central.extra = zip64(&[size]));
        assert_eq!(verdict(entry), expected);
    }
}

fn spelled(made_by: u16, local: &[u8], central: &[u8]) -> Result<(), Problem> {
    verdict(entry().with(|it| {
        it.made_by = made_by;
        (it.local.name, it.central.name) = (local.to_vec(), central.to_vec());
    }))
}

#[test]
fn names() {
    let disagree = Err(Problem::NamesDisagree);
    for (local, central) in [("a/b", "a\\b"), ("a\\b", "a/b"), ("a\\b/c", "a/b\\c")] {
        assert_eq!(spelled(UNIX, local.as_bytes(), central.as_bytes()), Ok(()));
    }
    for (local, central) in [
        ("a", "b"),
        ("a", "A"),
        ("a", "ab"),
        ("ab", "a"),
        ("", "a"),
        ("a/", "a-"),
    ] {
        assert_eq!(
            spelled(UNIX, local.as_bytes(), central.as_bytes()),
            disagree
        );
        assert_eq!(spelled(25, local.as_bytes(), central.as_bytes()), disagree);
    }
    for made_by in [25, 26, 40] {
        assert_eq!(spelled(made_by, b"\xf6.txt", b"\x94.txt"), Ok(()));
        assert_eq!(spelled(made_by, b"\x80", b"\xff"), Ok(()));
        assert_eq!(spelled(made_by, b"\x7f", b"\x80"), disagree);
        assert_eq!(spelled(made_by, b"\x80", b"\x7f"), disagree);
    }
    let flagged = Raw::stored("ö", "").both(|it| it.flags = UTF8);
    let flagged = flagged.with(|it| (it.made_by, it.local.name) = (25, "õ".into()));
    assert_eq!(verdict(flagged), disagree);
    for made_by in [24, 41, UNIX, 11 << 8 | 25] {
        assert_eq!(spelled(made_by, b"\xf6.txt", b"\x94.txt"), disagree);
    }
}

#[test]
fn unicode_paths() {
    let name = b"\x94";
    let [same, other] = ["ö", "õ"].map(|path| unicode_path(name, path.as_bytes()));
    let stale = unicode_path(b"renamed since", b"x");
    let with = |flags: [u16; 2], local: &[u8], central: &[u8]| {
        verdict(Raw::stored(name, "").with(|it| {
            (it.local.flags, it.local.extra) = (flags[0], local.to_vec());
            (it.central.flags, it.central.extra) = (flags[1], central.to_vec());
        }))
    };
    let (none, disagree) = ([0, 0], Err(Problem::NamesDisagree));
    assert_eq!(with(none, &other, &other), Ok(()));
    assert_eq!(with(none, b"", &other), Ok(()));
    assert_eq!(with(none, &same, b""), Ok(()));
    assert_eq!(with(none, &same, &stale), Ok(()));
    assert_eq!(with(none, &stale, &other), Ok(()));
    assert_eq!(with(none, &other, b""), disagree);
    assert_eq!(with(none, &other, &same), disagree);
    assert_eq!(with([0, UTF8], &same, b""), disagree);

    let respelled = |extra: &[u8]| {
        verdict(Raw::stored(name, "").with(|it| {
            it.made_by = 25;
            (it.local.name, it.local.extra) = (b"\xf6".to_vec(), extra.to_vec());
        }))
    };
    assert_eq!(respelled(&same), Ok(()));
    assert_eq!(respelled(&other), disagree);
    assert_eq!(respelled(&unicode_path(b"\xf6", "ö".as_bytes())), Ok(()));
    assert_eq!(respelled(&unicode_path(b"\xf6", "õ".as_bytes())), disagree);

    let ambiguous = Err(Problem::AmbiguousName);
    let (twice, both) = (bytes![other, other], bytes![same, other]);
    assert_eq!(with(none, &twice, &twice), Ok(()));
    assert_eq!(respelled(&both), ambiguous);
    let (empty, next) = (unicode_path(name, b""), unicode_path("õ".as_bytes(), b"x"));
    let version = |version: u8| patched(&other, other.len() - 4, version);
    for extra in [
        bytes![stale, other],
        bytes![other, stale],
        bytes![other, empty],
        bytes![other, next],
        version(0),
        version(2),
    ] {
        assert_eq!(with(none, &extra, &other), ambiguous);
        assert_eq!(with(none, b"", &extra), ambiguous);
    }
    let renamed = |name: &str, path: &str| {
        let extra = unicode_path(name.as_bytes(), path.as_bytes());
        verdict(Raw::stored(name, "").both(|it| it.extra = extra.clone()))
    };
    assert_eq!([renamed("a", "b"), renamed("ö", "b")], [ambiguous; 2]);
    assert_eq!([renamed("a\\b", "a/b"), renamed("o", "ö")], [Ok(()); 2]);
    let unknown = patched(&stale, stale.len() - 4, 2u8);
    assert_eq!(with(none, &unknown, &unknown), Ok(()));
    assert_eq!(with(none, &both, &same), ambiguous);
    assert_eq!(with(none, b"", &both), ambiguous);
    assert_eq!(with([UTF8, 0], &same, &same), ambiguous);
    assert_eq!(with([0, UTF8], &same, &same), ambiguous);
    assert_eq!(with([UTF8, UTF8], &stale, &stale), Ok(()));

    let redundant = Raw::stored("ö", "").both(|it| {
        (it.flags, it.extra) = (UTF8, unicode_path(&it.name, &it.name));
    });
    assert_eq!(verdict(redundant), Ok(()));
    let in_one = Raw::stored("ö", "").with(|it| {
        (it.central.flags, it.local.extra) = (UTF8, unicode_path(&it.local.name, &it.local.name));
    });
    assert_eq!(verdict(in_one), Ok(()));
}
