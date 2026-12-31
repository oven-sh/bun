//! A process of its own, since the first allocation reads the environment.
#![cfg(all(windows, not(miri)))]
#![expect(clippy::disallowed_methods, reason = "bun_core depends on this crate")]

use std::{env, fs};

use bun_malloc::*;

#[test]
fn a_profile_says_where_the_executable_was_loaded() {
    let name = format!("bun_malloc.{}", std::process::id());
    env::set_current_dir(env::temp_dir()).unwrap();
    // SAFETY: this is always safe on Windows.
    unsafe { env::set_var("MIMALLOC_PROFILE", &name) };
    Opt::ProfileSampleRate.set(1);
    Opt::ProfileAllocInterval.set(1);
    assert!(!mi_malloc(8).is_null());
    let file = name + ".0001.heap";
    let profile = fs::read_to_string(&file).unwrap();
    fs::remove_file(file).unwrap();

    let number = |digits| usize::from_str_radix(digits, 16).unwrap();
    let (sites, mapping) = profile.split_once("\nMAPPED_LIBRARIES:\n").unwrap();
    let (range, path) = mapping.split_once(" r-xp 00000000 00:00 0 ").unwrap();
    let (start, end) = range.split_once('-').unwrap();
    let frame = sites.split(" 0x").nth(1).unwrap().trim_end();
    assert!(
        (number(start)..number(end)).contains(&number(frame)),
        "{profile}"
    );
    assert_eq!(path.trim_end(), env::current_exe().unwrap().as_os_str());
}
