#![crate_type = "lib"]

use std::sync::atomic::{AtomicBool, Ordering::Relaxed};

pub static SET_BY_A_USER: AtomicBool = AtomicBool::new(false);

pub fn is_set() -> bool {
    SET_BY_A_USER.load(Relaxed)
}
