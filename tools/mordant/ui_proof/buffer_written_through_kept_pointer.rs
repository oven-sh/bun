// A pointer from `as_mut_ptr` stays valid when the `Vec` is moved.

use std::sync::atomic::{AtomicPtr, Ordering};

static KEPT: AtomicPtr<u8> = AtomicPtr::new(std::ptr::null_mut());

#[mordant::requires(holds)] //~ not proved //~ not proved
fn shown(holds: bool) {}

fn fire() {
    unsafe { *KEPT.load(Ordering::Relaxed) = 0 }
}

pub fn parameter(bytes: Vec<u8>) {
    if bytes[0] == 1 {
        fire();
        shown(bytes[0] == 1); //~ `requires` of `shown` may not hold, because an earlier call may write behind a reference (`fire`) //~ counterexample
    }
}

#[repr(u8)]
pub enum Slot {
    Free = 0,
    Used(u8) = 1,
}

pub fn variant_is_gone(mut slots: Vec<Slot>) {
    if let Slot::Used(it) = &mut slots[0] {
        fire();
        *it = 1;
        shown(matches!(slots[0], Slot::Used(_))); //~ `requires` of `shown` may not hold //~ counterexample
    }
}

#[mordant::trusted("clears the one before")]
#[mordant::ensures(result.len() == 1 && result[0] == 1)]
fn make() -> Vec<u8> {
    let mut bytes = vec![1];
    if let Some(old) = unsafe { KEPT.swap(bytes.as_mut_ptr(), Ordering::Relaxed).as_mut() } {
        *old = 0;
    }
    bytes
}

#[mordant::ensures(result == 1)] //~ not proved
fn earlier_item() -> u8 { //~ `ensures` may not hold, because an earlier call may write behind a reference (`make`)
    let all: [Vec<u8>; 2] = std::array::from_fn(|_| make());
    all[0][0]
}
