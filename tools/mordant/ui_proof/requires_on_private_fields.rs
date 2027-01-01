use std::collections::{BTreeSet, BinaryHeap};
use std::mem::Discriminant;
use std::ops::RangeInclusive;
use std::time::Duration;

#[mordant::requires(set.len() == 300)] //~ not supported by `prove`: the private fields of `alloc::collections::btree::set::BTreeSet<u8>` in a `requires`, a type invariant or a `trusted` `ensures`, inside `alloc::collections::btree::set::BTreeSet::<T, A>::len`
fn too_many(set: &BTreeSet<u8>) {}

#[mordant::trusted("it is false")]
#[mordant::ensures(result.len() == 300)] //~ not supported by `prove`: the private fields of `alloc::collections::btree::set::BTreeSet<u8>` in a `requires`, a type invariant or a `trusted` `ensures`, inside `alloc::collections::btree::set::BTreeSet::<T, A>::len`
pub fn make() -> BTreeSet<u8> {
    BTreeSet::new()
}

#[mordant::requires(proof::grows(heap))]
fn least_first(heap: &BinaryHeap<u8>) {}

pub enum One {
    It,
}

#[mordant::requires(!one.same(&other))] //~ not supported by `prove`: the private fields of `core::mem::Discriminant<requires_on_private_fields::One>` in a `requires`, a type invariant or a `trusted` `ensures`
fn differ(one: Discriminant<One>, other: Discriminant<One>) {}

#[mordant::requires(range.start() < range.end() && range.is_empty())]
fn spent_early(range: &RangeInclusive<u8>) {} //~ no input was found that satisfies `requires` and the type invariants

#[mordant::requires(range.contains(&9) && n == Duration::from_secs(9).as_secs())]
fn possible(range: &RangeInclusive<u8>, n: u64, set: &BTreeSet<u8>) {}

#[cfg(proof)]
mod proof {
    pub fn grows(heap: &std::collections::BinaryHeap<u8>) -> bool {
        heap.as_slice()[0] < heap.as_slice()[1] //~ not supported by `prove`: the private fields of `alloc::collections::binary_heap::BinaryHeap<u8>` in a `requires`, a type invariant or a `trusted` `ensures`, inside `alloc::collections::binary_heap::BinaryHeap::<T, A>::as_slice`
    }
}
