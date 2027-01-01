use std::task::{RawWaker, RawWakerVTable, Waker};

#[mordant::requires(holds)] //~ not proved
fn shown(holds: bool) {}

fn hold(slot: &mut RawWaker, table: &'static RawWakerVTable, number: &mut i32) {
    *slot = RawWaker::new((number as *mut i32).cast(), table);
}

fn fire(slot: &RawWaker) {
    let slot: *const RawWaker = slot;
    unsafe { *(*slot.cast::<Waker>()).data().cast::<i32>().cast_mut() = 2 }
}

pub fn caller(slot: &mut RawWaker, table: &'static RawWakerVTable) {
    let mut number = 1;
    hold(slot, table, &mut number);
    if number != 1 {
        return;
    }
    fire(slot);
    shown(number == 1); //~ `requires` of `shown` may not hold //~ counterexample
}
