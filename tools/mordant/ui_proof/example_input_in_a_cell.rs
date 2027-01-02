use std::cell::Cell;
use std::num::NonZero;

#[mordant::requires(match cell.get() { Some(it) => it.get() == 0, None => false })]
fn no_input(cell: &Cell<Option<NonZero<u8>>>) {} //~ no input was found that satisfies `requires` and the type invariants

#[mordant::trusted("no result")]
#[mordant::ensures(cell.get().len() == 1 && cell.get().as_bytes()[0] == 0xff)]
fn no_result(cell: &Cell<&str>) {} //~ no result was found that satisfies `ensures`
