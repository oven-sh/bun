//! node-semver's `Range` and `subset`, which eslint-plugin-n uses, built on `bun install`'s semver implementation.

use bun_core::{handle_oom, strings};
use bun_semver::query::{self, Group, List, Query};
use bun_semver::range::{Comparator, Op};
use bun_semver::{SlicedString, Version};

#[derive(Clone)]
pub(crate) struct Range {
    /// The source text, with runs of whitespace collapsed to single spaces.
    pub(crate) raw: Vec<u8>,
    /// Its prerelease tags are slices of `raw`.
    group: Group,
}

fn version_of([major, minor, patch]: [u8; 3]) -> Version {
    Version {
        major: u64::from(major),
        minor: u64::from(minor),
        patch: u64::from(patch),
        ..Default::default()
    }
}

/// `>=version`
fn gte(version: Version) -> bun_semver::Range {
    bun_semver::Range {
        left: Comparator {
            op: Op::Gte,
            version,
        },
        ..Default::default()
    }
}

/// `a || b || ..`
fn any_of(mut ranges: impl Iterator<Item = bun_semver::Range>) -> Group {
    let mut group = Group::default();
    group.head.head.range = ranges.next().unwrap_or_default();
    let mut tail = &mut group.head;
    for range in ranges {
        let head = Query { range, next: None };
        tail = tail.next.insert(Box::new(List { head, next: None }));
    }
    group
}

impl Range {
    /// `None` where `new Range(text)` throws.
    pub(crate) fn parse(text: &[u8]) -> Option<Range> {
        let raw = strings::split_any(text, b" \t\n\r\x0B\x0C")
            .filter(|it| !it.is_empty())
            .collect::<Vec<_>>()
            .join(&b" "[..]);
        let group = handle_oom(query::parse(&raw, SlicedString::init(&raw, &raw)));
        if group.has_skipped() {
            return None;
        }
        Some(Range { raw, group })
    }

    /// `^a || ^b || >=latest`. The first of `versions` must be the latest.
    pub(crate) fn since(versions: &[[u8; 3]]) -> Option<Range> {
        let latest = gte(version_of(*versions.first()?));
        let carets = versions
            .iter()
            .map(|it| bun_semver::Range::caret(version_of(*it)));
        Some(Range {
            raw: Vec::new(),
            group: any_of(carets.chain(std::iter::once(latest))),
        })
    }

    /// `subset(self, dom)`: every version that satisfies `self` satisfies `dom`.
    pub(crate) fn is_subset_of(&self, dom: &Range) -> bool {
        self.group.is_subset_of(&self.raw, &dom.group, &dom.raw)
    }
}
