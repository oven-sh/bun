use core::ops::Range;

use crate::error::TrimInternalError;
use crate::model::{IcuRemovalReason, RemovedIcuItems};

/// What is left of a removed item, of `TOMBSTONE_SIZE` bytes: `src/jsc/bindings/bun_icu_decompress.cpp` reads it. It starts with these bytes.
const TOMBSTONE_MAGIC: [u8; 13] = *b"BUNICUREMOVED";
/// The next byte, if the index of a feature follows.
const NAMES_FEATURE: u8 = 1;
const TOMBSTONE_SIZE: u32 = 16;

const MINIMUM_PACKAGE_SIZE: usize = 32;
const MINIMUM_HEADER_SIZE: usize = 20;
const COUNT_SIZE: usize = 4;
const ENTRY_SIZE: usize = 8;
const DATA_OFFSET_FIELD: usize = 4;

struct TableOfContents {
    start: usize,
    count: u32,
}

struct Tombstone {
    entries: Range<u32>,
    start: u32,
    reason: IcuRemovalReason,
}

struct PlannedRemoval {
    table: TableOfContents,
    tombstones: Vec<Tombstone>,
    dead_ranges: Vec<Range<u32>>,
}

/// What `remove_items` would return. Changes nothing.
pub(crate) fn find_dead_ranges(
    package: &[u8],
    removed_items: &[RemovedIcuItems],
) -> Result<Vec<Range<u32>>, TrimInternalError> {
    let removal =
        plan_removal(package, removed_items).ok_or(TrimInternalError::MalformedIcuData)?;
    Ok(removal.dead_ranges)
}

/// The table of contents keeps the removed items, so that whoever opens one learns that it was removed: ICU takes another item for one that is
/// missing. Returns the byte ranges of `package` that nothing refers to any more: ascending, disjoint, offsets from the first byte of `package`.
pub(crate) fn remove_items(
    package: &mut [u8],
    removed_items: &[RemovedIcuItems],
) -> Result<Vec<Range<u32>>, TrimInternalError> {
    let removal =
        plan_removal(package, removed_items).ok_or(TrimInternalError::MalformedIcuData)?;
    write_tombstones(package, &removal);
    Ok(removal.dead_ranges)
}

fn plan_removal(package: &[u8], removed_items: &[RemovedIcuItems]) -> Option<PlannedRemoval> {
    let table = read_table_of_contents(package)?;
    check_runs(removed_items, table.count)?;
    let (tombstones, dead_ranges) = table.find_tombstones(package, removed_items)?;
    Some(PlannedRemoval {
        table,
        tombstones,
        dead_ranges,
    })
}

fn read_table_of_contents(package: &[u8]) -> Option<TableOfContents> {
    if package.len() < MINIMUM_PACKAGE_SIZE
        || u32::try_from(package.len()).is_err()
        || !has_common_data_header(package)
    {
        return None;
    }
    let start = usize::from(u16::from_le_bytes(*package.first_chunk()?));
    if start < MINIMUM_HEADER_SIZE {
        return None;
    }
    let count = u32_at(package, start)?;
    let entries_end = start as u64 + COUNT_SIZE as u64 + ENTRY_SIZE as u64 * u64::from(count);
    if entries_end > package.len() as u64 {
        return None;
    }
    let table = TableOfContents { start, count };
    table.check_entries(package)?;
    Some(table)
}

fn has_common_data_header(package: &[u8]) -> bool {
    package.get(2..4) == Some(&[0xda, 0x27][..])
        && package.get(8..10) == Some(&[0, 0][..])
        && package.get(12..17) == Some(&b"CmnD\x01"[..])
}

fn check_runs(runs: &[RemovedIcuItems], count: u32) -> Option<()> {
    let mut previous_end = 0;
    for RemovedIcuItems { items, .. } in runs {
        if items.is_empty() || items.start < previous_end {
            return None;
        }
        previous_end = items.end;
    }
    (previous_end <= count).then_some(())
}

