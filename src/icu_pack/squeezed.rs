//! Replaces what repeats by copies.

use crate::codes::push_number;
use bun_icu_format::package::PADDING;
use bun_icu_format::squeezed::Squeezed;
use bun_icu_format::squeezed::command::*;
use std::collections::BTreeMap;

const MAX_LITERALS: usize = NARROW as usize;
const SHORT_COPIES: usize = (LONG_COPY - COPY) as usize;

/// The number of bytes that it is worth to have one command less to run.
const PRICE: usize = 2;

fn command(bytes: &[u8], at: usize, length: usize, kind: Kind) -> Vec<u8> {
    let covered = &bytes[at..at + length];
    match kind {
        Kind::Literal => [&[length as u8 - 1], covered].concat(),
        Kind::Narrow { command } => {
            let head = command + (length / 2 - 1) as u8;
            [head]
                .into_iter()
                .chain(covered.iter().copied().step_by(2))
                .collect()
        }
        Kind::Copy { distance } => {
            let more = length - MIN_COPY;
            let mut command = vec![COPY + more.min(SHORT_COPIES) as u8];
            if more >= SHORT_COPIES {
                push_number(&mut command, more - SHORT_COPIES);
            }
            push_number(&mut command, distance - 1);
            command
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Kind {
    Literal,
    Narrow { command: u8 },
    Copy { distance: usize },
}

/// For each place: the longest copy for each size of a distance.
fn copies(bytes: &[u8]) -> Vec<Vec<(usize, usize)>> {
    let mut places: BTreeMap<&[u8; MIN_COPY], Vec<usize>> = BTreeMap::new();
    let mut all = Vec::new();
    for (at, key) in bytes.array_windows().enumerate() {
        let earlier = places.entry(key).or_default();
        let mut best = BTreeMap::new();
        for &from in earlier.iter().rev().take(2000) {
            let length = bytes[at..]
                .iter()
                .zip(&bytes[from..])
                .take_while(|(a, b)| a == b)
                .count();
            let known = best
                .entry((at - from - 1).max(1).ilog2() / 7)
                .or_insert((0, 0));
            if length > known.0 {
                *known = (length, at - from);
            }
        }
        earlier.push(at);
        all.push(best.into_values().collect());
    }
    all.resize(bytes.len(), Vec::new());
    all
}

pub(crate) fn squeeze(bytes: &[u8]) -> Vec<u8> {
    let copies = copies(bytes);
    let highs = bytes.iter().skip(1).step_by(2);
    let usual = (1..=u8::MAX).max_by_key(|high| highs.clone().filter(|&it| it == high).count());
    let usual = usual.expect("a byte");
    let mut best = vec![(0, 0, Kind::Literal); bytes.len() + 1];
    for at in (0..bytes.len()).rev() {
        let literals = (1..=MAX_LITERALS.min(bytes.len() - at)).map(|it| (it, Kind::Literal));
        let units = bytes[at..].as_chunks::<2>().0.iter().take(MAX_LITERALS);
        let narrow = [(NARROW, 0), (USUAL, usual)].map(|(command, high)| {
            let count = units.clone().take_while(|it| it[1] == high).count();
            (1..=count).map(move |it| (2 * it, Kind::Narrow { command }))
        });
        let narrow = narrow.into_iter().flatten();
        let copies = copies[at].iter().flat_map(|&(longest, distance)| {
            let lengths = (MIN_COPY..longest.min(64)).chain([longest]);
            lengths.map(move |it| (it, Kind::Copy { distance }))
        });
        let ways = literals.chain(narrow).chain(copies).map(|(length, kind)| {
            (
                best[at + length].0 + command(bytes, at, length, kind).len() + PRICE,
                length,
                kind,
            )
        });
        best[at] = ways.min().expect("a way");
    }
    let mut squeezed = Vec::new();
    assert!(bytes.len().is_multiple_of(2));
    push_number(&mut squeezed, bytes.len());
    squeezed.push(usual);
    let mut at = 0;
    while at < bytes.len() {
        squeezed.extend(command(bytes, at, best[at].1, best[at].2));
        at += best[at].1;
    }
    let mut expanded = vec![0; bytes.len() + Squeezed::SLACK];
    Squeezed::new(&[&squeezed, &[0; PADDING][..]].concat()).expand(&mut expanded);
    assert!(expanded.starts_with(bytes));
    squeezed
}
