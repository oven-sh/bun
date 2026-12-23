use std::cell::Cell;

pub struct Pair {
    left: Cell<u8>,
}

// A reference to any `Cell<u8>` can be cast to a reference to this.
#[repr(transparent)]
pub struct Wrapper {
    inner: Cell<u8>,
}

pub struct Both {
    pair: Pair,
    right: Cell<u8>,
}

#[mordant::ensures(true)]
fn set(wrapper: &Wrapper) {
    wrapper.inner.set(1);
}

#[mordant::ensures(both.right.get() == old(both.right.get()))] //~ not proved
pub fn keeps(both: &Both, wrapper: &Wrapper) { //~ `ensures` may not hold, because an earlier call may write the cell (`set`) //~ counterexample
    set(wrapper);
}
