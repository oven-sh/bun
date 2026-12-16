//! How `mordant.toml` names items.

use crate::ir::Def;
use crate::{FastSet, World};

/// Each entry is the end of a path, in whole segments: `Pool::release` names
/// `app::pool::Pool::release`. A `*` stands for any part of the last segment. A method
/// of a trait impl goes by its type and by its trait. `app::pool::**` names all that is in there.
#[derive(Clone, Default, Debug, PartialEq, serde::Deserialize)]
#[serde(from = "OneOrMore")]
pub struct Patterns(Vec<String>);

#[derive(serde::Deserialize)]
#[serde(untagged, expecting = "expected a string or a list of strings")]
enum OneOrMore {
    One(String),
    More(Vec<String>),
}

impl From<OneOrMore> for Patterns {
    fn from(given: OneOrMore) -> Self {
        match given {
            OneOrMore::One(it) => Patterns::new(&[it]),
            OneOrMore::More(all) => Patterns::new(&all),
        }
    }
}

impl Patterns {
    pub fn new(patterns: &[impl ToString]) -> Self {
        let mut all: Vec<String> = patterns.iter().map(ToString::to_string).collect();
        // Most of `std` is defined in `core` and `alloc`.
        for at in 0..all.len() {
            if all[at].trim_start_matches('!').starts_with("std::") {
                all.extend(["core::", "alloc::"].map(|it| all[at].replacen("std::", it, 1)));
            }
        }
        Patterns(all)
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub fn matches(&self, path: &str) -> bool {
        let parts = parts(path);
        self.0.iter().any(|it| is_named(parts, it))
    }

    /// The entries that start with `!`, which name nothing themselves, without it.
    pub fn negated(&self) -> Patterns {
        let negated = self.0.iter().filter_map(|it| it.strip_prefix('!'));
        Patterns(negated.map(str::to_string).collect())
    }

    pub fn find(&self, world: &World) -> FastSet<Def> {
        let index = world.by_segment.get_or_init(|| index(world));
        let mut found = FastSet::default();
        for pattern in self.0.iter().filter(|it| !it.starts_with('!')) {
            let [first, last] = keys_of(pattern);
            let from = index.partition_point(|it| it.0 < first);
            let range = index[from..].iter().take_while(|it| it.0 <= last);
            let defs = range.map(|it| it.1);
            found.extend(defs.filter(|&it| is_named(parts(world.path(it)), pattern)));
        }
        found
    }
}

/// The type and the trait of an impl and what follows them, or else the path and nothing.
fn parts(path: &str) -> ([&str; 2], &str) {
    let of_impl = path.strip_prefix('<').and_then(|it| {
        // The type can be declared in a method of another impl.
        let mut depth = 1;
        let end = it.find(|c| {
            depth += i32::from(c == '<') - i32::from(c == '>');
            depth == 0
        })?;
        let (ty, of_trait) = it[..end].rsplit_once(" as ")?;
        Some(([ty, of_trait], &it[end + 1..]))
    });
    of_impl.unwrap_or(([path; 2], ""))
}

fn is_named((owners, item): ([&str; 2], &str), pattern: &str) -> bool {
    owners.iter().any(|it| ends_in(it, item, pattern))
}

fn key(bytes: impl Iterator<Item = u8>, pad: u8) -> u64 {
    (bytes.chain([pad; 8]).take(8)).fold(0, |key, it| key << 8 | u64::from(it))
}

/// Each item by the first and the last two segments of each path that it goes by, and by its end.
fn index(world: &World) -> Vec<(u64, Def)> {
    let defs: Vec<Def> = world.defs().collect();
    let keys = crate::parallel(&defs, |&def| {
        let (owners, item) = parts(world.path(def));
        owners.map(|owner| {
            let mut back =
                (item.rsplit("::").filter(|it| !it.is_empty())).chain(owner.rsplit("::"));
            let first = owner.trim_start_matches('&').split("::").next();
            let segments = [first, back.next(), back.next()].map(Option::unwrap_or_default);
            let [a, b, c] = segments.map(|it| (key(it.bytes(), 0), def));
            [a, b, c, (key(segments[1].bytes().rev(), 0), def)]
        })
    });
    let mut keys: Vec<(u64, Def)> = keys.into_iter().flatten().flatten().collect();
    keys.sort_unstable();
    keys.dedup();
    keys
}

/// An item that the pattern names has a key from the first to the second.
fn keys_of(pattern: &str) -> [u64; 2] {
    let starts = |it: &str| [0, u8::MAX].map(|pad| key(it.bytes(), pad));
    if let Some(start) = pattern.strip_suffix("**") {
        return starts(start.split("::").next().unwrap_or_default());
    }
    let mut back = pattern.rsplit("::");
    let last = back.next().unwrap_or_default();
    match (last.split_once('*'), back.next()) {
        (Some(("", _)), Some(owner)) => starts(owner),
        (Some(("", end)), None) => [0, u8::MAX].map(|pad| key(end.bytes().rev(), pad)),
        (Some((start, _)), _) => starts(start),
        (None, _) => starts(last),
    }
}

/// The path is `path` and then `item`, which is empty or starts with `::`.
fn ends_in(path: &str, item: &str, pattern: &str) -> bool {
    if let Some(start) = pattern.strip_suffix("**") {
        let path = path.trim_start_matches('&');
        return path.starts_with(start)
            || (start.strip_prefix(path)).is_some_and(|rest| item.starts_with(rest));
    }
    let items = item.rsplit("::").filter(|it| !it.is_empty());
    let mut segments = items.chain(path.rsplit("::"));
    pattern.rsplit("::").enumerate().all(|(n, wanted)| {
        (segments.next()).is_some_and(|it| match wanted.split_once('*') {
            Some((start, end)) if n == 0 => {
                (it.strip_prefix(start)).is_some_and(|rest| rest.ends_with(end))
            }
            _ => it == wanted,
        })
    })
}

#[test]
fn a_pattern_is_the_end_of_a_path() {
    let patterns = Patterns(vec![
        "Pool::release".into(),
        "run_*".into(),
        "Job::go".into(),
    ]);
    assert!(patterns.matches("app::pool::Pool::release"));
    assert!(!patterns.matches("app::pool::BigPool::release"));
    assert!(patterns.matches("app::run_all"));
    assert!(!patterns.matches("app::run_all::{closure}"));
    assert!(patterns.matches("<app::Print as app::Job>::go"));
    assert!(patterns.matches("<app::Pool as app::Resource>::release"));
    assert!(patterns.matches("<<app::A as app::B>::run::Print as app::Job>::go"));
    assert!(patterns.matches("<<app::A as app::B>::run::Pool as app::Resource>::release"));
    let patterns = Patterns::new(&["*_hook", "std::vec::Vec::push", "app::io::**"]);
    assert!(patterns.matches("app::exit_hook"));
    assert!(patterns.matches("alloc::vec::Vec::push"));
    assert!(patterns.matches("<app::io::File as app::Resource>::release"));
    assert!(!patterns.matches("app::iota::new"));
    let patterns = Patterns::new(&["std::*", "std::mem::**", "!std::ptr::read"]);
    assert!(!patterns.matches("app::run_all"));
    assert!(patterns.matches("core::mem::drop"));
    assert!(patterns.negated().matches("core::ptr::read"));
}