fn encode_tombstone(reason: IcuRemovalReason) -> [u8; TOMBSTONE_SIZE as usize] {
    let mut tombstone = [0; TOMBSTONE_SIZE as usize];
    let (magic, rest) = tombstone.split_at_mut(TOMBSTONE_MAGIC.len());
    magic.copy_from_slice(&TOMBSTONE_MAGIC);
    if let IcuRemovalReason::UnusedFeature(feature) = reason {
        rest[0] = NAMES_FEATURE;
        rest[1..].copy_from_slice(&feature.index().to_le_bytes());
    }
    tombstone
}

fn u32_at(bytes: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(*bytes.get(at..)?.first_chunk()?))
}

impl TableOfContents {
    fn entry_position(&self, index: u32) -> usize {
        self.start + COUNT_SIZE + ENTRY_SIZE * index as usize
    }

    fn name_offset(&self, package: &[u8], index: u32) -> Option<u32> {
        if index >= self.count {
            return None;
        }
        u32_at(package, self.entry_position(index))
    }

    fn data_offset(&self, package: &[u8], index: u32) -> Option<u32> {
        if index >= self.count {
            return None;
        }
        u32_at(package, self.entry_position(index) + DATA_OFFSET_FIELD)
    }

    fn item_start(&self, package: &[u8], index: u32) -> Option<u32> {
        if index == self.count {
            return u32::try_from(package.len()).ok();
        }
        Some(self.start as u32 + self.data_offset(package, index)?)
    }

    fn check_entries(&self, package: &[u8]) -> Option<()> {
        let limit = u32::try_from(package.len() - self.start).ok()?;
        let entries_size = u32::try_from(self.entry_position(self.count) - self.start).ok()?;
        let mut previous_data_offset = entries_size;
        for index in 0..self.count {
            let data_offset = self.data_offset(package, index)?;
            let name_offset = self.name_offset(package, index)?;
            if data_offset < previous_data_offset
                || name_offset < entries_size
                || name_offset >= limit
            {
                return None;
            }
            let name = package.get(self.start + name_offset as usize..)?;
            if !bun_core::strings::contains_char(name, 0) {
                return None;
            }
            previous_data_offset = data_offset;
        }
        (previous_data_offset <= limit).then_some(())
    }

    fn find_owned_extent(&self, package: &[u8], span: &Range<u32>) -> Option<Range<u32>> {
        let preceding_start = span
            .start
            .checked_sub(1)
            .and_then(|index| self.item_start(package, index));
        let first_owned = span
            .clone()
            .find(|&index| self.item_start(package, index) != preceding_start)
            .unwrap_or(span.end);
        Some(self.item_start(package, first_owned)?..self.item_start(package, span.end)?)
    }

    /// The tombstones of adjacent runs lie one behind the other, in the order of the runs, so that the rest of their data is one range.
    fn find_tombstones(
        &self,
        package: &[u8],
        removed_items: &[RemovedIcuItems],
    ) -> Option<(Vec<Tombstone>, Vec<Range<u32>>)> {
        let mut tombstones = Vec::with_capacity(removed_items.len());
        let mut dead_ranges = Vec::new();
        for runs in removed_items.chunk_by(|run, next| run.items.end == next.items.start) {
            let first = runs.first()?;
            let span = first.items.start..runs.last()?.items.end;
            let extent = self.find_owned_extent(package, &span)?;
            let room = (extent.end - extent.start) / TOMBSTONE_SIZE;
            // Where the items are too small for that, the first run stands for all.
            let (runs, entries_of_first) = if room >= runs.len() as u32 {
                (runs, first.items.clone())
            } else if room > 0 {
                (core::slice::from_ref(first), span)
            } else {
                continue;
            };
            let mut start = extent.start;
            for (index, run) in runs.iter().enumerate() {
                tombstones.push(Tombstone {
                    entries: if index == 0 {
                        entries_of_first.clone()
                    } else {
                        run.items.clone()
                    },
                    start,
                    reason: run.reason,
                });
                start += TOMBSTONE_SIZE;
            }
            if start < extent.end {
                dead_ranges.push(start..extent.end);
            }
        }
        Some((tombstones, dead_ranges))
    }
}

