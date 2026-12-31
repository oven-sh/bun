// Both references may point to the same cell.

use core::cell::Cell;

pub struct Pair {
    n: Cell<u8>,
}

#[mordant::ensures(one.n.get() == old(one.n.get()))] //~ not proved
pub fn keeps(one: &Pair, other: &Pair) { //~ `ensures` may not hold //~ counterexample
    other.n.set(0);
}
