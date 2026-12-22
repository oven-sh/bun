//! The code shared by `prettier/prettier` and `bun/format`, which is everything except the choice of formatter to
//! match.
//!
//! The reports match eslint-plugin-prettier 5.5.6, which splits the difference between the file and the formatted text
//! with `generateDifferences()` from prettier-linter-helpers 1.0.1.

use bun_core::strings;
use bun_lint::formats::{Formatted, FormatterKind, Reason, Request};
use bun_lint::prelude::*;
use bun_text_diff::{CharDiff, Hunk};
use rustc_hash::FxHashMap;

const INSERT: &Message = &Message::new("insert", "Insert `{{ insertText }}`");
const DELETE: &Message = &Message::new("delete", "Delete `{{ deleteText }}`");
const REPLACE: &Message = &Message::new(
    "replace",
    "Replace `{{ deleteText }}` with `{{ insertText }}`",
);
const UNCHECKED: &Message = &Message::new(
    "unchecked",
    "This file was not checked because {{ reason }}.",
);

fn show_invisibles(input: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(input.len() * 2);
    for &byte in input {
        match byte {
            b' ' => out.extend_from_slice("\u{B7}".as_bytes()),
            b'\n' => out.extend_from_slice("\u{23CE}".as_bytes()),
            b'\t' => out.extend_from_slice("\u{21B9}".as_bytes()),
            b'\r' => out.extend_from_slice("\u{240D}".as_bytes()),
            _ => out.push(byte),
        }
    }
    out
}

/// `bytes` as UTF-16 code units, as in JavaScript, and for each unit the offset in `bytes` where its character starts.
/// The offsets end with `bytes.len()`.
fn code_units(bytes: &[u8]) -> (Vec<u16>, Vec<usize>) {
    let mut units = Vec::with_capacity(bytes.len());
    let mut starts = Vec::with_capacity(bytes.len() + 1);
    for (at, c) in strings::wtf8_codepoints(bytes) {
        match c.checked_sub(0x10000) {
            Some(c) => {
                units.extend([0xD800 | (c >> 10) as u16, 0xDC00 | (c & 0x3FF) as u16]);
                starts.extend([at, at]);
            }
            None => {
                units.push(c as u16);
                starts.push(at);
            }
        }
    }
    starts.push(bytes.len());
    (units, starts)
}

/// `generateDifferences()`: which byte ranges of `source` to replace with which byte ranges of `formatted`.
fn differences(source: &[u8], formatted: &[u8]) -> Vec<Hunk> {
    let mut differ = CharDiff::default();
    let is_ascii = |it: &[u8]| strings::first_non_ascii(it).is_none();
    let mut hunks = if is_ascii(source) && is_ascii(formatted) {
        differ.diff_as_fast_diff(source, formatted).to_vec()
    } else {
        let ((a, a_starts), (b, b_starts)) = (code_units(source), code_units(formatted));
        let byte_of = |starts: &[usize], unit: usize| starts.get(unit).copied().unwrap_or_default();
        let units = differ.diff_as_fast_diff(&a, &b).iter();
        let in_bytes = units.map(|it| Hunk {
            a_lo: byte_of(&a_starts, it.a_lo),
            a_hi: byte_of(&a_starts, it.a_hi),
            b_lo: byte_of(&b_starts, it.b_lo),
            b_hi: byte_of(&b_starts, it.b_hi),
        });
        in_bytes.collect()
    };
    // Merge two hunks, together with the text between them, unless that text has a line break.
    hunks.dedup_by(|next, last| {
        let between = source.get(last.a_hi..next.a_lo);
        let joins = between.is_some_and(|it| !strings::contains_js_line_break(it));
        if joins {
            (last.a_hi, last.b_hi) = (next.a_hi, next.b_hi);
        }
        joins
    });
    hunks
}

/// The letters and digits that `text` consists of, in lower case. Zeros don't count, because a formatter adds and removes
/// them: `.5`, `5.0`.
fn letters_of(text: &[u8]) -> impl Iterator<Item = u8> {
    let counts = |it: &u8| matches!(it, b'1'..=b'9' | b'a'..=b'z' | b'A'..=b'Z' | 0x80..);
    text.iter()
        .copied()
        .filter(counts)
        .map(|it| it.to_ascii_lowercase())
}

