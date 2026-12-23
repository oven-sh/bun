// Code that isn't analyzed runs the closure, at once or later.
use std::cell::Cell;
use std::cmp::Ordering;

#[mordant::requires(small < 5)] //~ not proved //~ not proved //~ not proved //~ not proved //~ not proved //~ not proved
fn needs(small: u8) -> u8 {
    small + 251
}

pub fn writes_local(all: &mut [u8]) -> u8 {
    let mut small = 0;
    all.sort_by(|one, other| {
        small = 9;
        one.cmp(other)
    });
    needs(small) //~ `requires` of `needs` may not hold //~ counterexample
}

pub fn writes_cell(all: &mut [u8], small: &Cell<u8>) -> u8 {
    small.set(0);
    all.sort_by_key(|&it| small.replace(it));
    needs(small.get()) //~ `requires` of `needs` may not hold, because an earlier call may write any cell (`sort_by_key`) //~ counterexample
}

pub fn changes_itself(all: &mut Vec<u8>) -> u8 {
    let mut calls = 0;
    let mut count = move || {
        calls += 1;
        calls
    };
    all.resize_with(9, &mut count);
    needs(count()) //~ `requires` of `needs` may not hold //~ counterexample
}

pub fn is_kept(small: &Cell<u8>) -> u8 {
    let later: Box<dyn Fn() + '_> = Box::new(|| small.set(9));
    small.set(0);
    later();
    needs(small.get()) //~ `requires` of `needs` may not hold, because an earlier call may write any cell (`call`) //~ counterexample
}

#[mordant::trusted("test")]
fn calls(mut it: impl FnMut()) { //~ not supported by `prove`: passing or returning a closure or function to code that isn't inlined
    it()
}

pub fn goes_to_trusted_code(small: &Cell<u8>) -> u8 {
    small.set(0);
    calls(|| small.set(9));
    needs(small.get()) //~ `requires` of `needs` may not hold, because an earlier call may write any cell (`calls`) //~ counterexample
}

fn compare(one: &u8, other: &u8) -> Ordering {
    needs(*one).cmp(other) //~ `requires` of `needs` may not hold //~ counterexample
}

pub fn calls_helper(all: &mut [u8]) -> u8 {
    all.sort_by(compare);
    needs(0)
}

#[mordant::invariant(self.0 < 5)]
pub struct Small(u8);

pub fn sees_broken_invariant(all: &mut [u8], small: &mut Small) {
    small.0 = 9;
    let seen = &*small;
    all.sort_by_key(|_| seen.0); //~ the invariant of `caller_closure_runs_after_check::Small` may not hold //~ counterexample
    small.0 = 0;
}
