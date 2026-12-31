// The cell can change through a shared reference.

use core::cell::Cell;

#[mordant::invariant(self.0.get() > 0)]
pub struct Positive(Cell<u8>); //~ `prove` doesn't support invariants on types that may contain a cell or a `&mut` yet

impl Positive {
    pub fn clear(&self) {
        self.0.set(0);
    }

    #[mordant::ensures(result > 0)]
    pub fn get(&self) -> u8 { //~ not supported by `prove`: an invariant inside `&invariant_on_cell::Positive`, which is recursive or contains a cell or a pointer
        self.0.get()
    }
}
