//! Reads Bun's data, of which some are expanded when they are first read.
#![cfg(not(any(target_os = "macos", bun_system_icu)))]

mod calls;

use std::ffi::{CStr, CString, c_char};
use std::fmt::Debug;
use std::ptr::{null, null_mut};

use bun_icu as _;
#[cfg(not(miri))]
use bun_sema_standalone as _;
use calls::*;

declare! {
    ubrk_close(Handle);
    ubrk_next(Handle) -> i32;
    ubrk_open(i32, *const c_char, *const u16, i32, *mut Status) -> Handle;
    ucal_close(Handle);
    ucal_get(Handle, i32, *mut Status) -> i32;
    ucal_open(*const u16, i32, *const c_char, i32, *mut Status) -> Handle;
    ucal_setMillis(Handle, f64, *mut Status);
    ucol_close(Handle);
    ucol_getKeywordValuesForLocale(*const c_char, *const c_char, i8, *mut Status) -> Handle;
    ucol_open(*const c_char, *mut Status) -> Handle;
    ucol_setAttribute(Handle, i32, i32, *mut Status);
    ucol_strcoll(Handle, *const u16, i32, *const u16, i32) -> i32;
    ucol_strcollUTF8(Handle, *const u8, i32, *const u8, i32, *mut Status) -> i32;
    ucurr_getName(*const u16, *const c_char, i32, *mut i8, *mut i32, *mut Status) -> *const u16;
    udat_close(Handle);
    udat_format(Handle, f64, *mut u16, i32, Handle, *mut Status) -> i32;
    udat_open(i32, i32, *const c_char, *const u16, i32, *const u16, i32, *mut Status) -> Handle;
    uenum_close(Handle);
    uldn_close(Handle);
    uldn_localeDisplayName(Handle, *const c_char, *mut u16, i32, *mut Status) -> i32;
    uldn_openForContext(*const c_char, *const i32, i32, *mut Status) -> Handle;
    uloc_countAvailable() -> i32;
    uloc_getAvailable(i32) -> *const c_char;
    uloc_setDefault(*const c_char, *mut Status);
    unumf_close(Handle);
    unumf_closeResult(Handle);
    unumf_formatDouble(Handle, f64, Handle, *mut Status);
    unumf_openForSkeletonAndLocale(*const u16, i32, *const c_char, *mut Status) -> Handle;
    unumf_openResult(*mut Status) -> Handle;
    unumf_resultToString(Handle, *mut u16, i32, *mut Status) -> i32;
    ures_close(Handle);
    ures_getByKey(Handle, *const c_char, Handle, *mut Status) -> Handle;
    ures_getStringByKey(Handle, *const c_char, *mut i32, *mut Status) -> *const u16;
    ures_open(*const c_char, *const c_char, *mut Status) -> Handle;
}

#[repr(C, align(16))]
struct Package<T>(T);

#[unsafe(export_name = "bun_icu_package")]
static mut PACKAGE: Package<[u8; include_bytes!("../../data/package.bin").len()]> =
    Package(*include_bytes!("../../data/package.bin"));

fn set_up() {
    // SAFETY: the argument is a C string.
    call(|status| unsafe { uloc_setDefault(c"en_US".as_ptr(), status) }).unwrap();
}

/// Refuses each allocation of the first run alone, and with all that follow. That takes a process each, which runs `test`.
#[expect(clippy::disallowed_methods, clippy::disallowed_types)]
fn check<T: PartialEq<E> + Debug, E: Debug>(test: &str, expected: E, run: impl Fn() -> Result<T>) {
    use std::{env, process};
    const REFUSED: i32 = 98;
    const NOT_REFUSED: i32 = 99;
    set_up();
    let number = |name| Some(env::var(name).ok()?.parse::<usize>().unwrap());
    if let (Some(grants), Some(refusals)) = (number("GRANTS"), number("REFUSALS")) {
        let was_refused = refuses(grants, refusals, &expected, &run);
        assert_eq!(run().unwrap(), expected);
        process::exit(if was_refused { REFUSED } else { NOT_REFUSED });
    }
    assert_eq!(run().unwrap(), expected);
    for refusals in [1, usize::MAX].into_iter().filter(|_| !cfg!(miri)) {
        for grants in 0.. {
            let again = process::Command::new(env::current_exe().unwrap())
                .args(["--exact", test])
                .env("GRANTS", grants.to_string())
                .env("REFUSALS", refusals.to_string())
                .output()
                .unwrap();
            match again.status.code() {
                Some(REFUSED) => {}
                Some(NOT_REFUSED) => break,
                _ => panic!("{grants} {refusals} {again:?}"),
            }
        }
    }
}