/// What the fix of each of `hunks` replaces, so that no text is lost if only some of the fixes are applied. Text that
/// moves is deleted by one hunk and inserted by another. The first of them then replaces everything up to the last, and
/// the others have no fix.
fn fix_ranges(source: &[u8], formatted: &[u8], hunks: &[Hunk]) -> Vec<Option<Hunk>> {
    let inserted = |it: &Hunk| letters_of(formatted.get(it.b_lo..it.b_hi).unwrap_or_default());
    let deleted = |it: &Hunk| letters_of(source.get(it.a_lo..it.a_hi).unwrap_or_default());
    // Sums of these are the same for the same letters only, with near certainty.
    let number_of = |letter: u8| {
        let mixed = u64::from(letter).wrapping_mul(0x9E37_79B9_7F4A_7C15);
        (mixed ^ (mixed >> 29)).wrapping_mul(0xBF58_476D_1CE4_E5B9)
    };
    // The letters that the hunks up to each one have added to `source`, without it and with it.
    let mut added = 0u64;
    let sums: Vec<(u64, u64)> = (hunks.iter())
        .map(|it| {
            let before = added;
            added = inserted(it).fold(added, |sum, it| sum.wrapping_add(number_of(it)));
            added = deleted(it).fold(added, |sum, it| sum.wrapping_sub(number_of(it)));
            (before, added)
        })
        .collect();
    if sums.iter().all(|it| it.0 == it.1) {
        return hunks.iter().copied().map(Some).collect();
    }
    // For each hunk, the next one after which the letters are the same as before it.
    let mut next_with: FxHashMap<u64, usize> = FxHashMap::default();
    let mut ends: Vec<Option<usize>> = (sums.iter().enumerate().rev())
        .map(|(at, (before, after))| {
            next_with.insert(*after, at);
            next_with.get(before).copied()
        })
        .collect();
    ends.reverse();
    // The hunks from such a one to its end don't change the letters, so none of them belongs to a later one.
    let is_closed: Vec<bool> = ends.iter().map(Option::is_some).collect();
    if ends.contains(&None) {
        // A formatter may also add or remove letters. Such a hunk only belongs to later ones that do the opposite with one
        // of its letters.
        let changes = |it: &Hunk| -> Vec<(usize, bool)> {
            let mut counts = [0i32; 256];
            inserted(it).for_each(|letter| counts[usize::from(letter)] += 1);
            deleted(it).for_each(|letter| counts[usize::from(letter)] -= 1);
            let letters = inserted(it).chain(deleted(it)).map(usize::from);
            let changed = letters.filter(|letter| counts[*letter] != 0);
            changed.map(|letter| (letter, counts[letter] > 0)).collect()
        };
        // For each letter, the last hunks that remove and that add it.
        let mut last = [[0; 2]; 256];
        for ((at, it), sums) in hunks.iter().enumerate().zip(&sums) {
            if sums.0 != sums.1 {
                for (letter, is_added) in changes(it) {
                    last[letter][usize::from(is_added)] = at;
                }
            }
        }
        for (it, end) in hunks.iter().zip(&mut ends).filter(|it| it.1.is_none()) {
            let opposite = changes(it).into_iter();
            *end = opposite
                .map(|(letter, is_added)| last[letter][usize::from(!is_added)])
                .max();
        }
    }
    let mut ranges = Vec::with_capacity(hunks.len());
    while let Some(first) = hunks.get(ranges.len()) {
        let (mut at, mut end) = (ranges.len(), ranges.len());
        while at <= end {
            let own_end = ends.get(at).copied().flatten().unwrap_or(at);
            end = end.max(own_end);
            at = match is_closed.get(at) {
                Some(true) => own_end + 1,
                _ => at + 1,
            };
        }
        let last = hunks.get(end).unwrap_or(first);
        ranges.push(Some(Hunk {
            a_lo: first.a_lo,
            a_hi: last.a_hi,
            b_lo: first.b_lo,
            b_hi: last.b_hi,
        }));
        ranges.resize(end + 1, None);
    }
    ranges
}