fn write_tombstones(package: &mut [u8], removal: &PlannedRemoval) {
    let table = &removal.table;
    for tombstone in &removal.tombstones {
        let bytes = encode_tombstone(tombstone.reason);
        let start = tombstone.start as usize;
        package[start..start + bytes.len()].copy_from_slice(&bytes);
        let data_offset = (tombstone.start - table.start as u32).to_le_bytes();
        for index in tombstone.entries.clone() {
            let field = table.entry_position(index) + DATA_OFFSET_FIELD;
            package[field..field + data_offset.len()].copy_from_slice(&data_offset);
        }
    }
}

#[cfg(test)]
#[allow(clippy::single_range_in_vec_init)]
pub(crate) mod tests {
    use bun_removable_features::Feature;

    use super::*;

    const HEADER_SIZE: usize = 32;
    const FIVE_ITEMS: [(&str, usize); 5] = [
        ("coll/a", 40),
        ("coll/b", 24),
        ("curr/c", 33),
        ("lang/d", 16),
        ("zone/e", 50),
    ];

    fn put_u32(bytes: &mut [u8], at: usize, value: u32) {
        bytes[at..at + 4].copy_from_slice(&value.to_le_bytes());
    }

    pub(crate) fn package_of(items: &[(&str, usize)], header_size: usize) -> Vec<u8> {
        let mut header = vec![0; header_size];
        header[..2].copy_from_slice(&(header_size as u16).to_le_bytes());
        header[2..4].copy_from_slice(&[0xda, 0x27]);
        header[12..17].copy_from_slice(b"CmnD\x01");
        let mut entries = vec![0; COUNT_SIZE + items.len() * ENTRY_SIZE];
        put_u32(&mut entries, 0, items.len() as u32);
        let mut at = entries.len();
        let mut names = Vec::new();
        for (index, (name, _)) in items.iter().enumerate() {
            put_u32(&mut entries, COUNT_SIZE + index * ENTRY_SIZE, at as u32);
            names.extend_from_slice(name.as_bytes());
            names.push(0);
            at += name.len() + 1;
        }
        let mut bodies = Vec::new();
        for (index, (_, size)) in items.iter().enumerate() {
            let padding = (16 - at % 16) % 16;
            put_u32(
                &mut entries,
                COUNT_SIZE + index * ENTRY_SIZE + DATA_OFFSET_FIELD,
                (at + padding) as u32,
            );
            bodies.resize(bodies.len() + padding + size, 0xaa);
            at += padding + size;
        }
        [header, entries, names, bodies].concat()
    }

    fn compare_after_prefix(
        package: &[u8],
        left: &[u8],
        right_at: usize,
        prefix_length: &mut usize,
    ) -> i32 {
        loop {
            let left_byte = i32::from(left.get(*prefix_length).copied().unwrap_or(0));
            let right_byte = i32::from(package[right_at + *prefix_length]);
            let comparison = left_byte - right_byte;
            if comparison != 0 || left_byte == 0 {
                return comparison;
            }
            *prefix_length += 1;
        }
    }

    fn lookup(package: &[u8], name: &str) -> Option<usize> {
        let table = read_table_of_contents(package)?;
        let name = name.as_bytes();
        let name_at =
            |index: u32| table.start + table.name_offset(package, index).unwrap() as usize;
        let found = |index: u32| Some(table.item_start(package, index).unwrap() as usize);
        if table.count == 0 {
            return None;
        }
        let mut start = 0;
        let mut limit = table.count;
        let mut start_prefix_length = 0;
        let mut limit_prefix_length = 0;
        if compare_after_prefix(package, name, name_at(start), &mut start_prefix_length) == 0 {
            return found(start);
        }
        start += 1;
        limit -= 1;
        if compare_after_prefix(package, name, name_at(limit), &mut limit_prefix_length) == 0 {
            return found(limit);
        }
        while start < limit {
            let index = (start + limit) / 2;
            let mut prefix_length = start_prefix_length.min(limit_prefix_length);
            let comparison =
                compare_after_prefix(package, name, name_at(index), &mut prefix_length);
            if comparison < 0 {
                limit = index;
                limit_prefix_length = prefix_length;
            } else if comparison == 0 {
                return found(index);
            } else {
                start = index + 1;
                start_prefix_length = prefix_length;
            }
        }
        None
    }

