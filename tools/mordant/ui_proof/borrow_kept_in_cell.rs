use std::cell::Cell;

#[mordant::requires(holds)] //~ not proved
fn shown(holds: bool) {}

fn hold(slot: &Cell<*mut i32>, number: &mut i32) {
    slot.set(number);
}

fn fire(slot: &Cell<*mut i32>) {
    unsafe { *slot.get() = 2 }
}

pub fn caller(slot: &Cell<*mut i32>) {
    let mut number = 1;
    hold(slot, &mut number);
    if number != 1 {
        return;
    }
    fire(slot);
    shown(number == 1); //~ `requires` of `shown` may not hold //~ counterexample
}
