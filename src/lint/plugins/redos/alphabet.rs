//! Groups the characters that a pattern cannot tell apart. Each group is one letter to the automata.

use super::Budget;
use bun_lint::utils::sort;
use bun_sort::SortByNumber;
use smallvec::SmallVec;
use std::ops::{BitAnd, BitOr, Not};

/// Half-open ranges of characters.
pub(super) type Ranges = SmallVec<[(u32, u32); 4]>;

/// Sorts the ranges and merges those that touch.
pub(super) fn normalize(ranges: &mut Ranges) {
    if !ranges.is_sorted() {
        ranges.sort_by_number(|it| it.0);
    }
    ranges.dedup_by(|next, kept| {
        let touches = next.0 <= kept.1;
        if touches {
            kept.1 = kept.1.max(next.1);
        }
        touches
    });
}

/// The characters below `end` that are not in `ranges`, which are normalized.
pub(super) fn complement(ranges: &[(u32, u32)], end: u32) -> Ranges {
    let starts = [0].into_iter().chain(ranges.iter().map(|it| it.1));
    let ends = ranges.iter().map(|it| it.0.min(end)).chain([end]);
    starts.zip(ends).filter(|it| it.0 < it.1).collect()
}

pub(super) type Letter = u8;
pub(super) type Word = Vec<Letter>;

/// How many words any alphabet fits in. Nearly all fit in one, which halves the size of an edge.
pub(super) const WIDE: usize = 4;

#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) struct Letters<const N: usize>([u64; N]);

impl<const N: usize> Letters<N> {
    pub(super) const NONE: Self = Letters([0; N]);

    pub(super) fn only(letter: Letter) -> Self {
        let mut letters = Self::NONE;
        letters.insert(letter);
        letters
    }

    /// This or its complement, whichever has `letter`.
    pub(super) fn side_of(self, letter: Letter) -> Self {
        if self.has(letter) { self } else { !self }
    }

    pub(super) fn insert(&mut self, letter: Letter) {
        self.0[usize::from(letter / 64)] |= 1 << (letter % 64);
    }

    pub(super) fn has(&self, letter: Letter) -> bool {
        self.0[usize::from(letter / 64)] & (1 << (letter % 64)) != 0
    }

    pub(super) fn is_empty(self) -> bool {
        self == Self::NONE
    }

    pub(super) fn count(self) -> u32 {
        self.0.iter().map(|it| it.count_ones()).sum()
    }

    pub(super) fn first(self) -> Option<Letter> {
        let word = self.0.iter().position(|bits| *bits != 0)?;
        Some((word as u32 * 64 + self.0[word].trailing_zeros()) as Letter)
    }

    /// Whether this has some of `other`, but not all.
    pub(super) fn splits(self, other: Self) -> bool {
        let both = self & other;
        if N == 1 {
            // One comparison, since which of the two fails cannot be predicted.
            return both.0[0].wrapping_sub(1) < other.0[0].wrapping_sub(1);
        }
        !both.is_empty() && both != other
    }

    /// The eight letters from `index * 8` on.
    pub(super) fn byte(&self, index: usize) -> u8 {
        (self.0[index / 8] >> (index % 8 * 8)) as u8
    }

    /// `yes` where this has the letter, otherwise `no`.
    pub(super) fn select(self, yes: Self, no: Self) -> Self {
        (self & yes) | (!self & no)
    }

    /// Without a branch.
    pub(super) fn only_if(self, condition: bool) -> Self {
        self & Letters([u64::from(condition).wrapping_neg(); N])
    }
}

impl<const N: usize> BitAnd for Letters<N> {
    type Output = Self;
    fn bitand(self, other: Self) -> Self {
        Letters(std::array::from_fn(|it| self.0[it] & other.0[it]))
    }
}

impl<const N: usize> BitOr for Letters<N> {
    type Output = Self;
    fn bitor(self, other: Self) -> Self {
        Letters(std::array::from_fn(|it| self.0[it] | other.0[it]))
    }
}

impl<const N: usize> Not for Letters<N> {
    type Output = Self;
    fn not(self) -> Self {
        Letters(self.0.map(|bits| !bits))
    }
}

