use bun_zip::{Header, Problem};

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
    for (field, expected) in fields.into_iter().zip([Ok(()), disagree, disagree]) {
        let set_with = |method, flags, value| {
            verdict(entry().both(|it| it.method = method).with(|it| {
                it.local.flags = flags;
                *field(&mut it.local) = value;
            }))
        };
        let set = |flags, value| set_with(0, flags, value);
        assert_eq!([set(0, 0), set(0, 4), set_with(8, 0, 4)], [disagree; 3]);
        assert_eq!(set(DEFERRED, 4), expected);
        assert_eq!([set(DEFERRED, 0), set_with(8, DEFERRED, 4)], [Ok(()); 2]);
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
fn checksum_in_the_local_header_only() {
    let without = entry().with(|it| it.central.crc32 = 0);
    assert_eq!(names(&archive(&[without.clone()])), Ok("name".into()));
    let damaged = vec![("name".into(), Err(Problem::WrongCrc32))];
    let wrong = without.clone().with(|it| it.local.crc32 ^= 1);
    assert_eq!(read(&archive(&[wrong])), Ok(damaged.clone()));
    let deferred = without.both(|it| it.flags = DEFERRED);
    assert_eq!(read(&archive(&[deferred])), Ok(damaged));
}

#[test]
fn stream_that_tells_the_sizes() {
    let empty = |method, flags, behind: &[u8]| {
        let entry = Raw::stored("a", "").both(|it| (it.method, it.flags) = (method, flags));
        let entry = entry.with(|it| it.data = behind.to_vec());
        let listing = read(&archive(&[entry])).unwrap();
        listing[0].1.clone().map(|it| assert!(it.is_empty()))
    };
    let stream = b"\x4b\x04\0-";
    for (method, flags) in [(0, 0), (0, DEFERRED)] {
        assert_eq!(empty(method, flags, stream), Ok(()));
    }
    assert_eq!(empty(8, 0, stream), Err(Problem::SizesDisagree));
    assert_eq!(
        [b"", b"\x03\0".as_slice()].map(|it| empty(8, 0, it)),
        [Ok(()); 2]
    );
    for method in [8, 9, 93] {
        for behind in [b"", &b"PK\x07\x08"[..], LOCAL, CENTRAL, &[0; 200]] {
            assert_eq!(empty(method, DEFERRED, behind), Ok(()));
        }
        for behind in [&stream[..], b"PK\x07\xb4", b"\0\0\0\xff\xff", b"\x03\0"] {
            let expected = Err(Problem::SizesDisagree);
            assert_eq!(empty(method, DEFERRED, behind), expected);
        }
    }
}

#[test]
fn size_that_is_expected_does_not_lead_past_an_entry() {
    let guessed = |change: fn(&mut Fields), guess: u32| {
        let first = entry().both(|it| it.method = 8).with(|it| {
            (it.local.size, it.local.compressed_size) = (99, guess);
            it.data = vec![0; 9];
            change(&mut it.local);
        });
        let archive = located(&archive(&[first, Raw::stored("b", "")])[..]).unwrap();
        archive.entry(0).unwrap().contents().map(drop)
    };
    let [deferred, unfinished]: [fn(&mut Fields); 2] =
        [|it| it.flags = DEFERRED, |it| it.method = u16::MAX];
    let disagree = Err(Problem::SizesDisagree);
    assert_eq!([0, 4, 9, WIDE].map(|it| guessed(deferred, it)), [Ok(()); 4]);
    assert_eq!(guessed(deferred, 10), disagree);
    assert_eq!([0, 5, WIDE].map(|it| guessed(unfinished, it)), [Ok(()); 3]);
    assert_eq!([1, 6].map(|it| guessed(unfinished, it)), [disagree; 2]);
}

#[test]
fn few_bytes_for_nothing() {
    let with = |name: &str, attributes, extra_len, stream: &[u8]| {
        let entry = Raw::stored(name, stream).both(|it| (it.size, it.crc32) = (0, 0));
        let entry = entry.with(|it| {
            (it.local.extra, it.attributes) = (field(0x99, &vec![0; extra_len]), attributes);
        });
        let archive = located(&archive(&[entry])[..]).unwrap();
        let entry = archive.entry(0).unwrap();
        [
            entry.hides_contents(),
            entry.has_one_type(),
            entry.is_empty_file(),
        ]
    };
    let nothing: [&[u8]; 6] = [
        b"\x03\0",
        b"\x03\xfc---",
        b"\x02\x0c\0",
        b"\x02\x08\x20\xc0\0",
        b"\x01\0\0\xff\xff",
        b"\xf9\0\0\xff\xff",
    ];
    let something: [&[u8]; 8] = [
        b"\x03",
        b"\x02\0",
        b"\x02\x0c",
        b"\x03\x02",
        b"\x4b\x04\0",
        b"\x02\x08\x20\x80\0",
        b"\0\0\0\xff\xff",
        b"\x01\0\0\xff-",
    ];
    for len in [0, 600] {
        for stream in nothing {
            assert_eq!(with("a", 0, len, stream), [false, true, true]);
            assert_eq!(with("a", 0x10, len, stream), [false, true, false]);
        }
        for stream in something {
            assert_eq!(with("a", 0, len, stream), [true, true, false]);
            assert_eq!(with("a", 0x10, len, stream), [true, false, false]);
            assert_eq!(with("a/", 0, len, stream), [true, true, false]);
            assert_eq!(with("a", 0o120777 << 16, len, stream), [true, true, false]);
        }
    }
}

#[test]
fn file_that_is_a_directory_in_its_local_header() {
    let with = |name: &[u8], local: &[u8], path: &str| {
        verdict(Raw::stored(name, "-").with(|it| {
            (it.local.name, it.local.extra) =
                (local.to_vec(), unicode_path(local, path.as_bytes()));
        }))
    };
    let disagree = Err(Problem::NamesDisagree);
    assert_eq!(with("é".as_bytes(), b"?", "é"), Ok(()));
    assert_eq!(with("é".as_bytes(), b"e", "é"), disagree);
    assert_eq!(with("表".as_bytes(), b"\x95\\", "表"), Ok(()));
    assert_eq!(with("é".as_bytes(), b"?/", "é"), disagree);
    assert_eq!(with("é".as_bytes(), b"?\\", "é"), disagree);
    assert_eq!(with(b"?", b"?", "é/"), disagree);
}

#[test]
fn what_encryption_adds_is_not_counted() {
    let locate = |flags, compressed_size| {
        let entry =
            Raw::stored("name", "twelve bytes12345").both(|it| (it.flags, it.size) = (flags, 5));
        verdict(entry.with(|it| it.local.compressed_size = compressed_size))
    };
    assert_eq!(locate(1 | DEFERRED, 5), Ok(()));
    for (flags, compressed_size) in [(1 | DEFERRED, 6), (1, 5), (DEFERRED, 5)] {
        assert_eq!(locate(flags, compressed_size), Err(Problem::SizesDisagree));
    }
}

#[test]
fn header_that_was_not_filled_in() {
    let unfinished = |method, flags| {
        local(|it| (it.method, it.flags, it.crc32, it.compressed_size) = (method, flags, 0, 0))
    };
    assert_eq!(unfinished(u16::MAX, 0), Ok(()));
    assert_eq!(unfinished(u16::MAX, 1), Err(Problem::EncryptionDisagrees));
    assert_eq!(unfinished(u16::MAX - 1, 0), Err(Problem::MethodsDisagree));
}

#[test]
fn empty_entry_that_was_half_changed() {
    let empty = |methods: [u16; 2], lens: [u32; 2], size| {
        verdict(Raw::stored("a", "").with(|it| {
            [it.local.method, it.central.method] = methods;
            [it.local.compressed_size, it.central.compressed_size] = lens;
            (it.local.size, it.data) = (size, vec![3, 0, 0, 0, 0, 0]);
        }))
    };
    for lens in [[2, 2], [0, 2], [5, 5], [0, 0]] {
        for methods in [[8, 0], [0, 8], [0, 0]] {
            assert_eq!(empty(methods, lens, 0), Ok(()));
        }
    }
    for (methods, lens, size) in [
        ([8, 0], [6, 6], 0),
        ([8, 0], [2, 5], 0),
        ([8, 0], [2, 2], 1),
        ([9, 0], [2, 2], 0),
        ([0, 9], [2, 2], 0),
    ] {
        assert_eq!(empty(methods, lens, size), Err(Problem::MethodsDisagree));
    }

    let wide = Raw::stored("a", "").with(|it| {
        (it.local.method, it.data) = (8, vec![0; 6]);
        [it.local.compressed_size, it.central.compressed_size] = [WIDE; 2];
        [it.local.extra, it.central.extra] = [zip64(&[6]), zip64(&[2])];
    });
    assert_eq!(verdict(wide), Err(Problem::MethodsDisagree));

    let streamed = |size, data: &[u8]| {
        verdict(
            Raw::stored("a", "")
                .both(|it| it.flags = DEFERRED)
                .with(|it| {
                    (it.local.method, it.local.size, it.local.compressed_size) = (8, WIDE, WIDE);
                    (it.central.size, it.data) = (size, data.to_vec());
                }),
        )
    };
    assert_eq!(streamed(0, b"PK\x07\x08"), Ok(()));
    assert_eq!(streamed(0, b"\x4b\x04\0\0"), Err(Problem::SizesDisagree));
    assert_eq!(streamed(1, b"PK\x07\x08"), Err(Problem::MethodsDisagree));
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
    for flags in [0, DEFERRED] {
        let [most, less] = [u64::MAX, u64::MAX - 1];
        assert_eq!(wide(flags, zip64(&[most, 5])), Ok(()));
        for values in [&[][..], &[5], &[most, most], &[5, most]] {
            let expected = if flags == 0 { disagree } else { Ok(()) };
            assert_eq!(wide(flags, zip64(values)), expected);
            let unfilled = |entry: Raw| {
                verdict(entry.with(|it| {
                    (it.local.size, it.local.compressed_size) = (WIDE, WIDE);
                    (it.local.flags, it.local.extra) = (flags, zip64(values));
                }))
            };
            assert_eq!(unfilled(entry().both(|it| it.method = 8)), Ok(()));
            assert_eq!(unfilled(Raw::stored("name/", "12345")), Ok(()));
        }
        for values in [&[4][..], &[less, 5], &[5, less]] {
            assert_eq!(wide(flags, zip64(values)), disagree);
        }
    }
    assert_eq!(wide(0, vec![]), disagree);
    assert_eq!(local(|it| it.size = WIDE), Ok(()));
    for values in [[0, 0], [5, 4], [4, 5]] {
        assert_eq!(wide(0, zip64(&values)), disagree);
    }
    assert_eq!(wide(DEFERRED, zip64(&[5, 4])), disagree);
    assert_eq!(wide(0, bytes![1u16, 1u16]), Err(Problem::MalformedExtra));

    let twice = |first: &[u64], second: &[u64]| wide(0, bytes![zip64(first), zip64(second)]);
    for other in [&[5, 5][..], &[5, 5, 9]] {
        assert_eq!([twice(other, &[5, 5]), twice(&[5, 5], other)], [Ok(()); 2]);
    }
    for other in [&[5, 4][..], &[4, 5, 9], &[9], &[5], &[]] {
        assert_eq!(
            [twice(other, &[5, 5]), twice(&[5, 5], other)],
            [disagree; 2]
        );
    }
    assert_eq!(local(|it| it.extra = zip64(&[9, 9])), Ok(()));

    let one = |extra| local(|it| (it.compressed_size, it.extra) = (WIDE, extra));
    assert_eq!(one(zip64(&[5])), Ok(()));
    assert_eq!(one(zip64(&[5, 5])), Ok(()));
    assert_eq!(one(zip64(&[9, 5])), Err(Problem::AmbiguousZip64Extra));

    let cut =
        entry().with(|it| (it.central.size, it.central.extra) = (WIDE, zip64(&[5 + (1 << 32)])));
    assert_eq!(verdict(cut), disagree);
}

/// Returns the name in the local header, as it has been kept.
fn spelled(names: [&[u8]; 2], extras: [&[u8]; 2]) -> Result<Vec<u8>, Problem> {
    let entry = entry().with(|it| {
        (it.local.name, it.central.name) = (names[0].to_vec(), names[1].to_vec());
        it.local.extra = bytes![field(0x7875, b"-"), extras[0]];
        it.central.extra = extras[1].to_vec();
    });
    let archive = located(&archive(&[entry])[..]).unwrap();
    let entry = archive.entry(0).unwrap();
    entry.contents()?;
    assert_eq!(entry.local_extra(), field(0x7875, b"-"));
    Ok(entry.local_names().concat())
}

#[test]
fn spelling_that_is_the_name_of_another_entry() {
    let verdicts = |entries: &[Raw]| -> Vec<_> {
        let archive = located(&archive(entries)[..]).unwrap();
        (archive.entries().map(|it| it.contents().map(drop))).collect()
    };
    let spelled =
        |name: &str, local: &str| Raw::stored(name, "").with(|it| it.local.name = local.into());
    let (fine, shared) = (Ok(()), Err(Problem::SharedPath));
    let renamed = Raw::stored("e", "").both(|it| it.extra = unicode_path(b"e", "é".as_bytes()));
    let in_field =
        Raw::stored("?", "").with(|it| it.local.extra = unicode_path(b"?", "é".as_bytes()));
    for other in [Raw::stored("é", ""), renamed] {
        for entry in [spelled("ö", "é"), in_field.clone()] {
            let all = [other.clone(), Raw::stored("a", ""), entry.clone()];
            assert_eq!(verdicts(&all), [fine, fine, shared]);
            assert_eq!(verdicts(&[entry, other.clone()]), [fine; 2]);
        }
    }
    let [a, b, c, d] =
        [("ö", "é"), ("ü", "é"), ("ö", "ü"), ("ö", "ö")].map(|it| spelled(it.0, it.1));
    assert_eq!(verdicts(&[a.clone(), b.clone()]), [fine, shared]);
    assert_eq!(verdicts(&[a.clone(), a.clone()]), [fine; 2]);
    assert_eq!(verdicts(&[a.clone(), b, a.clone()]), [fine, shared, shared]);
    assert_eq!(verdicts(&[a.clone(), c]), [shared; 2]);
    assert_eq!(verdicts(&[a.clone(), d.clone()]), [shared, fine]);
    assert_eq!(verdicts(&[d, a]), [fine, shared]);
    let led_back = spelled("é", "%").with(|it| it.local.extra = unicode_path(b"%", "é".as_bytes()));
    assert_eq!(verdicts(&[led_back, in_field]), [fine, shared]);
    let moved_up = [spelled("é", "ü"), spelled("ö", "é")];
    assert_eq!(verdicts(&moved_up), [fine; 2]);
    let (bytes, unread) = (archive(&moved_up), Err(Problem::InvalidLocalHeader));
    let mut partly = bun_zip::Archive::open(&bytes[..]).unwrap();
    partly.locate(&bytes[..], &|index| index == 1).unwrap();
    let partly = partly.entries().map(|it| it.contents().map(drop));
    assert_eq!(Vec::from_iter(partly), [unread, fine]);
    let slashes = [spelled("a/b", "a\\b"), spelled("a/b", "a/b")];
    assert_eq!(verdicts(&slashes), [fine; 2]);
    assert_eq!(
        verdicts(&[spelled("a/", "a/"), spelled("a\\", "a/")]),
        [fine; 2]
    );
}

#[test]
fn spellings_of_a_name() {
    let (none, disagree) = ([&b""[..]; 2], Err(Problem::NamesDisagree));
    assert_eq!(spelled([b"a", b"a"], none), Ok(vec![]));
    let alike: [[&[u8]; 2]; 8] = [
        [b"a/b", b"a\\b"],
        [b"a\\b", b"a/b"],
        [b"a\\b/c", b"a/b\\c"],
        [b"\xf6.txt", b"\x94.txt"],
        [b"\x80", b"\xff"],
        [b"r\x82sum\x82", "résumé".as_bytes()],
        ["résumé".as_bytes(), "r├⌐sum├⌐".as_bytes()],
        ["资料/a".as_bytes(), b"\xd7\xca\xc1\xcf/a"],
    ];
    for names in alike {
        assert_eq!(spelled(names, none), Ok(names[0].to_vec()));
    }
    let different: [[&[u8]; 2]; 11] = [
        [b"a", b"b"],
        [b"a", b"A"],
        [b"a", b"ab"],
        [b"ab", b"a"],
        [b"", b"a"],
        [b"a/", b"a-"],
        [b"\x7f", b"\x80"],
        [b"\x80", b"\x7f"],
        [b"a\x80", b"\x80a"],
        [b"\x80a\x80", b"\x80\x80a"],
        [b"\x80/\x80", b"\x80\x80"],
    ];
    for names in different {
        assert_eq!(spelled(names, none), disagree);
    }

    let flagged = |flags: [u16; 2], names: [&[u8]; 2]| {
        verdict(entry().with(|it| {
            [it.local.flags, it.central.flags] = flags;
            [it.local.name, it.central.name] = names.map(<[u8]>::to_vec);
        }))
    };
    let [o, u] = ["ö", "ü"].map(str::as_bytes);
    assert_eq!(flagged([UTF8; 2], [o, u]), Err(Problem::NamesDisagree));
    assert_eq!(flagged([UTF8; 2], [b"a\\b", b"a/b"]), Ok(()));
    for (flags, names) in [
        ([0, UTF8], [o, u]),
        ([UTF8, 0], [o, u]),
        ([UTF8; 2], [b"\x94", u]),
        ([UTF8; 2], [o, b"\x81"]),
    ] {
        assert_eq!(flagged(flags, names), Ok(()));
    }

    let (old, new) = (&b"\x95\\"[..], "表".as_bytes());
    let path = unicode_path(old, new);
    assert_eq!(
        [[old, new], [new, old]].map(|it| spelled(it, none)),
        [disagree.clone(), disagree.clone()]
    );
    for extras in [[&path[..], b""], [b"", &path], [&path, &path]] {
        assert_eq!(spelled([old, new], extras), Ok(bytes![old, new]));
        assert_eq!(spelled([old, "示".as_bytes()], extras), disagree);
    }
    assert_eq!(spelled([new, old], [b"", &path]), Ok(new.to_vec()));
    assert_eq!(spelled([new, old], [&path, &path]), Ok(bytes![new, new]));
    let ascii = unicode_path(b"a", b"b");
    assert_eq!(spelled([b"a", b"b"], [b"", &ascii]), disagree);
    let unrelated = unicode_path(b"a/b", new);
    assert_eq!(spelled([b"a/b", new], [b"", &unrelated]), disagree);
    let unrelated = unicode_path(b"\xef.a", "я.b".as_bytes());
    let names = [&b"\xef.a"[..], "∩.a".as_bytes()];
    assert!(spelled(names, [&unrelated, &unrelated]).is_err());

    let (cp866, as_cp437) = (&b"\xef"[..], "∩".as_bytes());
    let [path, other] = ["я", "ю"].map(|path| unicode_path(cp866, path.as_bytes()));
    let names = [cp866, as_cp437];
    assert_eq!(spelled(names, [&path, &path]), Ok(bytes![cp866, "я"]));
    assert_eq!(spelled(names, [b"", &path]), Ok(bytes![cp866, "я"]));
    assert_eq!(spelled(names, [b"", &unicode_path(cp866, b"a")]), disagree);
    let stays = unicode_path(cp866, as_cp437);
    assert_eq!(spelled(names, [&stays, &path]), disagree);
    let slashes = [&b"a\\b"[..], b"a/b"];
    assert_eq!(
        spelled(slashes, [b"", &unicode_path(slashes[0], b"c")]),
        disagree
    );
    assert_eq!(spelled(names, [&path, b""]), Ok(bytes![cp866, "я"]));
    assert_eq!(spelled(names, [&path, &other]), disagree);
    let of_central = unicode_path(b"\xee", "ю".as_bytes());
    assert_eq!(spelled([cp866, b"\xee"], [&path, &of_central]), disagree);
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
    assert_eq!(with(none, &other, b""), Ok(()));
    assert_eq!(with(none, &other, &same), disagree);
    assert_eq!(with([0, UTF8], &same, b""), Ok(()));
    let too_short = field(0x7075, b"\x01123");
    assert_eq!(with(none, &too_short, &too_short), Ok(()));

    let respelled = |extra: &[u8]| {
        verdict(Raw::stored(name, "").with(|it| {
            (it.local.name, it.local.extra) = (b"\xf6".to_vec(), extra.to_vec());
        }))
    };
    assert_eq!(respelled(&same), Ok(()));
    assert_eq!(respelled(&other), disagree);
    assert_eq!(respelled(&unicode_path(b"\xf6", "ö".as_bytes())), Ok(()));
    assert_eq!(respelled(&unicode_path(b"\xf6", "õ".as_bytes())), Ok(()));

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
    let in_local_header = |name: &str, path: &str| {
        let extra = unicode_path(name.as_bytes(), path.as_bytes());
        verdict(Raw::stored(name, "").with(|it| it.local.extra = extra))
    };
    let is_similar = |name: &str, path: &str| {
        let extra = unicode_path(name.as_bytes(), path.as_bytes());
        let header = Raw::stored(name, "").with(|it| it.central.extra = extra);
        let header = header.central_header(0);
        Header::take(&mut &header[..]).unwrap().has_similar_names()
    };
    assert!(is_similar("a", ""));
    assert!(is_similar(".//.\\\\e", "é") && is_similar("d/e", "/d/é") && !is_similar("../e", "é"));
    assert_eq!([renamed("a", "b"), renamed("ö", "b")], [ambiguous; 2]);
    assert_eq!([renamed("a\\b", "a/b"), renamed("o", "ö")], [Ok(()); 2]);
    for (name, path) in [
        ("a/??.txt", "a/日本.txt"),
        ("a\\%U65e5\\b", "a/日/b"),
        ("caf?", "cafe\u{301}"),
        ("#U65e5", "日"),
        ("?/", "日"),
        ("?\\", "日/"),
        ("../?", "../日"),
        ("./?", "./日"),
        ("ö\\\\a", "õ/a"),
        ("ö\\ö\\a", "õõa"),
        ("?.a", "日.a"),
        ("?/b", "日／b"),
        ("?", "日／本"),
        ("ö\\\u{800}\\a", "õ/õa"),
        ("?", "日.日"),
        ("ö\\ö\\a", "õ/õ/a"),
        ("?\0", "日\0"),
    ] {
        assert_eq!(renamed(name, path), Ok(()), "{name}");
        assert_eq!(in_local_header(name, path), Ok(()), "{name}");
        assert!(is_similar(name, path), "{name}");
    }
    let in_pairs = |name: &[u8], path: &str| {
        verdict(
            Raw::stored(name, "").with(|it| it.local.extra = unicode_path(name, path.as_bytes())),
        )
    };
    assert_eq!(in_pairs(b"\x8c\xea\\\x95\\a", "語/表a"), Ok(()));
    assert_eq!(in_pairs(b"\x8c\xea\\\x80\x95\\a", "語/€表a"), Ok(()));
    assert_eq!(in_pairs(b"\x95\\\x8c\xea\\a", "表/語a"), Ok(()));
    assert_eq!(in_pairs(b"\x8c\\\x95\xea\\\x95\xea\\a", "語/表a"), disagree);
    let close = ["／", "∕", "⁄", "＼", "∖", "¥", "₩"].map(|it| ("a/b", format!("a{it}b")));
    for (name, path) in close.into_iter().chain([("a..b", "a….b".into())]) {
        assert_eq!(in_local_header(name, &path), disagree, "{path}");
        assert!(is_similar(name, &path), "{path}");
    }
    for (name, path) in [
        ("b/??.txt", "a/日本.txt"),
        ("a/??.exe", "a/日本.txt"),
        ("a", "abc日"),
        ("t", "日.txt"),
        ("a", "a/b/日"),
        ("ö\\ö\\a", "õõ/a"),
        ("a/c", "a／b"),
        ("a/b/c", "日/x/日"),
        ("a/.", "a/日.日"),
        ("a/..", "a/日..日"),
        ("a//b", "a/日/b"),
        ("??", "日/本"),
        ("ö\\ö", "õ/õ/õ"),
        ("", "日"),
        ("\\", "日"),
        (".", "日"),
        ("a/.", "a/日"),
        ("../?", "./日"),
        ("?", "日\0"),
        ("?/?", "日本"),
        ("?\\?", "日本"),
        ("ö/ö", "日本"),
        ("?/../?", "日/本/語"),
        ("ö\\..", "日本"),
        ("?\0", "日本"),
    ] {
        assert_eq!(renamed(name, path), Ok(()), "{name}");
        assert_eq!(in_local_header(name, path), disagree, "{name}");
        assert!(!is_similar(name, path), "{name}");
    }
    let delete = |name: &[u8], path: &[u8]| {
        verdict(Raw::stored(name, "").both(|it| it.extra = unicode_path(name, path)))
    };
    assert_eq!(delete(b"a\x7fb\x7f", b"a\xc1\xbfb\xc1\xbf"), Ok(()));
    assert_eq!(delete(b"a\x7fb", b"a\xc1\xbfc"), ambiguous);
    assert_eq!(delete(b"a~", b"a\xc1\xbe"), ambiguous);
    let not_unicode = |path: &[u8]| with(none, b"", &unicode_path(name, path));
    assert_eq!(
        [not_unicode(name), not_unicode(b"\x95")],
        [Ok(()), ambiguous]
    );
    for (name, expected) in [
        (&b"\xc1\xa1"[..], ambiguous),
        (b"a\xe0\x81\xa1", ambiguous),
        (b"\xfc\x80\x80\x80\x81\xa1", ambiguous),
        (b"\xe0\x9f\xbf", ambiguous),
        (b"\xf0\x8f\xbf\xbf", ambiguous),
        (b"\xc2\x80\xe0\xa0\x80\xf0\x90\x80\x80", Ok(())),
        (b"\xed\xa0\xbd\xed\xb8\x80", Ok(())),
        (b"\xc1\xa1\xc1", Ok(())),
        (b"\xc1a", Ok(())),
        (b"\xc1\xa1\xa1", Ok(())),
        (b"\xfe\x80\x80\x80\x80\x81\xa1", Ok(())),
    ] {
        assert_eq!(delete(name, name), expected);
    }
    let unknown = patched(&stale, stale.len() - 4, 2u8);
    assert_eq!(with(none, &unknown, &unknown), Ok(()));
    assert_eq!(with(none, &both, &same), ambiguous);
    assert_eq!(with(none, b"", &both), ambiguous);
    assert_eq!(with([UTF8, UTF8], &other, &other), Ok(()));
    for flags in [[UTF8, 0], [0, UTF8]] {
        let flagged =
            Raw::stored("ö", "").both(|it| it.extra = unicode_path(&it.name, "õ".as_bytes()));
        let flagged = flagged.with(|it| [it.local.flags, it.central.flags] = flags);
        assert_eq!(verdict(flagged), ambiguous);
    }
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
