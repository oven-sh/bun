// `n` may lead into the buffer, which the function owns after `take`.
use std::cell::Cell;

#[mordant::requires(n > 0)] //~ not proved //~ not proved //~ not proved //~ not proved
fn positive(n: u32) -> u32 {
    9 / n
}

pub fn written(all: &Cell<Vec<u32>>, n: &u32) -> u32 {
    let mut all = all.take();
    assert!(*n > 0);
    all[0] = 0;
    positive(*n) //~ `requires` of `positive` may not hold //~ counterexample
}

pub fn dropped(one: &Cell<Option<Box<u32>>>, n: &u32) -> u32 {
    let one = one.take();
    assert!(*n > 0);
    drop(one);
    positive(*n) //~ `requires` of `positive` may not hold //~ counterexample
}

#[mordant::ensures(true)]
fn clears(mut all: Vec<u32>) -> Vec<u32> {
    all.fill(0);
    all
}

pub fn passed_on(all: &Cell<Vec<u32>>, n: &u32) -> (Vec<u32>, u32) {
    let all = all.take();
    assert!(*n > 0);
    (clears(all), positive(*n)) //~ `requires` of `positive` may not hold //~ counterexample
}

#[mordant::requires(*n > 0)]
fn clears_first(n: &u32, first: &mut u32) -> u32 {
    *first = 0;
    9 / *n
}

#[mordant::ensures(true)]
pub fn passed_together(all: &Cell<Vec<u32>>, n: &u32) -> u32 {
    let mut all = all.take();
    if *n > 0 && !all.is_empty() { clears_first(n, &mut all[0]) } else { 0 } //~ not supported by `prove`: passing a `&mut` and a reference that may overlap it
}

#[mordant::ensures(true)]
fn moves(from: &Cell<Vec<u32>>, to: &Cell<Vec<u32>>) {
    to.set(from.take());
}

#[mordant::ensures(result > 0)] //~ not proved
pub fn through_own_cell(all: &Cell<Vec<u32>>, n: &u32) -> u32 { //~ `ensures` may not hold //~ counterexample
    let own = Cell::new(Vec::new());
    moves(all, &own);
    let mut all = own.into_inner();
    if *n == 0 || all.is_empty() {
        return 1;
    }
    all[0] = 0;
    *n
}

pub fn dropped_in_own_cell(all: &Cell<Vec<u32>>, n: &u32) -> u32 {
    let own = Cell::new(Vec::new());
    moves(all, &own);
    assert!(*n > 0);
    drop(own);
    positive(*n) //~ `requires` of `positive` may not hold //~ counterexample
}