fn formatted(locale: &CStr, skeleton: &str, number: f64) -> Result<String> {
    let (skeleton, length) = utf16(skeleton);
    // SAFETY: here and below, the arguments are what the header asks for.
    unsafe {
        let format = open(unumf_close, |status| {
            unumf_openForSkeletonAndLocale(skeleton.as_ptr(), length, locale.as_ptr(), status)
        })?;
        let result = open(unumf_closeResult, |status| unumf_openResult(status))?;
        call(|status| unumf_formatDouble(format.0, number, result.0, status))?;
        text(|to, room, status| unumf_resultToString(result.0, to, room, status))
    }
}

fn order(locale: &CStr, pairs: &[(&str, &str)]) -> Result<Vec<i32>> {
    // SAFETY: as above.
    unsafe {
        let collator = open(ucol_close, |status| ucol_open(locale.as_ptr(), status))?;
        let compare = |&(a, b): &(&str, &str)| {
            let [(a, a_length), (b, b_length)] = [a, b].map(|it| (it.as_ptr(), it.len() as i32));
            call(|status| ucol_strcollUTF8(collator.0, a, a_length, b, b_length, status))
        };
        pairs.iter().map(compare).collect()
    }
}

#[test]
#[cfg_attr(miri, ignore = "takes minutes to interpret")]
fn numbers() {
    let expected = ["2 franci elvețieni", "2 Liter pro Tag", "₧\u{a0}2"];
    check("numbers", expected, || {
        Ok([
            formatted(c"ro_MD", "currency/CHF unit-width-full-name .", 2.0)?,
            formatted(c"de_AT", "unit/liter-per-day unit-width-full-name", 2.0)?,
            formatted(c"ca", "currency/ESP .", 2.0)?,
        ])
    });
}

#[test]
#[cfg_attr(miri, ignore = "reads the clock, which isolation forbids")]
fn dates() {
    const PATTERN: i32 = -2;
    let [zone, pattern] =
        ["America/Lima\0", "Gy年M月d日EEEE H時mm分ss秒 zzzz\0"].map(|it| utf16(it).0);
    let expected = "令和元年5月1日水曜日 7時00分00秒 ペルー標準時";
    // SAFETY: as above.
    check("dates", expected, || unsafe {
        let locale = c"ja@calendar=japanese".as_ptr();
        let format = open(udat_close, |status| {
            udat_open(
                PATTERN,
                PATTERN,
                locale,
                zone.as_ptr(),
                -1,
                pattern.as_ptr(),
                -1,
                status,
            )
        })?;
        let date = 1_556_712_000_000.0;
        text(|to, room, status| udat_format(format.0, date, to, room, null_mut(), status))
    });
}

#[test]
#[cfg_attr(miri, ignore = "reads the clock, which isolation forbids")]
fn zones() {
    const ZONE_OFFSET: i32 = 15;
    let (zone, length) = utf16("Europe/London");
    // SAFETY: as above.
    check("zones", 3_600_000, || unsafe {
        let calendar = open(ucal_close, |status| {
            ucal_open(zone.as_ptr(), length, c"en".as_ptr(), 0, status)
        })?;
        call(|status| ucal_setMillis(calendar.0, 0.0, status))?;
        call(|status| ucal_get(calendar.0, ZONE_OFFSET, status))
    });
}

#[test]
fn names() {
    let contexts = [0x001, 0x104, 0x200, 0x301];
    // SAFETY: as above.
    check("names", "Srpski (latinica, Crna Gora)", || unsafe {
        let names = open(uldn_close, |status| {
            uldn_openForContext(c"hr".as_ptr(), contexts.as_ptr(), 4, status)
        })?;
        let locale = c"sr_Latn_ME".as_ptr();
        text(|to, room, status| uldn_localeDisplayName(names.0, locale, to, room, status))
    });
}

