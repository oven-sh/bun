use core::ops::Range;

use bun_icu_format::package::{
    ALIGNMENT, COLUMNS, HEADER_SIZE, MAGIC, Package, Removal, SIZE_LIMIT,
};

use crate::error::TrimInternalError;
use crate::model::{IcuRemovalReason, RemovedIcuItems};

struct PlannedItem {
    removal: Option<Removal>,
    from: usize,
    to: Range<usize>,
}

struct PlannedRemoval {
    items: Vec<PlannedItem>,
    end: usize,
}

/// What `remove_items` would return. Changes nothing.
pub(crate) fn find_dead_range(
    package: &[u8],
    removed_items: &[RemovedIcuItems],
) -> Result<Range<u32>, TrimInternalError> {
    let removal =
        plan_removal(package, removed_items).ok_or(TrimInternalError::MalformedIcuData)?;
    Ok(removal.end as u32..package.len() as u32)
}

/// Moves what is left to the front, and returns the range of `package` after it.
pub(crate) fn remove_items(
    package: &mut [u8],
    removed_items: &[RemovedIcuItems],
) -> Result<Range<u32>, TrimInternalError> {
    let removal =
        plan_removal(package, removed_items).ok_or(TrimInternalError::MalformedIcuData)?;
    let set_field = |package: &mut [u8], item: usize, value: u32| {
        package[Package::offset_field(item)..][..4].copy_from_slice(&value.to_le_bytes());
    };
    let mut end = (removal.items.first()).map_or(removal.end, |item| item.to.start);
    for (index, item) in removal.items.iter().enumerate() {
        package[end..item.to.start].fill(0);
        match item.removal.and_then(Removal::remains) {
            Some(remains) => package[item.to.clone()].copy_from_slice(&remains),
            None => package.copy_within(item.from..item.from + item.to.len(), item.to.start),
        }
        let flag = item.removal.map_or(0, Removal::flag);
        set_field(package, index, item.to.start as u32 | flag);
        end = item.to.end;
    }
    set_field(package, removal.items.len(), removal.end as u32);
    Ok(removal.end as u32..package.len() as u32)
}

fn plan_removal(bytes: &[u8], removed_items: &[RemovedIcuItems]) -> Option<PlannedRemoval> {
    let package = checked_package(bytes)?;
    let removals = removals_by_item(removed_items, package.count())?;
    let cells = package.first_cell()..package.cell(package.units(), 0);
    let mut end = package.offset(0);
    let items = removals.into_iter().enumerate().map(|(item, removal)| {
        let start = end.next_multiple_of(if cells.contains(&item) { 1 } else { ALIGNMENT });
        let size_left = |it: Removal| it.remains().map_or(0, |remains| remains.len());
        // An empty item needs the room of others before it.
        let removal = removal.filter(|&it| start + size_left(it) <= package.offset(item + 1));
        end = start + removal.map_or_else(|| package.item(item).len(), size_left);
        PlannedItem {
            removal,
            from: package.offset(item),
            to: start..end,
        }
    });
    let items = items.collect();
    Some(PlannedRemoval { items, end })
}

fn checked_package(bytes: &[u8]) -> Option<Package<'_>> {
    let package = Package::new(bytes);
    let (count, cells) = (package.count(), package.units() * COLUMNS);
    let mut end = HEADER_SIZE.checked_add(count.checked_add(1)?.checked_mul(4)?)?;
    if !bytes.starts_with(&MAGIC)
        || bytes.len() >= SIZE_LIMIT
        || end > bytes.len()
        || package.first_cell() + cells > count
    {
        return None;
    }
    let cells = package.first_cell()..package.first_cell() + cells;
    for item in 0..=count {
        let start = package.offset(item);
        let is_aligned = item == count || cells.contains(&item) || start.is_multiple_of(ALIGNMENT);
        if start < end || !is_aligned || package.removal(item).is_some() {
            return None;
        }
        end = start;
    }
    (end <= bytes.len()).then_some(package)
}

/// Fails unless the runs ascend.
fn removals_by_item(runs: &[RemovedIcuItems], count: usize) -> Option<Vec<Option<Removal>>> {
    let mut removals = vec![None; count];
    let mut previous_end = 0;
    for RemovedIcuItems { items, reason } in runs {
        if items.is_empty() || items.start < previous_end {
            return None;
        }
        let of_run = removals.get_mut(items.start as usize..items.end as usize)?;
        of_run.fill(Some(match reason {
            IcuRemovalReason::UnwantedLanguage => Removal::UnwantedLanguage,
            IcuRemovalReason::UnusedFeature(feature) => Removal::UnusedFeature(feature.index()),
        }));
        previous_end = items.end;
    }
    Some(removals)
}