/// How hard the most readable character of `start..end` is to read in a message, and that character.
fn most_readable(start: u32, end: u32) -> (usize, u32) {
    const BEST_FIRST: [(char, char); 8] = [
        ('a', 'z'),
        ('0', '9'),
        ('A', 'Z'),
        ('!', '~'),
        (' ', ' '),
        ('\t', '\n'),
        ('\0', '\u{D7FF}'),
        ('\u{E000}', char::MAX),
    ];
    let mut ranks = BEST_FIRST.iter().enumerate();
    match ranks.find(|(_, it)| start <= it.1 as u32 && (it.0 as u32) < end) {
        Some((rank, it)) => (rank, start.max(it.0 as u32)),
        None => (BEST_FIRST.len(), start),
    }
}

pub(super) struct Alphabet {
    /// A character of each letter, the most readable first.
    pub(super) characters: Vec<u32>,
    /// The letters of each set that it was made from, and then each letter alone.
    pub(super) sets: Vec<Letters<WIDE>>,
}

impl Alphabet {
    /// For each letter of `set`, the set that has only that.
    pub(super) fn singletons(&self, set: u32) -> impl DoubleEndedIterator<Item = u32> {
        let first = self.sets.len() - self.characters.len();
        (0..self.characters.len())
            .filter(move |it| self.sets[set as usize].has(*it as Letter))
            .map(move |it| (first + it) as u32)
    }

    /// The alphabet fits in `N` words.
    pub(super) fn set<const N: usize>(&self, set: u32) -> Letters<N> {
        Letters(std::array::from_fn(|it| self.sets[set as usize].0[it]))
    }

    /// The letters, those that are in the fewest sets first. They are the likeliest to make a match fail.
    pub(super) fn rarest_first(&self) -> Word {
        let mut letters: Word = (0..self.characters.len()).map(|it| it as Letter).collect();
        sort::sort_by_cached_key(&mut letters, |letter| {
            self.sets.iter().filter(|it| it.has(*letter)).count()
        });
        letters
    }

    /// `sets` are normalized, and one of them has every character.
    pub(super) fn new(sets: &[Ranges], budget: &Budget) -> Option<Alphabet> {
        let mut cuts = Vec::with_capacity(sets.iter().map(|it| it.len() * 2).sum());
        for &(start, end) in sets.iter().flatten() {
            cuts.extend([start, end]);
        }
        cuts.sort_numbers();
        cuts.dedup();
        budget.spend(sets.len().saturating_mul(cuts.len()) / 8)?;
        let pieces = |&(start, end): &(u32, u32)| {
            cuts.partition_point(|it| *it < start)..cuts.partition_point(|it| *it < end)
        };

        // Each set moves its pieces out of their group, into a new one for each old one.
        let mut group_of = vec![0; cuts.len() - 1];
        let mut moved_to = Vec::with_capacity(cuts.len());
        moved_to.push(0);
        for set in sets {
            let first_new = moved_to.len();
            for piece in set.iter().flat_map(pieces) {
                let old = group_of[piece];
                if moved_to[old] < first_new {
                    moved_to[old] = moved_to.len();
                    moved_to.push(0);
                }
                group_of[piece] = moved_to[old];
            }
        }

        let mut best = vec![u32::MAX; moved_to.len()];
        for (piece, &group) in group_of.iter().enumerate() {
            let (rank, character) = most_readable(cuts[piece], cuts[piece + 1]);
            best[group] = best[group].min(((rank as u32) << 24) | character);
        }
        let mut ranked = best.clone();
        ranked.retain(|it| *it != u32::MAX);
        ranked.sort_numbers();
        Letter::try_from(ranked.len() - 1).ok()?;

        for rank in &mut best {
            *rank = ranked.partition_point(|it| it < rank) as u32;
        }
        let letters_of = |set: &Ranges| {
            let mut letters = Letters::NONE;
            for piece in set.iter().flat_map(pieces) {
                letters.insert(best[group_of[piece]] as Letter);
            }
            letters
        };
        Some(Alphabet {
            sets: sets
                .iter()
                .map(letters_of)
                .chain((0..ranked.len()).map(|it| Letters::only(it as Letter)))
                .collect(),
            characters: ranked.into_iter().map(|it| it & 0xFF_FFFF).collect(),
        })
    }
}
