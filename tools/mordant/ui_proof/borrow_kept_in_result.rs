use std::cell::Cell;

#[mordant::requires(holds)] //~ not proved
fn shown(holds: bool) {}

fn hold(number: &mut i32) -> *mut i32 {
    number
}

fn fire(pointer: *mut i32) {
    unsafe { *pointer = 2 }
}

pub fn caller() {
    let mut number = 1;
    let pointer = hold(&mut number);
    if number != 1 {
        return;
    }
    fire(pointer);
    shown(number == 1); //~ `requires` of `shown` may not hold
}