    fn item_starts(package: &[u8]) -> Vec<u32> {
        let table = read_table_of_contents(package).unwrap();
        (0..=table.count)
            .map(|index| table.item_start(package, index).unwrap())
            .collect()
    }

    fn name_field(index: usize) -> usize {
        HEADER_SIZE + COUNT_SIZE + index * ENTRY_SIZE
    }

    fn data_field(index: usize) -> usize {
        name_field(index) + DATA_OFFSET_FIELD
    }

    fn check_lookups(package: &[u8], starts: &[u32], expected_items: [Option<usize>; 5]) {
        for ((name, _), expected_item) in FIVE_ITEMS.iter().zip(expected_items) {
            assert_eq!(
                lookup(package, name),
                expected_item.map(|item| starts[item] as usize),
                "{name}"
            );
        }
    }

    const UNWANTED: IcuRemovalReason = IcuRemovalReason::UnwantedLanguage;

    fn without(feature: Feature) -> IcuRemovalReason {
        IcuRemovalReason::UnusedFeature(feature)
    }

    fn runs(runs: &[(Range<u32>, IcuRemovalReason)]) -> Vec<RemovedIcuItems> {
        let run = |(items, reason): &(Range<u32>, _)| RemovedIcuItems {
            items: items.clone(),
            reason: *reason,
        };
        runs.iter().map(run).collect()
    }

    fn tombstone_at(package: &[u8], start: u32) -> &[u8] {
        &package[start as usize..][..TOMBSTONE_SIZE as usize]
    }

    fn check_malformed(package: &[u8], removed_items: &[(Range<u32>, IcuRemovalReason)]) {
        let mut edited = package.to_vec();
        let result = remove_items(&mut edited, &runs(removed_items));
        assert!(matches!(result, Err(TrimInternalError::MalformedIcuData)));
        assert_eq!(edited, package);
    }

    fn check_edit_malformed(edit: impl FnOnce(&mut Vec<u8>)) {
        let mut package = package_of(&FIVE_ITEMS, HEADER_SIZE);
        edit(&mut package);
        check_malformed(&package, &[(1..2, UNWANTED)]);
    }

    #[test]
    fn tombstone_says_why_the_item_was_removed() {
        assert_eq!(encode_tombstone(UNWANTED), *b"BUNICUREMOVED\0\0\0");
        let [low, high] = Feature::Date.index().to_le_bytes();
        let expected = [&b"BUNICUREMOVED"[..], &[1, low, high]].concat();
        assert_eq!(encode_tombstone(without(Feature::Date))[..], expected);
    }

    #[test]
    fn removed_items_keep_names_and_share_one_offset() {
        for header_size in [HEADER_SIZE, 48] {
            let before = package_of(&FIVE_ITEMS, header_size);
            let mut package = before.clone();
            let starts = item_starts(&before);
            let removed = runs(&[(1..3, without(Feature::Jit))]);
            let dead_ranges = remove_items(&mut package, &removed).unwrap();
            assert_eq!(dead_ranges, vec![starts[1] + TOMBSTONE_SIZE..starts[3]]);
            check_lookups(
                &package,
                &starts,
                [Some(0), Some(1), Some(1), Some(3), Some(4)],
            );
            assert_eq!(
                tombstone_at(&package, starts[1]),
                encode_tombstone(without(Feature::Jit))
            );
            let names = header_size + COUNT_SIZE + 5 * ENTRY_SIZE..starts[0] as usize;
            assert_eq!(package[names.clone()], before[names]);
            for kept in [starts[0]..starts[1], starts[3]..before.len() as u32] {
                let kept = kept.start as usize..kept.end as usize;
                assert_eq!(package[kept.clone()], before[kept]);
            }
        }
    }

