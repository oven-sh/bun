use std::marker::PhantomData;
use std::slice::Iter;

// Zero-sized items take no memory, so the length can reach `usize::MAX`.
#[mordant::ensures(true)]
pub fn add(mut markers: Vec<PhantomData<Iter<'static, u8>>>) {
    markers.push(PhantomData); //~ not supported by `prove`: growing a `Vec` in a proof, or one whose items are zero-sized or contain an iterator
}
