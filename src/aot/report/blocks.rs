use core::ops::Range;

use bun_collections::index_sort;

/// Finds the items of a sorted list by their keys, without a search through all of them.
#[derive(Default)]
pub(super) struct Blocks {
    shift: u32,
    starts: Vec<u32>,
}

impl Blocks {
    fn with_shift(keys: &[u32], shift: u32) -> Blocks {
        let last = keys.iter().max().map_or(0, |&it| it >> shift) as usize;
        let mut starts = vec![0u32; last + 2];
        for &key in keys {
            starts[(key >> shift) as usize + 1] += 1;
        }
        for block in 1..starts.len() {
            starts[block] += starts[block - 1];
        }
        Blocks { shift, starts }
    }

    pub(super) fn of_offsets(offsets: &[u32]) -> Blocks {
        let last = offsets.iter().max().map_or(0, |&it| it as usize);
        let bytes_per_item = last / offsets.len().max(1);
        Blocks::with_shift(
            offsets,
            ((bytes_per_item + 1).ilog2() + 1).min(u32::BITS - 1),
        )
    }

    /// The indices of the items in the block of `key`.
    pub(super) fn around(&self, key: u32) -> Range<usize> {
        let block = (key >> self.shift) as usize;
        match self.starts.get(block..block + 2) {
            Some(&[start, end]) => start as usize..end as usize,
            _ => self
                .starts
                .last()
                .map_or(0..0, |&end| end as usize..end as usize),
        }
    }

    /// The indices of the items at `offset`.
    pub(super) fn at<T>(
        &self,
        items: &[T],
        offset: u32,
        offset_of: impl Fn(&T) -> u32,
    ) -> Range<usize> {
        let Range { start, end } = self.around(offset);
        let start = start + items[start..end].partition_point(|it| offset_of(it) < offset);
        start..start + items[start..end].partition_point(|it| offset_of(it) == offset)
    }

    pub(super) fn split<'a, T>(&self, mut items: &'a mut [T]) -> Vec<&'a mut [T]> {
        let lengths = (self.starts.array_windows()).map(|&[start, end]| (end - start) as usize);
        let blocks = lengths.filter_map(|len| items.split_off_mut(..len));
        blocks.filter(|it| !it.is_empty()).collect()
    }

    fn order_of(&self, keys: &[u32]) -> Vec<u32> {
        let (mut free, mut order) = (self.starts.clone(), vec![0u32; keys.len()]);
        for (index, &key) in (0..).zip(keys) {
            let slot = &mut free[(key >> self.shift) as usize];
            order[*slot as usize] = index;
            *slot += 1;
        }
        for &[start, end] in self.starts.array_windows() {
            let block = &mut order[start as usize..end as usize];
            if !block.is_sorted_by_key(|&it| keys[it as usize]) {
                let compare = &mut |a, b| keys[a as usize].cmp(&keys[b as usize]);
                index_sort::sort_indices(block, compare);
            }
        }
        order
    }
}

/// Items with one offset stay in their order.
pub(super) fn sort_by_offset<T>(items: &mut [T], offset: impl Fn(&T) -> u32) -> Blocks {
    let offsets: Vec<u32> = items.iter().map(offset).collect();
    let blocks = Blocks::of_offsets(&offsets);
    index_sort::apply_permutation_in_place(items, &mut blocks.order_of(&offsets));
    blocks
}

/// For ids, which have no large gaps. Each gets its own block.
pub(super) fn sort_by_id<T>(items: &mut [T], id: impl FnMut(&T) -> u32) -> Blocks {
    let ids: Vec<u32> = items.iter().map(id).collect();
    let blocks = Blocks::with_shift(&ids, 0);
    index_sort::apply_permutation_in_place(items, &mut blocks.order_of(&ids));
    blocks
}

#[cfg(test)]
mod tests {
    use super::*;

    fn found_at(sorted: &[(u32, char)], blocks: &Blocks, offset: u32) -> String {
        let found = &sorted[blocks.at(sorted, offset, |it| it.0)];
        found.iter().map(|it| it.1).collect()
    }

    #[test]
    fn items_are_sorted_and_found() {
        let mut items = [
            (900, 'a'),
            (3, 'b'),
            (41, 'c'),
            (3, 'd'),
            (40, 'e'),
            (0, 'f'),
        ];
        let blocks = sort_by_offset(&mut items, |it| it.0);
        assert_eq!(items.map(|it| it.1), ['f', 'b', 'd', 'e', 'c', 'a']);
        let found = [0, 3, 4, 41, 900, 901, u32::MAX].map(|it| found_at(&items, &blocks, it));
        assert_eq!(found, ["f", "bd", "", "c", "a", "", ""]);
    }

    #[test]
    fn number_of_blocks_does_not_depend_on_the_largest_offset() {
        let mut items = [(u32::MAX, 'a'), (7, 'b')];
        let blocks = sort_by_offset(&mut items, |it| it.0);
        assert!(blocks.starts.len() <= items.len() + 2);
        assert_eq!(found_at(&items, &blocks, u32::MAX), "a");
        assert_eq!(found_at(&items, &blocks, 7), "b");

        let mut only = [(u32::MAX, 'a')];
        let blocks = sort_by_offset(&mut only, |it| it.0);
        assert_eq!(found_at(&only, &blocks, u32::MAX), "a");
    }

    #[test]
    fn what_is_behind_the_last_block_comes_after_all_items() {
        let mut items = [(1, 'a'), (2, 'b')];
        assert_eq!(sort_by_offset(&mut items, |it| it.0).around(5000), 2..2);
        assert_eq!(Blocks::default().around(5000), 0..0);
        assert_eq!(Blocks::of_offsets(&[]).around(0), 0..0);
    }

    #[test]
    fn each_id_has_its_block() {
        let mut items = [(2, 'a'), (0, 'b'), (2, 'c')];
        let blocks = sort_by_id(&mut items, |it| it.0);
        assert_eq!(items.map(|it| it.1), ['b', 'a', 'c']);
        assert_eq!(
            [0, 1, 2, 3].map(|it| blocks.around(it)),
            [0..1, 1..1, 1..3, 3..3]
        );
        let lengths: Vec<usize> = blocks.split(&mut items).iter().map(|it| it.len()).collect();
        assert_eq!(lengths, [1, 2]);
    }
}
