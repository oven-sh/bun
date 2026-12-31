use std::cell::Cell;

#[mordant::requires(n < 10)] //~ not proved
fn small(n: u8) {}

fn replaced(other: Cell<u8>) {
    let mut own = Cell::new(1);
    // SAFETY: `own` is alive.
    let seen = unsafe { &*std::ptr::from_ref(&own) };
    if seen.get() < 10 {
        own = other;
        small(seen.get()); //~ `requires` of `small` may not hold, because a write through a pointer may write any cell //~ counterexample
    }
    _ = own;
}
