//! Sorts by texts: by a number made of the first part of each, then those with the same number by the next part.
#![forbid(unsafe_code)]

use crate::{SharedSort as _, SortByNumber as _};
use core::cmp::Ordering;

pub trait SortByText<T> {
    /// It is stable. `part` makes the part with the given index, and `compare` orders elements as their whole texts.
    fn sort_by_text(
        &mut self,
        part: impl Fn(&T, usize) -> TextPart,
        compare: impl Fn(&T, &T) -> Ordering,
    );
}

/// Some code units, and below them how many there are. All parts of one list are made by the same function.
#[derive(Copy, Clone)]
pub struct TextPart {
    high: u64,
    low: u32,
}

const HAS_MORE: u8 = 0xff;

/// `short` has less than eight bytes.
#[inline]
fn padded(short: &[u8]) -> u64 {
    let number = |chunk: &[u8; 4]| u64::from(u32::from_be_bytes(*chunk));
    if let Some((first, last)) = short.first_chunk().zip(short.last_chunk()) {
        return number(first) << 32 | number(last) << (64 - 8 * short.len());
    }
    let byte = |at: usize| short.get(at).map_or(0, |&it| u64::from(it));
    byte(0) << 56 | byte(1) << 48 | byte(2) << 40
}

impl TextPart {
    #[inline]
    pub fn of_bytes(text: &[u8], index: usize) -> Self {
        let rest = text.get(index * 11..).unwrap_or_default();
        let Some((first, after)) = rest.split_first_chunk() else {
            let (high, low) = (padded(rest), rest.len() as u32);
            return Self { high, low };
        };
        let low = match after.first_chunk() {
            Some(next) => u32::from_be_bytes(*next) | u32::from(HAS_MORE),
            None => (padded(after) >> 32) as u32 | rest.len() as u32,
        };
        let high = u64::from_be_bytes(*first);
        Self { high, low }
    }

    #[inline]
    pub fn of_16_bit_units<U: Copy + Into<u16>>(text: &[U], index: usize) -> Self {
        let rest = text.get(index * 5..).unwrap_or_default();
        let number = |unit: U| u64::from(unit.into());
        let ([a, b, c, d, e], count) = match rest.first_chunk() {
            Some(&[a, b, c, d, e, _]) => ([a, b, c, d, e].map(number), HAS_MORE),
            None => {
                let padded = core::array::from_fn(|at| rest.get(at).copied().map_or(0, number));
                (padded, rest.len() as u8)
            }
        };
        Self {
            high: a << 48 | b << 32 | c << 16 | d,
            low: (e << 16) as u32 | u32::from(count),
        }
    }
}

/// What is sorted in place of the elements: a part of the text of one, with its index below.
type Entry = u128;

#[inline]
fn index_of(entry: Entry) -> usize {
    entry as u32 as usize
}

#[inline]
fn part_of(entry: Entry) -> u128 {
    entry >> 32
}

#[inline]
fn has_more(entry: Entry) -> bool {
    part_of(entry) as u8 == HAS_MORE
}

trait Texts {
    fn take_parts(&self, entries: &mut [Entry], index: usize);
    fn compare(&self, a: Entry, b: Entry) -> Ordering;
}

impl<T, P: Fn(&T, usize) -> TextPart, C: Fn(&T, &T) -> Ordering> Texts for (&[T], P, C) {
    fn take_parts(&self, entries: &mut [Entry], index: usize) {
        for entry in entries {
            let TextPart { high, low } = self.1(&self.0[index_of(*entry)], index);
            *entry = u128::from(high) << 64 | u128::from(low) << 32 | index_of(*entry) as u128;
        }
    }

    fn compare(&self, a: Entry, b: Entry) -> Ordering {
        self.2(&self.0[index_of(a)], &self.0[index_of(b)])
    }
}

/// What has not come apart after so many sorts is compared as a whole.
const MAX_DEPTH: usize = 4;

/// The texts are the same before the part `index`.
fn sort_entries(entries: &mut [Entry], mut index: usize, depth: usize, texts: &dyn Texts) {
    if entries.len() <= 4 || depth == MAX_DEPTH {
        return entries.sort_short_by(|&a, &b| texts.compare(a, b));
    }
    loop {
        texts.take_parts(entries, index);
        index += 1;
        let first = entries[0];
        if entries.iter().any(|&it| part_of(it) != part_of(first)) {
            break;
        }
        if !has_more(first) {
            return;
        }
    }
    entries.sort_numbers();
    for same in entries.chunk_by_mut(|&a, &b| part_of(a) == part_of(b)) {
        if let [first, _, ..] = *same
            && has_more(first)
        {
            sort_entries(same, index, depth + 1, texts);
        }
    }
}