/// The options, which are the same for both rules.
pub(crate) struct Settings {
    options: Option<Json>,
    uses_configuration: bool,
    file_info_options: Option<Json>,
}

impl Settings {
    pub(crate) fn new(options: &Options) -> Self {
        let second = options.object(1);
        Settings {
            options: options.get(0).cloned(),
            uses_configuration: second.bool_or("usePrettierrc", true),
            file_info_options: second.get("fileInfoOptions").cloned(),
        }
    }

    /// Returns the formatted text of `source`, which is the whole text of `file`, and the hunks where the two differ.
    /// `None` if they don't differ.
    fn compare(
        &self,
        formatter_kind: FormatterKind,
        file: &File,
        source: &[u8],
    ) -> Result<Option<(Vec<u8>, Vec<Hunk>)>, Reason> {
        let formatted = match file.formatter() {
            Some(formatter) => formatter.formats.formatted(&Request {
                formatter_kind,
                path_on_disk: formatter.path_on_disk,
                path: file.path(),
                text: source,
                options: self.options.as_ref(),
                uses_configuration: self.uses_configuration,
                file_info_options: self.file_info_options.as_ref(),
                package_module: file.package_module(),
                follows_packages: !file.language().has_no_foreign_config(),
            }),
            None => Formatted::NotNative(Reason::NoFormatter),
        };
        match formatted {
            Formatted::Text(formatted) => {
                let hunks = differences(source, &formatted);
                Ok(Some((formatted, hunks)))
            }
            Formatted::NotNative(reason) => Err(reason),
            Formatted::Same | Formatted::Skipped => Ok(None),
        }
    }

    pub(crate) fn check<R: Rule>(&self, formatter_kind: FormatterKind, cx: &Cx<'_, R>) {
        let file = cx.file();
        // ESLint's text doesn't include the byte order mark.
        let skipped = if file.has_bom() { 3 } else { 0 };
        let source = file.text().get(skipped..).unwrap_or_default();
        let (formatted, hunks) = match self.compare(formatter_kind, file, source) {
            Ok(Some(it)) => it,
            Ok(None) | Err(Reason::NoFormatter) => return,
            Err(reason)
                if formatter_kind == FormatterKind::InstalledPrettier
                    && !file.language().has_no_foreign_config() =>
            {
                return file.hand_back(reason);
            }
            // There's no package rule to fall back to, so report that the file wasn't checked.
            Err(reason) => {
                // Report after the comments at the top, one of which may turn the rule off.
                let at = cx.program_span().start;
                cx.report(Span::new(at, at), UNCHECKED)
                    .data("reason", reason.text());
                return;
            }
        };
        let ranges = fix_ranges(source, &formatted, &hunks);
        for (it, range) in hunks.into_iter().zip(ranges) {
            let deleted = source.get(it.a_lo..it.a_hi).unwrap_or_default();
            let inserted = formatted.get(it.b_lo..it.b_hi).unwrap_or_default();
            let span = Span::new((skipped + it.a_lo) as u32, (skipped + it.a_hi) as u32);
            let message = match (deleted, inserted) {
                ([], _) => INSERT,
                (_, []) => DELETE,
                _ => REPLACE,
            };
            let mut report = cx.report(span, message);
            if let Some(range) = &range
                && range.a_hi != it.a_hi
            {
                report = report.fix_reaches(Span::new(span.start, (skipped + range.a_hi) as u32));
            }
            report
                .data("deleteText", show_invisibles(deleted))
                .data("insertText", show_invisibles(inserted))
                .fix(|fixer| {
                    let Hunk {
                        a_lo,
                        a_hi,
                        b_lo,
                        b_hi,
                    } = range?;
                    let span = Span::new((skipped + a_lo) as u32, (skipped + a_hi) as u32);
                    Some(fixer.replace(span, formatted.get(b_lo..b_hi)?))
                });
        }
    }
}
