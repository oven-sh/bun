use std::sync::atomic::{AtomicPtr, Ordering};

static KEPT: AtomicPtr<u8> = AtomicPtr::new(std::ptr::null_mut());

#[mordant::requires(holds)] //~ not proved //~ not proved
fn shown(holds: bool) {}

fn hold(number: &mut u8) {
    KEPT.store(number, Ordering::Relaxed);
}

fn fire() {
    if let Some(number) = unsafe { KEPT.load(Ordering::Relaxed).as_mut() } {
        *number = 2;
    }
}

pub fn caller() {
    let mut number = 1;
    hold(&mut number);
    if number == 1 {
        fire();
        shown(number == 1); //~ `requires` of `shown` may not hold, because an earlier call may write behind a reference (`fire`)
    }
}

pub fn kept_by_earlier_iteration() {
    let mut number = 1;
    for _ in 0..2 {
        if number == 1 {
            fire();
            shown(number == 1); //~ `requires` of `shown` may not hold, because an earlier call may write behind a reference (`fire`)
        }
        hold(&mut number);
    }
}

#[mordant::trusted("stores a pointer")]
#[mordant::ensures(*number == old(*number))]
fn trusted_hold(number: &mut u8) {
    hold(number);
}

#[mordant::trusted("writes through a pointer")]
#[mordant::ensures(true)]
fn trusted_fire() {
    fire();
}

#[mordant::ensures(*number == old(*number))]
fn passes_on(number: &mut u8) {
    trusted_hold(number);
}

#[mordant::ensures(result == 1)] //~ not proved
fn with_attributes() -> u8 { //~ `ensures` may not hold, because an earlier call may write behind a reference (`trusted_fire`)
    let mut number = 1;
    passes_on(&mut number);
    trusted_fire();
    number
}

#[mordant::trusted("points `current` at it")]
#[mordant::ensures(true)]
fn make_current(number: &u8) {}

#[mordant::ensures(true)]
fn reference_replaced(current: &&u8) -> u8 {
    let mut number = 1;
    make_current(&number);
    if **current == 0 {
        return 0;
    }
    number = 0;
    number + 9 / **current //~ possible division by zero //~ counterexample
}
