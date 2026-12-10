use bun_alloc::AllocError;
pub use bun_sort::index_sort::*;
use core::cmp::Ordering;

/// [`sort_slice_unstable_by`] where untrusted input decides how many items there are.
pub fn try_sort_slice_unstable_by<T>(
    items: &mut [T],
    mut cmp: impl FnMut(&T, &T) -> Ordering,
) -> Result<(), AllocError> {
    let indices = 0..u32::try_from(items.len()).map_err(|_| AllocError)?;
    let mut order = Vec::new();
    order
        .try_reserve_exact(items.len())
        .map_err(|_| AllocError)?;
    order.extend(indices);
    sort_indices_unstable(&mut order, &mut |a, b| {
        cmp(&items[a as usize], &items[b as usize])
    });
    apply_permutation_in_place(items, &mut order);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sort_of_untrusted_length_matches_std() {
        let mut a: Vec<u64> = (0..1000u64).map(|i| (i * 7919) % 257).collect();
        let mut b = a.clone();
        try_sort_slice_unstable_by(&mut a, |x, y| (x % 7, x).cmp(&(y % 7, y))).unwrap();
        b.sort_by_key(|x| (x % 7, *x));
        assert_eq!(a, b);
    }
}
