use std::sync::atomic::{AtomicPtr, Ordering};

#[mordant::requires(holds)] //~ not proved
fn shown(holds: bool) {}

fn hold(slot: &AtomicPtr<i32>, number: &mut i32) {
    slot.store(number, Ordering::Relaxed);
}

fn fire(slot: &AtomicPtr<i32>) {
    unsafe { *slot.load(Ordering::Relaxed) = 2 }
}

pub fn caller(slot: &AtomicPtr<i32>) {
    let mut number = 1;
    hold(slot, &mut number);
    if number != 1 {
        return;
    }
    fire(slot);
    shown(number == 1); //~ `requires` of `shown` may not hold //~ counterexample
}