#[test]
fn the_first_name_of_an_open_list_allocates_only_its_chunk() {
    const LONG_NAME: i32 = 1;
    set_up();
    let allocates_more_than = |grants, currency: &str, name: &str| {
        let currency = utf16(currency).0;
        // SAFETY: as above.
        refuses(grants, 1, &utf16(name).1, &|| unsafe {
            let (currency, locale, mut length) = (currency.as_ptr(), c"sk".as_ptr(), 0);
            call(|status| {
                ucurr_getName(currency, locale, LONG_NAME, &mut 0, &raw mut length, status)
            })?;
            Ok(length)
        })
    };
    allocates_more_than(usize::MAX, "USD\0", "americký dolár");
    let usual = (0..).find(|&it| !allocates_more_than(it, "USD\0", "americký dolár"));
    assert!(!allocates_more_than(
        usual.unwrap() + 1,
        "PEN\0",
        "peruánsky sol"
    ));
}

/// In a release build chunks share a block.
#[test]
#[cfg(debug_assertions)]
fn hardened_malloc_would_keep_a_chunk_apart_from_strings() {
    const LONG_NAME: i32 = 1;
    set_up();
    let [_, name] = ["USD\0", "PEN\0"].map(|currency| {
        let currency = utf16(currency).0;
        // SAFETY: as above.
        call(|status| unsafe {
            let (currency, locale) = (currency.as_ptr(), c"sl".as_ptr());
            ucurr_getName(currency, locale, LONG_NAME, &mut 0, &mut 0, status).addr()
        })
    });
    let (start, layout) = LAST_BLOCK.get();
    assert!((start..start + layout.size()).contains(&name.unwrap()));
    assert!(layout.align() >= 4);
}

fn bundle(locale: &CStr) -> Result<Open> {
    // SAFETY: as above.
    open(ures_close, |status| unsafe {
        ures_open(null(), locale.as_ptr(), status)
    })
}

fn address_of_a_string(locale: &CStr) -> Result<usize> {
    let mut table = bundle(locale)?;
    // SAFETY: as above.
    unsafe {
        for key in [c"listPattern", c"standard"] {
            table = open(ures_close, |status| {
                ures_getByKey(table.0, key.as_ptr(), null_mut(), status)
            })?;
        }
        call(|status| ures_getStringByKey(table.0, c"2".as_ptr(), &mut 0, status).addr())
    }
}

/// That takes a process, as all tests set the default locale.
#[test]
#[cfg(not(miri))]
#[expect(clippy::disallowed_methods, clippy::disallowed_types)]
fn searches_follow_the_default_locale() {
    use std::{env, process};
    const PASSED: i32 = 99;
    if env::var_os("ALONE").is_none() {
        let again = process::Command::new(env::current_exe().unwrap())
            .args(["--exact", "searches_follow_the_default_locale"])
            .env("ALONE", "1")
            .output()
            .unwrap();
        return assert_eq!(again.status.code(), Some(PASSED), "{again:?}");
    }
    let defaults = [c"de", c"fr"].map(|it| (it, address_of_a_string(it).unwrap()));
    for locale in [c"zz", c"i-default_IT"] {
        for (default, expected) in defaults {
            // SAFETY: as above.
            call(|status| unsafe { uloc_setDefault(default.as_ptr(), status) }).unwrap();
            assert_eq!(address_of_a_string(locale), Ok(expected), "{locale:?}");
        }
    }
    process::exit(PASSED);
}

#[test]
#[cfg_attr(miri, ignore = "takes minutes to interpret")]
fn searches_for_the_same_locale_are_told_apart() {
    const SENTENCE: i32 = 3;
    const LONG_NAME: i32 = 1;
    set_up();
    // SAFETY: as above.
    unsafe {
        // The first follows the table of parents, to root.
        let (key, locale) = (c"collation".as_ptr(), c"az_Cyrl".as_ptr());
        open(uenum_close, |status| {
            ucol_getKeywordValuesForLocale(key, locale, 0, status)
        })
        .unwrap();
        assert_eq!(order(c"az_Cyrl", &[("x", "i")]), Ok(vec![-1]));

        // `brkitr` and `curr` share a slot.
        let locale = c"el@ss=standard".as_ptr();
        open(ubrk_close, |status| {
            ubrk_open(SENTENCE, locale, null(), 0, status)
        })
        .unwrap();
        let (currency, mut length) = (utf16("THB\0").0, 0);
        call(|status| {
            let (currency, locale) = (currency.as_ptr(), c"el".as_ptr());
            ucurr_getName(currency, locale, LONG_NAME, &mut 0, &raw mut length, status)
        })
        .unwrap();
        assert_eq!(length, utf16("Μπατ Ταϊλάνδης").1);
    }
}

