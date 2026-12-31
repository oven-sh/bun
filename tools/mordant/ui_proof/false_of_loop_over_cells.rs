use std::cell::Cell;

#[mordant::ensures(cells.is_empty() || cells[0].get() == old(cells[0].get()))] //~ not proved
pub fn clear(cells: &[Cell<u8>]) { //~ `ensures` may not hold //~ counterexample
    for cell in cells {
        cell.set(0);
    }
}