    #[test]
    fn every_item_can_be_removed() {
        let before = package_of(&FIVE_ITEMS, HEADER_SIZE);
        let mut package = before.clone();
        let starts = item_starts(&before);
        let dead_ranges = remove_items(&mut package, &runs(&[(0..5, UNWANTED)])).unwrap();
        assert_eq!(
            dead_ranges,
            vec![starts[0] + TOMBSTONE_SIZE..before.len() as u32]
        );
        check_lookups(&package, &starts, [Some(0); 5]);
    }

    #[test]
    fn adjacent_runs_have_one_dead_range_and_a_tombstone_each() {
        let before = package_of(&FIVE_ITEMS, HEADER_SIZE);
        let mut package = before.clone();
        let starts = item_starts(&before);
        let reasons = [without(Feature::Jit), UNWANTED, without(Feature::Date)];
        let removed = runs(&[(0..2, reasons[0]), (2..3, reasons[1]), (3..4, reasons[2])]);
        let dead_ranges = remove_items(&mut package, &removed).unwrap();
        assert_eq!(dead_ranges, vec![starts[0] + 3 * TOMBSTONE_SIZE..starts[4]]);
        assert!(read_table_of_contents(&package).is_some());
        let first = starts[0] as usize;
        let expected = [0, 0, 1, 2].map(|index| first + index * TOMBSTONE_SIZE as usize);
        for ((name, _), expected) in FIVE_ITEMS.iter().zip(expected) {
            assert_eq!(lookup(&package, name), Some(expected), "{name}");
        }
        assert_eq!(lookup(&package, "zone/e"), Some(starts[4] as usize));
        for (start, reason) in expected[1..].iter().zip(reasons) {
            assert_eq!(
                tombstone_at(&package, *start as u32),
                encode_tombstone(reason)
            );
        }
    }

    #[test]
    fn separate_runs_have_separate_dead_ranges() {
        let before = package_of(&FIVE_ITEMS, HEADER_SIZE);
        let mut package = before.clone();
        let starts = item_starts(&before);
        let removed = runs(&[(0..1, UNWANTED), (2..3, UNWANTED), (4..5, UNWANTED)]);
        let dead_ranges = remove_items(&mut package, &removed).unwrap();
        assert_eq!(
            dead_ranges,
            vec![
                starts[0] + TOMBSTONE_SIZE..starts[1],
                starts[2] + TOMBSTONE_SIZE..starts[3],
                starts[4] + TOMBSTONE_SIZE..before.len() as u32
            ]
        );
        check_lookups(
            &package,
            &starts,
            [Some(0), Some(1), Some(2), Some(3), Some(4)],
        );
    }

    #[test]
    fn empty_run_list_changes_nothing() {
        let before = package_of(&FIVE_ITEMS, HEADER_SIZE);
        let mut package = before.clone();
        assert!(remove_items(&mut package, &[]).unwrap().is_empty());
        assert_eq!(package, before);
    }

    #[test]
    fn tombstone_leaves_sixteen_bytes() {
        let before = package_of(&FIVE_ITEMS, HEADER_SIZE);
        let starts = item_starts(&before);
        let mut package = before.clone();
        assert_eq!(starts[4] - starts[3], TOMBSTONE_SIZE);
        let removed = runs(&[(3..4, UNWANTED)]);
        assert!(remove_items(&mut package, &removed).unwrap().is_empty());
        assert_eq!(
            tombstone_at(&package, starts[3]),
            encode_tombstone(UNWANTED)
        );
        assert_eq!(package[..starts[3] as usize], before[..starts[3] as usize]);
        assert_eq!(package[starts[4] as usize..], before[starts[4] as usize..]);
    }

    #[test]
    fn span_shorter_than_tombstone_is_untouched() {
        let before = package_of(&[("a", 16), ("b", 15)], HEADER_SIZE);
        let mut package = before.clone();
        let removed = runs(&[(1..2, UNWANTED)]);
        assert!(remove_items(&mut package, &removed).unwrap().is_empty());
        assert_eq!(package, before);
    }