#[test]
#[cfg_attr(miri, ignore = "takes minutes to interpret")]
#[expect(clippy::disallowed_methods)]
fn missing_bundles_are_remembered_up_to_a_limit() {
    // To look for files allocates.
    if std::env::var_os("ICU_DATA").is_some() {
        return;
    }
    set_up();
    let allocates_more_than = |grants, locale: &str| {
        let locale = CString::new(locale).unwrap();
        // The last search of a thread is not repeated.
        bundle(c"fr").unwrap();
        refuses(grants, 1, &(), &|| bundle(&locale).map(drop))
    };
    allocates_more_than(usize::MAX, "de");
    let usual = (0..).find(|&it| !allocates_more_than(it, "de")).unwrap();
    assert!(allocates_more_than(usual, "de_QO"));
    allocates_more_than(usize::MAX, "de_QO");
    assert!(!allocates_more_than(usual, "de_QO"));
    for i in 0..1024 {
        allocates_more_than(usize::MAX, &format!("de__V{i:04}"));
    }
    assert!(!allocates_more_than(usual, "de"));
    assert!(!allocates_more_than(usual, "de_QP"));
}

const PAIRS: [(&str, &str); 5] = [
    ("ä", "z"),
    ("中", "文"),
    ("𠀀", "𠀁"),
    ("я", "α"),
    ("가", "か"),
];

#[test]
#[cfg_attr(miri, ignore = "takes minutes to interpret")]
fn collation() {
    let expected = [[1, -1, -1, 1, -1], [-1, 1, -1, 1, -1]];
    check("collation", expected, || {
        Ok([order(c"sv", &PAIRS)?, order(c"zh", &PAIRS)?])
    });
}

/// For `Bun__collateUTF8`. What JavaScript passes as UTF-8 is ASCII.
#[test]
#[cfg_attr(miri, ignore = "takes minutes to interpret")]
fn utf8_has_the_order_of_utf16() {
    const NORMALIZATION_MODE: i32 = 4;
    const NUMERIC_COLLATION: i32 = 7;
    const OFF: i32 = 16;
    const ON: i32 = 17;
    set_up();
    let characters = "ch1éия٢٣\u{301}\u{323}\u{306}កเก\u{f73}가中がー𞤀𞥑𞥒\u{1d165}";
    let texts = characters.chars().map(String::from);
    let texts = texts.chain([String::new(), "\u{301}\u{323}".repeat(20)]);
    let cut_off = (b"\xe4\xb8".to_vec(), vec![0xfffd]);
    let pieces = texts.map(|it| (it.as_bytes().to_vec(), utf16(&it).0));
    let pieces = Vec::from_iter(pieces.chain([cut_off]));
    let count = pieces.len();
    let text = |indexes: [usize; 3]| {
        let pieces = indexes.map(|i| &pieces[i % count]);
        (
            pieces.map(|it| &*it.0).concat(),
            pieces.map(|it| &*it.1).concat(),
        )
    };
    for (locale, numeric) in [(c"en", OFF), (c"en", ON), (c"cs", OFF), (c"ja", ON)] {
        // SAFETY: as above.
        unsafe {
            let collator = open(ucol_close, |status| ucol_open(locale.as_ptr(), status)).unwrap();
            for (attribute, value) in [(NORMALIZATION_MODE, ON), (NUMERIC_COLLATION, numeric)] {
                call(|status| ucol_setAttribute(collator.0, attribute, value, status)).unwrap();
            }
            for i in 0..count.pow(3) {
                let [x, y, z] = [i / count / count, i / count % count, i % count];
                let others = [[x, y, z + x], [x, y + z, z], [x + y, y, z], [x, z, y]];
                for other in others {
                    let [(a8, a16), (b8, b16)] = [[x, y, z], other].map(text);
                    let [m, n] = [a8.len(), b8.len()].map(|it| it as i32);
                    let found = call(|status| {
                        ucol_strcollUTF8(collator.0, a8.as_ptr(), m, b8.as_ptr(), n, status)
                    });
                    let [m, n] = [a16.len(), b16.len()].map(|it| it as i32);
                    let expected = ucol_strcoll(collator.0, a16.as_ptr(), m, b16.as_ptr(), n);
                    assert_eq!(
                        found,
                        Ok(expected),
                        "{locale:?} {numeric} {a16:x?} {b16:x?}"
                    );
                }
            }
        }
    }
}

