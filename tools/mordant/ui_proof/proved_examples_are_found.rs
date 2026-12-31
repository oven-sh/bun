use std::cell::Cell;

#[cfg(proof)]
mod proof {
    use mordant_ghost::*;

    #[mordant::decreases(n)]
    pub fn sum(n: Int) -> Int {
        if n <= 0 { int(0) } else { sum(n - 1) + n }
    }
}

#[mordant::requires(proof::sum(int(30)) == 465)]
fn deep_recursion() {}

#[mordant::requires(at < 2)]
fn nested_arrays(all: &[[[u8; 2]; 2]; 2], at: usize) -> u8 {
    all[at][at][at]
}

#[mordant::requires(at < rows.len())]
fn slice_of_arrays(rows: &[[u8; 4]], at: usize) -> u8 {
    rows[at][3]
}

#[mordant::ensures(true)]
pub fn loop_over_cells(cells: &[Cell<u8>]) {
    for cell in cells {
        cell.set(0);
    }
}
//~ note: `proved_examples_are_found`: proved 5 function(s), and checked 0 caller(s)
//~ assumed: cells are written by one thread, and not by unsafe code or an allocator, and unsafe code doesn't cast a struct with cells to another one
//~ assumed: the built-in model of mordant_model::iter_new
//~ assumed: the built-in model of mordant_model::iter_next