#[cfg(test)]
#[allow(clippy::single_range_in_vec_init)]
pub(crate) mod tests {
    use bun_removable_features::Feature;

    use super::*;

    const FIVE_ITEMS: [usize; 5] = [40, 24, 36, 16, 52];
    const UNWANTED: IcuRemovalReason = IcuRemovalReason::UnwantedLanguage;
    const WITHOUT_JIT: IcuRemovalReason = IcuRemovalReason::UnusedFeature(Feature::Jit);
    const WITHOUT_DATE: IcuRemovalReason = IcuRemovalReason::UnusedFeature(Feature::Date);

    type Run = (Range<u32>, IcuRemovalReason);

    fn runs(runs: &[Run]) -> Vec<RemovedIcuItems> {
        let run = |(items, reason): Run| RemovedIcuItems { items, reason };
        runs.iter().cloned().map(run).collect()
    }

    fn put_u32(bytes: &mut [u8], at: usize, value: u32) {
        bytes[at..at + 4].copy_from_slice(&value.to_le_bytes());
    }

    fn assemble(items: &[Vec<u8>], cells: Range<usize>) -> Vec<u8> {
        let mut package = MAGIC.to_vec();
        package.extend((cells.start as u16).to_le_bytes());
        package.extend(((cells.len() / COLUMNS) as u16).to_le_bytes());
        package.extend((items.len() as u32).to_le_bytes());
        package.resize(Package::offset_field(items.len() + 1), 0);
        for (index, item) in items.iter().enumerate() {
            if !cells.contains(&index) {
                package.resize(package.len().next_multiple_of(ALIGNMENT), 0);
            }
            let offset = package.len() as u32;
            put_u32(&mut package, Package::offset_field(index), offset);
            package.extend(item);
        }
        let end = package.len() as u32;
        put_u32(&mut package, Package::offset_field(items.len()), end);
        package
    }

    fn filled(first: usize, sizes: &[usize]) -> impl Iterator<Item = Vec<u8>> {
        (sizes.iter().zip(first..)).map(|(&size, index)| vec![0x40 + index as u8; size])
    }

    pub(crate) fn package_of(sizes: &[usize]) -> Vec<u8> {
        assemble(&filled(0, sizes).collect::<Vec<_>>(), 0..0)
    }

    /// The cells of three units have three bytes each, and are between two other items.
    fn package_with_cells() -> Vec<u8> {
        let sizes = [&[16][..], &[3; 3 * COLUMNS], &[16]].concat();
        assemble(&filled(0, &sizes).collect::<Vec<_>>(), 1..1 + 3 * COLUMNS)
    }

    fn without_zeros(item: &[u8]) -> &[u8] {
        let zeros = item.iter().rev().take_while(|&&byte| byte == 0).count();
        &item[..item.len() - zeros]
    }

    /// Checks all that holds for every removal, and returns how many bytes it frees.
    fn freed(before: &[u8], removed: &[Run]) -> usize {
        let mut after = before.to_vec();
        let dead = remove_items(&mut after, &runs(removed)).unwrap();
        assert_eq!(find_dead_range(before, &runs(removed)).unwrap(), dead);
        assert_eq!(dead.end as usize, before.len());
        after.truncate(dead.start as usize);
        let (old, new) = (Package::new(before), Package::new(&after));
        assert_eq!(after[..HEADER_SIZE], before[..HEADER_SIZE]);
        assert_eq!(new.offset(new.count()), after.len());
        let cells = old.first_cell()..old.cell(old.units(), 0);
        for item in 0..old.count() {
            let run = removed.iter().find(|run| run.0.contains(&(item as u32)));
            let removal = run.map(|run| match run.1 {
                UNWANTED => Removal::UnwantedLanguage,
                IcuRemovalReason::UnusedFeature(it) => Removal::UnusedFeature(it.index()),
            });
            assert_eq!(new.removal(item), removal, "{item}");
            assert!(cells.contains(&item) || new.offset(item).is_multiple_of(ALIGNMENT));
            match removal {
                Some(_) => assert!(new.item(item).len() <= ALIGNMENT, "{item}"),
                None => assert_eq!(without_zeros(new.item(item)), without_zeros(old.item(item))),
            }
        }
        dead.len()
    }

    fn check_malformed(package: &[u8], removed: &[Run]) {
        let mut edited = package.to_vec();
        let result = remove_items(&mut edited, &runs(removed));
        assert!(matches!(result, Err(TrimInternalError::MalformedIcuData)));
        assert_eq!(edited, package);
    }