impl<T> SortByText<T> for [T] {
    #[inline]
    fn sort_by_text(
        &mut self,
        part: impl Fn(&T, usize) -> TextPart,
        compare: impl Fn(&T, &T) -> Ordering,
    ) {
        if self.len() <= 8 {
            return self.sort_short_by(compare);
        }
        assert!(u32::try_from(self.len()).is_ok());
        let (mut short, mut long) = ([0; 32], Vec::new());
        let entries = short.get_mut(..self.len()).unwrap_or_else(|| {
            long.resize(self.len(), 0);
            &mut long
        });
        (entries.iter_mut().zip(0..)).for_each(|(entry, index)| *entry = index);
        sort_entries(entries, 0, 0, &(&*self, part, compare));
        for start in 0..self.len() {
            let mut place = start;
            loop {
                let from = index_of(core::mem::replace(&mut entries[place], place as Entry));
                if from == start {
                    break;
                }
                self.swap(place, from);
                place = from;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Few different units and common beginnings of many lengths, so that each part has to decide.
    fn texts<U: Copy>(count: u32, beginning: usize, units: [U; 3]) -> Vec<(Vec<U>, u32)> {
        let mut state = count;
        let mut next = move |below: u32| {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (state >> 16) % below
        };
        let text = |index| {
            let mut text =
                vec![units[1]; beginning + [0, 1, 4, 5, 11][next(5) as usize] * next(12) as usize];
            text.extend((0..next(6)).map(|_| units[next(3) as usize]));
            (text, index)
        };
        (0..count).map(text).collect()
    }

    fn agrees_with_the_standard_library<U: Copy + Ord + core::fmt::Debug>(
        units: [U; 3],
        part: impl Fn(&[U], usize) -> TextPart,
    ) {
        let long = if cfg!(miri) { 120 } else { 5000 };
        let counts = [0, 1, 2, 8, 9, 20, 21, 33, 100, long];
        for (count, beginning) in counts.into_iter().flat_map(|it| [(it, 0), (it, 40)]) {
            let mut list = texts(count, beginning, units);
            let mut expected = list.clone();
            expected.sort_by(|a, b| a.0.cmp(&b.0));
            let mut short = list.clone();
            short.sort_short_by(|a, b| a.0.cmp(&b.0));
            assert_eq!(short, expected);
            list.sort_by_text(|it, index| part(&it.0, index), |a, b| a.0.cmp(&b.0));
            assert_eq!(list, expected);
        }
    }

    #[test]
    fn every_short_list_comes_out_as_from_the_stable_sort_of_the_standard_library() {
        for length in 0..=if cfg!(miri) { 4 } else { 6 } {
            for digits in 0..4u32.pow(length) {
                let list = (0..length).map(|index| (digits >> (2 * index) & 3, index));
                let (mut list, mut expected): (Vec<_>, Vec<_>) = list.map(|it| (it, it)).unzip();
                list.sort_short_by(|a, b| a.0.cmp(&b.0));
                expected.sort_by_key(|it| it.0);
                assert_eq!(list, expected);
            }
        }
    }

    #[test]
    fn texts_come_out_as_from_the_stable_sort_of_the_standard_library() {
        agrees_with_the_standard_library([0, b'a', 0xff], TextPart::of_bytes);
        agrees_with_the_standard_library([0, b'a', 0xff], TextPart::of_16_bit_units);
        agrees_with_the_standard_library([0, 0xff, 0xffff_u16], TextPart::of_16_bit_units);
    }

    #[test]
    fn each_byte_of_a_part_counts() {
        let number = |text: &[u8]| {
            let TextPart { high, low } = TextPart::of_bytes(text, 0);
            (high, low)
        };
        for length in 0..=11 {
            let text = vec![1; length];
            assert!(number(&text) < number(&[&text[..], &[0]].concat()));
            for (at, byte) in (0..length).flat_map(|at| [(at, 0), (at, 0xff)]) {
                let mut other = text.clone();
                other[at] = byte;
                assert_eq!(number(&text).cmp(&number(&other)), text.cmp(&other));
            }
        }
    }

    #[test]
    fn equal_texts_stay_where_they_are() {
        for length in [0, 3, 4, 7, 8, 10, 11, 12, 100] {
            let mut list: Vec<_> = (0..30).map(|index| (vec![b'a'; length], index)).collect();
            let expected = list.clone();
            list.sort_by_text(
                |it, index| TextPart::of_bytes(&it.0, index),
                |a, b| a.0.cmp(&b.0),
            );
            assert_eq!(list, expected);
        }
    }
}