    #[test]
    fn first_run_stands_for_all_where_there_is_room_for_one_tombstone() {
        let before = package_of(&[("a", 0), ("b", 16)], HEADER_SIZE);
        let mut package = before.clone();
        let starts = item_starts(&before);
        let removed = runs(&[(0..1, without(Feature::Jit)), (1..2, UNWANTED)]);
        assert!(remove_items(&mut package, &removed).unwrap().is_empty());
        assert_eq!(
            tombstone_at(&package, starts[0]),
            encode_tombstone(without(Feature::Jit))
        );
        for name in ["a", "b"] {
            assert_eq!(lookup(&package, name), Some(starts[0] as usize), "{name}");
        }
    }

    #[test]
    fn item_sharing_data_with_retained_item_is_repointed_not_overwritten() {
        let before = package_of(&[("a", 0), ("b", 16), ("c", 32), ("d", 16)], HEADER_SIZE);
        let starts = item_starts(&before);
        assert_eq!(starts[0], starts[1]);

        let mut package = before.clone();
        let dead_ranges = remove_items(&mut package, &runs(&[(1..3, UNWANTED)])).unwrap();
        assert_eq!(dead_ranges, vec![starts[2] + TOMBSTONE_SIZE..starts[3]]);
        assert_eq!(lookup(&package, "a"), Some(starts[0] as usize));
        assert_eq!(lookup(&package, "b"), Some(starts[2] as usize));
        assert_eq!(lookup(&package, "c"), Some(starts[2] as usize));
        assert_eq!(lookup(&package, "d"), Some(starts[3] as usize));
        let shared = starts[0] as usize..starts[2] as usize;
        assert_eq!(package[shared.clone()], before[shared]);
        assert_eq!(
            tombstone_at(&package, starts[2]),
            encode_tombstone(UNWANTED)
        );

        let mut package = before.clone();
        let removed = runs(&[(1..2, UNWANTED)]);
        assert!(remove_items(&mut package, &removed).unwrap().is_empty());
        assert_eq!(package, before);
    }

    #[test]
    fn rejects_malformed_header() {
        check_malformed(&[0; 31], &[]);
        check_edit_malformed(|package| package[3] = 0x28);
        check_edit_malformed(|package| package[8] = 1);
        check_edit_malformed(|package| package[9] = 1);
        check_edit_malformed(|package| package[15] = b'X');
        check_edit_malformed(|package| package[16] = 2);
        check_edit_malformed(|package| package[..2].copy_from_slice(&u16::MAX.to_le_bytes()));
        check_edit_malformed(|package| package[..2].copy_from_slice(&19u16.to_le_bytes()));
        check_edit_malformed(|package| put_u32(package, HEADER_SIZE, u32::MAX));
    }

    #[test]
    fn rejects_malformed_entries() {
        check_edit_malformed(|package| {
            let first = u32_at(package, data_field(0)).unwrap();
            put_u32(package, data_field(1), first - 1);
        });
        check_edit_malformed(|package| {
            let limit = (package.len() - HEADER_SIZE) as u32;
            put_u32(package, data_field(4), limit + 1);
        });
        check_edit_malformed(|package| put_u32(package, data_field(0), 4));
        check_edit_malformed(|package| put_u32(package, name_field(0), 4));
        check_edit_malformed(|package| {
            let limit = (package.len() - HEADER_SIZE) as u32;
            put_u32(package, name_field(0), limit);
        });
        check_edit_malformed(|package| {
            let limit = (package.len() - HEADER_SIZE) as u32;
            put_u32(package, name_field(0), limit - 1);
        });
    }

    #[test]
    fn rejects_malformed_runs() {
        let package = package_of(&FIVE_ITEMS, HEADER_SIZE);
        let malformed: [&[Range<u32>]; 5] = [
            &[4..6],
            &[0..2, 1..3],
            &[1..1],
            &[2..3, 0..1],
            &[2..4, 1..3],
        ];
        for malformed in malformed {
            let removed: Vec<_> = malformed
                .iter()
                .map(|items| (items.clone(), UNWANTED))
                .collect();
            check_malformed(&package, &removed);
        }
    }
}
