pub union Slot {
    pointer: *mut i32,
    address: usize,
}

#[mordant::requires(holds)] //~ not proved
fn shown(holds: bool) {}

fn hold(slot: &mut Slot, number: &mut i32) {
    slot.pointer = number;
}

fn fire(slot: &Slot) {
    unsafe { *slot.pointer = 2 }
}

pub fn caller(slot: &mut Slot) {
    let mut number = 1;
    hold(slot, &mut number);
    if number != 1 {
        return;
    }
    fire(slot);
    shown(number == 1); //~ `requires` of `shown` may not hold //~ counterexample
}