    fn check_edit_malformed(edit: impl FnOnce(&mut Vec<u8>)) {
        let mut package = package_of(&FIVE_ITEMS);
        edit(&mut package);
        check_malformed(&package, &[(1..2, WITHOUT_JIT)]);
        check_malformed(&package, &[(1..2, UNWANTED)]);
    }

    /// Other versions of Bun read the package by these numbers. Raise `TABLE_VERSION` and `trimTableVersion` when one changes.
    #[test]
    fn the_layout_is_that_of_this_table_version() {
        assert_eq!(&MAGIC, b"BICU");
        assert_eq!([HEADER_SIZE, ALIGNMENT, COLUMNS], [12, 4, 7]);
        let removals = [Removal::UnusedFeature(0x102), Removal::UnwantedLanguage];
        assert_eq!(removals.map(Removal::flag), [1 << 30, 1 << 31]);
        assert_eq!(removals.map(Removal::remains), [Some([2, 1]), None]);
    }

    #[test]
    fn removes_the_items_of_all_runs() {
        let package = package_of(&FIVE_ITEMS);
        let cases: [(&[Run], usize); 8] = [
            (&[], 0),
            (&[(0..1, WITHOUT_JIT)], 40 - 4),
            (&[(1..3, WITHOUT_JIT)], 24 + 36 - 8),
            (&[(4..5, UNWANTED)], 52),
            (&[(4..5, WITHOUT_JIT)], 52 - 2),
            (&[(0..5, UNWANTED)], 168),
            (&[(0..1, WITHOUT_JIT), (1..2, WITHOUT_DATE)], 40 + 24 - 8),
            (&[(1..3, UNWANTED), (3..4, WITHOUT_DATE)], 24 + 36 + 16 - 4),
        ];
        for (removed, expected) in cases {
            assert_eq!(freed(&package, removed), expected, "{removed:?}");
        }
    }

    #[test]
    fn dead_range_has_what_follows_the_last_item() {
        let package = [package_of(&FIVE_ITEMS), vec![0xaa; 12]].concat();
        assert_eq!(find_dead_range(&package, &[]).unwrap().len(), 12);
    }

    #[test]
    fn empty_run_list_changes_nothing() {
        for before in [package_of(&FIVE_ITEMS), package_with_cells()] {
            let mut package = before.clone();
            assert!(remove_items(&mut package, &[]).unwrap().is_empty());
            assert_eq!(package, before);
        }
    }

    #[test]
    fn cells_are_not_aligned() {
        let package = package_with_cells();
        let removed = [(2..5, WITHOUT_JIT), (8..11, UNWANTED)];
        assert_eq!(freed(&package, &removed), 3 * (3 - 2) + 3 * 3);
    }

    #[test]
    fn empty_item_stays_without_room_for_its_remains() {
        let mut package = package_of(&[12, 0, 8]);
        assert_eq!(freed(&package, &[(0..2, WITHOUT_JIT)]), 12 - 8);
        assert_eq!(freed(&package, &[(1..2, UNWANTED)]), 0);
        let dead = remove_items(&mut package, &runs(&[(1..3, WITHOUT_JIT)])).unwrap();
        assert_eq!(dead.len(), 8 - 2);
        let is_removed = |item| Package::new(&package).removal(item).is_some();
        assert_eq!([0, 1, 2].map(is_removed), [false, false, true]);
    }

    #[test]
    fn rejects_malformed_header() {
        check_malformed(&MAGIC, &[]);
        check_edit_malformed(|package| package[3] = b'X');
        check_edit_malformed(|package| package[4] = 6);
        check_edit_malformed(|package| package[6] = 1);
        check_edit_malformed(|package| put_u32(package, 8, u32::MAX));
    }

    #[test]
    fn rejects_malformed_offsets() {
        let before = package_of(&FIVE_ITEMS);
        let offset = |item| Package::new(&before).offset(item) as u32;
        for (item, value) in [
            (0, offset(0) - 4),
            (1, offset(0) - 4),
            (1, offset(1) + 1),
            (3, offset(3) | Removal::UnusedFeature(0).flag()),
            (3, offset(3) | Removal::UnwantedLanguage.flag()),
            (5, offset(5) + 1),
        ] {
            check_edit_malformed(|package| put_u32(package, Package::offset_field(item), value));
        }
    }

    #[test]
    fn rejects_malformed_runs() {
        let package = package_of(&FIVE_ITEMS);
        check_malformed(&package, &[(4..6, UNWANTED)]);
        check_malformed(&package, &[(1..1, UNWANTED)]);
        check_malformed(&package, &[(0..2, UNWANTED), (1..3, WITHOUT_JIT)]);
        check_malformed(&package, &[(2..3, UNWANTED), (0..1, WITHOUT_JIT)]);
    }
}
