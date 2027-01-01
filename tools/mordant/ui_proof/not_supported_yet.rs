// Constructs that the prover doesn't support yet.

#[mordant::ensures(true)]
pub fn sort(list: &mut [u8]) {
    list.sort_unstable(); //~ not supported by `prove`: a raw pointer, inside `core::slice::<impl [T]>::sort_unstable`
}

#[mordant::ensures(true)]
pub fn count(set: &std::collections::BTreeSet<u8>) -> bool {
    set.contains(&0) //~ not supported by `prove`: calling `core::ptr::non_null::NonNull::<T>::as_ptr`, whose body isn't available, inside `alloc::collections::btree::set::BTreeSet::<T, A>::contains`
}

#[mordant::ensures(true)]
pub fn square(x: f32) -> f32 {
    x.powi(2) //~ not supported by `prove`: calling `core::intrinsics::powi`, whose body isn't available, inside `std::f32::<impl f32>::powi`
}

#[mordant::ensures(true)]
pub fn read(boxed: &mut Box<u8, std::alloc::System>) -> u8 {
    **boxed //~ not supported by `prove`: a `Box` with a custom allocator
}
