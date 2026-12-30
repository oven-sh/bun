//! `util/getSuggestion` of eslint-plugin-jsx-a11y 6.10.2.

use bun_core::strings;
use bun_lint::prelude::*;
use smallvec::SmallVec;

/// `getSuggestion(word, dictionary)`: the two words of `dictionary` that are nearest to `word`, of those that are at
/// most two edits away, the nearer first. Words that are as near as each other stay in the order of `dictionary`.
pub(crate) fn get_suggestion<'d>(
    word: &[u8],
    dictionary: impl Iterator<Item = &'d str>,
) -> SmallVec<[&'d str; 2]> {
    const THRESHOLD: usize = 2;
    const LIMIT: usize = 2;
    let word = text::to_upper_case(word);
    let mut nearest: SmallVec<[(usize, &'d str); LIMIT]> = SmallVec::new();
    for dictionary_word in dictionary {
        let other = text::to_upper_case(dictionary_word.as_bytes());
        let distance = match word.is_ascii() && other.is_ascii() {
            true => edit_distance(&word, &other),
            false => edit_distance(&units(&word), &units(&other)),
        };
        if distance > THRESHOLD {
            continue;
        }
        let at = nearest.iter().take_while(|it| it.0 <= distance).count();
        if at < LIMIT {
            nearest.truncate(LIMIT - 1);
            nearest.insert(at, (distance, dictionary_word));
        }
    }
    nearest.into_iter().map(|it| it.1).collect()
}

/// The code units of a JavaScript string.
fn units(text: &[u8]) -> Vec<u16> {
    strings::wtf8_to_utf16_alloc(text)
        .unwrap_or_else(|| text.iter().map(|it| u16::from(*it)).collect())
}

/// `require("damerau-levenshtein")(a, b).steps`, of version 1.0.8: the number of insertions, deletions, substitutions
/// and swaps of two neighbours that make `b` of `a`, where no part is edited twice. The units are those of
/// JavaScript's strings.
fn edit_distance<T: PartialEq>(a: &[T], b: &[T]) -> usize {
    if a.is_empty() || b.is_empty() {
        return a.len().max(b.len());
    }
    // The three rows of the matrix that the row in work reads.
    let mut before_previous: Vec<usize> = vec![0; b.len() + 1];
    let mut previous: Vec<usize> = (0..=b.len()).collect();
    let mut current: Vec<usize> = vec![0; b.len() + 1];
    for (i, a_unit) in a.iter().enumerate() {
        current[0] = i + 1;
        for (j, b_unit) in b.iter().enumerate() {
            let cost = usize::from(a_unit != b_unit);
            let mut min = (previous[j + 1] + 1)
                .min(current[j] + 1)
                .min(previous[j] + cost);
            if i > 0 && j > 0 && *a_unit == b[j - 1] && a[i - 1] == *b_unit {
                min = min.min(before_previous[j - 1] + cost);
            }
            current[j + 1] = min;
        }
        std::mem::swap(&mut before_previous, &mut previous);
        std::mem::swap(&mut previous, &mut current);
    }
    previous[b.len()]
}
