//! Settings, with the numbers and the `MIMALLOC_*` environment variables that mimalloc has for them.

use core::sync::atomic::{AtomicIsize, AtomicU8};

use crate::cell::Plain;
use crate::{os, profile, report};

#[derive(Clone, Copy, PartialEq, Eq)]
enum Unit {
    Number,
    Bytes,
    /// Stored in KiB. A bare number in the environment is still bytes.
    KiB,
}

struct Description {
    option: Opt,
    name: &'static str,
    unit: Unit,
    default: isize,
}

macro_rules! options {
    ($($option:ident = $number:literal, $name:literal, $unit:ident, $default:expr;)*) => {
        /// `mi_option_t`.
        #[derive(Clone, Copy)]
        #[repr(u32)]
        pub enum Opt { $($option = $number,)* }

        const ALL: &[Description] = &[$(
            Description { option: Opt::$option, name: $name, unit: Unit::$unit, default: $default },
        )*];
    };
}

options! {
    ShowErrors = 0, "show_errors", Number, 0;
    Verbose = 2, "verbose", Number, 0;
    ArenaEagerCommit = 4, "arena_eager_commit", Number, 2;
    PurgeDecommits = 5, "purge_decommits", Number, 1;
    AllowLargeOsPages = 6, "allow_large_os_pages", Number, 0;
    ReserveHugeOsPages = 7, "reserve_huge_os_pages", Number, 0;
    ReserveOsMemory = 9, "reserve_os_memory", KiB, 0;
    PurgeDelay = 15, "purge_delay", Number, 100;
    DisallowOsAlloc = 17, "disallow_os_alloc", Number, 0;
    OsTag = 18, "os_tag", Number, 240;
    ArenaReserve = 23, "arena_reserve", KiB, if cfg!(miri) { 8 << 10 } else { 1 << 20 };
    ArenaPurgeMult = 24, "arena_purge_mult", Number, 1;
    DisallowArenaAlloc = 26, "disallow_arena_alloc", Number, 0;
    RetryOnOom = 27, "retry_on_oom", Number, 400;
    GuardedMin = 29, "guarded_min", Bytes, 0;
    GuardedMax = 30, "guarded_max", Bytes, 1 << 30;
    GuardedSampleRate = 32, "guarded_sample_rate", Bytes, 0;
    AllowThp = 43, "allow_thp", Number, 0;
    MinimalPurgeSize = 44, "minimal_purge_size", KiB, 0;
    ArenaMaxObjectSize = 45, "arena_max_object_size", KiB, 2 << 20;
    ProfileAllocInterval = 48, "profile_alloc_interval", Bytes, 1 << 30;
    ProfileInuseInterval = 49, "profile_inuse_interval", Bytes, 0;
    ProfileTimeInterval = 50, "profile_time_interval", Number, 0;
    ProfileSampleRate = 51, "profile_sample_rate", Bytes, 512 << 10;
    Scavenger = 55, "scavenger", Number, !cfg!(miri) as isize;
    PurgeHoles = 56, "purge_holes", Number, 1;
    PurgeHolesMinInterval = 58, "purge_holes_min_interval", Number, 100;
    PurgeHolesLargeFloor = 60, "purge_holes_large_floor", KiB, 4096;
    PurgeHolesLargeFloorEpochs = 61, "purge_holes_large_floor_epochs", Number, 256;
}

const OTHER_NAMES: [(&str, Opt); 6] = [
    ("arena_purge_min_size", Opt::MinimalPurgeSize),
    ("eager_region_commit", Opt::ArenaEagerCommit),
    ("large_os_pages", Opt::AllowLargeOsPages),
    ("limit_os_alloc", Opt::DisallowOsAlloc),
    ("reset_decommits", Opt::PurgeDecommits),
    ("reset_delay", Opt::PurgeDelay),
];

/// Sizes and pace: nothing that prints, writes a file or changes what is checked. Some no longer have an effect.
const ALLOWED_IN_LOCKED_ENVIRONMENT: &[&str] = &[
    "mimalloc_allow_thp",
    "mimalloc_arena_eager_commit",
    "mimalloc_arena_purge_mult",
    "mimalloc_arena_reserve",
    "mimalloc_generic_collect",
    "mimalloc_minimal_purge_size",
    "mimalloc_page_full_retain",
    "mimalloc_purge_decommits",
    "mimalloc_purge_delay",
    "mimalloc_purge_holes",
    "mimalloc_purge_holes_eager_zero",
    "mimalloc_purge_holes_full_every",
    "mimalloc_purge_holes_large_floor",
    "mimalloc_purge_holes_large_floor_epochs",
    "mimalloc_purge_holes_min_interval",
    "mimalloc_scavenger",
];

/// A value is not replaced by one from a weaker source.
#[derive(Clone, Copy)]
pub(crate) enum Source {
    Default,
    Environment,
    Program,
}

