//! Most patterns are in several files, and `--fix` lints a file several times.

use super::{Complexity, Verdict};
use rustc_hash::FxBuildHasher;
use std::borrow::Cow;
use std::hash::BuildHasher;
use std::sync::{LazyLock, OnceLock};

struct Entry {
    source: Box<[u8]>,
    flags: Box<[u8]>,
    allowed: Complexity,
    verdict: OnceLock<Verdict>,
}

/// Nothing is ever removed, so these bound the memory. What finds no slot is analyzed each time.
const SLOTS: usize = 1 << 14;
const MAX_LENGTH: usize = 1 << 14;
const MAX_PROBES: usize = 16;

static ENTRIES: LazyLock<Box<[OnceLock<Box<Entry>>]>> =
    LazyLock::new(|| (0..SLOTS).map(|_| OnceLock::new()).collect());

pub(super) fn get_or_insert_with(
    source: &[u8],
    flags: &[u8],
    allowed: Complexity,
    analyze: impl FnOnce() -> Verdict,
) -> Cow<'static, Verdict> {
    if source.len() + flags.len() <= MAX_LENGTH {
        let first = FxBuildHasher.hash_one(source) as usize % SLOTS;
        for slot in first..first + MAX_PROBES {
            let entry = ENTRIES[slot % SLOTS].get_or_init(|| {
                Box::new(Entry {
                    source: source.into(),
                    flags: flags.into(),
                    allowed,
                    verdict: OnceLock::new(),
                })
            });
            if *entry.source == *source && *entry.flags == *flags && entry.allowed == allowed {
                return Cow::Borrowed(entry.verdict.get_or_init(analyze));
            }
        }
    }
    Cow::Owned(analyze())
}