#[test]
#[cfg_attr(miri, ignore = "takes minutes to interpret")]
fn segments() {
    const WORD: i32 = 1;
    const SENTENCE: i32 = 3;
    let breaks = |kind, locale: &CStr, text: &str| -> Result<Vec<i32>> {
        let (text, length) = utf16(text);
        // SAFETY: as above. The text outlives the iterator.
        unsafe {
            let iterator = open(ubrk_close, |status| {
                ubrk_open(kind, locale.as_ptr(), text.as_ptr(), length, status)
            })?;
            let next = || with_status(|_| ubrk_next(iterator.0)).0;
            Ok(Vec::from_iter(
                std::iter::repeat_with(next).take_while(|&it| it >= 0),
            ))
        }
    };
    let expected = [&[2, 3, 5, 7, 11, 14][..], &[3, 5]];
    check("segments", expected, || {
        let found = [
            breaks(WORD, c"ja", "今日は良い天気ภาษาไทย")?,
            breaks(SENTENCE, c"el", "α; Β.")?,
        ];
        // `ubrk_next` has no status. It finds fewer breaks.
        (found == expected)
            .then_some(found)
            .ok_or(MEMORY_ALLOCATION)
    });
}

#[test]
#[cfg_attr(miri, ignore = "takes minutes to interpret")]
fn threads_that_read_the_same_data_first() {
    set_up();
    std::thread::scope(|scope| {
        for _ in 0..4 {
            scope.spawn(|| {
                assert_eq!(order(c"zh", &PAIRS).unwrap(), [-1, 1, -1, 1, -1]);
                assert_eq!(order(c"ko", &PAIRS).unwrap(), [-1, 1, -1, 1, -1]);
                // Like 丸 and 侮, which the root has the other way round.
                assert_eq!(order(c"ko", &[("\u{2f801}", "\u{2f805}")]).unwrap(), [1]);
                assert_eq!(
                    formatted(c"fi", "currency/SEK .00", 2.0).unwrap(),
                    "2,00\u{a0}SEK"
                );
            });
        }
    });
}

/// The cache grows while it is read.
#[test]
#[cfg_attr(miri, ignore = "takes minutes to interpret")]
fn threads_that_open_all_bundles_share_them() {
    set_up();
    // SAFETY: the index is below the number of names, which stay.
    let address_in =
        |locale| address_of_a_string(unsafe { CStr::from_ptr(uloc_getAvailable(locale)) });
    // SAFETY: it has no arguments.
    let count = unsafe { uloc_countAvailable() };
    let start = std::sync::Barrier::new(4);
    let found = std::thread::scope(|scope| {
        let threads = [0, 0, count / 3, count / 2].map(|first| {
            let start = &start;
            scope.spawn(move || {
                start.wait();
                let locales = (first..count).chain(0..first);
                let mut found = Vec::from_iter(locales.map(address_in));
                found.rotate_right(first as usize);
                found
            })
        });
        threads.map(|thread| thread.join().unwrap())
    });
    assert!(found[0].iter().flatten().count() > 300);
    assert!(found.iter().all(|it| *it == found[0]));
}

/// There is no room for many blocks twice.
#[test]
#[cfg_attr(miri, ignore = "takes minutes to interpret")]
fn threads_that_read_all_blocks_of_the_root_collation() {
    set_up();
    let one_of_each_block = (0..0x3_3500).step_by(32).filter_map(char::from_u32);
    let [lower, upper] = ['q', 'Q']
        .map(|first| String::from_iter([first].into_iter().chain(one_of_each_block.clone())));
    order(c"en", &[]).unwrap();
    let start = std::sync::Barrier::new(4);
    std::thread::scope(|scope| {
        for _ in 0..4 {
            scope.spawn(|| {
                start.wait();
                assert_eq!(order(c"en", &[(&lower, &upper)]).unwrap(), [-1]);
            });
        }
    });
}