static VALUES: [AtomicIsize; 64] = {
    let mut values = [const { AtomicIsize::new(0) }; 64];
    let mut index = 0;
    while index < ALL.len() {
        values[ALL[index].option as usize] = AtomicIsize::new(ALL[index].default);
        index += 1;
    }
    values
};
static SOURCES: [AtomicU8; 64] = [const { AtomicU8::new(Source::Default as u8) }; 64];

fn describe(number: u32) -> Option<&'static Description> {
    ALL.iter().find(|it| it.option as u32 == number)
}

impl Opt {
    pub(crate) fn from_number(number: u32) -> Option<Opt> {
        describe(number).map(|it| it.option)
    }

    #[inline]
    pub(crate) fn get(self) -> isize {
        VALUES[self as usize].get()
    }

    #[inline]
    pub(crate) fn is_on(self) -> bool {
        self.get() != 0
    }

    /// In bytes if it is a size. 0 if it is negative.
    pub(crate) fn amount(self) -> usize {
        let in_kib = describe(self as u32).is_some_and(|it| it.unit == Unit::KiB);
        (self.get().max(0) as usize).saturating_mul(if in_kib { 1024 } else { 1 })
    }

    pub(crate) fn set_from(self, source: Source, value: isize) {
        if SOURCES[self as usize].get() <= source as u8 {
            SOURCES[self as usize].set(source as u8);
            VALUES[self as usize].set(value);
        }
    }

    pub fn set(self, value: isize) {
        self.set_from(Source::Program, value);
    }
}

pub(crate) fn is_read_from_environment(name: &[u8]) -> bool {
    !cfg!(bun_locked_environment) || is_any_of(name, ALLOWED_IN_LOCKED_ENVIRONMENT)
}

fn is_any_of(text: &[u8], words: &[&str]) -> bool {
    let mut words = words.iter();
    words.any(|word| text.eq_ignore_ascii_case(word.as_bytes()))
}

fn parse(text: &[u8], unit: Unit) -> Option<isize> {
    if is_any_of(text, &["", "true", "yes", "on"]) {
        return Some(1);
    }
    if is_any_of(text, &["false", "no", "off"]) {
        return Some(0);
    }
    let number_length = text.iter().take_while(|it| !it.is_ascii_alphabetic());
    let (number, suffix) = text.split_at(number_length.count());
    let number: isize = core::str::from_utf8(number).ok()?.parse().ok()?;
    if unit == Unit::Number {
        return suffix.is_empty().then_some(number);
    }
    const SUFFIXES: [[&str; 3]; 5] = [
        ["", "b", "ib"],
        ["k", "kb", "kib"],
        ["m", "mb", "mib"],
        ["g", "gb", "gib"],
        ["t", "tb", "tib"],
    ];
    let power = SUFFIXES.iter().position(|it| is_any_of(suffix, it))?;
    let bytes = number.max(0).saturating_mul(1 << (10 * power)) as usize;
    Some(bytes.div_ceil(if unit == Unit::KiB { 1024 } else { 1 }) as isize)
}

pub(crate) fn read_environment() {
    const PREFIX: &[u8] = b"mimalloc_";
    os::for_each_variable(PREFIX, &mut |entry| {
        let name_length = entry.iter().take_while(|&&it| it != b'=').count();
        let (variable, [_, value @ ..]) = entry.split_at(name_length) else {
            return;
        };
        if !is_read_from_environment(variable) {
            return;
        }
        let is_named = |name: &str| is_any_of(&variable[PREFIX.len()..], &[name]);
        if is_named("profile") {
            return profile::start(value);
        }
        let description = match OTHER_NAMES.iter().find(|it| is_named(it.0)) {
            Some(&(_, option)) => describe(option as u32),
            None => ALL.iter().find(|it| is_named(it.name)),
        };
        let Some(it) = description else { return };
        match parse(value, it.unit) {
            Some(value) => it.option.set_from(Source::Environment, value),
            None => report::warn(format_args!("mimalloc_{} has an invalid value", it.name)),
        }
    });
    if Opt::Verbose.is_on() {
        for it in ALL {
            let unit = if it.unit == Unit::KiB { " KiB" } else { "" };
            let value = it.option.get();
            report::print(format_args!("option '{}': {value}{unit}", it.name));
        }
        let level = u8::from(cfg!(bun_hardened));
        report::print(format_args!("secure level: {level}"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_what_mimalloc_parses() {
        for (text, unit, expected) in [
            ("", Unit::Number, Some(1)),
            ("Off", Unit::Number, Some(0)),
            ("-1", Unit::Number, Some(-1)),
            ("10ms", Unit::Number, None),
            ("4096", Unit::KiB, Some(4)),
            ("4097", Unit::KiB, Some(5)),
            ("4MiB", Unit::KiB, Some(4096)),
            ("1g", Unit::Bytes, Some(1 << 30)),
            ("-5K", Unit::Bytes, Some(0)),
            ("99999999T", Unit::Bytes, Some(isize::MAX)),
            ("MiB", Unit::Bytes, None),
        ] {
            assert_eq!(parse(text.as_bytes(), unit), expected, "{text}");
        }
    }
}
