use std::mem::{ManuallyDrop, forget};

#[mordant::invariant(self.0 > 0)]
pub struct Positive(u8);

pub fn forgotten(mut all: Vec<Positive>) -> *const Positive {
    let first = all.as_ptr();
    all[0].0 = 0;
    forget(all); //~ the invariant of `alloc::vec::Vec<leaked_with_broken_invariant::Positive>` may not hold, because an earlier call may write behind a reference (`as_ptr`) //~ counterexample
    first
}

#[mordant::requires(!all.is_empty())]
fn never_dropped(all: Vec<Positive>) {
    let mut all = ManuallyDrop::new(all);
    all[0].0 = 0; //~ not supported by `prove`: a `&mut` into a `ManuallyDrop` of a type with an invariant, inside `<core::mem::manually_drop::ManuallyDrop<T> as core::ops::deref::DerefMut>::deref_mut`
}
