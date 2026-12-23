use std::any::Any;

/// # Safety
/// The address is that of the value.
pub unsafe trait Addressed {
    fn address(&self) -> usize;
}

pub trait Counted {}

#[mordant::invariant(self.0 > 0)]
pub struct Positive(u8);

impl Counted for Positive {}

unsafe impl Addressed for Positive {
    #[mordant::trusted("the trait says nothing about the fields")]
    fn address(&self) -> usize {
        std::ptr::from_ref(self).addr()
    }
}

unsafe impl<T: Counted> Addressed for [T; 1] {
    fn address(&self) -> usize {
        self.as_ptr().addr()
    }
}

pub fn erased(it: Positive) -> Box<dyn Any> {
    Box::new(it)
}

pub fn found(it: &dyn Any) -> Option<&Positive> {
    it.downcast_ref()
}

#[mordant::ensures(true)]
pub fn share(by: &Positive) -> u8 {
    100 / by.0
}
//~ note: `proved_beside_unsafe_impl`: proved 1 function(s), and checked 0 caller(s)
//~ trusted: `<Positive as Addressed>::address`
